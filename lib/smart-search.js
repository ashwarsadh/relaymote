'use strict';
// smart-search.js — 27-Dec (Ashwar: "the relay mode search is not easy and good ... It is not smart enough to find
// anything"). Searches the local transcript index (lib/transcript-index.js) by meaning and forgiving spelling: each word
// on its own, its word forms, near spellings, Hinglish and similar words. All local; nothing leaves the PC.
const fs = require('fs');
const T = require('./transcript-index');
const { redact } = require('./redact');

// Words that stand for each other. A query word found in a row of this list searches the whole row.
const SIMILAR = [
  'tutorial tutorials guide steps step howto instructions instruction walkthrough tarika',
  'instagram insta facebook meta fb',
  'whatsapp wa watsapp',
  'key keys token tokens apikey secret credential',
  'password passwd login signin otp',
  'photo photos image images pic pics picture foto tasveer screenshot',
  'video videos reel reels promo clip',
  'bill bills invoice invoices challan',
  'payment payments paid pay paisa money amount rupees upi neft rtgs',
  'order orders po purchase',
  'buyer buyers customer customers client clients party',
  'sample samples design designs style styles',
  'print prints cad cads separation',
  'email emails mail mails gmail',
  'link links url website site page',
  'phone mobile android handset',
  'pc computer server system kkfeserver',
  'delete remove hatao',
  'fix fixed repair solve sahi theek thik',
  'gst gstr tax returns filing',
  'tds traces challan',
  'price prices rate rates cost costing quote quotation',
  'shipment shipping courier fedex awb dispatch parcel',
  'catalogue catalog collection lookbook',
  'app apk application',
  'report summary status',
  'send sent bhejo bhej forward',
  'stock inventory',
  'scarf scarves stole stoles',
  'kaftan kaftans poncho',
  'alarm reminder',
  'search find dhundo',
  'backup restore',
  'printer printing label labels',
  'domain dns cloudflare',
  'publish published release upload playstore',
];
const STOP = new Set(('a an the of to in on at for and or is are was were be been i you he she it we my me your our his this that these those with from by as do did does done can could will would should how what when where which who why not no ' +
  'ka ki ke ko se me mein hai hain tha thi the kab kya kaise kyu kyun wala wali wale bhi aur par pe ho kar karo karna kiya gaya raha rahi rahe jo wo woh yeh ye hum mera meri mere aap tum please pls about find search show').split(' '));

const groupOf = new Map();
for (const line of SIMILAR) { const g = line.split(' '); for (const w of g) { if (!groupOf.has(w)) groupOf.set(w, new Set()); for (const x of g) groupOf.get(w).add(x); } }

const words = (s) => (String(s || '').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || []);
function stem(w) {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && (w.endsWith('ed') || w.endsWith('es'))) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}
// Damerau-Levenshtein, given up as soon as it passes `max`.
function distance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let low = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (prev2 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v; if (v < low) low = v;
    }
    if (low > max) return max + 1;
    prev2 = prev; prev = cur;
  }
  return prev[b.length];
}

// ---- the index -------------------------------------------------------------------------------------------------------------
let held = null;   // { file, db, mtimeCheck }
function open(file = T.DB_FILE) {
  if (held && held.file === file) return held;
  if (held) { try { held.db.close(); } catch {} held = null; }
  if (!fs.existsSync(file)) return null;
  const db = T.openDb(file, true);
  db.exec("CREATE VIRTUAL TABLE temp.vocab USING fts5vocab(main, 'm', 'row')");
  held = { file, db, ranges: new Map() };
  return held;
}
function close() { if (held) { try { held.db.close(); } catch {} held = null; } }

