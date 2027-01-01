//! `nikothine update` without a host updates this machine.
use std::io::{BufRead, IsTerminal, Write};
use std::process::ExitCode;

use nikothine_core::machine::self_update::{
    self, Channel, Check, Installed, Release, Rollback, RollbackPart, Stage, State,
};

#[derive(Default, Clone, Copy)]
pub struct Options {
    pub check: bool,
    pub force: bool,
    pub rollback: bool,
    pub yes: bool,
    pub restart: bool,
    pub json: bool,
}

fn short(commit: &str) -> &str {
    commit.get(..12).unwrap_or(commit)
}

/// `1.2.0` of a full build stamp.
fn number(version: &str) -> &str {
    version.split('+').next().unwrap_or(version)
}

fn describe_release(check: &Check, release: &Release) -> String {
    let current = check.current.as_deref().map_or("unknown", number);
    let dirty = if check.dirty {
        " (uncommitted changes)"
    } else {
        ""
    };
    let next = &release.version;
    let mut out = format!("Installed: {current}{dirty}\n");
    match check.state {
        State::UpToDate => {
            out += "nikothine is up to date.";
            if !check.helpers.is_empty() {
                out += &format!("\nLinux helpers are behind: {}.", check.helpers.join(", "));
            }
            return out;
        }
        State::Ahead => {
            out += &format!(
                "The installed version is newer than the latest release ({next}). Nothing to update."
            );
            return out;
        }
        State::Available if check.skipped => {
            out += &format!("You rolled back from {next}. nikothine waits for a newer release.");
        }
        State::Available => {
            let day = release.date.get(..10).unwrap_or(&release.date);
            out += &format!("Update available: nikothine {next}, released {day}.");
        }
    }
    out += &format!("\nRelease notes: {}", release.notes_url);
    if let Some(path) = &release.adds_cli {
        out += &format!("\nThe command-line tool will be added at {path}.");
    }
    for guard in &check.guards {
        out += &format!("\n{guard}");
    }
    out
}

/// Tells Mac users of a release build where Linux helpers come from.
fn helper_hint() -> &'static str {
    if cfg!(target_os = "macos") {
        "\nTo set up a Linux machine, run `nikothine update <host>`. It downloads the helper from the signed release when this Mac has none."
    } else {
        ""
    }
}

fn describe(check: &Check) -> String {
    if let Some(release) = &check.release {
        return describe_release(check, release);
    }
    let current = check.current.as_deref().unwrap_or("unknown");
    let dirty = if check.dirty {
        " (uncommitted changes)"
    } else {
        ""
    };
    let latest = short(&check.latest);
    let branch = &check.branch;
    let mut out = format!("Installed: {current}{dirty}\n");
    match check.state {
        State::UpToDate => {
            out += &format!("nikothine is up to date with {branch} ({latest}).");
            if !check.helpers.is_empty() {
                out += &format!("\nLinux helpers are behind: {}.", check.helpers.join(", "));
            }
        }
        State::Ahead => {
            out += &format!(
                "The installed build is newer than {branch} ({latest}). Nothing to update."
            );
        }
        State::Available => {
            if check.skipped {
                out += &format!(
                    "You rolled back from {latest} on {branch}. nikothine waits for a newer commit."
                );
            } else {
                out += &format!("Update available: {branch} is at {latest}.");
            }
            for guard in &check.guards {
                out += &format!("\n{guard}");
            }
        }
    }
    out
}

fn blocked(check: &Check, force: bool) -> bool {
    check.state == State::Available && (!check.guards.is_empty() || check.skipped) && !force
}

/// What happened to the open app after its bundle changed.
#[derive(Default)]
struct Reopened {
    reopen: bool,
    restarted: bool,
    error: Option<String>,
}

fn reopen(app: &str, changed: bool, options: Options) -> Reopened {
    if !changed || !self_update::app_running(app) {
        return Reopened::default();
    }
    if !options.restart {
        return Reopened {
            reopen: true,
            ..Reopened::default()
        };
    }
    if !options.json {
        println!("Restarting nikothine…");
    }
    match self_update::restart_app(app) {
        Ok(restarted) => Reopened {
            restarted,
            ..Reopened::default()
        },
        Err(error) => Reopened {
            reopen: true,
            restarted: false,
            error: Some(error),
        },
    }
}

