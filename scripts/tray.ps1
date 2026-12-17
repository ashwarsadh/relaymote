# tray.ps1 - Relaymote's Windows tray icon. Keeps the daemon running and gives one-click access to the
# app, phone pairing and settings. Started by `relaymote tray` or the `relaymote autostart` logon task.
# -Watchdog: started by the 10-minute "Relaymote Watchdog" task. It exits at once when a tray is already
# running (single-instance lock) or when you stopped Relaymote yourself (state\stopped-by-user.json).
param([switch]$Watchdog)
$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$Root = Split-Path -Parent $PSScriptRoot
$Data = if ($env:RELAYMOTE_HOME) { $env:RELAYMOTE_HOME } else { Join-Path $env:USERPROFILE '.relaymote' }

# One tray per user.
$mutex = New-Object System.Threading.Mutex($false, 'Local\RelaymoteTray')
if (-not $mutex.WaitOne(0)) { exit 0 }

# "You stopped Relaymote" marker, shared with `relaymote stop` / `relaymote start` (lib/launch.js).
$State = if ($env:RELAYMOTE_STATE_DIR) { $env:RELAYMOTE_STATE_DIR } else { Join-Path $Data 'state' }
$StopMarker = Join-Path $State 'stopped-by-user.json'
function StoppedByUser { return (Test-Path $StopMarker) }
function MarkStopped { try { New-Item -ItemType Directory -Force $State | Out-Null; ('{"by":"tray","at":"' + (Get-Date).ToString('o') + '"}') | Set-Content -Path $StopMarker -Encoding ascii } catch {} }
function ClearStopped { Remove-Item -Path $StopMarker -Force -ErrorAction SilentlyContinue }
if ($Watchdog -and (StoppedByUser)) { exit 0 }
if (-not $Watchdog) { ClearStopped }   # an explicit start (sign-in, `relaymote tray`) means you want it running

