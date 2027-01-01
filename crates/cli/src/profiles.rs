//! The commands for profiles, and for the file that carries them to another Mac.

use std::fmt::Write as _;
use std::path::Path;
use std::process::ExitCode;

use anyhow::{Context, bail, ensure};
use clap::Subcommand;
use nikothine_core::cloud;
use nikothine_core::instructions::instructions;
use nikothine_core::profiles::setup::{self, Import, ImportState};
use nikothine_core::profiles::{self, Profile, Turn, Turned};
use nikothine_core::{AgentId, Env, NewServer, Scan, repair};
use serde::Deserialize;
use serde::de::DeserializeOwned;

use crate::{Name, done, edits_text, print};

#[derive(Subcommand)]
pub enum Command {
    /// List the skills of a profile
    Show { name: String },
    /// Make a profile, or replace the one with this name
    Save {
        name: String,
        /// What it is for. Without this, a profile that exists keeps its text
        #[arg(long)]
        about: Option<String>,
        #[arg(required = true)]
        skills: Vec<String>,
    },
    /// Delete a profile. Its skills stay as they are
    Delete { name: String },
    /// Turn its skills on
    ///
    /// Without --apply this only shows what would change.
    On(Switch),
    /// Turn its skills off
    ///
    /// Without --apply this only shows what would change.
    Off(Switch),
    /// Turn its skills on and all others off
    ///
    /// Without --apply this only shows what would change.
    Only(Switch),
}

#[derive(clap::Args)]
pub struct Switch {
    name: String,
    #[arg(required = true)]
    agents: Vec<Name>,
    /// Make the change
    #[arg(long)]
    apply: bool,
    /// Print the result as JSON
    #[arg(long)]
    json: bool,
}

fn find(env: &Env, name: &str) -> anyhow::Result<Option<Profile>> {
    let mut all = profiles::list(env)?.into_iter();
    Ok(all.find(|p| p.name.to_lowercase() == name.trim().to_lowercase()))
}

fn get(env: &Env, name: &str) -> anyhow::Result<Profile> {
    find(env, name)?.with_context(|| {
        format!("there is no profile named {name}. `nikothine profiles` lists them")
    })
}

fn is_here(scan: &Scan, skill: &str) -> bool {
    scan.skills.iter().any(|s| s.name == skill)
}

fn say(text: &str) -> anyhow::Result<ExitCode> {
    print(text)?;
    Ok(ExitCode::SUCCESS)
}

pub fn list(env: &Env, scan: &Scan, json: bool) -> anyhow::Result<ExitCode> {
    let all = profiles::list(env)?;
    if json {
        return say(&serde_json::to_string_pretty(&all)?);
    }
    let mut out = String::new();
    if all.is_empty() {
        out.push_str("There are no profiles. `nikothine profile save NAME SKILL...` makes one\n");
    }
    for profile in &all {
        let _ = write!(out, "{}: {} skills", profile.name, profile.skills.len());
        let gone = profile.skills.iter().filter(|s| !is_here(scan, s)).count();
        if gone > 0 {
            let _ = write!(out, ", {gone} not on {}", nikothine_core::THIS_MACHINE);
        }
        out.push('\n');
        for line in profile.about.lines() {
            let _ = writeln!(out, "  {line}");
        }
    }
    say(&out)
}

pub fn run(env: &Env, scan: &Scan, command: Command) -> anyhow::Result<ExitCode> {
    match command {
        Command::Show { name } => say(&profile_text(scan, &get(env, &name)?)),
        Command::Save {
            name,
            about,
            skills,
        } => {
            let old = find(env, &name)?;
            let (id, old_about) = old.map(|p| (p.id, p.about)).unwrap_or_default();
            let profile = Profile {
                id,
                name,
                about: about.unwrap_or(old_about),
                skills,
            };
            say(&profile_text(scan, &profiles::save(env, profile)?))
        }
        Command::Delete { name } => {
            let profile = get(env, &name)?;
            profiles::remove(env, &profile.id)?;
            say(&format!("Deleted: {}", profile.name))
        }
        Command::On(switch) => turn(env, scan, switch, Turn::On),
        Command::Off(switch) => turn(env, scan, switch, Turn::Off),
        Command::Only(switch) => turn(env, scan, switch, Turn::Only),
    }
}

fn profile_text(scan: &Scan, profile: &Profile) -> String {
    let mut out = format!("{}\n", profile.name);
    for line in profile.about.lines() {
        let _ = writeln!(out, "  {line}");
    }
    for skill in &profile.skills {
        let here = is_here(scan, skill);
        let state = if here {
            String::new()
        } else {
            format!(": not on {}", nikothine_core::THIS_MACHINE)
        };
        let _ = writeln!(out, "  - {skill}{state}");
    }
    out
}

