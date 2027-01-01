// Generated from the Rust types by src-tauri/src/types.rs.

export type AgentId = "claude_code" | "codex" | "grok" | "open_code" | "antigravity" | "fx";

export type Scope = { "kind": "bundled" } | { "kind": "user" } | { "kind": "account" } | { "kind": "plugin", "plugin": string };

export type Root = { path: string, scope: Scope, };

export type Agent = { id: AgentId, name: string, binary: string | null, version: string | null, roots: Array<Root>, note: string | null, 
/**
 * Whether it can be asked for a repair.
 */
answers: boolean, };

export type Unsupported = { name: string, path: string, };

export type CodingApp = "t3_code" | "orca";

export type Client = { id: CodingApp, installed: boolean, };

export type Owner = { "kind": "installer", "name": string } | { "kind": "skills_cli" } | { "kind": "plugin", "name": string } | { "kind": "agent", "name": AgentId } | { "kind": "account" } | { "kind": "unknown" };

export type Manifest = { name: string | null, description: string | null, 
/**
 * Top-level frontmatter keys, in alphabetical order.
 */
fields: Array<string>, disable_model_invocation: boolean, 
/**
 * Why the frontmatter could not be read. `None` also when the file has no frontmatter.
 */
error: string | null, };

export type Origin = { 
/**
 * `owner/name` on GitHub, or `host/path`.
 */
repo: string | null, 
/**
 * Only the plugin itself names the repository, and no installer recorded it.
 */
claimed: boolean, marketplace: string | null, 
/**
 * What the claude.ai account calls the source, such as `anthropic`.
 */
maker: string | null, installed_from?: string, };

export type SkillCopy = { id: string, 
/**
 * SHA-256 of `SKILL.md`.
 */
hash: string, manifest: Manifest, owner: Owner, origin: Origin, };

export type OffReason = { "kind": "shadowed", by: string, } | { "kind": "disabled", setting: string, } | { "kind": "excluded", why: string, } | { "kind": "hidden_folder" } | { "kind": "broken_link", target: string, } | { "kind": "unreadable", why: string, };

export type Load = { "state": "loaded" } | { "state": "off", "reason": OffReason };

export type Effect = "limits" | "blocks";

export type Finding = { rule: string, effect: Effect, line: number | null, message: string, };

export type Colour = "green" | "amber" | "red" | "gray";

export type Switch = { "state": "on" } | { "state": "off" } | { "state": "none", why: string, };

export type Entry = { 
/**
 * What you type in this agent to call the skill.
 */
call_name: string, 
/**
 * The path as the agent sees it, before links are resolved.
 */
path: string, 
/**
 * `None` when the path leads nowhere.
 */
copy: string | null, scope: Scope, 
/**
 * Whether the model may start the skill by itself.
 */
automatic: boolean, load: Load, findings: Array<Finding>, 
/**
 * Why nikothine does not move or delete what is at `path`.
 */
locked: string | null, };

export type Cell = { agent: AgentId, colour: Colour, entries: Array<Entry>, switch: Switch, };

export type Skill = { name: string, cells: Array<Cell>, };

export type Problem = { path: string, message: string, };

export type Moved = { agent: AgentId, variable: string, 
/**
 * The folder nikothine uses instead.
 */
standard: string, };

export type ServerFrom = { "kind": "settings" } | { "kind": "plugin", "name": string } | { "kind": "other_app" };

export type ConnectorAccess = "working" | "expired" | "revoked" | "rejected" | "missing_credential" | "invalid_credential" | "authentication_required" | "forbidden" | "unreachable" | "unavailable" | "unsupported" | "unexpected_response" | "unknown";

export type ServerPlace = { agent: AgentId, name: string, path: string, from: ServerFrom, on: boolean | null, editable: boolean, login: string | null, connection_test?: PublicServer, };

export type AddServer = { agent: AgentId, command: string, };

export type Server = { name: string, 
/**
 * The address without its query, or the name of the program. Omitted over SSH.
 */
target: string, 
/**
 * It runs somewhere else, and not as a program on this Mac.
 */
remote: boolean, 
/**
 * The scan reports variable and header names only. Testing access is a separate request.
 */
needs: Array<string>, places: Array<ServerPlace>, 
/**
 * For each agent without it, its own command to add it.
 */
add: Array<AddServer>, 
/**
 * What to paste in another app or send to someone. `None` when the entry may hold a key.
 */
share: string | null, zapier: boolean, identity_hash: string, };

