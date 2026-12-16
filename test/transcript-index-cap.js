// transcript-index-cap.js — the index is bounded (16-Dec: it had grown to 3.7 GB on a full C: drive): transcripts older than the
// retention window are not indexed, and over the size cap the OLDEST transcripts' rows are dropped first.
'use strict';
try { require('node:sqlite'); } catch { console.log('skip: this Node has no node:sqlite (needs 22.13+)'); process.exit(0); }
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crtcap-'));
process.env.CRT_PROJECTS = path.join(root, 'projects');
process.env.CRT_SESSIONS = path.join(root, 'sessions');
process.env.CRT_DIR = path.join(root, 'idx');
process.env.CRT_DB = path.join(root, 'idx', 'index.db');
process.env.CRT_DAYS = '60';
process.env.CRT_MAX_MB = '1.6';
const T = require('../lib/transcript-index');
let bad = 0;
const ok = (c, m, g) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) { bad++; console.log('    ', JSON.stringify(g).slice(0, 300)); } };
const proj = path.join(root, 'projects', 'D--p'); fs.mkdirSync(proj, { recursive: true }); fs.mkdirSync(path.join(root, 'sessions'), { recursive: true });
const line = (o) => JSON.stringify(o) + '\n';
const body = (tag, n) => { let s = ''; for (let i = 0; i < n; i++) s += line({ type: 'user', timestamp: '2026-12-01T10:00:00Z', message: { role: 'user', content: tag + ' ' + crypto.randomBytes(900).toString('hex') } }); return s; };
const mk = (name, tag, n, ageDays) => { const f = path.join(proj, name + '.jsonl'); fs.writeFileSync(f, body(tag, n)); const t = new Date(Date.now() - ageDays * 86400e3); fs.utimesSync(f, t, t); };
mk('ancient', 'ancientword', 5, 200);     // outside the 60-day window
mk('older', 'olderword', 300, 20);        // ~540 KB of text
mk('newer', 'newerword', 300, 1);
(async () => {
  const st = T.update({ noLock: true });
  const hit = (q) => (T.search(q, { limit: 5 }).hits || []).length;
  ok(hit('ancientword') === 0, 'a transcript older than the retention window is not indexed');
  ok(T.dbBytes() <= T.MAX_BYTES * 1.05, 'the file is back under its cap after the update (' + Math.round(T.dbBytes() / 1024) + ' KB of ' + Math.round(T.MAX_BYTES / 1024) + ')', { size: T.dbBytes(), st });
  ok(st.capped > 0, 'the cap dropped some old transcripts', st);
  ok(hit('newerword') > 0, 'the newest transcript stays searchable', st);
  try { fs.rmSync(root, { recursive: true, force: true }); } catch {}
  process.exit(bad ? 1 : 0);
})();
