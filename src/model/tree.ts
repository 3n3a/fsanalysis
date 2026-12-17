/** Folder tree with sizes. Files are not stored as nodes, only counted into their folder. */
export interface Dir {
  name: string
  children: Map<string, Dir> | undefined
  /** Bytes and count of the files directly in this folder. */
  fileBytes: number
  fileCount: number
  /** Totals including sub-folders; set by `finalize()`. */
  size: number
  files: number
}

export function newDir(name: string): Dir {
  return { name, children: undefined, fileBytes: 0, fileCount: 0, size: 0, files: 0 }
}

export class Tree {
  readonly root = newDir('/')
  /** Last folder touched: listings are mostly sorted, so consecutive files share it. */
  private lastDirPath = ''
  private lastDir: Dir = this.root

  /** Adds one file. `path` is absolute, e.g. /private/var/mobile/a/b.jpg */
  add(path: string, size: number): void {
    const slash = path.lastIndexOf('/')
    const dirPath = slash <= 0 ? '' : path.slice(0, slash)
    const dir = dirPath === this.lastDirPath ? this.lastDir : this.dir(dirPath)
    dir.fileBytes += size
    dir.fileCount++
  }

  /** Finds or creates the folder at `dirPath` ('' is the root). */
  dir(dirPath: string): Dir {
    let node = this.root
    if (dirPath) {
      let start = dirPath.charCodeAt(0) === 47 ? 1 : 0
      while (start <= dirPath.length) {
        let end = dirPath.indexOf('/', start)
        if (end === -1) end = dirPath.length
        if (end > start) {
          const seg = dirPath.slice(start, end)
          node.children ??= new Map()
          let next = node.children.get(seg)
          if (!next) {
            next = newDir(seg)
            node.children.set(seg, next)
          }
          node = next
        }
        start = end + 1
      }
    }
    this.lastDirPath = dirPath
    this.lastDir = node
    return node
  }

  /** Computes `size` and `files` for every folder. */
  finalize(): Dir {
    // Iterative post-order: deep trees must not overflow the stack.
    const stack: [Dir, boolean][] = [[this.root, false]]
    while (stack.length) {
      const [d, visited] = stack.pop()!
      if (!visited) {
        stack.push([d, true])
        if (d.children) for (const c of d.children.values()) stack.push([c, false])
      } else {
        let size = d.fileBytes
        let files = d.fileCount
        if (d.children) for (const c of d.children.values()) {
          size += c.size
          files += c.files
        }
        d.size = size
        d.files = files
      }
    }
    return this.root
  }
}

/** Compact tree sent to the UI. */
export interface PNode {
  /** Name; '' for the root. */
  n: string
  /** Bytes, file count. */
  s: number
  f: number
  c?: PNode[]
  /** 'files' = the loose files of the parent folder, 'other' = folded small items. */
  k?: 'files' | 'other'
  /** Number of folded items for k = 'other'. */
  o?: number
}

export interface PruneOptions {
  /** Hide nodes below this share of the whole tree. */
  minShare: number
  maxChildren: number
  maxDepth: number
}

export const defaultPrune: PruneOptions = { minShare: 0.0002, maxChildren: 40, maxDepth: 24 }

/** Keeps the big folders and folds the rest into '(other)' nodes, so the UI gets a small tree. */
export function prune(root: Dir, opts: PruneOptions = defaultPrune): PNode {
  const min = Math.max(1, root.size * opts.minShare)
  const walk = (d: Dir, depth: number): PNode => {
    const node: PNode = { n: d.name === '/' ? '' : d.name, s: d.size, f: d.files }
    if (depth >= opts.maxDepth) return node
    const items: (Dir | 'files')[] = d.children ? [...d.children.values()] : []
    if (d.fileBytes > 0 && items.length > 0) items.push('files')
    if (items.length === 0) return node
    const sizeOf = (x: Dir | 'files') => (x === 'files' ? d.fileBytes : x.size)
    items.sort((a, b) => sizeOf(b) - sizeOf(a))
    const kids: PNode[] = []
    let otherS = 0
    let otherF = 0
    let otherN = 0
    for (const x of items) {
      const s = sizeOf(x)
      if (kids.length < opts.maxChildren && s >= min) {
        kids.push(x === 'files' ? { n: '(files)', s, f: d.fileCount, k: 'files' } : walk(x, depth + 1))
      } else {
        otherS += s
        otherF += x === 'files' ? d.fileCount : x.files
        otherN++
      }
    }
    if (otherN > 0) kids.push({ n: `(${otherN} smaller)`, s: otherS, f: otherF, k: 'other', o: otherN })
    // A single "(other)" child adds nothing to look at.
    if (kids.length === 1 && kids[0].k === 'other') return node
    node.c = kids
    return node
  }
  return walk(root, 0)
}

export interface FolderRow {
  path: string
  depth: number
  size: number
  files: number
}

/** The `limit` largest folders at each depth 1…maxDepth. */
export function topFolders(root: Dir, maxDepth = 12, limit = 300): FolderRow[] {
  const byDepth: FolderRow[][] = Array.from({ length: maxDepth + 1 }, () => [])
  const stack: [Dir, string, number][] = [[root, '', 0]]
  while (stack.length) {
    const [d, path, depth] = stack.pop()!
    if (depth > 0) byDepth[depth].push({ path, depth, size: d.size, files: d.files })
    if (depth < maxDepth && d.children) {
      for (const c of d.children.values()) stack.push([c, `${path}/${c.name}`, depth + 1])
    }
  }
  return byDepth.flatMap((rows) => rows.sort((a, b) => b.size - a.size).slice(0, limit))
}
