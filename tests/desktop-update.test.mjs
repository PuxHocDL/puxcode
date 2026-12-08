import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const windows = { skip: process.platform !== 'win32' };

function powershell(script, env = {}) {
  const result = spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64'),
  ], { cwd: ROOT, env: { ...process.env, ...env }, encoding: 'utf8', timeout: 30_000, windowsHide: true });
  assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
  return result.stdout.trim();
}

function git(cwd, ...args) {
  const result = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=Update test',
    '-c', 'user.email=update-test@example.invalid', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test('desktop update fast-forwards without losing local work', windows, async (t) => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'puxcode-update-'));
  try {
    const origin = path.join(temp, 'origin');
    fs.mkdirSync(origin);
    git(origin, 'init', '--initial-branch=main');
    fs.writeFileSync(path.join(origin, 'app.txt'), 'old app\n');
    fs.writeFileSync(path.join(origin, 'local.txt'), 'original\n');
    git(origin, 'add', '.');
    git(origin, 'commit', '-m', 'Initial fixture');
    const cases = ['clean', 'untracked', 'unrelated edit', 'conflicting edit', 'untracked collision', 'ahead'];
    const clones = new Map(cases.map((name) => {
      const clone = path.join(temp, name);
      git(temp, 'clone', '--quiet', origin, clone);
      return [name, clone];
    }));
    fs.writeFileSync(path.join(clones.get('untracked'), 'notes.txt'), 'keep notes\n');
    fs.writeFileSync(path.join(clones.get('unrelated edit'), 'local.txt'), 'keep local edits\n');
    fs.writeFileSync(path.join(clones.get('conflicting edit'), 'app.txt'), 'keep my app\n');
    fs.writeFileSync(path.join(clones.get('untracked collision'), 'new.txt'), 'keep my new file\n');
    const ahead = clones.get('ahead');
    fs.writeFileSync(path.join(ahead, 'local.txt'), 'unpublished work\n');
    git(ahead, 'add', '.');
    git(ahead, 'commit', '-m', 'Local work');
    fs.writeFileSync(path.join(origin, 'app.txt'), 'new app\n');
    fs.writeFileSync(path.join(origin, 'new.txt'), 'new upstream file\n');
    git(origin, 'add', '.');
    git(origin, 'commit', '-m', 'App update');
    const updated = git(origin, 'rev-parse', 'HEAD');

    for (const [name, clone] of clones) {
      await t.test(name, () => {
        const before = git(clone, 'rev-parse', 'HEAD');
        const pulled = Number(powershell(`
          $ErrorActionPreference = 'Stop'
          $ast = [System.Management.Automation.Language.Parser]::ParseFile(
            (Join-Path $PWD 'launcher.ps1'), [ref]$null, [ref]$null)
          $fn = $ast.Find({ param($node)
            $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Update-FromGitHub'
          }, $true)
          Invoke-Expression $fn.Extent.Text
          $Root = $env:PUXCODE_TEST_CLONE
          Update-FromGitHub
        `, { PUXCODE_TEST_CLONE: clone }));
        const safe = ['clean', 'untracked', 'unrelated edit'].includes(name);
        assert.equal(pulled, safe ? 1 : 0);
        assert.equal(git(clone, 'rev-parse', 'HEAD'), safe ? updated : before);
        if (name === 'untracked') assert.equal(fs.readFileSync(path.join(clone, 'notes.txt'), 'utf8'), 'keep notes\n');
        if (name === 'unrelated edit') assert.equal(fs.readFileSync(path.join(clone, 'local.txt'), 'utf8'), 'keep local edits\n');
        if (name === 'conflicting edit') assert.equal(fs.readFileSync(path.join(clone, 'app.txt'), 'utf8'), 'keep my app\n');
        if (name === 'untracked collision') assert.equal(fs.readFileSync(path.join(clone, 'new.txt'), 'utf8'), 'keep my new file\n');
      });
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});

test('desktop launcher waits for successful setup before reporting an app window as ready', windows, () => {
  const results = JSON.parse(powershell(`
    $ErrorActionPreference = 'Stop'
    $ast = [System.Management.Automation.Language.Parser]::ParseFile(
      (Join-Path $PWD 'launcher.ps1'), [ref]$null, [ref]$null)
    $branch = $ast.Find({ param($node)
      $node -is [System.Management.Automation.Language.IfStatementAst] -and
        $node.Clauses[0].Item1.Extent.Text -match 'Test-AppWindow'
    }, $true)
    $condition = [scriptblock]::Create($branch.Clauses[0].Item1.Extent.Text)
    function Test-AppWindow { return $script:windowOpen }
    $cases = @(
      @{ HasExited = $false; ExitCode = 0; Window = $true },
      @{ HasExited = $true; ExitCode = 1; Window = $true },
      @{ HasExited = $true; ExitCode = 0; Window = $false },
      @{ HasExited = $true; ExitCode = 0; Window = $true }
    )
    $results = foreach ($case in $cases) {
      $script:process = [pscustomobject]$case
      $script:windowOpen = $case.Window
      [bool](& $condition)
    }
    ConvertTo-Json -InputObject @($results) -Compress
  `));
  assert.deepEqual(results, [false, false, false, true]);
});
