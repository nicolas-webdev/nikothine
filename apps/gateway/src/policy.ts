import {
  ACCESS, APPROVAL_RULES, MAX, TOOL_RULES,
  type Access, type ApprovalRule, type ArgLimits, type Connector, type Grant, type Grants, type Profile, type Tool, type ToolClass, type ToolRule,
} from "./model";
import { bad, isObj, obj, oneOf, own, setOwn, str, type Json } from "./util";

const DESTRUCTIVE = new Set(["delete", "remove", "destroy", "drop", "purge", "erase", "wipe", "truncate", "revoke", "terminate", "kill", "reset"]);

function words(name: string) {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/);
}

/** Only an explicit read-only hint makes a tool read. Everything else is a write. */
export function classify(tool: Tool, overrides?: Record<string, ToolClass>): ToolClass {
  const chosen = own(overrides, tool.name);
  if (chosen) return chosen;
  const a = tool.annotations ?? {};
  if (a.readOnlyHint === true && a.destructiveHint !== true) return "read";
  if (a.destructiveHint === true) return "destructive";
  if (a.destructiveHint === undefined && words(tool.name).some((w) => DESTRUCTIVE.has(w))) return "destructive";
  return "write";
}

const READS = new Set(["get", "list", "search", "read", "fetch", "find", "describe", "lookup", "view", "browse", "count", "inspect", "retrieve", "show", "query"]);
const WRITES = new Set([
  ...DESTRUCTIVE, "create", "update", "set", "add", "write", "send", "post", "put", "patch", "edit", "modify", "move", "run", "execute", "exec",
  "start", "stop", "cancel", "merge", "upload", "insert", "upsert", "save", "share", "invite", "assign", "archive", "mark", "apply", "trigger",
  "deploy", "publish", "or", "then", "mutate", "submit", "approve", "pay", "transfer", "refund", "buy", "checkout", "replace", "rename", "import", "sync", "clear", "close",
]);

/** A hint for the owner only. `classify` never consults it. */
export function suggestRead(tool: Tool, overrides?: Record<string, ToolClass>): boolean {
  if (own(overrides, tool.name)) return false;
  const a = tool.annotations ?? {};
  if (a.readOnlyHint !== undefined || a.destructiveHint !== undefined) return false;
  const w = words(tool.name).filter(Boolean);
  // The verb may follow a service prefix, as in notion-search or slack_list_channels.
  const verb = w.slice(0, 2).find((x) => READS.has(x));
  return verb !== undefined && !w.some((x) => WRITES.has(x));
}

/** `*` matches any run of characters, `?` one, and a backslash escapes the next. Linear-ish, no regex. */
export function globMatch(pattern: string, value: string, budget = { left: Infinity }): boolean {
  const p: (string | null | undefined)[] = []; // null = *, undefined = ?
  const chars = [...pattern];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i]!;
    if (c === "\\" && i + 1 < chars.length) p.push(chars[++i]);
    else p.push(c === "*" ? null : c === "?" ? undefined : c);
  }
  const v = [...value];
  let i = 0, j = 0, star = -1, mark = 0;
  while (j < v.length) {
    if (--budget.left < 0) return false;
    if (i < p.length && p[i] === null) {
      star = i++;
      mark = j;
    } else if (i < p.length && (p[i] === undefined || p[i] === v[j])) {
      i++;
      j++;
    } else if (star >= 0) {
      i = star + 1;
      j = ++mark;
    } else return false;
  }
  while (i < p.length && p[i] === null) i++;
  return i === p.length;
}

const isGlob = (p: string) => /(^|[^\\])(\\\\)*[*?]/.test(p);
const unescape = (p: string) => p.replace(/\\(.)/g, "$1");

/** Decodes every %XX on its own, so one bad escape can't hide the others. */
const percentDecode = (s: string) => s.replace(/%([0-9a-f]{2})/gi, (_m, h: string) => String.fromCharCode(parseInt(h, 16)));

