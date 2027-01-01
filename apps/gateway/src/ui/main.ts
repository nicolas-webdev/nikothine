import type { CatalogEntry } from "../catalog";
import type { Access, Activity, ArgLimits, ApprovalRule, Grant, Grants, Profile, Status, ToolClass, ToolRule } from "../model";
import { safeNext, takeCallback, takeTicket } from "../paths";
import { accountPage, brand, nudge, setAccount, signInPage, type AccountView, type Ctx } from "./account";
import { clientHelp, connectCommands, howItConnects, ordered } from "./commands";
import { ApiError, StaleError, ago, busy, button, choice, confirmDo, dialog, field, h, pill, seg, select, tile, toast, two } from "./dom";

type AuthView = { kind: "none" } | { kind: "bearer" } | { kind: "oauth"; scopes: string[]; clientId?: string; hasSecret?: boolean } | { kind: "vercel-connect"; connector: string; subject: "user" | "app"; scopes: string[] };
interface Conn { rev: string; id: string; name: string; catalog: string | null; url: string; disabled: boolean; approval: ApprovalRule | null; auth: AuthView; status: Status; error: string | null; tools: number | null; checkedAt: string | null; builtin: string | null; signingIn: boolean; readOnlyFallback: boolean; suggested: number; readTools: number }
interface AgentView { rev: string; agent: string; profile: string | null; enabled: boolean; overrides: Grants }
interface MachineView { id: string; name: string; platform: string; createdAt: string; agents: AgentView[] }
interface PairView { id: string; code: string; machine: string; platform: string; createdAt: string; expiresAt: string }
interface ApprovalView { id: string; machine: string; agent: string; connector: string; connectorName: string; tool: string; toolClass: ToolClass; status: string; args: unknown; createdAt: string; expiresAt: string }
interface ClientView extends AgentView { id: string; name: string; verified: string | null; redirect: string; createdAt: string }
interface RequestView { id: string; machineId: string; machine: string; agent: string; status: "pending" | "approved"; profile: string | null; previous: "active" | "revoked" | null; previousProfile: string | null; createdAt: string; expiresAt: string }
interface State { connect: boolean; callback: string; signIn: { password: boolean; ownerKey: boolean }; account: { passkeys: number; password: boolean }; origin: string; vercel: { project: string | null; team: string | null }; clients: ClientView[]; requests: RequestView[]; agents: string[]; catalog: CatalogEntry[]; connectors: Conn[]; profiles: (Profile & { rev: string })[]; machines: MachineView[]; pairings: PairView[]; approvals: ApprovalView[] }
interface ToolView { name: string; description: string; auto: ToolClass; class: ToolClass; custom: boolean; suggested: boolean; args: string[] }

// Before anything else, so the ticket never lingers in history.
let ticket = takeTicket(location, history);
let callback = takeCallback(location, history);
let arrived: { id?: string; error?: string } | null = null;
let clientTab = "claude";
let search = "";
let showAll = false;

const app = document.getElementById("app")!;
const SIGN_IN = new Set(["login", "signin", "passkey/options", "passkey/login"]);
let csrf = "";
let state: State;
let activity: Activity[] = [];
let profileId = "";
let filter = "";
const toolCache = new Map<string, ToolView[]>();
const opened = new Set<string>();

const AGENT_NAMES: Record<string, string> = { claude: "Claude", codex: "Codex", grok: "Grok Build", opencode: "OpenCode", agy: "Antigravity", fx: "fx", oauth: "OAuth app" };
const who = (a: { agent: string; machine: string }) => (a.agent === "oauth" ? `${a.machine} (OAuth)` : `${agentName(a.agent)} on ${a.machine}`);
const agentName = (a: string) => AGENT_NAMES[a] ?? a;
const STATUS: Record<Status, [string, string]> = { connected: ["Connected", "good"], needs_auth: ["Needs sign-in", "warn"], error: ["Error", "bad"], disabled: ["Off", ""] };
const RULES: [ApprovalRule, string][] = [["none", "Never ask"], ["destructive", "Ask for destructive tools"], ["writes", "Ask for all writes"], ["all", "Ask for every call"]];
const ruleName = (r: string) => RULES.find((x) => x[0] === r)?.[1] ?? r;
const ACCESS: [Access, string][] = [["none", "None"], ["read", "Read"], ["write", "Write"]];
const CLASS_TONE: Record<ToolClass, string> = { read: "", write: "warn", destructive: "bad" };
const enc = encodeURIComponent;

// ---- theme ----
const media = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  document.documentElement.dataset.theme = localStorage.getItem("theme") ?? (media.matches ? "dark" : "light");
}
applyTheme();
media.addEventListener("change", applyTheme);
function toggleTheme() {
  localStorage.setItem("theme", document.documentElement.dataset.theme === "dark" ? "light" : "dark");
  applyTheme();
}

