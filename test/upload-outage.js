// upload-outage.js — fault injection for the phone's upload (17-Dec-2026, Ajay on seat C10: a screenshot upload failed while the PC
// was unreachable). The real app in headless Edge, the real daemon, a 3 MB file, and two outages: (A) the network drops for 8 s
// mid-upload, (B) the daemon is killed and started again 10 s later. Both uploads must finish by themselves, with the strip showing
// "waiting for the PC" meanwhile, and the file must be on the PC byte for byte. (C) a refusal that cannot change (too large) is not retried.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const H = require('./mobile-harness');
const { check } = H;
const bin = [process.env.CHROME_BIN, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!bin) { console.log('skip: no Edge/Chrome on this machine'); process.exit(0); }

(async () => {
  const fake = await H.fakeDesktop();
  const w = H.world('upoutage', { settings: { cdpPort: fake.port } });
  const d = await H.boot(w);
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'upoutage-'));
  const dbg = 30000 + Math.floor(Math.random() * 20000);
  const br = spawn(bin, ['--headless=new', '--remote-debugging-port=' + dbg, '--user-data-dir=' + prof, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let child2 = null;
  try {
    let targets;
    for (let i = 0; i < 40 && !targets; i++) { await H.wait(250); try { targets = await (await fetch(`http://127.0.0.1:${dbg}/json`)).json(); } catch {} }
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => ws.on('open', r));
    let n = 0, lastNav = 0; const waiting = new Map();
    ws.on('message', m => { const j = JSON.parse(m); if (j.id && waiting.has(j.id)) { waiting.get(j.id)(j); waiting.delete(j.id); return; } if (j.method === 'Page.frameNavigated' && !j.params.frame.parentId) lastNav = Date.now(); });
    const cdp = (method, params = {}) => new Promise(r => { const i = ++n; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expr) => { let r; for (let q = 0; q < 20; q++) { r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r && r.result && !(r.result.exceptionDetails && /context/i.test(JSON.stringify(r.result.exceptionDetails)))) break; await H.wait(300); } return r && r.result && r.result.result && r.result.result.value; };
    await cdp('Emulation.setDeviceMetricsOverride', { width: 412, height: 860, deviceScaleFactor: 2, mobile: true });
    await cdp('Network.enable'); await cdp('Page.enable'); await cdp('Runtime.enable');
    await cdp('Network.setCookie', { name: 'baton_m', value: encodeURIComponent(d.token), url: `http://127.0.0.1:${d.app}/` });
    await cdp('Page.navigate', { url: `http://127.0.0.1:${d.app}/` });
    for (let i = 0; i < 240 && !(Date.now() - lastNav > 3000 && await ev(`typeof uploadFiles === 'function' && !!document.getElementById('btn-send')`)); i++) await H.wait(250);

    const start = (name, size) => ev(`(() => { window.__done = null; const b = new Uint8Array(${size}); for (let i = 0; i < b.length; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(i + 65536, b.length))); window.__sum = null;
      crypto.subtle.digest('SHA-256', b).then(h => { window.__sum = [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join(''); });
      uploadFiles([new File([b], ${JSON.stringify(name)})]).then(r => { window.__done = r; }); return true; })()`);
    const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
    const finish = async (label, ms) => {
      for (let i = 0; i < ms / 250 && (await ev(`window.__done`)) == null; i++) await H.wait(250);
      const att = await ev(`JSON.stringify(state.attachments.slice(-1))`); const a = att && JSON.parse(att)[0];
      const sum = await ev(`window.__sum`);
      check(!!a && fs.existsSync(a.path) && sha(a.path) === sum, label + ': the file reached the PC, byte for byte', { a, sum });
      await ev(`state.attachments.length = 0; state.uploads.length = 0; renderAttachments(); true`);
    };

    // (A) the network drops for 8 s mid-upload
    await cdp('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await start('shot-a.png', 3e6);
    await H.wait(3000);
    const seen = await ev(`JSON.stringify(state.uploads.map(u => ({ w: !!u.waiting, f: !!u.failed, a: u.attempt })))`);
    check(String(seen).includes('"w":true') && !String(seen).includes('"f":true'), 'A: while the network is away the upload waits (does not give up)', seen);
    await H.wait(5000);
    await cdp('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await finish('A (network drop 8 s)', 60000);

    // (B) the daemon is killed, and started again 10 s later on the same ports
    d.child.kill();
    await start('shot-b.png', 3e6);
    await H.wait(10000);
    const failedEarly = await ev(`state.uploads.some(u => u.failed)`);
    console.log('  state after 10 s:', await ev(`JSON.stringify(state.uploads.map(u => ({ w: !!u.waiting, f: !!u.failed, a: u.attempt })))`));
    check(!failedEarly, 'B: ten seconds with the PC down, the upload has not been given up', failedEarly);
    const env = { ...process.env, ...w.env, RELAYMOTE_PORT: String(d.port), RELAYMOTE_APP_PORT: String(d.app) };
    delete env.RELAYMOTE_STATE_DIR; delete env.RELAYMOTE_MOBILE_SECRET;
    child2 = spawn(process.execPath, [path.join(H.ROOT, 'server.js')], { env, stdio: 'ignore' });
    await finish('B (daemon killed, back after 10 s)', 120000);

    // (C) a refusal that cannot change is not retried
    const c = await start('big.bin', 96 * 1024 * 1024 + 1);
    await H.wait(1500);
    const t = await ev(`(state.uploads || []).length`);
    check(t === 0, 'C: a file over the 95 MB limit is refused at once, not queued for retry', t);
    ws.close();
  } finally {
    try { br.kill(); } catch {} try { if (child2) child2.kill(); } catch {} await d.stop().catch(() => {}); fake.close && fake.close();
  }
  H.finish();
})().catch((e) => { console.log('FAIL', e && e.stack || e); process.exit(1); });
