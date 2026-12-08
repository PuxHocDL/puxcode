# puxcode: FreeLLMAPI + the PuxCode desktop app (OpenCode 2.3.2 with the FreeLLMAPI and Add folder
# plugins) + skills + MCP.
#
# First run: downloads, builds and installs everything into .deps\, then opens the PuxCode app.
# Later runs: starts whatever is not running yet, then opens the app.
#
#   .\puxcode               run (or double-click puxcode.cmd); also puts a PuxCode shortcut on the desktop
#   .\puxcode -Web          use OpenCode web in the browser instead of the desktop app
#   .\puxcode -Web -WebPort 4196  use a different port for OpenCode web
#   .\puxcode -Rebuild      reinstall dependencies and rebuild OpenCode and the app
#   .\puxcode -Stop         stop the PuxCode app, OpenCode web and FreeLLMAPI
#   .\puxcode -InstallOnly  install and configure, start nothing
#   .\puxcode -NoBrowser    do not open the app or the browser
#   .\puxcode -NoShortcut   do not create the desktop shortcut
#   .\puxcode -Headless     what the desktop shortcut runs: no windows, FreeLLMAPI logs to .deps\freellmapi.log
#   .\puxcode -CopilotAddAccount work [-CopilotAccountType business]
#                           sign in one more GitHub Copilot account (device flow); each account gets its own provider

param(
  [switch]$Rebuild,
  [switch]$Stop,
  [switch]$NoBrowser,
  [switch]$InstallOnly,
  [switch]$NoShortcut,
  [switch]$Headless,
  [switch]$Web,
  [ValidateRange(1, 65535)][int]$WebPort = 4096,
  [switch]$CopilotAuth,
  [switch]$CopilotHarnessLogin,
  [string]$CopilotAddAccount,
  [ValidateSet('individual', 'business', 'enterprise')][string]$CopilotAccountType = 'individual'
)

$ErrorActionPreference = 'Stop'
# Set inside VS Code and other Electron hosts; it would make PuxCode.exe run as plain Node and exit.
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Deps = Join-Path $Root '.deps'

# Every download cache the build uses (bun, npm, Electron) lives in .deps\cache, next to what it builds: one folder
# to move or delete instead of caches spread over the user profile and other drives, and on the same drive as
# node_modules, so bun hardlinks instead of copying. Set for this run and what it starts; the machine's own settings
# stay as they are.
$Cache = Join-Path $Deps 'cache'
$env:BUN_INSTALL_CACHE_DIR = Join-Path $Cache 'bun'
$env:npm_config_cache = Join-Path $Cache 'npm'
$env:ELECTRON_CACHE = Join-Path $Cache 'electron'
$env:ELECTRON_BUILDER_CACHE = Join-Path $Cache 'electron-builder'

# Pinned versions, so everyone runs the same thing.
$Pins = @{
  FreeLLMAPIRepo   = 'https://github.com/tashfeenahmed/freellmapi.git'
  FreeLLMAPIRef    = '7ad9097f'
  CopilotProxyRepo = 'https://github.com/Jer-y/copilot-proxy.git'
  CopilotProxyRef  = 'ade88210'
  OpenCodeRepo     = 'https://github.com/sst/opencode.git'
  OpenCodeTag      = 'v2.3.2'
  Bun              = '1.4.4'
}

$FreeLLMAPI = Join-Path $Deps 'freellmapi'
$CopilotProxy = Join-Path $Deps 'copilot-proxy'
$OpenCode = Join-Path $Deps 'opencode'
$Skills = Join-Path $Root 'config\skills'
$Pokimg = Join-Path $Root 'assets\pokimg'
$Patch = Join-Path $Root 'patches\opencode-v2.3.2.patch'
$ConfigHome = if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $env:USERPROFILE '.config' }
$Scripts = Join-Path $ConfigHome 'opencode\scripts'
$PasswordFile = Join-Path $Deps 'opencode-password.txt'
$Dashboard = 'http://localhost:5173'
$AppDir = Join-Path $OpenCode 'dist\desktop\app'
$AppExe = Join-Path $AppDir 'PuxCode.exe'
$AppCli = Join-Path $AppDir 'resources\opencode-cli.exe'

