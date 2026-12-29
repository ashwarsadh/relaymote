'use strict';

const $ = (id) => document.getElementById(id);

const BUILD = (() => {
  try {
    const el = document.querySelector('script[src*="app.js"]');
    return el ? new URL(el.src, location.href).searchParams.get('v') : null;
  } catch { return null; }
})();
let reauthing = false;
// g1588: a phone whose pairing is no longer valid (a new token, a cleared browser) goes to the pairing
// screen, which it can complete by itself; messages waiting in its outbox stay (same origin).
function reauth(kind) {
  if (reauthing) return;
  reauthing = true;
  const access = kind === 'access';
  document.body.insertAdjacentHTML('beforeend',
    '<div class="reauth"><div><b>' + (access ? 'Sign in again' : 'This phone needs pairing') + '</b><p>' +
    (access ? 'Cloudflare Access needs you to sign in again.' : 'Its pairing with your PC is no longer valid. Opening the pairing screen…') +
    '</p><button onclick="location.href=location.pathname">' + (access ? 'Sign in' : 'Pair now') + '</button></div></div>');
  setTimeout(() => { location.href = location.pathname; }, 2500);
}

const isNetErr = (e) => !!(e && e.conn) || /Failed to fetch|NetworkError|Load failed|aborted|timed out/i.test(String(e && e.message || e));
// g1588: "list failed 530", "send failed 502" said nothing he could act on. A failure to REACH the PC is
// now one of three plain sentences, each saying what to do; e.conn marks it for retries and the banner.
// 'nonet' (21-Oct, Sagar's Fold5): Tailscale on + Private DNS "dns.adguard.com" left the phone unable to look up ANY
// name while Wi-Fi, raw IPs and the tailnet worked, so navigator.onLine stayed true and the app blamed the PC.
const CONN_TITLE = { offline: 'Your phone is offline', nonet: 'Your phone can\'t reach the internet', net: 'Your PC can\'t be reached', 'pc-down': 'Your PC can\'t be reached', timeout: 'Your PC is answering slowly' };
const CONN_WHY = {
  offline: 'Connect it to the internet. Anything you send waits on this phone and goes by itself.',
  nonet: 'The PC is not the problem: this phone cannot open any website right now. A VPN (such as Tailscale) or the Private DNS setting is the usual cause; turning the VPN off, or Private DNS to Automatic, fixes it. Anything you send waits on this phone and goes by itself.',
  net: 'It may be off or asleep, or its internet is down. Anything you send waits on this phone and goes by itself.',
  'pc-down': 'It may be off or asleep, or its internet is down, so Relaymote\'s link to it is down. Anything you send waits on this phone and goes by itself.',
  timeout: 'A slow connection, or the PC is busy. It is tried again by itself.',
};
function connErr(kind, status) {
  if (kind !== 'timeout' && navigator.onLine === false) kind = 'offline';
  // 8-Dec: 502-504 means the tunnel is up but Relaymote on the PC is not answering: it is restarting (a busy disk made the
  // watchdog restart it) and is back within a minute or two. "Link is down" read as an outage; say what is really happening.
  const restarting = kind === 'pc-down' && status >= 502 && status <= 504;
  const title = restarting ? 'Reconnecting to your PC' : CONN_TITLE[kind];
  const why = (restarting ? 'Relaymote on the PC is not answering. A restart takes a minute or two. If it lasts longer, the PC was switched off or restarted: Ashwar has to sign in to Windows on it. Your message is saved on this phone and goes by itself.' : CONN_WHY[kind]) + (status ? ' (code ' + status + ')' : '');
  return Object.assign(new Error(title + '. ' + why), { kind, why, status: status || null, conn: true, restarting });
}
/** true when this phone reaches the wider internet (a Google 204, no-cors). Asked only after a call to the PC failed. */
async function phoneHasInternet() {
  try { await fetch('https://www.gstatic.com/generate_204', { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(5000) }); return true; }
  catch { return false; }
}
// 25-Dec: the PC can be on with nobody signed in, so Relaymote is not running and cannot say so. Another server
// publishes one finished sentence about that; its address is kept on the phone, because the PC cannot send it then.
const PC_STATUS_KEY = 'relaymote.pcStatusUrl';
function keepPcStatusUrl(u) { try { if (u) localStorage.setItem(PC_STATUS_KEY, u); else localStorage.removeItem(PC_STATUS_KEY); } catch {} }
/** The sentence to show for a failed reach of the PC, or '' (no address, fetch failed, empty, or over 5 minutes old). */
async function pcStatusLine(kind) {
  if (kind !== 'pc-down' && kind !== 'net') return '';
  try {
    const url = localStorage.getItem(PC_STATUS_KEY);
    if (!url) return '';
    const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
    const j = r.ok ? await r.json() : null;
    return j && j.line && Date.now() / 1000 - j.checked < 300 ? String(j.line) : '';
  } catch { return ''; }
}
// 26-Dec: "a minute or two" stayed on staff screens for two hours after a restart. After 3 minutes of failures the
// screen says what is true. The start of the outage is kept, because the boot card reloads the page every 20 s.
const DOWN_KEY = 'relaymote.downSince', LONG_DOWN_MS = 3 * 60000;
const PC_RESTARTED = 'The PC probably restarted. Somebody must sign in on the PC (Ashwar\'s account), then it works again. Your message is saved on this phone and goes by itself.';
function pcLongDown(kind, now = Date.now()) {
  if (kind !== 'pc-down') return false;
  try {
    const v = JSON.parse(localStorage.getItem(DOWN_KEY) || 'null');
    const since = v && now - v.last < 2 * 60000 ? v.since : now;
    localStorage.setItem(DOWN_KEY, JSON.stringify({ since, last: now }));
    return now - since >= LONG_DOWN_MS;
  } catch { return false; }
}
function pcUpAgain() { try { localStorage.removeItem(DOWN_KEY); } catch {} }
const isPcDownStatus = (n) => n === 530 || (n >= 502 && n <= 504) || (n >= 520 && n <= 527);
const api = async (path, opts) => {
  const method = ((opts && opts.method) || 'GET').toUpperCase();
  if (method !== 'GET') return apiOnce(path, opts);
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise(r => setTimeout(r, 700 * attempt));
    try { return await apiOnce(path, opts); }
    catch (e) {
      last = e;
      const m = String((e && e.message) || '');
      if (m === 'signin-required' || !(e && e.conn)) throw e;
    }
  }
  throw last;
};
// g1719: phone-side failures that would otherwise be invisible go to the PC's log. At most 6 a minute.
let clientLogN = 0, clientLogAt = 0;
function clientLog(msg) {
  try {
    if (Date.now() - clientLogAt > 60000) { clientLogAt = Date.now(); clientLogN = 0; }
    if (++clientLogN > 6) return;
    fetch('/api/clientlog', { method: 'POST', credentials: 'same-origin', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msg: String(msg).slice(0, 400), ua: navigator.userAgent.slice(0, 120), build: document.documentElement.dataset.build || '' }) }).catch(() => {});
  } catch {}
}
window.addEventListener('error', e => clientLog('error: ' + (e.message || '') + ' @' + (e.filename || '').split('/').pop() + ':' + (e.lineno || '')));
window.addEventListener('unhandledrejection', e => { const r = e.reason; if (r && (r.conn || r.message === 'signin-required')) return; clientLog('rejection: ' + ((r && r.message) || String(r))); });

const CLIENT_ID = (() => {
  const mint = () => 'c' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  try {
    let v = sessionStorage.getItem('baton.client');
    if (!v) { v = mint(); sessionStorage.setItem('baton.client', v); }
    return v;
  } catch { return mint(); }
})();

const apiOnce = async (path, opts) => {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), (opts && opts.timeoutMs) || 25000);
  let r;
  const o = { credentials: 'same-origin', signal: ctl.signal, ...opts };
  o.headers = { ...(o.headers || {}), 'X-Baton-Client': CLIENT_ID };
  // g1875: who holds this phone (Settings › This phone is). The server lists and records sessions for them.
  try { const who = localStorage.getItem('baton.principal'); if (who) o.headers['X-Relaymote-As'] = who; } catch {}
  try { r = await fetch(path, o); }
  catch (e) {
    clearTimeout(timer);
    throw connErr(navigator.onLine !== false && !(await phoneHasInternet()) ? 'nonet' : e && e.name === 'AbortError' ? 'timeout' : 'net');
  }
  finally { clearTimeout(timer); }
  if (r.redirected && /cloudflareaccess\.com|\/cdn-cgi\/access\//.test(r.url)) { reauth('access'); throw new Error('signin-required'); }
  if (!r.ok) {
    let msg = null;
    let code = null;
    if ((r.headers.get('content-type') || '').includes('json')) { try { const j = await r.json(); code = j.error || null; msg = j.message || j.error || null; } catch {} }
    // A 403 that carries Relaymote's own refusal (NOT_AVAILABLE, OWNER_ONLY, NOT_GRANTED…) is "not for this login":
    // a colleague's scoped login (Ajay) gets it for every owner-only call. Only a 401, or a refusal that is not
    // ours, means the pairing / sign-in is gone. (21-Oct: every 403 read as "This phone needs pairing" and reloaded.)
    if (code === 'SIGN_IN_AGAIN') { reauth('access'); throw new Error('signin-required'); }
    if (r.status === 401 || (r.status === 403 && !code)) { reauth(); throw new Error('signin-required'); }
    if (!msg && isPcDownStatus(r.status)) throw connErr('pc-down', r.status);
    throw Object.assign(new Error(msg || ('Relaymote on your PC hit an error (code ' + r.status + '). Try again; if it repeats, restart Relaymote on the PC.')), { status: r.status, code });
  }
  const ct = r.headers.get('content-type') || '';
  if (!ct.includes('json')) { reauth(); throw new Error('signin-required'); }
  return r.json();
};

const state = {
  boot: null, sessions: [], folder: null, q: '',
  open: null, meta: null, messages: [], attachments: [], uploads: [],
  oldestByte: null, hasMore: false, loadingMore: false,
  es: null, sending: false, pending: null,
  sort: localStorage.getItem('baton.sort') || 'active',
  favs: new Set(JSON.parse(localStorage.getItem('baton.favs') || '[]')),
  showWork: false,
  expanded: new Set(),
  openGroups: new Set(),
  closedClamps: new Set(),
};

const BOTTOM_TOL = 60;
let logAtBottom = true;
let logNew = 0;
let scrollToBottomNext = false;
let lastProgTop = -1;
let fingerDown = false, handAt = 0, prevLogTop = 0;   // his finger on the log: see byHand()
let seenMsgIds = new Set();
let seenReplyTs = '';

function syncViewport() {
  const vv = window.visualViewport;
  const h = vv ? vv.height : window.innerHeight;
  // Under CSS zoom z a px height renders at z times its size, but visualViewport is unzoomed, so the
  // column must be h / z CSS px to still fill the screen (see display-ui.js).
  const z = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
  document.documentElement.style.setProperty('--app-h', (h / z) + 'px');
  const log = logAtBottom && !(fingerDown && Date.now() - handAt < 3000) ? document.getElementById('log') : null;
  if (log) requestAnimationFrame(() => setScrollTop(log, log.scrollHeight));
}
if (window.visualViewport) {
  visualViewport.addEventListener('resize', syncViewport);
  visualViewport.addEventListener('scroll', syncViewport);
}
window.addEventListener('resize', syncViewport);
syncViewport();

let toastTimer;
function humanMessage(s) {
  return String(s == null ? '' : s)
    .replace(/\s+/g, ' ')
    .replace(/\b[A-Z][A-Z0-9]{2,}(?:_[A-Z0-9]+)+:?\s*/g, '')
    .replace(/:\s*:/g, ':')
    .trim();
}
function firstSentence(t, cap = 140) {
  const m = t.match(/^.*?[.!?](?=\s|$)/);
  let s = m ? m[0] : t;
  if (s.length > cap) s = s.slice(0, cap).replace(/\s+\S*$/, '') + '…';
  return s;
}
function toast(msg, isErr) {
  const el = $('toast');
  const full = humanMessage(msg);
  const short = firstSentence(full);
  el.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = short;
  el.appendChild(span);
  el.classList.toggle('err', !!isErr);
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  const hide = (ms) => { clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), ms); };
  if (short !== full) {
    const more = document.createElement('button');
    more.className = 'toast-more';
    more.type = 'button';
    more.textContent = 'Details';
    more.onclick = (e) => {
      e.stopPropagation();
      span.textContent = full;
      more.remove();
      hide(20000);
    };
    el.appendChild(more);
  }
  hide(isErr ? 4500 : 2200);
}

function ago(ts) {
  if (!ts) return '';
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400) return Math.floor(s / 3600) + 'h';
  if (s < 86400 * 7) return Math.floor(s / 86400) + 'd';
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
// The desktop picker's badge glyphs are Private Use characters ("Sonnet 5.5\uE08F" showed a box): drop
// them, and zero-width marks, from every model label.
// Same generic rule as desktop.cleanLabel: controls, format and private-use characters and non-ASCII
// symbol badges go, so a glyph on a model that ships later needs no code change.
const shortModel = (m) => String(m || '').normalize('NFKC').replace(/[\p{Cc}\p{Cf}\p{Co}]|(?![\x00-\x7F])[\p{So}\p{Sk}]/gu, '').trim()
  .replace(/^claude-/, '').replace(/-\d{8}$/, '').replace(/-latest$/, '');
const modelKey = (m) => shortModel(m).replace(/-.*$/, '');
const modelFamily = (m) => shortModel(String(m || '').trim()).split(/[\s\-_[]/)[0].toLowerCase();
// Family is not identity: "Opus 5.5" and "Opus 5" share the family word, so comparing families lit
// both buttons. The id is the whole version: "Opus 5.5" / "claude-opus-5-5" / "claude-opus-5-5[1m]"
// -> "opus-5-5". A BARE family ("opus") is an alias and matches its family; nothing else does.
// Same rule as lib/desktop.js sameModel.
const modelId = (m) => shortModel(String(m || '').trim().toLowerCase()).replace(/\[[^\]]*\]$/, '')
  .replace(/[\s._]+/g, '-').replace(/-+$/, '');
const sameModel = (a, b) => {
  const x = modelId(a), y = modelId(b);
  if (!x || !y) return false;
  if (/^[a-z]+$/.test(x) || /^[a-z]+$/.test(y)) return x.split('-')[0] === y.split('-')[0];
  return x === y;
};
// Exact id first; a bare alias ("opus") falls back to the first of its family, which is the desktop's
// own default for that family.
const pickByFamily = (list, m) => (list || []).find(x => sameModel(x, m) && modelId(x) === modelId(m))
  || (list || []).find(x => sameModel(x, m)) || null;

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function renderTables(h) {
  const lines = h.split('\n');
  const out = [];
  const isSep = (l) => /^[\s|:-]+$/.test(l) && l.includes('-') && l.includes('|');
  const cells = (l) => l.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map(c => c.trim());

  for (let i = 0; i < lines.length; i++) {
    const head = lines[i];
    if (i + 1 < lines.length && head.includes('|') && isSep(lines[i + 1])) {
      const align = cells(lines[i + 1]).map(c =>
        /^:.*:$/.test(c) ? 'center' : /:$/.test(c) ? 'right' : 'left');
      const body = [];
      let j = i + 2;
      while (j < lines.length && lines[j].includes('|') && lines[j].trim()) { body.push(lines[j]); j++; }
      const hcells = cells(head);
      const hasHead = hcells.some(c => c.replace(/<[^>]*>/g, '').trim());
      const th = hcells.map((c, k) =>
        `<th style="text-align:${align[k] || 'left'}">${c}</th>`).join('');
      const tr = body.map(r => '<tr>' + cells(r).map((c, k) =>
        `<td style="text-align:${align[k] || 'left'}">${c}</td>`).join('') + '</tr>').join('');
      out.push(`<div class="tablewrap"><table class="mdtable">` +
        (hasHead ? `<thead><tr>${th}</tr></thead>` : '') +
        `<tbody>${tr}</tbody></table></div>`);
      i = j - 1;
      continue;
    }
    out.push(head);
  }
  return out.join('\n');
}

async function alreadyLanded(id) {
  try {
    const r = await api('/api/outbox/check?id=' + encodeURIComponent(id));
    return !!(r && r.landed);
  } catch { return false; }
}

function md(src, doc) {
  let h = esc(String(src == null ? '' : src).replace(/\0/g, ''));
  const fences = [];
  h = h.replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    fences.push(`<div class="codewrap"><button class="code-copy" type="button" aria-label="Copy code"></button><pre class="code">${code.replace(/\n$/, '')}</pre></div>`);
    return `\u0000${fences.length - 1}\u0000`;
  });
  const links = [];
  // An inline-code span that IS a path opens as one, whole. A path with a space ("memento mcp/docs/x.md")
  // was cut at the space by FILE_RX, and the viewer asked for "mcp/docs/x.md" -> NOT_FOUND.
  h = h.replace(/`([^`\n]+)`/g, (_, c) => {
    const p = c.trim();
    if (!CODE_PATH_RX.test(p)) return `<code>${c}</code>`;
    links.push(`<a class="fileref" data-p="${p.replace(/"/g, '&quot;')}"><code>${c}</code></a>`);
    return `\u0000L${links.length - 1}\u0000`;
  });
  // A markdown link's target may hold spaces: [plan](memento mcp/docs/x.md) or [plan](<a b/x.md>).
  h = h.replace(/\[([^\]\n]+)\]\((?:&lt;([^\n]+?)&gt;|([^)\n]+?))\)/g, (_, label, angle, plain) => {
    const t = (angle || plain).trim().replace(/&amp;/g, '&').replace(/"/g, '&quot;');
    // [title](#local_<uuid>) is how a Desktop session names another session (g1869): open it in the app.
    // Any other in-page target (#terminal/3, #board) is not a file, so it stays plain text.
    const sid = /^#?(local_[0-9a-f-]{36})$/i.exec(t);
    links.push(sid ? `<a class="sesslink" data-sid="${sid[1]}">${label}</a>`
      : t[0] === '#' ? label
      : /^https?:/i.test(t)
      ? `<a href="${t}" target="_blank" rel="noreferrer">${label}</a>`
      : `<a class="fileref" data-p="${t}">${label}</a>`);
    return `\u0000L${links.length - 1}\u0000`;
  });
  // A bare session id opens that session too; shown short, as the full uuid is noise on a phone.
  h = h.replace(SESS_RX, (m) => {
    links.push(`<a class="sesslink" data-sid="${m}" title="${m}">${m.slice(0, 14)}…</a>`);
    return `\u0000L${links.length - 1}\u0000`;
  });
  // Bare http(s) URLs open in a new tab. Parked like a markdown link BEFORE FILE_RX, so a URL's path is
  // never also turned into a file link. Runs on escaped text: only http(s), and the match stops at an
  // escaped quote or bracket, so the href cannot close its attribute. Trailing punctuation stays outside,
  // and so does markdown around it: "**https://x.io/p/**:" linked "x.io/p/**" (22-Oct, a 404 on his phone).
  h = h.replace(URL_RX, (m) => {
    const url = m.replace(/(?:[.,;:!?)\]}*_~]|&#39;)+$/, '');
    const tail = m.slice(url.length);
    links.push(`<a class="weblink" href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`);
    return `\u0000L${links.length - 1}\u0000${tail}`;
  });
  h = h.replace(FILE_RX, (m) => {
    const clean = m.replace(/[.,;:)\]]+$/, '');
    const tail = m.slice(clean.length);
    return `<a class="fileref" data-p="${clean.replace(/"/g, '&quot;')}">${clean}</a>${tail}`;
  });
  // A .md document is hard-wrapped, so its bold often spans one line break (never a blank line).
  h = h.replace(doc ? /\*\*((?:[^*\n]|\r?\n(?!\r?\n))+?)\*\*/g : /\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  // Chat shows a heading as bold, where one the size of the screen is noise.
  if (!doc) h = h.replace(/^#{1,6}\s+(.+)$/gm, '<strong>$1</strong>');
  h = h.replace(/(^|[^*\w])\*([^*\n]+)\*(?![*\w])/g, '$1<em>$2</em>');
  h = h.replace(/^\s*[-*]\s+/gm, '• ');
  h = renderTables(h);
  // A whole .md DOCUMENT in the file viewer gets real headings; a long one is unreadable as bold
  // lines. The newline after a heading is swallowed because .mdbody is pre-wrap. This runs LAST:
  // done before the bullet and table passes, it pulled the next line off line-start, so a list
  // right under a heading kept its raw "- " and a table there would not render.
  if (doc) h = h.replace(/^(#{1,6})[ \t]+(.+)$\n?/gm, (_, l, t) => { const n = Math.min(l.length + 1, 5); return `<h${n} class="mdh">${t}</h${n}>`; });
  h = boardLinks(h);
  h = h.replace(/\u0000L(\d+)\u0000/g, (_, i) => links[Number(i)]);
  return h.replace(/\u0000(\d+)\u0000/g, (_, i) => fences[Number(i)]);
}

// Board words in prose become taps (g1869): a goal id (g1867) opens the board on that goal and the asks
// that name it, a card number (#1783) opens that card ready to answer, and the word "board" opens the board.
// Runs on TEXT only, outside every tag, after the file and URL passes, so a path or URL holding
// "g1822-x.md" or "#123" is never re-linked. "PR #12" / "issue #12" are not board cards.
const SESS_RX = /\blocal_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const BOARD_RX = /(?<![\w./\\-])(g\d{3,5})(?![\w-]|\.\w)|(?<![\w&#/]|(?:PR|PRs|pull|issue|issues) )#(\d{3,5})(?!\w)|(?<![\w-])([Bb]oard)(?![\w-])/g;
function boardLinks(h) {
  return h.split(/(<a\b[\s\S]*?<\/a>|<[^>]*>|\u0000L?\d+\u0000)/).map((part, i) => (i % 2) ? part : part.replace(BOARD_RX, (m, g, n) =>
    g ? `<a class="boardlink" data-goal="${g}">${m}</a>`
      : n ? `<a class="boardlink" data-card="${n}">${m}</a>`
      : `<a class="boardlink" data-board="1">${m}</a>`)).join('');
}

const URL_RX = /(?<![A-Za-z0-9])https?:\/\/(?:(?!&quot;|&lt;|&gt;)[^\s<>`"'])+/gi;
// A code span holding one path: a drive path, or a relative path with a separator, ending in a file
// extension (optionally :line). Spaces are allowed, since a code span marks where the path starts and ends.
const CODE_PATH_RX = /^(?:[A-Za-z]:[\\/]|\.{0,2}[\\/])?(?:[^\\/\n`<>|*?]+[\\/])+[^\\/\s`<>|*?]+\.\w{1,8}(?::\d+(?::\d+)?)?$/;
// A bare drive path's folders may hold spaces (D:\Documents of X\y\plan.md); its last segment may not.
// A RELATIVE path may use either separator: "projects\notes\analysis\RULES.md" in prose was not
// linked at all, only its backticked form was (g1019).
const FILE_RX = /(?:[A-Za-z]:\\(?:[^\n"'<>|`&\\:,;]+\\)+[^\s"'<>|`&\\]+\.\w{1,8}|[A-Za-z]:\\[^\s"'<>|`&]+|(?:\.{0,2}[\\/])?(?:[\w.@~-]+[\\/])+[\w.@~-]+\.\w{1,8})(?::\d+)?/g;

const uiJobs = new Map();

const draftKey = (id) => 'baton.draft.' + id;
function saveDraft(id, text) {
  if (!id) return;
  try {
    if (text && text.trim()) localStorage.setItem(draftKey(id), text);
    else localStorage.removeItem(draftKey(id));
  } catch {}
}
function loadDraft(id) {
  try { return id ? (localStorage.getItem(draftKey(id)) || '') : ''; } catch { return ''; }
}
function clearDraft(id) { try { localStorage.removeItem(draftKey(id)); } catch {} }
// What was SENT and not yet seen delivered is kept apart from the draft (what is in the box). They
// shared one key until g1078: a render retired "the draft" when its text appeared in any message, and
// the draft was whatever he was typing, so "A" or "the" mid-word matched and the box emptied while a
// turn streamed. The draft is now cleared only by a send; this record only by delivery or failure.
const unsentKey = (id) => 'baton.unsent.' + id;
function markUnsent(id, text) { try { if (id && text) localStorage.setItem(unsentKey(id), text); } catch {} }
function loadUnsent(id) { try { return id ? (localStorage.getItem(unsentKey(id)) || '') : ''; } catch { return ''; } }
function clearUnsent(id) { try { localStorage.removeItem(unsentKey(id)); } catch {} }
// A failed send goes back in the box, unless he has typed something new there since.
function restoreFailed(id, text) {
  if (!text) return;
  clearUnsent(id);
  if (state.open === id && !$('input').value.trim()) { $('input').value = text; autosize(); saveDraft(id, text); }
  else if (state.open !== id && !loadDraft(id).trim()) saveDraft(id, text);
}

const CLAMP_AT = 620;
function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
// Read-aloud button (g757, g808): the desktop speaks, the phone plays the audio. Hidden where the
// browser has no audio element, so it never appears as a dead control.
const TTS_OK = typeof Audio !== 'undefined';
function speakBtn(cls) {
  const star = /^msg (assistant|user)/.test(cls) ? '<button class="star" title="Save this message" aria-label="Save this message">☆</button>' : '';
  return (TTS_OK && /^msg (assistant|user)/.test(cls) ? '<button class="speak" title="Read aloud" aria-label="Read aloud">🔊</button>' : '') + star;
}

// The expand/collapse state is keyed by WHO said it and WHEN it began (`id` = the first row's time),
// never by the text: a reply still being written grows, and a text-keyed bubble that grew in the same
// update that started a newer one came back CLAMPED, throwing him from mid-reply to its start (g780).
function clampable(html, text, cls, id) {
  const mts = id ? ` data-mts="${esc(id)}"` : '';
  if (text.length <= CLAMP_AT) return `<div class="${cls}"${mts}>${speakBtn(cls)}${html}</div>`;
  const ck = hash(id ? cls.split(' ').slice(0, 2).join(' ') + '@' + id : text);
  return `<div class="${cls}"${mts}>${speakBtn(cls)}<div class="body clamp" data-ck="${ck}">${html}</div>` +
         '<button class="more">Show more</button></div>';
}

/* ---- Reply to a message (06-Nov, Ashwar: "like I do on WhatsApp by swiping it on right and typing the reply, and you
   keep the context so you understand which message I am replying to, and I can reply to multiple messages like this").
   On the wire a reply is plain markdown, so any session reads it without help and the PC needs no new field:
     > Replying to Claude (6 Nov, 19:40):
     > the quoted text, whole
     (blank line)
     his words
   The quote goes in full; only the bubble and the chip trim it. Past QUOTE_MAX the middle is cut and says so. */
const QUOTE_MAX = 20000;
const QUOTE_HEAD = /^Replying to (.+?)(?: \(([^()]*)\))?:$/;
function quoteBlock(q) {
  let t = String(q.text || '').replace(/\r/g, '').trim();
  if (t.length > QUOTE_MAX) {
    t = t.slice(0, 14000) + '\n[… ' + (t.length - 19000) + ' characters cut here; the whole message is earlier in this session …]\n' + t.slice(-5000);
  }
  const head = 'Replying to ' + (q.mine ? 'my message' : (q.who || 'Claude')) + (q.when ? ' (' + q.when + ')' : '') + ':';
  return [head].concat(t.split('\n')).map(l => (l ? '> ' + l : '>')).join('\n');
}
/* Replies to SELECTED WORDS (10-Nov, Ashwar: "on long pressing a text ... option like to reply from there ... that reply
   gets added to the message which is pending to be sent, and then I can send it in bulk"). The wire is Claude Desktop's
   own reply format, so a session reads a phone batch exactly as it reads his Desktop ones:
     <!-- reply 1 -->
     > the selected words
     his reply to them
   one block per selection, all in ONE message, then anything in the box. A whole-message quote sent alongside joins the
   same numbering. */
const REPLY_MARK = /^<!-- reply (\d+) -->$/;
function isBatch(quotes) { return (quotes || []).some(q => q.sel || String(q.note || '').trim()); }
function composeReply(quotes, text) {
  if (isBatch(quotes)) {
    const blocks = quotes.map((q, i) => {
      const quoted = String(q.text || '').replace(/\r/g, '').trim().split('\n').map(l => (l ? '> ' + l : '>')).join('\n');
      const note = String(q.note || '').replace(/\r/g, '').trim();
      return '<!-- reply ' + (i + 1) + ' -->\n' + quoted + (note ? '\n' + note : '');
    });
    if (text) blocks.push(text);
    return blocks.join('\n\n');
  }
  const blocks = (quotes || []).map(quoteBlock);
  if (text) blocks.push(text);
  return blocks.join('\n\n');
}
// A batch back into its parts: each selection with his reply under it. Text after the last block's reply is part of that
// reply (the format cannot tell them apart, and Desktop does the same).
function splitBatch(raw) {
  const lines = String(raw == null ? '' : raw).replace(/\r/g, '').split('\n');
  let i = 0;
  while (i < lines.length && !lines[i].trim()) i++;
  if (i >= lines.length || !REPLY_MARK.test(lines[i].trim())) return null;
  const quotes = [];
  while (i < lines.length) {
    if (!REPLY_MARK.test(lines[i].trim())) { i++; continue; }
    i++;
    const got = [], note = [];
    while (i < lines.length && /^>/.test(lines[i])) got.push(lines[i++].replace(/^> ?/, ''));
    while (i < lines.length && !REPLY_MARK.test(lines[i].trim())) note.push(lines[i++]);
    quotes.push({ sel: true, who: '', mine: false, when: '', text: got.join('\n').trim(), note: note.join('\n').trim() });
  }
  return { quotes, lead: [], body: '', batch: true };
}
// The leading "> " blocks of a message, and what follows them. A pasted "> foo" is a quote too, just with no header.
function splitQuotes(raw) {
  const b = splitBatch(raw);
  if (b) return b;
  const lines = String(raw == null ? '' : raw).replace(/\r/g, '').split('\n');
  let i = 0;
  const lead = [];
  while (i < lines.length && (!lines[i].trim() || /^@(?:[A-Za-z]:[\\/]|[\\/~]|\.{1,2}[\\/])/.test(lines[i].trim()))) { if (lines[i].trim()) lead.push(lines[i]); i++; }
  const quotes = [];
  while (i < lines.length && /^>/.test(lines[i])) {
    const got = [];
    while (i < lines.length && /^>/.test(lines[i])) got.push(lines[i++].replace(/^> ?/, ''));
    while (i < lines.length && !lines[i].trim()) i++;
    const h = QUOTE_HEAD.exec(got[0] || '');
    const who = h ? h[1] : '';
    quotes.push({ who: who === 'my message' ? '' : who, mine: who === 'my message', when: h ? (h[2] || '') : '', text: (h ? got.slice(1) : got).join('\n').trim() });
  }
  if (!quotes.length) return { quotes, body: String(raw == null ? '' : raw), lead: [] };
  return { quotes, lead, body: lines.slice(i).join('\n').trim() };
}
/* ---- end of the reply helpers ---- */

const htmlCache = new Map();
const openQuotes = new Set();     // the quotes he tapped open; a rebuild keeps them open
const replyIndex = new Map();     // role|ts -> the message as drawn (merged rows included), so a swipe quotes all of it

function keyOf(m) {
  return m.role + (m.queued ? ':q' : '') + ':' + (m.ts || '') + ':' + ((m.text || '').length) + ':' +
         (m.tools ? m.tools.map(t => t.done ? 'd' : 'r').join('') : '') + ':' +
         ((m.text || '').slice(0, 32)) + ':' + (m.tools ? m.tools.length : 0) + ':' + ((m.thinking || '').length) +
         ':' + (m.ask ? 'q' + (m.ask.questions || []).length : '') + ':' + (m.pairs ? 'a' + m.pairs.length : '');
}

function systemLine(t) {
  const s = String(t || '');
  if (/^\s*<task-notification>/i.test(s)) {
    const m = s.match(/<summary>([\s\S]*?)<\/summary>/i);
    const sum = (m ? m[1] : '').replace(/[ \t\r\n]+/g, ' ').trim();
    return '⚙ ' + (sum || 'background task update');
  }
  if (/^A session-scoped Stop hook/i.test(s)) return '⚙ stop-hook check';
  if (/^\s*<system-reminder>/i.test(s)) return '⚙ system reminder';
  const x = s.match(/^\s*<cross-session-message[^>]*from="([^"]+)"/i);
  if (x) return '↪ message from another session';
  const one = s.replace(/[ \t\r\n]+/g, ' ').trim();
  return one.length > 120 ? one.slice(0, 120) + '…' : one;
}

/** "⇄ 2 side-session updates · Mail drafts, Memento" for a run of notices (see messageHtml). */
function noticeLabel(all) {
  const names = [], kinds = new Set();
  let side = 0;
  for (const n of all) {
    kinds.add(n.kind);
    if (n.kind === 'side') side += Math.max(1, (n.names || []).length);
    for (const x of (n.names || [])) if (!names.includes(x)) names.push(x);
  }
  const who = names.length ? ' · ' + names.join(', ') : '';
  if (kinds.size === 1 && kinds.has('side')) return '⇄ ' + (side > 1 ? side + ' side-session updates' : 'side-session update') + who;
  if (kinds.size === 1 && kinds.has('ci')) return '⚙ ' + (all.length > 1 ? all.length + ' CI updates' : 'CI update');
  if (kinds.size === 1 && kinds.has('peer')) return '↪ ' + (all.length > 1 ? all.length + ' relayed messages' : 'relayed message') + who;
  if (kinds.size === 1 && kinds.has('reminder')) return '⚙ ' + (all.length > 1 ? all.length + ' status updates' : 'status update');
  return '⇄ ' + all.length + ' app updates' + who;
}

function ageText(ts) {
  const t = Date.parse(ts || '');
  if (!t) return '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  if (s < 5400) return Math.round(s / 60) + 'm ago';
  if (s < 82800) return Math.round(s / 3600) + 'h ago';
  const d = new Date(t);
  const days = Math.round(s / 86400);
  const clock = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (days < 7) return d.toLocaleDateString([], { weekday: 'short' }) + ' ' + clock;
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ' ' + clock;
}

function stampHtml(m) {
  if (!m.ts) return '';
  const full = new Date(Date.parse(m.ts)).toLocaleString();
  return `<div class="stamp ${m.role === 'user' ? 'mine' : ''}" data-ts="${esc(m.ts)}" ` +
         `title="${esc(full)}"><span class="age">${esc(ageText(m.ts))}</span>` +
         (m.text && /^(assistant|user|peer)$/.test(m.role) ? `<button class="msg-reply" type="button" data-role="${esc(m.role)}" data-ts="${esc(m.ts)}" aria-label="Reply to this message">↩ Reply</button>` +
                                                                     `<button class="msg-copy" type="button" data-role="${esc(m.role)}" data-ts="${esc(m.ts)}" aria-label="Copy this message">⧉ Copy</button>` : '') + `</div>`;
}

function tickStamps() {
  document.querySelectorAll('.stamp[data-ts]').forEach(el => {
    const t = ageText(el.getAttribute('data-ts'));
    const age = el.querySelector('.age') || el;
    if (age.textContent !== t) age.textContent = t;
  });
  document.querySelectorAll('[data-at]').forEach(el => {
    const t = ago(Number(el.getAttribute('data-at')));
    if (el.textContent !== t) el.textContent = t;
  });
}
setInterval(() => { if (!document.hidden) tickStamps(); }, 30000);

// 11-Nov (t1610, S24+ batterystats: Chrome 19% of all drain, 310 mAh of radio with the screen OFF, Relaymote its only
// web app): a hidden page kept the stream open -- a 20 s ping plus a ~36 KB list on every change, ~12 MB an hour, each
// one waking the radio and re-rendering. Hidden for 30 s, the stream closes; push still alerts; coming back reconnects
// (resumeNow). Not while read-aloud is playing, which may need the next reply.
const ttsPlaying = () => { try { return !!(tts.waiting || tts.loading || (tts.audio && !tts.audio.paused) || (tts.mode === 'synth' && window.speechSynthesis && speechSynthesis.speaking)); } catch { return false; } };
let sleepTimer = 0;
function sleepStreamSoon() {
  clearTimeout(sleepTimer);
  sleepTimer = setTimeout(function sleep() {
    if (!document.hidden || !state.es) return;
    if (ttsPlaying()) { sleepTimer = setTimeout(sleep, 30000); return; }
    state.es.close(); state.es = null; state.esSlept = true;
  }, state.sleepAfterMs || 30000);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) sleepStreamSoon(); else clearTimeout(sleepTimer); });

// The running dot used a CSS pulse: an endless animation repaints at the display rate (120 Hz on an S24) for as long
// as any session runs. A class flipped once a second gives the same blink at 1 Hz, and nothing while hidden.
setInterval(() => { if (!document.hidden) document.body.classList.toggle('blink'); }, 1000);
// 17-Oct: after a minimise every stamp read "just now" until the next tick. Re-derive them synchronously,
// before the first frame back and before any fetch, so the first thing on screen is already right.
for (const ev of ['visibilitychange', 'pageshow', 'focus', 'resume']) {
  (ev === 'visibilitychange' || ev === 'resume' ? document : window).addEventListener(ev, () => { if (!document.hidden) tickStamps(); });
}

setInterval(() => {
  if (document.hidden) return;
  if (state.sending) return;
  loadSessions();
  checkOutbox();
  reloadOpenChat();
}, 30000);

setInterval(() => {
  if (document.hidden || state.sending || !state.open) return;
  const row = (state.sessions || []).find(x => x.id === state.open);
  if (row && (row.running || row.awaiting)) reloadOpenChat();
}, 8000);

let resumeAt = 0;
async function resumeNow() {
  if (document.hidden) return;
  if (Date.now() - resumeAt < 1500) return;
  resumeAt = Date.now();
  state.openingId = null;
  connectStream(state.open || undefined);
  for (let attempt = 0; attempt < 4; attempt++) {
    if (attempt) await new Promise(r => setTimeout(r, 1500));
    try {
      await reloadOpenChat(true, { throwOnError: true });
      loadSessions(); checkOutbox();
      if (state.open && $('btn-retry-open')) openChat(state.open);
      return;
    } catch (e) { if (!isNetErr(e)) return; }
  }
}
document.addEventListener('visibilitychange', () => resumeNow());
window.addEventListener('pageshow', () => resumeNow());
window.addEventListener('focus', () => resumeNow());
window.addEventListener('online', () => resumeNow());

setInterval(() => {
  paintConnDot();
  if (document.hidden || !state.es || state.esRetry) return;
  if (Date.now() - (state.esLastEvent || 0) > 50000) {
    connectStream(state.esWatch || undefined);
    reloadOpenChat(true);
  }
}, 10000);

// His bubble: the quotes he replied to, each trimmed until tapped, then his words.
function quoteHtml(q) {
  const who = q.mine ? 'You' : q.who;
  const role = q.mine ? 'user' : q.who === 'Claude' ? 'assistant' : '';
  return `<div class="quote" data-qk="${hash(q.text)}" data-qt="${esc(String(q.text || '').slice(0, 240))}"${role ? ` data-qr="${role}"` : ''}>` + (who ? `<span class="qwho">${esc(who)}${q.when ? ' · ' + esc(q.when) : ''}</span>` : '') +
         `<div class="qtext">${md(q.text)}</div></div>`;
}
function userBody(text) {
  const s = splitQuotes(text);
  if (!s.quotes.length) return md(text);
  // A batch: each selection drawn as a quote, his reply to it right under it.
  if (s.batch) return s.quotes.map(q => quoteHtml(q) + (q.note ? md(q.note) : '')).join('');
  return (s.lead.length ? md(s.lead.join('\n')) : '') + s.quotes.map(quoteHtml).join('') + (s.body ? md(s.body) : '');
}
function messageHtml(m) {
  let out = '';
  if (m.ts && m.text && replyIndex.size < 5000) replyIndex.set(m.role + '|' + m.ts, m);
  if (m.role === 'assistant' && (m.text || m.ask || (m.asks && m.asks.length))) {
    if (m.text) out += clampable(md(m.text), m.text, 'msg assistant', m.ts);
    const askList = m.asks && m.asks.length ? m.asks : (m.ask ? [m.ask] : []);
    for (const ask of askList) {
      const answers = ask.answers || null;
      const qs = ask.questions || [];
      const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();
      const byText = (q) => {
        const want = flat(q.question);
        return answers.find(p => {
          const got = flat(p.q);
          const n = Math.min(got.length, want.length, 120);
          return n >= 12 && got.slice(0, n) === want.slice(0, n);
        }) || null;
      };
      const mapped = answers ? qs.map(byText) : null;
      const aligned = !!answers && (mapped.every(Boolean) || answers.length === qs.length);
      const answerFor = (q, qi) => mapped[qi] || (answers.length === qs.length ? answers[qi] : null);

      out += '<div class="askcard' + (answers ? ' resolved' : '') + '">'
        + qs.map((q, qi) => {
            const head = (q.header ? `<span class="askhdr">${esc(q.header)}</span>` : '') +
                         `<div class="askt">${esc(q.question)}</div>`;
            if (!answers) {
              return `<div class="askq">` + head +
                (q.options || []).map(o => `<div class="asko">${esc(o.label)}</div>`).join('') +
                (q.multiSelect ? '<div class="askmulti">pick any number</div>' : '') + `</div>`;
            }
            if (ask.dismissed) {
              return `<div class="askq">` + head +
                '<div class="askans dismissed">You dismissed this question</div></div>';
            }
            const hit = aligned ? answerFor(q, qi) : null;
            return `<div class="askq">` + head +
              (hit ? `<div class="askans">${esc(hit.a)}</div>` : '') + `</div>`;
          }).join('')
        + (answers && !ask.dismissed && !aligned
            ? '<div class="askans">' + answers.map(p => esc(p.a)).join('<br>') + '</div>' : '')
        + '</div>';
    }
    out += stampHtml(m);
  }
  else if (m.role === 'answered') {
    out += '<div class="msg user answered">' + (m.pairs || []).map(p =>
      `<div class="ansline"><span>${esc(p.q)}</span><b>${esc(p.a)}</b></div>`).join('') + '</div>';
    out += stampHtml({ ...m, role: 'user' });
  }
  else if (m.role === 'user') {
    // Only his words count towards "Show more": the quote trims itself.
    const sq = splitQuotes(m.text);
    out += clampable(userBody(m.text), sq.batch ? sq.quotes.map(q => q.note).join('\n') : sq.body, 'msg user' + (m.queued ? ' queued' : ''), m.ts);
    if (m.queued) out += '<div class="queuetag">queued · waiting to be picked up' + waitedNote(Date.now() - (Date.parse(m.ts || '') || Date.now())) + sendNowBtn() + '</div>';
    out += stampHtml(m);
  }
  else if (m.role === 'attachment') {
    out += `<div class="msg attachment">📎 ${esc(m.text)}</div>`;
  }
  else if (m.role === 'peer') {
    out += `<details class="peer"${m.ts ? ` data-mts="${esc(m.ts)}"` : ''}><summary>Received message from <b>${esc(peerName(m))}</b><span class="line"></span></summary>` +
           `<div class="body">${md(m.text)}</div>${stampHtml(m)}</details>`;
  }
  else if (m.role === 'compact') {
    out += `<details class="peer compact"><summary>Session compacted<span class="line"></span></summary>` +
           `<div class="body">${md(m.text)}</div>${stampHtml(m)}</details>`;
  }
  else if (m.role === 'notice') {
    // 29-Oct (Ashwar: "It should show in a compact manner, or maybe like a bar"): an app-injected turn he did not
    // type is one thin bar, and a run of them is merged (m.group). Tap to read. No speaker, never read aloud.
    const all = m.group || [m];
    out += `<details class="peer notice"><summary><span class="nl">${esc(noticeLabel(all))}</span><span class="line"></span></summary>` +
           `<div class="body">${all.map(x => `<div class="nbody">${esc(x.text)}</div>`).join('')}</div>${stampHtml(all[all.length - 1])}</details>`;
  }
  else if (m.role === 'system') {
    out += `<div class="msg system"><span class="sysline">${esc(systemLine(m.text))}</span>` +
           `<span class="sysfull">${esc(m.text)}</span></div>`;
  }
  return out;
}

function peerName(m) {
  if (m.name) return m.name;
  const id = m.from || '';
  const row = (state.rawSessions || state.sessions || []).find(x => x.id === id);
  return row && row.title ? row.title : 'another session';
}
function turnOpen(msgs) {
  let open = false, lastTs = NaN;
  for (const m of msgs || []) {
    if (m.ts) { const t = Date.parse(m.ts); if (Number.isFinite(t)) lastTs = t; }
    if (m.role === 'peer' || m.role === 'notice' || (m.role === 'user' && !m.queued)) open = !/^\s*\[Request interrupted/i.test(m.text || '');
    else if (m.role === 'assistant' && m.stop === 'end_turn') open = false;
  }
  const quiet = Number.isFinite(lastTs) ? (Date.now() - lastTs) / 1000 : Infinity;
  return open && quiet < 90;
}
function isLive() {
  return !!(state.meta && state.meta.running) || turnOpen(state.messages);
}
function stepText(t) {
  const l = t.label || { done: t.name, running: t.name, meta: '' };
  const running = !t.done && isLive();
  return { verb: running ? l.running : l.done, meta: l.meta || '', running };
}
function workHtml(m) {
  let out = '';
  for (const t of (m.tools || [])) {
    const st = stepText(t);
    out += `<details class="tool${st.running ? ' live' : ''}"><summary><b>${esc(st.verb)}</b>${st.meta ? ' <span class="meta">' + esc(st.meta) + '</span>' : ''}</summary>` +
           `<div class="raw">${esc(t.name)} ${esc(t.input)}</div></details>`;
  }
  if (m.role === 'result') out += clampable(esc(m.text), m.text, 'result' + (m.error ? ' err' : ''), m.ts);
  return out;
}

function blocks(messages) {
  const out = [];
  let said = null;
  let run = null;

  const flushWork = () => { if (run) { out.push(run); run = null; } };
  const flushSaid = () => {
    if (!said) return;
    const merged = { role: 'assistant', ts: said.ts, text: said.texts.join('\n\n'), asks: said.asks };
    const k = 'turn:' + said.keys.join('|');
    out.push({ type: 'msg', key: k, html: cached(k, merged) });
    said = null;
  };
  const endTurn = () => { flushWork(); flushSaid(); };

  // Keys must not carry the row's INDEX. The stream sends a sliding 60-row window, so every new row
  // shifted every index: each working group got a new key on every update, which closed a group he
  // had opened and lost the reading anchor. Count repeats instead of positions.
  const seenKey = new Map(), seenId = new Map();
  const nth = (map, v) => { const n = map.get(v) || 0; map.set(v, n + 1); return n; };
  messages.forEach((m) => {
    const k = keyOf(m) + ':' + nth(seenKey, keyOf(m));
    // A working group is named by its FIRST row's identity (role + time), which stays the same while
    // the turn runs; keyOf() changes as that row's tools finish.
    const wk = 'w:' + m.role + ':' + (m.ts || '') + ':' + nth(seenId, m.role + ':' + (m.ts || ''));
    const note = m.role === 'system';
    // Thinking is never drawn, in the flow or in "Working": Desktop does not show it (g1069, reversing
    // 0.2.65, which drew it as grey prose on a wrong reading of g1050).
    const working = (m.tools && m.tools.length) || m.role === 'result' || note;
    const speaks = m.role === 'assistant' && (m.text || m.ask);
    const theirs = m.role === 'user' || m.role === 'answered' || m.role === 'attachment' || m.role === 'peer' || m.role === 'compact' || m.role === 'notice';

    if (note && said) flushSaid();

    if (working) {
      if (!run) run = { type: 'work', key: wk, steps: [], n: 0 };
      run.steps.push(note ? messageHtml(m) : workHtml(m));
      run.n += (m.tools ? m.tools.length : 0) + (m.role === 'result' ? 1 : 0) + (note ? 1 : 0);
      for (const t of (m.tools || [])) { const st = stepText(t); run.last = st.verb + (st.meta ? ' · ' + st.meta : ''); }
    }
    if (speaks) {
      if (!said) said = { texts: [], asks: [], keys: [], ts: m.ts };
      if (m.text) said.texts.push(m.text);
      if (m.ask) said.asks.push(m.ask);
      said.keys.push(k);
      said.ts = m.ts || said.ts;
    }
    if (theirs) {
      const prev = out[out.length - 1];
      if (m.role === 'notice' && !run && !said && prev && prev.notice) {   // back-to-back notices: one bar
        prev.notice.push(m); prev.key += '+' + k;
        prev.html = cached(prev.key, { role: 'notice', group: prev.notice });
      } else {
        endTurn();
        out.push({ type: 'msg', key: k, html: cached(k, m), notice: m.role === 'notice' ? [m] : undefined });
      }
    }
    // A file the session SENT is the point of the turn, not a step: it gets its own card (player,
    // preview, open) in the flow instead of hiding inside "Working · N steps".
    const sent = (m.tools || []).filter(t => t.files && t.files.length);
    if (sent.length) { endTurn(); sent.forEach((t, i) => out.push({ type: 'msg', key: 'file:' + k + ':' + i, html: sentFileHtml(t) })); }
  });
  endTurn();
  return out;
}

/* The card for a sent file. Media goes through /api/sent-file, which the auth cookie (or the
   Cloudflare Access cookie) authenticates, so an <audio>/<video>/<img> src works without a header;
   the server answers Range, so audio and video seek. Every file also gets an open-in-a-tab link. */
/* Each render rebuilds the log, so a video or image above him came back with no size and grew
   again when its metadata loaded, a frame AFTER the view was placed: every stream update in a
   session with a sent video jumped his page by the video's height and back (g780, measured 29-Sep on
   his phone: 374 px, every 2.5 s). The first load records the real size, and every later render
   reserves it. */
const mediaDims = new Map();
function learnMedia(e) {
  const m = e.target, src = m.getAttribute && (m.getAttribute('data-msrc') || m.getAttribute('src'));
  const w = m.videoWidth || m.naturalWidth, h = m.videoHeight || m.naturalHeight;
  if (!src || !w || !h || mediaDims.has(src)) return;
  mediaDims.set(src, { w, h });
  htmlCache.clear();   // cached bubbles were built without the size
}
/* 10-Nov, Ashwar: an audio or video played inside a chat "plays for a few seconds and after that it stops". Every
   render rewrites the log, which destroyed the playing <audio>/<video> with it. A player that is playing or part-played
   is carried into the new log in place of its fresh copy (same tag and src). Put back in the same task, it never pauses.
   14-Nov (g2670, "V7 not playing relaymote"): carrying only the PLAYING ones was not enough. Every render built a new
   <audio> for every sent file, and each one with a src claims one of the page's media players; the old ones are freed
   only when garbage-collected. Android Chrome allows 40. A chat with his 14 takes plus test clips, rebuilt every
   2.5 s while the session worked, hit that cap, and the NEWEST player was refused ("too many WebMediaPlayers": no
   supported sources) while the older ones still played. So the markup carries the address as data-msrc, never src;
   EVERY existing player is moved into the new log, and only a file that has no player yet gets its src. */
function keepMedia(log, write) {
  const pool = new Map();
  for (const m of log.querySelectorAll('audio[data-msrc], video[data-msrc]')) {
    const k = m.tagName + ' ' + m.getAttribute('data-msrc');
    (pool.get(k) || pool.set(k, []).get(k)).push(m);
  }
  write();
  for (const n of log.querySelectorAll('audio[data-msrc], video[data-msrc]')) {
    const list = pool.get(n.tagName + ' ' + n.getAttribute('data-msrc'));
    if (list && list.length) { const old = list.shift(); if (n.style.cssText && !old.style.cssText) old.style.cssText = n.style.cssText; n.replaceWith(old); }
    else n.src = n.getAttribute('data-msrc');
  }
  for (const list of pool.values()) list.forEach(releaseMedia);   // files no longer in the log
}
// A player dropped from the page holds its media player until garbage collection; this frees it now.
function releaseMedia(m) { try { if (!m.paused) m.pause(); m.removeAttribute('src'); m.load(); } catch {} }
function clearLog(html) {
  const log = $('log');
  log.querySelectorAll('audio, video').forEach(releaseMedia);
  log.innerHTML = html;
}
function sentFileHtml(t) {
  const sid = state.open || '';
  let out = '<div class="msg sentfile">';
  if (t.caption) out += `<div class="sf-cap">${esc(t.caption)}</div>`;
  for (const f of t.files) {
    const name = String(f).split(/[\\/]/).pop() || f;
    // g1695: the same name sent again with new content showed the OLD picture (browser cache, and the
    // size remembered per URL). Each send's own id makes its URL unique.
    const url = '/api/sent-file?session=' + encodeURIComponent(sid) + '&path=' + encodeURIComponent(f) + (t.id ? '&v=' + encodeURIComponent(t.id) : '');
    const e = ((name.match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
    out += '<div class="sf">';
    // data-msrc, not src: keepMedia gives the player its src once, so a re-render never creates another (g2670).
    if (/^(wav|mp3|ogg|oga|opus|m4a|aac|flac)$/.test(e)) out += `<audio controls preload="metadata" data-msrc="${esc(url)}"></audio>`;
    const d = mediaDims.get(url);
    if (/^(mp4|webm|mov)$/.test(e)) out += `<video controls playsinline preload="metadata"${d ? ` style="aspect-ratio:${d.w} / ${d.h}"` : ''} data-msrc="${esc(url)}"></video>`;
    const view = ` data-sent="${esc(url)}" data-p="${esc(f)}"`;
    if (/^(png|jpe?g|gif|webp|svg)$/.test(e)) out += `<a href="${esc(url)}"${view} target="_blank" rel="noopener"><img loading="lazy" alt="${esc(name)}"${d ? ` width="${d.w}" height="${d.h}"` : ''} src="${esc(url)}"></a>`;
    // Every sent file opens in Relaymote's own viewer, with Download and Share (19-Oct: a PDF opened in a
    // new tab, which an installed app on Android could neither show, save nor share). The href is a fallback.
    out += `<a class="sf-name" href="${esc(url)}"${view} target="_blank" rel="noopener">\ud83d\udcce ${esc(name)}</a></div>`;
  }
  return out + '</div>';
}

function cached(k, m) {
  if (m.queued) return messageHtml(m);
  let h = htmlCache.get(k);
  if (h === undefined) { h = messageHtml(m); htmlCache.set(k, h); }
  return h;
}

const sendNowBlocked = new Map();
// A queued message that has waited past two minutes says so, so a stuck one is visible at a glance.
function waitedNote(ms) {
  const m = Math.floor((Number(ms) || 0) / 60000);
  return m >= 2 ? '<span class="waited"> · waiting ' + (m < 60 ? m + 'm' : Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm') + '</span>' : '';
}
function heldControls(outboxId, pid) {
  const d = ' data-ob="' + esc(outboxId) + '"' + (pid ? ' data-pid="' + esc(pid) + '"' : '');
  return ' <button class="sendnow ob-sendnow" type="button"' + d +
         ' title="Give this to Claude now, at its next step (the reply is not stopped)">Send now</button>' +
         ' <button class="linkish ob-editq" type="button"' + d + '>Edit</button>' +
         ' <button class="linkish ob-cancel" type="button"' + d +
         ' title="Take this message back — it will not be sent">Remove</button>';
}

/** The one waiting message, part by part, each with its own Send now / Edit / Remove. */
function queuedBubble(e) {
  const rows = e.parts.map(p => {
    const names = (p.atts || []).map(a => esc(String(a).split(/[\\/]/).pop()));
    return '<div class="qpart">' + (p.by ? '<div class="muted">from ' + esc(p.by) + '</div>' : '') + (p.text ? userBody(p.text) : '') +
      (names.length ? '<div class="muted">attached: ' + names.join(', ') + '</div>' : '') +
      '<span class="tick">' + heldControls(e.id, p.pid) + '</span></div>';
  }).join('');
  const all = e.parts.length > 1 ? ' <button class="sendnow ob-sendnow" type="button" data-ob="' + esc(e.id) + '">Send all now</button>' : '';
  return '<div class="msg user pending act">' + rows + '<span class="tick">queued — ' + (e.parts.length > 1 ? e.parts.length + ' go together' : 'goes') +
         ' when this reply finishes' + waitedNote(e.ageMs) + all + '</span></div>';
}
function sendNowBtn() {
  const why = state.open ? sendNowBlocked.get(state.open) : null;
  if (why === 'held') return '';
  const title = why === 'gone'
    ? 'This message has already gone through to the session'
    : 'Push this into the session now, ahead of the queue';
  return ' <button class="sendnow" type="button"' + (why ? ' disabled' : '') +
         ' title="' + title + '">send now</button>';
}
function heldNote(at) {
  if (!state.open || sendNowBlocked.get(state.open) !== 'held') return '';
  const mins = Math.round((Date.now() - (typeof at === 'number' ? at : Date.parse(at || ''))) / 60000);
  return '<span class="heldnote">held' + (Number.isFinite(mins) && mins >= 1 ? ' ' + mins + 'm' : '') +
         ' · goes when this turn ends</span>';
}

let lastSig = '';
function liveState() {
  const msgs = state.messages || [];
  if (!state.open || !msgs.length || !isLive()) return null;
  let start = -1;
  for (let i = msgs.length - 1; i >= 0; i--) { const r = msgs[i].role; if ((r === 'user' && !msgs[i].queued) || r === 'peer' || r === 'notice') { start = i; break; } }
  const startTs = start >= 0 ? Date.parse(msgs[start].ts || '') : NaN;
  let tokens = 0, lastTs = NaN, toolsRunning = false;
  for (let i = Math.max(start, 0); i < msgs.length; i++) {
    const m = msgs[i];
    if (m.role === 'assistant' && m.usage) tokens += m.usage.out || 0;
    if (m.ts) lastTs = Date.parse(m.ts) || lastTs;
    toolsRunning = m.role === 'assistant' && (m.tools || []).some(t => !t.done);
    if (m.role === 'result') toolsRunning = false;
  }
  const now = Date.now();
  const elapsed = Number.isFinite(startTs) ? Math.max(0, (now - startTs) / 1000) : null;
  const quiet = Number.isFinite(lastTs) ? (now - lastTs) / 1000 : 0;
  const phase = toolsRunning ? 'Running tools…'
              : quiet >= 60 ? 'Almost done thinking…' : quiet >= 45 ? 'Thinking some more…'
              : quiet >= 30 ? 'Thinking more…' : quiet >= 15 ? 'Still thinking…' : 'Thinking…';
  return { elapsed, tokens, phase };
}
function fmtElapsed(s) {
  if (s === null) return '';
  if (s < 60) return Math.floor(s) + 's';
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return m < 60 ? m + 'm ' + String(r).padStart(2, '0') + 's' : Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
}
function renderLive() {
  const el = $('live');
  if (!el) return;
  const st = liveState();
  if (!st) { if (!el.hidden) { el.hidden = true; el.textContent = ''; } return; }
  const parts = [];
  if (st.elapsed !== null) parts.push(fmtElapsed(st.elapsed));
  if (st.tokens) parts.push(st.tokens.toLocaleString() + ' tokens');
  parts.push(st.phase);
  const text = parts.join(' · ');
  if (el.textContent !== text) el.textContent = text;
  el.hidden = false;
}
setInterval(() => { if (!document.hidden) renderLive(); }, 1000);

const nearBottom = (el) => el.scrollHeight - el.scrollTop - el.clientHeight < BOTTOM_TOL;
function setScrollTop(el, v) { el.scrollTop = v; lastProgTop = el.scrollTop; if (el.id === 'log') prevLogTop = el.scrollTop; }
/* His finger on the log (14-Nov, Ashwar: "as soon as some messages were arriving, it was scrolling down again and again
   automatically"). "At the end" was a distance: within 60 px of the bottom. A slow drag up spends a second or more inside
   those 60 px, and every reply or resize in that time snapped him back, so with a working session he could never leave.
   Now ANY move up made by hand leaves the end at once, and nothing scrolls the log for him while his finger is on it. */
// The log is rebuilt under his finger when a reply lands, and a touch whose target left the page never reaches the log
// again: its touchend is lost. So the finger counts as down only while touches or his scrolling keep arriving.
const fingerOn = () => fingerDown && Date.now() - handAt < 3000;
const byHand = () => fingerOn() || Date.now() - handAt < 1500;
// A working group is identified by its data-key alone: its summary ("Working · 42 steps · Read file")
// changes with every step, so a key built from the text stopped matching mid-turn.
const anchorKey = (el) => el.dataset.key ? 'k:' + el.dataset.key : el.className + '|' + (el.textContent || '').slice(0, 80);
const anchorable = (el) => !el.classList.contains('stamp') && el.id !== 'log-top';
function keyCounts(log) {
  const n = new Map();
  for (const el of log.children) if (anchorable(el)) { const k = anchorKey(el); n.set(k, (n.get(k) || 0) + 1); }
  return n;
}
/* Every block on screen, top first, each with where it sits. One anchor was not enough: when that block
   was itself replaced or renamed, the render fell back to an absolute scrollTop and the page moved under
   the reader. The first candidate that survives the render wins. Keys that appear twice (two identical
   "ok" bubbles) are skipped, since they could restore to the wrong one. */
function readingAnchor(log) {
  const top = log.getBoundingClientRect().top, bottom = top + log.clientHeight;
  const counts = keyCounts(log), out = [];
  for (const el of log.children) {
    if (!anchorable(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.bottom <= top) continue;
    if (r.top >= bottom || out.length >= 8) break;
    const key = anchorKey(el);
    // `delta` is from the log's top edge; `screen` is on the screen, so a bar appearing ABOVE the log
    // (which moves its top edge) does not slide what he is reading (g780).
    if (counts.get(key) === 1) out.push({ key, delta: r.top - top, screen: r.top });
  }
  return out.length ? out : null;
}
function restoreAnchor(log, list, byScreen) {
  if (!list) return false;
  const top = log.getBoundingClientRect().top;
  const counts = keyCounts(log), byKey = new Map();
  for (const el of log.children) if (anchorable(el)) byKey.set(anchorKey(el), el);
  for (const a of list) {
    const el = counts.get(a.key) === 1 && byKey.get(a.key);
    if (!el) continue;
    const want = byScreen && a.screen != null ? el.getBoundingClientRect().top - a.screen
                                               : (el.getBoundingClientRect().top - top) - a.delta;
    setScrollTop(log, log.scrollTop + want);
    return true;
  }
  return false;
}
/* The stream and the timed reload send only the LAST 60 rows. Rendering that as the whole list threw
   away every older page scrolled up into, so the message being read left the DOM and the view jumped.
   Unless the reader is at the bottom, keep what is loaded above the tail and splice the tail on where
   the two overlap. At the bottom the tail alone is right: nothing above is on screen, and it keeps the
   list bounded. */
/* A queued placeholder (the server's `queued` extra) whose text has since arrived as a real message
   is stale: drop it, so it can never sit above its own delivered copy with a live "send now". */
function reconcileQueued(msgs) {
  if (!msgs || !msgs.some(m => m.queued !== undefined)) return msgs;
  const nn = (t) => String(t || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const arrived = msgs.filter(m => m.role === 'user' && m.queued === undefined);
  // A held message is drawn from the outbox, where it carries Send now and ×; its queue row would be a
  // second copy without them.
  const held = (state.outbox || []).filter(e => e.held && e.session === state.open).map(e => nn(e.text));
  return msgs.filter(m => m.queued === undefined ||
    (!held.includes(nn(m.text)) &&
     !arrived.some(a => nn(a.text) === nn(m.text) && String(a.ts || '') >= String(m.ts || ''))));
}

function applyTail(tail, startByte, hasMore) {
  const cur = state.messages || [];
  const page = () => { if (startByte !== undefined && startByte !== null) { state.oldestByte = startByte; state.hasMore = !!hasMore; } };
  if (!cur.length || !tail.length || scrollToBottomNext || (logAtBottom && !fingerOn())) { page(); return tail; }
  const id = (m) => m.role + ':' + (m.ts || '');
  /* Where the tail joins what is loaded: the first place a run of rows (up to 4) lines up, starting from ANY of the
     tail's first rows, not only its first. 14-Nov (Ashwar, reading older messages in the Conductor: "it was scrolling
     down again and again"): a message typed during a busy turn is written late, stamped with when it was typed, and the
     server moves it to where that time falls -- the top of every tail while it is in the window. Matched on that row
     alone, no tail ever lined up, each reply replaced the whole list, his older pages went and the view fell to the end. */
  const curAt = new Map();
  cur.forEach((m, i) => { const k = id(m); if (!curAt.has(k)) curAt.set(k, []); curAt.get(k).push(i); });
  for (let s = 0; s < Math.min(tail.length, 12); s++) {
    for (const j of curAt.get(id(tail[s])) || []) {
      let same = true;
      for (let k = 1; k < 4 && j + k < cur.length && s + k < tail.length; k++) if (id(cur[j + k]) !== id(tail[s + k])) { same = false; break; }
      if (!same) continue;
      // Older pages stay, so oldestByte / hasMore still describe the top of what is loaded. A row the tail also holds
      // above the join (the one moved to its top) is drawn once, where the tail puts it.
      // A queued placeholder is only true in the LATEST window: one kept in the older prefix outlived its
      // delivery (29-Sep: 'queued · waiting' sat above the delivered copy for an hour). Drop them there.
      const above = new Set(tail.slice(0, s).map(id));
      return cur.slice(0, j).filter(m => m.queued === undefined && !above.has(id(m))).concat(tail);
    }
  }
  // No overlap: more arrived than one window holds. He is reading above, so what he reads stays and the new rows go
  // below it; the next render at the end (the pill, or scrolling down) takes the tail alone again.
  const have = new Set(cur.map(id));
  return cur.filter(m => m.queued === undefined).concat(tail.filter(m => !have.has(id(m))));
}
function renderJump() {
  const b = $('jump'); if (!b) return;
  const log = $('log');
  const show = !logAtBottom && log.scrollHeight > log.clientHeight + BOTTOM_TOL;
  b.hidden = !show;
  b.textContent = logNew > 0 ? '\u2193 ' + logNew + ' new' : '\u2193';
  b.setAttribute('aria-label', logNew > 0 ? logNew + ' new messages, jump to the end' : 'Jump to the end');
}
function jumpToBottom() {
  const log = $('log');
  logAtBottom = true; logNew = 0;
  setScrollTop(log, log.scrollHeight);
  renderJump();
  // What was kept while he read above may hold a gap (more arrived than one window); at the end the tail alone is right.
  reloadOpenChat();
}

// g1783: "delivered" only when the session actually took it; a message Desktop dropped says so.
function obStatus(e) {
  if (e.notDelivered || e.state === 'failed') return 'NOT delivered — the PC never took it';
  if (e.accepted) return 'delivered, waiting for a reply';
  if (e.heldLong) return 'still waiting — that session has been busy since you sent it';
  return 'not seen arriving yet';
}

function renderLog(messages, force) {
  messages = reconcileQueued(messages);
  state.messages = messages;
  if (state.open && state._suggLive !== undefined && isLive() !== state._suggLive) renderSuggestion(state.meta);
  renderLive();
  // The outbox rows are part of what is drawn: a send turning into "waiting to send — …" must repaint (28-Oct:
  // the failure badge stayed "sending…" because only the messages were compared).
  const sig = messages.map(keyOf).join('|') + '#' + obItems.filter(x => x.sid === state.open).map(x => x.cmid + ':' + x.state + ':' + (x.error || '')).join(',');
  if (!force && sig === lastSig) { ttsWake(); return; }

  const log = $('log');
  if (!force) {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount &&
        log.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
  }
  lastSig = sig;
  // A reload that resumes this chat puts back the row he was reading (savePlace), once, on its first render.
  const back = state.restorePlace && state.restorePlace.id === state.open ? state.restorePlace.anchor : null;
  state.restorePlace = null;
  const stick = !back && (scrollToBottomNext || (logAtBottom && !fingerOn()));
  scrollToBottomNext = false;
  const anchor = back || (stick ? null : readingAnchor(log));
  const keepTop = log.scrollTop;
  let html = '';
  const blks = blocks(messages);
  // Count only what he can READ: assistant text (or a question), newer than anything already seen.
  // A tool step, a "Working" row, or older history loaded at the top is never "new" (g780: 100 steps
  // read as 100). The first render of a chat only sets the mark.
  {
    let top = seenReplyTs;
    for (const m of messages) {
      if (m.role !== 'assistant' || !(m.text || m.ask) || !m.ts) continue;
      const t = String(m.ts);
      if (!stick && seenReplyTs && t > seenReplyTs) logNew++;
      if (t > top) top = t;
    }
    seenReplyTs = top;
  }
  for (const b of blks) {
    if (b.type === 'msg') { html += b.html; continue; }
    const open = state.showWork || state.openGroups.has(b.key);
    html += `<details class="work" data-key="${esc(b.key)}"${open ? ' open' : ''}>` +
            `<summary>Working · ${b.n} step${b.n === 1 ? '' : 's'}${b.last ? ' <span class="last">· ' + esc(b.last) + '</span>' : ''}<span class="line"></span></summary>` +
            `<div class="steps">${b.steps.join('')}</div></details>`;
  }
  if (state.pending && state.pending.sid !== state.open) state.pending = null;

  if (state.pending) {
    const p = state.pending;
    const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
    const want = norm(p.text).slice(0, 60);
    const seen = want ? messages.some(m => norm(m.text).includes(want)) : false;
    if (seen || (p.status !== 'failed' && Date.now() - p.at > (p.text ? 90000 : 30000))) state.pending = null;
  }
  retireSpentDraft(messages);

  {
    const nn = (t) => String(t || '').replace(/\s+/g, ' ').trim();
    const NL = String.fromCharCode(10);
    // Same rule as the server's needle (outbox.js): skip only LEADING "@<path>" attachment lines; any
    // other "@" line, such as a pasted mention, is his text (g1085).
    const spoken = (t) => { const L = String(t || '').split(NL); let i = 0;
      while (i < L.length && (!L[i].trim() || /^@(?:[A-Za-z]:[\\/]|[\\/~]|\.{1,2}[\\/])/.test(L[i].trim()))) i++;
      return L.slice(i).join(NL); };
    const inLog = (t) => { const w = deliveryNeedle(spoken(t)); return !!w && messages.some(m => nn(m.text).includes(w)); };
    // The just-sent bubble and its outbox entry are ONE message. The outbox text carries the "@<path>"
    // attachment lines and the bubble does not, so match on the outbox id, else on the text without them.
    const bodyOf = (t) => nn(String(t || '').split(NL).filter(l => !/^@/.test(l)).join(NL));
    const pend = state.pending;
    // 29-Oct: the phone's own copy of a message (its outbox, below) and the PC's are one message too; showing both
    // drew his Euro Seta message twice, one "sending…" and one "handing it to Claude…".
    const mineHere = obItems.filter(x => x.sid === state.open).map(x => nn(x.text));
    const isPending = (e) => (!!pend && (e.id === pend.outboxId || bodyOf(e.text) === nn(pend.text))) || mineHere.includes(bodyOf(e.text));
    for (const e of (state.outbox || [])) {
      if (e.session !== state.open) continue;
      if (inLog(e.text)) continue;
      if (e.parts && e.held && !e.suspect && e.state !== 'failed') { html += queuedBubble(e); continue; }
      if (isPending(e)) continue;
      const mins = Math.round((e.ageMs || 0) / 60000);
      const bad = e.suspect || e.state === 'failed';
      const sn = !bad && e.held ? heldControls(e.id) : (!bad && e.delivery === 'queued' ? sendNowBtn() : '');
      html += `<div class="msg user pending${bad ? ' stuck' : ''}${sn ? ' act' : ''}">${userBody(e.text)}` +
        (bad
          ? `<span class="tick">${obStatus(e)}${mins ? ' · ' + mins + 'm' : ''} ` +
            `<button class="linkish ob-retry" data-ob="${esc(e.id)}">Send again</button> ` +
            `<button class="linkish ob-forget" data-ob="${esc(e.id)}">Discard</button></span>`
          : `<span class="tick">${e.held
              ? 'queued — goes when this reply finishes' + waitedNote(e.ageMs) + sn
              : e.delivery === 'queued'
                ? 'queued — goes when this reply finishes' + waitedNote(e.ageMs) + sn + heldNote(e.at)
                : e.redelivered ? 'redelivered — the first send was lost; checking it arrived'
                : !e.delivery && (e.ageMs || 0) > 60000 ? 'on the PC — Claude is slow to take it; the PC sends it again by itself' : 'sending…'}</span>`) +
        `</div>`;
    }
  }

  // g1588: every message still in the phone's outbox, oldest first, each with what is happening to it.
  for (const it of obItems.filter(x => x.sid === state.open)) {
    if ((it.state === 'accepted' || it.pcFail) && obSeen(it, messages)) { obRemove(it.cmid); continue; }
  }
  {
    const mine = obItems.filter(x => x.sid === state.open);
    mine.forEach((it, i) => {
      const names = (it.atts || []).map(a => esc(String(a).split(/[\\/]/).pop()));
      const body = it.text ? userBody(it.text) : '<div class="muted">attached: ' + names.join(', ') + '</div>';
      const b = (cls, label) => ` <button class="linkish ${cls}" data-cmid="${esc(it.cmid)}">${label}</button>`;
      const tick = it.state === 'stuck' ? 'not sent — ' + esc(it.error) + b('obx-now', 'Retry') + b('obx-edit', 'Edit') + b('obx-drop', 'Discard')
        : it.state === 'accepted' ? 'on the PC — handing it to Claude…'
        : it.state === 'sending' ? 'sending…'
        : it.error ? 'not sent yet — ' + esc(it.error) + b('obx-now', 'Retry') + b('obx-edit', 'Edit') + b('obx-drop', 'Discard')
        : i > 0 ? 'waiting — goes after the message above' + b('obx-edit', 'Edit') + b('obx-drop', 'Discard')
        : 'sending…';
      html += `<div class="msg user pending ob act${it.state === 'stuck' ? ' failed' : ''}" data-cmid="${esc(it.cmid)}">${body}<span class="tick">${tick}</span></div>`;
    });
  }

  if (state.pending) {
    const p2 = state.pending;
    const names = (p2.atts || []).map(a => esc(String(a).split(/[/\\/]/).pop()));
    const body = p2.text ? userBody(p2.text)
      : names.length ? '<div class="muted">attached: ' + names.join(', ') + '</div>'
      : '<div class="muted">(empty)</div>';
    const sn2 = p2.status === 'queued' ? (p2.held && p2.outboxId ? heldControls(p2.outboxId) : sendNowBtn()) : '';
    const failed = p2.status === 'failed';
    const tick = failed ? 'not sent — ' + esc(p2.error || 'no answer from the PC') +
                   ' <button class="pend-retry">Retry</button> <button class="pend-edit">Edit</button>'
               : p2.status === 'sent' ? 'sent ✓'
               : p2.status === 'pc' ? 'on the PC — Claude is slow to take it; the PC sends it again by itself'
               : p2.status === 'queued' ? 'queued — goes when this reply finishes' + waitedNote(Date.now() - (p2.at || Date.now())) + sn2 + (p2.held ? '' : heldNote(p2.at))
               : 'sending…';
    html += `<div class="msg user pending${sn2 || failed ? ' act' : ''}${failed ? ' failed' : ''}">${body}<span class="tick">${tick}</span></div>`;
  }
  keepMedia(log, () => { log.innerHTML = html || '<div class="empty">No messages yet.</div>'; });
  if (tts.el) { ttsRelink(); ttsWake(); }
  if (openQuotes.size) log.querySelectorAll('.quote').forEach(q => { if (openQuotes.has(q.dataset.qk)) q.classList.add('open'); });
  log.querySelectorAll('.obx-now').forEach(b => { b.onclick = (ev) => { ev.stopPropagation(); obRetryNow(b.dataset.cmid); }; });
  log.querySelectorAll('.obx-edit').forEach(b => { b.onclick = (ev) => { ev.stopPropagation(); obEdit(b.dataset.cmid); }; });
  log.querySelectorAll('.obx-drop').forEach(b => { b.onclick = (ev) => { ev.stopPropagation(); obDiscard(b.dataset.cmid); }; });
  log.querySelectorAll('.ob-retry').forEach(b => {
    b.onclick = async (ev) => {
      ev.stopPropagation();
      const e = (state.outbox || []).find(x => x.id === b.dataset.ob);
      if (!e) return;
      b.disabled = true;
      if (await alreadyLanded(e.id)) {
        toast('Already delivered — not sent again');
        api('/api/outbox/drop?id=' + encodeURIComponent(e.id)).catch(() => {});
        state.outbox = (state.outbox || []).filter(x => x.id !== e.id);
        renderLog(state.messages, false);
        return;
      }
      api('/api/outbox/drop?id=' + encodeURIComponent(e.id)).catch(() => {});
      state.outbox = (state.outbox || []).filter(x => x.id !== e.id);
      send({ id: e.session, text: e.text });
    };
  });
  log.querySelectorAll('.ob-forget').forEach(b => {
    b.onclick = async (ev) => {
      ev.stopPropagation();
      await api('/api/outbox/drop?id=' + encodeURIComponent(b.dataset.ob)).catch(() => {});
      state.outbox = (state.outbox || []).filter(x => x.id !== b.dataset.ob);
      renderLog(state.messages, false);
    };
  });
  const heldAction = (b, path, label) => async (ev) => {
    ev.stopPropagation();
    // Edit takes it out of the PC's queue and puts it back in the box, attachments included.
    const was = label === 'Edit' && ((state.outbox || []).find(x => x.id === b.dataset.ob) || (state.pending && state.pending.outboxId === b.dataset.ob && state.pending));
    const outboxId = b.dataset.ob;
    const sid = state.open;
    b.disabled = true;
    try {
      const d = await api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ id: sid, outboxId, pid: b.dataset.pid }) });
      if (d && d.jobId) uiJobs.set(d.jobId, {
        label,
        done: (r) => r.cancelled ? (label === 'Edit' ? 'Out of the queue — change it and send again' : 'Taken back — it will not be sent')
                   : label === 'Send now' ? 'Sent now — Claude reads it at its next step'
                   : label + ' done',
        after: (r) => {
          const got = r && r.text !== undefined && r.text !== null ? { text: r.text, atts: r.atts } : was;
          if (label === 'Edit' && got && state.open === sid) requeueForEdit(got);
          if (label === 'Cancel' || label === 'Edit') {
            state.outbox = (state.outbox || []).filter(x => x.id !== outboxId);
            if (state.pending && state.pending.outboxId === outboxId) state.pending = null;
          } else if (state.pending && state.pending.outboxId === outboxId) state.pending.status = 'sent';
          renderLog(state.messages, false);
          checkOutbox();
          setTimeout(() => reloadOpenChat(true), 1500);
        },
        onFail: (r) => {
          if (r.alreadySent) {
            toast(r.note || 'Already sent — it was delivered when the turn ended. Nothing was sent twice.');
            state.outbox = (state.outbox || []).filter(x => x.id !== outboxId);
            if (state.pending && state.pending.outboxId === outboxId) state.pending = null;
            renderLog(state.messages, false);
            reloadOpenChat(true); checkOutbox();
            return true;
          }
          toast(r.note || r.error || (label + ' failed'), true); b.disabled = false; return true;
        },
        revert: () => { b.disabled = false; },
      });
      else { toast((d && (d.message || d.error)) || (label + ' refused'), true); b.disabled = false; }
    } catch (e) { toast(label + ' failed: ' + e.message, true); b.disabled = false; }
  };
  log.querySelectorAll('.ob-sendnow').forEach(b => { b.onclick = heldAction(b, '/api/queued/send-now', 'Send now'); });
  log.querySelectorAll('.ob-cancel').forEach(b => { b.onclick = heldAction(b, '/api/queued/cancel', 'Cancel'); });
  log.querySelectorAll('.ob-editq').forEach(b => { b.onclick = heldAction(b, '/api/queued/cancel', 'Edit'); });
  if (state.hasMore && typeof topSentinel !== 'undefined') log.insertBefore(topSentinel, log.firstChild);

  const clamped = log.querySelectorAll('[data-ck]');
  const replies = log.querySelectorAll('.msg.assistant [data-ck]');
  const newest = replies.length ? replies[replies.length - 1] : null;
  if (newest && !state.closedClamps.has(newest.dataset.ck)) {
    state.expanded.add(newest.dataset.ck);
  }

  for (const el of clamped) {
    if (!state.expanded.has(el.dataset.ck)) continue;
    el.classList.remove('clamp');
    const b = el.nextElementSibling;
    if (b && b.classList.contains('more')) b.textContent = 'Show less';
  }

  if (htmlCache.size > 400) htmlCache.clear();
  if (stick) { logAtBottom = true; logNew = 0; setScrollTop(log, log.scrollHeight); }
  else if (restoreAnchor(log, anchor)) { if (back) logAtBottom = nearBottom(log); }
  else if (back) { logAtBottom = true; setScrollTop(log, log.scrollHeight); }
  else setScrollTop(log, keepTop);
  heldAnchor = logAtBottom ? null : (anchor || readingAnchor(log));
  if (typeof observeLog === 'function') observeLog();
  findRemark();
  renderJump();
}

$('log').addEventListener('scroll', () => {
  const log = $('log'), top = log.scrollTop, up = top < prevLogTop - 1;
  prevLogTop = top;
  if (top === lastProgTop) return;
  if (fingerDown) handAt = Date.now();
  const was = logAtBottom;
  logAtBottom = up && byHand() ? false : nearBottom(log);
  if (logAtBottom) logNew = 0;
  if (was !== logAtBottom || logAtBottom) renderJump();
}, { passive: true });
if ($('jump')) $('jump').addEventListener('click', jumpToBottom);
$('log').addEventListener('touchstart', () => { fingerDown = true; handAt = Date.now(); }, { passive: true, capture: true });
$('log').addEventListener('touchmove', () => { handAt = Date.now(); }, { passive: true, capture: true });
for (const t of ['touchend', 'touchcancel']) $('log').addEventListener(t, (e) => { if (!e.touches || !e.touches.length) { fingerDown = false; handAt = Date.now(); } }, { passive: true, capture: true });
$('log').addEventListener('wheel', () => { handAt = Date.now(); }, { passive: true });
document.addEventListener('keydown', (e) => { if (/^(PageUp|PageDown|ArrowUp|ArrowDown|Home|End)$/.test(e.key)) handAt = Date.now(); });

/* Hold the view still (g780). renderLog places the view once, but the page keeps changing size AFTER
   it: a code block or image lays out, the composer or a bar above the log grows or goes, a clamp or a
   step list settles. At the bottom that left the newest text below the edge (it "scrolled me up");
   higher up it slid what he was reading. A ResizeObserver on the log box and every row answers each
   such change: at the bottom, stay at the bottom; otherwise put the row he was reading back where it
   was. His own tap (Show more, a Working row, the speaker) is the exception: the thing he tapped
   stays where his finger was, and nothing jumps to the end. */
let heldAnchor = null, userTapAt = 0, anchorRaf = 0;
function noteAnchor() {
  if (anchorRaf) return;
  anchorRaf = requestAnimationFrame(() => { anchorRaf = 0; heldAnchor = logAtBottom ? null : readingAnchor($('log')); });
}
function holdView() {
  const log = $('log');
  if (Date.now() - userTapAt < 700) {
    if (heldAnchor) restoreAnchor(log, heldAnchor, true);
    logAtBottom = nearBottom(log);
  } else if (logAtBottom) {
    if (!fingerOn() && log.scrollHeight - log.clientHeight - log.scrollTop > 1) setScrollTop(log, log.scrollHeight);
  } else if (heldAnchor) {
    restoreAnchor(log, heldAnchor, true);
    heldAnchor = readingAnchor(log);   // re-based: the next change is measured from where he now is
  }
  renderJump();
}
const logRO = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(holdView);
function observeLog() {
  if (!logRO) return;
  const log = $('log');
  logRO.disconnect();
  logRO.observe(log);
  for (const el of log.children) logRO.observe(el);
}
$('log').addEventListener('scroll', noteAnchor, { passive: true });
$('log').addEventListener('loadedmetadata', learnMedia, true);
$('log').addEventListener('load', learnMedia, true);
$('log').addEventListener('pointerdown', (e) => {
  if (!e.target.closest('summary, .more, .speak, details, button, .quote')) return;
  userTapAt = Date.now();
  heldAnchor = readingAnchor($('log'));      // taken NOW, before the tap changes anything
}, { capture: true, passive: true });

$('log').addEventListener('click', (e) => {
  const more = e.target.closest('.more');
  if (more) {
    e.stopPropagation();
    const body = more.previousElementSibling;
    const stillClamped = body.classList.toggle('clamp');
    if (stillClamped) { state.expanded.delete(body.dataset.ck); state.closedClamps.add(body.dataset.ck); }
    else { state.expanded.add(body.dataset.ck); state.closedClamps.delete(body.dataset.ck); }
    more.textContent = stillClamped ? 'Show more' : 'Show less';
    return;
  }
  const sum = e.target.closest('details.work > summary');
  if (sum) {
    const d = sum.parentElement;
    if (d.open) { state.openGroups.delete(d.dataset.key); }
    else { state.openGroups.add(d.dataset.key); }
  }
});

function drawer(open) {
  if (open && !navQuiet && !$('drawer').classList.contains('open')) navRecord();
  $('drawer').classList.toggle('open', open);
  $('scrim').classList.toggle('hidden', !open);
}

const navStack = [];
let navQuiet = false;
let navTouched = 0;          // every navigation, the user's or a restore's: boot yields to any of them
let navSkip = 0;
let exitArmed = 0;

function visibleSheetId() {
  const open = document.querySelectorAll('.sheet:not(.hidden)');
  return open.length ? (open[open.length - 1].id || null) : null;
}
function navSnapshot() {
  return { chat: state.open || null, sheet: visibleSheetId(),
           drawer: $('drawer').classList.contains('open') };
}
const navSame = (a, b) => a && b && a.chat === b.chat && a.sheet === b.sheet && a.drawer === b.drawer;

function navRecord() {
  navTouched++;
  if (navQuiet) return;
  const snap = navSnapshot();
  if (navSame(navStack[navStack.length - 1], snap)) return;
  navStack.push(snap);
  try { history.pushState({ ago: navStack.length }, ''); } catch {}
}

function navBack() {
  if (navStack.length) { try { history.back(); return; } catch {} }
  const sid = visibleSheetId();
  if (sid) return hideSheet($(sid));
  if ($('drawer').classList.contains('open')) drawer(false);
}

async function navRestore(snap) {
  navQuiet = true;
  try {
    const cur = visibleSheetId();
    if (cur && cur !== snap.sheet) hideSheet($(cur));
    if (snap.sheet && snap.sheet !== cur && $(snap.sheet)) showSheet($(snap.sheet));
    if (snap.chat && snap.chat !== state.open) await openChat(snap.chat);
    drawer(!!snap.drawer);
  } catch { }
  finally { navQuiet = false; }
}

window.navBack = navBack;
window.navOpenFrom = (id) => { navRecord(); navQuiet = true; const p = openChat(id); navQuiet = false; return p; };
window.navRecord = navRecord;

window.addEventListener('popstate', () => {
  if (navSkip > 0) { navSkip--; return; }
  const snap = navStack.pop();
  if (snap) { navRestore(snap); return; }
  if (Date.now() - exitArmed < 2500) { navSkip++; try { history.back(); } catch {} return; }
  exitArmed = Date.now();
  toast('Press back again to exit');
  try { history.pushState({ ago: 0 }, ''); } catch {}
});

function renderFolders() {
  const wrap = $('folders');
  wrap.innerHTML = '';
  const mk = (label, n, key) => {
    const b = document.createElement('button');
    b.className = 'chip' + (state.folder === key ? ' on' : '');
    b.innerHTML = esc(label) + (n != null ? ` <span class="n">${n}</span>` : '');
    b.onclick = () => { state.folder = key; renderFolders(); loadSessions(); };
    wrap.appendChild(b);
  };
  mk('All', state.boot ? state.boot.counts.active : null, null);
  for (const f of (state.boot ? state.boot.folders : [])) mk(f.name || '(root)', f.count, f.cwd);
}

function sortSessions(list) {
  const rank = (s) => (s.running ? 0 : s.awaiting ? 1 : 2);
  const arr = list.slice();
  if (state.sort === 'fav') return arr.filter(s => state.favs.has(s.id)).sort((a, b) => b.at - a.at);
  if (state.sort === 'recent') return arr.sort((a, b) => b.at - a.at);
  // Starred sessions on top (Ashwar 29-Oct: "As conductor is a starred session, it should be on the top"); within the
  // starred and within the rest, working (blue) above waiting (yellow) above idle, newest first.
  return arr.sort((a, b) => {
    const f = (state.favs.has(b.id) ? 1 : 0) - (state.favs.has(a.id) ? 1 : 0);
    if (f) return f;
    return rank(a) - rank(b) || b.at - a.at;
  });
}

function toggleFav(id) {
  if (state.favs.has(id)) state.favs.delete(id); else state.favs.add(id);
  localStorage.setItem('baton.favs', JSON.stringify([...state.favs]));
  renderSessions(state.rawSessions || []);
}

// g1875: sessions another user (Sagar) started carry `othersOnly`; ones he only touched carry `by`. On the
// owner's phone the "Others" chip cycles show -> fold (his sessions in one collapsed group at the end) -> hide.
// Ashwar 14-Oct: "we can also have the ability to hide API session" -> the "API" chip does the same for API
// sessions (claude-api service; `api` from the server), and starts HIDDEN. Each group folds on its own.
const FOLDS = [
  { key: 'api', store: 'baton.apiSessions', def: 'hide', is: s => !!s.api, chip: 'API',
    title: 'Sessions the claude-api service runs for apps: show them, fold them into one group, or hide them. They never notify.',
    head: () => 'API sessions' },
  { key: 'others', store: 'baton.others', def: 'show', is: s => !!s.othersOnly && !s.api, chip: 'Others',
    title: "Sessions other users (Sagar) started: show them, fold them into one group, or hide them. Shared sessions always stay, with a name tag.",
    head: rows => ([...new Set(rows.flatMap(s => (s.by || []).filter(b => b.started).map(b => b.name)))].join(', ') || 'Other users') + "'s sessions" },
];
const OTHERS_KEY = 'baton.others';
function foldMode(f) { try { return localStorage.getItem(f.store) || f.def; } catch { return f.def; } }
function othersMode() { return foldMode(FOLDS[1]); }
/** Pure: one toggle applied to a list. -> { rows, folded } (folded = the rows held back in a group). */
function applyFold(list, mode, is) {
  if (mode === 'hide') return { rows: list.filter(s => !is(s)), folded: [] };
  if (mode === 'fold') return { rows: list.filter(s => !is(s)), folded: list.filter(is) };
  return { rows: list, folded: [] };
}
function applyOthers(list, mode) { return applyFold(list, mode, s => !!s.othersOnly); }
state.foldOpen = state.foldOpen || {};
function renderSessions(list, opts = {}) {
  setTimeout(() => prefetchChats(sortSessions(state.rawSessions || state.sessions || [])), 1500);
  state.rawSessions = list;
  const sorted = opts.noSort ? list : sortSessions(list);
  let mainRows = sorted;
  const groups = [];
  for (const f of FOLDS) {
    const r = applyFold(mainRows, foldMode(f), f.is);
    mainRows = r.rows;
    if (r.folded.length) groups.push({ f, rows: r.folded });
  }
  const shown = mainRows.concat(...groups.filter(g => state.foldOpen[g.f.key]).map(g => g.rows));
  state.sessions = shown;
  const ul = $('sessions');
  ul.innerHTML = '';
  const firstOf = new Map(groups.filter(g => state.foldOpen[g.f.key]).map(g => [g.rows[0], g]));
  for (const s of shown) {
    if (firstOf.has(s)) ul.appendChild(foldHeader(firstOf.get(s)));
    const li = document.createElement('li');
    li.className = 'row' + (s.id === state.open ? ' current' : '');
    // 08-Nov (Ashwar): idle, but a background job it started is still running: half a blue dot, "partly working".
    const cls = s.running ? (s.stalled ? 'running stalled' : 'running') : s.awaiting ? 'awaiting' : s.bgJobs ? 'partial' : 'idle';
    const meta = [];
    const tag = s.folder || s.group;
    if (tag) meta.push(`<span class="tag">${esc(tag)}</span>`);
    if (s.master && s.master.fleet) meta.push(`<span class="tag tag-master" data-master="${esc(s.id)}" title="Show this master's sessions and goals">master · ${s.master.fleet}</span>`);
    if (s.by && s.by.length) meta.push(`<span class="tag tag-by">${esc(s.by.map(b => b.name).join(', '))}</span>`);
    meta.push(`<span data-at="${Number(s.at) || 0}">${ago(s.at)}</span>`);
    if (s.model) meta.push(`<span>${esc(shortModel(s.model))}</span>`);
    if (s.awaiting) meta.push('<span style="color:var(--wait)">needs you</span>');
    if (!s.running && !s.awaiting && s.bgJobs) meta.push(`<span style="color:var(--run)" title="${esc(s.bgWhat || '')}">${s.bgJobs > 1 ? s.bgJobs + ' background jobs' : 'background job'} running</span>`);
    if (s.stalled) meta.push(`<span class="muted">running · quiet ${Math.round(s.quietFor / 60000)}m</span>`);
    li.innerHTML =
      `<span class="dot ${cls}"></span>` +
      `<div class="row-main">` +
        `<div class="row-title">${esc(s.title)}</div>` +
        `<div class="row-meta">${meta.join('')}</div>` +
        (s.snippet ? `<div class="snip">${s.role ? `<b>${s.role === 'user' ? 'You' : 'Reply'}:</b> ` : ''}${markSnip(s.snippet, state.deepQ)}` +
          `${s.matches > 1 ? ` <span class="muted">· ${s.matches} matches</span>` : ''}</div>` : '') +
      `</div>` +
      `<button class="star${state.favs.has(s.id) ? ' on' : ''}" data-fav="${esc(s.id)}" ` +
      `aria-label="${state.favs.has(s.id) ? 'Unstar' : 'Star'}">${state.favs.has(s.id) ? '★' : '☆'}</button>`;
    li.onclick = (e) => {
      const mt = e.target.closest('.tag-master');
      if (mt) { e.stopPropagation(); openMasterView(mt.dataset.master, s.title); return; }
      const st = e.target.closest('.star');
      if (st) { e.stopPropagation(); toggleFav(st.dataset.fav); return; }
      // A search hit opens ON its message (29-Sep), not at the bottom of the session.
      const p = openChat(s.id); drawer(false);
      if (s.byte != null && s.ts) Promise.resolve(p).then(() => landAtHit({ byte: s.byte, ts: s.ts, snippet: s.snippet }, state.deepQ));
    };
    ul.appendChild(li);
  }
  for (const g of groups) if (!state.foldOpen[g.f.key]) ul.appendChild(foldHeader(g));
  $('list-empty').classList.toggle('hidden', shown.length > 0 || groups.length > 0);
}
function foldHeader(g) {
  const li = document.createElement('li');
  li.className = 'row others-fold';
  const open = !!state.foldOpen[g.f.key];
  li.innerHTML = `<div class="row-main"><div class="row-title">${open ? '▾' : '▸'} ${esc(g.f.head(g.rows))} <span class="muted">${g.rows.length}</span></div></div>`;
  li.onclick = () => { state.foldOpen[g.f.key] = !open; renderSessions(state.rawSessions || []); };
  return li;
}

function renderSortChips() {
  const wrap = $('sortbar');
  wrap.innerHTML = '';
  for (const [key, label] of [['active', 'Active first'], ['recent', 'Recent'], ['fav', '★ Starred']]) {
    const b = document.createElement('button');
    b.className = 'chip' + (state.sort === key ? ' on' : '');
    b.textContent = label;
    b.onclick = () => {
      state.sort = key; localStorage.setItem('baton.sort', key);
      renderSortChips(); renderSessions(state.rawSessions || []);
    };
    wrap.appendChild(b);
  }
  // g1875 / API sessions: one chip per fold, shown only when the list has such sessions. "Others" only on a
  // phone that sees everything (a sub-user's list never holds another user's sessions).
  let mine = ''; try { mine = localStorage.getItem('baton.principal') || ''; } catch {}
  const NEXT = { show: 'fold', fold: 'hide', hide: 'show' };
  const WORD = { show: 'shown', fold: 'folded', hide: 'hidden' };
  for (const f of FOLDS) {
    if (f.key === 'others' && mine) continue;
    if (!(state.rawSessions || []).some(f.is)) continue;
    const m = foldMode(f);
    const b = document.createElement('button');
    b.className = 'chip' + (m !== 'show' ? ' on' : '');
    b.textContent = f.chip + ': ' + WORD[m];
    b.title = f.title;
    b.onclick = () => {
      try { localStorage.setItem(f.store, NEXT[m]); } catch {}
      state.foldOpen[f.key] = false;
      renderSortChips(); renderSessions(state.rawSessions || []);
    };
    wrap.appendChild(b);
  }
}

// Session switch (g1011): the last view of each recently opened or prefetched session is kept in memory,
// so opening it paints at once from that and the fresh copy replaces it a moment later.
const chatCache = new Map();
function cacheChat(id, d) {
  chatCache.delete(id); chatCache.set(id, { at: Date.now(), d });
  while (chatCache.size > 12) chatCache.delete(chatCache.keys().next().value);
}
let prefetchAt = 0;
async function prefetchChats(list) {
  if (Date.now() - prefetchAt < 120000 || document.hidden) return;
  prefetchAt = Date.now();
  const top = (list || []).filter(s => s.id !== state.open).slice(0, 4);
  for (const s of top) {
    const c = chatCache.get(s.id);
    if (c && Date.now() - c.at < 60000) continue;
    try { cacheChat(s.id, await api('/api/session/' + encodeURIComponent(s.id) + '?limit=60', { timeoutMs: 12000 })); } catch {}
  }
}

/* A master's own view (09-Nov, Agent Teams hybrid): the list narrows to the master and its fleet, and a bar
   above it shows that fleet's open goals from the register. Tap the bar's x to go back to everything. */
async function openMasterView(id, title) {
  state.master = { id, title };
  await loadSessions();
  paintMasterBar();
}
async function paintMasterBar() {
  const bar = $('masterbar');
  if (!bar) return;
  if (!state.master) { bar.hidden = true; bar.innerHTML = ''; return; }
  bar.hidden = false;
  bar.innerHTML = `<div class="mb-head"><b>${esc(state.master.title || 'Master')}</b> — its sessions and goals ` +
    `<button class="mb-x" aria-label="Show all sessions">&times;</button></div><div class="mb-goals muted">Loading goals…</div>`;
  bar.querySelector('.mb-x').onclick = () => { state.master = null; paintMasterBar(); loadSessions(); };
  try {
    const d = await api('/api/goals?master=' + encodeURIComponent(state.master.id));
    const open = (d.goals || []).filter(g => g.status === 'open');
    const el = bar.querySelector('.mb-goals');
    if (!el) return;
    el.classList.toggle('muted', !open.length);
    el.innerHTML = open.length
      ? open.slice(0, 12).map(g => `<div class="mb-goal"><span class="tag">${esc(g.id)}</span> ${esc(g.title)}` +
          `${g.condition ? ` <span class="muted">· ${esc(g.condition)}</span>` : ''}${g.ownerTitle ? ` <span class="muted">· ${esc(g.ownerTitle)}</span>` : ''}</div>`).join('')
      : 'No open goals for this fleet.';
  } catch (e) {
    const el = bar.querySelector('.mb-goals');
    if (el) el.textContent = e && e.code === 'OWNER_ONLY' ? 'Goals are visible to the owner only.' : 'Could not load goals.';
  }
}

async function loadSessions() {
  const p = new URLSearchParams();
  if (state.folder) p.set('folder', state.folder);
  if (state.q) p.set('q', state.q);
  if (state.master) p.set('master', state.master.id);
  p.set('limit', '80');
  if (state.favs.size) p.set('keep', [...state.favs].slice(0, 100).join(','));
  try {
    const d = await api('/api/sessions?' + p);
    renderSessions(d.sessions);
    if (d.sessions.some(s => s.by || s.api)) renderSortChips();
    noteConnOk();
    noteLinkState(d);
    if (state.boot && d.build) {
      const moved = state.boot.build !== d.build;
      state.boot.build = d.build; state.boot.buildAgeMs = d.buildAgeMs;
      if (d.version) state.boot.version = d.version;
      if (moved || typeof d.buildAgeMs === 'number') paintBuildLine();
    }
  } catch (e) { if (e && e.conn) noteConnFail(e); else if (e.message !== 'signin-required') toast('Could not load the list: ' + e.message, true); }
}

// With no session open, the header dot beside "Relaymote" says whether Relaymote is connected (g454): green when
// the live stream from the PC is up and Claude Desktop answers, red when Desktop's link is down, grey
// while connecting or unreachable. It was the session-state dot with no session, so it stayed grey.
// Inside a session it is that session's state (renderHeader), as before.
function connState() {
  const streamUp = !!(state.es && state.es.readyState === 1 && Date.now() - (state.esLastEvent || 0) < 50000);
  if (!streamUp) return 'off';
  return state.boot && state.boot.cdp === false ? 'down' : 'ok';
}
function paintConnDot() {
  if (state.open) return;
  const c = connState();
  const el = $('chat-state');
  el.className = 'dot ' + (c === 'ok' ? 'linked' : c === 'down' ? 'err' : '');
  el.parentElement.title = c === 'ok' ? 'Connected to your PC' : c === 'down' ? 'Connected, but Claude Desktop is not answering' : 'Connecting…';
}

function noteLinkState(d) {
  if (!d || typeof d.cdp !== 'boolean' || !state.boot) return;
  const was = state.boot.cdp;
  state.boot.cdp = d.cdp;
  if (d.desktop) state.boot.desktop = d.desktop;
  renderDeskState();
  if (window.relaymoteDeskState) window.relaymoteDeskState(d.cdp, d.desktop);
  paintConnDot();
  state.snapshotAt = d.snapshotAt || null;
  renderBlocker(d.blocker);
  renderStats();
  if (was === false && d.cdp === true) {
    toast('Desktop link is back — refreshing');
    if (state.open) reloadOpenChat(true);
    checkOutbox();
  }
}

// g1587 + g1588: ONE banner that names what is wrong, in his words, and what to do. The phone's own
// view (offline / PC unreachable) comes first, because then the PC's state is unknown; otherwise the
// PC's named Claude Desktop state (lib/desktop-state.js). Messages waiting on the phone are counted.
state.connIssue = null;
function noteConnFail(e) {
  const was = state.connIssue;
  const long = pcLongDown(e.kind);
  const issue = state.connIssue = { kind: e.kind, text: long ? PC_RESTARTED : e.why || e.message, long, at: Date.now(), pcLine: (was && was.pcLine) || '' };
  renderDeskState(); paintConnDot();
  pcStatusLine(e.kind).then(line => { if (state.connIssue === issue) { issue.pcLine = line; renderDeskState(); } });
}
function noteConnOk() { pcUpAgain(); if (state.connIssue) { state.connIssue = null; renderDeskState(); } }
function renderDeskState() {
  const el = $('deskstate');
  if (!el) return;
  const c = state.connIssue;
  const d = !c && state.boot && state.boot.desktop && state.boot.desktop.state !== 'ok' ? state.boot.desktop : null;
  const n = obItems.length;
  // While the phone cannot reach the PC, the PC's last-known state is stale: hide that banner (settings-ui).
  document.body.classList.toggle('pc-unreachable', !!c);
  const coming = !c && d && /^(restarting|starting|link-off|slow)$/.test(d.state);
  if (coming && !state.deskPoll) state.deskPoll = setInterval(() => { if (!document.hidden) loadSessions(); }, 8000);
  if (!coming && state.deskPoll) { clearInterval(state.deskPoll); state.deskPoll = null; }
  if (!c && !d) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  el.classList.remove('hidden');
  el.dataset.state = c ? 'phone-' + c.kind : d.state;
  el.innerHTML = '<div class="bk-head">' + esc(c ? (c.long && 'Relaymote is not running on the PC') || CONN_TITLE[c.kind] || 'Your PC can\'t be reached' : d.title) + '</div>' +
    '<div class="bk-text">' + esc(c ? c.pcLine || c.text : d.text + (d.detail ? ' (' + d.detail + ')' : '')) + '</div>' +
    (n ? '<div class="bk-text bk-wait">' + n + ' message' + (n > 1 ? 's' : '') + ' waiting on this phone — they go by themselves, in order.</div>' : '');
}
window.addEventListener('offline', () => noteConnFail(connErr('offline')));
window.addEventListener('online', () => { noteConnOk(); obFlush(); loadSessions(); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') obFlush(); });

function renderBlocker(b) {
  const el = $('blocker');
  if (!el) return;
  const key = b && b.text ? b.text.slice(0, 80) : '';
  if (!key || state.blockerDismissed === key) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  const btns = (b.buttons || []).filter(t => /[A-Za-z0-9]/.test(t));
  el.classList.remove('hidden');
  // g1712: the dialog's own buttons, pressed on the PC by his tap — never answered without it.
  el.innerHTML = '<div class="bk-head">A box on the PC is blocking sends — answer it here</div>'
    + '<div class="bk-text">' + esc(b.text.slice(0, 300)) + '</div>'
    + (btns.length ? '<div class="permacts">' + btns.map((t, i) =>
        `<button class="permbtn dlgbtn" data-i="${i}">${esc(t)}</button>`).join('') + '</div>' : '')
    // Esc on the PC: closes it without choosing any of its buttons.
    + '<div class="permacts"><button class="permbtn dlgbtn" data-i="-1">Dismiss</button></div>'
    + '<div class="bk-acts"><button class="linkish" id="bk-hide">Hide on this phone</button></div>';
  const h = $('bk-hide');
  if (h) h.onclick = () => { state.blockerDismissed = key; el.classList.add('hidden'); el.innerHTML = ''; };
  el.querySelectorAll('.dlgbtn').forEach(btn => {
    btn.onclick = async () => {
      const i = Number(btn.dataset.i), label = i === -1 ? 'Dismiss' : btns[i];
      el.querySelectorAll('.dlgbtn').forEach(x => { x.disabled = true; });
      btn.textContent = 'pressing on the PC…';
      const revert = () => renderBlocker(b);
      try {
        const d = await api('/api/dialog/press', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key, label, index: i }),
        });
        if (d && d.jobId) uiJobs.set(d.jobId, {
          label: '"' + label + '"',
          done: r => r.closed ? '"' + label + '" pressed — the box closed on the PC' : '"' + label + '" pressed',
          after: () => { state.blockerDismissed = key; el.classList.add('hidden'); el.innerHTML = ''; setTimeout(() => loadSessions(), 3000); },
          revert,
        });
        else revert();
      } catch (e) { toast('Failed: ' + e.message, true); revert(); }
    };
  });
}

function renderStats() {
  const c = state.boot && state.boot.counts;
  if (!c) return;
  $('stats').innerHTML =
    `<span class="muted">${c.active} active</span>` +
    (c.running ? `<span style="color:var(--run)">${c.running} running</span>` : '') +
    (c.awaiting ? `<span style="color:var(--wait)">${c.awaiting} waiting</span>` : '') +
    (state.boot.cdp ? '' : '<span style="color:var(--err)">desktop link down</span>') +
    (!state.boot.cdp && state.snapshotAt
      ? `<span class="muted">status frozen ${ageText(state.snapshotAt) || ''}</span>` : '');
}

function renderSuggestion(meta) {
  const el = $('suggestion');
  state._suggLive = isLive();
  // Like the desktop: a suggestion is offered only when the session is idle and its turn has ended
  // (29-Sep: the button and its text showed while the session was still working).
  if (state.question || state._suggLive) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  const s = state.liveSuggestion || (meta && meta.suggestion);
  el.classList.remove('hidden');
  el.innerHTML = s
    ? `<button class="sugg"><span>Suggested</span>${esc(s)}</button>` +
      '<button class="sugg-again" title="Read it again" aria-label="Read the suggestion again">↻</button>'
    : '<button class="sugg fetch"><span>Suggested</span>tap to read the current one</button>';

  const fetchLive = async (btn, busyText) => {
    const before = btn.innerHTML;
    btn.disabled = true;
    if (busyText) btn.textContent = busyText;
    try { await api('/api/suggestion?id=' + encodeURIComponent(state.open) + '&fresh=1'); }
    catch (err) {
      toast('Could not read it: ' + err.message, true);
      btn.disabled = false; btn.innerHTML = before;
    }
  };

  el.querySelector('.sugg').onclick = (e) => {
    if (!s) return fetchLive(e.currentTarget, 'reading the desktop…');
    const cur = $('input').value;
    if (cur.trim() && cur.trim() !== String(s).trim()) {
      saveDraft(state.open, cur);
      return toast('Your message is still in the box — clear it first to use the suggestion.', true);
    }
    $('input').value = s;
    saveDraft(state.open, s);
    autosize();
    $('input').focus();
    el.classList.add('hidden');
  };
  const again = el.querySelector('.sugg-again');
  if (again) again.onclick = (e) => fetchLive(e.currentTarget, '…');
}

// 09-Nov (Ashwar: "the half blue dot is only in the session list but not inside"): the header uses the list's rule.
function headDotClass(meta, waiting) {
  if (waiting) return 'awaiting';
  if (/running/i.test(String(meta.dot || '')) || meta.running) return 'running';
  return meta.bgJobs ? 'partial' : '';
}

// The sheet's "running" = the Desktop's own task list (it can Stop them) plus every live run_in_background job the
// transcript shows that the Desktop list does not name (a background Bash render is often missing there). The count is
// never below either source, so the sheet cannot say 0 while the list's dot says a job is running.
function mergeRunning(fromTranscript, fromDesktop, uiCount) {
  const ui = (fromDesktop || []).map((t, i) => ({ ...t, index: t.index != null ? t.index : i }));
  const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();
  const names = ui.map(t => norm(t.label || t.description || t.name)).filter(Boolean);
  const extra = (fromTranscript || []).filter(j => {
    const d = norm(j.description || j.name);
    return !d || !names.some(n => n.includes(d) || d.includes(n));
  }).map(j => ({ ...j, fromTranscript: true }));
  const list = ui.concat(extra);
  return { list, count: Math.max(uiCount != null ? uiCount : 0, list.length) };
}

function renderHeader(meta) {
  const wasWaiting = state.meta && /awaiting/i.test(String(state.meta.dot || ''));
  state.meta = meta;
  const nowWaiting = /awaiting/i.test(String((meta || {}).dot || ''));
  if (nowWaiting && !wasWaiting) checkPermission(meta);
  if (!nowWaiting) renderPermission(null);
  renderSuggestion(meta);
  $('chat-title').textContent = meta.title;
  $('chat-state').className = 'dot ' + headDotClass(meta, nowWaiting);
  const bits = [];
  if (meta.dot) bits.push(meta.dot);
  if (meta.model) bits.push(shortModel(meta.model));
  if (meta.effort) bits.push(meta.effort);
  if (meta.folder) bits.push(meta.folder);
  $('chat-sub').textContent = bits.join(' · ');
}

// Where a cold open lands (g454, replacing "the Board first"). Closed and reopened within RESUME_MS:
// exactly where you were (that session, the Board, or the session list). Otherwise, or when that
// session is gone or archived: the session open on the PC right now (Claude Desktop's own selection,
// the `active` flag on the list), else the most recently active one, else the session list. The
// place is saved whenever the app is hidden or closed, and when a session opens. Anything you opened
// while the app loaded wins.
const RESUME_MS = 30 * 60000;
const PLACE_KEY = 'baton.lastPlace', LAST_CHAT_KEY = 'baton.lastChat';

/* Share into Relaymote (Android share sheet → manifest share_target → sw.js keeps the files → /?share=<id>).
   The files are attached in the session last open on this phone (else the one the first screen picks) and
   wait in the composer: he reviews them and taps send. Text or a link shared with them goes in the box. */
const SHARE_ID = (() => { try { return new URLSearchParams(location.search).get('share') || ''; } catch { return ''; } })();
function shareTarget(list) {
  const live = (list || []).filter(s => s && !s.archived);
  // 21-Oct (QuickDial lane, Sagar's Fold5): on a principal's phone the share goes to THEIR Conductor, not whatever
  // session was last open there. Ashwar's own phone keeps "the session I was last using" (14-Oct).
  const home = principalHome();
  if (home && live.some(s => s.id === home)) return { id: home, why: 'home' };
  let last = ''; try { last = localStorage.getItem(LAST_CHAT_KEY) || ''; } catch {}
  if (last && live.some(s => s.id === last)) return { id: last, why: 'last' };
  const f = pickFirstScreen(null, live, { board: false, home: principalHome() });
  return f && f.kind === 'chat' ? { id: f.id, why: f.why } : null;
}
async function receiveShare(id, list, { extra = false } = {}) {
  if (!extra) history.replaceState(history.state, '', location.pathname + location.hash);
  if (id === 'missed' || id === 'failed') {
    return toast(id === 'missed' ? 'The share arrived before Relaymote was ready on this phone — please share it again' : 'Could not read that share — please share it again', true);
  }
  let c, meta;
  try { c = await caches.open('relaymote-share-v1'); meta = await (await c.match('/__share/' + id + '/meta')).json(); }
  catch { return toast('That share is no longer here — please share it again', true); }
  const files = [];
  for (const f of meta.files || []) {
    const r = await c.match('/__share/' + id + '/' + f.i);
    if (r) files.push(new File([await r.blob()], f.name, { type: f.type }));
  }
  const t = shareTarget(list);
  if (!t) { toast('Open a session first, then share again', true); return; }
  await openChat(t.id);
  const words = [meta.title, meta.text, meta.url].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join('\n');
  if (words && !$('input').value.includes(words)) { $('input').value = ($('input').value ? $('input').value + '\n' : '') + words; autosize(); saveDraft(state.open, $('input').value); }
  const row = (state.sessions || []).find(s => s.id === t.id);
  toast((files.length ? files.length + ' file' + (files.length > 1 ? 's' : '') : 'Text') + ' attached to “' + ((row && row.title) || 'this session')
    + '” — check it, then tap send');
  // 21-Oct (QuickDial lane): the kept copy is deleted only once EVERY upload reached the PC. A failed or stalled
  // upload leaves it, so the next open attaches it again (leftoverShare) instead of losing the files.
  const ups = files.length ? await uploadFiles(files) : [];
  if (!ups.every(v => v === true)) { clientLog('share ' + id + ': ' + ups.filter(v => v !== true).length + ' of ' + files.length + ' upload(s) failed, kept for the next open'); return; }
  for (const f of meta.files || []) c.delete('/__share/' + id + '/' + f.i).catch(() => {});
  c.delete('/__share/' + id + '/meta').catch(() => {});
}
/** 21-Oct (Sagar's 4 WhatsApp photos): a share whose ?share=<id> page never booted (PC or phone net down) stayed in
 *  the cache while the next open from the launcher carried no id, so it was never attached. The newest share under a
 *  day old is taken on the next boot; older copies of the SAME files (he shared it again) are dropped. */
async function leftoverShare() {
  let c; try { c = await caches.open('relaymote-share-v1'); } catch { return ''; }
  const metas = [];
  for (const k of await c.keys()) {
    if (!/\/__share\/[^/]+\/meta$/.test(new URL(k.url).pathname)) continue;
    try { metas.push(await (await c.match(k)).json()); } catch {}
  }
  metas.sort((a, b) => (b.at || 0) - (a.at || 0));
  const fresh = metas.filter(m => Date.now() - (m.at || 0) < 24 * 3600e3);
  if (!fresh.length) return '';
  const sig = m => JSON.stringify([(m.files || []).map(f => [f.name, f.size]), m.text || '', m.url || '']);
  for (const m of metas.slice(1)) {
    if (sig(m) !== sig(fresh[0]) && Date.now() - (m.at || 0) < 24 * 3600e3) continue;
    for (const f of m.files || []) c.delete('/__share/' + m.id + '/' + f.i).catch(() => {});
    c.delete('/__share/' + m.id + '/meta').catch(() => {});
  }
  return fresh[0].id;
}
/** 16-Dec (Ashwar: shared 3-4 PDFs from WhatsApp, then more from CamScanner: "the previous documents got removed instead of
 *  appending"): each share reloads the app, which aborts the uploads of the one before it (a 40 MB PDF takes a while). Its
 *  files stay in the cache until EVERY upload has reached the PC, but only the newest share was ever taken again, so the
 *  earlier files vanished from the composer. Every kept share under a day old is now taken, oldest first, so the composer
 *  holds all of them. A file already attached or uploading (same name + size) is never added twice. */
async function pendingShareIds() {
  let c; try { c = await caches.open('relaymote-share-v1'); } catch { return []; }
  const metas = [];
  for (const k of await c.keys()) {
    if (!/\/__share\/[^/]+\/meta$/.test(new URL(k.url).pathname)) continue;
    try { metas.push(await (await c.match(k)).json()); } catch {}
  }
  return metas.filter(m => m && m.id && Date.now() - (m.at || 0) < 24 * 3600e3).sort((a, b) => (a.at || 0) - (b.at || 0)).map(m => m.id);
}
function currentPlace() {
  if (visibleSheetId() === 'view-board') return { kind: 'board' };
  if (state.open) return { kind: 'chat', id: state.open };
  return { kind: 'list' };
}
function savePlace() {
  const place = { ...currentPlace(), at: Date.now() };
  if (place.kind === 'chat') {
    try { place.atBottom = !!logAtBottom; if (!logAtBottom) place.anchor = readingAnchor($('log')); } catch {}
  }
  try { localStorage.setItem(PLACE_KEY, JSON.stringify(place)); } catch {}
}
// g1870: who holds THIS phone. Ashwar 13-Oct: Sagar uses the same account, "just that he gets one more
// conductor ... Maybe his board should also be dedicated." A ?as=sagar link (read here, before boot strips
// the query) or Settings › This phone sets it; the phone then opens on that principal's Conductor and the
// Board shows only their goals and asks. Not a security boundary: the key is the same.
const PRINCIPAL_KEY = 'baton.principal', PRINCIPAL_HOME = 'baton.principalHome';
function setPrincipal(key, home) {
  try {
    if (key) localStorage.setItem(PRINCIPAL_KEY, key); else localStorage.removeItem(PRINCIPAL_KEY);
    if (home) localStorage.setItem(PRINCIPAL_HOME, home); else localStorage.removeItem(PRINCIPAL_HOME);
  } catch {}
  try { if (window.Notification && Notification.permission === 'granted') subscribePush(true).catch(() => {}); } catch {}   // g1940: pushes follow the new holder
}
function principalHome() { try { return localStorage.getItem(PRINCIPAL_KEY) ? (localStorage.getItem(PRINCIPAL_HOME) || '') : ''; } catch { return ''; } }
try {
  const as0 = new URLSearchParams(location.search).get('as');
  if (as0 != null) setPrincipal(as0.trim().toLowerCase(), '');
} catch {}
/** Refresh this phone's principal from the server's list: its home session, or forget an unknown/default key. */
async function syncPrincipal() {
  let key = ''; try { key = localStorage.getItem(PRINCIPAL_KEY) || ''; } catch {}
  let r; try { r = await api('/api/principals'); } catch { return; }
  window.__relaymotePrincipals = (r && r.principals) || [];
  if (!key) return;
  const p = window.__relaymotePrincipals.find(x => x.key === key);
  if (!p || p.isDefault) setPrincipal('', '');
  else setPrincipal(p.key, p.conductor || '');
}
window.relaymoteSetPrincipal = (key) => {
  const p = (window.__relaymotePrincipals || []).find(x => x.key === key);
  setPrincipal(p && !p.isDefault ? p.key : '', p && !p.isDefault ? (p.conductor || '') : '');
  toast(p && !p.isDefault ? 'This phone is now ' + p.name + "'s: it opens on " + p.name + ' Conductor' : 'This phone shows everything');
};
/** The rule itself, pure: place = what savePlace() stored (or null), list = the session rows. */
function pickFirstScreen(place, list, { now = Date.now(), board = true, home = '' } = {}) {
  const live = (list || []).filter(s => s && !s.archived);
  if (place && typeof place.at === 'number' && now - place.at <= RESUME_MS) {
    if (place.kind === 'board' && board) return { kind: 'board', why: 'resume' };
    if (place.kind === 'list') return { kind: 'list', why: 'resume' };
    if (place.kind === 'chat' && live.some(s => s.id === place.id)) return { kind: 'chat', id: place.id, why: 'resume' };
  }
  // A phone that belongs to a principal with their own Conductor (Sagar) opens there, not on the PC's session.
  if (home && live.some(s => s.id === home)) return { kind: 'chat', id: home, why: 'principal' };
  const pc = live.find(s => s.active);
  if (pc) return { kind: 'chat', id: pc.id, why: 'pc' };
  const newest = live.slice().sort((a, b) => (b.at || 0) - (a.at || 0))[0];
  if (newest) return { kind: 'chat', id: newest.id, why: 'recent' };
  return { kind: 'list', why: 'empty' };
}
async function firstScreen(touched0 = navTouched) {
  const untouched = () => !state.open && !visibleSheetId() && !$('drawer').classList.contains('open') && navTouched === touched0;
  if (!untouched()) return 'user';
  let place = null;
  try { place = JSON.parse(localStorage.getItem(PLACE_KEY) || 'null'); } catch {}
  try { await syncPrincipal(); } catch {}
  // Asked again after the wait: a chat opened meanwhile (a tap, a notification link) was covered by the drawer.
  if (!untouched()) return 'user';
  const p = pickFirstScreen(place, state.rawSessions || state.sessions || [], { board: typeof window.openBoard === 'function', home: principalHome() });
  if (p.kind === 'board') window.openBoard();
  else if (p.kind === 'chat') {
    if (p.why === 'resume' && place && place.id === p.id && !place.atBottom && place.anchor) state.restorePlace = { id: p.id, anchor: place.anchor };
    openChat(p.id);
  }
  else drawer(true);
  return p.kind + ':' + p.why;
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') savePlace(); });
window.addEventListener('pagehide', savePlace);

async function openChat(id) {
  if (!navQuiet && id !== state.open) navRecord();
  if (state.openingId === id) return;
  state.openingId = id;
  try { return await openChatInner(id); } finally { if (state.openingId === id) state.openingId = null; }
}

async function openChatInner(id) {
  const sameSession = state.open === id;
  if (state.open && state.open !== id) saveDraft(state.open, $('input').value);
  // The one being left was live on the stream until now: its view is current as of this moment.
  if (state.open && state.open !== id && state.es && state.es.readyState === 1 && state.esWatch === state.open && (state.messages || []).length)
    cacheChat(state.open, { meta: state.meta, transcript: { messages: state.messages, startByte: state.oldestByte, hasMore: state.hasMore } });
  state.open = id;
  try { localStorage.setItem(PLACE_KEY, JSON.stringify({ kind: 'chat', id, at: Date.now() })); } catch {}
  try { localStorage.setItem(LAST_CHAT_KEY, id); } catch {}   // where a share from another app lands (no time limit)
  state.liveSuggestion = null;
  if (state.pending && state.pending.sid !== id) state.pending = null;
  // 22-Oct (Ashwar: "I shared to the relay mode this PDF later then it removed all the photos"): a share reloads the
  // app, and attachments lived only in memory. They are kept per session, like the draft, until sent or removed.
  if (!sameSession) state.attachments = loadAtts(id);
  renderAttachments();
  renderQuotes();
  state.openGroups.clear();
  htmlCache.clear(); replyIndex.clear(); lastSig = '';
  logAtBottom = true; logNew = 0; seenMsgIds = new Set(); seenReplyTs = ''; scrollToBottomNext = true;
  $('pick-hint') && $('pick-hint').remove();
  clearLog('<div class="empty">Loading…</div>');

  clearTimeout(state.markReadTimer);
  const row = (state.sessions || []).find(x => x.id === id);
  // Opening a session is seeing it: its dot goes at once, here and on the server (sessions.ackDot),
  // unless a question or permission prompt is really open -- that one still needs him. The check runs
  // once the session has loaded, which is when state.question / state.permission are known.
  if (row && (row.awaiting || row.unread || row.dot === 'unread')) {
    clearTimeout(state.seenTimer);
    state.seenTimer = setTimeout(() => {
      if (state.open !== id || state.question || state.permission) return;
      for (const L of [state.sessions, state.rawSessions]) for (const r of (L || [])) if (r.id === id) { r.awaiting = false; r.unread = false; r.dot = null; r.seen = true; }
      try { renderSessions(state.rawSessions || []); } catch {}
      api('/api/seen?id=' + encodeURIComponent(id)).catch(() => {});
    }, 1500);
  }
  if (row && (row.unread || row.dot === 'unread')) {
    state.markReadTimer = setTimeout(() => {
      if (state.open !== id) return;
      if (state.pending) return;
      api('/api/mark-read?id=' + encodeURIComponent(id)).catch(() => {});
    }, 6000);
  }

  setChipBadge(0);

  {
    const cur = $('input').value;
    const draft = loadDraft(id);
    if (sameSession && cur.trim() && cur.trim() !== draft.trim()) saveDraft(id, cur);
    else $('input').value = draft;
  }
  autosize();
  updateCommandList();

  // 25-Oct (Ashwar: "It was showing the old message and later on it got updated"): a cached view is painted only
  // while it is known current -- the stream kept it live until seconds ago. An older one is not shown at all;
  // the fresh page (now only the tail it needs, tens of KB) replaces "Loading…" directly.
  const cachedView = chatCache.get(id);
  const fresh = cachedView && Date.now() - cachedView.at < ((row && row.running) ? 3000 : 10000);
  if (fresh && cachedView.d && cachedView.d.transcript) {
    try {
      const c = cachedView.d;
      state.oldestByte = c.transcript.startByte; state.hasMore = !!c.transcript.hasMore;
      renderHeader(c.meta); renderLog(c.transcript.messages, true);
    } catch {}
  }
  try {
    let d, lastErr;
    for (let attempt = 0; attempt < 4; attempt++) {
      if (attempt) await new Promise(r => setTimeout(r, 1200 * attempt));
      if (state.open !== id) return;
      try { d = await api('/api/session/' + encodeURIComponent(id) + '?limit=60', { timeoutMs: 12000 }); lastErr = null; break; }
      catch (e) { lastErr = e; if (!isNetErr(e)) break; }
    }
    if (!d) throw lastErr || new Error('no response');
    cacheChat(id, d);
    if (d.transcript && d.transcript.chips) setChipBadge(d.transcript.chips.length);
    if (state.open !== id) return;
    if (fresh) { htmlCache.clear(); lastSig = ''; scrollToBottomNext = logAtBottom; }
    state.oldestByte = d.transcript.startByte;
    state.hasMore = !!d.transcript.hasMore;
    renderHeader(d.meta);
    state.qpicked = {};
    renderQuestion(d.transcript.pendingQuestion);
    renderLog(d.transcript.messages, true);
    if (!d.transcript.ok) toast(d.transcript.error || 'No transcript', true);
    connectStream(id);
    renderSessions(state.sessions);
  } catch (e) {
    toast('Open failed: ' + e.message, true);
    if (state.open === id) {
      clearLog('<div class="empty">Could not load this conversation (' + esc(e.message) + ').<br>' +
        '<button class="linkish" id="btn-retry-open">Tap to retry</button></div>');
      const b2 = $('btn-retry-open'); if (b2) b2.onclick = () => openChat(id);
    }
  }
}

async function reloadOpenChat(force, opts = {}) {
  const id = state.open;
  if (!id) return;
  if (state.openingId && !force) return;
  if (!force && (state.sending || state.loadingMore)) return;
  try {
    const d = await api('/api/session/' + encodeURIComponent(id) + '?limit=60', { timeoutMs: 12000 });
    if (state.open !== id) return;
    if (!d.transcript) return;
    renderHeader(d.meta);
    renderQuestion(d.transcript.pendingQuestion);
    if (d.transcript.chips) setChipBadge(d.transcript.chips.length);
    retireSpentDraft(d.transcript.messages);
    renderLog(applyTail(d.transcript.messages, d.transcript.startByte, d.transcript.hasMore), false);
    if ((!state.es || state.es.readyState === 2) && !state.esRetry && !document.hidden) connectStream(id);   // never jumps a pending backoff
  } catch (e) {
    if (!(state.messages || []).length && /Loading/.test($('log').textContent || '')) openChat(id);
    if (opts.throwOnError) throw e;
  }
}

let esFails = 0;
function scheduleReconnect() {
  clearTimeout(state.esRetry); state.esRetry = null;
  if (document.hidden) return;
  const wait = Math.min(60000, 2000 * 2 ** esFails) * (0.8 + Math.random() * 0.4);
  esFails++;
  state.esRetry = setTimeout(() => { state.esRetry = null; if (!document.hidden && !state.es) connectStream(state.esWatch || undefined); }, wait);
}

function connectStream(watch) {
  clearTimeout(state.esRetry); state.esRetry = null;
  if (state.es) { state.es.close(); state.es = null; }
  const es = new EventSource('/api/stream?client=' + encodeURIComponent(CLIENT_ID) +
                             (BUILD ? '&build=' + encodeURIComponent(BUILD) : '') + '&delta=1' +
                             (watch ? '&watch=' + encodeURIComponent(watch) : '') +
                             // g1940: EventSource sends no headers, so the stream is told who holds this phone here.
                             (() => { try { const who = localStorage.getItem('baton.principal'); return who ? '&as=' + encodeURIComponent(who) : ''; } catch { return ''; } })());
  state.es = es;
  state.esWatch = watch || null;
  state.esLastEvent = Date.now();
  es.onopen = () => { esFails = 0; state.esLastEvent = Date.now(); paintConnDot(); noteConnOk(); obWake(); };
  es.addEventListener('ping', () => { state.esLastEvent = Date.now(); paintConnDot(); });
  state.sseRows = null;   // a new stream starts with the full list
  es.addEventListener('sessions', ev => {
    state.esLastEvent = Date.now();
    const d = JSON.parse(ev.data);
    // 11-Nov: after the first full list the stream sends only the rows that changed, plus the order (was ~36 KB a push).
    if (d.delta) {
      if (!state.sseRows) { loadSessions(); return; }
      for (const r of d.rows || []) state.sseRows.set(r.id, r);
      d.sessions = (d.order || []).map(id => state.sseRows.get(id)).filter(Boolean);
      if (d.sessions.length !== (d.order || []).length) { state.sseRows = null; loadSessions(); return; }
    }
    state.sseRows = new Map(d.sessions.map(r => [r.id, r]));
    if (state.meta) {
      const row = d.sessions.find(s => s.id === state.meta.id);
      const wasRunning = !!state._tierWasRunning;
      const nowRunning = !!(row && row.running);
      if (wasRunning && !nowRunning && !$('sheet').classList.contains('hidden')) renderTier(state.meta);
      state._tierWasRunning = nowRunning;
      if (row && state.meta.running !== !!row.running) { state.meta.running = !!row.running; renderLive(); renderLog(state.messages || [], true); renderSuggestion(state.meta); }
      if (row && (state.meta.bgJobs || 0) !== (row.bgJobs || 0)) {
        state.meta.bgJobs = row.bgJobs; state.meta.bgWhat = row.bgWhat;
        $('chat-state').className = 'dot ' + headDotClass(state.meta, /awaiting/i.test(String(state.meta.dot || '')));
      }
    }
    if (!state.folder && !state.q) renderSessions(d.sessions);
    if (state.boot) {
      state.boot.counts.running = d.sessions.filter(s => s.running).length;
      state.boot.counts.awaiting = d.sessions.filter(s => s.awaiting).length;
      renderStats();
    }
  });
  es.addEventListener('messages', ev => {
    state.esLastEvent = Date.now();
    const d = JSON.parse(ev.data);
    if (d.id !== state.open) return;
    if (state.liveSuggestion) { state.liveSuggestion = null; renderSuggestion(state.meta); }
    renderLog(applyTail(d.messages, d.startByte, d.hasMore));
    if (d.meta) renderHeader(d.meta);
    cacheChat(d.id, { meta: state.meta, transcript: { messages: state.messages, startByte: state.oldestByte, hasMore: state.hasMore } });
    if (state.meta && !$('sheet').classList.contains('hidden') && Date.now() - (state._tierReadAt || 0) > 3000) {
      state._tierReadAt = Date.now();
      renderTier(state.meta);
    }
    if (JSON.stringify(d.pendingQuestion || null) !== JSON.stringify(state.question || null)) {
      state.qpicked = {};
      renderQuestion(d.pendingQuestion);
    }
  });
  es.addEventListener('chips', ev => {
    const c = JSON.parse(ev.data);
    if (c.id !== state.open) return;
    setChipBadge((c.offered || []).length);
    if ($('chipsheet').classList.contains('hidden')) return;
    const m = mergeRunning(c.running || [], c.liveTasks || [], c.uiRunning);
    renderChips(m.list, c.offered || [], m.count, !!c.partial);
  });

  es.addEventListener('suggestion', ev => {
    const d = JSON.parse(ev.data);
    if (d.id !== state.open) return;
    state.liveSuggestion = d.suggestion || null;
    if (!d.suggestion) toast(d.error ? 'Could not read it (' + d.error + ')' : 'No suggestion right now');
    renderSuggestion(state.meta);
  });

  es.addEventListener('uiresult', ev => {
    const r = JSON.parse(ev.data);
    if (r.op === 'permission') {
      if (r.id === state.open) renderPermission(r.permission || null);
      return;
    }
    if (r.op === 'permission-answer' && r.ok) {
      renderPermission(null);
      for (const list of [state.rawSessions, state.sessions]) {
        const row = (list || []).find(x => x.id === r.id);
        if (row) { row.awaiting = false; row.dot = 'Running'; }
      }
      renderSessions(state.rawSessions || []);
      setTimeout(() => loadSessions(), 8000);
      return;
    }
    if (r.op === 'usage') {
      paintUsage(r.usage || null, !!(r.usage && r.usage.forSession && r.usage.forSession === state.open));
      return;
    }
    const job = uiJobs.get(r.jobId);
    uiJobs.delete(r.jobId);
    const label = (job && job.label) || r.op;
    const done = job && (typeof job.done === 'function' ? job.done(r) : job.done);
    if (r.ok) { toast(done || (label + ' done')); if (job && job.after) job.after(r); }
    else {
      if (job && job.onFail && job.onFail(r)) { if (job.revert) job.revert(); return; }
      toast(label + ' failed: ' + (r.error || 'unknown'), true);
      if (job && job.revert) job.revert();
    }
  });

  es.addEventListener('sendresult', ev => {
    const r = JSON.parse(ev.data);
    if (r.cmid) { const it = obFind(r.cmid); if (it) obResult(it, r); return; }
    if (state.pending && state.pending.jobId && r.jobId !== state.pending.jobId) return;
    if (r.ok) {
      if (state.pending) {
        state.pending.status = r.confirmed ? 'sent' : 'queued';
        state.pending.held = !!r.held;
        state.pending.outboxId = r.outboxId || null;
        if (r.held) state.pending = null;   // the queued message itself is drawn, with its parts
      }
      if (r.delivery === 'queued') sendNowBlocked.delete(r.id || state.open);
      if (r.confirmed) clearUnsent(r.id || state.open);
      else {
        if (r.text) markUnsent(r.id || state.open, r.text);
        checkOutbox();
      }
      renderLog(state.messages, true);
      return;
    }
    // A send from outside the outbox (no cmid) accepted by the PC and then failed there: it goes into the
    // outbox as "not sent", with Retry, never a vanished message.
    const p0 = state.pending;
    const lost = obAdd(r.id || (p0 && p0.sid) || state.open, r.text || (p0 && p0.text) || '', (p0 && p0.atts) || []);
    lost.state = 'stuck'; lost.pcFail = 3; lost.error = sendError(r.error); obSave();
    if (p0 && p0.jobId === r.jobId) state.pending = null;
    obRepaint(lost.sid);

    if (String(r.error || '').includes('blocked-by-dialog')) {
      state.resendAfterAnswer = { id: r.id || state.open, text: r.text || $('input').value || '' };
      checkPermission({ id: r.id || state.open }, true);
    }
  });

  es.addEventListener('alert', ev => {
    const a = JSON.parse(ev.data);
    banner(a);
    if (state.boot) loadSessions();
  });

  es.addEventListener('accountswitch', () => { renderAccountSwitch(); });
  es.addEventListener('outbox', ev => {
    state.esLastEvent = Date.now();
    const d = JSON.parse(ev.data);
    const ids = new Set((d.confirmed || []).map(e => e.id));
    if (!ids.size) return;
    state.outbox = (state.outbox || []).filter(x => !ids.has(x.id));
    if (state.pending && ids.has(state.pending.outboxId)) state.pending = null;
    if (state.open && (d.confirmed || []).some(e => e.session === state.open)) { renderLog(state.messages, false); reloadOpenChat(true); }
    checkOutbox();
  });
  // 11-Nov battery (t1610): the browser's own retry reconnected a broken stream every ~3 s, forever, on a weak signal
  // (measured: 21 attempts a minute, and on while hidden). Now we close it and retry ourselves, 2 s doubling to 60 s,
  // and not at all while hidden (resumeNow reconnects the moment he looks).
  es.onerror = () => {
    paintConnDot();
    if (es.readyState === 1 || state.es !== es) return;
    es.close(); state.es = null;
    scheduleReconnect();
  };
}

/* The file viewer's own bytes: a sent file through /api/sent-file, any other through /api/file?raw=1
   (same scope checks as the JSON read). They feed the PDF viewer, Download and Share. */
const TEXT_VIEW_RX = /^(md|markdown|txt|log|json|csv|py|js|ts|sh|ps1|yml|yaml|xml|sql)$/;
const extOf = (p) => ((String(p).match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
const fileRaw = { url: '', name: '', blob: null, seq: 0 };
function rawUrlOf(p, sentUrl) {
  return sentUrl || ('/api/file?raw=1&path=' + encodeURIComponent(p) + (state.open ? '&session=' + encodeURIComponent(state.open) : ''));
}
async function fileBlob() {
  if (fileRaw.blob) return fileRaw.blob;
  const url = fileRaw.url, r = await fetch(url, { credentials: 'include' });
  if (!r.ok) { let m = 'HTTP ' + r.status; try { m = (await r.json()).message || m; } catch {} throw new Error(m); }
  const b = await r.blob();
  if (fileRaw.url === url) fileRaw.blob = b;
  return b;
}
$('file-dl').onclick = () => {
  if (!fileRaw.url) return;
  const a = document.createElement('a');
  a.href = fileRaw.url + '&dl=1'; a.download = fileRaw.name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  toast('Downloading ' + fileRaw.name);
};
$('file-share').onclick = async () => {
  if (!fileRaw.url) return;
  const had = !!fileRaw.blob;
  let f;
  try { const b = await fileBlob(); f = new File([b], fileRaw.name, { type: b.type || 'application/octet-stream' }); }
  catch (e) { toast('Could not fetch the file: ' + e.message, true); return; }
  if (!navigator.canShare || !navigator.canShare({ files: [f] })) {
    toast('This phone will not share a .' + (extOf(fileRaw.name) || 'file') + ' from an app. Download it, then share it from Files.', true);
    return;
  }
  try { await navigator.share({ files: [f], title: fileRaw.name }); }
  catch (e) {
    if (e && e.name === 'AbortError') return;
    // The share sheet needs a fresh tap; a slow fetch can outlive it. The bytes are held now.
    toast(had ? 'Share failed: ' + ((e && e.message) || e) : 'Ready \u2014 tap Share again', had);
  }
};

let pdfjsP = null;
function pdfjs() {
  return pdfjsP || (pdfjsP = import('/vendor/pdfjs/pdf.min.mjs').then(m => {
    m.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
    return m;
  }).catch(e => { pdfjsP = null; throw e; }));
}
// 23-Dec (Ashwar: "Relaymote doesn't have ability to view docs like pdf on full page"): the whole screen, page width fits,
// pinch or double-tap zooms, a page number, and a big file is never held whole: pdf.js asks for byte ranges, and only the
// pages near the screen have a canvas.
let pdfView = null;
function pdfClose() {
  const v = pdfView; if (!v) return; pdfView = null;
  v.off.abort();
  for (const t of v.tasks.values()) t.cancel();
  v.load.destroy().catch(() => {});
  $('pdf-pageno').classList.add('hidden');
}
async function renderPdf(seq) {
  const body = $('file-body');
  const lib = await pdfjs();
  if (seq !== fileRaw.seq) return;
  // isEvalSupported:false keeps pdf.js from compiling font code (CVE-2024-4367 class) whatever the file holds.
  const load = lib.getDocument({ url: fileRaw.url, withCredentials: true, isEvalSupported: false,
    disableAutoFetch: true, disableStream: true, rangeChunkSize: 524288 });
  const v = pdfView = { load, off: new AbortController(), tasks: new Map(), zoom: 1 };
  const doc = await load.promise;
  if (pdfView !== v) return;
  const first = (await doc.getPage(1)).getViewport({ scale: 1 });
  if (pdfView !== v) return;
  body.innerHTML = '<div class="pdfpages"></div>';
  const wrap = body.firstChild, pages = [], z = $('file-zoom'), no = $('pdf-pageno');
  for (let n = 1; n <= doc.numPages; n++) {
    const d = document.createElement('div');
    d.className = 'pdfpage'; d.dataset.n = n; d.ratio = first.height / first.width;
    wrap.appendChild(d); pages.push(d);
  }
  const fit = () => Math.max(240, body.clientWidth);
  const size = () => { const w = Math.floor(fit() * v.zoom); for (const d of pages) { d.style.width = w + 'px'; d.style.height = Math.round(w * d.ratio) + 'px'; } };
  const drop = (d) => {
    const t = v.tasks.get(d); if (t) { t.cancel(); v.tasks.delete(d); }
    const c = d.firstChild; if (c) { c.width = c.height = 0; c.remove(); }
    d.drawn = 0;
  };
  const draw = async (d) => {
    const w = parseInt(d.style.width, 10);
    if (d.drawn === w) return;
    d.drawn = w;
    try {
      const page = await doc.getPage(+d.dataset.n);
      if (pdfView !== v || d.drawn !== w) return;
      const one = page.getViewport({ scale: 1 });
      if (Math.abs(one.height / one.width - d.ratio) > 0.001) { d.ratio = one.height / one.width; d.style.height = Math.round(w * d.ratio) + 'px'; }
      // Sharp on the screen, but never a canvas past about 8 million pixels (phones give up above that).
      const k = Math.min((w / one.width) * Math.min(window.devicePixelRatio || 1, 3), Math.sqrt(8e6 / (one.width * one.height)));
      const vp = page.getViewport({ scale: k });
      const cv = document.createElement('canvas');
      cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
      const task = page.render({ canvasContext: cv.getContext('2d'), viewport: vp });
      v.tasks.set(d, task);
      await task.promise;
      v.tasks.delete(d);
      if (pdfView !== v || d.drawn !== w) return;
      const old = d.firstChild; if (old) { old.width = old.height = 0; old.remove(); }
      d.appendChild(cv);
    } catch { if (d.drawn === w) d.drawn = 0; }
  };
  const look = () => {
    if (pdfView !== v || !body.clientHeight) return;
    const box = body.getBoundingClientRect(), h = box.height;
    let cur = 1;
    for (const d of pages) {
      const r = d.getBoundingClientRect();
      if (r.top <= box.top + h / 2) cur = +d.dataset.n;
      if (r.bottom > box.top - h && r.top < box.bottom + h) draw(d); else if (d.drawn) drop(d);
    }
    no.textContent = cur + ' / ' + doc.numPages;
  };
  let queued = false;
  const later = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; look(); }); } };
  // Zoom about a point on screen, so what is under the fingers stays there.
  const zoomTo = (zoom, x, y) => {
    zoom = Math.min(5, Math.max(1, zoom));
    const box = body.getBoundingClientRect(), css = box.width / body.clientWidth || 1;
    const px = (x - box.left) / css, py = (y - box.top) / css, k = zoom / v.zoom;
    const left = (body.scrollLeft + px) * k - px, top = (body.scrollTop + py) * k - py;
    v.zoom = zoom; wrap.style.transform = ''; size();
    body.scrollLeft = left; body.scrollTop = top;
    z.textContent = zoom === 1 ? 'Zoom' : 'Fit';
    look();
  };
  const mid = () => { const b = body.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; };
  const sig = { signal: v.off.signal };
  let pinch = null, tap = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  body.addEventListener('scroll', later, { passive: true, ...sig });
  window.addEventListener('resize', () => { size(); look(); }, sig);
  body.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 2) return;
    const x = (e.touches[0].clientX + e.touches[1].clientX) / 2, y = (e.touches[0].clientY + e.touches[1].clientY) / 2;
    const r = wrap.getBoundingClientRect(), css = body.getBoundingClientRect().width / body.clientWidth || 1;
    wrap.style.transformOrigin = (x - r.left) / css + 'px ' + (y - r.top) / css + 'px';
    pinch = { d: dist(e.touches), x, y, k: 1 }; tap = null;
  }, { passive: true, ...sig });
  body.addEventListener('touchmove', (e) => {
    if (!pinch || e.touches.length !== 2) return;
    e.preventDefault();
    pinch.k = Math.min(5 / v.zoom, Math.max(1 / v.zoom, dist(e.touches) / pinch.d));
    wrap.style.transform = 'scale(' + pinch.k + ')';
  }, { passive: false, ...sig });
  const end = (e) => {
    if (pinch && e.touches.length < 2) { const p = pinch; pinch = null; zoomTo(v.zoom * p.k, p.x, p.y); }
  };
  body.addEventListener('touchend', end, sig);
  body.addEventListener('touchcancel', end, sig);
  body.addEventListener('click', (e) => {
    const now = Date.now();
    if (tap && now - tap.at < 350 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 30) { tap = null; zoomTo(v.zoom > 1 ? 1 : 2.5, e.clientX, e.clientY); }
    else tap = { at: now, x: e.clientX, y: e.clientY };
  }, sig);
  z.classList.remove('hidden'); z.textContent = 'Zoom';
  z.onclick = () => zoomTo(v.zoom > 1 ? 1 : 2, ...mid());
  no.classList.remove('hidden');
  size(); look();
}

// 29-Nov-2026 (Ashwar: "Relaymote app doesn't support yet viewing HTML pages and maybe some other extensions"): in-app previews.
// HTML runs in a sandboxed iframe with an opaque origin (no cookies, no app storage, no API) and a CSP that allows inline scripts
// and a few CDNs but NO fetch/XHR/WebSocket, no forms, no frames, no navigation; the page's own files are not loaded (a local
// file has no neighbours here). xlsx / docx / pptx are read on the phone by small bundled libraries (vendor/), offline.
const HTML_CSP = "default-src 'none'; script-src 'unsafe-inline' https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://cdn.tailwindcss.com https://code.jquery.com; " +
  "style-src 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; font-src data: https://fonts.gstatic.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net; " +
  "img-src data: blob: https:; media-src data: blob:; connect-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'";
function htmlDocFor(src) {
  // First in the document, so the policy governs everything after it (a page's own head tags cannot precede it).
  return '<meta http-equiv="Content-Security-Policy" content="' + HTML_CSP.replace(/"/g, '&quot;') + '"><meta name="viewport" content="width=device-width,initial-scale=1">' + src;
}
const scriptP = {};
function loadScript(src) {
  return scriptP[src] || (scriptP[src] = new Promise((ok, no) => {
    const el = document.createElement('script');
    el.src = src; el.onload = ok; el.onerror = () => { delete scriptP[src]; no(new Error('Could not load the viewer')); };
    document.head.appendChild(el);
  }));
}
// 20-Dec (Ashwar: "how can I open page full screen on relaymote as I can only see in window"): the same sandboxed page (same CSP,
// no network) on a screen-filling layer, with its own scrolling, taps, scripts and links (new-tab links allowed). Back button or the
// phone's Back closes it. Pure view: nothing is sent anywhere.
function htmlFullScreen(text) {
  const old = document.getElementById('htmlfull'); if (old) old.remove();
  const box = document.createElement('div');
  box.id = 'htmlfull'; box.className = 'htmlfull';
  box.innerHTML = '<button class="htmlfull-back" type="button" aria-label="Back">\u2190 Back</button><iframe sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox" referrerpolicy="no-referrer"></iframe>';
  box.querySelector('iframe').srcdoc = htmlDocFor(text);
  let closed = false;
  const close = (fromPop) => { if (closed) return; closed = true; window.removeEventListener('popstate', onPop); box.remove(); if (!fromPop) { try { history.back(); } catch {} } };
  const onPop = () => close(true);
  box.querySelector('.htmlfull-back').onclick = () => close(false);
  document.body.appendChild(box);
  try { history.pushState({ htmlfull: 1 }, ''); window.addEventListener('popstate', onPop); } catch {}
  try { if (box.requestFullscreen) box.requestFullscreen().catch(() => {}); } catch {}
}
async function renderHtml(seq) {
  const body = $('file-body');
  const blob = await fileBlob();
  if (seq !== fileRaw.seq) return;
  const text = await blob.text();
  if (seq !== fileRaw.seq) return;
  const show = (mode) => {
    if (mode === 'src') body.innerHTML = '<div class="htmlbar"><button class="ghost" data-m="page" type="button">Page</button></div><pre class="code">' + esc(text) + '</pre>';
    else {
      body.innerHTML = '<div class="htmlbar"><button class="ghost" data-m="src" type="button">Source</button><button class="ghost" data-m="full" type="button">View full screen</button><span class="empty">Preview: scripts run, nothing is sent out</span></div><iframe class="htmlframe" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>';
      body.querySelector('iframe').srcdoc = htmlDocFor(text);
    }
    body.querySelectorAll('.htmlbar button').forEach(b => { b.onclick = (ev) => { const m = ev.currentTarget.dataset.m; if (m === 'full') htmlFullScreen(text); else show(m); }; });
  };
  show('page');
}
async function renderSheet(seq) {
  const body = $('file-body');
  await loadScript('/vendor/sheetjs/xlsx.mini.min.js');
  const X = window.XLSX, blob = await fileBlob();
  if (seq !== fileRaw.seq) return;
  const wb = X.read(new Uint8Array(await blob.arrayBuffer()), { type: 'array', cellDates: true, sheetRows: 2000 });
  const names = wb.SheetNames || [];
  if (!names.length) { body.innerHTML = '<div class="empty">This workbook has no sheets.</div>'; return; }
  const draw = (i) => {
    const html = X.utils.sheet_to_html(wb.Sheets[names[i]], { editable: false });
    const tbl = (/<table[\s\S]*<\/table>/i.exec(html) || [html])[0];
    body.innerHTML = '<div class="htmlbar">' + names.map((n, k) => '<button class="ghost' + (k === i ? ' on' : '') + '" data-i="' + k + '" type="button">' + esc(n) + '</button>').join('') + '</div><div class="sheetgrid">' + tbl + '</div>' +
      '<div class="empty">First 2000 rows of each sheet. Download opens the whole file.</div>';
    body.querySelectorAll('.htmlbar button').forEach(b => { b.onclick = () => draw(+b.dataset.i); });
  };
  draw(0);
}
async function renderDocx(seq) {
  const body = $('file-body');
  await loadScript('/vendor/mammoth/mammoth.browser.min.js');
  const blob = await fileBlob();
  if (seq !== fileRaw.seq) return;
  const r = await window.mammoth.convertToHtml({ arrayBuffer: await blob.arrayBuffer() });
  if (seq !== fileRaw.seq) return;
  // mammoth emits plain structural HTML; it is still shown in a fully sandboxed frame with no script and no network.
  body.innerHTML = '<iframe class="htmlframe" sandbox referrerpolicy="no-referrer"></iframe>';
  body.querySelector('iframe').srcdoc = '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'"><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{font:15px/1.5 system-ui,sans-serif;padding:12px;margin:0;color:#111;background:#fff}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:3px 6px}img{max-width:100%}</style>' + r.value;
}
async function renderPptx(seq) {
  const body = $('file-body');
  await loadScript('/vendor/jszip/jszip.min.js');
  const blob = await fileBlob();
  if (seq !== fileRaw.seq) return;
  const zip = await window.JSZip.loadAsync(await blob.arrayBuffer());
  const slides = Object.keys(zip.files).filter(n => /^ppt\/slides\/slide\d+\.xml$/.test(n)).sort((a, b) => parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10));
  const unxml = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const out = [];
  for (const n of slides) {
    const xml = await zip.file(n).async('string');
    const paras = [...xml.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)].map(m => [...m[1].matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(t => t[1]).join('')).filter(Boolean).map(unxml);
    out.push('<div class="slidecard"><div class="empty">Slide ' + (out.length + 1) + '</div>' + (paras.map(t => '<p>' + esc(t) + '</p>').join('') || '<p class="empty">(no text)</p>') + '</div>');
  }
  if (seq !== fileRaw.seq) return;
  body.innerHTML = out.length ? '<div class="empty">Text of the slides. Download opens the full deck.</div>' + out.join('') : '<div class="empty">No slides found.</div>';
}

async function openFile(p, sentUrl) {
  pdfClose();
  showSheet($('fileview'));
  const name = p.split(/[\\/]/).pop() || p, e = extOf(name), seq = ++fileRaw.seq;
  $('file-name').textContent = name;
  $('file-path').textContent = p;
  $('file-body').innerHTML = '<div class="empty">Opening\u2026</div>';
  Object.assign(fileRaw, { url: rawUrlOf(p, sentUrl), name, blob: null });
  $('file-actions').classList.toggle('hidden', !e);   // a folder has no bytes to save
  $('file-zoom').classList.add('hidden');
  if (e === 'pdf') {
    try { await renderPdf(seq); }
    catch (err) { if (seq === fileRaw.seq) $('file-body').innerHTML = `<div class="empty">${esc(err.message || String(err))}</div>`; }
    return;
  }
  const viewer = { html: renderHtml, htm: renderHtml, xlsx: renderSheet, xlsm: renderSheet, xls: renderSheet, docx: renderDocx, pptx: renderPptx }[e];
  if (viewer) {
    try { await viewer(seq); }
    catch (err) { if (seq === fileRaw.seq) $('file-body').innerHTML = '<div class="empty">Could not preview this file here (' + esc(err.message || String(err)) + '). Download opens it in another app.</div>'; }
    return;
  }
  if (!sentUrl && e === 'svg') {
    try { const u = URL.createObjectURL(await fileBlob()); if (seq === fileRaw.seq) $('file-body').innerHTML = '<img class="fileimg" src="' + u + '" alt="' + esc(name) + '">'; }
    catch (err) { $('file-body').innerHTML = '<div class="empty">' + esc(err.message || String(err)) + '</div>'; }
    return;
  }
  if (!sentUrl && /^(wav|mp3|ogg|oga|opus|m4a|aac|flac)$/.test(e)) { $('file-body').innerHTML = '<audio controls src="' + esc(fileRaw.url) + '"></audio>'; return; }
  if (!sentUrl && /^(mp4|webm|mov)$/.test(e)) { $('file-body').innerHTML = '<video controls playsinline src="' + esc(fileRaw.url) + '"></video>'; return; }
  if (sentUrl && /^(png|jpe?g|gif|webp|svg)$/.test(e)) {
    $('file-body').innerHTML = `<img class="fileimg" src="${esc(sentUrl)}" alt="${esc(name)}">`;
    return;
  }
  if (sentUrl && /^(wav|mp3|ogg|oga|opus|m4a|aac|flac)$/.test(e)) { $('file-body').innerHTML = `<audio controls src="${esc(sentUrl)}"></audio>`; return; }
  if (sentUrl && /^(mp4|webm|mov)$/.test(e)) { $('file-body').innerHTML = `<video controls playsinline src="${esc(sentUrl)}"></video>`; return; }
  if (sentUrl && !TEXT_VIEW_RX.test(e)) {
    $('file-body').innerHTML = `<div class="empty">No preview for .${esc(e || 'this file')} on the phone. Download opens it in the app that handles it (Sheets, Slides, Docs\u2026); Share sends it on.</div>`;
    return;
  }
  let d;
  try {
    if (sentUrl) {
      // A sent file lives outside every cwd, so /api/file refuses it; /api/sent-file serves it (its
      // first 2 MB) and the text branch below renders it exactly as it renders any other file.
      const r = await fetch(sentUrl, { credentials: 'include', headers: { Range: 'bytes=0-2097151' } });
      if (!r.ok) { let m = 'HTTP ' + r.status; try { m = (await r.json()).message || m; } catch {} throw new Error(m); }
      d = { ok: true, kind: 'text', path: p, text: await r.text(), truncated: (() => { const m = /\/(\d+)$/.exec(r.headers.get('Content-Range') || ''); return !!m && +m[1] > 2097152; })() };
    } else
    d = await api('/api/file?path=' + encodeURIComponent(p) +
                  (state.open ? '&session=' + encodeURIComponent(state.open) : ''));
  } catch (e) {
    $('file-body').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    return;
  }
  $('file-path').textContent = d.path || p;
  if (d.kind === 'image') {
    const src = /^data:image\/[a-z+.-]+;base64,[A-Za-z0-9+\/=]+$/i.test(d.dataUrl || '') ? d.dataUrl : '';
    $('file-body').innerHTML = src
      ? `<img class="fileimg" src="${src}" alt="${esc(d.path)}">`
      : '<div class="empty">That image could not be displayed.</div>';
  } else if (d.kind === 'dir') {
    $('file-actions').classList.add('hidden');
    $('file-body').innerHTML = (d.entries || []).map(e =>
      `<button class="direntry" data-p="${esc((d.path + '/' + e.name))}">` +
      `${e.dir ? '\u{1F4C1}' : '\u{1F4C4}'} ${esc(e.name)}</button>`).join('') ||
      '<div class="empty">Empty folder.</div>';
  } else if (d.kind === 'text') {
    const isMd = /\.(md|markdown)$/i.test(d.path || '');
    $('file-body').innerHTML =
      (d.truncated ? `<div class="empty">Showing the ${sentUrl ? 'first' : 'last'} 2 MB.</div>` : '') +
      (isMd ? `<div class="mdbody">${md(d.text, true)}</div>`
            : `<pre class="code">${esc(d.text)}</pre>`);
  } else {
    if (d.error !== 'UNSUPPORTED') $('file-actions').classList.add('hidden');   // nothing to save
    $('file-body').innerHTML = d.error === 'UNSUPPORTED'
      ? `<div class="empty">No preview for .${esc(e || 'this file')} on the phone. Download opens it in the app that handles it (Sheets, Slides, Docs…); Share sends it on.</div>`
      : `<div class="empty">${esc(d.message || d.error || 'Cannot show this file.')}</div>`;
  }
}

$('fileview').addEventListener('click', (e) => {
  const dir = e.target.closest('.direntry');
  if (dir) { openFile(dir.dataset.p); return; }
  if (e.target === $('fileview')) hideSheet($('fileview'));
});

$('log').addEventListener('click', (e) => {
  const sys = e.target.closest('.msg.system');
  if (sys) sys.classList.toggle('open');
});

// Session, goal, card and "board" links written by md() (g1869). On the document, not the log, so they work
// wherever md() renders (chat, queued and pending bubbles, the file viewer).
document.addEventListener('click', (e) => {
  const a = e.target.closest('a.sesslink, a.boardlink');
  if (!a) return;
  e.preventDefault();
  e.stopPropagation();
  if (a.dataset.sid) {
    const sid = a.dataset.sid;
    const known = (state.rawSessions || state.sessions || []).some(x => x.id === sid);
    if (!known) toast('Opening ' + sid.slice(0, 14) + '… — it is not in your session list (archived or not synced yet)');
    for (const s of document.querySelectorAll('.sheet:not(.hidden)')) hideSheet(s);
    navOpenFrom(sid);
    return;
  }
  if (typeof window.openBoardAt !== 'function') { toast('The board is turned off in this app', true); return; }
  window.openBoardAt(a.dataset.goal ? { goal: a.dataset.goal } : a.dataset.card ? { card: a.dataset.card } : {});
}, true);

$('log').addEventListener('click', (e) => {
  const sentA = e.target.closest('a[data-sent]');
  if (sentA) { e.preventDefault(); e.stopPropagation(); openFile(sentA.dataset.p, sentA.dataset.sent); return; }
  const a = e.target.closest('.fileref');
  if (!a) return;
  e.preventDefault();
  e.stopPropagation();
  openFile(a.dataset.p);
});

let sendNowBusy = false;
$('log').addEventListener('click', async (e) => {
  const b = e.target.closest('.sendnow');
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  const id = state.open;
  if (!id) return;
  if (sendNowBusy) return;
  sendNowBusy = true;
  b.disabled = true;
  b.textContent = 'sending…';
  const revert = () => { sendNowBusy = false; b.disabled = false; b.textContent = 'send now'; };
  try {
    const d = await api('/api/send-now?id=' + encodeURIComponent(id), { method: 'POST' });
    if (!d || !d.jobId) { revert(); toast('Send now was not accepted by the server.', true); return; }
    uiJobs.set(d.jobId, {
      label: 'Send now',
      done: 'Sent into the running turn',
      after: () => { sendNowBusy = false; reloadOpenChat(true); checkOutbox(); },
      onFail: (r) => {
        sendNowBusy = false;
        const why = (r && r.sendNow && r.sendNow.message) || '';
        const verdict = (r && r.result) || '';
        if (verdict === 'held-no-control') {
          if (id) sendNowBlocked.set(id, 'held');
          toast(why || 'The desktop is still holding that message; it will go when the turn ends.');
          renderLog(state.messages, true);
          reloadOpenChat(true); checkOutbox();
          return true;
        }
        if (verdict === 'no-queued-message' || verdict === 'no-send-control') {
          if (id) sendNowBlocked.set(id, 'gone');
          if (state.pending && state.pending.sid === id) state.pending = null;
          toast(why || 'That message has already gone through.');
          renderLog(state.messages, true);
          reloadOpenChat(true); checkOutbox();
          return true;
        }
        toast(why || ('Send now failed: ' + ((r && r.error) || 'unknown')), true);
        reloadOpenChat(true);
        return true;
      },
      revert,
    });
    toast('Sending it now…');
  } catch (err) {
    revert();
    toast('Send now failed: ' + err.message, true);
  }
});

function banner(a) {
  const el = document.createElement('div');
  el.className = 'banner ' + (a.kind === 'awaiting' ? 'wait' : 'done');
  el.innerHTML = `<button class="x" type="button" aria-label="Dismiss">&times;</button>` +
                 `<b>${esc(a.title)}</b><span>${esc(a.body)}</span>`;
  let gone = false;
  const close = () => { if (gone) return; gone = true; el.classList.add('away'); setTimeout(() => el.remove(), 200); };
  el.querySelector('.x').onclick = (e) => { e.stopPropagation(); close(); };
  el.onclick = () => { close(); openChat(a.id); drawer(false); };

  let x0 = null, dx = 0;
  el.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; dx = 0; }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    if (x0 === null) return;
    dx = e.touches[0].clientX - x0;
    el.style.transform = 'translateX(' + dx + 'px)';
    el.style.opacity = String(Math.max(0, 1 - Math.abs(dx) / 220));
  }, { passive: true });
  el.addEventListener('touchend', () => {
    if (x0 === null) return;
    if (Math.abs(dx) > 70) { close(); }
    else { el.style.transform = ''; el.style.opacity = ''; }
    x0 = null;
  });

  document.body.appendChild(el);
  setTimeout(close, 9000);
  // A burst of "Finished" buzzes once a minute at most (g770); "Needs your input" always buzzes.
  const quiet = a.kind !== 'awaiting' && Date.now() - lastDoneBuzz < 60000;
  if (a.kind !== 'awaiting' && !quiet) lastDoneBuzz = Date.now();
  if (navigator.vibrate && !quiet) { try { navigator.vibrate(a.kind === 'awaiting' ? [80, 60, 80] : 60); } catch {} }
}
let lastDoneBuzz = 0;

function renderPermission(perm) {
  const box = $('permission');
  if (!box) return;
  // An open question is answered by the question sheet; it is never also a permission card (24-Oct).
  state.permission = perm && perm.present && !(state.question && state.question.questions) ? perm : null;
  if (!state.permission) { box.classList.add('hidden'); box.innerHTML = ''; return; }

  let req = String(perm.request || 'This session is waiting for permission.');
  for (const o of perm.options || []) if (o.raw) req = req.split(o.raw).join('');

  req = req.trim();
  const qm = req.indexOf('?');
  const head = qm > 0 && qm < 160 ? req.slice(0, qm + 1) : '';
  const body = head ? req.slice(qm + 1).trim() : req;

  box.classList.remove('hidden');
  box.innerHTML =
    '<div class="permhdr">Permission needed</div>' +
    (head ? `<div class="permask">${esc(head)}</div>` : '') +
    `<div class="permreq">${esc(body.slice(0, 400))}</div>` +
    '<div class="permacts">' +
    (perm.options || []).map(o =>
      `<button class="permbtn ${o.kind}" data-kind="${esc(o.kind)}" data-raw="${esc(o.raw || o.label)}">${esc(o.label)}</button>`).join('') +
    '</div>';

  box.querySelectorAll('.permbtn').forEach(b => {
    b.onclick = async () => {
      box.querySelectorAll('.permbtn').forEach(x => { x.disabled = true; });
      b.textContent = 'sending…';
      try {
        const d = await api('/api/permission/answer', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: state.open, kind: b.dataset.kind, raw: b.dataset.raw }),
        });
        if (d && d.jobId) uiJobs.set(d.jobId, {
          label: b.dataset.kind === 'deny' ? 'Deny' : 'Allow',
          done: b.dataset.kind === 'deny' ? 'Denied' : 'Allowed',
          after: () => { renderPermission(null); resumeHeldSend(); },
          revert: () => renderPermission(perm),
        });
      } catch (e) { toast('Failed: ' + e.message, true); renderPermission(perm); }
    };
  });
}

async function checkOutbox() {
  let d;
  try { d = await api('/api/outbox'); } catch { return; }
  const list = (d && d.pending) || [];
  state.outbox = list;
  const el = $('outbox');
  if (!el) return;
  if (state.open) renderLog(state.messages, false);
  const worry = list.filter(e => e.suspect || e.state === 'failed');
  if (!worry.length) { el.hidden = true; el.innerHTML = ''; return; }
  el.hidden = false;
  el.innerHTML = worry.map(e => `
    <div class="obrow" data-id="${esc(e.id)}">
      <div class="obtext">${esc(e.text.slice(0, 160))}${e.text.length > 160 ? '…' : ''}</div>
      <div class="obmeta">${obStatus(e)} · ${Math.round(e.ageMs / 60000)}m</div>
      <div class="obacts">
        <button class="linkish ob-resend">Send again</button>
        <button class="linkish ob-drop">Discard</button>
      </div>
    </div>`).join('');
  el.querySelectorAll('.ob-resend').forEach(b => {
    b.onclick = () => {
      const id = b.closest('.obrow').dataset.id;
      const e = (state.outbox || []).find(x => x.id === id);
      if (!e) return;
      b.disabled = true;
      alreadyLanded(id).then((landed) => {
      if (landed) {
        toast('Already delivered — not sent again');
        state.outbox = (state.outbox || []).filter(x => x.id !== id);
        const row0 = b.closest('.obrow'); if (row0) row0.remove();
        api('/api/outbox/drop?id=' + encodeURIComponent(id)).catch(() => {});
        checkOutbox();
        return;
      }
      state.outbox = (state.outbox || []).filter(x => x.id !== id);
      const rowEl = b.closest('.obrow');
      if (rowEl) rowEl.remove();
      if (!(state.outbox || []).length) { const box = $('outbox'); if (box) { box.hidden = true; box.innerHTML = ''; } }
      api('/api/outbox/drop?id=' + encodeURIComponent(id)).catch(() => {});
      send({ id: e.session, text: e.text });
      setTimeout(checkOutbox, 6000);
      });
    };
  });
  el.querySelectorAll('.ob-drop').forEach(b => {
    b.onclick = async () => {
      const id = b.closest('.obrow').dataset.id;
      await api('/api/outbox/drop?id=' + encodeURIComponent(id)).catch(() => {});
      checkOutbox();
    };
  });
}

function resumeHeldSend() {
  const held = state.resendAfterAnswer;
  state.resendAfterAnswer = null;
  if (!held || !held.text) return;
  if (state.open !== held.id) return;
  $('input').value = held.text;
  autosize();
  toast('Prompt answered — sending your message…');
  setTimeout(() => send(), 900);
}

function checkPermission(meta, force) {
  const waiting = meta && /awaiting/i.test(String(meta.dot || ''));
  if ((!waiting && !force) || state.question) { renderPermission(null); return; }
  if (state.pending && !force) return;
  api('/api/permission?id=' + encodeURIComponent(state.open)).catch(() => {});
}

function renderQuestion(pq) {
  const box = $('question');
  // 22-Dec: a next-step card he has answered stays gone even while the PC's copy still lists it (a running
  // session records the message only when it takes it up).
  if (pq && (state.answeredWrap || {})[pq.id]) pq = null;
  state.question = pq || null;
  if (pq && pq.questions && pq.questions.length && state.permission) renderPermission(null);
  if (!pq || !pq.questions || !pq.questions.length) {
    box.classList.add('hidden'); box.innerHTML = ''; box.dataset.sig = ''; return;
  }
  state.qpicked = state.qpicked || {};
  box.classList.remove('hidden');

  const sig = JSON.stringify(pq);
  if (box.dataset.sig === sig && box.querySelector('.qother')) {
    box.querySelectorAll('.qopt').forEach(b => {
      b.classList.toggle('on', (state.qpicked[+b.dataset.q] || []).includes(+b.dataset.o));
    });
    box.querySelectorAll('.qother').forEach(inp => {
      const v = (state.qother || {})[+inp.dataset.q] || '';
      if (inp !== document.activeElement && inp.value !== v) inp.value = v;
    });
    return;
  }
  box.dataset.sig = sig;
  box.innerHTML = pq.questions.map((q, qi) => {
    const opts = (q.options || []).map((o, oi) => {
      const on = (state.qpicked[qi] || []).includes(oi);
      return `<button class="qopt${on ? ' on' : ''}" data-q="${qi}" data-o="${oi}">` +
             `<b>${esc(o.label)}</b>${o.description ? `<span>${esc(o.description)}</span>` : ''}</button>`;
    }).join('');
    return `<div class="qhead">${esc(q.header || 'Question')}${q.multiSelect ? ' · choose any' : ''}</div>` +
           `<div class="qtext">${esc(q.question)}</div>${opts}` +
           `<input class="qother" data-q="${qi}" placeholder="Your own answer, or a note with your choice" ` +
           `value="${esc((state.qother || {})[qi] || '')}">`;
  }).join('') + '<button class="qsend" id="q-send">Send answer</button>';
}

$('question').addEventListener('click', async (e) => {
  const opt = e.target.closest('.qopt');
  if (opt) {
    const qi = +opt.dataset.q, oi = +opt.dataset.o;
    const q = state.question.questions[qi];
    const cur = state.qpicked[qi] || [];
    if (q.multiSelect) state.qpicked[qi] = cur.includes(oi) ? cur.filter(x => x !== oi) : cur.concat(oi);
    else state.qpicked[qi] = cur.includes(oi) ? [] : [oi];
    renderQuestion(state.question);
    return;
  }
  if (!e.target.closest('#q-send')) return;

  const answers = state.question.questions.map((q, qi) => ({
    labels: (state.qpicked[qi] || []).map(oi => q.options[oi].label),
    other: ((state.qother || {})[qi] || '').trim(),
  }));
  if (!answers.some(a => a.labels.length || a.other)) {
    return toast('Pick an option or type an answer', true);
  }
  if (answers.some(a => !a.labels.length && !a.other)) {
    return toast('Answer every question — the widget asks them one at a time', true);
  }

  // 22-Dec (Ashwar: "the answer was not going through, and relay mode was stuck"): a next-step answer is just his
  // message, so it goes through the phone's outbox -- one cmid, retried, never typed twice, also while the session
  // is running, and nothing waits on the PC's window or blocks the box.
  if (state.question.wrap) {
    const reply = answers.map(a => a.labels.concat(a.other || []).join(', ')).join('\n');
    state.answeredWrap = state.answeredWrap || {};
    state.answeredWrap[state.question.id] = 1;
    obAdd(state.open, reply, []);
    state.qpicked = {}; state.qother = {}; renderQuestion(null);
    try { renderLog(state.messages, true); } catch (e) { clientLog('wrap render: ' + (e && e.message)); }
    obFlush();
    return;
  }

  // 29-Dec (Ashwar: "Even after answering, it is still asking me"): one tap closes the card. The answer carries one id,
  // so a resend can never reach the session twice. The card comes back only if the PC said it did not go.
  const pq = state.question, sid = state.open;
  state.answerAid = state.answerAid || {};
  const aid = state.answerAid[pq.id] = state.answerAid[pq.id] || (pq.id + '-' + Math.random().toString(36).slice(2, 8));
  const picked = state.qpicked, typed = state.qother;
  state.answeredWrap = state.answeredWrap || {};
  state.answeredWrap[pq.id] = 1;
  state.qpicked = {}; state.qother = {}; renderQuestion(null);
  toast('Sending your answer…');
  const restore = () => {
    delete state.answeredWrap[pq.id];
    if (state.open === sid) { state.qpicked = picked; state.qother = typed; renderQuestion(pq); }
  };
  try {
    const d = await api('/api/answer', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: sid, aid, answers }),
    });
    uiJobs.set(d.jobId, {
      label: 'Answer',
      done: (r) => r && r.fallback === 'message' ? 'Sent: your answer went as a message' : 'Sent',
      revert: restore,
      after: () => {},
    });
  } catch (e) {
    restore();
    toast('Your answer did not reach the PC (' + e.message + '). Tap Send answer again.', true);
  }
});

$('question').addEventListener('input', (e) => {
  const box = e.target.closest('.qother');
  if (!box) return;
  state.qother = state.qother || {};
  state.qother[+box.dataset.q] = box.value;
});

const MODEL_HAS_EFFORT = (m) => !/^(claude-)?haiku[- ]?4/i.test(String(m || ''));   // Haiku 5.5 has effort (g1518)

function renderNewSegs() {
  // A model picked from "View all models" shows as its own button beside the main four.
  const shown = (state.boot.models || []).concat(state.newModel && !(state.boot.models || []).includes(state.newModel) ? [state.newModel] : []);
  seg($('new-model'), shown, state.newModel, async (v) => { state.newModel = v; renderNewSegs(); });
  const canEffort = MODEL_HAS_EFFORT(modelId(state.newModel));
  seg($('new-effort'), state.boot.efforts, canEffort ? state.newEffort : null,
      async (v) => { state.newEffort = v; renderNewSegs(); });
  const box = $('new-effort');
  [...box.children].forEach(c => { c.disabled = !canEffort; });
  let note = document.getElementById('new-effort-note');
  if (!note) {
    note = document.createElement('div');
    note.id = 'new-effort-note';
    note.className = 'seg-note';
    box.insertAdjacentElement('afterend', note);
  }
  note.textContent = canEffort ? '' : 'Haiku does not offer an effort setting.';
  note.style.display = canEffort ? 'none' : '';
}

function renderFolderList() {
  const f = ($('new-filter').value || '').toLowerCase();
  const list = (state.folderList || []).filter(x =>
    !f || x.name.toLowerCase().includes(f) || (x.cwd || '').toLowerCase().includes(f));
  // The picked folder stays at the top, so a remembered pick is visible without scrolling.
  const at = list.findIndex(x => x.cwd === state.newFolder);
  if (at > 0) list.unshift(list.splice(at, 1)[0]);
  $('new-folders').innerHTML = list.map(x =>
    `<div class="fold${state.newFolder === x.cwd ? ' on' : ''}" data-cwd="${esc(x.cwd)}">` +
    `<span>${esc(x.name)}</span>` +
    (x.ambiguous ? '<span class="warn">dup name</span>' : '') +
    `<span class="p">${esc(x.cwd)}</span><span class="n">${x.count}</span></div>`).join('')
    || '<div class="empty">No folders match.</div>';
}

async function openNew() {
  showSheet($('newsheet'));
  $('new-folders').innerHTML = '<div class="empty">Loading folders…</div>';
  $('new-prompt').value = '';
  $('new-filter').value = '';
  state.newFolder = null;
  const sd = (state.boot && state.boot.startDefaults) || null;
  const bootModels = (state.boot && state.boot.models) || [];
  state.newModel = (sd && bootModels.find(x => x === sd.model)) || pickByFamily(bootModels, (sd && sd.model) || 'opus') || 'opus';
  state.newEffort = (sd && sd.effort) || 'medium';
  // Fewer taps (g1131): the last folder, model and effort he started with come back pre-picked.
  let last = null;
  try { last = JSON.parse(localStorage.getItem('baton.newPick') || 'null'); } catch {}
  if (last && last.model && bootModels.includes(last.model)) state.newModel = last.model;
  if (last && last.effort) state.newEffort = last.effort;
  renderNewSegs();
  try {
    state.folderList = (await api('/api/folders')).folders;
    if (last && last.cwd && state.folderList.some(x => x.cwd === last.cwd)) state.newFolder = last.cwd;
    renderFolderList();
  } catch (e) { $('new-folders').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

async function openChips() {
  showSheet($('chipsheet'));
  loadAllChips();
  if (!state.open) {
    $('chip-sub').innerHTML = '<span class="muted">no session open</span>';
    $('chiplist').innerHTML = '';
    return;
  }
  $('chip-sub').innerHTML = '<span class="muted">reading the session…</span>';
  $('chiplist').innerHTML = '<div class="empty">Reading background tasks…</div>';
  try {
    const d = await api('/api/chips?id=' + encodeURIComponent(state.open) + '&offered=1');
    // Painted from the transcript at once; the Desktop's own list follows over SSE ('chips') and is merged, never swapped in.
    const m = mergeRunning(d.running || [], d.liveTasks || [], d.uiRunning);
    renderChips(m.list, (d.fromTranscript || []).map(c => ({ title: c.title, tldr: 'suggested task' })), m.count, true);
  } catch (e) {
    $('chiplist').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// 26-Oct, Ashwar: "relaymote shud hv ability to also self start such tasks too". Every chip waiting anywhere on
// the PC, each with Start. Starting goes through the app's own records: the PC's window never moves.
async function loadAllChips() {
  const ul = $('chipall'), h = $('chipall-h');
  try {
    const d = await api('/api/chips/all');
    const rows = (d.sessions || []).filter(s => s.sessionId !== state.open);
    ul.innerHTML = '';
    h.hidden = !rows.length;
    rows.forEach(s => s.chips.forEach(c => {
      const li = document.createElement('li');
      li.className = 'row';
      li.innerHTML = `<div class="row-main"><div class="row-title">${esc(c.title || 'task')}</div>` +
        `<div class="row-meta"><span>${esc(c.tldr || '')}</span></div>` +
        `<div class="row-meta"><span class="muted">from ${esc(s.owner || s.sessionId)}` +
        `${s.autoStarts && !c.optional ? ' · starts by itself' : c.optional ? ' · optional' : ''}</span></div></div>`;
      li.appendChild(chipStartButton(s.sessionId, c, loadAllChips));
      ul.appendChild(li);
    }));
  } catch (e) { h.hidden = true; ul.innerHTML = ''; }
}

function chipStartButton(sessionId, c, after) {
  const go = document.createElement('button');
  go.className = 'ghost primary';
  go.style.cssText = 'flex:0 0 auto;width:auto;padding:8px 14px';
  go.textContent = 'Start';
  go.onclick = async () => {
    go.disabled = true; go.textContent = '…';
    const revert = () => { go.disabled = false; go.textContent = 'Start'; };
    try {
      const d = await api('/api/chip/start', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId, taskId: c.taskId, title: c.title, index: c.index, mode: 'local' }) });
      if (d && d.jobId) { uiJobs.set(d.jobId, { label: 'Start', revert, after }); toast('Starting…'); }
      else { toast('Started: ' + (d.title || c.title || 'task')); after(); }
    } catch (e) { toast('Start failed: ' + e.message, true); revert(); }
  };
  return go;
}

function setChipBadge(n) {
  const b = $('btn-chips');
  if (!b) return;
  b.classList.toggle('has-chips', n > 0);
  b.setAttribute('data-count', n > 0 ? String(n) : '');
}

function renderChips(running, chips, uiRunning, pending) {
  const sd = (state.boot && state.boot.startDefaults) || null;
  // `running` is mergeRunning's list: the PC's task rows plus the transcript's live jobs it does not name (09-Nov).
  const count = Math.max(uiRunning != null ? uiRunning : 0, running.length);
  $('chip-sub').innerHTML =
    `<span style="color:var(--run)">${count} running</span>` +
    `<span class="muted">${chips.length} offered</span>` +
    (pending ? '<span class="muted">checking…</span>' : '') +
    (sd && sd.model ? `<span class="muted">starts on ${esc(shortModel(sd.model))} · ${esc(sd.effort || 'medium')}</span>` : '');

  const ul = $('chiplist');
  ul.innerHTML = '';

  running.forEach((t, i) => {
    const li = document.createElement('li');
    li.className = 'row';
    const at = t.fromTranscript && t.startedAt ? new Date(t.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
    li.innerHTML = '<span class="dot running"></span><div class="row-main">' +
      `<div class="row-title">${esc(t.label || t.description || 'task')}</div>` +
      `<div class="row-meta"><span>${esc(t.name || 'background')}</span><span>running${at ? ' since ' + esc(at) : ''}</span></div></div>`;
    const stop = document.createElement('button');
    stop.className = 'ghost danger';
    stop.style.cssText = 'flex:0 0 auto;width:auto;padding:8px 14px';
    stop.textContent = 'Stop';
    stop.onclick = async () => {
      stop.disabled = true; stop.textContent = '…';
      const revert = () => { stop.disabled = false; stop.textContent = 'Stop'; };
      try {
        const d = await api('/api/task/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: state.open, index: t.index != null ? t.index : i }) });
        if (d && d.jobId) { uiJobs.set(d.jobId, { label: 'Stop', revert, after: openChips }); toast('Stopping…'); }
        else { toast('Task stopped'); openChips(); }
      } catch (e) { toast('Stop failed: ' + e.message, true); revert(); }
    };
    if (!t.fromTranscript) li.appendChild(stop);   // the Desktop list's index is what Stop presses
    ul.appendChild(li);
  });

  chips.forEach((c, i) => {
    const li = document.createElement('li');
    li.className = 'row';
    li.innerHTML = `<div class="row-main"><div class="row-title">${esc(c.title || c.text || 'task ' + (i + 1))}</div>` +
                   `<div class="row-meta"><span>${esc(c.tldr || c.description || c.subtitle || '')}</span></div></div>`;
    const go = chipStartButton(state.open, c.taskId ? c : { ...c, index: i }, openChips);
    li.appendChild(go);
    ul.appendChild(li);
  });

  if (!running.length && !chips.length) {
    ul.innerHTML = pending
      ? '<div class="empty">Checking the session…</div>'
      : '<div class="empty">Nothing running or offered here.</div>';
  }
}

// g1169: one chip per full-width row meant 15 attachments pushed the textbox and Send off the screen.
// The chips now sit in ONE row that scrolls sideways, under a "N files · Clear all" line; each chip
// keeps its own ×. The composer therefore never grows by more than two short rows.
const attsKey = (id) => 'baton.atts.' + id;
function loadAtts(id) {
  try { const a = JSON.parse(localStorage.getItem(attsKey(id)) || '[]'); return Array.isArray(a) ? a.filter(x => x && x.path) : []; } catch { return []; }
}
function saveAtts(id, atts) {
  if (!id) return;
  try {
    const keep = (atts || []).filter(a => a && a.path && !a.native).map(a => ({ name: a.name, path: a.path, size: a.size }));
    if (keep.length) localStorage.setItem(attsKey(id), JSON.stringify(keep)); else localStorage.removeItem(attsKey(id));
  } catch {}
}
// A file already attached (or on its way) is not added twice: a second share of the same photo, or the same
// share opened again, keeps one copy. Name + size is what the share sheet gives for the same file.
const sameFile = (a, f) => a && a.name === f.name && (a.size == null || f.size == null || a.size === f.size);
/** A queued message back into the box: the "@<path>" lines it travels with become attachments again. */
function requeueForEdit(m) {
  const lines = String(m.text || '').split('\n');
  let i = 0;
  while (i < lines.length && /^@\S/.test(lines[i])) i++;
  const paths = lines.slice(0, i).map(l => l.slice(1).trim()).concat((m.atts || []).filter(Boolean));
  for (const p of paths) if (!state.attachments.some(a => a.path === p)) state.attachments.push({ name: p.split(/[\\/]/).pop(), path: p, size: 0 });
  const box = $('input'), rest = lines.slice(i).join('\n');
  box.value = box.value.trim() ? rest + '\n' + box.value : rest;
  autosize(); renderAttachments(); box.focus();
}

function renderAttachments() {
  saveAtts(state.open, state.attachments);
  const wrap = $('attachments');
  wrap.innerHTML = '';
  const uploads = (state.uploads || []).filter(u => !u.cleared);
  const total = state.attachments.length + uploads.length;
  wrap.classList.toggle('hidden', !total);
  if (total > 1) {
    const going = uploads.filter(u => !u.failed).length, failed = uploads.filter(u => u.failed).length;
    const head = document.createElement('div');
    head.className = 'att-head';
    head.innerHTML = '<span>' + total + ' files' + (going ? ' · ' + going + ' uploading' : '') + (failed ? ' · ' + failed + ' failed' : '') +
      '</span><button type="button" class="att-clear">Clear all</button>';
    head.querySelector('button').onclick = () => {
      state.attachments = [];
      state.uploads = uploads.filter(u => !u.failed);    // in flight: finish quietly and are dropped, not attached
      state.uploads.forEach(u => { u.cleared = true; });
      renderAttachments();
    };
    wrap.appendChild(head);
  }
  const strip = document.createElement('div');
  strip.className = 'att-strip';
  wrap.appendChild(strip);
  uploads.forEach(u => {
    const el = document.createElement('span');
    el.className = 'att uploading' + (u.failed ? ' failed' : '');
    const pct = u.total ? Math.round((u.loaded / u.total) * 100) : 0;
    el.innerHTML = (u.failed ? '' : '<span class="upspin"></span> ') + esc(u.name) +
      ' <b>' + (u.failed ? 'failed — tap to retry' : u.waiting ? 'waiting for the PC, retrying…' : pct + '%') + '</b>' +
      (u.failed ? ' <button aria-label="Remove">×</button>' : '');
    if (u.failed) {
      el.onclick = (e) => { if (e.target.tagName === 'BUTTON') return; uploadOne(u.file, u); };
      el.querySelector('button').onclick = () => { const i = state.uploads.indexOf(u); if (i >= 0) state.uploads.splice(i, 1); renderAttachments(); };
    }
    strip.appendChild(el);
  });
  state.attachments.forEach((a) => {
    const el = document.createElement('span');
    el.className = 'att';
    el.title = a.name;
    el.innerHTML = `<span class="att-name">📎 ${esc(a.name)}</span> <button aria-label="Remove ${esc(a.name)}">×</button>`;
    el.querySelector('button').onclick = () => { const i = state.attachments.indexOf(a); if (i >= 0) state.attachments.splice(i, 1); renderAttachments(); };
    strip.appendChild(el);
  });
}

const UPLOAD_RETRY_MS = 10 * 60000;
function uploadOne(f, rec) {
  if (!rec) { rec = { name: f.name, file: f, loaded: 0, total: f.size || 0, failed: false, attempt: 0 }; state.uploads.push(rec); }
  // 17-Dec (Ajay, C10: a screenshot upload failed while the PC was restarting): three tries in four seconds gave up before the PC
  // was back. A refusal that cannot change (too large, not allowed) stops at once; anything else keeps retrying with a growing
  // pause for 10 minutes, shown as "waiting for the PC", and a tap on a failed one starts a fresh 10 minutes.
  if (rec.failed || !rec.t0) { rec.t0 = Date.now(); rec.attempt = 0; }
  rec.failed = false; rec.attempt = (rec.attempt || 0) + 1;
  renderAttachments();
  const done = () => {
    const i = state.uploads.indexOf(rec);
    if (i >= 0) state.uploads.splice(i, 1);
    renderAttachments();
  };
  const fail = (status) => {
    const final = status >= 400 && status < 500 && status !== 408 && status !== 429;
    if (!final && Date.now() - rec.t0 < UPLOAD_RETRY_MS) {
      rec.waiting = true; rec.loaded = 0; renderAttachments();
      const wait = Math.min(30000, 1500 * 2 ** Math.min(rec.attempt - 1, 5)) * (0.8 + Math.random() * 0.4);
      rec.retryTimer = setTimeout(() => { rec.retryTimer = null; if (!rec.cleared && state.uploads.includes(rec)) uploadOne(f, rec); }, wait);
      return;
    }
    rec.waiting = false; rec.failed = true; rec.loaded = 0; renderAttachments();
    toast('Upload failed: ' + f.name + ' — tap it to retry', true);
  };
  return new Promise((resolveOuter) => {
    if (!rec.resolve) rec.resolve = resolveOuter; else resolveOuter(undefined);
    const resolve = (v) => { if (v === false && !rec.failed) return; rec.resolve(v); };
    const x = new XMLHttpRequest();
    // g1630: no cap on the whole transfer (a 60 s one cut off long recordings on a phone link); it is
    // abandoned only when it STALLS — no bytes moving for 90 s.
    x.timeout = 0;
    let lastMove = Date.now();
    const stall = setInterval(() => { if (Date.now() - lastMove > 90000) { clearInterval(stall); x.abort(); fail(0); resolve(false); } }, 5000);
    x.addEventListener('loadend', () => clearInterval(stall));
    x.open('POST', '/api/upload');
    x.setRequestHeader('X-Filename', f.name);
    x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.withCredentials = true;
    x.upload.onprogress = (e) => {
      rec.loaded = e.loaded; rec.total = e.total || rec.total; lastMove = Date.now(); rec.waiting = false;
      renderAttachments();
    };
    x.onload = () => {
      let d = null;
      try { d = JSON.parse(x.responseText); } catch {}
      if (x.status >= 200 && x.status < 300 && d && d.path) {
        if (!rec.cleared && !state.attachments.some(a => sameFile(a, f))) state.attachments.push({ name: f.name, path: d.path, size: f.size });   // "Clear all" while it was in flight
        rec.waiting = false;
        done();
        resolve(true);
      } else { fail(x.status); resolve(false); }
    };
    x.onerror = () => { fail(0); resolve(false); };
    x.ontimeout = () => { fail(0); resolve(false); };
    x.send(f);
  });
}

// 22-Oct: 20 shared photos went up all at once and the PC's server stalled for ~40 s (his next open was slow). At
// most UPLOAD_PARALLEL go at a time; the rest wait their turn (each still shows in the strip).
const UPLOAD_PARALLEL = 3;
async function uploadFiles(files) {
  const todo = [];
  for (const f of files) {
    if (f.size > 95 * 1024 * 1024) { toast(`${f.name} is over 95 MB, the most one upload can carry — share it by Google Drive instead`, true); continue; }
    if (state.attachments.some(a => sameFile(a, f)) || (state.uploads || []).some(u => !u.cleared && sameFile(u.file || u, f)) || todo.some(g => sameFile(g, f))) continue;
    todo.push(f);
  }
  const out = new Array(todo.length);
  const recs = todo.map(f => ({ name: f.name, file: f, loaded: 0, total: f.size || 0, failed: false, attempt: 0 }));
  state.uploads.push(...recs);
  renderAttachments();
  let next = 0;
  const lane = async () => { while (next < todo.length) { const i = next++; out[i] = recs[i].cleared ? true : await uploadOne(todo[i], recs[i]); } };
  await Promise.all(Array.from({ length: Math.min(UPLOAD_PARALLEL, todo.length) }, lane));
  return out;
}

async function send(target) {
  if (state.sending) { toast('Still waiting for the upload — your message goes as soon as it finishes.'); return; }
  if (target && target.id && target.text && target.id === state.open) {   // "Send again" on a held message
    obAdd(target.id, target.text, []); renderLog(state.messages, true); return obFlush();
  }
  if (target && target.id && target.id !== state.open) {
    if (target.text) { $('input').value = target.text; autosize(); }
    return sendTo(target.id, target.text || $('input').value.trim(), []);
  }
  if (!state.open) return toast('Pick a session first', true);
  // A question card is open: the first tap ARMS the button (it reads "Send?" for 5 s) instead of only
  // showing a toast he may miss, which left the text sitting in the box (28-Oct).
  if (state.question && !state.question.wrap && !(state.sentDismissWarning && Date.now() < state.sentDismissWarning)) {
    state.sentDismissWarning = Date.now() + 5000;
    armSendButton(5000);
    return toast('A question is open — sending will DISMISS it. Tap Send again to send.', true);
  }
  state.sentDismissWarning = 0; armSendButton(0);
  let text = $('input').value.trim();

  const failedUps = state.uploads.filter(u => u.failed);
  if (failedUps.length) {
    return toast(failedUps.length + ' upload' + (failedUps.length > 1 ? 's' : '') + ' failed — tap to retry, or × to send without.', true);
  }
  if (state.uploads.length) {
    state.sending = true;
    $('btn-send').disabled = true;
    toast('Waiting for ' + state.uploads.length + ' upload' + (state.uploads.length > 1 ? 's' : '') + '…');
    const deadline = Date.now() + 120000;
    while (state.uploads.length && Date.now() < deadline) await new Promise(r => setTimeout(r, 200));
    $('btn-send').disabled = false;
    state.sending = false;
    if (state.uploads.length) return toast('Uploads did not finish — nothing was sent.', true);
  }

  const atts = state.attachments.filter(a => !a.native).map(a => a.path);
  const quotes = loadQuotes(state.open);
  // A batch of replies to selected words carries his words in the chips, so an empty box can still send it.
  const noted = quotes.some(q => String(q.note || '').trim());
  if (!text && !atts.length && !noted) {
    if (quotes.length) {
      toast('Type your reply first.');
      const empty = document.querySelector('#quotes .qnote');
      (empty || $('input')).focus();
    }
    return;
  }

  const id = state.open;
  if (quotes.length) text = composeReply(quotes, text);
  obAdd(id, text, atts);                 // in the outbox (localStorage) before the box is touched
  $('input').value = ''; clearDraft(id);
  saveQuotes(id, []); renderQuotes();
  try {
    autosize();
    state.attachments = []; renderAttachments();
    state.liveSuggestion = null;
    renderSuggestion(state.meta);
    renderLog(state.messages, true);
  } catch (e) { clientLog('send render: ' + (e && e.message)); }
  obFlush();
}

/* ---- The phone's outbox (g1588) -------------------------------------------------------------
   "When I send one message while the app is in error state, it gets queued. But then as soon as another
   message is sent, the first message gets lost." The phone held ONE pending message, in memory: the next
   send replaced it and closing the app dropped it. Every message now goes into an outbox in localStorage
   first (kept across app exits, in order, never overwritten) and leaves it only when the PC says it
   reached Claude: its sendresult, or the server's record for its cmid. A session's next message waits for
   the one before it, so they arrive in the order he typed them. Every try carries the same cmid, and the
   server never types one cmid twice (mobile/index.js), so a lost answer cannot become a double send. */
const OB_KEY = 'relaymote.outbox.v1';
const obRead = () => { try { const a = JSON.parse(localStorage.getItem(OB_KEY) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; } };
let obItems = obRead();
// A send in flight when the app was closed is unknown: it is asked about, or sent again, on the next open.
for (const it of obItems) if (it.state === 'sending') it.state = 'waiting';
function obSave() { try { localStorage.setItem(OB_KEY, JSON.stringify(obItems)); } catch {} }
window.addEventListener('storage', (ev) => { if (ev.key === OB_KEY) { obItems = obRead(); if (state.open) renderLog(state.messages, false); renderDeskState(); } });
function obAdd(sid, text, atts) {
  const it = { cmid: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), sid, text: text || '', atts: atts || [],
               at: Date.now(), state: 'new', tries: 0, next: 0, error: '' };
  obItems.push(it); obSave(); renderDeskState();
  return it;
}
const obFind = (cmid) => obItems.find(x => x.cmid === cmid);
function obRemove(cmid) { obItems = obItems.filter(x => x.cmid !== cmid); obSave(); }
// 24-Nov: a message waiting on a CONNECTION failure is tried again within 20 s (it was up to 60 s), whatever the count.
const obBackoff = (n, cap = 60000) => Math.min(cap, 3000 * Math.pow(2, Math.max(0, n - 1)));
function obRepaint(sid) { if (sid === state.open) renderLog(state.messages, false); renderDeskState(); }
const obNorm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
// What the outbox looks for in the transcript. Every reply to one message starts the same, so its START would call
// a new reply delivered on sight of the last one; its END is the part that is his.
function deliveryNeedle(t) {
  const n = String(t || '').replace(/\s+/g, ' ').trim();
  return n[0] === '>' || n.startsWith('<!-- reply') ? n.slice(-60) : n.slice(0, 60);
}
function obSeen(it, messages) {
  const want = deliveryNeedle(it.text);
  // A message the PC recovered and passed on arrives as a relayed (peer) turn: that is delivered too (29-Oct).
  return !!want && (messages || []).some(m => (m.role === 'user' || m.role === 'peer') && obNorm(m.text).includes(want));
}
const obInLog = (it) => it.sid === state.open && obSeen(it, state.messages);

let obRunning = false, obRunAt = 0, obTimer = null;
// 24-Nov (Ashwar: "Msgs stuck ... I force stopped the relaymote and reopen then it worked"). apiOnce stops its own timer
// once the response HEADERS arrive, so a body that never finishes (a phone that slept mid-request) left obPost pending for
// ever; obRunning stayed true, and every later flush (back online, app visible, stream open, the retry timer) returned at
// once. The queue sat dead, with the PC never told, until the app was force-stopped. Every send now has a hard limit; past
// it the message waits for its retry (the PC knows the cmid, so a late first answer cannot make a double send).
// 22-Dec (Ashwar: a frozen PC must say "not sent" in about 10 s): the text stays in the bubble, the retry reuses the cmid.
const OB_HARD_MS = 10000;
function obApi(path, opts) {
  let t;
  const cap = new Promise((_, rej) => { t = setTimeout(() => rej(Object.assign(new Error('timed out'), { conn: true, kind: 'timeout' })), OB_HARD_MS); });
  return Promise.race([apiOnce(path, opts), cap]).finally(() => clearTimeout(t));
}
async function obFlush(force) {
  // A forced flush (his Send now tap) takes over a run that has been going longer than any send can legitimately take.
  if (obRunning && !(force && Date.now() - obRunAt > 20000)) return;
  obRunning = true; obRunAt = Date.now();
  try {
    for (let guard = 0; guard < 100; guard++) {
      const heads = new Map();
      for (const it of obItems) if (!heads.has(it.sid)) heads.set(it.sid, it);
      const now = Date.now();
      const due = [...heads.values()].find(it => (it.state === 'new' || it.state === 'waiting') && now >= (it.next || 0));
      if (!due) break;
      if (!(await obPost(due))) break;      // the PC is not reachable: stop here, the timer tries again
    }
    for (const it of obItems.slice()) {
      if (it.state === 'accepted' && Date.now() - (it.acceptedAt || 0) > 45000 && Date.now() >= (it.next || 0)) await obAsk(it);
    }
  } finally { obRunning = false; obSchedule(); }
}
function obSchedule() {
  clearTimeout(obTimer);
  const at = obItems.map(it => it.state === 'stuck' ? Infinity
    : it.state === 'accepted' ? Math.max((it.acceptedAt || 0) + 45000, it.next || 0) : (it.next || 0));
  const t = at.length ? Math.min(...at) : Infinity;
  if (t !== Infinity) obTimer = setTimeout(obFlush, Math.max(500, t - Date.now()));
}

/** One try. true = the PC answered (go on to the next), false = it could not be reached. */
async function obPost(it) {
  if (it.pcFail && obInLog(it)) { obResult(it, { ok: true, confirmed: true }); return true; }
  it.state = 'sending'; it.tries++; obSave(); obRepaint(it.sid);
  try {
    const r = await obApi('/api/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, timeoutMs: OB_HARD_MS,
      body: JSON.stringify({ id: it.sid, text: it.text, attachments: it.atts || [], cmid: it.cmid }) });
    noteConnOk();
    if (r && r.already) { obResult(it, r.result || { ok: true }); return true; }
    it.state = 'accepted'; it.jobId = (r && r.jobId) || null; it.acceptedAt = Date.now(); it.error = ''; it.next = 0;
    obSave(); obRepaint(it.sid);
    return true;
  } catch (e) {
    if (e.message === 'signin-required') { it.state = 'waiting'; it.error = 'this phone needs pairing again'; obSave(); return false; }
    if (e.code === 'DESKTOP_RESTARTING') {   // not the message's fault: wait for Claude, do not count a failure (g1638)
      it.state = 'waiting'; it.error = 'Claude is restarting on the PC'; it.next = Date.now() + 10000; obSave(); obRepaint(it.sid); loadSessions(); return false;
    }
    obFailed(it, e.conn ? CONN_TITLE[e.kind].replace(/^Your/, 'your') : sendError(e.message), !!e.conn);
    if (e.conn) noteConnFail(e);
    return !e.conn;
  }
}
function obFailed(it, why, conn) {
  if (!conn) it.pcFail = (it.pcFail || 0) + 1;
  it.error = why;
  it.state = !conn && it.pcFail >= 3 ? 'stuck' : 'waiting';
  it.next = Date.now() + (conn ? obBackoff(it.tries, 20000) : obBackoff(it.pcFail * 3));
  obSave(); obRepaint(it.sid);
}
/** The PC's answer for one message: reached Claude (leaves the outbox), or failed there (tried again). */
function obResult(it, r) {
  if (!r.ok) {
    obFailed(it, sendError(r.error), false);
    if (String(r.error || '').includes('blocked-by-dialog')) checkPermission({ id: it.sid }, true);
    return;
  }
  obRemove(it.cmid);
  if (it.sid === state.open && !r.held) {
    state.pending = { sid: it.sid, text: it.text, atts: it.atts, status: r.confirmed ? 'sent' : r.delivery === 'pc-outbox' ? 'pc' : 'queued', held: !!r.held,
                      outboxId: r.outboxId || null, jobId: r.jobId || it.jobId, at: Date.now() };
  }
  if (r.delivery === 'queued') sendNowBlocked.delete(it.sid);
  if (!r.confirmed) checkOutbox();
  obRepaint(it.sid);
  setTimeout(obFlush, 0);   // that session's next message can go now
}
/** Accepted, and no result came back (the live stream was down): ask the PC what became of it. */
async function obAsk(it) {
  try {
    const d = await obApi('/api/send/status?cmid=' + encodeURIComponent(it.cmid), { timeoutMs: 12000 });
    noteConnOk();
    if (d.known && d.done && d.result) return obResult(it, d.result);
    if (d.known && d.running) { it.next = Date.now() + 15000; obSave(); return; }
    // The PC has no record of finishing it (it restarted mid-send): send again unless it already shows.
    if (obInLog(it)) return obResult(it, { ok: true, confirmed: true });
    it.state = 'waiting'; it.next = 0; obSave();
  } catch (e) { it.next = Date.now() + obBackoff(3, e.conn ? 20000 : 60000); obSave(); if (e.conn) noteConnFail(e); }
}
function obRetryNow(cmid) {
  const it = obFind(cmid);
  if (!it || it.state === 'sending' || it.state === 'accepted') return;
  it.state = 'waiting'; it.next = 0; it.pcFail = 0; obSave(); obRepaint(it.sid); obFlush(true);
}
/* 24-Nov (Ashwar: "Msgs stuck ... I force stopped the relaymote and reopen then it worked"; the app said "waiting to send - your PC can't be
   reached" while the PC was up). The moment the phone may have a network again (back online, app visible or focused, the live stream open,
   and every 20 s while anything waits) every waiting message and failed upload is tried NOW, not when its backoff ends, and no
   remembered "offline" answer is consulted first: the attempt itself is the probe. */
function obWake() {
  for (const it of obItems) if (it.state === 'waiting') it.next = 0;
  for (const u of (state.uploads || [])) if (u.failed && !u.cleared && u.file) { u.attempt = 0; uploadOne(u.file, u); }
  // an upload waiting out its pause (the PC was away) goes now: the network or the app is back
  for (const u of (state.uploads || [])) if (u.waiting && u.retryTimer && !u.cleared && u.file) { clearTimeout(u.retryTimer); u.retryTimer = null; uploadOne(u.file, u); }
  obFlush();
}
for (const [t, ev] of [[window, 'online'], [window, 'focus'], [window, 'pageshow'], [document, 'visibilitychange']]) {
  t.addEventListener(ev, () => { if (!document.hidden) obWake(); });
}
setInterval(() => { if (!document.hidden && (obItems.some(it => it.state === 'waiting' || it.state === 'new') || (state.uploads || []).some(u => u.failed && !u.cleared))) obWake(); }, 20000);
function obEdit(cmid) {
  const it = obFind(cmid);
  if (!it || it.state === 'sending' || it.state === 'accepted') return;
  obRemove(cmid);
  if (state.open === it.sid) {
    const cur = $('input').value.trim();
    // A reply goes back as it was composed: its quotes on chips, only his words in the box.
    const parts = splitQuotes(it.text);
    if (parts.quotes.length) { saveQuotes(it.sid, loadQuotes(it.sid).concat(parts.quotes)); renderQuotes(); it.text = parts.body; }
    $('input').value = cur ? it.text + '\n\n' + cur : it.text; autosize(); saveDraft(it.sid, $('input').value);
    state.attachments = (it.atts || []).map(x => ({ name: String(x).split(/[\\/]/).pop(), path: x }));
    renderAttachments();
  }
  obRepaint(it.sid);
}
function obDiscard(cmid) {
  const it = obFind(cmid);
  if (!it || it.state === 'sending' || it.state === 'accepted') return;
  if (!confirm('Discard this message? It has not been sent.')) return;
  obRemove(cmid); obRepaint(it.sid);
}

// Retires the SENT record once his message shows in the conversation. Never touches the box or the
// draft: what he is typing now is not what he sent (g1078).
function retireSpentDraft(messages) {
  const id = state.open;
  const sent = id && loadUnsent(id);
  if (!sent) return false;
  const n = (t) => String(t || '').replace(/\s+/g, ' ').trim();
  const want = n(sent).slice(0, 60);
  if (!want || !(messages || []).some(m => m.role === 'user' && n(m.text).includes(want))) return false;
  clearUnsent(id);
  return true;
}

async function sendTo(id, text, atts) {
  if (!text) return;
  obAdd(id, text, atts || []);
  toast('Sending to ' + (((state.rawSessions || []).find(x => x.id === id) || {}).title || 'that session'));
  // Sending does not move him (g780, 29-Sep: "after sending msg my screen moved"): at the bottom the
  // render follows to his bubble anyway; higher up, what he was reading stays where it is.
  clearDraft(id);
  if (state.open === id) { $('input').value = ''; autosize(); renderLog(state.messages, true); }
  obFlush();
}

function sendError(code) {
  const s = String(code == null || code === 'null' ? 'the desktop app did not respond' : code);
  if (s.includes('queued')) return 'A message is already queued in that session — wait for it.';
  if (s.includes('busy')) return 'Session is busy and would not accept a queued message.';
  if (s.includes('nav-lost')) return 'The app moved mid-send, so nothing was delivered. Try again.';
  if (s.includes('not-found')) return 'That session has no row in the desktop sidebar.';
  if (s.includes('no-editor')) return 'Could not reach the composer in the desktop app.';
  if (s.includes('too-long') || s.includes('MESSAGE_TOO_LONG')) return 'Message is enormous (over 2,000,000 characters) and was refused. Nothing was sent.';
  if (s.includes('blocked-by-dialog')) return 'A prompt in the desktop is covering the composer — answer it and this will send.';
  if (s.includes('covered')) return 'Something is floating over the composer in the desktop app.';
  if (s.includes('ambiguous-composer')) return 'The desktop had two panes open and the message was held back rather than risk the wrong one.';
  return 'Send failed: ' + s;
}

let sizing = false;
function autosize() {
  if (sizing) return;
  sizing = true;
  requestAnimationFrame(() => {
    sizing = false;
    const t = $('input');
    t.style.height = 'auto';
    t.style.height = Math.min(t.scrollHeight, 132) + 'px';
  });
}

function seg(container, values, current, onPick) {
  container.innerHTML = '';
  for (const v of values) {
    const b = document.createElement('button');
    b.textContent = v;
    b.className = current === v ? 'on' : '';
    b.onclick = async () => {
      [...container.children].forEach(c => { c.disabled = true; });
      try {
        // No toast here: onPick reports its own outcome. A blanket "<v> set" also fired after a pick
        // that had FAILED and toasted why, covering the true error with a false success (g1133).
        await onPick(v);
        setTimeout(() => { loadSessions(); reloadOpenChat(true); }, 1500);
      }
      catch (e) {
        const why = String(e.message || '');
        toast(/SESSION_RUNNING/.test(why)
          ? 'Not while the session is running — stop the turn first.'
          : 'Failed: ' + why, true);
      }
      finally { [...container.children].forEach(c => { c.disabled = false; }); }
    };
    container.appendChild(b);
  }
}

function usageBar(pct) {
  const p = Math.max(0, Math.min(100, Number(pct) || 0));
  const tone = p >= 90 ? 'hot' : p >= 70 ? 'warm' : '';
  return `<div class="ubar"><i class="${tone}" style="width:${p}%"></i></div>`;
}

function paintUsage(u, forThisSession) {
  const el = $('usage');
  if (!el) return;
  if (!u) { el.innerHTML = '<div class="empty">Could not read usage from the desktop just now. Reopen this sheet to try again.</div>'; return; }
  const rows = [];
  if (u.context) {
    rows.push(forThisSession
      ? `<div class="urow"><span>Context window</span><b>${esc(u.context.used)} / ${esc(u.context.total)}` +
        ` · ${u.context.pct}%</b></div>${usageBar(u.context.pct)}`
      : `<div class="urow"><span>Context window</span>` +
        `<button id="btn-usage-ctx" class="linkish">read this session’s</button></div>`);
  }
  if (u.fiveHour) {
    rows.push(`<div class="urow"><span>Session limit</span><b>${u.fiveHour.pct}%</b></div>` +
              usageBar(u.fiveHour.pct) +
              (u.fiveHour.resets ? `<div class="unote">${esc(u.fiveHour.resets)}</div>` : ''));
  }
  if (u.weekly) {
    rows.push(`<div class="urow"><span>Weekly · all models</span><b>${u.weekly.pct}%</b></div>` +
              usageBar(u.weekly.pct) +
              (u.weekly.resets ? `<div class="unote">${esc(u.weekly.resets)}</div>` : ''));
  }
  for (const m of u.weeklyModels || []) {
    rows.push(`<div class="urow"><span>Weekly · ${esc(m.name)}</span><b>${m.pct}%</b></div>` +
              usageBar(m.pct) +
              (m.resets ? `<div class="unote">${esc(m.resets)}</div>` : ''));
  }
  if (u.plan) rows.push(`<div class="unote">Plan · ${esc(u.plan)}</div>`);
  if (u.stale && u.at) {
    const mins = Math.max(1, Math.round((Date.now() - u.at) / 60000));
    const age = mins < 90 ? mins + ' min' : mins < 2880 ? Math.round(mins / 60) + ' h' : Math.round(mins / 1440) + ' d';
    rows.unshift(`<div class="unote">Last known, read ${age} ago. Claude Desktop could not be reached just now; it retries by itself.</div>`);
  }
  el.innerHTML = rows.join('') || '<div class="empty">No usage figures on screen.</div>';

  const b = document.getElementById('btn-usage-ctx');
  if (b) b.onclick = () => { b.textContent = 'reading…'; b.disabled = true; askUsage(state.open, false); };
}

function askUsage(id, panel) {
  const q = [];
  if (id) q.push('id=' + encodeURIComponent(id));
  if (panel) q.push('panel=1');
  api('/api/usage' + (q.length ? '?' + q.join('&') : ''))
    .catch(() => paintUsage(null));
}

function renderUsage() {
  const el = $('usage');
  if (el) el.innerHTML = '<div class="empty">Reading usage…</div>';
  askUsage(null, true);
}

async function renderDiag() {
  const el = $('diag');
  if (!el) return;
  const rows = [];
  const add = (ok, label, hint) => rows.push({ ok, label, hint });

  add(location.protocol === 'https:' || location.hostname === '127.0.0.1',
      'Secure context', 'Push and install need the https:// address');
  const standalone = window.matchMedia('(display-mode: standalone)').matches;
  add(standalone, 'Installed to home screen',
      standalone ? '' : 'Chrome menu -> Add to Home screen');

  const perm = (typeof Notification !== 'undefined') ? Notification.permission : 'unavailable';
  add(perm === 'granted', 'Notification permission: ' + perm,
      perm === 'denied'
        ? 'Chrome has BLOCKED this site. Tap the lock icon in the address bar -> Permissions -> Notifications -> Allow, then reload.'
        : perm === 'default' ? 'Tap the bell to grant it' : '');

  let sw = false, sub = false;
  if ('serviceWorker' in navigator) {
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      sw = !!(reg && reg.active);
      if (reg) sub = !!(await reg.pushManager.getSubscription());
    } catch {}
  }
  add(sw, 'Service worker active', sw ? '' : 'Reload once; it registers on load');
  add(sub, 'Push subscription', sub ? '' : 'Tap the bell after granting permission');

  add(!!(state.boot && state.boot.cdp), 'Desktop link (port 6665)',
      (state.boot && state.boot.cdp) ? '' : 'Claude Desktop debugger unreachable - every write will fail');

  el.innerHTML = rows.map(r =>
    `<div class="drow ${r.ok ? 'good' : 'bad'}"><b>${r.ok ? '✓' : '✗'}</b>` +
    `<span>${esc(r.label)}${r.hint && !r.ok ? `<i>${esc(r.hint)}</i>` : ''}</span></div>`).join('');

  let cfg = null;
  try { cfg = await api('/api/notify-config'); } catch {}
  if (!cfg) return;
  const notif = cfg.notifications || {};
  const route = cfg.route ? cfg.route + (cfg.push ? '' : '. Tap the bell to subscribe, or set a backup channel in Settings › Notifications.')
              : cfg.push ? `web push (${cfg.push} subscription${cfg.push > 1 ? 's' : ''})`
              : 'nowhere — no push subscription. Tap the bell to subscribe.';
  const sw2 = (k, label, on) =>
    `<label class="drow toggle"><input type="checkbox" data-k="${k}"${on ? ' checked' : ''}>` +
    `<span>${label}</span></label>`;
  el.insertAdjacentHTML('beforeend',
    `<div class="drow note"><span>Alerts go out over ${esc(route)}</span></div>` +
    (cfg.contact && cfg.contact.placeholder ? `<div class="drow bad"><b>✗</b><span>No push contact set<i>Settings › Notifications: Apple may refuse push without a real mailto: address</i></span></div>` : '') +
    sw2('enabled', 'Send me alerts', notif.enabled !== false) +
    sw2('awaiting', 'When a session needs an answer (yellow)', notif.awaiting !== false) +
    sw2('done', 'When a session finishes (blue)', notif.done !== false));

  el.querySelectorAll('input[data-k]').forEach(cb => {
    cb.onchange = async () => {
      try {
        await api('/api/notify-config', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ [cb.dataset.k]: cb.checked }),
        });
        toast('Saved');
      } catch (e) { cb.checked = !cb.checked; toast('Could not save: ' + e.message, true); }
    };
  });
}

function openSheet() {
  const m = state.meta;
  if (!m) return toast('Pick a session first', true);
  $('sheet-title').textContent = m.title;
  $('sheet-cwd').textContent = m.cwd || '(unknown)';
  $('btn-cancel-run').hidden = !m.running;
  $('btn-cancel-run').disabled = false;
  const pick = (endpoint, field, op) => async (v) => {
    const was = m[field];
    if (field === 'model' && was && !sameModel(was, v)) {
      const go = await confirmModelSwitch(was, v);
      if (!go) { openSheet(); return; }
    }
    tierOverride = { id: m.id,
      model: field === 'model' ? v : (tierOverride && tierOverride.id === m.id ? tierOverride.model : null),
      effort: field === 'effort' ? v : (tierOverride && tierOverride.id === m.id ? tierOverride.effort : null),
      until: Date.now() + 20000 };
    m[field] = v; renderHeader(m); openSheet();
    if (field === 'model') {
      const note = document.getElementById('seg-model-note');
      if (note) {
        note.textContent = 'Recorded: ' + shortModel(v) + ' — applies from the next turn.' +
                           (m.running ? ' This turn stays on ' + shortModel(was) + '.' : '');
        note.style.display = '';
      }
      _tierSeq++;
    }
    // A failure puts back the value AND the pending override: the sheet prefers the override for 20 s,
    // so reverting the value alone left the picker on the change that had failed (g1133).
    const undo = () => {
      m[field] = was;
      if (tierOverride && tierOverride.id === m.id) tierOverride[field] = was;
      renderHeader(m); openSheet();
    };
    try {
      const d = await api(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: m.id, [field]: v }) });
      // g1133: effort answers at once with what Desktop now holds; the server keeps showing that value
      // until Desktop's file catches up, so nothing snaps back.
      if (d && d.sync) {
        m[field] = d[field] || v;
        if (tierOverride && tierOverride.id === m.id) tierOverride[field] = m[field];
        if (state.meta && state.meta.id === m.id) state.meta[field] = m[field];
        renderHeader(m); openSheet();
        toast(d.unchanged ? op + ' already ' + m[field] : op + ' set to ' + m[field]);
        return;
      }
      if (d && d.jobId) uiJobs.set(d.jobId, {
        label: op,
        done: (r) => r.pending
          ? (op + ' recorded — applies from the next turn' + (r.was ? ' (this turn stays on ' + shortModel(r.was) + ')' : ''))
          : (r.unchanged ? op + ' already ' + String(v) : op + ' set'),
        after: () => { setTimeout(() => renderTier(m), 600); },
        onFail: (r) => { toast(op + ' not changed: ' + (r.note || r.error || 'unknown'), true); return true; },
        revert: () => { undo(); },
      });
    } catch (e) {
      toast(op + ' failed: ' + e.message, true);
      undo();
    }
  };
  const ov = (tierOverride && tierOverride.id === m.id && Date.now() < tierOverride.until) ? tierOverride : null;
  const modelShown = (ov && ov.model) || m.model;
  const effortShown = (ov && ov.effort) || m.effort;
  seg($('seg-model'), state.boot.models, pickByFamily(state.boot.models, modelShown),
      pick('/api/model', 'model', 'Model'));
  const canEffort = MODEL_HAS_EFFORT(modelId(modelShown));
  seg($('seg-effort'), state.boot.efforts, canEffort ? effortShown : null,
      pick('/api/effort', 'effort', 'Effort'));
  [...$('seg-effort').children].forEach(c => { c.disabled = !canEffort; });
  let en = document.getElementById('seg-effort-note');
  if (!en) {
    en = document.createElement('div');
    en.id = 'seg-effort-note';
    en.className = 'seg-note';
    $('seg-effort').insertAdjacentElement('afterend', en);
  }
  en.textContent = canEffort ? '' : 'Haiku does not offer an effort setting.';
  en.style.display = canEffort ? 'none' : '';
  renderTier(m);
  renderFast(m);
  showSheet($('sheet'));
  renderUsage();
  renderDiag();
}

let _tierSeq = 0;
function confirmModelSwitch(from, to) {
  let noask = false;
  try { noask = localStorage.getItem('baton.model-switch-noask') === '1'; } catch {}
  if (noask) return Promise.resolve(true);
  return new Promise((resolve) => {
    let box = $('confirm');
    if (!box) { box = document.createElement('div'); box.id = 'confirm'; box.className = 'confirm hidden'; document.body.appendChild(box); }
    const fromL = prettyModel(from), toL = prettyModel(to);
    box.innerHTML = '<div class="confirm-body" role="dialog" aria-modal="true" aria-label="Switch model?">' +
      '<h3>Switch model?</h3>' +
      '<p>This session is cached for ' + esc(fromL) + '. Switching to ' + esc(toL) +
      ' means Claude re-reads the whole session on your next message, which uses more of your limit.</p>' +
      '<label class="confirm-noask"><input type="checkbox" id="confirm-noask"> Don\u2019t ask again</label>' +
      '<div class="confirm-acts"><button type="button" class="primary" id="confirm-yes">Switch model</button>' +
      '<button type="button" class="linkish" id="confirm-no">Cancel</button></div></div>';
    box.classList.remove('hidden');
    const done = (ok) => {
      if (ok) { try { if ($('confirm-noask').checked) localStorage.setItem('baton.model-switch-noask', '1'); } catch {} }
      box.classList.add('hidden'); box.innerHTML = '';
      resolve(ok);
    };
    $('confirm-yes').onclick = () => done(true);
    $('confirm-no').onclick = () => done(false);
    box.onclick = (ev) => { if (ev.target === box) done(false); };
  });
}
function prettyModel(m) {
  const sm = shortModel(m);
  if (/^[A-Z]/.test(sm)) return sm;
  return sm.replace(/\[.*$/, '').split('-').map((w, i) => i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w).join(' ');
}

let tierOverride = null;
async function renderTier(m) {
  const seq = ++_tierSeq;
  const box = $('seg-model');
  let note = document.getElementById('seg-model-note');
  if (!note) {
    note = document.createElement('div');
    note.id = 'seg-model-note';
    note.className = 'seg-note';
    box.insertAdjacentElement('afterend', note);
  }
  let d;
  try { d = await api('/api/tier?id=' + encodeURIComponent(m.id)); } catch { return; }
  if (seq !== _tierSeq || !d || !d.ok || !state.meta || state.meta.id !== m.id) return;
  tierOverride = { id: m.id, model: d.recorded || null, effort: d.effortLabel || null, until: Date.now() + 20000 };
  if (d.recorded) {
    m.model = d.recorded;
    // Exactly ONE button: the one pickByFamily resolves (exact id; a bare alias -> first of its family).
    const hit = pickByFamily([...box.children].map(b => b.textContent), d.recorded);
    [...box.children].forEach(b => b.classList.toggle('on', b.textContent === hit));
  }
  if (d.effortLabel) {
    m.effort = d.effortLabel;
    [...$('seg-effort').children].forEach(b => b.classList.toggle('on', b.textContent === d.effortLabel));
  }
  if (d.modelPending) {
    note.textContent = 'Recorded: ' + shortModel(d.recorded) + ' — applies from the next turn. ' +
                       'The last turn ran on ' + shortModel(d.applied) + '.';
    note.style.display = '';
  } else {
    note.textContent = '';
    note.style.display = 'none';
  }
}

async function renderAccountSwitch() {
  const el = $('acctswitch');
  if (!el) return;
  let d;
  try { d = await api('/api/account-switch'); } catch { return; }
  const q = d && d.pending;
  if (!q) { el.classList.add('hidden'); el.innerHTML = ''; return; }
  const to = esc(q.toAccount || String(q.to).split('/')[0].slice(0, 8));
  const from = esc(q.fromAccount || String(q.from).split('/')[0].slice(0, 8));
  el.innerHTML =
    `<div class="bk-head">You switched Claude account</div>` +
    `<div class="bk-text">Claude Desktop is now on <b>${to}</b> (it was ${from}).\n${esc(d.note || '')}</div>` +
    `<div class="seg" id="acct-seg" style="margin-top:8px">` +
      `<button data-a="dismiss">Leave it</button>` +
      `<button data-a="transfer">Carry the chats over</button>` +
    `</div>`;
  el.classList.remove('hidden');
  el.querySelectorAll('#acct-seg button').forEach(b => {
    b.onclick = async () => {
      el.querySelectorAll('#acct-seg button').forEach(x => { x.disabled = true; });
      try {
        const r = await api('/api/account-switch', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ answer: b.dataset.a }),
        });
        if (!r || !r.ok) throw new Error((r && (r.message || r.error)) || 'not recorded');
        toast(b.dataset.a === 'transfer'
          ? (d.transferToast || 'Recorded.')
          : 'Recorded — leaving both accounts as they are.');
        renderAccountSwitch();
      } catch (e) {
        toast('Not recorded: ' + e.message, true);
        el.querySelectorAll('#acct-seg button').forEach(x => { x.disabled = false; });
      }
    };
  });
}

let _fastSeq = 0;

const MODEL_HAS_FAST = (m) => /^opus/i.test(String(m || ''));

function fastNoteEl() {
  let n = document.getElementById('seg-fast-note');
  if (!n) {
    n = document.createElement('div');
    n.id = 'seg-fast-note';
    n.className = 'seg-note';
    $('seg-fast').insertAdjacentElement('afterend', n);
  }
  return n;
}

function paintFast(m, d) {
  const box = $('seg-fast');
  const note = fastNoteEl();
  const asked = (d.pendingAsk === true || d.pendingAsk === false) ? d.pendingAsk : null;
  const family = modelFamily(m.model);
  const wrongModel = !!family && !MODEL_HAS_FAST(family);
  const usable = !!d.loaded;
  const shown = asked !== null ? (asked ? 'On' : 'Off')
              : d.loaded ? (d.on ? 'On' : 'Off')
              : null;
  box.innerHTML = '';
  for (const v of ['Off', 'On']) {
    const b = document.createElement('button');
    b.textContent = v;
    b.className = shown === v ? 'on' : '';
    b.disabled = !!d.busy || !usable;
    b.onclick = () => setFast(m, v === 'On');
    box.appendChild(b);
  }
  const why = d.note || d.message || '';
  const bits = [];
  if (d.busy) bits.push('Asking Claude Desktop…');
  else if (asked !== null) bits.push('Asked for ' + (asked ? 'on' : 'off') + ' — Claude confirms it at the next turn.');
  if (why) bits.push(why);
  else if (!d.busy && asked === null && usable) {
    bits.push(d.on ? 'On — same model, faster output.' : 'Off — sessions run at normal speed.');
  }
  if (!d.busy && d.loaded) {
    bits.push('One switch for every session.' +
      (wrongModel ? ' It only speeds up Opus, and this session is on ' + shortModel(m.model) + '.' : ''));
  }
  note.textContent = bits.join(' ');
  note.style.display = note.textContent ? '' : 'none';
}

async function renderFast(m) {
  const seq = ++_fastSeq;
  paintFast(m, { busy: true });
  let d;
  try { d = await api('/api/fast?id=' + encodeURIComponent(m.id)); }
  catch (e) {
    if (seq === _fastSeq) paintFast(m, { note: 'Could not read fast mode: ' + e.message });
    return;
  }
  if (seq !== _fastSeq || !state.meta || state.meta.id !== m.id) return;
  if (!d.ok) { paintFast(m, { note: d.message || ('Could not read fast mode (' + (d.error || 'unknown') + ').') }); return; }
  paintFast(m, d);
}

async function setFast(m, want) {
  const seq = ++_fastSeq;
  paintFast(m, { busy: true, pendingAsk: want, loaded: true });
  let d;
  try {
    d = await api('/api/fast', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: m.id, fast: want }),
    });
  } catch (e) {
    toast('Fast mode failed: ' + e.message, true);
    renderFast(m);
    return;
  }
  const mine = () => seq === _fastSeq && state.meta && state.meta.id === m.id;
  if (!d || !d.jobId) { renderFast(m); return; }
  uiJobs.set(d.jobId, {
    label: 'Fast mode',
    done: (r) => r.confirmed
      ? ('Fast mode is ' + (r.on ? 'on' : 'off'))
      : ('Fast mode ' + (r.asked ? 'on' : 'off') + ' — confirms at the next turn'),
    after: (r) => {
      if (!mine()) return;
      paintFast(m, Object.assign({}, r, { pendingAsk: r.confirmed ? null : r.asked }));
    },
    onFail: (r) => { toast(r.note || r.error || 'Fast mode could not be changed', true); return true; },
    revert: () => { if (mine()) renderFast(m); },
  });
}

function b64ToU8(b64) {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, c => c.charCodeAt(0));
}
const sameKey = (sub, key) => {
  if (!sub || !sub.options || !sub.options.applicationServerKey) return false;
  const a = new Uint8Array(sub.options.applicationServerKey), b = b64ToU8(key);
  return a.length === b.length && a.every((v, i) => v === b[i]);
};

async function subscribePush(quiet) {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || typeof Notification === 'undefined') return { ok: false, reason: 'unsupported' };
  if (Notification.permission === 'denied') return { ok: false, reason: 'denied' };
  if (quiet && Notification.permission !== 'granted') return { ok: false, reason: 'not-granted' };
  if (!quiet) {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') return { ok: false, reason: 'not-granted' };
  }
  let reg;
  try {
    reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
  } catch (e) { return { ok: false, reason: 'sw-failed', detail: e.message }; }
  const key = state.boot && state.boot.vapid;
  if (!key) return { ok: false, reason: 'no-vapid-key' };

  const existing = await reg.pushManager.getSubscription();
  if (existing && !sameKey(existing, key)) {
    await existing.unsubscribe();
    if (!quiet) toast('Replacing old subscription…');
  }
  const sub = (existing && sameKey(existing, key))
    ? existing
    : await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToU8(key) });

  await api('/api/push/subscribe', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign(sub.toJSON(), { as: (() => { try { return localStorage.getItem('baton.principal') || ''; } catch { return ''; } })() })),
  });
  const bell = $('btn-bell'); if (bell) bell.classList.add('on');
  return { ok: true, endpoint: sub.endpoint };
}

// 24-Oct: Sagar's phone never tapped the bell, and 124 of his alerts went nowhere without him knowing. When the
// server says this phone's person has no phone subscribed, the list opens with one button that turns them on
// (permission needs a tap, so it cannot be done for him). "Later" hides it for a day.
const PUSHNAG_KEY = 'baton.pushnag.until';
function pushNagText(pf, perm) {
  const m = (pf && pf.missed) || {};
  const since = m.since ? new Date(m.since).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '';
  const head = m.n > 0 ? `${m.n} alert${m.n === 1 ? '' : 's'} for you reached no phone${since ? ' since ' + since : ''}`
                       : 'Notifications are off for you';
  const how = perm === 'denied'
    ? 'Chrome has blocked them for this site: tap the lock icon in the address bar → Permissions → Notifications → Allow, then reload.'
    : 'Turn them on to hear when a session finishes or needs your answer.';
  return { head, how, button: perm !== 'denied' };
}
function renderPushNag() {
  const el = $('pushnag');
  if (!el) return;
  const pf = state.boot && state.boot.pushFor;
  let until = 0; try { until = Number(localStorage.getItem(PUSHNAG_KEY) || 0); } catch {}
  const can = 'serviceWorker' in navigator && 'PushManager' in window && typeof Notification !== 'undefined';
  if (!pf || pf.subscribed || !can || Date.now() < until) { el.hidden = true; el.innerHTML = ''; return; }
  const t = pushNagText(pf, Notification.permission);
  el.hidden = false;
  el.innerHTML = `<b>${esc(t.head)}</b><span>${esc(t.how)}</span><div class="pn-acts">` +
    (t.button ? '<button class="pn-on">Turn on notifications</button>' : '') + '<button class="linkish pn-later">Later</button></div>';
  const on = el.querySelector('.pn-on');
  if (on) on.onclick = async () => {
    await enablePush();
    if (Notification.permission === 'granted') { pf.subscribed = true; renderPushNag(); }
    else renderPushNag();
  };
  el.querySelector('.pn-later').onclick = () => {
    try { localStorage.setItem(PUSHNAG_KEY, String(Date.now() + 24 * 3600e3)); } catch {}
    renderPushNag();
  };
}

async function enablePush() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
    return toast(location.protocol === 'https:' ? 'This browser cannot do push.'
      : 'Push needs the https:// address, not this one.', true);
  }
  try {
    const r = await subscribePush(false);
    if (!r.ok) {
      if (r.reason === 'denied') return toast('Chrome has blocked notifications for this site. Tap the lock icon in the address bar → Permissions → Notifications → Allow, then reload.', true);
      if (r.reason === 'not-granted') return toast('Notification permission was not granted', true);
      if (r.reason === 'sw-failed') return toast('Service worker failed: ' + r.detail, true);
      return toast('Push failed: ' + r.reason, true);
    }
    await api('/api/push/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    toast('Notifications on — a test one should arrive now');
  } catch (e) { toast('Push failed: ' + e.message, true); }
}

function showSheet(el) {
  if (!navQuiet && el.classList.contains('hidden')) navRecord();
  enableSwipeToClose(el);
  el.dataset.returnFocus = document.activeElement && document.activeElement.id || '';
  el.classList.remove('hidden');
  const first = el.querySelector('button, [href], input, select, textarea');
  if (first) first.focus();
}
function hideSheet(el) {
  el.classList.add('hidden');
  const back = el.dataset.returnFocus && $(el.dataset.returnFocus);
  if (back) back.focus();
}

// Swipe down to close starts ONLY on the sheet's top bar, never in its content. The bar is sticky and is
// built here from the sheet's .grab, with an X that closes through navBack(). The earlier rule let the
// content start the drag once it was scrolled to the top, and an ordinary scroll-up then closed the
// Board: its list scrolls inside #board-list, which is not the sheet body.
function enableSwipeToClose(sheet) {
  const body = sheet.querySelector('.sheet-body');
  if (!body || body.dataset.swipeWired) return;
  body.dataset.swipeWired = '1';
  let y0 = 0, t0 = 0, dy = 0, active = false;

  let bar = body.querySelector(':scope > .sheet-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'sheet-bar';
    const grab = body.querySelector(':scope > .grab') || Object.assign(document.createElement('div'), { className: 'grab' });
    bar.appendChild(grab);
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'sheet-x'; x.setAttribute('aria-label', 'Close'); x.textContent = '\u2715';
    x.onclick = () => navBack();
    bar.appendChild(x);
    body.insertBefore(bar, body.firstChild);
  }
  // Only the bar, and never its X: a button must stay a button.
  const canStart = (target) => !!target.closest('.sheet-bar') && !target.closest('button');

  bar.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || !canStart(e.target)) { active = false; return; }
    active = true; y0 = e.touches[0].clientY; t0 = Date.now(); dy = 0;
    body.style.transition = 'none';
  }, { passive: true });

  bar.addEventListener('touchmove', (e) => {
    if (!active) return;
    dy = e.touches[0].clientY - y0;
    if (dy <= 0) { body.style.transform = ''; return; }
    body.style.transform = 'translateY(' + (dy < 140 ? dy : 140 + (dy - 140) * 0.35) + 'px)';
  }, { passive: true });

  const end = () => {
    if (!active) return;
    active = false;
    body.style.transition = 'transform .22s ease';
    const v = dy / Math.max(1, Date.now() - t0);
    if (dy > 110 || (dy > 40 && v > 0.55)) {
      body.style.transform = 'translateY(100%)';
      setTimeout(() => { navBack(); body.style.transition = ''; body.style.transform = ''; }, 200);
    } else {
      body.style.transform = '';
    }
    dy = 0;
  };
  bar.addEventListener('touchend', end, { passive: true });
  bar.addEventListener('touchcancel', end, { passive: true });
}
document.querySelectorAll('.sheet').forEach(enableSwipeToClose);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (visibleSheetId() || $('drawer').classList.contains('open')) navBack();
});
// Ctrl+Enter (Cmd+Enter on a Mac) sends from any box that sends; plain and Shift+Enter keep their
// newline (17-Oct, PC browser). One handler, by the box's own send button, so it can never send twice.
const SEND_BY_BOX = { 'input': 'btn-send', 'answer-text': 'answer-send', 'new-prompt': 'btn-create' };
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.isComposing) return;
  const t = e.target;
  const btn = t && (SEND_BY_BOX[t.id] ? $(SEND_BY_BOX[t.id]) : t.classList && t.classList.contains('qother') ? $('q-send') : null);
  if (!btn) return;
  e.preventDefault(); e.stopPropagation();
  if (e.repeat || btn.disabled) return;
  btn.click();
}, true);

$('btn-menu').onclick = () => drawer(true);
$('btn-close-drawer').onclick = () => navBack();
$('scrim').onclick = () => navBack();
$('btn-bell').onclick = enablePush;
// Log out: drop what this browser keeps (service worker, caches, local settings), then the /logout page (its Continue
// is the confirmation) ends the Baton and Cloudflare Access sessions. The next visit asks for the emailed code again.
if ($('btn-logout')) $('btn-logout').onclick = async () => {
  try { for (const r of (await navigator.serviceWorker?.getRegistrations?.()) || []) await r.unregister(); } catch {}
  try { for (const k of (await caches.keys())) await caches.delete(k); } catch {}
  try { localStorage.clear(); sessionStorage.clear(); } catch {}
  location.replace('/logout');
};
$('btn-cfg').onclick = openSheet;
$('chat-sub').onclick = openSheet;
$('btn-close-sheet').onclick = () => navBack();
$('sheet').onclick = (e) => { if (e.target === $('sheet')) navBack(); };
$('btn-new').onclick = () => { drawer(false); openNew(); };
$('btn-close-new').onclick = () => navBack();
$('newsheet').onclick = (e) => { if (e.target === $('newsheet')) navBack(); };
$('new-filter').addEventListener('input', renderFolderList);
$('new-folders').addEventListener('click', (e) => {
  const f = e.target.closest('.fold');
  if (!f) return;
  state.newFolder = f.dataset.cwd;
  renderFolderList();
});
$('btn-close-chips').onclick = () => navBack();

// 16-Nov (Ashwar 15-Nov): "View all models" on New session. Every model Desktop's picker offers, its main list and its
// "More models" submenu, read live (no ids written here); searchable; a pick is the model the session starts on.
function modelPrefs(k) { try { const v = JSON.parse(localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
function setModelPrefs(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
function renderModelList() {
  const all = state.allModels || [];
  const q = ($('model-filter').value || '').trim().toLowerCase();
  // 16-Nov (Conductor's brief for Ashwar's ask): pinned models first, then his recent picks, then the rest in the
  // picker's order. Pins are a ☆ on each row; recent is what he last started sessions on (kept on this phone).
  const pins = modelPrefs('baton.modelPins'), recent = modelPrefs('baton.modelRecent');
  const rank = (m) => pins.includes(m.name) ? 0 : recent.includes(m.name) ? 1 : 2;
  const hits = all.filter(m => !q || m.name.toLowerCase().includes(q) || String(m.id || '').toLowerCase().includes(q))
    .map((m, i) => ({ m, i })).sort((a, b) => rank(a.m) - rank(b.m) || (rank(a.m) === 1 ? recent.indexOf(a.m.name) - recent.indexOf(b.m.name) : a.i - b.i))
    .map(x => x.m);
  const ul = $('modellist');
  ul.innerHTML = '';
  for (const m of hits) {
    const li = document.createElement('li');
    const pinned = pins.includes(m.name);
    li.className = 'row' + (m.name === state.newModel ? ' on' : '');
    li.dataset.name = m.name;
    li.innerHTML = `<div class="row-main"><div class="row-title">${esc(m.name)}</div>` +
      `<div class="row-meta"><span>${esc(m.id || '')}</span>${pinned ? '<span class="muted">pinned</span>' : recent.includes(m.name) ? '<span class="muted">recent</span>' : ''}${m.more ? '<span class="muted">more models</span>' : ''}</div></div>` +
      `<button class="model-pin" type="button" aria-label="${pinned ? 'Unpin' : 'Pin'} ${esc(m.name)}">${pinned ? '★' : '☆'}</button>`;
    li.querySelector('.model-pin').onclick = (e) => {
      e.stopPropagation();
      setModelPrefs('baton.modelPins', pinned ? pins.filter(x => x !== m.name) : [m.name].concat(pins));
      renderModelList();
    };
    li.onclick = () => { state.newModel = m.name; navBack(); renderNewSegs(); };
    ul.appendChild(li);
  }
  if (!hits.length) ul.innerHTML = `<div class="empty">${all.length ? `"${esc($('model-filter').value.trim())}" is not offered on this account.` : 'Reading the models from the PC…'}</div>`;
}
async function openAllModels() {
  const b = state.boot || {};
  state.allModels = (b.models || []).map(n => ({ name: n })).concat((b.moreModels || []).map(n => ({ name: n, more: true })));
  $('model-filter').value = '';
  showSheet($('modelsheet'));
  renderModelList();
  try {
    const d = await api('/api/models');
    const ids = d.ids || {};
    state.allModels = (d.models || []).map(n => ({ name: n, id: ids[n] })).concat((d.more || []).map(n => ({ name: n, id: ids[n], more: true })));
    renderModelList();
  } catch (e) { if (!state.allModels.length) $('modellist').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}
$('btn-all-models').onclick = () => openAllModels();
$('model-filter').addEventListener('input', renderModelList);
$('btn-close-models').onclick = () => navBack();
$('chipsheet').onclick = (e) => { if (e.target === $('chipsheet')) hideSheet($('chipsheet')); };
$('btn-chips').onclick = openChips;
$('btn-create').onclick = createSession;
$('btn-close-file').onclick = () => navBack();
if ($('btn-accounts')) $('btn-accounts').onclick = () => {
  showSheet($('view-accounts'));
  if (window.AccountsUI) window.AccountsUI.mount($('accounts-slot'));
};
if ($('btn-close-accounts')) $('btn-close-accounts').onclick = () => hideSheet($('view-accounts'));
if ($('view-accounts')) $('view-accounts').onclick = (e) => { if (e.target === $('view-accounts')) hideSheet($('view-accounts')); };

// Working steps live in the ⋯ sheet (29-Sep: the header slot went to 🔍 find-in-session).
$('btn-work').onclick = () => {
  state.showWork = !state.showWork;
  $('btn-work').classList.toggle('on', state.showWork);
  $('btn-work').setAttribute('aria-pressed', String(state.showWork));
  $('btn-work').textContent = state.showWork ? 'Shown' : 'Hidden';
  state.openGroups.clear();
  renderLog(state.messages, true);
  toast(state.showWork ? 'Showing working steps' : 'Working steps collapsed');
};

$('btn-cancel-run').onclick = async () => {
  const id = state.open;
  if (!id) return;
  if (!confirm('Stop the turn this session is running?')) return;
  const b = $('btn-cancel-run');
  b.disabled = true;
  try {
    const d = await api('/api/cancel?id=' + encodeURIComponent(id));
    if (d && d.jobId) {
      uiJobs.set(d.jobId, {
        label: 'Stop', done: 'Stopped',
        after: () => { b.disabled = false; loadSessions(); },
        onFail: (r) => {
          b.disabled = false;
          const why = String((r && r.error) || '');
          if (/stale-label/i.test(why)) {
            toast('Nothing was running — the desktop was showing a stale status.', true);
            loadSessions();
            return true;
          }
          if (/not-running/i.test(why)) { toast('That session is not running.', true); loadSessions(); return true; }
          return false;
        },
      });
      toast('Stopping…');
    } else { b.disabled = false; toast('Stopped'); loadSessions(); }
  } catch (e) { b.disabled = false; toast('Stop failed: ' + e.message, true); }
};

$('btn-archive').onclick = async () => {
  if (!confirm('Archive this session?')) return;
  archiveSession(false);
};

async function archiveSession(force) {
  const id = state.open;
  try {
    const d = await api('/api/archive', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, force: !!force }) });
    if (d && d.jobId) {
      uiJobs.set(d.jobId, {
        label: 'Archive', done: 'Archived',
        after: () => { hideSheet($('sheet')); loadSessions(); },
        onFail: (r) => {
          const why = String((r && r.error) || '');
          if (/PROTECTED/i.test(why) && !force) {
            const reason = (why.match(/session is ([^.]+)\./i) || [, 'unread or still running'])[1];
            if (confirm('This session is ' + reason + '.\n\n'
                        + 'Archiving stops it and discards work nobody has seen yet.'
                        + ' Archive it anyway?')) archiveSession(true);
            return true;
          }
          return false;
        },
      });
      toast(force ? 'Archiving anyway…' : 'Archiving…');
    } else { hideSheet($('sheet')); toast('Archived'); loadSessions(); }
  } catch (e) { toast('Archive failed: ' + e.message, true); }
}

/* 28-Oct (Ashwar: "I press the send button ... then I open Relay Mode again and the message was never sent and was
   just sitting inside"). A tap on Send while the keyboard is up moved focus off the box, the keyboard started to
   close, the composer jumped down by the keyboard's height and the click could land beside the button; a finger
   that slid a few px also cancelled the click. Now: pressing Send never takes focus from the box (no keyboard
   collapse, no jump), and the tap is acted on at pointerup anywhere on the button, with the synthetic click that
   follows ignored, so one tap is exactly one send. Any failure inside send() is shown, never swallowed. */
let sendTapAt = 0;
function sendTap(ev) {
  if (ev) ev.preventDefault();
  if ($('btn-send').disabled) return toast('Still working on the last send…');
  sendTapAt = Date.now();
  Promise.resolve().then(() => send()).catch(e => { toast('Send failed: ' + (e && e.message), true); clientLog('send: ' + (e && e.message)); });
}
$('btn-send').addEventListener('mousedown', (e) => e.preventDefault());   // focus (and the keyboard) stay in the box
$('btn-send').addEventListener('pointerup', (e) => {
  if (e.pointerType === 'mouse') return;     // mouse: the click below
  const r = $('btn-send').getBoundingClientRect(), pad = 16;
  if (e.clientX < r.left - pad || e.clientX > r.right + pad || e.clientY < r.top - pad || e.clientY > r.bottom + pad) return;
  sendTap(e);
});
$('btn-send').addEventListener('click', (e) => { if (Date.now() - sendTapAt < 700) { e.preventDefault(); return; } sendTap(e); });
function armSendButton(ms) {
  const b = $('btn-send'); clearTimeout(armSendButton.t);
  b.classList.toggle('armed', ms > 0); b.textContent = ms > 0 ? 'Send?' : '↑';
  if (ms > 0) armSendButton.t = setTimeout(() => { state.sentDismissWarning = 0; armSendButton(0); }, ms);
}
$('btn-attach').onclick = () => $('file').click();
$('file').onchange = (e) => { uploadFiles([...e.target.files]); e.target.value = ''; };

$('input').addEventListener('paste', (e) => {
  const items = (e.clipboardData && e.clipboardData.items) || [];
  const files = [];
  for (const it of items) {
    if (it.kind !== 'file') continue;
    const f = it.getAsFile();
    if (f && /^image\//i.test(f.type)) {
      files.push(f.name && f.name !== 'image.png'
        ? f
        : new File([f], `pasted-${new Date().toISOString().replace(/[:.]/g, '-')}.png`, { type: f.type }));
    }
  }
  if (!files.length) return;
  e.preventDefault();
  uploadFiles(files);
});
// g1719: the "/" list is opened by EVERY way text can change on a phone keyboard, and nothing before it
// (autosize) can stop it opening. "/" stopped showing the list on his phone and could not be reproduced on
// the PC, so a failure here is now reported to the PC's log (clientLog) instead of failing silently.
const onComposerChange = () => {
  try { autosize(); } catch (e) { clientLog('autosize: ' + e.message); }
  updateCommandList().catch(e => clientLog('command list: ' + (e && e.message)));
  saveDraft(state.open, $('input').value);
};
$('input').addEventListener('input', onComposerChange);
$('input').addEventListener('compositionend', onComposerChange);
$('input').addEventListener('keyup', () => { if (/^\s*\//.test($('input').value)) updateCommandList().catch(() => {}); });

let searchTimer;
function syncSearchClear() {
  const b = $('search-clear');
  if (b) b.hidden = !$('search').value;
}
$('search-clear').onclick = () => {
  $('search').value = '';
  syncSearchClear();
  state.q = '';
  loadSessions();
  $('search').focus();
};
$('search').addEventListener('input', (e) => {
  syncSearchClear();
  state.q = e.target.value.trim();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadSessions, 220);
});

// The text around a hit, with the match marked (29-Sep: the hints showed message ids).
function markSnip(text, q) {
  const t = String(text || ''), n = String(q || '').trim().toLowerCase();
  if (!n) return esc(t);
  let out = '', from = 0, at = t.toLowerCase().indexOf(n);
  while (at >= 0) { out += esc(t.slice(from, at)) + '<mark class="hit">' + esc(t.slice(at, at + n.length)) + '</mark>'; from = at + n.length; at = t.toLowerCase().indexOf(n, from); }
  return out + esc(t.slice(from));
}
async function createSession() {
  if (!state.newFolder) return toast('Pick a folder', true);
  const prompt = $('new-prompt').value.trim();
  if (!prompt) return toast('Type a first message', true);
  const btn = $('btn-create');
  btn.disabled = true; btn.textContent = 'Creating…';
  // One request, answered with the created session (g1131): no job id to lose, no wait in the UI queue.
  try {
    const folder = (state.folderList.find(x => x.cwd === state.newFolder) || {}).name;
    const d = await api('/api/new', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, timeoutMs: 45000,
      body: JSON.stringify({ cwd: state.newFolder, prompt, model: state.newModel, effort: state.newEffort, group: folder }),
    });
    btn.disabled = false; btn.textContent = 'Create';
    try { localStorage.setItem('baton.newPick', JSON.stringify({ cwd: state.newFolder, model: state.newModel, effort: state.newEffort })); } catch {}
    if (state.newModel) setModelPrefs('baton.modelRecent', [state.newModel].concat(modelPrefs('baton.modelRecent').filter(x => x !== state.newModel)).slice(0, 5));
    const short = (m) => String(m || '').replace(/^claude-/, '').replace(/-(\d+)-(\d+).*$/, ' $1.$2');
    toast('Started in ' + (d.folder || folder) + ' · ' + short(d.model) + (d.effort ? ' · ' + d.effort : '') +
          (d.indexed ? '' : ' — opening…'));
    hideSheet($('newsheet'));
    // Desktop lists a new session a few seconds after it starts; open it as soon as it is listed,
    // never before (opening early read "Could not load this conversation (no such session)").
    const sid = d.sessionId;
    for (let i = 0; sid && i < 30; i++) {
      const listed = d.indexed || await api('/api/session/' + encodeURIComponent(sid) + '?limit=1', { timeoutMs: 8000 }).then(() => true, () => false);
      if (listed) { loadSessions(); openChat(sid); return; }
      await new Promise(r => setTimeout(r, 700));
    }
    if (sid) { loadSessions(); toast('Started — it will show in the list shortly.'); }
  } catch (e) {
    toast('Not created: ' + e.message, true);
    btn.disabled = false; btn.textContent = 'Create';
  }
}

async function loadMore() {
  // Not while a chat is opening: oldestByte is still the previous chat's, and the older page painted the new chat without its newest messages.
  if (state.loadingMore || !state.hasMore || !state.open || state.openingId) return;
  state.loadingMore = true;
  try {
    const forSession = state.open;
    const d = await api(`/api/session/${encodeURIComponent(forSession)}?before=${state.oldestByte}&limit=60`);
    if (state.open !== forSession) return;
    const older = d.transcript.messages || [];
    state.oldestByte = d.transcript.startByte;
    state.hasMore = !!d.transcript.hasMore && older.length > 0;
    if (older.length) {
      const seen = new Set(state.messages.map(keyOf));
      const fresh = older.filter(m => !seen.has(keyOf(m)));
      // renderLog() puts the reading anchor back. A scrollTop write here would use a position read
      // BEFORE the fetch, snapping a fling made during the fetch back to where it started.
      renderLog(fresh.concat(state.messages), true);
    }
  } catch (e) {
    toast('Could not load older messages: ' + e.message, true);
  } finally { state.loadingMore = false; }

  if (state.hasMore && $('log').scrollTop < 400) setTimeout(loadMore, 150);
}

const topSentinel = document.createElement('div');
topSentinel.id = 'log-top';
topSentinel.style.cssText = 'flex:none;height:1px';
const historyObserver = new IntersectionObserver((entries) => {
  if (entries.some(e => e.isIntersecting)) loadMore();
}, { root: $('log'), rootMargin: '400px 0px 0px 0px' });
historyObserver.observe(topSentinel);

$('log').addEventListener('scroll', () => {
  if ($('log').scrollTop < 400) loadMore();
}, { passive: true });

// Installing: the shared install-helper.js (index.html) owns beforeinstallprompt, the pill and the per-browser guide.

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    const m = e.data || {};
    if (m.type === 'open-session' && m.id) { openChat(m.id); drawer(false); }
  });
}

function paintBuildLine() {
  const el = $('buildline');
  if (!el) return;
  const server = state.boot && state.boot.build;
  if (!BUILD && !server) { el.hidden = true; return; }
  el.hidden = false;
  const SETTLE_MS = 90000;
  const age = state.boot && state.boot.buildAgeMs;
  const settled = typeof age === 'number' ? age >= SETTLE_MS : true;
  if (!server || BUILD === server || !settled) {
    el.className = 'buildline';
    el.textContent = 'build ' + (BUILD || server) +
      (server && BUILD !== server ? ' · newer build just landed' : '');
    el.onclick = null;
    return;
  }
  el.className = 'buildline stale';
  el.textContent = 'This app is running an OLD build (' + BUILD + '); the desktop has ' + server +
                   '. Tap to load the current one.';
  el.onclick = () => location.reload();
  updateBanner(server);
}

// The drawer line above is where nobody looks: a web app left open on the phone kept running an old
// build for hours (28-Sep). This puts the news where it is seen, once per new build, until reloaded.
function updateBanner(server) {
  let b = $('updbanner');
  let dismissed = null;
  try { dismissed = sessionStorage.getItem('baton.updDismissed'); } catch {}
  if (!server || server === BUILD || dismissed === server) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement('div');
    b.id = 'updbanner';
    b.className = 'updbanner';
    b.setAttribute('role', 'status');
    document.body.appendChild(b);
  }
  const v = state.boot && state.boot.version;
  b.innerHTML = `<span>${v ? 'Relaymote ' + esc(v) + ' is ready' : 'A new version is ready'}</span>` +
    '<button class="upd-go">Reload</button><button class="upd-x" aria-label="Later">✕</button>';
  b.querySelector('.upd-go').onclick = () => location.reload();
  b.querySelector('.upd-x').onclick = () => { try { sessionStorage.setItem('baton.updDismissed', server); } catch {} b.remove(); };
}

// 28-Oct (Ashwar: a message "was never sent and was just sitting inside"): an update used to reload the page
// 900 ms after it installed, whatever he was doing. A Send tapped into that reload was lost, and the draft
// (saved on every keystroke) came back in the box. Now the reload waits until he is not typing: an empty,
// unfocused box and no touch for 8 s, or the app going to the background.
let lastTouchAt = 0;
addEventListener('pointerdown', () => { lastTouchAt = Date.now(); }, true);
// 17-Nov: an open sheet counts as busy too. The reload used to fire under New session (a model picked from View all
// models, a prompt typed in #new-prompt) and drop all of it: the chat box was empty, so nothing looked in use.
function composerBusy() {
  const i = $('input');
  if (visibleSheetId()) return true;
  const a = document.activeElement;
  if (a && (a.tagName === 'TEXTAREA' || (a.tagName === 'INPUT' && a.type !== 'button'))) return true;
  return !!i && (!!i.value.trim() || Date.now() - lastTouchAt < 8000);
}
function reloadForUpdate() {
  if (reloadForUpdate.armed) return;
  reloadForUpdate.armed = true;
  const go = () => { if (document.hidden || !composerBusy()) location.reload(); else setTimeout(go, 3000); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) location.reload(); });
  if (!composerBusy()) toast('Update ready — reloading');
  setTimeout(go, 900);
}

async function watchForUpdates() {
  if (!('serviceWorker' in navigator)) return;
  let reg;
  try { reg = await navigator.serviceWorker.getRegistration(); } catch { return; }
  if (!reg) return;
  reg.addEventListener('updatefound', () => {
    const sw = reg.installing;
    if (!sw) return;
    sw.addEventListener('statechange', () => {
      if (sw.state === 'installed' && navigator.serviceWorker.controller) reloadForUpdate();
    });
  });
  const check = () => { reg.update().catch(() => {}); };
  check();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
}

// g1162: one failed /api/commands (a daemon restart, a slow server) used to cache an EMPTY list for the
// life of the page, so "/" never opened the list again until a reload. A failure is never cached now:
// the last good list is kept on the device and served meanwhile, and the next keystroke tries again.
let commandList = null, commandsAt = 0;
const COMMANDS_TTL = 5 * 60000;
function savedCommands() {
  try { const c = JSON.parse(localStorage.getItem('baton.commands') || 'null'); return Array.isArray(c) && c.length ? c : null; } catch { return null; }
}
let commandsFetch = null;
async function ensureCommands() {
  if (commandList && commandList.length && Date.now() - commandsAt < COMMANDS_TTL) return commandList;
  const have = commandList || savedCommands();
  if (have) {                                   // show what we have now; refresh behind it
    if (!commandsFetch) commandsFetch = fetchCommands().finally(() => { commandsFetch = null; });
    return have;
  }
  return fetchCommands();
}
async function fetchCommands() {
  try {
    const got = (await api('/api/commands', { timeoutMs: 8000 })).commands;
    if (Array.isArray(got) && got.length) {
      commandList = got; commandsAt = Date.now();
      try { localStorage.setItem('baton.commands', JSON.stringify(got)); } catch {}
      return commandList;
    }
  } catch {}
  return commandList || savedCommands() || [];
}

async function updateCommandList() {
  const box = $('cmdlist');
  const v = $('input').value;
  const m = /^\s*\/([\w:-]*)$/.exec(v);       // a keyboard may put a space or newline in front
  if (!m) { box.classList.add('hidden'); return; }
  const all = await ensureCommands();
  if ($('input').value !== v) return;           // he typed on while the list loaded: the newer call draws it
  if (!all.length) {
    clientLog('"/" typed but no command list (fetch failed and none saved on the phone)');
    box.innerHTML = '<div class="cmd"><b>Commands could not be loaded</b><span>The PC may be restarting. Type / again in a moment.</span></div>';
    box.classList.remove('hidden');
    return;
  }
  const q = m[1].toLowerCase();
  const hits = all.filter(c => c.name.toLowerCase().startsWith(q));   // all of them: the box scrolls (only 8 hid /goal and most skills behind "/")
  if (!hits.length) { box.classList.add('hidden'); return; }
  box.innerHTML = hits.map(c =>
    `<button class="cmd" data-name="${esc(c.name)}"><b>/${esc(c.name)}</b>` +
    `<span>${esc(c.desc || c.kind)}</span></button>`).join('');
  box.classList.remove('hidden');
}

$('cmdlist').addEventListener('click', (e) => {
  const b = e.target.closest('.cmd');
  if (!b) return;
  const cur = $('input').value;
  const rest = cur.replace(/^\s*\/\S*\s?/, '');
  $('input').value = '/' + b.dataset.name + ' ' + rest;
  saveDraft(state.open, $('input').value);
  $('cmdlist').classList.add('hidden');
  $('input').focus();
  autosize();
});

setTimeout(function pre() {   // a hidden page waits until it is seen (11-Nov: no radio wake for a list nobody reads)
  if (!document.hidden) return ensureCommands().catch(() => {});
  document.addEventListener('visibilitychange', function once() { if (!document.hidden) { document.removeEventListener('visibilitychange', once); pre(); } });
}, 3000);   // the first "/" should not wait on the network

window.__relaymoteT = { nav: performance.timeOrigin };
const tmark = (k) => { try { window.__relaymoteT[k] = Math.round(performance.now()); } catch {} };

(async function boot() {
  const bootTouched = navTouched;
  try { history.replaceState({ ago: 0 }, ''); history.pushState({ ago: 0 }, ''); } catch {}
  const registerSW = () => { if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {}); };

  let painted = false;
  try {
    const raw = localStorage.getItem('baton_sessions_cache');
    if (raw) {
      const c = JSON.parse(raw);
      if (c && Array.isArray(c.sessions) && c.at && Date.now() - c.at < 24 * 3600 * 1000) {
        renderSessions(c.sessions, { noSort: true });
        painted = true;
        tmark('cachePaint');
      }
    }
  } catch {}
  if (painted) { const bl = $('buildline'); if (bl) bl.textContent = 'last known list \u2014 refreshing\u2026'; }

  try {
    state.boot = await api('/api/bootstrap' + (BUILD ? '?build=' + encodeURIComponent(BUILD) : ''));
    document.body.classList.toggle('scoped', !!(state.boot && state.boot.principal));   // search and stars are the owner's
    tmark('bootstrap');
    if (state.boot) keepPcStatusUrl(state.boot.pcStatusUrl);
    pcUpAgain();
    // A scoped login (Ajay's Access email): the server says who this is; the app opens on his Conductor.
    if (state.boot && state.boot.principal) {
      let had = ''; try { had = localStorage.getItem(PRINCIPAL_KEY) || ''; } catch {}
      if (had !== state.boot.principal || principalHome() !== (state.boot.principalHome || '')) setPrincipal(state.boot.principal, state.boot.principalHome || '');
    }
    paintBuildLine();
    renderStats(); renderFolders(); renderSortChips();
    renderPushNag();
    await loadSessions();
    tmark('sessions');
    setTimeout(registerSW, 0);
    try {
      localStorage.setItem('baton_sessions_cache', JSON.stringify({ at: Date.now(), sessions: (state.rawSessions || state.sessions || []).slice(0, 80) }));
    } catch {}
    connectStream(null);
    try {
      const bf = JSON.parse(localStorage.getItem('baton.bootFail') || 'null');
      if (bf) { localStorage.removeItem('baton.bootFail'); clientLog('earlier boot failed ' + new Date(bf.at).toISOString() + ' after ' + bf.ms + ' ms: ' + bf.kind + ' ' + bf.msg + (bf.share ? ' (share ' + bf.share + ' waiting)' : '')); }
    } catch {}
    renderAccountSwitch();
    renderDeskState();
    obFlush();
    // Re-subscribe silently on every open, with no capability guard: subscribePush answers
    // 'unsupported' itself, and that (a plain-http origin) is exactly the case worth reporting. The
    // result goes to the SERVER, so "no phone subscribed" on the desktop can say why.
    {
      const report = (r) => api('/api/push/state', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ok: !!r.ok, reason: r.reason || '', detail: r.detail || '',
          permission: (window.Notification && Notification.permission) || '', secure: !!window.isSecureContext }) }).catch(() => {});
      subscribePush(true)
        .then(r => { report(r); if (!r.ok && r.reason !== 'not-granted' && r.reason !== 'denied') console.warn('push re-subscribe:', r); })
        .catch(e => { report({ ok: false, reason: 'error', detail: e && e.message }); console.warn('push re-subscribe failed:', e && e.message); });
    }
    // Boot's LAST step is a navigation, and boot ends seconds after the cached list is on screen and
    // tappable (up to ~18 s measured on a phone). So it yields to anything done since: a sheet already
    // open (the #board link, a quick tap), or any navigation at all. Without that, a session opened from
    // the cached list was covered by the drawer and then by the ?s= notification target.
    const want = new URLSearchParams(location.search).get('s');
    if (want) history.replaceState(history.state, '', location.pathname + location.hash);
    const userMoved = navTouched !== bootTouched || !!visibleSheetId() || !!state.open;
    const shareId = SHARE_ID || (!userMoved && !want ? await leftoverShare().catch(() => '') : '');
    if (shareId) {
      const list0 = state.rawSessions || state.sessions || [];
      const older = (shareId === 'missed' || shareId === 'failed') ? [] : (await pendingShareIds().catch(() => [])).filter(i => i !== shareId);
      const fail = e => toast('Could not attach the share: ' + e.message, true);
      older.forEach(i => receiveShare(i, list0, { extra: true }).catch(fail));   // earlier shares first, so the strip keeps their order
      receiveShare(shareId, list0).catch(fail);
    }
    else if (userMoved) { /* their navigation stands */ }
    else if (want) openChat(want);
    else firstScreen(bootTouched).then(r => { window.__relaymoteFirstScreen = r; });
    watchForUpdates();
  } catch (e) {
    setTimeout(registerSW, 0);
    if (e.message === 'signin-required') return;
    // 21-Oct: a boot that could not reach the PC leaves no trace there; the next boot that does reports it.
    try { localStorage.setItem('baton.bootFail', JSON.stringify({ at: Date.now(), ms: Math.round(performance.now()), kind: e.kind || '', msg: String(e.message || '').slice(0, 160), share: SHARE_ID })); } catch {}
    const n = obItems.length;
    const long = pcLongDown(e.kind);
    document.body.insertAdjacentHTML('beforeend',
      '<div class="reauth" id="boot-fail"><div><b>' + esc(long ? 'Relaymote is not running on the PC' : e.conn ? CONN_TITLE[e.kind] : 'Relaymote could not start') + '</b>' +
      `<p>${esc(long ? PC_RESTARTED : e.message)}</p>` +
      (n ? `<p>${n} message${n > 1 ? 's are' : ' is'} waiting on this phone and will go by ${n > 1 ? 'themselves, in order,' : 'itself'} once your PC is reachable.</p>` : '') +
      '<button onclick="location.reload()">Try again</button></div></div>');
    pcStatusLine(e.kind).then(line => { const p = line && document.querySelector('#boot-fail p'); if (p) p.textContent = line; });
    window.addEventListener('online', () => location.reload(), { once: true });
    setTimeout(() => location.reload(), 20000);
  }
})();

/* ---- Read aloud (g757, g808) ----------------------------------------------------------------
   The desktop speaks the text (POST /api/tts -> a cached WAV) and the phone plays it through ONE
   <audio> element with the Media Session API. That is why it keeps playing with the screen locked:
   Chrome silences speechSynthesis the moment the page is hidden, but not an <audio> element. The
   phone's own voice is kept only as a fallback for a desktop with no speech engine.
   Position is saved per message, so a call, a lock or a reload resumes instead of restarting.
   While it plays, the message scrolls with it, unless you scroll yourself (paused for a few seconds).
   Nothing runs when nothing is playing: the retry timer exists only while an interruption is open. */
const tts = { beeps: [], full: '', waiting: false, idx: -1, el: null, mode: 'audio', hash: '', chunks: [], i: 0, rate: 1, userScrollAt: 0, token: 0,
              audio: null, loading: false, userPaused: false, retry: null, retryUntil: 0, seeking: false, savedAt: 0 };
// Speeds he can step through (g1011: "add 1.1, 1.2 … can remove 2x"). A saved speed snaps to the nearest one.
const TTS_RATES = [0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8];
function ttsNearestRate(r) { return TTS_RATES.reduce((b, x) => Math.abs(x - r) < Math.abs(b - r) ? x : b, 1); }
try { tts.rate = ttsNearestRate(Number(localStorage.getItem('baton.ttsRate')) || 1); } catch {}

function ttsText(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll('button, .stamp, .tick, .quote').forEach(n => n.remove());
  c.querySelectorAll('pre').forEach(n => n.replaceWith(' (code block) '));   // code read aloud is noise
  return (c.innerText || c.textContent || '').replace(/[•#*_`>|]+/g, ' ').replace(/[ \t]+/g, ' ').trim();
}
function ttsChunks(text) {
  const parts = text.split(/(?<=[.!?:;])\s+|\n+/).map(s => s.trim()).filter(Boolean);
  const out = [];
  for (const p of parts) {                     // keep each utterance well under the ~15 s cut-off
    if (out.length && (out[out.length - 1] + ' ' + p).length < 160) out[out.length - 1] += ' ' + p;
    else for (let k = 0; k < p.length; k += 220) out.push(p.slice(k, k + 220));
  }
  return out;
}
function ttsHash(text) {
  let h = 5381;
  for (let k = 0; k < text.length; k++) h = ((h << 5) + h + text.charCodeAt(k)) | 0;
  return (h >>> 0).toString(36) + '.' + text.length;
}
function ttsPosLoad() { try { return JSON.parse(localStorage.getItem('baton.ttsPos') || '{}') || {}; } catch { return {}; } }
function ttsPosSave(hash, t) {
  if (!hash || !(t > 0)) return;
  try {
    const all = ttsPosLoad(), now = Date.now();
    all[hash] = { t: Math.round(t * 10) / 10, at: now };
    for (const [k, v] of Object.entries(all)) if (now - (v.at || 0) > 14 * 86400000) delete all[k];
    const keys = Object.keys(all).sort((a, b) => all[b].at - all[a].at);
    for (const k of keys.slice(40)) delete all[k];
    localStorage.setItem('baton.ttsPos', JSON.stringify(all));
  } catch {}
}
function ttsPosForget(hash) { try { const all = ttsPosLoad(); delete all[hash]; localStorage.setItem('baton.ttsPos', JSON.stringify(all)); } catch {} }
function ttsClock(s) { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }

let ttsSilentUrl = null;
// Time to first audio (g1011): the first sentence is synthesised on its own, so it starts in about a
// second however long the message is; the rest follows in larger parts, each fetched while the one
// before it plays. The desktop caches every part, so a prefetch makes the next start instant.
function ttsSplit(text) {
  const sents = String(text || '').match(/[^.!?\n]+(?:[.!?]+|\n+|$)\s*/g) || [String(text || '')];
  const parts = []; let cur = '';
  const cap = () => (parts.length ? 900 : 200);
  for (let sn of sents) {
    while (sn.length > cap()) {
      let cut = sn.lastIndexOf(', ', cap()); if (cut < 40) cut = sn.lastIndexOf(' ', cap()); if (cut < 40) cut = cap();
      if (cur) { parts.push(cur.trim()); cur = ''; }
      parts.push(sn.slice(0, cut + 1).trim()); sn = sn.slice(cut + 1);
    }
    if (cur && cur.length + sn.length > cap()) { parts.push(cur.trim()); cur = ''; }
    cur += sn;
    if (!parts.length && cur.length >= 60) { parts.push(cur.trim()); cur = ''; }
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts.filter(Boolean).length ? parts.filter(Boolean) : [String(text || '')];
}
function ttsPrefetch() {
  let t = null;
  if (tts.parts && tts.pi < tts.parts.length - 1) t = tts.parts[tts.pi + 1];
  else { const n = tts.el && ttsNextMsg(tts.el); if (n) t = ttsSplit(ttsText(n))[0]; }
  if (!t) return;
  api('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: t }), timeoutMs: 180000 }).catch(() => {});
}

// Read-on (g1011): after a message ends, a short beep, then the next newer message, until the latest.
// g1252: his OWN message gets a different cue (two low notes) from a reply (one high note), so he can
// tell by ear whose words come next.
const ttsBeepUrl = {};
const TTS_TONES = { reply: [[880, 0.18]], user: [[523, 0.09], [0, 0.06], [392, 0.12]] };
function ttsBeep(kind) {
  kind = kind === 'user' ? 'user' : 'reply';
  if (ttsBeepUrl[kind]) return ttsBeepUrl[kind];
  const rate = 16000, segs = TTS_TONES[kind], n = segs.reduce((t, g) => t + Math.round(rate * g[1]), 0);
  const b = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o, s) => { for (let k = 0; k < s.length; k++) b.setUint8(o + k, s.charCodeAt(k)); };
  w(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true);
  b.setUint16(22, 1, true); b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true);
  b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, n * 2, true);
  let o = 0;
  for (const [hz, sec] of segs) {
    const m = Math.round(rate * sec);
    for (let i = 0; i < m; i++) {
      const env = Math.min(1, i / 160, (m - i) / 400);
      b.setInt16(44 + (o + i) * 2, hz ? Math.round(Math.sin(2 * Math.PI * hz * i / rate) * 9000 * env) : 0, true);
    }
    o += m;
  }
  ttsBeepUrl[kind] = URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
  return ttsBeepUrl[kind];
}
const ttsSpeakable = () => Array.from(document.querySelectorAll('#log .msg')).filter(m => m.querySelector('.speak'));
// g1252: every update of the chat rebuilds #log, so the bubble being read is replaced by a copy and the
// old one is no longer in the page. Looking for "the one after it" by position then found nothing, and
// read-on stopped after ONE message exactly when more replies were arriving. Find the copy by its text
// (or, for a reply still being written, by how it began), nearest its old position.
function ttsRelink() {
  if (!tts.el || tts.el.isConnected || !tts.full) return tts.el;
  const all = ttsSpeakable(), head = tts.full.slice(0, 120);
  let best = null, dist = Infinity;
  all.forEach((m, i) => {
    const t = ttsText(m);
    // A short reply that then grew is matched only at its own place: "Done." begins many replies.
    if (t !== tts.full && !(t.startsWith(head) && (head.length >= 20 || i === tts.idx))) return;
    const d = Math.abs(i - tts.idx);
    if (d < dist) { best = m; dist = d; }
  });
  if (best) { tts.el = best; tts.idx = all.indexOf(best); best.classList.add('speaking'); }
  return tts.el;
}
function ttsNextMsg(el) {
  if (el === tts.el) el = ttsRelink();
  const all = ttsSpeakable();
  const i = all.indexOf(el);
  return i >= 0 ? all[i + 1] || null : null;
}
// The replies of one turn share ONE bubble, so "the next reply" is often more text in the bubble just
// read, not a new bubble (g1252). What was added to it is read first, then the next bubble; while the
// session is still working and nothing new has come, read-on WAITS for it instead of stopping.
function ttsGrowth() {
  const el = ttsRelink();
  if (!el || !el.isConnected || !tts.full) return '';
  const cur = ttsText(el);
  if (cur.length <= tts.full.length + 1) return '';
  if (!cur.startsWith(tts.full) && !cur.startsWith(tts.full.slice(0, 120))) return '';
  return cur.slice(tts.full.length).trim();
}
function ttsReadOn() {
  tts.waiting = false;
  const tail = ttsGrowth();
  const next = tail ? tts.el : tts.el && ttsNextMsg(tts.el);
  ttsPosForget(tts.hash);
  if (!next) {
    if (tts.el && typeof isLive === 'function' && isLive()) { tts.waiting = true; tts.loading = false; return ttsPaint(); }
    return ttsStop();
  }
  if (tts.mode !== 'audio') return ttsStart(next, true, 0, tail || null);
  const a = ttsAudio();
  tts.beepNext = { el: next, tail: tail || null }; tts.loading = true;
  const kind = !tail && next.classList.contains('user') ? 'user' : 'reply';
  tts.beeps.push(kind); if (tts.beeps.length > 20) tts.beeps.shift();
  const go = () => { tts.beepNext = null; ttsStart(next, true, 0, tail || null); };
  try { a.src = ttsBeep(kind); a.playbackRate = 1; const p = a.play(); if (p && p.catch) p.catch(go); }
  catch { go(); }
}
// Called on every chat update while read-on waits: something new, or the turn ended.
function ttsWake() { if (tts.waiting && (!isLive() || ttsGrowth() || ttsNextMsg(tts.el))) ttsReadOn(); }

function ttsSilent() {                         // played inside the tap, so the real audio may start after the fetch
  if (ttsSilentUrl) return ttsSilentUrl;
  const n = 800, b = new DataView(new ArrayBuffer(44 + n));
  const w = (o, s) => { for (let k = 0; k < s.length; k++) b.setUint8(o + k, s.charCodeAt(k)); };
  w(0, 'RIFF'); b.setUint32(4, 36 + n, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true);
  b.setUint16(22, 1, true); b.setUint32(24, 8000, true); b.setUint32(28, 16000, true); b.setUint16(32, 2, true);
  b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, n, true);
  ttsSilentUrl = URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
  return ttsSilentUrl;
}

function ttsBar() {
  let bar = document.getElementById('ttsbar');
  if (bar) return bar;
  bar = document.createElement('div');
  bar.id = 'ttsbar';
  bar.className = 'ttsbar hidden';
  bar.innerHTML =
    '<div class="ttsrow"><span class="ttsnow"></span>' +
    '<input class="ttsseek" type="range" min="0" max="1000" value="0" aria-label="Position">' +
    '<span class="ttstot"></span></div>' +
    '<div class="ttsrow ttsbtns">' +
    '<button data-tts="slower" aria-label="Slower">−</button><span class="ttsrate"></span>' +
    '<button data-tts="faster" aria-label="Faster">+</button>' +
    '<button data-tts="back" aria-label="Back 15 seconds">⏪</button>' +
    '<button data-tts="play" class="ttsplay" aria-label="Play or pause">⏸</button>' +
    '<button data-tts="fwd" aria-label="Forward 15 seconds">⏩</button>' +
    '<button data-tts="stop" class="ttsstop" aria-label="Stop">Stop</button></div>';
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-tts]');
    if (!b) return;
    const a = b.dataset.tts;
    if (a === 'stop') return ttsStop();
    if (a === 'play') return ttsToggle();
    if (a === 'back') return ttsSeekBy(-15);
    if (a === 'fwd') return ttsSeekBy(15);
    const ri = TTS_RATES.indexOf(ttsNearestRate(tts.rate));
    tts.rate = TTS_RATES[Math.max(0, Math.min(TTS_RATES.length - 1, ri + (a === 'faster' ? 1 : -1)))];
    try { localStorage.setItem('baton.ttsRate', String(tts.rate)); } catch {}
    if (tts.mode === 'synth') ttsSpeak();      // restart the current chunk at the new speed
    else if (tts.audio) tts.audio.playbackRate = tts.rate;
    ttsPaint();
  });
  const seek = bar.querySelector('.ttsseek');
  seek.addEventListener('input', () => { tts.seeking = true; ttsPaint(); });
  seek.addEventListener('change', () => {
    tts.seeking = false;
    const f = Number(seek.value) / 1000;
    if (tts.mode === 'synth') { tts.i = Math.min(tts.chunks.length - 1, Math.floor(f * tts.chunks.length)); ttsSpeak(); return; }
    const a = tts.audio;
    if (a && a.duration > 0) { a.currentTime = f * a.duration; ttsPosSave(tts.hash, a.currentTime); ttsFollow(); ttsSession(); }
  });
  document.body.appendChild(bar);
  return bar;
}
function ttsFrac() {
  if (tts.mode === 'synth') return tts.chunks.length ? tts.i / tts.chunks.length : 0;
  const a = tts.audio;
  return a && a.duration > 0 ? Math.min(1, a.currentTime / a.duration) : 0;
}
// Where in the WHOLE message the voice is (g1409). ttsFrac() is progress through the current part
// only; the screen followed it as if it were the whole message, so every part swept the bubble from
// top to bottom: it ran to the end during part 1 and jumped back when part 2 began. Each part now
// covers only its own share of the text, by characters. A tail being read (text added to the bubble
// after it was started) is the END of the bubble, so it is placed there.
function ttsMsgFrac() {
  const f = ttsFrac(), parts = tts.parts;
  if (tts.mode === 'synth' || !parts || parts.length < 1) return f;
  const lens = parts.map(p => p.length), spoken = lens.reduce((a, b) => a + b, 0);
  const whole = Math.max(spoken, (tts.full || '').length);
  if (!whole) return f;
  let at = whole - spoken;
  for (let k = 0; k < tts.pi && k < lens.length; k++) at += lens[k];
  return Math.min(1, (at + f * (lens[tts.pi] || 0)) / whole);
}
function ttsPaint() {
  const bar = ttsBar();
  const a = tts.audio, synth = tts.mode === 'synth';
  bar.querySelector('.ttsrate').textContent = (+tts.rate.toFixed(2)) + '×';
  const seek = bar.querySelector('.ttsseek');
  if (!tts.seeking) seek.value = String(Math.round(ttsFrac() * 1000));
  const shown = tts.seeking ? Number(seek.value) / 1000 : ttsFrac();
  const dur = !synth && a && a.duration > 0 ? a.duration : 0;
  bar.querySelector('.ttsnow').textContent = synth ? `${Math.min(tts.i + 1, tts.chunks.length)}/${tts.chunks.length}` : (dur ? ttsClock(shown * dur) : (tts.loading ? '…' : '0:00'));
  bar.querySelector('.ttstot').textContent = dur ? ttsClock(dur) : '';
  const playing = synth ? true : !!(a && !a.paused && !tts.loading);
  const pb = bar.querySelector('.ttsplay');
  pb.textContent = playing ? '⏸' : '▶';
  pb.title = tts.loading ? 'Preparing the audio…' : tts.retry ? 'Interrupted: will resume, or tap ▶' : '';
  if (tts.waiting) { pb.textContent = '⏳'; pb.title = 'Waiting for the next message (tap to stop)'; }
  bar.classList.toggle('loading', tts.loading);
  bar.classList.toggle('synth', synth);
  bar.classList.toggle('hidden', !tts.el);
  document.querySelectorAll('.msg.speaking').forEach(n => { if (n !== tts.el) n.classList.remove('speaking'); });
  if (tts.el) tts.el.classList.add('speaking');
}
function ttsFollow() {
  const el = tts.el;
  if (!el || !el.isConnected || Date.now() - tts.userScrollAt < 4000) return;
  const log = $('log');
  // Rect-based: a message's offsetParent is #main, not the scrolling #log.
  const y = log.scrollTop + (el.getBoundingClientRect().top - log.getBoundingClientRect().top) +
            ttsMsgFrac() * el.offsetHeight - log.clientHeight / 3;
  log.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
}

/* Media Session: lock-screen / notification controls, and Bluetooth buttons. */
function ttsSession() {
  if (!('mediaSession' in navigator)) return;
  const a = tts.audio;
  try {
    if (a && a.duration > 0 && isFinite(a.duration)) {
      navigator.mediaSession.setPositionState({ duration: a.duration, playbackRate: tts.rate, position: Math.min(a.currentTime, a.duration) });
    }
  } catch {}
}
function ttsSessionInit() {
  if (!('mediaSession' in navigator) || ttsSessionInit.done) return;
  ttsSessionInit.done = true;
  const set = (n, fn) => { try { navigator.mediaSession.setActionHandler(n, fn); } catch {} };
  set('play', () => { tts.userPaused = false; ttsPlay(); });
  set('pause', () => { tts.userPaused = true; ttsHold(); if (tts.audio) tts.audio.pause(); });
  set('stop', () => ttsStop());
  set('seekbackward', (d) => ttsSeekBy(-((d && d.seekOffset) || 15)));
  set('seekforward', (d) => ttsSeekBy((d && d.seekOffset) || 15));
  set('seekto', (d) => { if (tts.audio && d && d.seekTime != null) { tts.audio.currentTime = d.seekTime; ttsSession(); ttsPaint(); } });
}
function ttsMeta() {
  if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
  try {
    const t = (state.meta && (state.meta.title || state.meta.name)) || 'Read aloud';
    navigator.mediaSession.metadata = new MediaMetadata({ title: 'Read aloud', artist: String(t).slice(0, 80), album: 'Relaymote',
      artwork: [{ src: 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png' }] });
  } catch {}
}

/* An interruption (a phone call, another app taking the audio) pauses the element without our say-so.
   While the read is open and he has not paused it himself, try to resume when the page comes back and,
   quietly, every few seconds for a while; the timer is cleared the moment it plays or is stopped. */
function ttsHold() { clearInterval(tts.retry); tts.retry = null; }
function ttsTryResume() {
  const a = tts.audio;
  if (!tts.el || tts.mode !== 'audio' || tts.userPaused || !a || !a.paused || a.ended || tts.loading) return ttsHold();
  if (Date.now() > tts.retryUntil) { ttsHold(); ttsPaint(); return; }
  const p = a.play(); if (p && p.catch) p.catch(() => {});
}
function ttsInterrupted() {
  if (!tts.el || tts.userPaused || tts.loading || tts.mode !== 'audio') return;
  ttsPosSave(tts.hash, tts.audio.currentTime);
  tts.retryUntil = Date.now() + 30 * 60000;
  if (!tts.retry) tts.retry = setInterval(ttsTryResume, 4000);
  ttsPaint();
}
function ttsPlay() {
  const a = tts.audio;
  if (!a || !tts.el) return;
  tts.userPaused = false;
  const p = a.play(); if (p && p.catch) p.catch(() => {});
}
function ttsToggle() {
  if (tts.mode === 'synth' || tts.waiting) return ttsStop();
  const a = tts.audio;
  if (!a || tts.loading) return;
  if (a.paused) ttsPlay();
  else { tts.userPaused = true; ttsHold(); a.pause(); ttsPosSave(tts.hash, a.currentTime); }
  ttsPaint();
}
function ttsSeekBy(d) {
  const a = tts.audio;
  if (tts.mode === 'synth') { tts.i = Math.max(0, Math.min(tts.chunks.length - 1, tts.i + (d > 0 ? 1 : -1))); return ttsSpeak(); }
  if (!a || !(a.duration > 0)) return;
  a.currentTime = Math.max(0, Math.min(a.duration - 0.5, a.currentTime + d));
  ttsPosSave(tts.hash, a.currentTime); ttsSession(); ttsPaint(); ttsFollow();
}
function ttsAudio() {
  if (tts.audio) return tts.audio;
  const a = new Audio();
  a.preload = 'auto';
  a.setAttribute('playsinline', '');
  a.addEventListener('timeupdate', () => {
    if (tts.loading || tts.mode !== 'audio') return;
    ttsPaint();
    const now = Date.now();
    if (now - tts.savedAt > 2000) { tts.savedAt = now; ttsPosSave(tts.hash, a.currentTime); ttsSession(); ttsFollow(); }
  });
  a.addEventListener('play', () => { if (tts.loading) return; ttsHold(); tts.userPaused = false; ttsPaint(); });
  a.addEventListener('pause', () => {
    if (a.ended || tts.loading || tts.mode !== 'audio' || !tts.el) return;
    if (tts.userPaused) { ttsPaint(); return; }
    ttsInterrupted();
  });
  a.addEventListener('ended', () => {
    if (tts.beepNext) { const n = tts.beepNext; tts.beepNext = null; return ttsStart(n.el, true, 0, n.tail); }
    if (tts.loading || tts.mode !== 'audio') return;
    if (tts.parts && tts.pi < tts.parts.length - 1) { ttsPosForget(tts.hash); return ttsStart(ttsRelink(), true, tts.pi + 1); }
    ttsReadOn();
  });
  a.addEventListener('error', () => { if (tts.loading || !tts.el) return; toast('Read aloud stopped: the audio could not be played', true); ttsStop(); });
  a.addEventListener('ratechange', ttsSession);
  tts.audio = a;
  return a;
}
for (const ev of ['visibilitychange', 'focus', 'pageshow']) {
  window.addEventListener(ev, () => { if (!document.hidden && tts.retry) ttsTryResume(); });
}
window.addEventListener('pagehide', () => { if (tts.audio && tts.el && tts.mode === 'audio') ttsPosSave(tts.hash, tts.audio.currentTime); });

/* Fallback only: the phone's own voice, in chunks, when the desktop has no speech engine. */
function ttsSpeak() {
  const my = ++tts.token;                      // a stale utterance's onend must not advance the new one
  speechSynthesis.cancel();
  if (!tts.el) return ttsStop();
  if (tts.i >= tts.chunks.length) return ttsReadOn();
  const u = new SpeechSynthesisUtterance(tts.chunks[tts.i]);
  u.rate = tts.rate;
  u.onend = () => { if (my !== tts.token) return; tts.i++; ttsSpeak(); };
  u.onerror = (ev) => { if (my !== tts.token || ev.error === 'interrupted' || ev.error === 'canceled') return; toast('Read aloud stopped: ' + ev.error); ttsStop(); };
  ttsPaint(); ttsFollow();
  speechSynthesis.speak(u);
}

async function ttsStart(msgEl, chained, part, tail) {
  if (!chained && tts.el === msgEl) return ttsToggle();    // the same button again = pause / play
  const whole = ttsText(msgEl), full = tail || whole;
  const parts = part ? tts.parts : ttsSplit(full);
  const pi = part || 0, text = parts[pi];
  if (!text) return chained ? (tts.el = msgEl, tts.full = whole, ttsReadOn()) : undefined;
  if (chained) {                               // keep the audio element playing, so a locked screen carries on
    if (typeof speechSynthesis !== 'undefined') { try { speechSynthesis.cancel(); } catch {} }
    if (tts.el) tts.el.classList.remove('speaking');
  } else ttsStop();
  const my = ++tts.token;
  tts.parts = parts; tts.pi = pi;
  tts.el = msgEl; tts.full = whole; tts.waiting = false; tts.idx = ttsSpeakable().indexOf(msgEl); tts.hash = ttsHash(text); tts.userScrollAt = chained ? tts.userScrollAt : 0; tts.userPaused = false; tts.loading = true; tts.mode = 'audio';
  const a = ttsAudio();
  if (!chained) { try { a.src = ttsSilent(); const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch {} }   // inside the tap
  ttsSessionInit(); ttsMeta();
  ttsPaint();
  let out;
  try { out = await api('/api/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), timeoutMs: 180000 }); }
  catch (e) {
    if (my !== tts.token) return;
    if (typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined') {
      a.pause(); tts.loading = false; tts.mode = 'synth'; tts.chunks = ttsChunks(parts.slice(pi).join(' ')); tts.i = 0;
      toast('The desktop has no speech engine, so this uses the phone voice and stops when the screen locks.');
      return ttsSpeak();
    }
    toast('Read aloud failed: ' + ((e && e.message) || 'no speech engine'), true); return ttsStop();
  }
  if (my !== tts.token) return;
  const saved = ttsPosLoad()[tts.hash];
  const startAt = saved && saved.t > 3 ? saved.t : 0;
  a.src = '/api/tts-audio?a=' + encodeURIComponent(out.key);
  a.playbackRate = tts.rate;
  await new Promise((res) => {
    const done = () => { a.removeEventListener('loadedmetadata', done); a.removeEventListener('error', done); res(); };
    a.addEventListener('loadedmetadata', done); a.addEventListener('error', done);
    setTimeout(done, 15000);
  });
  if (my !== tts.token) return;
  if (startAt && a.duration > startAt + 3) { a.currentTime = startAt; toast('Resuming from ' + ttsClock(startAt)); }
  tts.loading = false; tts.savedAt = 0;
  a.playbackRate = tts.rate;
  const p = a.play(); if (p && p.catch) p.catch(() => { tts.userPaused = true; toast('Tap ▶ to start the audio.'); ttsPaint(); });
  ttsSession(); ttsPaint(); ttsFollow();
  ttsPrefetch();
}
function ttsStop() {
  tts.token++;
  ttsHold();
  if (typeof speechSynthesis !== 'undefined') { try { speechSynthesis.cancel(); } catch {} }
  if (tts.audio) { try { tts.audio.pause(); tts.audio.removeAttribute('src'); tts.audio.load(); } catch {} }
  if ('mediaSession' in navigator) { try { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; } catch {} }
  if (tts.el) tts.el.classList.remove('speaking');
  tts.el = null; tts.chunks = []; tts.i = 0; tts.loading = false; tts.userPaused = false; tts.seeking = false; tts.mode = 'audio'; tts.beepNext = null; tts.waiting = false;
  ttsPaint();
}
if (TTS_OK) {
  $('log').addEventListener('click', (e) => {
    const b = e.target.closest('.speak');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    ttsStart(b.closest('.msg'));
  });
  for (const ev of ['touchmove', 'wheel']) $('log').addEventListener(ev, () => { tts.userScrollAt = Date.now(); }, { passive: true });
}

/* Find in this session (g784: "ability to search inside a session if I want to find a text").
   The desktop searches the WHOLE transcript (/api/session-search: his messages, peers', the replies;
   never tool steps), so a match in history not loaded yet is still found. Here every match in what is
   loaded is marked; ▲ walks to older ones, paging history in until the next older hit is on screen;
   ▼ walks back toward now. The marks are re-applied after every render, and the bar is an overlay,
   so opening it or a new message arriving never moves what he is reading (g780). */
// `var`: renderLog can run before this line does (a const would be in its dead zone then).
var finder = { q: '', sid: null, hits: [], occ: 0, truncated: false, cur: null, seq: 0, timer: 0, work: false };
const FIND_SKIP = 'button, .tick, .speak, .more, mark, script, style, .work, .stamp';
// With "Include working steps" ticked, the steps are searched too (not their collapsed summary line).
const FIND_SKIP_WORK = 'button, .tick, .speak, .more, mark, script, style, .stamp, details.work > summary';
// The tick is remembered per session; unticked (the default) searches only what was said.
const FIND_WORK_KEY = 'rm.findWork';
function findWorkFor(sid) {
  try { return !!(JSON.parse(localStorage.getItem(FIND_WORK_KEY) || '{}') || {})[sid]; } catch { return false; }
}
function findWorkSave(sid, on) {
  try {
    const m = JSON.parse(localStorage.getItem(FIND_WORK_KEY) || '{}') || {};
    if (on) m[sid] = 1; else delete m[sid];
    localStorage.setItem(FIND_WORK_KEY, JSON.stringify(m));
  } catch {}
}
// Open every fold around a match -- the step group, a tool's own details, a clamped result -- and keep
// the group open across the next render, which rebuilds the log with its folds closed.
function findOpenAround(m) {
  for (let d = m.closest('details'); d; d = d.parentElement && d.parentElement.closest('details')) {
    if (!d.open) d.open = true;
    if (d.matches('details.work') && d.dataset.key) state.openGroups.add(d.dataset.key);
  }
}

function findMarks() { return [...$('log').querySelectorAll('mark.hit')]; }
function findRow(m) { let el = m; while (el && el.parentElement !== $('log')) el = el.parentElement; return el; }
// A match is named by its row and its place in that row, so it survives renders and older pages.
function findRef(m) {
  const row = findRow(m); if (!row) return null;
  return { key: anchorKey(row), k: [...row.querySelectorAll('mark.hit')].indexOf(m) };
}
function findByRef(marks, ref) {
  if (!ref) return -1;
  return marks.findIndex(m => { const r = findRef(m); return r && r.key === ref.key && r.k === ref.k; });
}

function findUnmark() {
  const parents = new Set();
  for (const m of findMarks()) { parents.add(m.parentNode); m.replaceWith(document.createTextNode(m.textContent)); }
  for (const p of parents) if (p) p.normalize();
}
function findMark() {
  const q = finder.q.toLowerCase(), log = $('log');
  if (!q) return;
  for (const row of log.children) {
    if (!(row.matches('.msg, .peer') || (finder.work && row.matches('details.work'))) || row.matches('.sentfile')) continue;
    const skip = finder.work ? FIND_SKIP_WORK : FIND_SKIP;
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => n.parentElement.closest(skip) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT });
    const nodes = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.nodeValue.toLowerCase().includes(q)) nodes.push(n);
    for (const n of nodes) {
      const text = n.nodeValue, low = text.toLowerCase(), frag = document.createDocumentFragment();
      let from = 0, at = low.indexOf(q);
      while (at >= 0) {
        if (at > from) frag.appendChild(document.createTextNode(text.slice(from, at)));
        const mk = document.createElement('mark'); mk.className = 'hit'; mk.textContent = text.slice(at, at + q.length);
        frag.appendChild(mk);
        from = at + q.length; at = low.indexOf(q, from);
      }
      if (from < text.length) frag.appendChild(document.createTextNode(text.slice(from)));
      n.replaceWith(frag);
    }
  }
}
// Called at the end of every renderLog: the rebuilt log lost the marks.
function findRemark() {
  if (!finder || !finder.q) return;
  if (finder.sid !== state.open) { findClose(); return; }
  findMark();
  const marks = findMarks(), i = findByRef(marks, finder.cur);
  if (i >= 0) { marks[i].classList.add('cur'); findOpenAround(marks[i]); }
  findCount();
}
function findCount() {
  const el = $('find-n'); if (!el) return;
  if (!finder.q) { el.textContent = ''; return; }
  const marks = findMarks(), i = findByRef(marks, finder.cur);
  const total = Math.max(finder.occ, marks.length);
  if (!total) { el.textContent = finder.busy ? '…' : 'none'; return; }
  // Everything not loaded is older than everything loaded, so a loaded match's number counts them in.
  el.textContent = (i >= 0 ? (total - marks.length + i + 1) + '/' : '') + total + (finder.truncated ? '+' : '');
}

function findShow(m) {
  for (const x of findMarks()) x.classList.remove('cur');
  m.classList.add('cur');
  finder.cur = findRef(m);
  const body = m.closest('[data-ck]');
  if (body && body.classList.contains('clamp')) {
    body.classList.remove('clamp');
    state.expanded.add(body.dataset.ck); state.closedClamps.delete(body.dataset.ck);
    const more = body.nextElementSibling; if (more && more.classList.contains('more')) more.textContent = 'Show less';
  }
  findOpenAround(m);
  const log = $('log');
  const y = m.getBoundingClientRect().top - log.getBoundingClientRect().top + log.scrollTop - log.clientHeight / 3;
  logAtBottom = false;
  setScrollTop(log, Math.max(0, Math.min(y, log.scrollHeight - log.clientHeight)));
  logAtBottom = nearBottom(log);
  heldAnchor = logAtBottom ? null : readingAnchor(log);
  renderJump(); findCount();
}

// Page older history in until the transcript byte `byte` is loaded (the hit's line).
async function findLoadUntil(byte) {
  const sid = state.open;
  for (let guard = 0; guard < 80 && state.open === sid && state.hasMore && state.oldestByte > byte; guard++) {
    while (state.loadingMore) await new Promise(r => setTimeout(r, 100));
    if (!(state.hasMore && state.oldestByte > byte)) break;
    state.loadingMore = true;
    try {
      const d = await api(`/api/session/${encodeURIComponent(sid)}?before=${state.oldestByte}&limit=200`);
      if (state.open !== sid) return;
      const older = d.transcript.messages || [];
      state.oldestByte = d.transcript.startByte;
      state.hasMore = !!d.transcript.hasMore && older.length > 0;
      const seen = new Set(state.messages.map(keyOf));
      const fresh = older.filter(m => !seen.has(keyOf(m)));
      if (fresh.length) renderLog(fresh.concat(state.messages), true);
    } finally { state.loadingMore = false; }
  }
}

async function findStep(dir) {
  if (!finder.q) return;
  let marks = findMarks(), i = findByRef(marks, finder.cur);
  if (i < 0) i = dir < 0 ? marks.length : -1;     // nothing current yet: ▲ starts at the newest
  let j = i + dir;
  if (j < 0) {
    const older = finder.hits.filter(h => h.byte < state.oldestByte);
    if (!older.length) { toast('No earlier match'); return; }
    const before = marks.length;
    finder.busy = true; findCount();
    try { await findLoadUntil(older[older.length - 1].byte); } catch (e) { toast('Could not load older messages: ' + e.message, true); }
    finder.busy = false;
    marks = findMarks();
    j = marks.length - before - 1;                  // the newest of the matches just loaded
    if (j < 0) { findCount(); toast('No earlier match'); return; }
  }
  if (j >= marks.length) { toast('No later match'); return; }
  findShow(marks[j]);
}

async function findRun(q) {
  const seq = ++finder.seq, sid = state.open;
  findUnmark();
  finder.q = q; finder.sid = sid; finder.cur = null; finder.hits = []; finder.occ = 0; finder.truncated = false;
  if (!q || q.length < 2 || !sid) { findCount(); return; }
  finder.busy = true;
  findMark(); findCount();
  try {
    const r = await api(`/api/session-search?id=${encodeURIComponent(sid)}&q=${encodeURIComponent(q)}` + (finder.work ? '&work=1' : ''));
    if (seq !== finder.seq) return;
    finder.hits = r.hits || []; finder.occ = r.occurrences || 0; finder.truncated = !!r.truncated;
  } catch (e) { if (seq === finder.seq) toast('Search failed: ' + e.message, true); }
  finder.busy = false;
  if (seq !== finder.seq) return;
  findCount();
  if (findMarks().length || finder.hits.length) findStep(-1);   // start at the newest match
}

function findOpen() {
  if (!state.open) { toast('Open a session first'); return; }
  const bar = $('findbar');
  bar.style.top = document.querySelector('#main > .bar').offsetHeight + 'px';
  bar.hidden = false;
  finder.work = findWorkFor(state.open);
  $('find-work').checked = finder.work;
  $('find-q').focus(); $('find-q').select();
}
function findClose() {
  ++finder.seq;
  $('findbar').hidden = true;
  findUnmark();
  finder.q = ''; finder.cur = null; finder.hits = []; finder.occ = 0;
  findCount();
}
if ($('btn-find')) {
  $('btn-find').addEventListener('click', () => ($('findbar').hidden ? findOpen() : findClose()));
  $('find-x').addEventListener('click', findClose);
  $('find-prev').addEventListener('click', () => findStep(-1));
  $('find-work').addEventListener('change', () => {
    finder.work = $('find-work').checked;
    findWorkSave(state.open, finder.work);
    const v = $('find-q').value.trim();
    clearTimeout(finder.timer); findRun(v);
    $('find-q').focus();
  });
  $('find-next').addEventListener('click', () => findStep(1));
  $('find-q').addEventListener('input', () => {
    clearTimeout(finder.timer);
    const v = $('find-q').value.trim();
    finder.timer = setTimeout(() => findRun(v), 350);
  });
  $('find-q').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); findClose(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      const v = $('find-q').value.trim();
      if (v !== finder.q) { clearTimeout(finder.timer); findRun(v); } else findStep(e.shiftKey ? 1 : -1);
    }
  });
}

/* Land on one message from a board card (g785: "clicking it didn't open the relevant message in that
   session"). A card's anchor names the message by its transcript uuid; without one, the card's own
   words are searched (a quoted phrase first, then its goal id such as "g769"), taking the hit nearest
   to when the card was raised. Either way the desktop finds it across the WHOLE transcript (the g784
   search), history is paged in until it is loaded, and the view lands with that message highlighted. */
function rowsWithTimes() {
  const out = [];
  for (const el of $('log').children) {
    if (el.matches('.stamp')) { const last = out[out.length - 1]; if (last && !last.ts) last.ts = el.dataset.ts; continue; }
    if (!el.matches('.msg, .peer')) continue;
    const inner = el.matches('.peer') ? el.querySelector('.stamp[data-ts]') : null;
    out.push({ el, ts: inner ? inner.dataset.ts : null });
  }
  return out;
}
const landNorm = (t) => String(t || '').replace(/[*_`~#>\[\]()]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
function landTarget(row, needle) {
  const want = landNorm(needle).slice(0, 40);
  if (want.length >= 6) {
    const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const v = landNorm(n.nodeValue);
      if (v.length >= 6 && (v.includes(want.slice(0, Math.min(want.length, v.length))) || want.startsWith(v.slice(0, 24)))) {
        const r = document.createRange(); r.selectNodeContents(n); return r;
      }
    }
  }
  return row;
}
async function landAtHit(hit, needle) {
  if (!hit || !state.open) return false;
  await findLoadUntil(hit.byte);
  const rows = rowsWithTimes().filter(r => r.ts && String(r.ts) <= String(hit.ts));
  const row = rows.length ? rows[rows.length - 1].el : null;
  if (!row) return false;
  return landOnRow(row, needle || hit.snippet);
}
function landOnRow(row, needle) {
  const body = row.querySelector('[data-ck].clamp');
  if (body) {
    body.classList.remove('clamp'); state.expanded.add(body.dataset.ck); state.closedClamps.delete(body.dataset.ck);
    const more = body.nextElementSibling; if (more && more.classList.contains('more')) more.textContent = 'Show less';
  }
  if (row.matches('details') && !row.open) row.open = true;
  const log = $('log');
  const at = landTarget(row, needle);
  const y = at.getBoundingClientRect().top - log.getBoundingClientRect().top + log.scrollTop - log.clientHeight / 4;
  logAtBottom = false;
  setScrollTop(log, Math.max(0, Math.min(y, log.scrollHeight - log.clientHeight)));
  logAtBottom = nearBottom(log);
  heldAnchor = logAtBottom ? null : readingAnchor(log);
  renderJump();
  row.classList.add('askhit');
  setTimeout(() => row.classList.remove('askhit'), 2600);
  return true;
}
async function landAtAnchor(sid, { uuid = '', text = '', raised = '' } = {}) {
  if (!sid || state.open !== sid) return false;
  const ask = (q, u) => api(`/api/session-search?id=${encodeURIComponent(sid)}&q=${encodeURIComponent(q || '')}` + (u ? '&uuid=' + encodeURIComponent(u) : ''));
  try {
    if (uuid) {
      const r = await ask('', uuid);
      if (r.hits && r.hits[0] && await landAtHit(r.hits[0], r.hits[0].snippet)) return true;
    }
    const t = String(text || '');
    // A quote opens after a space and closes before one, so "couldn't ... Android's" is not a phrase.
    const quoted = [...t.matchAll(/(?:^|[\s(])["'‘“]([^"'’”\n]{8,80})["'’”](?=[\s.,;:)!?]|$)/g)].map(m => m[1]).slice(0, 3);
    const goals = [...new Set(t.match(/\bg\d{2,4}[a-z]?\b/gi) || [])].slice(0, 2);
    const when = Date.parse(raised) || 0;
    for (const q of quoted.concat(goals)) {
      const r = await ask(q);
      const hits = r.hits || [];
      if (!hits.length) continue;
      const best = when ? hits.reduce((a, h) => Math.abs(Date.parse(h.ts) - when) < Math.abs(Date.parse(a.ts) - when) ? h : a)
                        : hits[hits.length - 1];
      if (await landAtHit(best, q)) return true;
    }
  } catch (e) { toast('Could not find that message: ' + e.message, true); }
  return false;
}
window.landAtAnchor = landAtAnchor;

/* Tap a quote, go to what it quotes (14-Nov, Ashwar: "if I click on the quote, it would be possible to take to the message
   from where we quoted?"). The original is looked for among the rows on screen first, newest one older than the reply;
   failing that the desktop searches the whole transcript (the g784 search) and older history is paged in until it is
   loaded, as a board card's landing does. The tap also opens the quote in full, as it did before. */
async function goToQuote(q) {
  const text = String(q.dataset.qt || '').trim();
  const role = q.dataset.qr || '';
  const from = q.closest('.msg, details.peer');
  const fromTs = from && from.dataset.mts ? String(from.dataset.mts) : '';
  const want = landNorm(text).slice(0, 80);
  const open = () => {};   // the tap already opened it
  if (want.length < 4) return open();
  const sel = role === 'user' ? '.msg.user' : role === 'assistant' ? '.msg.assistant' : '.msg.user, .msg.assistant, details.peer';
  const local = () => {
    let best = null;
    for (const el of $('log').querySelectorAll(sel)) {
      if (el === from || (fromTs && el.dataset.mts && String(el.dataset.mts) >= fromTs)) continue;
      const c = el.cloneNode(true); c.querySelectorAll('.quote, button, .stamp').forEach(n => n.remove());
      if (landNorm(c.textContent).includes(want)) best = el;
    }
    return best;
  };
  const row = local();
  if (row) return landOnRow(row, text) || open();
  if (!state.open) return open();
  // A phrase the raw transcript line holds as typed: the first line, no quote marks or backslashes (JSON escapes those).
  const first = (text.split('\n').find(l => l.trim()) || '').trim().split(/["\\]/)[0];
  const phrase = first.length > 60 ? first.slice(0, 60).replace(/\s+\S*$/, '') : first;
  if (phrase.length < 4) return open();
  try {
    const r = await api(`/api/session-search?id=${encodeURIComponent(state.open)}&q=${encodeURIComponent(phrase)}`);
    const hits = (r.hits || []).filter(h => (!role || h.role === role) && (!fromTs || !h.ts || String(h.ts) < fromTs));
    if (hits.length && await landAtHit(hits[hits.length - 1], text)) return;
    toast('The quoted message is not in this session any more.');
  } catch (e) { toast('Could not find the quoted message: ' + e.message, true); }
  open();
}

// The reply chips above the box, one per message he is answering. Kept per session, like the draft.
function quotesKey(id) { return 'baton.quotes.' + id; }
function loadQuotes(id) {
  try { const a = JSON.parse(localStorage.getItem(quotesKey(id)) || '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
}
function saveQuotes(id, list) {
  if (!id) return;
  try { if (list.length) localStorage.setItem(quotesKey(id), JSON.stringify(list)); else localStorage.removeItem(quotesKey(id)); } catch {}
}
function renderQuotes() {
  const wrap = $('quotes');
  if (!wrap) return;
  const list = state.open ? loadQuotes(state.open) : [];
  wrap.classList.toggle('hidden', !list.length);
  // A batch (any reply to selected words) shows its count, and every chip its own reply box.
  const batch = isBatch(list);
  wrap.innerHTML = (batch && list.length > 1 ? '<div class="qcount">' + list.length + ' replies · sent together</div>' : '') +
    list.map((q, i) => '<div class="qchip' + (batch ? ' qsel' : '') + '"><div class="qchip-text"><span class="qwho">' + (batch ? (i + 1) + '. ' : '') + 'Replying to ' + esc(q.mine ? 'yourself' : (q.who || 'Claude')) + '</span>' +
    '<div class="qchip-line">' + esc(String(q.text || '').replace(/\*\*|`/g, '').replace(/\s+/g, ' ').slice(0, 200)) + '</div>' +
    (batch ? '<textarea class="qnote" rows="1" enterkeyhint="done" data-qn="' + i + '" placeholder="Your reply to this…">' + esc(q.note || '') + '</textarea>' : '') + '</div>' +
    '<button class="x" type="button" data-qi="' + i + '" aria-label="Cancel this reply">&times;</button></div>').join('');
  wrap.querySelectorAll('.qnote').forEach(autosizeNote);
}
function autosizeNote(t) { t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 140) + 'px'; }
// His reply under a selection is saved as he types it, so it survives the app going to the background.
$('quotes').addEventListener('input', (e) => {
  const t = e.target.closest('.qnote');
  if (!t || !state.open) return;
  const list = loadQuotes(state.open);
  const q = list[Number(t.dataset.qn)];
  if (!q) return;
  q.note = t.value;
  saveQuotes(state.open, list);
  autosizeNote(t);
});
/* Enter in a reply's own small box queues it (14-Nov, Ashwar: "pressing Enter there should take this message to the
   bottom main message bar, like a queue. Right now it gets queued, but when I click outside ... then it gets queued in
   the message box. Same behavior when I press Enter in the small reply box, or the reply I do by swiping right"). So
   Enter does what a tap outside does: the box closes and the reply waits as its chip above the main bar, to go with
   the next send. Shift+Enter is a new line. The main box is untouched: there Enter is a new line and Send sends.
   A phone keyboard often sends no Enter keydown at all, only a line break as input, so both are caught. */
let qnoteShift = false;
function queueNote(t) {
  const v = t.value.replace(/\s+$/, '');
  if (v !== t.value) { t.value = v; t.dispatchEvent(new Event('input', { bubbles: true })); }
  t.blur();
}
$('quotes').addEventListener('keydown', (e) => {
  const t = e.target.closest && e.target.closest('.qnote');
  if (!t || e.key !== 'Enter' || e.isComposing) return;
  if (e.shiftKey) { qnoteShift = true; return; }
  e.preventDefault();
  queueNote(t);
});
$('quotes').addEventListener('beforeinput', (e) => {
  const t = e.target.closest && e.target.closest('.qnote');
  if (!t) return;
  const br = e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph' || (e.inputType === 'insertText' && e.data === '\n');
  if (!br) return;
  if (qnoteShift) { qnoteShift = false; return; }
  e.preventDefault();
  queueNote(t);
});
/* Long-press words in a message, then "↩ Reply". The phone's own Copy/Share bar stays where it is (above the selection);
   this pill sits under it. Tapping it quotes ONLY the selected words, adds a chip with its own reply box, and keeps
   going: select more words anywhere, reply to each, then send them all as one message. */
function addSelReply(role, ts, text) {
  if (!state.open) return;
  text = String(text || '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) return;
  const list = loadQuotes(state.open);
  let i = list.findIndex(q => q.sel && q.ts === ts && q.text === text);
  if (i < 0) {
    const m = replyIndex.get(role + '|' + ts);
    list.push({ role, ts, text, sel: true, note: '', when: quoteWhen(ts), mine: role === 'user', who: role === 'peer' ? (m ? peerName(m) : 'another session') : role === 'assistant' ? 'Claude' : '' });
    i = list.length - 1;
    saveQuotes(state.open, list);
  }
  renderQuotes();
  const box = document.querySelector('#quotes .qnote[data-qn="' + i + '"]');
  if (box) { box.focus(); box.scrollIntoView({ block: 'nearest' }); }
}
(function selectionReply() {
  const pill = document.createElement('button');
  pill.id = 'sel-reply'; pill.type = 'button'; pill.className = 'sel-reply hidden'; pill.textContent = '↩ Reply';
  document.body.appendChild(pill);
  let pick = null, timer = 0;
  const rowOf = (n) => { const e = n && (n.nodeType === 1 ? n : n.parentElement); return e && e.closest && e.closest('#log .msg.assistant[data-mts], #log .msg.user[data-mts], #log details.peer[data-mts]'); };
  const hide = () => { pill.classList.add('hidden'); pick = null; };
  const look = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return hide();
    const row = rowOf(sel.anchorNode);
    if (!row || row !== rowOf(sel.focusNode)) return hide();   // a selection across two messages has no one author
    const text = sel.toString().trim();
    if (!text) return hide();
    const role = row.matches('.peer') ? 'peer' : row.matches('.user') ? 'user' : 'assistant';
    pick = { role, ts: row.dataset.mts, text };
    const r = sel.getRangeAt(0).getBoundingClientRect();
    pill.classList.remove('hidden');
    const w = pill.offsetWidth || 90, h = pill.offsetHeight || 36;
    let top = r.bottom + 10;
    if (top + h > innerHeight - 8) top = Math.max(8, r.top - h - 56);   // under the phone's bar would be off screen
    pill.style.top = top + 'px';
    pill.style.left = Math.max(8, Math.min(innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
  };
  /* 15-Nov (Ashwar): "when I try to select a message and drag up and down, my starting cursor gets moved and it selects
     all." A handle dragged past the bubble's edge landed in the gaps between messages, and the phone grew the selection to
     the whole log. Now, once a selection starts in a message, every OTHER message stops being selectable until it is
     cleared, so the handles stay inside that one bubble. (The log is not rebuilt or scrolled while text is selected.) */
  const log = $('log');
  let root = null;
  const fence = () => {
    const sel = window.getSelection();
    const row = sel && !sel.isCollapsed && sel.rangeCount ? rowOf(sel.anchorNode) : null;
    if (row === root) return;
    if (root) root.classList.remove('sel-root');
    root = row;
    if (root) root.classList.add('sel-root');
    document.documentElement.classList.toggle('selecting', !!root);
  };
  window.selFence = fence;   // tests
  document.addEventListener('selectionchange', () => { fence(); clearTimeout(timer); timer = setTimeout(look, 120); });
  window.selReplyLook = look;   // tests call it directly
  $('log').addEventListener('scroll', () => { if (pick) look(); }, { passive: true });
  // pointerdown would move the selection; keep it until the click has read it.
  pill.addEventListener('pointerdown', (e) => e.preventDefault());
  pill.addEventListener('mousedown', (e) => e.preventDefault());
  pill.addEventListener('click', () => {
    const p = pick;
    hide();
    try { window.getSelection().removeAllRanges(); } catch {}
    if (p) addSelReply(p.role, p.ts, p.text);
  });
})();
function quoteWhen(ts) {
  const d = new Date(Date.parse(ts || ''));
  if (isNaN(d)) return '';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}
// role + time name the message; the index holds it as drawn, and the bubble's own text covers a row it no longer has.
function replyTo(role, ts, el) {
  if (!state.open) return;
  const m = replyIndex.get(role + '|' + ts);
  let text = m ? String(m.text || '') : '';
  if (role === 'user' && text) { const p = splitQuotes(text); text = p.body || (p.batch ? p.quotes.map(q => q.note).filter(Boolean).join('\n') : '') || p.quotes.map(q => q.text).join('\n'); }
  if (!text && el) { const c = el.cloneNode(true); c.querySelectorAll('button, .stamp, .tick, .quote, summary').forEach(n => n.remove()); text = (c.innerText || c.textContent || '').trim(); }
  if (!text) return toast('Nothing to quote in that message.');
  const list = loadQuotes(state.open);
  if (list.some(q => q.ts === ts && q.role === role)) { $('input').focus(); return; }   // the same message twice is one quote
  list.push({ role, ts, text, when: quoteWhen(ts), mine: role === 'user', who: role === 'peer' ? (m ? peerName(m) : 'another session') : role === 'assistant' ? 'Claude' : '' });
  saveQuotes(state.open, list);
  renderQuotes();
  $('input').focus();
}
$('quotes').addEventListener('click', (e) => {
  const b = e.target.closest('[data-qi]');
  if (!b) return;
  const list = loadQuotes(state.open);
  list.splice(Number(b.dataset.qi), 1);
  saveQuotes(state.open, list);
  renderQuotes();
});
/* 15-Nov (Ashwar): "Relay mode does not have a feature to copy an entire message." ⧉ Copy beside ↩ Reply copies the whole
   message as written (markdown), his own or Claude's, and says "Copied". */
async function copyText(text) {
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch {}
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none';
  document.body.appendChild(ta);
  ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false; try { ok = document.execCommand('copy'); } catch {}
  ta.remove();
  return ok;
}
async function copyMessage(role, ts) {
  const m = replyIndex.get(role + '|' + ts);
  const text = m && String(m.text || '').split(String.fromCharCode(13)).join('').trim();
  if (!text) return toast('Nothing to copy', true);
  toast((await copyText(text)) ? 'Copied' : 'Could not copy', false);
}
window.copyMessage = copyMessage;   // tests
/* 23-Nov (Ashwar, from his phone: code blocks have no copy button, so he cannot copy commands). Every fenced block has a
   Copy chip; it copies the block's text exactly as shown (the label is CSS, so it is never part of the text). */
document.addEventListener('click', async (e) => {
  const b = e.target.closest && e.target.closest('.code-copy');
  if (!b) return;
  e.stopPropagation(); e.preventDefault();
  const pre = b.parentElement && b.parentElement.querySelector('pre');
  const text = pre ? pre.textContent : '';
  if (!text) return toast('Nothing to copy', true);
  const ok = await copyText(text);
  b.dataset.done = ok ? '1' : '0';
  clearTimeout(b._t); b._t = setTimeout(() => { delete b.dataset.done; }, 1600);
  if (!ok) toast('Could not copy', true);
}, true);
$('log').addEventListener('click', (e) => {
  const cp = e.target.closest('.msg-copy');
  if (cp) { e.stopPropagation(); return copyMessage(cp.dataset.role, cp.dataset.ts); }
  const r = e.target.closest('.msg-reply');
  if (r) { e.stopPropagation(); return replyTo(r.dataset.role, r.dataset.ts); }
  const q = e.target.closest('.quote');
  if (q && !e.target.closest('a')) {
    // The quote opens in full (or closes) as before, and the view goes to the message it quotes.
    q.classList.toggle('open');
    if (q.classList.contains('open')) openQuotes.add(q.dataset.qk); else openQuotes.delete(q.dataset.qk);
    goToQuote(q);
  }
});
/* Swipe a message right to reply. The bubbles are touch-action:pan-y, so the browser keeps every vertical scroll and
   only a sideways drag reaches this code; no listener here can hold up a scroll. Nothing starts from the screen's left
   edge (the phone's own back gesture), inside a sideways-scrolling code block or table, over selected text, or after a
   long press (he is selecting). The log is rebuilt under the finger when a reply arrives, so the row is found again by id. */
(function swipeToReply() {
  const log = $('log');
  const FIRE = 60, EDGE = 24, LOCK = 10, MAX = 92;
  let s = null;
  const rowOf = (t) => t.closest && t.closest('.msg.assistant[data-mts], .msg.user[data-mts], details.peer[data-mts]');
  const scrollsSideways = (t, top) => { for (let n = t; n && n !== top; n = n.parentElement) { if (n.scrollWidth > n.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(n).overflowX)) return true; } return false; };
  const live = () => { if (s.el.isConnected) return s.el; const n = log.querySelector(s.sel); if (n) s.el = n; return n; };
  const paint = (dx, animate) => {
    const el = live(); if (!el) return;
    el.style.transition = animate ? 'transform .18s ease' : 'none';
    el.style.transform = dx ? 'translateX(' + dx + 'px)' : '';
    el.classList.toggle('swiping', dx > 0);
    el.style.setProperty('--swipe', String(Math.min(1, dx / FIRE)));
  };
  // A touch keeps firing at the node it began on even after a rebuild removes it, and a removed node no longer bubbles to
  // the log. So the rest of the gesture listens on that node.
  const onMove = (e) => {
    if (!s) return;
    if (e.touches.length !== 1) { if (s.on) paint(0, true); s = null; return; }
    const t = e.touches[0], dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (!s.on) {
      if (Math.abs(dx) < LOCK && Math.abs(dy) < LOCK) return;
      // 23-Nov: a thumb swipe arcs; 1.5 x the vertical travel refused a natural one. A refusal of a real rightward drag is
      // reported to the PC log, so the next "swipe does not work" says why.
      const why = dx <= 0 ? '' : Math.abs(dx) < Math.abs(dy) * 1.2 ? 'angle' : Date.now() - s.at > 450 ? 'slow' : '';
      if (dx <= 0 || why) { if (why && dx >= 40) clientLog('swipe: not a reply (' + why + ') dx=' + Math.round(dx) + ' dy=' + Math.round(dy) + ' ms=' + (Date.now() - s.at)); s = null; return; }
      s.on = true;
    }
    s.dx = Math.max(0, dx);
    const shown = s.dx < FIRE ? s.dx : Math.min(MAX, FIRE + (s.dx - FIRE) * 0.35);
    paint(shown, false);
    if (s.dx >= FIRE && !s.buzzed) { s.buzzed = true; if (navigator.vibrate) { try { navigator.vibrate(12); } catch {} } }
    if (s.dx < FIRE) s.buzzed = false;
  };
  const onEnd = (e) => {
    const node = e.currentTarget;
    node.removeEventListener('touchmove', onMove);
    node.removeEventListener('touchend', onEnd);
    node.removeEventListener('touchcancel', onEnd);
    if (!s) return;
    const g = s;
    if (g.on) {
      paint(0, true);
      if (e.type === 'touchend' && g.dx >= FIRE) { try { const sl = window.getSelection(); if (sl && !sl.isCollapsed) sl.removeAllRanges(); } catch {} replyTo(g.role, g.ts, live() || g.el); }
    }
    s = null;
  };
  log.addEventListener('touchstart', (e) => {
    s = null;
    if (e.touches.length !== 1) return;
    const el = rowOf(e.target), t = e.touches[0];
    if (!el || t.clientX < EDGE || scrollsSideways(e.target, el)) return;
    // 23-Nov: only a selection IN this bubble stops a swipe (he is moving its handles). A selection left elsewhere, as after
    // copying a command by hand, blocked every swipe in the chat until he tapped it away ("swipe to reply does not work").
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount && sel.getRangeAt(0).intersectsNode(el)) return;
    const role = el.matches('.peer') ? 'peer' : el.matches('.user') ? 'user' : 'assistant';
    s = { el, role, ts: el.dataset.mts, sel: (role === 'peer' ? 'details.peer' : '.msg.' + role) + '[data-mts="' + CSS.escape(el.dataset.mts) + '"]', x: t.clientX, y: t.clientY, at: Date.now(), on: false, dx: 0, buzzed: false };
    e.target.addEventListener('touchmove', onMove, { passive: true });
    e.target.addEventListener('touchend', onEnd, { passive: true });
    e.target.addEventListener('touchcancel', onEnd, { passive: true });
  }, { passive: true });
})();
