'use strict';
const desktop = require('../lib/desktop');

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// The control's aria-label: "Usage: …" until Sep 2026, "Usage, Weekly · …" from Oct 2026.
const LABEL_RE = /^Usage\s*[:,]/;

const FIND_JS = `(function(){
  var LRE=new RegExp(${JSON.stringify(LABEL_RE.source)});
  var all=document.querySelectorAll('[aria-label]');
  for(var i=0;i<all.length;i++){
    var e=all[i], l=e.getAttribute('aria-label')||'';
    if(LRE.test(l) && e.offsetParent!==null){ window.__relaymoteUsage=e; return l; }
  }
  return '';
})()`;

const TOGGLE_JS = `(function(){
  if(!window.__relaymoteUsage) return 'no-control';
  window.__relaymoteUsage.click();
  return 'ok';
})()`;

const PANEL_JS = `(function(){
  var sp=String.fromCharCode(32), nl=String.fromCharCode(10), tb=String.fromCharCode(9), cr=String.fromCharCode(13);
  var d=Array.from(document.querySelectorAll('[role="dialog"]')).filter(function(e){return e.offsetParent!==null;});
  for(var i=0;i<d.length;i++){
    var t=(d[i].textContent||'');
    t=t.split(nl).join(sp).split(tb).join(sp).split(cr).join(sp);
    while(t.indexOf(sp+sp)>=0) t=t.split(sp+sp).join(sp);
    t=t.trim();
    if(t.indexOf('Usage')>=0 && t.toLowerCase().indexOf('limit')>=0) return t;
  }
  return '';
})()`;

function parse(text, label) {
  const tidy = (v) => String(v || '')
    .replace(/[\u200B-\u200D\uFEFF\u00AD\u2060\uE000-\uF8FF]/g, '')
    .trim();
  const t = String(text || '');
  const num = (re) => { const m = t.match(re); return m ? m : null; };

  const ctx = num(/Context window\s*([\d.]+\s*[kKmM]?)\s*\/\s*([\d.]+\s*[kKmM]?)\s*\((\d+)%\)/);
  // Desktop renamed "5-hour limit" to "Session limit" (Oct 2026); accept both.
  const plan = num(/Plan usage limits\s*[·\-]\s*(.+?)\s*(?:5-hour|Session) limit/i);
  const five = num(/(?:5-hour|Session) limit\s*(Resets[^%]*?)\s*(\d+)%/i);
  const week = num(/Weekly\s*[·-]\s*all models\s*(Resets[^%]*?)\s*(\d+)%/i);
  // g1756: per-model weekly windows ("Weekly · Fable", Oct 2026) sit after "all models" in the panel.
  const perModel = [];
  for (const m of t.matchAll(/Weekly\s*[·-]\s*(?!all models)([A-Za-z][\w .-]*?)\s*(Resets[^%]*?)?\s*(\d+)%/gi))
    perModel.push({ name: tidy(m[1]), pct: Number(m[3]), resets: m[2] ? tidy(m[2]) : null });

  const lab = String(label || '');
  const labWeek = lab.match(/all models:\s*(\d+)%/i);
  const labReset = lab.match(/Resets ([^,]+)/i);
  const labCtx = lab.match(/Context\s*([\d.]+\s*[kKmM]?)\s*\/\s*([\d.]+\s*[kKmM]?)\s*\((\d+)%\)/i);

  return {
    plan: plan ? tidy(plan[1]) : null,
    context: ctx ? { used: ctx[1].trim(), total: ctx[2].trim(), pct: Number(ctx[3]) }
           : labCtx ? { used: labCtx[1].trim(), total: labCtx[2].trim(), pct: Number(labCtx[3]) } : null,
    fiveHour: five ? { pct: Number(five[2]), resets: tidy(five[1]) } : null,
    weekly: week ? { pct: Number(week[2]), resets: tidy(week[1]) }
          : labWeek ? { pct: Number(labWeek[1]), resets: labReset ? labReset[1].trim() : null } : null,
    weeklyModels: perModel,
    raw: t.slice(0, 400) || lab,
  };
}

