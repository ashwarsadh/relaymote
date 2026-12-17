// health-line.js — "is the relay healthy?" in one line (`relaymote health`). Probes the daemon's own /api/health with a 5 s
// limit, then adds the last 24 h from relaymote.log: event-loop stalls (count, worst), tray restarts, how long it has been up.
// Exit code 0 healthy, 1 slow or degraded, 2 not answering. 17-Dec: Ajay's "restart it or send it to AI repair" had no one-liner.
'use strict';
const fs = require('fs'), http = require('http'), path = require('path');
const registry = require('./registry');

function tailText(file, bytes) {
  try {
    const fd = fs.openSync(file, 'r');
    try { const size = fs.fstatSync(fd).size, n = Math.min(size, bytes), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, size - n); return b.toString('utf8'); }
    finally { fs.closeSync(fd); }
  } catch { return ''; }
}
function logStats(now = Date.now(), dir = registry.STATE_DIR) {
  const text = tailText(path.join(dir, 'relaymote.log.1'), 3e6) + tailText(path.join(dir, 'relaymote.log'), 6e6);
  const since = now - 24 * 3600e3;
  let stalls = 0, worst = 0, restarts = 0, last = null;
  for (const line of text.split('\n')) {
    const m = /^\[(\d{4}-\d\d-\d\dT[\d:.]+Z)\]/.exec(line);
    if (!m) continue;
    const t = Date.parse(m[1]);
    if (!(t >= since)) continue;
    const s = /loop stall ([\d.]+) s/.exec(line);
    if (s) { stalls++; worst = Math.max(worst, Number(s[1])); last = t; }
    if (/\[tray\].*ending it and starting again/.test(line)) restarts++;
  }
  return { stalls, worst, restarts, lastStallAgoMin: last ? Math.round((now - last) / 60000) : null };
}
function probe(port, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const req = http.get({ host: '127.0.0.1', port, path: '/api/health', timeout: timeoutMs }, (res) => {
      let b = ''; res.on('data', (c) => { b += c; });
      res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch {} resolve({ ok: res.statusCode === 200, ms: Date.now() - t0, json: j }); });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, ms: Date.now() - t0, timeout: true }); });
    req.on('error', () => resolve({ ok: false, ms: Date.now() - t0 }));
  });
}
function line(p, st) {
  const bits = [];
  let level = 0;
  if (!p.ok) { level = 2; bits.push(p.timeout ? 'NOT ANSWERING (5 s)' : 'DOWN'); }
  else {
    bits.push('answers in ' + p.ms + ' ms');
    if (p.ms > 1500) level = 1;
    if (p.json && p.json.uptimeSec != null) bits.push('up ' + (p.json.uptimeSec >= 7200 ? Math.round(p.json.uptimeSec / 3600) + ' h' : Math.round(p.json.uptimeSec / 60) + ' min'));
    if (p.json && p.json.cdp === false) { level = Math.max(level, 1); bits.push('Claude Desktop link OFF'); }
  }
  bits.push('24 h: ' + st.stalls + ' stalls (worst ' + Math.round(st.worst) + ' s)' + (st.lastStallAgoMin != null ? ', last ' + st.lastStallAgoMin + ' min ago' : '') + ', ' + st.restarts + ' watchdog restarts');
  if (st.worst >= 60 || st.restarts >= 3) level = Math.max(level, 1);
  return { level, text: (level === 0 ? 'relay healthy' : level === 1 ? 'relay DEGRADED' : 'relay DOWN') + ': ' + bits.join(' · ') };
}
async function run(port) { const [p, st] = [await probe(port), logStats()]; return { ...line(p, st), probe: p, stats: st }; }
module.exports = { run, line, logStats, probe };
