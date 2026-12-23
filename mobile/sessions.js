'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = process.env.USERPROFILE || os.homedir();
const STORE = path.join(require('../lib/config').APPDATA, 'Claude', 'claude-code-sessions');
const PROJECTS = path.join(require('../lib/config').CLAUDE_HOME, 'projects');

let cache = { at: 0, dirKey: '', list: [], byId: new Map() };
let parsed = new Map();
let inflight = null;
const TTL_MS = 12000;

function storeDirs() {
  const out = [];
  let accounts = [];
  try { accounts = fs.readdirSync(STORE); } catch { return out; }
  for (const a of accounts) {
    let orgs = [];
    try { orgs = fs.readdirSync(path.join(STORE, a)); } catch { continue; }
    for (const o of orgs) out.push(path.join(STORE, a, o));
  }
  return out;
}

function dirFingerprint(dirs) {
  let k = '';
  for (const d of dirs) {
    try { k += d + ':' + fs.statSync(d).mtimeMs + ';'; } catch {}
  }
  return k;
}

function shape(d, file) {
  return {
    id: d.sessionId,
    cliSessionId: d.cliSessionId || null,
    title: d.title || '(untitled)',
    cwd: d.cwd || d.originCwd || null,
    model: d.model || null,
    effort: d.effort || null,
    archived: !!d.isArchived,
    permissionMode: d.permissionMode || null,
    createdAt: d.createdAt || 0,
    lastActivityAt: d.lastActivityAt || d.lastFocusedAt || d.createdAt || 0,
    turns: d.completedTurns || 0,
    suggestion: d.promptSuggestion || null,
    // Which turn the Desktop's dot is about: its "Awaiting input" can come from its own post-turn
    // classifier (postTurnSummary status "blocked"), not only from a real question or permission.
    turnMark: d.lastAssistantUuid || (d.completedTurns != null ? 'turns:' + d.completedTurns : null),
    blockedNeed: d.postTurnSummary && d.postTurnSummary.status_category === 'blocked' ? String(d.postTurnSummary.needs_action || '').slice(0, 200) : null,
    file,
  };
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const n = i++; out[n] = await fn(items[n], n); }
  }));
  return out;
}

// 18-Nov: the store holds ~6,700 records (715 MB) on the live PC, and the first scan after every daemon start read and
// parsed all of them: the phone's first /api/bootstrap waited 10-17 s after each update or restart. The small shaped
// records are kept in STATE/sessions-shape.json with each file's mtime and size; a start stats every file and reads only
// those that changed. Saved at most every 5 min (and 10 s after the first scan), only when something changed. Tied to the
// app version, so a new shape() is never fed an old shape.
const SHAPE_FILE = path.join(require('../lib/config').STATE, 'sessions-shape.json');
const SHAPE_VER = (() => { try { return require('../package.json').version; } catch { return '?'; } })();
let shapeSeeded = null, shapeDirty = false, shapeTimer = null, shapeSavedAt = 0;
// 19-Nov: read without blocking. After a PC reboot the cold read of this 6 MB file held the event loop 5.0 s
// (seedShapes sessions.js:74, leaf readFileUtf8). Every scan awaits the one read; the parse is ~0.1 s.
function seedShapes() {
  if (shapeSeeded) return shapeSeeded;
  shapeSeeded = (async () => {
    if (parsed.size) return;
    try {
      const j = JSON.parse(await fs.promises.readFile(SHAPE_FILE, 'utf8'));
      if (!j || j.v !== SHAPE_VER || !Array.isArray(j.entries) || parsed.size) return;
      for (const [file, e] of j.entries) if (e && e.rec) parsed.set(file, { mtimeMs: e.mtimeMs, size: e.size, statAt: 0, rec: e.rec });
    } catch {}
  })();
  return shapeSeeded;
}
function saveShapes() {
  shapeTimer = null;
  if (!shapeDirty) return Promise.resolve(false);
  shapeDirty = false; shapeSavedAt = Date.now();
  const entries = [...parsed].map(([file, e]) => [file, { mtimeMs: e.mtimeMs, size: e.size, rec: e.rec }]);
  const tmp = SHAPE_FILE + '.tmp';
  return fs.promises.mkdir(path.dirname(SHAPE_FILE), { recursive: true })
    .then(() => fs.promises.writeFile(tmp, JSON.stringify({ v: SHAPE_VER, at: Date.now(), entries })))
    .then(() => fs.promises.rename(tmp, SHAPE_FILE)).then(() => true, () => false);
}
function shapesChanged() {
  shapeDirty = true;
  if (shapeTimer) return;
  const wait = shapeSavedAt ? Math.max(10000, 5 * 60000 - (Date.now() - shapeSavedAt)) : 10000;
  shapeTimer = setTimeout(saveShapes, wait);
  if (shapeTimer.unref) shapeTimer.unref();
}

// 22-Dec (Ashwar: "the app is not updating the models"): an idle session's record was re-read only every 10 min (and a
// rewrite in place does not move the folder's time), so a model changed on the PC stayed old in the list. A watcher
// marks the rewritten record for re-reading, so the next refresh shows it within seconds.
const watched = new Map();
function watchStore(dirs) {
  for (const dir of dirs) {
    if (watched.has(dir)) continue;
    try {
      const w = fs.watch(dir, (ev, name) => {
        const f = String(name || '');
        if (!f.startsWith('local_') || !f.endsWith('.json')) return;
        const hit = parsed.get(path.join(dir, f));
        if (hit) { hit.statAt = 0; hit.dirty = true; }
        cache.dirKey = null; cache.at = 0;
      });
      w.on('error', () => { try { w.close(); } catch {} watched.delete(dir); });
      if (w.unref) w.unref();
      watched.set(dir, w);
    } catch {}
  }
}

async function scan() {
  await seedShapes();
  const dirs = storeDirs();
  watchStore(dirs);
  const files = [];
  for (const dir of dirs) {
    let names = [];
    try { names = await fs.promises.readdir(dir); } catch { continue; }
    for (const f of names) {
      if (f.startsWith('local_') && f.endsWith('.json')) files.push(path.join(dir, f));
    }
  }

  const seen = new Set();
  const now = Date.now();
  let changed = false;
  const recs = await mapLimit(files, 24, async file => {
    seen.add(file);
    const hit = parsed.get(file);
    if (hit && hit.rec && !hit.dirty) {
      const age = now - (hit.rec.lastActivityAt || 0);
      const since = now - (hit.statAt || 0);
      const recheck = age < 10 * 60 * 1000 ? 0
                    : age < 6 * 60 * 60 * 1000 ? 60 * 1000
                    : 10 * 60 * 1000;
      if (since < recheck) return hit.rec;
    }
    let st;
    try { st = await fs.promises.stat(file); } catch { return null; }
    if (hit) hit.statAt = now;
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.rec;
    let d;
    try { d = JSON.parse(await fs.promises.readFile(file, 'utf8')); } catch { return null; }
    if (!d || !d.sessionId) return null;
    const rec = shape(d, file);
    parsed.set(file, { mtimeMs: st.mtimeMs, size: st.size, statAt: now, rec });
    changed = true;
    return rec;
  });

  for (const k of parsed.keys()) if (!seen.has(k)) { parsed.delete(k); changed = true; }
  if (changed) shapesChanged();

  const byId = new Map();
  for (const r of recs) {
    if (!r) continue;
    const prev = byId.get(r.id);
    if (!prev || r.lastActivityAt > prev.lastActivityAt) byId.set(r.id, r);
  }
  const list = [...byId.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt);
  cache = { at: Date.now(), dirKey: dirFingerprint(dirs), list, byId };
  return cache;
}

function refresh({ force = false } = {}) {
  if (inflight) return inflight;
  if (!force && Date.now() - cache.at <= TTL_MS) return Promise.resolve(cache);
  if (!force && cache.list.length && dirFingerprint(storeDirs()) === cache.dirKey) {
    cache.at = Date.now();
    return Promise.resolve(cache);
  }
  inflight = scan().finally(() => { inflight = null; });
  return inflight;
}

function index() { return cache; }
function get(id) { return cache.byId.get(id) || null; }

const STALE_RUN_MS = 10 * 60 * 1000;

