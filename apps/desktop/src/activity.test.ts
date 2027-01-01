// @vitest-environment happy-dom
import { afterEach, expect, test } from "vitest";
import { activityKey, type Failure, failureOf, failureText, trackScan, readActivity, recordOutcome, timeline } from "./activity";
import type { Instructions, Receipt, Scan } from "./types";

const home = "/home/local";
const key = activityKey(home, null);
const instructions = { agents: [], folder: null, project: [] } as Instructions;
function scan(hash = "abc"): Scan {
  return {
    agents: [], problems: [],
    skills: [{ name: "notes", cells: [{ agent: "codex", entries: [{ path: home + "/notes", copy: "notes", load: { state: "loaded" } }] }] }],
    copies: [{ id: "notes", hash, manifest: { description: "private description" } }],
    servers: [{ identity_hash: "one", target: "private-server", places: [{ agent: "codex", name: "reader", path: home + "/.codex/config.toml", on: true }] }],
  } as unknown as Scan;
}

afterEach(() => localStorage.clear());

test("file changes between scans have a detection time and no assumed writer", () => {
  const path = "~/.claude/settings.json";
  trackScan(key, home, scan(), instructions, { [path]: "1" }, 10);
  expect(readActivity(key)).toEqual([]);
  trackScan(key, home, scan("def"), instructions, { [path]: "2" }, 20);
  trackScan(key, home, scan("def"), instructions, { [path]: "2" }, 30);
  expect(readActivity(key)).toMatchObject([{ state: "observed", at: 20, details: expect.arrayContaining([
    "Changed · Settings · ~/.claude/settings.json", "Changed · Skill · Codex · ~/notes/SKILL.md",
  ]) }]);
  const stored = JSON.stringify(Object.values(localStorage));
  expect(stored).not.toContain("private description");
  expect(stored).not.toContain("private-server");
});

test("incomplete scans and missing native metadata cannot simulate deletions", () => {
  const path = "~/.codex/config.toml";
  trackScan(key, home, scan(), instructions, { [path]: "old" }, 10);
  trackScan(key, home, { ...scan(), skills: [], problems: [{ path: "a", message: "bad" }] }, instructions, {}, 20);
  trackScan(key, home, scan(), instructions, null, 30);
  expect(readActivity(key)).toEqual([]);
  trackScan(key, home, scan(), instructions, { [path]: null }, 40);
  expect(readActivity(key)[0]?.details).toEqual(["Removed · Settings · ~/.codex/config.toml"]);
});

test("only receipts prove attribution, including undone changes", () => {
  const receipt = { at: 2, title: "Repair", undone: true, id: "r", files: [{ path: home + "/abc" }] } as Receipt;
  const rows = timeline(home, [receipt], [{ title: "Scan", state: "observed", at: 3000, details: ["~/abc"] }]);
  expect(rows.map(r => r.state)).toEqual(["observed", "undone"]);
  expect(rows[1]?.details).toEqual(["~/abc"]);
});

test("operation records are bounded, corruption-tolerant and scoped to the selected home and machine", () => {
  localStorage.setItem(key, "broken");
  for (let i = 0; i <= 120; i++) recordOutcome(key, "Step " + i, "failed");
  expect(readActivity(key)).toHaveLength(120);
  expect(readActivity(key)[0]?.title).toBe("Step 120");
  expect(readActivity(activityKey(home, { host: "work", port: null }))).toEqual([]);
  expect(readActivity(activityKey(home + "2", null))).toEqual([]);
});

