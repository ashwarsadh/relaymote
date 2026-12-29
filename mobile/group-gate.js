// group-gate.js — 30-Dec (Ashwar: idle sessions' messages "can group together unless urgent and then woken up
// together"): before `relaymote send --when queue`, ask this PC's own wake gate, if it has one. The gate's rules
// (warm = send; cold = hold and group; [[urgent]] = send) live in its Python file, not here. Any error = send.
'use strict';
const { execFile } = require('child_process');

const ASK = `
import json, os, sys
sys.path.insert(0, os.path.join(os.path.expanduser('~'), '.claude', 'skills', 'conductor', 'scripts'))
import wake_gate
a = json.load(sys.stdin)
#TEST
v = wake_gate.decide(a['to'], text=a['text'], sender=a['sender'])
out = {'held': False}
if v.get('action') in ('hold', 'merge'):
    wake_gate.enqueue(v.get('key') or a['to'], a['wrapped'], sender=a['sender'])
    out = {'held': True, 'hours': wake_gate.hold_hours_for(a['text'])}
print(json.dumps(out))
`;

/** { to, text, wrapped, sender } -> { held, hours }. `wrapped` (marked as a session's) is what a held batch keeps. */
function ask(msg, { env = process.env, python = 'python', prelude = '' } = {}) {   // prelude: the test's made-up gate
  return new Promise((resolve) => {
    const child = execFile(python, ['-c', ASK.replace('#TEST', () => prelude)], { timeout: 20000, windowsHide: true, env: { ...env, PYTHONUTF8: '1' } }, (err, stdout) => {
      try {
        if (err) throw err;
        resolve(JSON.parse(String(stdout).trim().split('\n').pop()));
      } catch (e) { resolve({ held: false, error: e.message.slice(0, 200) }); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(msg));
  });
}

module.exports = { ask };
