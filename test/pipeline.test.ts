import { gzipSync } from 'node:zlib'

import { describe, expect, it } from 'vitest'

import { tarBytes } from '../scripts/tar.mjs'
import { analyze, appsFromPlist, splitSystemApps } from '../src/parse/analyze.ts'
import { ByteReader, sniff } from '../src/parse/bytes.ts'
import { ListingParser } from '../src/parse/fslisting.ts'
import { parseBinary, parsePlist } from '../src/parse/plist.ts'
import { readTar } from '../src/parse/tar.ts'

const enc = new TextEncoder()

function streamOf(bytes: Uint8Array, chunk = 777): ReadableStream<Uint8Array> {
  let o = 0
  return new ReadableStream({
    pull(ctrl) {
      if (o >= bytes.length) return ctrl.close()
      ctrl.enqueue(bytes.slice(o, o + chunk))
      o += chunk
    },
  })
}

const row = (size: number, path: string) => [size, 1, '-rw-r--r--', 1, 501, 501, 0, 0, path].join('\t')

describe('ListingParser', () => {
  it('reads sizes, paths and Used: lines across chunk borders and CRLF', () => {
    const files: [string, number][] = []
    const meta: Record<string, string> = {}
    const skipped: string[] = []
    const p = new ListingParser({ file: (path, s) => files.push([path, s]), meta: (k, v) => (meta[k] = v), skipped: (l) => skipped.push(l) })
    const text = `Used:\t1000\r\n${row(10, '/a/b.txt')}\r\n${row(20, '/a/c d.txt')}\n/a/x\tdrwxr-xr-x\ngarbage line\n${row(5, '/z')}`
    const bytes = enc.encode(text)
    for (let i = 0; i < bytes.length; i += 3) p.push(bytes.subarray(i, i + 3))
    p.end()
    expect(files).toEqual([['/a/b.txt', 10], ['/a/c d.txt', 20], ['/z', 5]])
    expect(meta.Used).toBe('1000')
    expect(skipped).toEqual(['garbage line'])
  })

  it('skips directory rows (mode string starting with d)', () => {
    const files: string[] = []
    const p = new ListingParser({ file: (path) => files.push(path), meta: () => {}, skipped: () => {} })
    p.push(enc.encode(['4096', '1', 'drwxr-xr-x', '/a'].join('\t') + '\n' + row(1, '/a/f') + '\n'))
    p.end()
    expect(files).toEqual(['/a/f'])
    expect(p.dirsSkipped).toBe(1)
  })
})

describe('tar', () => {
  it('reads entries with long (PAX) names', async () => {
    const long = 'x/'.repeat(80) + 'file.txt'
    const tar = tarBytes([{ name: 'a.txt', data: 'hello' }, { name: long, data: 'world!' }])
    const got: [string, string][] = []
    await readTar(new ByteReader(streamOf(tar, 100)), async (e, body) => {
      const text = await new Response(body).text()
      got.push([e.name, text])
    })
    expect(got).toEqual([['a.txt', 'hello'], [long, 'world!']])
  })

  it('skips entries the handler does not read', async () => {
    const tar = tarBytes([{ name: 'a', data: 'x'.repeat(2000) }, { name: 'b', data: 'yes' }])
    const names: string[] = []
    let last = ''
    await readTar(new ByteReader(streamOf(tar)), async (e, body) => {
      names.push(e.name)
      if (e.name === 'b') last = await new Response(body).text()
    })
    expect(names).toEqual(['a', 'b'])
    expect(last).toBe('yes')
  })
})

