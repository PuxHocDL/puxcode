# Starts a provider's own coding agent in the current folder: Claude Code (claude), Codex (codex) or the
# Antigravity CLI (agy). PuxCode's Harness pill and /claude, /codex, /agy run this in a terminal tab; puxcode
# installs the agents and shares its skills, MCP servers and working agreement with them.
#
#   harness.ps1 <claude|codex|agy> [arguments for the agent...]
#
# An agent that is missing is installed first, the same way puxcode does it. Each agent asks you to sign in with
# your own account the first time.
param(
  [Parameter(Mandatory = $true, Position = 0)][ValidateSet('claude', 'codex', 'agy')][string]$Name,
  [Parameter(ValueFromRemainingArguments = $true)][string[]]$Rest
)
$ErrorActionPreference = 'Stop'

$titles = @{ claude = 'Claude Code'; codex = 'Codex'; agy = 'Antigravity' }

# Where each agent's installer puts it when its folder is not on PATH yet (a fresh install updates PATH only for
# new processes, and PuxCode's server started before it).
function Find-Agent([string]$Name) {
  $found = Get-Command $Name -CommandType Application, ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($found) { return $found.Source }
  $npm = if ($env:APPDATA) { Join-Path $env:APPDATA 'npm' } else { $null }
  $candidates = @{
    claude = @((Join-Path $env:USERPROFILE '.local\bin\claude.exe'), $(if ($npm) { Join-Path $npm 'claude.cmd' }))
    codex  = @($(if ($npm) { Join-Path $npm 'codex.cmd' }))
    agy    = @((Join-Path $env:LOCALAPPDATA 'agy\bin\agy.exe'), (Join-Path $env:USERPROFILE '.gemini\bin\agy.exe'))
  }[$Name]
  return $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}

function Install-Agent([string]$Name) {
  Write-Host "$($titles[$Name]) is not installed yet; installing it..." -ForegroundColor Cyan
  switch ($Name) {
    'claude' { npm install -g '@anthropic-ai/claude-code' }
    'codex' { npm install -g '@openai/codex' }
    'agy' { Invoke-RestMethod 'https://antigravity.google/cli/install.ps1' | Invoke-Expression }
  }
}

$exe = Find-Agent $Name
if (-not $exe) {
  Install-Agent $Name
  $exe = Find-Agent $Name
}
if (-not $exe) {
  Write-Host "Could not find $($titles[$Name]) after installing it. Open a new PuxCode terminal, or run .\puxcode again." -ForegroundColor Red
  return
}

$host.UI.RawUI.WindowTitle = $titles[$Name]
& $exe @Rest