const docs = (h, term) => Number((h.db.prepare('SELECT doc FROM temp.vocab WHERE term = ?').get(term) || {}).doc || 0);
/** Near spellings of a word that hardly occurs: same first letter, one or two letters different, much commoner. */
function nearSpellings(h, w) {
  if (w.length < 4 || /\d/.test(w)) return [];
  const mine = docs(h, w);
  if (mine >= 40) return [];
  const key = w[0];
  let range = h.ranges.get(key);
  if (!range) {
    range = h.db.prepare('SELECT term, doc FROM temp.vocab WHERE term >= ? AND term < ? AND doc >= 20 AND length(term) BETWEEN 3 AND 20')
      .all(key, String.fromCodePoint(key.codePointAt(0) + 1));
    h.ranges.set(key, range);
  }
  const max = w.length >= 7 ? 2 : 1;
  return range.map(r => ({ term: r.term, n: Number(r.doc), d: distance(w, r.term, max) }))
    .filter(r => r.d >= 1 && r.d <= max && r.n > mine * 10)
    .sort((a, b) => a.d - b.d || b.n - a.n).slice(0, 3).map(r => r.term);
}

/** The query as concepts: [{ word, exact:[..], similar:[..] }]. */
function concepts(h, q) {
  let list = words(q).filter(w => !STOP.has(w));
  if (!list.length) list = words(q);
  return [...new Set(list)].slice(0, 8).map((word) => {
    const similar = new Set();
    const fixed = h ? nearSpellings(h, word) : [];
    for (const w of [word, ...fixed]) {
      for (const x of groupOf.get(w) || groupOf.get(stem(w)) || []) similar.add(x);
    }
    for (const w of fixed) similar.add(w);
    const s = stem(word);
    if (s !== word) similar.add(s);
    similar.delete(word);
    return { word, similar: [...similar] };
  });
}
const term = (w) => '"' + w.replace(/"/g, '""') + '"' + (w.length >= 4 ? '*' : '');
const group = (c, wide) => wide && c.similar.length ? '(' + [c.word, ...c.similar].map(term).join(' OR ') + ')' : term(c.word);

// ---- who said it -------------------------------------------------------------------------------------------------------------
const NOT_HIS = /^\s*(API JOB|continue where you left off|\(Re-invocation|g\d+ |\d\d-[A-Z][a-z]{2} \d\d:\d\d IST, goal|<scheduled-task|<cross-session|[^]{0,400}<\/?(scheduled-task|cross-session-message)|Another Claude session|<cross-session-message|<task-notification|\[\[urgent\]\]|Stop hook feedback|This session is being continued|\[SYSTEM|The user hasn't heard|Caveat:|<[a-z_-]+>|\d+ goals? [—-]|g\d+ [—-] status|\[Request interrupted|Base directory for this skill|You are )/i;
function whoOf(role, text, kind) {
  if (kind === 'sub') return 'helper';
  if (role === 'assistant') return 'answer';
  if (role === 'queued' || role === 'user') return NOT_HIS.test(text) ? 'other' : 'me';
  return 'work';
}
const LINK = /https?:\/\/\S+/i;
const FILE = /\b[\w-]+\.(pdf|xlsx?|docx?|png|jpe?g|mp4|csv|zip|apk|html|txt|md|psd|tiff?)\b/i;
const STEPS = /(^|\s)(1[.)]|step 1)\s[^]{0,800}?\s(2[.)]|step 2)\s[^]{0,800}?\s(3[.)]|step 3)\s/i;   // the index keeps one line per message

/** Steps he is to follow, not just any numbered list: at least two points that begin with something to do. */
const DO = /(?:^|\s)\d[.)]\s+\*{0,2}(?:\[ \] )?(open|press|tap|go|click|paste|sign|log|choose|enter|select|copy|type|add|scroll|install|turn|switch|reply|check|on|in)\b/gi;
const isSteps = (text) => STEPS.test(text) && (text.match(DO) || []).length >= 2;
function snippetOf(text, terms, from = -1) {
  const flat = text.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n');
  const low = flat.toLowerCase();
  let at = -1, best = 0;
  // the window holding the most different words
  for (const t of terms) {
    let i = low.indexOf(t);
    for (let k = 0; i >= 0 && k < 5; k++, i = low.indexOf(t, i + 1)) {
      const win = low.slice(Math.max(0, i - 80), i + 140);
      const n = terms.filter(x => win.includes(x)).length;
      if (n > best) { best = n; at = i; }
    }
  }
  const a = from >= 0 ? Math.max(0, from - 70) : Math.max(0, (at < 0 ? 0 : at) - 70);
  return (a ? '…' : '') + flat.slice(a, a + 220).trim() + (a + 220 < flat.length ? '…' : '');
}