/* Seen dots (29-Sep: "needs you" stayed on a session he had opened; it cleared only later). The
   Desktop keeps "Awaiting input" for a turn its own classifier called blocked, and opening the session
   there does not clear it (measured: focused at 21:03Z, still awaiting at 21:12Z). So opening a session
   in the app records its current turn as SEEN, and the dot for THAT turn stays down. A new turn has a
   new mark, so it can raise the dot again. The app only sends this when no question or permission
   prompt is actually open in that session. Persisted, pruned after 14 days. */
const ACK_FILE = path.join(require('../lib/config').STATE, 'dot-seen.json');
let acks = null, ackVer = 0;
function loadAcks() {
  if (acks) return acks;
  try { acks = JSON.parse(fs.readFileSync(ACK_FILE, 'utf8')) || {}; } catch { acks = {}; }
  return acks;
}
function ackDot(id, mark) {
  if (!id || !mark) return false;
  const a = loadAcks(), now = Date.now();
  a[id] = { mark, at: now };
  for (const k of Object.keys(a)) if (now - (a[k].at || 0) > 14 * 864e5) delete a[k];
  ackVer++;
  try { fs.writeFileSync(ACK_FILE, JSON.stringify(a)); } catch {}
  return true;
}
const ackVersion = () => ackVer;

function decorate(list, snapshot) {
  const dots = new Map();
  if (snapshot && Array.isArray(snapshot.sessions)) {
    for (const s of snapshot.sessions) {
      dots.set(s.sessionId, {
        dot: s.statusDot || (s.running ? 'Running' : s.awaiting ? 'Awaiting input' : null),
        group: s.group || null,
        awaiting: !!s.awaiting,
        running: !!s.running,
        unread: !!s.unread,
      });
    }
  }
  const active = snapshot && snapshot.active ? snapshot.active : null;
  const seen = loadAcks();
  const apiS = require('./api-sessions');
  const apiIds = apiS.ids();   // once: per session it was two stats and a Set merge, ~2,000 stats per list on the phone's thread
  return list.map(s => {
    const d0 = dots.get(s.id);
    // An API session (claude-api service, g1871) answers a program: it never shows an unread or awaiting dot.
    const api = apiS.isApi(s, apiIds);
    const d = d0 && api ? { ...d0, awaiting: false, unread: false, dot: d0.running ? d0.dot : null } : d0;
    const ack = seen[s.id];
    const acked = !!(d && (d.awaiting || d.unread) && !d.running && ack && s.turnMark && ack.mark === s.turnMark);
    // 27-Oct: Desktop leaves lastActivityAt in its session file unchanged while a resumed session works (the doorbell
    // session read 20-Oct while its transcript was written that night), so a running session sorted 7 days back,
    // past the list's 300, and read "stalled". For a running session the transcript's last write is the activity.
    let at = s.lastActivityAt || 0;
    if (d && d.running) {
      const st = transcriptStamp(s);
      const m = st ? Number(String(st).split(':')[1]) : 0;
      if (m > at) at = Math.round(m);
    }
    return {
      ...s,
      lastActivityAt: at,
      dot: d ? (acked ? null : d.dot) : null,
      group: d ? d.group : null,
      awaiting: d ? (d.awaiting && !acked) : false,
      running: d ? d.running : false,
      unread: d ? (d.unread && !acked) : false,
      seen: acked,
      active: s.id === active,
      live: !!d,
      stalled: !!(d && d.running && at && (Date.now() - at) > STALE_RUN_MS),
      quietFor: d && d.running && at ? Date.now() - at : 0,
      bgJobs: d && d.running ? 0 : ((liveJobs(s.id) || {}).n || 0),
      bgWhat: d && d.running ? '' : ((liveJobs(s.id) || {}).what || ''),
      api,
    };
  });
}

function folders(list) {
  const m = new Map();
  for (const s of list) {
    if (s.archived) continue;
    const cwd = s.cwd || '(no folder)';
    let e = m.get(cwd);
    if (!e) { e = { cwd, name: path.basename(cwd) || cwd, count: 0, lastActivityAt: 0, running: 0, awaiting: 0 }; m.set(cwd, e); }
    e.count++;
    if (s.lastActivityAt > e.lastActivityAt) e.lastActivityAt = s.lastActivityAt;
    if (s.running) e.running++;
    if (s.awaiting) e.awaiting++;
  }
  return [...m.values()].sort((a, b) => b.lastActivityAt - a.lastActivityAt);
}

function slugFor(cwd) {
  return String(cwd || '').replace(/[^A-Za-z0-9]/g, '-');
}

let projectDirsCache = { at: 0, dirs: [] };
function projectDirs() {
  if (Date.now() - projectDirsCache.at < 30000 && projectDirsCache.dirs.length) return projectDirsCache.dirs;
  let dirs = [];
  try { dirs = fs.readdirSync(PROJECTS).map(d => path.join(PROJECTS, d)); } catch {}
  projectDirsCache = { at: Date.now(), dirs };
  return dirs;
}

// 17-Nov: a session whose transcript is not under its cwd's slug (a worktree, a moved folder, no transcript yet) cost one
// existsSync in EVERY project folder, on every call, for every such session: 38.5 s of loop stalls in 15 stalls on 16-Nov
// (leaf existsSync, up to 2.8 s each). A miss now looks the id up in one index of the folders' .jsonl names, rebuilt at
// most every 15 s, re-listing only the folders whose mtime moved. First folder wins, as before.
const TRANSCRIPT_INDEX_MS = 15000;
let tIndex = { at: 0, dirs: new Map(), ids: new Map() };
function transcriptIndex() {
  if (Date.now() - tIndex.at < TRANSCRIPT_INDEX_MS) return tIndex.ids;
  const dirs = new Map(), ids = new Map();
  for (const d of projectDirs()) {
    let m;
    try { m = fs.statSync(d).mtimeMs; } catch { continue; }
    const prev = tIndex.dirs.get(d);
    let names = prev && prev.mtimeMs === m ? prev.names : null;
    if (!names) { try { names = fs.readdirSync(d).filter(n => n.endsWith('.jsonl')); } catch { names = []; } }
    dirs.set(d, { mtimeMs: m, names });
    for (const n of names) if (!ids.has(n)) ids.set(n, path.join(d, n));
  }
  tIndex = { at: Date.now(), dirs, ids };
  return ids;
}

// 19-Nov: every transcript read stat-ed its file first, synchronously; on a busy disk one existsSync held the event
// loop 2.0 s (transcriptPath sessions.js:298). A found path is trusted for PATH_TTL_MS; a miss is never cached, so a
// transcript that appears is found on the next call.
const PATH_TTL_MS = 30000;
const pathSeen = new Map();
function transcriptPath(sess) {
  if (!sess || !sess.cliSessionId) return null;
  const direct = path.join(PROJECTS, slugFor(sess.cwd), sess.cliSessionId + '.jsonl');
  const memo = pathSeen.get(direct);
  // 24-Dec (g3211 follow-up): an expired path is still answered at once and checked again off the main thread. The
  // synchronous existsSync cost 19.5 s of freezes in one day (a busy disk answers one in up to 3 s).
  if (memo) { if (Date.now() - memo.at >= PATH_TTL_MS) recheck(direct, memo); return memo.file; }
  let file = null;
  if (fs.existsSync(direct)) file = direct;
  else { const hit = transcriptIndex().get(sess.cliSessionId + '.jsonl'); if (hit && fs.existsSync(hit)) file = hit; }
  if (file) { pathSeen.set(direct, { file, at: Date.now() }); if (pathSeen.size > 2000) pathSeen.delete(pathSeen.keys().next().value); }
  else pathSeen.delete(direct);
  return file;
}

