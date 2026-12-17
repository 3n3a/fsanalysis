import { el } from 'frame-js'

export interface BarRow {
  label: string
  value: number
  /** Text after the value, e.g. a percentage. */
  note?: string
  /** CSS colour for bar and swatch; default series 1. */
  color?: string
  title?: string
  onClick?: () => void
}

/** Horizontal bar list: one series, sorted by the caller, scaled to the largest value. */
export function bars(rows: BarRow[], format: (n: number) => string, max = Math.max(1, ...rows.map((r) => r.value))): HTMLElement {
  const root = el('div', { class: 'bars', role: 'list' })
  for (const r of rows) {
    const style = r.color ? `--bar-color: ${r.color}` : null
    const labelChildren = [el('span', { class: 'swatch', 'aria-hidden': 'true', style }), el('span', { title: r.title ?? r.label }, r.label)]
    const label = r.onClick
      ? el('button', { type: 'button', class: 'bars-label' }, ...labelChildren).on('click', r.onClick)
      : el('div', { class: 'bars-label' }, ...labelChildren)
    const pct = Math.max(0, Math.min(100, (r.value / max) * 100))
    root.addChild(
      el(
        'div',
        { class: `bars-row${r.onClick ? ' is-link' : ''}`, role: 'listitem' },
        label,
        el('div', { class: 'bars-track', 'aria-hidden': 'true' }, el('div', { class: 'bars-fill', style: `width: ${pct}%${style ? `; ${style}` : ''}` })),
        el('div', { class: 'bars-value' }, format(r.value), r.note ? el('small', {}, r.note) : ''),
      ),
    )
  }
  return root
}