fn turn(env: &Env, scan: &Scan, switch: Switch, turn: Turn) -> anyhow::Result<ExitCode> {
    let profile = get(env, &switch.name)?;
    let agents: Vec<AgentId> = switch.agents.into_iter().map(AgentId::from).collect();
    let files = instructions(env, scan, None);
    let turned = profiles::turn(env, scan, &files, &profile, &agents, turn);
    if turn == Turn::Only {
        let emptied = profiles::would_empty(scan, &profile, &turned);
        if !emptied.is_empty() {
            let names: Vec<&str> = emptied.iter().map(|a| a.name()).collect();
            bail!(
                "{} would have none of the skills of {} on, so turning off all others was refused. Nothing was changed",
                names.join(" and "),
                profile.name
            );
        }
    }
    if switch.apply && !turned.plan.edits.is_empty() {
        let receipt = profiles::make(env, &profile, &agents, turn, &turned.plan.stamp)?;
        if switch.json {
            return say(&serde_json::to_string_pretty(&receipt)?);
        }
        let left = left_text(&turned);
        if !left.is_empty() {
            print(&left)?;
        }
        return done(&receipt);
    }
    if switch.json {
        ensure!(!switch.apply, "there is nothing to change");
        return say(&serde_json::to_string_pretty(&turned)?);
    }
    let mut out = format!(
        "{}\n  {} skills go on and {} go off\n",
        turned.title, turned.turned_on, turned.turned_off
    );
    edits_text(&mut out, &turned.plan.edits, true, env);
    out.push_str(&left_text(&turned));
    out.push_str(match turned.plan.edits.is_empty() {
        true => "There is nothing to change.\n",
        false => "Add --apply to make the change.\n",
    });
    say(&out)
}

/// What does not get the state you asked for.
fn left_text(turned: &Turned) -> String {
    let mut out = String::new();
    for skipped in &turned.skipped {
        let _ = writeln!(out, "  Skipped, {}", skipped.why);
        let _ = writeln!(out, "    {}", skipped.skills.join(", "));
    }
    for refused in &turned.plan.refused {
        let _ = writeln!(out, "  Not possible: {refused}");
    }
    out
}

pub fn export(
    env: &Env,
    scan: &Scan,
    names: &[String],
    files: bool,
    output: Option<&Path>,
) -> anyhow::Result<ExitCode> {
    let chosen: Vec<Profile> = match names.is_empty() {
        true => profiles::list(env)?,
        false => names
            .iter()
            .map(|n| get(env, n))
            .collect::<anyhow::Result<_>>()?,
    };
    ensure!(!chosen.is_empty(), "there are no profiles to export");
    let ids: Vec<String> = chosen.into_iter().map(|p| p.id).collect();
    let made = setup::export(env, scan, &ids, files)?;
    // Not on the standard output, which can be the file.
    for left in &made.left_out {
        eprintln!("Without its files, {left}");
    }
    let Some(path) = output else {
        return say(&made.text);
    };
    std::fs::write(path, &made.text).with_context(|| path.display().to_string())?;
    say(&format!(
        "Wrote {} with the files of {} skills",
        path.display(),
        made.included.len()
    ))
}

pub fn import(
    env: &Env,
    scan: &Scan,
    file: &Path,
    files: bool,
    apply: bool,
    json: bool,
) -> anyhow::Result<ExitCode> {
    let about = std::fs::metadata(file).with_context(|| file.display().to_string())?;
    ensure!(about.is_file(), "{} is not a file", file.display());
    ensure!(
        about.len() <= setup::LARGEST as u64,
        "the file is over 20 MB"
    );
    let text = std::fs::read_to_string(file).with_context(|| file.display().to_string())?;
    let preview = setup::preview_import(env, scan, &text, files)?;
    if apply {
        let made = setup::import(env, &text, files, &preview.stamp)?;
        if json {
            return say(&serde_json::to_string_pretty(&made)?);
        }
        for profile in &made.profiles {
            print(&format!("Imported: {}", profile.name))?;
        }
        return match &made.receipt {
            Some(receipt) => done(receipt),
            None => Ok(ExitCode::SUCCESS),
        };
    }
    if json {
        return say(&serde_json::to_string_pretty(&preview)?);
    }
    let mut out = import_text(&preview);
    edits_text(&mut out, &preview.edits, true, env);
    if !files && preview.skills.iter().any(|s| s.state == ImportState::New) {
        out.push_str("Add --files to take the new skills too.\n");
    }
    out.push_str("Add --apply to make the change.\n");
    say(&out)
}

