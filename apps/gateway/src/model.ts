import type { Json } from "./util";

export const AGENTS = ["claude", "codex", "grok", "opencode", "agy", "fx"] as const;
export type AgentId = (typeof AGENTS)[number];
/** OAuth clients act as one pseudo agent. */
export type CallerId = AgentId | "oauth";
export const ACCESS = ["none", "read", "write"] as const;
export type Access = (typeof ACCESS)[number];
export const TOOL_RULES = ["allow", "deny", "approve"] as const;
export type ToolRule = (typeof TOOL_RULES)[number];
export const APPROVAL_RULES = ["none", "destructive", "writes", "all"] as const;
export type ApprovalRule = (typeof APPROVAL_RULES)[number];
export const MODES = ["discovery", "direct"] as const;
export type Mode = (typeof MODES)[number];
export const CLASSES = ["read", "write", "destructive"] as const;
export type ToolClass = (typeof CLASSES)[number];
export type Status = "connected" | "needs_auth" | "error" | "disabled";

export type Auth =
  | { kind: "none" }
  | { kind: "bearer"; sealed: string }
  | { kind: "vercel-connect"; connector: string; subject: "user" | "app"; scopes: string[] }
  | OAuthAuth;

/** OAuth the gateway performs itself. Tokens live in their own sealed document. */
export interface OAuthAuth {
  kind: "oauth";
  scopes: string[];
  /** A client the owner entered by hand. */
  clientId?: string;
  sealedSecret?: string;
  /** The issuer the hand-entered client was first used with. It is never sent anywhere else. */
  issuer?: string;
  /** Names the token document of the last finished sign-in. */
  grant?: string;
  /** Scopes the provider granted, when fewer than requested. */
  granted?: string[];
}

export interface Connector {
  id: string;
  /** Unique per creation, so a re-created id never inherits caches or approvals. */
  uid: string;
  name: string;
  catalog: string | null;
  sealedUrl: string;
  displayUrl: string;
  auth: Auth;
  /** Changes with every credential change. Absent on older records. */
  gen?: string;
  /** Built-in REST connector. Absent for MCP servers. */
  builtin?: string;
  /** Set while a sign-in is under way. Gated calls wait until it is finished. */
  reauth?: { id: string; at: number; flow?: OAuthFlow };
  disabled: boolean;
  approval: ApprovalRule | null;
  classes: Record<string, ToolClass>;
  createdAt: string;
}

/** An OAuth sign-in under way. */
export interface OAuthFlow {
  /** SHA-256 of the state value and of the owner session that started it. */
  state: string;
  session: string;
  issuer: string;
  issRequired: boolean;
  tokenEndpoint: string;
  revokeEndpoint?: string;
  redirect: string;
  resource: string | null;
  scope: string;
  client: { id: string; method: ClientAuth; sealedSecret?: string };
  sealedVerifier: string;
  /** Set once the state was used. */
  used?: boolean;
}
export type ClientAuth = "none" | "client_secret_basic" | "client_secret_post";

export interface Grant {
  access?: Access;
  approval?: ApprovalRule;
  tools?: Record<string, ToolRule>;
  /** Argument name to allowed values or globs. Every call must satisfy all of them. */
  limits?: ArgLimits;
}
export type ArgLimits = Record<string, string[]>;
export type Grants = Record<string, Grant>;

export interface Profile {
  id: string;
  name: string;
  mode: Mode;
  approval: ApprovalRule;
  grants: Grants;
}

export interface AgentGrant {
  hash: string;
  profile: string | null;
  enabled: boolean;
  overrides: Grants;
}

export interface Machine {
  id: string;
  name: string;
  platform: "macos" | "linux";
  hash: string;
  createdAt: string;
  revokedAt: string | null;
  agents: Partial<Record<AgentId, AgentGrant>>;
  requests?: Partial<Record<AgentId, AgentRequest>>;
}

export interface AgentRequest {
  id: string;
  status: "pending" | "approved" | "denied";
  profile: string | null;
  createdAt: number;
  expiresAt: number;
}

