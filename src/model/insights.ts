/** Path-based buckets and the discardedCaches check, fed one file at a time while parsing. */

export interface Category {
  key: string
  label: string
  hint: string
  bytes: number
  files: number
}

interface Rule {
  key: string
  label: string
  hint: string
  test: (p: string) => boolean
}

// First match wins, so the specific rules come first.
const RULES: Rule[] = [
  {
    key: 'discarded',
    label: 'Discarded app caches',
    hint: 'Caches iOS already took away from apps but has not deleted. Should be close to zero.',
    test: (p) => p.includes('discardedCaches/'),
  },
  {
    key: 'assets',
    label: 'System assets',
    hint: 'Downloaded iOS components: Siri voices, fonts, language models, update files.',
    test: (p) => p.includes('/MobileAsset/') || p.includes('/MobileSoftwareUpdate/') || p.includes('/PreinstalledAssets/'),
  },
  {
    key: 'caches',
    label: 'Caches',
    hint: 'Library/Caches of apps and the system. iOS deletes these when space runs low.',
    test: (p) => p.includes('/Library/Caches/') || p.includes('/com.apple.cache_delete/'),
  },
  { key: 'tmp', label: 'Temporary files', hint: 'tmp folders. Safe to lose, usually small.', test: (p) => p.includes('/tmp/') },
  {
    key: 'logs',
    label: 'Logs & diagnostics',
    hint: 'Logs, crash and analytics reports, and these snapshots.',
    test: (p) => p.includes('/Logs/') || p.includes('/DiagnosticReports/') || p.includes('/diagnostics/'),
  },
  {
    key: 'photos',
    label: 'Photos library',
    hint: 'Originals (DCIM) and the Photos database, thumbnails and edits (PhotoData).',
    test: (p) => p.includes('/Media/DCIM/') || p.includes('/Media/PhotoData/'),
  },
  { key: 'messages', label: 'Messages', hint: 'Messages database and attachments.', test: (p) => p.includes('/Library/SMS/') },
  {
    key: 'appbin',
    label: 'App binaries',
    hint: 'The installed apps themselves.',
    test: (p) => p.includes('/Containers/Bundle/Application/') || p.startsWith('/private/var/containers/Bundle/'),
  },
  {
    key: 'appdata',
    label: 'App documents & data',
    hint: 'Everything apps keep in their containers and app groups, without caches.',
    test: (p) => p.includes('/Containers/Data/') || p.includes('/Containers/Shared/AppGroup/'),
  },
]

const BUNDLE_ID = /^[A-Za-z0-9-]+(\.[A-Za-z0-9_-]+){2,}$/

export interface Discarded {
  /** Bundle id (or the folder name when none is found). */
  name: string
  bytes: number
  files: number
  /** How many separate folders hold this app's discarded cache. */
  copies: number
}

export interface BigFile {
  path: string
  size: number
}

export class Insights {
  private cats = new Map<string, Category>()
  private discarded = new Map<string, { bytes: number; files: number; copies: Set<string> }>()
  private big: BigFile[] = []
  private bigMin = 0

  private bigLimit: number

  constructor(bigLimit = 100) {
    this.bigLimit = bigLimit
    for (const r of RULES) this.cats.set(r.key, { key: r.key, label: r.label, hint: r.hint, bytes: 0, files: 0 })
  }

  file(path: string, size: number): void {
    for (const r of RULES) {
      if (r.test(path)) {
        const c = this.cats.get(r.key)!
        c.bytes += size
        c.files++
        if (r.key === 'discarded') this.addDiscarded(path, size)
        break
      }
    }
    if (size > this.bigMin || this.big.length < this.bigLimit) {
      this.big.push({ path, size })
      if (this.big.length >= this.bigLimit * 4) this.trimBig()
    }
  }

  private trimBig(): void {
    this.big.sort((a, b) => b.size - a.size)
    this.big.length = Math.min(this.big.length, this.bigLimit)
    this.bigMin = this.big.length >= this.bigLimit ? this.big[this.big.length - 1].size : 0
  }

  private addDiscarded(path: string, size: number): void {
    const idx = path.indexOf('discardedCaches/')
    const segs = path.slice(idx + 'discardedCaches/'.length).split('/')
    segs.pop() // the file name
    let at = segs.findIndex((s) => BUNDLE_ID.test(s))
    if (at === -1) at = 0
    const name = segs[at] ?? '(loose files)'
    const copyKey = segs.slice(0, at + 1).join('/')
    let d = this.discarded.get(name)
    if (!d) {
      d = { bytes: 0, files: 0, copies: new Set() }
      this.discarded.set(name, d)
    }
    d.bytes += size
    d.files++
    d.copies.add(copyKey)
  }

  categories(): Category[] {
    return [...this.cats.values()]
  }

  discardedByApp(): Discarded[] {
    return [...this.discarded]
      .map(([name, d]) => ({ name, bytes: d.bytes, files: d.files, copies: d.copies.size }))
      .sort((a, b) => b.bytes - a.bytes)
  }

  largestFiles(): BigFile[] {
    this.trimBig()
    return this.big.slice()
  }
}
