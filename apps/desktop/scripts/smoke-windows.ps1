<#
.SYNOPSIS
  End-to-end smoke test of the AetherOS NSIS installer on a real Windows desktop session.

.DESCRIPTION
  Silent per-user install -> file/shortcut/registry checks -> launch -> live core health and web
  UI -> visible main window + screenshot -> single-instance -> Ctrl+Shift+Space quick bar (and
  launch-at-login toggle through it) -> close-to-tray -> window bounds persistence across restart
  -> clean `--quit` shutdown (core port released) -> silent uninstall -> cleanup.

  Writes evidence (summary.md, results.json, screenshots, health JSON, app logs) to -OutDir.
  Exit code is non-zero if any required check fails. Soft checks (synthetic hotkey/focus input,
  which some CI desktops refuse, and the native PTY round-trip) are reported as warnings and only
  fail the run with -StrictSoft.

.EXAMPLE
  pwsh apps/desktop/scripts/smoke-windows.ps1 -Installer .\AetherOS-Setup-0.1.0-x64.exe -OutDir smoke
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string] $Installer,
  [string] $OutDir = 'smoke-results',
  [switch] $StrictSoft,
  [switch] $KeepInstalled
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

$OutDir = (New-Item -ItemType Directory -Force -Path $OutDir).FullName
$Installer = (Resolve-Path $Installer).Path
$InstallDir = Join-Path $env:LOCALAPPDATA 'Programs\AetherOS'
$Exe = Join-Path $InstallDir 'AetherOS.exe'
$Uninstaller = Join-Path $InstallDir 'Uninstall AetherOS.exe'
$UserData = Join-Path $env:APPDATA 'AetherOS'
$RuntimeFile = Join-Path $UserData 'runtime.json'
$StartMenuLink = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\AetherOS.lnk'
$DesktopLink = Join-Path ([Environment]::GetFolderPath('Desktop')) 'AetherOS.lnk'
$RunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'

