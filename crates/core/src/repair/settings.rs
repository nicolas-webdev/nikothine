//! Changes one setting in the text of a settings file and keeps everything else, comments included.
//! An error never holds the text.

use anyhow::{Context, anyhow, ensure};
use jsonc_parser::cst::{CstObject, CstRootNode};
use jsonc_parser::{ParseOptions, json};
use toml_edit::{Array, ArrayOfTables, DocumentMut, Item, Table, TableLike, value};

use crate::{AgentId, NewServer, ServerTarget};

pub fn add_mcp(text: &str, agent: AgentId, new: &NewServer) -> anyhow::Result<String> {
    let name = new.name.as_str();
    const TAKEN: &str = "an entry with this name already exists";
    if matches!(agent, AgentId::Codex | AgentId::Grok) {
        let mut doc = document(text)?;
        let servers = table(&mut doc, &["mcp_servers"])?;
        ensure!(!servers.contains_key(name), TAKEN);
        let mut server = toml_edit::InlineTable::new();
        match &new.target {
            ServerTarget::Remote { url } => {
                server.insert("url", url.as_str().into());
            }
            ServerTarget::Program { command } => {
                let (program, args) = command.split_first().context("no command")?;
                server.insert("command", program.as_str().into());
                let args: Array = args.iter().map(String::as_str).collect();
                server.insert("args", args.into());
            }
        }
        servers.insert(name, value(server));
        return Ok(doc.to_string());
    }
    let (root, object) = settings(text)?;
    let child = |parent: &CstObject, key: &str| match parent.get(key) {
        Some(prop) => prop.object_value().context("expected a settings object"),
        None => Ok(parent.object_value_or_set(key)),
    };
    let servers = if agent == AgentId::OpenCode {
        let mcp = child(&object, "mcp")?;
        ensure!(mcp.get(name).is_none(), TAKEN);
        child(&mcp, "servers")?
    } else {
        child(&object, "mcpServers")?
    };
    ensure!(servers.get(name).is_none(), TAKEN);
    let entry = match (&new.target, agent) {
        (ServerTarget::Remote { url }, AgentId::OpenCode) => {
            json!({ "type": "remote", "url": (url.as_str()) })
        }
        (ServerTarget::Remote { url }, AgentId::Antigravity) => {
            json!({ "serverUrl": (url.as_str()) })
        }
        (ServerTarget::Remote { url }, _) => json!({ "type": "http", "url": (url.as_str()) }),
        (ServerTarget::Program { command }, AgentId::OpenCode) => {
            json!({ "type": "local", "command": (command.clone()) })
        }
        (ServerTarget::Program { command }, _) => {
            let (program, args) = command.split_first().context("no command")?;
            json!({ "command": (program.as_str()), "args": (args.to_vec()) })
        }
    };
    servers.append(name, entry);
    let output = root.to_string();
    if agent != AgentId::OpenCode {
        serde_json::from_str::<serde_json::Value>(&output)
            .map_err(|_| anyhow!("the file is not valid JSON"))?;
    }
    Ok(output)
}

/// Takes one server out of the settings that `add_mcp` writes to.
pub fn remove_mcp(text: &str, agent: AgentId, name: &str) -> anyhow::Result<String> {
    const GONE: &str = "the MCP server is no longer configured";
    if matches!(agent, AgentId::Codex | AgentId::Grok) {
        let mut doc = document(text)?;
        table(&mut doc, &["mcp_servers"])?
            .remove(name)
            .context(GONE)?;
        return Ok(doc.to_string());
    }
    let (root, object) = settings(text)?;
    let servers = if agent == AgentId::OpenCode {
        object
            .object_value("mcp")
            .and_then(|mcp| mcp.object_value("servers"))
    } else {
        object.object_value("mcpServers")
    };
    servers.and_then(|s| s.get(name)).context(GONE)?.remove();
    Ok(root.to_string())
}

fn document(text: &str) -> anyhow::Result<DocumentMut> {
    text.parse()
        .map_err(|_| anyhow!("the file is not valid TOML"))
}

/// The table at a path such as `compat.cursor`. Makes what is missing.
fn table<'a>(doc: &'a mut DocumentMut, path: &[&str]) -> anyhow::Result<&'a mut dyn TableLike> {
    let mut at: &mut dyn TableLike = doc.as_table_mut();
    for (i, name) in path.iter().enumerate() {
        let next = at.entry(name).or_insert_with(|| {
            let mut table = Table::new();
            table.set_implicit(i + 1 < path.len());
            Item::Table(table)
        });
        at = next
            .as_table_like_mut()
            .with_context(|| format!("`{name}` is not a table"))?;
    }
    Ok(at)
}

