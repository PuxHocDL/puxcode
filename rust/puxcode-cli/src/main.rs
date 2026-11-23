//! PuxCode Native Rust CLI (`puxcode-cli`)
//!
//! Incremental Rust port of `config/scripts/copilot-models.mjs` and `config/scripts/freellmapi-models.mjs`.
//! Usage:
//!   puxcode-cli copilot-models [--quota] [--sync]
//!   puxcode-cli freellmapi-models [--all] [--sync]

use serde_json::{Map, Value};
use std::collections::HashMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

fn home_dir() -> PathBuf {
    PathBuf::from(
        env::var("USERPROFILE")
            .or_else(|_| env::var("HOME"))
            .unwrap_or_else(|_| ".".to_string()),
    )
}

fn config_path() -> PathBuf {
    let base = env::var("XDG_CONFIG_HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join(".config"));
    base.join("opencode").join("opencode.json")
}

fn auth_path() -> PathBuf {
    let base = env::var("XDG_DATA_HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join(".local").join("share"));
    base.join("opencode").join("auth.json")
}

fn read_json_file(path: &Path) -> Result<Value, String> {
    let raw = fs::read_to_string(path).map_err(|e| format!("Cannot read {}: {e}", path.display()))?;
    serde_json::from_str(raw.trim_start_matches('\u{feff}'))
        .map_err(|e| format!("Invalid JSON in {}: {e}", path.display()))
}

fn write_config_with_backup(path: &Path, config: &Value) -> Result<(), String> {
    if path.exists() {
        let mut bak = path.as_os_str().to_os_string();
        bak.push(".bak");
        let _ = fs::copy(path, PathBuf::from(bak));
    }
    let pretty = serde_json::to_string_pretty(config).map_err(|e| e.to_string())? + "\n";
    fs::write(path, pretty).map_err(|e| format!("Cannot write {}: {e}", path.display()))
}

pub fn fmt_ctx(n: Option<u64>) -> String {
    match n {
        None | Some(0) => "-".to_string(),
        Some(v) if v >= 1_000_000 => {
            if v % 1_000_000 == 0 {
                format!("{}M", v / 1_000_000)
            } else {
                format!("{:.1}M", v as f64 / 1_000_000.0)
            }
        }
        Some(v) => format!("{}K", ((v as f64) / 1000.0).round() as u64),
    }
}

fn render_table(headers: &[&str], rows: &[Vec<String>]) {
    if rows.is_empty() {
        return;
    }
    let mut widths: Vec<usize> = headers.iter().map(|h| h.chars().count()).collect();
    for row in rows {
        for (i, cell) in row.iter().enumerate() {
            if i < widths.len() {
                widths[i] = widths[i].max(cell.chars().count());
            }
        }
    }

    let border = |l: &str, m: &str, r: &str| {
        let segs: Vec<String> = widths.iter().map(|&w| "─".repeat(w + 2)).collect();
        format!("{l}{}{r}", segs.join(m))
    };
    let fmt_row = |cells: &[String]| {
        let segs: Vec<String> = cells
            .iter()
            .enumerate()
            .map(|(i, c)| {
                let pad = widths[i].saturating_sub(c.chars().count());
                format!(" {c}{} ", " ".repeat(pad))
            })
            .collect();
        format!("│{}│", segs.join("│"))
    };

    println!("{}", border("┌", "┬", "┐"));
    let hdr_strings: Vec<String> = headers.iter().map(|s| s.to_string()).collect();
    println!("{}", fmt_row(&hdr_strings));
    println!("{}", border("├", "┼", "┤"));
    for row in rows {
        println!("{}", fmt_row(row));
    }
    println!("{}", border("└", "┴", "┘"));
}

fn select_copilot_package(model: &Value) -> &'static str {
    let routes = &model["routes"];
    let chat_ok = routes["chatCompletions"]["mode"].as_str() == Some("direct");
    let responses_ok = routes["responsesHttp"]["mode"].as_str() == Some("direct");
    let messages_ok = routes["anthropicMessages"]["mode"].as_str() == Some("direct");
    let id = model["id"].as_str().unwrap_or("").to_lowercase();

    if !chat_ok && responses_ok {
        return "@opencode/ai/providers/openai-compatible-responses";
    }
    if !chat_ok && !responses_ok && messages_ok {
        return "@opencode/ai/providers/anthropic";
    }
    let is_gpt5_plus = id
        .strip_prefix("gpt-")
        .and_then(|rest| rest.chars().next())
        .and_then(|c| c.to_digit(10))
        .map(|d| d >= 5 && !id.starts_with("gpt-5-mini"))
        .unwrap_or(false);
    if responses_ok && (id.contains("codex") || is_gpt5_plus) {
        return "@opencode/ai/providers/openai-compatible-responses";
    }
    "@opencode/ai/providers/openai-compatible"
}

fn run_copilot_models(args: &[String]) -> Result<(), String> {
    let sync = args.iter().any(|a| a == "--sync");
    let quota_only = args.iter().any(|a| a == "--quota");

    let origin = env::var("COPILOT_PROXY_URL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:4399".to_string())
        .trim_end_matches('/')
        .to_string();
    let base_v1 = format!("{origin}/v1");

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(10))
        .build();
    let diag_raw = agent
        .get(&format!("{origin}/diagnostics"))
        .call()
        .map_err(|e| format!("Cannot reach Copilot Proxy at {origin}: {e}"))?
        .into_string()
        .map_err(|e| format!("Failed reading /diagnostics: {e}"))?;
    let diag: Value = serde_json::from_str(&diag_raw)
        .map_err(|e| format!("Invalid JSON from /diagnostics: {e}"))?;

    let usage = &diag["usage"]["data"];
    if quota_only {
        let status = diag["status"].as_str().unwrap_or("unknown");
        println!("GitHub Copilot Proxy @ {origin}  ·  status: {status}");
        if usage.is_object() {
            let plan = usage["copilot_plan"].as_str().unwrap_or("unknown");
            let reset = usage["quota_reset_date"].as_str().unwrap_or("N/A");
            println!("Plan: {plan}  ·  Quota Reset: {reset}");
            if let Some(snaps) = usage["quota_snapshots"].as_object() {
                for (k, snap) in snaps {
                    if !snap.is_object() {
                        continue;
                    }
                    let line = if snap["unlimited"].as_bool() == Some(true) {
                        "unlimited".to_string()
                    } else {
                        let rem = snap["remaining"].as_i64().map(|v| v.to_string()).unwrap_or_else(|| "?".into());
                        let ent = snap["entitlement"].as_i64().map(|v| v.to_string()).unwrap_or_else(|| "?".into());
                        let pct = snap["percent_remaining"]
                            .as_f64()
                            .map(|v| format!("{v:.1}"))
                            .unwrap_or_else(|| "?".into());
                        format!("{rem} / {ent} remaining ({pct}%)")
                    };
                    println!("  - {:<22}: {line}", k);
                }
            }
        } else {
            println!("Usage details unavailable from /diagnostics.");
        }
        return Ok(());
    }

    let models = diag["models"].as_array().cloned().unwrap_or_default();
    let cfg_path = config_path();
    let mut config = read_json_file(&cfg_path).unwrap_or_else(|_| serde_json::json!({}));
    let current = config["model"]
        .as_str()
        .and_then(|s| s.strip_prefix("copilot-proxy/"))
        .map(str::to_string);

    let mut rows = Vec::with_capacity(models.len());
    for (i, m) in models.iter().enumerate() {
        let id = m["id"].as_str().unwrap_or("-");
        let vendor = m["vendor"].as_str().unwrap_or("-");
        let ctx = fmt_ctx(m["contextWindow"].as_u64());
        let out = fmt_ctx(m["maxOutputTokens"].as_u64());
        let mut apis = Vec::new();
        if m["routes"]["chatCompletions"]["mode"].as_str() == Some("direct") {
            apis.push("chat");
        }
        if m["routes"]["responsesHttp"]["mode"].as_str() == Some("direct") {
            apis.push("responses");
        }
        if m["routes"]["anthropicMessages"]["mode"].as_str() == Some("direct") {
            apis.push("messages");
        }
        if apis.is_empty() {
            apis.push("chat");
        }
        rows.push(vec![
            (i + 1).to_string(),
            if current.as_deref() == Some(id) { "★".into() } else { "".into() },
            format!("copilot-proxy/{id}"),
            vendor.to_string(),
            ctx,
            out,
            apis.join(", "),
        ]);
    }

    let plan_str = usage["copilot_plan"]
        .as_str()
        .map(|p| format!("  ·  plan: {p}"))
        .unwrap_or_default();
    println!("GitHub Copilot Proxy @ {base_v1}  ·  {} models ready{plan_str}", models.len());
    render_table(
        &["#", " ", "Model (as in /models)", "Vendor", "Context", "Output", "APIs"],
        &rows,
    );
    if let Some(cur) = &current {
        println!("★ = current default model (copilot-proxy/{cur})");
    }

    if sync && !models.is_empty() {
        let mut models_map = Map::new();
        for m in &models {
            let id = match m["id"].as_str() {
                Some(s) => s,
                None => continue,
            };
            let display = m["displayName"].as_str().unwrap_or(id);
            let ctx = m["contextWindow"].as_u64().unwrap_or(128_000);
            let out = m["maxOutputTokens"].as_u64().unwrap_or(16_384);
            let pkg = select_copilot_package(m);
            let mut entry = Map::new();
            entry.insert("name".into(), Value::String(format!("{display} (Copilot) · {}", fmt_ctx(Some(ctx)))));
            if pkg != "@opencode/ai/providers/openai-compatible" {
                entry.insert("package".into(), Value::String(pkg.to_string()));
            }
            entry.insert("limit".into(), serde_json::json!({ "context": ctx, "output": out }));
            models_map.insert(id.to_string(), Value::Object(entry));
        }

        if !config["provider"].is_object() {
            config["provider"] = Value::Object(Map::new());
        }
        config["provider"]["copilot-proxy"] = serde_json::json!({
            "npm": "@ai-sdk/openai-compatible",
            "name": "GitHub Copilot (copilot-proxy)",
            "options": {
                "baseURL": base_v1,
                "apiKey": "copilot-proxy-local"
            },
            "models": Value::Object(models_map)
        });
        write_config_with_backup(&cfg_path, &config)?;
        println!("✓ Synced {} Copilot models to {}", models.len(), cfg_path.display());
    }

    Ok(())
}