// prime(): the same look-ups done with async file calls (libuv threads) just before the synchronous functions need
// them, so a slow disk delays one request and not the whole app. What it finds is trusted for PRIMED_MS only.
const PRIMED_MS = 1000;
const stampSeen = new Map(), tailSeen = new Map();
const exists = (f) => fs.promises.access(f).then(() => true, () => false);
function recheck(direct, memo) {
  if (memo.checking) return;
  memo.checking = true;
  (async () => {
    if (memo.file !== direct && await exists(direct)) return pathSeen.set(direct, { file: direct, at: Date.now() });
    if (await exists(memo.file)) { memo.at = Date.now(); memo.checking = false; }
    else pathSeen.delete(direct);
  })().catch(() => { memo.checking = false; });
}
async function prime(list, { tail = 0 } = {}) {
  await Promise.all([].concat(list || []).filter(s => s && s.cliSessionId).map(async (sess) => {
    try {
      const direct = path.join(PROJECTS, slugFor(sess.cwd), sess.cliSessionId + '.jsonl');
      let memo = pathSeen.get(direct);
      if (!memo) {
        let file = await exists(direct) ? direct : null;
        if (!file) { const hit = transcriptIndex().get(sess.cliSessionId + '.jsonl'); if (hit && await exists(hit)) file = hit; }
        if (!file) return;
        memo = { file, at: Date.now() }; pathSeen.set(direct, memo);
      }
      const st = await fs.promises.stat(memo.file);
      stampSeen.delete(memo.file); stampSeen.set(memo.file, { stamp: st.size + ':' + st.mtimeMs, at: Date.now() });
      if (stampSeen.size > 1000) stampSeen.delete(stampSeen.keys().next().value);
      if (!tail) return;
      const start = Math.max(0, st.size - tail), buf = Buffer.alloc(st.size - start);
      const fh = await fs.promises.open(memo.file, 'r');
      try { const { bytesRead } = await fh.read(buf, 0, buf.length, start); if (bytesRead !== buf.length) return; }
      finally { await fh.close(); }
      tailSeen.clear();   // one at a time: each is up to 512 KB
      tailSeen.set(memo.file, { buf, size: tail, start, total: st.size, at: Date.now() });
    } catch {}
  }));
}

function readWindow(file, size, endAt) {
  // The newest bytes prime() already read off the main thread, used once.
  const t = endAt == null ? tailSeen.get(file) : null;
  if (t && t.size >= size && Date.now() - t.at < PRIMED_MS) {
    tailSeen.delete(file);
    if (t.size === size) return { text: t.buf.toString('utf8'), start: t.start, end: t.total, total: t.total, truncated: t.start > 0 };
  }
  const fd = fs.openSync(file, 'r');
  try {
    const total = fs.fstatSync(fd).size;
    const end = Math.max(0, Math.min(endAt == null ? total : endAt, total));
    const start = Math.max(0, end - size);
    const len = end - start;
    if (len <= 0) return { text: '', start: 0, end, total, truncated: false };
    const buf = Buffer.allocUnsafe(len);
    fs.readSync(fd, buf, 0, len, start);
    return { text: buf.toString('utf8'), start, end, total, truncated: start > 0 };
  } finally { fs.closeSync(fd); }
}

