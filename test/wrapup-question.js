// wrapup-question.js — a turn that ends on mcp__ccd_turn__wrap_up (ask + actions) is a pending question on the
// phone until the next typed user row (11-Dec: the desktop's next-step box never reached the phone).
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const { questionInFile } = require('../mobile/sessions');
const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wq-')), 't.jsonl');
const row = o => JSON.stringify(o) + '\n';
let bad = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) bad++; };
fs.writeFileSync(f, row({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'mcp__ccd_turn__wrap_up',
  input: { recap: 'r', ask: 'Raise the cap to $12?', actions: [{ label: 'Yes, raise to $12' }, { label: 'Not now' }], blocked: false } }] } })
  + row({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }));
let q = questionInFile(f);
ok(q && q.wrap === true, 'open after its own tool_result');
ok(q && q.questions[0].question === 'Raise the cap to $12?' && q.questions[0].options.map(o => o.label).join('|') === 'Yes, raise to $12|Not now', 'question text and both buttons');
fs.appendFileSync(f, row({ type: 'user', message: { role: 'user', content: 'Yes, raise to $12' } }));
ok(questionInFile(f) === null, 'closed once he replies');
try { fs.rmSync(path.dirname(f), { recursive: true }); } catch {}
process.exit(bad ? 1 : 0);
