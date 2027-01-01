mod data;
mod gateway;
mod profiles;
mod self_update;

use std::fmt::Write as _;
use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Parser, Subcommand};
use nikothine_core::ask::{Question, Stop, ask};
use nikothine_core::compare::Side;
use nikothine_core::instructions::{Instructions, instructions};
use nikothine_core::intent::{Choices, Decision};
use nikothine_core::repair::{
    self, Action, Edit, Fix, Mode, Receipt, Step, Wanted, Way, What, history, undo,
};
use nikothine_core::usage::{Label, Usage, usage};
use nikothine_core::verify::{Check, Comparison, Covers, verify};
use nikothine_core::{
    AgentId, Colour, Effect, Env, Load, OffReason, Scan, Scope, Skill, machine, scan,
};

/// One home for every coding agent's setup
#[derive(Parser)]
#[command(version = nikothine_core::machine::BUILD_VERSION)]
struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Answer the desktop app over an SSH pipe until it disconnects
    #[command(hide = true)]
    Machine,
    /// Show CPU, memory and home disk use
    Status {
        /// Print the readings as JSON
        #[arg(long)]
        json: bool,
    },
    /// List agents, skills and whether each agent loads each skill
    Scan {
        /// Print everything as JSON
        #[arg(long)]
        json: bool,
    },
    /// Show one skill in every agent, with the reason for each problem
    Show { skill: String },
    /// Count how often each skill was used, from the logs of the agents
    Usage {
        /// Print everything as JSON
        #[arg(long)]
        json: bool,
    },
    /// List the instruction files each agent reads, such as AGENTS.md
    Instructions {
        /// Also read the files of this project folder
        folder: Option<PathBuf>,
        /// Print everything as JSON
        #[arg(long)]
        json: bool,
    },
    /// Find problems with a known repair, and show or make the repair
    ///
    /// Without --apply this only shows what would change.
    Fix {
        /// The name of one repair, as `nikothine fix` lists it
        id: Option<String>,
        /// Make the change. Without a name, this makes every repair marked as safe
        #[arg(long)]
        apply: bool,
        /// Print everything as JSON
        #[arg(long, conflicts_with = "apply")]
        json: bool,
    },
    /// Turn a skill on in one agent
    On { skill: String, agent: Name },
    /// Turn a skill off in one agent
    Off { skill: String, agent: Name },
    /// Give an agent a skill that another agent has
    ///
    /// Without --apply this only shows what would change. A link keeps one folder for both agents.
    Add {
        skill: String,
        agent: Name,
        /// Make a separate copy instead of a link
        #[arg(long, conflicts_with = "move")]
        copy: bool,
        /// Take the skill away from its old place
        #[arg(long)]
        r#move: bool,
        /// The skill folder to take, when there are several
        #[arg(long)]
        from: Option<PathBuf>,
        /// Make the change
        #[arg(long)]
        apply: bool,
        /// Print the preview as JSON
        #[arg(long, conflicts_with = "apply")]
        json: bool,
    },
    /// Delete one folder or link of a skill. A folder goes to the Trash
    ///
    /// Without --apply this only shows what would change.
    Delete {
        skill: String,
        /// The place, as `nikothine show` prints it
        path: PathBuf,
        /// Make the change
        #[arg(long)]
        apply: bool,
        /// Print the preview as JSON
        #[arg(long, conflicts_with = "apply")]
        json: bool,
    },
    /// Make every copy of a skill the same, and keep it that way
    ///
    /// The other copies become links to one folder. Without --apply this only shows what would change.
    Sync {
        skill: String,
        /// The copy that wins, as `nikothine show` prints it. Without it, the newest one
        #[arg(long)]
        from: Option<PathBuf>,
        /// Make the change
        #[arg(long)]
        apply: bool,
        /// Print the preview as JSON
        #[arg(long, conflicts_with = "apply")]
        json: bool,
    },
    /// Take back a change. Without a name it lists the changes
    Undo {
        id: Option<String>,
        /// Print the changes as JSON
        #[arg(long, conflicts_with = "id")]
        json: bool,
    },
    /// List your profiles, which are sets of skills with a name
    Profiles {
        /// Print everything as JSON
        #[arg(long)]
        json: bool,
    },
    /// Show, save or delete a profile, or turn its skills on or off
    #[command(subcommand)]
    Profile(profiles::Command),
    /// Write profiles to one file that you can share
    Export {
        /// The profiles. Without a name, all of them
        names: Vec<String>,
        /// Also put the files of your own skills in it
        #[arg(long)]
        files: bool,
        /// Where to write. Without this it goes to the terminal
        #[arg(short, long)]
        output: Option<PathBuf>,
    },
    /// Take profiles from a file that someone shared
    ///
    /// Without --apply this only shows what would change.
    Import {
        file: PathBuf,
        /// Also take the skills in it that this machine does not have
        #[arg(long)]
        files: bool,
        /// Make the change
        #[arg(long)]
        apply: bool,
        /// Print the result as JSON
        #[arg(long)]
        json: bool,
    },
    /// Back up or restore what the desktop app remembers
    #[command(subcommand)]
    Data(data::Command),
    /// Share connectors between agents through your own gateway
    #[command(subcommand)]
    Gateway(gateway::Command),
    /// Answers the browser version of the app. Reads arguments as JSON and prints JSON
    #[command(hide = true)]
    Rpc { method: String },
    /// Ask an agent for a repair. It reads a question of the app as JSON and prints the proposal
    #[command(hide = true)]
    Ask {
        /// Make the steps of a proposal instead
        #[arg(long)]
        apply: bool,
    },
    /// Compare the scan with what each agent says it loads
    ///
    /// Exits with 1 when a difference has no explanation, and with 2 when an agent did not answer.
    Verify {
        /// Print everything as JSON
        #[arg(long)]
        json: bool,
    },
    /// Update nikothine on this machine, or copy this Mac's build to other machines over SSH
    Update {
        /// SSH aliases, hosts or user@host. Leave out to update this machine
        hosts: Vec<String>,
        /// Port, when every host uses the same one
        #[arg(short, long)]
        port: Option<u16>,
        /// Only check whether this machine has an update
        #[arg(long, conflicts_with = "hosts")]
        check: bool,
        /// Replace a guarded build on this machine, or reinstall an update you rolled back from
        #[arg(long, conflicts_with = "hosts")]
        force: bool,
        /// Swap the app, CLI and Linux helpers on this machine with their backups
        #[arg(long, conflicts_with_all = ["hosts", "force"])]
        rollback: bool,
        /// Roll back without asking
        #[arg(long, requires = "rollback")]
        yes: bool,
        /// Quit and reopen nikothine on this Mac when its app changed
        #[arg(long, conflicts_with_all = ["hosts", "check"])]
        restart: bool,
        /// Print everything as JSON
        #[arg(long)]
        json: bool,
    },
}

