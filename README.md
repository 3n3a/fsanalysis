# fsanalysis

See what fills an iPhone: drop the `FilesystemMeta….fsmeta.tgz` snapshot from Apple's
**Disk Space Diagnostics (FSMetadata)** profile and get a breakdown by category, a folder treemap,
app sizes, iOS and System Data as iOS reports them, the largest folders and files, and a check for stuck `discardedCaches` (the iOS 18.4+
"System Data" bug, see <https://sebastian.io/blog/tracking-ios-storage-system-data>).

Frontend only: the file is streamed through `DecompressionStream` and parsed in a Web Worker.
Nothing is uploaded. The in-app guide (`#guide`) explains how to make the snapshot.

## Develop

```sh
npm install
npm run dev        # http://localhost:5173
npm test           # vitest: tar, fslisting, plist, tree, treemap layout, end-to-end pipeline
npm run build      # static site in dist/ (relative paths, host anywhere)
npm run fixture -- 200000 /tmp/sample.fsmeta.tgz  # synthetic snapshot for testing
```

Built with [frame-css](https://github.com/3n3a/frame-css) and [frame-js](https://github.com/3n3a/frame-js)
(see `.claude/skills/`).

## Format handling

The snapshot format is not documented. The parser is deliberately tolerant:

- Container: a gzipped tar (`.fsmeta.tgz`, also accepted as `.fsmeta.gz`) of one
  `FilesystemMeta-<date>.fsmeta/` folder; tar may be ustar/PAX/GNU, entries may be gzipped again,
  or a bare gzipped/plain listing works too. Zip files are rejected with a message.
- A real snapshot holds one `*.fslisting` per volume (`Version:`, `Total:`, `Used:`, `Free:` header,
  then `Size-On-Disk  File-Size  …  Path` rows between `<BEGIN>` and `<END>`), plus
  `SpaceAttributionSnapshot.plist`, `metadata.plist`, `log.log`, `README.txt` and other dsf listings.
- `*.fslisting`: tab-separated, one file per line. Size = first purely numeric column, path = first
  column starting with `/`. `Key:\tvalue` lines (e.g. `Used:`) become volume metadata. Rows with a
  directory/symlink mode string (`drwx…`, `lrwx…`) are skipped. A text entry with another name is
  only read as a listing if it looks like one *and* its name does not end in `…listing`.
- Other dsf listings are ignored: `*.attrstaglisting` (owner, tag hash, path: the hash would read as
  a size), `*.dirstatsdatalisting`, `*.purgeablerecordslisting`, `*.sharedextentslisting`.
- `*.plist` (XML or binary): app sizes from `App Sizer` → `Apps Data`, either an array of
  `{Bundles, fixedSize, dataSize, …}` (current iOS; named by the first bundle id) or a dict keyed by
  bundle id. `com.apple.fakeapp.System` and `com.apple.fakeapp.SystemData` are not apps: they are
  the "iOS" and "System Data" rows of iPhone Storage and are shown in their own section.
- Any other entry is listed under "About this file" with its size, so format changes are visible.

| Path | What |
| --- | --- |
| `src/parse/` | byte reader + sniffing, tar, fslisting, plist, `analyze()` pipeline |
| `src/model/` | folder tree + pruning, insights (categories, discardedCaches, largest files), formatting |
| `src/worker/parse.worker.ts` | runs `analyze()` off the main thread, posts progress |
| `src/components/` | treemap explorer, bar list |
| `src/pages/` | Analyze and Guide pages |
