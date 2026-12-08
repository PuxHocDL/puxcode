<p align="center">
  <a href="https://github.com/PuxHocDL/puxcode">
    <img src="assets/puxcode-512.png" width="140" height="140" alt="The PuxCode pixel Poké Ball">
  </a>
</p>

<h1 align="center">PuxCode</h1>

<p align="center">
  <img alt="platform: windows" src="https://img.shields.io/badge/platform-windows%2010%20%7C%2011-e3350d?style=flat&labelColor=111111">
  <img alt="opencode: 2.3.2" src="https://img.shields.io/badge/opencode-2.3.2-e3350d?style=flat&labelColor=111111">
  <img alt="node: 20 to 24" src="https://img.shields.io/badge/node-20%E2%80%9324-e3350d?style=flat&labelColor=111111">
  <img alt="harnesses: claude, codex, agy" src="https://img.shields.io/badge/harnesses-claude%20%C2%B7%20codex%20%C2%B7%20agy-e3350d?style=flat&labelColor=111111">
  <br>
  <img alt="models: free + copilot" src="https://img.shields.io/badge/models-free%20%2B%20copilot-e3350d?style=flat&labelColor=111111">
  <img alt="partners: 1025 + 132 forms" src="https://img.shields.io/badge/partners-1025%20%2B%20132%20forms-e3350d?style=flat&labelColor=111111">
  <img alt="repo: private fan project" src="https://img.shields.io/badge/repo-private%20fan%20project-e3350d?style=flat&labelColor=111111">
</p>

<p align="center">
  One command for a pixel Pokémon coding agent that runs on free LLMs, your Copilot plan, and the providers' own harnesses.
</p>

<p align="center">
  <b>Jump to:</b>
  <a href="#quick-start">Quick start</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#providers">Providers</a> ·
  <a href="#commands">Commands</a> ·
  <a href="#provider-agents">Provider agents</a> ·
  <a href="#troubleshooting">Troubleshooting</a>
</p>

## Quick start