# OpenCode's build scripts require the pinned bun. When another version is installed, use a private copy in
# .deps\bun instead, so nobody's global bun gets replaced. (npx cannot run bun's package from PowerShell.)
function Get-PinnedBun {
  # Start-Process needs the executable path, even when bun is available through npm's PowerShell shim.
  $systemBun = Get-Command bun.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($systemBun -and (& $systemBun.Source --version) -eq $Pins.Bun) { return $systemBun.Source }
  $prefix = Join-Path $Deps 'bun'
  $exe = Join-Path $prefix 'node_modules\bun\bin\bun.exe'
  if (-not (Test-Path $exe) -or (& $exe --version) -ne $Pins.Bun) {
    Invoke-Native "Installing bun $($Pins.Bun) into .deps\bun" { npm install --prefix $prefix --no-audit --no-fund "bun@$($Pins.Bun)" } | Out-Host
  }
  return $exe
}

function Invoke-Bun {
  $bunExe = Get-PinnedBun
  & $bunExe @args
}

function Write-Step($text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan }
function Write-Note($text) { Write-Host "    $text" -ForegroundColor DarkGray }

function Invoke-Native {
  param([string]$Description, [scriptblock]$Command)
  # Tools such as bun write progress to stderr; only the exit code decides failure.
  $ErrorActionPreference = 'Continue'
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$Description failed (exit code $LASTEXITCODE)." }
}

function Install-CopilotHarness {
  $prefix = Join-Path $Deps 'copilot-harness'
  $manifest = Join-Path $prefix 'node_modules\@microsoft\copilot-sdk\package.json'
  $version = '2.0.4'
  if ((Test-Path -LiteralPath $manifest) -and ((Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json).version -eq $version)) { return }
  Invoke-Native 'Installing the GitHub Copilot SDK' {
    npm install --prefix $prefix --no-audit --no-fund --save-exact "@microsoft/copilot-sdk@$version"
  }
}

