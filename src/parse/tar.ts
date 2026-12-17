import type { ByteReader } from './bytes.ts'

export interface TarEntry {
  name: string
  size: number
  /** '0' file, '5' directory, … (POSIX typeflag). */
  type: string
}

const dec = new TextDecoder()

function str(b: Uint8Array, start: number, len: number): string {
  const sub = b.subarray(start, start + len)
  const nul = sub.indexOf(0)
  return dec.decode(nul === -1 ? sub : sub.subarray(0, nul))
}

function octal(b: Uint8Array, start: number, len: number): number {
  // GNU base-256 encoding for sizes >= 8 GiB
  if (b[start] & 0x80) {
    let n = b[start] & 0x7f
    for (let i = start + 1; i < start + len; i++) n = n * 256 + b[i]
    return n
  }
  const s = str(b, start, len).trim()
  return s ? parseInt(s, 8) : 0
}

function parsePax(data: Uint8Array): Record<string, string> {
  const out: Record<string, string> = {}
  const text = dec.decode(data)
  let i = 0
  while (i < text.length) {
    const sp = text.indexOf(' ', i)
    if (sp === -1) break
    const len = parseInt(text.slice(i, sp), 10)
    if (!len) break
    const rec = text.slice(sp + 1, i + len - 1)
    const eq = rec.indexOf('=')
    if (eq !== -1) out[rec.slice(0, eq)] = rec.slice(eq + 1)
    i += len
  }
  return out
}

/**
 * Streams the entries of a tar archive. `onEntry` gets a stream of the entry's bytes;
 * whatever it leaves unread is skipped. PAX and GNU long names are supported.
 */
export async function readTar(
  r: ByteReader,
  onEntry: (entry: TarEntry, body: ReadableStream<Uint8Array>) => Promise<void>,
): Promise<void> {
  let longName: string | undefined
  let pax: Record<string, string> = {}
  for (;;) {
    const header = await r.read(512)
    if (header.length < 512) return
    if (header.every((b) => b === 0)) return // end-of-archive marker
    const type = String.fromCharCode(header[156] || 0x30)
    let size = octal(header, 124, 12)
    const prefix = str(header, 345, 155)
    let name = str(header, 0, 100)
    if (prefix && str(header, 257, 6).startsWith('ustar')) name = `${prefix}/${name}`
    const padding = (512 - (size % 512)) % 512

    if (type === 'L') {
      longName = str(await r.read(size), 0, size)
      await r.skip(padding)
      continue
    }
    if (type === 'x' || type === 'g') {
      const data = await r.read(size)
      if (type === 'x') pax = parsePax(data)
      await r.skip(padding)
      continue
    }
    if (pax.path) name = pax.path
    else if (longName) name = longName
    if (pax.size) size = parseInt(pax.size, 10)
    longName = undefined
    pax = {}

    const body = r.slice(size)
    const reader = body.getReader()
    // Hand the entry over as a fresh stream, and make sure it is drained afterwards.
    let consumed = false
    const wrapped = new ReadableStream<Uint8Array>({
      pull: async (ctrl) => {
        const { value, done } = await reader.read()
        if (done) {
          consumed = true
          ctrl.close()
        } else ctrl.enqueue(value)
      },
      cancel: () => {},
    })
    await onEntry({ name, size, type }, wrapped)
    if (!consumed) {
      for (;;) {
        const { done } = await reader.read()
        if (done) break
      }
    }
    await r.skip((512 - (size % 512)) % 512)
  }
}