const INJECTED = [
  /^\s*<task-notification>/i,
  /^\s*\[SYSTEM NOTIFICATION/i,
  /^\s*\[Image: original \d+x\d+/i,
  /^\s*<command-(name|message|args)>/i,
  /^\s*<local-command-std(out|err)>/i,
  /^\s*<system-reminder>/i,
  /^A session-scoped Stop hook is now active/i,
  /^\s*Caveat: The messages below were generated/i,
  /^\s*Base directory for this skill:/i,
  /^\s*\[Request interrupted by user/i,
  /^\s*\[Request cancelled/i,
  /^\s*\[User dismissed/i,
  /^\s*Stop hook feedback:/i,
  /^\s*<user-prompt-submit-hook>/i,
  /^\s*<cross-session-message/i,
  /^\s*<side-sessions-event>/i,
  /^\s*<ci-monitor-event/i,
];
const isInjected = (t) => INJECTED.some(rx => rx.test(String(t || '')));

// 29-Oct (Ashwar: "This side session message showing up in relay mode does not have any relevance and only
// takes up space"): the app sends a side-session note as <system-reminder> blocks plus a <side-sessions-event>.
// Only the reminders were stripped, so the event was left and showed as HIS message (a 15-line orange bubble).
const FRAMES = [['<system-reminder>', '</system-reminder>'], ['<side-sessions-event>', '</side-sessions-event>'],
                ['<ci-monitor-event', '</ci-monitor-event>']];
const FRAME_RX = /<system-reminder>|<side-sessions-event>|<ci-monitor-event/i;
function stripFraming(text) {
  let t = String(text || '');
  for (const [o, c] of FRAMES) {
    for (let i = 0; i < 8; i++) {
      const open = t.indexOf(o);
      if (open < 0) break;
      const close = t.indexOf(c, open);
      if (close < 0) break;
      t = (t.slice(0, open) + t.slice(close + c.length));
    }
  }
  return t.trim();
}

/** An app-injected turn he did not type: side-session notes, a CI event, a status-only reminder, a relayed
 *  message. The phone shows it as one thin bar (tap to open), never as his bubble, never read aloud. */
function noticeOf(raw) {
  const t = String(raw || '');
  const names = [];
  const rx = /The session "([^"]{1,80})" you started/g;
  let m;
  while ((m = rx.exec(t)) && names.length < 12) if (!names.includes(m[1])) names.push(m[1]);
  let kind = null;
  if (/<side-sessions-event>/i.test(t) || names.length) kind = 'side';
  else if (/<ci-monitor-event/i.test(t)) kind = 'ci';
  else if (/^\s*<cross-session-message/i.test(t)) kind = 'peer';
  else if (/^\s*<system-reminder>/i.test(t) && !stripFraming(t)) kind = 'reminder';
  if (!kind) return null;
  if (kind === 'peer') { const n = t.match(/<cross-session-message[^>]*\bname="([^"]{1,60})"/); if (n) names.push(n[1]); }
  return { kind, names };
}

function commandAsTyped(text) {
  const t = String(text || '');
  const n = /<command-name>\s*([^<]+?)\s*<\/command-name>/.exec(t);
  if (!n) return null;
  const a = /<command-args>([\s\S]*?)<\/command-args>/.exec(t);
  const name = n[1].startsWith('/') ? n[1] : '/' + n[1];
  return (name + ' ' + (a ? a[1] : '')).trim();
}

function unwrap(text) {
  const raw = String(text || '');
  // His own words first, framing after (an @upload line, his sentence, then the app's blocks): keep his words.
  if (!isInjected(raw)) return { text: FRAME_RX.test(raw) ? (stripFraming(raw) || raw) : raw, injected: false };
  const bare = stripFraming(raw);
  if (bare && bare.length > 12 && FRAME_RX.test(raw) && !isInjected(bare)) {
    return { text: bare, injected: false };
  }
  return { text: raw, injected: true };
}

const noticeRow = (raw, ts) => {
  const n = noticeOf(raw);
  return n ? { role: 'notice', ts, kind: n.kind, names: n.names, text: clip(raw, TEXT_LIMIT) } : null;
};

const USER_ATTACHMENTS = new Set(['file', 'image', 'pasted_text', 'pasted_image', 'selected_lines', 'screenshot']);
const TEXT_LIMIT = 4000;
const SPOKEN_LIMIT = 40000;
const PAGE_BUDGET = 600 * 1024;
function clip(s, n = TEXT_LIMIT) {
  s = String(s == null ? '' : s);
  return s.length > n ? s.slice(0, n) + '\n… [' + (s.length - n) + ' more characters]' : s;
}

const STEP_VERBS = {
  Bash: ['Ran', 'Running'], BashTool: ['Ran', 'Running'], PowerShell: ['Ran', 'Running'],
  Read: ['Read', 'Reading'], Edit: ['Edited', 'Editing'], MultiEdit: ['Edited', 'Editing'],
  NotebookEdit: ['Edited', 'Editing'], Write: ['Created', 'Creating'],
  Grep: ['Searched', 'Searching'], Glob: ['Searched', 'Searching'], LS: ['Listed', 'Listing'],
  WebFetch: ['Fetched', 'Fetching'], WebSearch: ['Searched web', 'Searching web'],
  Task: ['Ran agent', 'Running agent'], Agent: ['Ran agent', 'Running agent'], Skill: ['Ran skill', 'Running skill'],
  TaskGet: ['Read task', 'Reading task'], TaskList: ['Listed tasks', 'Listing tasks'],
  TaskCreate: ['Added task', 'Adding task'], TaskStop: ['Stopped task', 'Stopping task'],
  TodoWrite: ['Updated todos', 'Updating todos'],
  EnterPlanMode: ['Started planning', 'Making a plan'], ExitPlanMode: ['Proposed plan', 'Proposing plan'],
  AskUserQuestion: ['Asked', 'Asking'], SendUserFile: ['Sent', 'Sending'], SendUserMessage: ['Sent', 'Sending'],
};
function baseName(p) {
  const t = String(p || '');
  const i = Math.max(t.lastIndexOf('/'), t.lastIndexOf('\\'));
  return i >= 0 ? t.slice(i + 1) : t;
}
function stepLabel(name, input) {
  const i = input && typeof input === 'object' ? input : {};
  const str = (k) => (typeof i[k] === 'string' && i[k].trim()) ? i[k].trim() : '';
  if (name === 'SendMessage' && str('to')) {
    return { done: 'Messaged @' + str('to'), running: 'Messaging @' + str('to'), meta: clip(str('message'), 200) };
  }
  if (name === 'mcp__ccd_session_mgmt__send_message' || name === 'SendMessage') {
    return { done: 'Messaged teammate', running: 'Messaging teammate', meta: clip(str('message'), 200), to: str('session_id') || str('to') || '' };
  }
  const v = STEP_VERBS[name];
  if (v) {
    let meta = '';
    switch (name) {
      case 'Bash': case 'BashTool': case 'PowerShell': meta = str('description') || str('command') || 'a command'; break;
      case 'Read': case 'Edit': case 'MultiEdit': case 'NotebookEdit': case 'Write':
        meta = baseName(str('file_path') || str('notebook_path')); break;
      case 'Grep': case 'Glob': meta = str('pattern'); break;
      case 'WebFetch': meta = str('url'); break;
      case 'WebSearch': meta = str('query'); break;
      case 'Task': case 'Agent': meta = str('description'); break;
      case 'Skill': meta = str('skill') ? '/' + str('skill') : ''; break;
      default: meta = '';
    }
    return { done: v[0], running: v[1], meta: clip(meta, 160) };
  }
  if (String(name).startsWith('mcp__')) {
    const parts = String(name).split('__');
    const label = (parts[2] || parts[1] || name).replace(/_/g, ' ');
    return { done: 'Used ' + label, running: 'Using ' + label, meta: '' };
  }
  return { done: 'Used ' + name, running: 'Using ' + name, meta: '' };
}

function peerRow(origin, ts, fallbackText) {
  let name = origin.name || null;
  let body = typeof origin.body === 'string' && origin.body.trim() ? origin.body : '';
  const raw = String(fallbackText || '');
  const open = raw.indexOf('<cross-session-message');
  if (open >= 0) {
    const gt = raw.indexOf('>', open);
    const attrs = gt > open ? raw.slice(open, gt) : '';
    const nm = attrs.match(/(?:^|\s)(?:from-)?name="([^"]*)"/);
    if (!name && nm) name = nm[1];
    if (!body && gt > open) {
      const close = raw.indexOf('</cross-session-message>', gt);
      body = raw.slice(gt + 1, close > gt ? close : undefined).trim();
    }
  }
  if (!body) body = raw;
  return { role: 'peer', ts, from: origin.from || null, name,
           msgId: origin.msg_id || null, text: clip(body, SPOKEN_LIMIT) };
}

function flatten(row) {
  const t = row.type;
  const ts = row.timestamp || null;

  if (t === 'user') {
    const c = row.message && row.message.content;
    // Desktop shows a compaction summary as one collapsed "Session compacted" row, never as his message.
    if (row.isCompactSummary) {
      const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b && b.type === 'text').map(b => b.text).join('\n') : '';
      return { role: 'compact', ts, text: clip(text, SPOKEN_LIMIT) };
    }
    if (row.origin && row.origin.kind === 'peer') {
      return peerRow(row.origin, ts, typeof c === 'string' ? c : '');
    }
    if (typeof c === 'string') {
      if (!c.trim()) return null;
      { const u = unwrap(c); if (u.injected) return noticeRow(c, ts) || { role: 'system', ts, text: clip(u.text, 600) };
        return { role: 'user', ts, text: clip(u.text, SPOKEN_LIMIT) }; }
      return { role: 'user', ts, text: clip(c, SPOKEN_LIMIT) };
    }
    if (Array.isArray(c)) {
      const results = c.filter(b => b && b.type === 'tool_result');
      if (results.length) {
        const body = results.map(r => {
          const rc = r.content;
          if (typeof rc === 'string') return rc;
          if (Array.isArray(rc)) return rc.map(x => (x && x.type === 'text' ? x.text : '')).join('\n');
          return '';
        }).join('\n');
        const forAsk = results[0].tool_use_id || null;
        if (/^\s*(Your questions have been answered|The user answered:)/i.test(body)) {
          const pairs = [];
          const rx = /"(.+?)"="(.*?)"(?=\s*,\s*"|\s*[^"]*$)/gs;
          let m2;
          while ((m2 = rx.exec(body)) !== null) pairs.push({ q: m2[1], a: m2[2] });
          if (pairs.length) return { role: 'answered', ts, pairs, forAsk, forTools: [forAsk].filter(Boolean) };
        }
        if (/^\s*The user did not answer the questions/i.test(body)) {
          return { role: 'answered', ts, pairs: [], dismissed: true, forAsk, forTools: [forAsk].filter(Boolean) };
        }
        return { role: 'result', ts, text: clip(body, 1500), error: !!results[0].is_error,
                 forTools: results.map(r => r.tool_use_id).filter(Boolean) };
      }
      const text = c.filter(b => b && b.type === 'text').map(b => b.text).join('\n');
      if (!text.trim()) return null;
      { const u = unwrap(text); if (u.injected) return noticeRow(text, ts) || { role: 'system', ts, text: clip(u.text, 600) };
        return { role: 'user', ts, text: clip(u.text, SPOKEN_LIMIT) }; }
      return { role: 'user', ts, text: clip(text, SPOKEN_LIMIT) };
    }
    return null;
  }

  if (t === 'assistant') {
    const m = row.message || {};
    const blocks = Array.isArray(m.content) ? m.content : [];
    const out = { role: 'assistant', ts, model: m.model || null, stop: m.stop_reason || null, text: '', thinking: '', tools: [] };
    for (const b of blocks) {
      if (!b) continue;
      if (b.type === 'text') out.text += (out.text ? '\n' : '') + b.text;
      else if (b.type === 'thinking') out.thinking += (out.thinking ? '\n' : '') + (b.thinking || '');
      else if (b.type === 'tool_use' && b.name === 'AskUserQuestion') {
        out.ask = {
          id: b.id || null,
          questions: (((b.input || {}).questions) || []).slice(0, 6).map(q => ({
            header: String(q.header || '').slice(0, 40),
            question: String(q.question || '').slice(0, 400),
            multiSelect: !!q.multiSelect,
            options: (q.options || []).slice(0, 8).map(o => ({
              label: String(o.label || '').slice(0, 80),
              description: String(o.description || '').slice(0, 200),
            })),
          })),
        };
      }
      else if (b.type === 'tool_use') {
        out.tools.push({ id: b.id || null, name: b.name, input: clip(JSON.stringify(b.input || {}), 600),
                         label: stepLabel(b.name, b.input) });
        // A file handed to the user is shown as a player/preview, so its paths travel whole: the
        // clipped input above can cut a long caption's file list in half.
        if (/SendUserFile$/.test(b.name || '') && b.input && Array.isArray(b.input.files)) {
          const t = out.tools[out.tools.length - 1];
          t.files = b.input.files.filter(f => typeof f === 'string').slice(0, 20);
          t.caption = typeof b.input.caption === 'string' ? clip(b.input.caption, 600) : '';
        }
      }
    }
    out.text = clip(out.text, SPOKEN_LIMIT);
    out.thinking = clip(out.thinking, 2000);
    if (!out.text && !out.thinking && !out.tools.length && !out.ask) return null;
    if (m.usage) {
      out.usage = {
        in: (m.usage.input_tokens || 0) + (m.usage.cache_read_input_tokens || 0) + (m.usage.cache_creation_input_tokens || 0),
        out: m.usage.output_tokens || 0,
      };
    }
    return out;
  }

  if (t === 'attachment' && row.attachment) {
    const a = row.attachment;
    if (a.type === 'queued_command' && a.origin && a.origin.kind === 'peer') return peerRow(a.origin, ts, a.prompt);
    // g1384: his message sent while the session was busy is handed to the running turn, and the
    // transcript records it ONLY as this row, never as a user message. It was dropped here, so his
    // message vanished from the chat once delivered (39 of them in one long chat).
    if (a.type === 'queued_command' && a.origin && a.origin.kind === 'human') {
      const p = a.prompt;
      const text = typeof p === 'string' ? p : Array.isArray(p) ? p.filter(b => b && b.type === 'text').map(b => b.text).join('\n') : '';
      if (!text.trim()) return null;
      const u = unwrap(text);
      return u.injected ? null : { role: 'user', ts, text: clip(u.text, SPOKEN_LIMIT), midTurn: true };
    }
    if (!USER_ATTACHMENTS.has(a.type)) return null;
    return { role: 'attachment', ts, kind: a.type, text: clip(a.path || a.name || a.filename || a.type, 300) };
  }

  if (t === 'system' && row.content) return { role: 'system', ts, text: clip(row.content, 800) };

  return null;
}

