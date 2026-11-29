# puxcode

One command for a coding agent that runs on **free LLMs**:

- **[FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi)** pools the free tiers of dozens of providers (Gemini, Groq, Cerebras, OpenRouter…) behind one API and switches models when one runs out of quota.
- **[Jer-y/copilot-proxy](https://github.com/Jer-y/copilot-proxy)** turns your VS Code GitHub Copilot subscription into a local OpenAI + Anthropic compatible API server (`http://127.0.0.1:4399` supporting `/v1/chat/completions`, `/v1/responses`, and `/v1/messages` with multi-account routing, streaming, and WebSocket) and plugs every Copilot model (`claude-sonnet-4.5`, `claude-opus-4.6`, `gpt-5`, `gpt-5-codex`, `gpt-4.1`, `gemini-2.5-pro`, `o3-mini`…) straight into PuxCode.
- **[Antigravity](https://github.com/NoeFabris/opencode-antigravity-auth)** (Google's IDE) through the community `opencode-antigravity-auth` plugin, pinned and installed by puxcode. Sign in with `opencode auth login google` and pick **Google OAuth (Antigravity)**; several Google accounts can be added and rotated, and `/antigravity` shows them. It is an unofficial client: Google may restrict accounts that use it, so prefer an account you can afford to lose.
- **Extra accounts for any API-key provider** (OpenAI, Anthropic, Google, OpenRouter, Groq… any [models.dev](https://models.dev) provider): list them in `~/.config/opencode/puxcode-accounts.json` and run `.\puxcode`. Each account becomes its own provider in the model picker, e.g. `openai-work` and `openai-alt`, so they work side by side. The file holds API keys and lives outside the repo.

  ```json
  { "accounts": [
      { "provider": "openai", "name": "work", "apiKey": "sk-..." },
      { "provider": "openai", "name": "alt", "apiKey": "sk-...", "models": ["gpt-4.1"] }
  ] }
  ```

  `models` limits the list (OpenRouter alone has hundreds), `baseURL` overrides the endpoint, and an account removed from the file is removed from the picker. Providers that sign in with OAuth (ChatGPT, Claude Pro) keep OpenCode's own *Add account*, which stores several but uses one at a time.
- **PuxCode**, a real Windows desktop app: [OpenCode](https://github.com/sst/opencode) Desktop 2.3.2 (Electron), rebuilt from source under its own name and a pixel Poké Ball icon, with these additions:
  - **Pixel partner theme**: a Pokédex color theme, pixel type on the app's chrome, chat and composer framed like a handheld RPG text box, and a partner Pokémon that answers beside you and hops above the new-session wordmark. Pick it from the partner pill or `/partner`: all 1025 species (#1–1025, Gen 9 included) plus 132 Mega, Gigantamax, Alolan, Galarian and Hisuian forms, filterable by generation (Gen 1–9) and form, with Pokédex numbers. The partner can **Mega Evolve** (kept until you revert) or **Dynamax**/**Gigantamax** for the agent's next three turns, each with a short pixel transformation scene.
  - **FreeLLMAPI**: a pill above the chat (or Ctrl+Alt+Q) that shows or hides FreeLLMAPI's own dashboard beside the conversation, with every model's quota, usage and keys.
  - **Pets**: up to 8 small Pokémon you pick walk along the top of the chat box beside the pills, hop, nap, dance and say things in speech bubbles. Click one for a random reaction (three quick clicks make it cross), right-click to let it go; the **Pets** pill, `/pets` or Ctrl+Alt+Z add, remove or hide them.
  - **Appearance**: a sun/moon button beside Search (Ctrl+Alt+T) toggles light and dark, and 15 extra color themes sit in Settings › Appearance.
  - **Add folder**: a pill above the chat that starts a new session in any folder you pick.
- **A desktop shortcut** with an animated loading screen (a random Pokémon greets you) that starts FreeLLMAPI and opens the PuxCode app.
- **Ponytail & Token Optimization** (built-in OpenCode V2 plugins):
  - **[Ponytail](https://github.com/DietrichGebert/ponytail)** (*"The best code is the code you never wrote"*): lazy senior dev ruleset injected at the active intensity (`lite`, `full`, `ultra`, `off`), cutting output tokens by ~45% and lines of code by ~53% while keeping tests and security intact. Includes `/ponytail`, `/ponytail-review`, `/ponytail-audit`, `/ponytail-debt`, `/ponytail-gain`.
  - **Slim Context** (adapted from [openslimedit](https://github.com/ASidorenkoCode/openslimedit) & [pangkas](https://github.com/sukirman1901/pangkas)): line-range edit expansion (`oldString: "55-64"`) so the model never has to echo long code blocks when editing, plus tuned automatic background compaction and tool-output truncation.
  - **Tool Guardrails (`tool-guardrails` plugin)**: disables experimental `full_codemode` trapping so `shell`, `read`, `edit`, `write`, `grep`, and `glob` remain direct top-level tools, automatically repairs hallucinated tool/parameter names across free models (`read_file` → `read`, `edit_file` → `edit`, `run_command` → `shell`, `filePath` → `path`, `old_string` → `oldString`), and keeps a compaction-proof tool cheat-sheet in context.
- **Persistent Memory Plugins & Tools**:
  - **Project Memory (`project_memory` tool & `/memory`)**: cross-session project memory and user profile store (`~/.config/opencode/memory/memories.json`, inspired by [opencode-mem](https://github.com/tickernelz/opencode-mem) & [open-mem](https://github.com/clopca/open-mem)) with automatic secret redaction and context recall on every session.
  - **Git Notes Memory (`git_notes_memory` tool)**: adapted from [opencode-git-memory](https://github.com/mcmunder/opencode-git-memory) — attaches and recalls technical decisions directly on Git commits (`refs/notes/opencode`) so memory travels with your branches.
  - **Skill Management (`skill_management` tool)**: from [opencode-skill-management](https://github.com/sogeisetsu/opencode-skill-management) — list, inspect, enable or disable installed skills dynamically.
- **Bundled Skills** (from [anthropics/skills](https://github.com/anthropics/skills), [obra/superpowers](https://github.com/obra/superpowers), [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail), [mattpocock/skills](https://github.com/mattpocock/skills) and [wshobson/agents](https://github.com/wshobson/agents); MIT / Apache-2.0). To save tokens, 8 niche skills (art, GIF, branding, themes, internal comms, Academy, discernment, canvas) stay out of every request unless you set `PUXCODE_ALL_SKILLS=1` before running puxcode: Test-Driven Development (TDD), systematic debugging, brainstorming, writing & executing plans, parallel subagent dispatching, git worktrees, code review, Word, Excel, PowerPoint, PDF, front-end design, MCP servers, web app testing…
- **MCP tools**: Playwright (drives a real browser) and Context7 (current library docs).
- **The providers' own agents, with their own harness**: [Claude Code](https://github.com/anthropics/claude-code), [Codex](https://github.com/openai/codex) and the [Antigravity CLI](https://antigravity.google) (`agy`). puxcode installs any that are missing and gives each the same skills, MCP servers and working agreement. The **Harness** pill (or `/claude`, `/codex`, `/agy`) opens one in a terminal tab beside the chat, in the session's folder. Each runs exactly as its provider ships it, on your own account and subscription; sign in the first time it starts. See [Provider agents](#provider-agents-claude-code-codex-antigravity).
- **AGENTS.md**: a working agreement that makes the agent read before it edits, verify before it claims done, save key discoveries to memory, and ask before anything hard to undo.

## Requirements

- Windows 10 or 11
- [Git](https://git-scm.com)
- [Node.js 22 LTS](https://nodejs.org) (20 to 24 work)
- About 5 GB of disk. The first install builds the app and takes 10–20 minutes, depending on your machine and connection.

`bun` is installed for you when it is missing.

## Run it

```powershell
git clone https://github.com/PuxHocDL/puxcode.git
cd puxcode
.\puxcode
```

Or double-click **`puxcode.cmd`**.

The first run installs everything into `.deps\` and builds the PuxCode app (`.deps\opencode\dist\desktop\app\PuxCode.exe`), then:

1. opens a **FreeLLMAPI** window (keep it open),
2. connects OpenCode to FreeLLMAPI,
3. prints a **setup checklist** and opens the FreeLLMAPI dashboard,
4. puts a **PuxCode** shortcut on your desktop,
5. opens the **PuxCode** app.

### Every day after that: the desktop shortcut

Double-click **PuxCode** on your desktop. A loading screen shows each step (updates, FreeLLMAPI, models, the app) while FreeLLMAPI starts in the background, then the PuxCode app opens. If FreeLLMAPI already runs, the app opens at once. If something fails, the loading screen shows the error with **Open log** and **Try again**.

FreeLLMAPI keeps running hidden after you close the app, so the next start is instant. Stop everything with `.\puxcode -Stop`.

Prefer the browser? `.\puxcode -Web` runs OpenCode web on http://127.0.0.1:4096 instead of the app.

## First-time setup

Right after installing, OpenCode only has a few slow no-key models. The checklist puxcode prints walks you through the rest; here it is in full.

1. **Create your FreeLLMAPI admin account.** Open http://localhost:5173 (puxcode opens it for you) and choose a username and password.
2. **Add free provider keys.** In the dashboard, open the **Keys** page and paste a key from each provider you want. Each is free and takes about a minute:

   | Provider | Get a key | Why |
   |---|---|---|
   | Google AI Studio | https://aistudio.google.com/apikey | strong models, large daily quota |
   | Groq | https://console.groq.com/keys | very fast |
   | Cerebras | https://cloud.cerebras.ai | fast, generous limits |
   | OpenRouter | https://openrouter.ai/settings/keys | many free models |

3. **Load the new models into OpenCode.** Run `.\puxcode` again. It reconnects OpenCode and loads every model your keys unlock. The checklist shows all four steps ticked when you are done.

Everyone uses their own keys. FreeLLMAPI encrypts them, and they never leave your machine.

## Using OpenCode

| | |
|---|---|
| **Add folder** pill, or `/folder` | Start a session in any folder |
| **Harness** pill, or `/claude`, `/codex`, `/agy` | Open Claude Code, Codex or the Antigravity CLI in a terminal tab, in this session's folder |
| **Partner** pill (its name), or `/partner` | Choose the Pokémon that answers beside you, or a random one; its menu also Mega Evolves, Dynamaxes or reverts it |
| `/mega`, `/dynamax` | Mega Evolve the partner, or Dynamax/Gigantamax it for three turns (run again to revert) |
| **FreeLLMAPI** pill, `/quota` or Ctrl+Alt+Q | Show or hide FreeLLMAPI's dashboard beside the chat: models, quota, usage, keys |
| **Usage** pill, `/usage` or Ctrl+Alt+U | Show or hide live usage bars at the bottom of the window for every major provider (GitHub Copilot, FreeLLMAPI, and any other configured provider) |
| **Pets** pill, `/pets` or Ctrl+Alt+Z | Add, remove or hide the pets on the chat box, or pick random ones |
| Sun/moon button beside Search, or Ctrl+Alt+T | Toggle light and dark mode |
| `/models` | Pick a model (from `freellmapi/*`, `copilot-proxy/*`, or `copilot-claude/*`: the same Claude models over the native Anthropic Messages route, with prompt caching) |
| `/copilot-models [--sync]` | List live GitHub Copilot models from `copilot-proxy` (add `--sync` to refresh `opencode.json`) |
| `/copilot-quota` | Show your GitHub Copilot plan and remaining quota snapshots |
| `/free-models` | List the FreeLLMAPI models that work right now |
| `/free-models-sync` | Refresh the FreeLLMAPI model list after adding keys |
| `/free-quota` | FreeLLMAPI quota as text |
| `/ponytail [lite \| full \| ultra \| off]` | Switch Ponytail lazy senior dev intensity level (default: `full`) |
| `/ponytail-review [target]` | Deep senior-dev review of current diff/branch (bugs, security, load, missing tests, bloat) |
| `/ponytail-audit [path]` | Whole-repo architecture, bug, security and bloat audit, ranked by priority |
| `/ponytail-debt` | List all `shortcut:` comments across the repo as a technical debt ledger |
| `/memory [query \| fact]` | View, search, or save persistent project memories and user preferences |
| `/commit [args]` | Group changes and create a clean Conventional Commit |
| `/rmslop` | Strip AI-generated code slop, dead code, and unnecessary boilerplate from recent changes |

Skills and MCP tools load on their own when a task needs them.

## Provider agents (Claude Code, Codex, Antigravity)

Every `.\puxcode` run sets these up; there is nothing to do by hand.

| | Installed with (when missing) | Skills | Working agreement | MCP servers |
|---|---|---|---|---|
| Claude Code (`claude`) | `npm install -g @anthropic-ai/claude-code` | `~\.claude\skills` | `~\.claude\CLAUDE.md` | `claude mcp add --scope user` |
| Codex (`codex`) | `npm install -g @openai/codex` | `~\.codex\skills` | `~\.codex\AGENTS.md` | `~\.codex\config.toml` |
| Antigravity CLI (`agy`) | Google's installer, `antigravity.google/cli/install.ps1` | `~\.gemini\config\skills` | `~\.gemini\GEMINI.md` | `~\.gemini\config\mcp_config.json` |

- The skills are the same bundled set OpenCode gets. A skill folder of your own with the same name is never replaced.
- The working agreement (`config\HARNESS.md`) sits between `<!-- puxcode:begin -->` and `<!-- puxcode:end -->` in each instructions file. A rerun replaces only that block; what you wrote around it stays.
- MCP servers: Playwright, Context7, DeepWiki and sequential thinking, added only when the agent has no server of that name.
- Each agent signs in with your own account the first time it starts: a Claude subscription or API key, ChatGPT or an OpenAI key, a Google account.
- The Harness pill runs `~\.config\opencode\scripts\harness.ps1 <claude|codex|agy>`, which installs a missing agent on the spot. Quitting the agent leaves a PowerShell prompt in the tab.
- `PUXCODE_NO_AGENT_INSTALL=1` sets up only the agents you already have.

## Options

```powershell
.\puxcode -CopilotAuth  # authenticate your VS Code GitHub Copilot via device flow and connect copilot-proxy
.\puxcode -CopilotAddAccount work -CopilotAccountType business  # sign in one more Copilot account; each one gets its own provider in the model picker (re-run with the same id to re-authenticate)
.\puxcode -Stop         # stop the PuxCode app, OpenCode web, FreeLLMAPI and Copilot Proxy
.\puxcode -Web          # OpenCode web in the browser instead of the desktop app
.\puxcode -Rebuild      # reinstall dependencies and rebuild OpenCode and the app
.\puxcode -InstallOnly  # install and configure, start nothing
.\puxcode -NoBrowser    # do not open the app or the browser
.\puxcode -NoShortcut   # do not create the desktop shortcut
.\puxcode -Headless     # what the shortcut runs: nothing visible, logs in .deps\
```

## Ports and files

| | Address |
|---|---|
| PuxCode app | `.deps\opencode\dist\desktop\app\PuxCode.exe` (runs its own OpenCode background service) |
| OpenCode web (`-Web`) | http://127.0.0.1:4096 (password in `.deps\opencode-password.txt`) |
| FreeLLMAPI API | http://localhost:3001 |
| FreeLLMAPI dashboard | http://localhost:5173 |
| GitHub Copilot Proxy | http://127.0.0.1:4399 (`/v1/chat/completions`, `/v1/responses`, `/v1/messages`, `/diagnostics`) |

Everything listens on your machine only. OpenCode's configuration lives in `%USERPROFILE%\.config\opencode\`. puxcode only **adds** to it (MCP servers, commands, skills) and never removes your own settings. `AGENTS.md` is created only when you have none.

## VS Code extension

`vscode-extension/` adds **PuxCode: Start / Start Web UI / Sign in to GitHub Copilot / Stop** to the command palette. Build it with `npx @vscode/vsce package` inside that folder and publish with `npx @vscode/vsce publish`.

## Troubleshooting

- **"Port 3001 is taken by another FreeLLMAPI"**: another FreeLLMAPI copy is running. Close its window and run `.\puxcode` again.
- **The app does not open from a terminal inside VS Code**: VS Code sets `ELECTRON_RUN_AS_NODE`, which turns `PuxCode.exe` into plain Node. puxcode and the shortcut clear it; when starting the exe by hand, clear it first or use the shortcut.
- **(-Web) The OpenCode page asks for a password**: paste the one in `.deps\opencode-password.txt`, or run `.\puxcode -Web` again to open the signed-in link.
- **The FreeLLMAPI tab asks you to sign in**: it keeps its own sign-in, separate from a browser tab on the dashboard. Sign in once with your FreeLLMAPI account.
- **The FreeLLMAPI tab is blank**: FreeLLMAPI is not running. Start PuxCode again.
- **"Invalid API key" in a chat**: OpenCode holds an old FreeLLMAPI key. Starting PuxCode fixes it on its own (`tools\sync-opencode-credential.mjs`), so start it again.
- **The shortcut's loading screen shows an error**: click **Open log**, or read `.deps\puxcode.log` and `.deps\freellmapi.log`.

## Uninstall

```powershell
.\puxcode -Stop
```

Close the FreeLLMAPI window and delete the `puxcode` folder. To remove the configuration too, delete the folders in `%USERPROFILE%\.config\opencode\skills\` that contain a `.puxcode` file, and the `freellmapi`, `playwright` and `context7` entries in `opencode.json`. For the provider agents, delete the `.puxcode` skill folders in their skills folders and the `puxcode:begin` … `puxcode:end` block in their instructions files (see [Provider agents](#provider-agents-claude-code-codex-antigravity)); uninstall an agent itself with `npm uninstall -g @anthropic-ai/claude-code` or `@openai/codex`.

## Repository layout

```
puxcode.cmd / puxcode.ps1   installer and launcher
launcher.vbs / launcher.ps1 desktop shortcut: loading screen, then the PuxCode app window
assets/                     PuxCode icon, Pixelify Sans font (OFL), pokimg Pokémon sprites, sprite-manifest.json
patches/                    OpenCode 2.3.2 patch (FreeLLMAPI and Add folder plugins, PuxCode branding and desktop identity, Windows fixes)
config/scripts/             model filter, quota as text, harness.ps1 (starts Claude Code, Codex or agy)
config/HARNESS.md           working agreement for Claude Code, Codex and agy
config/commands/            /free-models, /free-quota, /memory, /commit, /rmslop, /ponytail…
config/plugins/             OpenCode V2 plugins: ponytail, slim-context, tool-guardrails, project-memory, git-memory, skill-management
config/skills/              bundled skills (Ponytail, Superpowers TDD/debugging/planning/review, Anthropic Office/PDF/MCP/Web)
config/AGENTS.md            working agreement for the agent
tools/                      config installer, provider agents installer (install-harnesses.mjs), OpenCode ↔ FreeLLMAPI connection and key sync, setup status
```

FreeLLMAPI and OpenCode versions are pinned in `puxcode.ps1`.

## Credits

- Pokémon sprites come from [FuzzyGrim/pokimg](https://github.com/FuzzyGrim/pokimg) (`assets\pokimg`, #1–898). Hisui species and the Mega, Gigantamax and regional forms come from [msikma/pokesprite](https://github.com/msikma/pokesprite), and Gen 9 from [Pokémon Showdown](https://play.pokemonshowdown.com/sprites/gen5/) (Smogon Sprite Project). `tools/fetch-sprites.mjs` downloads them into `.deps\sprites` on each machine (listed in `assets\sprite-manifest.json`, regenerated with `node tools/sprite-manifest.mjs`); they are never committed. Pokémon and the Poké Ball are trademarks of Nintendo, Game Freak and The Pokémon Company; this is a private, non-commercial fan setup.
- [Pixelify Sans](https://github.com/eifetx/Pixelify-Sans) by the Pixelify Sans Project Authors, under the SIL Open Font License (`assets\fonts\OFL.txt`).

## Limits

- Free models are not paid models: slower, sometimes rate-limited, and weaker late in the day once the best models run out of quota.
- Windows only for now.
