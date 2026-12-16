// share-append.js — a second share (CamScanner) while the first (WhatsApp PDFs) is still uploading must ADD to the
// composer, not replace it (16-Dec, Ashwar). Every kept share under a day old is taken again, oldest first.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
let bad = 0;
const ok = (c, m, g) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) { bad++; console.log('    ', JSON.stringify(g)); } };
const app = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'public', 'app.js'), 'utf8');
const a = app.indexOf('async function pendingShareIds'), b = app.indexOf('function currentPlace');
const src = app.slice(a, b);
const now = Date.now();
const metas = {
  s3: { id: 's3', at: now - 60e3, files: [{ name: 'scan1.pdf' }] },          // newest
  s1: { id: 's1', at: now - 600e3, files: [{ name: 'wa1.pdf' }, { name: 'wa2.pdf' }] },   // oldest
  old: { id: 'old', at: now - 30 * 3600e3, files: [{ name: 'stale.pdf' }] },   // over a day: ignored
};
const keys = Object.keys(metas).map(id => ({ url: 'https://h/__share/' + id + '/meta' })).concat([{ url: 'https://h/__share/s1/0' }]);
const ctx = { caches: { open: async () => ({ keys: async () => keys, match: async (k) => ({ json: async () => metas[new URL(k.url || k, 'https://h').pathname.split('/')[2]] }) }) }, URL, Date, console };
vm.runInNewContext(src + '\nthis.pendingShareIds = pendingShareIds;', ctx);
(async () => {
  const ids = await ctx.pendingShareIds();
  ok(ids.join() === 's1,s3', 'every kept share under a day, oldest first, stale ones left out', ids);
  ok(/older\.forEach\(i => receiveShare\(i, list0, \{ extra: true \}\)/.test(app) && /receiveShare\(shareId, list0\)/.test(app), 'boot takes the earlier shares as well as the new one');
  ok(/const sameFile = \(a, f\) => a && a\.name === f\.name/.test(app) && /state\.attachments\.some\(a => sameFile\(a, f\)\)/.test(app), 'a file already attached or uploading is not added twice');
  process.exit(bad ? 1 : 0);
})();