const isSpoken = (m) => m.role === 'user' || m.role === 'peer' || (m.role === 'assistant' && m.text) ||
                        m.role === 'system' || m.role === 'attachment' || m.role === 'notice';

const isUser = (m) => m.role === 'user';

// 21-Oct-2026 (Ashwar: the restart message "was already in the relay mode, but it was not in the correct
// order. Maybe due to some queued messages"): Claude Code writes a message typed during a turn AFTER rows
// stamped later than it (5 of 277 typed messages that day, up to 70 s apart). File order put it under replies
// to other things. A typed message (user / peer) more than 2 s older than the row above it moves up to where
// its own timestamp falls. Only those move: tool rows and attachments keep file order (ms jitter is not a reorder).
const ORDER_SLACK_MS = 2000;
function byTypedTime(msgs) {
  const out = [];
  for (const m of msgs) {
    const prev = out.length ? out[out.length - 1].ts : null;
    if ((m.role === 'user' || m.role === 'peer') && m.ts && prev && Date.parse(prev) - Date.parse(m.ts) > ORDER_SLACK_MS) {
      let at = out.findIndex(x => x.ts && x.ts > m.ts);
      if (at < 0) at = out.length;
      out.splice(at, 0, m);
    } else out.push(m);
  }
  return out;
}

function transcript(sess, { limit = 60, minSpoken = 8, minUser = 2, before = null, maxBytes = 512 * 1024 } = {}) {
  const file = transcriptPath(sess);
  if (!file) return { ok: false, error: 'no transcript on disk', messages: [] };

  let size = maxBytes;
  const TAIL_CAP = Math.max(limit, 150);
  let win, msgs = [], offs = [], queued = new Map();
  for (let attempt = 0; attempt < 4; attempt++) {
    try { win = readWindow(file, size, before); } catch (e) { pathSeen.clear(); return { ok: false, error: e.message, messages: [] }; }   // a moved file is looked up afresh
    const lines = win.text.split('\n');
    let off = win.start;                       // byte offset of each line, so a page can start at any row
    if (win.truncated) off += Buffer.byteLength(lines.shift(), 'utf8') + 1;
    msgs = []; offs = [];
    queued = new Map();
    for (const line of lines) {
      const lineAt = off;
      off += Buffer.byteLength(line, 'utf8') + 1;
      const t = line.trim();
      if (!t) continue;
      let row;
      try { row = JSON.parse(t); } catch { continue; }
      if (row.type === 'queue-operation') {
        if (row.operation === 'enqueue' && typeof row.content === 'string') queued.set(row.content, { ts: row.timestamp || null, taken: false });
        else if (typeof row.content === 'string') { if (queued.has(row.content)) queued.get(row.content).taken = true; }
        // g1719: Claude Code writes `dequeue` with NO content (every one, measured). It takes the oldest
        // waiting message, so mark that one picked up. Before this, only the text-match below cleared it,
        // and a slash command (its turn is <command-name>…, not the typed text) stayed "queued" with a
        // live "send now" that would have run the command twice.
        else if (row.operation === 'dequeue') { for (const v of queued.values()) if (!v.taken) { v.taken = true; break; } }
      }
      const f = flatten(row);
      if (f) { msgs.push(f); offs.push(lineAt); }
    }
    const enough = msgs.length >= limit &&
                   msgs.filter(isSpoken).length >= minSpoken &&
                   (msgs.filter(isUser).length >= minUser || msgs.length >= TAIL_CAP);   // not 27x the read for one typed row
    if (enough || win.start === 0) break;
    size *= 3;
  }

  // 25-Oct (Ashwar: "switching session should instantly show me the messages"): the window read is >= 512 KB and
  // ALL of it went to the phone -- 2,251 rows / 1.7 MB for a 60-row page -- so a switch waited seconds. Only the
  // shortest tail that meets limit / minSpoken / minUser is sent; startByte is that tail's first row, so
  // "load earlier" continues exactly where it stops. (Asks, answers and tool states are still read from the window.)
  let cut = 0;
  {
    let n = 0, spoken = 0, users = 0;
    for (let i = msgs.length - 1; i >= 0; i--) {
      n++; if (isSpoken(msgs[i])) spoken++; if (isUser(msgs[i])) users++;
      // A long run with no typed message would reach far back for minUser (731 rows / 582 KB live): stop at
      // TAIL_CAP rows; his earlier message is one "load earlier" away.
      if (n >= limit && spoken >= minSpoken && (users >= minUser || n >= TAIL_CAP)) { cut = i; break; }
    }
  }
  const startByte = cut > 0 ? offs[cut] : win.start;
  let kept = cut > 0 ? msgs.slice(cut) : msgs;

  {
    const byAsk = new Map();
    for (const m of msgs) if (m.role === 'answered' && m.forAsk) byAsk.set(m.forAsk, m);
    for (const m of msgs) {
      if (m.role !== 'assistant' || !m.ask || !m.ask.id) continue;
      const a = byAsk.get(m.ask.id);
      if (!a) continue;
      m.ask.answers = a.pairs || [];
      m.ask.dismissed = !!a.dismissed;
    }
  }

  {
    const answered = new Set();
    for (const m of msgs) for (const id of (m.forTools || [])) answered.add(id);
    let lastAssistant = -1;
    for (let i = msgs.length - 1; i >= 0; i--) if (msgs[i].role === 'assistant') { lastAssistant = i; break; }
    msgs.forEach((m, i) => {
      for (const tool of (m.tools || [])) tool.done = i < lastAssistant || (tool.id ? answered.has(tool.id) : true);
    });
  }
  {
    const seen = new Set();
    kept = kept.filter(m => {
      if (m.role !== 'peer') return true;
      const k = m.msgId || ((m.name || '') + '|' + String(m.text || '').slice(0, 80));
      if (seen.has(k)) return false;
      seen.add(k); return true;
    });
  }

  {
    let used = 0;
    for (let i = kept.length - 1; i >= 0; i--) {
      const m = kept[i];
      const len = (m.text || '').length;
      if (used + len <= PAGE_BUDGET) { used += len; continue; }
      if (len > TEXT_LIMIT) m.text = clip(m.text, TEXT_LIMIT);
      used += Math.min(len, TEXT_LIMIT);
    }
  }

  kept = byTypedTime(kept);

  const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const arrived =new Set(msgs.filter(m => m.role === 'user').map(m => norm(m.text)));
  // A slash command arrives as "<command-name>/goal</command-name>…<command-args>…</command-args>"; as typed it was "/goal …".
  for (const m of msgs) { const c = commandAsTyped(m.text); if (c) arrived.add(norm(c)); }

  const extras = [...queued.entries()]
    .map(([text, info]) => ({ u: unwrap(text), info }))
    .filter(({ u }) => !u.injected)
    .filter(({ u }) => !arrived.has(norm(u.text)))
    .map(({ u, info }) => ({ role: 'user', queued: !info.taken, ts: info.ts, text: clip(u.text) }))
    .filter(m => m.ts);

  for (const m of extras) {
    const inWindow = kept.length && m.ts >= (kept[0].ts || '') ;
    if (!inWindow && before !== null) continue;
    let at = kept.findIndex(x => (x.ts || '') > m.ts);
    if (at < 0) at = kept.length;
    kept.splice(at, 0, m);
  }
  return {
    ok: true,
    file,
    size: win.total,
    startByte,
    hasMore: startByte > 0,
    truncated: win.truncated,
    messages: kept,
  };
}

