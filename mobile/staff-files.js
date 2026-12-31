// staff-files.js — 31-Dec (Ashwar: his apps must not be hackable): a scoped (staff) login may hand a session only
// files it uploaded itself. Before this, /api/attach and the attachments of /api/send took any path on the PC.
'use strict';
const fs = require('fs');
const path = require('path');
const config = require('../lib/config');

/** This login's own uploads folder. */
const dirFor = (identity) => path.join(config.UPLOADS, 'by', String((identity && identity.name) || 'staff').toLowerCase().replace(/[^a-z0-9_-]/g, '_'));

/** The real path of a file inside `dir`, or null. UNC, "..", relative paths and links that leave the folder are refused. */
function inside(file, dir) {
  if (typeof file !== 'string' || /[\r\n\0]/.test(file)) return null;
  if (/^[\\/]{2}/.test(file) || !path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) return null;
  try {
    const real = fs.realpathSync.native(file), root = fs.realpathSync.native(dir);
    const rel = path.relative(root, real);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel) || !fs.statSync(real).isFile()) return null;
    return real;
  } catch { return null; }
}

/** All of `files` as real paths, or null if any one is outside. */
function allowed(identity, files) {
  if (files == null) return [];
  if (!Array.isArray(files)) return null;
  const dir = dirFor(identity), out = files.map(f => inside(f, dir));
  return out.every(Boolean) ? out : null;
}

// "@<path>" typed in a message makes Claude Code load that file, so it is held to the same rule.
const MENTION = /(?:^|[\s("'`\[])@(?:"([^"\r\n]+)"|((?:[A-Za-z]:|[\\/~]|\.\.)[^\s"']*|[^\s"'@]*\.\.[\\/][^\s"']*))/g;
function textAllowed(identity, text) {
  const dir = dirFor(identity);
  for (const m of String(text || '').matchAll(MENTION)) {
    const ref = m[1] || m[2];
    if (m[1] && !/^(?:[A-Za-z]:|[\\/~])|\.\./.test(ref)) continue;
    if (!inside(ref, dir)) return false;
  }
  return true;
}

module.exports = { dirFor, inside, allowed, textAllowed };
