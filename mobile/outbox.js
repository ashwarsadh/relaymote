'use strict';
const fs = require('fs');
const path = require('path');

const STATE = require('../lib/config').STATE;
const FILE = path.join(STATE, 'outbox.json');

const SUSPECT_MS = 15 * 60 * 1000;
// 04-Nov-2026 (g2399, his 29-Oct "this reply is not going"): a busy session stopped the 15-min clock with no
// limit, so a message held for an always-running session (the Conductor) sat "pending" for up to 7 days and
// nobody was told. Past BUSY_CAP_MS it is flagged anyway, marked heldLong, so the phone says what is happening.
const BUSY_CAP_MS = Number(process.env.RELAYMOTE_OUTBOX_BUSY_CAP_MS) || 45 * 60 * 1000;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
// g1783: Desktop silently dropped a bridge send made 157 ms before a turn boundary. No queue row, no user
// row, yet the phone said "delivered" for 73 min. A bridge send (it has a uuid) must show up in the
// transcript within this long, else it is re-sent once under the same uuid, then called NOT delivered.
const ACCEPT_MS = Number(process.env.RELAYMOTE_OUTBOX_ACCEPT_MS) || 60 * 1000;
// 21-Oct-2026 (Ashwar, after Desktop crashed and restarted: "if I am losing some messages from the Relay mode, then
// we can help to fetch the missing things"): at-least-once. A composer send that STARTED a turn ("generating",
// "sent") must also show in the transcript within ACCEPT_MS, so it is re-delivered too — not only a bridge send.
// A message Desktop is holding itself ("held" with no uuid, "queued") is never re-sent: it has no transcript
// trace until the turn ends, and a re-send would double it. The window is 30 min (a Desktop restart takes
// minutes); the caller skips the whole check while Desktop is unreachable.
const RESEND_WINDOW_MS = 30 * 60 * 1000;
const REDELIVERABLE = new Set(['generating', 'sent', 'accepted', 'sent-now']);
// 29-Oct (Ashwar: "i sent msgs from relay kote and they never reached"): at 21:46 IST a send went into this outbox,
// then hung while Desktop's debugger link was timing out. It never got a delivery, so it was never re-sent, only
// flagged after 15 min. A send that has not finished after STUCK_MS never reached Desktop: it is re-delivered too.
const STUCK_MS = Number(process.env.RELAYMOTE_OUTBOX_STUCK_MS) || 3 * 60 * 1000;
const stuck = (e) => !e.delivery && !e.uuid;
const canRedeliver = (e) => !!e.uuid || REDELIVERABLE.has(String(e.delivery || '')) || stuck(e);

/** The re-sent text: a visible line saying it is a re-delivery, then his message unchanged. */
function redeliveryText(e, now = Date.now()) {
  const ist = (t) => new Date(t + 5.5 * 3600e3).toISOString().slice(11, 16);
  return `[Redelivered by Relaymote at ${ist(now)} IST: the first send at ${ist(e.at)} IST never reached this session]\n` + e.text;
}

// 10-Nov 01:45 IST, Ashwar: "relaymote still not working". With the disk saturated, the sync read of this 334 KB file on
// every poll held the event loop 34-83 s (loop-watch: load outbox.js:39). The file is read once; from then on memory is
// the outbox and the file is its copy, written in the background (only this process writes it). load() hands out a
// copy of the list, so a caller that drops entries without save() changes nothing.
let mem = null, dirty = false, writing = false, memMtime = 0, looked = 0;
function load() {
  // An edit from outside (a test, a hand fix) is seen: the file's time is looked at no more than once a second.
  if (mem && (dirty || writing || Date.now() - looked < 1000)) return mem.slice();
  let m = 0;
  try { m = fs.statSync(FILE).mtimeMs; } catch { if (!mem) mem = []; return mem.slice(); }
  looked = Date.now();
  if (mem && m === memMtime) return mem.slice();
  try { const j = JSON.parse(fs.readFileSync(FILE, 'utf8')); mem = Array.isArray(j.entries) ? j.entries : []; memMtime = m; } catch { if (!mem) mem = []; }
  return mem.slice();
}

