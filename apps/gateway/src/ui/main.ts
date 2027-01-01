import type { CatalogEntry } from "../catalog";
import type { Access, Activity, ArgLimits, ApprovalRule, Grant, Grants, Profile, Status, ToolClass, ToolRule } from "../model";
import { m, rich } from "../i18n";
import { notice } from "../i18n/notice";
import { safeNext, takeCallback, takeTicket } from "../paths";
import { accountPage, brand, nudge, setAccount, signInPage, type AccountView, type Ctx } from "./account";
import { clientHelp, connectCommands, howItConnects, ordered } from "./commands";
import { applyLanguage, languagePicker } from "./language";
import { ApiError, StaleError, ago, busy, button, choice, confirmDo, dialog, field, h, pill, seg, select, tile, toast, two, dateLocale } from "./dom";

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

// Before anything renders, so no text is built in the wrong language.
applyLanguage();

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

const AGENT_NAMES: Record<string, string> = { claude: "Claude", codex: "Codex", grok: "Grok Build", opencode: "OpenCode", agy: "Antigravity", fx: "fx", oauth: m.common.oauthApp };
const who = (a: { agent: string; machine: string }) => (a.agent === "oauth" ? `${a.machine} (OAuth)` : m.profiles.agentOn(agentName(a.agent), a.machine));
const agentName = (a: string) => AGENT_NAMES[a] ?? a;
const STATUS_TONE: Record<Status, string> = { connected: "good", needs_auth: "warn", error: "bad", disabled: "" };
const statusPill = (s: Status) => pill(m.status[s], STATUS_TONE[s]);
const RULES = (["none", "destructive", "writes", "all"] as const).map((r): [ApprovalRule, string] => [r, m.rules[r]]);
const ruleName = (r: string) => RULES.find((x) => x[0] === r)?.[1] ?? r;
const ACCESS = (["none", "read", "write"] as const).map((a): [Access, string] => [a, m.access[a]]);
/** Catalog notes arrive in English from the server. Anything without a translation shows as sent. */
const catalogText = (s: string) => m.catalog[s] ?? s;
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
  const data = await res.json().catch(() => ({ message: m.common.requestFailedStatus(res.status) }));
  if (res.status === 401 && !SIGN_IN.has(path)) {
    csrf = "";
    document.querySelectorAll("dialog").forEach((d) => d.remove());
    login();
  }
  if (res.status === 409 && data.error === "stale") {
    toolCache.clear();
    await load().catch(() => {});
    throw new StaleError(notice(data.message));
  }
  if (!res.ok) throw new ApiError(data.message ? notice(data.message) : m.common.requestFailed, data.error ?? "");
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
  const note = callback !== null ? m.login.callbackEnded : page() === "oauth/authorize" ? m.login.reviewApp : page() === "pair" ? m.login.reviewMachine : undefined;
  callback = null;
  app.replaceChildren(signInPage(ctx, async (c) => { csrf = c; await start(); }, { note, error }));
}

const NAV = (["connectors", "profiles", "machines", "pair", "approvals", "activity", "account"] as const).map((id): [string, string] => [id, m.nav[id]]);
const pending = () => state.approvals.filter((a) => a.status === "pending");

const asking = () => state.requests.filter((r) => r.status === "pending");

function render() {
  if (page() === "oauth/authorize") return consent();
  const counts: Record<string, number> = { pair: state.pairings.length, approvals: pending().length + asking().length };
  document.title = `${counts.approvals ? `(${counts.approvals}) ` : ""}${m.title}`;
  const views: Record<string, () => (Node | null)[]> = { connectors, profiles, machines, pair, approvals, activity: activityPage, account: () => [...header(m.account.title, m.account.lede), ...accountPage(ctx)] };
  const view = views[page()] ?? connectors;
  const y = scrollY;
  app.replaceChildren(h("div", { class: "shell" },
    h("nav", { "aria-label": m.nav.label },
      brand(),
      h("div", { class: "links" }, NAV.map(([id, label]) => link(`/${id}`, { "aria-current": page() === id ? "page" : null }, label, counts[id] ? h("span", { class: "count" }, counts[id]) : null))),
      h("div", { class: "foot" }, languagePicker(), button(m.common.theme, toggleTheme, "quiet"), button(m.common.signOut, signOut, "quiet"))),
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
  return h("div", { class: "copy" }, h("pre", null, text), button(m.common.copy, async () => { await navigator.clipboard.writeText(text); toast(m.common.copied); }));
}
const mcpUrl = () => `${state.origin}/mcp`;
const grants = (g: Grant | undefined) => !!g && ((g.access ?? "none") !== "none" || Object.values(g.tools ?? {}).some((r) => r !== "deny"));
const granted = (id: string) => state.profiles.filter((p) => grants(p.grants[id]));
const accessName = (a?: Access) => (a === "write" ? m.accessName.write : a === "read" ? m.accessName.read : m.accessName.some);
const input = (props: Record<string, any>) => h("input", props) as HTMLInputElement;

/** The profile new connections go to: the last one chosen here, else the first in use. */
function defaultProfile() {
  const last = localStorage.getItem("default-profile");
  return (state.profiles.find((p) => p.id === last) ?? state.profiles.find((p) => Object.values(p.grants).some(grants)) ?? state.profiles[0])?.id ?? "";
}

function serviceGrid(before?: () => void, limit = 0) {
  const grid = h("div", { class: "grid services" });
  const more = h("div", { class: "bar" });
  const q = input({ type: "search", placeholder: m.services.search, "aria-label": m.services.search, value: before ? "" : search });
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
      b.append(tile(e.name), h("span", { class: "grow" }, h("span", { class: "svc" }, e.name), h("span", { class: `small ${have ? "ok" : "muted"}` }, have ? `✓ ${m.status[have.status]}` : howItConnects(e))));
      return b;
    }));
    if (!cut.length) grid.replaceChildren(h("p", { class: "muted" }, m.services.none));
    more.replaceChildren(...[
      cut.length < list.length ? button(m.services.showAll(list.length), () => { showAll = true; fill(); }) : null,
      button(m.services.custom, open(customConnect), "quiet"),
    ].filter((x): x is HTMLButtonElement => !!x));
  };
  q.addEventListener("input", fill);
  q.addEventListener("keydown", (e) => !e.isComposing && e.keyCode !== 229 && e.key === "Enter" && e.preventDefault());
  fill();
  return h("div", { class: "stack" }, q, grid, more);
}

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
      box.replaceChildren(h("p", { class: "muted" }, m.picker.noProfiles), choice(m.picker.withoutAccess, m.picker.withoutAccessHint, pick("none")));
      return;
    }
    const users = state.machines.flatMap((m) => m.agents.filter((a) => a.enabled && a.profile === p.id)).length + state.clients.filter((x) => x.profile === p.id).length;
    box.replaceChildren(
      h("div", null, h("h3", null, m.picker.question), h("p", { class: "muted small" }, opts.note ?? m.picker.note)),
      h("div", { class: "choices" },
        choice(m.picker.readOnly, m.picker.readOnlyHint, pick("read")),
        choice(m.picker.readWrite, m.picker.readWriteHint(m.ruleHints[p.approval]), pick("write"))),
      h("div", { class: "bar small" }, h("span", { class: "muted" }, m.common.profile),
        select(state.profiles.map((x): [string, string] => [x.id, x.name]), profile, (v) => { profile = v; draw(); }, m.common.profile),
        h("span", { class: "muted grow" }, users ? m.picker.usedBy(users) : m.picker.unused)),
      opts.skip === false ? "" : h("div", null, choice(m.picker.later, m.picker.laterHint, pick("none"), "minor")));
  };
  draw();
  return box;
}