fn run_freellmapi_models(args: &[String]) -> Result<(), String> {
    let show_all = args.iter().any(|a| a == "--all");
    let sync = args.iter().any(|a| a == "--sync");

    let cfg_path = config_path();
    let mut config = read_json_file(&cfg_path)?;
    let base_url = env::var("FREELLMAPI_URL")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("{}/v1", s.trim_end_matches('/')))
        .or_else(|| config["provider"]["freellmapi"]["options"]["baseURL"].as_str().map(str::to_string))
        .unwrap_or_else(|| "http://localhost:3001/v1".to_string());

    let api_key = env::var("FREELLMAPI_API_KEY")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            read_json_file(&auth_path())
                .ok()
                .and_then(|a| a["freellmapi"]["key"].as_str().map(str::to_string))
        })
        .ok_or_else(|| format!("No unified key in {} or FREELLMAPI_API_KEY.", auth_path().display()))?;

    let agent = ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(15))
        .build();
    let body_raw = agent
        .get(&format!("{}/models", base_url.trim_end_matches('/')))
        .set("Authorization", &format!("Bearer {api_key}"))
        .call()
        .map_err(|e| format!("Cannot reach {base_url}: {e}"))?
        .into_string()
        .map_err(|e| format!("Failed reading /models: {e}"))?;
    let body: Value = serde_json::from_str(&body_raw)
        .map_err(|e| format!("Invalid JSON from /models: {e}"))?;

    let mut models = body["data"].as_array().cloned().unwrap_or_default();
    let virtual_ids = ["auto", "fusion", "claude-opus-4-5", "claude-sonnet-4-5", "claude-haiku-4-5"];
    let rank = |id: &str| virtual_ids.iter().position(|&v| v == id).unwrap_or(virtual_ids.len());

    models.sort_by(|a, b| {
        let aid = a["id"].as_str().unwrap_or("");
        let bid = b["id"].as_str().unwrap_or("");
        rank(aid)
            .cmp(&rank(bid))
            .then_with(|| b["context_window"].as_u64().unwrap_or(0).cmp(&a["context_window"].as_u64().unwrap_or(0)))
            .then_with(|| aid.cmp(bid))
    });

    let available: Vec<&Value> = models.iter().filter(|m| m["available"].as_bool() == Some(true)).collect();
    let shown: Vec<&Value> = if show_all { models.iter().collect() } else { available.clone() };
    let current = config["model"]
        .as_str()
        .and_then(|s| s.strip_prefix("freellmapi/"))
        .map(str::to_string);

    let mut rows = Vec::with_capacity(shown.len());
    for (i, m) in shown.iter().enumerate() {
        let id = m["id"].as_str().unwrap_or("-");
        let mut row = vec![
            (i + 1).to_string(),
            if current.as_deref() == Some(id) { "★".into() } else { "".into() },
            format!("freellmapi/{id}"),
            fmt_ctx(m["context_window"].as_u64()),
        ];
        if show_all {
            let st = if m["available"].as_bool() == Some(true) {
                "OK".to_string()
            } else {
                m["unavailable_reason"].as_str().unwrap_or("unavailable").to_string()
            };
            row.push(st);
        }
        rows.push(row);
    }

    println!("FreeLLMAPI @ {base_url}  ·  {}/{} models usable", available.len(), models.len());
    if show_all {
        render_table(&["#", " ", "Model (as in /models)", "Context", "Status"], &rows);
    } else {
        render_table(&["#", " ", "Model (as in /models)", "Context"], &rows);
    }
    if let Some(cur) = &current {
        println!("★ = current default model (freellmapi/{cur})");
    }

    if !show_all {
        let mut reasons: HashMap<&str, usize> = HashMap::new();
        for m in models.iter().filter(|m| m["available"].as_bool() != Some(true)) {
            let r = m["unavailable_reason"].as_str().unwrap_or("unavailable");
            *reasons.entry(r).or_insert(0) += 1;
        }
        if !reasons.is_empty() {
            let mut pairs: Vec<_> = reasons.into_iter().collect();
            pairs.sort_by_key(|(k, _)| *k);
            let summary: Vec<String> = pairs.into_iter().map(|(k, n)| format!("{n} {k}")).collect();
            println!("Unusable: {}  (details: --all; no_key = needs a provider key)", summary.join(", "));
        }
    }

    if sync {
        let mut models_map = Map::new();
        for m in &available {
            let id = match m["id"].as_str() {
                Some(s) => s,
                None => continue,
            };
            let name = m["name"].as_str().unwrap_or(id);
            let ctx = m["context_window"].as_u64();
            models_map.insert(
                id.to_string(),
                serde_json::json!({
                    "name": format!("{name} · {}", fmt_ctx(ctx)),
                    "limit": { "context": ctx.unwrap_or(32768), "output": 8192 }
                }),
            );
        }
        config["provider"]["freellmapi"]["models"] = Value::Object(models_map);
        write_config_with_backup(&cfg_path, &config)?;
        println!("✓ Wrote {} models to {}", available.len(), cfg_path.display());
    }

    Ok(())
}

