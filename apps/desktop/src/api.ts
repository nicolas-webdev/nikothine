import { t } from "./i18n";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { createContext, useContext } from "react";
import type {
  Environment, Action, AgentId, CodingApp, Connection, ConnectorAccess, Destination, Draft, Exported, HomeScan, Hunk, FileKey, FileSelection, IncomingFile, Inventory, PublicServer, Ignored, Import, Imported, Instructions,
  GatewayCommand, CopyAudit, Delivery, Health, Install, LibraryCommand, NewServer, Presence, Placement,
  Outcome, Place, Preview, Profile, Receipt, Repairs, Synced, SyncPlan, Turn, Turned,
  Proposal, Question, Request, Resources, Review, ServerAction, Source, Step, Usage, Version, Wanted,
} from "./types";
import { currentNames } from "./words";

/** What the menu bar shows. */
export type Status = {
  mark: "ok" | "warn" | "bad" | "unread";
  /** Beside the icon. `null` shows nothing there. */
  count: string | null;
  problems: string;
  read: string;
};

/** What you chose where both sides changed, by the key of the conflict. */
export type Keep = Record<string, Place>;
export type Options = Pick<Extract<Request, { op: "connect_cloud" }>, "skills" | "instructions" | "mcp">;

export type Api = {
  library<T>(request: LibraryCommand): Promise<T>;
  checkLibrary(places: Placement[]): Promise<Presence[]>;
  previewLibrary(delivery: Delivery): Promise<Preview>;
  applyLibrary(delivery: Delivery, stamp: string): Promise<Receipt>;
  /** One preview and one undo for all the agents. */
  previewInstall(install: Install): Promise<Preview>;
  install(install: Install, stamp: string): Promise<Receipt>;
  /** Only for this Mac. */
  previewNewServer(server: NewServer, agents: AgentId[]): Promise<Preview>;
  addNewServer(server: NewServer, agents: AgentId[], stamp: string): Promise<Receipt>;
  /** The skills with risky text. */
  audit(): Promise<CopyAudit[]>;
  scan(): Promise<HomeScan>;
  inventory(): Promise<Inventory>;
  previewMissing(files: IncomingFile[]): Promise<Preview>;
  receiveMissing(files: IncomingFile[], stamp: string): Promise<Receipt>;
  previewFile(file: FileKey, digest: string, text: string): Promise<Preview>;
  receiveFile(file: FileKey, digest: string, text: string, stamp: string): Promise<Receipt>;
  previewPublic(agent: AgentId, service: PublicServer): Promise<Preview>;
  addPublic(agent: AgentId, service: PublicServer, stamp: string): Promise<Receipt>;
  usage(): Promise<Usage>;
  instructionText(folder: string | null, path: string, digest: string): Promise<string>;
  previewPlugins(): Promise<Preview>;
  disablePlugins(stamp: string): Promise<Receipt>;
  instructions(folder: string | null): Promise<Instructions>;
  chooseFolder(): Promise<string | null>;
  compare(first: string, second: string): Promise<Hunk[]>;
  show(path: string): Promise<void>;
  repairs(): Promise<Repairs>;
  apply(wanted: Wanted[]): Promise<Outcome>;
  undo(id: string): Promise<Receipt>;
  preview(action: Action): Promise<Preview>;
  /** Only a skill switch may go without the stamp of its preview. */
  change(action: Action, stamp: string | null): Promise<Receipt>;
  previewCopies(skills: string[]): Promise<Preview>;
  syncCopies(skills: string[], stamp: string): Promise<Receipt>;
  previewEnvironment(setup: Environment): Promise<Preview>;
  applyEnvironment(setup: Environment, stamp: string): Promise<Receipt>;
  previewServers(actions: ServerAction[]): Promise<Preview>;
  changeServers(actions: ServerAction[], stamp: string): Promise<Receipt>;
  previewServer(action: ServerAction): Promise<Preview>;
  connectorAccess(agent: AgentId, name: string, service: PublicServer): Promise<ConnectorAccess>;
  changeServer(action: ServerAction, stamp: string): Promise<Receipt>;
  previewZapier(agents: AgentId[]): Promise<Preview>;
  addZapier(agents: AgentId[], stamp: string): Promise<Receipt>;
  openZapier(): Promise<void>;
  /** Only for this Mac. Answers never hold a token. */
  gateway<T>(request: GatewayCommand): Promise<T>;
  /** Opens a page of the configured gateway, and nothing else. */
  openGateway(url: string): Promise<void>;
  resources(): Promise<Resources>;
  ask(question: Question): Promise<Proposal>;
  stopAsking(): Promise<void>;
  accept(problem: string, title: string, steps: Step[], stamp: string): Promise<Receipt>;
  openAgent(agent: AgentId, prompt: string): Promise<void>;
  openCodingApp(client: CodingApp): Promise<void>;
  runInTerminal(command: string): Promise<void>;
  openGitHub(path: string): Promise<void>;
  profiles(): Promise<Profile[]>;
  /** An empty id makes a new one. */
  saveProfile(profile: Profile, options?: { expected?: Profile; restoreId?: string }): Promise<Profile>;
  removeProfile(profile: Profile): Promise<void>;
  previewTurn(profile: Profile, agents: AgentId[], turn: Turn): Promise<Turned>;
  turn(profile: Profile, agents: AgentId[], turn: Turn, stamp: string): Promise<Receipt>;
  previewExport(ids: string[], withFiles: boolean): Promise<Exported>;
  /** Asks where to save. `false` when you close that dialog. */
  exportTo(ids: string[], withFiles: boolean, reviewed: string): Promise<boolean>;
  /** The text of a file you choose. */
  openSetup(): Promise<string | null>;
  previewImport(text: string, takeSkills: boolean): Promise<Import>;
  importSetup(text: string, takeSkills: boolean, stamp: string): Promise<Imported>;
  ignored(): Promise<Ignored[]>;
  saveIgnored(all: Ignored[]): Promise<void>;
  connection(): Promise<Connection>;
  /** Makes a private repository when you have none for this yet. */
  connect(options: Options): Promise<Connection>;
  sharedPaths(repo: string): Promise<string[]>;
  sharedSource(repo: string, path: string): Promise<Source>;
  sharedPreview(draft: Draft): Promise<Review>;
  sharedPropose(draft: Draft, stamp: string): Promise<string>;
  disconnect(): Promise<Connection>;
  versions(): Promise<Version[]>;
  restoreVersion(id: string): Promise<void>;
  previewSync(keep: Keep): Promise<SyncPlan>;
  sync(keep: Keep, stamp: string): Promise<Synced>;
  status(now: Status): Promise<void>;
};

