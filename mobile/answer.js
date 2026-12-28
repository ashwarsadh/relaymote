'use strict';
const desktop = require('../lib/desktop');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

const CLEAN = `function relaymoteClean(e){ return (e&&e.textContent||'').replace(/[\\u200B-\\u200D\\uFEFF\\u00AD\\u2060\\uE000-\\uF8FF]/g,'').trim(); }`;
const PTR = `function relaymotePtr(el){
  el.scrollIntoView({block:'center',behavior:'instant'});
  var r=el.getBoundingClientRect();
  var o={bubbles:true,cancelable:true,clientX:r.left+r.width/2,clientY:r.top+r.height/2,button:0,isPrimary:true,pointerId:1,pointerType:'mouse'};
  ['pointerover','pointerenter','pointerdown','mousedown','pointerup','mouseup','click'].forEach(function(t){
    el.dispatchEvent(new (t.indexOf('pointer')===0?PointerEvent:MouseEvent)(t,o));
  });
}`;
// 24-Oct (Desktop 3.x): the question is a [data-engine-native="AskUserQuestion"] card with no "Dismiss question"
// button; Submit reads "SubmitCtrl⏎Enter" (its key hint), an option reads label+description glued, and "Other" is
// an aria-labelled button. Both drawings are understood; the new one is tried first.
const BOX = `function relaymoteBox(){
  var nat = Array.from(document.querySelectorAll('[data-engine-native="AskUserQuestion"]')).filter(function(n){
    return Array.from(n.querySelectorAll('button')).some(function(b){ return b.offsetParent!==null; }); });
  if (nat.length) { var n = nat[nat.length-1]; return n.querySelector('[role=group]') || n; }
  var dismiss = Array.from(document.querySelectorAll('button')).filter(function(b){
    return b.getAttribute('aria-label')==='Dismiss question' && b.offsetParent!==null; })[0];
  if(!dismiss) return null;
  var box = dismiss;
  for (var i=0;i<20 && box;i++){
    var hasConfirm = Array.from(box.querySelectorAll('button')).some(function(b){
      return RELAYMOTE_CHROME.test(relaymoteClean(b)); });
    if (hasConfirm) return box;
    box = box.parentElement;
  }
  return null;
}`;
const CHROME_RX = `var RELAYMOTE_CHROME = /^(back|skip|submit|next)(ctrl|shift|alt|cmd|enter|esc|[\\u2190-\\u23FF]|\\s|\\+)*$/i;`;
const LABEL = `function relaymoteLabel(b){
  var col = b.querySelector('div'); var first = col && col.firstElementChild;
  return first && col.children.length > 1 ? relaymoteClean(first) : relaymoteClean(b);
}`;
const OPTIONS = `function relaymoteOptions(){
  var box = relaymoteBox(); if(!box) return [];
  return Array.from(box.querySelectorAll('button')).filter(function(b){
    if (b.offsetParent === null) return false;
    if (b.getAttribute('aria-label')) return false;      // chrome is aria-labelled, options are not
    var t = relaymoteClean(b);
    return t && !RELAYMOTE_CHROME.test(t);
  });
}`;
const CHROME = `function relaymoteChrome(name){
  var box = relaymoteBox(); if(!box) return null;
  return Array.from(box.querySelectorAll('button')).filter(function(b){
    var t = relaymoteClean(b).toLowerCase();
    return b.offsetParent !== null && t.indexOf(name) === 0 && RELAYMOTE_CHROME.test(t);
  })[0] || null;
}`;
const OTHER = `function relaymoteOtherButton(){
  var box = relaymoteBox(); if(!box) return null;
  return Array.from(box.querySelectorAll('button')).filter(function(b){
    return b.offsetParent!==null && (b.getAttribute('aria-label')||'').toLowerCase()==='other'; })[0] || null;
}
function relaymoteOtherBox(){
  var box = relaymoteBox();
  return document.querySelector('textarea[aria-label="Other option"]') || (box && box.querySelector('textarea, input[type=text]'));
}`;