// ---- search ------------------------------------------------------------------------------------------------------------------
/**
 * opts: { smart (default true), limit, cli (that session only) | first (that session's hits on top), filter:
 *         'me'|'answer'|'link'|'file', days, now, db }
 */
function search(q, opts = {}) {
  const t0 = Date.now(), now = opts.now || Date.now(), smart = opts.smart !== false, limit = opts.limit || 30;
  const h = open(opts.db);
  if (!h) return { ok: false, error: 'the search index is not built yet', hits: [] };
  const list = concepts(smart ? h : null, q);
  if (!list.length) return { ok: false, error: 'type a word to search', hits: [] };

  const howto = list.some(c => c.word === 'tutorial' || c.similar.includes('tutorial'));   // asking for steps: a numbered list is the thing
  const where = ['m MATCH ?', "m.role IN ('user','assistant','queued')"], extra = [];
  if (opts.cli) { where.push('m.cli = ?'); extra.push(opts.cli); }
  const since = opts.days ? new Date(now - opts.days * 86400e3).toISOString() : null;
  if (since) { where.push('m.ts >= ?'); extra.push(since); }
  const sql = (order, more = '') => h.db.prepare(`SELECT m.rowid AS rid, m.cli, m.role, m.ts, m.ln, m.fid, m.text FROM m WHERE ${where.join(' AND ')}${more} ORDER BY ${order} LIMIT ?`);
  const rows = new Map();
  const take = (match, n, recentDays) => {
    const more = recentDays ? ' AND m.ts >= ?' : '';
    const args = [match, ...extra, ...(recentDays ? [new Date(now - recentDays * 86400e3).toISOString()] : []), n];
    for (const r of sql('rank', more).all(...args)) rows.set(r.rid, r);
  };
  const all = list.map(c => group(c, smart)).join(' AND ');
  take(all, 300);
  take(all, 300, 4);   // ranking by word weight alone buries this week's message under months of others
  // Steps rarely call themselves steps, and by word weight they never surface: take the newest numbered lists.
  if (howto && smart) {
    const args = ['"1" AND "2" AND "3"', ...extra, new Date(now - 4 * 86400e3).toISOString(), 500];
    for (const r of sql('m.ts DESC', ' AND m.ts >= ?').all(...args)) if (isSteps(String(r.text))) rows.set(r.rid, r);
  }
  if (smart && rows.size < 25 && list.length > 1) {
    const any = list.map(c => group(c, true)).join(' OR ');
    take(any, 300); take(any, 300, 4);
  }

  const fileOf = h.db.prepare('SELECT path, kind, title FROM files WHERE id = ?');
  const sessOf = h.db.prepare('SELECT local, title, archived FROM sess WHERE cli = ?');
  const files = new Map(), sessions = new Map();
  const phrase = words(q).join(' ');
  const hits = [];
  for (const r of rows.values()) {
    let f = files.get(r.fid); if (!f) files.set(r.fid, f = fileOf.get(r.fid) || {});
    let s = sessions.get(r.cli); if (!s) sessions.set(r.cli, s = sessOf.get(r.cli) || {});
    const text = String(r.text), low = text.toLowerCase(), who = whoOf(r.role, text, f.kind);
    if (opts.filter === 'me' && who !== 'me') continue;
    if (opts.filter === 'answer' && who !== 'answer') continue;
    if (opts.filter === 'link' && !LINK.test(text)) continue;
    if (opts.filter === 'file' && !FILE.test(text)) continue;
    let exact = 0, near = 0;
    for (const c of list) {
      if (low.includes(c.word)) exact++;
      else if (c.similar.some(w => low.includes(w)) || (c.word === 'tutorial' && isSteps(text))) near++;
    }
    if (!exact && !near) continue;
    const age = Math.max(0, (now - (Date.parse(r.ts) || 0)) / 86400e3);
    const api = /^\s*API\s*[·:]/.test(s.title || '');
    const score = 100 * (exact + 0.7 * near) / list.length + 12 * exact / list.length +
      (list.length > 1 && low.includes(phrase) ? 15 : 0) +
      35 * Math.exp(-age / 5) + 5 * Math.exp(-age / 45) +
      (who === 'me' ? 10 : who === 'answer' ? 8 : who === 'other' ? -45 : -30) +
      (isSteps(text) ? (howto ? 50 : 6) : 0) + (LINK.test(text) ? 3 : 0) +
      (/conductor/i.test(s.title || '') ? 4 : 0) - (api ? 30 : 0) - (text.length > 6000 ? 6 : 0);
    hits.push({ score, cli: r.cli, id: s.local || '', title: s.title || f.title || '', archived: s.archived === 1, who, ts: r.ts,
                byte: f.kind === 'sub' ? null : r.ln, file: f.path, text });
  }
  const first = opts.first || null;
  hits.sort((a, b) => (first ? (b.cli === first) - (a.cli === first) : 0) || b.score - a.score || String(b.ts).localeCompare(String(a.ts)));
  const seen = new Set(), per = new Map(), out = [];
  const terms = list.flatMap(c => [c.word, ...c.similar]);
  for (const x of hits) {
    const key = x.text.slice(0, 120);
    if (seen.has(key)) continue;
    seen.add(key);
    const n = per.get(x.cli) || 0;
    if (n >= 3 && !opts.cli && x.cli !== first) continue;
    per.set(x.cli, n + 1);
    const { text, cli, score, file, ...rest } = x;
    if (opts.full) rest.text = text;
    out.push({ ...rest, cli, snippet: redact(snippetOf(text, terms, howto && isSteps(text) ? text.search(STEPS) : -1)) });
    if (out.length >= limit) break;
  }
  return { ok: true, hits: out, words: terms, ms: Date.now() - t0 };
}

