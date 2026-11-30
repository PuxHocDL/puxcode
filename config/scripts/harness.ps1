# Starts a provider's own coding agent in the current folder: Claude Code (claude), Codex (codex) or the
# Antigravity CLI (agy). PuxCode's Harness pill, /claude, /codex, /agy and the usage bar's accounts run this in a
# terminal tab; puxcode installs the agents and shares its skills, MCP servers and working agreement with them.
#
#   harness.ps1 <claude|codex|agy|copilot> [-Account <name>] [arguments for the agent...]
#   harness.ps1 antigravity-login
#
# -Account runs Claude Code or Codex on another signed-in account: each extra account keeps its own sign-in in
# ~\.claude-accounts\<name> or ~\.codex-accounts\<name> (CLAUDE_CONFIG_DIR / CODEX_HOME), with the same skills, MCP
# servers and working agreement. A new name signs in on first start. antigravity-login adds one more Google account
# to the Antigravity plugin's pool. An agent that is missing is installed first, the same way puxcode does it.
param(
  [Parameter(Mandatory = $true, Position = 0)][ValidateSet('claude', 'codex', 'agy', 'copilot', 'copilot-login', 'antigravity-login')][string]$Name,
  [string]$Account,
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest
)
$ErrorActionPreference = 'Stop'

$PuxcodeRoot = '__PUXCODE_ROOT__'
$titles = @{ claude = 'Claude Code'; codex = 'Codex'; agy = 'Antigravity'; copilot = 'GitHub Copilot' }

if ($Name -eq 'copilot-login') {
  & (Join-Path $PuxcodeRoot 'puxcode.ps1') -CopilotHarnessLogin
  return
}

if ($Name -eq 'antigravity-login') {
  $cli = Join-Path $PuxcodeRoot '.deps\opencode\dist\desktop\app\resources\opencode-cli.exe'
  if (-not (Test-Path $cli)) { Write-Host "PuxCode's CLI is missing ($cli). Run .\puxcode again." -ForegroundColor Red; return }
  Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
  $host.UI.RawUI.WindowTitle = 'Antigravity sign-in'
  Write-Host 'Sign in with another Google account; pick "Google OAuth (Antigravity)" when asked.' -ForegroundColor Cyan
  & $cli auth login google
  Write-Host 'Done. The new account shows in the usage bar within a minute.' -ForegroundColor Green
  return
}

# Where each agent's installer puts it when its folder is not on PATH yet (a fresh install updates PATH only for
# new processes, and PuxCode's server started before it).
function Find-Agent([string]$Name) {
  $found = Get-Command $Name -CommandType Application, ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($found) { return $found.Source }
  $npm = if ($env:APPDATA) { Join-Path $env:APPDATA 'npm' } else { $null }
  $candidates = @{
    claude = @((Join-Path $env:USERPROFILE '.local\bin\claude.exe'), $(if ($npm) { Join-Path $npm 'claude.cmd' }))
    codex  = @($(if ($npm) { Join-Path $npm 'codex.cmd' }))
    copilot = @($(if ($npm) { Join-Path $npm 'copilot.cmd' }))
    agy    = @((Join-Path $env:LOCALAPPDATA 'agy\bin\agy.exe'), (Join-Path $env:USERPROFILE '.gemini\bin\agy.exe'))
  }[$Name]
  return $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}

function Install-Agent([string]$Name) {
  Write-Host "$($titles[$Name]) is not installed yet; installing it..." -ForegroundColor Cyan
  switch ($Name) {
    'claude' { npm install -g '@anthropic-ai/claude-code' }
    'codex' { npm install -g '@openai/codex' }
    'copilot' { npm install -g '@github/copilot' }
    'agy' { Invoke-RestMethod 'https://antigravity.google/cli/install.ps1' | Invoke-Expression }
  }
}

$exe = Find-Agent $Name
if (-not $exe) {
  Install-Agent $Name
  $exe = Find-Agent $Name
}
if (-not $exe) {
  if ($Name -eq 'copilot') { throw 'GitHub Copilot CLI installation did not provide a usable copilot command.' }
  Write-Host "Could not find $($titles[$Name]) after installing it. Open a new PuxCode terminal, or run .\puxcode again." -ForegroundColor Red
  return
}

$title = $titles[$Name]
if ($Account) {
  if ($Name -in 'agy', 'copilot') { Write-Host "$title uses its own signed-in account; -Account is ignored." -ForegroundColor Yellow }
  elseif ($Account -notmatch '^[a-z0-9][a-z0-9-]{0,31}$') { Write-Host "Account names use a-z, 0-9 and '-' (got '$Account')." -ForegroundColor Red; return }
  else {
    # Creates the account's folder on first use and gives it the shared skills, MCP servers and working agreement.
    node (Join-Path $PuxcodeRoot 'tools\install-harnesses.mjs') --account "${Name}:$Account"
    if ($Name -eq 'codex') {
      $env:CODEX_HOME = Join-Path $env:USERPROFILE ".codex-accounts\$Account"
      # Codex shares one background app-server between its clients, and an extra account's settings differ from the
      # running one, so Codex would stop to ask whether to restart it with other shared settings (which can break the
      # Codex app or VS Code extension). Its own --no-daemon runs this session on a private server instead.
      $Rest = @('--no-daemon') + @($Rest | Where-Object { $_ })
    }
    if ($Name -eq 'claude') { $env:CLAUDE_CONFIG_DIR = Join-Path $env:USERPROFILE ".claude-accounts\$Account" }
    $title = "$title - $Account"
  }
}

$host.UI.RawUI.WindowTitle = $title
& $exe @Rest
