import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

test('syntax check: all shipped JS/MJS/CJS scripts parse cleanly', () => {
  const dirs = [
    path.join(ROOT, 'tools'),
    path.join(ROOT, 'tools', 'office-sdk'),
    path.join(ROOT, 'tools', 'workflow-visualizer'),
    path.join(ROOT, 'config', 'scripts'),
    path.join(ROOT, 'config', 'plugins'),
    path.join(ROOT, 'vscode-extension'),
  ];

  let checked = 0;
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (!/\.(mjs|cjs|js)$/.test(entry.name)) continue;
      const full = path.join(dir, entry.name);
      const res = spawnSync(process.execPath, ['--check', full], { encoding: 'utf8' });
      assert.equal(res.status, 0, `Syntax error in ${full}:\n${res.stderr}`);
      checked++;
    }
  }
  assert.ok(checked >= 10, `Expected >= 10 JS files checked, got ${checked}`);
});

test('desktop shortcut save failure lets PuxCode continue startup', { skip: process.platform !== 'win32' }, () => {
  const run = `
    $ErrorActionPreference = 'Stop'
    $launcher = [System.Management.Automation.Language.Parser]::ParseFile(
      (Join-Path $PWD 'puxcode.ps1'), [ref]$null, [ref]$null)
    $shortcutStep = $launcher.EndBlock.Statements | Where-Object {
      $_ -is [System.Management.Automation.Language.IfStatementAst] -and $_.Find({
        param($node)
        $node -is [System.Management.Automation.Language.CommandAst] -and
          $node.GetCommandName() -eq 'New-DesktopShortcut'
      }, $true)
    }
    if (-not $shortcutStep) { throw 'Desktop shortcut step was not found' }
    function Write-Step($text) { Write-Host $text }
    function Write-Note($text) { Write-Host $text }
    function New-DesktopShortcut {
      $missingDesktop = Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid().ToString())
      $shell = New-Object -ComObject WScript.Shell
      $shortcut = $shell.CreateShortcut((Join-Path $missingDesktop 'PuxCode.lnk'))
      $shortcut.TargetPath = Join-Path $env:WINDIR 'System32\\wscript.exe'
      $shortcut.Save()
    }
    Invoke-Expression $shortcutStep.Extent.Text
    Write-Output 'Startup continued'
  `;
  const res = spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(run, 'utf16le').toString('base64'),
  ], { cwd: ROOT, encoding: 'utf8', timeout: 15_000, windowsHide: true });
  assert.equal(res.status, 0, res.error?.message || res.stderr);
  assert.match(res.stderr + res.stdout, /Could not finish desktop shortcut setup/i);
  assert.match(res.stdout, /Startup continued/);
});