#[derive(serde::Deserialize)]
struct Accepted {
    problem: String,
    title: String,
    steps: Vec<Step>,
    stamp: String,
}

#[derive(Clone, Copy, clap::ValueEnum)]
enum Name {
    Claude,
    Codex,
    Grok,
    Opencode,
    Agy,
    Fx,
}

impl From<Name> for AgentId {
    fn from(name: Name) -> Self {
        match name {
            Name::Claude => AgentId::ClaudeCode,
            Name::Codex => AgentId::Codex,
            Name::Grok => AgentId::Grok,
            Name::Opencode => AgentId::OpenCode,
            Name::Agy => AgentId::Antigravity,
            Name::Fx => AgentId::Fx,
        }
    }
}

fn main() -> anyhow::Result<ExitCode> {
    let cli = Cli::parse();
    let env = Env::current()?;
    if matches!(cli.command, Command::Machine) {
        machine::serve(&env, std::io::stdin().lock(), std::io::stdout().lock())?;
        return Ok(ExitCode::SUCCESS);
    }
    if let Command::Update {
        hosts,
        port,
        check,
        force,
        rollback,
        yes,
        restart,
        json,
    } = cli.command
    {
        if hosts.is_empty() && port.is_none() {
            return self_update::run(self_update::Options {
                check,
                force,
                rollback,
                yes,
                restart,
                json,
            });
        }
        if hosts.is_empty() {
            anyhow::bail!("Name at least one SSH host.");
        }
        let mut failed = false;
        let mut reports = Vec::new();
        for host in hosts {
            match machine::update(&host, port) {
                Ok(updated) => {
                    if !json {
                        println!("{}: updated {}", updated.host, updated.path);
                    }
                    reports.push(serde_json::json!({ "Ok": updated }));
                }
                Err(error) => {
                    failed = true;
                    if !json {
                        eprintln!("{host}: {error}");
                    }
                    reports.push(serde_json::json!({ "Err": { "host": host, "error": error } }));
                }
            }
        }
        if json {
            print(&serde_json::to_string_pretty(&reports)?)?;
        }
        return Ok(if failed {
            ExitCode::from(1)
        } else {
            ExitCode::SUCCESS
        });
    }
    if let Command::Status { json } = cli.command {
        let resources = machine::resources(&env.home);
        if json {
            print(&serde_json::to_string_pretty(
                &serde_json::json!({ "resources": resources }),
            )?)?;
        } else {
            print(&status_text(&resources))?;
        }
        return Ok(ExitCode::SUCCESS);
    }
    // Before the scan, because agents start the bridge often.
    let command = match cli.command {
        Command::Gateway(command) => return gateway::run(&env, command),
        Command::Data(command) => return data::run(&env, command),
        Command::Rpc { method } if method.starts_with("gateway") => {
            return gateway::rpc(&env, &method);
        }
        other => other,
    };
    let scan = scan(&env);
    match command {
        Command::Gateway(_)
        | Command::Data(_)
        | Command::Machine
        | Command::Status { .. }
        | Command::Update { .. } => {
            unreachable!()
        }
        Command::Scan { json } => {
            if json {
                print(&serde_json::to_string_pretty(&scan)?)?;
            } else {
                print(&scan_text(&scan, &env))?;
            }
            Ok(ExitCode::SUCCESS)
        }
        Command::Show { skill } => {
            let Some(found) = scan.skills.iter().find(|s| s.name == skill) else {
                anyhow::bail!(
                    "no agent on {} has a skill named {skill}",
                    nikothine_core::THIS_MACHINE
                );
            };
            print(&skill_text(found, &env))?;
            Ok(ExitCode::SUCCESS)
        }
        Command::Usage { json } => {
            let usage = usage(&env, &scan)?;
            if json {
                print(&serde_json::to_string_pretty(&usage)?)?;
            } else {
                print(&usage_text(&usage, &env))?;
            }
            Ok(ExitCode::SUCCESS)
        }
        Command::Instructions { folder, json } => {
            if let Some(folder) = folder.as_deref().filter(|f| !f.is_dir()) {
                anyhow::bail!("{} is not a folder", folder.display());
            }
            let found = instructions(&env, &scan, folder.as_deref());
            if json {
                print(&serde_json::to_string_pretty(&found)?)?;
            } else {
                print(&instructions_text(&found, &env))?;
            }
            Ok(ExitCode::SUCCESS)
        }
        Command::Fix { id, apply, json } => {
            let mut found = repair::fixes(&env, &scan, &instructions(&env, &scan, None));
            let narrowed = respect_choices(&env, &scan, &mut found)?;
            let chosen: Vec<&Fix> = match &id {
                Some(id) => vec![found.iter().find(|f| f.id == *id).ok_or_else(|| {
                    anyhow::anyhow!("there is no repair named {id}. `nikothine fix` lists them")
                })?],
                None if apply => found
                    .iter()
                    .filter(|f| f.mode == Mode::Automatic && f.error.is_none())
                    .collect(),
                None => found.iter().collect(),
            };
            if json {
                print(&serde_json::to_string_pretty(&chosen)?)?;
                return Ok(ExitCode::SUCCESS);
            }
            if apply && narrowed && id.as_deref() == Some("out-of-sync") {
                let selection = chosen[0];
                if let Some(error) = &selection.error {
                    anyhow::bail!("{error}");
                }
                return done(&repair::sync_copies(
                    &env,
                    &selection.skills,
                    &selection.stamp,
                )?);
            }
            if apply {
                fix(&env, &chosen)
            } else {
                print(&fixes_text(&chosen, id.is_some(), &env))?;
                Ok(ExitCode::SUCCESS)
            }
        }
        Command::Ask { apply } => {
            let input = std::io::read_to_string(std::io::stdin())?;
            let text = if apply {
                let accepted: Accepted = serde_json::from_str(&input)?;
                let Accepted {
                    problem,
                    title,
                    steps,
                    stamp,
                } = accepted;
                let made = repair::accept(&env, &problem, &title, &steps, &stamp)?;
                serde_json::to_string_pretty(&made)?
            } else {
                let question: Question = serde_json::from_str(&input)?;
                let files = instructions(&env, &scan, None);
                let made = ask(&env, &scan, &files, &question, &Stop::default())?;
                serde_json::to_string_pretty(&made)?
            };
            print(&text)?;
            Ok(ExitCode::SUCCESS)
        }
        Command::Sync {
            skill,
            from,
            apply,
            json,
        } => {
            check_choice(&env, &scan, &skill, None)?;
            let from = match from {
                Some(from) => env.expand(&from.to_string_lossy()),
                None => repair::newest(&scan, &skill)?,
            };
            change(&env, &scan, &Action::Sync { skill, from }, apply, json)
        }
        Command::Profiles { json } => profiles::list(&env, &scan, json),
        Command::Profile(command) => profiles::run(&env, &scan, command),
        Command::Export {
            names,
            files,
            output,
        } => profiles::export(&env, &scan, &names, files, output.as_deref()),
        Command::Import {
            file,
            files,
            apply,
            json,
        } => profiles::import(&env, &scan, &file, files, apply, json),
        Command::Rpc { method } => profiles::rpc(&env, &scan, &method),
        Command::On { skill, agent } => switch(&env, skill, agent, true),
        Command::Off { skill, agent } => switch(&env, skill, agent, false),
        Command::Add {
            skill,
            agent,
            copy,
            r#move,
            from,
            apply,
            json,
        } => {
            check_choice(&env, &scan, &skill, Some(agent.into()))?;
            let from = match from {
                Some(from) => env.expand(&from.to_string_lossy()),
                None => source(&scan, &skill)?,
            };
            let action = Action::Add {
                skill,
                agent: agent.into(),
                from,
                way: match (copy, r#move) {
                    (_, true) => Way::Move,
                    (true, _) => Way::Copy,
                    _ => Way::Link,
                },
            };
            change(&env, &scan, &action, apply, json)
        }
        Command::Delete {
            skill,
            path,
            apply,
            json,
        } => {
            let path = env.expand(&path.to_string_lossy());
            let action = Action::Delete { skill, path };
            change(&env, &scan, &action, apply, json)
        }
        Command::Undo { id: Some(id), .. } => {
            let done = undo(&env, &id)?;
            print(&format!("Undone: {}", done.title))?;
            Ok(ExitCode::SUCCESS)
        }
        Command::Undo { id: None, json } => {
            let all = history(&env)?;
            print(&if json {
                serde_json::to_string_pretty(&all)?
            } else {
                history_text(&all, &env)
            })?;
            Ok(ExitCode::SUCCESS)
        }
        Command::Verify { json } => {
            let checks = verify(&env, &scan);
            if json {
                print(&serde_json::to_string_pretty(&checks)?)?;
            } else {
                print(&verify_text(&checks, &env))?;
            }
            Ok(exit_code(&checks))
        }
    }
}