fn workflow_events_path() -> PathBuf {
    let base = env::var("XDG_CONFIG_HOME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join(".config"));
    base.join("opencode").join("workflow").join("events.jsonl")
}

fn purpose_label(cat: &str) -> &'static str {
    match cat {
        "read" => "Read file into context",
        "search" => "Search code / web",
        "edit" => "Send code edit / write",
        "shell" => "Run shell & read logs",
        "office" => "Office / PDF document",
        "memory" => "Read / save project memory",
        _ => "Other tool / MCP",
    }
}

fn run_tokens_report() -> Result<(), String> {
    let path = workflow_events_path();
    let raw = fs::read_to_string(&path)
        .map_err(|_| format!("No workflow trace yet at {}", path.display()))?;
    let mut by_id: HashMap<String, Map<String, Value>> = HashMap::new();
    let mut order: Vec<String> = Vec::new();

    for line in raw.trim_start_matches('\u{feff}').lines().filter(|l| !l.trim().is_empty()) {
        let Ok(Value::Object(obj)) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let key = obj
            .get("id")
            .and_then(|v| v.as_str())
            .map(str::to_string)
            .unwrap_or_else(|| order.len().to_string());
        if let Some(existing) = by_id.get_mut(&key) {
            for (k, v) in obj {
                existing.insert(k, v);
            }
        } else {
            order.push(key.clone());
            by_id.insert(key, obj);
        }
    }

    let mut by_cat: HashMap<String, (usize, u64, u64)> = HashMap::new();
    let mut total_in: u64 = 0;
    let mut total_out: u64 = 0;
    for k in &order {
        if let Some(ev) = by_id.get(k) {
            let cat = ev.get("category").and_then(|v| v.as_str()).unwrap_or("other").to_string();
            let i_tok = ev.get("inputTokens").and_then(|v| v.as_u64()).unwrap_or(0);
            let o_tok = ev.get("outputTokens").and_then(|v| v.as_u64()).unwrap_or(0);
            total_in += i_tok;
            total_out += o_tok;
            let entry = by_cat.entry(cat).or_insert((0, 0, 0));
            entry.0 += 1;
            entry.1 += i_tok;
            entry.2 += o_tok;
        }
    }

    let grand = (total_in + total_out).max(1);
    let mut sorted: Vec<_> = by_cat.into_iter().collect();
    sorted.sort_by_key(|a| std::cmp::Reverse(a.1 .1 + a.1 .2));

    let rows: Vec<Vec<String>> = sorted
        .into_iter()
        .map(|(cat, (calls, i_tok, o_tok))| {
            let pct = ((i_tok + o_tok) * 100) / grand;
            vec![
                cat.clone(),
                purpose_label(&cat).to_string(),
                calls.to_string(),
                format!("↑ {}", fmt_ctx(Some(i_tok))),
                format!("↓ {}", fmt_ctx(Some(o_tok))),
                format!("{pct}%"),
            ]
        })
        .collect();

    println!(
        "PuxCode Token Breakdown · {} steps · ↑ {} in · ↓ {} out",
        order.len(),
        fmt_ctx(Some(total_in)),
        fmt_ctx(Some(total_out))
    );
    render_table(&["Category", "Purpose", "Calls", "Input", "Output", "Share"], &rows);
    Ok(())
}