const STATE_JS = `(function(){ ${CLEAN} ${CHROME_RX} ${BOX} ${LABEL} ${OPTIONS} ${CHROME} ${OTHER}
  var root = relaymoteBox();
  if(!root) return JSON.stringify({widget:false});
  var native = !!root.closest('[data-engine-native="AskUserQuestion"]');
  var start = native ? (Array.from(root.querySelectorAll('*')).filter(function(e){
      return !e.children.length && /^\\s*\\d+\\s*\\/\\s*\\d+\\s*$/.test(e.textContent||''); })[0] || root) : root;
  var box = start, m = null, qbox = start;
  for (var i=0;i<16 && box;i++){
    var txt = relaymoteClean(box);
    if (txt.length > 400) break;                  // left the widget; keep the last good box
    qbox = box;
    var mm = null, sl = txt.indexOf('/');
    if (sl > 0) {
      var lhs = txt.slice(0, sl), rhs = txt.slice(sl + 1);
      while (lhs.length && lhs.charAt(lhs.length-1) === ' ') lhs = lhs.slice(0, -1);
      while (rhs.length && rhs.charAt(0) === ' ') rhs = rhs.slice(1);
      var la = lhs.length, lb = 0;
      while (la > 0 && lhs.charAt(la-1) >= '0' && lhs.charAt(la-1) <= '9') la--;
      while (lb < rhs.length && rhs.charAt(lb) >= '0' && rhs.charAt(lb) <= '9') lb++;
      var ls = lhs.slice(la), rs = rhs.slice(0, lb);
      if (ls && rs) mm = [null, ls, rs];
    }
    if (mm) {
      var qi = Number(mm[1]), qt = Number(mm[2]);
      if (qi >= 1 && qt >= 1 && qi <= qt && qt <= 20) { m = mm; break; }
    }
    box = box.parentElement;
  }
  box = native ? root : qbox;
  var opts = relaymoteOptions().map(function(b){
    return { text: relaymoteLabel(b).slice(0,60), pressed: b.getAttribute('aria-pressed')==='true' };
  });
  var submit = relaymoteChrome('submit');
  var q = native ? (root.getAttribute('aria-label') || relaymoteClean(root)) : (box ? relaymoteClean(box) : '');
  return JSON.stringify({
    widget: true,
    native: native,
    index: m ? Number(m[1]) : 1,
    total: m ? Number(m[2]) : 1,
    question: q.replace(/^\\d+\\s*\\/\\s*\\d+/,'').slice(0,120),
    options: opts,
    hasNext: !!relaymoteChrome('next'),
    hasSubmit: !!submit,
    submitEnabled: !!(submit && !submit.disabled),
    otherBox: !!relaymoteOtherBox()
  });
})()`;

const clickOptionJs = (label) => `(function(){ ${CLEAN} ${PTR} ${CHROME_RX} ${BOX} ${LABEL} ${OPTIONS} ${OTHER}
  var want = ${JSON.stringify(String(label).toLowerCase())};
  var hit = relaymoteOptions().filter(function(b){ return relaymoteLabel(b).toLowerCase() === want; })[0]
         || relaymoteOptions().filter(function(b){ return relaymoteClean(b).toLowerCase().indexOf(want) === 0; })[0]
         || (want === 'other' ? relaymoteOtherButton() : null);
  if(!hit) return 'not-found:' + relaymoteOptions().map(function(b){return relaymoteLabel(b).slice(0,20);}).join('|');
  if (hit.getAttribute('aria-pressed') === 'true') return 'already';
  relaymotePtr(hit);
  return 'clicked';
})()`;

const deselectOthersJs = (wanted) => `(function(){ ${CLEAN} ${CHROME_RX} ${BOX} ${OPTIONS} ${PTR}
  var want = ${JSON.stringify(wanted.map(w => String(w).toLowerCase()))};
  var off = 0;
  relaymoteOptions().forEach(function(b){
    if (b.getAttribute('aria-pressed') !== 'true') return;   // single-select has no toggles
    var t = relaymoteClean(b).toLowerCase();
    var keep = want.some(function(w){ return t.indexOf(w) === 0; });
    if (!keep) { relaymotePtr(b); off++; }
  });
  return 'deselected:' + off;
})()`;

const clickChromeJs = (name) => `(function(){ ${CLEAN} ${PTR} ${CHROME_RX} ${BOX} ${CHROME}
  var b = relaymoteChrome(${JSON.stringify(String(name).toLowerCase())});
  if(!b) return 'not-found';
  relaymotePtr(b); return 'clicked';
})()`;

const typeOtherJs = (text) => `(function(){ ${CLEAN} ${CHROME_RX} ${BOX} ${OTHER}
  var ta = relaymoteOtherBox();
  if(!ta) return 'no-textarea';
  var setter = Object.getOwnPropertyDescriptor(ta.tagName==='INPUT' ? window.HTMLInputElement.prototype : window.HTMLTextAreaElement.prototype,'value').set;
  setter.call(ta, ${JSON.stringify(String(text))});
  ta.dispatchEvent(new Event('input',{bubbles:true}));
  ta.focus();
  return 'typed';
})()`;

const CLEAR_OTHER_JS = `(function(){ ${CLEAN} ${CHROME_RX} ${BOX} ${OTHER}
  var ta = relaymoteOtherBox();
  if(!ta) return 'none';
  if(!ta.value) return 'empty';
  var setter = Object.getOwnPropertyDescriptor(ta.tagName==='INPUT' ? window.HTMLInputElement.prototype : window.HTMLTextAreaElement.prototype,'value').set;
  setter.call(ta, '');
  ta.dispatchEvent(new Event('input',{bubbles:true}));
  return 'cleared';
})()`;

