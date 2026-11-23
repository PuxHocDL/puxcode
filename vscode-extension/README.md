# PuxCode for VS Code

Code with **[PuxCode](https://github.com/PuxHocDL/puxcode)** directly inside a **native VS Code Editor Tab** (like Antigravity) — powered by FreeLLMAPI, GitHub Copilot Proxy, Claude, and 36 bundled skills.

## Features

- **Native VS Code Tab (`Ctrl+Alt+P` or `$(sparkle) PuxCode` in the Status Bar / Editor Title)**: opens PuxCode side-by-side with your code in its own draggable VS Code editor tab (`retainContextWhenHidden: true`).
- **Auto-start**: silently starts FreeLLMAPI, GitHub Copilot Proxy, and the local OpenCode web server (`127.0.0.1:4096`) in the background and signs in automatically.
- **Commands**:
  - `PuxCode: Open in Tab` (`Ctrl+Alt+P`): open PuxCode beside your editor
  - `PuxCode: Open in Current Tab`: open PuxCode in the active editor group
  - `PuxCode: Reload Tab`: reload the embedded PuxCode tab
  - `PuxCode: Open Desktop App`: launch the standalone Electron app (`PuxCode.exe`)
  - `PuxCode: Sign in to GitHub Copilot`: authenticate your GitHub Copilot subscription
  - `PuxCode: Stop Background Services`: stop FreeLLMAPI, Copilot Proxy, and OpenCode web

## Requirements

- Windows 10/11 with Git and Node.js 22+
- A local clone of [PuxHocDL/puxcode](https://github.com/PuxHocDL/puxcode) (auto-detected, or set `puxcode.repoPath` in Settings).
