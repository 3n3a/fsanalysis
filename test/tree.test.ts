import { describe, expect, it } from 'vitest'

import { prune, topFolders, Tree } from '../src/model/tree.ts'
import { squarify } from '../src/components/treemap-layout.ts'

describe('Tree', () => {
  it('aggregates sizes and counts', () => {
    const t = new Tree()
    t.add('/a/b/1', 10)
    t.add('/a/b/2', 20)
    t.add('/a/c/3', 5)
    t.add('/top', 1)
    const root = t.finalize()
    expect(root.size).toBe(36)
    expect(root.files).toBe(4)
    expect(root.children!.get('a')!.size).toBe(35)
    expect(root.fileBytes).toBe(1)
  })

  it('prunes small children into (other) and keeps totals', () => {
    const t = new Tree()
    t.add('/big/f', 1000)
    for (let i = 0; i < 50; i++) t.add(`/small${i}/f`, 1)
    const p = prune(t.finalize(), { minShare: 0.01, maxChildren: 10, maxDepth: 5 })
    expect(p.c!.map((c) => c.n)).toEqual(['big', '(50 smaller)'])
    expect(p.c!.reduce((n, c) => n + c.s, 0)).toBe(p.s)
  })

  it('lists top folders per depth', () => {
    const t = new Tree()
    t.add('/a/b/f', 3)
    t.add('/a/c/f', 4)
    const rows = topFolders(t.finalize(), 3)
    expect(rows.filter((r) => r.depth === 2).map((r) => r.path)).toEqual(['/a/c', '/a/b'])
  })
})

describe('squarify', () => {
  it('fills the rectangle exactly', () => {
    const values = [500, 300, 120, 50, 20, 10]
    const rects = squarify(values, { x: 0, y: 0, w: 300, h: 200 })
    const area = rects.reduce((n, r) => n + r.w * r.h, 0)
    expect(area).toBeCloseTo(300 * 200, 6)
    for (const [i, r] of rects.entries()) expect(r.w * r.h).toBeCloseTo((values[i] / 1000) * 60000, 6)
  })
})
