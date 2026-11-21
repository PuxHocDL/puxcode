#!/usr/bin/env node
// Cài phần cấu hình OpenCode của puxcode vào máy người dùng:
//   - scripts quota/model vào ~/.config/opencode/scripts (điền đường dẫn thật)
//   - lệnh /free-models, /free-quota, ... vào ~/.config/opencode/commands
//   - MCP (Playwright, Context7) gộp vào ~/.config/opencode/opencode.json
//   - skills Apache-2.0 từ anthropics/skills vào ~/.config/opencode/skills
//   - AGENTS.md hướng dẫn làm việc (chỉ khi người dùng chưa có)
//
//   node install-config.mjs --freellmapi <thư mục freellmapi> --skills <bản clone anthropics/skills>
//
// Không ghi đè cấu hình người dùng tự viết: opencode.json được gộp từng khóa, skill
// chỉ thay khi thư mục đó do puxcode cài (có file .puxcode), AGENTS.md chỉ tạo khi chưa có.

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
const SKILLS_SRC = arg('--skills') && path.resolve(arg('--skills'));

const configHome = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), '.config');
const OPENCODE = path.join(configHome, 'opencode');
const SCRIPTS = path.join(OPENCODE, 'scripts');
const COMMANDS = path.join(OPENCODE, 'commands');
const SKILLS = path.join(OPENCODE, 'skills');
const slash = (p) => p.split(path.sep).join('/');

const log = (msg) => console.log(`  ${msg}`);
fs.mkdirSync(SCRIPTS, { recursive: true });
fs.mkdirSync(COMMANDS, { recursive: true });

// 1. scripts + commands, với placeholder thay bằng đường dẫn thật
const render = (text) => text.replaceAll('__FREELLMAPI_HOME__', slash(FREELLMAPI)).replaceAll('__SCRIPTS_DIR__', slash(SCRIPTS));
for (const [from, to] of [[path.join(ROOT, 'config', 'scripts'), SCRIPTS], [path.join(ROOT, 'config', 'commands'), COMMANDS]]) {
  for (const name of fs.readdirSync(from)) {
    fs.writeFileSync(path.join(to, name), render(fs.readFileSync(path.join(from, name), 'utf8')));
  }
}
log(`scripts → ${SCRIPTS}`);
log(`commands → ${COMMANDS}`);

// 2. MCP servers, gộp vào opencode.json (giữ nguyên mọi khóa khác)
const CONFIG = path.join(OPENCODE, 'opencode.json');
let config = { $schema: 'https://opencode.ai/config.json' };
if (fs.existsSync(CONFIG)) {
  try {
    config = JSON.parse(fs.readFileSync(CONFIG, 'utf8').replace(/^﻿/, ''));
  } catch {
    console.error(`  ✗ ${CONFIG} không phải JSON hợp lệ, bỏ qua bước MCP (sửa file rồi chạy lại puxcode).`);
    config = undefined;
  }
}
if (config) {
  const MCP = {
    // Điều khiển trình duyệt (mở trang, bấm, chụp ảnh). Dùng Edge vì Windows luôn có sẵn.
    playwright: { type: 'local', command: ['npx', '-y', '@playwright/mcp@0.0.86', '--browser', 'msedge'] },
    // Tra tài liệu thư viện mới nhất.
    context7: { type: 'remote', url: 'https://mcp.context7.com/mcp' },
  };
  config.mcp ??= {};
  const added = Object.entries(MCP).filter(([name]) => !(name in config.mcp));
  added.forEach(([name, value]) => (config.mcp[name] = value));
  if (added.length) {
    if (fs.existsSync(CONFIG)) fs.copyFileSync(CONFIG, `${CONFIG}.bak`);
    fs.writeFileSync(CONFIG, JSON.stringify(config, null, 2) + '\n');
  }
  log(`MCP: ${Object.keys(MCP).join(', ')}${added.length ? '' : ' (đã có sẵn)'}`);
}

// 3. skills: mọi skill có LICENSE Apache 2.0
if (SKILLS_SRC) {
  const base = path.join(SKILLS_SRC, 'skills');
  fs.mkdirSync(SKILLS, { recursive: true });
  const installed = [];
  const skipped = [];
  for (const name of fs.readdirSync(base)) {
    const src = path.join(base, name);
    const license = path.join(src, 'LICENSE.txt');
    if (!fs.existsSync(path.join(src, 'SKILL.md'))) continue;
    if (!fs.existsSync(license) || !fs.readFileSync(license, 'utf8').includes('Apache License')) {
      skipped.push(name);
      continue;
    }
    const dest = path.join(SKILLS, name);
    if (fs.existsSync(dest) && !fs.existsSync(path.join(dest, '.puxcode'))) {
      skipped.push(`${name} (bạn đã có bản riêng)`);
      continue;
    }
    fs.rmSync(dest, { recursive: true, force: true });
    fs.cpSync(src, dest, { recursive: true });
    fs.writeFileSync(path.join(dest, '.puxcode'), 'Cài bởi puxcode từ github.com/anthropics/skills (Apache-2.0).\n');
    installed.push(name);
  }
  log(`skills (${installed.length}) → ${SKILLS}`);
  log(`  ${installed.join(', ')}`);
  if (skipped.length) log(`  bỏ qua: ${skipped.join(', ')}`);
}

// 4. AGENTS.md toàn cục
const AGENTS = path.join(OPENCODE, 'AGENTS.md');
if (fs.existsSync(AGENTS)) log('AGENTS.md: đã có, giữ nguyên');
else {
  fs.copyFileSync(path.join(ROOT, 'config', 'AGENTS.md'), AGENTS);
  log(`AGENTS.md → ${AGENTS}`);
}
