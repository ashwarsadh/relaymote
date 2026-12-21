// wrap-running.js — 22-Dec: a next-step answer is an ordinary send, so it must go through while the session is running
// (it is queued for the end of the turn), and a retry with the same cmid is never typed twice.
'use strict';
const fs = require('fs'), path = require('path');
const H = require('./mobile-harness');
const { check } = H;
(async () => {
  const fake = await H.fakeDesktop();
  const w = H.world('wraprun', { settings: { cdpPort: fake.port } });
  const rec = w.sessions()[0];
  fake.sessions[rec.sessionId] = { isRunning: true, transcript: [], model: rec.model };
  const d = await H.boot(w);
  try {
    const body = { id: rec.sessionId, text: 'Yes, we have rights', cmid: 'mwraprunning1' };
    const t0 = Date.now();
    const r1 = await d.req('/api/send', { method: 'POST', body });
    check(r1.status === 202 || r1.status === 200, 'accepted while the session is running', r1.json);
    check(Date.now() - t0 < 10000, 'answered within 10 s', Date.now() - t0);
    const sent = () => fake.calls.filter(c => c[0] === 'sendMessage');
    for (let i = 0; i < 80 && !sent().length; i++) await H.wait(250);
    await H.wait(2000);
    await d.req('/api/send', { method: 'POST', body });
    await H.wait(2000);
    check(sent().length === 1 && /Yes, we have rights/.test(sent()[0][2]), 'it reaches Desktop once, also after a retry of the same tap', sent());
    check((fake.sessions[rec.sessionId].queue || []).length === 1, 'the running turn is not cut: it waits in the queue');
  } finally { await d.stop(); fake.close(); w.cleanup(); }
  H.finish();
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