fn main() {
    let args: Vec<String> = env::args().skip(1).collect();
    let res = match args.first().map(String::as_str) {
        Some("copilot-models") => run_copilot_models(&args[1..]),
        Some("freellmapi-models") => run_freellmapi_models(&args[1..]),
        Some("tokens") => run_tokens_report(),
        _ => {
            eprintln!("puxcode-cli (Rust) — fast native CLI for PuxCode");
            eprintln!("Usage:");
            eprintln!("  puxcode-cli copilot-models [--quota] [--sync]");
            eprintln!("  puxcode-cli freellmapi-models [--all] [--sync]");
            eprintln!("  puxcode-cli tokens");
            return;
        }
    };
    if let Err(err) = res {
        eprintln!("✗ {err}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_context_windows_matching_js() {
        assert_eq!(fmt_ctx(None), "-");
        assert_eq!(fmt_ctx(Some(128_000)), "128K");
        assert_eq!(fmt_ctx(Some(1_000_000)), "1M");
        assert_eq!(fmt_ctx(Some(1_100_000)), "1.1M");
    }

    #[test]
    fn selects_native_opencode_package_for_copilot_routes() {
        let codex = serde_json::json!({
            "id": "gpt-5.3-codex",
            "routes": { "responsesHttp": { "mode": "direct" } }
        });
        assert_eq!(select_copilot_package(&codex), "@opencode/ai/providers/openai-compatible-responses");

        let claude = serde_json::json!({
            "id": "claude-sonnet-5.5",
            "routes": { "chatCompletions": { "mode": "direct" }, "anthropicMessages": { "mode": "direct" } }
        });
        assert_eq!(select_copilot_package(&claude), "@opencode/ai/providers/openai-compatible");
    }
}
