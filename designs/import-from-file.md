# Plan: Import spaces from a file instead of pasting

## Goal

Let users import by choosing a file, usually the `spaces-backup.json` made by
"Backup all spaces..." or a `<name>.txt` made by a space's Download button.
Pasting stays available as a secondary option for quick lists of URLs.

## How import works today

| Piece | Location | Notes |
|---|---|---|
| Entry link | `spaces.html` `#actionImport` ("Import spaces or urls...") | Opens the modal through `toggleModal(true)` |
| Modal | `spaces.html` `.modal`: `<textarea id="importTextArea">` and `#importBtn` | Paste is the only way in |
| Handler | `js/spaces.js` `handleImport()` (~L495) | Reads `nodes.modalInput.value` |
| Backup restore | `performRestoreFromBackup(spaces)` → `restoreFromBackup` message, once per space | Calls `checkSessionOverwrite` for each name conflict |
| URL list | `performSessionImport(urlList)` → `importNewSession` | Creates an "Imported space: N" space |
| Backup writer | `handleBackup()` / `getSpacesForBackup()` | `JSON.stringify(leanSpaces)`: `[{name, tabs:[{title,url,favIconUrl}]}]` on one line |
| Per-space export | `handleExport()` | Writes a `.txt` file with one URL per line |

Both file formats the extension writes are already formats `handleImport`
can read. The only thing missing is a way to get the file's contents into the
handler without copying and pasting them.

### Existing bugs to fix along the way

1. **A failed restore falls through to the URL import.** `JSON.parse` and
   `await performRestoreFromBackup(...)` are in the same `try`. Any error
   during the restore lands in the `catch`, which treats the input as a URL
   list. The backup JSON is a single line that contains `://`, so the URL
   filter keeps it, and the user ends up with a new space holding one tab
   whose URL is the whole JSON blob. The same thing happens when the JSON is
   valid but is not an array, such as a single `{name, tabs}` object.
2. **No validation of the backup's shape.** Any JSON array is passed straight
   to the background. An entry without `tabs` makes `saveNewSession` fail
   partway through the restore.
3. **The modal closes before the import finishes, and the user gets no
   feedback.** The click listener calls `handleImport()` without awaiting it
   and then calls `toggleModal(false)` right away. Errors are swallowed, and
   nothing tells the user whether the import worked.
4. **No tests.** `handleImport` is not exported and has no test file.

Reading from a file makes bugs 1–3 more likely to show up, since big backup
files will go through this path more often, so they belong in this change.

## Proposed UX

The modal changes from "paste here" to "choose a file":

```
┌──────────────────────────────────────────────────────┐
│ Import spaces                                        │
│                                                      │
│   [ Choose backup or URL file… ]                     │
│   Accepts spaces-backup.json or a .txt file of URLs  │
│   (or drop a file here)                              │
│                                                      │
│ ▸ Or paste URLs / backup contents                    │  ← collapsed <details>
│     ┌──────────────────────────────────────────┐     │
│     │ textarea                                 │     │
│     └──────────────────────────────────────────┘     │
│     [ Import ]                                       │
│                                                      │
│ <status line: errors / "Restored 12 spaces">         │
└──────────────────────────────────────────────────────┘
```

- **Choosing a file starts the import.** No separate "Import" click is
  needed. Name conflicts still go through `checkSessionOverwrite`, so
  nothing gets overwritten without a confirm.
- Rename the menu link to **"Import spaces..."**. "or urls" now lives in the
  modal's helper text.
- Drag and drop onto the modal is a small extra on the same code path
  (Phase 2).
- The modal stays open on errors and shows the message inline. It closes
  only on success.

## Implementation

### 1. Markup: `spaces.html`

Replace the modal body with:

```html
<div class="modal">
    <h2>Import spaces</h2>
    <label class="button" for="importFileInput">Choose backup or URL file…</label>
    <input type="file" id="importFileInput" accept=".json,.txt,application/json,text/plain" hidden />
    <p class="importHint">Accepts a spaces-backup.json file or a .txt file with one URL per line.</p>
    <details id="importPasteSection">
        <summary>Or paste URLs / backup contents</summary>
        <textarea id="importTextArea" spellcheck="false" wrap="off" rows="8"
            placeholder="One URL per line, or the contents of a spaces backup file"></textarea>
        <a id="importBtn" class="button" href="#">Import</a>
    </details>
    <p id="importStatus" class="importStatus" role="status"></p>
</div>
```

The `<label for>` approach keeps the native file input (which is accessible
and works with the keyboard) without a click handler to open the picker. No
manifest change is needed: `spaces.html` is a regular extension tab, and
`<input type="file">` works there. This would not be true in `popup.html`,
because the popup closes when the picker opens. That is one more reason to
keep import in `spaces.html` only.

### 2. Styles: `css/style.css`

- `.modal`: replace the fixed `height: 410px` with `max-height` and
  `overflow: auto`, so the modal sizes itself when `<details>` is collapsed.
- `.modal textarea`: drop the `height: 60%` rule and use `rows`.
- Add `.importHint` (muted, small), `.importStatus` and `.importStatus.error`
  (red), and `.modal.dragover` (dashed outline) for Phase 2.

### 3. Logic: `js/spaces.js`

Split `handleImport` into a pure parser and an orchestrator with injectable
dependencies, following `handleClose`.

```js
/**
 * Classifies raw import text as a spaces backup or a list of URLs.
 * @param {string} text
 * @returns {{kind: 'backup', spaces: Object[]} | {kind: 'urls', urls: string[]} | {kind: 'invalid', reason: string}}
 */
function parseImportText(text) { ... }
```