function Settings {
  $s = @{ port = 8788; appPort = 8790 }
  try {
    $j = Get-Content (Join-Path $Data 'settings.json') -Raw | ConvertFrom-Json
    if ($j.port) { $s.port = [int]$j.port }
    if ($j.appPort) { $s.appPort = [int]$j.appPort }
    # 17-Dec: watchdogGraceSec was read from this table but never put in it, so the setting never took effect
    if ($j.watchdogGraceSec -ne $null) { $s.watchdogGraceSec = [double]$j.watchdogGraceSec }
    if ($j.watchdogMaxDownSec -ne $null) { $s.watchdogMaxDownSec = [double]$j.watchdogMaxDownSec }
  } catch {}
  return $s
}
function Token {
  try { return (Get-Content (Join-Path $Data 'mobile\secret.json') -Raw | ConvertFrom-Json).token } catch { return '' }
}
function Node {
  if ($env:RELAYMOTE_NODE -and (Test-Path $env:RELAYMOTE_NODE)) { return $env:RELAYMOTE_NODE }
  foreach ($c in @((Join-Path $Root 'node.exe'), (Join-Path $Root 'node\node.exe'), (Join-Path $Root 'runtime\node.exe'))) { if (Test-Path $c) { return $c } }
  $n = (Get-Command node -ErrorAction SilentlyContinue).Source
  if (-not $n) { $n = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
  return $n
}
function Health {
  $s = Settings
  try {
    $r = Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 "http://127.0.0.1:$($s.port)/api/health"
    if ($r.StatusCode -eq 200) { $j = $r.Content | ConvertFrom-Json; if ($j.app -eq 'relaymote') { $script:frozen = 0; $script:graceLogged = $false; return $j } }
  } catch {}
  return $null
}
# 17-Dec: "blocked, not dead" was judged per stall. On a PC out of RAM the daemon stalled, recovered for a moment, stalled again, and
# every probe failed for 20+ minutes (Ashwar: baton.scarvesmanufacturers.org not loading) while the grace kept restarting. The grace
# now also ends when the daemon has not answered ONE probe for watchdogMaxDownSec (default 120 s).
$script:lastOk = Get-Date
function Healthy { $ok = [bool](Health); if ($ok) { $script:lastOk = Get-Date }; return $ok }
function MaxDownSec { $g = 120; try { $v = (Settings).watchdogMaxDownSec; if ($v -ne $null) { $g = [double]$v } } catch {}; return $g }
# followClaude (Settings): Relaymote runs only while Claude Desktop does. The tray starts it when claude.exe
# appears; the daemon stops itself after Desktop exits (and after its account sync).
function FollowClaude { try { return ((Get-Content (Join-Path $Data 'settings.json') -Raw | ConvertFrom-Json).followClaude -eq $true) } catch { return $false } }
function ClaudeUp { return [bool](Get-Process -Name claude -ErrorAction SilentlyContinue) }
function Wanted { return (-not (FollowClaude)) -or (ClaudeUp) }
# 10-Nov: the daemon froze for 15 min with its process up and its port held; a start then failed on the port and
# nothing restarted it. A Relaymote node holding the port that has not answered two probes in a row (10 s each,
# 20 s apart), and is past its first 2 minutes, is frozen: it is ended and started again.
$script:frozen = 0
# 19-Nov: blocked is not dead. During a main-thread stall the daemon's loop-watch worker writes state\loop-stall.json
# {pid, stalledSince, at} every 5 s. A fresh note (worker alive, < 15 s old) from this holder, stalled for less than
# the grace (settings watchdogGraceSec, default 180), is left to finish: ending it on 16-Nov 03:24 IST cost two
# restarts and a 72 s boot stall. A silent worker, another pid or a longer stall is ended as before.
function StalledAlive($procId, $graceMs) {
  try { $j = Get-Content -Raw -ErrorAction Stop -LiteralPath (Join-Path $State 'loop-stall.json') | ConvertFrom-Json -ErrorAction Stop } catch { return $false }
  if (-not $j -or [int64]$j.pid -ne [int64]$procId -or -not $j.stalledSince) { return $false }
  $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if ($now - [double]$j.at -gt 15000) { return $false }
  if ($now - [double]$j.stalledSince -gt $graceMs) { return $false }
  return $true
}
function GraceMs { $g = 180; try { $v = (Settings).watchdogGraceSec; if ($v -ne $null) { $g = [double]$v } } catch {}; return $g * 1000 }
$script:graceLogged = $false
function FrozenHolder {
  $s = Settings
  $c = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort $s.port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  if (-not $c) { return $null }
  $p = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.OwningProcess)" -ErrorAction SilentlyContinue
  if (-not $p -or $p.Name -ne 'node.exe' -or $p.CommandLine -notmatch '(?i)relaymote|baton') { return $null }
  if (((Get-Date) - $p.CreationDate).TotalSeconds -lt 120) { return $null }
  return $p
}
function Log($m) { try { Add-Content -Path (Join-Path $State 'relaymote.log') -Value ('[' + (Get-Date).ToUniversalTime().ToString('o') + '] [tray] ' + $m) } catch {} }
function StartDaemon {
  if (Healthy) { return }
  if (StoppedByUser) { return }
  $held = FrozenHolder
  if ($held) {
    $script:frozen++
    if ($script:frozen -lt 2) { return }
    if ((StalledAlive $held.ProcessId (GraceMs)) -and (((Get-Date) - $script:lastOk).TotalSeconds -lt (MaxDownSec))) {
      if (-not $script:graceLogged) { Log ("no answer to two health probes from pid " + $held.ProcessId + ", but its loop-watch worker says it is blocked, not dead: waiting up to " + ((GraceMs) / 1000) + " s"); $script:graceLogged = $true }
      return
    }
    Log ("no answer to two health probes (10 s each) from pid " + $held.ProcessId + " (no answer for " + [int]((Get-Date) - $script:lastOk).TotalSeconds + " s): ending it and starting again")
    Stop-Process -Id $held.ProcessId -Force -ErrorAction SilentlyContinue
    $script:frozen = 0
    Start-Sleep -Seconds 2
  }
  # Through run-daemon.cmd, like every other start path: it rotates state\daemon-stdio.log at 10 MB,
  # writes a launch and an exit line, and keeps node's stderr - the only record of a hard crash.
  New-Item -ItemType Directory -Force $State | Out-Null
  $p = New-Object System.Diagnostics.ProcessStartInfo
  $p.FileName = Join-Path $env:SystemRoot 'System32\cmd.exe'
  $p.Arguments = '/d /c "' + (Join-Path $PSScriptRoot 'run-daemon.cmd') + '"'
  $p.EnvironmentVariables['RELAYMOTE_NODE'] = (Node)
  $p.WorkingDirectory = $env:USERPROFILE
  $p.UseShellExecute = $false
  $p.CreateNoWindow = $true
  [System.Diagnostics.Process]::Start($p) | Out-Null
}
function StopDaemon {
  $s = Settings
  try { Invoke-WebRequest -UseBasicParsing -Method Post -TimeoutSec 5 "http://127.0.0.1:$($s.port)/api/shutdown" | Out-Null } catch {}
}
function OpenApp([string]$hash) {
  $s = Settings
  $url = "http://127.0.0.1:$($s.appPort)/?k=" + [uri]::EscapeDataString((Token)) + $hash
  Start-Process $url
}