fn status_text(r: &machine::Resources) -> String {
    let capacity = |c: &Option<machine::Capacity>| match c {
        Some(c) => format!(
            "{:.1} / {:.1} GiB",
            c.used as f64 / 1073741824.,
            c.total as f64 / 1073741824.
        ),
        None => "unknown".to_string(),
    };
    let cpu = r
        .cpu
        .map(|n| format!("{n:.0}%"))
        .unwrap_or_else(|| "unknown".into());
    format!(
        "{}\nCPU     {cpu}\nMemory  {}\nDisk    {}\n",
        r.hostname.as_deref().unwrap_or("unknown"),
        capacity(&r.memory),
        capacity(&r.disk)
    )
}

fn switch(env: &Env, skill: String, agent: Name, on: bool) -> anyhow::Result<ExitCode> {
    let agent = agent.into();
    done(&repair::change_skill(
        env,
        &Action::Switch { skill, agent, on },
        None,
    )?)
}

fn change(
    env: &Env,
    scan: &Scan,
    action: &Action,
    apply: bool,
    json: bool,
) -> anyhow::Result<ExitCode> {
    let preview = repair::preview(env, scan, action)?;
    if apply {
        return done(&repair::change_skill(env, action, Some(&preview.stamp))?);
    }
    if json {
        print(&serde_json::to_string_pretty(&preview)?)?;
        return Ok(ExitCode::SUCCESS);
    }
    let mut out = format!("{}\n", preview.title);
    for note in &preview.notes {
        let _ = writeln!(out, "  {note}");
    }
    edits_text(&mut out, &preview.edits, true, env);
    out.push_str("Add --apply to make the change.\n");
    print(&out)?;
    Ok(ExitCode::SUCCESS)
}