// ---- api ----
async function api<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/admin/${path}`, {
    method,
    headers: method === "GET" ? {} : { "content-type": "application/json", "x-csrf-token": csrf },
    body: method === "GET" ? undefined : JSON.stringify(body ?? {}),
  });
  const data = await res.json().catch(() => ({ message: `Request failed (${res.status}).` }));
  if (res.status === 401 && !SIGN_IN.has(path)) {
    csrf = "";
    document.querySelectorAll("dialog").forEach((d) => d.remove());
    login();
  }
  if (res.status === 409 && data.error === "stale") {
    toolCache.clear();
    await load().catch(() => {});
    throw new StaleError(data.message);
  }
  if (!res.ok) throw new ApiError(data.message ?? "Request failed.", data.error ?? "");
  return data;
}

const page = () => location.pathname.replace(/^\/|\/$/g, "") || "connectors";

async function load() {
  const [s, a, acct] = await Promise.all([api<State>("GET", "state"), page() === "activity" ? api<{ items: Activity[] }>("GET", "activity") : null, page() === "account" ? api<AccountView>("GET", "account") : null]);
  state = s;
  if (acct) setAccount(acct);
  if (s.account.passkeys || (s.account.password && sessionStorage.getItem("nudge") !== "passkey")) sessionStorage.removeItem("nudge");
  if (a) activity = a.items;
  render();
}
async function save(method: string, path: string, body?: unknown, msg?: string) {
  try {
    const r = await api(method, path, body);
    if (msg) toast(msg);
    return r;
  } finally {
    if (csrf) await load();
  }
}
async function tools(id: string, fresh = false) {
  if (fresh || !toolCache.has(id)) toolCache.set(id, (await api<{ tools: ToolView[] }>("GET", `connectors/${enc(id)}/tools`)).tools);
  return toolCache.get(id)!;
}

function go(path: string) {
  history.pushState(null, "", path);
  render();
  scrollTo(0, 0);
  void busy(null, load);
}
addEventListener("popstate", () => csrf && void busy(null, load));
const link = (path: string, props: Record<string, any>, ...kids: any[]) =>
  h("a", { href: path, ...props, onclick: (e: MouseEvent) => { if (!e.metaKey && !e.ctrlKey) { e.preventDefault(); go(path); } } }, ...kids);

// ---- shell ----
async function signOut() {
  await api("POST", "logout");
  csrf = "";
  sessionStorage.removeItem("nudge");
  login();
}
const ctx: Ctx = { methods: () => state?.signIn ?? { password: false, ownerKey: true }, api, signedIn: (c) => void (csrf = c), reload: load, signOut, copyable: (t) => copyable(t) };

function login(error?: string) {
  const note = callback !== null ? "Your session ended during sign-in. Sign in and connect the service again." : page() === "oauth/authorize" ? "Sign in to review the app asking for access." : page() === "pair" ? "Sign in to review the machine asking to connect." : undefined;
  callback = null;
  app.replaceChildren(signInPage(ctx, async (c) => { csrf = c; await start(); }, { note, error }));
}

const NAV: [string, string][] = [["connectors", "Connectors"], ["profiles", "Profiles"], ["machines", "Machines"], ["pair", "Pairing"], ["approvals", "Approvals"], ["activity", "Activity"], ["account", "Account"]];
const pending = () => state.approvals.filter((a) => a.status === "pending");

const asking = () => state.requests.filter((r) => r.status === "pending");

function render() {
  if (page() === "oauth/authorize") return consent();
  const counts: Record<string, number> = { pair: state.pairings.length, approvals: pending().length + asking().length };
  document.title = `${counts.approvals ? `(${counts.approvals}) ` : ""}nikothine gateway`;
  const views: Record<string, () => (Node | null)[]> = { connectors, profiles, machines, pair, approvals, activity: activityPage, account: () => [...header("Account", "How you sign in to this dashboard."), ...accountPage(ctx)] };
  const view = views[page()] ?? connectors;
  const y = scrollY;
  app.replaceChildren(h("div", { class: "shell" },
    h("nav", { "aria-label": "Main" },
      brand(),
      h("div", { class: "links" }, NAV.map(([id, label]) => link(`/${id}`, { "aria-current": page() === id ? "page" : null }, label, counts[id] ? h("span", { class: "count" }, counts[id]) : null))),
      h("div", { class: "foot" }, button("Theme", toggleTheme, "quiet"), button("Sign out", signOut, "quiet"))),
    h("main", null, h("div", { class: "page" }, suggestionBar(), view()))));
  scrollTo(0, y);
  app.querySelector('a[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function suggestionBar() {
  const kind = sessionStorage.getItem("nudge");
  if ((kind !== "1" && kind !== "passkey") || page() === "account" || (page() === "pair" && state.pairings.length)) return null;
  return nudge(ctx, () => {
    sessionStorage.removeItem("nudge");
    localStorage.setItem("nudge", "dismissed");
    render();
  }, kind === "passkey");
}

const header = (title: string, lede: string, ...actions: Node[]) => [h("div", { class: "head" }, h("h1", { class: "grow" }, title), ...actions), h("p", { class: "lede" }, lede)];
const empty = (...kids: any[]) => h("div", { class: "panel empty stack" }, ...kids);

// ---- connectors ----
async function signIn(id: string) {
  location.href = (await api("POST", `connectors/${enc(id)}/authorize`)).url;
}
const canSignIn = (c: Conn) => c.auth.kind === "oauth" || (c.auth.kind === "vercel-connect" && c.auth.subject === "user");

function copyable(text: string) {
  return h("div", { class: "copy" }, h("pre", null, text), button("Copy", async () => { await navigator.clipboard.writeText(text); toast("Copied."); }));
}
const mcpUrl = () => `${state.origin}/mcp`;
const grants = (g: Grant | undefined) => !!g && ((g.access ?? "none") !== "none" || Object.values(g.tools ?? {}).some((r) => r !== "deny"));
const granted = (id: string) => state.profiles.filter((p) => grants(p.grants[id]));
const accessName = (a?: Access) => (a === "write" ? "read & write" : a === "read" ? "read only" : "some tools");
const input = (props: Record<string, any>) => h("input", props) as HTMLInputElement;

/** The profile new connections go to: the last one chosen here, else the first in use. */
function defaultProfile() {
  const last = localStorage.getItem("default-profile");
  return (state.profiles.find((p) => p.id === last) ?? state.profiles.find((p) => Object.values(p.grants).some(grants)) ?? state.profiles[0])?.id ?? "";
}

function serviceGrid(before?: () => void, limit = 0) {
  const grid = h("div", { class: "grid services" });
  const more = h("div", { class: "bar" });
  const q = input({ type: "search", placeholder: "Search services", "aria-label": "Search services", value: before ? "" : search });
  const open = (fn: () => unknown) => () => { before?.(); return fn(); };
  const fill = () => {
    if (!before) search = q.value;
    const term = q.value.trim().toLowerCase();
    const list = ordered(state.catalog).filter((e) => `${e.name} ${e.id} ${e.category}`.toLowerCase().includes(term) && (before || term || !state.connectors.some((c) => c.catalog === e.id)));
    const cut = limit && !term && !showAll ? list.slice(0, limit) : list;
    grid.replaceChildren(...cut.map((e) => {
      const have = state.connectors.find((c) => c.catalog === e.id);
      const b = button("", open(() => (have ? manage(have.id) : quickConnect(e))));
      b.dataset.service = e.id;
      b.append(tile(e.name), h("span", { class: "grow" }, h("span", { class: "svc" }, e.name), h("span", { class: `small ${have ? "ok" : "muted"}` }, have ? `✓ ${STATUS[have.status][0]}` : howItConnects(e))));
      return b;
    }));
    if (!cut.length) grid.replaceChildren(h("p", { class: "muted" }, "No service matches. You can add any MCP server by its URL."));
    more.replaceChildren(...[
      cut.length < list.length ? button(`Show all ${list.length} services`, () => { showAll = true; fill(); }) : null,
      button("Add a custom MCP server", open(customConnect), "quiet"),
    ].filter((x): x is HTMLButtonElement => !!x));
  };
  q.addEventListener("input", fill);
  q.addEventListener("keydown", (e) => e.key === "Enter" && e.preventDefault());
  fill();
  return h("div", { class: "stack" }, q, grid, more);
}

const RULE_HINT: Record<ApprovalRule, string> = { none: "Without asking you first.", destructive: "You approve destructive actions.", writes: "You approve every change.", all: "You approve every call." };

/** Two explicit choices. Nothing is granted until one is clicked. */
function accessPicker(go: (access: Access, profile: string) => Promise<unknown>, opts: { skip?: boolean; note?: string } = {}) {
  let profile = defaultProfile();
  const box = h("div", { class: "stack" });
  const draw = () => {
    const p = state.profiles.find((x) => x.id === profile);
    const pick = (a: Access) => async () => {
      if (a !== "none") localStorage.setItem("default-profile", profile);
      await go(a, profile);
    };
    if (!p) {
      box.replaceChildren(h("p", { class: "muted" }, "There is no profile to grant access in. Create one under Profiles."), choice("Connect without access", "No agent can use it yet.", pick("none")));
      return;
    }
    const users = state.machines.flatMap((m) => m.agents.filter((a) => a.enabled && a.profile === p.id)).length + state.clients.filter((x) => x.profile === p.id).length;
    box.replaceChildren(
      h("div", null, h("h3", null, "What may your agents do?"), h("p", { class: "muted small" }, opts.note ?? "Agents get only what you choose here. You can change it later.")),
      h("div", { class: "choices" },
        choice("Read only", "Look things up. Nothing can be changed.", pick("read")),
        choice("Read & write", `Look up and make changes. ${RULE_HINT[p.approval]}`, pick("write"))),
      h("div", { class: "bar small" }, h("span", { class: "muted" }, "Profile"),
        select(state.profiles.map((x): [string, string] => [x.id, x.name]), profile, (v) => { profile = v; draw(); }, "Profile"),
        h("span", { class: "muted grow" }, users ? `Used by ${users} agent${users > 1 ? "s" : ""} or app${users > 1 ? "s" : ""}.` : "Offered by default to apps you connect next.")),
      opts.skip === false ? "" : h("div", null, choice("Decide later", "Connect now and grant no access yet.", pick("none"), "minor")));
  };
  draw();
  return box;
}

function clientFields(entry: CatalogEntry | null, prev?: { clientId?: string; hasSecret?: boolean }) {
  const id = input({ value: prev?.clientId ?? "", required: true, autocomplete: "off", spellcheck: false, name: "client-id" });
  const secret = input({ type: "password", autocomplete: "off", name: "client-secret", required: !!entry?.builtin && !prev?.hasSecret, placeholder: prev?.hasSecret ? "Leave empty to keep the current secret" : "" });
  const info = entry?.oauth;
  const els = [
    h("p", { class: "muted small" }, info?.note ?? "Register an OAuth app with the provider, using this redirect URL.",
      info?.setup ? [" ", h("a", { href: info.setup, target: "_blank", rel: "noreferrer" }, "Open setup")] : null),
    h("div", { class: "stack tight" }, h("span", { class: "small" }, "Redirect URL"), copyable(state.callback)),
    field("Client ID", id),
    field(entry?.builtin ? "Client secret" : "Client secret (if any)", secret, "Stored encrypted. It is never shown again."),
  ];
  return { els, value: () => ({ clientId: id.value.trim(), clientSecret: secret.value.trim() }) };
}

const keyHint = (e: CatalogEntry | null) =>
  e?.id === "github-api" || e?.id === "github" ? h("span", null, "Create a ", h("a", { href: "https://github.com/settings/personal-access-tokens", target: "_blank", rel: "noreferrer" }, "personal access token"), ". Stored encrypted.")
  : e?.id === "slack-api" ? h("span", null, "A user or bot token from your ", h("a", { href: "https://api.slack.com/apps", target: "_blank", rel: "noreferrer" }, "Slack app"), ". Stored encrypted.")
  : "Stored encrypted. It is never shown again.";

/** The one-step flow: choose access, sign in, come back connected. */
function quickConnect(entry: CatalogEntry | null, custom?: { url: string; name: string; kind: string; manual?: boolean; note?: string }) {
  let kind: string = custom?.kind ?? entry!.auth[0]!;
  if (kind === "vercel-connect") return connectorForm(entry);
  let manual = custom?.manual ?? !!entry?.oauth?.manual;
  const title = custom?.name ?? entry!.name;
  const token = input({ type: "password", autocomplete: "off", required: true, name: "api-key" });
  const client = clientFields(entry);
  const creds = h("div", { class: "stack" });
  const lede = h("p", { class: "muted" });
  const draw = (note = custom?.note) => {
    lede.textContent = kind === "oauth" ? (manual ? `${title} needs an OAuth app of your own.` : `You'll sign in to ${title} and come right back. Your agents never see the credentials.`)
      : kind === "bearer" ? (note ?? `Paste an API key for ${title}.`) : `${title} needs no sign-in.`;
    lede.hidden = kind === "oauth" && manual;
    creds.replaceChildren(...(kind === "bearer" ? [field("API key", token, keyHint(entry))] : kind === "oauth" && manual ? client.els : []));
    creds.hidden = !creds.childNodes.length;
  };
  draw();
  const presets = entry?.builtin?.scopes.user;
  const go = async (access: Access, profile: string) => {
    for (const el of creds.querySelectorAll("input")) if (!el.reportValidity()) return;
    const auth: Record<string, unknown> = { kind };
    if (kind === "bearer") auth.token = token.value;
    if (kind === "oauth") {
      if (manual) Object.assign(auth, client.value());
      if (presets?.length) auth.scopes = (access === "write" ? presets[1] ?? presets[0] : presets[0])!.scopes;
    }
    try {
      const c = await api<Conn & { signinUrl?: string }>("POST", "connectors", {
        ...(entry ? { catalog: entry.id } : { name: title, url: custom!.url }), auth, signin: true,
        grants: access === "none" ? {} : { [profile]: access },
      });
      if (c.signinUrl) {
        lede.textContent = `Opening ${title}…`;
        lede.hidden = false;
        location.href = c.signinUrl;
        await new Promise((r) => setTimeout(r, 8000));
        d.close();
        await load();
        return;
      }
      d.close();
      await landed(c);
    } catch (e) {
      if (e instanceof ApiError && e.code === "needs_client" && !manual) { manual = true; draw(); }
      if (e instanceof ApiError && e.code === "needs_key") { kind = "bearer"; draw(e.message); }
      throw e;
    }
  };
  const others = entry ? entry.auth.length > 1 : true;
  const d = dialog(`Connect ${title}`, [
    lede, creds, accessPicker(go),
    others ? h("div", null, button("Other ways to connect", () => { d.close(); connectorForm(entry, undefined, custom); }, "quiet")) : null,
  ], { cancel: "Cancel" });
}

