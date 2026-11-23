//! Pure Rust port of `config/plugins/ponytail/ponytail-frontmatter.cjs` and
//! `config/plugins/ponytail/hooks/ponytail-config.js` following `rust-anything`.

use serde_json::{Map, Value};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};

pub const DEFAULT_MODE: &str = "full";
pub const VALID_MODES: &[&str] = &["off", "lite", "full", "ultra", "review"];
pub const RUNTIME_MODES: &[&str] = &["off", "lite", "full", "ultra"];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedCommand {
    pub description: Option<String>,
    pub template: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedSkill {
    pub name: Option<String>,
    pub description: Option<String>,
    pub body: String,
}

/// Splits a markdown document with leading `---` frontmatter (CRLF or LF tolerant).
fn split_frontmatter(content: &str) -> Option<(&str, &str)> {
    let rest = content
        .strip_prefix("---\r\n")
        .or_else(|| content.strip_prefix("---\n"))?;

    let bytes = rest.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        let line_start = i;
        while i < bytes.len() && bytes[i] != b'\n' {
            i += 1;
        }
        let line_end = if i > line_start && bytes[i - 1] == b'\r' {
            i - 1
        } else {
            i
        };
        let line = &rest[line_start..line_end];
        let next_start = if i < bytes.len() { i + 1 } else { i };

        if line.starts_with("---") && line[3..].chars().all(|c| c == ' ' || c == '\t') {
            let fm_end = if line_start > 0 && bytes[line_start - 1] == b'\n' {
                if line_start > 1 && bytes[line_start - 2] == b'\r' {
                    line_start - 2
                } else {
                    line_start - 1
                }
            } else {
                line_start
            };
            return Some((&rest[..fm_end], &rest[next_start..]));
        }
        i = next_start;
    }
    None
}

/// Extracts a flat or YAML block-scalar (`>` / `|`) field from frontmatter.
pub fn frontmatter_field(frontmatter: &str, key: &str) -> Option<String> {
    let prefix = format!("{key}:");
    let lines: Vec<&str> = frontmatter
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .collect();

    let at = lines.iter().position(|line| line.starts_with(&prefix))?;
    let value = lines[at][prefix.len()..].trim();
    let first = value.as_bytes().first().copied();
    if first != Some(b'>') && first != Some(b'|') {
        return Some(value.to_string());
    }

    let mut block: Vec<&str> = Vec::new();
    for &line in &lines[at + 1..] {
        if !line.trim().is_empty() && !line.starts_with(|c: char| c.is_whitespace()) {
            break;
        }
        block.push(line.trim());
    }
    while block.last().map(|s| s.is_empty()).unwrap_or(false) {
        block.pop();
    }
    let sep = if first == Some(b'|') { "\n" } else { " " };
    let joined = block.join(sep);
    if value.ends_with('-') {
        Some(joined)
    } else {
        Some(format!("{joined}\n"))
    }
}

pub fn parse_command_str(content: &str) -> Option<ParsedCommand> {
    let (fm, body) = split_frontmatter(content)?;
    let description = fm.lines().find_map(|line| {
        let idx = line.find("description:")?;
        let val = line[idx + "description:".len()..].trim();
        if val.is_empty() {
            None
        } else {
            Some(val.to_string())
        }
    });
    Some(ParsedCommand {
        description,
        template: body.trim().to_string(),
    })
}

pub fn parse_command_file(path: &Path) -> std::io::Result<Option<ParsedCommand>> {
    let content = fs::read_to_string(path)?;
    Ok(parse_command_str(&content))
}

pub fn parse_skill_str(content: &str) -> Option<ParsedSkill> {
    let (fm, body) = split_frontmatter(content)?;
    Some(ParsedSkill {
        name: frontmatter_field(fm, "name"),
        description: frontmatter_field(fm, "description"),
        body: body.to_string(),
    })
}

pub fn parse_skill_file(path: &Path) -> std::io::Result<Option<ParsedSkill>> {
    let content = fs::read_to_string(path)?;
    Ok(parse_skill_str(&content))
}

pub fn normalize_mode(mode: &str) -> Option<&'static str> {
    let norm = mode.trim().to_lowercase();
    RUNTIME_MODES.iter().copied().find(|&m| m == norm)
}

