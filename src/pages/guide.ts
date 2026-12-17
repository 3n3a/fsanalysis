import { $, html, Page } from 'frame-js'

const PROFILES = 'https://developer.apple.com/feedback-assistant/profiles-and-logs/?name=disk'
const BLOG = 'https://sebastian.io/blog/tracking-ios-storage-system-data'

/** Settings path, e.g. menu('Settings', 'Privacy & Security'). */
const menu = (...parts: string[]) =>
  html`<span class="menu-path">${parts.map((p, i) => html`${i ? html`<span class="sep"> → </span>` : null}${p}`)}</span>`

export class GuidePage extends Page {
  render() {
    return html`
      <section class="page container stack">
        <header class="page-head">
          <h1>Get the snapshot</h1>
          <p class="lede">
            Apple's Disk Space Diagnostics profile makes the iPhone write a list of every file and its size. It takes about
            five minutes, needs no computer, and does not change or delete anything on the phone.
          </p>
        </header>

        <ol class="steps">
          <li>
            <h3>Download the profile</h3>
            <p>
              On the iPhone, open <a href="${PROFILES}" target="_blank" rel="noopener">Apple's Profiles and Logs page</a> in Safari and sign in with
              your Apple Account. A free account is enough; you do not need a paid developer membership.
            </p>
            <p>
              Find <strong>Disk Space Diagnostics (FSMetadata)</strong>, download the profile for <strong>iOS &amp; iPadOS</strong>,
              and tap <span class="ui">Allow</span> when Safari asks.
            </p>
          </li>
          <li>
            <h3>Install it</h3>
            <p>
              Open Settings. Tap <span class="ui">Profile Downloaded</span> at the top, then <span class="ui">Install</span>, enter your passcode,
              and tap <span class="ui">Install</span> again. If the row is not there, it is in ${menu('General', 'VPN & Device Management')}.
            </p>
          </li>
          <li>
            <h3>Unplug and switch on Airplane Mode</h3>
            <p>Disconnect the cable and turn on Airplane Mode in Control Center. This keeps the snapshot quick and consistent.</p>
          </li>
          <li>
            <h3>Take the snapshot</h3>
            <p>
              Go to ${menu('Settings', 'Privacy & Security', 'Analytics & Improvements')} and tap
              <span class="ui">Snapshot filesystem metadata</span> (the profile adds this button).
            </p>
            <p>Wait about 3 minutes with the screen on. On a nearly full iPhone it can take up to 10.</p>
          </li>
          <li>
            <h3>Save it to Files</h3>
            <p>
              On the same Analytics &amp; Improvements screen, scroll to the very bottom and open <span class="ui">Analytics Data</span>.
              The list is sorted by name: scroll to <strong>F</strong> and tap the newest entry that starts with
              <code>FilesystemMeta</code> and ends in <code>.fsmeta.tgz</code> (or <code>.fsmeta.gz</code>).
            </p>
            <p>
              Tap the share button, choose <span class="ui">Save to Files</span>, pick <strong>On My iPhone</strong> (or iCloud Drive) and tap
              <span class="ui">Save</span>. If the entry is not there yet, wait a minute, go back and open Analytics Data again.
            </p>
            <p>To analyze it on a Mac instead, choose AirDrop. Leave the file as it is: do not unzip or rename it.</p>
          </li>
          <li>
            <h3>Analyze it</h3>
            <p>
              Open <a href="#analyze">Analyze</a>, tap the drop area and choose the file from Files (on a computer, drag it in). A few hundred MB take
              10 to 30 seconds.
            </p>
          </li>
          <li>
            <h3>Clean up</h3>
            <p>
              Turn off Airplane Mode. Remove the profile in ${menu('Settings', 'General', 'VPN & Device Management')} →
              <span class="ui">Disk Space Diagnostics</span> → <span class="ui">Remove Profile</span>. Delete the snapshot from Files once you
              are done: it lists the names of all your files.
            </p>
          </li>
        </ol>

        <section class="stack prose" id="reading" style="--gap: var(--space-3)">
          <h2 class="section-title">Reading the results</h2>
          <ul>
            <li><strong>Photos library</strong>: originals in <code>Media/DCIM</code>, plus thumbnails, edits and the database in <code>Media/PhotoData</code>.</li>
            <li><strong>App documents &amp; data</strong>: app containers. App folders are named by random IDs; the Apps table shows the size per app by name.</li>
            <li><strong>Caches</strong> and <strong>Temporary files</strong>: iOS removes these by itself when space runs low. They show up as System Data or app data in Settings.</li>
            <li><strong>System assets</strong>: voices, fonts, language models and update files that iOS downloads and manages.</li>
            <li><strong>Discarded app caches</strong>: should be close to zero. If it is large, read the next section.</li>
          </ul>
          <p>
            Totals will not match Settings → General → iPhone Storage exactly. The snapshot adds up file sizes, while iOS counts space on
            disk, which file compression, APFS clones and purgeable data change. Big differences in a folder still point at the right place.
          </p>
        </section>

        <section class="stack prose" id="discarded" style="--gap: var(--space-3)">
          <h2 class="section-title">Gigabytes in discardedCaches</h2>
          <p>
            Since iOS 18.4, iOS can leave app caches in
            <code>Library/Caches/com.apple.cache_delete/…discardedCaches</code> instead of deleting them: often hundreds of copies of
            <code>com.google.photos.mdd.downloads</code>, tens of GB in total. The files are flagged so the system cannot remove them. They count as System Data, and
            deleting the app does not free them.
          </p>
          <ul>
            <li><strong>Update iOS first.</strong> Apple fixed the cause in iOS 26.1 and cleaned up more in later versions. Updating stops new copies from piling up.</li>
            <li>
              <strong>If the space is still taken after updating</strong>: make a full backup (iCloud, or an encrypted backup in Finder),
              then ${menu('Settings', 'General', 'Transfer or Reset iPhone', 'Erase All Content and Settings')}, and restore the backup.
              Caches are not part of backups, so the stuck copies do not come back.
            </li>
            <li>Take a new snapshot afterwards to check that the discarded caches are gone.</li>
          </ul>
          <p class="muted">
            Background and the original investigation: <a href="${BLOG}" target="_blank" rel="noopener">Tracking down iOS “System Data” storage</a> by Sebastian.
          </p>
        </section>

        <details class="disclosure prose">
          <summary>Alternative: pull the snapshot with a Mac</summary>
          <p>
            After step 4, connect the iPhone and run <a href="https://github.com/doronz88/pymobiledevice3" target="_blank" rel="noopener">pymobiledevice3</a>:
          </p>
          <pre class="card scroll"><code>pipx install pymobiledevice3
pymobiledevice3 crash pull ~/Desktop/fsmeta -m 'FilesystemMeta*'</code></pre>
          <p>Drop the <code>.fsmeta.tgz</code> from <code>~/Desktop/fsmeta</code> into Analyze.</p>
        </details>

        <details class="disclosure prose">
          <summary>What is in the file, and privacy</summary>
          <p>
            The snapshot is a gzip archive with one tab-separated listing per volume (<code>*.fslisting</code>, one line per file with its size and path)
            and <code>SpaceAttributionSnapshot.plist</code> with the size of every app. It contains no file contents, but the names and paths of all files,
            which can be personal (photo names, document names, app IDs).
          </p>
          <p>
            This site is static. The file is read with JavaScript in your browser tab, in a background worker. It is never uploaded, stored or sent anywhere;
            closing or reloading the tab discards it.
          </p>
        </details>
      </section>`
  }

  postRender() {
    const target = this.params.get('s')
    if (target) $(`#${CSS.escape(target)}`, this.outlet)?.scrollIntoView({ block: 'start' })
  }
}
