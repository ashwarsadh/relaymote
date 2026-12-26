// pc-status.js — 25-Dec: when the PC cannot be reached the app shows the sentence another server publishes about it
// (setting pcStatusUrl, kept on the phone). The real app in headless Edge, the real daemon, a local status file.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const H = require('./mobile-harness');
const { check } = H;
const bin = [process.env.CHROME_BIN, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && fs.existsSync(p));
if (!bin) { console.log('skip: no Edge/Chrome on this machine'); process.exit(0); }

(async () => {
  let reply = null;   // null = the fetch fails
  const srv = http.createServer((q, r) => { if (!reply) { q.socket.destroy(); return; } r.writeHead(200, { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' }); r.end(JSON.stringify(reply)); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const statusUrl = `http://127.0.0.1:${srv.address().port}/pc.json`;
  const w = H.world('pcstatus', { settings: { pcStatusUrl: statusUrl } });
  const d = await H.boot(w);
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'pcstatus-'));
  const dbg = 30000 + Math.floor(Math.random() * 20000);
  const br = spawn(bin, ['--headless=new', '--remote-debugging-port=' + dbg, '--user-data-dir=' + prof, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 40 && !targets; i++) { await H.wait(250); try { targets = await (await fetch(`http://127.0.0.1:${dbg}/json`)).json(); } catch {} }
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => ws.on('open', r));
    let n = 0; const waiting = new Map();
    ws.on('message', m => { const j = JSON.parse(m); if (j.id && waiting.has(j.id)) { waiting.get(j.id)(j); waiting.delete(j.id); } });
    const cdp = (method, params = {}) => new Promise(r => { const i = ++n; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r && r.result && r.result.result && r.result.result.value; };
    const until = async (expr, ms = 30000) => { for (let i = 0; i < ms / 250; i++) { if (await ev(expr)) return true; await H.wait(250); } return false; };
    await cdp('Network.enable'); await cdp('Page.enable'); await cdp('Runtime.enable');
    await cdp('Network.setCookie', { name: 'baton_m', value: encodeURIComponent(d.token), url: `http://127.0.0.1:${d.app}/` });
    await cdp('Page.navigate', { url: `http://127.0.0.1:${d.app}/` });
    check(await until(`typeof noteConnFail === 'function' && state.boot && state.sessions && state.sessions.length > 0`, 60000), 'app loaded');
    await H.wait(10000);   // a fresh profile reloads itself once; let that happen first
    await until(`typeof noteConnFail === 'function' && state.boot && state.sessions && state.sessions.length > 0`, 60000);
    check(await ev(`localStorage.getItem('relaymote.pcStatusUrl')`) === statusUrl, 'the address is kept on the phone');
    const now = () => Math.floor(Date.now() / 1000);
    const LINE = 'The PC is on, but nobody has signed in <b>since</b> 09:52.';
    const shown = async () => {
      await ev(`state.connIssue = null; noteConnFail(connErr('net')); true`);
      await H.wait(1200);
      return ev(`document.querySelector('#deskstate .bk-text').textContent`);
    };
    const usual = await ev(`CONN_WHY.net`);
    reply = { line: LINE, checked: now() };
    check(await shown() === LINE, 'a fresh line is shown, as text');
    reply = { line: '', checked: now() };
    check(await shown() === usual, 'an empty line leaves the usual sentence');
    reply = { line: LINE, checked: now() - 600 };
    check(await shown() === usual, 'an old file is ignored');
    reply = null;
    check(await shown() === usual, 'a failed fetch changes nothing');
    reply = { line: LINE, checked: now() };
    check(await ev(`pcStatusLine('timeout')`) === '', 'a slow PC is not asked about');
    check(await ev(`pcStatusLine('pc-down')`) === LINE, 'the tunnel-down case is');
    reply = null;
    const banner = () => ev(`document.querySelector('#deskstate .bk-head').textContent + ' | ' + document.querySelector('#deskstate .bk-text').textContent`);
    await ev(`pcUpAgain(); state.connIssue = null; noteConnFail(connErr('pc-down', 502)); true`);
    check(/^Your PC can.t be reached|Reconnecting/.test(await banner()) && !/probably restarted/.test(await banner()), 'the first minutes say it is reconnecting', await banner());
    await ev(`localStorage.setItem('relaymote.downSince', JSON.stringify({ since: Date.now() - 200000, last: Date.now() - 5000 })); noteConnFail(connErr('pc-down', 502)); true`);
    check(/not running on the PC \| The PC probably restarted\. Somebody must sign in/.test(await banner()), 'after 3 minutes it says who must sign in', await banner());
    check(await ev(`pcLongDown('pc-down', Date.now() + 3600000)`) === false, 'an old outage is not carried into a new one');
    await ev(`noteConnOk(); true`);
    check(await ev(`localStorage.getItem('relaymote.downSince')`) === null, 'a good answer forgets it');
  } finally {
    try { br.kill(); } catch {}
    try { await d.stop(); } catch {}
    try { srv.close(); } catch {}
    try { w.cleanup(); } catch {}
    try { fs.rmSync(prof, { recursive: true, force: true });  } catch {}
  }
  H.finish();
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
