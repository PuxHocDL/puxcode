# puxcode

One command for a coding agent that runs on **free LLMs**:

- **[FreeLLMAPI](https://github.com/tashfeenahmed/freellmapi)** pools the free tiers of dozens of providers (Gemini, Groq, Cerebras, OpenRouter…) behind one API and switches models when one runs out of quota.
- **[OpenCode](https://github.com/sst/opencode) web 2.3.2** is the agent, in your browser, with two puxcode additions:
  - **Quota**: a pill above the chat that opens FreeLLMAPI's own dashboard in a tab beside the conversation, with every model's quota, usage and keys.
  - **Add folder**: a pill above the chat that starts a new session in any folder you pick.
- **Skills** (Apache-2.0, from [anthropics/skills](https://github.com/anthropics/skills)): Word, Excel, PowerPoint and PDF files, front-end design, MCP servers, web app testing, writing new skills…
- **MCP tools**: Playwright (drives a real browser) and Context7 (current library docs).
- **AGENTS.md**: a working agreement that makes the agent read before it edits, verify before it claims done, and ask before anything hard to undo.

## Requirements

- Windows 10 or 11
- [Git](https://git-scm.com)
- [Node.js 22 LTS](https://nodejs.org) (20 to 24 work)
- About 3 GB of disk. The first install takes 5–10 minutes, depending on your connection.

`bun` is installed for you when it is missing.

## Run it

```powershell
git clone https://github.com/PuxHocDL/puxcode.git
cd puxcode
.\puxcode
```

Or double-click **`puxcode.cmd`**.

The first run installs everything into `.deps\`, then:

1. opens a **FreeLLMAPI** window (keep it open),
2. connects OpenCode to FreeLLMAPI,
3. prints a **setup checklist** and opens the FreeLLMAPI dashboard,
4. opens **OpenCode** in your browser, already signed in.

Later, run `.\puxcode` again: it starts whatever is not running and opens the browser.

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
| **Quota** pill, or `/quota` | FreeLLMAPI's dashboard beside the chat: models, quota, usage, keys |
| `/models` | Pick a model |
| `/free-models` | List the models that work right now |
| `/free-models-sync` | Refresh the model list after adding keys |
| `/free-quota` | Quota as text |

Skills and MCP tools load on their own when a task needs them.

## Options

```powershell
.\puxcode -Stop         # stop OpenCode web
.\puxcode -Rebuild      # reinstall dependencies and rebuild OpenCode
.\puxcode -InstallOnly  # install and configure, start nothing
.\puxcode -NoBrowser    # do not open the browser
```

## Ports and files

| | Address |
|---|---|
| OpenCode web | http://127.0.0.1:4096 (password in `.deps\opencode-password.txt`) |
| FreeLLMAPI API | http://localhost:3001 |
| FreeLLMAPI dashboard | http://localhost:5173 |

Everything listens on your machine only. OpenCode's configuration lives in `%USERPROFILE%\.config\opencode\`. puxcode only **adds** to it (MCP servers, commands, skills) and never removes your own settings. `AGENTS.md` is created only when you have none.

## Troubleshooting

- **"Port 3001 is taken by another FreeLLMAPI"**: another FreeLLMAPI copy is running. Close its window and run `.\puxcode` again.
- **The OpenCode page asks for a password**: paste the one in `.deps\opencode-password.txt`, or run `.\puxcode` again to open the signed-in link.
- **The Quota tab asks you to sign in**: it keeps its own sign-in, separate from a browser tab on the dashboard. Sign in once with your FreeLLMAPI account.
- **The Quota tab is blank**: FreeLLMAPI is not running. Run `.\puxcode` again.

## Uninstall

```powershell
.\puxcode -Stop
```

Close the FreeLLMAPI window and delete the `puxcode` folder. To remove the configuration too, delete the folders in `%USERPROFILE%\.config\opencode\skills\` that contain a `.puxcode` file, and the `freellmapi`, `playwright` and `context7` entries in `opencode.json`.

## Repository layout

```
puxcode.cmd / puxcode.ps1   installer and launcher
patches/                    OpenCode 2.3.2 patch (Quota and Add folder plugins, two Windows fixes)
config/scripts/             model filter, quota as text
config/commands/            /free-models, /free-quota…
config/AGENTS.md            working agreement for the agent
tools/                      config installer, OpenCode ↔ FreeLLMAPI connection, setup status
```

FreeLLMAPI, OpenCode and skills versions are pinned in `puxcode.ps1`.

## Limits

- Free models are not paid models: slower, sometimes rate-limited, and weaker late in the day once the best models run out of quota.
- Windows only for now.
