# PuxCode Rust Workspace (`rust/`)

Incremental Rust ports of PuxCode's performance- and memory-sensitive servers, CLIs, and parsers (guided by [erkamyaman/rust-anything](https://github.com/erkamyaman/rust-anything)).

## Crates

| Crate | Replaces | Binary Size | Highlights |
|---|---|---:|---|
| `puxcode-workflow` | `tools/workflow-visualizer/server.mjs` | ~247 KB | Zero-framework `std::net::TcpListener` HTTP + SSE live AI workflow graph server (~2 MB RAM, <5ms startup) |
| `puxcode-cli` | `config/scripts/copilot-models.mjs`, `freellmapi-models.mjs` | ~625 KB | Instant model table, `/copilot-quota`, and `opencode.json` sync |
| `puxcode-ponytail` | `config/plugins/ponytail/ponytail-frontmatter.cjs`, `ponytail-config.js` | lib | Memory-safe CRLF-tolerant YAML frontmatter & config parser |

## Build & Test

```powershell
cd rust
cargo test --workspace
cargo build --release --workspace
```

When `rust/target/release/puxcode-workflow.exe` exists, PuxCode's `workflow-visualizer` plugin launches the native Rust server automatically (falling back to Node.js `server.mjs` otherwise).
