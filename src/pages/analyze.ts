import { $, el, html, Page, store, table } from 'frame-js'

import { bars } from '../components/bars.ts'
import { explorer } from '../components/explorer.ts'
import { bytes, count, percent } from '../model/format.ts'
import type { BigFile, Discarded } from '../model/insights.ts'
import type { FolderRow } from '../model/tree.ts'
import type { AppRow, Progress, Result, SystemRow } from '../parse/analyze.ts'
import type { WorkerOut } from '../worker/parse.worker.ts'

type State =
  | { kind: 'idle' }
  | { kind: 'busy'; name: string; progress?: Progress }
  | { kind: 'error'; name: string; message: string }
  | { kind: 'done'; result: Result }

/** Kept outside the page so the result survives a visit to the guide. */
const state = store<State>({ kind: 'idle' })
let worker: Worker | undefined

/** Size from which discarded caches count as a problem. */
const DISCARDED_ALERT = 1e9

function start(file: File) {
  worker?.terminate()
  worker = new Worker(new URL('../worker/parse.worker.ts', import.meta.url), { type: 'module' })
  state.set({ kind: 'busy', name: file.name })
  worker.onmessage = (e: MessageEvent<WorkerOut>) => {
    const msg = e.data
    if (msg.type === 'progress') state.set({ kind: 'busy', name: file.name, progress: msg.progress })
    else if (msg.type === 'done') {
      state.set({ kind: 'done', result: msg.result })
      worker?.terminate()
      worker = undefined
    } else {
      state.set({ kind: 'error', name: file.name, message: msg.message })
      worker?.terminate()
      worker = undefined
    }
  }
  worker.onerror = (e) => {
    state.set({ kind: 'error', name: file.name, message: e.message || 'The analysis crashed. Is the file too large for this device?' })
    worker?.terminate()
    worker = undefined
  }
  worker.postMessage({ file })
}

function cancel() {
  worker?.terminate()
  worker = undefined
  state.set({ kind: 'idle' })
}

export class AnalyzePage extends Page {
  private unsubscribe?: () => void
  private cleanups: (() => void)[] = []
  private shown?: State

  render() {
    return html`
      <section class="page container stack">
        <header class="page-head">
          <h1>What fills your iPhone</h1>
          <p class="lede">
            Drop the filesystem snapshot from your iPhone (<code>FilesystemMeta….fsmeta.tgz</code>) and see which folders,
            apps and caches use the space, including what hides in “System Data”. The file is read in this browser
            tab and never uploaded.
          </p>
          <p><a href="#guide">No snapshot yet? Here is how to make one (5 minutes) →</a></p>
        </header>
        <div id="drop"></div>
        <div id="results" class="stack" style="--gap: var(--space-8)"></div>
      </section>`
  }

  postRender() {
    this.unsubscribe = state.subscribe((s) => this.show(s))
  }

  destroy() {
    this.unsubscribe?.()
    this.cleanups.forEach((f) => f())
  }

  private show(s: State) {
    const drop = $('#drop', this.outlet)!
    const results = $('#results', this.outlet)!
    // Progress ticks only update the progress bar.
    if (s.kind === 'busy' && this.shown?.kind === 'busy') {
      this.updateProgress(s)
      this.shown = s
      return
    }
    this.shown = s
    this.cleanups.forEach((f) => f())
    this.cleanups = []
    drop.empty()
    results.empty()

    if (s.kind === 'busy') {
      drop.addChild(
        el('div', { class: 'card stack', style: '--gap: var(--space-3)', 'aria-live': 'polite' },
          el('div', { class: 'cluster' }, el('span', { class: 'spinner', 'aria-hidden': 'true' }), el('strong', { class: 'truncate' }, `Reading ${s.name}`), el('span', { class: 'spacer' }),
            el('button', { type: 'button', class: 'button button-sm' }, 'Cancel').on('click', cancel)),
          el('progress', { class: 'progress', max: 1, value: 0 }),
          el('p', { class: 'muted tabular-nums', id: 'progress-text' }, 'Starting…'),
        ),
      )
      this.updateProgress(s)
      return
    }
    drop.addChild(this.dropzone(s.kind === 'done'))
    if (s.kind === 'error') {
      results.addChild(
        el('div', { class: 'card callout is-critical', role: 'alert' },
          el('span', { class: 'callout-icon', 'aria-hidden': 'true' }, '[!]'),
          el('div', { class: 'stack', style: '--gap: var(--space-1)' },
            el('strong', {}, `Could not read ${s.name}`),
            el('p', {}, s.message),
            el('p', { class: 'muted' }, 'Pick the file that starts with FilesystemMeta and ends in .fsmeta.tgz (or .fsmeta.gz), exactly as the iPhone saved it. Do not unzip or rename it.'),
          ),
        ),
      )
    }
    if (s.kind === 'done') this.renderResult(results, s.result)
  }

