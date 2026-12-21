// wrap-answer.js — 22-Dec: a tap on a next-step (wrap_up) card stayed on "Answering…" and blocked the box. The real app in
// headless Edge, the real daemon: the answer goes as his message through the outbox, the card clears at once, the box is
// free, and it arrives exactly once.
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
  const w = H.world('wrapans');
  const d = await H.boot(w, { RELAYMOTE_FAKE_SEND: '1' });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'wrapans-'));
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

    const id = await ev(`state.sessions[0].id`);
    await ev(`openChat(${JSON.stringify(id)}); true`);
    await until(`state.open === ${JSON.stringify(id)}`);
    await ev(`renderQuestion({ id: 'wrap:t1', wrap: true, questions: [{ header: 'Next step', question: 'Do we have rights?', multiSelect: false, options: [{ label: 'Yes, we have rights' }, { label: 'No, keep internal' }] }] }); true`);
    await ev(`document.querySelector('#question .qopt').click(); document.getElementById('q-send').click(); true`);
    check(await ev(`!state.question && document.getElementById('question').classList.contains('hidden')`), 'the card closes on the tap (no "Answering…")');
    check(await ev(`!document.getElementById('btn-send').disabled && !(state.sentDismissWarning > Date.now())`), 'the box is free');
    await ev(`renderQuestion({ id: 'wrap:t1', wrap: true, questions: [{ question: 'x', options: [{ label: 'a' }] }] }); true`);
    check(await ev(`!state.question`), 'the PC still listing the answered card does not bring it back');
    const log = path.join(w.home, 'state', 'fake-sends.jsonl');
    for (let i = 0; i < 80 && !fs.existsSync(log); i++) await H.wait(250);
    await H.wait(3000);
    const rows = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [];
    check(rows.length === 1 && rows[0].session === id && rows[0].text === 'Yes, we have rights', 'it reaches the session once, as his message', rows);
  } finally {
    try { br.kill(); } catch {}
    try { await d.stop(); } catch {}
    try { w.cleanup(); } catch {}
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
  }
  H.finish();
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
