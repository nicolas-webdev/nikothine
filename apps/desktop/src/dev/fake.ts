import type { Api } from "../api";
import { attachServerSets } from "../server-sets";
import { SETUP_LIMIT, TOO_LARGE } from "../profile-sharing";
import type { Receipt, Scan } from "../types";
import { fakeGateway } from "./fake-gateway";

const NOTHING: Scan = { agents: [], unsupported: [], skills: [], copies: [], servers: [], problems: [] };

async function cli(name: string, query: Record<string, string> = {}, method = "GET", body?: unknown) {
  const text = new URLSearchParams(query).toString();
  const response = await fetch(`/cli/${name}${text ? `?${text}` : ""}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
  if (!response.ok) throw (await response.text()).trim() || "This screen needs the Mac app, or the browser preview opened with a fixture home.";
  return { home: response.headers.get("x-home") ?? "", data: await response.json() };
}

const rpc = (method: string, body: unknown = {}) => cli(`rpc/${method}`, {}, "POST", body).then(({ data }) => data);

function all(answer: () => Promise<never>): Api {
  return {
    scan: answer,
    library: answer, checkLibrary: answer, previewLibrary: answer, applyLibrary: answer,
    previewInstall: answer, install: answer, previewNewServer: answer, addNewServer: answer, audit: answer,
    inventory: answer, previewMissing: answer, receiveMissing: answer, previewFile: answer, receiveFile: answer, previewPublic: answer, addPublic: answer,
    usage: answer,
    instructionText: answer, previewPlugins: answer, disablePlugins: answer,
    instructions: answer,
    chooseFolder: answer,
    compare: answer,
    show: answer,
    repairs: answer,
    apply: answer,
    undo: answer,
    preview: answer,
    change: answer,
    previewCopies: answer,
    syncCopies: answer,
    previewEnvironment: answer,
    applyEnvironment: answer,
    previewServers: answer,
    changeServers: answer,
    previewServer: answer,
    connectorAccess: answer,
    changeServer: answer,
    previewZapier: answer,
    addZapier: answer,
    openZapier: answer,
    gateway: answer,
    openGateway: answer,
    resources: answer,
    ask: answer,
    stopAsking: answer,
    accept: answer,
    runInTerminal: answer,
    openGitHub: answer,
    openAgent: answer,
    openCodingApp: answer,
    status: async () => {},
    profiles: answer,
    saveProfile: answer,
    removeProfile: answer,
    previewTurn: answer,
    turn: answer,
    previewExport: answer,
    exportTo: answer,
    openSetup: answer,
    previewImport: answer,
    importSetup: answer,
    ignored: answer,
    saveIgnored: answer,
    connection: answer,
    connect: answer,
    sharedPaths: answer,
    sharedSource: answer,
    sharedPreview: answer,
    sharedPropose: answer,
    disconnect: answer,
    versions: answer,
    restoreVersion: answer,
    previewSync: answer,
    sync: answer,
  };
}

/** Stands in for the app in a normal browser. `?state=` opens a state that is hard to reach. */
export function fake(): Api {
  const state = new URLSearchParams(location.search).get("state");
  if (state === "loading") return all(() => new Promise<never>(() => {}));
  if (state === "error") return all(() => Promise.reject("no home folder"));
  let status: ReturnType<typeof cli> | undefined;
  const readings = () => {
    status ??= cli("status");
    return status;
  };
  const comparison = () => Promise.reject("Compare machines in the desktop app.");
  const real: Api = {
    connectorAccess: async () => "unknown",
    library: request => rpc("library_source", request),
    checkLibrary: places => rpc("library_check", places),
    previewLibrary: delivery => rpc("library_preview", delivery),
    applyLibrary: (delivery, stamp) => rpc("library_apply", [delivery, stamp]),
    previewInstall: install => rpc("preview_install", install),
    install: (install, stamp) => rpc("install", [install, stamp]),
    previewNewServer: (server, agents) => rpc("preview_new_server", [server, agents]),
    addNewServer: (server, agents, stamp) => rpc("add_new_server", [server, agents, stamp]),
    audit: () => rpc("audit"),
    inventory: comparison, previewMissing: comparison, receiveMissing: comparison, previewFile: comparison, receiveFile: comparison, previewPublic: comparison, addPublic: comparison,
    scan: () => cli("scan").then(({ home, data }) => ({ home, scan: data, comparison: false, installs: true, environments: true, batch_changes: true })),
    usage: () => cli("usage").then(({ data }) => data),
    instructionText: (folder, path, digest) => rpc("instruction_text", [folder, path, digest]),
    previewPlugins: () => rpc("preview_plugins"),
    disablePlugins: stamp => rpc("disable_plugins", stamp),
    instructions: (folder) => cli("instructions", folder ? { folder } : {}).then(({ data }) => data),
    chooseFolder: async () => prompt("Folder of the project"),
    compare: () => Promise.reject("Two copies can be compared only in the app"),
    show: () => Promise.reject("Finder opens only from the app"),
    repairs: async () => {
      const [fixes, history] = await Promise.all([cli("fix"), cli("undo")]);
      return { fixes: fixes.data, history: history.data };
    },
    apply: async (wanted) => {
      const before = await cli("undo");
      const known = new Set((before.data as Receipt[]).map((r) => r.id));
      for (const { id } of wanted) await cli("fix", { id }, "POST");
      const after = await cli("undo");
      return { made: (after.data as Receipt[]).filter((r) => !known.has(r.id)), failed: [] };
    },
    undo: (id) => cli("undo", { id }, "POST").then(({ data }) => data),
    preview: (action) => cli("preview", { action: JSON.stringify(action) }).then(({ data }) => data),
    change: async (action) => {
      await cli("change", { action: JSON.stringify(action) }, "POST");
      return (await cli("undo")).data[0];
    },
    previewCopies: skills => rpc("preview_copies", skills),
    syncCopies: (skills, stamp) => rpc("sync_copies", [skills, stamp]),
    previewEnvironment: setup => rpc("preview_environment", setup),
    applyEnvironment: (setup, stamp) => rpc("apply_environment", [setup, stamp]),
    previewServers: actions => rpc("preview_servers", actions),
    changeServers: (actions, stamp) => rpc("change_servers", [actions, stamp]),
    previewServer: () => Promise.reject("MCP settings can be changed only in the app"),
    changeServer: () => Promise.reject("MCP settings can be changed only in the app"),
    previewZapier: (agents) => rpc("preview_zapier", agents),
    addZapier: (agents, stamp) => rpc("add_zapier", [agents, stamp]),
    openZapier: async () => { window.open("https://mcp.zapier.com/", "_blank", "noopener,noreferrer"); },
    gateway: (request) => request.op === "status" ? rpc("gateway_status")
      : request.op === "pairing" ? rpc("gateway", request).catch(() => null)
      : rpc("gateway", request),
    openGateway: async (url) => { window.open(await rpc("gateway_page", url), "_blank", "noopener,noreferrer"); },
    resources: () => readings().then(({ data }) => data.resources),
    ask: (question) => cli("ask", {}, "POST", question).then(({ data }) => data),
    stopAsking: () => Promise.reject("A run can be stopped only in the app"),
    accept: (problem, title, steps, stamp) =>
      cli("accept", {}, "POST", { problem, title, steps, stamp }).then(({ data }) => data),
    runInTerminal: () => Promise.reject("A terminal opens only from the app"),
    openGitHub: async (path) => { window.open(`https://github.com/${path}`, "_blank", "noopener,noreferrer"); },
    openAgent: () => Promise.reject("A terminal opens only from the app"),
    openCodingApp: () => Promise.reject("Open coding apps from the desktop app."),
    status: async () => {},
    profiles: () => rpc("profiles_list"),
    saveProfile: (profile, options) => rpc("profiles_save", { profile, expected: options?.expected, restore_id: options?.restoreId }),
    removeProfile: (profile) => rpc("profiles_remove", { id: profile.id, expected: profile }),
    previewTurn: (profile, agents, turn) => rpc("profiles_turn", { profile, agents, turn }),
    turn: (profile, agents, turn, stamp) => rpc("profiles_make", { profile, agents, turn, stamp }),
    previewExport: (ids, with_files) => rpc("setup_export", { ids, with_files }),
    exportTo: async (ids, with_files, reviewed) => {
      const { text } = await rpc("setup_export", { ids, with_files });
      if (text !== reviewed && attachServerSets(text, JSON.parse(reviewed).server_sets ?? []) !== reviewed) throw new Error("The setup changed. Refresh the preview before saving.");
      const file = document.createElement("a");
      file.href = URL.createObjectURL(new Blob([reviewed]));
      file.download = "skills.nikothine.json";
      file.click();
      setTimeout(() => URL.revokeObjectURL(file.href), 1000);
      return true;
    },
    openSetup: () =>
      new Promise((done, fail) => {
        const input = Object.assign(document.createElement("input"), { type: "file", id: "setup-file", accept: ".json", hidden: true });
        const end = (text: string | null) => {
          input.remove();
          done(text);
        };
        input.onchange = () => {
          const file = input.files?.[0];
          if (!file) return end(null);
          input.remove();
          if (file.size > SETUP_LIMIT) return fail(TOO_LARGE);
          void file.text().then(done, fail);
        };
        input.oncancel = () => end(null);
        document.body.append(input);
        input.click();
      }),
    previewImport: (text, take_skills) => rpc("setup_preview", { text, take_skills }),
    importSetup: (text, take_skills, stamp) => rpc("setup_import", { text, take_skills, stamp }),
    ignored: () => rpc("ignored_read"),
    saveIgnored: (all) => rpc("ignored_save", { all }),
    connection: () => rpc("cloud_connection"),
    connect: (options) => rpc("cloud_connect", options),
    sharedPaths: (repo) => rpc("shared_paths", repo),
    sharedSource: (repo, path) => rpc("shared_source", [repo, path]),
    sharedPreview: (draft) => rpc("shared_preview", draft),
    sharedPropose: () => Promise.reject("Open pull requests from the desktop app."),
    disconnect: () => rpc("cloud_disconnect"),
    versions: () => rpc("cloud_versions"),
    restoreVersion: (id) => rpc("cloud_restore", { id }),
    previewSync: (keep) => rpc("cloud_preview", { keep }),
    sync: (keep, stamp) => rpc("cloud_sync", { keep, stamp }),
  };
  if (state === "empty") {
    return {
      ...real,
      scan: async () => ({ home: "/Users/you", scan: NOTHING, comparison: false, installs: true, environments: false, batch_changes: false }),
      instructions: async () => ({ folder: null, agents: [], project: [] }),
      repairs: async () => ({ fixes: [], history: [] }),
    };
  }
  if (state?.startsWith("gateway")) return fakeGateway(state, real);
  return real;
}
