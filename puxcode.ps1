# puxcode: FreeLLMAPI + OpenCode web 2.3.2 (Quota and Add folder plugins) + skills + MCP.
#
# First run: downloads and installs everything into .deps\, then opens OpenCode in the browser.
# Later runs: starts whatever is not running yet, then opens the browser.
#
#   .\puxcode               run (or double-click puxcode.cmd); also puts a PuxCode shortcut on the desktop
#   .\puxcode -Rebuild      reinstall dependencies and rebuild OpenCode
#   .\puxcode -Stop         stop OpenCode web and FreeLLMAPI
#   .\puxcode -InstallOnly  install and configure, start nothing
#   .\puxcode -NoBrowser    do not open the browser
#   .\puxcode -NoShortcut   do not create the desktop shortcut
#   .\puxcode -Headless     what the desktop shortcut runs: no windows, FreeLLMAPI logs to .deps\freellmapi.log

param(
  [switch]$Rebuild,
  [switch]$Stop,
  [switch]$NoBrowser,
  [switch]$InstallOnly,
  [switch]$NoShortcut,
  [switch]$Headless
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Deps = Join-Path $Root '.deps'

# Pinned versions, so everyone runs the same thing.
$Pins = @{
  FreeLLMAPIRepo = 'https://github.com/tashfeenahmed/freellmapi.git'
  FreeLLMAPIRef  = '7ad9097f'
  OpenCodeRepo   = 'https://github.com/sst/opencode.git'
  OpenCodeTag    = 'v2.3.2'
  SkillsRepo     = 'https://github.com/anthropics/skills.git'
  SkillsRef      = 'e4bb5d960d87126ff3b3a8af1a104b7db67560ba'
  Bun            = '1.4.4'
}

$FreeLLMAPI = Join-Path $Deps 'freellmapi'
$OpenCode = Join-Path $Deps 'opencode'
$Skills = Join-Path $Deps 'anthropic-skills'
$Patch = Join-Path $Root 'patches\opencode-v2.3.2.patch'
$ConfigHome = if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $env:USERPROFILE '.config' }
$Scripts = Join-Path $ConfigHome 'opencode\scripts'
$PasswordFile = Join-Path $Deps 'opencode-password.txt'
$Dashboard = 'http://localhost:5173'

function Write-Step($text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan }
function Write-Note($text) { Write-Host "    $text" -ForegroundColor DarkGray }

function Invoke-Native {
  param([string]$Description, [scriptblock]$Command)
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$Description failed (exit code $LASTEXITCODE)." }
}