function customConnect() {
  const url = input({ type: "url", placeholder: "https://mcp.example.com/mcp", required: true, name: "url" });
  const name = input({ maxLength: 60, placeholder: "Optional" });
  dialog("Add a custom MCP server", [
    field("MCP server URL", url, "The gateway checks how this server expects you to sign in."),
    field("Name", name),
    h("div", null, button("Set it up by hand", () => { (url.closest("dialog") as HTMLDialogElement).close(); connectorForm(null, undefined, { url: url.value, name: name.value, kind: "oauth" }); }, "quiet")),
  ], {
    submit: "Continue",
    onsubmit: async () => {
      const r = await api<{ kind: string; manual?: boolean; note?: string }>("POST", "detect", { url: url.value });
      const host = new URL(url.value).hostname.replace(/^(mcp|api|www)\./, "");
      quickConnect(null, { url: url.value, name: name.value.trim() || host, ...r });
    },
  });
}

function chooseAccess(c: Conn) {
  const d = dialog(`Access to ${c.name}`, [accessPicker(async (access, profile) => {
    await api("PUT", `connectors/${enc(c.id)}/access`, { access, profile });
    d.close();
    await landed(c);
  }, { skip: false })], { cancel: "Cancel" });
}

async function landed(c: Conn) {
  search = "";
  arrived = c.status === "connected" ? { id: c.id } : { id: c.id, error: c.error ?? `${c.name} isn't connected yet.` };
  if (page() !== "connectors") history.pushState(null, "", "/");
  await load();
  scrollTo(0, 0);
}

function arrival() {
  if (!arrived) return null;
  const c = state.connectors.find((x) => x.id === arrived!.id);
  const dismiss = button("Dismiss", () => { arrived = null; render(); }, "quiet");
  if (arrived.error) return h("div", { class: "notice bar below", role: "alert" }, h("span", { class: "grow" }, arrived.error), dismiss);
  if (!c) return null;
  const ps = granted(c.id);
  const blind = ps.some((p) => p.grants[c.id]?.access === "read") && !c.readTools;
  return h("section", { class: "suggest stack below", role: "status", "aria-label": "Just connected" },
    h("div", { class: "bar" }, tile(c.name),
      two(h("strong", null, `${c.name} is connected`), `${c.tools ?? 0} tools. ${ps.length ? ps.map((p) => `${p.name}: ${accessName(p.grants[c.id]?.access)}`).join(", ") + "." : "No agent has access yet."}`),
      ps.length ? null : button("Choose access", () => chooseAccess(c), "primary"), dismiss),
    blind ? h("div", { class: "bar" }, h("span", { class: "grow small" }, `${c.name} doesn't mark any tool as read-only, so read-only access shows your agents nothing yet.`),
      button("Review tools", () => manage(c.id))) : null);
}

function steps() {
  const has = state.connectors.some((c) => c.status === "connected");
  const list: [boolean, string][] = [[has && state.profiles.some((p) => Object.values(p.grants).some(grants)), "Connect a service"], [state.machines.length > 0 || state.clients.length > 0, "Connect your tools"]];
  if (list.every((s) => s[0])) return null;
  const current = list.findIndex((s) => !s[0]);
  return h("ol", { class: "progress", "aria-label": "Setup steps" }, list.map(([ok, label], i) =>
    h("li", { class: ok ? "done" : i === current ? "current" : "", "aria-current": i === current ? "step" : null }, h("span", { class: "step" }, ok ? "✓" : i + 1), label)));
}

const onboarded = () => state.machines.length > 0 || state.clients.length > 0;

function connectors() {
  if (!state.connectors.length)
    return [...header("Welcome to your gateway", "Pick a service to connect. Then add this gateway to Claude, ChatGPT, Grok Build or any other MCP client."), arrival(), steps(),
      h("section", { class: "panel stack", "aria-label": "Services" }, h("h3", null, "Choose your first service"), serviceGrid(undefined, 12),
        h("p", { class: "muted small" }, "Just looking around? Context7 needs no sign-in."))];
  const fresh = !onboarded();
  return [
    ...header(fresh ? "Almost there" : "Connectors", fresh ? "Now add your gateway to the app you work in." : "Services your agents share. Credentials stay in the gateway.", button("Add connector", pickConnector, fresh ? "" : "primary")),
    arrival(),
    fresh ? steps() : null,
    fresh ? h("div", { class: "below" }, appHelp()) : null,
    h("div", { class: "card" }, state.connectors.map((c) => {
      const ps = granted(c.id);
      return h("div", { class: "row" },
        tile(c.name),
        two(h("span", { class: "bar" }, h("strong", null, c.name), pill(...STATUS[c.status]),
            c.suggested && !c.disabled ? pill(`${c.suggested} look read-only`) : null,
            c.signingIn && c.status === "connected" ? pill("Sign-in unfinished", "warn") : null,
            c.readOnlyFallback ? pill("Read only") : null),
          c.error && c.status !== "disabled" ? c.error : `${c.tools ?? "?"} tools · ${ps.length ? ps.map((p) => `${p.name}: ${accessName(p.grants[c.id]?.access)}`).join(", ") : "No access granted"}`),
        c.status === "needs_auth" && canSignIn(c) ? button("Sign in", () => signIn(c.id), "primary") : null,
        c.status === "connected" && !ps.length ? button("Choose access", () => chooseAccess(c)) : null,
        button("Manage", () => manage(c.id)));
    })),
    fresh ? null : h("div", { class: "gap" }, appHelp()),
    h("h2", null, "Add more services"),
    serviceGrid(undefined, 8),
  ];
}

function pickConnector() {
  const d = dialog("Add connector", [serviceGrid(() => d.close())], { wide: true });
}

const AUTH_NAMES: [string, string][] = [["oauth", "Sign in with OAuth"], ["bearer", "API key (Bearer token)"], ["none", "No authentication"], ["vercel-connect", "Vercel Connect (advanced)"]];