On Windows 10 or 11 with [Git](https://git-scm.com) and [Node.js 22 LTS](https://nodejs.org) (20 to 24 work):

```powershell
git clone https://github.com/PuxHocDL/puxcode.git   # private: ask PuxHocDL for access
cd puxcode
.\puxcode                                          # or double-click puxcode.cmd
```

The first run installs everything into `.deps\` and builds the PuxCode app (`.deps\opencode\dist\desktop\app\PuxCode.exe`), then:

1. opens a **FreeLLMAPI** window (keep it open),
2. connects OpenCode to FreeLLMAPI,
3. prints a **setup checklist** and opens the FreeLLMAPI dashboard,
4. installs and sets up **Claude Code, Codex and the Antigravity CLI**,
5. puts a **PuxCode** shortcut on your desktop,
6. opens the **PuxCode** app.

After that, double-click **PuxCode** on your desktop every day. It keeps itself up to date: each start pulls new commits from GitHub (fast-forward only; unrelated local files are preserved, and unpublished commits pause updates), and when the code changed, from that pull or one of your own, it rebuilds before opening the app, closing an open PuxCode first if it has to.

> [!TIP]
> The first install takes 10–20 minutes and about 5 GB of disk, depending on your machine and connection. `bun` is installed for you when it is missing. Prefer the browser? `.\puxcode -Web` runs OpenCode web on http://127.0.0.1:4096 instead of the app.

> [!WARNING]
> The Antigravity models inside PuxCode come through `opencode-antigravity-auth`, an unofficial community client: Google may restrict accounts that use it, so prefer an account you can afford to lose.

## How it works

**One command, everything pinned.** `.\puxcode` clones FreeLLMAPI, copilot-proxy and OpenCode 2.3.2 at pinned versions, applies the PuxCode patch, builds the desktop app and installs the configuration. Running it again updates whatever changed and starts whatever is not running yet. Versions are pinned in `puxcode.ps1`, so everyone runs the same thing.

**Desktop updates.** The desktop app checks its PuxCode Git remote on startup and every 10 minutes. When new source is ready, choose **Install and restart** to apply it through the launcher and rebuild what changed. The desktop shortcut also checks for updates before opening the app. Unrelated local files are preserved; conflicting edits or unpublished commits pause installation. GitHub releases currently contain the VS Code extension (`.vsix`), so desktop updates use the repository code. Existing desktop builds need one source update (`git pull --ff-only`), then a launch through the shortcut to receive the in-app updater.

**Remove a duplicate provider.** In **Settings → Providers**, check the ID next to the provider name, choose **Remove**, and confirm. PuxCode removes that provider and its models from the server's catalog while preserving its sign-in. To restore it, remove its ID from `disabledProviderIDs` in the server's user `opencode.json` or `opencode.jsonc`.

**Free models first.** [FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi) pools the free tiers of dozens of providers (Gemini, Groq, Cerebras, OpenRouter…) behind one API and switches models when one runs out of quota. A **FreeLLMAPI** pill (or Ctrl+Alt+Q) shows its own dashboard beside the conversation, with every model's quota, usage and keys.

**Your Copilot plan, as an API.** [Jer-y/copilot-proxy](https://github.com/Jer-y/copilot-proxy) turns your VS Code GitHub Copilot subscription into a local OpenAI and Anthropic compatible server on `http://127.0.0.1:4399` (`/v1/chat/completions`, `/v1/responses`, `/v1/messages`, with multi-account routing, streaming and WebSocket). Every Copilot model (`claude-sonnet-4.5`, `claude-opus-4.6`, `gpt-5`, `gpt-5-codex`, `gpt-4.1`, `gemini-2.5-pro`, `o3-mini`…) shows up in PuxCode's model picker.

**Antigravity accounts.** The community [`opencode-antigravity-auth`](https://github.com/NoeFabris/opencode-antigravity-auth) plugin is pinned and installed for you. Sign in with `opencode auth login google` and pick **Google OAuth (Antigravity)**; several Google accounts can be added and rotated, and `/antigravity` shows them.

**Extra accounts for any API-key provider.** List OpenAI, Anthropic, Google, OpenRouter, Groq or any [models.dev](https://models.dev) provider in `~/.config/opencode/puxcode-accounts.json` and run `.\puxcode`. Each account becomes its own provider in the model picker, such as `openai-work` and `openai-alt`, so they work side by side. The file holds API keys and lives outside the repo.

```json
{ "accounts": [
    { "provider": "openai", "name": "work", "apiKey": "sk-..." },
    { "provider": "openai", "name": "alt", "apiKey": "sk-...", "models": ["gpt-4.1"] }
] }
```

`models` limits the list (OpenRouter alone has hundreds), `baseURL` overrides the endpoint, and an account removed from the file leaves the picker. Providers that sign in with OAuth (ChatGPT, Claude Pro) keep OpenCode's own *Add account*, which stores several but uses one at a time.

**Codex models in the chat.** If Codex is already signed in with ChatGPT, `.\puxcode` adds the visible models from its local `models_cache.json` to the **OpenAI** model picker and imports the login into OpenCode's credential store. This also reads extra accounts in `~/.codex-accounts/`; switch between them in OpenAI's account selector. Existing OpenAI accounts and model overrides stay in place. If an OpenAI account is already selected, select the imported **Codex** account to use your ChatGPT plan. No API key is needed. Run Codex once if its model cache is missing, then relaunch PuxCode.

**A real desktop app.** PuxCode is [OpenCode](https://github.com/sst/opencode) Desktop 2.3.2 (Electron), rebuilt from source under its own name and a pixel Poké Ball icon. A desktop shortcut shows an animated loading screen (a random Pokémon greets you) while FreeLLMAPI starts in the background; if something fails, it shows the error with **Open log** and **Try again**. FreeLLMAPI keeps running hidden after you close the app, so the next start is instant.

**A pixel partner.** A Pokédex color theme, pixel type on the app's chrome, and the chat and composer framed like a handheld RPG text box. A partner Pokémon answers beside you and hops above the new-session wordmark: all 1025 species (Gen 1–9) plus 132 Mega, Gigantamax, Alolan, Galarian and Hisuian forms, filterable by generation and form. It can **Mega Evolve** (kept until you revert) or **Dynamax**/**Gigantamax** for the agent's next three turns, each with a short transformation scene. Up to 8 **pets** walk along the chat box, hop, nap, dance and talk in speech bubbles; click one for a reaction (three quick clicks make it cross), right-click to let it go. A sun/moon button beside Search (Ctrl+Alt+T) toggles light and dark, and 15 more color themes sit in Settings › Appearance. The pills above the chat are icon-only squares (the name shows in a tooltip) and widen only to show a status, such as your Copilot usage. When a chat finishes, PuxCode plays an 8-bit Pokémon-style jingle and shows a system notification with your partner as its icon; change or turn off either in Settings > Notifications.

**The providers' own harnesses.** Choose OpenCode, Codex, Claude Agent or GitHub Copilot in the new-session composer, then send messages in PuxCode. Native agents run in the background with your local login. The first message fixes the harness for that session. Start a new session to switch. See [Provider agents](#provider-agents).

**Small token bills.** [Ponytail](https://github.com/DietrichGebert/ponytail) (*"The best code is the code you never wrote"*) injects a lazy senior dev ruleset at the active intensity (`lite`, `full`, `ultra`, `off`), cutting output tokens by about 45% and lines of code by about 53% while keeping tests and security. **Slim Context** (from [openslimedit](https://github.com/ASidorenkoCode/openslimedit) and [pangkas](https://github.com/sukirman1901/pangkas)) lets the model edit by line range (`oldString: "55-64"`) instead of echoing long code, and tunes background compaction and tool-output truncation. **Tool Guardrails** keeps `shell`, `read`, `edit`, `write`, `grep` and `glob` as direct tools, repairs tool and parameter names free models get wrong (`read_file` → `read`, `old_string` → `oldString`…), and keeps a compaction-proof tool cheat-sheet in context.

**PuxCode on your phone.** The **Phone** pill (or `/remote`) shows a QR code; scan it with the phone's camera and PuxCode opens in the phone's browser, signed in, with the same sessions, models and partner. The first time, turn on remote access in that dialog: the app's background service then gets an OpenTunnel HTTPS address (OpenCode's own remote access), reachable from anywhere. Each code works once and expires in a few minutes; only devices you pair can sign in. Keep the computer awake and PuxCode running while you use it from the phone. Turning remote access on or off restarts the background service, which stops agents that are running.

**Memory that travels.** `project_memory` (and `/memory`) keeps cross-session project memories and your preferences in `~/.config/opencode/memory/memories.json` (after [opencode-mem](https://github.com/tickernelz/opencode-mem) and [open-mem](https://github.com/clopca/open-mem)), with secrets redacted and relevant memories recalled every session. `git_notes_memory` (from [opencode-git-memory](https://github.com/mcmunder/opencode-git-memory)) attaches decisions to commits under `refs/notes/opencode`, so they move with your branches. `skill_management` (from [opencode-skill-management](https://github.com/sogeisetsu/opencode-skill-management)) lists, inspects, enables or disables skills.

**Skills and tools.** Bundled skills from [anthropics/skills](https://github.com/anthropics/skills), [obra/superpowers](https://github.com/obra/superpowers), [DietrichGebert/ponytail](https://github.com/DietrichGebert/ponytail), [mattpocock/skills](https://github.com/mattpocock/skills) and [wshobson/agents](https://github.com/wshobson/agents) (MIT and Apache-2.0): test-driven development, systematic debugging, brainstorming, writing and executing plans, parallel subagents, git worktrees, code review, Word, Excel, PowerPoint, PDF, front-end design, MCP servers, web app testing and more. To save tokens, 8 niche skills (art, GIF, branding, themes, internal comms, Academy, discernment, canvas) stay out unless you set `PUXCODE_ALL_SKILLS=1`. MCP servers: Playwright (drives a real browser), Context7 (current library docs), DeepWiki and sequential thinking. `AGENTS.md` is a working agreement: read before editing, verify before claiming done, save key discoveries to memory, ask before anything hard to undo.

## First-time setup

Right after installing, OpenCode only has a few slow no-key models. The checklist puxcode prints walks you through the rest:

1. **Create your FreeLLMAPI admin account.** Open http://localhost:5173 (puxcode opens it for you) and choose a username and password.
2. **Add free provider keys.** On the dashboard's **Keys** page, paste a key from each provider you want. Each is free and takes about a minute.
3. **Load the new models into OpenCode.** Run `.\puxcode` again. It reconnects OpenCode and loads every model your keys unlock; the checklist shows all four steps ticked.

| Provider | Get a key | Why |
|---|---|---|
| Google AI Studio | https://aistudio.google.com/apikey | strong models, large daily quota |
| Groq | https://console.groq.com/keys | very fast |
| Cerebras | https://cloud.cerebras.ai | fast, generous limits |
| OpenRouter | https://openrouter.ai/settings/keys | many free models |

Everyone uses their own keys. FreeLLMAPI encrypts them, and they never leave your machine.

## Providers

| Provider | How it connects | Usage bar |
|---|---|---|
| FreeLLMAPI | local server on `:3001`, keys on its dashboard | quota per model |
| GitHub Copilot | copilot-proxy on `:4399`, `.\puxcode -CopilotAuth` | plan and quota, one chip per account |
| Antigravity | `opencode-antigravity-auth`, `opencode auth login google` | quota per account |
| API-key accounts | `puxcode-accounts.json` | OpenRouter credit; others connected |
| Codex (ChatGPT plan) | **OpenAI** in the model picker or `/codex` for the native harness | 5-hour and weekly windows, reset times |

**FreeLLMAPI** needs no account beyond its dashboard. **Copilot**, **Antigravity** and **Codex** sign in with your own accounts. The usage bar (Ctrl+Alt+U) refreshes every 30 seconds.

## Commands

| Command | What it does |
|---|---|
| **Add folder** pill, `/folder` | Start a session in any folder |
| `/opencode`, `/codex`, `/claude`, `/copilot` | Choose a harness for a new chat |
| **Partner** pill, `/partner` | Choose the Pokémon that answers beside you, or a random one; its menu also Mega Evolves, Dynamaxes or reverts it |
| `/mega`, `/dynamax` | Mega Evolve the partner, or Dynamax/Gigantamax it for three turns (run again to revert) |
| **FreeLLMAPI** pill, `/quota`, Ctrl+Alt+Q | Show or hide FreeLLMAPI's dashboard beside the chat |
| **Usage** pill, `/usage`, Ctrl+Alt+U | Show or hide live usage bars for every provider |
| **Phone** pill, `/remote` | QR code that opens this PuxCode in your phone's browser |
| **+** in the usage bar | Sign in another Codex, Claude Code or Antigravity account |
| **Pets** pill, `/pets`, Ctrl+Alt+Z | Add, remove or hide the pets on the chat box |
| Sun/moon button, Ctrl+Alt+T | Toggle light and dark mode |
| `/models` | Pick a model (`freellmapi/*`, `copilot-proxy/*`, or `copilot-claude/*`: the same Claude models over the native Anthropic route, with prompt caching) |
| `/copilot-models [--sync]` | List live Copilot models (`--sync` refreshes `opencode.json`) |
| `/copilot-quota` | Your Copilot plan and remaining quota |
| `/free-models` | FreeLLMAPI models that work right now |
| `/free-models-sync` | Refresh the FreeLLMAPI model list after adding keys |
| `/free-quota` | FreeLLMAPI quota as text |
| `/ponytail [lite \| full \| ultra \| off]` | Switch Ponytail's intensity (default `full`) |
| `/ponytail-review [target]` | Senior-dev review of the current diff or branch |
| `/ponytail-audit [path]` | Whole-repo audit, ranked by priority |
| `/ponytail-debt` | Every `shortcut:` comment as a debt ledger |
| `/memory [query \| fact]` | View, search or save project memories and preferences |
| `/commit [args]` | Group changes into clean Conventional Commits |
| `/rmslop` | Strip AI slop, dead code and boilerplate from recent changes |
| `/prompt [task \| prompt \| file]` | Turn a task description into a structured XML prompt, or improve an existing one |

Skills and MCP tools load on their own when a task needs them.

## Provider agents

Every `.\puxcode` run sets these up; there is nothing to do by hand.

| Agent | Installed with (when missing) | Skills | Working agreement | MCP servers |
|---|---|---|---|---|
| Claude Code (`claude`) | `npm install -g @anthropic-ai/claude-code` | `~\.claude\skills` | `~\.claude\CLAUDE.md` | `claude mcp add --scope user` |
| Codex (`codex`) | `npm install -g @openai/codex` | `~\.codex\skills` | `~\.codex\AGENTS.md` | `~\.codex\config.toml` |
| Antigravity CLI (`agy`) | Google's installer, `antigravity.google/cli/install.ps1` | `~\.gemini\config\skills` | `~\.gemini\GEMINI.md` | `~\.gemini\config\mcp_config.json` |

**Engineering workflows.** Use `performance-optimization` to benchmark and profile application slowdowns, `deprecation-and-migration` to plan compatibility and rollback, and `context-optimization` to compare token budgets, cache reads, and task quality. These skills load on demand. They are adapted from [Addy Osmani's Agent Skills 0.6.18](https://github.com/addyosmani/agent-skills/tree/e997ac5b9a74eab332d5e9793bb38a38c8cfdd74) and [Agent Skills for Context Engineering](https://github.com/muratcankoylan/Agent-Skills-for-Context-Engineering/tree/9f062cad10b9d2d46c0aa4206b025be6bb5a85b1), both MIT licensed.

**Your own setup stays.** A skill folder of your own with the same name is never replaced. The working agreement (`config\HARNESS.md`) sits between `<!-- puxcode:begin -->` and `<!-- puxcode:end -->` in each instructions file, and a rerun replaces only that block. MCP servers (Playwright, Context7, DeepWiki, sequential thinking) are added only when the agent has none of that name.

**You sign in once.** Each agent asks for your own account the first time it starts: a Claude subscription or API key, ChatGPT or an OpenAI key, a Google account.

**Installation.** The launcher sets up missing agents. Set `PUXCODE_NO_AGENT_INSTALL=1` to set up only the agents you already have.

**GitHub Copilot harness.** Choose **GitHub Copilot CLI** under **Add account**, run `.\puxcode -CopilotHarnessLogin`, or choose **PuxCode: Sign in to GitHub Copilot Harness** in VS Code. Setup verifies that the signed-in account can access Copilot models. The **CLI** item in the usage bar shows the active account and its quota when available. Restart PuxCode after first-time setup. In VS Code, run **PuxCode: Stop Background Services**, wait for it to finish, then run **PuxCode: Reload**. Enter `/copilot` in a new chat. The model picker shows **Auto** and the models available to your Copilot CLI account. Use `/opencode` in a new chat to select an OpenCode provider such as Copilot Proxy. Copilot asks for tool approval in the chat.

**More than one account.** The **+** at the end of the usage bar (or **Add account** in a provider's details) signs in another account:

| Provider | Where the account lives | How it signs in |
|---|---|---|
| Codex | `~\.codex-accounts\<name>` (its `CODEX_HOME`) | Codex asks to sign in when it first starts in the terminal tab |
| Claude Code | `~\.claude-accounts\<name>` (its `CLAUDE_CONFIG_DIR`) | Claude Code asks to sign in when it first starts in the terminal tab |
| Antigravity | the plugin's pool, `antigravity-accounts.json` | `opencode auth login google` in a terminal tab; pick **Google OAuth (Antigravity)** |

Each account gets its own logo in the usage bar (a small letter marks which). **Open** in a Codex or Claude account's details selects that account for chat when the session can use it. Extra accounts share the same skills, MCP servers and working agreement, refreshed on every `.\puxcode` run. GitHub Copilot accounts use `.\puxcode -CopilotAddAccount`.

**Codex in the usage bar.** `config\scripts\codex-quota.mjs` asks Codex's own app-server (no tokens are read) what is left of the 5-hour and weekly windows, when each resets, and how many free resets you have, and caches the answer for 3 minutes.

## Options

```powershell
.\puxcode -CopilotAuth                                          # sign in to GitHub Copilot (device flow) and connect copilot-proxy
.\puxcode -CopilotAddAccount work -CopilotAccountType business  # one more Copilot account, its own provider (same id again re-authenticates)
.\puxcode -Stop                                                 # stop the app, OpenCode web, FreeLLMAPI and Copilot Proxy
.\puxcode -Web                                                  # OpenCode web in the browser instead of the app
.\puxcode -Rebuild                                              # reinstall dependencies and rebuild OpenCode and the app
.\puxcode -InstallOnly                                          # install and configure, start nothing
.\puxcode -NoBrowser                                            # do not open the app or the browser
.\puxcode -NoShortcut                                           # do not create the desktop shortcut
.\puxcode -Headless                                             # what the shortcut runs: nothing visible, logs in .deps\
```

## Ports and files

| | Address |
|---|---|
| PuxCode app | `.deps\opencode\dist\desktop\app\PuxCode.exe` (runs its own OpenCode background service) |
| OpenCode web (`-Web`) | http://127.0.0.1:4096 (password in `.deps\opencode-password.txt`) |
| FreeLLMAPI API | http://localhost:3001 |
| FreeLLMAPI dashboard | http://localhost:5173 |
| GitHub Copilot Proxy | http://127.0.0.1:4399 (`/v1/chat/completions`, `/v1/responses`, `/v1/messages`, `/diagnostics`) |
| Usage server (web and VS Code only) | http://127.0.0.1:4397 (`/usage`: the usage bar's quotas, answered only to local pages) |

Everything listens on your machine only. OpenCode's configuration lives in `%USERPROFILE%\.config\opencode\`. puxcode only **adds** to it (MCP servers, commands, skills) and never removes your own settings; `AGENTS.md` is created only when you have none.

**VS Code.** The [PuxCode extension](https://marketplace.visualstudio.com/items?itemName=puxpux.puxcode) (`vscode-extension/`) puts PuxCode in VS Code's Secondary Side Bar (`Ctrl+Alt+P`), with the usage bar and provider agents. It runs this clone's code, so pulling the repo updates it. Build it with `npx @vscode/vsce package` inside that folder; pushing a `v*.*.*` tag publishes it.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Port 3001 is taken by another FreeLLMAPI" | Another FreeLLMAPI copy is running. Close its window and run `.\puxcode` again. |
| The app does not open from a VS Code terminal | VS Code sets `ELECTRON_RUN_AS_NODE`, which turns `PuxCode.exe` into plain Node. puxcode and the shortcut clear it; clear it yourself when starting the exe by hand. |
| (`-Web`) The page asks for a password | Paste the one in `.deps\opencode-password.txt`, or run `.\puxcode -Web` again for the signed-in link. |
| The FreeLLMAPI tab asks you to sign in | It keeps its own sign-in, separate from a browser tab. Sign in once with your FreeLLMAPI account. |
| The FreeLLMAPI tab is blank | FreeLLMAPI is not running. Start PuxCode again. |
| "Invalid API key" in a chat | OpenCode holds an old FreeLLMAPI key. Starting PuxCode fixes it (`tools\sync-opencode-credential.mjs`). |
| `/codex` or `/claude` cannot find a model | Sign in to the agent and restart PuxCode. |
| The loading screen shows an error | Click **Open log**, or read `.deps\puxcode.log` and `.deps\freellmapi.log`. |

## Uninstall

```powershell
.\puxcode -Stop
```

Close the FreeLLMAPI window and delete the `puxcode` folder. To remove the configuration too, delete the folders in `%USERPROFILE%\.config\opencode\skills\` that contain a `.puxcode` file, and the `freellmapi`, `playwright` and `context7` entries in `opencode.json`. For the provider agents, delete the `.puxcode` skill folders in their skills folders and the `puxcode:begin` … `puxcode:end` block in their instructions files; uninstall an agent itself with `npm uninstall -g @anthropic-ai/claude-code` or `@openai/codex`.

## Repository layout

```
puxcode.cmd / puxcode.ps1   installer and launcher
launcher.vbs / launcher.ps1 desktop shortcut: pull updates, rebuild if needed (loading screen), then the PuxCode app window
assets/                     PuxCode icon, Pixelify Sans font (OFL), pokimg Pokémon sprites, sprite-manifest.json
patches/                    OpenCode 2.3.2 patch (plugins, PuxCode branding and desktop identity, Windows fixes)
config/scripts/             model filter, quota as text, codex-quota.mjs, harness.ps1 (starts Claude Code, Codex or agy)
config/commands/            /free-models, /free-quota, /memory, /commit, /rmslop, /prompt, /ponytail…
config/plugins/             OpenCode plugins: ponytail, slim-context, tool-guardrails, project-memory, git-memory, skill-management
config/skills/              bundled skills (Ponytail, Superpowers, Anthropic Office/PDF/MCP/Web…)
config/AGENTS.md            working agreement for OpenCode
config/HARNESS.md           working agreement for Claude Code, Codex and agy
tools/                      config and provider-agent installers, OpenCode ↔ FreeLLMAPI connection and key sync, setup status
```

## Limits

- Free models are not paid models: slower, sometimes rate-limited, and weaker late in the day once the best models run out of quota.
- Windows only for now.

## Credits

Pokémon sprites come from [FuzzyGrim/pokimg](https://github.com/FuzzyGrim/pokimg) (`assets\pokimg`, #1–898). Hisui species and the Mega, Gigantamax and regional forms come from [msikma/pokesprite](https://github.com/msikma/pokesprite), and Gen 9 from [Pokémon Showdown](https://play.pokemonshowdown.com/sprites/gen5/) (Smogon Sprite Project); `tools/fetch-sprites.mjs` downloads them into `.deps\sprites` on each machine (listed in `assets\sprite-manifest.json`, regenerated with `node tools/sprite-manifest.mjs`), and they are never committed. [Pixelify Sans](https://github.com/eifetx/Pixelify-Sans) is by the Pixelify Sans Project Authors, under the SIL Open Font License (`assets\fonts\OFL.txt`).

<sub>Pokémon and the Poké Ball are trademarks of Nintendo, Game Freak and The Pokémon Company. This is a private, non-commercial fan setup, not affiliated with them, Anthropic, OpenAI, Google or GitHub.</sub>