impl Reopened {
    fn json(&self, done: &impl serde::Serialize) -> anyhow::Result<String> {
        let mut report = serde_json::to_value(done)?;
        report["reopen"] = self.reopen.into();
        report["restarted"] = self.restarted.into();
        report["restart_error"] = self.error.clone().into();
        Ok(serde_json::to_string_pretty(&report)?)
    }

    fn words(&self, which: &str) -> String {
        if self.restarted {
            format!("\nRestarted nikothine in the {which} version.")
        } else if let Some(error) = &self.error {
            format!("\n{error} Quit and reopen nikothine to use the {which} version.")
        } else if self.reopen {
            format!(
                "\nnikothine is open. Quit and reopen it to use the {which} version. `--restart` does that for you next time."
            )
        } else {
            String::new()
        }
    }

    fn code(&self) -> ExitCode {
        if self.error.is_some() {
            ExitCode::FAILURE
        } else {
            ExitCode::SUCCESS
        }
    }
}

fn report(done: &Installed) -> String {
    let mut out = format!("Updated to {}.", done.version);
    if done.cli_updated {
        out += &format!("\n  {}", done.cli);
    }
    for helper in &done.helpers_updated {
        out += &format!("\n  {helper}");
    }
    if done.app_updated {
        out += &format!("\n  {}", done.app);
    }
    if let Some(why) = &done.helpers_skipped {
        out += &format!("\nWarning: {why}");
    }
    out
}

pub fn run(options: Options) -> anyhow::Result<ExitCode> {
    if options.rollback {
        return roll_back(options);
    }
    let Options {
        check: check_only,
        force,
        json,
        ..
    } = options;
    let check = self_update::check().map_err(anyhow::Error::msg)?;
    let blocked = blocked(&check, force);
    if check_only || !check.installable() {
        if json {
            crate::print(&serde_json::to_string_pretty(&check)?)?;
        } else {
            let mut out = describe(&check);
            if check_only && check.installable() {
                out += if !blocked {
                    "\nRun `nikothine update` to install it."
                } else if check.skipped {
                    "\nRun `nikothine update --force` to install it again."
                } else {
                    "\nRun `nikothine update --force` to replace it."
                };
            }
            if check.release.is_some() {
                out += helper_hint();
            }
            crate::print(&out)?;
        }
        return Ok(ExitCode::SUCCESS);
    }
    if blocked {
        anyhow::bail!(
            "{}\nNothing was changed. Run `nikothine update --force` to {}.",
            describe(&check),
            if check.skipped {
                "install it again"
            } else {
                "replace it"
            }
        );
    }
    if !json {
        println!("{}", describe(&check));
    }
    let done = self_update::install(&check.latest, force, None, &|stage| {
        if !json && stage != Stage::Done {
            println!("{}…", progress(stage, check.release.as_ref()));
        }
    })
    .map_err(|error| match self_update::log() {
        Some(log) if log.exists() => anyhow::anyhow!("{error}\nLog: {}", log.display()),
        _ => anyhow::Error::msg(error),
    })?;
    let after = reopen(&done.app, done.app_updated, options);
    if json {
        crate::print(&after.json(&done)?)?;
    } else {
        let mut done = done;
        if check.release.is_some() {
            done.version = number(&done.version).to_owned();
        }
        crate::print(&(report(&done) + &after.words("new")))?;
    }
    Ok(after.code())
}

fn progress(stage: Stage, release: Option<&Release>) -> String {
    match (stage, release) {
        (Stage::Download, Some(release)) => format!(
            "{} nikothine {} ({:.1} MB)",
            stage.label(),
            release.version,
            release.size as f64 / 1_000_000.0
        ),
        _ => stage.label().to_owned(),
    }
}

fn part_name(id: &str) -> String {
    match id {
        "app" => "App".into(),
        "cli" => "CLI".into(),
        id => format!("Linux {} helper", id.trim_start_matches("linux-")),
    }
}

