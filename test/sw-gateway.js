// sw-gateway.js — a Cloudflare "Bad gateway 502" on a page load (17-Dec, C10) must not reach the person: the service worker answers
// with the saved app, or with a page that retries by itself, instead of the gateway's error page.
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const { check, finish } = require('./mobile-harness');
const src = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'public', 'sw.js'), 'utf8');
function load(fetchImpl, cached) {
  const handlers = {};
  const store = new Map(cached ? [['/', cached]] : []);
  const caches = { open: async () => ({ match: async (k) => store.get(k), put: async (k, v) => { store.set(k, v); }, keys: async () => [], delete: async () => true }), keys: async () => [], delete: async () => true, match: async () => undefined };
  const self = { location: new URL('https://baton.example/'), addEventListener: (t, f) => { (handlers[t] = handlers[t] || []).push(f); }, skipWaiting() {}, clients: { claim() {}, matchAll: async () => [] }, registration: {} };
  vm.runInNewContext(src, { self, caches, fetch: fetchImpl, Response, URL, Promise, console, setTimeout, Request, Headers });
  return (req) => new Promise((resolve) => { let got; handlers.fetch.forEach(h => { h({ request: req, respondWith: (p) => { got = p; } }); }); resolve(got); });
}
const nav = { method: 'GET', mode: 'navigate', url: 'https://baton.example/' };
(async () => {
  const r502 = () => new Response('<html>Bad gateway</html>', { status: 502 });
  let ask = load(async () => r502());
  let r = await (await ask(nav));
  let t = await r.text();
  check(r.status === 503 && /Reconnecting to your PC/.test(t) && /location\.reload/.test(t) && !/Bad gateway/.test(t), 'a 502 on a page load with no saved app gives the self-retrying page, not the gateway page', { s: r.status });
  const saved = new Response('<html>the app</html>', { status: 200 });
  ask = load(async () => r502(), saved);
  r = await (await ask(nav)); t = await r.text();
  check(/the app/.test(t), 'a 502 with the app saved opens the saved app (which shows its own Reconnecting banner)', t.slice(0, 80));
  for (const code of [503, 504, 522, 524]) { ask = load(async () => new Response('x', { status: code })); r = await (await ask(nav)); check(r.status === 503 && /Reconnecting/.test(await r.text()), code + ' is treated the same', r.status); }
  ask = load(async () => new Response('<html>fine</html>', { status: 200 }));
  r = await (await ask(nav));
  check(r.status === 200 && /fine/.test(await r.text()), 'a healthy page passes through untouched');
  ask = load(async () => { throw new TypeError('network'); });
  r = await (await ask(nav));
  check(r.status === 503 && /Reconnecting/.test(await r.text()), 'no network at all: the same self-retrying page');
  finish();
})().catch((e) => { console.log('FAIL', e && e.stack || e); process.exit(1); });
