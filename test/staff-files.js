// staff-files.js — 31-Dec: a staff (scoped Access) login attaches only files it uploaded; the owner is unchanged.
// Real server.js in a temp world with stubbed Access keys, as principal-login.js does. Harmless files only.
'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), crypto = require('crypto');
const H = require('./mobile-harness');
const { check } = H;
const TEAM = 'team-test.cloudflareaccess.com', AUD = 'aud-test-staff';
const STAFF = { ajay: 'ajay@example.com', sagar: 'sagar@example.com' };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sfiles-'));
  const boardDir = path.join(tmp, 'board'), stub = path.join(tmp, 'stub.js');
  fs.mkdirSync(boardDir, { recursive: true });
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = Object.assign(publicKey.export({ format: 'jwk' }), { kid: 'k1', alg: 'RS256', use: 'sig' });
  fs.writeFileSync(stub, `const https = require('https'), { EventEmitter } = require('events');
const body = ${JSON.stringify(JSON.stringify({ keys: [jwk] }))};
https.get = function (url, opts, cb) {
  if (typeof opts === 'function') cb = opts;
  const req = new EventEmitter(); req.destroy = () => {}; req.end = () => {};
  setImmediate(() => { const res = new EventEmitter(); res.statusCode = 200; cb && cb(res); res.emit('data', body); res.emit('end'); });
  return req;
};`);
  const b64u = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const jwt = (email) => {
    const now = Math.floor(Date.now() / 1000);
    const h = b64u({ alg: 'RS256', kid: 'k1', typ: 'JWT' });
    const p = b64u({ email, sub: 'sub-' + email, iss: 'https://' + TEAM, aud: [AUD], iat: now, nbf: now, exp: now + 3600 });
    return `${h}.${p}.${crypto.sign('RSA-SHA256', Buffer.from(h + '.' + p), privateKey).toString('base64url')}`;
  };

  const w = H.world('sfiles', { settings: { board: { dir: boardDir }, pcStatusUrl: 'https://status.invalid/pc.json' } });
  const ids = w.sessions().map(s => s.sessionId || s.id).filter(Boolean);
  const [AJAY_C, SAGAR_C] = ids;
  fs.writeFileSync(path.join(boardDir, 'principals.json'), JSON.stringify({ default: 'ashwar', principals: {
    ashwar: { name: 'Ashwar', sees: 'all', admin: true },
    ajay: { name: 'Ajay', conductor: AJAY_C, sees: 'own', enabled: true, logins: [STAFF.ajay] },
    sagar: { name: 'Sagar', conductor: SAGAR_C, sees: 'own', enabled: true, logins: [STAFF.sagar] } } }));

  const d = await H.boot(w, { NODE_OPTIONS: '--require ' + JSON.stringify(stub).slice(1, -1), RELAYMOTE_ACCESS_TEAM: TEAM, RELAYMOTE_ACCESS_AUD: AUD });
  try {
    const outside = path.join(tmp, 'harmless.txt');
    fs.writeFileSync(outside, 'harmless');
    const upload = (headers) => new Promise((resolve) => {
      const data = Buffer.from('a photo');
      const r = http.request({ host: '127.0.0.1', port: d.app, path: '/api/upload', method: 'POST',
        headers: { ...headers, 'X-Filename': 'photo.jpg', 'Content-Length': data.length } }, (res) => {
        let s = ''; res.on('data', c => s += c); res.on('end', () => { let j = {}; try { j = JSON.parse(s); } catch {} resolve({ status: res.statusCode, json: j }); });
      });
      r.end(data);
    });
    const owner = { Authorization: 'Bearer ' + d.token };
    const own = await upload(owner);
    check(own.status === 200 && path.dirname(own.json.path) === path.join(w.home, 'uploads'), 'owner upload lands where it always did', own.json);

    for (const [who, sid] of [['ajay', AJAY_C], ['sagar', SAGAR_C]]) {
      // signed in: the Access token plus Baton's own sub-session cookie
      const exp = Date.now() + 90 * 86400e3;
      const sig = crypto.createHmac('sha256', d.token).update('ss|' + STAFF[who] + '|' + exp).digest('hex');
      const headers = { 'Cf-Access-Jwt-Assertion': jwt(STAFF[who]), Cookie: `baton_ss=${exp}.${sig}` };
      const as = (p, body) => d.req(p, { method: 'POST', body, token: null, headers });
      const up = await upload(headers);
      check(up.status === 200 && path.dirname(up.json.path) === path.join(w.home, 'uploads', 'by', who), `${who}: phone upload lands in ${who}'s own folder`, up.json);
      const no = (r) => r.status === 403 && r.json.error === 'FILE_NOT_ALLOWED';
      const link = path.join(path.dirname(up.json.path), 'link');
      fs.symlinkSync(tmp, link, 'junction');
      const BAD = { 'a file outside uploads': outside, 'the owner\'s upload': own.json.path,
        'a ".." path': path.dirname(up.json.path) + path.sep + '..' + path.sep + '..' + path.sep + path.basename(own.json.path),
        'a link out of the folder': path.join(link, 'harmless.txt'), 'a UNC path': '\\\\localhost\\c$\\Windows\\win.ini',
        'a relative path': 'harmless.txt', 'a newline smuggled line': up.json.path + '\n@' + outside };
      for (const [what, f] of Object.entries(BAD)) {
        const a = await as('/api/attach', { id: sid, files: [f] }), s = await as('/api/send', { id: sid, text: 'x', attachments: [f] });
        check(no(a) && no(s), `${who}: ${what} is refused by attach and send`, [a.status, s.status]);
      }
      check(no(await as('/api/attach', { id: sid, files: outside })), `${who}: a bare string instead of a list is refused`);
      for (const text of ['look @' + outside, '@"' + outside + '"', 'see @../../secret', '@~/x']) {
        check(no(await as('/api/send', { id: sid, text })), `${who}: typed mention ${text.slice(0, 8)}… is refused`);
      }
      let r = await as('/api/send', { id: sid, text: 'mail me at x@example.com, @sagar ok', attachments: [up.json.path] });
      check(r.status === 202, `${who}: their own photo sends, ordinary @ text too`, r.json);
      r = await as('/api/attach', { id: sid, files: [up.json.path] });
      check(r.status !== 403, `${who}: attach of their own upload is let through`, [r.status, r.json.error]);
      fs.rmdirSync(link);
    }
    for (const body of [{ id: AJAY_C, files: [outside] }]) {
      const r = await d.req('/api/attach', { method: 'POST', body });
      check(r.status !== 403, 'owner: attach from anywhere as before', [r.status, r.json.error]);
    }
    const r = await d.req('/api/send', { method: 'POST', body: { id: AJAY_C, text: 'see @' + outside, attachments: [outside] } });
    check(r.status === 202, 'owner: send with any path as before', r.json);
  } finally { await d.stop(); }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
  if (H.failures()) console.log(d.output().slice(-3000));
  H.finish(w);
})().catch(e => { console.error('THREW', e); process.exit(1); });
