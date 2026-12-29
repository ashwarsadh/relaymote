// group-gate.js — 30-Dec: a queued send to a cold session is held for grouping; warm, urgent, "now" and errors go.
// Runs this PC's real wake gate with a made-up queue file and made-up sessions: nothing real is woken.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
process.env.RELAYMOTE_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'ggate-'));
const outbox = require('../mobile/outbox'), Queue = require('../mobile/queue'), SS = require('../mobile/session-send'), gg = require('../mobile/group-gate');
let fails = 0;
const check = (ok, what, got) => { console.log((ok ? 'ok   ' : 'FAIL ') + what + (ok || got === undefined ? '' : '  ' + JSON.stringify(got))); if (!ok) fails++; };
const held = [], sent = [];
const desktop = { sendQueued: async (s, text, o = {}) => { (o.priority ? sent : held).push(text); return { ok: true, uuid: 'u' + held.length + sent.length, delivery: o.priority ? 'generating' : 'held' }; }, cancelQueued: async () => ({ ok: false, alreadySent: true }) };
const list = { local_from: { title: 'Sender' }, local_cold: { title: 'Cold' }, local_warm: { title: 'Warm' } };
const gateFile = path.join(process.env.RELAYMOTE_HOME, 'gate-queue.json');
const PRELUDE = `
wake_gate.QUEUE = r'${gateFile}'
wake_gate.GATELOG = r'${gateFile}.log'
wake_gate._resolve = lambda t: t
wake_gate._deliverable = lambda t: (True, '')
wake_gate._warmth = lambda t: {'known': True, 'warm': t == 'local_warm', 'age_min': 3 if t == 'local_warm' else 400, 'left_min': 52 if t == 'local_warm' else 0}
`;
const have = fs.existsSync(path.join(os.homedir(), '.claude', 'skills', 'conductor', 'scripts', 'wake_gate.py'));
(async () => {
  const gate = (m) => gg.ask(m, { env: { ...process.env, USERPROFILE: os.homedir(), RELAYMOTE_GATE_PRELUDE: PRELUDE } });
  const q = Queue.make({ outbox, desktop });
  const send = SS.make({ sessions: { refresh: async () => {}, get: (id) => list[id] || null }, outbox, desktop, queue: () => q, gate });
  outbox._reset();
  let r = await gg.ask({ to: 'x', text: 'y', wrapped: 'y', sender: 'z' }, { python: 'no-such-python-here' });
  check(r.held === false && !!r.error, 'a gate that cannot run holds nothing', r);
  if (!have) { console.log('no wake gate on this computer: rest skipped'); }
  else {
    r = await send({ from: 'local_from', to: 'local_cold', when: 'queue', text: 'cold one' });
    check(r.ok && r.delivery === 'grouped' && /held for grouping, up to [\d.]+ h/.test(r.state) && !held.length, 'cold session: held for grouping, nothing sent', r);
    const kept = fs.readFileSync(gateFile, 'utf8');
    check(/cross-session-message from=\\"local_from\\"/.test(kept) && /cold one/.test(kept), 'the held copy is still marked as a session\'s', kept.slice(0, 300));
    r = await send({ from: 'local_from', to: 'local_warm', when: 'queue', text: 'warm one' });
    check(r.ok && r.delivery === 'held' && held.length === 1, 'warm session: queued as before', r);
    r = await send({ from: 'local_from', to: 'local_cold', when: 'queue', text: 'fire [[urgent]]' });
    check(r.ok && r.delivery === 'held' && held.length === 2, '[[urgent]] goes through', r);
    r = await send({ from: 'local_from', to: 'local_cold', when: 'now', text: 'stop that' });
    check(r.ok && sent.length === 1, '"now" goes through', r);
  }
  try { fs.rmSync(process.env.RELAYMOTE_HOME, { recursive: true, force: true }); } catch {}
  console.log(fails ? fails + ' check(s) failed' : 'all checks passed');
  process.exit(fails ? 1 : 0);
})();
