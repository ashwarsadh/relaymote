'use strict';
// json-cache.js — 10-Nov: with the disk saturated, small JSON files read on every tick (chipwatch state, account-sync
// state and caches) held the event loop for seconds. A file is parsed once and its time is looked at no more than
// once a second; callers get their own copy, so changing it changes nothing until they write it.
const fs = require('fs');
const path = require('path');
const LOOK_MS = 1000;
const cache = new Map();   // file -> { mtime, looked, text }

function readJsonCached(file, dflt) {
  const now = Date.now();
  let c = cache.get(file);
  if (!c || now - c.looked >= LOOK_MS || process.env.RELAYMOTE_SYNC_WRITES) {
    let m = -1;
    try { m = fs.statSync(file).mtimeMs; } catch {}
    if (!c || c.mtime !== m || process.env.RELAYMOTE_SYNC_WRITES) {
      let text = null;
      if (m >= 0) { try { text = fs.readFileSync(file, 'utf8'); JSON.parse(text); } catch { text = null; } }
      c = { mtime: m, looked: now, text };
      cache.set(file, c);
      if (cache.size > 200) cache.delete(cache.keys().next().value);
    } else c.looked = now;
  }
  if (c.text === null) return dflt;
  try { return JSON.parse(c.text); } catch { return dflt; }
}

// 22-Dec: state saves held the event loop for seconds on a paging PC (chipwatch 104 s in one night). The write happens off
// the thread, one at a time per file, and only the newest text; this process reads that text meanwhile.
const pending = new Map();   // file -> { text, busy }
function writeJsonAsync(file, text) {
  if (process.env.RELAYMOTE_SYNC_WRITES) {   // tests that read the file straight after
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file + '.tmp', text); fs.renameSync(file + '.tmp', file); } catch {}
    cache.delete(file); return;
  }
  cache.set(file, { mtime: -2, looked: Infinity, text });
  let p = pending.get(file);
  if (!p) pending.set(file, p = { text: null, busy: false });
  p.text = text;
  if (!p.busy) drain(file, p);
}
async function drain(file, p) {
  p.busy = true;
  while (p.text !== null) {
    const t = p.text; p.text = null;
    try {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      await fs.promises.writeFile(file + '.tmp', t);
      await fs.promises.rename(file + '.tmp', file);
    } catch {}
  }
  p.busy = false; pending.delete(file); cache.delete(file);
}
process.on('exit', () => { for (const [file, p] of pending) if (p.text !== null) { try { fs.writeFileSync(file, p.text); } catch {} } });

/** After this process writes a file: the next read takes it from disk. */
function forget(file) { cache.delete(file); }

module.exports = { readJsonCached, forget, writeJsonAsync };
