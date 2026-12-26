/**
 * Shared timing instrumentation for the Spaces extension.
 *
 * See designs/timing-instrumentation.md for the full design and the
 * performance-safety guarantees this module is written to honour.
 *
 * Importable from both the service worker and the popup page (ES module, no
 * build step). The hot path (`mark()`) is deliberately tiny: one
 * performance.now(), one Date.now(), one small object allocation, one array
 * push, one debounced-timer (re)schedule. No logging, no JSON.stringify, no
 * storage I/O, no DOM access — and it is wrapped in try/catch so the
 * instrumentation can never throw into or delay the code it is measuring.
 */

const STORAGE_KEY = 'timingBuffer';
const CAP = 300; // ring buffer: oldest entries are dropped beyond this
const FLUSH_DELAY_MS = 1000; // debounce before persisting to storage.session

let buffer = []; // entries for the current context (SW or popup page)
let t0 = 0; // performance.now() base for the current buffer
let started = false; // true once t0 has been set for this buffer
let dirty = false; // buffer changed since the last successful write
let flushTimer = 0; // debounced flush timer id
let loadStarted = false; // previous buffer already (attempted to be) loaded
let generation = 0; // bumped by clear() to invalidate an in-flight load

function now() {
    return performance.now();
}

function isServiceWorker() {
    try {
        return (
            typeof window === 'undefined' &&
            typeof chrome !== 'undefined' &&
            !!chrome.storage &&
            !!chrome.storage.session
        );
    } catch {
        return false;
    }
}

// --- persistence (service worker only; the popup buffer is page-lifetime) ---

async function flushNow(force) {
    if (!isServiceWorker()) return;
    if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = 0;
    }
    if (!dirty && !force) return;
    dirty = false;
    try {
        await chrome.storage.session.set({ [STORAGE_KEY]: buffer.slice() });
    } catch {
        // never let a persistence failure affect the extension
    }
}

function scheduleFlush() {
    if (!isServiceWorker()) return;
    if (flushTimer) clearTimeout(flushTimer);
    flushTimer = setTimeout(() => flushNow(false), FLUSH_DELAY_MS);
}

function ensureStarted() {
    if (started) return;
    started = true;
    t0 = now();
    if (isServiceWorker() && !loadStarted) {
        // Load the previous lifecycle's buffer (if any) and prepend it, so the
        // full cross-restart timeline survives service-worker death. The worker
        // wakes again on the next click; this gap is part of what we measure.
        loadStarted = true;
        const gen = generation;
        (async () => {
            try {
                const res = await chrome.storage.session.get(STORAGE_KEY);
                const prev = res && res[STORAGE_KEY];
                if (Array.isArray(prev) && prev.length && generation === gen) {
                    buffer = prev.concat(buffer);
                    if (buffer.length > CAP) {
                        buffer = buffer.slice(buffer.length - CAP);
                    }
                }
            } catch {
                // ignore
            }
        })();
    }
}

/**
 * Record one timing event. `extras` must be a flat object of scalars only
 * (array lengths, ids) — never object graphs.
 */
export function mark(label, extras) {
    try {
        if (typeof label !== 'string') return;
        ensureStarted();
        const entry = { t: Math.round(now() - t0), wall: Date.now(), label };
        if (extras && typeof extras === 'object') {
            for (const k in extras) {
                const v = extras[k];
                if (
                    typeof v === 'number' ||
                    typeof v === 'string' ||
                    typeof v === 'boolean'
                ) {
                    entry[k] = v;
                }
            }
        }
        buffer.push(entry);
        if (buffer.length > CAP) buffer.shift();
        dirty = true;
        scheduleFlush();
    } catch {
        // the instrumentation must never throw into the code it is measuring
    }
}

/** Return a copy of the current buffer (safe for callers to read/mutate). */
export function snapshot() {
    return buffer.slice();
}

/** Alias for snapshot(); named for the popup's local page-lifetime buffer. */
export function popupSnapshot() {
    return buffer.slice();
}

/** Empty the buffer and persist the cleared state (SW). */
export function clear() {
    try {
        buffer = [];
        started = false; // next mark() starts a fresh t0 base
        generation++; // invalidate any in-flight load
        dirty = true;
        scheduleFlush();
    } catch {
        // ignore
    }
}

/**
 * Reset the buffer. When called from the popup it also asks the service
 * worker to clear its own buffer.
 */