const ABSENT = "b7c03610089b9f660990ee7db3290cc8d8564161b079319c9c7ba1f19dc2e190";
const T = 1_800_000_000;
function receipt(fix: string, path: string, more: Partial<Receipt> & { before?: string; after?: string } = {}): Receipt {
  const { before = "file", after = "hash", ...rest } = more;
  return { id: T + 10 + "-000", fix, skill: null, title: "Change", at: T + 10, undone: false,
    files: [{ path: home + "/" + path, before: { kind: before }, after, made: [] }], ...rest } as unknown as Receipt;
}
type Spot = { skill?: string; agent?: string; path: string; copy?: string; hash?: string; off?: object };
function skills(...spots: Spot[]): Scan {
  const names = [...new Set(spots.map(s => s.skill ?? "notes"))];
  return {
    agents: [], problems: [], servers: [],
    copies: spots.map(s => ({ id: home + "/" + (s.copy ?? s.path), hash: s.hash ?? "abc" })),
    skills: names.map(name => {
      const mine = spots.filter(s => (s.skill ?? "notes") === name);
      return { name, cells: [...new Set(mine.map(s => s.agent ?? "claude_code"))].map(agent => ({ agent,
        entries: mine.filter(s => (s.agent ?? "claude_code") === agent).map(s => ({
          path: home + "/" + s.path, copy: home + "/" + (s.copy ?? s.path),
          load: s.off ? { state: "off", reason: s.off } : { state: "loaded" },
        })) })) };
    }),
  } as unknown as Scan;
}
const off = { kind: "disabled", setting: "x" };
const spot = ".claude/skills/notes";
const track = (s: Scan, seconds: number, history: Receipt[] = [], times: Record<string, string | null> | null = null, rules = instructions) =>
  trackScan(key, home, s, rules, times, (T + seconds) * 1000, history);

test("a switch and its undo leave no duplicate unknown event", () => {
  const file = "~/.claude/settings.json";
  const made = receipt("turn-off", ".claude/settings.json", { skill: "notes" });
  track(skills({ path: spot }), 0, [], { [file]: "1" });
  track(skills({ path: spot, off }), 20, [made], { [file]: "2" });
  expect(readActivity(key)).toEqual([]);
  track(skills({ path: spot }), 30, [{ ...made, undone: true }], { [file]: "3" });
  expect(readActivity(key)).toEqual([]);
  // The same difference later has no receipt behind it.
  track(skills({ path: spot, off }), 40, [{ ...made, undone: true }], { [file]: "3" });
  expect(readActivity(key)[0]?.details).toEqual(["Changed · Skill · Claude Code · ~/.claude/skills/notes/SKILL.md"]);
});

test("unexplained differences beside a receipt are kept", () => {
  const trash = { skill: "gone", agent: "grok", path: ".claude/skills/.trash/gone" };
  const other = { skill: "other", agent: "grok", path: ".grok/skills/other" };
  track(skills(trash, other, { path: spot }), 0);
  track(skills({ ...trash, off }, { ...other, off }, { path: spot, hash: "def" }), 20, [receipt("trash", ".grok/config.toml")]);
  expect(readActivity(key)).toMatchObject([{ state: "observed", title: "2 differences detected", details: [
    "Changed · Skill · Claude Code · ~/.claude/skills/notes/SKILL.md",
    "Changed · Skill · Grok Build · ~/.grok/skills/other/SKILL.md",
  ] }]);
});

test("a receipt explains only what it could have done", () => {
  const made = receipt("turn-off", ".claude/settings.json", { skill: "notes" });
  // Content changed as well as the switch.
  track(skills({ path: spot }), 0);
  track(skills({ path: spot, off, hash: "def" }), 20, [made]);
  expect(readActivity(key)).toHaveLength(1);
  localStorage.clear();
  // The switch went the other way.
  track(skills({ path: spot, off }), 0);
  track(skills({ path: spot }), 20, [made]);
  expect(readActivity(key)).toHaveLength(1);
  localStorage.clear();
  // An older receipt, even after the history failed to load.
  const old = { ...made, at: T - 5000 };
  track(skills({ path: spot }), 0, [old]);
  track(skills({ path: spot }), 5, []);
  track(skills({ path: spot, off }), 20, [old]);
  expect(readActivity(key)).toHaveLength(1);
  localStorage.clear();
  // The settings file was written again long after the receipt.
  const file = "~/.claude/settings.json";
  track(skills({ path: spot }), 0, [], { [file]: "1" });
  track(skills({ path: spot, off }), 900, [made], { [file]: (T + 800) + "000000000:12" });
  expect(readActivity(key)[0]?.details).toEqual(["Changed · Settings · ~/.claude/settings.json"]);
});