export type ServerTarget = { "kind": "remote", url: string, } | { "kind": "program", command: Array<string>, };

export type NewServer = { name: string, target: ServerTarget, };

export type Risk = "danger" | "caution";

export type Warning = { rule: string, risk: Risk, file: string, line: number | null, message: string, };

export type CopyAudit = { 
/**
 * The folder, as in `SkillCopy`.
 */
copy: string, warnings: Array<Warning>, };

export type Scan = { agents: Array<Agent>, unsupported: Array<Unsupported>, skills: Array<Skill>, copies: Array<SkillCopy>, 
/**
 * MCP servers.
 */
servers: Array<Server>, problems: Array<Problem>, clients?: Array<Client>, moved?: Array<Moved>, };

export type Label = "exact" | "inferred" | "unknown";

export type Count = { 
/**
 * Calls by the model. For an inferred count, the number of sessions that read the skill.
 */
uses: number, 
/**
 * Times you typed `/name`.
 */
typed: number, last_used: number, };

export type AgentUsage = { agent: AgentId, label: Label, 
/**
 * By the skill's plain name.
 */
skills: { [key in string]: Count }, };

export type Usage = { agents: Array<AgentUsage>, 
/**
 * Log files that could not be read, so the counts may be too low.
 */
unread: Array<string>, };

export type Reach = "every_project" | "this_project";

export type InstructionFile = { path: string, 
/**
 * The file after links are resolved.
 */
target: string, reach: Reach, 
/**
 * The file whose import line brings this one in.
 */
imported_by: string | null, bytes: number, 
/**
 * One token for every four bytes. A rough guide, and the rule Grok uses.
 */
tokens: number, 
/**
 * The agent sees only a description until the file applies.
 */
on_demand: boolean, load: Load, owner: Owner, 
/**
 * The file that this one looks like a copy of, when the two differ.
 */
copy_of: string | null, digest: string, findings: Array<Finding>, };

export type AgentInstructions = { agent: AgentId, 
/**
 * In the order the agent reads them.
 */
files: Array<InstructionFile>, 
/**
 * Tokens in every session.
 */
tokens: number, 
/**
 * Findings about all files together.
 */
findings: Array<Finding>, };

export type Instructions = { folder: string | null, agents: Array<AgentInstructions>, 
/**
 * Findings about the project itself, whatever agent reads it.
 */
project: Array<Finding>, };

export type Side = "both" | "first" | "second";

export type Line = { side: Side, text: string, };

export type Hunk = { 
/**
 * The line in the first copy where this part starts.
 */
line: number, lines: Array<Line>, };

export type HomeScan = { environments: boolean, comparison: boolean, installs: boolean, batch_changes: boolean, home: string, scan: Scan, };

export type Deployment = "install" | "rollback" | "uninstall";

export type Updated = { host: string, port: number | null, os: string, arch: string, path: string, installed: string | null, version: string | null, available: string | null, backup: string | null, other_copy: boolean, };

export type Part = { id: string, path: string, installed: string | null, version: string | null, available: string | null, available_version: string | null, built: number | null, };

export type Local = { path: string, installed: string | null, version: string | null, available: string | null, available_version: string | null, built: number | null, cli: Part | null, helpers: Array<Part>, restart: boolean, };

export type Health = { findings: Array<string>, copies: Array<Presence>, incomplete: boolean, differences?: Record<string, [string, Array<[AgentId, string, string]>]>, };

export type Item = { "kind": "skill", name: string, } | { "kind": "instructions" };

export type Upstream = { repo: string, path: string, commit: string, };

export type Document = { item: Item, files: { [key in string]: string }, programs: Array<string>, upstream: Upstream | null, };

export type Edition = { item: Item, digest: string, upstream: Upstream | null, };