function save(entries) {
  mem = entries.slice();
  dirty = true;
  if (!writing) { writing = true; setImmediate(writeOut); }
}

async function writeOut() {
  try {
    while (dirty) {
      dirty = false;
      const body = JSON.stringify({ entries: mem }, null, 1), tmp = FILE + '.tmp';
      try { await fs.promises.mkdir(STATE, { recursive: true }); await fs.promises.writeFile(tmp, body); await fs.promises.rename(tmp, FILE); memMtime = (await fs.promises.stat(FILE)).mtimeMs; } catch { }
    }
  } finally { writing = false; }
}

/** Write now, synchronously (process exit, tests). */
function flush() {
  if (!dirty && !writing) return;
  dirty = false;
  try { fs.mkdirSync(STATE, { recursive: true }); const tmp = FILE + '.tmp'; fs.writeFileSync(tmp, JSON.stringify({ entries: mem }, null, 1)); fs.renameSync(tmp, FILE); memMtime = fs.statSync(FILE).mtimeMs; } catch { }
}
process.on('exit', flush);

function norm(t) {
  return String(t || '').replace(/\s+/g, ' ').trim();
}

// An attachment rides as a LEADING "@<path>" line. Only those are skipped: any other "@" line is his
// text. Skipping every "@" line (g1085) joined the lines around a pasted chat mention ("@Name
// card ..1234: …") into a needle that never occurs in the transcript, so a delivered message went
// "waiting for a reply" after 15 min, and its Send again pre-check said it had not landed.
const ATTACH_LINE = /^@(?:[A-Za-z]:[\\/]|[\\/~]|\.{1,2}[\\/])/;
function needleFor(text) {
  const NL = String.fromCharCode(10), CR = String.fromCharCode(13);
  const lines = String(text || '').split(CR).join('').split(NL);
  let i = 0;
  while (i < lines.length && (!lines[i].trim() || ATTACH_LINE.test(lines[i].trim()))) i++;
  const spoken = lines.slice(i).filter(l => l.trim());
  const base = spoken.length ? spoken.join(' ') : lines.join(' ');
  const said = norm(base);
  // A reply opens with the quote, and every reply to one message opens the same, so its START would call a new reply
  // delivered on sight of the last one. Its END is the part that is his (app.js deliveryNeedle).
  // A reply batch (<!-- reply 1 --> ...) opens the same way every time too.
  return said[0] === '>' || said.startsWith('<!-- reply') ? said.slice(-60) : said.slice(0, 60);
}

function add({ id, session, text, delivery, uuid, parts }) {
  if (!norm(text)) return null;
  const entries = load();
  const e = {
    id: id || ('ob_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
    session, text: String(text), delivery: delivery || null,
    uuid: uuid || null, ...(parts ? { parts } : {}),
    at: Date.now(), confirmedAt: null, state: 'pending',
  };
  entries.push(e);
  save(entries);
  return e;
}

function setUuid(id, uuid) {
  const entries = load();
  const e = entries.find(x => x.id === id);
  if (!e) return null;
  e.uuid = uuid || null;
  save(entries);
  return e;
}

function markSent(id, { delivery, ok, error, proven } = {}) {
  const entries = load();
  const e = entries.find(x => x.id === id);
  if (!e) return null;
  if (e.state === 'confirmed') { e.delivery = delivery || e.delivery; save(entries); return e; }
  e.delivery = delivery || e.delivery;
  if (!ok) { e.state = 'failed'; e.error = String(error || 'send failed'); }
  else if (proven) { e.state = 'confirmed'; e.confirmedAt = Date.now(); }
  else e.state = 'pending';
  save(entries);
  return e;
}

function pending() {
  return load().filter(e => e.state === 'pending' || e.state === 'failed')
               .sort((a, b) => b.at - a.at);
}

function get(id) { return load().find(x => x.id === id) || null; }

function drop(id) {
  const entries = load().filter(x => x.id !== id);
  save(entries);
  return entries;
}

// 05-Dec-2026 (Ashwar: two requests to the Designer Conductor sat "delivered, waiting for a reply" for 63 and 134 min after it had
// answered, and each was RE-DELIVERED a minute after the first copy). The old version replaced the \n \r \t escapes BEFORE the
// doubled backslash, so a Windows path in his message (...\Desktop\new prints, stored in the transcript as ...\\new prints) reached
// the haystack as "Desktop\ ew prints": the \n of "\new" was eaten as a newline. The needle never matched, so a message that HAD
// arrived looked missing: never confirmed, and re-sent after 60 s. One pass, left to right, decodes each JSON escape exactly once.
function unescapeTranscript(t) {
  return String(t || '').replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (m, c) => {
    if (c.length === 5) return String.fromCharCode(parseInt(c.slice(1), 16));
    return c === 'n' || c === 'r' || c === 't' ? ' ' : c;
  });
}