function Test-Port([int]$Port) {
  return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

function Stop-PortOwner([int]$Port, [string]$Name) {
  $owners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
  foreach ($id in $owners) {
    Stop-Process -Id $id -Force -Confirm:$false -ErrorAction SilentlyContinue
    Write-Note "stopped $Name (PID $id)"
  }
}

function Get-Marker([string]$Path) { if (Test-Path $Path) { return (Get-Content -Raw $Path).Trim() } return '' }

function Write-Check([bool]$Done, [string]$Title) {
  if ($Done) { Write-Host "  [x] $Title" -ForegroundColor Green } else { Write-Host "  [ ] $Title" -ForegroundColor Yellow }
}

# The first-time setup checklist: what is done, what is left, and where to do it.
function Show-SetupGuide($Status) {
  $hasKeys = $Status.keys -gt 0
  Write-Host ""
  Write-Host "  Setup checklist" -ForegroundColor White
  Write-Check $true '1. Install FreeLLMAPI and OpenCode'

  Write-Check $Status.account '2. Create your FreeLLMAPI admin account'
  if (-not $Status.account) {
    Write-Host "         Open $Dashboard and choose a username and password."
  }

  $keysTitle = if ($hasKeys) { "3. Add free provider keys ($($Status.keys): $($Status.platforms -join ', '))" } else { '3. Add free provider keys' }
  Write-Check $hasKeys $keysTitle
  if (-not $hasKeys) {
    Write-Host "         In the dashboard, open the Keys page and paste a key from each provider."
    Write-Host "         Each one is free and takes about a minute:"
    Write-Host "           Google AI Studio  https://aistudio.google.com/apikey     strong models, large daily quota"
    Write-Host "           Groq              https://console.groq.com/keys          very fast"
    Write-Host "           Cerebras          https://cloud.cerebras.ai              fast, generous limits"
    Write-Host "           OpenRouter        https://openrouter.ai/settings/keys    many free models"
  }

  Write-Check $hasKeys '4. Load the new models into OpenCode'
  if (-not $hasKeys) {
    Write-Host "         After adding keys, run .\puxcode again. It picks up every new model."
    Write-Host ""
    Write-Host "  Until then OpenCode works, but only with a few slow no-key models." -ForegroundColor DarkGray
  }
}

function Show-OpenCodeTips {
  Write-Host ""
  Write-Host "  In OpenCode" -ForegroundColor White
  Write-Host "    Add folder    pill above the chat: start a session in any folder (or type /folder)"
  Write-Host "    Quota         pill above the chat: FreeLLMAPI's dashboard beside the chat (sign in once)"
  Write-Host "    /models       pick a model           /quota   open the Quota tab"
  Write-Host "    /free-quota   quota as text          Skills and MCP tools load on their own"
}

# A PuxCode shortcut on the desktop: launcher.vbs shows a loading screen, starts everything hidden,
# then opens OpenCode in its own window.
function New-DesktopShortcut {
  $desktop = [Environment]::GetFolderPath('Desktop')
  $link = Join-Path $desktop 'PuxCode.lnk'
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($link)
  $shortcut.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
  $shortcut.Arguments = "`"$(Join-Path $Root 'launcher.vbs')`""
  $shortcut.WorkingDirectory = $Root
  $shortcut.IconLocation = Join-Path $Root 'assets\puxcode.ico'
  $shortcut.Description = 'PuxCode: coding agent on free LLMs'
  $shortcut.Save()
  return $link
}

if ($Stop) {
  Stop-PortOwner 4096 'OpenCode web'
  Stop-PortOwner 5173 'FreeLLMAPI dashboard'
  Stop-PortOwner 3001 'FreeLLMAPI'
  exit 0
}

Write-Host "puxcode" -ForegroundColor Green

# ── 1. Required tools ────────────────────────────────────────────────────────
Write-Step 'Checking git, Node.js and bun'
foreach ($tool in 'git', 'node', 'npm') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    throw "'$tool' is missing. Install Git (https://git-scm.com) and Node.js 22 LTS (https://nodejs.org), then run puxcode again."
  }
}
$nodeMajor = [int]((node -v).TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 20 -or $nodeMajor -gt 24) { throw "Node.js 20 to 24 is required (this machine has $(node -v))." }
if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
  Write-Note "bun is missing, installing bun@$($Pins.Bun) with npm"
  Invoke-Native 'Installing bun' { npm install -g "bun@$($Pins.Bun)" }
}
Write-Note "node $(node -v) · bun $(bun --version) · $(git --version)"
New-Item -ItemType Directory -Force $Deps | Out-Null

# ── 2. FreeLLMAPI ────────────────────────────────────────────────────────────
Write-Step 'FreeLLMAPI'
if (-not (Test-Path (Join-Path $FreeLLMAPI '.git'))) {
  Invoke-Native 'Cloning FreeLLMAPI' { git clone --filter=blob:none $Pins.FreeLLMAPIRepo $FreeLLMAPI }
  Invoke-Native 'Checking out FreeLLMAPI' { git -C $FreeLLMAPI -c advice.detachedHead=false checkout $Pins.FreeLLMAPIRef }
}
if ($Rebuild -or -not (Test-Path (Join-Path $FreeLLMAPI 'node_modules'))) {
  Push-Location $FreeLLMAPI
  try {
    Invoke-Native 'npm install (FreeLLMAPI)' { npm install --no-audit --no-fund }
    Invoke-Native 'Building the FreeLLMAPI CLI' { npm run build -w cli }
  } finally { Pop-Location }
}
Write-Note 'installed'

# ── 3. OpenCode 2.3.2 + the puxcode patch ────────────────────────────────────
Write-Step "OpenCode $($Pins.OpenCodeTag)"
$patchHash = (Get-FileHash $Patch -Algorithm SHA256).Hash
$patchedMarker = Join-Path $OpenCode '.puxcode-patch'
$builtMarker = Join-Path $OpenCode '.puxcode-built'
if (-not (Test-Path (Join-Path $OpenCode '.git'))) {
  # Missing, or half deleted: clear stray files and clone into it (git clones into an empty
  # folder, so a folder Explorer or an editor still holds open does not get in the way).
  if (Test-Path $OpenCode) { Get-ChildItem -Force $OpenCode | Remove-Item -Recurse -Force }
  Invoke-Native 'Cloning OpenCode' { git -c advice.detachedHead=false clone --config core.autocrlf=false --depth 1 --branch $Pins.OpenCodeTag $Pins.OpenCodeRepo $OpenCode }
}
if ((Get-Marker $patchedMarker) -ne $patchHash) {
  # First run, or the puxcode repo brought a new patch: return OpenCode to v2.3.2 and patch again.
  # node_modules survives (OpenCode's .gitignore covers it), so nothing is downloaded twice.
  if (Test-Path $patchedMarker) { Write-Note 'the patch changed, applying it again' }
  Invoke-Native 'Resetting OpenCode' { git -C $OpenCode -c core.autocrlf=false reset --hard --quiet }
  Invoke-Native "Removing the old patch's files" { git -C $OpenCode clean -fdq -e .puxcode-built }
  Invoke-Native 'Applying the puxcode patch' { git -C $OpenCode -c core.autocrlf=false apply --whitespace=nowarn $Patch }
  Set-Content -Path $patchedMarker -Value $patchHash -Encoding ascii
}
if ($Rebuild -or (Get-Marker $builtMarker) -ne $patchHash) {
  Push-Location $OpenCode
  try {
    Invoke-Native 'bun install (OpenCode)' { bun install }
    Push-Location (Join-Path $OpenCode 'packages\app')
    try { Invoke-Native 'Building the OpenCode web app' { bun run build } } finally { Pop-Location }
  } finally { Pop-Location }
  Set-Content -Path $builtMarker -Value $patchHash -Encoding ascii
}
Write-Note 'installed'

# ── 4. Skills (Apache-2.0) ───────────────────────────────────────────────────
Write-Step 'Skills from github.com/anthropics/skills'
if (-not (Test-Path (Join-Path $Skills '.git'))) {
  Invoke-Native 'Cloning skills' { git clone --filter=blob:none $Pins.SkillsRepo $Skills }
}
Invoke-Native 'Checking out skills' { git -C $Skills -c advice.detachedHead=false checkout --quiet $Pins.SkillsRef }

# ── 5. OpenCode configuration: scripts, commands, MCP, skills, AGENTS.md ─────
Write-Step 'Configuring OpenCode'
Invoke-Native 'Installing the configuration' { node (Join-Path $Root 'tools\install-config.mjs') --freellmapi $FreeLLMAPI --skills $Skills }

if ($InstallOnly) {
  Write-Step 'Installed (-InstallOnly: nothing started)'
  exit 0
}

# ── 6. Start FreeLLMAPI and connect OpenCode to it ───────────────────────────
Write-Step 'Starting FreeLLMAPI'
if (Test-Port 3001) {
  Write-Note 'already running on port 3001'
} else {
  $dir = $FreeLLMAPI.Replace("'", "''")
  if ($Headless) {
    $log = (Join-Path $Deps 'freellmapi.log').Replace("'", "''")
    Start-Process powershell -WindowStyle Hidden -ArgumentList @('-NoProfile', '-Command', "Set-Location -LiteralPath '$dir'; npm run dev *> '$log'")
    Write-Note 'running in the background (log: .deps\freellmapi.log)'
  } else {
    Start-Process powershell -ArgumentList @('-NoExit', '-Command', "`$host.UI.RawUI.WindowTitle = 'FreeLLMAPI'; Set-Location -LiteralPath '$dir'; npm run dev")
    Write-Note 'running in the "FreeLLMAPI" window (keep it open)'
  }
}
Invoke-Native 'Connecting OpenCode to FreeLLMAPI' { node (Join-Path $Root 'tools\connect-freellmapi.mjs') --freellmapi $FreeLLMAPI --scripts $Scripts }

