import { $, el, html } from 'frame-js'

import { bytes, count, percent } from '../model/format.ts'
import type { PNode } from '../model/tree.ts'
import { bars } from './bars.ts'
import { squarify, type Rect } from './treemap-layout.ts'

const COLORED = 7

/** Colour of the i-th child in the current view: series slots, grey for folded items and the tail. */
export function colorFor(node: PNode, i: number): string {
  if (node.k === 'other' || i >= COLORED) return 'var(--series-other)'
  return `var(--series-${i + 1})`
}

function inkFor(node: PNode, i: number): string {
  return node.k !== 'other' && i === 3 ? 'var(--ink-on-yellow)' : 'var(--ink-on-fill)'
}

/** Up one level, skipping folders that only hold a single sub-folder. */
function upFrom(trail: PNode[]): PNode[] {
  let next = trail.slice(0, -1)
  while (next.length > 1 && (next[next.length - 1].c ?? []).filter((c) => c.s > 0).length === 1) next = next.slice(0, -1)
  return next
}

const pathOf = (trail: PNode[]) => trail.map((n) => n.n).filter(Boolean).join('/') || ''

/**
 * Treemap with drill-down, breadcrumb and a bar list of the current folder's contents
 * (the list doubles as the accessible table view of the treemap).
 */