pub fn normalize_config_mode(mode: &str) -> Option<&'static str> {
    let norm = mode.trim().to_lowercase();
    VALID_MODES.iter().copied().find(|&m| m == norm)
}

pub fn normalize_persisted_mode(mode: &str) -> Option<&'static str> {
    normalize_mode(mode).or_else(|| normalize_config_mode(mode))
}

pub fn is_deactivation_command(text: &str) -> bool {
    let t = text
        .trim()
        .to_lowercase()
        .trim_end_matches(|c: char| matches!(c, '.' | '!' | '?') || c.is_whitespace())
        .to_string();
    t == "stop ponytail" || t == "normal mode"
}

pub fn is_shell_safe(p: &str) -> bool {
    !p.is_empty()
        && p.bytes().all(|b| {
            b.is_ascii_alphanumeric()
                || matches!(b, b' ' | b'_' | b'.' | b'-' | b':' | b'/' | b'\\' | b'~')
        })
}

pub fn get_config_dir() -> PathBuf {
    if let Ok(xdg) = env::var("XDG_CONFIG_HOME") {
        if !xdg.is_empty() {
            return PathBuf::from(xdg).join("ponytail");
        }
    }
    if cfg!(windows) {
        if let Ok(appdata) = env::var("APPDATA") {
            if !appdata.is_empty() {
                return PathBuf::from(appdata).join("ponytail");
            }
        }
        let home = env::var("USERPROFILE").unwrap_or_else(|_| ".".into());
        return PathBuf::from(home).join("AppData").join("Roaming").join("ponytail");
    }
    let home = env::var("HOME").unwrap_or_else(|_| ".".into());
    PathBuf::from(home).join(".config").join("ponytail")
}

pub fn get_config_path() -> PathBuf {
    get_config_dir().join("config.json")
}

pub fn get_default_mode() -> &'static str {
    if let Ok(env_val) = env::var("PONYTAIL_DEFAULT_MODE") {
        if let Some(m) = normalize_mode(&env_val) {
            return m;
        }
    }
    if let Ok(raw) = fs::read_to_string(get_config_path()) {
        if let Ok(v) = serde_json::from_str::<Value>(raw.trim_start_matches('\u{feff}')) {
            if let Some(m) = v.get("defaultMode").and_then(|x| x.as_str()).and_then(normalize_mode) {
                return m;
            }
        }
    }
    DEFAULT_MODE
}

pub fn write_default_mode(mode: &str) -> std::io::Result<Option<&'static str>> {
    let Some(normalized) = normalize_mode(mode) else {
        return Ok(None);
    };
    let path = get_config_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut map = fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str::<Value>(raw.trim_start_matches('\u{feff}')).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_else(Map::new);
    map.insert("defaultMode".into(), Value::String(normalized.to_string()));
    let json = serde_json::to_string_pretty(&Value::Object(map))
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
    fs::write(&path, json)?;
    Ok(Some(normalized))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_crlf_command_file() {
        let src = "---\r\ndescription: Run review\r\n---\r\nReview the diff carefully.\r\n";
        let parsed = parse_command_str(src).unwrap();
        assert_eq!(parsed.description.as_deref(), Some("Run review"));
        assert_eq!(parsed.template, "Review the diff carefully.");
    }

    #[test]
    fn parses_folded_and_literal_block_scalars() {
        let src = "---\nname: ponytail\ndescription: >-\n  Lazy senior dev\n  ruleset\nargument-hint: [level]\n---\nBody text\n";
        let parsed = parse_skill_str(src).unwrap();
        assert_eq!(parsed.name.as_deref(), Some("ponytail"));
        assert_eq!(parsed.description.as_deref(), Some("Lazy senior dev ruleset"));
        assert_eq!(parsed.body, "Body text\n");
    }

    #[test]
    fn mode_normalization_and_safety_match_js() {
        assert_eq!(normalize_mode("  ULTRA "), Some("ultra"));
        assert_eq!(normalize_mode("review"), None);
        assert_eq!(normalize_persisted_mode("review"), Some("review"));
        assert!(is_deactivation_command("Stop Ponytail!!!"));
        assert!(is_deactivation_command("  normal mode. "));
        assert!(!is_deactivation_command("add a normal mode toggle"));
        assert!(is_shell_safe(r"C:\Users\Phuc Nguyen\Desktop\puxcode"));
        assert!(!is_shell_safe("C:\\bad;rm -rf /"));
    }
}