function clientFields(entry: CatalogEntry | null, prev?: { clientId?: string; hasSecret?: boolean }) {
  const id = input({ value: prev?.clientId ?? "", required: true, autocomplete: "off", spellcheck: false, name: "client-id" });
  const secret = input({ type: "password", autocomplete: "off", name: "client-secret", required: !!entry?.builtin && !prev?.hasSecret, placeholder: prev?.hasSecret ? m.oauth.keepSecret : "" });
  const info = entry?.oauth;
  const els = [
    h("p", { class: "muted small" }, info?.note ? catalogText(info.note) : m.oauth.register,
      info?.setup ? [" ", h("a", { href: info.setup, target: "_blank", rel: "noreferrer" }, m.oauth.openSetup)] : null),
    h("div", { class: "stack tight" }, h("span", { class: "small" }, m.oauth.redirectUrl), copyable(state.callback)),
    field(m.oauth.clientId, id),
    field(entry?.builtin ? m.oauth.clientSecret : m.oauth.clientSecretOptional, secret, m.keys.stored),
  ];
  return { els, value: () => ({ clientId: id.value.trim(), clientSecret: secret.value.trim() }) };
}

const external = (href: string, text: string) => h("a", { href, target: "_blank", rel: "noreferrer" }, text);
const keyHint = (e: CatalogEntry | null) =>
  e?.id === "github-api" || e?.id === "github" ? h("span", null, rich(m.keys.github, { link: external("https://github.com/settings/personal-access-tokens", m.keys.githubLink) }))
  : e?.id === "slack-api" ? h("span", null, rich(m.keys.slack, { link: external("https://api.slack.com/apps", m.keys.slackLink) }))
  : m.keys.stored;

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
    lede.textContent = kind === "oauth" ? (manual ? m.connect.needsOwnApp(title) : m.connect.comeBack(title))
      : kind === "bearer" ? (note ? notice(note) : m.connect.pasteKey(title)) : m.connect.noSignIn(title);
    lede.hidden = kind === "oauth" && manual;
    creds.replaceChildren(...(kind === "bearer" ? [field(m.keys.apiKey, token, keyHint(entry))] : kind === "oauth" && manual ? client.els : []));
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
        lede.textContent = m.connect.opening(title);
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
  const d = dialog(m.connect.title(title), [
    lede, creds, accessPicker(go),
    others ? h("div", null, button(m.connect.otherWays, () => { d.close(); connectorForm(entry, undefined, custom); }, "quiet")) : null,
  ], { cancel: m.common.cancel });
}

function customConnect() {
  const url = input({ type: "url", placeholder: "https://mcp.example.com/mcp", required: true, name: "url" });
  const name = input({ maxLength: 60, placeholder: m.common.optional });
  dialog(m.services.custom, [
    field(m.connect.serverUrl, url, m.connect.serverUrlHint),
    field(m.common.name, name),
    h("div", null, button(m.connect.byHand, () => { (url.closest("dialog") as HTMLDialogElement).close(); connectorForm(null, undefined, { url: url.value, name: name.value, kind: "oauth" }); }, "quiet")),
  ], {
    submit: m.common.continue,
    onsubmit: async () => {
      const r = await api<{ kind: string; manual?: boolean; note?: string }>("POST", "detect", { url: url.value });
      const host = new URL(url.value).hostname.replace(/^(mcp|api|www)\./, "");
      quickConnect(null, { url: url.value, name: name.value.trim() || host, ...r });
    },
  });
}

function chooseAccess(c: Conn) {
  const d = dialog(m.connectors.accessTo(c.name), [accessPicker(async (access, profile) => {
    await api("PUT", `connectors/${enc(c.id)}/access`, { access, profile });
    d.close();
    await landed(c);
  }, { skip: false })], { cancel: m.common.cancel });
}

async function landed(c: Conn) {
  search = "";
  arrived = c.status === "connected" ? { id: c.id } : { id: c.id, error: c.error ? notice(c.error) : m.connectors.notConnected(c.name) };
  if (page() !== "connectors") history.pushState(null, "", "/");
  await load();
  scrollTo(0, 0);
}

function arrival() {
  if (!arrived) return null;
  const c = state.connectors.find((x) => x.id === arrived!.id);
  const dismiss = button(m.common.dismiss, () => { arrived = null; render(); }, "quiet");
  if (arrived.error) return h("div", { class: "notice bar below", role: "alert" }, h("span", { class: "grow" }, arrived.error), dismiss);
  if (!c) return null;
  const ps = granted(c.id);
  const blind = ps.some((p) => p.grants[c.id]?.access === "read") && !c.readTools;
  const access = ps.length ? m.connectors.granted(ps.map((p) => m.connectors.profileAccess(p.name, accessName(p.grants[c.id]?.access)))) : m.connectors.noAgent;
  return h("section", { class: "suggest stack below", role: "status", "aria-label": m.connectors.justConnected },
    h("div", { class: "bar" }, tile(c.name),
      two(h("strong", null, m.connectors.isConnected(c.name)), m.connectors.summary(m.connectors.toolCount(c.tools ?? 0), access)),
      ps.length ? null : button(m.connectors.chooseAccess, () => chooseAccess(c), "primary"), dismiss),
    blind ? h("div", { class: "bar" }, h("span", { class: "grow small" }, m.connectors.blind(c.name)),
      button(m.connectors.reviewTools, () => manage(c.id))) : null);
}

