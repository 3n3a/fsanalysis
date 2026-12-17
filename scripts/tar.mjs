// Minimal ustar writer for fixtures and tests. Long names use a PAX header.
const enc = new TextEncoder()

function header(name, size, type = '0') {
  const h = new Uint8Array(512)
  const put = (s, off, len) => h.set(enc.encode(s).subarray(0, len), off)
  put(name, 0, 100)
  put('0000644\0', 100, 8)
  put('0000000\0', 108, 8)
  put('0000000\0', 116, 8)
  put(size.toString(8).padStart(11, '0') + '\0', 124, 12)
  put('00000000000\0', 136, 12)
  put('        ', 148, 8)
  put(type, 156, 1)
  put('ustar\0', 257, 6)
  put('00', 263, 2)
  let sum = 0
  for (const b of h) sum += b
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8)
  return h
}

const pad = (n) => new Uint8Array((512 - (n % 512)) % 512)

/** files: [{ name, data: Uint8Array | string }] → tar bytes as an array of chunks */
export function tarChunks(files) {
  const out = []
  for (const f of files) {
    const data = typeof f.data === 'string' ? enc.encode(f.data) : f.data
    let name = f.name
    if (enc.encode(name).length > 100) {
      const rec = ` path=${name}\n`
      let len = rec.length + 2
      while (String(len).length + rec.length !== len) len = String(len).length + rec.length
      const pax = enc.encode(`${len}${rec}`)
      out.push(header('PaxHeader', pax.length, 'x'), pax, pad(pax.length))
      name = name.slice(-99)
    }
    out.push(header(name, data.length), data, pad(data.length))
  }
  out.push(new Uint8Array(1024))
  return out
}

export function tarBytes(files) {
  const chunks = tarChunks(files)
  const total = chunks.reduce((n, c) => n + c.length, 0)
  const buf = new Uint8Array(total)
  let o = 0
  for (const c of chunks) {
    buf.set(c, o)
    o += c.length
  }
  return buf
}
