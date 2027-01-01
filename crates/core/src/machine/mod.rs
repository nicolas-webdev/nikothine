//! One workspace per machine. The app uses it directly here and through the
//! same finite set of requests on the other end of an SSH pipe.
mod monitor;
mod status;
pub use monitor::{Health, approved_repair};
mod update;

use std::io::{BufRead, Read, Write};
use std::path::PathBuf;
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use anyhow::{Context, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Value, to_value};

use crate::ask::{self, Proposal, Question, Stop};
use crate::cloud::library::{self, Delivery, Install, Placement};
use crate::cloud::transfer::{self, FileKey, FileSelection, IncomingFile};
use crate::instructions::instructions;
use crate::profiles::{self, Profile, Turn, setup};
use crate::repair::{self, Action, Fix, Receipt, ServerAction, Step, Wanted};
use crate::{AgentId, Env, Scan, cloud, compare, scan, usage};
use crate::{NewServer, PublicServer, audit};

pub use status::{Capacity, Resources, resources};
/// Build metadata stays within the existing single-token version field.
pub const BUILD_VERSION: &str = env!("NIKOTHINE_VERSION");

pub use update::{
    Deployment, Local, Part, Updated, deploy, deploy_local, inspect, inspect_local, self_update,
    ssh_command, update, valid_destination,
};

/// A mismatched helper must be rejected before it can receive a change.
pub const HELLO: &str = "nikothine/1";
// A setup is itself JSON. Quoting its text again can double its size.
pub const MAX_REQUEST: u64 = (setup::LARGEST * 2 + 1024) as u64;

#[derive(Debug, Serialize, Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Request {
    Scan,
    LibraryCheck {
        places: Vec<Placement>,
    },
    Health {
        places: Vec<Placement>,
    },
    LibraryPreview {
        delivery: Delivery,
    },
    LibraryApply {
        delivery: Delivery,
        stamp: String,
    },
    PreviewInstall {
        install: Install,
    },
    Install {
        install: Install,
        stamp: String,
    },
    /// Looks for risky text in the skills that are installed.
    Audit,
    PreviewNewServer {
        server: NewServer,
        agents: Vec<AgentId>,
    },
    AddNewServer {
        server: NewServer,
        agents: Vec<AgentId>,
        stamp: String,
    },
    Inventory,
    ShareFile {
        file: FileKey,
        digest: String,
    },
    ShareFiles {
        files: Vec<FileSelection>,
    },
    PreviewMissing {
        files: Vec<IncomingFile>,
    },
    ReceiveMissing {
        files: Vec<IncomingFile>,
        stamp: String,
    },
    PreviewFile {
        file: FileKey,
        digest: String,
        text: String,
    },
    ReceiveFile {
        file: FileKey,
        digest: String,
        text: String,
        stamp: String,
    },
    PreviewPublic {
        agent: AgentId,
        service: PublicServer,
    },
    AddPublic {
        agent: AgentId,
        service: PublicServer,
        stamp: String,
    },
    Usage,
    InstructionText {
        folder: Option<PathBuf>,
        path: PathBuf,
        digest: String,
    },
    PreviewPlugins,
    DisablePlugins {
        stamp: String,
    },
    Instructions {
        folder: Option<PathBuf>,
    },
    Compare {
        first: PathBuf,
        second: PathBuf,
    },
    Repairs,
    Apply {
        wanted: Vec<Wanted>,
    },
    Undo {
        id: String,
    },
    Preview {
        action: Action,
    },
    Change {
        action: Action,
        stamp: Option<String>,
    },
    PreviewServer {
        action: ServerAction,
    },
    ConnectorAccess {
        agent: AgentId,
        name: String,
        service: PublicServer,
    },
    ChangeServer {
        action: ServerAction,
        stamp: String,
    },
    PreviewCopies {
        skills: Vec<String>,
    },
    SyncCopies {
        skills: Vec<String>,
        stamp: String,
    },
    PreviewEnvironment {
        setup: repair::Environment,
    },
    ApplyEnvironment {
        setup: repair::Environment,
        stamp: String,
    },
    PreviewServers {
        actions: Vec<ServerAction>,
    },
    ChangeServers {
        actions: Vec<ServerAction>,
        stamp: String,
    },
    PreviewZapier {
        agents: Vec<AgentId>,
    },
    AddZapier {
        agents: Vec<AgentId>,
        stamp: String,
    },
    Ignored,
    SaveIgnored {
        all: Vec<cloud::Ignored>,
    },
    CloudConnection,
    ConnectCloud {
        skills: bool,
        #[serde(default)]
        instructions: bool,
        #[serde(default)]
        mcp: bool,
    },
    SharedPaths {
        repo: String,
    },
    SharedSource {
        repo: String,
        path: String,
    },
    SharedPreview {
        draft: cloud::shared::Draft,
    },
    SharedPropose {
        draft: cloud::shared::Draft,
        stamp: String,
    },
    DisconnectCloud,
    CloudVersions,
    RestoreVersion {
        id: String,
    },
    PreviewSync {
        keep: cloud::Keep,
    },
    SyncCloud {
        keep: cloud::Keep,
        stamp: String,
    },
    Profiles,
    SaveProfile {
        profile: Profile,
        expected: Option<Profile>,
        restore_id: Option<String>,
    },
    RemoveProfile {
        id: String,
        expected: Option<Profile>,
    },
    PreviewTurn {
        profile: Profile,
        agents: Vec<AgentId>,
        turn: Turn,
    },
    TurnProfile {
        profile: Profile,
        agents: Vec<AgentId>,
        turn: Turn,
        stamp: String,
    },
    ExportSetup {
        ids: Vec<String>,
        with_files: bool,
        preview: bool,
    },
    PreviewImport {
        text: String,
        take_skills: bool,
    },
    ImportSetup {
        text: String,
        take_skills: bool,
        stamp: String,
    },
    Ask {
        question: Question,
    },
    ReadProposal,
    StopAsking,
    Accept {
        problem: String,
        title: String,
        steps: Vec<Step>,
        stamp: String,
    },
    Resources,
    /// Retired. Older apps still send it on every connection, and an unknown
    /// request would end that connection. It is always answered as missing.
    #[cfg_attr(feature = "ts", ts(skip))]
    Tokens {
        #[serde(default)]
        refresh: bool,
    },
}