function steps() {
  const has = state.connectors.some((c) => c.status === "connected");
  const list: [boolean, string][] = [[has && state.profiles.some((p) => Object.values(p.grants).some(grants)), m.connectors.stepService], [state.machines.length > 0 || state.clients.length > 0, m.connectors.stepTools]];
  if (list.every((s) => s[0])) return null;
  const current = list.findIndex((s) => !s[0]);
  return h("ol", { class: "progress", "aria-label": m.connectors.stepsLabel }, list.map(([ok, label], i) =>
    h("li", { class: ok ? "done" : i === current ? "current" : "", "aria-current": i === current ? "step" : null }, h("span", { class: "step" }, ok ? "✓" : i + 1), label)));
}

const onboarded = () => state.machines.length > 0 || state.clients.length > 0;

function connectors() {
  if (!state.connectors.length)
    return [...header(m.connectors.welcome, m.connectors.welcomeLede), arrival(), steps(),
      h("section", { class: "panel stack", "aria-label": m.connectors.servicesLabel }, h("h3", null, m.connectors.first), serviceGrid(undefined, 12),
        h("p", { class: "muted small" }, m.connectors.looking))];
  const fresh = !onboarded();
  return [
    ...header(fresh ? m.connectors.almost : m.nav.connectors, fresh ? m.connectors.almostLede : m.connectors.lede, button(m.connectors.addConnector, pickConnector, fresh ? "" : "primary")),
    arrival(),
    fresh ? steps() : null,
    fresh ? h("div", { class: "below" }, appHelp()) : null,
    h("div", { class: "card" }, state.connectors.map((c) => {
      const ps = granted(c.id);
      return h("div", { class: "row" },
        tile(c.name),
        two(h("span", { class: "bar" }, h("strong", null, c.name), statusPill(c.status),
            c.suggested && !c.disabled ? pill(m.connectors.looksReadOnly(c.suggested)) : null,
            c.signingIn && c.status === "connected" ? pill(m.connectors.unfinished, "warn") : null,
            c.readOnlyFallback ? pill(m.connectors.readOnly) : null),
          c.error && c.status !== "disabled" ? notice(c.error) : `${m.connectors.toolCount(c.tools ?? "?")} · ${ps.length ? m.common.list(ps.map((p) => m.connectors.profileAccess(p.name, accessName(p.grants[c.id]?.access)))) : m.connectors.noGrant}`),
        c.status === "needs_auth" && canSignIn(c) ? button(m.common.signIn, () => signIn(c.id), "primary") : null,
        c.status === "connected" && !ps.length ? button(m.connectors.chooseAccess, () => chooseAccess(c)) : null,
        button(m.connectors.manage, () => manage(c.id)));
    })),
    fresh ? null : h("div", { class: "gap" }, appHelp()),
    h("h2", null, m.connectors.addMore),
    serviceGrid(undefined, 8),
  ];
}

function pickConnector() {
  const d = dialog(m.connectors.addConnector, [serviceGrid(() => d.close())], { wide: true });
}

const AUTH_NAMES = (["oauth", "bearer", "none", "vercel-connect"] as const).map((k): [string, string] => [k, m.form.auth[k]]);

