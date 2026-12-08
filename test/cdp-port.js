'use strict';
// cdp-port.js — the debugger port is found, not hard-coded: old Claude Desktop builds open 9229, new ones 6665.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-cdp-'));
process.env.RELAYMOTE_STATE_DIR = tmp; process.env.RELAYMOTE_CDP_NOSCAN = '1';
const inspector = (port) => new Promise(res => { const s = http.createServer((q, r) => { r.end(JSON.stringify(q.url === '/json/version' ? { Browser: 'node.js/v24.23.0', 'Protocol-Version': '1.1' } : [])); }); s.listen(port, '127.0.0.1', () => res(s)); });
let fails = 0; const check = (ok, w, got) => { console.log((ok ? 'ok   ' : 'FAIL ') + w + (ok || got === undefined ? '' : '  ' + JSON.stringify(got))); if (!ok) fails++; };
(async () => {
  const a = await inspector(0), b = await inspector(0);   // stand-ins for an "old" and a "new" build
  const pa = a.address().port, pb = b.address().port;
  process.env.RELAYMOTE_CDP_KNOWN = pa + ',' + pb;
  const cp = require('../lib/cdp-port'), st = require('../lib/cdp-selftest');
  check(cp.portSync() === pa, 'nothing remembered yet: falls back to the first known port', cp.portSync());
  check(await cp.probe(pa) === pa && await cp.probe(1) === null, 'a node inspector answers /json/version; a closed port does not');
  const dead = http.createServer(); await new Promise(r => dead.listen(0, '127.0.0.1', r)); const pd = dead.address().port;
  dead.on('request', (q, r) => r.end('<html>not an inspector</html>'));
  check(await cp.probe(pd) === null, 'a port that is not a node inspector is not taken for one');
  b.close(); await new Promise(r => setTimeout(r, 50));
  let d = await cp.discover();
  check(d.port === pa, 'only the first build\'s port is up: it is found', d);
  check(JSON.parse(fs.readFileSync(cp.FILE, 'utf8')).port === pa && cp.portSync() === pa, 'and remembered for the next caller');
  a.close(); const c = await inspector(pb); await new Promise(r => setTimeout(r, 50));
  d = await cp.discover();
  check(d.port === pb, 'the build is updated and the debugger moves: the new port is learned', d);
  check(await cp.resolve() === pb && cp.portSync() === pb, 'resolve() returns the working port and portSync follows it');
  const t = await st.run(() => {});
  check(t.ok && t.port === pb, 'the self-test reports the port it found', t);
  c.close(); dead.close(); await new Promise(r => setTimeout(r, 50));
  d = await cp.discover();
  check(d.port === null, 'debugger off: reported as not found, never a made-up port', d);
  check(fs.readFileSync(path.join(__dirname, '..', 'lib', 'cdp-port.js'), 'utf8') === fs.readFileSync(path.join(os.homedir(), '.claude', 'ago', 'lib', 'cdp-port.js'), 'utf8') || !fs.existsSync(path.join(os.homedir(), '.claude', 'ago', 'lib', 'cdp-port.js')), 'AGO\'s copy of cdp-port.js is identical');
  if (fails) { console.error(fails + ' failed'); process.exit(1); }
  console.log('cdp-port: all checks passed'); process.exit(0);
})();
