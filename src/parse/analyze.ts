import { Insights, type BigFile, type Category, type Discarded } from '../model/insights.ts'
import { prune, topFolders, Tree, type FolderRow, type PNode } from '../model/tree.ts'
import { ByteReader, collect, sniff, type Kind } from './bytes.ts'
import { ListingParser } from './fslisting.ts'
import { parsePlist, type PlistValue } from './plist.ts'
import { readTar } from './tar.ts'

export interface Volume {
  /** Entry name, e.g. private_var_mobile-1234.fslisting */
  name: string
  /** Mount point guessed from the name or the paths. */
  mount: string
  /** The `Used:` value from the listing, when present. */
  used?: number
  listedBytes: number
  files: number
  meta: Record<string, string>
}

export interface AppRow {
  id: string
  fixed: number
  data: number
  total: number
  bundles: string[]
}

/** iOS's own pseudo-apps (com.apple.fakeapp.*): the "iOS" and "System Data" rows of iPhone Storage. */
export interface SystemRow {
  id: string
  label: string
  bytes: number
}

export interface EntryInfo {
  name: string
  kind: Kind | 'directory'
  /** Uncompressed bytes. */
  size: number
  use: 'listing' | 'plist' | 'archive' | 'ignored'
  note?: string
}

export interface Result {
  fileName: string
  compressedBytes: number
  totalBytes: number
  totalFiles: number
  tree: PNode
  volumes: Volume[]
  folders: FolderRow[]
  apps: AppRow[]
  /** Split out of `apps`: iOS itself and System Data, as iOS reports them. */
  system: SystemRow[]
  categories: Category[]
  discarded: Discarded[]
  largestFiles: BigFile[]
  entries: EntryInfo[]
  skippedLines: number
  skippedSample: string[]
  dirsSkipped: number
  durationMs: number
}

export interface Progress {
  /** Compressed bytes read from the input file. */
  read: number
  total: number
  files: number
  entry: string
}

const LISTING_NAME = /\.fslisting(\.gz)?$/i
/** Other dsf listings (attrstag, dirstatsdata, purgeablerecords, sharedextents): never file sizes. */
const OTHER_LISTING = /listing(\.gz)?$/i

/** Streams and analyses a FilesystemMeta snapshot. Runs in a worker, but also in node for tests. */
export async function analyze(
  input: ReadableStream<Uint8Array>,
  opts: { name: string; size: number; onProgress?: (p: Progress) => void },
): Promise<Result> {
  const t0 = performance.now()
  const tree = new Tree()
  const insights = new Insights()
  const volumes: Volume[] = []
  const apps: AppRow[] = []
  const entries: EntryInfo[] = []
  const skippedSample: string[] = []
  let skippedLines = 0
  let dirsSkipped = 0
  let totalFiles = 0
  let totalBytes = 0

  let read = 0
  let lastTick = 0
  let currentEntry = opts.name
  const tick = (force = false) => {
    const now = performance.now()
    if (!opts.onProgress || (!force && now - lastTick < 100)) return
    lastTick = now
    opts.onProgress({ read, total: opts.size, files: totalFiles, entry: currentEntry })
  }
  const counted = input.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, ctrl) {
        read += chunk.length
        ctrl.enqueue(chunk)
      },
    }),
  )

  const handleListing = async (r: ByteReader, name: string, entry: EntryInfo) => {
    entry.use = 'listing'
    const vol: Volume = { name, mount: mountFromName(name), listedBytes: 0, files: 0, meta: {} }
    volumes.push(vol)
    let firstPath: string | undefined
    const parser = new ListingParser({
      file(path, size) {
        firstPath ??= path
        tree.add(path, size)
        insights.file(path, size)
        vol.listedBytes += size
        vol.files++
        totalFiles++
        totalBytes += size
      },
      meta(key, value) {
        vol.meta[key] = value
        if (/^used$/i.test(key)) {
          const n = Number(value.split(/\s/)[0])
          if (Number.isFinite(n)) vol.used = n
        }
      },
      skipped(line) {
        skippedLines++
        if (skippedSample.length < 8) skippedSample.push(line.slice(0, 200))
      },
    })
    for (;;) {
      const c = await r.chunk()
      if (c.length === 0) break
      entry.size += c.length
      parser.push(c)
      tick()
    }
    parser.end()
    dirsSkipped += parser.dirsSkipped
    if (!vol.mount && firstPath) vol.mount = firstPath.split('/').slice(0, 4).join('/')
    if (vol.files === 0) entry.note = `no file rows found in ${parser.lines} lines`
  }

  const process = async (stream: ReadableStream<Uint8Array>, name: string, depth: number): Promise<void> => {
    if (depth > 4) throw new Error('Archive nested too deeply')
    currentEntry = name
    const r = new ByteReader(stream)
    const head = await r.peek(512)
    const kind = sniff(head)
    const entry: EntryInfo = { name, kind, size: 0, use: 'ignored' }
    entries.push(entry)

    if (kind === 'gzip') {
      entry.use = 'archive'
      const inner = r.slice(Infinity).pipeThrough(new DecompressionStream('gzip') as unknown as TransformStream<Uint8Array, Uint8Array>)
      return process(inner, name.replace(/\.gz$/i, ''), depth + 1)
    }
    if (kind === 'tar') {
      entry.use = 'archive'
      await readTar(r, async (e, body) => {
        if (e.type === '5') return
        if (e.type !== '0' && e.type !== '\0' && e.type !== '7') {
          entries.push({ name: e.name, kind: 'binary', size: e.size, use: 'ignored', note: `tar entry type ${e.type}` })
          return
        }
        await process(body, e.name, depth + 1)
      })
      return
    }
    if (kind === 'zip') {
      throw new Error('This is a .zip file. Unzip it first, or drop the original .fsmeta.gz from the iPhone.')
    }
    if (kind === 'bplist' || kind === 'xmlplist') {
      entry.use = 'plist'
      const data = await collect(r.slice(Infinity))
      entry.size = data.length
      try {
        const found = appsFromPlist(parsePlist(data))
        apps.push(...found)
        if (found.length === 0) entry.note = 'no app sizes in this plist'
      } catch (e) {
        entry.note = `unreadable plist: ${(e as Error).message}`
      }
      return
    }
    if (kind === 'text' && (LISTING_NAME.test(name) || (!OTHER_LISTING.test(name) && looksLikeListing(head)))) {
      return handleListing(r, baseName(name), entry)
    }
    // Unknown: count it so a format change shows up in the UI instead of disappearing.
    for (;;) {
      const c = await r.chunk()
      if (c.length === 0) break
      entry.size += c.length
      tick()
    }
  }

  await process(counted, opts.name, 0)
  tick(true)

  const root = tree.finalize()
  const { real, system } = splitSystemApps(apps)
  real.sort((a, b) => b.total - a.total)
  return {
    fileName: opts.name,
    compressedBytes: read,
    totalBytes,
    totalFiles,
    tree: prune(root),
    volumes,
    folders: topFolders(root),
    apps: real,
    system,
    categories: insights.categories(),
    discarded: insights.discardedByApp(),
    largestFiles: insights.largestFiles(),
    entries,
    skippedLines,
    skippedSample,
    dirsSkipped,
    durationMs: performance.now() - t0,
  }
}

