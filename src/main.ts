import 'frame-css'
import './styles.css'

import { $, html, HashRouter, sidebar } from 'frame-js'

import { AnalyzePage } from './pages/analyze.ts'
import { GuidePage } from './pages/guide.ts'

const titles: Record<string, string> = {
  analyze: 'Analyze',
  guide: 'Get the snapshot',
}

$('#app')!.html(html`
  <div class="app-shell">
    <header class="app-header">
      <button class="app-sidebar-toggle" type="button" aria-controls="sidebar" aria-expanded="false">[menu]</button>
      <a class="brand" href="#analyze">fsanalysis</a>
      <div class="spacer"></div>
      <span class="muted hide-mobile">runs locally · nothing is uploaded</span>
    </header>

    <aside class="app-sidebar" id="sidebar">
      <nav class="app-nav" aria-label="Main">
        <p class="app-nav-label">// storage</p>
        <a href="#analyze">${titles.analyze}</a>
        <a href="#guide">${titles.guide}</a>
      </nav>
    </aside>
    <div class="app-backdrop"></div>

    <main class="app-main" id="output"></main>
    <footer class="app-footer cluster">
      <span>fsanalysis v${__APP_VERSION__}</span>
      <span class="spacer"></span>
      <span>Your snapshot never leaves this browser.</span>
    </footer>
  </div>`)

sidebar('.app-shell', { labels: { open: '[menu]', close: '[close]' } })

new HashRouter('#output', {
  fallback: 'analyze',
  onChange: (page) => {
    document.title = `${titles[page] ?? page} · fsanalysis`
    window.scrollTo(0, 0)
  },
})
  .registerRoute('analyze', AnalyzePage)
  .registerRoute('guide', GuidePage)
  .start()