fn import_text(preview: &Import) -> String {
    let mut out = String::new();
    for profile in &preview.profiles {
        let replaces = match profile.exists {
            true => ", replaces the one that is here",
            false => "",
        };
        let _ = writeln!(out, "{}: {} skills{replaces}", profile.name, profile.skills);
        for missing in &profile.missing {
            let from = missing.from.as_deref().unwrap_or("origin unknown");
            let _ = writeln!(
                out,
                "  Not on {}: {} ({from})",
                nikothine_core::THIS_MACHINE,
                missing.skill
            );
        }
    }
    for skill in &preview.skills {
        let state = match &skill.state {
            ImportState::New => "new",
            ImportState::Same => "here already",
            ImportState::Different => "differs from the one that is here, which stays",
            ImportState::Refused { why } => why,
        };
        let _ = writeln!(out, "Skill {}: {state}", skill.name);
    }
    out
}

#[derive(Deserialize)]
struct Save {
    profile: Profile,
    expected: Option<Profile>,
    restore_id: Option<String>,
}

#[derive(Deserialize)]
struct Restore {
    id: String,
}

#[derive(Deserialize)]
struct Remove {
    id: String,
    expected: Option<Profile>,
}

#[derive(Deserialize)]
struct Preview {
    profile: Profile,
    agents: Vec<AgentId>,
    turn: Turn,
}

#[derive(Deserialize)]
struct Make {
    #[serde(flatten)]
    what: Preview,
    stamp: String,
}

#[derive(Deserialize)]
struct Export {
    ids: Vec<String>,
    with_files: bool,
}

#[derive(Deserialize)]
struct Take {
    text: String,
    take_skills: bool,
}

#[derive(Deserialize)]
struct TakeNow {
    #[serde(flatten)]
    what: Take,
    stamp: String,
}

#[derive(Deserialize)]
struct SaveIgnored {
    all: Vec<cloud::Ignored>,
}

#[derive(Deserialize)]
struct Connect {
    skills: bool,
    #[serde(default)]
    instructions: bool,
    #[serde(default)]
    mcp: bool,
}

#[derive(Deserialize)]
struct Kept {
    keep: cloud::Keep,
}

#[derive(Deserialize)]
struct SyncNow {
    keep: cloud::Keep,
    stamp: String,
}

