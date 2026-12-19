'use strict';
// 20-Dec: a pending Desktop box (workspace trust) is pushed to the phone; nothing presses it.
const fs = require('fs'), path = require('path');
let fails = 0;
const check = (ok, w) => { console.log((ok ? 'ok   ' : 'FAIL ') + w); if (!ok) fails++; };
const src = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'index.js'), 'utf8');
const a = src.indexOf('const blockerSeen'), b = src.indexOf('async function notifyAttention');
const body = src.slice(a, b);
check(a > 0 && b > a, 'notifyBlocker present');
check(!/\.click\(|pressDialogButton|\/api\/dialog\/press/.test(body), 'notifyBlocker never presses a button');
const sent = [];
const mk = new Function('config', 'clients', 'isSubuser', 'sseSend', 'log', 'logAlert', 'alerts',
  body + '; return notifyBlocker;');
const fn = mk({ get: () => ({}) }, [], () => false, () => {}, () => {}, () => {}, { deliver: async (e) => { sent.push(e); return {}; } });
(async () => {
  const snap = { blocker: { text: 'Trust this workspace? C:/x/new-folder', buttons: ['Cancel', 'Trust workspace'] } };
  await fn(snap, 1000); await fn(snap, 2000);
  check(sent.length === 1 && /C:\/x\/new-folder/.test(sent[0].body) && /Trust/.test(sent[0].title), 'pushed once with folder path');
  await fn(snap, 1000 + 31 * 60000);
  check(sent.length === 2, 're-alerts after 30 min');
  await fn({ blocker: null }, 5e7); await fn(snap, 5e7 + 1);
  check(sent.length === 3, 'new box after clear alerts again');
  process.exit(fails ? 1 : 0);
})();