function dotSegment(seg: string) {
  // Servers differ on where a segment ends and on trimming dots and spaces.
  return [seg, ...seg.split(/[?#;:=&|,]/)].some((part) => part.includes("..") && /^[.\s]+$/.test(part));
}

function unsafePath(s: string) {
  return /[\u0000-\u001f\u007f]/.test(s) || s.split(/[\\/]/).some(dotSegment);
}

/** Whether a value matched by a glob could lead somewhere else than it appears to. */
function climbs(v: string) {
  let s = v;
  for (let i = 0; ; i++) {
    if (unsafePath(s) || unsafePath(s.normalize("NFKC"))) return true;
    const next = percentDecode(s);
    if (next === s) break;
    if (i >= 4) return true;
    s = next;
  }
  // A malformed escape, or overlong UTF-8 for "." and "/".
  return /%(?![0-9a-f]{2})|%u/i.test(v) || /[\u00c0\u00c1]/.test(s);
}

const URLISH = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)(.*)$/is;

function urlAllowed(p: string, v: string, budget: { left: number }) {
  const pm = URLISH.exec(p)!, vm = URLISH.exec(v);
  if (!vm || !/^[a-z0-9.-]+(:\d{1,5})?$/i.test(vm[2]!) || /[\\\s]/.test(v) || !URL.canParse(v)) return false;
  // Host and path are matched apart, so a wildcard in the host can't swallow a path.
  if (pm[1]!.toLowerCase() !== vm[1]!.toLowerCase() || !globMatch(pm[2]!, vm[2]!, budget)) return false;
  return globMatch(pm[3]!, vm[3]!, budget);
}

function globAllowed(p: string, v: string, budget: { left: number }) {
  if (v.length > 2000 || climbs(v)) return false;
  if (URLISH.test(p)) return urlAllowed(p, v, budget);
  // A wildcard must not absorb a second item of a list.
  for (const sep of [",", ";"]) if (v.includes(sep) && !p.includes(sep)) return false;
  if (p.includes("@") && (/[\s<>"()[\]]/.test(v) || v.split("@").length !== p.split("@").length)) return false;
  return globMatch(p, v, budget);
}

export type Allows = (v: unknown) => boolean;

function allows(allowed: string[], budget: { left: number }): Allows {
  return (v) => {
    if (!(typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v)))) return false;
    const s = String(v);
    return allowed.some((p) => (isGlob(p) ? globAllowed(p, s, budget) : unescape(p) === s));
  };
}

/** Limits in force for one connector. An override replaces the profile's values for the same argument. */
export function limitsOf(s: Subject, connector: string): ArgLimits {
  const { base, over } = layers(s, connector);
  const out: ArgLimits = {};
  for (const src of [base.limits, over.limits]) for (const [k, v] of Object.entries(src ?? {})) setOwn(out, k, v);
  return out;
}

const fold = (k: string) => k.normalize("NFKC").toUpperCase().toLowerCase().replace(/[-_]/g, "");

/** The properties an object schema declares, following local refs and wrappers. Null when unclear. */
function declared(root: Json, node: unknown, depth = 0): Map<string, unknown> | null {
  if (!isObj(node) || depth > 8) return null;
  if (typeof node.$ref === "string") {
    if (!node.$ref.startsWith("#/")) return null;
    let cur: unknown = root;
    for (const seg of node.$ref.slice(2).split("/")) cur = isObj(cur) ? own(cur, seg.replace(/~1/g, "/").replace(/~0/g, "~")) : undefined;
    return declared(root, cur, depth + 1);
  }
  const out = new Map<string, unknown>();
  let any = false;
  if (isObj(node.properties)) {
    any = true;
    for (const [k, v] of Object.entries(node.properties)) if (v !== false) out.set(k, v);
  }
  if (Array.isArray(node.allOf))
    for (const part of node.allOf) {
      const d = declared(root, part, depth + 1);
      if (d) {
        any = true;
        for (const [k, v] of d) if (!out.has(k)) out.set(k, v);
      }
    }
  for (const key of ["anyOf", "oneOf"]) {
    const alts = node[key];
    if (!Array.isArray(alts) || any) continue;
    // Only the nullable wrapper is unambiguous.
    const real = alts.filter((a) => !(isObj(a) && a.type === "null"));
    return real.length === 1 ? declared(root, real[0], depth + 1) : null;
  }
  return any ? out : null;
}

/** Where a limited argument lives according to the schema. Null when the tool doesn't declare it. */
function locate(schema: Json, name: string): { path: string[]; levels: Map<string, unknown>[] } | null {
  const top = declared(schema, schema);
  if (!top) return null;
  const segs = name.split(".");
  let nested: { path: string[]; levels: Map<string, unknown>[] } | null = null;
  if (segs.length > 1) {
    const levels: Map<string, unknown>[] = [];
    let cur: Map<string, unknown> | null = top;
    for (const seg of segs) {
      if (!cur?.has(seg)) break;
      levels.push(cur);
      cur = declared(schema, cur.get(seg));
    }
    if (levels.length === segs.length) nested = { path: segs, levels };
  }
  if (top.has(name)) return nested ? null : { path: [name], levels: [top] };
  return nested;
}

/** How a built-in tool applies a limit that its plain arguments don't capture. */
export type LimitRule =
  /** Never limitable on this tool. */
  | { never: true }
  /** One limit covers several arguments. At least one must be given. */
  | { group: string[] }
  /** Checked by the tool itself while it runs. `optional` lets the argument be absent. */
  | { guard: true; optional?: boolean };
export type RuleFor = (name: string) => LimitRule | undefined;

export interface Broken {
  name: string;
  allowed: string[];
  why: "missing" | "value" | "unsupported" | "extra";
}

const ruleOf = (schema: Json, name: string, rules?: RuleFor) => rules?.(name) ?? (locate(schema, name) ? { plain: true } : { never: true as const });

/** Whether any call to this tool could satisfy the limits. */
export function limitable(limits: ArgLimits, schema: Json, rules?: RuleFor) {
  return Object.keys(limits).every((n) => !("never" in ruleOf(schema, n, rules)));
}

/** Checkers for the limits a built-in tool enforces itself. */
export function guardsFor(limits: ArgLimits, rules: RuleFor): Record<string, Allows> {
  const out: Record<string, Allows> = {};
  for (const [n, allowed] of Object.entries(limits)) {
    const r = rules(n);
    if (r && "guard" in r) setOwn(out, n, allows(allowed, { left: 2_000_000 }));
  }
  return out;
}

const present = (v: unknown) => v !== undefined && v !== null;
const allAllowed = (ok: Allows, v: unknown) => (Array.isArray(v) ? v.length > 0 && v.length <= 1000 && v.every(ok) : ok(v));

/** The first limit these arguments break, or null. */
export function brokenLimit(limits: ArgLimits, args: Json, schema: Json, rules?: RuleFor): Broken | null {
  const entries = Object.entries(limits);
  if (!entries.length) return null;
  const budget = { left: 2_000_000 };
  for (const [name, allowed] of entries) {
    const fail = (why: Broken["why"]): Broken => ({ name, allowed, why });
    const ok = allows(allowed, budget);
    const top = declared(schema, schema);
    // While limited, nothing undeclared gets through: servers match names in their own ways.
    const extra = (o: Json, level: Map<string, unknown>, limited: string) =>
      Object.keys(o).find((k) => !level.has(k) || (k !== limited && fold(k) === fold(limited)));
    if (!top) return fail("unsupported");
    const rule = rules?.(name);
    if (rule && "never" in rule) return fail("unsupported");
    const at = rule ? null : locate(schema, name);
    if (!rule && !at) return fail("unsupported");
    const stray = extra(args, top, at?.path[0] ?? name);
    if (stray !== undefined) return { name: stray, allowed: [], why: "extra" };

    if (rule && "group" in rule) {
      const given = rule.group.map((k) => own(args, k)).filter((v) => present(v) && !(Array.isArray(v) && !v.length));
      if (!given.length) return fail("missing");
      if (!given.every((v) => allAllowed(ok, v))) return fail("value");
      continue;
    }
    if (rule) {
      const v = own(args, name);
      if (!present(v)) {
        if (rule.optional) continue;
        return fail("missing");
      }
      if (!allAllowed(ok, v)) return fail("value");
      continue;
    }
    let cur: unknown = args;
    for (const [i, seg] of at!.path.entries()) {
      if (!isObj(cur)) return fail("missing");
      if (i > 0) {
        const s2 = extra(cur, at!.levels[i]!, seg);
        if (s2 !== undefined) return { name: s2, allowed: [], why: "extra" };
      }
      cur = own(cur, seg);
    }
    if (!present(cur)) return fail("missing");
    if (!allAllowed(ok, cur)) return fail("value");
  }
  return null;
}

function parseLimits(v: unknown): ArgLimits {
  const entries = Object.entries(obj(v, "Limits"));
  if (entries.length > MAX.limits) throw bad(`At most ${MAX.limits} argument limits per connector.`);
  const out: ArgLimits = {};
  for (const [name, raw] of entries) {
    const key = str(name, "Argument name", 128);
    if (!Array.isArray(raw) || !raw.length || raw.length > MAX.limitValues) throw bad(`Give 1-${MAX.limitValues} allowed values for ${key}.`);
    const values = raw.map((x) => str(typeof x === "number" || typeof x === "boolean" ? String(x) : x, `Value for ${key}`, 200));
    setOwn(out, key, [...new Set(values)]);
  }
  return out;
}

export interface Subject {
  profile: Profile | null;
  overrides: Grants;
}

export type Decision = { allowed: false } | { allowed: true; approve: boolean; toolClass: ToolClass };

function layers(s: Subject, connector: string) {
  const base: Grant = own(s.profile?.grants, connector) ?? {};
  const over: Grant = own(s.overrides, connector) ?? {};
  return { base, over, access: (over.access ?? base.access ?? "none") as Access };
}

function toolRule(base: Grant, over: Grant, tool: string): ToolRule | undefined {
  const mine = own(over.tools, tool);
  if (mine) return mine;
  const inherited = own(base.tools, tool);
  // An agent-level "none" cuts off inherited per-tool allowances too.
  if (over.access === "none" && inherited !== "deny") return undefined;
  return inherited;
}

/** Whether any tool of this connector could be allowed. Checked before touching the upstream. */
export function mayAccess(s: Subject, c: Connector): boolean {
  if (c.disabled) return false;
  const { base, over, access } = layers(s, c.id);
  if (access !== "none") return true;
  const names = new Set([...Object.keys(base.tools ?? {}), ...Object.keys(over.tools ?? {})]);
  for (const n of names) {
    const r = toolRule(base, over, n);
    if (r === "allow" || r === "approve") return true;
  }
  return false;
}

export function needsApproval(rule: ApprovalRule, cls: ToolClass) {
  return rule === "all" || (rule === "writes" && cls !== "read") || (rule === "destructive" && cls === "destructive");
}

export function decide(s: Subject, c: Connector, tool: Tool): Decision {
  if (c.disabled) return { allowed: false };
  const { base, over, access } = layers(s, c.id);
  const toolClass = classify(tool, c.classes);
  const rule = toolRule(base, over, tool.name);
  if (rule === "deny") return { allowed: false };
  if (rule === "allow") return { allowed: true, approve: false, toolClass };
  if (rule === "approve") return { allowed: true, approve: true, toolClass };
  if (access === "none" || (access === "read" && toolClass !== "read")) return { allowed: false };
  const approval = over.approval ?? base.approval ?? c.approval ?? s.profile?.approval ?? "destructive";
  return { allowed: true, approve: needsApproval(approval, toolClass), toolClass };
}

export function parseGrants(v: unknown, known: Set<string>): Grants {
  const out: Grants = {};
  for (const [id, raw] of Object.entries(obj(v, "Grants"))) {
    if (!known.has(id)) throw bad("Grants refer to an unknown connector.");
    const g = obj(raw, "Grant");
    const grant: Grant = {};
    if (g.access != null) grant.access = oneOf(g.access, ACCESS, "Access");
    if (g.approval != null) grant.approval = oneOf(g.approval, APPROVAL_RULES, "Approval rule");
    if (g.tools != null) {
      const entries = Object.entries(obj(g.tools, "Tool rules"));
      if (entries.length > MAX.toolRules) throw bad("Too many tool rules.");
      const tools: Record<string, ToolRule> = {};
      for (const [name, r] of entries) {
        if (!name || name.length > 128) throw bad("Invalid tool name.");
        setOwn(tools, name, oneOf(r, TOOL_RULES, "Tool rule"));
      }
      if (entries.length) grant.tools = tools;
    }
    if (g.limits != null) {
      const limits = parseLimits(g.limits);
      if (Object.keys(limits).length) grant.limits = limits;
    }
    if (Object.keys(grant).length) setOwn(out, id, grant);
  }
  return out;
}