# ── 7. First-time setup guide ────────────────────────────────────────────────
$status = node (Join-Path $Root 'tools\setup-status.mjs') --freellmapi $FreeLLMAPI | ConvertFrom-Json
$setupDone = $status.account -and $status.keys -gt 0
Show-SetupGuide $status
Show-OpenCodeTips
if (-not $setupDone -and -not $NoBrowser) { Start-Process $Dashboard }

if (-not $NoShortcut -and -not $Headless) {
  Write-Step 'Desktop shortcut'
  Write-Note "$(New-DesktopShortcut)  (double-click it next time: loading screen, then OpenCode)"
}

# ── 8. OpenCode web ──────────────────────────────────────────────────────────
Write-Step 'OpenCode web (port 4096)'
if (-not (Test-Path $PasswordFile)) {
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $generated = [Convert]::ToBase64String($bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=')
  Set-Content -Path $PasswordFile -Value $generated -Encoding ascii
}
$password = Get-Marker $PasswordFile
$token = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("opencode:$password"))
$url = "http://127.0.0.1:4096/?auth_token=$([Uri]::EscapeDataString($token))"

Write-Host ""
Write-Host "  OpenCode     http://127.0.0.1:4096" -ForegroundColor Green
Write-Host "  Password     $PasswordFile" -ForegroundColor DarkGray
Write-Host "  FreeLLMAPI   $Dashboard" -ForegroundColor DarkGray
Write-Host ""

