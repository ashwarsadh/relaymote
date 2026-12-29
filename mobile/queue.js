// queue.js — 29-Dec (Ashwar: "if i queue a msg after msg last one gets send, mayeb if its queued then it can edit last
// msg append our text and queue again, so we dont waste tokens"): ONE waiting message per session. A new send while it
// waits is added to it as a part (its own line and time, photos and quotes staying with their part). Claude's queue
// cannot edit a message in place, so the waiting one is cancelled and the longer one queued: cancel says whether it was
// still waiting, so a part typed at the moment of handover starts the next message, never lost and never doubled.
'use strict';

const ist = (t) => new Date(t + 5.5 * 3600e3).toISOString().slice(11, 16);
const bodyOf = (p) => (p.atts || []).map(a => '@' + a).concat(p.text ? [p.text] : []).join('\n');

/**
 * His single part is sent exactly as typed; several are each headed by their time. A session's part is wrapped the way
 * Claude shows a peer's message, so the receiver never reads it as typed by him.
 */
const attr = (t) => String(t || '').replace(/["<>\r\n]/g, ' ').trim();
function compose(parts) {
  if (parts.length === 1 && !parts[0].by) return bodyOf(parts[0]);
  return parts.map(p => !p.by ? `[${ist(p.at)}]\n${bodyOf(p)}`
    : `<cross-session-message from="${attr(p.from)}" from-name="${attr(p.by)}">\n[${ist(p.at)} IST · queued by another Claude session, not typed by the user]\n` +
      `${bodyOf(p).replace(/<\/?cross-session-message/gi, '(cross-session-message')}\n</cross-session-message>`).join('\n\n');
}

function make({ outbox, desktop, log = () => {}, now = Date.now }) {
  const chains = new Map();
  /** One change at a time per session, so two quick sends cannot both rebuild the same waiting message. */
  function locked(session, fn) {
    const run = (chains.get(session) || Promise.resolve()).then(fn, fn);
    chains.set(session, run.catch(() => {}));
    return run;
  }
  // his parts and sessions' parts wait apart, so a session's words are never inside a message that reads as his
  const waiting = (session, peer = false) => outbox.pending().find(e => e.session === session && e.state === 'pending' && e.parts && e.uuid && e.delivery === 'held' && !!e.parts[0].by === peer) || null;
  let seq = 0;
  const newPart = (p) => ({ pid: now().toString(36) + '-' + (++seq), at: now(), text: String(p.text || ''), atts: (p.atts || []).filter(Boolean), ...(p.by ? { by: String(p.by).slice(0, 60), from: String(p.from || '') } : {}) });

  /** Put a message holding `parts` into Claude's queue, with its outbox slip first so nothing can lose it. */
  async function queue(session, parts) {
    const slip = outbox.add({ session, text: compose(parts), parts });
    const r = await desktop.sendQueued(session, slip.text).catch(e => ({ ok: false, error: e.message }));
    if (!r.ok) return { ok: false, error: r.error, detail: r.detail, slip };
    outbox.setUuid(slip.id, r.uuid);
    outbox.markSent(slip.id, { ok: true, delivery: r.delivery });
    log(`queue ${slip.id} -> ${r.delivery}, ${parts.length} part(s), uuid ${String(r.uuid).slice(0, 8)}`);
    return { ok: true, delivery: r.delivery, uuid: r.uuid, transport: 'bridge', outboxId: slip.id, parts: parts.length };
  }

  /** Take the waiting message back. true = it was still waiting and is now gone; false = Claude already has it. */
  async function takeBack(e) {
    const r = await desktop.cancelQueued(e.session, e.uuid);
    if (r.ok) { outbox.drop(e.id); return true; }
    if (r.alreadySent) return false;
    throw new Error(r.detail || r.error || 'the PC could not change the queued message');
  }

  /** A new send to a session that is working. */
  const add = (session, part) => locked(session, async () => {
    let parts = [];
    const e = waiting(session, !!part.by);
    if (e) {
      let taken = false;
      // not knowable (the PC link failed): leave the waiting one alone and queue the new part by itself
      try { taken = await takeBack(e); } catch (x) { log(`queue ${e.id}: not changed (${x.message})`); }
      if (taken) parts = e.parts;
    }
    const added = newPart(part);
    const out = await queue(session, parts.concat(added));
    // a refused send stays with the caller: drop the slip and put back what was waiting
    if (!out.ok) {
      outbox.drop(out.slip.id);
      if (parts.length) await queue(session, parts);
      return { ok: false, error: out.error, detail: out.detail };
    }
    return out;
  });

  /** Remove, edit or "Send now": one part (the rest stays waiting), or with no pid the whole waiting message. */
  const act = (outboxId, pid, action) => {
    const first = outbox.get(outboxId);
    if (!first || !first.parts) return Promise.resolve({ ok: false, error: 'NO_SUCH_MESSAGE' });
    return locked(first.session, async () => {
      const e = outbox.get(outboxId);
      const gone = { ok: false, error: 'ALREADY_SENT', alreadySent: true, message: 'Already sent -- it was delivered when the turn ended. Nothing was sent twice.' };
      if (!e || e.state !== 'pending') return gone;
      if (!pid) {
        if (action !== 'send') return await takeBack(e) ? { ok: true, cancelled: true, left: 0 } : gone;
        const s = await desktop.sendQueuedNowByUuid(e.session, e.uuid);
        if (s.ok) outbox.markSent(e.id, { ok: true, delivery: 'sent-now' });
        return s;
      }
      const part = e.parts.find(p => p.pid === pid);
      if (!part) return gone;
      if (!await takeBack(e)) return gone;
      const rest = e.parts.filter(p => p.pid !== pid);
      let sentNow = null;
      if (action === 'send') {
        sentNow = await queue(e.session, [part]);
        if (sentNow.ok) {
          const s = await desktop.sendQueuedNowByUuid(e.session, sentNow.uuid);
          if (s.ok) outbox.markSent(sentNow.outboxId, { ok: true, delivery: 'sent-now' });
        }
      }
      if (rest.length) await queue(e.session, rest);
      return { ok: !sentNow || sentNow.ok, action, text: part.text, atts: part.atts, left: rest.length,
               cancelled: action !== 'send', error: sentNow && !sentNow.ok ? sentNow.error : undefined };
    });
  };

    const find = (session, pid) => outbox.pending().find(e => e.session === session && e.parts && e.parts.some(p => p.pid === pid)) || null;
  return { add, act, waiting, find };
}

module.exports = { make, compose };
