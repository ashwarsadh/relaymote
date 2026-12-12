// session-reconnect.js — which session is disconnected, and when another reattach may be tried (12-Dec).
'use strict';
const { stateFromQwinsta, allowed } = require('../lib/session-reconnect');
let bad = 0;
const ok = (c, m, g) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) { bad++; console.log('    ', JSON.stringify(g)); } };
const q = ` SESSIONNAME       USERNAME                 ID  STATE   TYPE        DEVICE
 services                                    0  Disc
                   administrator             1  Disc
>rdp-tcp#2         ashwar                    2  Disc    rdpwd
                   sanjay                    4  Disc
 rdp-tcp#1         c5                        5  Active  rdpwd
 console                                    27  Conn
 rdp-tcp                                 65537  Listen`;
ok(stateFromQwinsta(q, 2) === 'Disc', 'own session disconnected', stateFromQwinsta(q, 2));
ok(stateFromQwinsta(q, 5) === 'Active', 'another session active', stateFromQwinsta(q, 5));
ok(stateFromQwinsta(q, 27) === 'Conn', 'console', stateFromQwinsta(q, 27));
ok(stateFromQwinsta(q, 99) === null, 'unknown id', stateFromQwinsta(q, 99));
const now = 1e12;
ok(allowed([], now).ok, 'first try allowed');
ok(!allowed([now - 60000], now).ok, 'not twice within 5 min');
ok(allowed([now - 6 * 60000], now).ok, 'allowed after 5 min');
ok(!allowed([now - 50 * 60000, now - 30 * 60000, now - 10 * 60000], now).ok, 'at most 3 per hour');
process.exit(bad ? 1 : 0);