/// Adds texts to a list such as `disabled` under `[skills]`.
pub fn toml_list(text: &str, path: &[&str], key: &str, add: &[String]) -> anyhow::Result<String> {
    let mut doc = document(text)?;
    let list = table(&mut doc, path)?
        .entry(key)
        .or_insert_with(|| value(Array::new()))
        .as_array_mut()
        .with_context(|| format!("`{key}` is not a list"))?;
    for text in add {
        if !list.iter().any(|v| v.as_str() == Some(text)) {
            list.push(text);
        }
    }
    Ok(doc.to_string())
}

/// Takes a text out of a list, if it is there.
pub fn toml_unlist(text: &str, path: &[&str], key: &str, gone: &str) -> anyhow::Result<String> {
    let mut doc = document(text)?;
    if let Some(list) = table(&mut doc, path)?
        .get_mut(key)
        .and_then(Item::as_array_mut)
    {
        list.retain(|v| v.as_str() != Some(gone));
    }
    Ok(doc.to_string())
}

/// Codex has one `[[skills.config]]` table for each skill you switched, and the last one that fits
/// wins. `is_it` recognises a `path` that means this skill.
pub fn codex_switch(
    text: &str,
    name: &str,
    is_it: impl Fn(&str) -> bool,
    on: bool,
) -> anyhow::Result<String> {
    let mut doc = document(text)?;
    let is_new = !doc.contains_key("skills");
    let skills = table(&mut doc, &["skills"])?;
    let list = skills
        .entry("config")
        .or_insert_with(|| Item::ArrayOfTables(ArrayOfTables::new()))
        .as_array_of_tables_mut()
        .context("`skills.config` is written in a way that nikothine cannot edit")?;
    let before = list.len();
    list.retain(|entry| {
        let text = |key: &str| entry.get(key).and_then(Item::as_str);
        text("name") != Some(name) && !text("path").is_some_and(&is_it)
    });
    // Without an entry of its own, a wider one can still turn the skill off.
    if !on || list.len() == before {
        let mut entry = Table::new();
        entry.insert("name", value(name));
        entry.insert("enabled", value(on));
        list.push(entry);
    }
    if list.is_empty() {
        skills.remove("config");
    }
    let unused = skills.is_empty();
    if unused {
        doc.remove("skills");
    } else if let Some(table) = doc["skills"].as_table_mut().filter(|_| is_new) {
        // Leaves out an empty `[skills]` line.
        table.set_implicit(true);
    }
    Ok(doc.to_string())
}

pub fn toml_flag(text: &str, path: &[&str], key: &str, on: bool) -> anyhow::Result<String> {
    let mut doc = document(text)?;
    let table = table(&mut doc, path)?;
    match table.get_mut(key).and_then(Item::as_value_mut) {
        Some(old) => {
            let decor = old.decor().clone();
            *old = on.into();
            *old.decor_mut() = decor;
        }
        None => {
            table.insert(key, value(on));
        }
    }
    Ok(doc.to_string())
}

/// The last matching rule wins in OpenCode, so new rules go to the end.
pub fn opencode_deny(text: &str, skills: &[String]) -> anyhow::Result<String> {
    opencode_rules(text, skills, "deny")
}

fn opencode_rules(text: &str, skills: &[String], effect: &str) -> anyhow::Result<String> {
    let (root, object) = settings(text)?;
    let rules = match object.get("permissions") {
        Some(found) => found.array_value().context("`permissions` is not a list")?,
        None => object.array_value_or_set("permissions"),
    };
    for skill in skills {
        rules.append(json!({ action: "skill", resource: (skill.as_str()), effect: (effect) }));
    }
    Ok(root.to_string())
}

fn settings(text: &str) -> anyhow::Result<(CstRootNode, CstObject)> {
    let text = if text.trim().is_empty() { "{}\n" } else { text };
    let root = CstRootNode::parse(text, &ParseOptions::default())
        .map_err(|_| anyhow!("the file is not valid JSON"))?;
    let object = root.object_value().context("the file holds no settings")?;
    Ok((root, object))
}