function connectorForm(entry: CatalogEntry | null, existing?: Conn, custom?: { url: string; name: string; kind: string }) {
  const prev = existing?.auth;
  const oa = prev?.kind === "oauth" ? prev : null;
  const client = clientFields(entry, oa ?? undefined);
  const oScopes = input({ value: (oa?.scopes ?? []).join(" "), placeholder: "Default scopes" });
  const vc = prev?.kind === "vercel-connect" ? prev : null;
  const b = entry?.builtin;
  let kind: string = prev?.kind ?? custom?.kind ?? entry?.auth[0] ?? "oauth";
  let subject = (vc?.subject ?? b?.subjects[0] ?? "user") as "user" | "app";
  const name = input({ value: existing?.name ?? entry?.name ?? custom?.name ?? "", required: true, maxLength: 60 });
  const url = input({ type: "url", placeholder: "https://mcp.example.com/mcp", required: true, value: custom?.url ?? "" });
  const token = input({ type: "password", autocomplete: "off", placeholder: prev?.kind === "bearer" ? "Leave empty to keep the current key" : "" });
  const cid = input({ value: vc?.connector ?? "", placeholder: b ? `${entry!.service}/${entry!.id}` : "mcp.linear.app/linear", required: true, spellcheck: false });
  const scopes = input({ value: (vc?.scopes ?? b?.scopes[subject]?.[0]?.scopes ?? []).join(" "), placeholder: "Default scopes" });
  const cmds = h("div");
  const scopeList = () => scopes.value.split(/[\s,]+/).filter(Boolean);
  const needsOwn = () => !!b?.own && scopeList().some((x) => x !== "*" && !b.scopes.user![0]!.scopes.includes(x));
  const drawCmds = () => {
    const own = needsOwn();
    if (b) cid.placeholder = `${own ? b.own!.service : entry!.service}/${entry!.id}`;
    cmds.replaceChildren(...(own ? [h("p", { class: "notice small" }, b!.own!.note)] : []), copyable(connectCommands(entry, state.vercel, cid.value, own)));
  };
  scopes.addEventListener("input", drawCmds);
  cid.addEventListener("input", drawCmds);
  drawCmds();
  const box = h("div", { class: "stack" });
  const scopeFields = () => {
    const presets = b?.scopes[subject] ?? [];
    const custom = field(presets.length ? "Scopes" : "Scopes (optional)", scopes, "Separate with spaces.");
    if (!presets.length) return [custom];
    const key = (l: string[]) => [...l].sort().join(" ");
    const at = presets.findIndex((p) => key(p.scopes) === key(scopes.value.split(/[\s,]+/).filter(Boolean)));
    custom.hidden = at >= 0;
    return [field("Permissions to request", select([...presets.map((p, i): [string, string] => [String(i), p.label]), ["custom", "Custom scopes"]], at >= 0 ? String(at) : "custom", (v) => {
      custom.hidden = v !== "custom";
      if (v !== "custom") scopes.value = presets[Number(v)]!.scopes.join(" ");
      drawCmds();
    }, "Permissions to request"), b?.own ? "Write access and custom scopes need a connector made with your own Google OAuth client." : "Profiles still decide what each agent may do."), custom];
  };
  const oauthFields = () => {
    const presets = b?.scopes.user ?? [];
    if (presets.length) {
      if (!oScopes.value) oScopes.value = presets[0]!.scopes.join(" ");
      const at = Math.max(0, presets.findIndex((p) => p.scopes.join(" ") === oScopes.value));
      return [...client.els, field("Permissions to request", select(presets.map((p, i): [string, string] => [String(i), p.own ? "Read and write" : p.label]), String(at), (v) => { oScopes.value = presets[Number(v)]!.scopes.join(" "); }, "Permissions to request"), "Profiles still decide what each agent may do.")];
    }
    const own = h("details", { class: "more", open: !!oa?.clientId }, h("summary", { class: "small muted" }, "Use my own OAuth client"), h("div", { class: "stack gap" }, client.els));
    for (const el of client.els) for (const i of el.querySelectorAll("input")) i.required = !!entry?.oauth?.manual && i.name === "client-id";
    return [...(entry?.oauth?.manual ? client.els : [h("p", { class: "muted small" }, entry?.oauth?.note ?? "The gateway registers itself with the provider. You only sign in."), own]),
      field("Scopes (optional)", oScopes, "Leave empty to request what the server asks for.")];
  };
  const note = h("p", { class: "muted small" });
  const fill = () => {
    token.required = kind === "bearer" && prev?.kind !== "bearer";
    if (b) note.textContent = `Built-in tools over the ${entry!.name} API.${kind === "vercel-connect" ? ` ${b.note}` : ""}`;
    const subjects = ([["user", "You (user sign-in)"], ["app", "The app (installation)"]] as [string, string][]).filter(([k]) => !b || (b.subjects as string[]).includes(k));
    box.replaceChildren(...(kind === "oauth" ? oauthFields()
      : kind === "bearer" ? [field("API key", token, "Stored encrypted. It is never shown again.")]
      : kind === "vercel-connect" ? [
          ...(b?.own ? scopeFields() : []),
          h("div", { class: "stack" }, h("span", { class: "muted small" }, "Create and attach the connector once in a terminal:"), cmds),
          field("Vercel Connect connector ID", cid),
          ...(subjects.length > 1 ? [field("Acts as", select(subjects, subject, (v) => {
            subject = v as "user" | "app";
            if (b) { scopes.value = (b.scopes[subject]?.[0]?.scopes ?? []).join(" "); fill(); }
          }, "Acts as"))] : []),
          ...(b?.own ? [] : scopeFields()),
        ] : []));
  };
  fill();
  const offered = AUTH_NAMES.filter(([k]) => k !== "vercel-connect" || state.connect || k === kind);
  const kinds = entry ? offered.filter(([k]) => (entry.auth as string[]).includes(k) || k === kind) : offered;
  const initial: Record<string, string> = {};
  const grantBox = existing || !state.profiles.length ? null : h("div", { class: "stack" },
    h("div", null, h("h3", null, "Grant access"), h("p", { class: "muted small" }, "Optional. You can change this later in Profiles.")),
    h("div", { class: "card" }, state.profiles.map((p) => {
      const slot = h("div");
      const draw = () => slot.replaceChildren(seg(ACCESS, initial[p.id] ?? "none", (v) => { if (v === "none") delete initial[p.id]; else initial[p.id] = v; draw(); }, `Access for ${p.name}`));
      draw();
      return h("div", { class: "row" }, h("span", { class: "grow" }, p.name), slot);
    })));
  dialog(existing ? `Edit ${existing.name}` : entry ? `Add ${entry.name}` : "Add custom connector", [
    field("Name", name),
    b ? note
      : existing || entry ? h("p", { class: "muted small wrap" }, existing?.url ?? entry!.url) : field("MCP server URL", url),
    kinds.length > 1 ? field("Authentication", select(kinds, kind, (v) => { kind = v; fill(); }, "Authentication")) : null,
    box,
    grantBox,
  ], {
    submit: existing ? "Save" : "Add",
    onsubmit: async () => {
      const own = client.value();
      const auth = kind === "oauth" ? { kind, scopes: oScopes.value.split(/[\s,]+/).filter(Boolean), clientId: own.clientId || null, clientSecret: own.clientSecret }
        : kind === "bearer" ? { kind, token: token.value } : kind === "vercel-connect" ? { kind, connector: cid.value, subject, scopes: scopes.value.split(/[\s,]+/).filter(Boolean) } : { kind };
      const same = existing && (kind === "none" && prev?.kind === "none" || kind === "bearer" && prev?.kind === "bearer" && !token.value || JSON.stringify(auth) === JSON.stringify(prev));
      const c: Conn & { signinUrl?: string } = existing
        ? await save("PATCH", `connectors/${enc(existing.id)}`, same ? { rev: existing.rev, name: name.value } : { rev: existing.rev, name: name.value, auth })
        : await api("POST", "connectors", { name: name.value, auth, signin: true, grants: initial, ...(entry ? { catalog: entry.id } : { url: url.value }) });
      toolCache.delete(c.id);
      if (c.signinUrl) { location.href = c.signinUrl; return; }
      if (!existing) { await landed(c); return; }
      if (c.status === "needs_auth" && canSignIn(c)) await signIn(c.id);
      else toast(c.status === "connected" ? `${c.name} connected.${existing || Object.keys(initial).length ? "" : " Grant access in Profiles."}` : c.error ?? "Saved.");
    },
  });
}