/* 29-Dec (Ashwar: "Even after answering, it is still asking me the questions ... they are not even going"): Desktop
   redrew the card ("Recommended" became a badge, no Next/Submit), every tap ended OPTION_NOT_FOUND and went as a
   text while the card stayed open. The app has a call that answers a card by its request id, so that is used: nothing
   is clicked, the PC window is not touched, and no redesign of the card can break it. */
const valueOf = (a) => {
  const other = String((a && a.other) || '').trim();
  const labels = Array.isArray(a && a.labels) ? a.labels.map(String).filter(Boolean) : [];
  if (labels.length && other) return labels.join(', ') + '. Note: ' + other;   // both reach the session together
  return other || labels.join(', ');
};

const nativeAnswerJs = (sessionId, values) => `(async function(){
  var L = window['claude.web'] && window['claude.web'].LocalSessions;
  if (!L || typeof L.respondToToolPermission !== 'function') return JSON.stringify({ ok:false, error:'NO_BRIDGE' });
  var pending = async function(){ var s = await L.getSession(${JSON.stringify(sessionId)});
    return ((s && s.pendingToolPermissions) || []).filter(function(p){ return p.toolName === 'AskUserQuestion'; }); };
  var p = (await pending())[0];
  if (!p) return JSON.stringify({ ok:false, error:'NO_QUESTION' });
  var qs = (p.input && p.input.questions) || [], v = ${JSON.stringify(values)};
  if (qs.length !== v.length) return JSON.stringify({ ok:false, error:'QUESTION_CHANGED' });
  var answers = {};
  qs.forEach(function(q, i){ answers[q.question] = v[i]; });
  try { await L.respondToToolPermission(p.requestId, 'once', Object.assign({}, p.input, { answers: answers })); }
  catch (e) { return JSON.stringify({ ok:false, error:'RESPOND_FAILED', message: String(e && e.message || e) }); }
  for (var i = 0; i < 20; i++) {
    if (!(await pending()).some(function(x){ return x.requestId === p.requestId; })) return JSON.stringify({ ok:true, native:true, requestId: p.requestId });
    await new Promise(function(r){ setTimeout(r, 250); });
  }
  return JSON.stringify({ ok:false, error:'RESPOND_FAILED', message:'the card stayed open' });
})()`;

async function answerNative(sessionId, answers) {
  const values = answers.map(valueOf);
  if (values.some(v => !v)) return { ok: false, error: 'NO_ANSWER_FOR_QUESTION' };
  const conn = await desktop.connect(await desktop.wsUrl());
  try {
    const CID = await desktop.pickChat(conn);
    return JSON.parse(await conn.evaluate(desktop.rEval(CID, nativeAnswerJs(sessionId, values))) || '{"ok":false,"error":"EXCEPTION"}');
  } catch (e) {
    return { ok: false, error: 'EXCEPTION', message: e.message };
  } finally { conn.close(); }
}

/** One answer id, one delivery: a repeated tap or a resent request gets the first one's result. */
const delivered = new Map();
function once(aid, run) {
  if (!aid) return run();
  const had = delivered.get(aid);
  if (had) return had;
  const p = run();
  delivered.set(aid, p);
  p.then(o => { if (!(o && o.ok)) delivered.delete(aid); }, () => delivered.delete(aid));
  if (delivered.size > 300) delivered.delete(delivered.keys().next().value);
  return p;
}

async function answerQuestion(sessionId, answers = [], { noClicks = false } = {}) {
  if (!sessionId) return { ok: false, error: 'NO_SESSION_ID' };
  if (!Array.isArray(answers) || !answers.length) return { ok: false, error: 'NO_ANSWERS' };
  if (!(await desktop.cdpAvailable())) return { ok: false, error: 'CDP_UNAVAILABLE' };
  const direct = await answerNative(sessionId, answers);
  // clicking opens the session on the PC: never while someone is using it, or for another principal
  return direct.error === 'NO_BRIDGE' && !noClicks ? answerByClicks(sessionId, answers) : direct;
}