/** One consent given to an OAuth client. `hash` is a stable identity for approvals, not a token. */
export interface OAuthGrant extends AgentGrant {
  id: string;
  /** SHA-256 of the client_id. */
  client: string;
  name: string;
  /** Host that published the client's metadata document, if any. */
  verified: string | null;
  redirect: string;
  resource: string;
  issuer: string;
  createdAt: string;
  revokedAt: string | null;
  code: { hash: string; challenge: string; expiresAt: number; used: boolean };
  access: { hash: string; expiresAt: number }[];
  refresh: { hash: string; gen: number; expiresAt: number } | null;
}

export interface Pairing {
  id: string;
  secretHash: string;
  code: string;
  machine: string;
  platform: "macos" | "linux";
  createdAt: number;
  expiresAt: number;
  status: "pending" | "approved" | "denied" | "used";
  agents: Partial<Record<AgentId, string | null>>;
}

export interface Control {
  epoch: number;
  connectors: Connector[];
  profiles: Profile[];
  machines: Machine[];
  pairings: Pairing[];
  clients?: OAuthGrant[];
  /** Durable budget for unauthenticated pairing starts. */
  pairBudget?: Record<string, Window>;
  /** Sign-in methods of the owner. Absent before 1.0. */
  owner?: Owner;
}

export interface Owner {
  /** Fingerprint of the secrets these methods were added under. */
  bound: string;
  /** WebAuthn user handle. */
  user: string;
  passkeys: Passkey[];
  password: { hash: string; setAt: string } | null;
  links: SignInLink[];
  /** Spent WebAuthn challenges, kept until they expire. */
  spent: { id: string; expiresAt: number }[];
  /** Durable budget for guesses at the personal password. */
  guesses: Record<string, Window>;
  /** Counts local unlocks, so a running server drops what it remembers. */
  unlocks?: number;
}

export interface Passkey {
  id: string;
  credentialId: string;
  name: string;
  rpId: string;
  alg: number;
  jwk: { kty: string; crv?: string; x?: string; y?: string; n?: string; e?: string };
  counter: number;
  synced: boolean;
  createdAt: string;
  usedAt: string | null;
}

export interface SignInLink {
  hash: string;
  origin: string;
  next: string;
  expiresAt: number;
}

export interface Tool {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Json;
  annotations?: { title?: string; readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean; openWorldHint?: boolean };
}

export interface ToolCache {
  tools: Tool[] | null;
  fetchedAt: number;
  checkedAt: number;
  status: Exclude<Status, "disabled">;
  error: string | null;
  /** Scopes actually granted when Vercel refused the configured ones. */
  fallback?: string[];

}

export interface Approval {
  id: string;
  binding: string;
  machineId: string;
  machine: string;
  agent: CallerId;
  connector: string;
  connectorName: string;
  tool: string;
  toolClass: ToolClass;
  sealedArgs: string | null;
  status: "pending" | "approved" | "denied" | "used";
  createdAt: number;
  expiresAt: number;
}

export type Outcome = "ok" | "tool_error" | "error" | "denied" | "approval_required" | "approval_denied";

export interface Activity {
  time: string;
  machineId: string;
  machine: string;
  agent: CallerId;
  connector: string;
  tool: string;
  outcome: Outcome;
  durationMs: number;
}

export interface Window {
  start: number;
  count: number;
}

export const MAX = {
  connectors: 50,
  profiles: 30,
  machines: 50,
  revokedMachines: 50,
  pairings: 20,
  clients: 30,
  revokedClients: 30,
  limits: 20,
  limitValues: 50,
  toolRules: 300,
  activity: 500,
  approvals: 100,
  pendingPerAgent: 10,
  approvalArgs: 16_000,
  toolCacheBytes: 1_500_000,
  passkeys: 10,
  links: 10,
  spent: 200,
};

export function seedControl(): Control {
  const p = (id: string, name: string, approval: ApprovalRule): Profile => ({ id, name, mode: "discovery", approval, grants: {} });
  return {
    epoch: 0,
    connectors: [],
    profiles: [
      p("development", "Development", "destructive"),
      p("design", "Design", "destructive"),
      p("business", "Business", "writes"),
      p("personal", "Personal", "writes"),
    ],
    machines: [],
    pairings: [],
  };
}
