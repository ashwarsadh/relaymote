'use strict';
// cdp-port.js — find Claude Desktop's main-process debugger port instead of hard-coding one (8-Dec-2026).
// Claude Desktop 18.19841.1 moved it from 9229 to 6665 (Developer > "Enable Main Process Debugger (localhost:6665)"), which
// broke every consumer that hard-coded 9229 (Relaymote sends, AGO, AI-Repair delivery). Old builds still use 9229, so:
//   candidates = the last working port (remembered in ~/.relaymote/state/cdp-port.json), the configured one, 6665, 9229,
//                then any 127.0.0.1 LISTEN port owned by the Claude main process (read from netstat).
//   A port counts only if /json/version answers like a node inspector. The winner is remembered and returned by portSync().
// This file is copied verbatim to ~/.claude/ago/lib/cdp-port.js; both read and write the same state file.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { execFile } = require('child_process');

const KNOWN = process.env.RELAYMOTE_CDP_KNOWN ? process.env.RELAYMOTE_CDP_KNOWN.split(',').map(Number) : [6665, 9229];   // env: test seam
const FILE = path.join(process.env.RELAYMOTE_STATE_DIR || path.join(process.env.RELAYMOTE_HOME || path.join(os.homedir(), '.relaymote'), 'state'), 'cdp-port.json');
let memo = null, memoAt = 0, inflight = null;

function readState() { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } }
function remember(port, variant) {
  try {
    const cur = readState();
    if (cur.port === port && cur.variant === variant) { memo = port; memoAt = Date.now(); return; }
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ port, variant, at: new Date().toISOString(), previous: cur.port || null }));
  } catch {}
  memo = port; memoAt = Date.now();
}
/** A configured port that is neither of the two Claude builds' ports was chosen on purpose (a custom setup, a test world): use only it. */
const pinned = (configured) => { const n = Number(configured); return !!n && !KNOWN.includes(n); };
/** The port to try first, no I/O beyond a 5-second-cached file read. Never throws. */
function portSync(configured) {
  if (process.env.RELAYMOTE_CDP_PORT) return Number(process.env.RELAYMOTE_CDP_PORT);
  if (pinned(configured)) return Number(configured);
  if (memo && Date.now() - memoAt < 5000) return memo;
  const s = readState();
  memo = Number(s.port) || Number(configured) || KNOWN[0]; memoAt = Date.now();
  return memo;
}
/** The menu variant of the build that is listening: 'new' (6665) or 'old' (9229); anything else is 'custom'. */
const variantOf = (p) => (p === 6665 ? 'new' : p === 9229 ? 'old' : 'custom');

function probe(port, ms = 1500) {
  const get = (p) => new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path: p, timeout: ms }, r => {
      let b = ''; r.on('data', d => { b += d; if (b.length > 65536) req.destroy(); });
      r.on('end', () => { try { resolve(JSON.parse(b)); } catch { resolve(null); } });
    });
    req.on('timeout', () => { req.destroy(); resolve(null); });
    req.on('error', () => resolve(null));
  });
  // A node inspector names itself in /json/version; a stand-in debugger (tests) is accepted when /json lists targets.
  return get('/json/version').then(j => (j && /node/i.test(String(j.Browser || ''))) ? port : get('/json').then(t => (Array.isArray(t) && t.length && t[0].webSocketDebuggerUrl) ? port : null));
}
/** 127.0.0.1 LISTEN ports owned by a Claude.exe main process (no --type= flag). Only used when the known ports fail. */
function claudeListenPorts() {
  return new Promise(resolve => {
    if (process.platform !== 'win32' || process.env.RELAYMOTE_CDP_NOSCAN) return resolve([]);   // env: test seam
    const ps = "$m=Get-CimInstance Win32_Process -Filter \"Name='claude.exe'\" | ?{$_.CommandLine -and $_.CommandLine -notmatch '--type='} | %{$_.ProcessId};" +
      "if($m){Get-NetTCPConnection -State Listen -LocalAddress 127.0.0.1 | ?{$m -contains $_.OwningProcess} | %{$_.LocalPort}}";
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 12000, windowsHide: true }, (e, out) => {
      resolve(String(out || '').split(/\s+/).map(Number).filter(n => n > 1024 && n < 65536));
    });
  });
}
/**
 * Find the debugger port now. Resolves { port, variant, via } or { port: null, tried }. Concurrent callers share one run.
 * opts.configured: the user-configured port (tried right after the remembered one).
 */
function discover(opts = {}) {
  // RELAYMOTE_CDP_PORT is an explicit pin (tests, service managers): that port or nothing, never a different one.
  if (process.env.RELAYMOTE_CDP_PORT) { const p = Number(process.env.RELAYMOTE_CDP_PORT); return probe(p).then(ok => ok ? { port: p, variant: variantOf(p), via: 'env', tried: [p] } : { port: null, variant: null, via: null, tried: [p] }); }
  if (pinned(opts.configured)) { const p = Number(opts.configured); return probe(p).then(ok => ok ? { port: p, variant: variantOf(p), via: 'configured', tried: [p] } : { port: null, variant: null, via: null, tried: [p] }); }
  if (inflight) return inflight;
  inflight = (async () => {
    const tried = [];
    const order = [];
    const add = (p) => { p = Number(p); if (p && !order.includes(p)) order.push(p); };
    add(readState().port); add(opts.configured); KNOWN.forEach(add);
    for (const p of order) { tried.push(p); if (await probe(p)) { remember(p, variantOf(p)); return { port: p, variant: variantOf(p), via: 'known', tried }; } }
    for (const p of await claudeListenPorts()) { if (tried.includes(p)) continue; tried.push(p); if (await probe(p)) { remember(p, 'custom'); return { port: p, variant: 'custom', via: 'process', tried }; } }
    return { port: null, variant: null, via: null, tried };
  })().finally(() => { inflight = null; });
  return inflight;
}
/** Resolve a working port, discovering when the remembered one does not answer. Returns a number or null. */
async function resolve(configured) {
  const first = portSync(configured);
  if (process.env.RELAYMOTE_CDP_PORT || pinned(configured)) return first;   // an explicit pin is used as is, with the caller's own timeouts
  if (await probe(first)) return first;
  const d = await discover({ configured });
  return d.port;
}
module.exports = { portSync, discover, resolve, probe, remember, variantOf, FILE, KNOWN };