const NL = String.fromCharCode(10);
function withoutQueueOps(text) {
  return String(text).split(NL).filter(l => l.indexOf('"type":"queue-operation"') < 0).join(NL);
}

// 21-Nov: the haystacks below were rebuilt from a 2 MB transcript tail on every 5 s tick, twice (reconcile, then
// checkAccepted per entry), for as long as a message sat pending -- an hour in a long turn. That was 3-4 s loop stalls
// (norm/unescapeTranscript/withoutQueueOps, 21-Nov 22:30 IST). The text is line-local (no escape or match spans a NL,
// lines join as one space), so a hay is kept per session and only the lines added since the last tick are processed.
const HAY_MAX = 6 * 1024 * 1024, HAY_KEEP = 3 * 1024 * 1024, ANCHOR = 4096, MEMO_MAX = 40;
const hayMemo = new Map();
let hayWork = 0;   // characters processed: lets a test see the work is incremental
const lineHay = (l, dropQueue) => (dropQueue && l.indexOf('"type":"queue-operation"') >= 0) ? '' : norm(unescapeTranscript(l));
function linesHay(text, dropQueue) {
  hayWork += text.length;
  const out = [];
  for (const l of text.split(NL)) { const h = lineHay(l, dropQueue); if (h) out.push(h); }
  return out.join(' ');
}
const join2 = (a, b) => (a && b) ? a + ' ' + b : (a || b);
// The same string as norm(unescapeTranscript(dropQueue ? withoutQueueOps(raw) : raw)), except that text which slid
// out of the front of the tail window may still be kept (more coverage, never less).
function hayFor(key, raw, dropQueue) {
  raw = String(raw || '');
  const m = hayMemo.get(key);
  if (m && m.raw === raw) return m.hay;
  let done = null, rest = raw;
  if (m && m.raw.length >= ANCHOR) {
    const k = raw.lastIndexOf(m.raw.slice(-ANCHOR));
    if (k >= 0) { done = m.done; rest = m.partial + raw.slice(k + ANCHOR); }
  }
  const i = rest.lastIndexOf(NL);
  const complete = i >= 0 ? rest.slice(0, i) : '', partial = i >= 0 ? rest.slice(i + 1) : rest;
  done = done === null ? linesHay(complete, dropQueue) : (complete ? join2(done, linesHay(complete, dropQueue)) : done);
  if (done.length > HAY_MAX) done = done.slice(-HAY_KEEP);
  const hay = partial ? join2(done, lineHay(partial, dropQueue)) : done;
  hayMemo.delete(key); hayMemo.set(key, { raw, done, partial, hay });
  if (hayMemo.size > MEMO_MAX) hayMemo.delete(hayMemo.keys().next().value);
  return hay;
}

const ACCEPTED_IDLE_MS = Number(process.env.RELAYMOTE_OUTBOX_ACCEPTED_IDLE_MS) || 5 * 60 * 1000;
const isBusy = (busy, id) => { try { return !!busy(id); } catch { return true; } };   // unknown = busy: never confirm on a guess

