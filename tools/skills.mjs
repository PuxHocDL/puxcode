// The bundled skills (config/skills) and how puxcode installs them into an agent's skills folder: OpenCode's,
// and Claude Code's, Codex's and Antigravity's. All four read the same SKILL.md folders.
//
// Only skills under Apache 2.0 or MIT are installed. Every installed skill's description rides along in each
// request, so niche ones stay out unless PUXCODE_ALL_SKILLS=1. A folder is replaced only when puxcode put it there
// (it holds a .puxcode file), never when it is the user's own.

import fs from 'node:fs';
import path from 'node:path';

const OPTIONAL = new Set(['algorithmic-art', 'slack-gif-creator', 'canvas-design', 'brand-guidelines', 'theme-factory', 'internal-comms', 'academy-guide', 'discernment-nudge']);
const MARKER = '.puxcode';

/**
 * Copies the bundled skills into `dest`.
 * @returns {{ installed: string[], skipped: string[] }}
 */
export function installSkills(src, dest) {
  const base = fs.existsSync(path.join(src, 'skills')) ? path.join(src, 'skills') : src;
  const allSkills = process.env.PUXCODE_ALL_SKILLS === '1';
  const installed = [];
  const skipped = [];
  fs.mkdirSync(dest, { recursive: true });
  for (const name of fs.readdirSync(base)) {
    const from = path.join(base, name);
    const to = path.join(dest, name);
    const ours = fs.existsSync(path.join(to, MARKER));
    if (!fs.existsSync(path.join(from, 'SKILL.md'))) continue;
    if (OPTIONAL.has(name) && !allSkills) {
      if (ours) fs.rmSync(to, { recursive: true, force: true });
      skipped.push(`${name} (optional, set PUXCODE_ALL_SKILLS=1)`);
      continue;
    }
    const license = path.join(from, 'LICENSE.txt');
    const licenseText = fs.existsSync(license) ? fs.readFileSync(license, 'utf8') : '';
    if (!licenseText.includes('Apache License') && !licenseText.includes('MIT License')) {
      skipped.push(`${name} (no Apache/MIT license)`);
      continue;
    }
    if (fs.existsSync(to) && !ours) {
      skipped.push(`${name} (you have your own copy)`);
      continue;
    }
    fs.rmSync(to, { recursive: true, force: true });
    fs.cpSync(from, to, { recursive: true });
    fs.writeFileSync(path.join(to, MARKER), 'Installed by puxcode (Apache-2.0 / MIT).\n');
    installed.push(name);
  }
  return { installed, skipped };
}