- Trim the text. If it is empty, return `invalid` ("Nothing to import").
- If it starts with `[` or `{`, read it as JSON and do **not** fall back to
  URLs:
  - A parse error returns `invalid` ("This file isn't valid JSON").
  - A single object `{name, tabs}` is wrapped in an array.
  - Check that the value is an array where every entry has a `tabs` array and
    every tab has a string `url`. On failure, return `invalid` ("This doesn't
    look like a Spaces backup").
  - Return `{kind: 'backup', spaces}`.
- Otherwise, split on `/\r?\n/` (the current split on `\n` leaves `\r` at
  the end of each line for files saved on Windows), trim each line, and keep
  lines that contain `://`. This is the current filter, so `file://` URLs
  behave as they do now. If no lines are left, return `invalid` ("No URLs
  found").

```js
async function readImportFile(file) // → Promise<string>, via file.text()
```

Reject files over a generous limit (about 10 MB) with a clear message, so a
wrong file pick does not freeze the page.

```js
/**
 * @param {string} text
 * @param {Function} [restoreFn=performRestoreFromBackup]
 * @param {Function} [importUrlsFn=performSessionImport]
 * @param {Function} [updateSpacesListFn=updateSpacesList]
 * @param {Function} [rerouteFn=reroute]
 * @returns {Promise<{ok: boolean, message: string}>}
 */
async function handleImport(text, restoreFn, importUrlsFn, updateSpacesListFn, rerouteFn) { ... }
```

- `invalid` returns `{ok:false, message: reason}` without sending any
  messages.
- `backup` awaits `restoreFn(spaces)` and then `updateSpacesListFn()`, and
  returns "Restored N spaces". Change `performRestoreFromBackup` to return
  `{restored, skipped}` counts so the message can be accurate, for example
  "Restored 10 spaces (2 skipped)".
- `urls` awaits `importUrlsFn(urls)` and then
  `rerouteFn(session.id, false, true)`, as the code does today.
- Errors from the background are caught **here** and returned as
  `{ok:false}`. They are never sent down the URL path.

```js
async function handleImportFile(file) // readImportFile → handleImport → show result
function showImportStatus(message, isError)
```

Wiring in `addEventListeners` / `initializeSpaces`:

- New nodes: `modalFileInput`, `modalStatus`, `modalPasteSection`.
- `modalFileInput` `change`: run `handleImportFile(files[0])`, then reset
  `value = ''` so choosing the same file again fires `change` again.
- `modalButton` `click`: `e.preventDefault()`, then
  `await handleImport(nodes.modalInput.value)`. This fixes bug 3.
- Both paths close the modal on `ok` and show the status on failure.
- `toggleModal(true)`: clear the textarea and status, collapse `<details>`,
  and focus the file label instead of the textarea.
- Disable both controls while an import is running, so a double click cannot
  import twice.
- Export `parseImportText`, `handleImport`, and `readImportFile` in the
  testing export block at the bottom of the file.

### 4. Drag and drop (Phase 2, optional)

Add `dragover`, `dragleave`, and `drop` listeners on `nodes.modalContainer`.
They toggle `.dragover`, and `drop` calls
`handleImportFile(e.dataTransfer.files[0])`. This is about 15 lines and
reuses all of the logic above.

### 5. Background: no changes required

`restoreFromBackup` and `importNewSession` already cover both cases.
Validation happens in the UI parser. A minimal guard in
`handleRestoreFromBackup` against a missing or non-array `space.tabs` is a
reasonable defense-in-depth addition, but it is not required.

## Tests (one file per function, using `tests/helpers.js`)

| File | Covers |
|---|---|
| `tests/parseImportText.test.js` | Real `getSpacesForBackup()`-shaped JSON → backup; a single-object backup is wrapped; invalid JSON → invalid (with **no** URL fallback, which is the regression test for bug 1); a JSON array missing `tabs` → invalid; a URL list with CRLF, blank lines, and junk lines; the `handleExport` `.txt` output round-trips; empty or whitespace input → invalid |
| `tests/handleImport.test.js` | Calls the backup path and refreshes the list; calls the URL path and reroutes; an invalid input sends no messages; a rejected `restoreFn` returns `{ok:false}` and does **not** call `importUrlsFn` |
| `tests/readImportFile.test.js` | Reads a `File` (global in Node 20 and later); rejects files over the size limit |

Coverage is tracked per release, and this change moves code that had no
tests behind tested functions, which helps that number.

## Docs and release

- `CHANGELOG.md` under `[1.1.12]`: "Import now lets you choose a
  spaces-backup.json or .txt file instead of pasting its contents", plus a
  line for the import fallback bug fix (with an issue link if one is filed).
- `README.md`: update any wording about import.

## Suggested order

1. `parseImportText` and its tests (pure function, fixes bugs 1 and 2).
2. The `handleImport` refactor with injectable deps and its tests (fixes
   bug 3).
3. Modal markup, CSS, the file input, and `readImportFile`.
4. Manual check: back up → delete a space → import the file → confirm the
   space comes back. Also: Download a space as `.txt` → import it; import a
   bad file and see the inline error; import the same file twice and see the
   overwrite confirms.
5. Drag and drop (optional), then the CHANGELOG entry.

## Open questions

- **Confirm before a bulk restore?** The plan imports as soon as a file is
  chosen and relies on `checkSessionOverwrite` for conflicts. Adding a
  confirm such as "Restore 12 spaces from spaces-backup.json?" would protect
  against picking the wrong file, at the cost of one more click.
- **Keep paste at all?** The plan keeps it behind a collapsed `<details>`
  for quick lists of URLs. It could be removed entirely if nobody uses it.
- **Many overwrite prompts.** A backup with many name conflicts opens one
  `confirm()` per conflict. A single "Overwrite all N existing spaces?"
  prompt would be friendlier, but it would change `performRestoreFromBackup`
  further. Possibly a follow-up change.
