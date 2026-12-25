# Diagnosing "first use of the day is slow" — Spaces extension

## Problem statement

On a heavily loaded Chrome instance in the morning (many tabs, possibly other extensions, machine just woken from sleep), the first click on the Spaces icon takes many seconds before the popup/menu appears. Subsequent uses are fast. We need to find *which* part of that first click is responsible, with measurements, before deciding on a fix.

## Why the first use is structurally different (grounding from the code)

The first click after a cold start is not just "open a page" — it is the most expensive path in the extension:

1. **Service worker is dead.** `manifest.json:15-18` uses an MV3 service worker (`js/background/main.js`). Chrome kills idle SWs (typically ~30s), so the morning first click re-instantiates the whole worker.
2. **The popup cannot render until the SW answers a message.** There is a `default_popup` (`manifest.json:19-23`), and `js/popup.js:63-96` renders only in the `.then()` of `chrome.runtime.sendMessage({action:'requestSpaceFromWindowId', ...})`.
3. **That first message blocks on full initialisation.** `js/background/background.js:217-230` does `await spacesService.ensureInitialized()` before processing *any* message. `ensureInitialized` (`js/background/spacesService.js:37-54`) runs `initialiseSpaces()` + `_initialiseTabHistory()`:
   - `fetchAllSessions()` — **full-table read of IndexedDB**, where every row carries complete `tabs` **and** `history` arrays (`js/background/dbService.js:16-26`).
   - `chrome.windows.getAll({populate:true})` — forces Chrome to gather full tab details for *all* windows/tabs in the loaded instance.
   - Per-window session matching in `_checkForSessionMatchDuringInit` (`js/background/spacesService.js:150-176`), which can include hash work and DB writes.
4. **The requested lookup is a full table scan anyway.** `fetchSessionByWindowId` (`js/background/dbService.js:165-174`) calls `_fetchAllSessions()` to find one session; on a miss it calls `requestAllSpaces()` (`js/background/background.js:821-871`, `1475-1503`), which serialises *all* sessions with their full tab/history arrays over the message port to the popup.
5. **`onStartup` stacks more work.** If Chrome itself just started, `js/background/background.js:108-112` runs `clearWindowIdAssociations()` (fetchAllSessions + a write per session), re-runs `initialiseSpaces()`, and `rediscoverWindowIds()` (`background.js:24-59`) which can call `chrome.windows.getAll({populate:true})` again — potentially duplicating/racing with the init at `background.js:256`.

So the leading hypothesis space is: **SW cold start + full-table IDB read + `windows.getAll({populate:true})` cost on a loaded browser + large message serialisation**, plus OS-level factors (sleep/wake, disk cache cold).

## Diagnostic plan

### Phase 1 — Instrument the timeline (do this first; every later step builds on it)

Add lightweight timing logs at each stage so we can see the breakdown of the "many seconds" in the first-click case:

- **Popup side (`js/popup.js`):**
  - `t0` at script start, `t1` at DOMContentLoaded, `t2` after `chrome.windows.getCurrent({populate:true})` (line 69), `t3` at message send, `t4` at message response, `t5` after first paint of the space list.
  - Log via `console.log` (visible in the popup page's DevTools).
- **Background side (`js/background/background.js`, `js/background/spacesService.js`):**
  - SW "born" timestamp at top of `initializeServiceWorker` (`background.js:78`).
  - Around `ensureInitialized` / `initialiseSpaces`: before/after `fetchAllSessions()`, before/after `chrome.windows.getAll({populate:true})`, before/after per-window matching, before/after `_initialiseTabHistory()`.
  - Around `fetchSessionByWindowId` (`dbService.js:165`) and `requestAllSpaces` (`background.js:1475`), including the **payload byte size** of the message sent to the popup (`JSON.stringify(...).length`).
- **How to read them:**
  - `chrome://extensions` → click **Service Worker** for Spaces → its console shows all background logs with timestamps.
  - Popup page: right-click popup → **Inspect** → Console (or pre-open via DevTools "Inspect popups" toggle).
  - Compute gaps between adjacent timestamps; the largest gap is the suspect.

**Exit criterion for phase 1:** a timestamped trace of one slow first use with the largest gap identified (e.g. "12s of the 14s were in `windows.getAll({populate:true})`" or "SW itself took 8s to start").

### Phase 2 — Isolate OS/Chrome vs. extension vs. data volume

Run controlled comparisons, always measuring the same first-click interval (icon click → visible popup content) and the phase-1 trace:

| Experiment | What it isolates |
|---|---|
| A. Normal morning conditions (baseline) | — |
| B. Same machine, **fresh Chrome profile** with only Spaces installed, same tab count (open N blank tabs) | Other extensions / profile load |
| C. Same profile, but close most tabs first (e.g. < 20 tabs) | Data/tab volume (`populate` + session matching) |
| D. Fresh profile + few tabs | Pure SW cold-start cost on that machine |
| E. Repeat click #2 and #3 right after a slow click #1 | Confirms "first only" = cold SW / cold caches, vs steady slowness |
| F. Same conditions after `sudo`-free warmup: keep Chrome open 2 min vs. immediately after wake-from-sleep | OS sleep/wake, disk cache |

Record tab count, window count, session count (from DB), and total session payload size in each run. If B or C is dramatically faster than A, the extension is not the main cause — stop and report.

### Phase 3 — Probe each suspect directly

Only run the probes matching phase 1's largest gap (each is a temporary, reversible change):

1. **If `windows.getAll({populate:true})` dominates:**
   - Temporarily call it without `populate` (or skip it in `initialiseSpaces` / `rediscoverWindowIds`) and measure.
   - Check `chrome://tracing` (or Performance panel) with "Blink, Chrome, Storage" categories during the click to see what Chrome spends time on while populating.
2. **If `fetchAllSessions()` dominates:**
   - Time a bare IDB read of the table from the SW console on cold start: `dbService.fetchAllSessions()` and check the blob size of `ttSessions` (via `chrome://serviceworker-internals` / DevTools → Application → IndexedDB).
   - Time the same read from the *second* click to separate "IDB on cold SW" from "data is genuinely large".
3. **If SW startup itself dominates (gap before `initializeServiceWorker` even logs):**
   - This is mostly Chrome/OS-side: correlate with machine wake state, CPU contention (Activity Monitor / Task Manager at the moment), and other extensions' SWs waking at the same time (all MV3 SWs cold-start on activity).
   - Try `chrome://extensions` → developer mode → note whether other extensions' service workers also wake slowly at that moment.
4. **If message serialisation to the popup dominates:**
   - Compare payload sizes from the phase-1 byte-size log for the first vs. a warm click; consider that a hot-click sends the same payload fast → confirms cost is serialisation/transfer under load, not the data itself.

### Phase 4 — Decide and (optionally) fix

Map findings to remediation candidates (pick only what the data justifies):

- **Don't block the first paint on full init:** render the popup shell + current-window space immediately; run `ensureInitialized` / full matching in the background (`background.js:217-230` is the gate).
- **Index the lookup:** replace the full-table scan in `fetchSessionByWindowId` (`dbService.js:165-174`) with a keyed query on `windowId`.
- **Avoid `populate` where not needed** in `rediscoverWindowIds` / `initialiseSpaces`; fetch tab details lazily per window.
- **Trim message payload:** send the single matched space (or a projection without `history` arrays) instead of all sessions for the popup's first render.
- **De-duplicate `onStartup` work** (`background.js:108-112` vs. `background.js:256`) so the double-init path can't stack.
- If the true cause is SW cold start under OS load, note it as an environment factor; options are limited (e.g., accepting it, or moving pre-computed state so first paint needs nothing from the SW).

## Deliverables

1. Timestamped trace (phase 1) of at least one slow first use and one warm use, side by side.
2. Phase 2 comparison table with the measured first-click time per experiment.
3. One-sentence conclusion: which component owns the delay (SW wake / IDB read / `populate` / serialisation / OS), with numbers.
4. (If phase 4 proceeds) the chosen fix with before/after first-click times.

## Notes / risks

- All instrumentation is temporary and must be removed (or gated behind a debug flag) before shipping.
- Do not permanently change DB schema or message formats while diagnosing.
- Measure the *first* click only; repeat runs are a different (warm) code path.
