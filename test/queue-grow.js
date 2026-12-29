// queue-grow.js — 29-Dec: one waiting message per session grows with each send; parts can be removed or sent alone;
// a part typed at the moment of handover is never lost or doubled.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
process.env.RELAYMOTE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'qgrow-'));
const outbox = require('../mobile/outbox');
const Q = require('../mobile/queue');
let fails = 0;
const check = (ok, what, got) => { console.log((ok ? 'ok   ' : 'FAIL ') + what + (ok || got === undefined ? '' : '  ' + JSON.stringify(got))); if (!ok) fails++; };

// Claude's queue: what is held, and what reached the model (delivered = turns started or steered)
const held = [], delivered = [];
let n = 0, broken = false;
const desktop = {
  sendQueued: async (s, text) => { const uuid = 'u' + (++n); held.push({ uuid, text }); return { ok: true, uuid, delivery: 'held' }; },
  cancelQueued: async (s, uuid) => { if (broken) return { ok: false, error: 'CDP' }; const i = held.findIndex(m => m.uuid === uuid); if (i < 0) return { ok: false, alreadySent: true }; held.splice(i, 1); return { ok: true }; },
  sendQueuedNowByUuid: async (s, uuid) => { const i = held.findIndex(m => m.uuid === uuid); if (i < 0) return { ok: false }; delivered.push(held.splice(i, 1)[0].text); return { ok: true }; },
};
const endTurn = () => { if (held.length) delivered.push(held.splice(0).map(m => m.text).join('\n')); };
const reset = () => { outbox._reset(); held.length = 0; delivered.length = 0; };

(async () => {
  const q = Q.make({ outbox, desktop });
  reset();
  await Promise.all([q.add('s1', { text: 'one' }), q.add('s1', { text: 'two', atts: ['C:/x/photo.png'] }), q.add('s1', { text: '> Replying to Claude:\n> x\n\nthree' }), q.add('s1', { text: 'four' })]);
  check(held.length === 1, '4 sends in a row leave ONE waiting message', held);
  const t = held[0].text;
  check(t.indexOf('one') < t.indexOf('two') && t.indexOf('two') < t.indexOf('three') && t.indexOf('three') < t.indexOf('four') && (t.match(/^\[\d\d:\d\d\]$/gm) || []).length === 4, 'all four in order, each with its time', t);
  check(/@C:\/x\/photo\.png\ntwo/.test(t) && /> Replying to Claude:\n> x\n\nthree/.test(t), 'the photo and the quote stay with their part', t);
  endTurn();
  check(delivered.length === 1, 'exactly one new turn', delivered);
  check(outbox.pending().filter(e => e.state === 'pending').length === 1, 'and one slip for it', outbox.pending().length);

  reset();
  await q.add('s1', { text: 'alone' });
  check(held[0].text === 'alone', 'a single message goes exactly as typed');
  endTurn();   // the handover happens before the phone's next send arrives
  await q.add('s1', { text: 'late' });
  check(delivered.length === 1 && delivered[0] === 'alone' && held.length === 1 && held[0].text === 'late', 'typed at the handover: it starts the next message, nothing lost or doubled', { delivered, held });

  reset();
  await q.add('s1', { text: 'a' }); await q.add('s1', { text: 'b' }); await q.add('s1', { text: 'c' });
  let e = q.waiting('s1');
  let r = await q.act(e.id, e.parts[1].pid, 'remove');
  check(r.ok && /a/.test(held[0].text) && !/\nb\b/.test(held[0].text) && /c/.test(held[0].text) && held.length === 1, 'one part removed, the rest stays', held);
  e = q.waiting('s1');
  r = await q.act(e.id, e.parts[1].pid, 'send');
  check(r.ok && delivered.length === 1 && delivered[0] === 'c' && held.length === 1 && held[0].text === 'a', '"Send now" for one part; the rest waits', { delivered, held });
  e = q.waiting('s1');
  r = await q.act(e.id, e.parts[0].pid, 'edit');
  check(r.ok && r.text === 'a' && !held.length && !q.waiting('s1'), 'Edit takes the part out and returns its words', r);

  reset();
  await q.add('s1', { text: 'a' });
  e = q.waiting('s1'); endTurn();
  r = await q.act(e.id, e.parts[0].pid, 'remove');
  check(!r.ok && r.alreadySent && delivered.length === 1 && !held.length, 'acting on a part already handed over changes nothing', r);

  reset();
  await q.add('s1', { text: 'his' });
  await q.add('s1', { text: 'from a lane', by: 'Conductor' });
  await q.add('s1', { text: 'again', by: 'Accounts' });
  check(held.length === 2 && held.some(m => m.text === 'his') && held.some(m => /from-name="Conductor"[\s\S]*from a lane\n<\/cross[\s\S]*from-name="Accounts"[\s\S]*again\n<\/cross/.test(m.text)), "sessions' messages grow apart from his, each naming its sender", held);

  reset();
  await q.add('s1', { text: 'a' }); broken = true; await q.add('s1', { text: 'b' }); broken = false;
  check(held.length === 2 && held[1].text === 'b', 'if the PC cannot change the waiting one, the new part is queued by itself', held);

  try { fs.rmSync(process.env.RELAYMOTE_HOME, { recursive: true, force: true }); } catch {}
  console.log(fails ? fails + ' check(s) failed' : 'all checks passed');
  process.exit(fails ? 1 : 0);
})();
