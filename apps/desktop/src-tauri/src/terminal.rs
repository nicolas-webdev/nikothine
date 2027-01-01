//! Runs a command in a terminal window that you can see.

use std::collections::BTreeSet;
use std::fs;
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use nikothine_core::AgentId;
use nikothine_core::ask::session;

/// The commands that nikothine has shown. The window can start these and no others.
#[derive(Default)]
pub struct Shown(Mutex<BTreeSet<String>>);

impl Shown {
    pub fn add<'a>(&self, commands: impl Iterator<Item = &'a String>) {
        let mut all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        all.extend(commands.cloned());
    }

    pub fn has(&self, command: &str) -> bool {
        let all = self.0.lock().unwrap_or_else(PoisonError::into_inner);
        all.contains(command)
    }
}

/// One word for the shell, whatever is in it.
fn quote(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

/// Shows a line, runs the command from the home folder and leaves the window open.
fn script(line: &str, command: &str) -> String {
    let line = quote(&format!("% {line}"));
    format!(
        "#!/bin/zsh\nrm -f -- \"$0\"\ncd ~\nprint -r -- {line}\n{command}\n\
         code=$?\nprint\n\
         if (( code )); then print \"It stopped with code $code.\"; else print 'Done.'; fi\n\
         print 'Go back to nikothine and read again.'\n"
    )
}

fn save(script: &str) -> std::io::Result<PathBuf> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    let now = now.unwrap_or_default().as_nanos();
    let path = std::env::temp_dir().join(format!("nikothine-{now}.command"));
    let mut open = fs::OpenOptions::new();
    let mut file = open.write(true).create_new(true).mode(0o700).open(&path)?;
    file.write_all(script.as_bytes())?;
    Ok(path)
}

/// macOS opens a `.command` file in Terminal, or in the terminal you chose for such files.
pub fn run(command: &str) -> Result<(), String> {
    open(&script(command, command))
}

/// Starts a session with an agent. It keeps its own settings, so it asks you what it always asks.
pub fn talk(agent: AgentId, binary: &Path, prompt: &str) -> Result<(), String> {
    open(&session_script(agent, binary, prompt)?)
}

fn session_script(agent: AgentId, binary: &Path, prompt: &str) -> Result<String, String> {
    let odd = |c: char| c.is_control() && c != '\n';
    // A prompt that starts with a dash would be read as an option.
    if prompt.is_empty() || prompt.starts_with('-') || prompt.contains(odd) {
        return Err("this text cannot be given to an agent".into());
    }
    let mut words = vec![quote(&binary.to_string_lossy())];
    words.extend(session(agent).iter().map(|a| a.to_string()));
    words.push(quote(prompt));
    let line = format!("{}, with the prompt from nikothine", agent.command());
    Ok(script(&line, &words.join(" ")))
}

fn open(script: &str) -> Result<(), String> {
    let path = save(script).map_err(|e| e.to_string())?;
    match Command::new("/usr/bin/open").arg(&path).status() {
        Ok(status) if status.success() => Ok(()),
        _ => {
            let _ = fs::remove_file(path);
            Err("no terminal opened".into())
        }
    }
}

// Only exact, fixed lines from Settings. Never interpolate a reported version or path.
pub fn updates(input: &str) -> Option<String> {
    let lines: Vec<_> = input.split('\n').collect();
    if lines.len() > 6
        || !lines.iter().all(|line| {
            matches!(
                *line,
                "claude update"
                    | "codex update"
                    | "grok update"
                    | "opencode upgrade"
                    | "agy update"
                    | "fx upgrade"
                    | "grok update --stable"
                    | "fx upgrade --channel stable"
                    | "grok update --alpha"
                    | "fx upgrade --channel dev"
            )
        })
    {
        return None;
    }
    let mut script = String::from("failed=0\n");
    for line in lines {
        script.push_str(&format!("command {line} || failed=1\n"));
    }
    script.push_str("(( failed == 0 ))");
    Some(script)
}

#[test]
fn only_fixed_update_commands_can_run_together() {
    assert!(updates("claude update").is_some());
    assert!(updates("codex update\ngrok update --alpha").is_some());
    for bad in [
        "",
        "claude install stable",
        "grok update --stable\nclaude install stable",
        "claude install latest",
        "codex update; echo x",
        "codex update\nwhoami",
        "fx upgrade $(id)",
    ] {
        assert!(updates(bad).is_none());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_script_shows_and_runs_the_command_and_removes_itself() {
        let command = "print -r -- 'a  $HOME' \"b\"; false";
        let path = save(&script(command, command)).unwrap();
        let out = Command::new(&path).output().unwrap();
        let text = String::from_utf8(out.stdout).unwrap();
        assert!(
            text.starts_with("% print -r -- 'a  $HOME' \"b\"; false\na  $HOME b\n"),
            "{text}"
        );
        assert!(text.contains("It stopped with code 1."), "{text}");
        assert!(!path.exists());
    }

    #[test]
    fn an_agent_gets_the_whole_prompt_as_one_word_and_nothing_in_it_runs() {
        let prompt = "It's `id` $(id) \"$HOME\"\n\n- two; false";
        let echo = Path::new("/usr/bin/printf");
        let path = save(&session_script(AgentId::Codex, echo, prompt).unwrap()).unwrap();
        let out = Command::new(&path).output().unwrap();
        let text = String::from_utf8(out.stdout).unwrap();
        assert_eq!(
            text,
            format!(
                "% codex, with the prompt from nikothine\n{prompt}\nDone.\n\
                 Go back to nikothine and read again.\n"
            )
        );
        for bad in ["", "--yolo", "a\u{1b}[2J", "a\0"] {
            assert!(session_script(AgentId::Codex, echo, bad).is_err());
        }
    }
}