async function readUsageDom(sessionId, opts = {}) {
  const panel = !!opts.panel;
  if (!(await desktop.cdpAvailable())) {
    return { ok: false, error: 'CDP_UNAVAILABLE', message: "Claude Desktop's debugger is not reachable." };
  }
  const conn = await desktop.connect(await desktop.wsUrl());
  let step = 'connect';
  const at = async (name, fn) => { step = name; return fn(); };
  try {
    const CID = await at('pick-window', () => desktop.pickChat(conn));

    if (sessionId) {
      const here = String(await conn.evaluate(desktop.rEval(CID, `location.href.split('/').pop()`)));
      if (here !== sessionId) {
        await conn.evaluate(desktop.rEval(CID, `
          (function(){
            var b=document.querySelector('[data-row-key="code:${sessionId}"] [data-row-main-button]');
            if(b) b.click(); return 1;
          })()`));
        let ok = false;
        for (let i = 0; i < 24 && !ok; i++) {
          await sleep(300);
          ok = String(await conn.evaluate(desktop.rEval(CID, `location.href.split('/').pop()`))) === sessionId;
        }
        if (!ok) return { ok: false, error: 'NAV_FAILED', message: 'Could not switch to that session.' };
      }
    }

    const label = String(await at('find-control', () => conn.evaluate(desktop.rEval(CID, FIND_JS))) || '');
    if (!label) return { ok: false, error: 'NO_USAGE_CONTROL', message: 'No usage control on screen.' };

    const forSession = String(await at('read-href', () => conn.evaluate(desktop.rEval(CID, `location.href.split('/').pop()`))));

    let text = '';
    let opened = false;
    if (panel) {
      await at('open-panel', () => conn.evaluate(desktop.rEval(CID, TOGGLE_JS)));
      opened = true;
      // g1756: the panel paints before its figures load (measured: Session limit missing, Weekly 0% vs 2%),
      // so wait until two reads 200 ms apart agree.
      let prev = '';
      for (let i = 0; i < 20; i++) {
        await sleep(200);
        text = String(await at('read-panel', () => conn.evaluate(desktop.rEval(CID, PANEL_JS))) || '');
        if (text && text === prev) break;
        prev = text;
      }
      await at('close-panel', () => conn.evaluate(desktop.rEval(CID, TOGGLE_JS)));
      await sleep(300);
    }

    return { ok: true, forSession: forSession.startsWith('local_') ? forSession : null,
             ...parse(text, label), openedPanel: opened };
  } catch (e) {
    return { ok: false, error: 'EXCEPTION', step, message: `${e.message} at step "${step}"` };
  } finally { conn.close(); }
}

// ---- 12-Dec-2026 (Ashwar: "Relaymote can't see usage") ----
// Claude 19.9903.0 removed the "Usage, Weekly · …" control, so the screen read failed with NO_USAGE_CONTROL for
// good. Desktop's own page now asks claude.ai's /api/organizations/<org>/usage; Relaymote asks the same, from
// inside that page (its session cookie), so nothing is clicked and the PC window is never touched. The screen read
// stays as a second try, and the last good reading is kept so the phone shows "as of <age>" instead of an error.
const fs = require('fs'), os = require('os'), path = require('path');
const STATE = path.join(os.homedir(), '.relaymote', 'state');
const LAST = path.join(STATE, 'usage-last.json');

function orgIdFromScope() {
  try { return String(JSON.parse(fs.readFileSync(path.join(STATE, 'account-scope.json'), 'utf8')).orgId || ''); } catch { return ''; }
}

const fmtReset = (iso) => {
  const t = Date.parse(iso || '');
  if (!t) return null;
  const s = new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  return 'Resets ' + s + ' IST';
};
const tierName = (t) => {
  const m = String(t || '').match(/(pro|max)(?:_(\d+)x)?/i);
  return m ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() + (m[2] ? ' ' + m[2] + 'x' : '') : (t || null);
};

/** Pure: the /usage + rate_limits JSON -> the same shape parse() returns. */
function fromApi(u, rl) {
  u = u || {};
  const lim = Array.isArray(u.limits) ? u.limits : [];
  const pick = (kindRe) => lim.find(l => kindRe.test(String(l.kind || '')) && l.percent != null);
  const win = (l, fb) => {
    const pct = l ? Number(l.percent_precise != null ? l.percent_precise : l.percent) : (fb && fb.utilization != null ? Number(fb.utilization) : null);
    if (pct == null || isNaN(pct)) return null;
    return { pct: Math.round(pct), resets: fmtReset(l ? l.resets_at : fb && fb.resets_at) };
  };
  const five = win(pick(/session|five_hour|5h/i), u.five_hour);
  const week = win(pick(/^weekly_all$/i), u.seven_day);
  const perModel = [];
  for (const l of lim) {
    if (!/^weekly_scoped$/i.test(String(l.kind || ''))) continue;
    const sc = l.scope || {};
    const name = (sc.model && sc.model.display_name) || (sc.surface && (sc.surface.display_name || sc.surface)) || 'scoped';
    perModel.push({ name: String(name), pct: Math.round(Number(l.percent_precise != null ? l.percent_precise : l.percent) || 0), resets: fmtReset(l.resets_at) });
  }
  if (!lim.length) for (const [k, n] of [['seven_day_opus', 'Opus'], ['seven_day_sonnet', 'Sonnet'], ['seven_day_cowork', 'Cowork']]) {
    const w = win(null, u[k]); if (w) perModel.push({ name: n, pct: w.pct, resets: w.resets });
  }
  const ex = u.extra_usage || {};
  return {
    plan: tierName(rl && rl.rate_limit_tier),
    context: null,
    fiveHour: five, weekly: week, weeklyModels: perModel,
    extra: ex.is_enabled ? { enabled: true, pct: ex.utilization != null ? Number(ex.utilization) : null } : { enabled: false },
    raw: '',
  };
}