export type LibraryCommand = { "op": "list" } | { "op": "inventory" } | { "op": "diff", document: Document, } | { "op": "read", item: Item, } | { "op": "capture", file: FileKey, digest: string, } | { "op": "fetch", repo: string, path: string, } | { "op": "fetch_pinned", repo: string, path: string, commit: string, } | { "op": "save", document: Document, previous: string | null, } | { "op": "forget", item: Item, previous: string, } | { "op": "search_skills", query: string, } | { "op": "search_servers", query: string, from: string | null, } | { "op": "repo_skills", repo: string, } | { "op": "audit", document: Document, } | { "op": "updates" };

export type Placement = { item: Item, agent: AgentId, };

export type Presence = { "state": "missing" } | { "state": "present", digest: string, } | { "state": "blocked", reason: string, };

export type Delivery = { document: Document, agent: AgentId, baseline: string | null, };

export type Install = { document: Document, agents: Array<AgentId>, };

export type SourceState = { item: Item, changed: boolean, error: string | null, };

export type FoundSkill = { name: string, 
/**
 * `owner/repository` on GitHub.
 */
repo: string, 
/**
 * As skills.sh counts them.
 */
installs: number, };

export type FoundServer = { 
/**
 * The full name in the registry. The part before the slash is a publisher that it checked.
 */
id: string, title: string, description: string, version: string, 
/**
 * `owner/repository` on GitHub.
 */
repo: string | null, ways: Array<ServerWay>, };

export type ServerWay = { target: ServerTarget, 
/**
 * Names of headers, variables and parts of the address that only you can fill in.
 */
needs: Array<string>, 
/**
 * Arguments of the command that only you can fill in.
 */
arguments: Array<string>, 
/**
 * Headers or variables that the publisher wants with a fixed value. nikothine writes only
 * the address or command, so they are part of what you copy.
 */
given: { [key in string]: string }, 
/**
 * The command to copy, with its gaps, when it is not the same as in `target`.
 */
setup: Array<string> | null, };

export type FoundServers = { servers: Array<FoundServer>, 
/**
 * Where the next page starts.
 */
next: string | null, };

export type RepoSkill = { name: string, path: string, };

export type Mode = "automatic" | "review" | "by_you";

export type What = { "kind": "edit" } | { "kind": "new_file" } | { "kind": "remove_file" } | { "kind": "new_link", to: string, } | { "kind": "new_folder", from: string, files: number, } | { "kind": "remove_link" } | { "kind": "swap_for_link", to: string, } | { "kind": "swap_for_copy", from: string, } | { "kind": "remove_folder", files: number, } | { "kind": "move_folder", to: string, };

export type Edit = { path: string, what: What, 
/**
 * Only the changed lines, because the lines around them can hold a key.
 */
lines: Array<Hunk>, };

export type Fix = { id: string, effect: Effect, title: string, why: string, agents: Array<AgentId>, skills: Array<string>, 
/**
 * Tokens this saves in every session.
 */
tokens: number | null, 
/**
 * What the repair does.
 */
action: string, 
/**
 * What else changes.
 */
note: string | null, mode: Mode, command: string | null, edits: Array<Edit>, 
/**
 * Names these edits. `apply` refuses when they are no longer the same.
 */
stamp: string, 
/**
 * Why nikothine cannot make the edits. The problem itself is real.
 */
error: string | null, versions?: { [key in string]: string }, };

export type Saved = { "kind": "absent" } | { "kind": "file", mode: number, } | { "kind": "link", to: string, } | { "kind": "folder" };

export type Changed = { path: string, before: Saved, 
/**
 * Hash of what the change left there. Anything else means that the file changed later.
 */
after: string, 
/**
 * Folders the change made, the outermost first.
 */
made: Array<string>, };

export type Receipt = { id: string, 
/**
 * The id of the fix, or what you did to the skill.
 */
fix: string, 
/**
 * The skill you changed yourself. `None` for a repair.
 */
skill: string | null, title: string, 
/**
 * Seconds since 1970.
 */
at: number, undone: boolean, files: Array<Changed>, };

export type Wanted = { id: string, stamp: string, };

export type Outcome = { made: Array<Receipt>, 
/**
 * Why the other repairs were not made.
 */
failed: Array<string>, };

export type Way = "link" | "copy" | "move";

export type Action = { "do": "switch", skill: string, agent: AgentId, on: boolean, } | { "do": "add", skill: string, agent: AgentId, from: string, way: Way, } | { "do": "delete", skill: string, path: string, } | { "do": "sync", skill: string, from: string, };

