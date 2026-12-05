'use strict';
// outbox-backslash.js — 05-Dec-2026. Ashwar: two requests to the Designer Conductor showed red "delivered, waiting for a reply" for
// 63 and 134 minutes although it had answered, and each ask reached it twice (a "[Redelivered by Relaymote ...]" copy a minute later).
// Cause: a Windows path in the message ("C:\Users\c8\Desktop\new prints collections\cw3.png") was stored in the transcript as
// "...\\new prints..."; the old unescape ate the \n of "\new" as a newline BEFORE reading \\, so the text never matched what he
// sent: the arrived message looked missing, was re-sent after 60 s, and was never confirmed.
const fs = require('fs'), os = require('os'), path = require('path');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rm-bs-'));
process.env.RELAYMOTE_STATE_DIR = tmp;
process.env.RELAYMOTE_HOME = tmp;
const ob = require('../mobile/outbox.js');
let fails = 0;
const check = (ok, what, got) => { console.log((ok ? 'ok   ' : 'FAIL ') + what + (ok || got === undefined ? '' : '  ' + JSON.stringify(got).slice(0, 300))); if (!ok) fails++; };

// The two real messages (text as he sent them).
const M1 = 'can u put this print in the style "C:\\Users\\c8\\Desktop\\new prints collections\\cw3.png"';
const M2 = 'can u put this print "C:\\Users\\c8\\Desktop\\new prints collections\\cw2.png"\nin this midi dress "C:\\Users\\c8\\Desktop\\silhouettes\\6383eaec-5bb0-46d9-aa1a-383ef84bdb1f.png"';
const userRow = (t) => JSON.stringify({ type: 'user', message: { role: 'user', content: t } }) + '\n';
const reply = JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'done' }] } }) + '\n';

// 1. The text round-trips: what is in the transcript after JSON encoding reads back as what he typed.
for (const [n, m] of [['M1', M1], ['M2', M2]]) {
  const hay = ob.hayFor('bs:' + n, userRow(m), false);
  check(hay.includes(ob.norm(m).slice(0, 60)) && hay.includes(ob.norm(m).slice(-40)), `${n}: the transcript text reads back as sent (a "\\new" path is not mangled)`, hay.slice(0, 200));
}
// 2. Every escape kind decodes once, in one pass.
check(ob.unescapeTranscript('C:\\\\new\\\\test\\\\run\\\\tmp') === 'C:\\new\\test\\run\\tmp', 'a path with \\n \\t \\r segments keeps them as letters');
check(ob.unescapeTranscript('a\\nb\\tc\\rd') === 'a b c d', 'real newline/tab/return escapes still become spaces');
check(ob.unescapeTranscript('say \\"hi\\" \\u0041\\u00e9 \\/x') === 'say "hi" Aé /x', 'quotes, \\u escapes and \\/ decode');
check(ob.unescapeTranscript('\\\\u0041') === '\\u0041', 'an escaped backslash before u0041 is not a unicode escape');
check(ob.unescapeTranscript('trailing\\\\') === 'trailing\\', 'a trailing doubled backslash');

// 3. The outbox: such a message arrives -> accepted (no re-delivery) and confirmed; the control shows what it was.
const now = Date.now();
const dir = path.join(tmp, 'sess'); fs.mkdirSync(dir, { recursive: true });
const sid = 'local_designer';
const read = () => fs.existsSync(path.join(dir, sid)) ? fs.readFileSync(path.join(dir, sid), 'utf8') : '';
const e1 = ob.add({ id: 'ob_m1', session: sid, text: M1, delivery: 'generating' });
const e2 = ob.add({ id: 'ob_m2', session: sid, text: M2, delivery: 'generating' });
fs.writeFileSync(path.join(dir, sid), userRow(M1) + reply + userRow(M2) + reply);
const acc = ob.checkAccepted(read, now + 2 * 60 * 1000);
check(acc.resend.length === 0 && acc.failed.length === 0, 'both messages are seen to have arrived: nothing is re-delivered after 60 s', acc);
const rec = ob.reconcile(read, now + 2 * 60 * 1000);
check(rec.confirmed.length === 2, 'and both are confirmed (no "waiting for a reply" row left)', rec.confirmed.map(x => x.id));
check(ob.pending().length === 0, 'the outbox is empty');

// 4. The control: with the old decoder these would not match.
const oldUnescape = (t) => String(t || '').replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\[nrt]/g, ' ').replace(/\\\"/g, '\"').replace(/\\\\/g, '\\');
const oldHay = ob.norm(oldUnescape(userRow(M1)));
check(!oldHay.includes(ob.norm(M1).slice(0, 60)), 'control: the old decoder really did lose M1 (this test would have failed before the fix)');

// 5. The safety net: accepted by the session (its uuid is in the transcript) but the text never matches for some other reason.
//    Once that session is idle for a few minutes the row is cleared; while it is busy, or the state is unknown, it is not.
const sid2 = 'local_odd';
const ODD = 'a message whose words the transcript will not contain verbatim';
const e3 = ob.add({ id: 'ob_odd', session: sid2, text: ODD, delivery: 'generating', uuid: 'uuid-odd-1234' });
const read2 = () => JSON.stringify({ type: 'user', uuid: 'uuid-odd-1234', message: { role: 'user', content: 'something else entirely' } }) + '\n';
ob.checkAccepted(read2, now + 2 * 60 * 1000);   // sees its uuid: acceptedAt is set
check(ob.get('ob_odd').acceptedAt, 'the uuid in the transcript marks it accepted');
let r = ob.reconcile(read2, now + 3 * 60 * 1000, () => false);
check(r.confirmed.length === 0, 'accepted, idle, but only briefly: not yet confirmed');
r = ob.reconcile(read2, now + 9 * 60 * 1000, () => true);
check(r.confirmed.length === 0, 'session busy: stays (its turn on it is not over)');
r = ob.reconcile(read2, now + 9 * 60 * 1000, () => { throw new Error('unknown'); });
check(r.confirmed.length === 0, 'busy state unknown: stays (never confirmed on a guess)');
r = ob.reconcile(read2, now + 9 * 60 * 1000, () => false);
check(r.confirmed.length === 1 && ob.get('ob_odd').confirmedVia === 'accepted-idle', 'accepted and idle for 5+ min: the "waiting for a reply" row clears');

if (fails) { console.error(fails + ' failed'); process.exit(1); }
console.log('outbox-backslash: all checks passed');