/** The older way, by clicking the card: only for a Desktop without the direct call. */
async function answerByClicks(sessionId, answers = []) {

  const conn = await desktop.connect(await desktop.wsUrl());
  let CID, original = null;
  const evalJs = async (js) => conn.evaluate(desktop.rEval(CID, js));
  const read = async () => JSON.parse(await evalJs(STATE_JS) || '{}');

  try {
    CID = await desktop.pickChat(conn);
    const before = String(await evalJs(`location.href.split('/').pop()`));
    original = before.startsWith('local_') ? before : null;

    const found = await desktop.findSessionRow(conn, CID, sessionId);
    if (!found.row) return { ok: false, error: 'NO_SUCH_SESSION' };
    await evalJs(`
      (function(){
        var b=document.querySelector('[data-row-key="code:${sessionId}"] [data-row-main-button]');
        if(!b) return 'not-found';
        b.scrollIntoView({block:'center',behavior:'instant'}); b.click(); return 'ok';
      })()`);
    let onTarget = false;
    for (let i = 0; i < 24 && !onTarget; i++) {
      await sleep(300);
      onTarget = String(await evalJs(`location.href.split('/').pop()`)) === sessionId;
    }
    if (!onTarget) {
      return { ok: false, error: 'NAV_FAILED',
               message: 'Could not switch the desktop to that session, so its question was never reached.' };
    }

    let st = await read();
    for (let i = 0; i < 24 && !st.widget; i++) { await sleep(300); st = await read(); }
    if (!st.widget) return { ok: false, error: 'NO_QUESTION', message: 'No question widget is showing in that session.' };

    const answered = [];
    let guard = 0;
    while (st.widget && guard++ < 12) {
      const a = answers[st.index - 1] || {};
      const labels = Array.isArray(a.labels) ? a.labels.filter(Boolean) : [];
      const other = String(a.other || '').trim();
      const at = st.index;

      if (!labels.length && !other) {
        return { ok: false, error: 'NO_ANSWER_FOR_QUESTION', at, answered, state: st };
      }

      if (other) {
        const r = await evalJs(clickOptionJs('Other'));
        if (r.startsWith('not-found')) return { ok: false, error: 'NO_OTHER_OPTION', at, detail: r, answered, state: st };
        await sleep(800);
        const t = await evalJs(typeOtherJs(other));
        if (t !== 'typed') return { ok: false, error: 'NO_OTHER_TEXTAREA', at, answered, state: st };
        await sleep(500);
      } else {
        await evalJs(CLEAR_OTHER_JS);
        await sleep(250);
        await evalJs(deselectOthersJs(labels));
        await sleep(350);
        for (const l of labels) {
          const r = await evalJs(clickOptionJs(l));
          if (r.startsWith('not-found')) {
            return { ok: false, error: 'OPTION_NOT_FOUND', label: l, at, detail: r, answered, state: st };
          }
          await sleep(650);
        }
        const mid = await read();
        if (mid.widget && mid.index === at && mid.hasNext) {
          const pressed = (mid.options || []).filter(o => o.pressed).length;
          if (!pressed) return { ok: false, error: 'SELECTION_DID_NOT_STICK', at, answered, state: mid };
        }
      }

      let cur = await read();
      if (cur.widget && cur.index === at) {
        if (cur.hasNext) await evalJs(clickChromeJs('next'));
        else if (cur.hasSubmit) await evalJs(clickChromeJs('submit'));
      }

      let moved = false;
      for (let k = 0; k < 16; k++) {
        await sleep(500);
        cur = await read();
        if (!cur.widget || cur.index !== at) { moved = true; break; }
      }
      st = cur;
      answered.push(other ? { q: at, other } : { q: at, labels });
      if (!moved) return { ok: false, error: 'DID_NOT_ADVANCE', at, answered, state: st };
    }

    return { ok: true, answered, state: st };
  } catch (e) {
    return { ok: false, error: 'EXCEPTION', message: e.message };
  } finally {
    try { if (original) await desktop.restoreActive(conn, CID, original); } catch {}
    conn.close();
  }
}

// 24-Oct (Ashwar: "Answer failed: NO_QUESTION"): a tap must never be lost. When the PC shows no question box to
// press (or the option is gone), the server sends what he tapped as an ordinary message instead.
const FALLBACK_ERRORS = new Set(['NO_QUESTION', 'OPTION_NOT_FOUND', 'NO_OTHER_OPTION', 'NO_OTHER_TEXTAREA', 'QUESTION_CHANGED', 'RESPOND_FAILED', 'EXCEPTION', 'NO_BRIDGE']);
function answersAsText(answers) {
  const parts = (Array.isArray(answers) ? answers : []).map(valueOf);
  const said = parts.filter(Boolean);
  if (!said.length) return '';
  return said.length === 1 ? said[0] : parts.map((p, i) => `${i + 1}. ${p || '(no answer)'}`).join('\n');
}
const shouldFallBack = (out) => !!(out && !out.ok && FALLBACK_ERRORS.has(String(out.error)) && !(out.answered && out.answered.length));

module.exports = { answerQuestion, answerNative, once, valueOf, STATE_JS, answersAsText, shouldFallBack, _js: { clickOptionJs, clickChromeJs, typeOtherJs } };
