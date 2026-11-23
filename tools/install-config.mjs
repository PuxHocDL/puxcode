#!/usr/bin/env node
// Installs puxcode's OpenCode configuration on this machine:
//   - quota and model scripts into ~/.config/opencode/scripts (real paths filled in)
//   - /free-models, /free-quota, ... into ~/.config/opencode/commands
//   - MCP servers (Playwright, Context7) merged into ~/.config/opencode/opencode.json
//   - Apache-2.0 skills from anthropics/skills into ~/.config/opencode/skills
//   - a working-agreement AGENTS.md (only when the user has none)
//
//   node install-config.mjs --freellmapi <freellmapi dir> --skills <anthropics/skills clone>
//
// Never overwrites what the user wrote: opencode.json is merged key by key, a skill is
// replaced only when puxcode installed it (it holds a .puxcode file), AGENTS.md only when absent.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FREELLMAPI = path.resolve(arg('--freellmapi') ?? path.join(ROOT, '.deps', 'freellmapi'));
const SKILLS_SRC = path.resolve(arg('--skills') ?? path.join(ROOT, 'config', 'skills'));
const OFFICE_SDK_DIR = path.resolve(arg('--office-sdk') ?? path.join(ROOT, 'tools', 'office-sdk'));
const WORKFLOW_VIS_DIR = path.resolve(arg('--workflow-vis') ?? path.join(ROOT, 'tools', 'workflow-visualizer'));
const RUST_BIN_DIR = path.resolve(arg('--rust-bin') ?? path.join(ROOT, 'rust', 'target', 'release'));

const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
const OPENCODE = path.join(configHome, 'opencode');
const SCRIPTS = path.join(OPENCODE, 'scripts');
const COMMANDS = path.join(OPENCODE, 'commands');
const SKILLS = path.join(OPENCODE, 'skills');
const PLUGINS = path.join(OPENCODE, 'plugins');
const slash = (p) => p.split(path.sep).join('/');

const log = (msg) => console.log(`    ${msg}`);
fs.mkdirSync(SCRIPTS, { recursive: true });
fs.mkdirSync(COMMANDS, { recursive: true });
fs.mkdirSync(PLUGINS, { recursive: true });

// 1. scripts + commands, with placeholders replaced by real paths
const render = (text) =>
  text
    .replaceAll('__FREELLMAPI_HOME__', slash(FREELLMAPI))
    .replaceAll('__SCRIPTS_DIR__', slash(SCRIPTS))
    .replaceAll('__PUXCODE_ROOT__', slash(ROOT))
    .replaceAll('__OFFICE_SDK_DIR__', slash(OFFICE_SDK_DIR))
    .replaceAll('__WORKFLOW_VIS_DIR__', slash(WORKFLOW_VIS_DIR))
    .replaceAll('__RUST_BIN_DIR__', slash(RUST_BIN_DIR));
for (const [from, to] of [[path.join(ROOT, 'config', 'scripts'), SCRIPTS], [path.join(ROOT, 'config', 'commands'), COMMANDS]]) {
  for (const name of fs.readdirSync(from)) {
    fs.writeFileSync(path.join(to, name), render(fs.readFileSync(path.join(from, name), 'utf8')));
  }
}
// Also install ponytail slash commands into ~/.config/opencode/commands
const ponytailCommands = path.join(ROOT, 'config', 'plugins', 'ponytail', 'commands');
if (fs.existsSync(ponytailCommands)) {
  for (const name of fs.readdirSync(ponytailCommands)) {
    if (name.endsWith('.md')) {
      fs.copyFileSync(path.join(ponytailCommands, name), path.join(COMMANDS, name));
    }
  }
}
log(`scripts  → ${SCRIPTS}`);
log(`commands → ${COMMANDS}`);

// 1b. OpenCode V2 plugins (Ponytail, Slim-Context, Project-Memory, Git-Memory, Skill-Management)
const PLUGINS_SRC = path.join(ROOT, 'config', 'plugins');
if (fs.existsSync(PLUGINS_SRC)) {
  const installedPlugins = [];
  for (const entry of fs.readdirSync(PLUGINS_SRC, { withFileTypes: true })) {
    const src = path.join(PLUGINS_SRC, entry.name);
    const dest = path.join(PLUGINS, entry.name);
    if (entry.isDirectory()) {
      fs.rmSync(dest, { recursive: true, force: true });
      fs.cpSync(src, dest, { recursive: true });
      installedPlugins.push(entry.name);
    } else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.ts'))) {
      fs.writeFileSync(dest, render(fs.readFileSync(src, 'utf8')));
      installedPlugins.push(path.basename(entry.name, path.extname(entry.name)));
    }
  }
  log(`plugins  : ${installedPlugins.join(', ')} → ${PLUGINS}`);
}

// Files earlier puxcode versions installed and no longer ship (the quota web server: the Quota tab
// now embeds FreeLLMAPI's own dashboard).
for (const stale of [path.join(COMMANDS, 'quota-web.md'), path.join(SCRIPTS, 'freellmapi-quota-web.mjs')]) {
  if (!fs.existsSync(stale)) continue;
  fs.rmSync(stale);
  log(`removed  ${stale}`);
}

