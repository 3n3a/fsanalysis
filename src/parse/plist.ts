/** Minimal property-list reader (XML and binary `bplist00`). Works in workers (no DOMParser). */
export type PlistValue =
  | string
  | number
  | boolean
  | null
  | Date
  | Uint8Array
  | PlistValue[]
  | { [key: string]: PlistValue }

export function parsePlist(bytes: Uint8Array): PlistValue {
  const head = new TextDecoder().decode(bytes.subarray(0, 8))
  if (head.startsWith('bplist')) return parseBinary(bytes)
  return parseXml(new TextDecoder().decode(bytes))
}

// ---------------------------------------------------------------- XML

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
    if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
    return ENTITIES[e] ?? m
  })
}

export function parseXml(xml: string): PlistValue {
  // Tokens: <tag>, </tag>, <tag/>, and text between them.
  const re = /<(\/?)([A-Za-z]+)[^>]*?(\/?)>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>/g
  let pos = 0
  type Tok = { kind: 'open' | 'close' | 'empty'; tag: string; textBefore: string }
  const tokens: Tok[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(xml))) {
    const textBefore = xml.slice(pos, m.index)
    pos = re.lastIndex
    if (!m[2]) continue
    tokens.push({ kind: m[1] ? 'close' : m[3] ? 'empty' : 'open', tag: m[2], textBefore })
  }
  let i = 0
  const next = () => tokens[i++]

  const value = (t: Tok): PlistValue => {
    if (t.kind === 'empty') {
      switch (t.tag) {
        case 'true': return true
        case 'false': return false
        case 'dict': return {}
        case 'array': return []
        case 'string': case 'key': return ''
        case 'data': return new Uint8Array(0)
        default: return null
      }
    }
    switch (t.tag) {
      case 'plist': {
        const inner = next()
        const v = inner.kind === 'close' ? null : value(inner)
        return v
      }
      case 'dict': {
        const out: { [k: string]: PlistValue } = {}
        for (;;) {
          const k = next()
          if (!k || (k.kind === 'close' && k.tag === 'dict')) return out
          if (k.tag !== 'key') throw new Error(`plist: expected <key>, got <${k.tag}>`)
          const kc = k.kind === 'empty' ? '' : unescapeXml(next().textBefore)
          const v = next()
          out[kc] = value(v)
        }
      }
      case 'array': {
        const out: PlistValue[] = []
        for (;;) {
          const v = next()
          if (!v || (v.kind === 'close' && v.tag === 'array')) return out
          out.push(value(v))
        }
      }
      default: {
        const close = next()
        const text = close.textBefore
        switch (t.tag) {
          case 'string': return unescapeXml(text)
          case 'integer': return Number(text.trim())
          case 'real': return Number(text.trim())
          case 'date': return new Date(text.trim())
          case 'data': {
            const b = atob(text.replace(/\s+/g, ''))
            return Uint8Array.from(b, (c) => c.charCodeAt(0))
          }
          case 'true': return true
          case 'false': return false
          default: return unescapeXml(text)
        }
      }
    }
  }
  const first = next()
  if (!first) throw new Error('plist: empty document')
  return value(first)
}

// ---------------------------------------------------------------- binary

export function parseBinary(b: Uint8Array): PlistValue {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const t = b.length - 32
  const offsetSize = b[t + 6]
  const refSize = b[t + 7]
  const numObjects = Number(dv.getBigUint64(t + 8))
  const topObject = Number(dv.getBigUint64(t + 16))
  const tableOffset = Number(dv.getBigUint64(t + 24))

  const uint = (pos: number, size: number): number => {
    let n = 0
    for (let i = 0; i < size; i++) n = n * 256 + b[pos + i]
    return n
  }
  const offsets: number[] = new Array(numObjects)
  for (let i = 0; i < numObjects; i++) offsets[i] = uint(tableOffset + i * offsetSize, offsetSize)

  const cache = new Map<number, PlistValue>()
  const read = (ref: number, depth: number): PlistValue => {
    if (depth > 512) throw new Error('plist: nesting too deep')
    const cached = cache.get(ref)
    if (cached !== undefined) return cached
    let pos = offsets[ref]
    const marker = b[pos]
    const type = marker >> 4
    let info = marker & 0x0f
    const length = (): number => {
      if (info !== 0x0f) return info
      const m = b[pos + 1]
      const size = 1 << (m & 0x0f)
      const n = uint(pos + 2, size)
      pos += 1 + size
      return n
    }
    let v: PlistValue
    switch (type) {
      case 0x0:
        v = info === 0x8 ? false : info === 0x9 ? true : null
        break
      case 0x1: {
        const size = 1 << info
        if (size === 8) v = Number(dv.getBigInt64(pos + 1))
        else if (size === 16) v = Number(dv.getBigInt64(pos + 9))
        else v = uint(pos + 1, size)
        break
      }
      case 0x2:
        v = info === 2 ? dv.getFloat32(pos + 1) : dv.getFloat64(pos + 1)
        break
      case 0x3:
        v = new Date((978307200 + dv.getFloat64(pos + 1)) * 1000)
        break
      case 0x4: {
        const n = length()
        v = b.slice(pos + 1, pos + 1 + n)
        break
      }
      case 0x5: {
        const n = length()
        let s = ''
        for (let i = 0; i < n; i++) s += String.fromCharCode(b[pos + 1 + i])
        v = s
        break
      }
      case 0x6: {
        const n = length()
        let s = ''
        for (let i = 0; i < n; i++) s += String.fromCharCode(dv.getUint16(pos + 1 + i * 2))
        v = s
        break
      }
      case 0x8:
        v = uint(pos + 1, info + 1)
        break
      case 0xa: {
        const n = length()
        const arr: PlistValue[] = []
        for (let i = 0; i < n; i++) arr.push(read(uint(pos + 1 + i * refSize, refSize), depth + 1))
        v = arr
        break
      }
      case 0xd: {
        const n = length()
        const obj: { [k: string]: PlistValue } = {}
        for (let i = 0; i < n; i++) {
          const k = read(uint(pos + 1 + i * refSize, refSize), depth + 1)
          obj[String(k)] = read(uint(pos + 1 + (n + i) * refSize, refSize), depth + 1)
        }
        v = obj
        break
      }
      default:
        info = 0
        v = null
    }
    cache.set(ref, v)
    return v
  }
  return read(topObject, 0)
}