export function clearAll() {
    try {
        clear();
        if (!isServiceWorker() && typeof chrome !== 'undefined' && chrome.runtime) {
            const p = chrome.runtime.sendMessage({ action: 'timingClear' });
            if (p && typeof p.catch === 'function') p.catch(() => {});
        }
    } catch {
        // ignore
    }
}

// --- report formatting (only runs at extraction time, never on the hot path) ---

function fmtExtras(entry) {
    const parts = [];
    for (const k in entry) {
        if (k === 't' || k === 'wall' || k === 'label') continue;
        parts.push(k + '=' + entry[k]);
    }
    return parts.length ? ' (' + parts.join(', ') + ')' : '';
}

function fmtLine(entry) {
    const t = typeof entry.t === 'number' ? entry.t : 0;
    const s = String(t);
    const pad = s.length >= 6 ? '' : ' '.repeat(6 - s.length);
    return pad + s + '  ' + entry.label + fmtExtras(entry);
}

// The "worker was asleep" interval is the wall-clock gap between the last
// event of one lifecycle and the sw-start of the next. The report shows the
// LARGEST such gap: the extraction request itself wakes a (usually dead)
// service worker and appends a new sw-start, so the largest boundary gap is
// the meaningful overnight one, not the short extraction wake.
function swAsleepGap(swEvents) {
    let max = null;
    for (let i = 1; i < swEvents.length; i++) {
        if (swEvents[i].label !== 'sw-start') continue;
        const cur = swEvents[i];
        const prev = swEvents[i - 1];
        if (!cur || !prev) continue;
        const diff = (cur.wall || 0) - (prev.wall || 0);
        if (diff > 0 && (max === null || diff > max)) max = diff;
    }
    return max;
}

function fmtDuration(ms) {
    if (ms < 1000) return Math.round(ms) + 'ms';
    const s = Math.floor(ms / 1000);
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    const rs = s % 60;
    if (m < 60) return m + 'm' + (rs ? rs + 's' : '');
    const h = Math.floor(m / 60);
    const rm = m % 60;
    if (h < 24) return h + 'h' + (rm ? rm + 'm' : '');
    const d = Math.floor(h / 24);
    const rh = h % 24;
    return d + 'd' + (rh ? rh + 'h' : '');
}

/**
 * Build the plain-text timing report. Called only at extraction time (from
 * window.__spacesTiming in the popup), never on the first-paint path.
 *
 * @param {Array} popupEvents copy of the popup page's local buffer
 * @param {Array} swEvents copy of the service worker's buffer
 * @returns {string} the report text
 */
export function formatReport(popupEvents, swEvents) {
    const sep = '-'.repeat(60);
    const lines = [];
    lines.push('Spaces timing report');
    let version = '?';
    try {
        version = chrome.runtime.getManifest().version;
    } catch {
        // ignore
    }
    lines.push('extension: ' + version);
    lines.push('generated: ' + new Date().toISOString());
    let ua = '';
    try {
        ua = typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : '';
    } catch {
        // ignore
    }
    if (ua) lines.push('ua:        ' + ua);
    lines.push(sep);

    lines.push('SW  events (t = ms since sw-start):');
    if (!swEvents || !swEvents.length) {
        lines.push('    (none)');
    } else {
        for (const e of swEvents) lines.push('  ' + fmtLine(e));
    }

    lines.push('POPUP events (t = ms since popup-script-start):');
    if (!popupEvents || !popupEvents.length) {
        lines.push('    (none)');
    } else {
        for (const e of popupEvents) lines.push('  ' + fmtLine(e));
    }

    lines.push(sep);
    const gap = swAsleepGap(Array.isArray(swEvents) ? swEvents : []);
    lines.push(
        'gaps: sw-asleep ' +
            (gap != null ? '\u2248 ' + fmtDuration(gap) : '(none)') +
            ' (last event prev lifecycle \u2192 sw-start)'
    );

    return lines.join('\n');
}

// Service-worker-only: flush on suspend (worker dying) so the buffer survives.
try {
    if (
        isServiceWorker() &&
        typeof chrome !== 'undefined' &&
        chrome.runtime &&
        chrome.runtime.onSuspend
    ) {
        chrome.runtime.onSuspend.addListener(() => {
            try {
                flushNow(true);
            } catch {
                // ignore
            }
        });
    }
} catch {
    // ignore
}
