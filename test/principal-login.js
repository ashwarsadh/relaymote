// principal-login.js — Ajay's Conductor (Ashwar 21-Oct-2026): "make a conductor for ajay, login via
// colleague@example.com ... he sees his own sessions and my session where his prompt invoked it ...
// he dont see my other sessions". A Cloudflare Access email listed in a sub-principal's `logins` is a SCOPED
// identity, enforced by the server: his Conductor + what it touched in 7 days, everything else 403.
// Real server.js in a temp world; real RS256 Access JWTs, verified by mobile/access.js against a stubbed JWKS.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const H = require('./mobile-harness');
const { check } = H;

const TEAM = 'team-test.cloudflareaccess.com', AUD = 'aud-test-ajay';
const AJAY = 'colleague@example.com', ASHWAR = 'owner@example.com';

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'plogin-'));
  const boardDir = path.join(tmp, 'board'), stub = path.join(tmp, 'stub.js');
  fs.mkdirSync(boardDir, { recursive: true });
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = Object.assign(publicKey.export({ format: 'jwk' }), { kid: 'k1', alg: 'RS256', use: 'sig' });
  fs.writeFileSync(stub, `const https = require('https'), { EventEmitter } = require('events');
const body = ${JSON.stringify(JSON.stringify({ keys: [jwk] }))};
https.get = function (url, opts, cb) {
  if (typeof opts === 'function') cb = opts;
  const req = new EventEmitter(); req.destroy = () => {}; req.end = () => {};
  setImmediate(() => { const res = new EventEmitter(); res.statusCode = 200; cb && cb(res);
    res.emit('data', body); res.emit('end'); });
  return req;
};`);
  const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = (email) => {
    const now = Math.floor(Date.now() / 1000);
    const h = b64u({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
    const p = b64u({ email, sub: 'sub-' + email, iss: 'https://' + TEAM, aud: [AUD], iat: now, nbf: now, exp: now + 3600 });
    return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
  };

  const w = H.world('plogin', { settings: { board: { dir: boardDir }, pcStatusUrl: 'https://status.invalid/pc.json' } });
  const ids = w.sessions().map(s => s.sessionId || s.id).filter(Boolean);
  check(ids.length >= 4, 'precondition: at least 4 sessions on disk', ids.length);
  const [AJAY_C, TOUCHED, STALE, OTHER] = ids;
  fs.writeFileSync(path.join(boardDir, 'principals.json'), JSON.stringify({ default: 'ashwar', principals: {
    ashwar: { name: 'Ashwar', conductor: null, sees: 'all', admin: true },
    ajay: { name: 'Ajay', conductor: AJAY_C, sees: 'own', enabled: true, logins: [AJAY] } } }));
  // His Conductor messaged TOUCHED an hour ago (an Ashwar-side session his prompt invoked) and STALE 8 days ago.
  const now = Date.now(), H1 = 3600e3, D8 = 8 * 24 * H1;
  fs.mkdirSync(path.join(w.home, 'state'), { recursive: true });
  fs.writeFileSync(path.join(w.home, 'state', 'principal-touch.json'), JSON.stringify({ files: {}, touch: {
    [TOUCHED]: { ajay: { first: now - H1, last: now - H1, started: false } },
    [STALE]: { ajay: { first: now - D8, last: now - D8, started: false } } } }));

  const d = await H.boot(w, { NODE_OPTIONS: '--require ' + JSON.stringify(stub).slice(1, -1),
                              RELAYMOTE_ACCESS_TEAM: TEAM, RELAYMOTE_ACCESS_AUD: AUD });
  let ajayCookie = '';
  const asAjay = (p, o = {}) => d.req(p, { ...o, token: null, headers: { 'Cf-Access-Jwt-Assertion': jwt(AJAY), ...(ajayCookie ? { Cookie: ajayCookie } : {}), ...(o.headers || {}) } });
  const asAshwar = (p, o = {}) => d.req(p, { ...o, token: null, headers: { 'Cf-Access-Jwt-Assertion': jwt(ASHWAR), ...(o.headers || {}) } });
  const refused = (r) => r.status === 403;
  try {
    // 27-Oct (Sanjay's user showed the designer's sessions with no OTP): a scoped Access login is first sent
    // through Access logout for a fresh sign-in; only then does it get Baton's own sub-session.
    const cookieOf = (r, name) => [].concat(r.headers['set-cookie'] || []).map(c => c.split(';')[0]).find(c => c.startsWith(name + '=')) || '';
    let r = await asAjay('/api/sessions?limit=300');
    check(r.status === 401 && r.json.error === 'SIGN_IN_AGAIN' && !cookieOf(r, 'baton_otp'),
      'a staff Access login with no Baton sub-session is refused on the API (no shortcut cookie)', { status: r.status, body: r.json });
    r = await asAjay('/', { headers: { Accept: 'text/html' } });
    const expired = (r, name) => [].concat(r.headers['set-cookie'] || []).some(c => c.startsWith(name + '=;') && /Max-Age=0/.test(c));
    // 0.2.147: 0.2.146's 302 to the team logout stranded him on Cloudflare's "successfully logged out" page.
    check(r.status === 401 && /Sign in again/.test(r.text) && r.text.includes(`https://${TEAM}/cdn-cgi/access/logout`) && r.text.includes('/reauth/start') && !r.headers.location,
      'the page is a sign-in-again page (team logout in a popup, then back here), not a redirect that strands him', { status: r.status, location: r.headers.location });
    check(!r.headers['set-cookie'], 'loading that page changes no cookie: a plain reload cannot skip the logout', r.headers['set-cookie']);
    r = await asAjay('/', { headers: { Accept: 'text/html' } });
    check(r.status === 401 && !cookieOf(r, 'baton_ss'), 'reloading it without Continue still does not let him in', r.status);
    r = await asAjay('/reauth/start', { method: 'POST' });
    check(r.status === 204 && !!cookieOf(r, 'baton_otp') && expired(r, 'CF_Authorization') && expired(r, 'baton_ss'),
      "Continue (POST /reauth/start) marks the fresh sign-in and expires Baton's own Access token so it cannot ride back in", { status: r.status, c: r.headers['set-cookie'] });
    const otp = cookieOf(r, 'baton_otp');
    r = await asAjay('/', { headers: { Accept: 'text/html', Cookie: otp } });
    const ss = cookieOf(r, 'baton_ss');
    check(r.status === 200 && !!ss && /Max-Age=7776000/.test([].concat(r.headers['set-cookie']).join()), 'back from a fresh Access sign-in: the page loads and a 90-day sub-session starts', r.status);
    check(!expired(r, 'baton_otp'), 'letting him in keeps the mark, so a later Access re-login from this browser never loops', r.headers['set-cookie']);
    // 27-Oct, Sagar: his code worked (a valid sagar@ Access login at 14:40Z) but the 15-min mark from Continue at
    // 14:08Z had expired, so he got Sign in again and Continue logged him straight back out. A late code must still count.
    const sig = (kind, exp) => crypto.createHmac('sha256', d.token).update(kind + '|' + AJAY.toLowerCase() + '|' + exp).digest('hex');
    const lateMark = (() => { const e = Date.now() + 90 * 86400e3 - 2 * 86400e3; return `baton_otp=${e}.${sig('otp', e)}`; })();
    r = await asAjay('/', { headers: { Accept: 'text/html', Cookie: lateMark } });
    check(r.status === 200 && !!cookieOf(r, 'baton_ss'), 'a code entered long after Continue (mark issued 2 days ago) still lets him in', r.status);
    const deadMark = (() => { const e = Date.now() - 1000; return `baton_otp=${e}.${sig('otp', e)}`; })();
    r = await asAjay('/', { headers: { Accept: 'text/html', Cookie: deadMark, 'User-Agent': 'another-browser/1' } });
    check(r.status === 401 && /Sign in again/.test(r.text), 'an expired mark is not accepted (the Sanjay guard holds)', r.status);
    // 27-Oct 23:05 IST: "I do not want any login to expire in short amount". A sub-session issued today for 12 h
    // (0.2.145-0.2.147) is topped up to 90 days on its next request, with no new sign-in.
    const exp12 = Date.now() + 12 * 3600e3;
    const old = `baton_ss=${exp12}.${crypto.createHmac('sha256', d.token).update('ss|' + AJAY.toLowerCase() + '|' + exp12).digest('hex')}`;
    r = await asAjay('/api/sessions?limit=300', { headers: { Cookie: old } });
    check(r.status === 200 && /baton_ss=\d+\.[0-9a-f]{64}; .*Max-Age=7776000/.test([].concat(r.headers['set-cookie'] || []).join()),
      "a live 12 h sub-session from today is renewed to 90 days without signing in again", { status: r.status, c: r.headers['set-cookie'] });
    r = await asAjay('/api/sessions?limit=300', { headers: { Cookie: ss } });
    check(r.status === 200 && !r.headers['set-cookie'], 'a fresh 90-day sub-session is not re-issued on every request', r.headers['set-cookie']);
    // 16-Dec (Sagar): a browser that lost the baton_otp cookie still gets in once from the same address and browser it tapped
    // Continue in (the server's own note), a different browser does not, and a stale copy listed before the live one is fine.
    r = await asAjay('/reauth/start', { method: 'POST', headers: { 'User-Agent': 'sagar-chrome/1' } });
    r = await asAjay('/', { headers: { Accept: 'text/html', 'User-Agent': 'sagar-chrome/1' } });
    check(r.status === 200 && !!cookieOf(r, 'baton_ss'), 'a browser that lost the baton_otp cookie still gets in (same address and browser as Continue)', r.status);
    r = await asAjay('/', { headers: { Accept: 'text/html', 'User-Agent': 'someone-elses-chrome/9' } });
    check(r.status === 401, 'a different browser, with no mark of its own, is still refused', r.status);
    r = await asAjay('/', { headers: { Accept: 'text/html', Cookie: deadMark + '; ' + otp, 'User-Agent': 'third-browser/1' } });
    check(r.status === 200, 'a stale baton_otp listed before the live one does not hide it', r.status);
    const forged = ss.replace(/\.[0-9a-f]{64}$/, '.' + '0'.repeat(64));
    r = await asAjay('/api/sessions?limit=300', { headers: { Cookie: forged, 'User-Agent': 'another-browser/1' } });
    check(r.status === 401, 'a forged sub-session cookie is refused', r.status);
    r = await asAshwar('/api/sessions?limit=300');
    check(r.status === 200, "Ashwar's own Access login needs no sub-session (unchanged)", r.status);
    ajayCookie = ss;
    r = await asAjay('/api/sessions?limit=300');
    const aj = (r.json.sessions || []).map(s => s.id);
    check(r.status === 200 && aj.length === 2 && aj.includes(AJAY_C) && aj.includes(TOUCHED),
      "Ajay's list = his Conductor + the session it touched this week, nothing else", aj);
    check(!aj.includes(STALE) && !aj.includes(OTHER), 'a session untouched for 8 days and an untouched one are hidden', aj);

    // The menu's Log out.
    r = await asAjay('/logout', { headers: { Accept: 'text/html' } });
    check(r.status === 200 && /Log out of Relaymote/.test(r.text) && !r.headers['set-cookie'], 'GET /logout shows the Log out page and changes nothing yet', r.status);
    r = await asAjay('/logout', { method: 'POST' });
    check(r.status === 204 && /storage/.test(r.headers['clear-site-data'] || '') &&
      expired(r, 'baton_ss') && expired(r, 'CF_Authorization') && expired(r, 'baton_m'),
      '/logout clears Baton + Access cookies, cache and service worker, and ends the team Access session', { status: r.status, h: r.headers });
    r = await d.req('/', { token: null, headers: { Accept: 'text/html' } });
    check(r.status !== 200 || !/id="btn-logout"/.test(r.text || ''), 'after logout, a reload with no cookies gets no app', r.status);

    r = await asAjay('/api/sessions?limit=300', { headers: { 'X-Relaymote-As': 'ashwar' } });
    check((r.json.sessions || []).length === 2, 'X-Relaymote-As: ashwar cannot widen his list', (r.json.sessions || []).length);
    r = await asAjay('/api/sessions?limit=300&k=' + encodeURIComponent(d.token));
    check((r.json.sessions || []).length === 2, 'even the owner ?k= cannot lift a bound login', (r.json.sessions || []).length);
    r = await asAjay('/api/bootstrap');
    check(r.json.pcStatusUrl === 'https://status.invalid/pc.json', 'a staff login is told where the PC status is', r.json.pcStatusUrl);
    check(r.status === 200 && r.json.counts && r.json.counts.total === 2 && r.json.principal === 'ajay' && !r.json.folders.length, '/api/bootstrap agrees (2 sessions, principal ajay, no folders)', r.json.counts);

    check(refused(await asAjay('/api/session/' + OTHER)), 'GET /api/session/<other> -> 403');
    check(refused(await asAjay('/api/session/' + STALE)), 'GET /api/session/<stale> -> 403');
    check((await asAjay('/api/session/' + AJAY_C)).status === 200, 'GET /api/session/<his Conductor> -> 200');
    check((await asAjay('/api/session/' + TOUCHED)).status === 200, 'GET /api/session/<touched> -> 200');
    check(refused(await asAjay('/api/send', { method: 'POST', body: { id: OTHER, text: 'must never be dispatched' } })), 'POST /api/send to another session -> 403');
    check(refused(await asAjay('/api/permission?id=' + OTHER)), 'GET /api/permission on another session -> 403');
    check(refused(await asAjay('/api/file?session=' + OTHER + '&path=x.txt')), 'GET /api/file on another session -> 403');
    check(refused(await asAjay('/api/chips?id=' + OTHER)), 'GET /api/chips on another session -> 403');
    check(refused(await asAjay('/api/attach', { method: 'POST', body: { id: OTHER, files: [] } })), 'POST /api/attach to another session -> 403');
    for (const p of ['/api/accounts', '/api/settings', '/api/goals', '/api/new', '/api/folders', '/api/search?q=x', '/api/principals', '/api/live-settings']) {
      check(refused(await asAjay(p)), `${p} is closed to him`);
    }

    const ev = [];
    await new Promise((resolve) => {
      const req = require('http').request({ host: '127.0.0.1', port: d.app, path: '/api/stream?client=pc-ajay&as=ashwar',
        headers: { 'Cf-Access-Jwt-Assertion': jwt(AJAY), Cookie: ajayCookie, Accept: 'text/event-stream' } }, res => {
          let buf = '';
          res.on('data', c => { buf += c; const m = buf.match(/event: *sessions\r?\ndata: *(.*)\n/); if (m) { ev.push(JSON.parse(m[1])); req.destroy(); resolve(); } });
          res.on('error', () => resolve());
        });
      req.on('error', () => resolve()); req.end();
      setTimeout(resolve, 15000);
    });
    const sIds = ev[0] ? ev[0].sessions.map(s => s.id) : null;
    check(!!sIds && sIds.length === 2 && sIds.includes(AJAY_C), "his live stream (asking as=ashwar) still gets only his 2", sIds);

    r = await asAshwar('/api/sessions?limit=300');
    const all = (r.json.sessions || []).map(s => s.id);
    check(r.status === 200 && all.length >= ids.length - 1 && all.includes(OTHER) && all.includes(STALE),
      "Ashwar's Access login still sees every session", all.length);
    check((await asAshwar('/api/session/' + OTHER)).status === 200, 'Ashwar opens any session');
    r = await d.req('/api/sessions?limit=300');
    check((r.json.sessions || []).length === all.length, 'the owner token sees the same as Ashwar', (r.json.sessions || []).length);
    // 21-Oct, his PC: "this phone needs pairing and doesnt work" - the app read the 403 of every owner-only call
    // (/api/accounts, /api/settings, /api/principals ...) as a lost pairing and reloaded. Only 401 / an uncoded 403 is.
    r = await asAjay('/api/settings');
    check(r.status === 403 && !!r.json.error, 'an owner-only call answers him with a CODED 403', r.json.error);
    check(/r\.status === 401 \|\| \(r\.status === 403 && !code\)/.test(H.src('mobile/public/app.js')),
      'the app shows the pairing screen only on 401 or an uncoded 403, never on a coded refusal');
    // Full cycle, then the PC restarts and a day passes: the sub-session still holds, with no new sign-in.
    await d.stop();
    const d2 = await H.boot(w, { NODE_OPTIONS: '--require ' + JSON.stringify(stub).slice(1, -1), RELAYMOTE_ACCESS_TEAM: TEAM, RELAYMOTE_ACCESS_AUD: AUD });
    try {
      const e = Date.now() + 90 * 86400e3 - 86400e3;   // issued 24 h ago
      const dayOld = `baton_ss=${e}.${crypto.createHmac('sha256', d2.token).update('ss|' + AJAY.toLowerCase() + '|' + e).digest('hex')}`;
      r = await d2.req('/api/sessions?limit=300', { token: null, headers: { 'Cf-Access-Jwt-Assertion': jwt(AJAY), Cookie: dayOld } });
      check(r.status === 200 && (r.json.sessions || []).length === 2, 'after a Relaymote restart and 24 h idle, his sub-session still lets him in (his 2 sessions)', r.status);
      r = await d2.req('/', { token: null, headers: { 'Cf-Access-Jwt-Assertion': jwt(AJAY), Cookie: dayOld, Accept: 'text/html' } });
      check(r.status === 200 && !/Sign in again/.test(r.text), 'and the page opens the app, not Sign in again', r.status);
      // 19-Dec (Ajay, C10): "if some work done then i should get notification of it" - his bell got a 403 here, so
      // every alert routed to him was DROPPED "no phone subscribed". His subscription is filed under HIM even when the
      // page sends no principal (or Ashwar's default), and his test push reaches only his phones.
      const ajaySub = { endpoint: 'https://push.invalid/ajay-c10', keys: { p256dh: crypto.createECDH('prime256v1').generateKeys('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
      r = await d2.req('/api/push/subscribe', { method: 'POST', token: null, body: Object.assign({}, ajaySub, { as: '' }),
        headers: { 'Cf-Access-Jwt-Assertion': jwt(AJAY), Cookie: dayOld } });
      check(r.status === 200 && r.json.ok === true, 'his signed-in browser can turn on notifications (not a 403)', { status: r.status, body: r.json });
      const stored = (JSON.parse(fs.readFileSync(path.join(w.home, 'mobile', 'push.json'), 'utf8')).subs || []).find(s => s.endpoint === ajaySub.endpoint);
      check(stored && stored.as === 'ajay', 'and it is filed under ajay, not as Ashwar\'s phone', stored && stored.as);
      r = await d2.req('/api/push/state', { method: 'POST', token: null, body: { ok: true, reason: 'test' }, headers: { 'Cf-Access-Jwt-Assertion': jwt(AJAY), Cookie: dayOld } });
      check(r.status === 200, 'his app can report its push state', r.status);
      check(/push\/test[\s\S]{0,400}only: \(sub\) => subPrincipal\(sub, defKey\) === mine/.test(H.src('mobile/index.js')),
        'his test notification is limited to his own phones');
    } finally { await d2.stop(); }
  } finally {
    try { await d.stop(); } catch {}
    w.cleanup();
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  }
  H.finish(w);
})().catch(e => { console.error(e); process.exit(1); });