export type Preview = { title: string, 
/**
 * What else changes, because agents read each other's folders.
 */
notes: Array<string>, edits: Array<Edit>, stamp: string, };

export type Repairs = { fixes: Array<Fix>, history: Array<Receipt>, };

export type Environment = { skills: Array<Step>, servers: Array<ServerAction>, copies: Array<Delivery>, };

export type ServerAction = { agent: AgentId, name: string, path: string, enabled: boolean, expected?: string, };

export type Capacity = { used: number, total: number, };

export type Resources = { hostname: string | null, cpu: number | null, memory: Capacity | null, disk: Capacity | null, };

export type PublicServer = "zapier" | "figma" | "notion" | "linear";

export type FileKey = { "kind": "skill", name: string, } | { "kind": "instruction", name: string, };

export type FileSelection = { file: FileKey, digest: string, };

export type IncomingFile = { source: FileSelection, text: string, };

export type FileInfo = { file: FileKey, digest: string | null, main: string | null, states: Array<[AgentId, Colour | null]>, loaded: Array<AgentId>, switchable: Array<AgentId>, owner: Owner, protected: string | null, };

export type Registration = { agent: AgentId, name: string, on: boolean | null, editable: boolean, identity: string, public: PublicServer | null, };

export type Inventory = { batch_changes: boolean, files: Array<FileInfo>, servers: Array<Registration>, incomplete: boolean, };

export type Request = { "op": "scan" } | { "op": "library_check", places: Array<Placement>, } | { "op": "health", places: Array<Placement>, } | { "op": "library_preview", delivery: Delivery, } | { "op": "library_apply", delivery: Delivery, stamp: string, } | { "op": "preview_install", install: Install, } | { "op": "install", install: Install, stamp: string, } | { "op": "audit" } | { "op": "preview_new_server", server: NewServer, agents: Array<AgentId>, } | { "op": "add_new_server", server: NewServer, agents: Array<AgentId>, stamp: string, } | { "op": "inventory" } | { "op": "share_file", file: FileKey, digest: string, } | { "op": "share_files", files: Array<FileSelection>, } | { "op": "preview_missing", files: Array<IncomingFile>, } | { "op": "receive_missing", files: Array<IncomingFile>, stamp: string, } | { "op": "preview_file", file: FileKey, digest: string, text: string, } | { "op": "receive_file", file: FileKey, digest: string, text: string, stamp: string, } | { "op": "preview_public", agent: AgentId, service: PublicServer, } | { "op": "add_public", agent: AgentId, service: PublicServer, stamp: string, } | { "op": "usage" } | { "op": "instruction_text", folder: string | null, path: string, digest: string, } | { "op": "preview_plugins" } | { "op": "disable_plugins", stamp: string, } | { "op": "instructions", folder: string | null, } | { "op": "compare", first: string, second: string, } | { "op": "repairs" } | { "op": "apply", wanted: Array<Wanted>, } | { "op": "undo", id: string, } | { "op": "preview", action: Action, } | { "op": "change", action: Action, stamp: string | null, } | { "op": "preview_server", action: ServerAction, } | { "op": "connector_access", agent: AgentId, name: string, service: PublicServer, } | { "op": "change_server", action: ServerAction, stamp: string, } | { "op": "preview_copies", skills: Array<string>, } | { "op": "sync_copies", skills: Array<string>, stamp: string, } | { "op": "preview_environment", setup: Environment, } | { "op": "apply_environment", setup: Environment, stamp: string, } | { "op": "preview_servers", actions: Array<ServerAction>, } | { "op": "change_servers", actions: Array<ServerAction>, stamp: string, } | { "op": "preview_zapier", agents: Array<AgentId>, } | { "op": "add_zapier", agents: Array<AgentId>, stamp: string, } | { "op": "ignored" } | { "op": "save_ignored", all: Array<Ignored>, } | { "op": "cloud_connection" } | { "op": "connect_cloud", skills: boolean, instructions: boolean, mcp: boolean, } | { "op": "shared_paths", repo: string, } | { "op": "shared_source", repo: string, path: string, } | { "op": "shared_preview", draft: Draft, } | { "op": "shared_propose", draft: Draft, stamp: string, } | { "op": "disconnect_cloud" } | { "op": "cloud_versions" } | { "op": "restore_version", id: string, } | { "op": "preview_sync", keep: { [key in string]: Place }, } | { "op": "sync_cloud", keep: { [key in string]: Place }, stamp: string, } | { "op": "profiles" } | { "op": "save_profile", profile: Profile, expected: Profile | null, restore_id: string | null, } | { "op": "remove_profile", id: string, expected: Profile | null, } | { "op": "preview_turn", profile: Profile, agents: Array<AgentId>, turn: Turn, } | { "op": "turn_profile", profile: Profile, agents: Array<AgentId>, turn: Turn, stamp: string, } | { "op": "export_setup", ids: Array<string>, with_files: boolean, preview: boolean, } | { "op": "preview_import", text: string, take_skills: boolean, } | { "op": "import_setup", text: string, take_skills: boolean, stamp: string, } | { "op": "ask", question: Question, } | { "op": "read_proposal" } | { "op": "stop_asking" } | { "op": "accept", problem: string, title: string, steps: Array<Step>, stamp: string, } | { "op": "resources" };