fn done(receipt: &Receipt) -> anyhow::Result<ExitCode> {
    print(&format!(
        "Done: {}\n  Agents that are open now use it from their next session\n  Take it back with `nikothine undo {}`",
        receipt.title, receipt.id
    ))?;
    Ok(ExitCode::SUCCESS)
}

/// The place a loaded skill comes from, or any place when no agent loads it.
fn source(scan: &Scan, name: &str) -> anyhow::Result<PathBuf> {
    let skill = scan.skills.iter().find(|s| s.name == name);
    let entries = skill.iter().flat_map(|s| &s.cells).flat_map(|c| &c.entries);
    let mut entries: Vec<_> = entries.filter(|e| e.copy.is_some()).collect();
    let trashed = |p: &PathBuf| p.components().any(|c| c.as_os_str() == ".trash");
    entries.sort_by_key(|e| {
        let gone = trashed(&e.path) || e.copy.as_ref().is_some_and(trashed);
        (gone, !e.is_loaded(), e.scope != Scope::User)
    });
    let entry = entries.first();
    let entry = entry.ok_or_else(|| {
        anyhow::anyhow!(
            "no agent on {} has a skill named {name}",
            nikothine_core::THIS_MACHINE
        )
    })?;
    Ok(entry.path.clone())
}

