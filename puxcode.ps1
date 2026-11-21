# puxcode: FreeLLMAPI + OpenCode web 2.3.2 (có plugin Quota và Thêm thư mục) + skills + MCP.
#
# Lần đầu: tải và cài mọi thứ vào .deps\ rồi mở OpenCode trong trình duyệt.
# Các lần sau: chỉ bật lại những gì chưa chạy rồi mở trình duyệt.
#
#   .\puxcode            chạy (hoặc bấm đúp puxcode.cmd)
#   .\puxcode -Rebuild   cài lại dependency và build lại OpenCode
#   .\puxcode -Stop      tắt server quota và OpenCode (FreeLLMAPI tắt bằng cách đóng cửa sổ của nó)
#   .\puxcode -InstallOnly  chỉ cài và cấu hình, không bật gì

param(
  [switch]$Rebuild,
  [switch]$Stop,
  [switch]$NoBrowser,
  [switch]$InstallOnly
)

$ErrorActionPreference = 'Stop'
# Tiếng Việt in ra console đúng dấu (PowerShell 5.1 mặc định dùng bảng mã ANSI).
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$Deps = Join-Path $Root '.deps'

# Phiên bản ghim cố định, để mọi người chạy cùng một thứ.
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
$QuotaScript = Join-Path $Scripts 'freellmapi-quota-web.mjs'
$PasswordFile = Join-Path $Deps 'opencode-password.txt'

function Write-Step($text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan }
function Write-Note($text) { Write-Host "    $text" -ForegroundColor DarkGray }

function Invoke-Native {
  param([string]$Description, [scriptblock]$Command)
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$Description thất bại (mã $LASTEXITCODE)." }
}

function Test-Port([int]$Port) {
  return [bool](Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)
}

function Stop-PortOwner([int]$Port, [string]$Name) {
  $owners = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique
  foreach ($id in $owners) {
    Stop-Process -Id $id -Force -Confirm:$false -ErrorAction SilentlyContinue
    Write-Note "đã tắt $Name (PID $id)"
  }
}

function Get-Marker([string]$Path) { if (Test-Path $Path) { return (Get-Content -Raw $Path).Trim() } return '' }

if ($Stop) {
  Stop-PortOwner 4096 'OpenCode web'
  Stop-PortOwner 3099 'server quota'
  exit 0
}

Write-Host "puxcode" -ForegroundColor Green

# ── 1. Công cụ cần có ────────────────────────────────────────────────────────
Write-Step 'Kiểm tra git, Node.js, bun'
foreach ($tool in 'git', 'node', 'npm') {
  if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
    throw "Chưa có '$tool'. Cài Git (https://git-scm.com) và Node.js 22 LTS (https://nodejs.org) rồi chạy lại."
  }
}
$nodeMajor = [int]((node -v).TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 20 -or $nodeMajor -gt 24) { throw "Cần Node.js 20 đến 24 (máy đang có $(node -v))." }
if (-not (Get-Command bun -ErrorAction SilentlyContinue)) {
  Write-Note "chưa có bun, cài bun@$($Pins.Bun) qua npm"
  Invoke-Native 'Cài bun' { npm install -g "bun@$($Pins.Bun)" }
}
Write-Note "node $(node -v) · bun $(bun --version) · $(git --version)"
New-Item -ItemType Directory -Force $Deps | Out-Null

# ── 2. FreeLLMAPI ────────────────────────────────────────────────────────────
Write-Step 'FreeLLMAPI'
if (-not (Test-Path (Join-Path $FreeLLMAPI '.git'))) {
  Invoke-Native 'Clone FreeLLMAPI' { git clone --filter=blob:none $Pins.FreeLLMAPIRepo $FreeLLMAPI }
  Invoke-Native 'Checkout FreeLLMAPI' { git -C $FreeLLMAPI -c advice.detachedHead=false checkout $Pins.FreeLLMAPIRef }
}
if ($Rebuild -or -not (Test-Path (Join-Path $FreeLLMAPI 'node_modules'))) {
  Push-Location $FreeLLMAPI
  try {
    Invoke-Native 'npm install (FreeLLMAPI)' { npm install --no-audit --no-fund }
    Invoke-Native 'Build CLI FreeLLMAPI' { npm run build -w cli }
  } finally { Pop-Location }
}
Write-Note 'đã cài'