  private updateProgress(s: Extract<State, { kind: 'busy' }>) {
    const p = s.progress
    if (!p) return
    const bar = $('progress', this.outlet) as HTMLProgressElement | undefined
    if (bar) bar.value = p.total ? p.read / p.total : 0
    $('#progress-text', this.outlet)?.setText(
      `${bytes(p.read)} of ${bytes(p.total)} read · ${count(p.files)} files listed · ${p.entry.split('/').pop()}`,
    )
  }

  private dropzone(compact: boolean): HTMLElement {
    const input = el('input', { type: 'file', accept: '.gz,.tgz,.fsmeta,.tar,.fslisting,application/gzip,application/x-gzip', 'aria-label': 'Choose snapshot file' })
    const zone = el('label', { class: 'dropzone', style: compact ? 'min-height: 0; padding: var(--space-4)' : null },
      el('strong', {}, compact ? 'Analyze another snapshot' : 'Drop the .fsmeta.tgz here'),
      el('span', { class: 'muted' }, compact ? 'Drop a file or tap to choose' : 'or tap to choose it from Files'),
      input,
    )
    input.on('change', () => {
      const f = input.files?.[0]
      if (f) start(f)
    })
    zone.on('dragover', (e) => {
      e.preventDefault()
      zone.addClass('is-over')
    })
    zone.on('dragleave', () => zone.removeClass('is-over'))
    zone.on('drop', (e) => {
      e.preventDefault()
      zone.removeClass('is-over')
      const f = e.dataTransfer?.files?.[0]
      if (f) start(f)
    })
    return zone
  }

  private renderResult(root: Element, r: Result) {
    if (r.totalFiles === 0) {
      root.addChild(
        el('div', { class: 'card callout is-critical', role: 'alert' },
          el('span', { class: 'callout-icon', 'aria-hidden': 'true' }, '[!]'),
          el('div', { class: 'stack', style: '--gap: var(--space-1)' },
            el('strong', {}, 'No file listings found in this file'),
            el('p', {}, 'The file was read, but none of its parts looked like a filesystem listing. The details below show what it contained.'),
          ),
        ),
        this.details(r),
      )
      return
    }
    const discardedTotal = r.discarded.reduce((n, d) => n + d.bytes, 0)

    // Headline tiles
    const used = r.volumes.reduce((n, v) => n + (v.used ?? 0), 0)
    root.addChild(
      el('div', { class: 'grid tiles' },
        tile('Listed in the snapshot', bytes(r.totalBytes), used ? `iOS reports ${bytes(used)} used on these volumes` : `${r.volumes.length} volume${r.volumes.length === 1 ? '' : 's'}`),
        tile('Files', count(r.totalFiles), `${r.volumes.length} volume${r.volumes.length === 1 ? '' : 's'}`),
        tile('Largest file', bytes(r.largestFiles[0]?.size ?? 0), r.largestFiles[0]?.path.split('/').pop() ?? ''),
        tile('Discarded caches', bytes(discardedTotal), discardedTotal >= DISCARDED_ALERT ? 'Stuck: see below' : 'Normal (close to zero)'),
      ),
    )

    if (discardedTotal >= DISCARDED_ALERT) root.addChild(this.discardedAlert(r.discarded, discardedTotal))

    // Categories
    const cats = r.categories.filter((c) => c.bytes > 0).sort((a, b) => b.bytes - a.bytes)
    const catSum = cats.reduce((n, c) => n + c.bytes, 0)
    const rest = r.totalBytes - catSum
    root.addChild(
      section('Where the space goes', 'Files grouped by what they are, from their paths. Hover a label for what it means.',
        bars(
          [
            ...cats.map((c) => ({ label: c.label, value: c.bytes, title: c.hint, note: `${percent(c.bytes, r.totalBytes)} · ${count(c.files)} files` })),
            ...(rest > 0 ? [{ label: 'Everything else', value: rest, title: 'System files and anything not matched above', note: percent(rest, r.totalBytes), color: 'var(--series-other)' }] : []),
          ],
          (n) => bytes(n),
        ),
      ),
    )

    // Treemap
    const ex = explorer(r.tree)
    this.cleanups.push(ex.destroy)
    root.addChild(section('Explore folders', 'Each box is a folder, sized by what it holds. Click a box (or press Enter) to open it.', ex.element))

    // Volumes
    if (r.volumes.length) {
      const vmax = Math.max(...r.volumes.map((v) => Math.max(v.used ?? 0, v.listedBytes)))
      root.addChild(
        section('Volumes', 'One listing per volume. “Used” is what iOS reported for the volume when the snapshot was taken.',
          bars(
            r.volumes.map((v) => ({
              label: v.mount || v.name,
              title: v.name,
              value: v.listedBytes,
              note: `${count(v.files)} files${v.used ? ` · used ${bytes(v.used)}` : ''}`,
              onClick: v.mount ? () => ex.openPath(v.mount) : undefined,
            })),
            (n) => bytes(n),
            vmax,
          ),
        ),
      )
    }

    root.addChild(this.foldersTable(r.folders))
    if (r.system.length) root.addChild(this.systemSection(r.system))
    if (r.apps.length) root.addChild(this.appsTable(r.apps))
    root.addChild(this.filesTable(r.largestFiles))
    root.addChild(this.details(r))
  }