/// A named sync also replaces copies the Library leaves alone. Check the same
/// choice on both the preview and the apply invocation.
fn check_choice(env: &Env, scan: &Scan, name: &str, target: Option<AgentId>) -> anyhow::Result<()> {
    let choices = Choices::read(env)?;
    let Some(skill) = scan.skills.iter().find(|s| s.name == name) else {
        return Ok(());
    };
    if !choices.contains(name) {
        return Ok(());
    }
    let fixes = repair::fixes(env, scan, &instructions(env, scan, None));
    let fix = fixes
        .iter()
        .find(|f| f.id == "out-of-sync" && f.skills.iter().any(|s| s == name));
    anyhow::ensure!(
        !target.is_some_and(|agent| choices.excludes(name, agent))
            && choices.decision(scan, skill, fix) == Decision::Open,
        "This would affect a kept or excluded skill. Review the choice in Sync or Library first."
    );
    Ok(())
}

/// Never reuse the original edits or stamp after taking a skill out. The
/// selected-copies path also checks for shared folders and rechecks on apply.
fn respect_choices(env: &Env, scan: &Scan, fixes: &mut Vec<Fix>) -> anyhow::Result<bool> {
    let Some(index) = fixes.iter().position(|f| f.id == "out-of-sync") else {
        return Ok(false);
    };
    let choices = Choices::read(env)?;
    let fix = &mut fixes[index];
    let mut left = Vec::new();
    let mut review = false;
    for name in &fix.skills {
        let Some(skill) = scan.skills.iter().find(|s| s.name == *name) else {
            anyhow::bail!("The skill list changed. Check again.");
        };
        match choices.decision(scan, skill, Some(fix)) {
            Decision::Held => continue,
            Decision::Review => review = true,
            Decision::Open => {}
        }
        left.push(name.clone());
    }
    if left.is_empty() {
        fixes.remove(index);
        return Ok(false);
    }
    if !review && left.len() == fix.skills.len() {
        return Ok(false);
    }
    fix.skills = left;
    fix.versions = None;
    fix.agents.clear();
    fix.edits.clear();
    fix.stamp.clear();
    fix.note = None;
    fix.title = "Skill copies differ".to_owned();
    let preview = if review {
        Err(anyhow::anyhow!(
            "Some copies are protected or could not be checked. Review them in Sync."
        ))
    } else {
        repair::preview_copies(env, &fix.skills)
    };
    match preview {
        Ok(plan) => {
            fix.title = plan.title;
            fix.edits = plan.edits;
            fix.stamp = plan.stamp;
            fix.note = Some(plan.notes.join(" "));
            fix.error = None;
        }
        Err(error) => {
            fix.action = "Review copies".to_owned();
            fix.error = Some(error.to_string());
        }
    }
    Ok(true)
}

