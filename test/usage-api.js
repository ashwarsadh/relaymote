// usage-api.js — the claude.ai /usage reply mapped to what the phone paints (12-Dec: Claude 19.9903.0 dropped the
// on-screen Usage control, so Relaymote reads the same API Desktop's page reads).
'use strict';
const { fromApi } = require('../mobile/usage.js');
let bad = 0;
const ok = (c, m, g) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) { bad++; console.log('    ', JSON.stringify(g)); } };
const u = { five_hour: null, seven_day: { utilization: 72, resets_at: '2026-12-13T10:00:00+00:00' },
  limits: [{ kind: 'weekly_all', percent: 72, percent_precise: 71.5, resets_at: '2026-12-13T10:00:00+00:00' },
           { kind: 'weekly_scoped', percent: 0, resets_at: '2026-12-13T10:00:00+00:00', scope: { model: { display_name: 'Fable' } } }],
  extra_usage: { is_enabled: false } };
let r = fromApi(u, { rate_limit_tier: 'default_claude_max_20x' });
ok(r.plan === 'Max 20x', 'plan from tier', r.plan);
ok(r.weekly && r.weekly.pct === 72 && /^Resets .*IST$/.test(r.weekly.resets), 'weekly all models + IST reset', r.weekly);
ok(r.weeklyModels.length === 1 && r.weeklyModels[0].name === 'Fable' && r.weeklyModels[0].pct === 0, 'per-model window', r.weeklyModels);
ok(r.fiveHour === null, 'no session window when the account has none', r.fiveHour);
r = fromApi({ five_hour: { utilization: 30, resets_at: '2026-12-12T12:00:00+00:00' }, seven_day: { utilization: 10, resets_at: '2026-12-13T10:00:00+00:00' }, seven_day_sonnet: { utilization: 5, resets_at: '2026-12-13T10:00:00+00:00' } }, null);
ok(r.fiveHour && r.fiveHour.pct === 30 && r.weekly.pct === 10 && r.weeklyModels[0].name === 'Sonnet', 'falls back to the flat fields when limits[] is absent', r);
process.exit(bad ? 1 : 0);