  private discardedAlert(list: Discarded[], total: number): HTMLElement {
    const top = list[0]
    return el('div', { class: 'card callout is-critical', role: 'alert' },
      el('span', { class: 'callout-icon', 'aria-hidden': 'true' }, '[!]'),
      el('div', { class: 'stack', style: '--gap: var(--space-3)' },
        el('strong', {}, `${bytes(total)} of discarded caches are stuck on this iPhone`),
        el('p', {}, `iOS took these caches away from apps but could not delete them. The largest is ${top.name}: ${bytes(top.bytes)} in ${count(top.copies)} copies. This is the System Data bug in iOS 18.4 and later. Deleting the app does not free the space.`),
        bars(list.slice(0, 8).map((d) => ({ label: d.name, value: d.bytes, note: `${count(d.copies)} copies · ${count(d.files)} files`, color: 'var(--status-critical)' })), (n) => bytes(n)),
        el('p', {}, el('a', { href: '#guide?s=discarded' }, 'How to get the space back →')),
      ),
    )
  }

  private foldersTable(rows: FolderRow[]): HTMLElement {
    const maxDepth = Math.max(1, ...rows.map((r) => r.depth))
    const depthSel = el('select', { class: 'input', style: 'width: auto', 'aria-label': 'Folder depth' },
      ...Array.from({ length: maxDepth }, (_, i) => el('option', { value: i + 1, selected: i + 1 === Math.min(7, maxDepth) }, `depth ${i + 1}`)),
    )
    const t = table<FolderRow>({
      columns: [
        { key: 'path', label: 'Folder', sortable: true, render: (r) => el('code', { class: 'path' }, r.path) },
        { key: 'size', label: 'Size', sortable: true, class: 'tabular-nums nowrap', render: (r) => bytes(r.size) },
        { key: 'files', label: 'Files', sortable: true, class: 'tabular-nums nowrap', render: (r) => count(r.files) },
      ],
      pageSize: 15,
      pageSizes: [15, 50, 100],
      filter: { placeholder: 'Filter folders' },
      toolbar: [depthSel],
      key: (r) => r.path,
    })
    const apply = () => t.setRows(rows.filter((r) => r.depth === Number(depthSel.value)))
    depthSel.on('change', apply)
    apply()
    const exportBtn = el('button', { type: 'button', class: 'button button-sm' }, 'Download CSV').on('click', () => {
      const csv = ['path,depth,bytes,files', ...rows.map((r) => `"${r.path.replace(/"/g, '""')}",${r.depth},${r.size},${r.files}`)].join('\n')
      download('fsanalysis-folders.csv', csv, 'text/csv')
    })
    return section('Largest folders', 'The biggest folders at one depth (7 reaches into app containers). Sort or filter the table.', t.element, exportBtn)
  }

