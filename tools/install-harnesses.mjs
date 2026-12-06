#!/usr/bin/env node
// Sets up the providers' own coding agents next to PuxCode, so each runs its own harness with puxcode's extras:
//   - installs Claude Code, Codex and the Antigravity CLI (agy) when missing
//   - copies the bundled skills into each agent's skills folder
//   - adds puxcode's working agreement to each agent's global instructions, inside a marked block
//   - adds the MCP servers (Playwright, Context7, DeepWiki, sequential thinking) each agent lacks
//
//   node install-harnesses.mjs [--skills <dir>] [--agreement <file>]
//
// Never removes what the user set up: their own skills, instructions outside the marked block, and MCP servers with
// the same name stay as they are. Set PUXCODE_NO_AGENT_INSTALL=1 to configure only the agents already installed.
// Signing in stays with the user: each agent asks the first time it starts.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { installSkills } from './skills.mjs';

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS_SRC = path.resolve(arg('--skills') ?? path.join(ROOT, 'config', 'skills'));
const AGREEMENT = fs.readFileSync(path.resolve(arg('--agreement') ?? path.join(ROOT, 'config', 'HARNESS.md')), 'utf8').trim();
const HOME = os.homedir();
const APPDATA = process.env.APPDATA ?? path.join(HOME, 'AppData', 'Roaming');
const LOCALAPPDATA = process.env.LOCALAPPDATA ?? path.join(HOME, 'AppData', 'Local');
const CODEX_HOME = process.env.CODEX_HOME?.trim() || path.join(HOME, '.codex');
const CODEX_TOML = path.join(CODEX_HOME, 'config.toml');
const AGY_MCP = path.join(HOME, '.gemini', 'config', 'mcp_config.json');

const log = (msg) => console.log(`    ${msg}`);
const warn = (msg) => console.log(`    ! ${msg}`);

// npx is a .cmd on Windows, which an agent cannot start without a shell.
const npx = (...rest) => ['cmd', '/c', 'npx', '-y', ...rest];
const MCP = {
  playwright: { command: npx('@playwright/mcp@0.0.86', '--browser', 'msedge') },
  context7: { url: 'https://mcp.context7.com/mcp' },
  deepwiki: { url: 'https://mcp.deepwiki.com/mcp' },
  'sequential-thinking': { command: npx('@modelcontextprotocol/server-sequential-thinking@2.2.0') },
};