$icon = New-Object System.Windows.Forms.NotifyIcon
$png = Join-Path $Root 'assets\tray.png'
if (Test-Path $png) { $bmp = New-Object System.Drawing.Bitmap $png; $icon.Icon = [System.Drawing.Icon]::FromHandle($bmp.GetHicon()) }
else { $icon.Icon = [System.Drawing.SystemIcons]::Application }
$icon.Text = 'Relaymote'
$icon.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$status = $menu.Items.Add('Starting...'); $status.Enabled = $false
[void]$menu.Items.Add('-')
$menu.Items.Add('Open Relaymote', $null, { OpenApp '' }) | Out-Null
$menu.Items.Add('Pair a phone (QR code)', $null, { OpenApp '#pair' }) | Out-Null
$menu.Items.Add('Settings', $null, { OpenApp '#settings' }) | Out-Null
$fix = $menu.Items.Add('Connect Claude Desktop...', $null, { OpenApp '#desktop' }); $fix.Visible = $false
[void]$menu.Items.Add('-')
$menu.Items.Add('Restart Relaymote', $null, { ClearStopped; StopDaemon; Start-Sleep -Seconds 3; StartDaemon }) | Out-Null
$menu.Items.Add('Quit (stop Relaymote)', $null, {
  MarkStopped; StopDaemon; $icon.Visible = $false; $icon.Dispose(); [System.Windows.Forms.Application]::Exit()
}) | Out-Null
$icon.ContextMenuStrip = $menu
$icon.add_MouseDoubleClick({ OpenApp '' })
$icon.add_BalloonTipClicked({ OpenApp '#desktop' })
$script:warned = $false

if (Wanted) { StartDaemon }

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 20000
$timer.add_Tick({
  $h = Health
  if ($h) { $script:lastOk = Get-Date }
  if (-not $h -and (StoppedByUser)) { $status.Text = 'Relaymote is stopped (Restart Relaymote to start it)'; $icon.Text = 'Relaymote - stopped'; $fix.Visible = $false; return }
  if (-not $h -and -not (Wanted)) { $status.Text = 'Relaymote is asleep - it starts when Claude Desktop opens'; $icon.Text = 'Relaymote - waiting for Claude Desktop'; $fix.Visible = $false; return }
  if (-not $h) { $status.Text = 'Relaymote stopped - restarting'; $icon.Text = 'Relaymote - restarting'; $fix.Visible = $false; StartDaemon; return }
  if ($h.cdp -eq $false) {
    $status.Text = 'Claude Desktop not connected'; $icon.Text = 'Relaymote - Claude Desktop not connected'; $fix.Visible = $true
    if (-not $script:warned) {
      $icon.ShowBalloonTip(10000, 'Relaymote', "Claude Desktop's debugger is off, so Relaymote can read sessions but not send or resume. Click to set it up.", [System.Windows.Forms.ToolTipIcon]::Warning)
      $script:warned = $true
    }
  } else {
    $status.Text = 'Relaymote is running'; $icon.Text = 'Relaymote - running'; $fix.Visible = $false; $script:warned = $false
  }
})
$timer.Start()
# Start within seconds of Claude Desktop opening, not on the next 20-second health poll.
$script:wasUp = $false
$follow = New-Object System.Windows.Forms.Timer
$follow.Interval = 3000
$follow.add_Tick({
  if (-not (FollowClaude)) { return }
  $up = ClaudeUp
  if ($up -and -not $script:wasUp -and -not (StoppedByUser)) { StartDaemon; $status.Text = 'Relaymote is running'; $icon.Text = 'Relaymote - running' }
  $script:wasUp = $up
})
$follow.Start()
$status.Text = $(if (Wanted) { 'Relaymote is running' } else { 'Relaymote is asleep - it starts when Claude Desktop opens' })

[System.Windows.Forms.Application]::Run()