if ($CopilotHarnessLogin) {
  Install-CopilotHarness
  Invoke-Native 'Signing in to GitHub Copilot CLI' {
    & (Join-Path $Root 'config\scripts\harness.ps1') copilot login
  }
  Invoke-Native 'Checking GitHub Copilot model access' {
    node (Join-Path $Root 'config\scripts\copilot-usage.mjs') --check-login
  }
  exit 0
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

# Closes everything running from the built app's folder (the PuxCode window and its bundled CLI service). Packaging
# replaces that folder, and Windows refuses (EPERM) to delete files a running program holds. The window gets a normal
# close first so it can save its state; whatever still runs a few seconds later is stopped.
function Close-BuiltApp {
  $dist = Join-Path $OpenCode 'dist\desktop'
  $held = {
    @(Get-Process -ErrorAction SilentlyContinue |
      Where-Object { $_.Path -and $_.Path.StartsWith($dist, [StringComparison]::OrdinalIgnoreCase) })
  }
  if (-not (& $held)) { return }
  Write-Note 'closing PuxCode so the new build can replace it (open it again when this run finishes)'
  & $held | Where-Object { $_.MainWindowHandle -ne 0 } | ForEach-Object { [void]$_.CloseMainWindow() }
  for ($i = 0; $i -lt 20 -and (& $held); $i++) { Start-Sleep -Milliseconds 250 }
  & $held | ForEach-Object { Stop-Process -Id $_.Id -Force -Confirm:$false -ErrorAction SilentlyContinue }
  for ($i = 0; $i -lt 20 -and (& $held); $i++) { Start-Sleep -Milliseconds 250 }
  if (& $held) { throw "PuxCode is still running from $dist. Close it, then run puxcode again." }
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

function Get-CopilotDataDir {
  if ($env:COPILOT_PROXY_DATA_DIR) { return $env:COPILOT_PROXY_DATA_DIR }
  return Join-Path $env:LOCALAPPDATA 'copilot-proxy'
}

function Test-CopilotAuth {
  $dataDir = Get-CopilotDataDir
  $tokenFile = Join-Path $dataDir 'github_token'
  if ((Test-Path $tokenFile) -and ((Get-Content -Raw $tokenFile -ErrorAction SilentlyContinue).Trim().Length -gt 0)) {
    return $true
  }
  $accountsFile = Join-Path $dataDir 'accounts.json'
  $tokensDir = Join-Path $dataDir 'tokens'
  if ((Test-Path $accountsFile) -and (Test-Path $tokensDir)) {
    $anyToken = Get-ChildItem $tokensDir -File -ErrorAction SilentlyContinue | Where-Object { $_.Length -gt 0 }
    if ($anyToken) { return $true }
  }
  return $false
}

function Show-OpenCodeTips {
  Write-Host ""
  Write-Host "  In OpenCode" -ForegroundColor White
  Write-Host "    Add folder        pill above the chat: start a session in any folder (or type /folder)"
  Write-Host "    Quota             pill above the chat: FreeLLMAPI's dashboard beside the chat (sign in once)"
  Write-Host "    /models           pick FreeLLMAPI or GitHub Copilot models   /quota           open the Quota tab"
  Write-Host "    /copilot-models   list live GitHub Copilot models            /copilot-quota   Copilot plan & quota"
  Write-Host "    /free-quota       FreeLLMAPI quota as text                   /memory          project memory"
  Write-Host "    /ponytail [level] lazy senior dev mode                       /ponytail-review deep bug/security review"
  Write-Host "    /ponytail-audit   whole-repo audit                           /commit          smart conventional commit"
  Write-Host "    /rmslop           clean AI code slop                         skills + memory & guardrails active"
}

# A PuxCode shortcut on the desktop: launcher.vbs shows a loading screen, starts everything hidden,
# then opens OpenCode in its own window.
function New-DesktopShortcut {
  $desktop = [Environment]::GetFolderPath('Desktop')
  [void][IO.Directory]::CreateDirectory($desktop)
  $link = Join-Path $desktop 'PuxCode.lnk'
  # WScript cannot save directly into some Unicode paths, including Vietnamese OneDrive desktops.
  $temporaryLink = Join-Path ([IO.Path]::GetTempPath()) ('puxcode-' + [guid]::NewGuid().ToString('N') + '.lnk')
  $shell = New-Object -ComObject WScript.Shell
  $shortcut = $shell.CreateShortcut($temporaryLink)
  $shortcut.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
  $shortcut.Arguments = "`"$(Join-Path $Root 'launcher.vbs')`""
  $shortcut.WorkingDirectory = $Root
  # Windows caches a shortcut's icon by file path, and PuxCode.exe keeps one path across builds, so the desktop kept
  # showing the exe's first picture (OpenCode's). Point at a copy of the icon named after its content instead: a changed
  # icon gets a new path, which no cache has seen.
  $icon = Join-Path $Root 'assets\puxcode.ico'
  $iconDir = Join-Path $Deps 'icons'
  $stamped = Join-Path $iconDir "puxcode-$((Get-FileHash $icon -Algorithm SHA256).Hash.Substring(0, 12).ToLower()).ico"
  if (-not (Test-Path $stamped)) {
    New-Item -ItemType Directory -Force $iconDir | Out-Null
    Get-ChildItem $iconDir -Filter 'puxcode-*.ico' | Remove-Item -Force -ErrorAction SilentlyContinue
    Copy-Item $icon $stamped
  }
  $shortcut.IconLocation = "$stamped,0"
  $shortcut.Description = 'PuxCode: coding agent on free LLMs'
  try {
    $shortcut.Save()
    [IO.File]::Copy($temporaryLink, $link, $true)
  } finally {
    if ([IO.File]::Exists($temporaryLink)) { [IO.File]::Delete($temporaryLink) }
  }
  # Ask Explorer to redraw icons now rather than at the next sign-in.
  $refresh = Join-Path $env:WINDIR 'System32\ie4uinit.exe'
  if (Test-Path $refresh) { Start-Process -FilePath $refresh -ArgumentList '-show' -WindowStyle Hidden }
  return $link
}

if ($Stop) {
  Get-Process PuxCode -ErrorAction SilentlyContinue | ForEach-Object {
    Stop-Process -Id $_.Id -Force -Confirm:$false -ErrorAction SilentlyContinue
    Write-Note "stopped the PuxCode app (PID $($_.Id))"
  }
  if (Test-Path $AppCli) { & $AppCli service stop 2>$null | Out-Null; Write-Note "stopped the app's background service" }
  Stop-PortOwner $WebPort 'OpenCode web'
  Stop-PortOwner 5173 'FreeLLMAPI dashboard'
  Stop-PortOwner 3001 'FreeLLMAPI'
  Stop-PortOwner 4399 'Copilot Proxy'
  Stop-PortOwner 4398 'Workflow Visualizer'
  Stop-PortOwner 4397 'Usage server'
  exit 0
}

# One run at a time. Two runs at once (the desktop shortcut, the app's Install and restart, a terminal) would reset,
# patch and package .deps\opencode together and break each other's build; a second run waits for the first instead,
# then finds everything up to date. The lock goes with this process, however it ends.
$runLock = New-Object System.Threading.Mutex($false, 'Local\PuxCodeSetup')
$ownsLock = try { $runLock.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $true }
if (-not $ownsLock) {
  Write-Host 'waiting for another puxcode run to finish (it is building or starting PuxCode)'
  $ownsLock = try { $runLock.WaitOne([TimeSpan]::FromMinutes(30)) } catch [System.Threading.AbandonedMutexException] { $true }
  if (-not $ownsLock) { throw 'Another puxcode run is still busy after 30 minutes. Close it, then run puxcode again.' }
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

# The platform this machine builds for, as bun itself reports it (os: win32, darwin, linux; cpu: x64, arm64): the
# same values its installer picks native packages by and the CLI build's --single picks its target by. Every bun
# install below passes them, so it fetches this platform's native binaries alone, never every platform's.
$BuildPlatform = & { $ErrorActionPreference = 'Continue'; bun -e "process.stdout.write(process.platform + ' ' + process.arch)" 2>$null }
$BuildOs, $BuildCpu = "$BuildPlatform".Trim() -split ' '
if (-not $BuildOs -or -not $BuildCpu) { throw "Could not tell this machine's platform from bun (got '$BuildPlatform')." }
$PlatformArgs = @("--os=$BuildOs", "--cpu=$BuildCpu")
Write-Note "platform $BuildOs-$BuildCpu (native packages for this platform only)"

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

# ── 2b. GitHub Copilot Proxy (Jer-y/copilot-proxy) ───────────────────────────
Write-Step 'GitHub Copilot Proxy (Jer-y/copilot-proxy)'
if (-not (Test-Path (Join-Path $CopilotProxy '.git'))) {
  Invoke-Native 'Cloning Jer-y/copilot-proxy' { git clone --filter=blob:none $Pins.CopilotProxyRepo $CopilotProxy }
  Invoke-Native 'Checking out copilot-proxy' { git -C $CopilotProxy -c advice.detachedHead=false checkout $Pins.CopilotProxyRef }
}
if ($Rebuild -or -not (Test-Path (Join-Path $CopilotProxy 'node_modules'))) {
  Push-Location $CopilotProxy
  try {
    Invoke-Native 'bun install (copilot-proxy)' { bun install @PlatformArgs }
  } finally { Pop-Location }
}
Write-Note 'installed'

# ── 2c. Office & Document SDKs (Word, PowerPoint, Excel, PDF) ────────────────
$OfficeSdk = Join-Path $Root 'tools\office-sdk'
if (Test-Path (Join-Path $OfficeSdk 'package.json')) {
  Write-Step 'Office & Document SDKs (docx, pptxgenjs, exceljs, pdf-lib)'
  if ($Rebuild -or -not (Test-Path (Join-Path $OfficeSdk 'node_modules'))) {
    Push-Location $OfficeSdk
    try {
      Invoke-Native 'npm install (office-sdk)' { npm install --no-audit --no-fund }
    } finally { Pop-Location }
  }
  Write-Note 'installed'
}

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

# The partner theme's sprites (pokimg) and pixel font, copied into the pokemon plugin before it is built.
$pokemonPlugin = Join-Path $OpenCode 'packages\gui-plugins\src\pokemon'
foreach ($folder in 'sprites', 'font') { New-Item -ItemType Directory -Force (Join-Path $pokemonPlugin $folder) | Out-Null }
Copy-Item (Join-Path $Pokimg 'images\*.png') (Join-Path $pokemonPlugin 'sprites') -Force
# On top of pokimg's #1-898: Hisui, Gen 9, and the Mega, Gigantamax and regional forms (assets\sprite-manifest.json),
# downloaded once into .deps\sprites. Offline, the missing ones are skipped and the build goes on.
Invoke-Native 'Fetching extra sprites' { node (Join-Path $Root 'tools\fetch-sprites.mjs') --cache (Join-Path $Deps 'sprites') --out (Join-Path $pokemonPlugin 'sprites') }
Copy-Item (Join-Path $Root 'assets\fonts\PixelifySans.ttf') (Join-Path $pokemonPlugin 'font') -Force

if ($Rebuild -or (Get-Marker $builtMarker) -ne $patchHash) {
  Push-Location $OpenCode
  try {
    Invoke-Native 'bun install (OpenCode)' { bun install @PlatformArgs }
    Push-Location (Join-Path $OpenCode 'packages\app')
    try { Invoke-Native 'Building the OpenCode web app' { bun run build } } finally { Pop-Location }
  } finally { Pop-Location }
  Set-Content -Path $builtMarker -Value $patchHash -Encoding ascii
}
Write-Note 'installed'

# ── 3b. The PuxCode desktop app (OpenCode Desktop, Electron) ─────────────────
# Bundles a CLI built from the same patched source, so the app's server matches it exactly.
$desktopMarker = Join-Path $OpenCode '.puxcode-desktop'
if (-not $Web -and ($Rebuild -or -not (Test-Path $AppExe) -or (Get-Marker $desktopMarker) -ne $patchHash)) {
  Write-Step 'Building the PuxCode desktop app (a few minutes, once per update)'
  Close-BuiltApp
  $env:OPENCODE_CHANNEL = 'dev'
  try {
    Push-Location (Join-Path $OpenCode 'packages\cli')
    # With the web app inside: the app's background service then serves PuxCode's web UI, which a phone opens through
    # remote access (the Phone pill). Built with --skip-web-ui, a paired phone's browser got only a 404.
    # --skip-install: OpenCode's release build first runs `bun install --os="*" --cpu="*"` so it can build every
    # platform, which fills node_modules with ~7.6 GB of Linux, macOS and ARM binaries. This builds Windows x64 only
    # (--single), and the `bun install` above already installed this platform's native packages.
    try { Invoke-Native 'Building the OpenCode CLI' { Invoke-Bun run script/build.ts --single --baseline --skip-install } } finally { Pop-Location }
    Push-Location (Join-Path $OpenCode 'packages\desktop')
    try {
      Invoke-Native 'Building the desktop app' { Invoke-Bun run script/build.ts }
      # The dev channel's icons, swapped for PuxCode's before packaging.
      $icons = Join-Path $OpenCode 'packages\desktop\resources\icons'
      Copy-Item (Join-Path $Root 'assets\puxcode.ico') (Join-Path $icons 'icon.ico') -Force
      Get-ChildItem $icons -Filter *.png | ForEach-Object {
        $source = if ($_.Name -match '^(icon|dock|128x128@2x|Square3\d\dx|Square284)') { 'puxcode-512.png' } else { 'puxcode.png' }
        Copy-Item (Join-Path $Root "assets\$source") $_.FullName -Force
      }
      Invoke-Native 'Packaging PuxCode.exe' { Invoke-Bun run script/pack.ts }
    } finally { Pop-Location }
  } finally { Remove-Item Env:OPENCODE_CHANNEL -ErrorAction SilentlyContinue }
  Set-Content -Path $desktopMarker -Value $patchHash -Encoding ascii
  # The packaged app (dist\desktop\app) holds everything it runs. The build's own copies of it are ~1.8 GB of
  # leftovers: electron-builder's win-unpacked, the CLI binaries, and the CLI copy staged for packaging. Every build
  # makes them again.
  foreach ($leftover in 'packages\desktop\dist', 'packages\cli\dist', 'packages\desktop\resources\opencode-cli.exe') {
    Remove-Item (Join-Path $OpenCode $leftover) -Recurse -Force -ErrorAction SilentlyContinue
  }
  Write-Note $AppExe
}

# ── 4. OpenCode configuration: scripts, commands, MCP, skills, AGENTS.md ─────
Write-Step 'Configuring OpenCode'
Invoke-Native 'Installing the configuration' { node (Join-Path $Root 'tools\install-config.mjs') --freellmapi $FreeLLMAPI --skills $Skills }

# ── 4b. The providers' own agents: Claude Code, Codex, Antigravity CLI ───────
# Install missing agents and share the skills, MCP servers and working agreement.
# PuxCode uses the local Codex and Claude logins for chat. Setup failures do not stop startup.
Write-Step 'Provider harnesses'
node (Join-Path $Root 'tools\install-harnesses.mjs') --skills $Skills
if ($LASTEXITCODE -ne 0) { Write-Note 'some agents could not be set up; puxcode tries again next run' }
if ($env:PUXCODE_NO_AGENT_INSTALL -ne '1') {
  try { Install-CopilotHarness } catch { Write-Warning $_.Exception.Message }
}

# The commit this install matches. The desktop launcher runs puxcode again (and so builds what changed) whenever the
# clone's HEAD moves past it: after a pull, its own or yours.
$installedCommit = & { $ErrorActionPreference = 'Continue'; git -C $Root rev-parse HEAD 2>$null }
if ($LASTEXITCODE -eq 0 -and $installedCommit) {
  Set-Content -Path (Join-Path $Deps 'installed-commit') -Value "$installedCommit".Trim() -Encoding ascii
}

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

# ── 6b. Start GitHub Copilot Proxy (port 4399) and connect OpenCode to it ────
Write-Step 'GitHub Copilot Proxy (port 4399)'
if ($CopilotAddAccount) {
  # Accounts can only change while no proxy uses the data directory; the proxy starts again below.
  $dataDir = Get-CopilotDataDir
  $accountsFile = Join-Path $dataDir 'accounts.json'
  $legacyToken = Join-Path $dataDir 'github_token'
  $legacyType = 'individual'
  if (-not (Test-Path $accountsFile) -and (Test-Path $legacyToken)) {
    try {
      $plan = (Invoke-RestMethod 'http://127.0.0.1:4399/diagnostics' -TimeoutSec 10).usage.data.copilot_plan
      if ($plan -in 'individual', 'business', 'enterprise') { $legacyType = $plan }
    } catch {}
  }
  Stop-PortOwner 4399 'Copilot Proxy'
  Push-Location $CopilotProxy
  try {
    if (-not (Test-Path $accountsFile) -and (Test-Path $legacyToken)) {
      # The first `accounts add` creates accounts.json and would forget the existing login, so keep it as 'main'.
      Write-Note "keeping your current GitHub Copilot login as account 'main' ($legacyType)"
      Invoke-Native 'Importing the current Copilot login' { Get-Content -Raw $legacyToken | bun run ./src/main.ts accounts add main --account-type $legacyType --token-stdin --yes }
    }
    $known = (Test-Path $accountsFile) -and ((Get-Content -Raw $accountsFile | ConvertFrom-Json).accounts.id -contains $CopilotAddAccount)
    if ($known) {
      Invoke-Native "Re-authenticating Copilot account '$CopilotAddAccount'" { bun run ./src/main.ts accounts auth $CopilotAddAccount --yes }
    } else {
      Invoke-Native "Adding Copilot account '$CopilotAddAccount'" { bun run ./src/main.ts accounts add $CopilotAddAccount --account-type $CopilotAccountType --yes }
    }
  } finally { Pop-Location }
}
if ($CopilotAuth) {
  Push-Location $CopilotProxy
  try {
    Invoke-Native 'Authenticating GitHub Copilot' { bun run ./src/main.ts auth }
  } finally { Pop-Location }
}
if (Test-Port 4399) {
  Write-Note 'already running on port 4399'
  Invoke-Native 'Connecting OpenCode to Copilot Proxy' { node (Join-Path $Root 'tools\connect-copilot-proxy.mjs') --copilot-proxy $CopilotProxy --optional }
} elseif (Test-CopilotAuth) {
  $cpDir = $CopilotProxy.Replace("'", "''")
  $cpLog = (Join-Path $Deps 'copilot-proxy.log').Replace("'", "''")
  # Lists each account's models as <account>/<model>, so every account gets its own provider in OpenCode.
  $env:COPILOT_PROXY_EXPOSE_ACCOUNT_MODELS = '1'
  Start-Process powershell -WindowStyle Hidden -ArgumentList @('-NoProfile', '-Command', "Set-Location -LiteralPath '$cpDir'; bun run ./src/main.ts start --preset personal *> '$cpLog'")
  Write-Note 'running in the background on http://127.0.0.1:4399 (log: .deps\copilot-proxy.log)'
  Invoke-Native 'Connecting OpenCode to Copilot Proxy' { node (Join-Path $Root 'tools\connect-copilot-proxy.mjs') --copilot-proxy $CopilotProxy --optional }
} else {
  Write-Note 'not signed in yet — to turn your VS Code GitHub Copilot into an API for PuxCode, run: .\puxcode -CopilotAuth'
}

# ── 6c. Extra accounts for API-key providers (puxcode-accounts.json) ─────────
# A bad accounts file must not stop PuxCode from starting, so this only warns.
node (Join-Path $Root 'tools\connect-accounts.mjs') --optional
if ($LASTEXITCODE -ne 0) { Write-Note 'extra accounts skipped: fix ~\.config\opencode\puxcode-accounts.json and run puxcode again' }

# Local Codex ChatGPT accounts: models here, credentials through the local API once OpenCode starts.
node (Join-Path $Root 'tools\connect-codex.mjs')
if ($LASTEXITCODE -ne 0) { Write-Note 'Codex models skipped: check opencode.json and sign in with Codex again' }

# ── 7. First-time setup guide ────────────────────────────────────────────────
$status = node (Join-Path $Root 'tools\setup-status.mjs') --freellmapi $FreeLLMAPI | ConvertFrom-Json
$setupDone = $status.account -and $status.keys -gt 0
Show-SetupGuide $status
Show-OpenCodeTips
if (-not $setupDone -and -not $NoBrowser) { Start-Process $Dashboard }

if (-not $NoShortcut -and -not $Headless) {
  Write-Step 'Desktop shortcut'
  try {
    Write-Note "$(New-DesktopShortcut)  (double-click it next time: loading screen, then PuxCode)"
  } catch {
    Write-Warning "Could not finish desktop shortcut setup. PuxCode will continue. $($_.Exception.Message)"
  }
}

# ── 8. The PuxCode desktop app ───────────────────────────────────────────────
if (-not $Web) {
  Write-Step 'PuxCode'
  $running = Get-Process PuxCode -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $AppExe }
  if (-not $NoBrowser) {
    # A second start of an open app just brings its window forward (the app holds a single-instance lock).
    # Redirect stderr so Electron's temporary second-instance GPU cache lock message does not print to the console.
    Start-Process -FilePath $AppExe -WorkingDirectory $AppDir `
      -RedirectStandardError (Join-Path $Deps 'desktop-app.err.log')
    Write-Note $(if ($running) { 'already open, brought to the front' } else { 'opening' })
  }
  # The app's own background service holds OpenCode's credentials; once it answers, make sure it has FreeLLMAPI's
  # current key. Runs on its own so this script can end.
  Start-Process -FilePath node -WindowStyle Hidden `
    -ArgumentList @("`"$(Join-Path $Root 'tools\sync-opencode-credential.mjs')`"", '--cli', "`"$AppCli`"") `
    -RedirectStandardOutput (Join-Path $Deps 'credential-sync.log') -RedirectStandardError (Join-Path $Deps 'credential-sync.err.log')
  exit 0
}

# ── 8 (-Web). OpenCode web ───────────────────────────────────────────────────
Write-Step "OpenCode web (port $WebPort)"
if (-not (Test-Path $PasswordFile)) {
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $generated = [Convert]::ToBase64String($bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=')
  Set-Content -Path $PasswordFile -Value $generated -Encoding ascii
}
$password = Get-Marker $PasswordFile
$token = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes("opencode:$password"))
$baseUrl = "http://127.0.0.1:$WebPort"
$url = "$baseUrl/?auth_token=$([Uri]::EscapeDataString($token))"

Write-Host ""
Write-Host "  OpenCode     $baseUrl" -ForegroundColor Green
Write-Host "  Password     $PasswordFile" -ForegroundColor DarkGray
Write-Host "  FreeLLMAPI   $Dashboard" -ForegroundColor DarkGray
Write-Host ""

# The shortcut's launcher opens its own app window, so a headless run never opens the browser itself.
$openBrowser = -not $NoBrowser -and -not $Headless
# OpenCode 2 imported auth.json once; give its credential store the key FreeLLMAPI uses now.
$syncArgs = @("`"$(Join-Path $Root 'tools\sync-opencode-credential.mjs')`"", '--password-file', "`"$PasswordFile`"", '--url', $baseUrl)

