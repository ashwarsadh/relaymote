'use strict';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

// g1588: the app opens with the PC unreachable, so the messages waiting in its outbox are shown (and
// sent the moment it is back) instead of a dead page. The page and its own scripts are kept from the
// last good load; the network always wins when it answers, and nothing under /api/ is ever cached.
const SHELL = 'relaymote-shell-v1';
const SHELL_FILES = /^\/(app\.js|search-ui\.js|install-helper\.js|style\.css|manifest\.webmanifest|(icon|badge)(-\d+)?\.(svg|png))$/;
// Ashwar 14-Oct: "In the share menu, I want to receive files from relay mode, and preferably attach in the session
// I was last using." Android's share sheet POSTs the files here (manifest share_target). They are kept in Cache
// Storage under /__share/<id>/ and the app opens with ?share=<id>: it takes them, attaches them in the session
// last open on this phone, and deletes them. Nothing is sent until he taps send.
const SHARE = 'relaymote-share-v1';
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'POST' || new URL(req.url).pathname !== '/share-target') return;
  event.respondWith((async () => {
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    try {
      const form = await req.formData();
      const files = form.getAll('files').filter(f => f && typeof f === 'object' && f.size != null);
      const c = await caches.open(SHARE);
      const names = [];
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        names.push({ i, name: f.name || ('shared-' + i), type: f.type || 'application/octet-stream', size: f.size });
        await c.put('/__share/' + id + '/' + i, new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream' } }));
      }
      const meta = { id, at: Date.now(), files: names, title: String(form.get('title') || ''), text: String(form.get('text') || ''), url: String(form.get('url') || '') };
      await c.put('/__share/' + id + '/meta', new Response(JSON.stringify(meta), { headers: { 'Content-Type': 'application/json' } }));
    } catch (e) {
      return Response.redirect('/?share=failed', 303);
    }
    return Response.redirect('/?share=' + id, 303);
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  const nav = req.mode === 'navigate';
  if (!nav && !SHELL_FILES.test(url.pathname)) return;
  event.respondWith((async () => {
    const key = nav ? '/' : url.pathname;
    // 17-Dec (C10: a bare Cloudflare "Bad gateway 502" page in the desktop app while the PC was frozen): a gateway error
    // on a page load is the PC being away, the same as no network. It is answered with the saved app (which shows its own
    // "Reconnecting" banner) or, with none saved, a page that retries by itself and reloads the moment the PC answers.
    const away = (r) => nav && [502, 503, 504, 520, 521, 522, 523, 524, 530].includes(r.status);
    const wait = () => new Response(
      '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Relaymote</title>' +
      '<body style="font:16px system-ui;background:#12110f;color:#e8e6e3;padding:28px">' +
      '<b>Reconnecting to your PC…</b>' +
      '<p id="m" style="color:#9b9691">The PC is busy or restarting, usually for a minute or two. This page tries again by itself and opens Relaymote the moment the PC answers. Messages you already typed are kept.</p>' +
      '<button onclick="location.reload()" style="font:inherit;padding:10px 16px">Try now</button>' +
      '<script>var n=0,d=[3,5,8,13,20,30];function t(){fetch("/manifest.webmanifest",{cache:"no-store"}).then(function(r){if(r.ok)location.reload();else q();}).catch(q);}' +
      'function q(){setTimeout(t,d[Math.min(n++,d.length-1)]*1000);}q();addEventListener("online",function(){location.reload();});</script>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    try {
      const r = await fetch(req);
      if (away(r)) {
        const hit = await caches.open(SHELL).then(c => c.match(key)).catch(() => null);
        return hit || wait();
      }
      if (r.ok && (!nav || url.pathname === '/')) { const c = await caches.open(SHELL); c.put(key, r.clone()).catch(() => {}); }
      return r;
    } catch (e) {
      const hit = await caches.open(SHELL).then(c => c.match(key)).catch(() => null);
      if (hit) return hit;
      if (!nav) throw e;
      return wait();
    }
  })());
});

self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      let key = event.oldSubscription
        && event.oldSubscription.options
        && event.oldSubscription.options.applicationServerKey;
      if (!key) {
        const boot = await fetch('/api/bootstrap', { credentials: 'include' }).then(r => r.json());
        if (!boot || !boot.vapid) return;
        const b64 = boot.vapid, pad = '='.repeat((4 - (b64.length % 4)) % 4);
        const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
        key = Uint8Array.from(raw, (c) => c.charCodeAt(0));
      }
      const sub = event.newSubscription
        || await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      await fetch('/api/push/subscribe', {
        method: 'POST', credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sub.toJSON()),
      });
    } catch (e) {
      console.warn('pushsubscriptionchange re-subscribe failed:', e && e.message);
    }
  })());
});

self.addEventListener('push', (event) => {
  let d = { title: 'Relaymote', body: 'Update' };
  try { if (event.data) d = event.data.json(); } catch { try { d.body = event.data.text(); } catch {} }
  event.waitUntil(self.registration.showNotification(d.title || 'Relaymote', {
    body: d.body || '',
    icon: '/icon-192.png',
    badge: '/badge-96.png',
    tag: d.tag || 'relaymote',
    renotify: d.renotify !== false,   // false = replace the burst's notification without buzzing again (g770)
    // 21-Oct: an approval (a PC dialog waiting for him) stays until he answers, with his Allow / Deny on it.
    requireInteraction: !!d.requireInteraction,
    actions: Array.isArray(d.actions) ? d.actions.slice(0, 2).map(a => ({ action: a.action, title: a.title })) : [],
    data: { url: d.url || '/', id: d.id || null, kind: d.kind || null, title: d.title || '',
            answers: Array.isArray(d.actions) ? Object.fromEntries(d.actions.map(a => [a.action, a.raw || a.title])) : {} },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  // 21-Oct: his tap on Allow / Deny answers the dialog on the PC (the exact button the PC showed). Nothing is
  // answered without this tap; a failure says so and opens the session.
  if ((event.action === 'allow' || event.action === 'deny') && data.kind === 'approval' && data.id) {
    event.waitUntil((async () => {
      let out = null;
      try {
        const r = await fetch('/api/permission/answer', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: data.id, kind: event.action, raw: (data.answers || {})[event.action] || '', wait: true, from: 'notification' }) });
        out = await r.json().catch(() => ({ ok: false, error: 'HTTP ' + r.status }));
      } catch (e) { out = { ok: false, error: 'the PC could not be reached' }; }
      const done = out && out.ok;
      await self.registration.showNotification(done ? (event.action === 'allow' ? 'Allowed' : 'Denied') + ' on the PC' : 'Not answered — open Relaymote', {
        body: done ? String(data.title || '').replace(/^Approval needed · /, '') + ': ' + (out.chose || event.action)
                   : String((out && (out.message || out.error)) || 'unknown error') + '. Tap to open the session.',
        icon: '/icon-192.png', badge: '/badge-96.png', tag: 'approval-result-' + data.id,
        data: { url: '/?s=' + encodeURIComponent(data.id), id: data.id },
      });
    })());
    return;
  }
  const url = data.url || '/';
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (!('focus' in c)) continue;
      await c.focus();
      if (data.id) { try { c.postMessage({ type: 'open-session', id: data.id }); return; } catch {} }
      if ('navigate' in c && url !== '/') { try { await c.navigate(url); } catch {} }
      return;
    }
    await self.clients.openWindow(url);
  })());
});