function reconcile(readText, now = Date.now(), busy = null) {
  const entries = load();
  if (!entries.length) return { confirmed: [], suspect: [], checked: 0 };

  const confirmed = [], suspect = [];
  const cache = new Map();
  let checked = 0;

  for (const e of entries) {
    if (e.state !== 'pending' && e.state !== 'failed') continue;
    checked++;
    let hay = cache.get(e.session);
    if (hay === undefined) {
      // A queue "enqueue" row is not delivery: a held message sits there until the turn ends, and
      // confirming on it dropped the message's Send now and × the moment it was queued.
      try { hay = hayFor('r:' + e.session, readText(e.session) || '', true); } catch { hay = ''; }
      cache.set(e.session, hay);
    }
    const needle = needleFor(e.text);
    if (needle && hay.includes(needle)) {
      e.state = 'confirmed'; e.confirmedAt = now;
      confirmed.push(e);
    } else if (e.acceptedAt && !e.heldByDesktop && busy && (now - e.acceptedAt) > ACCEPTED_IDLE_MS && !isBusy(busy, e.session)) {
      // 05-Dec: the session took it (a transcript row carries its uuid or text) and has since gone idle, so its turn on it is over.
      // Whatever odd text kept the needle from matching, "delivered, waiting for a reply" must not stay up for hours.
      e.state = 'confirmed'; e.confirmedAt = now; e.confirmedVia = 'accepted-idle';
      confirmed.push(e);
    } else if (!e.suspectedAt && (now - e.at) > SUSPECT_MS) {
      let working = false;
      if (busy) { try { working = !!busy(e.session); } catch { working = false; } }
      if (working && (now - e.at) <= BUSY_CAP_MS) continue;
      if (working) e.heldLong = true;
      e.suspectedAt = now;
      suspect.push(e);
    }
  }

  const kept = entries.filter(e => (now - e.at) < KEEP_MS);
  save(kept);
  return { confirmed, suspect, checked };
}

// Did Desktop take it at all? Any trace counts, queue rows included: an enqueue/remove carrying the text,
// a row carrying the uuid (queued_command attachment, remove.commandUuid), or the user turn itself.
function arrivedIn(raw, e, key = null) {
  if (!raw) return false;
  if (e.uuid && raw.includes(e.uuid)) return true;
  const needle = needleFor(e.text);
  return !!needle && (key ? hayFor(key, raw, false) : norm(unescapeTranscript(raw))).includes(needle);
}

// Returns the bridge sends that need a re-send now, and those that failed it. The caller re-sends and then
// calls markResent; nothing here talks to Desktop.
// held: { sessionId: [uuid, ...] } from bridge.heldUuids -- what Desktop still holds. A uuid there is accepted even with no
// transcript row yet (21-Nov: the end-of-turn queue writes none until the turn ends; two sends were wrongly "NOT delivered").
function checkAccepted(readText, now = Date.now(), held = null, desktopStartedAt = 0) {
  const entries = load();
  const resend = [], failed = [];
  let changed = false;
  const cache = new Map();
  for (const e of entries) {
    // 29-Dec: a queued message waits in Desktop for the whole turn. If Desktop (or the PC) restarted since it took it,
    // no longer holds it and no transcript has it, it was lost with the restart: send it again, however old it is.
    // Only after a restart, so a message he removed on the PC is never brought back.
    if (e.state === 'pending' && e.heldByDesktop && e.uuid && !e.resentAt && desktopStartedAt > e.acceptedAt && now - desktopStartedAt > ACCEPT_MS &&
        held && Array.isArray(held[e.session]) && !held[e.session].includes(e.uuid)) {
      let raw = cache.get(e.session);
      if (raw === undefined) { try { raw = readText(e.session) || ''; } catch { raw = ''; } cache.set(e.session, raw); }
      if (raw && !arrivedIn(raw, e, 'a:' + e.session)) { delete e.acceptedAt; delete e.heldByDesktop; changed = true; resend.push(e); continue; }
    }
    if (e.state !== 'pending' || !canRedeliver(e) || e.acceptedAt) continue;
    let raw = cache.get(e.session);
    if (raw === undefined) { try { raw = readText(e.session) || ''; } catch { raw = ''; } cache.set(e.session, raw); }
    if (arrivedIn(raw, e, 'a:' + e.session)) { e.acceptedAt = now; changed = true; continue; }
    if (e.uuid && held && Array.isArray(held[e.session]) && held[e.session].includes(e.uuid)) { e.acceptedAt = now; e.heldByDesktop = true; changed = true; continue; }
    // Only a fresh send is re-sent: an older one (from before this check, or a tail that no longer reaches
    // back to it) is left to the 15-minute suspect flag rather than risk a late duplicate.
    const due = stuck(e) ? STUCK_MS : ACCEPT_MS;
    if (!e.resentAt) { if (now - e.at > due && now - e.at < RESEND_WINDOW_MS) resend.push(e); continue; }
    if (now - e.resentAt > ACCEPT_MS) {
      e.state = 'failed'; e.notDelivered = true;
      e.error = 'NOT delivered: Desktop dropped it twice (sent, then re-delivered once). Nothing reached the session.';
      failed.push(e); changed = true;
    }
  }
  if (changed) save(entries);
  return { resend, failed };
}

