import { readInstallLink } from "./install-link";
import type { AgentId, NewServer, RepoSkill, Scan, ServerTarget, ServerWay } from "./types";
import { isLoaded } from "./summary";
import { backendText, language, t } from "./i18n";

/** A server with a name to give it, and what only you can fill in. */
export type Candidate = NewServer & { needs: string[] };

/** What you typed or pasted, before anything is looked up. */
export type Found =
  | { kind: "words"; words: string }
  | { kind: "repo"; repo: string; path: string | null; skill: string | null; commit?: string }
  | { kind: "servers"; servers: Candidate[] }
  | { kind: "wrong"; why: string };

const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]*)\/[A-Za-z0-9._-]+$/;

/** A name that every agent accepts, made from any title or address. */
export function plainName(text: string): string {
  const plain = text.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+|[-_]+$/g, "");
  return plain.slice(0, 64) || "server";
}

function nameOf(url: string): string {
  try {
    const labels = new URL(url).hostname.split(".").filter(Boolean);
    if (labels.length > 1 && !/^\d+$/.test(labels.at(-1)!)) {
      const top = labels.pop()!;
      // Second levels such as co.uk or com.au.
      if (top.length === 2 && labels.length > 1 && ["co", "com", "org", "net", "ac", "gov", "edu", "ne", "or"].includes(labels.at(-1)!)) labels.pop();
    }
    const parts = labels.filter((p) => !["www", "mcp", "api"].includes(p));
    return plainName(parts.at(-1) ?? "server");
  } catch {
    return "server";
  }
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Reads the forms that Claude Code, Grok Build, VS Code, OpenCode and Codex documentation show. */
function fromJson(text: string): Found {
  let json: Record<string, unknown>;
  try {
    // People often copy only the inner part.
    const whole = /^\s*\{/.test(text) ? text : `{${text}}`;
    json = record(JSON.parse(whole));
  } catch {
    return { kind: "wrong", why: t("This is not complete JSON. Copy it again from the first { to the last }.") };
  }
  const mcp = record(json.mcp);
  const all = [json.mcpServers, json.servers, mcp.servers, json.mcp].map(record).find((o) => Object.keys(o).length) ?? json;
  const about = (value: unknown) => {
    const one = record(value);
    return one.command || one.url || one.serverUrl || one.httpUrl ? one : null;
  };
  const single = about(json);
  const entries: [string, unknown][] = single ? [[typeof json.name === "string" ? json.name : "server", single]] : Object.entries(all);
  const servers = entries.flatMap(([name, value]): Candidate[] => {
    const one = about(value);
    if (!one) return [];
    const url = [one.url, one.serverUrl, one.httpUrl].find((v): v is string => typeof v === "string");
    const command = typeof one.command === "string" ? [one.command, ...strings(one.args)] : [...strings(one.command), ...strings(one.args)];
    if (!url && command.length === 0) return [];
    const needs = [one.env, one.environment, one.headers].flatMap((map) => Object.keys(record(map)));
    const target: ServerTarget = url ? { kind: "remote", url } : { kind: "program", command };
    return [{ name: plainName(name === "server" && url ? nameOf(url) : name), target, needs }];
  });
  return servers.length ? { kind: "servers", servers } : { kind: "wrong", why: t("There is no MCP server in this JSON.") };
}

/** Splits a command as a shell does, for quotes only. `null` when it needs a real shell. */
export function words(command: string): string[] | null {
  if (/[;&|<>`$\n\\]/.test(command)) return null;
  const out: string[] = [];
  const pattern = /\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))(?=\s|$)/y;
  let at = 0;
  const text = command.trim();
  while (at < text.length) {
    pattern.lastIndex = at;
    const match = pattern.exec(text);
    if (!match) return null;
    out.push(match[1] ?? match[2] ?? match[3] ?? "");
    at = pattern.lastIndex;
  }
  return out;
}

const SKILL_FLAGS = ["--skill", "-s"];

function fromGitHub(address: string): Found | null {
  const rest = address.replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, "").replace(/[?#].*$/, "").replace(/\/+$/, "");
  const parts = rest.split("/").map((p) => { try { return decodeURIComponent(p); } catch { return p; } });
  const repo = `${parts[0]}/${(parts[1] ?? "").replace(/\.git$/, "")}`;
  if (!REPO.test(repo)) return null;
  if (parts.length === 2) return { kind: "repo", repo, path: null, skill: null };
  if ((parts[2] === "tree" || parts[2] === "blob") && parts.length > 3) {
    const path = parts.slice(4).join("/").replace(/(^|\/)SKILL\.md$/i, "");
    return { kind: "repo", repo, path: path || null, skill: null };
  }
  return null;
}

/** Understands what the documentation of skills and servers tells you to copy. */
export function understand(input: string): Found {
  const text = input.trim();
  if (/^nikothine:/i.test(text)) {
    const source = readInstallLink(text);
    return source ? { kind: "repo", ...source, skill: source.path.split("/").at(-1) || source.repo }
      : { kind: "wrong", why: t("This install link needs a GitHub repository, a skill folder and a full revision.") };
  }
  if (/^\{|^"[^"]+"\s*:\s*\{/.test(text)) return fromJson(text);
  if (/^(?:https?:\/\/)?(?:www\.)?github\.com\//i.test(text)) {
    return fromGitHub(text) ?? { kind: "wrong", why: t("This GitHub link does not lead to a repository or folder.") };
  }
  const listed = /^(?:https?:\/\/)?(?:www\.)?skills\.sh\/([^/\s]+)\/([^/\s?#]+)(?:\/([^/\s?#]+))?/i.exec(text);
  if (listed && REPO.test(`${listed[1]}/${listed[2]}`)) {
    return { kind: "repo", repo: `${listed[1]}/${listed[2]}`, path: null, skill: listed[3] ?? null };
  }
  const split = words(text);
  const add = split ? split.findIndex((w, i) => w === "add" && /^skills(@.*)?$/.test(split[i - 1] ?? "")) : -1;
  if (split && add >= 0) {
    const flag = split.findIndex((w) => SKILL_FLAGS.includes(w));
    const skill = flag >= 0 ? split[flag + 1] ?? null : null;
    const source = split[add + 1] ?? "";
    const [repo = "", named] = source.split("@");
    if (REPO.test(repo)) return { kind: "repo", repo, path: null, skill: skill ?? named ?? null };
    const found = fromGitHub(source);
    if (found?.kind === "repo") return { ...found, skill };
    return { kind: "wrong", why: t("Only skills on GitHub can be added this way.") };
  }
  if (split && split[1] === "mcp" && split[2] === "add") return fromAdd(split.slice(3));
  if (/^https?:\/\/\S+$/i.test(text)) {
    return { kind: "servers", servers: [{ name: nameOf(text), target: { kind: "remote", url: text }, needs: [] }] };
  }
  if (split && /^(npx|bunx|uvx|docker|pnpm|deno|node|python3?)$/.test(split[0] ?? "") && split.length > 1) {
    return { kind: "servers", servers: [{ name: programName(split), target: { kind: "program", command: split }, needs: [] }] };
  }
  if (REPO.test(text)) return { kind: "repo", repo: text, path: null, skill: null };
  return { kind: "words", words: text };
}

function programName(command: string[]): string {
  const what = command.slice(1).find((w) => !w.startsWith("-") && !["run", "exec", "dlx"].includes(w)) ?? command[0]!;
  const last = what.replace(/(?<=.)@[^/]*$/, "").split("/").at(-1) ?? what;
  return plainName(last.replace(/^(mcp-server-|server-|mcp-)|(-mcp-server|-mcp|-server)$/g, "") || last);
}

/** `claude mcp add` and the same command of the other agents. */
function fromAdd(rest: string[]): Found {
  const takesValue = ["--scope", "-s", "--transport", "-t", "--url"];
  const keys = ["-e", "--env", "-H", "--header", "--bearer-token-env-var"];
  const plain: string[] = [];
  const needs: string[] = [];
  let url: string | null = null;
  let command: string[] = [];
  for (let i = 0; i < rest.length; i++) {
    const word = rest[i]!;
    if (word === "--") {
      command = rest.slice(i + 1);
      break;
    }
    if (word === "--url") url = rest[i + 1] ?? null;
    if (keys.includes(word)) needs.push((rest[i + 1] ?? "").split(/[=:]/)[0]!);
    if (takesValue.includes(word) || keys.includes(word)) i++;
    else if (!word.startsWith("-")) plain.push(word);
  }
  const [name, ...more] = plain;
  if (!url && !command.length && /^https?:/i.test(more[0] ?? "")) url = more[0]!;
  if (!url && !command.length) command = more;
  if (!name || (!url && !command.length)) return { kind: "wrong", why: t("This command has no server in it.") };
  const target: ServerTarget = url ? { kind: "remote", url } : { kind: "program", command };
  return { kind: "servers", servers: [{ name: plainName(name), target, needs }] };
}

/** The folder that a directory means. It often writes the publisher before the name. */
export function pick(skills: RepoSkill[], wanted: string): RepoSkill | null {
  const name = wanted.toLowerCase();
  const exact = skills.find((s) => s.name.toLowerCase() === name);
  if (exact) return exact;
  const close = skills.filter((s) => name.endsWith(`-${s.name.toLowerCase()}`));
  return close.length === 1 ? close[0]! : null;
}

export function agentsWithSkill(scan: Scan, name: string): AgentId[] {
  const skill = scan.skills.find((s) => s.name.toLowerCase() === name.toLowerCase());
  return skill ? skill.cells.filter((c) => c.entries.some(isLoaded)).map((c) => c.agent) : [];
}

export function targetText(target: ServerTarget): string {
  return target.kind === "remote" ? target.url : target.command.map((w) => (/^[\w./:@%+,=-]+$/.test(w) ? w : `'${w}'`)).join(" ");
}

/** An address to compare. Only its host ignores upper and lower case: /Team and /team can be two servers. */
function sameAddress(text: string): string {
  const trim = (path: string) => path.replace(/\/+$/, "");
  try {
    const { protocol, host, pathname, search } = new URL(text);
    return `${protocol}//${host}${trim(pathname)}${search}`;
  } catch { return trim(text); }
}

/** The agents that have the server at this address, or that start it with this command. */
export function agentsWithServer(scan: Scan, target: ServerTarget): AgentId[] {
  const matches = (s: Scan["servers"][number]) => {
    if (target.kind === "remote") return s.remote && s.target !== "" && sameAddress(s.target) === sameAddress(target.url);
    if (s.remote || !s.share) return false;
    const own = understand(s.share);
    return own.kind === "servers" && own.servers.some((one) => targetText(one.target) === targetText(target));
  };
  return [...new Set(scan.servers.filter(matches).flatMap((s) => s.places.map((p) => p.agent)))];
}

/** What you pasted, in the form that the registry gives. */
export function wayOf({ target, needs }: Candidate): ServerWay {
  return { target, needs, arguments: [], given: {}, setup: null };
}

/** What only you can fill in. */
export const gaps = (way: ServerWay): string[] => [...way.needs, ...way.arguments];

/** nikothine writes an address or a command, and nothing that goes with it. */
export const isManual = (way: ServerWay): boolean => gaps(way).length > 0 || Object.keys(way.given).length > 0;

/** The whole setup with a gap for each key, to finish in the agent itself. */
export function template(name: string, { target, needs, given, setup }: ServerWay): string {
  // A gap in the address is visible there and is no header.
  const named = needs.filter((key) => target.kind !== "remote" || !target.url.includes(`{${key}}`));
  const values = { ...given, ...Object.fromEntries(named.map((key) => [key, `<your ${key}>`])) };
  const some = Object.keys(values).length > 0;
  const about = target.kind === "remote"
    ? { type: "http", url: target.url, ...(some ? { headers: values } : {}) }
    : { command: (setup ?? target.command)[0], args: (setup ?? target.command).slice(1), ...(some ? { env: values } : {}) };
  return JSON.stringify({ mcpServers: { [name]: about } }, null, 2);
}

/** A folder on GitHub can have any name, also one that a shell would run. */
const quoted = (word: string) => (/^[\w./:@-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`);

/** What someone else can paste in a terminal, or here. */
export const skillCommand = (repo: string, name: string) => `npx skills add ${quoted(repo)} --skill ${quoted(name)}`;

export const skillPage = (repo: string, name: string) => `https://skills.sh/${repo}/${encodeURIComponent(name)}`;

/** An engine error without its prefix or full stop. It is translated first, because some messages are known with the stop. */
export const engineError = (error: unknown): string =>
  backendText(String(error).replace(/^\s*error:\s*/i, "").trim()).replace(/[.。]$/, "");

/** 12,345 becomes 12.3K. */
export function brief(count: number): string {
  return new Intl.NumberFormat(language, { notation: "compact", maximumFractionDigits: 1 }).format(count);
}
