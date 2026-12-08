'use strict';
// 8-Dec-2026: the debugger went away for ~5 min after a Claude Desktop update; sends that were refused ("connect ECONNREFUSED")
// were marked failed and never tried again. They are now sent again once the link is back, a few times at most.
const fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-cr-'));
process.env.RELAYMOTE_STATE_DIR = tmp; process.env.RELAYMOTE_HOME = tmp;
const ob = require('../mobile/outbox.js');
let fails = 0; const check = (ok, w, g) => { console.log((ok ? 'ok   ' : 'FAIL ') + w + (ok || g === undefined ? '' : '  ' + JSON.stringify(g).slice(0, 200))); if (!ok) fails++; };
const now = Date.now();
const mk = (id, err, extra) => { ob.add({ id, session: 'local_x', text: 'msg ' + id }); ob.markSent(id, { ok: false, error: err }); if (extra) { const e = ob.get(id); Object.assign(e, extra); ob.flush && ob.flush(); } };
mk('a', 'connect ECONNREFUSED 127.0.0.1:9229');
mk('b', 'Desktop said no');                                   // a real refusal: not retried
mk('c', 'connect ECONNREFUSED 127.0.0.1:9229');
ob.markResent('c', { ok: false, error: 'x' });                // already re-delivered and failed: notDelivered, not retried
let ids = ob.connFailed(now).map(e => e.id);
check(ids.length === 1 && ids[0] === 'a', 'only the message refused for a connection reason is picked', ids);
ob.markConnRetry('a', { ok: false, error: 'connect ECONNREFUSED', now });
check(ob.connFailed(now + 1000).length === 0, 'not again within a minute');
check(ob.connFailed(now + 61000).length === 1, 'again after a minute while the link is still down');
ob.markConnRetry('a', { ok: true, uuid: 'u-1', delivery: 'generating', now: now + 62000 });
const a = ob.get('a');
check(a.state === 'pending' && a.uuid === 'u-1' && !a.error, 'sent again: back to pending with its uuid, so the normal arrival check confirms it', a);
check(ob.connFailed(now + 3600e3 * 7).length === 0, 'nothing older than 6 hours is sent again');
if (fails) { console.error(fails + ' failed'); process.exit(1); }
console.log('outbox-conn-retry: all checks passed');
