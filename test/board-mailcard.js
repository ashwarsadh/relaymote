// board-mailcard.js — 22-Dec: a tapped or searched #number that is no board card opens the mail card (setting
// mailCardUrl). The real app in headless Edge, the real daemon.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const H = require('./mobile-harness');
const { check } = H;
const bin = [process.env.CHROME_BIN, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && fs.existsSync(p));
if (!bin) { console.log('skip: no Edge/Chrome on this machine'); process.exit(0); }

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mailcard-b-'));
  fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ built_at: new Date().toISOString(), inbox: [{ n: 2706, status: 'open', ts: new Date().toISOString(), text: 'a board ask' }], inbox_waiting: [], inbox_resolved: [], rows: [], goals: [] }));
  const w = H.world('mailcard', { settings: { board: { dir }, modules: { board: true }, mailCardUrl: 'https://mail.invalid/c/{n}' } });
  const d = await H.boot(w, { RELAYMOTE_BOARD_FRESH: '1' });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'mailcard-'));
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
    check(await until(`typeof openChat === 'function' && state.sessions && state.sessions.length > 0`, 60000), 'app loaded with sessions');
    await H.wait(10000);   // a fresh profile reloads itself once; let that happen first
    await until(`typeof openChat === 'function' && state.sessions && state.sessions.length > 0`, 60000);
    await ev(`window.__tabs = []; window.open = (u) => { window.__tabs.push(u); return {}; }; openBoardAt({ card: '6124' }); true`);
    check(await until(`window.__tabs.length === 1`), 'tapping a number that is not on the board opens something');
    check(await ev(`window.__tabs[0]`) === 'https://mail.invalid/c/6124', 'it is the mail card link', await ev(`window.__tabs[0]`));
    check(await ev(`(document.querySelector('.bmailcard') || {}).textContent`) === 'Mail card #6124: open', 'and the row is there if the phone blocks the tab');
    await ev(`window.__tabs = []; openBoardAt({ card: '2706' }); true`);
    await H.wait(1500);
    check(await ev(`window.__tabs.length === 0 && !document.querySelector('.bmailcard')`), 'a board card opens on the board, as before');
    for (const [q, want] of [['6125', 1], ['#6153', 1], ['2706', 0]]) {
      await ev(`{ const i = document.getElementById('board-q'); i.value = ${JSON.stringify(q)}; i.dispatchEvent(new Event('input', { bubbles: true })); } true`);
      await H.wait(800);
      check(await ev(`document.querySelectorAll('.bmailcard').length`) === want, `search ${q}: ${want} mail row`);
    }
  } finally {
    try { br.kill(); } catch {}
    try { await d.stop(); } catch {}
    try { w.cleanup(); } catch {}
    try { fs.rmSync(prof, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
  H.finish();
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