# The web app has no desktop main process, so the usage bar reads every provider's quota from this small server.
if (-not (Test-Port 4397)) {
  Start-Process -FilePath (Get-PinnedBun) -ArgumentList @('packages\gui-plugins\src\usage\serve.ts') -WorkingDirectory $OpenCode `
    -WindowStyle Hidden -RedirectStandardOutput (Join-Path $Deps 'usage-server.log') -RedirectStandardError (Join-Path $Deps 'usage-server.err.log')
}

if (Test-Port $WebPort) {
  Write-Note 'OpenCode web is already running'
  $reloadArgs = @(if ($CopilotAuth) { '--reload' })
  Invoke-Native 'Syncing provider credentials into OpenCode' {
    node (Join-Path $Root 'tools\sync-opencode-credential.mjs') --password-file $PasswordFile --url $baseUrl @reloadArgs
  }
  if ($openBrowser) { Start-Process $url }
  exit 0
}

# Waits for the server below, then fixes a stale key; runs on its own so the server can stay in the foreground.
Start-Process -FilePath node -ArgumentList $syncArgs -WindowStyle Hidden `
  -RedirectStandardOutput (Join-Path $Deps 'credential-sync.log') -RedirectStandardError (Join-Path $Deps 'credential-sync.err.log')

if ($openBrowser) {
  # Open the browser, already signed in, once the server is up.
  $wait = "for (`$i = 0; `$i -lt 180; `$i++) { if (Get-NetTCPConnection -LocalPort $WebPort -State Listen -ErrorAction SilentlyContinue) { Start-Process '$url'; break }; Start-Sleep 1 }"
  Start-Process powershell -WindowStyle Hidden -ArgumentList @('-NoProfile', '-Command', $wait)
}

Write-Note 'keep this window open; close it (or press Ctrl+C) to stop OpenCode web'
$env:OPENCODE_PASSWORD = $password
Set-Location $OpenCode
Invoke-Bun run --cwd packages/cli src/index.ts serve --hostname 127.0.0.1 --port $WebPort
exit $LASTEXITCODE
