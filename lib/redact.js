'use strict';
// redact.js — keys and passwords are never indexed or shown by search (Ashwar's search, 27-Dec).
const RULES = [
  /\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16}|ya29\.[A-Za-z0-9_-]{20,}|EAA[A-Za-z0-9]{30,}|IG[A-Za-z0-9_-]{60,})/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
];
// "password: x", "api_key=x", "token is x": the value goes, the word stays. A plain word after "password is" stays too.
const NAMED = /\b((?:password|passwd|pwd|api[ _-]?key|secret|client[ _-]?secret|access[ _-]?token|refresh[ _-]?token|token|otp|pin)["']?\s*(?:[:=]|\bis\b)\s*["']?)([^\s"',;<>]{4,})/gi;
function redact(s) {
  let out = String(s == null ? '' : s);
  for (const r of RULES) out = out.replace(r, '[hidden]');
  return out.replace(NAMED, (all, head, value) => /\d|[^A-Za-z.\-]|[a-z][A-Z]/.test(value) ? head + '[hidden]' : all);
}
module.exports = { redact };