// Parsed incrementally: a transcript only grows, so each call reads just the bytes appended since the
// last one (a full re-read of a long transcript cost 240-630 ms on every session open).
const BG_CHUNK = 16 * 1048576;
// Strings kept past a scan are COPIED: a regex match or slice is a view that keeps its whole source alive.
const own = (s) => s == null ? s : Buffer.from(String(s), 'utf8').toString('utf8');
const bgCache = new Map();   // file -> { size, launched, finished }
function backgroundTasks(sess) {
  const file = transcriptPath(sess);
  return file ? backgroundFromFile(file) : [];
}

// 08-Nov: the first scan of a long transcript held the event loop 2-3 s (272 MB exists). It now runs in a worker, which
// keeps the incremental place. The phone waits at most BG_WAIT_MS and then gets the last list known; a later poll has the rest.
const BG_WAIT_MS = 1500;
const bgLast = new Map();   // file -> the last list a worker returned
// 09-Nov (Ashwar: "the half blue dot is only in the session list but not inside when I open the session"): this read
// 'bg.scan', which counts Agent/Task only, so NG's ffmpeg render (a background Bash) was in the list's dot and missing
// from the sheet and the header. It now reads 'bg.live' only -- every live run_in_background job, the list's source --
// and what it finds also feeds the list's cache (noteLive), so the list, the header and the sheet cannot disagree.
async function backgroundTasksSoon(sess) {
  const file = transcriptPath(sess);
  if (!file) return [];
  const scan = require('../lib/off-thread').run('fast', 'bg.live', { file }).then((list) => {
    bgLast.delete(file); bgLast.set(file, list);
    if (bgLast.size > 200) bgLast.delete(bgLast.keys().next().value);
    noteLive(sess.id, list);
    return list;
  }).catch(() => bgLast.get(file) || []);
  let timer;
  const late = new Promise((res) => { timer = setTimeout(() => res(bgLast.get(file) || []), BG_WAIT_MS); if (timer.unref) timer.unref(); });
  try { return await Promise.race([scan, late]); } finally { clearTimeout(timer); }
}

// opts.all (08-Nov, the dot for a session that is idle but has a job running): every unfinished run_in_background launch,
// Bash included (an ffmpeg render), not only Agent/Task. One started more than LIVE_JOB_MAX_MS ago is taken as dead: a
// Desktop restart kills the job without writing the notification that would close it.
const LIVE_JOB_MAX_MS = 12 * 3600000;
// The list reads liveJobs synchronously from what the worker last found; refreshLiveJobs asks again for the sessions
// that could have one (idle, active in the last 12 h), at most once per LIVE_EVERY_MS each, one at a time.
const liveLast = new Map();   // session id -> { n, what, at }
const LIVE_EVERY_MS = 15000;
function liveJobs(id) { const e = liveLast.get(id); return e && e.n ? e : null; }
function noteLive(id, jobs) {
  if (!id) return;
  const last = jobs.length ? jobs[jobs.length - 1] : null;
  liveLast.set(id, { n: jobs.length, what: last ? String(last.description || last.name || '') : '', at: Date.now() });
}
let liveBusy = false;
async function refreshLiveJobs(list) {
  if (liveBusy) return;
  liveBusy = true;
  try {
    const now = Date.now();
    const want = (list || []).filter(s => !s.running && !s.archived && (now - (s.lastActivityAt || 0)) < LIVE_JOB_MAX_MS)
      .sort((x, y) => (y.lastActivityAt || 0) - (x.lastActivityAt || 0)).slice(0, 40);
    for (const s of want) {
      const prev = liveLast.get(s.id);
      if (prev && now - prev.at < LIVE_EVERY_MS) continue;
      const sess = get(s.id); const file = sess && transcriptPath(sess);
      if (!file) continue;
      let jobs = [];
      try { jobs = await require('../lib/off-thread').run('fast', 'bg.live', { file }); } catch { continue; }
      noteLive(s.id, jobs);
    }
    for (const id of liveLast.keys()) if (!want.some(s => s.id === id) && !(list || []).some(s => s.id === id && s.running)) liveLast.delete(id);
  } finally { liveBusy = false; }
}

function backgroundFromFile(file, opts = {}) {
  let size;
  try { size = fs.statSync(file).size; } catch { return []; }
  let c = bgCache.get(file);
  if (!c || size < c.size) { c = { size: 0, launched: new Map(), finished: new Map(), agents: new Map() }; bgCache.set(file, c); }
  // g1132: read in line-aligned chunks. The first look at a session used to read the WHOLE transcript
  // (up to 272 MB) into one string, and every id kept from it pinned that string: 1-2 GB retained.
  if (size > c.size) {
    try {
      const fd = fs.openSync(file, 'r');
      try {
        while (c.size < size) {
          const want = Math.min(BG_CHUNK, size - c.size);
          const buf = Buffer.alloc(want);
          const got = fs.readSync(fd, buf, 0, want, c.size);
          const lastNl = buf.subarray(0, got).lastIndexOf(10);
          if (lastNl < 0) {
            if (got < BG_CHUNK) break;              // a half-written last line: next time
            c.size += got; continue;                // one line longer than a chunk: it is never a launch row we need
          }
          scanBackground(buf.toString('utf8', 0, lastNl + 1), c.launched, c.finished, c.agents);
          c.size += lastNl + 1;
        }
      } finally { fs.closeSync(fd); }
    } catch { return []; }
  }
  if (bgCache.size > 200) bgCache.delete(bgCache.keys().next().value);
  const out = [];
  for (const [id, info] of c.launched) {
    if (c.finished.has(id) || (info.taskId && c.finished.has('task:' + info.taskId))) continue;
    if (opts.all) {
      const t = Date.parse(info.startedAt || '');
      if (!t || Date.now() - t > LIVE_JOB_MAX_MS) continue;
    } else if (info.name !== 'Agent' && info.name !== 'Task') continue;
    out.push(info);
  }
  return out;
}

