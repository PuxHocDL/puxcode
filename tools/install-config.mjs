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

const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
const OPENCODE = path.join(configHome, 'opencode');
const SCRIPTS = path.join(OPENCODE, 'scripts');
const COMMANDS = path.join(OPENCODE, 'commands');
const SKILLS = path.join(OPENCODE, 'skills');
const slash = (p) => p.split(path.sep).join('/');

const log = (msg) => console.log(`    ${msg}`);
fs.mkdirSync(SCRIPTS, { recursive: true });
fs.mkdirSync(COMMANDS, { recursive: true });

// 1. scripts + commands, with placeholders replaced by real paths
const render = (text) => text.replaceAll('__FREELLMAPI_HOME__', slash(FREELLMAPI)).replaceAll('__SCRIPTS_DIR__', slash(SCRIPTS));
for (const [from, to] of [[path.join(ROOT, 'config', 'scripts'), SCRIPTS], [path.join(ROOT, 'config', 'commands'), COMMANDS]]) {
  for (const name of fs.readdirSync(from)) {
    fs.writeFileSync(path.join(to, name), render(fs.readFileSync(path.join(from, name), 'utf8')));
  }
}
log(`scripts  → ${SCRIPTS}`);
log(`commands → ${COMMANDS}`);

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
  };
  config.mcp ??= {};
  const added = Object.entries(MCP).filter(([name]) => !(name in config.mcp));
  added.forEach(([name, value]) => (config.mcp[name] = value));
  if (added.length) {
    if (fs.existsSync(CONFIG)) fs.copyFileSync(CONFIG, `${CONFIG}.bak`);
    fs.writeFileSync(CONFIG, JSON.stringify(config, null, 2) + '\n');
  }
  log(`MCP      : ${Object.keys(MCP).join(', ')}${added.length ? '' : ' (already set)'}`);
}

// 3. skills: every skill whose LICENSE.txt is Apache 2.0
if (SKILLS_SRC && fs.existsSync(SKILLS_SRC)) {
  const base = fs.existsSync(path.join(SKILLS_SRC, 'skills')) ? path.join(SKILLS_SRC, 'skills') : SKILLS_SRC;
  fs.mkdirSync(SKILLS, { recursive: true });
  const installed = [];
  const skipped = [];
  for (const name of fs.readdirSync(base)) {
    const src = path.join(base, name);
    const license = path.join(src, 'LICENSE.txt');
    if (!fs.existsSync(path.join(src, 'SKILL.md'))) continue;
    if (!fs.existsSync(license) || !fs.readFileSync(license, 'utf8').includes('Apache License')) {
      skipped.push(`${name} (no Apache license)`);
      continue;
    }
    const dest = path.join(SKILLS, name);
    if (fs.existsSync(dest) && !fs.existsSync(path.join(dest, '.puxcode'))) {
      skipped.push(`${name} (you have your own copy)`);
      continue;
    }
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(src, dest, { recursive: true });
    fs.writeFileSync(path.join(dest, '.puxcode'), 'Installed by puxcode from github.com/anthropics/skills (Apache-2.0).\n');
    installed.push(name);
  }
  log(`skills   : ${installed.length} → ${SKILLS}`);
  log(`           ${installed.join(', ')}`);
  if (skipped.length) log(`  skipped: ${skipped.join(', ')}`);
}

// 4. global AGENTS.md
const AGENTS = path.join(OPENCODE, 'AGENTS.md');
if (fs.existsSync(AGENTS)) log('AGENTS.md: you already have one, left as is');
else {
  fs.copyFileSync(path.join(ROOT, 'config', 'AGENTS.md'), AGENTS);
  log(`AGENTS.md → ${AGENTS}`);
}