describe('plist', () => {
  it('parses XML', () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE plist><plist version="1.0"><dict><key>a</key><integer>3</integer><key>b &amp; c</key><array><string>x</string><true/><real>1.5</real></array><key>e</key><dict/></dict></plist>`
    expect(parsePlist(enc.encode(xml))).toEqual({ a: 3, 'b & c': [ 'x', true, 1.5 ], e: {} })
  })

  it('parses binary', () => {
    // {"k": [1, "hi"]} built by hand: objects 0 dict, 1 "k", 2 array, 3 int 1, 4 "hi"
    const objs = [
      [0xd1, 1, 2],
      [0x51, 0x6b],
      [0xa2, 3, 4],
      [0x10, 1],
      [0x52, 0x68, 0x69],
    ]
    const body: number[] = [...enc.encode('bplist00')]
    const offsets: number[] = []
    for (const o of objs) {
      offsets.push(body.length)
      body.push(...o)
    }
    const tableOffset = body.length
    body.push(...offsets)
    const trailer = new Uint8Array(32)
    const dv = new DataView(trailer.buffer)
    trailer[6] = 1
    trailer[7] = 1
    dv.setBigUint64(8, BigInt(objs.length))
    dv.setBigUint64(16, 0n)
    dv.setBigUint64(24, BigInt(tableOffset))
    const bytes = new Uint8Array([...body, ...trailer])
    expect(parseBinary(bytes)).toEqual({ k: [1, 'hi'] })
  })

  it('finds app sizes', () => {
    const apps = appsFromPlist({ 'App Sizer': { 'Apps Data': { 'com.x': { fixedSize: 10, dataSize: 5, Bundles: ['com.x'] } } } })
    expect(apps).toEqual([{ id: 'com.x', fixed: 10, data: 5, total: 15, bundles: ['com.x'] }])
  })

  it('splits iOS and System Data out of the apps', () => {
    const app = (id: string, data: number) => ({ id, fixed: 0, data, total: data, bundles: [id] })
    const { real, system } = splitSystemApps([app('com.apple.fakeapp.System', 35), app('com.x', 5), app('com.apple.fakeapp.SystemData', 23)])
    expect(real.map((a) => a.id)).toEqual(['com.x'])
    expect(system).toEqual([
      { id: 'com.apple.fakeapp.System', label: 'iOS', bytes: 35 },
      { id: 'com.apple.fakeapp.SystemData', label: 'System Data', bytes: 23 },
    ])
  })

  it('finds app sizes when Apps Data is an array (current iOS)', () => {
    const apps = appsFromPlist({
      'App Sizer': { 'Apps Data': [{ Bundles: ['com.y', 'com.y.ext'], fixedSize: 7, dataSize: 3, vendorName: 'Y' }] },
      'Other': { '/some/path': { dataSize: 999 } },
    })
    expect(apps).toEqual([{ id: 'com.y', fixed: 7, data: 3, total: 10, bundles: ['com.y', 'com.y.ext'] }])
  })
})

describe('sniff', () => {
  it('recognises formats', () => {
    expect(sniff(new Uint8Array([0x1f, 0x8b, 8]))).toBe('gzip')
    expect(sniff(tarBytes([{ name: 'a', data: 'b' }]).subarray(0, 512))).toBe('tar')
    expect(sniff(enc.encode('bplist00'))).toBe('bplist')
    expect(sniff(enc.encode('12\t/a\n'))).toBe('text')
  })
})

describe('analyze', () => {
  const discarded = '/private/var/mobile/Library/Caches/com.apple.cache_delete/com.apple.CacheDeleteAppContainerCaches.discardedCaches'
  const listing = [
    'Used:\t9000',
    row(1000, '/private/var/mobile/Media/DCIM/100APPLE/IMG_1.HEIC'),
    row(2000, '/private/var/mobile/Media/DCIM/100APPLE/IMG_2.HEIC'),
    row(3000, `${discarded}/0001/Library/Caches/com.google.photos.mdd.downloads/a`),
    row(2500, `${discarded}/0002/Library/Caches/com.google.photos.mdd.downloads/b`),
    row(500, '/private/var/mobile/tmp/t'),
  ].join('\n')
  const plist = `<plist><dict><key>App Sizer</key><dict><key>Apps Data</key><dict><key>com.a</key><dict><key>fixedSize</key><integer>1</integer><key>dataSize</key><integer>2</integer></dict></dict></dict></dict></plist>`
  const archive = gzipSync(
    tarBytes([
      { name: 'FilesystemMeta.fsmeta/private_var_mobile-1.fslisting', data: listing },
      { name: 'FilesystemMeta.fsmeta/SpaceAttributionSnapshot.plist', data: plist },
      { name: 'FilesystemMeta.fsmeta/readme.txt', data: 'hi' },
      {
        name: 'FilesystemMeta.fsmeta/private_var_mobile-1.attrstaglisting',
        data: 'Tag-Owner\tTag-Hash\tPath\n<BEGIN>\ncom.apple.x\t5260427539136439\t/private/var/mobile/a.db\n',
      },
    ]),
  )

  it('analyses a tar.gz snapshot end to end', async () => {
    const res = await analyze(streamOf(new Uint8Array(archive)), { name: 'x.fsmeta.gz', size: archive.length })
    expect(res.totalBytes).toBe(9000)
    expect(res.totalFiles).toBe(5)
    expect(res.volumes).toHaveLength(1)
    expect(res.volumes[0]).toMatchObject({ used: 9000, mount: '/private/var/mobile', files: 5 })
    expect(res.apps).toEqual([{ id: 'com.a', fixed: 1, data: 2, total: 3, bundles: [] }])
    expect(res.discarded).toEqual([{ name: 'com.google.photos.mdd.downloads', bytes: 5500, files: 2, copies: 2 }])
    expect(res.categories.find((c) => c.key === 'photos')!.bytes).toBe(3000)
    expect(res.categories.find((c) => c.key === 'tmp')!.bytes).toBe(500)
    expect(res.largestFiles[0].size).toBe(3000)
    expect(res.entries.find((e) => e.name.endsWith('readme.txt'))!.use).toBe('ignored')
    expect(res.entries.find((e) => e.name.endsWith('.attrstaglisting'))!.use).toBe('ignored')
    expect(res.tree.s).toBe(9000)
    // depth-1 folder /private holds everything
    expect(res.folders.find((f) => f.path === '/private')!.size).toBe(9000)
  })

  it('accepts a bare gzipped listing', async () => {
    const gz = gzipSync(listing)
    const res = await analyze(streamOf(new Uint8Array(gz)), { name: 'private_var_mobile-1.fslisting.gz', size: gz.length })
    expect(res.totalBytes).toBe(9000)
  })

  it('rejects zip files with a clear message', async () => {
    const zip = new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])
    await expect(analyze(streamOf(zip), { name: 'a.zip', size: 6 })).rejects.toThrow(/zip/)
  })
})