// 09-Nov, two misses found on NG's live v3 render (ffmpeg pid 160924, 02:03 IST) and by the Agent Teams lane:
// - Desktop 2.1.317 writes `api-request-blob` rows: a resend of the whole request, WITHOUT a timestamp, repeating
//   earlier tool_use blocks. Re-reading the launch there replaced its startedAt with null, and {all} drops an undated
//   job, so a live render vanished from the list, the header and the sheet. Those rows are skipped, and a launch is
//   never overwritten.
// - An Agent runs in the background BY DEFAULT now, with no run_in_background in its input. Such a call is held in
//   `agents` until its result: "Async agent launched successfully ... agentId: X" makes it a live job (ended like any
//   other, by its notification or TaskStop X); any other result (a foreground agent) drops it.
const AGENT_LAUNCH = 'Async agent launched';
function scanBackground(text, launched, finished, agents = new Map()) {
  const idRx = /<tool-use-id>(toolu_[A-Za-z0-9]+)<\/tool-use-id>/g;
  const statusRx = /<status>(\w+)<\/status>/;
  for (const line of text.split('\n')) {
    if (!line.includes('run_in_background') && !line.includes('tool-use-id') && !line.includes('<task-id>')
        && !line.includes('background with ID') && !line.includes('agentId') && !line.includes('TaskStop')
        && !line.includes('"name":"Agent"') && !line.includes('"name":"Task"')
        && !(agents.size && line.includes('"tool_use_id"'))) continue;
    if (line.includes('"type":"api-request-blob"')) continue;
    const t = line.trim();
    if (!t) continue;
    let row;
    try { row = JSON.parse(t); } catch { continue; }
    if (row.type === 'api-request-blob') continue;
    const content = row.message && row.message.content;
    if (Array.isArray(content)) {
      for (const b of content) {
        if (!b) continue;
        if (b.type === 'tool_result' && b.tool_use_id && agents.has(b.tool_use_id)) {
          const info = agents.get(b.tool_use_id); agents.delete(b.tool_use_id);
          const txt = typeof b.content === 'string' ? b.content : JSON.stringify(b.content || '');
          if (txt.includes(AGENT_LAUNCH) && !launched.has(info.id)) {
            const aid = /agentId: ([A-Za-z0-9_-]+)/.exec(txt);
            launched.set(info.id, aid ? { ...info, taskId: own(aid[1]) } : info);
          }
          continue;
        }
        if (b.type !== 'tool_use' || !b.id) continue;
        const inp = b.input || {};
        const info = {
          id: own(b.id),
          name: own(b.name),
          description: own(String(inp.description || inp.command || inp.prompt || b.name).slice(0, 120)),
          startedAt: own(row.timestamp || null),
        };
        if (launched.has(info.id)) continue;
        if (inp.run_in_background) launched.set(info.id, info);
        else if (b.name === 'Agent' || b.name === 'Task') agents.set(info.id, info);
      }
    }
    // 08-Nov: a job is also ended by TaskStop {task_id} (no notification follows), and a notification may name only its
    // <task-id>. So the launch's task id (from its result, "...in background with ID: b0rv704jr" or "agentId: ...") is
    // kept, and a stop or notification by task id finishes it too.
    {
      const res = /"tool_use_id":"(toolu_[A-Za-z0-9]+)"/.exec(t);
      const tid = /in background with ID: ([A-Za-z0-9_-]+)/.exec(t) || /agentId: ([A-Za-z0-9_-]+)/.exec(t);
      if (res && tid && launched.has(res[1]) && !launched.get(res[1]).taskId) launched.get(res[1]).taskId = own(tid[1]);
      const stopRx = /"name":"(?:TaskStop|KillShell|KillBash)","input":\{"(?:task_id|shell_id|bash_id)":"([A-Za-z0-9_-]+)"/g;
      let sm;
      while ((sm = stopRx.exec(t))) finished.set('task:' + own(sm[1]), 'stopped');
      const tnRx = /<task-id>([A-Za-z0-9_-]+)<\/task-id>/g;
      if (t.includes('<status>')) while ((sm = tnRx.exec(t))) finished.set('task:' + own(sm[1]), own((t.match(statusRx) || [])[1] || 'completed'));
    }
    if (t.includes('task-notification') || t.includes('<tool-use-id>')) {
      const st = (t.match(statusRx) || [])[1] || 'completed';
      let m;
      idRx.lastIndex = 0;
      while ((m = idRx.exec(t))) finished.set(own(m[1]), own(st));
    }
  }
  /x/.exec('x'); // RegExp.input/lastMatch would otherwise keep this chunk alive until the next match anywhere
}

/* 15-Nov: pendingChips and pendingQuestion are read incrementally. Each used to read the newest 2 MB of the transcript and
   JSON.parse every line, on every change of the watched session (every 2.5 s while it works) and on every /api/chips and
   session open: 49 + 15 logged loop stalls in 3 days (readWindow up to 13 s, pendingChips 231 s in the 08:39Z stall).
   Now the first look reads that same 2 MB window once; later looks read only the bytes appended since, and only lines that
   can matter are parsed (an AskUserQuestion call, a tool_result, a spawn_task/dismiss_task call). Same answers: what lies
   before the newest maxBytes still drops out of the window. */
const tailScans = new Map();   // kind|file -> { end, partial, pos, st }
const tailStats = { bytesRead: 0, parsed: 0 };
function scanTail(file, kind, maxBytes, init, feed) {
  const key = kind + '|' + file;
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    let c = tailScans.get(key);
    // Shrunk (rewritten) or so far behind that the window has moved past it: start again from the window.
    if (!c || size < c.end || c.maxBytes !== maxBytes || size - c.end > maxBytes) {
      const start = Math.max(0, size - maxBytes);
      c = { end: start, pos: start, partial: '', skipFirst: start > 0, maxBytes, st: init() };
      tailScans.delete(key);
      if (tailScans.size >= 200) tailScans.delete(tailScans.keys().next().value);
      tailScans.set(key, c);
    }
    if (size > c.end) {
      const buf = Buffer.allocUnsafe(size - c.end);
      const n = fs.readSync(fd, buf, 0, buf.length, c.end);
      tailStats.bytesRead += n;
      c.end += n;
      const lines = (c.partial + buf.toString('utf8', 0, n)).split('\n');
      c.partial = lines.pop();                // a line still being written is finished next time
      for (const line of lines) {
        const at = c.pos;
        c.pos += Buffer.byteLength(line) + 1;
        if (c.skipFirst) { c.skipFirst = false; continue; }   // the window starts mid-line
        feed(c.st, line, at);
      }
    }
    return { st: c.st, from: Math.max(0, size - maxBytes) };
  } finally { fs.closeSync(fd); }
}
const parseRow = (t) => { tailStats.parsed++; try { return JSON.parse(t); } catch { return null; } };
const normTitle = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function chipsInFile(file, { maxBytes = 2 * 1024 * 1024 } = {}) {
  const { st, from } = scanTail(file, 'chips', maxBytes, () => new Map(), (seen, line, at) => {
    if (!line.includes('spawn_task') && !line.includes('dismiss_task')) return;
    const row = parseRow(line.trim());
    const content = row && row.message && row.message.content;
    if (!Array.isArray(content)) return;
    for (const b of content) {
      if (!b || b.type !== 'tool_use') continue;
      const nm = String(b.name || '');
      if (/dismiss_task$/i.test(nm)) {
        const dt = String((b.input || {}).title || '').trim();
        if (dt) seen.delete(normTitle(dt));
        continue;
      }
      if (!/spawn_task$/i.test(nm)) continue;
      const title = String((b.input || {}).title || '').trim();
      if (!title) continue;
      const k = normTitle(title);
      seen.set(k, { title, ts: row.timestamp || null, at });
    }
  });
  return [...st.entries()].filter(([, v]) => v.at >= from).map(([k, v]) => ({ k, title: v.title, ts: v.ts }));
}

function pendingChips(sess, allSessions, { maxBytes = 2 * 1024 * 1024 } = {}) {
  const file = transcriptPath(sess);
  if (!file) return [];
  let list;
  try { list = chipsInFile(file, { maxBytes }); } catch { return []; }
  const started = new Set((allSessions || []).map(x => normTitle(x.title)).filter(Boolean));
  return list.filter(x => !started.has(x.k)).map(({ title, ts }) => ({ title, ts }));
}

const TOOL_RESULT_ID = /"tool_use_id":\s*"([^"]+)"/g;
function questionInFile(file, { maxBytes = 2 * 1024 * 1024 } = {}) {
  const { st, from } = scanTail(file, 'question', maxBytes, () => new Map(), (asks, line, at) => {
    if (asks.size && line.includes('"tool_result"')) {
      let m;
      TOOL_RESULT_ID.lastIndex = 0;
      while ((m = TOOL_RESULT_ID.exec(line))) asks.delete(m[1]);
    }
    // 11-Dec (Ashwar: the desktop's next-step question never reached the phone): a turn that ends on
    // mcp__ccd_turn__wrap_up carries `ask` + `actions:[{label}]`. It is answered by a typed turn, not a tool_result,
    // so it stays open until the next user row. Kept under its own key so a tool_result for its id cannot close it.
    if (line.includes('"type":"user"') && !line.includes('"tool_result"')) {
      for (const k of [...asks.keys()]) if (String(k).startsWith('wrap:')) asks.delete(k);
    }
    if (!line.includes('AskUserQuestion') && !line.includes('wrap_up')) return;
    const row = parseRow(line.trim());
    const content = row && row.message && row.message.content;
    if (!Array.isArray(content)) return;
    for (const b of content) {
      if (!b || typeof b !== 'object') continue;
      if (b.type === 'tool_use' && /wrap_up$/.test(String(b.name || '')) && b.input && String(b.input.ask || '').trim()
          && Array.isArray(b.input.actions) && b.input.actions.length) {
        for (const k of [...asks.keys()]) if (String(k).startsWith('wrap:')) asks.delete(k);
        asks.set('wrap:' + (b.id || at), { wrap: true, input: { questions: [{
          header: 'Next step', question: String(b.input.ask).slice(0, 400), multiSelect: false,
          options: b.input.actions.slice(0, 6).map(o => ({ label: String((o && o.label) || '').slice(0, 80), description: '' })).filter(o => o.label),
        }] }, at });
        continue;
      }
      if (b.type === 'tool_use' && b.name === 'AskUserQuestion' && b.id) { asks.delete(b.id); asks.set(b.id, { input: b.input || {}, at }); }
      if (b.type === 'tool_result' && b.tool_use_id) asks.delete(b.tool_use_id);
    }
  });
  let out = null;
  for (const [id, { input, at, wrap }] of st) {
    if (at < from) continue;
    const qs = Array.isArray(input.questions) ? input.questions : [];
    if (qs.length) out = { id, questions: qs, ...(wrap ? { wrap: true } : {}) };
  }
  return out;
}