async function readViaApi(sessionId) {
  const conn = await desktop.connect(await desktop.wsUrl());
  try {
    const CID = await desktop.pickChat(conn);
    const org = orgIdFromScope();
    const js = `(async function(){
      var ORG=${JSON.stringify(org)}, SID=${JSON.stringify(/^local_[\w-]+$/.test(String(sessionId || '')) ? sessionId : '')};
      async function g(u){ var r=await fetch(u,{credentials:'include'}); if(!r.ok) throw new Error('HTTP '+r.status+' '+u.split('/').pop()); return r.json(); }
      if(!ORG){ var o=await g('/api/organizations'); ORG=(Array.isArray(o)&&o[0]&&o[0].uuid)||''; }
      if(!ORG) throw new Error('no organization');
      var usage=await g('/api/organizations/'+ORG+'/usage'), rl=null;
      try{ rl=await g('/api/organizations/'+ORG+'/rate_limits'); }catch(e){}
      var ctx=null;
      if(SID){ try{ var c=await window['claude.web'].LocalSessions.getContextUsageSummary(SID); if(c&&c.maxTokens) ctx={used:c.totalTokens,total:c.maxTokens,pct:c.percentage}; }catch(e){} }
      return JSON.stringify({usage:usage, rl:rl && {rate_limit_tier:rl.rate_limit_tier}, ctx:ctx});
    })()`;
    const raw = await conn.evaluate(desktop.rEval(CID, js));
    const o = JSON.parse(String(raw));
    const r = fromApi(o.usage, o.rl);
    const k = (n) => n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Math.round(n / 1000) + 'k';
    if (o.ctx) r.context = { used: k(o.ctx.used), total: k(o.ctx.total), pct: Number(o.ctx.pct) };
    return r;
  } finally { conn.close(); }
}

function saveLast(u) { try { fs.mkdirSync(STATE, { recursive: true }); fs.writeFileSync(LAST, JSON.stringify({ at: Date.now(), usage: u })); } catch {} }
function loadLast() { try { return JSON.parse(fs.readFileSync(LAST, 'utf8')); } catch { return null; } }

async function readUsage(sessionId, opts = {}) {
  let apiErr = '';
  if (await desktop.cdpAvailable()) {
    try {
      const a = await readViaApi(sessionId);
      if (a && (a.weekly || a.fiveHour || a.weeklyModels.length)) {
        const out = { ok: true, source: 'api', ...a, openedPanel: false, forSession: a.context ? sessionId : null };
        saveLast(out);
        return out;
      }
      apiErr = 'the usage reply had no figures';
    } catch (e) { apiErr = e.message; }
    const d = await readUsageDom(sessionId, opts);
    if (d && d.ok && (d.weekly || d.fiveHour || (d.weeklyModels || []).length)) { saveLast(d); return d; }
    const last = loadLast();
    if (last && last.usage) return { ...last.usage, ok: true, stale: true, at: last.at, source: 'last-known', why: apiErr };
    return d && !d.ok ? { ...d, apiError: apiErr } : { ok: false, error: 'NO_USAGE', message: 'No usage figures: ' + apiErr };
  }
  const last = loadLast();
  if (last && last.usage) return { ...last.usage, ok: true, stale: true, at: last.at, source: 'last-known', why: "Claude Desktop's debugger is not reachable" };
  return { ok: false, error: 'CDP_UNAVAILABLE', message: "Claude Desktop's debugger is not reachable." };
}

module.exports = { readUsage, readUsageDom, parse, fromApi, LABEL_RE, FIND_JS };