test("added, removed and linked folders follow their receipts", () => {
  const shared = { agent: "codex", path: ".agents/skills/notes" };
  const linked = { path: spot, copy: shared.path };
  const behind = { agent: "codex", path: ".codex/skills/notes" };
  track(skills(behind), 0);
  const added = receipt("cloud", shared.path, { before: "absent", skill: "GitHub" });
  track(skills(shared, { ...behind, off: { kind: "shadowed", by: home + "/" + shared.path } }), 20, [added]);
  expect(readActivity(key)).toEqual([]);
  const link = receipt("add", spot, { id: "b", at: T + 25, before: "absent" });
  const shadowed = { ...behind, off: { kind: "shadowed", by: home + "/" + shared.path } };
  track(skills(shared, linked, shadowed), 30, [link, added]);
  expect(readActivity(key)).toEqual([]);
  const edit = receipt("cloud", shared.path, { id: "c", at: T + 35, before: "folder" });
  track(skills({ ...shared, hash: "def" }, { ...linked, hash: "def" }, shadowed), 40, [edit, link, added]);
  expect(readActivity(key)).toEqual([]);
  const gone = receipt("delete", shared.path, { id: "d", at: T + 45, before: "folder", after: ABSENT });
  gone.files.push({ ...gone.files[0]!, path: home + "/" + spot });
  track(skills(behind), 50, [gone, edit, link, added]);
  expect(readActivity(key)).toEqual([]);
  // A receipt that created a folder does not explain its removal.
  track(skills(), 70, [receipt("add", behind.path, { id: "e", at: T + 60, before: "absent" }), gone, edit, link, added]);
  expect(readActivity(key)[0]?.details).toEqual(["Removed · Skill · Codex · ~/.codex/skills/notes/SKILL.md"]);
});

test("instruction and server changes follow their receipts", () => {
  const rules = (...files: [string, string, string?][]) => ({ agents: [{ agent: "grok", files: files.map(([path, digest, parent]) => ({
    path: home + "/" + path, target: home + "/" + path, digest, load: { state: "loaded" }, imported_by: parent ? home + "/" + parent : null,
  })) }] }) as unknown as Instructions;
  const served = (on: boolean, hash = "one") => ({ ...skills(), servers: [{ identity_hash: hash,
    places: [{ agent: "codex", name: "reader", path: home + "/.codex/config.toml", on }] }] }) as unknown as Scan;
  track(served(true), 0, [], null, rules([".cursor/rules/a.md", "1"]));
  const twice = receipt("loads-twice", ".grok/config.toml");
  twice.files.push({ ...twice.files[0]!, path: home + "/.grok/AGENTS.md", before: { kind: "absent" } });
  const flip = receipt("mcp-server", ".codex/config.toml", { id: "f", title: "Turn off reader in Codex" });
  const now = rules([".grok/AGENTS.md", "2"], ["more.md", "3", ".grok/AGENTS.md"]);
  track(served(false), 20, [twice, flip], null, now);
  expect(readActivity(key)).toEqual([]);
  const back = receipt("mcp-server", ".codex/config.toml", { id: "g", at: T + 25, title: "Turn on reader in Codex" });
  track(served(true, "two"), 30, [back, twice, flip], null, now);
  expect(readActivity(key)[0]?.details).toEqual(["Changed · MCP · Codex · reader · ~/.codex/config.toml"]);
});

test("failures keep a fixed category and never the error text", () => {
  const error = "~/.codex/config.toml is protected. token=private-value";
  expect(failureOf(error)).toBe("protected");
  expect(failureOf("the files have changed since the preview")).toBe("stale");
  expect(failureOf(new Error("you are not signed in to GitHub. Run `gh auth login` in a terminal"))).toBe("signin");
  expect(failureOf("something odd")).toBeUndefined();
  recordOutcome(key, "Change", "failed", "repair", failureOf(error));
  recordOutcome(key, "Change", "failed", "repair", error as Failure);
  expect(readActivity(key).map(row => row.failure)).toEqual([undefined, "protected"]);
  expect(localStorage.getItem(key)).not.toContain("private-value");
  expect(failureText("toString")).toBeNull();
});

test("receipts match when a link leads to the home folder", () => {
  const real = (s: Scan) => {
    for (const copy of s.copies) copy.id = "/private" + copy.id;
    for (const skill of s.skills) for (const cell of skill.cells) for (const entry of cell.entries) entry.copy = "/private" + entry.copy;
    return s;
  };
  const made = receipt("turn-off", ".claude/settings.json", { skill: "notes" });
  made.files[0]!.path = "/private" + made.files[0]!.path;
  track(real(skills({ path: spot })), 0);
  track(real(skills({ path: spot, off })), 20, [made]);
  expect(readActivity(key)).toEqual([]);
});