export type Destination = { host: string, port: number | null, };

export type Step = { "do": "replace", path: string, find: string, replace: string, } | { "do": "switch", skill: string, agent: AgentId, on: boolean, };

export type Plan = { 
/**
 * The steps that nikothine can make.
 */
steps: Array<Step>, 
/**
 * Why it cannot make the others.
 */
refused: Array<string>, edits: Array<Edit>, stamp: string, };

export type Spot = { path: string, line: number | null, };

export type Question = { agent: AgentId, 
/**
 * What is wrong and where, in words.
 */
problem: string, spots: Array<Spot>, 
/**
 * The skills and agents the problem is about.
 */
skills: Array<string>, agents: Array<AgentId>, };

export type Suggested = { command: string, why: string, };

export type Proposal = { agent: AgentId, summary: string, plan: Plan, commands: Array<Suggested>, 
/**
 * What only you can do, for example in the repository of a plugin.
 */
advice: Array<string>, };

export type Ignored = { key: string, effect: Effect, agents: Array<AgentId>, cells: Array<string>, };

export type Connection = { 
/**
 * `you/nikothine-settings`, or `None` when sync is off.
 */
repo: string | null, skills: boolean, instructions: boolean, inventory: string | null, last: number | null, gh: boolean, };

export type Place = "mac" | "github";

export type Thing = "profile" | "skill" | "ignored" | "instruction" | "mcp";

export type Move = "add" | "change" | "remove";

export type SyncPart = { name: string, step: Move, };

export type SyncStep = { key: string, thing: Thing, name: string, step: Move, 
/**
 * What is different inside: the files of a skill, or the skills of a profile.
 */
parts: Array<SyncPart>, 
/**
 * It would send the version from before a download that you undid.
 */
undone: boolean, };

export type Conflict = { key: string, thing: Thing, name: string, 
/**
 * `None` until you choose. Both sides stay as they are until then.
 */
keep: Place | null, 
/**
 * The side that deleted it.
 */
deleted: Place | null, parts: Array<SyncPart>, };

export type SyncPlan = { 
/**
 * What GitHub gets.
 */
up: Array<SyncStep>, 
/**
 * What this Mac gets.
 */
down: Array<SyncStep>, conflicts: Array<Conflict>, 
/**
 * What stays as it is on both sides, and why.
 */
left_out: Array<string>, 
/**
 * Saved inventories, before this sync. They never configure an agent.
 */
mcp: { [key in string]: Array<Listing> }, 
/**
 * Personal instructions leaving this Mac for review.
 */
instructions: { [key in string]: string }, edits: Array<Edit>, 
/**
 * Both sides agree but their common baseline has changed.
 */
remember: boolean, 
/**
 * Nothing in it needs you: no conflict, no change to a skill here, nothing deleted and
 * no new skill that leaves this Mac. The first sync of a Mac needs you when it moves something.
 */
quiet: boolean, stamp: string, };

export type Synced = { connection: Connection, 
/**
 * Takes back the files that changed on this Mac.
 */
receipt: Receipt | null, };

