// wrap-running-ui.js — g3211: the same next-step card as wrap-answer.js, but while the session is RUNNING (fake Desktop):
// the card appears, the box accepts typing, the answer is queued once and the running turn is not cut.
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
  const fake = await H.fakeDesktop();
  const w = H.world('wraprunui', { settings: { cdpPort: fake.port } });
  const rec = w.sessions()[0];
  fake.sessions[rec.sessionId] = { isRunning: true, transcript: [], model: rec.model };
  const d = await H.boot(w);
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
    await H.wait(10000);   // a fresh profile reloads itself once; on a slow build machine that lands mid-test
    await until(`typeof openChat === 'function' && state.sessions && state.sessions.length > 0`, 60000);

    const id = rec.sessionId;
    await ev(`openChat(${JSON.stringify(id)}); true`);
    await until(`state.open === ${JSON.stringify(id)}`);
    // The list's "running" mark comes from Desktop's sidebar, which the fake does not have: set it as a poll would.
    await ev(`(() => { for (const l of [state.sessions, state.rawSessions || []]) for (const x of l) if (x.id === state.open) x.running = true; return true; })()`);
    // One step: the server does not list this made-up card, so a refresh between two steps would clear it before the tap.
    const shown = await ev(`(() => {
      renderQuestion({ id: 'wrap:t1', wrap: true, questions: [{ header: 'Next step', question: 'Do we have rights?', multiSelect: false, options: [{ label: 'Yes, we have rights' }, { label: 'No, keep internal' }] }] });
      const card = !document.getElementById('question').classList.contains('hidden') && !!document.querySelector('#question .qopt');
      const t = document.querySelector('#composer textarea, textarea#msg, textarea'); t.focus();
      const box = !t.disabled && !t.readOnly && document.activeElement === t;
      document.querySelector('#question .qopt').click(); document.getElementById('q-send').click();
      return { card, box };
    })()`);
    check(shown && shown.card, 'the next-step card appears while it runs', shown);
    check(shown && shown.box, 'and the box still accepts typing', shown);
    check(await ev(`!state.question && document.getElementById('question').classList.contains('hidden')`), 'the card closes on the tap (no "Answering…")');
    check(await ev(`!document.getElementById('btn-send').disabled && !(state.sentDismissWarning > Date.now())`), 'the box is free');
    await ev(`renderQuestion({ id: 'wrap:t1', wrap: true, questions: [{ question: 'x', options: [{ label: 'a' }] }] }); true`);
    check(await ev(`!state.question`), 'the PC still listing the answered card does not bring it back');
    const sent = () => fake.calls.filter(c => c[0] === 'sendMessage');
    for (let i = 0; i < 80 && !sent().length; i++) await H.wait(250);
    await H.wait(3000);
    check(sent().length === 1 && /Yes, we have rights/.test(sent()[0][2]), 'the answer reaches Desktop once', sent());
    check((fake.sessions[id].queue || []).length === 1, 'queued behind the running turn, which is not cut');
  } finally {
    try { br.kill(); } catch {}
    try { await d.stop(); } catch {}
    try { fake.close(); } catch {}
    try { w.cleanup(); } catch {}
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
  }
  H.finish();
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