fn fix(env: &Env, chosen: &[&Fix]) -> anyhow::Result<ExitCode> {
    let wanted = chosen.iter().map(|f| Wanted {
        id: f.id.clone(),
        stamp: f.stamp.clone(),
    });
    let done = repair::apply_all(env, &wanted.collect::<Vec<_>>());
    for receipt in &done.made {
        print(&format!(
            "Fixed: {}\n  Take it back with `nikothine undo {}`",
            receipt.title, receipt.id
        ))?;
    }
    for error in &done.failed {
        eprintln!("Not fixed: {error}");
    }
    if chosen.is_empty() {
        print("There is nothing to fix that is marked as safe")?;
    }
    Ok(if done.failed.is_empty() {
        ExitCode::SUCCESS
    } else {
        ExitCode::FAILURE
    })
}

fn fixes_text(fixes: &[&Fix], one: bool, env: &Env) -> String {
    let mut out = String::new();
    if fixes.is_empty() {
        out.push_str(&format!(
            "nikothine knows no repair that {} needs\n",
            nikothine_core::THIS_MACHINE
        ));
    }
    for fix in fixes {
        let mode = match fix.mode {
            _ if fix.error.is_some() => "unavailable",
            Mode::Automatic => "safe",
            Mode::Review => "look first",
            Mode::ByYou => "you run it",
        };
        let _ = writeln!(out, "{} [{}, {mode}]", fix.title, fix.id);
        let _ = writeln!(out, "  {}", fix.why);
        if !fix.skills.is_empty() {
            let _ = writeln!(out, "  Skills: {}", fix.skills.join(", "));
        }
        if let Some(tokens) = fix.tokens {
            let _ = writeln!(out, "  Saves about {tokens} tokens in every session");
        }
        let _ = writeln!(out, "  Repair: {}", fix.action);
        for note in fix.note.iter().chain(&fix.command).chain(&fix.error) {
            let _ = writeln!(out, "    {note}");
        }
        edits_text(&mut out, &fix.edits, one, env);
        out.push('\n');
    }
    if !one && !fixes.is_empty() {
        out.push_str(
            "`nikothine fix NAME` shows every line that changes. Add --apply to make the change.\n",
        );
    }
    out
}

fn edits_text(out: &mut String, edits: &[Edit], lines: bool, env: &Env) {
    for edit in edits {
        let what = match &edit.what {
            What::Edit => String::new(),
            What::NewFile => ": new file".into(),
            What::RemoveFile => ": remove file".into(),
            What::NewLink { to } => format!(": link to {}", env.short(to)),
            What::NewFolder { from, files } => {
                format!(": copy of {} ({files} files)", env.short(from))
            }
            What::RemoveLink => ": the link goes away".into(),
            What::SwapForLink { to } => format!(": becomes a link to {}", env.short(to)),
            What::SwapForCopy { from } => format!(": becomes a copy of {}", env.short(from)),
            What::MoveFolder { to } => format!(": moves to {}", env.short(to)),
            What::RemoveFolder { files } => format!(": to the Trash ({files} files)"),
        };
        let _ = writeln!(out, "    {}{what}", env.short(&edit.path));
        for line in edit.lines.iter().flat_map(|h| &h.lines).filter(|_| lines) {
            let mark = if line.side == Side::First { '-' } else { '+' };
            let _ = writeln!(out, "      {mark} {}", line.text);
        }
    }
}

fn history_text(all: &[Receipt], env: &Env) -> String {
    let mut out = String::new();
    if all.is_empty() {
        out.push_str(&format!(
            "nikothine has changed nothing on {}\n",
            nikothine_core::THIS_MACHINE
        ));
    }
    for receipt in all {
        let state = if receipt.undone { ", undone" } else { "" };
        let _ = writeln!(out, "{}{state}  {}", receipt.id, receipt.title);
        for file in &receipt.files {
            let _ = writeln!(out, "  {}", env.short(&file.path));
        }
    }
    out
}

/// `println!` panics when the reader goes away, as in `nikothine scan | head`.
fn print(text: &str) -> std::io::Result<()> {
    use std::io::Write;
    match writeln!(std::io::stdout().lock(), "{}", text.trim_end()) {
        Err(e) if e.kind() == std::io::ErrorKind::BrokenPipe => Ok(()),
        other => other,
    }
}

fn exit_code(checks: &[(AgentId, Check)]) -> ExitCode {
    let differs = checks
        .iter()
        .any(|(_, c)| comparisons(c).any(|c| !c.unexplained.is_empty()));
    let failed = checks
        .iter()
        .any(|(_, c)| matches!(c, Check::Failed { .. }));
    ExitCode::from(match (differs, failed) {
        (true, _) => 1,
        (false, true) => 2,
        (false, false) => 0,
    })
}