# ── 3. OpenCode 2.3.2 + bản vá puxcode ──────────────────────────────────────
Write-Step "OpenCode $($Pins.OpenCodeTag)"
$patchHash = (Get-FileHash $Patch -Algorithm SHA256).Hash
$patchedMarker = Join-Path $OpenCode '.puxcode-patch'
$builtMarker = Join-Path $OpenCode '.puxcode-built'
if (-not (Test-Path (Join-Path $OpenCode '.git'))) {
  # Chưa có, hoặc bị xóa dở: dọn file lẻ còn sót rồi clone vào (git clone vào được thư mục rỗng,
  # nên một thư mục đang bị Explorer/VS Code giữ cũng không cản).
  if (Test-Path $OpenCode) { Get-ChildItem -Force $OpenCode | Remove-Item -Recurse -Force }
  Invoke-Native 'Clone OpenCode' { git -c advice.detachedHead=false clone --config core.autocrlf=false --depth 1 --branch $Pins.OpenCodeTag $Pins.OpenCodeRepo $OpenCode }
}
if ((Get-Marker $patchedMarker) -ne $patchHash) {
  # Lần đầu, hoặc repo puxcode vừa có bản vá mới: đưa OpenCode về đúng v2.3.2 rồi vá lại.
  # Giữ node_modules (bị .gitignore của OpenCode bỏ qua) nên không phải tải lại.
  if (Test-Path $patchedMarker) { Write-Note 'bản vá đã đổi, áp lại' }
  Invoke-Native 'Đưa OpenCode về bản gốc' { git -C $OpenCode -c core.autocrlf=false reset --hard --quiet }
  Invoke-Native 'Dọn file của bản vá cũ' { git -C $OpenCode clean -fdq -e .puxcode-built }
  Invoke-Native 'Áp bản vá puxcode' { git -C $OpenCode -c core.autocrlf=false apply --whitespace=nowarn $Patch }
  Set-Content -Path $patchedMarker -Value $patchHash -Encoding ascii
}
if ($Rebuild -or (Get-Marker $builtMarker) -ne $patchHash) {
  Push-Location $OpenCode
  try {
    Invoke-Native 'bun install (OpenCode)' { bun install }
    Push-Location (Join-Path $OpenCode 'packages\app')
    try { Invoke-Native 'Build giao diện web OpenCode' { bun run build } } finally { Pop-Location }
  } finally { Pop-Location }
  Set-Content -Path $builtMarker -Value $patchHash -Encoding ascii
}
Write-Note 'đã cài'

# ── 4. Skills (Apache-2.0) ──────────────────────────────────────────────────
Write-Step 'Skills từ github.com/anthropics/skills'
if (-not (Test-Path (Join-Path $Skills '.git'))) {
  Invoke-Native 'Clone skills' { git clone --filter=blob:none $Pins.SkillsRepo $Skills }
}
Invoke-Native 'Checkout skills' { git -C $Skills -c advice.detachedHead=false checkout --quiet $Pins.SkillsRef }

# ── 5. Cấu hình OpenCode: scripts, lệnh, MCP, skills, AGENTS.md ─────────────
Write-Step 'Cấu hình OpenCode'
Invoke-Native 'Cài cấu hình' { node (Join-Path $Root 'tools\install-config.mjs') --freellmapi $FreeLLMAPI --skills $Skills }

if ($InstallOnly) {
  Write-Step 'Đã cài xong (-InstallOnly: không bật dịch vụ)'
  exit 0
}

# ── 6. Bật FreeLLMAPI và nối với OpenCode ───────────────────────────────────
Write-Step 'Bật FreeLLMAPI'
if (Test-Port 3001) {
  Write-Note 'đang chạy sẵn ở cổng 3001'
} else {
  $dir = $FreeLLMAPI.Replace("'", "''")
  Start-Process powershell -ArgumentList @('-NoExit', '-Command', "`$host.UI.RawUI.WindowTitle = 'FreeLLMAPI'; Set-Location -LiteralPath '$dir'; npm run dev")
  Write-Note 'mở trong cửa sổ "FreeLLMAPI" (giữ cửa sổ đó mở)'
}
Invoke-Native 'Nối OpenCode với FreeLLMAPI' { node (Join-Path $Root 'tools\connect-freellmapi.mjs') --freellmapi $FreeLLMAPI --scripts $Scripts }

# ── 7. Server quota ─────────────────────────────────────────────────────────
Write-Step 'Server quota (cổng 3099)'
if (Test-Port 3099) { Write-Note 'đang chạy sẵn' }
else {
  Start-Process -FilePath node -ArgumentList @("`"$QuotaScript`"", '--serve') -WindowStyle Hidden
  Write-Note 'đã bật (chạy nền)'
}

# ── 8. OpenCode web ─────────────────────────────────────────────────────────
Write-Step 'OpenCode web (cổng 4096)'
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
Write-Host "  OpenCode:    http://127.0.0.1:4096" -ForegroundColor Green
Write-Host "  Mật khẩu:    $PasswordFile" -ForegroundColor DarkGray
Write-Host "  FreeLLMAPI:  http://localhost:5173  (thêm key Gemini/Groq/Cerebras... để có model mạnh)" -ForegroundColor DarkGray
Write-Host ""

if (Test-Port 4096) {
  Write-Note 'OpenCode web đang chạy sẵn'
  if (-not $NoBrowser) { Start-Process $url }
  exit 0
}

if (-not $NoBrowser) {
  # Mở trình duyệt (đã đăng nhập sẵn) khi server lên.
  $wait = "for (`$i = 0; `$i -lt 180; `$i++) { if (Get-NetTCPConnection -LocalPort 4096 -State Listen -ErrorAction SilentlyContinue) { Start-Process '$url'; break }; Start-Sleep 1 }"
  Start-Process powershell -WindowStyle Hidden -ArgumentList @('-NoProfile', '-Command', $wait)
}

Write-Note 'giữ cửa sổ này mở; đóng nó (hoặc Ctrl+C) để tắt OpenCode web'
$env:OPENCODE_PASSWORD = $password
Set-Location $OpenCode
bun run --cwd packages/cli src/index.ts serve --hostname 127.0.0.1 --port 4096
