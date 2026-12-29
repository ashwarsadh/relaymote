// queue-survives.js — 29-Dec: a message queued behind a running turn is not lost when the PC restarts, and never doubled.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
process.env.RELAYMOTE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'qsurv-'));
const ob = require('../mobile/outbox');
let fails = 0;
const check = (ok, what, got) => { console.log((ok ? 'ok   ' : 'FAIL ') + what + (ok || got === undefined ? '' : '  ' + JSON.stringify(got))); if (!ok) fails++; };

ob._reset();
const e = ob.add({ session: 'local_q', text: 'queued while a long turn runs' });
ob.setUuid(e.id, 'uuid-q'); ob.markSent(e.id, { ok: true, delivery: 'held' });
const t0 = Date.now() + 61000, idle = () => 'some transcript without it';
let r = ob.checkAccepted(idle, t0, { local_q: ['uuid-q'] });
check(!r.resend.length && ob.get(e.id).heldByDesktop, 'held by Desktop: accepted, left alone');
const later = t0 + 3 * 3600e3;
r = ob.checkAccepted(idle, later, { local_q: [] });
check(!r.resend.length, 'gone from the queue with no restart (removed on the PC): not brought back');
r = ob.checkAccepted(idle, later, { local_q: ['uuid-q'] }, later - 300000);
check(!r.resend.length, 'after a restart but still held: not sent twice');
r = ob.checkAccepted(() => 'row uuid-q', later, { local_q: [] }, later - 300000);
check(!r.resend.length, 'after a restart but already in the transcript: not sent twice');
r = ob.checkAccepted(idle, later, { local_q: [] }, later - 300000);
check(r.resend.length === 1 && r.resend[0].id === e.id, 'lost with a restart, three hours later: sent again', r);
ob.markResent(e.id, { ok: true, now: later });
r = ob.checkAccepted(idle, later + 1000, { local_q: [] }, later - 300000);
check(!r.resend.length, 'only once', r);
try { fs.rmSync(process.env.RELAYMOTE_HOME, { recursive: true, force: true }); } catch {}
console.log(fails ? fails + ' check(s) failed' : 'all checks passed');
process.exit(fails ? 1 : 0);
