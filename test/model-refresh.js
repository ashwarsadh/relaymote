// model-refresh.js — 22-Dec: a model changed on the PC showed the old one in the phone's list for up to 10 minutes.
'use strict';
const fs = require('fs'), path = require('path');
const H = require('./mobile-harness');
const { check } = H;
(async () => {
  const w = H.world('modelref', { env: true });
  const sessions = require('../mobile/sessions');
  await sessions.refresh({ force: true });
  const f = fs.readdirSync(w.store).find(x => x.startsWith('local_') && x.endsWith('.json'));
  const file = path.join(w.store, f);
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  d.lastActivityAt = Date.now() - 24 * 3600e3;   // an idle session: it used to be re-read every 10 minutes only
  fs.writeFileSync(file, JSON.stringify(d));
  await H.wait(500); await sessions.refresh({ force: true });
  d.model = 'claude-opus-5-6';
  fs.writeFileSync(file, JSON.stringify(d));     // rewritten in place, as a model change does
  await H.wait(800); await sessions.refresh();
  check(sessions.get(d.sessionId) && sessions.get(d.sessionId).model === 'claude-opus-5-6', 'a model changed on an idle session is in the list at the next refresh', sessions.get(d.sessionId) && sessions.get(d.sessionId).model);
  w.cleanup();
  H.finish();
})().catch(e => { console.log('FAIL', e.stack); process.exit(1); });
