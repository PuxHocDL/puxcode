# PuxCode for VS Code

Code with **[PuxCode](https://github.com/PuxHocDL/puxcode)** inside VS Code's Secondary Side Bar, next to Claude Code, Codex and Antigravity. It runs on FreeLLMAPI, GitHub Copilot Proxy, your Claude Code, Codex and Antigravity accounts, and the bundled skills.

## Features

- **Secondary Side Bar** (`Ctrl+Alt+P`, or **PuxCode** in the Status Bar): PuxCode opens beside your code and keeps its state while hidden. **Open in Editor Tab** moves it into a regular tab.
- **Auto-start**: starts the local OpenCode web server (`127.0.0.1:4096`) and PuxCode's usage server (`127.0.0.1:4397`) in the background, already signed in.
- **Usage bar**: provider logos with quota rings at the bottom (GitHub Copilot, every Claude Code and Codex account, FreeLLMAPI, Antigravity). Click a logo for details, **Open** to start that account's agent, or **+** to sign in another account.
- **Provider agents**: the **Harness** pill and `/claude`, `/codex`, `/agy` open Claude Code, Codex or Antigravity in their own harness, with PuxCode's skills, MCP servers and working agreement.

## Commands

| Command | What it does |
| --- | --- |
| `PuxCode: Focus Sidebar` (`Ctrl+Alt+P`) | Show PuxCode in the Secondary Side Bar |
| `PuxCode: Open in Editor Tab` | Open PuxCode in an editor tab beside your code |
| `PuxCode: Reload` | Reload the embedded PuxCode |
| `PuxCode: Open Desktop App` | Start the PuxCode desktop app, which can also pair your phone (**Phone** pill) |
| `PuxCode: Open in External Browser` | Open PuxCode web in your browser |
| `PuxCode: Sign in to GitHub Copilot` | Sign in to your GitHub Copilot subscription |
| `PuxCode: Stop Background Services` | Stop FreeLLMAPI, Copilot Proxy, OpenCode web and the usage server |

## Requirements

- Windows 10/11 with Git and Node.js 22+.
- A local clone of [PuxHocDL/puxcode](https://github.com/PuxHocDL/puxcode), set up once with `.\puxcode` (auto-detected, or set `puxcode.repoPath` in Settings). Pull it to get new PuxCode features: the extension runs the clone's code.