impl Request {
    pub fn writes(&self) -> bool {
        matches!(
            self,
            Self::Apply { .. }
                | Self::DisablePlugins { .. }
                | Self::ReceiveFile { .. }
                | Self::ReceiveMissing { .. }
                | Self::LibraryApply { .. }
                | Self::AddPublic { .. }
                | Self::Install { .. }
                | Self::AddNewServer { .. }
                | Self::Undo { .. }
                | Self::Change { .. }
                | Self::SyncCopies { .. }
                | Self::ChangeServer { .. }
                | Self::ApplyEnvironment { .. }
                | Self::ChangeServers { .. }
                | Self::AddZapier { .. }
                | Self::SaveIgnored { .. }
                | Self::SharedPropose { .. }
                | Self::ConnectCloud { .. }
                | Self::DisconnectCloud
                | Self::RestoreVersion { .. }
                | Self::SyncCloud { .. }
                | Self::SaveProfile { .. }
                | Self::RemoveProfile { .. }
                | Self::TurnProfile { .. }
                | Self::ImportSetup { .. }
                | Self::Accept { .. }
        )
    }

    pub fn is_batch(&self) -> bool {
        matches!(
            self,
            Self::ShareFiles { .. }
                | Self::PreviewMissing { .. }
                | Self::ReceiveMissing { .. }
                | Self::PreviewCopies { .. }
                | Self::SyncCopies { .. }
                | Self::PreviewServers { .. }
                | Self::ChangeServers { .. }
        )
    }

    /// A helper whose scan does not say `installs` must not get these.
    pub fn is_recent(&self) -> bool {
        matches!(
            self,
            Self::PreviewInstall { .. } | Self::Install { .. } | Self::Audit
        )
    }

    /// GitHub sync belongs to the app running on the machine itself. No other machine may name the
    /// address or command of a server.
    pub fn local_only(&self) -> bool {
        matches!(
            self,
            Self::CloudConnection
                | Self::SharedPaths { .. }
                | Self::SharedSource { .. }
                | Self::SharedPreview { .. }
                | Self::SharedPropose { .. }
                | Self::CloudVersions
                | Self::ConnectCloud { .. }
                | Self::DisconnectCloud
                | Self::RestoreVersion { .. }
                | Self::PreviewSync { .. }
                | Self::SyncCloud { .. }
                | Self::PreviewNewServer { .. }
                | Self::AddNewServer { .. }
        )
    }
}

