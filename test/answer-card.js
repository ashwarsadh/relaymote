// answer-card.js — 29-Dec: one tap answers the question card once, option + own text together, no duplicate on a resend.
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
  const w = H.world('ansc');
  const d = await H.boot(w, { RELAYMOTE_FAKE_SEND: '1' });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'ansc-'));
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

    await H.wait(10000);   // a fresh profile reloads itself once
    await until(`typeof openChat === 'function' && state.sessions && state.sessions.length > 0`, 60000);
    const id = await ev(`state.sessions[0].id`);
    await ev(`openChat(${JSON.stringify(id)}); true`);
    await until(`state.open === ${JSON.stringify(id)}`);
    await H.wait(1500);
    // the PC answers slowly: each POST is held until the test releases it
    await ev(`window.__posts = []; window.__real = window.fetch; window.fetch = (u, o) => String(u).includes('/api/answer')
      ? new Promise((ok, no) => __posts.push({ body: JSON.parse(o.body), ok, no })) : __real(u, o); true`);
    const PQ = `{ id: 'toolu_t1', questions: [
      { header: 'Q1', question: 'who?', options: [{ label: 'Both (Recommended)' }, { label: 'One' }] },
      { header: 'Q2', question: 'when?', options: [{ label: 'Now' }, { label: 'Later' }] },
      { header: 'Q3', question: 'sealing?', options: [{ label: 'No exit at all' }, { label: 'Some' }] },
      { header: 'Q4', question: 'disputes?', options: [{ label: 'Courts' }, { label: 'Arbitration' }] }] }`;
    await ev(`renderQuestion(${PQ}); true`);
    const pick = (q, o) => ev(`document.querySelector('#question .qopt[data-q="${q}"][data-o="${o}"]').click(); true`);
    const type = (q, t) => ev(`{ const i = document.querySelector('#question .qother[data-q="${q}"]'); i.value = ${JSON.stringify(t)}; i.dispatchEvent(new Event('input', { bubbles: true })); } true`);
    await pick(0, 0); await pick(1, 1); await pick(2, 0); await type(2, 'stay silent'); await type(3, 'my own words');
    await ev(`document.getElementById('q-send').click(); true`);
    check(await ev(`!state.question && document.getElementById('question').classList.contains('hidden')`), 'one tap closes the card although the PC has not replied');
    await ev(`renderQuestion(${PQ}); true`);
    await H.wait(11000);   // longer than the old 10 s 'tap again' warning
    check(await ev(`!state.question && __posts.length === 1`), 'it stays closed, nothing asks him to tap again, and one request was made');
    const sent = await ev(`JSON.stringify(__posts[0].body)`);
    const got = JSON.parse(sent);
    check(got.answers[2].labels[0] === 'No exit at all' && got.answers[2].other === 'stay silent' && got.answers[3].other === 'my own words' && !!got.aid,
      'option and typed note travel together, with one answer id', got);
    const A = require('../mobile/answer');
    check(A.valueOf(got.answers[2]) === 'No exit at all. Note: stay silent' && A.valueOf(got.answers[3]) === 'my own words', 'and reach the session as one answer');
    check(A.answersAsText(got.answers) === '1. Both (Recommended)\n2. Later\n3. No exit at all. Note: stay silent\n4. my own words', 'the text fallback carries them too', A.answersAsText(got.answers));
    // the request is lost: the card comes back with his picks, and the resend has the same id
    await ev(`__posts[0].no(new Error('network')); true`);
    await H.wait(500);
    check(await ev(`!!state.question && document.querySelectorAll('#question .qopt.on').length === 3 && document.querySelector('#question .qother[data-q="3"]').value === 'my own words'`), 'a lost request brings the card back as he left it');
    await ev(`document.getElementById('q-send').click(); true`);
    check(await ev(`__posts.length === 2 && __posts[1].body.aid === __posts[0].body.aid`), 'the resend carries the same id');
    // 29-Dec: Edit on a queued message puts its words and its photo back in the box
    await ev(`document.getElementById('input').value = ''; state.attachments = []; requeueForEdit({ text: '@C:/x/uploads/photo one.jpg\\nplease redo this' }); true`);
    check(await ev(`document.getElementById('input').value === 'please redo this' && state.attachments.length === 1 && state.attachments[0].name === 'photo one.jpg'`), 'Edit puts a queued message and its photo back in the box');
    // one waiting message, part by part
    const bubble = await ev(`queuedBubble({ id: 'ob_q', ageMs: 0, parts: [{ pid: 'p1', text: 'first', atts: [] }, { pid: 'p2', text: '', atts: ['C:/x/a.png'] }] })`);
    check((bubble.match(/class="qpart"/g) || []).length === 2 && (bubble.match(/data-pid="p2"/g) || []).length === 3 && /Send all now/.test(bubble) && /attached: a\.png/.test(bubble), 'a waiting message shows each part with its own Send now, Edit and Remove', bubble);
    let runs = 0;
    const run = async () => { runs++; return { ok: true }; };
    await Promise.all([A.once('x1', run), A.once('x1', run)]);
    await A.once('x1', run);
    check(runs === 1, 'the PC delivers one answer id once', runs);
    await A.once('x2', async () => ({ ok: false })); await A.once('x2', run);
    check(runs === 2, 'a failed one can be sent again', runs);
  } finally {
    try { br.kill(); } catch {}
    try { await d.stop(); } catch {}
    try { w.cleanup(); } catch {}
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
  }
  H.finish();
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