export const desktop = isTauri();
const browser = import.meta.env.DEV && !desktop ? (await import("./dev/fake")).fake() : null;

export async function selectMachine(destination: Destination | null): Promise<number> {
  if (browser) {
    if (destination) throw new Error(t("SSH connections are available in the desktop app."));
    return 0;
  }
  return invoke("select_machine", { destination });
}

/** Bind once. A button from the previous workspace can only name its old session. */
export function apiFor(session: number, lost: (reason: string) => void): Api {
  if (browser) return browser;
  const call = async <T>(command: string, args: Record<string, unknown>): Promise<T> => {
    try {
      return await invoke<T>(command, { session, ...args });
    } catch (error) {
      if (error && typeof error === "object" && "message" in error) {
        const message = String(error.message);
        if ("kind" in error && error.kind === "disconnected") lost(message);
        throw message;
      }
      throw error;
    }
  };
  const ask = <T>(request: Request): Promise<T> => call("ask_machine", { request });
  return {
    library: request => invoke("library_source", { request }),
    checkLibrary: places => ask({ op: "library_check", places }),
    previewLibrary: delivery => ask({ op: "library_preview", delivery }),
    applyLibrary: (delivery, stamp) => ask({ op: "library_apply", delivery, stamp }),
    previewInstall: install => ask({ op: "preview_install", install }),
    install: (install, stamp) => ask({ op: "install", install, stamp }),
    previewNewServer: (server, agents) => ask({ op: "preview_new_server", server, agents }),
    addNewServer: (server, agents, stamp) => ask({ op: "add_new_server", server, agents, stamp }),
    audit: () => ask({ op: "audit" }),
    scan: async () => {
      const found = await ask<HomeScan>({ op: "scan" });
      return { ...found, scan: currentNames(found.scan) };
    },
    inventory: () => ask({ op: "inventory" }),
    previewMissing: (files) => ask({ op: "preview_missing", files }),
    receiveMissing: (files, stamp) => ask({ op: "receive_missing", files, stamp }),
    previewFile: (file, digest, text) => ask({ op: "preview_file", file, digest, text }),
    receiveFile: (file, digest, text, stamp) => ask({ op: "receive_file", file, digest, text, stamp }),
    previewPublic: (agent, service) => ask({ op: "preview_public", agent, service }),
    addPublic: (agent, service, stamp) => ask({ op: "add_public", agent, service, stamp }),
    usage: () => ask({ op: "usage" }),
    instructionText: (folder, path, digest) => ask({ op: "instruction_text", folder, path, digest }),
    previewPlugins: () => ask({ op: "preview_plugins" }),
    disablePlugins: stamp => ask({ op: "disable_plugins", stamp }),
    instructions: (folder) => ask({ op: "instructions", folder }),
    chooseFolder: () => invoke("choose_folder", { session }),
    compare: (first, second) => ask({ op: "compare", first, second }),
    show: (path) => invoke("show_in_finder", { session, path }),
    repairs: () => ask({ op: "repairs" }),
    apply: (wanted) => ask({ op: "apply", wanted }),
    undo: (id) => ask({ op: "undo", id }),
    preview: (action) => ask({ op: "preview", action }),
    change: (action, stamp) => ask({ op: "change", action, stamp }),
    previewCopies: skills => ask({ op: "preview_copies", skills }),
    syncCopies: (skills, stamp) => ask({ op: "sync_copies", skills, stamp }),
    previewEnvironment: setup => ask({ op: "preview_environment", setup }),
    applyEnvironment: (setup, stamp) => ask({ op: "apply_environment", setup, stamp }),
    previewServers: (actions) => ask({ op: "preview_servers", actions }),
    changeServers: (actions, stamp) => ask({ op: "change_servers", actions, stamp }),
    previewServer: (action) => ask({ op: "preview_server", action }),
    connectorAccess: (agent, name, service) => ask({ op: "connector_access", agent, name, service }),
    changeServer: (action, stamp) => ask({ op: "change_server", action, stamp }),
    previewZapier: (agents) => ask({ op: "preview_zapier", agents }),
    addZapier: (agents, stamp) => ask({ op: "add_zapier", agents, stamp }),
    openZapier: () => invoke("open_zapier", { session }),
    gateway: (request) => call("gateway", { request }),
    openGateway: (url) => call("open_gateway", { url }),
    resources: () => ask({ op: "resources" }),
    ask: async (question) => {
      await ask({ op: "ask", question });
      for (;;) {
        await new Promise((resolve) => window.setTimeout(resolve, 500));
        const proposal = await ask<Proposal | null>({ op: "read_proposal" });
        if (proposal) return proposal;
      }
    },
    stopAsking: () => ask({ op: "stop_asking" }),
    accept: (problem, title, steps, stamp) => ask({ op: "accept", problem, title, steps, stamp }),
    openAgent: (agent, prompt) => invoke("open_agent", { session, agent, prompt }),
    runInTerminal: (command) => invoke("run_in_terminal", { session, command }),
    openGitHub: (path) => invoke("open_github", { session, path }),
    openCodingApp: (client) => invoke("open_coding_app", { session, client }),
    profiles: () => ask({ op: "profiles" }),
    saveProfile: (profile, options) => ask({
      op: "save_profile", profile, expected: options?.expected ?? null, restore_id: options?.restoreId ?? null,
    }),
    removeProfile: (profile) => ask({ op: "remove_profile", id: profile.id, expected: profile }),
    previewTurn: (profile, agents, turn) => ask({ op: "preview_turn", profile, agents, turn }),
    turn: (profile, agents, turn, stamp) => ask({ op: "turn_profile", profile, agents, turn, stamp }),
    // The machine's metadata-only preview omits the text needed for review and copying.
    previewExport: (ids, with_files) => ask({ op: "export_setup", ids, with_files, preview: false }),
    exportTo: (ids, withFiles, reviewed) => call("export_setup", { ids, withFiles, reviewed }),
    openSetup: () => call("open_setup", {}),
    previewImport: (text, take_skills) => ask({ op: "preview_import", text, take_skills }),
    importSetup: (text, take_skills, stamp) => ask({ op: "import_setup", text, take_skills, stamp }),
    ignored: () => ask({ op: "ignored" }),
    saveIgnored: (all) => ask({ op: "save_ignored", all }),
    connection: () => ask({ op: "cloud_connection" }),
    connect: (options) => ask({ op: "connect_cloud", ...options }),
    sharedPaths: (repo) => ask({ op: "shared_paths", repo }),
    sharedSource: (repo, path) => ask({ op: "shared_source", repo, path }),
    sharedPreview: (draft) => ask({ op: "shared_preview", draft }),
    sharedPropose: (draft, stamp) => ask({ op: "shared_propose", draft, stamp }),
    disconnect: () => ask({ op: "disconnect_cloud" }),
    versions: () => ask({ op: "cloud_versions" }),
    restoreVersion: (id) => ask({ op: "restore_version", id }),
    previewSync: (keep) => ask({ op: "preview_sync", keep }),
    sync: (keep, stamp) => ask({ op: "sync_cloud", keep, stamp }),
    status: (now) => invoke("show_status", now),
  };
}

export type Workspace = { api: Api; session: number; destination: Destination | null };
export const MachineContext = createContext<Workspace | null>(null);

export function useMachine() {
  const value = useContext(MachineContext);
  if (!value) throw new Error(t("No machine selected"));
  return value;
}

export function peer(session: number, destination: Destination | null) {
  const read = <T>(request: Request): Promise<T> => invoke("read_peer", { session, destination, request });
  return {
    inventory: () => read<Inventory>({ op: "inventory" }),
    health: (places: Placement[]) => read<Health>({ op: "health", places }),
    shareFiles: (files: FileSelection[]) => read<IncomingFile[]>({ op: "share_files", files }),
    share: (file: FileKey, digest: string) => read<string>({ op: "share_file", file, digest }),
  };
}