const FAKE_APP = /^com\.apple\.fakeapp\./
const SYSTEM_LABELS: Record<string, string> = { System: 'iOS', SystemData: 'System Data' }

/** iOS lists itself and System Data as apps with ids com.apple.fakeapp.System / .SystemData. */
export function splitSystemApps(apps: AppRow[]): { real: AppRow[]; system: SystemRow[] } {
  const real: AppRow[] = []
  const system: SystemRow[] = []
  for (const a of apps) {
    if (!FAKE_APP.test(a.id)) {
      real.push(a)
      continue
    }
    const key = a.id.replace(FAKE_APP, '')
    system.push({ id: a.id, label: SYSTEM_LABELS[key] ?? key, bytes: a.total })
  }
  system.sort((a, b) => b.bytes - a.bytes)
  return { real, system }
}

function baseName(path: string): string {
  return path.split('/').pop() || path
}

/** private_var_mobile-ABCD.fslisting → /private/var/mobile */
function mountFromName(name: string): string {
  const m = /^([A-Za-z0-9_]+?)(?:-[^-]*)?\.fslisting/i.exec(name)
  if (!m || !m[1].includes('_')) return ''
  return '/' + m[1].split('_').filter(Boolean).join('/')
}

/** A tab-separated line with a number and an absolute path. */
function looksLikeListing(head: Uint8Array): boolean {
  const text = new TextDecoder().decode(head)
  return text.split('\n').some((l) => {
    const cols = l.split('\t')
    return cols.length >= 2 && cols.some((c) => /^\d+$/.test(c)) && cols.some((c) => c.startsWith('/'))
  })
}

type Dict = { [k: string]: PlistValue }
const isDict = (v: PlistValue | undefined): v is Dict =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && !(v instanceof Date) && !(v instanceof Uint8Array)

/**
 * App sizes from SpaceAttributionSnapshot.plist: `App Sizer` → `Apps Data` → { bundleId: { fixedSize, dataSize, Bundles } }.
 * Falls back to any dictionary whose values look like that, so a renamed key still works.
 */
export function appsFromPlist(root: PlistValue): AppRow[] {
  const looksLikeApps = (d: Dict) => {
    const vals = Object.values(d)
    return vals.length > 0 && vals.filter((v) => isDict(v) && ('fixedSize' in v || 'dataSize' in v)).length >= vals.length / 2
  }
  let target: Dict | undefined
  const appsData = isDict(root) && isDict(root['App Sizer']) ? root['App Sizer']['Apps Data'] : undefined
  // Current iOS: an array of { Bundles: [id], fixedSize, dataSize, … }. Key it by its first bundle id.
  if (Array.isArray(appsData)) {
    target = {}
    appsData.forEach((v, i) => {
      if (!isDict(v)) return
      const b = v.Bundles
      const id = Array.isArray(b) && b.length ? String(b[0]) : typeof b === 'string' ? b : `app ${i + 1}`
      target![id] = v
    })
  } else if (isDict(appsData)) target = appsData
  if (!target) {
    const stack: PlistValue[] = [root]
    while (stack.length && !target) {
      const v = stack.pop()!
      if (isDict(v)) {
        if (looksLikeApps(v)) target = v
        else stack.push(...Object.values(v))
      } else if (Array.isArray(v)) stack.push(...v)
    }
  }
  if (!target) return []
  const num = (v: PlistValue | undefined) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  return Object.entries(target)
    .filter(([, v]) => isDict(v))
    .map(([id, v]) => {
      const d = v as Dict
      const fixed = num(d.fixedSize)
      const data = num(d.dataSize)
      const b = d.Bundles
      const bundles = Array.isArray(b) ? b.map(String) : isDict(b) ? Object.keys(b) : typeof b === 'string' ? [b] : []
      return { id, fixed, data, total: fixed + data, bundles }
    })
}