const AGENTS = [
  {
    id: 'claude',
    name: 'Claude Code',
    where: [path.join(HOME, '.local', 'bin', 'claude.exe'), path.join(APPDATA, 'npm', 'claude.cmd')],
    install: ['npm', ['install', '-g', '@anthropic-ai/claude-code']],
    skills: path.join(HOME, '.claude', 'skills'),
    instructions: path.join(HOME, '.claude', 'CLAUDE.md'),
    // User-scope servers live in ~/.claude.json under mcpServers.
    servers: () => Object.keys(readJson(path.join(HOME, '.claude.json'))?.mcpServers ?? {}),
    add: (name, server) =>
      server.url
        ? ['mcp', 'add', '--scope', 'user', '--transport', 'http', name, server.url]
        : ['mcp', 'add', '--scope', 'user', name, '--', ...server.command],
  },
  {
    id: 'codex',
    name: 'Codex',
    where: [path.join(APPDATA, 'npm', 'codex.cmd')],
    install: ['npm', ['install', '-g', '@openai/codex']],
    skills: path.join(CODEX_HOME, 'skills'),
    instructions: path.join(CODEX_HOME, 'AGENTS.md'),
    // Written into config.toml directly: `codex mcp add --url` starts an OAuth sign-in in the browser for servers
    // that offer one (Context7 does), though none of these need it.
    ...codexMcp(CODEX_TOML),
  },
  {
    id: 'agy',
    name: 'Antigravity CLI',
    where: [path.join(LOCALAPPDATA, 'agy', 'bin', 'agy.exe'), path.join(HOME, '.gemini', 'bin', 'agy.exe')],
    install: ['powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "irm 'https://antigravity.google/cli/install.ps1' | iex"]],
    skills: path.join(HOME, '.gemini', 'config', 'skills'),
    instructions: path.join(HOME, '.gemini', 'GEMINI.md'),
    // ~/.gemini/config/mcp_config.json, in the shape `agy mcp add` writes; written directly so no sign-in can start.
    ...jsonMcp(AGY_MCP, (server) =>
      server.url ? { disabled: false, serverUrl: server.url } : { command: server.command[0], args: server.command.slice(1), disabled: false },
    ),
  },
];

// Extra signed-in accounts for the agents that keep one sign-in each: a folder per account, used as CODEX_HOME or
// CLAUDE_CONFIG_DIR by harness.ps1 -Account, with the same skills, working agreement and MCP servers.
const ACCOUNT_ROOTS = { codex: path.join(HOME, '.codex-accounts'), claude: path.join(HOME, '.claude-accounts') };
const accountSetup = (id, dir) =>
  id === 'codex'
    ? { skills: path.join(dir, 'skills'), instructions: path.join(dir, 'AGENTS.md'), ...codexMcp(path.join(dir, 'config.toml')) }
    : {
        skills: path.join(dir, 'skills'),
        instructions: path.join(dir, 'CLAUDE.md'),
        // With CLAUDE_CONFIG_DIR set, Claude Code keeps its user-scope servers in <dir>/.claude.json.
        ...jsonMcp(path.join(dir, '.claude.json'), (server) =>
          server.url ? { type: 'http', url: server.url } : { type: 'stdio', command: server.command[0], args: server.command.slice(1), env: {} },
        ),
      };

// `--account codex:work` (from harness.ps1) creates or refreshes that one account's folder and exits.
const only = arg('--account');
if (only) {
  const [id, name] = only.split(':');
  if (!(id in ACCOUNT_ROOTS) || !/^[a-z0-9][a-z0-9-]{0,31}$/.test(name ?? '')) {
    console.error(`Unknown account "${only}": use codex:<name> or claude:<name>, with a-z, 0-9 and '-'.`);
    process.exit(1);
  }
  syncAccount(id, name);
  process.exit(0);
}

for (const agent of AGENTS) {
  let exe = find(agent);
  if (!exe && process.env.PUXCODE_NO_AGENT_INSTALL !== '1') {
    log(`${agent.name}: installing...`);
    const [cmd, cmdArgs] = agent.install;
    const result = run(cmd, cmdArgs, { inherit: true, timeout: 600_000 });
    exe = find(agent);
    if (!exe) warn(`${agent.name}: install failed (exit ${result.status ?? result.error?.message}); puxcode tries again next run`);
  }

  // Skills and instructions are plain files, so they are ready even before the agent is installed.
  const skills = installSkills(SKILLS_SRC, agent.skills);
  writeAgreement(agent.instructions);
  const mcp = exe ? addMcp(agent, exe) : [];

  log(`${agent.name.padEnd(16)}: ${exe ? 'ready' : 'not installed'} · ${skills.installed.length} skills → ${agent.skills}`);
  log(`${''.padEnd(16)}  instructions → ${agent.instructions}${mcp.length ? ` · MCP added: ${mcp.join(', ')}` : ''}`);

  const accounts = listAccounts(agent.id);
  accounts.forEach((name) => syncAccount(agent.id, name));
  if (accounts.length) log(`${''.padEnd(16)}  extra accounts: ${accounts.join(', ')}`);
}
log('Open one from PuxCode: the Harness pill, or /claude, /codex, /agy. Each asks you to sign in the first time.');

function listAccounts(id) {
  const root = ACCOUNT_ROOTS[id];
  if (!root || !fs.existsSync(root)) return [];
  return fs.readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
}

function syncAccount(id, name) {
  const setup = accountSetup(id, path.join(ACCOUNT_ROOTS[id], name));
  installSkills(SKILLS_SRC, setup.skills);
  writeAgreement(setup.instructions);
  const before = new Set(setup.servers());
  const missing = Object.entries(MCP).filter(([server]) => !before.has(server));
  if (missing.length) setup.save(missing);
}

// MCP servers kept as [mcp_servers.<name>] tables in a Codex config.toml.
function codexMcp(toml) {
  return {
    servers: () => [...readText(toml).matchAll(/^\[mcp_servers\.(?:"([^"]+)"|([^\].]+))\]/gm)].map((m) => m[1] ?? m[2]),
    save: (entries) => {
      const blocks = entries.map(([name, server]) =>
        server.url
          ? `[mcp_servers.${name}]\nurl = ${JSON.stringify(server.url)}\n`
          : `[mcp_servers.${name}]\ncommand = ${JSON.stringify(server.command[0])}\nargs = ${JSON.stringify(server.command.slice(1))}\n`,
      );
      const current = readText(toml);
      fs.mkdirSync(path.dirname(toml), { recursive: true });
      fs.writeFileSync(toml, `${current.trimEnd()}${current.trim() ? '\n\n' : ''}${blocks.join('\n')}`);
    },
  };
}

// MCP servers kept under mcpServers in a JSON file; `shape` turns one of ours into that file's entry.
function jsonMcp(file, shape) {
  return {
    servers: () => Object.keys(readJson(file)?.mcpServers ?? {}),
    save: (entries) => {
      const config = readJson(file) ?? {};
      config.mcpServers ??= {};
      entries.forEach(([name, server]) => {
        config.mcpServers[name] = shape(server);
      });
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
    },
  };
}

function find(agent) {
  const onPath = run('where.exe', [agent.id]).stdout.split(/\r?\n/).map((line) => line.trim()).find((line) => /\.(exe|cmd)$/i.test(line));
  return onPath ?? agent.where.find((candidate) => fs.existsSync(candidate));
}

// puxcode's agreement sits between markers, so a rerun replaces only its own block and keeps the user's text.
function writeAgreement(file) {
  const begin = '<!-- puxcode:begin (managed by puxcode; edits inside this block are replaced on the next run) -->';
  const end = '<!-- puxcode:end -->';
  const block = `${begin}\n${AGREEMENT}\n${end}`;
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^﻿/, '') : '';
  const pattern = /<!-- puxcode:begin[^>]*-->[\s\S]*?<!-- puxcode:end -->/;
  const next = pattern.test(current) ? current.replace(pattern, block) : current.trim() ? `${current.trimEnd()}\n\n${block}\n` : `${block}\n`;
  if (next === current) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
}

// Adds the servers the agent lacks, through its CLI (`add`) or straight into its config file (`save`). The agent's
// config, read again afterwards, decides what was added.
function addMcp(agent, exe) {
  const before = new Set(agent.servers());
  const missing = Object.entries(MCP).filter(([name]) => !before.has(name));
  if (!missing.length) return [];
  const output = new Map();
  if (agent.save) agent.save(missing);
  else missing.forEach(([name, server]) => output.set(name, run(exe, agent.add(name, server))));
  const after = new Set(agent.servers());
  missing
    .filter(([name]) => !after.has(name))
    .forEach(([name]) => {
      const result = output.get(name);
      warn(`${agent.name}: could not add MCP ${name}${result ? `: ${(result.stderr || result.stdout).trim().split('\n')[0]}` : ''}`);
    });
  return missing.map(([name]) => name).filter((name) => after.has(name));
}

function readText(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').replace(/^﻿/, '') : '';
}

function run(cmd, cmdArgs, options = {}) {
  // A .cmd shim (npm, codex.cmd) needs a shell. Its path may hold spaces ("C:\Users\Jane Doe\..."), so it is quoted;
  // none of the arguments here contain spaces or quotes. A bare name stays unquoted: cmd.exe resolves %~dp0 of a
  // quoted shim found on PATH against the current folder, so `"npm"` looks for npm-cli.js in the wrong place.
  const shell = /\.cmd$/i.test(cmd) || cmd === 'npm';
  const name = /[\\/\s]/.test(cmd) ? `"${cmd}"` : cmd;
  const result = spawnSync(shell ? `${name} ${cmdArgs.join(' ')}` : cmd, shell ? [] : cmdArgs, {
    encoding: 'utf8',
    shell,
    stdio: options.inherit ? 'inherit' : 'pipe',
    timeout: options.timeout ?? 120_000,
    windowsHide: true,
  });
  return { status: result.status, error: result.error, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
}

function readJson(file) {
  const text = readText(file);
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