pub fn opencode_server(text: &str, name: &str, on: bool) -> anyhow::Result<String> {
    let (root, object) = settings(text)?;
    let server = object
        .object_value("mcp")
        .and_then(|mcp| mcp.object_value("servers"))
        .and_then(|servers| servers.object_value(name))
        .context("the MCP server is no longer configured")?;
    match server.get("disabled") {
        Some(flag) => flag.set_value(json!(!on)),
        None => {
            server.append("disabled", json!(!on));
        }
    }
    Ok(root.to_string())
}

/// Takes away the rules that deny exactly this skill. Without one, a wider rule denies it, so this
/// adds a rule that allows it.
pub fn opencode_allow(text: &str, skill: &str) -> anyhow::Result<String> {
    let (root, object) = settings(text)?;
    let rules = object.array_value("permissions").into_iter();
    let own: Vec<_> = rules
        .flat_map(|list| list.elements())
        .filter(|rule| {
            let rule = rule.as_object().and_then(|r| r.to_serde_value());
            let rule = rule.unwrap_or_default();
            rule["action"] == "skill" && rule["resource"] == skill && rule["effect"] == "deny"
        })
        .collect();
    if own.is_empty() {
        return opencode_rules(text, &[skill.to_string()], "allow");
    }
    own.into_iter().for_each(|rule| rule.remove());
    Ok(root.to_string())
}

pub fn claude_switch(text: &str, skill: &str, on: bool) -> anyhow::Result<String> {
    let (root, object) = settings(text)?;
    let skills = match object.get("skillOverrides") {
        Some(found) => found
            .object_value()
            .context("`skillOverrides` is not a group of settings")?,
        None if on => return Ok(root.to_string()),
        None => object.object_value_or_set("skillOverrides"),
    };
    match (skills.get(skill), on) {
        (Some(old), true) => old.remove(),
        (Some(old), false) => old.set_value(json!("off")),
        (None, true) => {}
        (None, false) => {
            skills.append(skill, json!("off"));
        }
    }
    Ok(root.to_string())
}

/// Antigravity compares folder names without looking at capitals.
pub fn antigravity_switch(text: &str, folder: &str, on: bool) -> anyhow::Result<String> {
    let (root, object) = settings(text)?;
    let hidden = match object.get("exclude") {
        Some(found) => found.array_value().context("`exclude` is not a list")?,
        None => object.array_value_or_set("exclude"),
    };
    let own: Vec<_> = hidden
        .elements()
        .into_iter()
        .filter(|e| {
            let text = e.as_string_lit().and_then(|s| s.decoded_value().ok());
            text.is_some_and(|t| t.to_lowercase() == folder.to_lowercase())
        })
        .collect();
    if on {
        own.into_iter().for_each(|e| e.remove());
    } else if own.is_empty() {
        hidden.append(json!(folder));
    }
    Ok(root.to_string())
}

