// search-ui.js — 27-Dec (Ashwar: "It is not smart enough to find anything"): one search screen for every message.
// Plain word matches are shown first, the smart ones (similar words, spellings, Hinglish) replace them when they arrive.
'use strict';
(() => {
  const RECENT = 'relaymote.searches';
  const CHIPS = [['me', 'From me'], ['answer', 'Answers'], ['link', 'Links'], ['file', 'Files'], ['7', 'Last 7 days'], ['saved', '★ Saved'], ['steps', 'Steps']];
  const WHO = { me: 'You', answer: 'Claude', other: 'Another session', helper: 'Helper', work: 'Working' };
  let chip = '', scope = null, run = 0, timer = null, saved = new Set();
  const key = (h) => h.id + '|' + h.ts;
  const recents = () => { try { return JSON.parse(localStorage.getItem(RECENT) || '[]'); } catch { return []; } };
  const remember = (q) => { try { localStorage.setItem(RECENT, JSON.stringify([q, ...recents().filter(x => x !== q)].slice(0, 8))); } catch {} };

  document.body.insertAdjacentHTML('beforeend',
    '<div id="searchsheet" class="sheet hidden" role="dialog" aria-modal="true" aria-label="Search messages"><div class="sheet-body"><div class="grab"></div>' +
    '<input id="sq" type="search" placeholder="Search any message" autocomplete="off" enterkeyhint="search" aria-label="Search any message">' +
    '<div id="sscope" class="chips" hidden></div><div id="schips" class="chips"></div><div id="sstate" class="sstate" aria-live="polite"></div><div id="sresults"></div></div></div>');
  const el = (id) => document.getElementById(id);

  const istTime = (ts) => { const d = new Date(ts); return isNaN(d) ? '' : d.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }); };
  const marked = (text, words) => {
    const list = (words || []).filter(w => w.length > 1).sort((a, b) => b.length - a.length).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (!list.length) return esc(text);
    return String(text).split(new RegExp('(' + list.join('|') + ')', 'gi')).map((p, i) => i % 2 ? '<mark class="hit">' + esc(p) + '</mark>' : esc(p)).join('');
  };
  let shown = [];
  function paint(hits, words, note) {
    shown = hits;
    el('sstate').textContent = note || '';
    el('sresults').innerHTML = hits.map((h, i) =>
      '<div class="sres' + (h.id ? '' : ' gone') + '" data-i="' + i + '"><div class="sres-head"><b>' + esc(WHO[h.who] || h.who) + '</b> · ' + esc(istTime(h.ts)) +
      ' · <span>' + esc(h.title || 'untitled') + '</span><button type="button" class="sstar" aria-label="Save">' + (saved.has(key(h)) ? '★' : '☆') + '</button></div>' +
      '<div class="sres-text">' + marked(h.snippet, words) + '</div></div>').join('');
  }
  const paintChips = () => {
    el('schips').innerHTML = CHIPS.map(([k, t]) => '<button type="button" class="chip' + (chip === k ? ' on' : '') + '" data-c="' + k + '">' + t + '</button>').join('');
    el('sscope').hidden = !scope;
    el('sscope').innerHTML = scope ? '<span class="sstate">Showing this chat first, then all.</span>' : '';
  };
  function idle() {
    const list = recents();
    paint([], [], list.length ? 'Recent searches' : 'Type a word, a name or what it was about. Spelling need not be exact.');
    el('sresults').innerHTML = list.map(q => '<button type="button" class="chip srecent">' + esc(q) + '</button>').join('');
  }
  async function go() {
    const q = el('sq').value.trim(), mine = ++run;
    if (chip === 'saved' || chip === 'steps') {
      el('sstate').textContent = 'Loading…';
      try {
        const d = await api(chip === 'saved' ? '/api/saved' : '/api/find?kind=steps');
        if (mine !== run) return;
        const low = q.toLowerCase();
        const hits = d.hits.filter(h => !low || (h.snippet + ' ' + h.title).toLowerCase().includes(low));
        paint(hits, q ? [low] : [], hits.length ? '' : chip === 'saved' ? 'Nothing saved yet. Tap ☆ on any message.' : 'No step lists in the last 7 days.');
      } catch (e) { paint([], [], 'Could not load: ' + e.message); }
      return;
    }
    if (q.length < 2) return idle();
    const url = '/api/find?q=' + encodeURIComponent(q) + (scope ? '&first=' + encodeURIComponent(scope) : '') +
      (chip === '7' ? '&days=7' : chip ? '&filter=' + chip : '');
    let best = false;
    el('sstate').textContent = 'Searching…';
    const smart = api(url).then((d) => { if (mine !== run) return; best = true; paint(d.hits, d.words, d.hits.length ? '' : 'Nothing found.'); if (d.hits.length) remember(q); })
      .catch((e) => { if (mine === run) el('sstate').textContent = 'Search failed: ' + e.message; });
    const plain = api(url + '&smart=0').then((d) => { if (mine === run && !best && d.hits.length) paint(d.hits, d.words, 'Looking for similar words too…'); }).catch(() => {});
    await Promise.all([plain, smart]);
  }
  async function star(h, on) {
    const d = await api('/api/saved', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ item: h, on }) });
    saved = new Set(d.hits.map(key));
  }
  async function open(first) {
    scope = first || null; chip = ''; paintChips(); showSheet(el('searchsheet')); idle();
    el('sq').value = ''; el('sq').focus();
    api('/api/saved').then((d) => { saved = new Set(d.hits.map(key)); }).catch(() => {});
  }
  window.openSearch = open;

  el('sq').addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(go, 250); });
  el('sq').addEventListener('keydown', (e) => { if (e.key === 'Enter') { clearTimeout(timer); go(); el('sq').blur(); } });
  el('schips').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; chip = chip === b.dataset.c ? '' : b.dataset.c; paintChips(); go(); });
  el('sresults').addEventListener('click', async (e) => {
    const r = e.target.closest('.srecent');
    if (r) { el('sq').value = r.textContent; return go(); }
    const row = e.target.closest('.sres');
    if (!row) return;
    const h = shown[Number(row.dataset.i)];
    if (e.target.closest('.sstar')) {
      const on = !saved.has(key(h));
      try { await star(h, on); e.target.closest('.sstar').textContent = on ? '★' : '☆'; } catch (x) { toast('Not saved: ' + x.message, true); }
      return;
    }
    if (!h.id) return toast('That session is no longer listed, so it cannot be opened.', true);
    hideSheet(el('searchsheet'));
    await openChat(h.id);
    if (h.byte != null && !await landAtHit({ byte: h.byte, ts: h.ts, snippet: h.snippet.replace(/…/g, '') }, el('sq').value.trim())) toast('Opened the session; that message could not be placed.');
  });
  document.getElementById('deep').onclick = () => { const q = document.getElementById('search').value.trim(); open(state.open).then(() => { if (q) { el('sq').value = q; go(); } }); };
  document.getElementById('find-smart').onclick = () => { const q = document.getElementById('find-q').value.trim(); open(state.open).then(() => { if (q) { el('sq').value = q; go(); } }); };

  // The star on a message in the open chat.
  document.getElementById('log').addEventListener('click', async (e) => {
    const b = e.target.closest('.star');
    if (!b) return;
    e.stopPropagation();
    const msg = b.closest('.msg');
    const c = msg.cloneNode(true); c.querySelectorAll('button, .stamp').forEach(n => n.remove());
    const head = document.getElementById('title');
    const item = { id: state.open, ts: msg.dataset.mts, who: msg.classList.contains('user') ? 'me' : 'answer', title: (head && head.textContent) || '', snippet: c.textContent.trim().slice(0, 500), byte: null };
    try { const on = b.textContent !== '★'; await star(item, on); b.textContent = on ? '★' : '☆'; toast(on ? 'Saved. Find it under Search, ★ Saved.' : 'Removed from saved.'); } catch (x) { toast('Not saved: ' + x.message, true); }
  });
})();
