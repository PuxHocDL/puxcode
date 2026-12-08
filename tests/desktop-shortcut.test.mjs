import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('desktop shortcut supports redirected Unicode desktops and creates missing folders', { skip: process.platform !== 'win32' }, async (t) => {
  // Windows PowerShell must rebuild its module path instead of inheriting PowerShell 7's through Node.
  const shellEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PSMODULEPATH'));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'puxcode-shortcut-'));
  try {
    for (const name of ['Desktop', 'OneDrive - Trường ĐH CNTT - University of Information Technology/Desktop', 'Missing Desktop']) {
      await t.test(name, () => {
        const desktop = path.join(temp, name);
        if (name !== 'Missing Desktop') fs.mkdirSync(desktop, { recursive: true });
        const script = `
          $ErrorActionPreference = 'Stop'
          $ast = [System.Management.Automation.Language.Parser]::ParseFile(
            (Join-Path $PWD 'puxcode.ps1'), [ref]$null, [ref]$null)
          $fn = $ast.Find({ param($node)
            $node -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'New-DesktopShortcut'
          }, $true)
          $code = $fn.Extent.Text.Replace("[Environment]::GetFolderPath('Desktop')", '$env:PUXCODE_TEST_DESKTOP')
          Invoke-Expression $code
          $Root = $PWD.Path
          $Deps = Join-Path $env:PUXCODE_TEST_TEMP 'deps'
          function Start-Process { }
          $link = New-DesktopShortcut
          if (-not [IO.File]::Exists($link)) { throw 'Shortcut was not created' }
          # Inspect an ASCII-path copy because WScript also has trouble reading Unicode .lnk paths.
          $inspection = Join-Path $env:PUXCODE_TEST_TEMP 'inspect.lnk'
          [IO.File]::Copy($link, $inspection, $true)
          $saved = (New-Object -ComObject WScript.Shell).CreateShortcut($inspection)
          [pscustomobject]@{
            link = $link
            target = $saved.TargetPath
            arguments = $saved.Arguments
            directory = $saved.WorkingDirectory
            icon = $saved.IconLocation
          } | ConvertTo-Json -Compress
        `;
        const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
          cwd: ROOT, encoding: 'utf8', windowsHide: true, timeout: 15_000,
          env: { ...shellEnv, PUXCODE_TEST_DESKTOP: desktop, PUXCODE_TEST_TEMP: temp },
        });
        assert.equal(result.status, 0, result.error?.message || result.stderr || result.stdout);
        const saved = JSON.parse(result.stdout.trim());
        // Windows PowerShell's redirected console encoding can replace accented characters in stdout.
        assert.ok(fs.existsSync(path.join(desktop, 'PuxCode.lnk')));
        assert.equal(saved.target.toLowerCase(), path.join(process.env.WINDIR, 'System32', 'wscript.exe').toLowerCase());
        assert.equal(saved.arguments, `"${path.join(ROOT, 'launcher.vbs')}"`);
        assert.equal(saved.directory, ROOT);
        assert.match(saved.icon, /puxcode-[a-f0-9]{12}\.ico,0$/i);
      });
    }
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