fn comparisons(check: &Check) -> impl Iterator<Item = &Comparison> {
    let (skills, instructions) = match check {
        Check::Compared {
            skills,
            instructions,
        } => (Some(skills), instructions.as_ref()),
        _ => (None, None),
    };
    skills.into_iter().chain(instructions)
}

fn scan_text(scan: &Scan, env: &Env) -> String {
    let mut out = String::new();
    for agent in &scan.agents {
        let loaded = scan.entries(agent.id).filter(|e| e.is_loaded()).count();
        let version = agent.version.as_deref().unwrap_or("version unknown");
        let _ = writeln!(out, "{:<12} {version:<16} {loaded:>4} skills", agent.name);
    }
    for client in scan.clients.iter().flatten() {
        let status = if client.installed {
            "app found"
        } else {
            "data folder found"
        };
        let _ = writeln!(out, "{:<12} runs agents · {status}", client.id.name());
    }
    for other in &scan.unsupported {
        let state = match other.name {
            // The desktop app's agent inspection reads these.
            "GitHub Copilot" => "inspection only, in the nikothine app",
            _ => "not supported yet",
        };
        let _ = writeln!(out, "{:<12} {state}", other.name);
    }
    for moved in scan.moved.iter().flatten() {
        let _ = writeln!(
            out,
            "\nNote: {} moves the folder of {}. nikothine reads and changes only {}.",
            moved.variable,
            moved.agent.name(),
            moved.standard
        );
    }
    for problem in &scan.problems {
        let path = env.short(&problem.path);
        let _ = writeln!(out, "\nCould not read {path}: {}", problem.message);
    }
    let width = scan.skills.iter().map(|s| s.name.chars().count()).max();
    let width = width.unwrap_or(0).min(44);
    let _ = write!(out, "\n{:<width$}", "Skill");
    for agent in &scan.agents {
        let _ = write!(out, "  {}", agent.name);
    }
    out.push('\n');
    for skill in &scan.skills {
        let _ = write!(out, "{:<width$}", skill.name);
        for (cell, agent) in skill.cells.iter().zip(&scan.agents) {
            let mark = match cell.colour {
                Colour::Green => "yes",
                Colour::Amber => "limited",
                Colour::Red => "blocked",
                Colour::Gray if cell.entries.is_empty() => "-",
                Colour::Gray => "off",
            };
            let _ = write!(out, "  {mark:<w$}", w = agent.name.len());
        }
        out.truncate(out.trim_end().len());
        out.push('\n');
    }
    out.push_str("\n-    not in any folder this agent reads\n");
    out.push_str("off  found, but not loaded. `nikothine show <skill>` gives the reason\n");
    out
}

fn usage_text(usage: &Usage, env: &Env) -> String {
    let mut out = String::new();
    let mut names: Vec<(&str, u64)> = Vec::new();
    for agent in &usage.agents {
        let label = match agent.label {
            Label::Exact => "exact",
            Label::Inferred => "inferred from sessions that read the skill's file",
            Label::Unknown => "unknown, its logs cannot be read yet",
        };
        let _ = writeln!(out, "{:<12} {label}", agent.agent.name());
        for (name, count) in &agent.skills {
            let total = count.uses + count.typed;
            match names.iter_mut().find(|(n, _)| n == name) {
                Some((_, sum)) => *sum += total,
                None => names.push((name, total)),
            }
        }
    }
    names.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
    let width = names
        .iter()
        .map(|(n, _)| n.chars().count())
        .max()
        .unwrap_or(5);
    let _ = write!(out, "\n{:<width$}", "Skill");
    for agent in &usage.agents {
        let _ = write!(out, "  {}", agent.agent.name());
    }
    out.push('\n');
    for (name, _) in &names {
        let _ = write!(out, "{name:<width$}");
        for agent in &usage.agents {
            let text = match (agent.skills.get(*name), agent.label) {
                (_, Label::Unknown) => "?".to_string(),
                (None, _) => "-".to_string(),
                (Some(c), _) if c.typed > 0 => format!("{}+{}", c.uses, c.typed),
                (Some(c), _) => c.uses.to_string(),
            };
            let _ = write!(out, "  {text:<w$}", w = agent.agent.name().len());
        }
        out.truncate(out.trim_end().len());
        out.push('\n');
    }
    out.push_str("\n3+2  started 3 times by the model and typed 2 times by you\n");
    for path in &usage.unread {
        let _ = writeln!(
            out,
            "Could not read {}, so counts may be too low",
            env.short(path)
        );
    }
    out
}