export type Version = { id: string, 
/**
 * What changed, in the words of the commit.
 */
about: string, 
/**
 * The time as GitHub writes it, such as `2026-12-27T05:46:46Z`.
 */
at: string, };

export type Listing = { agent: AgentId, name: string, on: boolean | null, };

export type Source = { draft: Draft, history: Array<Version>, };

export type Draft = { repo: string, base: string, account: string, path: string, version: string, text: string, };

export type Review = { stamp: string, lines: Array<Hunk>, };

export type Profile = { 
/**
 * Empty for a new profile.
 */
id: string, name: string, about: string, 
/**
 * Sorted, each one once.
 */
skills: Array<string>, };

export type Turn = "on" | "off" | "only";

export type Skipped = { why: string, skills: Array<string>, };

export type Turned = { plan: Plan, title: string, 
/**
 * Skills, and not switches: one skill in two agents counts once.
 */
turned_on: number, turned_off: number, skipped: Array<Skipped>, };

export type Exported = { text: string, 
/**
 * Skills whose files are in the text.
 */
included: Array<string>, 
/**
 * `name: reason`, for the skills whose files were asked for and are not in the text.
 */
left_out: Array<string>, };

export type Missing = { skill: string, from: string | null, };

export type ImportedProfile = { name: string, skills: number, 
/**
 * Skills that this Mac will not have after the import.
 */
missing: Array<Missing>, 
/**
 * A profile with this name is here and gets replaced.
 */
exists: boolean, };

export type ImportState = { "kind": "new" } | { "kind": "same" } | { "kind": "different" } | { "kind": "refused", why: string, };

export type ImportedSkill = { name: string, state: ImportState, };

export type Import = { profiles: Array<ImportedProfile>, 
/**
 * The skills whose files are in the text, also when they are not wanted.
 */
skills: Array<ImportedSkill>, edits: Array<Edit>, 
/**
 * Names the text, the edits and the profiles that get replaced.
 */
stamp: string, };

export type Imported = { profiles: Array<Profile>, 
/**
 * Takes the new skills away again. The profiles stay.
 */
receipt: Receipt | null, };

export type GatewaySetup = "added" | "off" | "missing" | "absent" | "no_access";

export type GatewayAgent = { agent: AgentId, profile: string | null, enabled: boolean, tools: number | null, setup: GatewaySetup, };

export type GatewayConnectorStatus = "connected" | "needs_auth" | "error" | "disabled" | "unknown";

export type GatewayConnector = { id: string, name: string, status: GatewayConnectorStatus, tools: number | null, };

export type GatewayConnection = { url: string, machine_id: string, machine: string, dashboard_url: string, approvals_url: string, pending_approvals: number, agents: Array<GatewayAgent>, connectors: Array<GatewayConnector>, 
/**
 * Whether one agent can get access without connecting again. Gateways before 0.2 cannot.
 */
can_add: boolean, 
/**
 * Agents waiting for the owner to approve their access.
 */
pending_agents: Array<AgentId>, 
/**
 * Agents whose access is approved and not yet fetched with `claim`.
 */
claimable_agents: Array<AgentId>, };

export type GatewayStatus = { "state": "disconnected" } | { "state": "connected" } & GatewayConnection | { "state": "revoked", url: string, machine: string, } | { "state": "unreachable", url: string, machine: string, reason: string, };

export type GatewayPairing = { url: string, code: string, verify_url: string, 
/**
 * Seconds until the code expires.
 */
expires_in: number, 
/**
 * Seconds between two questions to the gateway.
 */
interval: number, };

export type GatewayPoll = "pending" | "approved" | "denied" | "expired";

export type GatewayAccess = { "status": "pending", approvals_url: string, } | { "status": "approved" } | { "status": "denied" } | { "status": "none" };

export type GatewayCommand = { "op": "status" } | { "op": "owned" } | { "op": "pairing" } | { "op": "connect", url: string, } | { "op": "poll" } | { "op": "cancel" } | { "op": "disconnect", local: boolean, } | { "op": "preview", agents: Array<AgentId>, } | { "op": "install", agents: Array<AgentId>, stamp: string, } | { "op": "request", agent: AgentId, } | { "op": "claim", agent: AgentId, } | { "op": "installed" } | { "op": "preview_uninstall" } | { "op": "uninstall", stamp: string, };