async function manage(id: string) {
  const c = state.connectors.find((x) => x.id === id)!;
  const path = `connectors/${enc(id)}`;
  const list = await tools(id, true);
  const classes: Record<string, ToolClass> = Object.fromEntries(list.filter((t) => t.custom).map((t) => [t.name, t.class]));
  const close = (fn: () => unknown) => () => { d.close(); return fn(); };
  let rev = c.rev;
  const patch = async (change: object) => {
    try {
      rev = (await api<Conn>("PATCH", path, { ...change, rev })).rev;
    } catch (e) {
      if (e instanceof StaleError) d.close();
      throw e;
    }
    toolCache.delete(id);
    await load();
  };
  const pickers = new Map<string, HTMLSelectElement>();
  const hint = suggestion(list, async (names) => {
    for (const n of names) classes[n] = "read";
    await patch({ classes });
    for (const n of names) pickers.get(n)!.value = "read";
    hint!.remove();
    toast(`${names.length} tool${names.length > 1 ? "s" : ""} marked read-only.`);
  });
  const d = dialog(c.name, [
    h("div", { class: "bar" }, pill(...STATUS[c.status]), h("span", { class: "muted small wrap" }, c.url)),
    c.error ? h("p", { class: "notice" }, c.error) : null,
    c.readOnlyFallback ? h("p", { class: "notice" }, "Vercel's managed Google sign-in allows only read access, so write tools are hidden. For write access, edit this connector and sign in with your own Google OAuth client.") : null,
    h("div", { class: "bar" },
      canSignIn(c) ? button(c.status === "connected" ? "Sign in again" : "Sign in", () => signIn(id)) : null,
      button("Refresh tools", async () => { const r: Conn = await save("POST", `${path}/refresh`); toolCache.delete(id); d.close(); toast(r.error ?? `${r.tools} tools loaded.`); await manage(id); }),
      button("Edit", close(() => connectorForm(state.catalog.find((e) => e.id === c.catalog) ?? null, c))),
      button(c.disabled ? "Turn on" : "Turn off", close(() => save("PATCH", path, { rev, disabled: !c.disabled }))),
      button("Remove", close(() => confirmDo(`Remove ${c.name}?`, "Its grants in every profile are removed too.", "Remove", () => save("DELETE", path, undefined, "Removed."))), "danger")),
    field("Approval rule for this connector", select([["", "Use each profile's rule"], ...RULES], c.approval ?? "", async (v) => { await patch({ approval: v || null }); toast("Saved."); }, "Approval rule"), "A rule set for this connector inside a profile takes precedence."),
    c.signingIn ? h("div", { class: "notice bar" }, h("span", { class: "grow" }, "A sign-in was started but not finished. Calls that need approval wait until it is."),
      button(c.auth.kind === "oauth" ? "Cancel sign-in" : "Finish sign-in", async () => { const r: Conn = await save("POST", `${path}/refresh`); toolCache.delete(id); d.close(); toast(r.error ?? (c.auth.kind === "oauth" ? "Sign-in cancelled." : "Sign-in finished.")); })) : null,
    h("h3", null, `Tools (${list.length})`),
    hint,
    h("p", { class: "muted small" }, "Tools the server doesn't mark read-only count as writes. Correct a classification here if needed."),
    h("div", { class: "tools" }, list.map((t) => {
      const picker = select([["", `Auto (${t.auto})`], ["read", "Read"], ["write", "Write"], ["destructive", "Destructive"]], t.custom ? t.class : "", async (v) => {
        if (v) classes[t.name] = v as ToolClass; else delete classes[t.name];
        await patch({ classes });
      }, `Class of ${t.name}`);
      pickers.set(t.name, picker);
      return h("div", { class: "row" }, two(h("code", null, t.name), t.description.slice(0, 120)), picker);
    })),
  ], { wide: true });
}

function suggestion(list: ToolView[], apply: (names: string[]) => Promise<unknown>) {
  const names = list.filter((t) => t.suggested).map((t) => t.name);
  if (!names.length) return null;
  const picked = new Set(names);
  const go = button("", () => apply([...picked]), "primary");
  const label = () => { go.textContent = `Mark ${picked.size} as read`; go.disabled = !picked.size; };
  label();
  return h("div", { class: "suggest stack" },
    h("p", null, h("strong", null, `${names.length} tool${names.length > 1 ? "s look" : " looks"} read-only.`), " The server doesn't say, so they count as writes. Check the names before accepting."),
    h("div", { class: "checks" }, names.map((n) => {
      const box = h("input", { type: "checkbox", checked: true, onchange: () => { if (box.checked) picked.add(n); else picked.delete(n); label(); } }) as HTMLInputElement;
      return h("label", { class: "bar" }, box, h("code", null, n));
    })),
    h("div", null, go));
}

// ---- grants editor ----
function grantsEditor(initial: Grants, onchange: (g: Grants) => Promise<unknown> | void, opts: { base?: Grants; fallback: (c: Conn) => string; key: string }) {
  const grants: Grants = structuredClone(initial);
  const inherit = opts.base !== undefined;
  const commit = async (id: string, g: Grant) => {
    if (g.tools && !Object.keys(g.tools).length) delete g.tools;
    if (g.limits && !Object.keys(g.limits).length) delete g.limits;
    if (Object.keys(g).length) grants[id] = g; else delete grants[id];
    await onchange(structuredClone(grants));
  };
  if (!state.connectors.length) return empty(h("p", null, "Connect a service first. Then choose here what this profile may do with it."), h("div", null, button("Add connector", pickConnector, "primary")));
  return h("div", { class: "card" }, state.connectors.map((c) => {
    const g: Grant = grants[c.id] ?? {};
    const base: Grant = opts.base?.[c.id] ?? {};
    const key = `${opts.key}/${c.id}`;
    const n = Object.keys(g.tools ?? {}).length;
    const limited = Object.keys(g.limits ?? {});
    const body = h("div", { class: "inner stack" });
    const setAccess = (v: string) => {
      const next = { ...g };
      if (!v || (!inherit && v === "none")) delete next.access; else next.access = v as Access;
      return commit(c.id, next);
    };
    const fill = async () => {
      const list = await tools(c.id);
      const names = [...new Set([...list.map((t) => t.name), ...Object.keys(g.tools ?? {})])];
      const byName = new Map(list.map((t) => [t.name, t]));
      body.replaceChildren(
        h("div", { class: "bar" }, h("span", { class: "grow" }, "Approval"),
          select([["", `Default: ${opts.fallback(c)}`], ...RULES], g.approval ?? "", (v) => {
            const next = { ...g };
            if (v) next.approval = v as ApprovalRule; else delete next.approval;
            return commit(c.id, next);
          }, `Approval for ${c.name}`)),
        limitsEditor(c, g.limits ?? {}, base.limits ?? {}, list, (limits) => commit(c.id, { ...g, limits })),
        names.length ? h("div", { class: "tools" }, names.map((name) => {
          const t = byName.get(name);
          return h("div", { class: "row" }, two(h("span", { class: "bar" }, h("code", null, name), t ? pill(t.class, CLASS_TONE[t.class]) : pill("missing")), t?.description.slice(0, 110)),
            select([["", base.tools?.[name] ? `Profile (${base.tools[name]})` : "Default"], ["allow", "Always allow"], ["approve", "Allow with approval"], ["deny", "Deny"]], g.tools?.[name] ?? "", (v) => {
              const ts = { ...g.tools };
              if (v) ts[name] = v as ToolRule; else delete ts[name];
              return commit(c.id, { ...g, tools: ts });
            }, `Rule for ${name}`));
        })) : h("p", { class: "muted" }, "No tools loaded for this connector."));
    };
    const control = inherit
      ? select([["", `Profile (${base.access ?? "none"})`], ...ACCESS], g.access ?? "", setAccess, `Access to ${c.name}`)
      : seg(ACCESS, g.access ?? "none", setAccess, `Access to ${c.name}`);
    control.addEventListener("click", (e) => { if (e.target instanceof HTMLButtonElement) e.preventDefault(); e.stopPropagation(); });
    const det = h("details", { open: opened.has(key) },
      h("summary", { class: "row" }, h("span", { class: "chev", "aria-hidden": "true" }, "›"),
        two(c.name, [n ? `${n} tool rule${n > 1 ? "s" : ""}` : "", limited.length ? `Limited by ${limited.join(", ")}` : "", g.approval ? ruleName(g.approval) : "", c.disabled ? "Off" : ""].filter(Boolean).join(" · ") || `${c.tools ?? 0} tools`),
        control),
      body) as HTMLDetailsElement;
    det.addEventListener("toggle", () => {
      if (det.open) { opened.add(key); void busy(null, fill); } else opened.delete(key);
    });
    return det;
  }));
}