/** Recent step lists or links, so the steps he was given are kept without starring them. */
function recent(kind, opts = {}) {
  const t0 = Date.now(), now = opts.now || Date.now();
  const h = open(opts.db);
  if (!h) return { ok: false, error: 'the search index is not built yet', hits: [] };
  const match = kind === 'links' ? '"https" OR "http"' : '"1" AND "2" AND "3"';
  const rows = h.db.prepare("SELECT m.cli, m.role, m.ts, m.ln, m.fid, m.text FROM m WHERE m MATCH ? AND m.role = 'assistant' AND m.ts >= ? ORDER BY m.ts DESC LIMIT 600")
    .all(match, new Date(now - (opts.days || 7) * 86400e3).toISOString());
  const fileOf = h.db.prepare('SELECT kind, title FROM files WHERE id = ?'), sessOf = h.db.prepare('SELECT local, title FROM sess WHERE cli = ?');
  const out = [], per = new Map();
  for (const r of rows) {
    const text = String(r.text);
    if (kind === 'links' ? !LINK.test(text) : !isSteps(text)) continue;
    const f = fileOf.get(r.fid) || {}, s = sessOf.get(r.cli) || {};
    if (f.kind === 'sub' || !s.local || /^\s*API\s*[·:]/.test(s.title || '') || (per.get(r.cli) || 0) >= 3) continue;
    per.set(r.cli, (per.get(r.cli) || 0) + 1);
    const at = kind === 'links' ? text.search(LINK) : text.search(STEPS);
    out.push({ cli: r.cli, id: s.local, title: s.title || f.title || '', who: 'answer', ts: r.ts, byte: r.ln,
               snippet: redact((at > 70 ? '…' : '') + text.slice(Math.max(0, at - 70), at + 180)) });
    if (out.length >= (opts.limit || 40)) break;
  }
  return { ok: true, hits: out, words: [], ms: Date.now() - t0 };
}

module.exports = { isSteps, recent, search, close, concepts, distance, stem, whoOf, snippetOf, open, SIMILAR, STEPS };
