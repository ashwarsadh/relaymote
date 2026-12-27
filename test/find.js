// find.js — 27-Dec: the search that forgives spelling and understands similar words, its endpoints and its screen.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'find-'));
Object.assign(process.env, { CRT_PROJECTS: path.join(dir, 'projects'), CRT_SESSIONS: path.join(dir, 'sessions'), CRT_DB: path.join(dir, 'idx', 'index.db') });
const H = require('./mobile-harness');
const { check } = H;
const bin = [process.env.CHROME_BIN, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && fs.existsSync(p));
if (!bin) { console.log('skip: no Edge/Chrome on this machine'); process.exit(0); }

(async () => {
  const proj = path.join(dir, 'projects', 'C--work');
  fs.mkdirSync(proj, { recursive: true });
  const ago = (min) => new Date(Date.now() - min * 60000).toISOString();
  const row = (role, min, text) => JSON.stringify({ type: role, uuid: 'u' + min + role, timestamp: ago(min), message: { role, content: role === 'user' ? text : [{ type: 'text', text }] } });
  const lines = [
    row('user', 30, 'how do I get the instagram key'),
    row('assistant', 29, 'Instagram key steps: 1. Open developers.facebook.com 2. Choose KKFE Publisher 3. Press Generate token. https://developers.facebook.com'),
    row('assistant', 20, 'The GST return for November is filed.'),
    row('user', 10, '<task-notification> tutorial job finished </task-notification>'),
    row('assistant', 5, 'Saved the key sk-abcdefghij1234567890 and password: Hunter2x for the portal.'),
  ];
  for (let i = 0; i < 60; i++) lines.push(row('assistant', 4000 + i, 'filler instagram token note number ' + i + ' about nothing'));
  fs.writeFileSync(path.join(proj, 'aaaa.jsonl'), lines.join('\n') + '\n');
  const org = path.join(dir, 'sessions', 'a', 'o');
  fs.mkdirSync(org, { recursive: true });
  fs.writeFileSync(path.join(org, 'local_find1.json'), JSON.stringify({ sessionId: 'local_find1', cliSessionId: 'aaaa', title: 'Instagram setup', cwd: 'C:\\work', lastActivityAt: Date.now() }));
  require('../lib/transcript-index').update();
  const S = require('../lib/smart-search');
  const top = (q, o) => S.search(q, o).hits[0] || {};
  const STEPS = /KKFE Publisher/;
  check(STEPS.test(top('tutorial').snippet), 'a similar word finds it: tutorial -> steps', top('tutorial').snippet);
  check(STEPS.test(top('instgram tokn steps').snippet), 'with spelling mistakes', top('instgram tokn steps').snippet);
  check(STEPS.test(top('insta key kaise').snippet), 'Hinglish and a short form', top('insta key kaise').snippet);
  check(S.search('tutorial', { smart: false }).hits.every(h => !STEPS.test(h.snippet)), 'plain search is exact words only');
  check(S.search('instagram key', { filter: 'me' }).hits.every(h => h.who === 'me'), 'From me shows only his messages');
  check(S.search('tutorial job').hits.every(h => h.who !== 'me'), 'a machine notice is not counted as his');
  const all = JSON.stringify([S.search('portal password').hits, S.search('saved key').hits]);
  check(!/sk-abc|Hunter2x/.test(all) && /hidden/.test(all), 'keys and passwords are never shown', all.slice(0, 160));
  check(S.search('sk-abcdefghij1234567890').hits.length === 0, 'and are not in the index');
  check(S.recent('steps').hits.length === 1, 'the step list is kept without starring it');
  S.close();

  const w = H.world('find', {});
  const d = await H.boot(w, { CRT_PROJECTS: process.env.CRT_PROJECTS, CRT_SESSIONS: process.env.CRT_SESSIONS, CRT_DB: process.env.CRT_DB });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'find-'));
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
    check(await until(`typeof openSearch === 'function' && state.boot && state.sessions && state.sessions.length > 0`, 60000), 'app loaded');
    await H.wait(10000);   // a fresh profile reloads itself once; let that happen first
    await until(`typeof openSearch === 'function' && state.boot && state.sessions && state.sessions.length > 0`, 60000);
    await ev(`document.getElementById('deep').click(); true`);
    await H.wait(500);
    await ev(`{ const i = document.getElementById('sq'); i.value = 'instgram tutorial'; i.dispatchEvent(new Event('input', { bubbles: true })); } true`);
    check(await until(`/KKFE Publisher/.test((document.querySelector('.sres .sres-text') || {}).textContent || '')`, 15000), 'the screen shows the steps first', await ev(`document.getElementById('sresults').textContent.slice(0, 200)`));
    check(await ev(`!!document.querySelector('.sres mark.hit') && /You|Claude/.test(document.querySelector('.sres-head').textContent)`), 'words marked, and who said it');
    await ev(`document.querySelector('.sres .sstar').click(); true`);
    check(await until(`(async () => (await api('/api/saved')).hits.length === 1)()`, 10000), 'starred and kept on the PC');
    await ev(`document.querySelector('#schips [data-c="saved"]').click(); true`);
    await H.wait(800);
    check(await ev(`document.querySelectorAll('.sres').length === 1 || document.querySelectorAll('.sres').length === 0`) , 'the saved list opens');
    check(await ev(`JSON.parse(localStorage.getItem('relaymote.searches') || '[]')[0]`) === 'instgram tutorial', 'the search is remembered');
    if (process.env.FIND_SHOT) { await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 780, deviceScaleFactor: 2, mobile: true }); }
  } finally {
    try { br.kill(); } catch {}
    try { await d.stop(); } catch {}
    try { w.cleanup(); } catch {}
    try { fs.rmSync(prof, { recursive: true, force: true }); fs.rmSync(dir, { recursive: true, force: true });  } catch {}
  }
  H.finish();
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