fn describe_parts(parts: &[RollbackPart]) -> String {
    let shown = |v: &Option<String>| v.clone().unwrap_or_else(|| "unknown".into());
    parts
        .iter()
        .map(|p| {
            format!(
                "  {}: {}\n    now:   {}\n    after: {}\n",
                part_name(&p.id),
                p.path,
                shown(&p.version),
                shown(&p.previous)
            )
        })
        .collect()
}

fn describe_rollback(preview: &Rollback) -> String {
    format!(
        "This swaps these builds with their backups:\n{}The current builds become the backups. Other machines and agent settings stay as they are.",
        describe_parts(&preview.parts)
    )
}

fn agreed(mut input: impl BufRead) -> bool {
    let mut line = String::new();
    input.read_line(&mut line).is_ok() && matches!(line.trim(), "y" | "Y" | "yes" | "Yes")
}

fn roll_back(options: Options) -> anyhow::Result<ExitCode> {
    let preview = self_update::rollback_preview().map_err(anyhow::Error::msg)?;
    if options.check && options.json {
        crate::print(&serde_json::to_string_pretty(&preview)?)?;
        return Ok(ExitCode::SUCCESS);
    }
    let Some(preview) = preview else {
        anyhow::bail!("There is no previous build to roll back to.");
    };
    if options.check {
        crate::print(&describe_rollback(&preview))?;
        return Ok(ExitCode::SUCCESS);
    }
    if !options.yes {
        if options.json || !std::io::stdin().is_terminal() {
            anyhow::bail!(
                "{}\nNothing was changed. Run `nikothine update --rollback --yes` to confirm.",
                describe_rollback(&preview)
            );
        }
        println!("{}", describe_rollback(&preview));
        print!("Roll back? [y/N] ");
        std::io::stdout().flush()?;
        if !agreed(std::io::stdin().lock()) {
            println!("Nothing was changed.");
            return Ok(ExitCode::SUCCESS);
        }
    }
    let released = self_update::channel() == Channel::Release;
    let done = self_update::roll_back(&preview.id).map_err(anyhow::Error::msg)?;
    let after = reopen(&done.app, done.app_changed, options);
    if options.json {
        crate::print(&after.json(&done)?)?;
    } else {
        let mut out = format!(
            "Rolled back to {}.",
            done.version
                .as_deref()
                .map(|v| if released { number(v) } else { v })
                .unwrap_or("the previous build")
        );
        for part in &done.parts {
            out += &format!("\n  {}", part.path);
        }
        out += "\nRun `nikothine update --rollback` again to undo this.";
        crate::print(&(out + &after.words("restored")))?;
    }
    Ok(after.code())
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::Parser;

    #[test]
    fn parses_local_and_remote_updates() {
        let parse = |args: &[&str]| crate::Cli::try_parse_from(args).map(|c| c.command);
        assert!(matches!(
            parse(&["nikothine", "update", "--check", "--force"]),
            Ok(crate::Command::Update {
                check: true,
                force: true,
                ..
            })
        ));
        assert!(matches!(
            parse(&["nikothine", "update", "mini", "-p", "22"]),
            Ok(crate::Command::Update {
                port: Some(22),
                check: false,
                ..
            })
        ));
        assert!(matches!(
            parse(&["nikothine", "update", "--rollback", "--yes", "--restart"]),
            Ok(crate::Command::Update {
                rollback: true,
                yes: true,
                restart: true,
                ..
            })
        ));
        for bad in [
            &["mini", "--force"][..],
            &["mini", "--check"],
            &["mini", "--rollback"],
            &["mini", "--restart"],
            &["--yes"],
            &["--rollback", "--force"],
            &["--check", "--restart"],
        ] {
            let args: Vec<_> = ["nikothine", "update"].iter().chain(bad).copied().collect();
            assert!(parse(&args).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn describes_each_state() {
        let mut check = Check {
            state: State::UpToDate,
            current: Some("0.1.0".into()),
            dirty: true,
            latest: "a".repeat(40),
            repository: "https://example.com/r".into(),
            branch: "main".into(),
            guards: vec![],
            skipped: false,
            helpers: vec![],
            release: None,
        };
        assert!(describe(&check).contains("up to date with main (aaaaaaaaaaaa)"));
        assert!(!check.installable());
        check.helpers.push("linux-aarch64".into());
        assert!(describe(&check).contains("Linux helpers are behind: linux-aarch64."));
        assert!(check.installable());
        check.state = State::Ahead;
        assert!(describe(&check).contains("newer than main"));
        check.state = State::Available;
        check.skipped = true;
        assert!(describe(&check).contains("rolled back from aaaaaaaaaaaa"));
        assert!(blocked(&check, false) && !blocked(&check, true));
        check.skipped = false;
        assert!(!blocked(&check, false));
        check.guards.push("Guard.".into());
        assert!(blocked(&check, false));
        assert!(describe(&check).ends_with("Update available: main is at aaaaaaaaaaaa.\nGuard."));
    }

    #[test]
    fn describes_a_signed_update() {
        let mut check = Check {
            state: State::Available,
            current: Some("1.0.0+git.aaaaaaaaaaaa.built.2027-01-01.1".into()),
            dirty: false,
            latest: "b".repeat(40),
            repository: "https://github.com/o/r".into(),
            branch: String::new(),
            guards: vec![],
            skipped: false,
            helpers: vec![],
            release: Some(Release {
                version: "1.1.0".into(),
                date: "2027-02-03T04:05:06Z".into(),
                notes_url: "https://github.com/o/r/releases/tag/v1.1.0".into(),
                size: 12_500_000,
                adds_cli: None,
            }),
        };
        assert_eq!(
            describe(&check),
            "Installed: 1.0.0\nUpdate available: nikothine 1.1.0, released 2027-02-03.\n\
             Release notes: https://github.com/o/r/releases/tag/v1.1.0"
        );
        assert_eq!(
            progress(Stage::Download, check.release.as_ref()),
            "Downloading nikothine 1.1.0 (12.5 MB)"
        );
        check.skipped = true;
        assert!(describe(&check).contains("rolled back from 1.1.0"));
        check.state = State::Ahead;
        assert!(describe(&check).contains("newer than the latest release (1.1.0)"));
        check.state = State::UpToDate;
        assert!(describe(&check).ends_with("nikothine is up to date."));
    }

    #[test]
    fn reports_helpers_and_restarts() {
        let done = Installed {
            commit: "a".repeat(40),
            version: "0.2.0".into(),
            app: "/app".into(),
            cli: "/cli".into(),
            app_updated: true,
            cli_updated: true,
            helpers_updated: vec!["/helper".into()],
            helpers_skipped: Some("Skipped.".into()),
            restart: false,
            log: String::new(),
        };
        assert_eq!(
            report(&done),
            "Updated to 0.2.0.\n  /cli\n  /helper\n  /app\nWarning: Skipped."
        );
        let mut after = Reopened {
            restarted: true,
            ..Reopened::default()
        };
        assert!(after.words("new").contains("Restarted"));
        assert!(after.json(&done).unwrap().contains("\"restarted\": true"));
        after = Reopened {
            reopen: true,
            ..Reopened::default()
        };
        assert!(after.words("new").contains("--restart"));
        after.error = Some("No.".into());
        assert!(after.words("new").contains("No. Quit and reopen"));
    }

    #[test]
    fn rollback_is_previewed_and_confirmed() {
        let preview = Rollback {
            id: "x".into(),
            parts: vec![RollbackPart {
                id: "linux-x86_64".into(),
                path: "/h".into(),
                version: Some("0.2.0".into()),
                previous: None,
                installed: "a".into(),
                backup: "b".into(),
            }],
            restart: false,
        };
        let words = describe_rollback(&preview);
        assert!(words.contains("Linux x86_64 helper: /h\n    now:   0.2.0\n    after: unknown"));
        assert!(agreed(&b"y\n"[..]));
        assert!(!agreed(&b"\n"[..]) && !agreed(&b"no\n"[..]) && !agreed(&b""[..]));
    }
}
