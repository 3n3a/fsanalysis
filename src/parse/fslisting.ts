/**
 * Parser for the tab-separated `.fslisting` files inside a FilesystemMeta snapshot.
 *
 * What is known: one line per file, a size in bytes in the first column and the absolute path
 * in a later one (column 9 in the snapshots seen so far), plus `Key:\tvalue` summary lines such
 * as `Used:\t<bytes>`. The parser does not rely on fixed positions: it takes the first purely
 * numeric column as the size and the first column starting with '/' as the path, so a column
 * added or moved by a future iOS still works.
 */
export interface ListingSink {
  file(path: string, size: number, line: string[]): void
  meta(key: string, value: string): void
  /** A line that is neither a file nor a summary line. */
  skipped(line: string): void
}

const DIGITS = /^\d+$/
/** ls-style mode string; a leading 'd' or 'l' marks directories and symlinks. */
const MODE = /^[-dlbcps][rwxsStT-]{9}[@+.]?$/

export class ListingParser {
  private decoder = new TextDecoder()
  private rest = ''
  private sizeCol = -1
  private pathCol = -1
  lines = 0
  dirsSkipped = 0

  private sink: ListingSink

  constructor(sink: ListingSink) {
    this.sink = sink
  }

  push(chunk: Uint8Array): void {
    const text = this.rest + this.decoder.decode(chunk, { stream: true })
    let start = 0
    for (;;) {
      const nl = text.indexOf('\n', start)
      if (nl === -1) break
      this.line(text.slice(start, nl))
      start = nl + 1
    }
    this.rest = text.slice(start)
  }

  end(): void {
    const text = this.rest + this.decoder.decode()
    if (text) this.line(text)
    this.rest = ''
  }

  private line(raw: string): void {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (!line) return
    this.lines++
    const cols = line.split('\t')

    // Fast path: the columns found on earlier lines.
    let size = -1
    let path: string | undefined
    if (this.sizeCol >= 0 && this.pathCol < cols.length) {
      const p = cols[this.pathCol]
      const s = cols[this.sizeCol]
      if (p && p.charCodeAt(0) === 47 && DIGITS.test(s)) {
        path = p
        size = Number(s)
      }
    }
    if (path === undefined) {
      let sc = -1
      let pc = -1
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i]
        if (sc === -1 && DIGITS.test(c)) sc = i
        else if (pc === -1 && c.charCodeAt(0) === 47) pc = i
      }
      if (sc !== -1 && pc !== -1) {
        this.sizeCol = sc
        this.pathCol = pc
        path = cols[pc]
        size = Number(cols[sc])
      }
    }
    if (path === undefined) {
      if (cols.some((c) => MODE.test(c) && (c[0] === 'd' || c[0] === 'l'))) {
        this.dirsSkipped++
        return
      }
      // `Used:\t123` and similar summary lines
      const m = /^([A-Za-z][\w .()-]*):\s*$/.exec(cols[0])
      if (m && cols.length >= 2) this.sink.meta(m[1].trim(), cols[1].trim())
      else if (cols.length === 1 && /^([A-Za-z][\w .()-]*):\s+(.+)$/.test(line)) {
        const [, k, v] = /^([A-Za-z][\w .()-]*):\s+(.+)$/.exec(line)!
        this.sink.meta(k.trim(), v.trim())
      } else this.sink.skipped(line)
      return
    }
    // Directory and symlink rows would count their contents twice.
    for (let i = 0; i < cols.length; i++) {
      const c = cols[i]
      if (c.length >= 10 && c.length <= 11 && MODE.test(c)) {
        if (c[0] === 'd' || c[0] === 'l') {
          this.dirsSkipped++
          return
        }
        break
      }
    }
    if (path.length > 1 && path.endsWith('/')) {
      this.dirsSkipped++
      return
    }
    this.sink.file(path, size, cols)
  }
}