function pendingQuestion(sess, { maxBytes = 2 * 1024 * 1024 } = {}) {
  const file = transcriptPath(sess);
  if (!file) return null;
  try { return questionInFile(file, { maxBytes }); } catch { return null; }
}

function transcriptStamp(sess) {
  const file = transcriptPath(sess);
  if (!file) return null;
  const p = stampSeen.get(file);
  if (p && Date.now() - p.at < PRIMED_MS) return p.stamp;
  try { const st = fs.statSync(file); return st.size + ':' + st.mtimeMs; } catch { return null; }
}

/* Search across sessions (the drawer's "search inside sessions"). 29-Sep: it matched the raw
   transcript, so a hit could be a tool call or an id and the hint showed message ids. Now it matches
   only what was SAID -- his messages and the replies -- through the same parser as the in-session
   search, and each hit carries the text around the match and where it is, so a tap opens the session
   on that message. Newest sessions first; each is read from its newest 3 MB, inside a time budget. */
async function searchTranscripts(query, { limit = 30, maxSessions = 250, tailBytes: tb = 3 * 1024 * 1024,
                                          deadlineMs = 7000, list = null } = {}) {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 3) return { ok: false, error: 'query must be at least 3 characters', hits: [] };

  const started = Date.now();
  const pool = (list || index().list).filter(s => s.cliSessionId)
    .sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0)).slice(0, maxSessions);
  const hits = [];
  let scanned = 0, truncated = false;

  await mapLimit(pool, 12, async (sess) => {
    if (hits.length >= limit || Date.now() - started > deadlineMs) { truncated = true; return; }
    const left = deadlineMs - (Date.now() - started);
    const r = await searchSession(sess, q, { limit: 200, tailBytes: tb, deadlineMs: Math.max(200, left),
                                             roles: ['user', 'assistant'] });
    if (!r.ok) return;
    scanned++;
    if (!r.hits.length) return;
    const h = r.hits[r.hits.length - 1];              // the newest match in that session
    hits.push({ id: sess.id, title: sess.title, cwd: sess.cwd, at: sess.lastActivityAt, snippet: h.snippet,
                role: h.role, ts: h.ts, byte: h.byte, uuid: h.uuid, matches: r.occurrences, partial: r.truncated });
  });

  hits.sort((a, b) => b.at - a.at);
  return { ok: true, hits: hits.slice(0, limit), scanned, truncated, ms: Date.now() - started };
}

/* Find text inside ONE session, across its whole transcript (g784): what he said, what peers said,
   and the replies -- never tool input or output. Each hit carries the byte where its line starts, so
   the app can page older history in until that hit is loaded. Oldest first. */
function workText(f) {
  if (!f) return '';
  if (f.role === 'result') return String(f.text || '');
  if (f.role === 'assistant') {
    return [f.text, f.thinking].concat((f.tools || []).map(t => (t.label || '') + ' ' + t.name + ' ' + (t.input || '')))
      .filter(Boolean).join('\n');
  }
  return ['user', 'peer'].includes(f.role) ? String(f.text || '') : '';
}
async function searchSession(sess, query, { limit = 500, deadlineMs = 8000, uuid = null, tailBytes = 0,
                                           roles = ['user', 'peer', 'assistant'], work = false } = {}) {
  // `uuid`: find ONE row by its transcript uuid instead (a board card's anchor, g785).
  const want = uuid && /^[0-9a-f-]{8,40}$/i.test(uuid) ? String(uuid).toLowerCase() : null;
  const q = want ? '"uuid":"' + want + '"' : String(query || '').trim().toLowerCase();
  if (!want && q.length < 2) return { ok: false, error: 'query must be at least 2 characters', hits: [] };
  const file = transcriptPath(sess);
  if (!file) return { ok: false, error: 'no transcript on disk', hits: [] };
  const started = Date.now();
  const hits = [];
  let occurrences = 0, truncated = false, pos = 0, rest = Buffer.alloc(0), found = false;
  const scan = (buf, base) => {
    let from = 0;
    for (;;) {
      const nl = buf.indexOf(10, from);
      if (nl < 0) return from;
      const lineStart = base + from;
      const line = buf.toString('utf8', from, nl);
      from = nl + 1;
      if (!line.toLowerCase().includes(q)) continue;      // cheap prefilter on the raw line
      let row; try { row = JSON.parse(line); } catch { continue; }
      const f = flatten(row);
      if (want) {
        if (String(row.uuid || '').toLowerCase() !== want) continue;
        hits.push({ ts: (f && f.ts) || row.timestamp || null, role: f ? f.role : row.type, byte: lineStart, n: 1,
                    snippet: String((f && f.text) || '').replace(/\s+/g, ' ').trim().slice(0, 160) });
        found = true; return buf.length;
      }
      // `work`: the in-session find's "Include working steps" -- thinking, tool calls and tool output
      // count too. Off (the default), only what was said matches.
      const text = work ? workText(f) : (f && roles.includes(f.role) && !(f.role === 'assistant' && !f.text) ? String(f.text || '') : '');
      if (!text) continue;
      const low = text.toLowerCase();
      let at = low.indexOf(q), n = 0;
      if (at < 0) continue;
      const first = at;
      while (at >= 0) { n++; at = low.indexOf(q, at + q.length); }
      occurrences += n;
      if (hits.length < limit) {
        const a = Math.max(0, first - 60);
        hits.push({ ts: f.ts || null, role: f.role, byte: lineStart, n, uuid: row.uuid || null,
                    snippet: (a ? '…' : '') + text.slice(a, first + q.length + 90).replace(/\s+/g, ' ').trim() });
      } else truncated = true;
    }
  };
  let fh;
  try {
    fh = await fs.promises.open(file, 'r');
    const chunk = Buffer.allocUnsafe(1 << 20);
    // A tail window starts mid-line: skip to the first whole line.
    if (tailBytes) {
      const size = (await fh.stat()).size;
      if (size > tailBytes) {
        pos = size - tailBytes;
        const { bytesRead } = await fh.read(chunk, 0, Math.min(chunk.length, size - pos), pos);
        const nl = chunk.subarray(0, bytesRead).indexOf(10);
        pos = nl < 0 ? size : pos + nl + 1;
        truncated = true;
      }
    }
    for (;;) {
      if (found) break;
      if (Date.now() - started > deadlineMs) { truncated = true; break; }
      const { bytesRead } = await fh.read(chunk, 0, chunk.length, pos);
      if (!bytesRead) break;
      const buf = Buffer.concat([rest, chunk.subarray(0, bytesRead)]);
      const base = pos - rest.length;
      const used = scan(buf, base);
      rest = Buffer.from(buf.subarray(used));
      pos += bytesRead;
    }
    if (rest.length && !found) scan(Buffer.concat([rest, Buffer.from([10])]), pos - rest.length);
  } catch (e) { return { ok: false, error: e.message, hits: [] }; }
  finally { if (fh) await fh.close().catch(() => {}); }
  return { ok: true, q, hits, occurrences, truncated, ms: Date.now() - started };
}

module.exports = { unwrapForTest: unwrap, flattenForTest: flatten, byTypedTimeForTest: byTypedTime,
  refresh, index, get, decorate, folders, transcript, pendingQuestion, pendingChips, chipsInFile, questionInFile, tailStats, backgroundTasksSoon, backgroundFromFile, backgroundTasks, refreshLiveJobs, liveJobs, noteLive, transcriptStamp, transcriptPath, prime, slugFor,
  searchTranscripts, searchSession, ackDot, ackVersion,
  STORE, PROJECTS, SHAPE_FILE, saveShapesForTest: () => { shapeDirty = true; return saveShapes(); },
};