function limitsEditor(c: Conn, limits: ArgLimits, base: ArgLimits, list: ToolView[], commit: (l: ArgLimits) => Promise<unknown>) {
  const edit = (name = "") => {
    const counts = new Map<string, number>();
    for (const t of list) for (const a of t.args) counts.set(a, (counts.get(a) ?? 0) + 1);
    const arg = h("input", { value: name, required: true, maxLength: 128, list: "arg-names", placeholder: "repo", spellcheck: false, readOnly: !!name }) as HTMLInputElement;
    const values = h("textarea", { value: (limits[name] ?? base[name] ?? []).join("\n"), required: true, rows: 4, placeholder: "my-org/*\nother/project", spellcheck: false }) as HTMLTextAreaElement;
    const cover = h("p", { class: "muted small" });
    const show = () => {
      const k = arg.value.trim();
      const n = counts.get(k.split(".")[0]!) ?? 0;
      cover.textContent = !k || !list.length ? "" : n === list.length ? `All ${n} tools take this argument.`
        : `${n} of ${list.length} tools take this argument. The other ${list.length - n} will be hidden and blocked.`;
    };
    arg.addEventListener("input", show);
    show();
    dialog(name ? `Limit ${name}` : `Limit ${c.name}`, [
      field("Argument", arg, c.builtin ? "The argument that names the resource. Related arguments, like cc and bcc for to, are covered too."
        : "The argument that names the resource. Use a dot for nested ones, like filter.team. Other arguments that reach the same data aren't covered."),
      h("datalist", { id: "arg-names" }, [...counts].sort((x, y) => y[1] - x[1]).map(([a, n]) => h("option", { value: a }, `${n} tools`))),
      cover,
      field("Allowed values", values, "One per line. * matches any text and ? one character. Matching is case-sensitive."),
    ], { onsubmit: () => commit({ ...limits, [arg.value.trim()]: values.value.split("\n").map((v) => v.trim()).filter(Boolean) }) });
  };
  const names = [...new Set([...Object.keys(base), ...Object.keys(limits)])];
  return h("div", { class: "stack limits" },
    h("div", { class: "bar" }, two("Resource limits", "Every call must pass an allowed value for each argument listed here."), button("Add limit", () => edit())),
    names.length ? h("div", { class: "card" }, names.map((n) => {
      const mine = Object.hasOwn(limits, n);
      return h("div", { class: "row" }, two([h("code", null, n), mine ? null : " ", mine ? null : pill("From profile")], h("span", { class: "mono" }, (mine ? limits : base)[n]!.join(", "))),
        button(mine ? "Edit" : "Override", () => edit(n)),
        mine ? button("Remove", () => { const next = { ...limits }; delete next[n]; return commit(next); }, "danger") : null);
    })) : null);
}

// ---- profiles ----
function newProfile() {
  const name = h("input", { required: true, maxLength: 40 }) as HTMLInputElement;
  dialog("New profile", [field("Name", name, "New profiles start with no access.")], {
    submit: "Create",
    onsubmit: async () => { profileId = (await api<Profile>("POST", "profiles", { name: name.value })).id; await load(); },
  });
}

function profiles() {
  const p = state.profiles.find((x) => x.id === profileId) ?? state.profiles[0];
  const head = header("Profiles", "Each agent on a machine gets one profile. Anything not granted is denied.", button("New profile", newProfile, "primary"));
  if (!p) return [...head, empty("No profiles yet.")];
  profileId = p.id;
  const path = `profiles/${enc(p.id)}`;
  const patch = (change: object) => save("PATCH", path, { ...change, rev: p.rev });
  const users = state.machines.flatMap((m) => m.agents.filter((a) => a.enabled && a.profile === p.id).map((a) => `${agentName(a.agent)} on ${m.name}`)).concat(state.clients.filter((x) => x.profile === p.id).map((x) => x.name));
  return [
    ...head,
    h("div", { class: "tabs" }, state.profiles.map((x) => { const b = button(x.name, () => { profileId = x.id; render(); }); b.setAttribute("aria-pressed", String(x.id === p.id)); return b; })),
    h("div", { class: "card" },
      h("div", { class: "row" }, two("How agents see tools", p.mode === "direct" ? "Every allowed tool is listed as connector__tool." : "Four tools to search and call. Keeps context small."),
        seg([["discovery", "Search"], ["direct", "List all"]], p.mode, (mode) => patch({ mode }), "Tool mode")),
      h("div", { class: "row" }, two("Approval", "Gated calls wait for you on the Approvals page."),
        select(RULES, p.approval, (approval) => patch({ approval }), "Approval rule")),
      h("div", { class: "row" }, two("Used by", users.join(", ") || "No agents yet"),
        button("Rename", () => {
          const name = h("input", { value: p.name, required: true, maxLength: 40 }) as HTMLInputElement;
          dialog("Rename profile", [field("Name", name)], { onsubmit: () => patch({ name: name.value }) });
        }),
        button("Delete", () => confirmDo(`Delete ${p.name}?`, "Agents using it lose the access it grants, and their individual overrides are removed too.", "Delete", () => save("DELETE", path)), "danger"))),
    h("h2", null, "Access"),
    grantsEditor(p.grants, (grants) => patch({ grants }), { key: p.id, fallback: (c) => ruleName(c.approval ?? p.approval) }),
  ];
}

// ---- machines ----
const profileOptions = (): [string, string][] => [["", "No profile"], ...state.profiles.map((p): [string, string] => [p.id, p.name])];

function editOverrides(title: string, key: string, path: string, a: AgentView) {
  const p = state.profiles.find((x) => x.id === a.profile);
  let draft = a.overrides;
  const box = h("div");
  const draw = () => box.replaceChildren(grantsEditor(draft, (g) => { draft = g; draw(); }, {
    key, base: p?.grants ?? {},
    fallback: (c) => ruleName(p?.grants[c.id]?.approval ?? c.approval ?? p?.approval ?? "destructive"),
  }));
  draw();
  dialog(title, [h("p", { class: "muted" }, `Overrides for this ${a.agent === "oauth" ? "app" : "agent"} only. Everything else follows ${p?.name ?? "the default: no access"}.${p ? " Overrides are removed if it leaves the profile." : ""}`), box],
    { wide: true, onsubmit: () => save("PATCH", path, { rev: a.rev, overrides: draft }, "Saved.") });
}

function accessControls(a: AgentView, label: string, title: string, path: string) {
  const n = Object.keys(a.overrides).length;
  return [
    select(profileOptions(), a.profile ?? "", (v) => {
      const change = () => save("PATCH", path, { rev: a.rev, profile: v || null }, "Profile updated.");
      if (!n || !a.profile) return change();
      render();
      confirmDo(`Change the profile of ${label}?`, "Its overrides belong to the current profile and will be removed.", "Change and remove overrides", change);
    }, `Profile for ${label}`),
    button(n ? `Overrides (${n})` : "Overrides", () => editOverrides(title, path, path, a)),
  ];
}

const requestPath = (r: RequestView) => `machines/${enc(r.machineId)}/agents/${r.agent}`;
const profileLabel = (id: string | null) => state.profiles.find((p) => p.id === id)?.name ?? "No profile";

function requestCard(r: RequestView) {
  const prof = select(profileOptions(), r.previousProfile ?? state.profiles[0]?.id ?? "", () => {}, `Profile for ${agentName(r.agent)}`);
  const what = r.previous === "revoked" ? "asks to restore access" : r.previous === "active" ? "asks for a new token" : "asks for access";
  return h("article", { class: "panel stack" },
    h("div", { class: "bar" }, tile(agentName(r.agent)), two([h("strong", null, agentName(r.agent)), ` on ${r.machine} ${what}`], `Requested ${ago(r.createdAt)} · ${ago(r.expiresAt)}`),
      pill(r.previous === "revoked" ? "Was revoked" : r.previous === "active" ? "Replaces token" : "New agent", r.previous ? "warn" : "")),
    r.previous === "active" ? h("p", { class: "notice" }, "This agent already has access. Approving replaces its current token and clears its overrides.") : null,
    h("p", { class: "muted small" }, "Approve only if you asked for this from that machine."),
    field("Profile", prof),
    h("div", { class: "bar" },
      button("Deny", () => save("POST", `${requestPath(r)}/deny`, { request: r.id }, "Denied."), "big danger"),
      button("Approve", () => save("POST", `${requestPath(r)}/approve`, { request: r.id, profile: prof.value || null }, "Approved. The machine collects access next."), "big primary")));
}

