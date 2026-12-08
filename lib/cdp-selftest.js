'use strict';
// cdp-selftest.js — after every Claude Desktop update, say which build and debugger variant/port Relaymote found (8-Dec-2026).
// Cheap tick: one local HTTP probe; the build version (a PowerShell call) is read only when the debugger is not answering or the
// remembered result is older than 6 h, plus whenever the Claude main process changed. Result: state/cdp-selftest.json + one log line per change.
const fs = require('fs'), path = require('path');
const { execFile } = require('child_process');
const cdpPort = require('./cdp-port');
const FILE = path.join(path.dirname(cdpPort.FILE), 'cdp-selftest.json');

function claudeBuild() {
  return new Promise(resolve => {
    if (process.platform !== 'win32') return resolve(null);
    const ps = "$p=Get-CimInstance Win32_Process -Filter \"Name='claude.exe'\" | ?{$_.CommandLine -and $_.CommandLine -notmatch '--type='} | select -First 1; if($p -and $p.ExecutablePath){ (Get-Item $p.ExecutablePath).VersionInfo.ProductVersion + '|' + $p.ProcessId }";
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { timeout: 12000, windowsHide: true }, (e, out) => {
      const [v, pid] = String(out || '').trim().split('|'); resolve(v ? { version: v, pid: Number(pid) } : null);
    });
  });
}
const read = () => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } };

async function run(log = () => {}, configured) {
  const prev = read();
  let port = cdpPort.portSync(configured);
  let up = !!(await cdpPort.probe(port));
  let how = 'remembered';
  if (!up) { const d = await cdpPort.discover({ configured }); up = !!d.port; port = d.port || port; how = d.via || 'none'; }
  const stale = !prev.at || Date.now() - Date.parse(prev.at) > 6 * 3600e3;
  let build = prev.build || null, pid = prev.pid || null;
  if (!up || stale || prev.port !== port) { const b = await claudeBuild(); if (b) { build = b.version; pid = b.pid; } }
  const cur = { at: new Date().toISOString(), build, pid, port: up ? port : null, variant: up ? cdpPort.variantOf(port) : null, ok: up, via: how };
  const changed = prev.build !== cur.build || prev.port !== cur.port || prev.ok !== cur.ok;
  try { fs.writeFileSync(FILE, JSON.stringify(cur)); } catch {}
  if (changed) log(`claude self-test: Claude ${build || 'unknown build'} -> debugger ${up ? cur.variant + ' on port ' + port + ' (' + how + ')' : 'NOT reachable (tried ' + cdpPort.KNOWN.join(', ') + ' and the Claude process)'}`);
  return cur;
}
module.exports = { run, read, FILE };
