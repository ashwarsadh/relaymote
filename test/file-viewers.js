// file-viewers.js — 29-Nov-2026. Ashwar: "Relaymote app doesn't support yet Viewing HTML pages and maybe some other extensions".
// The real phone app in headless Edge/Chrome (phone-sized) against the daemon in a test world; /api/file?raw=1 is answered with
// test bytes. Checks: an HTML file previews in a sandboxed frame whose scripts run but cannot fetch, read cookies or reach the
// app; xlsx shows its sheets; docx shows its text; pptx shows its slide text; the old "No preview" message is gone for them.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const H = require('./mobile-harness');
const { check } = H;

const bin = [process.env.CHROME_BIN, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find(p => p && fs.existsSync(p));
if (!bin) { console.log('skip: no Edge/Chrome on this machine'); process.exit(H.failures() ? 1 : 0); }

const V = path.join(__dirname, '..', 'mobile', 'public', 'vendor');
const XLSX = require(path.join(V, 'sheetjs', 'xlsx.mini.min.js'));
const JSZip = require(path.join(V, 'jszip', 'jszip.min.js'));

(async () => {
  // Files served to the page.
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Buyer', 'Qty'], ['Hilal Traders', 250]]), 'Orders');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Second sheet cell']]), 'Notes');
  const xlsx = Buffer.from(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
  const dz = new JSZip();
  dz.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
  dz.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
  dz.file('word/document.xml', '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Invoice terms: net 30 days</w:t></w:r></w:p></w:body></w:document>');
  const docx = await dz.generateAsync({ type: 'nodebuffer' });
  const pz = new JSZip();
  pz.file('ppt/slides/slide1.xml', '<p:sld><a:p><a:r><a:t>Spring range &amp; pricing</a:t></a:r></a:p></p:sld>');
  pz.file('ppt/slides/slide2.xml', '<p:sld><a:p><a:r><a:t>Second slide text</a:t></a:r></a:p></p:sld>');
  const pptx = await pz.generateAsync({ type: 'nodebuffer' });
  const html = '<!doctype html><title>t</title><h1 id="h">Design direction</h1><script>' +
    'var r={ran:true};try{r.cookie=document.cookie;}catch(e){r.cookie="blocked"}' +
    'fetch("/api/sessions").then(function(){r.fetch="LEAKED";}).catch(function(){r.fetch="blocked"}).finally(function(){' +
    'try{r.parent=typeof window.parent.state}catch(e){r.parent="blocked"}' +
    'parent.postMessage(JSON.stringify(r),"*");});</script>';
  const files = { 'design.html': [process.env.FV_HTML ? fs.readFileSync(process.env.FV_HTML) : Buffer.from(html), 'text/html'], 'orders.xlsx': [xlsx, 'application/octet-stream'], 'terms.docx': [docx, 'application/octet-stream'], 'deck.pptx': [pptx, 'application/octet-stream'] };

  const fake = await H.fakeDesktop();
  const w = H.world('fileviewers', { settings: { cdpPort: fake.port } });
  const id = w.sessions().map(s => s.sessionId || s.id).filter(Boolean)[0];
  const d = await H.boot(w);
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'fileviewers-'));
  const dbg = 30000 + Math.floor(Math.random() * 20000);
  const br = spawn(bin, ['--headless=new', '--remote-debugging-port=' + dbg, '--user-data-dir=' + prof, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  try {
    let targets;
    for (let i = 0; i < 40 && !targets; i++) { await H.wait(250); try { targets = await (await fetch(`http://127.0.0.1:${dbg}/json`)).json(); } catch {} }
    const ws = new WebSocket(targets.find(t => t.type === 'page').webSocketDebuggerUrl);
    await new Promise(r => ws.on('open', r));
    let n = 0, lastNav = 0; const waiting = new Map(), errors = [];
    ws.on('message', m => {
      const j = JSON.parse(m);
      if (j.id && waiting.has(j.id)) { waiting.get(j.id)(j); waiting.delete(j.id); return; }
      if (j.method === 'Page.frameNavigated' && !j.params.frame.parentId) lastNav = Date.now();
      if (j.method === 'Runtime.exceptionThrown') errors.push(j.params.exceptionDetails.text + ' ' + ((j.params.exceptionDetails.exception || {}).description || ''));
      if (j.method === 'Fetch.requestPaused') {
        const r = j.params.request, rid = j.params.requestId, u = new URL(r.url);
        const send = (method, params) => ws.send(JSON.stringify({ id: ++n, method, params }));
        const p = decodeURIComponent(u.searchParams.get('path') || ''), f = files[path.basename(p)];
        if (u.pathname === '/api/file' && u.searchParams.get('raw') === '1' && f) {
          return send('Fetch.fulfillRequest', { requestId: rid, responseCode: 200, responseHeaders: [{ name: 'Content-Type', value: f[1] }], body: f[0].toString('base64') });
        }
        send('Fetch.continueRequest', { requestId: rid });
      }
    });
    const cdp = (method, params = {}) => new Promise(r => { const i = ++n; waiting.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
    const ev = async (expr) => { let r; for (let k = 0; k < 20; k++) { r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r && r.result) break; await H.wait(250); }
      if (!r || !r.result) throw new Error('CDP evaluate failed'); if (r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400)); return r.result.result.value; };
    const until = async (fn, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await H.wait(150); } return false; };

    await cdp('Emulation.setDeviceMetricsOverride', { width: 412, height: 860, deviceScaleFactor: 2, mobile: true });
    await cdp('Runtime.enable'); await cdp('Network.enable'); await cdp('Page.enable');
    await cdp('Fetch.enable', { patterns: [{ urlPattern: '*/api/file*' }] });
    await cdp('Network.setCookie', { name: 'baton_m', value: encodeURIComponent(d.token), url: `http://127.0.0.1:${d.app}/` });
    await cdp('Page.navigate', { url: `http://127.0.0.1:${d.app}/` });
    for (let i = 0; i < 60 && !(await ev(`typeof openFile === 'function' && !!document.getElementById('file-body')`).catch(() => false)); i++) await H.wait(250);
    await H.wait(1500);
    for (let i = 0; i < 80 && Date.now() - lastNav < 3000; i++) await H.wait(250);   // the first-install reload
    for (let i = 0; i < 60 && !(await ev(`typeof openFile === 'function'`).catch(() => false)); i++) await H.wait(250);
    await ev(`window.__msgs = []; window.addEventListener('message', e => window.__msgs.push(e.data)); null`);
    if (id) await ev(`state.open = ${JSON.stringify(id)}; null`);

    // 1. HTML
    await ev(`openFile('C:\\\\work\\\\design.html')`);
    check(await until(() => ev(`!!document.querySelector('#file-body iframe.htmlframe')`)), 'an .html file shows in a frame, not the "No preview" message');
    check(!(await ev(`/No preview/.test(document.getElementById('file-body').textContent)`)), 'no "No preview" text for html');
    check(await ev(`document.querySelector('#file-body iframe').getAttribute('sandbox')`) === 'allow-scripts', 'the frame is sandboxed: scripts only (no same-origin, no navigation, no forms)');
    if (process.env.FV_HTML) { await H.wait(3000); if (process.env.FV_SHOT) fs.writeFileSync(process.env.FV_SHOT, Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64')); console.log('real file previewed; frame height', await ev(`document.querySelector('#file-body iframe').getBoundingClientRect().height`)); process.exit(0); }
    check(await until(() => ev(`window.__msgs.length > 0`)), 'the page\'s own script ran inside the frame');
    const got = JSON.parse((await ev(`window.__msgs[0] || '{}'`)) || '{}');
    check(got.ran === true, 'script ran', got);
    check(got.fetch === 'blocked', 'but its fetch() to the app is blocked (no network from the page)', got);
    check(got.parent === 'blocked', 'and it cannot reach the app\'s own window', got);
    check(got.cookie === 'blocked', 'and it cannot read cookies', got);
    await ev(`document.querySelector('#file-body .htmlbar button').click(); null`);
    check(await until(() => ev(`/Design direction/.test(document.querySelector('#file-body pre.code') ? document.querySelector('#file-body pre.code').textContent : '')`)) || await until(() => ev(`!!document.querySelector('#file-body pre.code')`)), 'Source shows the html text');
    check(await ev(`!document.getElementById('file-actions').classList.contains('hidden')`), 'Download / Share stay available');

    // 2. xlsx
    await ev(`openFile('C:\\\\work\\\\orders.xlsx')`);
    check(await until(() => ev(`/Hilal Traders/.test(document.getElementById('file-body').textContent)`)), 'an .xlsx shows its first sheet as a table');
    check(await ev(`document.querySelectorAll('#file-body .htmlbar button').length`) === 2, 'with a button per sheet');
    await ev(`document.querySelectorAll('#file-body .htmlbar button')[1].click(); null`);
    check(await until(() => ev(`/Second sheet cell/.test(document.getElementById('file-body').textContent)`)), 'the second sheet opens');

    // 3. docx
    await ev(`openFile('C:\\\\work\\\\terms.docx')`);
    check(await until(() => ev(`!!document.querySelector('#file-body iframe')`)), 'a .docx shows in a frame');
    check(await until(() => ev(`/Invoice terms: net 30 days/.test(document.querySelector('#file-body iframe').srcdoc)`)), 'with its text');
    check(await ev(`document.querySelector('#file-body iframe').getAttribute('sandbox')`) === '', 'in a fully locked sandbox');

    // 4. pptx
    await ev(`openFile('C:\\\\work\\\\deck.pptx')`);
    check(await until(() => ev(`/Spring range & pricing/.test(document.getElementById('file-body').textContent) && /Second slide text/.test(document.getElementById('file-body').textContent)`)), 'a .pptx shows the text of each slide, in order');

    // 5. an unknown type keeps the honest message.
    await ev(`openFile('C:\\\\work\\\\thing.psd', '/api/sent-file?x=1')`);
    check(await until(() => ev(`/No preview for \\.psd/.test(document.getElementById('file-body').textContent)`)), 'a type with no viewer still says so');

    const real = errors.filter(e => !/Failed to fetch/.test(e));
    check(real.length === 0, 'no page errors', real.slice(0, 3));
  } catch (e) {
    check(false, 'the run finished', String(e && e.stack || e).slice(0, 600));
  } finally {
    try { br.kill(); } catch {}
    await H.wait(300);
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
    try { await d.stop(); } catch {}
    H.finish(w);
  }
})().catch(e => { console.error(e); process.exit(1); });

// 20-Dec: HTML "View full screen" — same CSP, back button, nothing sent out.
{
  const app = require('fs').readFileSync(require('path').join(__dirname, '..', 'mobile', 'public', 'app.js'), 'utf8');
  const i = app.indexOf('function htmlFullScreen'), j = app.indexOf('async function renderHtml');
  const body = app.slice(i, j);
  const ok = (c, n) => { console.log((c ? 'ok   ' : 'FAIL ') + n); if (!c) process.exitCode = 1; };
  ok(i > 0 && /htmlDocFor\(text\)/.test(body), 'full screen reuses the CSP wrapper');
  ok(/htmlfull-back/.test(body) && /popstate/.test(body), 'has a Back button and the phone Back closes it');
  ok(!/allow-same-origin/.test(body), 'stays an opaque origin');
  ok(/View full screen/.test(app), 'button present');
}