#[derive(Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct HomeScan {
    pub environments: bool,
    pub comparison: bool,
    // This helper knows the requests in `is_recent`. An older one ends the connection on them.
    pub installs: bool,
    // Understands grouped server switches, skill repairs and transfers.
    pub batch_changes: bool,
    pub home: PathBuf,
    pub scan: Scan,
}

#[derive(Serialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
pub struct Repairs {
    pub fixes: Vec<Fix>,
    pub history: Vec<Receipt>,
}

#[derive(Default)]
pub struct Machine {
    last: Option<HomeScan>,
    asking: Option<Asking>,
}

struct Asking {
    stop: Arc<Stop>,
    reply: JoinHandle<anyhow::Result<Proposal>>,
}

impl Drop for Machine {
    fn drop(&mut self) {
        self.end();
    }
}

impl Machine {
    /// Finish the same cleanup on switching, closing the SSH pipe and quitting
    /// locally. An agent can take up to five minutes if left running.
    pub fn end(&mut self) {
        if let Some(run) = self.asking.take() {
            run.stop.now();
            let start = Instant::now();
            while !run.reply.is_finished() && start.elapsed() < Duration::from_secs(3) {
                std::thread::sleep(Duration::from_millis(50));
            }
        }
    }

    /// Use the same scan until the next refresh. A write invalidates it even
    /// if only some fixes succeeded. All changes still go through repair.
    pub fn answer(&mut self, env: &Env, request: Request) -> anyhow::Result<Value> {
        ensure!(
            !env.over_ssh || !request.local_only(),
            "this works only on the machine itself"
        );
        // Lists and connection settings don't change the files an agent reads.
        // Sync may also change skills. Its receipt tells us when to rescan.
        let settings_only = matches!(
            request,
            Request::SaveProfile { .. }
                | Request::RemoveProfile { .. }
                | Request::SaveIgnored { .. }
                | Request::SharedPropose { .. }
                | Request::ConnectCloud { .. }
                | Request::DisconnectCloud
                | Request::RestoreVersion { .. }
                | Request::SyncCloud { .. }
        );
        if (request.writes() && !settings_only) || matches!(request, Request::Scan) {
            self.last = None;
        }
        let last = || {
            self.last
                .as_ref()
                .map(|s| &s.scan)
                .context("read this machine again first")
        };
        let result = match request {
            Request::Scan => {
                let found = self.last.insert(HomeScan {
                    comparison: true,
                    installs: true,
                    environments: true,
                    batch_changes: true,
                    home: env.home.clone(),
                    scan: scan(env),
                });
                to_value(found)
            }
            Request::Inventory => to_value(transfer::inventory(env, &scan(env))?),
            Request::LibraryCheck { places } => to_value(library::check(env, &places)),
            Request::Health { places } => to_value(monitor::read(env, &places)?),
            Request::LibraryPreview { delivery } => to_value(delivery.preview(env)?),
            Request::LibraryApply { delivery, stamp } => to_value(delivery.apply(env, &stamp)?),
            Request::PreviewInstall { install } => to_value(install.preview(env)?),
            Request::Install { install, stamp } => to_value(install.apply(env, &stamp)?),
            Request::Audit => to_value(audit::installed(last()?)),
            Request::PreviewNewServer { server, agents } => {
                to_value(repair::preview_new_server(env, last()?, &agents, &server)?)
            }
            Request::AddNewServer {
                server,
                agents,
                stamp,
            } => to_value(repair::add_new_server(env, &agents, &server, &stamp)?),
            Request::ShareFile { file, digest } => to_value(transfer::share(env, &file, &digest)?),
            Request::ShareFiles { files } => to_value(transfer::share_files(env, files)?),
            Request::PreviewMissing { files } => to_value(transfer::preview_missing(env, &files)?),
            Request::ReceiveMissing { files, stamp } => {
                to_value(transfer::receive_missing(env, &files, &stamp)?)
            }
            Request::PreviewFile { file, digest, text } => {
                to_value(transfer::preview(env, &file, &digest, &text)?)
            }
            Request::ReceiveFile {
                file,
                digest,
                text,
                stamp,
            } => to_value(transfer::receive(env, &file, &digest, &text, &stamp)?),
            Request::PreviewPublic { agent, service } => {
                to_value(repair::preview_public(env, &scan(env), &[agent], service)?)
            }
            Request::AddPublic {
                agent,
                service,
                stamp,
            } => to_value(repair::add_public(env, &[agent], service, &stamp)?),
            Request::Usage => to_value(usage::usage(env, last()?)?),
            Request::InstructionText {
                folder,
                path,
                digest,
            } => {
                let folder = folder.map(|f| env.expand(&f.to_string_lossy()));
                let file = instructions(env, last()?, folder.as_deref())
                    .agents
                    .into_iter()
                    .flat_map(|a| a.files)
                    .find(|f| f.path == path && f.digest == digest)
                    .context("Instruction changed. Refresh and try again.")?;
                ensure!(
                    matches!(
                        file.target.extension().and_then(|ext| ext.to_str()),
                        Some("md" | "mdc" | "txt" | "markdown")
                    ),
                    "Only instruction documents can be opened"
                );
                to_value(file.original)
            }
            Request::PreviewPlugins => to_value(repair::plugins::preview(env, last()?)?),
            Request::DisablePlugins { stamp } => to_value(repair::plugins::disable(env, &stamp)?),
            Request::Instructions { folder } => {
                let folder = folder.map(|f| env.expand(&f.to_string_lossy()));
                if let Some(path) = &folder {
                    ensure!(path.is_dir(), "{} is not a folder", path.display());
                }
                to_value(instructions(env, last()?, folder.as_deref()))
            }
            Request::Compare { first, second } => {
                to_value(compare::compare(last()?, &first, &second)?)
            }
            Request::Repairs => {
                let scan = last()?;
                to_value(Repairs {
                    fixes: repair::fixes(env, scan, &instructions(env, scan, None)),
                    history: repair::history(env)?,
                })
            }
            Request::Ask { question } => {
                ensure!(
                    self.asking.is_none(),
                    "an agent is already working on a problem"
                );
                let scan = last()?.clone();
                let env = env.clone();
                let stop = Arc::new(Stop::default());
                let signal = stop.clone();
                let reply = std::thread::spawn(move || {
                    let files = instructions(&env, &scan, None);
                    ask::ask(&env, &scan, &files, &question, &signal)
                });
                self.asking = Some(Asking { stop, reply });
                to_value(())
            }
            Request::ReadProposal => {
                let run = self.asking.as_ref().context("no agent was asked")?;
                if !run.reply.is_finished() {
                    return Ok(Value::Null);
                }
                let run = self.asking.take().unwrap();
                let answer = run
                    .reply
                    .join()
                    .map_err(|_| anyhow::anyhow!("the agent stopped"))??;
                to_value(answer)
            }
            Request::StopAsking => {
                if let Some(run) = &self.asking {
                    run.stop.now();
                }
                to_value(())
            }
            Request::Accept {
                problem,
                title,
                steps,
                stamp,
            } => to_value(repair::accept(env, &problem, &title, &steps, &stamp)?),
            Request::Apply { wanted } => to_value(repair::apply_all(env, &wanted)),
            Request::Undo { id } => to_value(repair::undo(env, &id)?),
            Request::Preview { action } => to_value(repair::preview(env, last()?, &action)?),
            Request::Change { action, stamp } => {
                to_value(repair::change_skill(env, &action, stamp.as_deref())?)
            }
            Request::PreviewCopies { skills } => to_value(repair::preview_copies(env, &skills)?),
            Request::SyncCopies { skills, stamp } => {
                to_value(repair::sync_copies(env, &skills, &stamp)?)
            }
            Request::PreviewEnvironment { setup } => to_value(setup.preview(env, last()?)?),
            Request::ApplyEnvironment { setup, stamp } => to_value(setup.apply(env, &stamp)?),
            Request::PreviewServers { actions } => {
                to_value(repair::preview_servers(env, last()?, &actions)?)
            }
            Request::ChangeServers { actions, stamp } => {
                to_value(repair::change_servers(env, &actions, &stamp)?)
            }
            Request::PreviewServer { action } => {
                to_value(repair::preview_server(env, last()?, &action)?)
            }
            Request::ConnectorAccess {
                agent,
                name,
                service,
            } => {
                let shown = self.last.as_ref().is_some_and(|last| {
                    last.scan.servers.iter().flat_map(|s| &s.places).any(|p| {
                        p.agent == agent && p.name == name && p.connection_test == Some(service)
                    })
                });
                to_value(if shown {
                    crate::mcp::connector_access(env, agent, &name, service)
                } else {
                    crate::ConnectorAccess::Unknown
                })
            }
            Request::ChangeServer { action, stamp } => {
                to_value(repair::change_server(env, &action, &stamp)?)
            }
            Request::PreviewZapier { agents } => {
                to_value(repair::preview_zapier(env, last()?, &agents)?)
            }
            Request::AddZapier { agents, stamp } => {
                to_value(repair::add_zapier(env, &agents, &stamp)?)
            }
            Request::Ignored => to_value(cloud::ignored(env)?),
            Request::SaveIgnored { all } => {
                cloud::save_ignored(env, &all)?;
                to_value(())
            }
            Request::CloudConnection => to_value(cloud::connection(env)?),
            Request::ConnectCloud {
                skills,
                instructions,
                mcp,
            } => to_value(cloud::configure(env, skills, instructions, mcp)?),
            Request::SharedPaths { repo } => to_value(cloud::shared::paths(env, &repo)?),
            Request::SharedSource { repo, path } => {
                to_value(cloud::shared::source(env, &repo, &path)?)
            }
            Request::SharedPreview { draft } => to_value(cloud::shared::preview(env, &draft)?),
            Request::SharedPropose { draft, stamp } => {
                to_value(cloud::shared::propose(env, &draft, &stamp)?)
            }
            Request::DisconnectCloud => to_value(cloud::disconnect(env)?),
            Request::CloudVersions => to_value(cloud::versions(env)?),
            Request::RestoreVersion { id } => {
                cloud::restore(env, &id)?;
                to_value(())
            }
            Request::PreviewSync { keep } => to_value(cloud::preview(env, last()?, &keep)?),
            Request::SyncCloud { keep, stamp } => {
                let synced = cloud::sync(env, &keep, &stamp)?;
                if synced.receipt.is_some() {
                    self.last = None;
                }
                to_value(synced)
            }
            Request::Profiles => to_value(profiles::list(env)?),
            Request::SaveProfile {
                profile,
                expected,
                restore_id,
            } => to_value(profiles::save_checked(
                env,
                profile,
                expected.as_ref(),
                restore_id,
            )?),
            Request::RemoveProfile { id, expected } => {
                profiles::remove_checked(env, &id, expected.as_ref())?;
                to_value(())
            }
            Request::PreviewTurn {
                profile,
                agents,
                turn,
            } => {
                let scan = last()?;
                let files = instructions(env, scan, None);
                to_value(profiles::turn(env, scan, &files, &profile, &agents, turn))
            }
            Request::TurnProfile {
                profile,
                agents,
                turn,
                stamp,
            } => to_value(profiles::make(env, &profile, &agents, turn, &stamp)?),
            Request::ExportSetup {
                ids,
                with_files,
                preview,
            } => {
                let mut export = setup::export(env, last()?, &ids, with_files)?;
                if preview {
                    export.text.clear();
                }
                to_value(export)
            }
            Request::PreviewImport { text, take_skills } => {
                to_value(setup::preview_import(env, last()?, &text, take_skills)?)
            }
            Request::ImportSetup {
                text,
                take_skills,
                stamp,
            } => to_value(setup::import(env, &text, take_skills, &stamp)?),
            Request::Resources => to_value(resources(&env.home)),
            Request::Tokens { .. } => Ok(serde_json::json!({ "state": "missing" })),
        };
        result.context("could not prepare this answer")
    }
}

/// A helper lives for one SSH connection. No sockets, shell instructions,
/// credentials, arbitrary file reads, or diagnostic output in the protocol.
pub fn serve(env: &Env, mut input: impl BufRead, mut output: impl Write) -> anyhow::Result<()> {
    writeln!(output, "{HELLO}")?;
    output.flush()?;
    let mut env = env.clone();
    env.over_ssh = true;
    let mut machine = Machine::default();
    loop {
        let mut line = Vec::new();
        if input
            .by_ref()
            .take(MAX_REQUEST + 1)
            .read_until(b'\n', &mut line)?
            == 0
        {
            return Ok(());
        }
        ensure!(
            line.len() <= MAX_REQUEST as usize && line.ends_with(b"\n"),
            "invalid request frame"
        );
        let request = serde_json::from_slice::<Request>(&line)
            .map_err(|_| anyhow::anyhow!("invalid request"))?;
        let reply = machine
            .answer(&env, request)
            .map_err(|error| format!("{error:#}"));
        serde_json::to_writer(&mut output, &reply)?;
        writeln!(output)?;
        output.flush()?;
    }
}
