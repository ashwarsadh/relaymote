// pdf-view.js — 23-Dec (Ashwar: "Relaymote doesn't have ability to view docs like pdf on full page"). The real app in
// headless Edge at phone size against the real daemon, with a 100-page, 15 MB PDF: full screen, width fits, pages drawn
// only near the screen, the file fetched in ranges, page number, pinch and double-tap zoom, Back to the same chat place.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const H = require('./mobile-harness');
const { check } = H;
const bin = [process.env.CHROME_BIN, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => p && fs.existsSync(p));
if (!bin) { console.log('skip: no Edge/Chrome on this machine'); process.exit(0); }

function makePdf(pages, pad) {
  const obj = [], add = (s) => obj.push(s);
  const kids = Array.from({ length: pages }, (_, i) => (4 + i * 2) + ' 0 R').join(' ');
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [' + kids + '] /Count ' + pages + ' >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const filler = ('% ' + 'x'.repeat(98) + '\n').repeat(Math.ceil(pad / 101));
  for (let i = 0; i < pages; i++) {
    add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ' + (5 + i * 2) + ' 0 R >>');
    const body = filler + 'BT /F1 60 Tf 60 700 Td (Page ' + (i + 1) + ') Tj ET\n40 40 515 4 re f\n';
    add('<< /Length ' + body.length + ' >>\nstream\n' + body + 'endstream');
  }
  let out = '%PDF-1.4\n'; const at = [];
  // Page entries first and page data after, as most writers lay a file out. (Where they are scattered between the page
  // data, pdf.js reads through the file in pieces to check the last page: the same bytes, once.)
  const order = obj.map((o, i) => i).sort((a, b) => Number(obj[a].includes('stream')) - Number(obj[b].includes('stream')) || a - b);
  for (const i of order) { at[i] = out.length; out += (i + 1) + ' 0 obj\n' + obj[i] + '\nendobj\n'; }
  const x = out.length;
  out += 'xref\n0 ' + (obj.length + 1) + '\n0000000000 65535 f \n' + at.map(a => String(a).padStart(10, '0') + ' 00000 n \n').join('');
  return Buffer.from(out + 'trailer\n<< /Size ' + (obj.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + x + '\n%%EOF\n', 'latin1');
}

(async () => {
  const w = H.world('pdfview');
  fs.mkdirSync(path.join(w.home, 'uploads'), { recursive: true });
  const file = path.join(w.home, 'uploads', 'audit.pdf'), pdf = makePdf(100, 150000);
  fs.writeFileSync(file, pdf);
  const d = await H.boot(w, { RELAYMOTE_FAKE_SEND: '1' });
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'pdfview-'));
  const dbg = 30000 + Math.floor(Math.random() * 20000);
  const br = spawn(bin, ['--headless=new', '--remote-debugging-port=' + dbg, '--user-data-dir=' + prof, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 40 && !targets; i++) { await H.wait(250); try { targets = await (await fetch(`http://127.0.0.1:${dbg}/json`)).json(); } catch {} }
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => ws.on('open', r));
    let n = 0, got = 0; const waiting = new Map(), mine = new Set(), codes = [];
    ws.on('message', m => {
      const j = JSON.parse(m);
      if (j.id && waiting.has(j.id)) { waiting.get(j.id)(j); waiting.delete(j.id); return; }
      const p = j.params;
      if (j.method === 'Network.responseReceived' && /\/api\/file\?raw=1/.test(p.response.url)) { mine.add(p.requestId); codes.push(p.response.status); }
      if (j.method === 'Network.dataReceived' && mine.has(p.requestId)) got += p.dataLength;
    });
    const cdp = (method, params = {}) => new Promise(r => { const i = ++n; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); return r && r.result && r.result.result && r.result.result.value; };
    const until = async (expr, ms = 30000) => { for (let i = 0; i < ms / 250; i++) { if (await ev(expr)) return true; await H.wait(250); } return false; };
    await cdp('Network.enable'); await cdp('Page.enable'); await cdp('Runtime.enable');
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: true });
    await cdp('Network.setCookie', { name: 'baton_m', value: encodeURIComponent(d.token), url: `http://127.0.0.1:${d.app}/` });
    await cdp('Page.navigate', { url: `http://127.0.0.1:${d.app}/` });
    check(await until(`typeof openChat === 'function' && state.sessions && state.sessions.length > 0`, 60000), 'app loaded with sessions');
    await H.wait(8000);   // a fresh profile reloads itself once
    await until(`typeof openChat === 'function' && state.sessions && state.sessions.length > 0`);
    const id = await ev(`state.sessions[0].id`);
    await ev(`openChat(${JSON.stringify(id)}); true`);
    await until(`state.open === ${JSON.stringify(id)}`);
    await H.wait(1500);
    const chat = await ev(`({ open: state.open, top: document.getElementById('log').scrollTop })`);
    await ev(`openFile(${JSON.stringify(file)}); true`);
    check(await until(`!!document.querySelector('.pdfpage canvas')`), 'the first page is drawn');
    const box = await ev(`(() => { const r = document.querySelector('#fileview .sheet-body').getBoundingClientRect(), p = document.querySelector('.pdfpage').getBoundingClientRect(), b = document.getElementById('file-body').getBoundingClientRect(); return { w: r.width, h: r.height, vw: innerWidth, vh: innerHeight, pw: p.width, bw: b.width, bh: b.height, pages: document.querySelectorAll('.pdfpage').length }; })()`);
    check(box.w === box.vw && box.h === box.vh && box.bh > box.vh * 0.8, 'the file takes the whole screen', box);
    check(box.pw > box.vw - 20 && box.pw <= box.bw, 'page width fits the screen', box);
    check(await ev(`(() => { const x = document.querySelector('#fileview .sheet-x').getBoundingClientRect(); return document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2) === document.querySelector('#fileview .sheet-x'); })()`), 'nothing covers the close button');
    check(box.pages === 100 && await ev(`document.getElementById('pdf-pageno').textContent`) === '1 / 100', 'all 100 pages are there to scroll, numbered');
    await H.wait(1500);
    check(codes.includes(206), 'the file is asked for in ranges', codes.slice(0, 8));
    check(got < pdf.length / 4, 'opening it does not fetch the whole file', { got, size: pdf.length });
    await ev(`document.querySelectorAll('.pdfpage')[49].scrollIntoView(); true`);
    check(await until(`document.getElementById('pdf-pageno').textContent === '50 / 100' && !!document.querySelectorAll('.pdfpage')[49].querySelector('canvas')`), 'scrolled to page 50: drawn and numbered', await ev(`document.getElementById('pdf-pageno').textContent`));
    check(await ev(`document.querySelectorAll('.pdfpage canvas').length <= 6`), 'only the pages near the screen keep a canvas', await ev(`document.querySelectorAll('.pdfpage canvas').length`));
    if (process.env.SHOT) fs.writeFileSync(process.env.SHOT, Buffer.from((await cdp('Page.captureScreenshot', {})).result.data, 'base64'));
    const touch = (type, pts) => cdp('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i })) });
    const width = () => ev(`document.querySelector('.pdfpage').getBoundingClientRect().width`);
    const w0 = await width();
    await touch('touchStart', [[150, 400], [240, 400]]);
    for (const s of [20, 40, 60, 90]) await touch('touchMove', [[150 - s / 2, 400], [240 + s / 2, 400]]);
    await touch('touchEnd', []);
    await H.wait(1200);
    const w1 = await width();
    check(w1 > w0 * 1.6 && w1 < w0 * 2.4, 'a pinch zooms the pages (the app does not)', { w0, w1, scale: await ev(`window.visualViewport.scale`) });
    check(await ev(`document.getElementById('file-body').scrollWidth > document.getElementById('file-body').clientWidth && !!document.querySelectorAll('.pdfpage')[49].querySelector('canvas')`), 'zoomed: pans sideways and stays on the same page');
    const tap = async () => { await touch('touchStart', [[200, 420]]); await touch('touchEnd', []); };
    await tap(); await H.wait(80); await tap();
    await H.wait(1200);
    check(Math.abs(await width() - w0) < 2, 'a double tap goes back to fit', { w0, now: await width() });
    await ev(`history.back(); true`);
    check(await until(`document.getElementById('fileview').classList.contains('hidden')`), 'Back closes the file');
    const after = await ev(`({ open: state.open, top: document.getElementById('log').scrollTop })`);
    check(after.open === chat.open && Math.abs(after.top - chat.top) < 2, 'and returns to the same place in the chat', { chat, after });
  } finally {
    try { br.kill(); } catch {}
    try { await d.stop(); } catch {}
    try { w.cleanup(); } catch {}
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
  }
  H.finish();
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