pub(super) fn disable_json_plugins(
    text: &str,
    ids: &[String],
    claude: bool,
) -> anyhow::Result<String> {
    let (root, object) = settings(text)?;
    let child = |parent: &CstObject, key: &str| match parent.get(key) {
        Some(prop) => prop.object_value().context("expected plugin settings"),
        None => Ok(parent.object_value_or_set(key)),
    };
    let plugins = child(&object, if claude { "enabledPlugins" } else { "plugins" })?;
    for id in ids {
        let (enabled, key) = if claude {
            (plugins.clone(), id.as_str())
        } else {
            (child(&plugins, id)?, "enabled")
        };
        match enabled.get(key) {
            Some(flag) => flag.set_value(json!(false)),
            None => {
                enabled.append(key, json!(false));
            }
        }
    }
    Ok(root.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONFIG: &str =
        "# mine\n[models]\ndefault = \"grok\"  # keep\n\n[compat.cursor]\nskills = true\n";

    #[test]
    fn toml_keeps_comments_and_adds_only_what_is_missing() {
        let add = ["~/a".to_string(), "~/b".to_string()];
        let once = toml_list(CONFIG, &["skills"], "ignore", &add).unwrap();
        assert_eq!(
            once,
            format!("{CONFIG}\n[skills]\nignore = [\"~/a\", \"~/b\"]\n")
        );
        assert_eq!(toml_list(&once, &["skills"], "ignore", &add).unwrap(), once);

        let off = toml_flag(CONFIG, &["compat", "cursor"], "rules", false).unwrap();
        assert_eq!(off, format!("{CONFIG}rules = false\n"));
        let old = "[compat.cursor]\nrules = true # why\n";
        let off = toml_flag(old, &["compat", "cursor"], "rules", false).unwrap();
        assert_eq!(off, "[compat.cursor]\nrules = false # why\n");
        let new = toml_flag("", &["compat", "cursor"], "rules", false).unwrap();
        assert_eq!(new, "[compat.cursor]\nrules = false\n");
    }

    #[test]
    fn json_keeps_comments_and_puts_rules_last() {
        let old = "{\n  // mine\n  \"permissions\": [\n    { \"action\": \"*\", \"resource\": \"*\", \"effect\": \"allow\" }\n  ],\n  \"model\": \"x\"\n}\n";
        let new = opencode_deny(old, &["s".into()]).unwrap();
        assert!(new.contains("// mine") && new.contains("\"model\": \"x\""));
        assert!(new.find("allow").unwrap() < new.find("deny").unwrap());
        let parsed: serde_json::Value = json5::from_str(&new).unwrap();
        assert_eq!(parsed["permissions"][1]["resource"], "s");
        let made = opencode_deny("", &["s".into()]).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&made).unwrap();
        assert_eq!(parsed["permissions"][0]["effect"], "deny");
    }

    #[test]
    fn a_switch_that_goes_off_and_on_leaves_the_text_as_it_was() {
        let codex = "# mine\nmodel = \"x\"\n\n[[skills.config]]\nname = \"other\"\nenabled = false\n\n[tui]\na = 1\n";
        let off = codex_switch(codex, "s", |_| false, false).unwrap();
        assert!(
            off.contains("[[skills.config]]\nname = \"s\"\nenabled = false\n"),
            "{off}"
        );
        assert_eq!(codex_switch(&off, "s", |_| false, true).unwrap(), codex);
        let alone = codex_switch("a = 1\n", "s", |_| false, false).unwrap();
        assert!(!alone.contains("[skills]"), "{alone}");
        assert_eq!(
            codex_switch(&alone, "s", |_| false, true).unwrap(),
            "a = 1\n"
        );
        // Turned off by its path.
        let path = "[[skills.config]]\npath = \"/s\"\nenabled = false\n";
        assert_eq!(codex_switch(path, "s", |p| p == "/s", true).unwrap(), "");
        // Turned off by a folder above it.
        let on = codex_switch(path, "s", |_| false, true).unwrap();
        assert!(on.ends_with("name = \"s\"\nenabled = true\n"), "{on}");

        let grok = "[skills]\ndisabled = [\"a\"] # why\n";
        let off = toml_list(grok, &["skills"], "disabled", &["s".into()]).unwrap();
        assert_eq!(
            toml_unlist(&off, &["skills"], "disabled", "s").unwrap(),
            grok
        );

        let open = "{\n  // mine\n  \"permissions\": [\n    { \"action\": \"*\", \"resource\": \"*\", \"effect\": \"allow\" }\n  ]\n}\n";
        let off = opencode_deny(open, &["s".into()]).unwrap();
        assert_eq!(opencode_allow(&off, "s").unwrap(), open);
        let wide = "{ \"permissions\": [{ \"action\": \"skill\", \"resource\": \"*\", \"effect\": \"deny\" }] }";
        let on = opencode_allow(wide, "s").unwrap();
        assert!(on.rfind("allow") > on.rfind("deny"), "{on}");

        let claude =
            "{\n  \"model\": \"x\",\n  \"skillOverrides\": {\n    \"a\": \"name-only\"\n  }\n}\n";
        let off = claude_switch(claude, "s", false).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&off).unwrap();
        assert_eq!(parsed["skillOverrides"]["s"], "off");
        assert_eq!(claude_switch(&off, "s", true).unwrap(), claude);

        let agy = "{\n  \"exclude\": [\"a\"]\n}\n";
        let off = antigravity_switch(agy, "S", false).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&off).unwrap();
        assert_eq!(parsed["exclude"][1], "S");
        assert_eq!(antigravity_switch(&off, "s", true).unwrap(), agy);
    }

    #[test]
    fn an_error_never_holds_the_text() {
        for error in [
            toml_list("key = SECRET", &["skills"], "ignore", &[]).unwrap_err(),
            toml_list("skills = \"SECRET\"", &["skills"], "ignore", &[]).unwrap_err(),
            opencode_deny("{ SECRET", &[]).unwrap_err(),
        ] {
            assert!(!format!("{error:?}").contains("SECRET"));
        }
    }
}
