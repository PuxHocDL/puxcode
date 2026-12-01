# PuxCode for VS Code

Code with **[PuxCode](https://github.com/PuxHocDL/puxcode)** inside VS Code's Secondary Side Bar, next to Claude Code, Codex and Antigravity. It runs on FreeLLMAPI, GitHub Copilot Proxy, your Claude Code, Codex and Antigravity accounts, and the bundled skills.

## Features

- **Secondary Side Bar** (`Ctrl+Alt+P`, or **PuxCode** in the Status Bar): PuxCode opens beside your code and keeps its state while hidden. **Open in Editor Tab** moves it into a regular tab.
- **Auto-start**: starts the local OpenCode web server (`127.0.0.1:4096`) and PuxCode's usage server (`127.0.0.1:4397`) in the background, already signed in.
- **GitHub Copilot provider**: select the GitHub icon in the sidebar header and complete GitHub's device sign-in in the terminal. Then choose a GitHub Copilot model in PuxCode's model picker.
- **Usage bar**: provider logos with quota rings at the bottom (GitHub Copilot, every Claude Code and Codex account, FreeLLMAPI, Antigravity). Click a logo for details, **Open** to start that account's agent, or **+** to sign in another account.
- **Provider agents**: use `/claude`, `/codex` or `/copilot` in a new chat. With Copilot selected, the model picker shows models from the signed-in Copilot CLI account.

## Commands

| Command | What it does |
| --- | --- |
| `PuxCode: Focus Sidebar` (`Ctrl+Alt+P`) | Show PuxCode in the Secondary Side Bar |
| `PuxCode: Open in Editor Tab` | Open PuxCode in an editor tab beside your code |
| `PuxCode: Reload` | Reload the embedded PuxCode |
| `PuxCode: Open Desktop App` | Start the PuxCode desktop app, which can also pair your phone (**Phone** pill) |
| `PuxCode: Open in External Browser` | Open PuxCode web in your browser |
| `PuxCode: Sign in to GitHub Copilot` | Connect your GitHub Copilot subscription to the sidebar and refresh its model list |
| `PuxCode: Sign in to GitHub Copilot Harness` | Sign in to the native Copilot agent. Restart PuxCode after first-time setup. |
| `PuxCode: Stop Background Services` | Stop FreeLLMAPI, Copilot Proxy, OpenCode web and the usage server |

## Requirements

- VS Code 1.106 or later on Windows 10/11 with Git and Node.js 22+.

Open the PuxCode view and select **Install PuxCode** to download [PuxHocDL/puxcode](https://github.com/PuxHocDL/puxcode) into VS Code's extension storage and start setup. If you already have a clone, select **Choose existing folder** and pick the folder containing `puxcode.ps1`. You can also set `puxcode.repoPath` in Settings.

If startup fails, open the **PuxCode** channel in VS Code's **Output** panel for the launch log.