function appHelp() {
  const all = clientHelp(state.origin);
  const tabs = h("div", { class: "tabs", role: "group", "aria-label": "App" });
  const body = h("div", { class: "stack" });
  const draw = () => {
    tabs.replaceChildren(...all.map((x) => { const b = button(x.name, () => { clientTab = x.id; draw(); }); b.setAttribute("aria-pressed", String(x.id === clientTab)); return b; }));
    const x = all.find((y) => y.id === clientTab) ?? all[0]!;
    body.replaceChildren(h("p", null, x.steps), ...(x.code ? [copyable(x.code)] : []),
      ...(x.link ? [h("div", null, h("a", { class: "button", href: x.link.href }, x.link.label))] : []),
      ...(x.id === "nikothine" ? [h("p", { class: "small" }, h("a", { href: "https://nicolas-webdev.github.io/nikothine/docs/getting-started", target: "_blank", rel: "noreferrer" }, "Install nikothine"))] : []));
  };
  draw();
  return h("section", { class: "panel stack connect", "aria-label": "Connect your tools" },
    h("div", null, h("h3", null, "Connect your tools"), h("p", { class: "muted" }, "Add this URL to any app that supports MCP. You'll come back here to approve it.")),
    copyable(mcpUrl()), tabs, body);
}

function machines() {
  return [
    ...header("Machines", "Computers and apps connected to this gateway.", link("/pair", { class: "button" }, "Pair a machine")),
    state.machines.length ? null : empty(h("p", null, "No machines yet. Run this on the computer you want to connect:"), copyable(`nikothine gateway connect ${state.origin}`)),
    ...state.machines.map((m) => {
      const reqs = state.requests.filter((r) => r.machineId === m.id);
      const extra = reqs.filter((r) => !m.agents.some((a) => a.agent === r.agent && a.enabled));
      const shown = m.agents.filter((a) => a.enabled || !extra.some((r) => r.agent === a.agent));
      return h("section", null,
        h("div", { class: "head" }, h("div", { class: "grow" }, h("h2", null, m.name), h("p", { class: "muted small" }, `${m.platform === "macos" ? "macOS" : "Linux"} · paired ${ago(m.createdAt)}`)),
          button("Revoke machine", () => confirmDo(`Revoke ${m.name}?`, "Every agent on this machine loses access immediately.", "Revoke", () => save("POST", `machines/${enc(m.id)}/revoke`, undefined, "Machine revoked.")), "danger")),
        h("div", { class: "card" }, shown.length || extra.length ? [
          ...shown.map((a) => {
            const path = `machines/${enc(m.id)}/agents/${a.agent}`;
            return a.enabled
              ? h("div", { class: "row" }, two(agentName(a.agent), reqs.some((r) => r.agent === a.agent) ? "A new token was requested" : null),
                  accessControls(a, agentName(a.agent), `${agentName(a.agent)} on ${m.name}`, path),
                  button("Revoke", () => confirmDo(`Revoke ${agentName(a.agent)}?`, `Only ${agentName(a.agent)} on ${m.name} loses access. You can approve it again if the machine asks.`, "Revoke", () => save("POST", `${path}/revoke`, undefined, "Agent revoked.")), "danger"))
              : h("div", { class: "row" }, two(h("span", { class: "muted" }, agentName(a.agent)), "Request access from the machine to restore it."), pill("Revoked"));
          }),
          ...extra.map((r) => r.status === "pending"
            ? h("div", { class: "row" }, two(agentName(r.agent), "Waiting for your approval"), link("/approvals", { class: "button" }, "Review"))
            : h("div", { class: "row" }, two(agentName(r.agent), `${profileLabel(r.profile)} · waiting for the machine to collect access`),
                button("Cancel", () => save("POST", `${requestPath(r)}/deny`, { request: r.id }, "Cancelled.")))),
        ] : h("div", { class: "row muted" }, "No agents were allowed.")));
    }),
    h("h2", null, "Connected apps"),
    state.clients.length ? h("div", { class: "card" }, state.clients.map((x) => {
      const path = `clients/${enc(x.id)}`;
      return h("div", { class: "row" }, tile(x.name), two(h("span", { class: "bar" }, h("strong", null, x.name), pill("OAuth")), `${x.verified ?? x.redirect} · connected ${ago(x.createdAt)}`),
        accessControls(x, x.name, x.name, path),
        button("Revoke", () => confirmDo(`Revoke ${x.name}?`, "This app loses access immediately and has to be approved again.", "Revoke", () => save("POST", `${path}/revoke`, undefined, "App revoked.")), "danger"));
    })) : null,
    h("div", { class: state.clients.length ? "gap" : "" }, appHelp()),
  ];
}

// ---- OAuth consent ----
interface ConsentView { name: string; verified: string | null; redirect: string; local: boolean; resource: string; shown: string }
let consentView: ConsentView | Error | null = null;

function summary(id: string) {
  const p = state.profiles.find((x) => x.id === id);
  if (!p) return "No access until you assign a profile.";
  const rows = state.connectors.filter((c) => grants(p.grants[c.id])).map((c) => {
    const g = p.grants[c.id]!;
    return `${c.name} (${g.access && g.access !== "none" ? g.access : "some tools"}${g.limits ? ", limited" : ""})`;
  });
  return rows.length ? `${rows.join(", ")}. ${ruleName(p.approval)}.` : "This profile grants no access yet.";
}

function consent() {
  const frame = (...kids: any[]) => app.replaceChildren(h("div", { class: "login" }, h("div", { class: "panel stack consent" }, brand(), ...kids)));
  const v = consentView;
  if (!v) return frame(h("p", { class: "muted" }, "Checking the request…"));
  if (v instanceof Error) return frame(h("h1", null, "Can't connect this app"), h("p", { class: "error", role: "alert" }, v.message), h("a", { href: "/", class: "button" }, "Open dashboard"));
  document.title = `Connect ${v.name} · nikothine gateway`;
  const name = h("input", { value: v.name, maxLength: 60, required: true }) as HTMLInputElement;
  const first = defaultProfile();
  const about = h("p", { class: "muted small" }, summary(first));
  const prof = select(profileOptions(), first, (id) => { about.textContent = summary(id); }, "Profile");
  const query = location.search.slice(1);
  const answer = async (verb: string) => {
    const r = await api("POST", `oauth/${verb}`, { query, shown: v.shown, ...(verb === "approve" ? { profile: prof.value || null, name: name.value } : {}) });
    frame(h("p", null, verb === "approve" ? `Approved. Returning to ${v.redirect}…` : `Denied. Returning to ${v.redirect}…`), h("a", { href: r.redirect, class: "button" }, "Continue"));
    location.replace(r.redirect);
  };
  frame(
    h("div", { class: "bar" }, tile(v.name), h("h1", { class: "grow wrap" }, `Connect ${v.name}?`)),
    h("div", { class: "card" },
      h("div", { class: "row" }, two("Returns to", h("strong", { class: "mono ink" }, v.redirect))),
      h("div", { class: "row" }, two("Identity", v.verified ? `Published by ${v.verified}` : "The app chose this name itself. It isn't verified."))),
    h("p", { class: "notice" }, v.local ? "Access goes to an app on this device. Continue only if you just started connecting it." : "Continue only if you just started connecting this app and recognize the address above."),
    field("Profile", prof), about,
    field("Name in the dashboard", name),
    h("div", { class: "bar" }, button("Deny", () => answer("deny"), "big danger"), button("Allow", () => answer("approve"), "big primary")));
}

// ---- pairing ----
function pair() {
  const code = new URLSearchParams(location.search).get("code")?.toUpperCase();
  const shown = code ? state.pairings.filter((p) => p.code === code) : state.pairings;
  return [
    ...header("Pairing", "Approve a machine only if you started pairing it yourself."),
    shown.length ? h("div", { class: "stack" }, shown.map(pairCard))
      : empty(h("p", null, code ? `No pending pairing for ${code}. It may have expired or already been decided.` : "No machines are waiting."),
          h("p", null, "In nikothine, open Agents → Shared connectors and enter this address, or run:"),
          copyable(`nikothine gateway connect ${state.origin}`),
          h("p", { class: "small" }, "Don't have nikothine yet? ", h("a", { href: "https://nicolas-webdev.github.io/nikothine/docs/getting-started", target: "_blank", rel: "noreferrer" }, "Install it")),
          code ? h("div", null, link("/pair", { class: "button" }, "Show all pairings")) : null),
    shown.length ? null : h("div", { class: "gap" }, appHelp()),
  ];
}