export function explorer(root: PNode, opts: { onNavigate?: (path: string) => void } = {}) {
  let trail: PNode[] = [root]
  const element = el('div', { class: 'stack', style: '--gap: var(--space-3)' })
  const crumbs = el('nav', { class: 'crumbs cluster', 'aria-label': 'Folder' })
  const map = el('div', { class: 'treemap' })
  const tip = el('div', { class: 'tooltip', hidden: true, role: 'status' })
  const list = el('div', {})
  map.addChild(tip)
  element.addChild(crumbs, map, el('details', { class: 'disclosure', open: true }, el('summary', {}, 'Contents of this folder as a list'), list))

  /** Walks down while a folder holds only one sub-folder: one big box tells nothing. */
  const descend = (next: PNode[]) => {
    for (;;) {
      const kids = (next[next.length - 1].c ?? []).filter((c) => c.s > 0)
      if (kids.length === 1 && kids[0].c && !kids[0].k) next = [...next, kids[0]]
      else return next
    }
  }

  const go = (next: PNode[], auto = true) => {
    trail = auto ? descend(next) : next
    render()
    opts.onNavigate?.('/' + pathOf(trail))
  }

  const renderCrumbs = () => {
    crumbs.empty()
    trail.forEach((n, i) => {
      if (i > 0) crumbs.addChild(el('span', { class: 'sep', 'aria-hidden': 'true' }, '/'))
      const last = i === trail.length - 1
      crumbs.addChild(
        el('button', { type: 'button', 'aria-current': last ? 'location' : null }, i === 0 ? 'all volumes' : n.n).on('click', () => {
          if (!last) go(trail.slice(0, i + 1), false)
        }),
      )
    })
    if (trail.length > 1) {
      crumbs.addChild(el('span', { class: 'spacer' }), el('button', { type: 'button' }, '[up]').on('click', () => go(upFrom(trail), false)))
    }
  }

  const cur = () => trail[trail.length - 1]
  const kids = () => (cur().c ?? []).filter((c) => c.s > 0)

  const renderMap = () => {
    const node = cur()
    const children = kids()
    const w = Math.max(280, Math.round(map.clientWidth || 800))
    const h = Math.round(Math.min(520, Math.max(260, w * 0.55)))
    const rects = squarify(children.map((c) => c.s), { x: 0, y: 0, w, h })
    const cells = children.map((c, i) => cell(c, i, rects[i], node.s))
    const svg = html`<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="group" aria-label="Treemap of ${'/' + pathOf(trail)}">${cells}</svg>`
    $('svg', map)?.remove()
    map.insertAdjacentHTML('afterbegin', svg.toString())
  }

  const cell = (c: PNode, i: number, r: Rect, parentSize: number) => {
    const g = 1 // half gap
    const x = r.x + g
    const y = r.y + g
    const w = Math.max(0, r.w - 2 * g)
    const h = Math.max(0, r.h - 2 * g)
    const labelled = w > 56 && h > 34
    const chars = Math.floor((w - 10) / 7.3)
    const name = c.n.length > chars ? c.n.slice(0, Math.max(1, chars - 1)) + '…' : c.n
    let inner = html``
    if (c.c && w > 30 && h > 30) {
      const top = labelled ? 34 : 4
      const box = { x: x + 3, y: y + top, w: w - 6, h: h - top - 3 }
      if (box.w > 8 && box.h > 8) {
        const sub = c.c.filter((s) => s.s > 0)
        const rs = squarify(sub.map((s) => s.s), box)
        inner = html`${rs.map((s) => (s.w > 2 && s.h > 2 ? html`<rect class="tm-inner" x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" rx="2"></rect>` : null))}`
      }
    }
    const leaf = !c.c
    return html`<g class="tm-cell${leaf ? ' is-leaf' : ''}" data-i="${i}" tabindex="0" role="${leaf ? 'img' : 'button'}"
      aria-label="${c.n}, ${bytes(c.s)}, ${percent(c.s, parentSize)}${leaf ? '' : ', open'}">
      <rect class="tm-outer" x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${colorFor(c, i)}"></rect>
      ${inner}
      ${labelled ? html`<text x="${x + 6}" y="${y + 15}" fill="${inkFor(c, i)}">${name}</text><text class="tm-size" x="${x + 6}" y="${y + 28}" fill="${inkFor(c, i)}">${bytes(c.s)}</text>` : null}
    </g>`
  }

  const renderList = () => {
    const node = cur()
    const children = kids()
    list.empty()
    if (children.length === 0) {
      list.addChild(el('p', { class: 'muted' }, 'No sub-folders here: this folder only holds files.'))
      return
    }
    list.addChild(
      bars(
        children.map((c, i) => ({
          label: c.k === 'files' ? '(files directly in this folder)' : c.n,
          value: c.s,
          note: `${percent(c.s, node.s)} · ${count(c.f)} files`,
          color: colorFor(c, i),
          onClick: c.c ? () => go([...trail, c]) : undefined,
        })),
        (n) => bytes(n),
      ),
    )
  }

  const render = () => {
    renderCrumbs()
    renderMap()
    renderList()
    tip.attr('hidden', true)
  }

  // Interaction: event delegation on the treemap.
  const target = (e: Event) => (e.target as Element).closest?.('.tm-cell') as SVGGElement | null
  const childAt = (g: SVGGElement) => kids()[Number(g.getAttribute('data-i'))]
  const showTip = (g: SVGGElement, px: number, py: number) => {
    const c = childAt(g)
    if (!c) return
    const node = cur()
    tip.empty().addChild(
      el('strong', {}, c.k === 'files' ? `files in ${'/' + pathOf(trail)}` : '/' + [pathOf(trail), c.n].filter(Boolean).join('/')),
      el('div', {}, `${bytes(c.s)} · ${percent(c.s, node.s)} of this view`),
      el('div', { class: 'muted' }, `${count(c.f)} files${c.c ? ' · click to open' : ''}`),
    )
    tip.attr('hidden', false)
    const box = map.getBoundingClientRect()
    const tw = tip.getBoundingClientRect().width
    const left = Math.min(px + 14, box.width - tw - 4)
    tip.css({ left: `${Math.max(4, left)}px`, top: `${py + 14}px` })
  }
  map.on('pointermove', (e) => {
    const g = target(e)
    if (!g) return void tip.attr('hidden', true)
    const box = map.getBoundingClientRect()
    showTip(g, e.clientX - box.left, e.clientY - box.top)
  })
  map.on('pointerleave', () => tip.attr('hidden', true))
  map.on('focusin', (e) => {
    const g = target(e)
    if (!g) return
    const box = map.getBoundingClientRect()
    const r = g.getBoundingClientRect()
    showTip(g, r.left - box.left, r.top - box.top + Math.min(r.height, 30))
  })
  map.on('focusout', () => tip.attr('hidden', true))
  const open = (g: SVGGElement | null) => {
    if (!g) return
    const c = childAt(g)
    if (c?.c) {
      go([...trail, c])
      ;($('.tm-cell', map) as SVGGElement | undefined)?.focus()
    }
  }
  map.on('click', (e) => open(target(e)))
  map.on('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      open(target(e))
    } else if (e.key === 'Backspace' && trail.length > 1) {
      e.preventDefault()
      go(upFrom(trail), false)
    }
  })

  let lastWidth = 0
  const ro = new ResizeObserver(() => {
    const w = Math.round(map.clientWidth)
    if (w && Math.abs(w - lastWidth) > 8) {
      lastWidth = w
      renderMap()
    }
  })
  ro.observe(map)

  /** Opens the folder at `path` (e.g. /private/var/mobile), as far as the pruned tree goes. */
  const openPath = (path: string) => {
    const next = [root]
    for (const seg of path.split('/').filter(Boolean)) {
      const c = next[next.length - 1].c?.find((x) => x.n === seg && !x.k)
      if (!c) break
      next.push(c)
    }
    go(next)
  }

  trail = descend(trail)
  render()
  return { element, openPath, destroy: () => ro.disconnect() }
}
