/** Bytes as iOS shows them: decimal units (1 GB = 1000³ bytes). */
export function bytes(n: number, digits = 1): string {
  if (!Number.isFinite(n)) return '–'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = Math.abs(n)
  while (v >= 1000 && i < units.length - 1) {
    v /= 1000
    i++
  }
  const s = i === 0 ? String(Math.round(v)) : v.toFixed(v >= 100 ? 0 : digits)
  return `${n < 0 ? '-' : ''}${s} ${units[i]}`
}

export function count(n: number): string {
  return n.toLocaleString('en-US')
}

export function percent(part: number, whole: number): string {
  if (!whole) return '–'
  const p = (part / whole) * 100
  return p < 0.1 && p > 0 ? '<0.1 %' : `${p.toFixed(p >= 10 ? 0 : 1)} %`
}