function pairCard(p: PairView) {
  const name = h("input", { value: p.machine, maxLength: 64, required: true }) as HTMLInputElement;
  const rows = state.agents.map((a) => ({
    a,
    on: h("input", { type: "checkbox", "aria-label": `Allow ${agentName(a)}` }) as HTMLInputElement,
    prof: select(profileOptions(), defaultProfile(), () => {}, `Profile for ${agentName(a)}`),
  }));
  for (const r of rows) {
    r.prof.disabled = true;
    r.on.addEventListener("change", () => (r.prof.disabled = !r.on.checked));
  }
  const done = () => { history.replaceState(null, "", "/pair"); return load(); };
  return h("div", { class: "panel stack" },
    h("div", null, h("div", { class: "code" }, p.code), h("p", { class: "muted" }, `Check that this code matches the one on your ${p.platform === "macos" ? "Mac" : "Linux machine"}. Requested ${ago(p.createdAt)}, ${ago(p.expiresAt)}.`)),
    field("Machine name", name),
    h("div", { class: "bar" }, h("h3", { class: "grow" }, "Agents to allow"),
      button("Select all", () => rows.forEach((r) => { r.on.checked = true; r.prof.disabled = false; }), "quiet")),
    h("div", { class: "card" }, rows.map((r) => h("div", { class: "row" }, h("label", { class: "bar grow" }, r.on, agentName(r.a)), r.prof))),
    h("div", { class: "bar" },
      button("Deny", async () => { await api("POST", `pairings/${enc(p.id)}/deny`); toast("Pairing denied."); await done(); }, "big danger"),
      button("Approve", async () => {
        const agents = Object.fromEntries(rows.filter((r) => r.on.checked).map((r) => [r.a, r.prof.value || null]));
        if (!Object.keys(agents).length) throw new Error("Choose at least one agent.");
        await api("POST", `pairings/${enc(p.id)}/approve`, { agents, machine: name.value });
        toast("Approved. Return to your machine.");
        await done();
      }, "big primary")));
}

// ---- approvals ----
function approvals() {
  const waiting = pending();
  const rest = state.approvals.filter((a) => a.status !== "pending");
  const decide = (a: ApprovalView, v: string) => save("POST", `approvals/${enc(a.id)}/${v}`, undefined, v === "approve" ? "Approved. The agent can retry now." : "Denied.");
  const label: Record<string, [string, string]> = { approved: ["Approved, waiting for retry", "good"], used: ["Used", ""], denied: ["Denied", "bad"] };
  return [
    ...header("Approvals", "An approval covers one call with exactly these arguments and expires after 10 minutes."),
    asking().length ? h("div", { class: "stack below" }, asking().map(requestCard)) : null,
    waiting.length ? h("div", { class: "stack" }, waiting.map((a) => h("article", { class: "panel stack" },
      h("div", { class: "bar" }, tile(a.connectorName), two([h("strong", null, a.connectorName), " ", h("code", null, a.tool)], `${who(a)} · ${ago(a.expiresAt)}`), pill(a.toolClass, CLASS_TONE[a.toolClass])),
      a.args === null ? h("p", { class: "notice" }, "The arguments can't be shown.") : h("pre", null, JSON.stringify(a.args, null, 2)),
      h("div", { class: "bar" }, button("Deny", () => decide(a, "deny"), "big danger"), button("Approve once", () => decide(a, "approve"), "big primary")))))
      : asking().length ? null : empty(h("p", null, "Nothing is waiting for approval."), h("p", { class: "small" }, "When an agent tries something that needs your OK, such as deleting data, it shows up here.")),
    ...(rest.length ? [h("h2", null, "Recent"), h("div", { class: "card" }, rest.map((a) => h("div", { class: "row" }, two([`${a.connectorName} `, h("code", null, a.tool)], who(a)), pill(...(label[a.status] ?? [a.status, ""])))))] : []),
  ];
}

// ---- activity ----
const OUTCOMES: Record<string, [string, string]> = { ok: ["OK", "good"], tool_error: ["Tool error", "warn"], error: ["Failed", "bad"], denied: ["Blocked", "bad"], approval_required: ["Asked approval", "warn"], approval_denied: ["Approval denied", "bad"] };

function activityPage() {
  const items = activity.filter((e) => !filter || e.outcome === filter);
  return [
    ...header("Activity", "The latest 500 tool calls. Arguments and results are never recorded.",
      select([["", "All outcomes"], ...Object.entries(OUTCOMES).map(([k, [l]]): [string, string] => [k, l])], filter, (v) => { filter = v; render(); }, "Filter by outcome"),
      button("Refresh", load),
      activity.length ? button("Clear", () => confirmDo("Clear activity?", "The recorded history is deleted.", "Clear", () => save("DELETE", "activity"))) : h("span")),
    items.length ? h("div", { class: "card" }, items.map((e) => h("div", { class: "row" },
      h("span", { class: "when muted small", title: new Date(e.time).toLocaleString() }, ago(e.time)),
      two([`${state.connectors.find((c) => c.id === e.connector)?.name ?? e.connector} `, h("code", null, e.tool)], `${who(e)} · ${e.durationMs} ms`),
      pill(...(OUTCOMES[e.outcome] ?? [e.outcome, ""])))))
      : empty(filter ? "No calls with that outcome." : "No activity yet. Tool calls from your agents will appear here."),
  ];
}

// ---- boot ----
async function start() {
  if (page() === "signin") history.replaceState(null, "", "/");
  if (page() === "oauth/authorize") {
    consentView = null;
    consent();
    try {
      consentView = await api<ConsentView>("POST", "oauth/describe", { query: location.search.slice(1) });
    } catch (e) {
      if (!csrf) return;
      consentView = e as Error;
    }
    return load();
  }
  if (callback !== null) {
    const query = callback;
    callback = null;
    app.replaceChildren(h("div", { class: "login" }, h("div", { class: "panel stack signin" }, brand(), h("p", { class: "muted", role: "status" }, "Finishing sign-in…"))));
    try {
      return await landed(await api<Conn>("POST", "callback", { query }));
    } catch (e) {
      if (!csrf) return;
      arrived = { error: (e as Error).message };
    }
  }
  const q = new URLSearchParams(location.search);
  const connected = q.get("connected");
  if (connected) {
    history.replaceState(null, "", "/connectors");
    try {
      return await landed(await api<Conn>("POST", `connectors/${enc(connected)}/refresh`, q.get("signin") ? { signin: q.get("signin") } : {}));
    } catch (e) {
      if (!csrf) return;
      toast((e as Error).message);
    }
  }
  await load();
}

// Each refresh costs storage reads, so polling stops after a few idle minutes.
let idle = 0;
const wake = () => {
  const quiet = page() === "connectors" || page() === "machines" || (page() === "approvals" && !asking().length) || (page() === "pair" && !state?.pairings.length);
  if (idle > 12 && csrf && quiet && !document.hidden && !document.querySelector("dialog[open]")) void load().catch(() => {});
  idle = 0;
};
addEventListener("focus", wake);
// Coming back from a provider's page with the Back button.
addEventListener("pageshow", (e) => { if (e.persisted && csrf) { document.querySelectorAll("dialog").forEach((d) => d.remove()); void load().catch(() => {}); } });
addEventListener("pointerdown", () => (idle = 0));
setInterval(() => {
  if (!csrf || document.hidden || document.querySelector("dialog[open]") || ++idle > 12) return;
  if ((page() === "approvals" && !asking().length) || (page() === "pair" && !state.pairings.length)) void load().catch(() => {});
}, 15_000);

async function boot() {
  if (ticket) {
    const t = ticket;
    ticket = null;
    app.replaceChildren(h("div", { class: "login" }, h("div", { class: "panel stack signin" }, brand(), h("p", { class: "muted", role: "status" }, "Signing you in…"))));
    let r: { csrf: string; next: string; setup: boolean } | null = null;
    let problem = "";
    try {
      r = await api("POST", "signin", { ticket: t });
    } catch (e) {
      problem = (e as Error).message;
    }
    if (r) {
      csrf = r.csrf;
      history.replaceState(null, "", safeNext(r.next) ?? "/");
      if (r.setup && localStorage.getItem("nudge") !== "dismissed") sessionStorage.setItem("nudge", "1");
      return start();
    }
    // An old link opened in a browser that is still signed in just continues.
    const s = await fetch("/api/admin/session").then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (!s) return login(problem);
    csrf = s.csrf;
    return start();
  }
  try {
    csrf = (await api("GET", "session")).csrf;
  } catch (e) {
    if (app.querySelector(".signin input")) return;
    throw e;
  }
  await start();
}
const run = () => boot().catch((e) => {
  if (!app.querySelector(".shell, .signin input, .consent")) app.replaceChildren(h("div", { class: "login" }, h("p", { class: "error" }, e.message)));
});
// A link pasted into a tab that already shows this page only changes the fragment.
addEventListener("hashchange", () => {
  ticket = takeTicket(location, history);
  if (ticket) void run();
});
void run();
