# Timing Instrumentation Design — Spaces extension

Companion to `designs/slow-down-diagnosis.md`. This doc specifies the
instrumentation to ship in **1.1.12** so that any user can reproduce a slow
first-use, pull a pasteable timing report from DevTools, and file it as a
GitHub issue.

## Goals

1. Capture the full timeline of a cold start: SW wake → init → first popup
   message → first paint.
2. Zero user-facing UI change; extraction happens entirely in DevTools.
3. **The instrumentation itself must not measurably affect the extension**
   (see "Performance-safety guarantees" below).
4. Data survives service-worker death (the SW is killed between clicks and
   wakes again on the next one — that gap is part of what we're measuring).

## Non-goals

- No persistent long-lived telemetry in `chrome.storage.local`.
- No server-side collection of any kind.
- No sampling/probabilistic capture: the first click is the only click we
  care about, so every event in that path is recorded (the path is short).

## Components

### 1. `js/timing.js` — shared timing module (new file)

Importable from both the service worker and the popup page (ES module, no
build step — matches project convention).

**API**

```js
mark(label, extras?)   // record one event. extras: flat object of scalars only.
snapshot()             // return a copy of the buffer. (SW message handler / popup.)
clear()                // empty the buffer.
```

**Storage model**

- In-memory ring buffer, capped at **300 entries** (oldest dropped on
  overflow). A pathological event storm therefore costs a bounded amount of
  memory and only ever drops old data.
- Entries are plain objects: `{ t, label, ...extras }` where `t` is
  `Math.round(performance.now() - t0)` — milliseconds relative to the first
  `mark()` of the current buffer (i.e. relative to SW start, since the first
  mark is `sw-start`).
- **Persistence across SW death:** debounce-flush to `chrome.storage.session`
  (key: `timingBuffer`):
  - Flush is scheduled ~1000 ms after the last `mark()`, and only if the
    buffer changed since the last write.
  - Also flush in a `chrome.runtime.onSuspend` listener (worker dying).
  - On worker start, load the previous buffer back and continue appending,
    with a new `t0` base and a `sw-start` mark. The large time gap between the
    last event of the previous lifecycle and `sw-start` is visible in the
    report as the "worker was asleep" interval (computed against
    `Date.now()` timestamps stored alongside).
- `chrome.storage.session` is per-browser-session: it clears when Chrome
  exits — exactly the "morning boundary" we want to reset at, and it avoids
  leaving diagnostic data in `storage.local`.

**Hot-path cost per `mark()`** (this is the only code that runs while the
user is waiting):

1. one `performance.now()` call,
2. one `Math.round` / subtraction,
3. one small object allocation,
4. one array `push` + one length check,
5. one debounced-timer (re)schedule (a `setTimeout`, cheap; the actual I/O
   happens ≥1s later and only if data changed).

No `console.*`, no string building, no `JSON.stringify`, no storage I/O, no
DOM access.

### 2. Instrumentation points

All call sites are one-line `mark()` calls; `extras` carry only cheap
scalars (array lengths, ids) — never object graphs.

#### Service worker

| # | Location | Label | Extras |
|---|----------|-------|--------|
| 1 | `js/background/main.js:3` (first executable line) | `sw-start` | — |
| 2 | `js/background/background.js:78` `initializeServiceWorker()`, after listeners registered | `sw-init-complete` | — |
| 3 | `js/background/spacesService.js:65` before/after `dbService.fetchAllSessions()` | `idb-fetch-all-before` / `idb-fetch-all-after` | `sessions: n` |
| 4 | `js/background/spacesService.js:74` before/after `chrome.windows.getAll({ populate: true })` | `windows-getall-populate-before` / `-after` | `windows: n`, `tabs: totalTabs` |
| 5 | `js/background/spacesService.js:79-83` before/after per-window matching loop | `session-match-before` / `-after` | `windows: n` |
| 6 | `js/background/spacesService.js:135-138` `_initialiseTabHistory()` before/after | `tabhistory-init-before` / `-after` | `tabs: n` |
| 7 | `js/background/background.js:217-230` message handler: around `ensureInitialized()` await | `ensure-init-before` / `-after` | — |
| 8 | `js/background/background.js:821-871` `requestSpaceFromWindowId` lookup before/after | `lookup-before` / `lookup-after` | `matchByTabs: bool` |
| 9 | same handler, before replying | `reply-before` | `spaceTabs: space.tabs?.length`, `spaceHistory: space.history?.length` |

Note on #9: record the *lengths* of the payload arrays, not the serialised
size — `JSON.stringify(...).length` on a large space would be real cost on
the hot path and is prohibited.

#### Popup page

| # | Location | Label | Extras |
|---|----------|-------|--------|
| 10 | `js/popup.js` module top (before `initializePopup`) | `popup-script-start` | — |
| 11 | `js/popup.js:64` DOMContentLoaded handler entry | `dom-ready` | — |
| 12 | `js/popup.js:69` before/after `chrome.windows.getCurrent({ populate: true })` | `popup-getcurrent-before` / `-after` | — |
| 13 | `js/popup.js:82-88` before/after the `sendMessage` | `popup-msg-before` / `popup-msg-after` | `action: 'requestSpaceFromWindowId'` |
| 14 | `js/popup.js:90-94` after `renderCommon()` / `routeView()` | `popup-first-render` | — |

The popup buffer is page-lifetime only (in-memory); the report merges it with
the SW buffer at extraction time.

### 3. Extraction path

**SW message:** one new case in the `processMessage` switch
(`js/background/background.js`):

```js
case 'timingSnapshot':
    return timing.snapshot();
```

**Popup helper:** appended to the end of `js/popup.js`:

```js
// DevTools-only diagnostic (see designs/timing-instrumentation.md).
window.__spacesTiming = async (clearAfter = false) => {
    const [popupEvents, swEvents] = await Promise.all([
        timing.popupSnapshot(),                       // local buffer
        chrome.runtime.sendMessage({ action: 'timingSnapshot' }).catch(() => []),
    ]);
    const text = timing.formatReport(popupEvents, swEvents);
    console.log(text, { copy: text });                // one-click Copy in DevTools
    if (clearAfter) timing.clearAll();
    return text;
};
```

`timing.formatReport(...)` (runs **only** at extraction time) emits a single
plain-text block:

```
Spaces timing report
extension: 1.1.12
generated: 2026-10-05T08:12:44.123Z
ua:        Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ...
------------------------------------------------------------
SW  events (t = ms since sw-start):
    0  sw-start
    4  sw-init-complete
   12  ensure-init-before
 3100 idb-fetch-all-after (sessions=142)
 9854 windows-getall-populate-after (windows=9, tabs=87)
 ...
POPUP events (t = ms since popup-script-start):
    0  popup-script-start
    6  dom-ready
  210  popup-msg-before
11420 popup-msg-after
11930 popup-first-render
------------------------------------------------------------
gaps: sw-asleep ≈ 4h12m (last event prev lifecycle → sw-start)
```

**Usage for a user filing an issue** (to be written into the issue
template):

1. DevTools → ⋮ → More tools → **"Inspect popups"** (so the popup's console
   is attached even before it finishes rendering).
2. Do the slow thing (morning first click).
3. In that console run `__spacesTiming()` — the text is logged with a
   one-click **Copy** chip.
4. Paste the block into the GitHub issue.
5. (Optional) `__spacesTiming(true)` to reset the buffer.

## Performance-safety guarantees

- **Hot path (while the user waits):** per mark — 1× `performance.now()`,
  1× object push into a bounded array, 1× debounced-timer reschedule. No
  logging, no string allocation, no `JSON.stringify`, no storage I/O, no DOM.
  Across an entire first click this is < 30 marks → well under a microsecond
  of cumulative CPU.
- **Storage:** at most one ~tens-of-KB `chrome.storage.session` write per
  burst of activity, debounced ≥1s and skipped when unchanged; plus one write
  on SW suspend. Never on `storage.local`.
- **Memory:** bounded by the 300-entry cap.
- **Report cost:** serialisation/`formatReport` run once, on demand, in the
  SW message handler and the popup page — never on the first-paint path.
- **Isolation:** `mark()` bodies are wrapped in `try/catch` that swallows
  everything — the instrumentation can never throw into or delay the code it
  is measuring.

## Version & rollout

- `manifest.json` `version` → `1.1.12` (an in-progress `## [1.1.12]` entry
  already exists at `CHANGELOG.md:5`; add a line there, e.g.
  "Added `__spacesTiming()` DevTools diagnostic for first-use performance
  investigation.").
- `package.sh` enforces manifest↔changelog version match, then produces
  `build/spaces.zip`; load it unpacked (or via the zip) into the target
  profile.
- The unpacked-build indicator (`background.js:66-76`) already marks
  non-store builds with a red-dot icon, so a user can tell the instrumented
  build apart.
- Rollback is trivial: the instrumentation is additive (new module, new
  one-liners, one new message case) and contains no schema or data changes.

## Open questions

- Should `sw-init-complete` also record whether `onStartup` ran (it does
  extra work, `background.js:108-112`) — a `startup: bool` extra would make
  the two cold-start paths distinguishable in the report. Leaning: yes.
- Cap of 300 entries: plenty for first-use diagnosis; revisit only if a
  report is truncated (the report would note `truncated: true`).