# The shortcut's launcher opens its own app window, so a headless run never opens the browser itself.
$openBrowser = -not $NoBrowser -and -not $Headless
# OpenCode 2 imported auth.json once; give its credential store the key FreeLLMAPI uses now.
$syncArgs = @("`"$(Join-Path $Root 'tools\sync-opencode-credential.mjs')`"", '--password-file', "`"$PasswordFile`"")

if (Test-Port 4096) {
  Write-Note 'OpenCode web is already running'
  Invoke-Native 'Syncing the FreeLLMAPI key into OpenCode' { node (Join-Path $Root 'tools\sync-opencode-credential.mjs') --password-file $PasswordFile }
  if ($openBrowser) { Start-Process $url }
  exit 0
}

# Waits for the server below, then fixes a stale key; runs on its own so the server can stay in the foreground.
Start-Process -FilePath node -ArgumentList $syncArgs -WindowStyle Hidden `
  -RedirectStandardOutput (Join-Path $Deps 'credential-sync.log') -RedirectStandardError (Join-Path $Deps 'credential-sync.err.log')

if ($openBrowser) {
  # Open the browser, already signed in, once the server is up.
  $wait = "for (`$i = 0; `$i -lt 180; `$i++) { if (Get-NetTCPConnection -LocalPort 4096 -State Listen -ErrorAction SilentlyContinue) { Start-Process '$url'; break }; Start-Sleep 1 }"
  Start-Process powershell -WindowStyle Hidden -ArgumentList @('-NoProfile', '-Command', $wait)
}

Write-Note 'keep this window open; close it (or press Ctrl+C) to stop OpenCode web'
$env:OPENCODE_PASSWORD = $password
Set-Location $OpenCode
bun run --cwd packages/cli src/index.ts serve --hostname 127.0.0.1 --port 4096
