export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Squarified treemap (Bruls, Huizing, van Wijk). `values` should be sorted largest first;
 * returns one rectangle per value, in the same order, filling `box` exactly.
 */
export function squarify(values: number[], box: Rect): Rect[] {
  const total = values.reduce((a, b) => a + b, 0)
  const out: Rect[] = values.map(() => ({ x: box.x, y: box.y, w: 0, h: 0 }))
  if (total <= 0 || box.w <= 0 || box.h <= 0) return out
  const scale = (box.w * box.h) / total
  const areas = values.map((v) => v * scale)

  let { x, y, w, h } = box
  let i = 0
  while (i < areas.length) {
    const side = Math.min(w, h)
    // Grow the row while the worst aspect ratio improves.
    let j = i
    let sum = 0
    let worst = Infinity
    while (j < areas.length) {
      const a = areas[j]
      const s = sum + a
      const maxA = Math.max(areas[i], a)
      const minA = Math.min(areas[j], areas[i])
      const r = Math.max((side * side * maxA) / (s * s), (s * s) / (side * side * Math.max(minA, 1e-12)))
      if (r > worst && j > i) break
      worst = r
      sum = s
      j++
    }
    // Lay out areas[i..j) along the short side.
    const thick = sum / side
    let off = 0
    for (let k = i; k < j; k++) {
      const len = side === 0 ? 0 : areas[k] / thick
      out[k] = w >= h ? { x, y: y + off, w: thick, h: len } : { x: x + off, y, w: len, h: thick }
      off += len
    }
    if (w >= h) {
      x += thick
      w -= thick
    } else {
      y += thick
      h -= thick
    }
    i = j
  }
  return out
}