function markResent(id, { ok, error, now = Date.now() } = {}) {
  const entries = load();
  const e = entries.find(x => x.id === id);
  if (!e) return null;
  e.resentAt = now;
  e.redelivered = true;
  if (!ok) { e.state = 'failed'; e.notDelivered = true; e.error = 'NOT delivered: the re-send failed (' + String(error || 'unknown') + ')'; }
  save(entries);
  return e;
}

// True once the outbox has re-delivered this entry: the original send, if it ever wakes, must not type it again.
const overtaken = (id) => { const e = id && get(id); return !!(e && (e.resendingAt || e.resentAt || e.state === 'confirmed')); };
// 8-Dec: Claude Desktop's debugger went away for ~5 min after an update; sends that hit "connect ECONNREFUSED" were marked failed and
// nothing ever tried them again (the staff PC showed "handing it to Claude" for over an hour). A refusal to connect means the message
// certainly did not arrive, so once the link is back it is sent again, plain, a few times at most, and never after 6 hours.
const CONN_ERR = /ECONNREFUSED|no cdp targets|cdp (probe |connect )?timeout|ws module unavailable|BG_TIMEOUT/i;
function connFailed(now = Date.now()) {
  return load().filter(e => e.state === 'failed' && !e.notDelivered && CONN_ERR.test(String(e.error || '')) && (e.connTries || 0) < 5
    && now - e.at < 6 * 3600e3 && now - (e.connTriedAt || 0) > 60000);
}
function markConnRetry(id, { ok, uuid, delivery, error, now = Date.now() } = {}) {
  const entries = load(); const e = entries.find(x => x.id === id);
  if (!e) return null;
  e.connTries = (e.connTries || 0) + 1; e.connTriedAt = now;
  if (ok) { e.state = 'pending'; e.error = null; e.delivery = delivery || 'accepted'; if (uuid && !e.uuid) e.uuid = uuid; }
  else e.error = String(error || e.error);
  save(entries); return e;
}

function markResending(id, now = Date.now()) {
  const entries = load(); const e = entries.find(x => x.id === id);
  if (e) { e.resendingAt = now; save(entries); }
}

module.exports = { connFailed, markConnRetry, CONN_ERR, hayFor, hayWork: () => hayWork, _resetHay() { hayMemo.clear(); hayWork = 0; }, flush, _reset() { mem = null; dirty = false; memMtime = 0; looked = 0; }, overtaken, markResending, STUCK_MS, redeliveryText, canRedeliver, RESEND_WINDOW_MS, checkAccepted, markResent, arrivedIn, ACCEPT_MS, withoutQueueOps, add, setUuid, markSent, pending, get, drop, reconcile, load, norm, needleFor, unescapeTranscript, SUSPECT_MS, BUSY_CAP_MS, KEEP_MS, FILE };