test('ponytail characterization: frontmatter & config behavior matches Rust port spec', () => {
  const { parseCommandFile, parseSkillFile } = require(
    path.join(ROOT, 'config', 'plugins', 'ponytail', 'ponytail-frontmatter.cjs'),
  );
  const cfg = require(path.join(ROOT, 'config', 'plugins', 'ponytail', 'hooks', 'ponytail-config.js'));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'puxcode-pony-'));
  try {
    const cmdFile = path.join(tmpDir, 'cmd.md');
    fs.writeFileSync(cmdFile, '---\r\ndescription: Run review\r\n---\r\nReview the diff carefully.\r\n');
    const parsedCmd = parseCommandFile(cmdFile);
    assert.deepEqual(parsedCmd, { description: 'Run review', template: 'Review the diff carefully.' });

    const skillFile = path.join(tmpDir, 'SKILL.md');
    fs.writeFileSync(
      skillFile,
      '---\nname: ponytail\ndescription: >-\n  Lazy senior dev\n  ruleset\nargument-hint: [level]\n---\nBody text\n',
    );
    const parsedSkill = parseSkillFile(skillFile);
    assert.equal(parsedSkill.name, 'ponytail');
    assert.equal(parsedSkill.description, 'Lazy senior dev ruleset');
    assert.equal(parsedSkill.body, 'Body text\n');

    assert.equal(cfg.normalizeMode('  ULTRA '), 'ultra');
    assert.equal(cfg.normalizeMode('review'), null);
    assert.equal(cfg.normalizePersistedMode('review'), 'review');
    assert.equal(cfg.isDeactivationCommand('Stop Ponytail!!!'), true);
    assert.equal(cfg.isDeactivationCommand('add a normal mode toggle'), false);
    assert.equal(cfg.isShellSafe('C:\\Users\\Phuc Nguyen\\Desktop\\puxcode'), true);
    assert.equal(cfg.isShellSafe('C:\\bad;rm -rf /'), false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('bundled skills & vscode-extension manifest validation', () => {
  const skillsDir = path.join(ROOT, 'config', 'skills');
  const skillFolders = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((d) => d.isDirectory());
  assert.ok(skillFolders.length >= 30, `Expected >= 30 bundled skills, found ${skillFolders.length}`);

  for (const dir of skillFolders) {
    const skillMd = path.join(skillsDir, dir.name, 'SKILL.md');
    const lic = path.join(skillsDir, dir.name, 'LICENSE.txt');
    assert.ok(fs.existsSync(skillMd), `Missing SKILL.md in ${dir.name}`);
    assert.ok(fs.existsSync(lic), `Missing LICENSE.txt in ${dir.name}`);
    const licText = fs.readFileSync(lic, 'utf8');
    assert.ok(
      licText.includes('MIT License') || licText.includes('Apache License'),
      `Skill ${dir.name} LICENSE.txt must be MIT or Apache-2.0`,
    );
  }

  const extPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'vscode-extension', 'package.json'), 'utf8'));
  assert.equal(extPkg.name, 'puxcode');
  assert.ok(extPkg.contributes?.viewsContainers?.secondarySidebar?.length > 0, 'Secondary sidebar container configured');
  assert.ok(fs.existsSync(path.join(ROOT, 'vscode-extension', extPkg.icon)), 'Extension icon exists');
});

test('patches/opencode-v2.3.2.patch has no UTF-8 BOM and starts with valid diff header', () => {
  const patchPath = path.join(ROOT, 'patches', 'opencode-v2.3.2.patch');
  const buf = fs.readFileSync(patchPath);
  assert.ok(buf.length > 1000, 'Patch file should be non-empty');
  assert.notEqual(
    buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf,
    true,
    'Patch file must not start with UTF-8 BOM (breaks git apply)',
  );
  const head = buf.subarray(0, 64).toString('utf8');
  assert.match(head, /^diff --git /);
});

test('workflow-visualizer HTTP server serves /, /api/events, and /api/clear', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'puxcode-wf-http-'));
  const port = 43981;
  const serverPath = path.join(ROOT, 'tools', 'workflow-visualizer', 'server.mjs');
  const wfDir = path.join(tmpHome, 'opencode', 'workflow');
  fs.mkdirSync(wfDir, { recursive: true });
  fs.writeFileSync(
    path.join(wfDir, 'events.jsonl'),
    '{"id":"e1","tool":"read","category":"read","target":"index.ts","status":"ok","durationMs":9}\n',
    'utf8',
  );

  const proc = spawn(process.execPath, [serverPath], {
    env: { ...process.env, XDG_CONFIG_HOME: tmpHome, PUXCODE_WORKFLOW_PORT: String(port) },
    stdio: 'ignore',
    windowsHide: true,
  });

  try {
    let up = false;
    for (let i = 0; i < 20; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/events`);
        if (r.ok) {
          up = true;
          break;
        }
      } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    assert.equal(up, true, 'Workflow visualizer server should start on ephemeral port');

    const htmlRes = await fetch(`http://127.0.0.1:${port}/`);
    assert.equal(htmlRes.status, 200);
    assert.match(await htmlRes.text(), /AI Workflow Visualizer/);

    const ev1 = await (await fetch(`http://127.0.0.1:${port}/api/events`)).json();
    assert.equal(ev1.events.length, 1);
    assert.equal(ev1.events[0].tool, 'read');

    const clr = await (await fetch(`http://127.0.0.1:${port}/api/clear`, { method: 'POST' })).json();
    assert.equal(clr.ok, true);

    const ev2 = await (await fetch(`http://127.0.0.1:${port}/api/events`)).json();
    assert.equal(ev2.events.length, 0);
  } finally {
    proc.kill();
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