  private systemSection(rows: SystemRow[]): HTMLElement {
    const hints: Record<string, string> = {
      iOS: 'The operating system itself, as Settings → General → iPhone Storage shows it.',
      'System Data': 'Caches, logs, assets and other data iOS does not attribute to an app. Stuck discarded caches end up here.',
    }
    return section('iOS and System Data', 'As iOS reports them in SpaceAttributionSnapshot.plist: the iOS and System Data rows of Settings → General → iPhone Storage. Not counted as apps.',
      bars(rows.map((r) => ({ label: r.label, value: r.bytes, title: hints[r.label] ?? r.id, color: 'var(--series-other)' })), (n) => bytes(n)),
    )
  }

  private appsTable(apps: AppRow[]): HTMLElement {
    const t = table<AppRow>({
      columns: [
        { key: 'id', label: 'App', sortable: true, render: (r) => el('code', { class: 'path' }, r.id) },
        { key: 'fixed', label: 'App size', sortable: true, class: 'tabular-nums nowrap', render: (r) => bytes(r.fixed) },
        { key: 'data', label: 'Documents & data', sortable: true, class: 'tabular-nums nowrap', render: (r) => bytes(r.data) },
        { key: 'total', label: 'Total', sortable: true, class: 'tabular-nums nowrap', render: (r) => bytes(r.total) },
      ],
      pageSize: 15,
      pageSizes: [15, 50, 100],
      filter: { placeholder: 'Filter apps' },
      key: (r) => r.id,
    })
    t.setRows(apps)
    return section('Apps', 'App sizes as iOS counts them (from SpaceAttributionSnapshot.plist, as in Settings → General → iPhone Storage).', t.element)
  }

  private filesTable(files: BigFile[]): HTMLElement {
    const t = table<BigFile>({
      columns: [
        { key: 'path', label: 'File', sortable: true, render: (r) => el('code', { class: 'path' }, r.path) },
        { key: 'size', label: 'Size', sortable: true, class: 'tabular-nums nowrap', render: (r) => bytes(r.size) },
      ],
      pageSize: 10,
      pageSizes: [10, 50, 100],
      filter: { placeholder: 'Filter files' },
      key: (r) => r.path,
    })
    t.setRows(files)
    return section('Largest files', 'The 100 biggest single files.', t.element)
  }

  private details(r: Result): HTMLElement {
    const exportBtn = el('button', { type: 'button', class: 'button button-sm' }, 'Download results as JSON').on('click', () =>
      download('fsanalysis-result.json', JSON.stringify(r, null, 2), 'application/json'),
    )
    return el('details', { class: 'disclosure' },
      el('summary', {}, 'About this file'),
      el('div', { class: 'stack', style: '--gap: var(--space-3)' },
        el('p', { class: 'muted' }, `${r.fileName} · ${bytes(r.compressedBytes)} compressed · read in ${(r.durationMs / 1000).toFixed(1)} s`),
        el('ul', {}, ...r.entries.map((e) => el('li', {}, el('code', { class: 'path' }, e.name), ` · ${e.kind}`, e.size ? ` · ${bytes(e.size)}` : '', ` · ${label(e.use)}`, e.note ? ` (${e.note})` : ''))),
        el('p', { class: 'muted' }, `${count(r.dirsSkipped)} folder rows skipped (their files are counted). ${count(r.skippedLines)} lines not understood.`),
        r.skippedSample.length ? el('pre', { class: 'card scroll' }, r.skippedSample.join('\n')) : '',
        el('div', {}, exportBtn),
      ),
    )
  }
}

const label = (use: string) => ({ listing: 'read as file listing', plist: 'read as app sizes', archive: 'unpacked', ignored: 'not used' })[use] ?? use

function tile(labelText: string, value: string, note: string): HTMLElement {
  return el('div', { class: 'card tile' },
    el('span', { class: 'tile-label' }, labelText),
    el('span', { class: 'tile-value' }, value),
    el('span', { class: 'tile-note truncate', title: note }, note),
  )
}

function section(title: string, hint: string, ...body: Node[]): HTMLElement {
  return el('section', { class: 'stack', style: '--gap: var(--space-3)' },
    el('div', { class: 'stack', style: '--gap: var(--space-1)' }, el('h2', { class: 'section-title' }, title), el('p', { class: 'muted' }, hint)),
    ...body,
  )
}

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = el('a', { href: url, download: name })
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
