'use strict';
// session-reconnect.js — 12-Dec-2026 (Ashwar: "relaymote says nobody signed into pc screen").
// When the PC's Remote Desktop window is closed, Windows keeps the user's session alive but "disconnected", and it does
// not deliver clicks or screen capture to a disconnected session: Relaymote's debugger switch-on (a menu click) and the
// PC-screen view both stop. `tscon <id> /dest:console` moves that same session onto the PC's own console, which counts as
// an active display, so nothing in the session is restarted or logged off (Claude Desktop, Chrome, emulators keep
// running). Connecting with Remote Desktop later simply takes the session back. Only Relaymote's OWN session is touched.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const STATE = path.join(os.homedir(), '.relaymote', 'state', 'session-reconnect.json');
const MIN_GAP_MS = 5 * 60000;       // never twice within 5 min
const MAX_PER_HOUR = 3;

const run = (cmd, args, ms = 15000) => new Promise(res => {
  execFile(cmd, args, { timeout: ms, windowsHide: true }, (err, stdout, stderr) =>
    res({ code: err ? (typeof err.code === 'number' ? err.code : -1) : 0, out: String(stdout || ''), err: String(stderr || '') }));
});

/** Pure: the STATE of session `id` from `qwinsta` text, or null when it is not listed. */
function stateFromQwinsta(text, id) {
  for (const raw of String(text || '').split(/\r?\n/)) {
    const m = raw.replace(/^[>\s]+/, ' ').trim().split(/\s+/);
    const i = m.findIndex(t => t === String(id));
    if (i < 0) continue;
    const st = m[i + 1];
    if (/^(Active|Disc|Conn|Listen|Idle|Down|Reset|Shadow|Init)$/i.test(st || '')) return st;
  }
  return null;
}

let ownId = null;
async function ownSessionId() {
  if (ownId !== null) return ownId;
  const r = await run('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${process.pid}).SessionId`]);
  const n = Number(String(r.out).trim());
  ownId = Number.isInteger(n) && n >= 0 ? n : -1;
  return ownId;
}

const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return { tries: [] }; } };
const writeState = (s) => { try { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(s)); } catch {} };

/** Pure: may another attempt be made now? */
function allowed(tries, now) {
  const t = (tries || []).filter(x => now - x < 3600e3);
  if (t.length >= MAX_PER_HOUR) return { ok: false, why: `already tried ${t.length}x in the last hour` };
  if (t.length && now - t[t.length - 1] < MIN_GAP_MS) return { ok: false, why: 'tried less than 5 minutes ago' };
  return { ok: true, tries: t };
}

/** Reattach Relaymote's own disconnected session to the console. Always resolves { ok, message }. */
async function reconnect(log = () => {}) {
  if (process.platform !== 'win32') return { ok: false, message: 'Windows only' };
  const id = await ownSessionId();
  if (id < 0) return { ok: false, message: 'could not tell which Windows session Relaymote runs in' };
  const q = await run('qwinsta', []);
  const st = stateFromQwinsta(q.out, id);
  if (!/^disc/i.test(st || '')) return { ok: false, message: `session ${id} is ${st || 'not listed'}, not disconnected` };
  const gate = allowed(readState().tries, Date.now());
  if (!gate.ok) return { ok: false, message: gate.why };
  writeState({ tries: gate.tries.concat(Date.now()) });
  const r = await run('tscon', [String(id), '/dest:console']);
  await new Promise(x => setTimeout(x, 3000));
  const after = stateFromQwinsta((await run('qwinsta', [])).out, id);
  const ok = /^(active|conn)/i.test(after || '');
  const msg = ok ? `session ${id} was disconnected; moved to the console (now ${after})`
    : `tscon ${id} /dest:console exit ${r.code}${(r.err || r.out).trim() ? ': ' + (r.err || r.out).trim().slice(0, 120) : ''}; session is now ${after || 'unknown'}`;
  log('session reconnect: ' + msg);
  return { ok, message: msg, state: after };
}

module.exports = { reconnect, stateFromQwinsta, allowed, ownSessionId, MIN_GAP_MS, MAX_PER_HOUR };