/// Each method takes the parameters of the function it stands for, by their names in Rust.
pub fn rpc(env: &Env, scan: &Scan, method: &str) -> anyhow::Result<ExitCode> {
    fn arguments<T: DeserializeOwned>() -> anyhow::Result<T> {
        Ok(serde_json::from_reader(std::io::stdin().lock())?)
    }
    let answer = match method {
        "instruction_text" | "preview_plugins" | "disable_plugins" => {
            use nikothine_core::machine::{Machine, Request};
            let request = match method {
                "instruction_text" => {
                    let (folder, path, digest) = arguments()?;
                    Request::InstructionText {
                        folder,
                        path,
                        digest,
                    }
                }
                "preview_plugins" => Request::PreviewPlugins,
                _ => Request::DisablePlugins {
                    stamp: arguments()?,
                },
            };
            let mut machine = Machine::default();
            machine.answer(env, Request::Scan)?;
            Ok(machine.answer(env, request)?)
        }
        "library_source" => Ok(cloud::library::command(env, arguments()?)?),
        "library_check" => serde_json::to_value(cloud::library::check(
            env,
            &arguments::<Vec<cloud::library::Placement>>()?,
        )),
        "library_preview" => {
            serde_json::to_value(arguments::<cloud::library::Delivery>()?.preview(env)?)
        }
        "library_apply" => {
            let (delivery, stamp) = arguments::<(cloud::library::Delivery, String)>()?;
            serde_json::to_value(delivery.apply(env, &stamp)?)
        }
        "audit" => serde_json::to_value(nikothine_core::audit::installed(scan)),
        "preview_install" => {
            serde_json::to_value(arguments::<cloud::library::Install>()?.preview(env)?)
        }
        "install" => {
            let (install, stamp) = arguments::<(cloud::library::Install, String)>()?;
            serde_json::to_value(install.apply(env, &stamp)?)
        }
        "preview_new_server" => {
            let (server, agents) = arguments::<(NewServer, Vec<AgentId>)>()?;
            serde_json::to_value(repair::preview_new_server(env, scan, &agents, &server)?)
        }
        "add_new_server" => {
            let (server, agents, stamp) = arguments::<(NewServer, Vec<AgentId>, String)>()?;
            serde_json::to_value(repair::add_new_server(env, &agents, &server, &stamp)?)
        }
        "preview_copies" => {
            serde_json::to_value(repair::preview_copies(env, &arguments::<Vec<String>>()?)?)
        }
        "sync_copies" => {
            let (skills, stamp) = arguments::<(Vec<String>, String)>()?;
            serde_json::to_value(repair::sync_copies(env, &skills, &stamp)?)
        }
        "preview_environment" => {
            serde_json::to_value(arguments::<repair::Environment>()?.preview(env, scan)?)
        }
        "apply_environment" => {
            let (setup, stamp) = arguments::<(repair::Environment, String)>()?;
            serde_json::to_value(setup.apply(env, &stamp)?)
        }
        "preview_servers" => serde_json::to_value(repair::preview_servers(
            env,
            scan,
            &arguments::<Vec<repair::ServerAction>>()?,
        )?),
        "change_servers" => {
            let (actions, stamp) = arguments::<(Vec<repair::ServerAction>, String)>()?;
            serde_json::to_value(repair::change_servers(env, &actions, &stamp)?)
        }
        "preview_zapier" => serde_json::to_value(repair::preview_zapier(
            env,
            scan,
            &arguments::<Vec<AgentId>>()?,
        )?),
        "add_zapier" => {
            let (agents, stamp): (Vec<AgentId>, String) = arguments()?;
            serde_json::to_value(repair::add_zapier(env, &agents, &stamp)?)
        }
        "profiles_list" => serde_json::to_value(profiles::list(env)?),
        "profiles_save" => {
            let Save {
                profile,
                expected,
                restore_id,
            } = arguments()?;
            serde_json::to_value(profiles::save_checked(
                env,
                profile,
                expected.as_ref(),
                restore_id,
            )?)
        }
        "profiles_remove" => {
            let Remove { id, expected } = arguments()?;
            serde_json::to_value(profiles::remove_checked(env, &id, expected.as_ref())?)
        }
        "profiles_turn" => {
            let Preview {
                profile,
                agents,
                turn,
            } = arguments()?;
            let files = instructions(env, scan, None);
            serde_json::to_value(profiles::turn(env, scan, &files, &profile, &agents, turn))
        }
        "profiles_make" => {
            let Make { what, stamp } = arguments()?;
            let made = profiles::make(env, &what.profile, &what.agents, what.turn, &stamp)?;
            serde_json::to_value(made)
        }
        "setup_export" => {
            let Export { ids, with_files } = arguments()?;
            serde_json::to_value(setup::export(env, scan, &ids, with_files)?)
        }
        "setup_preview" => {
            let Take { text, take_skills } = arguments()?;
            serde_json::to_value(setup::preview_import(env, scan, &text, take_skills)?)
        }
        "setup_import" => {
            let TakeNow { what, stamp } = arguments()?;
            serde_json::to_value(setup::import(env, &what.text, what.take_skills, &stamp)?)
        }
        "ignored_read" => serde_json::to_value(cloud::ignored(env)?),
        "ignored_save" => {
            let SaveIgnored { all } = arguments()?;
            serde_json::to_value(cloud::save_ignored(env, &all)?)
        }
        "cloud_connection" => serde_json::to_value(cloud::connection(env)?),
        "cloud_connect" => {
            let Connect {
                skills,
                instructions,
                mcp,
            } = arguments()?;
            serde_json::to_value(cloud::configure(env, skills, instructions, mcp)?)
        }
        "shared_paths" => serde_json::to_value(cloud::shared::paths(env, &arguments::<String>()?)?),
        "shared_source" => {
            let (repo, path) = arguments::<(String, String)>()?;
            serde_json::to_value(cloud::shared::source(env, &repo, &path)?)
        }
        "shared_preview" => serde_json::to_value(cloud::shared::preview(env, &arguments()?)?),
        "cloud_disconnect" => serde_json::to_value(cloud::disconnect(env)?),
        "cloud_preview" => {
            let Kept { keep } = arguments()?;
            serde_json::to_value(cloud::preview(env, scan, &keep)?)
        }
        "cloud_sync" => {
            let SyncNow { keep, stamp } = arguments()?;
            serde_json::to_value(cloud::sync(env, &keep, &stamp)?)
        }
        "cloud_versions" => serde_json::to_value(cloud::versions(env)?),
        "cloud_restore" => {
            let Restore { id } = arguments()?;
            serde_json::to_value(cloud::restore(env, &id)?)
        }
        _ => bail!("there is no method {method}"),
    };
    say(&answer?.to_string())
}
