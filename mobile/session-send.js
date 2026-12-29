// session-send.js — 29-Dec (Ashwar: "same masters and conductor can use queue or immediate as per task requirements to
// optimise usage for sending msgs"): a session's message to another session, queued behind its reply or given to it now.
// The receiver always sees it as another session's message, never as typed by him.
'use strict';
const Queue = require('./queue');

const WINDOW_MS = 10 * 60000, MAX_PER_PAIR = 12, MAX_CHARS = 40000;

function make({ sessions, outbox, desktop, queue, gate = null, now = Date.now, log = () => {} }) {
  const recent = [];
  return async function send({ from, to, when, text }) {
    const body = String(text || '').trim();
    const no = (error, message) => ({ ok: false, error, message });
    if (!body) return no('EMPTY', 'nothing to send');
    if (body.length > MAX_CHARS) return no('TOO_LONG', `over ${MAX_CHARS} characters: send a file path instead`);
    if (when !== 'queue' && when !== 'now') return no('BAD_WHEN', '--when must be queue or now');
    try { await sessions.refresh(); } catch {}
    const me = sessions.get(from), them = sessions.get(to);
    if (!me) return no('NO_SENDER', 'only a Claude session can send this (its session id was not found)');
    if (!them) return no('NO_TARGET', 'no session ' + to);
    if (from === to) return no('SELF', 'a session cannot send to itself');
    if (them.archived || them.isArchived) return no('ARCHIVED', 'that session is archived');
    const t = now();
    while (recent.length && t - recent[0].t > WINDOW_MS) recent.shift();
    const pair = recent.filter(r => r.from === from && r.to === to);
    if (pair.some(r => r.body === body)) return no('DUPLICATE', 'the same text went to that session in the last 10 minutes');
    if (pair.length >= MAX_PER_PAIR) return no('TOO_MANY', 'too many messages to that session in 10 minutes (reply loop guard)');
    const rec = { from, to, body, t };
    recent.push(rec);
    const part = { text: body, by: me.title || from, from };
    // an idle, cold session is not woken for a queued message: the PC's wake gate groups it (30-Dec)
    if (when === 'queue' && gate) {
      const g = await gate({ to, text: body, wrapped: Queue.compose([{ ...part, at: t, atts: [] }]), sender: from });
      if (g.error) log(`session-send: wake gate not asked (${g.error})`);
      if (g.held) {
        log(`session-send ${from.slice(0, 14)} -> ${to.slice(0, 14)} (queue): held for grouping`);
        return { ok: true, when, delivery: 'grouped', state: `held for grouping, up to ${g.hours} h` };
      }
    }
    let r;
    if (when === 'queue') r = await queue().add(to, part);
    else {
      const slip = outbox.add({ session: to, text: Queue.compose([{ ...part, at: t, atts: [] }]) });
      r = await desktop.sendQueued(to, slip.text, { priority: 'next' });
      if (r.ok) { outbox.setUuid(slip.id, r.uuid); outbox.markSent(slip.id, { ok: true, delivery: r.delivery }); }
      else outbox.drop(slip.id);
    }
    if (!r.ok) { recent.splice(recent.indexOf(rec), 1); return no(r.error || 'SEND_FAILED', r.detail || 'Claude did not take it; nothing was sent'); }
    log(`session-send ${from.slice(0, 14)} -> ${to.slice(0, 14)} (${when}): ${r.delivery}`);
    return { ok: true, when, delivery: r.delivery, state: r.delivery !== 'held' ? 'sent' : when === 'now' ? 'goes into the running reply at its next step' : 'waiting for the current reply to finish', parts: r.parts || 1 };
  };
}

module.exports = { make };