// 2. MCP servers, merged into opencode.json (every other key stays as it is)
const CONFIG = path.join(OPENCODE, 'opencode.json');
let config = { $schema: 'https://opencode.ai/config.json' };
if (fs.existsSync(CONFIG)) {
  try {
    config = JSON.parse(fs.readFileSync(CONFIG, 'utf8').replace(/^﻿/, ''));
  } catch {
    console.error(`    ✗ ${CONFIG} is not valid JSON; skipping MCP (fix the file and run puxcode again).`);
    config = undefined;
  }
}
if (config) {
  const MCP = {
    // Drives a real browser (open pages, click, screenshot). Edge ships with every Windows.
    playwright: { type: 'local', command: ['npx', '-y', '@playwright/mcp@0.0.86', '--browser', 'msedge'] },
    // Current documentation for libraries.
    context7: { type: 'remote', url: 'https://mcp.context7.com/mcp' },
    // Ask questions about any public GitHub repository and read its generated wiki. No key needed.
    deepwiki: { type: 'remote', url: 'https://mcp.deepwiki.com/mcp' },
    // Step-by-step reasoning scratchpad for hard problems.
    'sequential-thinking': { type: 'local', command: ['npx', '-y', '@modelcontextprotocol/server-sequential-thinking@2.2.0'] },
  };
  config.mcp ??= {};
  const added = Object.entries(MCP).filter(([name]) => !(name in config.mcp));
  added.forEach(([name, value]) => (config.mcp[name] = value));
  let changed = added.length > 0;

  // Token & memory optimization defaults (only set when user has not configured them)
  if (!config.compaction) {
    config.compaction = { auto: true, background: true, buffer: '20%', keep: { tokens: 12000 } };
    changed = true;
  }
  if (!config.tool_output) {
    config.tool_output = { max_lines: 1200, max_bytes: 36864 };
    changed = true;
  }
  // Keep standard tools (shell, read, edit, write, grep, glob) as direct top-level tools
  // instead of hiding them inside experimental full_codemode (`execute`), which confuses free models.
  config.experimental ??= {};
  if (config.experimental.full_codemode !== false) {
    config.experimental.full_codemode = false;
    changed = true;
  }

  // Antigravity (Google's IDE): sign in with Google accounts, several at once, via the community plugin.
  // Pinned; skipped when the user already lists any version of it. Sign in with `opencode auth login google`.
  config.plugins ??= [];
  if (!config.plugins.some((p) => String(typeof p === 'string' ? p : p?.package).startsWith('opencode-antigravity-auth'))) {
    config.plugins.push('opencode-antigravity-auth@2.1.2');
    changed = true;
  }

  if (changed) {
    if (fs.existsSync(CONFIG)) fs.copyFileSync(CONFIG, `${CONFIG}.bak`);
    fs.writeFileSync(CONFIG, JSON.stringify(config, null, 2) + '\n');
  }
  log(`MCP      : ${Object.keys(MCP).join(', ')}${added.length ? '' : ' (already set)'}`);
  log(`provider : Antigravity (opencode-antigravity-auth); sign in with: opencode auth login google`);
}

// 3. skills: every skill in config/skills whose LICENSE.txt is Apache 2.0 or MIT
if (SKILLS_SRC && fs.existsSync(SKILLS_SRC)) {
  const base = fs.existsSync(path.join(SKILLS_SRC, 'skills')) ? path.join(SKILLS_SRC, 'skills') : SKILLS_SRC;
  fs.mkdirSync(SKILLS, { recursive: true });
  const installed = [];
  const skipped = [];
  // Every installed skill's description rides along in each request, so niche ones stay out unless asked for.
  const OPTIONAL = new Set(['algorithmic-art', 'slack-gif-creator', 'canvas-design', 'brand-guidelines', 'theme-factory', 'internal-comms', 'academy-guide', 'discernment-nudge']);
  const allSkills = process.env.PUXCODE_ALL_SKILLS === '1';
  for (const name of fs.readdirSync(base)) {
    const src = path.join(base, name);
    if (OPTIONAL.has(name) && !allSkills) {
      const old = path.join(SKILLS, name);
      if (fs.existsSync(path.join(old, '.puxcode'))) fs.rmSync(old, { recursive: true, force: true });
      skipped.push(`${name} (optional, set PUXCODE_ALL_SKILLS=1)`);
      continue;
    }
    const license = path.join(src, 'LICENSE.txt');
    if (!fs.existsSync(path.join(src, 'SKILL.md'))) continue;
    const licenseText = fs.existsSync(license) ? fs.readFileSync(license, 'utf8') : '';
    if (!licenseText.includes('Apache License') && !licenseText.includes('MIT License')) {
      skipped.push(`${name} (no Apache/MIT license)`);
      continue;
    }
    const dest = path.join(SKILLS, name);
    if (fs.existsSync(dest) && !fs.existsSync(path.join(dest, '.puxcode'))) {
      skipped.push(`${name} (you have your own copy)`);
      continue;
    }
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(src, dest, { recursive: true });
    fs.writeFileSync(path.join(dest, '.puxcode'), 'Installed by puxcode (Apache-2.0 / MIT).\n');
    installed.push(name);
  }
  log(`skills   : ${installed.length} → ${SKILLS}`);
  log(`           ${installed.join(', ')}`);
  if (skipped.length) log(`  skipped: ${skipped.join(', ')}`);
}

// 4. global AGENTS.md (replace only if absent or previously installed by puxcode)
const AGENTS = path.join(OPENCODE, 'AGENTS.md');
const AGENTS_MARKER = path.join(OPENCODE, '.puxcode-agents');
const bundledAgents = fs.readFileSync(path.join(ROOT, 'config', 'AGENTS.md'), 'utf8');
if (fs.existsSync(AGENTS) && !fs.existsSync(AGENTS_MARKER) && !fs.readFileSync(AGENTS, 'utf8').startsWith('# Working agreement\n\nThese instructions apply to every project.')) {
  log('AGENTS.md: you already have a custom one, left as is');
} else {
  fs.writeFileSync(AGENTS, bundledAgents);
  fs.writeFileSync(AGENTS_MARKER, 'Installed by puxcode.\n');
  log(`AGENTS.md → ${AGENTS}`);
}