$results = [System.Collections.Generic.List[object]]::new()
function Add-Result([string] $Name, [bool] $Ok, [string] $Detail = '', [switch] $Soft) {
  $results.Add([pscustomobject]@{ name = $Name; ok = $Ok; detail = $Detail; soft = [bool]$Soft })
  $mark = if ($Ok) { 'PASS' } elseif ($Soft -and -not $StrictSoft) { 'WARN' } else { 'FAIL' }
  Write-Host "[$mark] $Name $(if ($Detail) { "- $Detail" })"
}

Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class AetherWin32 {
  public struct RECT { public int Left, Top, Right, Bottom; }
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lParam);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  public static List<IntPtr> Find(string title, uint pid) {
    var found = new List<IntPtr>();
    EnumWindows((h, l) => {
      var sb = new StringBuilder(256);
      GetWindowText(h, sb, sb.Capacity);
      uint owner; GetWindowThreadProcessId(h, out owner);
      if (sb.ToString() == title && (pid == 0 || owner == pid)) found.Add(h);
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static void Keys(byte[] vks) {
    foreach (var vk in vks) { keybd_event(vk, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(30); }
    Array.Reverse(vks);
    foreach (var vk in vks) { keybd_event(vk, 0, 2, UIntPtr.Zero); System.Threading.Thread.Sleep(30); }
  }
}
'@
[void][AetherWin32]::SetProcessDPIAware()

function Save-Screenshot([string] $Name) {
  try {
    $bounds = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($bounds.Left, $bounds.Top, 0, 0, $bmp.Size)
    $path = Join-Path $OutDir "$Name.png"
    $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
    Write-Host "screenshot: $path"
  } catch {
    Write-Warning "screenshot $Name failed: $_"
  }
}

function Wait-Until([scriptblock] $Condition, [int] $TimeoutSec = 30, [int] $IntervalMs = 250) {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    try { if (& $Condition) { return $true } } catch { }
    Start-Sleep -Milliseconds $IntervalMs
  }
  return $false
}

function Get-MainProcess {
  Get-Process -Name 'AetherOS' -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -eq $Exe } |
    Sort-Object StartTime | Select-Object -First 1
}

function Get-AppWindow([string] $Title, [int] $ProcessId) {
  $handles = [AetherWin32]::Find($Title, [uint32]$ProcessId)
  foreach ($h in $handles) { if ([AetherWin32]::IsWindowVisible($h)) { return $h } }
  return [IntPtr]::Zero
}

function Get-Rect([IntPtr] $Handle) {
  $r = New-Object AetherWin32+RECT
  [void][AetherWin32]::GetWindowRect($Handle, [ref]$r)
  return [pscustomobject]@{ x = $r.Left; y = $r.Top; width = $r.Right - $r.Left; height = $r.Bottom - $r.Top }
}

function Read-Runtime { Get-Content -Raw $RuntimeFile | ConvertFrom-Json }

function Start-App {
  Remove-Item -Force -ErrorAction SilentlyContinue $RuntimeFile
  $p = Start-Process -FilePath $Exe -PassThru
  $ready = Wait-Until { Test-Path $RuntimeFile } 90
  if (-not $ready) { throw 'runtime.json was not written within 90s (core did not become healthy)' }
  return $p
}

function Stop-App([string] $Label) {
  $main = Get-MainProcess
  if (-not $main) { return $true }
  $port = $null
  if (Test-Path $RuntimeFile) { $port = (Read-Runtime).port }
  Start-Process -FilePath $Exe -ArgumentList '--quit' -Wait | Out-Null
  $exited = Wait-Until { -not (Get-MainProcess) } 30
  $portFreed = $true
  if ($port) {
    $portFreed = Wait-Until { -not (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) } 20
  }
  Add-Result "$Label`: --quit exits app and releases core port" ($exited -and $portFreed) "exited=$exited portFreed=$portFreed runtimeRemoved=$(-not (Test-Path $RuntimeFile))"
  if (-not $exited) { Get-Process -Name 'AetherOS' -ErrorAction SilentlyContinue | Stop-Process -Force }
  return $exited
}

function Copy-AppLogs {
  $logs = Join-Path $UserData 'logs'
  if (Test-Path $logs) { Copy-Item -Recurse -Force $logs (Join-Path $OutDir 'app-logs') }
  foreach ($f in 'settings.json', 'window-state.json') {
    $src = Join-Path $UserData $f
    if (Test-Path $src) { Copy-Item -Force $src (Join-Path $OutDir $f) }
  }
}

try {
  # ---- install ---------------------------------------------------------------------------------
  Write-Host "installer: $Installer ($([math]::Round((Get-Item $Installer).Length / 1MB, 1)) MB)"
  if (Test-Path $UserData) { Remove-Item -Recurse -Force $UserData }
  $install = Start-Process -FilePath $Installer -ArgumentList '/S' -PassThru -Wait
  Add-Result 'silent install exit code 0' ($install.ExitCode -eq 0) "exit=$($install.ExitCode)"
  $installed = Wait-Until { Test-Path $Exe } 60
  Add-Result 'per-user install location' $installed $InstallDir
  if (-not $installed) { throw "AetherOS.exe not found at $Exe" }

  foreach ($rel in 'resources\app.asar', 'resources\core\main.mjs', 'resources\web\index.html') {
    Add-Result "installed $rel" (Test-Path (Join-Path $InstallDir $rel))
  }
  $pty = Join-Path $InstallDir 'resources\core\node_modules\node-pty\prebuilds\win32-x64\conpty.node'
  Add-Result 'node-pty ConPTY prebuild shipped (informational)' $true "present=$(Test-Path $pty)"
  Add-Result 'Start Menu shortcut' (Test-Path $StartMenuLink) $StartMenuLink
  Add-Result 'Desktop shortcut' (Test-Path $DesktopLink) $DesktopLink
  $uninstallKey = Get-ChildItem 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall' |
    Where-Object { (Get-ItemProperty $_.PSPath).DisplayName -like 'AetherOS*' } | Select-Object -First 1
  Add-Result 'Apps & Features (uninstall) registration' ($null -ne $uninstallKey) "$(if ($uninstallKey) { (Get-ItemProperty $uninstallKey.PSPath).DisplayName })"
  $sig = Get-AuthenticodeSignature $Exe
  Add-Result 'executable signature status recorded (unsigned build expected)' $true "$($sig.Status)"

  # ---- launch + live core ----------------------------------------------------------------------
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $proc = Start-App
  $runtime = Read-Runtime
  Add-Result 'app launched and core became healthy' $true "url=$($runtime.url) in $([math]::Round($sw.Elapsed.TotalSeconds, 1))s"
  Copy-Item $RuntimeFile (Join-Path $OutDir 'runtime.json')

  $health = Invoke-RestMethod -Uri "$($runtime.url)/api/v1/health" -TimeoutSec 10
  $health | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $OutDir 'health.json')
  $healthOk = $health.status -eq 'ok' -and $health.name -eq 'aetheros-core' -and $health.platform -eq 'win32'
  Add-Result 'GET /api/v1/health from installed core' $healthOk "version=$($health.version) node=$($health.nodeVersion) arch=$($health.arch)"
  Add-Result 'core reports capabilities' ($null -ne $health.capabilities) "capabilities=[$(@($health.capabilities) -join ', ')]"
  Add-Result 'core runs on Electron Node >= 22' ([version]($health.nodeVersion) -ge [version]'22.0.0') $health.nodeVersion

  foreach ($probe in '/api/v1/runtime/config', '/api/v1/runtime') {
    try {
      $resp = Invoke-WebRequest -Uri "$($runtime.url)$probe" -TimeoutSec 5 -SkipHttpErrorCheck
      if ($resp.StatusCode -eq 200) {
        $resp.Content | Set-Content (Join-Path $OutDir ("probe" + ($probe -replace '[/]', '_') + '.json'))
        Add-Result "optional probe $probe" $true 'HTTP 200 (saved)'
      }
    } catch { }
  }

  # Native PTY round-trip through the installed core (node-pty + ConPTY shipped in resources).
  try {
    $cfg = Invoke-RestMethod -Uri "$($runtime.url)/api/v1/runtime/config" -TimeoutSec 10
    if ($cfg.terminalAvailable) {
      $session = Invoke-RestMethod -Method Post -Uri "$($runtime.url)/api/v1/runtime/terminal" -Headers @{ Origin = $runtime.url } -ContentType 'application/json' -Body '{}' -TimeoutSec 10
      $ws = [System.Net.WebSockets.ClientWebSocket]::new()
      $ws.Options.SetRequestHeader('Origin', $runtime.url)
      $wsUri = [Uri]("$($runtime.url -replace '^http', 'ws')/ws/terminal/$($session.id)")
      $ws.ConnectAsync($wsUri, [Threading.CancellationToken]::None).Wait(10000) | Out-Null
      $cmd = @{ type = 'input'; data = "Write-Output ('AETHER' + '_PTY_OK')`r" } | ConvertTo-Json -Compress
      $bytes = [Text.Encoding]::UTF8.GetBytes($cmd)
      $ws.SendAsync([ArraySegment[byte]]::new($bytes), 'Text', $true, [Threading.CancellationToken]::None).Wait(5000) | Out-Null
      $buffer = [byte[]]::new(65536); $text = ''
      $deadline = (Get-Date).AddSeconds(20)
      while ((Get-Date) -lt $deadline -and $text -notmatch 'AETHER_PTY_OK' -and $ws.State -eq 'Open') {
        $task = $ws.ReceiveAsync([ArraySegment[byte]]::new($buffer), [Threading.CancellationToken]::None)
        if ($task.Wait(5000)) { $text += [Text.Encoding]::UTF8.GetString($buffer, 0, $task.Result.Count) }
      }
      $text | Set-Content (Join-Path $OutDir 'pty-transcript.txt')
      Add-Result 'native terminal (ConPTY) round-trip via installed core' ($text -match 'AETHER_PTY_OK') "session=$($session.id)" -Soft
      try { $ws.Abort() } catch { }
      try { Invoke-RestMethod -Method Delete -Uri "$($runtime.url)/api/v1/runtime/terminal/$($session.id)" -Headers @{ Origin = $runtime.url } -TimeoutSec 5 | Out-Null } catch { }
    } else {
      Add-Result 'native terminal (ConPTY) round-trip via installed core' $false "terminalAvailable=false: $($cfg.terminalReason)" -Soft
    }
  } catch {
    Add-Result 'native terminal (ConPTY) round-trip via installed core' $false "$_" -Soft
  }

  $page = Invoke-WebRequest -Uri "$($runtime.url)/" -TimeoutSec 10
  Add-Result 'web UI served by bundled core' ($page.StatusCode -eq 200 -and $page.Content -match 'id="root"')
  $bind = Get-NetTCPConnection -State Listen -LocalPort $runtime.port -ErrorAction SilentlyContinue
  $loopbackOnly = $bind -and -not ($bind | Where-Object { $_.LocalAddress -notin '127.0.0.1', '::1' })
  Add-Result 'core listens on loopback only' ([bool]$loopbackOnly) "$(@($bind | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort)" }) -join ', ')"

  # ---- main window -----------------------------------------------------------------------------
  $main = Get-MainProcess
  $hwnd = [IntPtr]::Zero
  $visible = Wait-Until { $script:hwnd = Get-AppWindow 'AetherOS' $main.Id; $script:hwnd -ne [IntPtr]::Zero } 30
  Add-Result 'main window visible' $visible "rect=$(if ($visible) { Get-Rect $hwnd | ConvertTo-Json -Compress })" -Soft
  Start-Sleep -Seconds 2
  Save-Screenshot '01-main-window'

  # ---- single instance -------------------------------------------------------------------------
  $second = Start-Process -FilePath $Exe -PassThru
  $secondExited = $second.WaitForExit(20000)
  $stillOne = (Get-MainProcess).Id -eq $main.Id
  Add-Result 'second launch exits and focuses the running instance' ($secondExited -and $stillOne) "secondExit=$(if ($secondExited) { $second.ExitCode })"

  # ---- quick command bar via global hotkey -----------------------------------------------------
  $VK_CONTROL = 0x11; $VK_SHIFT = 0x10; $VK_SPACE = 0x20; $VK_RETURN = 0x0D; $VK_ESCAPE = 0x1B
  [AetherWin32]::Keys([byte[]]@($VK_CONTROL, $VK_SHIFT, $VK_SPACE))
  $quick = [IntPtr]::Zero
  $quickShown = Wait-Until { $script:quick = Get-AppWindow 'AetherOS Quick Command' $main.Id; $script:quick -ne [IntPtr]::Zero } 10
  Add-Result 'Ctrl+Shift+Space shows quick command bar' $quickShown -Soft
  if ($quickShown) {
    Start-Sleep -Milliseconds 600
    Save-Screenshot '02-quick-command'
    foreach ($ch in 'launch'.ToUpper().ToCharArray()) { [AetherWin32]::Keys([byte[]]@([byte][char]$ch)) }
    Start-Sleep -Milliseconds 400
    Save-Screenshot '03-quick-filtered'
    [AetherWin32]::Keys([byte[]]@($VK_RETURN))
    $hasRun = Wait-Until {
      (Get-ItemProperty $RunKey -ErrorAction SilentlyContinue).PSObject.Properties |
        Where-Object { "$($_.Value)" -like "*AetherOS.exe*--hidden*" }
    } 10
    Add-Result 'quick bar toggles launch-at-login on (HKCU Run entry)' ([bool]$hasRun) -Soft
    [AetherWin32]::Keys([byte[]]@($VK_RETURN))
    $removed = Wait-Until {
      -not ((Get-ItemProperty $RunKey -ErrorAction SilentlyContinue).PSObject.Properties |
        Where-Object { "$($_.Value)" -like "*AetherOS.exe*" })
    } 10
    Add-Result 'quick bar toggles launch-at-login off again' ([bool]$removed) -Soft
    [AetherWin32]::Keys([byte[]]@($VK_ESCAPE))
    $quickHidden = Wait-Until { -not [AetherWin32]::IsWindowVisible($quick) } 5
    Add-Result 'Esc hides quick command bar' $quickHidden -Soft
  }

  # ---- close to tray ---------------------------------------------------------------------------
  if ($visible) {
    $WM_CLOSE = 0x0010
    [void][AetherWin32]::PostMessage($hwnd, $WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)
    $hidden = Wait-Until { -not [AetherWin32]::IsWindowVisible($hwnd) } 10
    $alive = $null -ne (Get-MainProcess)
    $stillHealthy = $false
    try { $stillHealthy = (Invoke-RestMethod "$($runtime.url)/api/v1/health" -TimeoutSec 5).status -eq 'ok' } catch { }
    Add-Result 'closing the window keeps AetherOS running in the tray' ($hidden -and $alive -and $stillHealthy) "hidden=$hidden alive=$alive healthy=$stillHealthy"
    Save-Screenshot '04-closed-to-tray'

    # Re-open via second launch (same path as the tray/shortcut "focus existing" flow).
    Start-Process -FilePath $Exe -Wait | Out-Null
    $reshown = Wait-Until { [AetherWin32]::IsWindowVisible($hwnd) } 10
    Add-Result 'relaunch restores the hidden window' $reshown -Soft
  }

  # ---- window bounds persistence ---------------------------------------------------------------
  $expected = $null
  if ($visible) {
    $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    $w = [math]::Min(1000, $wa.Width - 40); $h = [math]::Min(680, $wa.Height - 40)
    if ($w -ge 960 -and $h -ge 600) {
      [void][AetherWin32]::SetWindowPos($hwnd, [IntPtr]::Zero, $wa.X + 24, $wa.Y + 16, $w, $h, 0x0004)
      Start-Sleep -Seconds 1
      $expected = Get-Rect $hwnd
    } else {
      Add-Result 'window bounds persistence' $true "skipped: work area $($wa.Width)x$($wa.Height) too small"
    }
  }
  [void](Stop-App 'first run')
  Copy-AppLogs

  if ($expected) {
    [void](Start-App)
    $main = Get-MainProcess
    $hwnd2 = [IntPtr]::Zero
    $ok = Wait-Until { $script:hwnd2 = Get-AppWindow 'AetherOS' $main.Id; $script:hwnd2 -ne [IntPtr]::Zero } 30
    $actual = if ($ok) { Get-Rect $hwnd2 } else { $null }
    $match = $ok -and [math]::Abs($actual.x - $expected.x) -le 8 -and [math]::Abs($actual.y - $expected.y) -le 8 -and
      [math]::Abs($actual.width - $expected.width) -le 8 -and [math]::Abs($actual.height - $expected.height) -le 8
    Add-Result 'window position/size restored after restart' $match "expected=$($expected | ConvertTo-Json -Compress) actual=$($actual | ConvertTo-Json -Compress)" -Soft
    Save-Screenshot '05-restored-bounds'
    [void](Stop-App 'second run')
  }
} catch {
  Add-Result 'smoke test aborted' $false "$_"
  Save-Screenshot '99-failure'
} finally {
  Copy-AppLogs
  Get-Process -Name 'AetherOS' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

  # ---- uninstall -------------------------------------------------------------------------------
  if (-not $KeepInstalled -and (Test-Path $Uninstaller)) {
    Start-Process -FilePath $Uninstaller -ArgumentList '/S' -Wait | Out-Null
    # The NSIS uninstaller re-launches itself from %TEMP%, so wait for the files to disappear.
    $gone = Wait-Until { -not (Test-Path $Exe) } 90
    Add-Result 'silent uninstall removes the app' $gone
    Add-Result 'uninstall removes shortcuts' (-not (Test-Path $StartMenuLink) -and -not (Test-Path $DesktopLink))
    $leftRun = (Get-ItemProperty $RunKey -ErrorAction SilentlyContinue).PSObject.Properties |
      Where-Object { "$($_.Value)" -like '*AetherOS.exe*' }
    Add-Result 'no launch-at-login entry left behind' (-not $leftRun)
    Add-Result 'user data kept on uninstall (by design)' (Test-Path $UserData) $UserData
    if (Test-Path $UserData) { Remove-Item -Recurse -Force $UserData -ErrorAction SilentlyContinue }
  }

  $results | ConvertTo-Json -Depth 4 | Set-Content (Join-Path $OutDir 'results.json')
  $failed = @($results | Where-Object { -not $_.ok -and (-not $_.soft -or $StrictSoft) })
  $warned = @($results | Where-Object { -not $_.ok -and $_.soft -and -not $StrictSoft })
  $lines = @('## Windows installer smoke test', '', '| Check | Result | Detail |', '| --- | --- | --- |')
  foreach ($r in $results) {
    $status = if ($r.ok) { 'pass' } elseif ($r.soft -and -not $StrictSoft) { 'warn' } else { 'FAIL' }
    $lines += "| $($r.name) | $status | $(($r.detail -replace '\|', '/') -replace "`r?`n", ' ') |"
  }
  $lines += ''
  $lines += "Passed $(@($results | Where-Object ok).Count)/$($results.Count); failed $($failed.Count); soft warnings $($warned.Count)."
  $lines | Set-Content (Join-Path $OutDir 'summary.md')
  if ($env:GITHUB_STEP_SUMMARY) { $lines | Add-Content $env:GITHUB_STEP_SUMMARY }
  if ($failed.Count -gt 0) {
    Write-Host "::error::$($failed.Count) smoke check(s) failed: $(($failed | ForEach-Object name) -join '; ')"
    exit 1
  }
}
