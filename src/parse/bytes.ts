/**
 * Pull-based reader over a byte stream: peek, read exact lengths, or read in chunks.
 * Lets the tar reader and format sniffing work on streams without loading files into memory.
 */
export class ByteReader {
  private reader: ReadableStreamDefaultReader<Uint8Array>
  private buf: Uint8Array = new Uint8Array(0)
  private done = false

  constructor(stream: ReadableStream<Uint8Array>) {
    this.reader = stream.getReader()
  }

  /** Pulls until at least `n` bytes are buffered or the stream ends. */
  private async fill(n: number): Promise<void> {
    while (this.buf.length < n && !this.done) {
      const { value, done } = await this.reader.read()
      if (done) {
        this.done = true
        break
      }
      if (!value || value.length === 0) continue
      if (this.buf.length === 0) {
        this.buf = value
      } else {
        const merged = new Uint8Array(this.buf.length + value.length)
        merged.set(this.buf)
        merged.set(value, this.buf.length)
        this.buf = merged
      }
    }
  }

  /** Up to `n` bytes without consuming them (fewer only at the end of the stream). */
  async peek(n: number): Promise<Uint8Array> {
    await this.fill(n)
    return this.buf.subarray(0, Math.min(n, this.buf.length))
  }

  /** Exactly `n` bytes, or fewer at the end of the stream. */
  async read(n: number): Promise<Uint8Array> {
    await this.fill(n)
    const out = this.buf.subarray(0, Math.min(n, this.buf.length))
    this.buf = this.buf.subarray(out.length)
    return out
  }

  /** The next chunk of at most `max` bytes; empty at the end of the stream. */
  async chunk(max = Infinity): Promise<Uint8Array> {
    if (this.buf.length === 0) await this.fill(1)
    const n = Math.min(max, this.buf.length)
    const out = this.buf.subarray(0, n)
    this.buf = this.buf.subarray(n)
    return out
  }

  /** Discards `n` bytes; returns how many were actually skipped. */
  async skip(n: number): Promise<number> {
    let left = n
    while (left > 0) {
      const c = await this.chunk(left)
      if (c.length === 0) break
      left -= c.length
    }
    return n - left
  }

  /** A stream of the next `n` bytes (or everything left when `n` is Infinity). */
  slice(n: number): ReadableStream<Uint8Array> {
    let left = n
    return new ReadableStream<Uint8Array>({
      pull: async (ctrl) => {
        if (left <= 0) return ctrl.close()
        const c = await this.chunk(left)
        if (c.length === 0) return ctrl.close()
        left -= c.length
        // Copy: the caller may keep the chunk while our buffer moves on.
        ctrl.enqueue(c.slice())
      },
    })
  }

  async cancel(): Promise<void> {
    await this.reader.cancel().catch(() => {})
  }
}

/** Reads a whole stream into one buffer. Only for small entries such as plists. */
export async function collect(stream: ReadableStream<Uint8Array>, limit = 64 * 1024 * 1024): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let total = 0
  const reader = stream.getReader()
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    total += value.length
    if (total > limit) {
      await reader.cancel()
      throw new Error(`Entry larger than ${limit} bytes`)
    }
    parts.push(value)
  }
  const out = new Uint8Array(total)
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

export type Kind = 'gzip' | 'tar' | 'bplist' | 'xmlplist' | 'zip' | 'text' | 'binary'

/** Guesses the format from the first bytes (512 are enough for tar). */
export function sniff(head: Uint8Array): Kind {
  if (head[0] === 0x1f && head[1] === 0x8b) return 'gzip'
  if (head.length >= 262 && ascii(head, 257, 5) === 'ustar') return 'tar'
  if (ascii(head, 0, 6) === 'bplist') return 'bplist'
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return 'zip'
  const start = ascii(head, 0, Math.min(head.length, 64)).trimStart()
  if (start.startsWith('<?xml') || start.startsWith('<plist') || start.startsWith('<!DOCTYPE plist')) return 'xmlplist'
  // Text: no NUL bytes and few control characters in the sample.
  let ctrl = 0
  for (let i = 0; i < head.length; i++) {
    const b = head[i]
    if (b === 0) return 'binary'
    if (b < 9 || (b > 13 && b < 32)) ctrl++
  }
  return ctrl <= head.length / 50 ? 'text' : 'binary'
}

function ascii(b: Uint8Array, start: number, len: number): string {
  let s = ''
  for (let i = start; i < start + len && i < b.length; i++) s += String.fromCharCode(b[i])
  return s
}
