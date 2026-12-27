// saved.js — messages he starred from search or a chat (27-Dec), kept on the PC so a new phone still has them.
'use strict';
const fs = require('fs'), path = require('path');
const config = require('../lib/config');
const { redact } = require('../lib/redact');
const FILE = () => path.join(config.STATE, 'saved-messages.json');
const keyOf = (x) => String(x.id) + '|' + String(x.ts);
function list() { try { const j = JSON.parse(fs.readFileSync(FILE(), 'utf8')); return Array.isArray(j) ? j : []; } catch { return []; } }
/** on=true keeps the message, on=false drops it. Newest first, at most 500. */
function set(item, on) {
  if (!item || !item.id || !item.ts) return list();
  const rest = list().filter(x => keyOf(x) !== keyOf(item));
  if (on) rest.unshift({ id: String(item.id), ts: String(item.ts), byte: Number.isFinite(item.byte) ? item.byte : null,
    who: String(item.who || ''), title: String(item.title || '').slice(0, 120), snippet: redact(String(item.snippet || '').slice(0, 600)), savedAt: new Date().toISOString() });
  const out = rest.slice(0, 500);
  fs.mkdirSync(config.STATE, { recursive: true });
  fs.writeFileSync(FILE() + '.tmp', JSON.stringify(out));
  fs.renameSync(FILE() + '.tmp', FILE());
  return out;
}
module.exports = { list, set };