fn skill_text(skill: &Skill, env: &Env) -> String {
    let mut out = String::new();
    for cell in &skill.cells {
        let _ = writeln!(out, "{}", cell.agent.name());
        if cell.entries.is_empty() {
            out.push_str("  not in any folder this agent reads\n");
        }
        for entry in &cell.entries {
            let path = env.short(&entry.path);
            let state = match &entry.load {
                Load::Loaded => "loaded".to_string(),
                Load::Off(reason) => format!("off, {}", reason_text(reason, env)),
            };
            let _ = writeln!(out, "  {path}: {state}");
            for finding in &entry.findings {
                let line = finding
                    .line
                    .map(|l| format!("line {l}: "))
                    .unwrap_or_default();
                let mark = match finding.effect {
                    Effect::Limits => "limited",
                    Effect::Blocks => "blocked",
                };
                let _ = writeln!(
                    out,
                    "    {mark}, {line}{} [{}]",
                    finding.message, finding.rule
                );
            }
        }
    }
    out
}

fn reason_text(reason: &OffReason, env: &Env) -> String {
    match reason {
        OffReason::Shadowed { by } => format!("{} is used instead", env.short(by)),
        OffReason::Disabled { setting } => format!("turned off by {setting}"),
        OffReason::Excluded { why } => why.clone(),
        OffReason::HiddenFolder => "it is in a hidden folder".into(),
        OffReason::BrokenLink { target } => {
            format!("it links to {}, which does not exist", env.short(target))
        }
        OffReason::Unreadable { why } => format!("it cannot be read: {why}"),
    }
}

fn verify_text(checks: &[(AgentId, Check)], env: &Env) -> String {
    let mut out = String::new();
    for (agent, check) in checks {
        let name = agent.name();
        match check {
            Check::NoReport => {
                let _ = writeln!(out, "{name:<12} cannot list its own skills");
            }
            Check::Failed { error } => {
                let _ = writeln!(out, "{name:<12} did not answer: {error}");
            }
            Check::Compared { .. } => {}
        }
        for c in comparisons(check) {
            let what = match c.covers {
                Covers::AllSkills => "skills",
                Covers::PluginSkills => "plugin skills, the only ones it lists",
                Covers::PluginFolders => "plugins, the only thing it lists",
                Covers::Instructions => "instruction files",
            };
            let _ = writeln!(
                out,
                "{name:<12} {} match, {} explained, {} unexplained ({what})",
                c.matched,
                c.explained.len(),
                c.unexplained.len()
            );
            for d in &c.explained {
                let _ = writeln!(out, "    {}: {}", d.name, d.what);
            }
            for d in &c.unexplained {
                let path = d.path.as_deref().map(|p| env.short(p)).unwrap_or_default();
                let _ = writeln!(out, "  ! {}: {} {path}", d.name, d.what);
            }
        }
    }
    out
}

fn instructions_text(found: &Instructions, env: &Env) -> String {
    let mut out = String::new();
    for agent in &found.agents {
        let name = agent.agent.name();
        let _ = writeln!(
            out,
            "{name}, about {} tokens in every session",
            agent.tokens
        );
        if agent.files.is_empty() {
            out.push_str("  no instruction files\n");
        }
        for file in &agent.files {
            let state = match &file.load {
                Load::Off(reason) => format!("off, {}", reason_text(reason, env)),
                Load::Loaded if file.on_demand => "read when it applies".into(),
                Load::Loaded => format!("{} tokens", file.tokens),
            };
            let indent = if file.imported_by.is_some() {
                "    "
            } else {
                "  "
            };
            let _ = writeln!(out, "{indent}{}: {state}", env.short(&file.path));
            for finding in &file.findings {
                let _ = writeln!(out, "{indent}  ! {} [{}]", finding.message, finding.rule);
            }
        }
        for finding in &agent.findings {
            let _ = writeln!(out, "  ! {} [{}]", finding.message, finding.rule);
        }
    }
    for finding in &found.project {
        let _ = writeln!(out, "\n! {} [{}]", finding.message, finding.rule);
    }
    out
}