function connectorForm(entry: CatalogEntry | null, existing?: Conn, custom?: { url: string; name: string; kind: string }) {
  const prev = existing?.auth;
  const oa = prev?.kind === "oauth" ? prev : null;
  const client = clientFields(entry, oa ?? undefined);
  const oScopes = input({ value: (oa?.scopes ?? []).join(" "), placeholder: m.form.defaultScopes });
  const vc = prev?.kind === "vercel-connect" ? prev : null;
  const b = entry?.builtin;
  let kind: string = prev?.kind ?? custom?.kind ?? entry?.auth[0] ?? "oauth";
  let subject = (vc?.subject ?? b?.subjects[0] ?? "user") as "user" | "app";
  const name = input({ value: existing?.name ?? entry?.name ?? custom?.name ?? "", required: true, maxLength: 60 });
  const url = input({ type: "url", placeholder: "https://mcp.example.com/mcp", required: true, value: custom?.url ?? "" });
  const token = input({ type: "password", autocomplete: "off", placeholder: prev?.kind === "bearer" ? m.keys.keep : "" });
  const cid = input({ value: vc?.connector ?? "", placeholder: b ? `${entry!.service}/${entry!.id}` : "mcp.linear.app/linear", required: true, spellcheck: false });
  const scopes = input({ value: (vc?.scopes ?? b?.scopes[subject]?.[0]?.scopes ?? []).join(" "), placeholder: m.form.defaultScopes });
  const cmds = h("div");
  const scopeList = () => scopes.value.split(/[\s,]+/).filter(Boolean);
  const needsOwn = () => !!b?.own && scopeList().some((x) => x !== "*" && !b.scopes.user![0]!.scopes.includes(x));
  const drawCmds = () => {
    const own = needsOwn();
    if (b) cid.placeholder = `${own ? b.own!.service : entry!.service}/${entry!.id}`;
    cmds.replaceChildren(...(own ? [h("p", { class: "notice small" }, catalogText(b!.own!.note))] : []), copyable(connectCommands(entry, state.vercel, cid.value, own)));
  };
  scopes.addEventListener("input", drawCmds);
  cid.addEventListener("input", drawCmds);
  drawCmds();
  const box = h("div", { class: "stack" });
  const scopeFields = () => {
    const presets = b?.scopes[subject] ?? [];
    const custom = field(presets.length ? m.form.scopes : m.form.scopesOptional, scopes, m.form.scopesHint);
    if (!presets.length) return [custom];
    const key = (l: string[]) => [...l].sort().join(" ");
    const at = presets.findIndex((p) => key(p.scopes) === key(scopes.value.split(/[\s,]+/).filter(Boolean)));
    custom.hidden = at >= 0;
    return [field(m.form.permissions, select([...presets.map((p, i): [string, string] => [String(i), catalogText(p.label)]), ["custom", m.form.customScopes]], at >= 0 ? String(at) : "custom", (v) => {
      custom.hidden = v !== "custom";
      if (v !== "custom") scopes.value = presets[Number(v)]!.scopes.join(" ");
      drawCmds();
    }, m.form.permissions), b?.own ? m.form.ownNeeded : m.form.profilesDecide), custom];
  };
  const oauthFields = () => {
    const presets = b?.scopes.user ?? [];
    if (presets.length) {
      if (!oScopes.value) oScopes.value = presets[0]!.scopes.join(" ");
      const at = Math.max(0, presets.findIndex((p) => p.scopes.join(" ") === oScopes.value));
      return [...client.els, field(m.form.permissions, select(presets.map((p, i): [string, string] => [String(i), p.own ? m.form.readWrite : catalogText(p.label)]), String(at), (v) => { oScopes.value = presets[Number(v)]!.scopes.join(" "); }, m.form.permissions), m.form.profilesDecide)];
    }
    const own = h("details", { class: "more", open: !!oa?.clientId }, h("summary", { class: "small muted" }, m.form.ownClient), h("div", { class: "stack gap" }, client.els));
    for (const el of client.els) for (const i of el.querySelectorAll("input")) i.required = !!entry?.oauth?.manual && i.name === "client-id";
    return [...(entry?.oauth?.manual ? client.els : [h("p", { class: "muted small" }, entry?.oauth?.note ? catalogText(entry.oauth.note) : m.form.registers), own]),
      field(m.form.scopesOptional, oScopes, m.form.scopesEmpty)];
  };
  const note = h("p", { class: "muted small" });
  const fill = () => {
    token.required = kind === "bearer" && prev?.kind !== "bearer";
    if (b) note.textContent = `${m.form.builtin(entry!.name)}${kind === "vercel-connect" ? ` ${catalogText(b.note)}` : ""}`;
    const subjects = ([["user", m.form.subjects.user], ["app", m.form.subjects.app]] as [string, string][]).filter(([k]) => !b || (b.subjects as string[]).includes(k));
    box.replaceChildren(...(kind === "oauth" ? oauthFields()
      : kind === "bearer" ? [field(m.keys.apiKey, token, m.keys.stored)]
      : kind === "vercel-connect" ? [
          ...(b?.own ? scopeFields() : []),
          h("div", { class: "stack" }, h("span", { class: "muted small" }, m.form.terminal), cmds),
          field(m.form.connectorId, cid),
          ...(subjects.length > 1 ? [field(m.form.actsAs, select(subjects, subject, (v) => {
            subject = v as "user" | "app";
            if (b) { scopes.value = (b.scopes[subject]?.[0]?.scopes ?? []).join(" "); fill(); }
          }, m.form.actsAs))] : []),
          ...(b?.own ? [] : scopeFields()),
        ] : []));
  };
  fill();
  const offered = AUTH_NAMES.filter(([k]) => k !== "vercel-connect" || state.connect || k === kind);
  const kinds = entry ? offered.filter(([k]) => (entry.auth as string[]).includes(k) || k === kind) : offered;
  const initial: Record<string, string> = {};
  const grantBox = existing || !state.profiles.length ? null : h("div", { class: "stack" },
    h("div", null, h("h3", null, m.form.grant), h("p", { class: "muted small" }, m.form.grantHint)),
    h("div", { class: "card" }, state.profiles.map((p) => {
      const slot = h("div");
      const draw = () => slot.replaceChildren(seg(ACCESS, initial[p.id] ?? "none", (v) => { if (v === "none") delete initial[p.id]; else initial[p.id] = v; draw(); }, m.form.accessFor(p.name)));
      draw();
      return h("div", { class: "row" }, h("span", { class: "grow" }, p.name), slot);
    })));
  dialog(existing ? m.form.editTitle(existing.name) : entry ? m.form.addTitle(entry.name) : m.form.addCustom, [
    field(m.common.name, name),
    b ? note
      : existing || entry ? h("p", { class: "muted small wrap" }, existing?.url ?? entry!.url) : field(m.connect.serverUrl, url),
    kinds.length > 1 ? field(m.form.authentication, select(kinds, kind, (v) => { kind = v; fill(); }, m.form.authentication)) : null,
    box,
    grantBox,
  ], {
    submit: existing ? m.common.save : m.common.add,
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
      else toast(c.status === "connected" ? m.common.sentences([m.form.connected(c.name), ...(existing || Object.keys(initial).length ? [] : [m.form.grantLater])]) : c.error ? notice(c.error) : m.form.saved);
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
    toast(m.manage.marked(names.length));
  });
  const d = dialog(c.name, [
    h("div", { class: "bar" }, statusPill(c.status), h("span", { class: "muted small wrap" }, c.url)),
    c.error ? h("p", { class: "notice" }, notice(c.error)) : null,
    c.readOnlyFallback ? h("p", { class: "notice" }, m.manage.managedReadOnly) : null,
    h("div", { class: "bar" },
      canSignIn(c) ? button(c.status === "connected" ? m.manage.signInAgain : m.common.signIn, () => signIn(id)) : null,
      button(m.manage.refreshTools, async () => { const r: Conn = await save("POST", `${path}/refresh`); toolCache.delete(id); d.close(); toast(r.error ? notice(r.error) : m.manage.loaded(r.tools ?? 0)); await manage(id); }),
      button(m.common.edit, close(() => connectorForm(state.catalog.find((e) => e.id === c.catalog) ?? null, c))),
      button(c.disabled ? m.manage.turnOn : m.manage.turnOff, close(() => save("PATCH", path, { rev, disabled: !c.disabled }))),
      button(m.common.remove, close(() => confirmDo(m.manage.removeTitle(c.name), m.manage.removeText, m.common.remove, () => save("DELETE", path, undefined, m.manage.removed))), "danger")),
    field(m.manage.ruleFor, select([["", m.manage.profileRule], ...RULES], c.approval ?? "", async (v) => { await patch({ approval: v || null }); toast(m.form.saved); }, m.ruleLabel), m.manage.ruleHint),
    c.signingIn ? h("div", { class: "notice bar" }, h("span", { class: "grow" }, m.manage.pendingSignIn),
      button(c.auth.kind === "oauth" ? m.manage.cancelSignIn : m.manage.finishSignIn, async () => { const r: Conn = await save("POST", `${path}/refresh`); toolCache.delete(id); d.close(); toast(r.error ? notice(r.error) : (c.auth.kind === "oauth" ? m.manage.signInCancelled : m.manage.signInFinished)); })) : null,
    h("h3", null, m.manage.tools(list.length)),
    hint,
    h("p", { class: "muted small" }, m.manage.classify),
    h("div", { class: "tools" }, list.map((t) => {
      const picker = select([["", m.manage.auto(m.toolClass[t.auto])], ...(["read", "write", "destructive"] as const).map((k): [string, string] => [k, m.toolClassOption[k]])], t.custom ? t.class : "", async (v) => {
        if (v) classes[t.name] = v as ToolClass; else delete classes[t.name];
        await patch({ classes });
      }, m.manage.classOf(t.name));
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
  const label = () => { go.textContent = m.manage.markRead(picked.size); go.disabled = !picked.size; };
  label();
  return h("div", { class: "suggest stack" },
    h("p", null, h("strong", null, m.manage.suggestion(names.length)), m.manage.suggestionText),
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
  if (!state.connectors.length) return empty(h("p", null, m.grants.empty), h("div", null, button(m.connectors.addConnector, pickConnector, "primary")));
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
        h("div", { class: "bar" }, h("span", { class: "grow" }, m.grants.approval),
          select([["", m.grants.byDefault(opts.fallback(c))], ...RULES], g.approval ?? "", (v) => {
            const next = { ...g };
            if (v) next.approval = v as ApprovalRule; else delete next.approval;
            return commit(c.id, next);
          }, m.grants.approvalFor(c.name))),
        limitsEditor(c, g.limits ?? {}, base.limits ?? {}, list, (limits) => commit(c.id, { ...g, limits })),
        names.length ? h("div", { class: "tools" }, names.map((name) => {
          const t = byName.get(name);
          return h("div", { class: "row" }, two(h("span", { class: "bar" }, h("code", null, name), t ? pill(m.toolClass[t.class], CLASS_TONE[t.class]) : pill(m.grants.missing)), t?.description.slice(0, 110)),
            select([["", base.tools?.[name] ? m.grants.fromProfile(m.toolRuleValue[base.tools[name]]) : m.grants.default], ...(["allow", "approve", "deny"] as const).map((k): [string, string] => [k, m.toolRule[k]])], g.tools?.[name] ?? "", (v) => {
              const ts = { ...g.tools };
              if (v) ts[name] = v as ToolRule; else delete ts[name];
              return commit(c.id, { ...g, tools: ts });
            }, m.grants.ruleFor(name)));
        })) : h("p", { class: "muted" }, m.grants.noTools));
    };
    const control = inherit
      ? select([["", m.grants.fromProfile(m.accessValue[base.access ?? "none"])], ...ACCESS], g.access ?? "", setAccess, m.connectors.accessTo(c.name))
      : seg(ACCESS, g.access ?? "none", setAccess, m.connectors.accessTo(c.name));
    control.addEventListener("click", (e) => { if (e.target instanceof HTMLButtonElement) e.preventDefault(); e.stopPropagation(); });
    const det = h("details", { open: opened.has(key) },
      h("summary", { class: "row" }, h("span", { class: "chev", "aria-hidden": "true" }, "›"),
        two(c.name, [n ? m.grants.toolRules(n) : "", limited.length ? m.grants.limitedBy(limited) : "", g.approval ? ruleName(g.approval) : "", c.disabled ? m.status.disabled : ""].filter(Boolean).join(" · ") || m.connectors.toolCount(c.tools ?? 0)),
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
      cover.textContent = !k || !list.length ? "" : n === list.length ? m.limits.allTake(n) : m.limits.someTake(n, list.length);
    };
    arg.addEventListener("input", show);
    show();
    dialog(m.limits.title(name || c.name), [
      field(m.limits.argument, arg, c.builtin ? m.limits.builtinHint : m.limits.argumentHint),
      h("datalist", { id: "arg-names" }, [...counts].sort((x, y) => y[1] - x[1]).map(([a, n]) => h("option", { value: a }, m.limits.tools(n)))),
      cover,
      field(m.limits.values, values, m.limits.valuesHint),
    ], { onsubmit: () => commit({ ...limits, [arg.value.trim()]: values.value.split("\n").map((v) => v.trim()).filter(Boolean) }) });
  };
  const names = [...new Set([...Object.keys(base), ...Object.keys(limits)])];
  return h("div", { class: "stack limits" },
    h("div", { class: "bar" }, two(m.limits.heading, m.limits.lede), button(m.limits.add, () => edit())),
    names.length ? h("div", { class: "card" }, names.map((n) => {
      const mine = Object.hasOwn(limits, n);
      return h("div", { class: "row" }, two([h("code", null, n), mine ? null : " ", mine ? null : pill(m.limits.fromProfile)], h("span", { class: "mono" }, (mine ? limits : base)[n]!.join(", "))),
        button(mine ? m.common.edit : m.limits.override, () => edit(n)),
        mine ? button(m.common.remove, () => { const next = { ...limits }; delete next[n]; return commit(next); }, "danger") : null);
    })) : null);
}

// ---- profiles ----
function newProfile() {
  const name = h("input", { required: true, maxLength: 40 }) as HTMLInputElement;
  dialog(m.profiles.new, [field(m.common.name, name, m.profiles.newHint)], {
    submit: m.profiles.create,
    onsubmit: async () => { profileId = (await api<Profile>("POST", "profiles", { name: name.value })).id; await load(); },
  });
}

function profiles() {
  const p = state.profiles.find((x) => x.id === profileId) ?? state.profiles[0];
  const head = header(m.nav.profiles, m.profiles.lede, button(m.profiles.new, newProfile, "primary"));
  if (!p) return [...head, empty(m.profiles.empty)];
  profileId = p.id;
  const path = `profiles/${enc(p.id)}`;
  const patch = (change: object) => save("PATCH", path, { ...change, rev: p.rev });
  const users = state.machines.flatMap((machine) => machine.agents.filter((a) => a.enabled && a.profile === p.id).map((a) => m.profiles.agentOn(agentName(a.agent), machine.name))).concat(state.clients.filter((x) => x.profile === p.id).map((x) => x.name));
  return [
    ...head,
    h("div", { class: "tabs" }, state.profiles.map((x) => { const b = button(x.name, () => { profileId = x.id; render(); }); b.setAttribute("aria-pressed", String(x.id === p.id)); return b; })),
    h("div", { class: "card" },
      h("div", { class: "row" }, two(m.profiles.how, p.mode === "direct" ? m.profiles.direct : m.profiles.discovery),
        seg([["discovery", m.profiles.search], ["direct", m.profiles.listAll]], p.mode, (mode) => patch({ mode }), m.profiles.toolMode)),
      h("div", { class: "row" }, two(m.profiles.approval, m.profiles.approvalHint),
        select(RULES, p.approval, (approval) => patch({ approval }), m.ruleLabel)),
      h("div", { class: "row" }, two(m.profiles.usedBy, m.common.list(users) || m.profiles.noAgents),
        button(m.profiles.rename, () => {
          const name = h("input", { value: p.name, required: true, maxLength: 40 }) as HTMLInputElement;
          dialog(m.profiles.renameTitle, [field(m.common.name, name)], { onsubmit: () => patch({ name: name.value }) });
        }),
        button(m.profiles.delete, () => confirmDo(m.profiles.deleteTitle(p.name), m.profiles.deleteText, m.profiles.delete, () => save("DELETE", path)), "danger"))),
    h("h2", null, m.profiles.access),
    grantsEditor(p.grants, (grants) => patch({ grants }), { key: p.id, fallback: (c) => ruleName(c.approval ?? p.approval) }),
  ];
}

// ---- machines ----
const profileOptions = (): [string, string][] => [["", m.common.noProfile], ...state.profiles.map((p): [string, string] => [p.id, p.name])];

function editOverrides(title: string, key: string, path: string, a: AgentView) {
  const p = state.profiles.find((x) => x.id === a.profile);
  let draft = a.overrides;
  const box = h("div");
  const draw = () => box.replaceChildren(grantsEditor(draft, (g) => { draft = g; draw(); }, {
    key, base: p?.grants ?? {},
    fallback: (c) => ruleName(p?.grants[c.id]?.approval ?? c.approval ?? p?.approval ?? "destructive"),
  }));
  draw();
  dialog(title, [h("p", { class: "muted" }, m.machines.overridesFor(a.agent === "oauth", p?.name ?? null)), box],
    { wide: true, onsubmit: () => save("PATCH", path, { rev: a.rev, overrides: draft }, m.form.saved) });
}

function accessControls(a: AgentView, label: string, title: string, path: string) {
  const n = Object.keys(a.overrides).length;
  return [
    select(profileOptions(), a.profile ?? "", (v) => {
      const change = () => save("PATCH", path, { rev: a.rev, profile: v || null }, m.machines.profileUpdated);
      if (!n || !a.profile) return change();
      render();
      confirmDo(m.machines.changeProfileTitle(label), m.machines.changeProfileText, m.machines.changeProfile, change);
    }, m.machines.profileFor(label)),
    button(m.machines.overrides(n), () => editOverrides(title, path, path, a)),
  ];
}

const requestPath = (r: RequestView) => `machines/${enc(r.machineId)}/agents/${r.agent}`;
const profileLabel = (id: string | null) => state.profiles.find((p) => p.id === id)?.name ?? m.common.noProfile;

function requestCard(r: RequestView) {
  const prof = select(profileOptions(), r.previousProfile ?? state.profiles[0]?.id ?? "", () => {}, m.machines.profileFor(agentName(r.agent)));
  const what = r.previous === "revoked" ? m.request.restore : r.previous === "active" ? m.request.token : m.request.access;
  return h("article", { class: "panel stack" },
    h("div", { class: "bar" }, tile(agentName(r.agent)), two(rich<Node | string>(what, { agent: h("strong", null, agentName(r.agent)), machine: r.machine }), m.request.when(ago(r.createdAt), ago(r.expiresAt))),
      pill(r.previous === "revoked" ? m.request.wasRevoked : r.previous === "active" ? m.request.replaces : m.request.newAgent, r.previous ? "warn" : "")),
    r.previous === "active" ? h("p", { class: "notice" }, m.request.replaceNotice) : null,
    h("p", { class: "muted small" }, m.request.onlyIfAsked),
    field(m.common.profile, prof),
    h("div", { class: "bar" },
      button(m.common.deny, () => save("POST", `${requestPath(r)}/deny`, { request: r.id }, m.request.denied), "big danger"),
      button(m.common.approve, () => save("POST", `${requestPath(r)}/approve`, { request: r.id, profile: prof.value || null }, m.request.approved), "big primary")));
}

function appHelp() {
  const all = clientHelp(state.origin);
  const tabs = h("div", { class: "tabs", role: "group", "aria-label": m.apps.label });
  const body = h("div", { class: "stack" });
  const draw = () => {
    tabs.replaceChildren(...all.map((x) => { const b = button(x.name, () => { clientTab = x.id; draw(); }); b.setAttribute("aria-pressed", String(x.id === clientTab)); return b; }));
    const x = all.find((y) => y.id === clientTab) ?? all[0]!;
    body.replaceChildren(h("p", null, x.steps), ...(x.code ? [copyable(x.code)] : []),
      ...(x.link ? [h("div", null, h("a", { class: "button", href: x.link.href }, x.link.label))] : []),
      ...(x.id === "nikothine" ? [h("p", { class: "small" }, h("a", { href: "https://nicolas-webdev.github.io/nikothine/docs/getting-started", target: "_blank", rel: "noreferrer" }, m.apps.install))] : []));
  };
  draw();
  return h("section", { class: "panel stack connect", "aria-label": m.apps.title },
    h("div", null, h("h3", null, m.apps.title), h("p", { class: "muted" }, m.apps.lede)),
    copyable(mcpUrl()), tabs, body);
}

function machines() {
  return [
    ...header(m.machines.title, m.machines.lede, link("/pair", { class: "button" }, m.machines.pair)),
    state.machines.length ? null : empty(h("p", null, m.machines.empty), copyable(`nikothine gateway connect ${state.origin}`)),
    ...state.machines.map((machine) => {
      const reqs = state.requests.filter((r) => r.machineId === machine.id);
      const extra = reqs.filter((r) => !machine.agents.some((a) => a.agent === r.agent && a.enabled));
      const shown = machine.agents.filter((a) => a.enabled || !extra.some((r) => r.agent === a.agent));
      return h("section", null,
        h("div", { class: "head" }, h("div", { class: "grow" }, h("h2", null, machine.name), h("p", { class: "muted small" }, m.machines.paired(machine.platform === "macos" ? "macOS" : "Linux", ago(machine.createdAt)))),
          button(m.machines.revokeMachine, () => confirmDo(m.machines.revokeTitle(machine.name), m.machines.revokeText, m.common.revoke, () => save("POST", `machines/${enc(machine.id)}/revoke`, undefined, m.machines.machineRevoked)), "danger")),
        h("div", { class: "card" }, shown.length || extra.length ? [
          ...shown.map((a) => {
            const path = `machines/${enc(machine.id)}/agents/${a.agent}`;
            return a.enabled
              ? h("div", { class: "row" }, two(agentName(a.agent), reqs.some((r) => r.agent === a.agent) ? m.machines.tokenRequested : null),
                  accessControls(a, agentName(a.agent), m.profiles.agentOn(agentName(a.agent), machine.name), path),
                  button(m.common.revoke, () => confirmDo(m.machines.revokeTitle(agentName(a.agent)), m.machines.revokeAgentText(agentName(a.agent), machine.name), m.common.revoke, () => save("POST", `${path}/revoke`, undefined, m.machines.agentRevoked)), "danger"))
              : h("div", { class: "row" }, two(h("span", { class: "muted" }, agentName(a.agent)), m.machines.restoreHint), pill(m.machines.revoked));
          }),
          ...extra.map((r) => r.status === "pending"
            ? h("div", { class: "row" }, two(agentName(r.agent), m.machines.waitingYou), link("/approvals", { class: "button" }, m.machines.review))
            : h("div", { class: "row" }, two(agentName(r.agent), m.machines.waitingCollect(profileLabel(r.profile))),
                button(m.common.cancel, () => save("POST", `${requestPath(r)}/deny`, { request: r.id }, m.machines.cancelled)))),
        ] : h("div", { class: "row muted" }, m.machines.noAgents)));
    }),
    h("h2", null, m.machines.apps),
    state.clients.length ? h("div", { class: "card" }, state.clients.map((x) => {
      const path = `clients/${enc(x.id)}`;
      return h("div", { class: "row" }, tile(x.name), two(h("span", { class: "bar" }, h("strong", null, x.name), pill("OAuth")), m.machines.connected(x.verified ?? x.redirect, ago(x.createdAt))),
        accessControls(x, x.name, x.name, path),
        button(m.common.revoke, () => confirmDo(m.machines.revokeTitle(x.name), m.machines.revokeAppText, m.common.revoke, () => save("POST", `${path}/revoke`, undefined, m.machines.appRevoked)), "danger"));
    })) : null,
    h("div", { class: state.clients.length ? "gap" : "" }, appHelp()),
  ];
}

// ---- OAuth consent ----
interface ConsentView { name: string; verified: string | null; redirect: string; local: boolean; resource: string; shown: string }
let consentView: ConsentView | Error | null = null;

function summary(id: string) {
  const p = state.profiles.find((x) => x.id === id);
  if (!p) return m.consent.noAccess;
  const rows = state.connectors.filter((c) => grants(p.grants[c.id])).map((c) => {
    const g = p.grants[c.id]!;
    return m.consent.item(c.name, g.access && g.access !== "none" ? m.accessValue[g.access] : m.accessName.some, !!g.limits);
  });
  return rows.length ? m.consent.summary(rows, ruleName(p.approval)) : m.consent.nothing;
}

function consent() {
  const frame = (...kids: any[]) => app.replaceChildren(h("div", { class: "login" }, h("div", { class: "panel stack consent" }, brand(), ...kids, languagePicker())));
  const v = consentView;
  if (!v) return frame(h("p", { class: "muted" }, m.consent.checking));
  if (v instanceof Error) return frame(h("h1", null, m.consent.failed), h("p", { class: "error", role: "alert" }, v.message), h("a", { href: "/", class: "button" }, m.consent.openDashboard));
  document.title = `${m.consent.documentTitle(v.name)} · ${m.title}`;
  const name = h("input", { value: v.name, maxLength: 60, required: true }) as HTMLInputElement;
  const first = defaultProfile();
  const about = h("p", { class: "muted small" }, summary(first));
  const prof = select(profileOptions(), first, (id) => { about.textContent = summary(id); }, m.common.profile);
  const query = location.search.slice(1);
  const answer = async (verb: string) => {
    const r = await api("POST", `oauth/${verb}`, { query, shown: v.shown, ...(verb === "approve" ? { profile: prof.value || null, name: name.value } : {}) });
    frame(h("p", null, verb === "approve" ? m.consent.approved(v.redirect) : m.consent.denied(v.redirect)), h("a", { href: r.redirect, class: "button" }, m.common.continue));
    location.replace(r.redirect);
  };
  frame(
    h("div", { class: "bar" }, tile(v.name), h("h1", { class: "grow wrap" }, m.consent.title(v.name))),
    h("div", { class: "card" },
      h("div", { class: "row" }, two(m.consent.returnsTo, h("strong", { class: "mono ink" }, v.redirect))),
      h("div", { class: "row" }, two(m.consent.identity, v.verified ? m.consent.publishedBy(v.verified) : m.consent.unverified))),
    h("p", { class: "notice" }, v.local ? m.consent.local : m.consent.remote),
    field(m.common.profile, prof), about,
    field(m.consent.nameInDashboard, name),
    h("div", { class: "bar" }, button(m.common.deny, () => answer("deny"), "big danger"), button(m.consent.allow, () => answer("approve"), "big primary")));
}

// ---- pairing ----
function pair() {
  const code = new URLSearchParams(location.search).get("code")?.toUpperCase();
  const shown = code ? state.pairings.filter((p) => p.code === code) : state.pairings;
  return [
    ...header(m.pairing.title, m.pairing.lede),
    shown.length ? h("div", { class: "stack" }, shown.map(pairCard))
      : empty(h("p", null, code ? m.pairing.noCode(code) : m.pairing.waiting),
          h("p", null, m.pairing.instructions),
          copyable(`nikothine gateway connect ${state.origin}`),
          h("p", { class: "small" }, m.pairing.noApp, " ", h("a", { href: "https://nicolas-webdev.github.io/nikothine/docs/getting-started", target: "_blank", rel: "noreferrer" }, m.pairing.install)),
          code ? h("div", null, link("/pair", { class: "button" }, m.pairing.showAll)) : null),
    shown.length ? null : h("div", { class: "gap" }, appHelp()),
  ];
}

function pairCard(p: PairView) {
  const name = h("input", { value: p.machine, maxLength: 64, required: true }) as HTMLInputElement;
  const rows = state.agents.map((a) => ({
    a,
    on: h("input", { type: "checkbox", "aria-label": m.pairing.allowAgent(agentName(a)) }) as HTMLInputElement,
    prof: select(profileOptions(), defaultProfile(), () => {}, m.machines.profileFor(agentName(a))),
  }));
  for (const r of rows) {
    r.prof.disabled = true;
    r.on.addEventListener("change", () => (r.prof.disabled = !r.on.checked));
  }
  const done = () => { history.replaceState(null, "", "/pair"); return load(); };
  return h("div", { class: "panel stack" },
    h("div", null, h("div", { class: "code" }, p.code), h("p", { class: "muted" }, m.pairing.match(p.platform === "macos" ? "macos" : "linux", ago(p.createdAt), ago(p.expiresAt)))),
    field(m.pairing.machineName, name),
    h("div", { class: "bar" }, h("h3", { class: "grow" }, m.pairing.agents),
      button(m.pairing.selectAll, () => rows.forEach((r) => { r.on.checked = true; r.prof.disabled = false; }), "quiet")),
    h("div", { class: "card" }, rows.map((r) => h("div", { class: "row" }, h("label", { class: "bar grow" }, r.on, agentName(r.a)), r.prof))),
    h("div", { class: "bar" },
      button(m.common.deny, async () => { await api("POST", `pairings/${enc(p.id)}/deny`); toast(m.pairing.denied); await done(); }, "big danger"),
      button(m.common.approve, async () => {
        const agents = Object.fromEntries(rows.filter((r) => r.on.checked).map((r) => [r.a, r.prof.value || null]));
        if (!Object.keys(agents).length) throw new Error(m.pairing.chooseAgent);
        await api("POST", `pairings/${enc(p.id)}/approve`, { agents, machine: name.value });
        toast(m.pairing.approved);
        await done();
      }, "big primary")));
}

// ---- approvals ----
function approvals() {
  const waiting = pending();
  const rest = state.approvals.filter((a) => a.status !== "pending");
  const decide = (a: ApprovalView, v: string) => save("POST", `approvals/${enc(a.id)}/${v}`, undefined, v === "approve" ? m.approvals.approved : m.approvals.denied);
  const label: Record<string, [string, string]> = { approved: [m.approvals.state.approved, "good"], used: [m.approvals.state.used, ""], denied: [m.approvals.state.denied, "bad"] };
  return [
    ...header(m.approvals.title, m.approvals.lede),
    asking().length ? h("div", { class: "stack below" }, asking().map(requestCard)) : null,
    waiting.length ? h("div", { class: "stack" }, waiting.map((a) => h("article", { class: "panel stack" },
      h("div", { class: "bar" }, tile(a.connectorName), two([h("strong", null, a.connectorName), " ", h("code", null, a.tool)], `${who(a)} · ${ago(a.expiresAt)}`), pill(m.toolClass[a.toolClass], CLASS_TONE[a.toolClass])),
      a.args === null ? h("p", { class: "notice" }, m.approvals.noArgs) : h("pre", null, JSON.stringify(a.args, null, 2)),
      h("div", { class: "bar" }, button(m.common.deny, () => decide(a, "deny"), "big danger"), button(m.approvals.once, () => decide(a, "approve"), "big primary")))))
      : asking().length ? null : empty(h("p", null, m.approvals.empty), h("p", { class: "small" }, m.approvals.emptyHint)),
    ...(rest.length ? [h("h2", null, m.approvals.recent), h("div", { class: "card" }, rest.map((a) => h("div", { class: "row" }, two([`${a.connectorName} `, h("code", null, a.tool)], who(a)), pill(...(label[a.status] ?? [a.status, ""])))))] : []),
  ];
}

// ---- activity ----
const TONES = { ok: "good", tool_error: "warn", error: "bad", denied: "bad", approval_required: "warn", approval_denied: "bad" } as const;
const OUTCOMES: Record<string, [string, string]> = Object.fromEntries((Object.keys(TONES) as (keyof typeof TONES)[]).map((k) => [k, [m.activity.outcomes[k], TONES[k]]]));

function activityPage() {
  const items = activity.filter((e) => !filter || e.outcome === filter);
  return [
    ...header(m.activity.title, m.activity.lede,
      select([["", m.activity.all], ...Object.entries(OUTCOMES).map(([k, [l]]): [string, string] => [k, l])], filter, (v) => { filter = v; render(); }, m.activity.filter),
      button(m.common.refresh, load),
      activity.length ? button(m.common.clear, () => confirmDo(m.activity.clearTitle, m.activity.clearText, m.common.clear, () => save("DELETE", "activity"))) : h("span")),
    items.length ? h("div", { class: "card" }, items.map((e) => h("div", { class: "row" },
      h("span", { class: "when muted small", title: new Date(e.time).toLocaleString(dateLocale()) }, ago(e.time)),
      two([`${state.connectors.find((c) => c.id === e.connector)?.name ?? e.connector} `, h("code", null, e.tool)], `${who(e)} · ${e.durationMs} ms`),
      pill(...(OUTCOMES[e.outcome] ?? [e.outcome, ""])))))
      : empty(filter ? m.activity.none : m.activity.empty),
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
    app.replaceChildren(h("div", { class: "login" }, h("div", { class: "panel stack signin" }, brand(), h("p", { class: "muted", role: "status" }, m.login.finishing))));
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
    app.replaceChildren(h("div", { class: "login" }, h("div", { class: "panel stack signin" }, brand(), h("p", { class: "muted", role: "status" }, m.login.signingIn))));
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
