// Seeds a believable demo home for screenshots.
// Usage: NIKOTHINE_MEDIA_CLI=target/release/nikothine node scripts/media/seed.cjs [state-dir]
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { ROOT } = require("./lib.cjs");
const SKILLS = require("./skills.cjs");
const examples = { ja: require("./locales/ja.cjs") }[process.argv[3]];
const rules = (text) => Object.entries(examples?.rules ?? {}).reduce((s, [key, value]) => s.replace(key, value), text);

const MARK = ".nikothine-demo";
const CLI = path.resolve(process.env.NIKOTHINE_MEDIA_CLI || path.join(ROOT, "target/release/nikothine"));
const STATE = path.resolve(process.argv[2] || process.env.NIKOTHINE_MEDIA_STATE || path.join(os.tmpdir(), "nikothine-media"));

const envFor = (home) => ({ HOME: home, PATH: `${home}/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin`, TMPDIR: os.tmpdir(), LANG: "en_US.UTF-8", TERM: "dumb" });
const cli = (home, args, input) => execFileSync(CLI, args, { cwd: home, env: envFor(home), input, encoding: "utf8", maxBuffer: 1 << 26 });
const rpc = (home, method, body = {}) => JSON.parse(cli(home, ["rpc", method], JSON.stringify(body)) || "null");

let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const NOW = Date.now();
const ago = (hours) => new Date(NOW - hours * 3600e3);

const RULES = `# Working agreements

- Read the surrounding code before changing it.
- Keep changes small and focused on one task.
- Run the tests for the code you touched.
- Prefer the standard library over a new dependency.
- Ask before deleting data or rewriting history.
- Write commit messages in the imperative mood.
- Update the docs when behaviour changes.
- Never put secrets in code, logs or commits.
- Leave the code a little clearer than you found it.
- Say what you checked and what you could not.
`;
const OLD_RULES = RULES.replace("- Run the tests for the code you touched.", "- Run the full test suite before every commit.")
  .replace("- Prefer the standard library over a new dependency.\n", "")
  .replace("- Update the docs when behaviour changes.", "- Mention behaviour changes in the pull request.")
  .replace("- Say what you checked and what you could not.\n", "");

const SOURCES = {
  "frontend-design": "maya-builds-demo/web-skills", "pdf-tools": "maya-builds-demo/web-skills",
  "react-patterns": "maya-builds-demo/web-skills", "web-research": "maya-builds-demo/agent-skills",
  "test-first": "maya-builds-demo/agent-skills", "debugging": "maya-builds-demo/agent-skills", "sprint-planning": "maya-builds-demo/agent-skills",
  "postgres-migrations": "maya-builds-demo/agent-skills", "code-review": "maya-builds-demo/agent-skills", "api-design": "maya-builds-demo/agent-skills",
  "git-workflow": "maya-builds-demo/agent-skills", "docs-writing": "maya-builds-demo/agent-skills",
};

const SERVERS = {
  github: "https://api.githubcopilot.com/mcp",
  linear: "https://mcp.linear.app/mcp",
  notion: "https://mcp.notion.com/mcp",
  sentry: "https://mcp.sentry.dev/mcp",
  figma: "https://mcp.figma.com/mcp",
  atlassian: "https://mcp.atlassian.com/v2/mcp",
  context7: "https://mcp.context7.com/mcp",
  supabase: "https://mcp.supabase.com/mcp",
  playwright: ["npx", "-y", "@playwright/mcp@latest"],
};

function fresh(dir) {
  if (fs.existsSync(dir)) {
    if (!fs.existsSync(path.join(dir, MARK))) throw new Error(`${dir} exists and is not a demo home`);
    fs.rmSync(dir, { recursive: true });
  }
  fs.mkdirSync(dir, { recursive: true });
  const home = fs.realpathSync(dir);
  if (home === fs.realpathSync(os.homedir())) throw new Error("refusing to use the real home");
  fs.writeFileSync(path.join(home, MARK), "demo\n");
  return home;
}

function writer(home) {
  const at = (p) => path.join(home, p);
  const put = (p, text, mode) => {
    fs.mkdirSync(path.dirname(at(p)), { recursive: true });
    fs.writeFileSync(at(p), typeof text === "string" ? text : JSON.stringify(text, null, 2) + "\n");
    if (mode) fs.chmodSync(at(p), mode);
    return at(p);
  };
  const link = (target, p) => { fs.mkdirSync(path.dirname(at(p)), { recursive: true }); fs.symlinkSync(at(target), at(p)); };
  const age = (p, hours) => fs.utimesSync(at(p), ago(hours), ago(hours));
  return { at, put, link, age };
}

const title = (name) => name[0].toUpperCase() + name.slice(1).replaceAll("-", " ");
const skillText = (name, about, steps) =>
  `---\nname: ${name}\ndescription: ${about}\n---\n\n# ${title(name)}\n\n${about}\n\n## Steps\n\n${steps.map((s, i) => `${i + 1}. ${s}`).join("\n")}\n`;

function gh(hub) {
  const user = "maya-builds-demo";
  return `#!/bin/sh
hub="${hub}"; [ "$1" = api ] || { echo "gh: unsupported" >&2; exit 1; }; shift; method=GET; body=
while [ $# -gt 0 ]; do case "$1" in
  -X) method=$2; shift 2;; -H) shift 2;; --input) body=$(cat); shift 2;; *) path=$1; shift;;
esac; done
fail() { echo "gh: $1 (HTTP $2)" >&2; exit 1; }
repo() { echo '{"full_name":"${user}/nikothine-settings","private":true}'; }
file="$hub/file"
case "$path" in */contents/server-sets.json) file="$hub/server-sets"; path="\${path%/*}/nikothine.json";; esac
sha() { shasum "$file" | cut -d' ' -f1; }
case "$method $path" in
  "GET user") echo '{"login":"${user}"}';;
  "POST user/repos") touch "$hub/made"; repo;;
  "GET repos/${user}/nikothine-settings") [ -f "$hub/made" ] || fail "Not Found" 404; repo;;
  "GET repos/${user}/nikothine-settings/contents/nikothine.json") [ -f "$file" ] || fail "Not Found" 404; cp "$file" "$hub/blob-$(sha)"; echo "{\\"sha\\":\\"$(sha)\\"}";;
  "GET repos/${user}/nikothine-settings/git/blobs/"*) cat "$hub/blob-\${path##*/}" 2>/dev/null || cat "$file";;
  "PUT repos/${user}/nikothine-settings/contents/nikothine.json")
    printf %s "$body" | sed -n 's/.*"content":"\\([^"]*\\)".*/\\1/p' | base64 -d > "$file"
    id=$(cat "$file" "$hub/commits" 2>/dev/null | shasum | cut -d' ' -f1); cp "$file" "$hub/at-$id"
    said=$(printf %s "$body" | sed -n 's/.*"message":"\\([^"]*\\)".*/\\1/p')
    when=$(cat "$hub/when" 2>/dev/null || date -u +%Y-%m-%dT%H:%M:%SZ)
    echo "{\\"sha\\":\\"$id\\",\\"commit\\":{\\"message\\":\\"$said\\",\\"committer\\":{\\"date\\":\\"$when\\"}}}" >> "$hub/commits"; echo '{}';;
  "GET repos/${user}/nikothine-settings/commits?path=nikothine.json&per_page=50")
    [ -s "$hub/commits" ] || fail "Git Repository is empty." 409
    echo "[$( (tail -r "$hub/commits" 2>/dev/null || tac "$hub/commits") | paste -sd, -)]";;
  "GET repos/${user}/nikothine-settings/contents/nikothine.json?ref="*)
    old="$hub/at-\${path##*=}"; [ -f "$old" ] || fail "Not Found" 404; id=$(shasum "$old" | cut -d' ' -f1); cp "$old" "$hub/blob-$id"; echo "{\\"sha\\":\\"$id\\"}";;
  "GET repos/${user}/team-skills/commits/HEAD") cat "$hub/catalog/commit";;
  "GET repos/${user}/team-skills/git/trees/"*"?recursive=1") cat "$hub/catalog/tree";;
  "GET repos/${user}/team-skills/git/trees/"*) cat "$hub/catalog/commit";;
  "GET repos/${user}/team-skills/git/blobs/"*) cat "$hub/catalog/\${path##*/}";;
  *) fail "Not Found" 404;;
esac
`;
}

function agents(w, list) {
  const versions = { claude: "2.1.4 (Claude Code)", codex: "codex-cli 0.112.0", grok: "grok 2.0.25", opencode: "2.6.1", fx: "fx 0.0.21" };
  for (const a of list) w.put(`.local/bin/${a}`, `#!/bin/sh\nif [ "\${1:-}" = "--version" ]; then echo "${versions[a]}"; exit 0; fi\nexit 1\n`, 0o755);
}

const FOLDERS = { shared: ".agents/skills", agents: ".agents/skills", claude: ".claude/skills", codex: ".codex/skills", grok: ".grok/skills", fx: ".fx/skills", opencode: ".config/opencode/skills" };

function place(w, [name, where, , about, steps], i) {
  const sample = examples?.skills[name] ?? [about, steps];
  const text = skillText(name, ...sample);
  if (where === "drift") {
    w.put(`.claude/skills/${name}/SKILL.md`, text);
    w.put(`.codex/skills/${name}/SKILL.md`, skillText(name, about, [...steps.slice(0, 3), "Call out breaking changes at the top.", steps[3]]));
    w.age(`.claude/skills/${name}/SKILL.md`, 24 * 12);
    w.age(`.codex/skills/${name}/SKILL.md`, 26);
    return;
  }
  const file = `${FOLDERS[where]}/${name}/SKILL.md`;
  w.put(file, text);
  w.age(file, 30 + i * 19);
  if (where === "shared") w.link(`${FOLDERS.shared}/${name}`, `.claude/skills/${name}`);
}

function mcpJson(names) {
  return { mcpServers: Object.fromEntries(names.map((n) => [n, Array.isArray(SERVERS[n]) ? { command: SERVERS[n][0], args: SERVERS[n].slice(1) } : { type: "http", url: SERVERS[n] }])) };
}
function mcpToml(names, off = []) {
  return names.map((n) => `\n[mcp_servers.${n}]\n` + (Array.isArray(SERVERS[n])
    ? `command = "${SERVERS[n][0]}"\nargs = ${JSON.stringify(SERVERS[n].slice(1))}\n` : `url = "${SERVERS[n]}"\n`) + (off.includes(n) ? "enabled = false\n" : "")).join("");
}

function usage(w) {
  const cwd = "/Users/maya/code/storefront";
  const lines = { claude: [] };
  const sessions = { codex: [], grok: [], fx: [] };
  const sql = ["CREATE TABLE session_v2 (id TEXT, directory TEXT);", "CREATE TABLE session_part (message_id TEXT, session_id TEXT, ordinal INTEGER, type TEXT, time_created INTEGER, data TEXT);", `INSERT INTO session_v2 VALUES ('s1', '${cwd}');`];
  let id = 0;
  const readers = { shared: ["claude", "codex", "grok", "opencode", "fx"], agents: ["codex", "grok", "opencode", "fx"], claude: ["claude", "grok", "opencode"], drift: ["claude", "codex", "grok", "opencode"] };
  for (const [name, where, uses] of SKILLS) {
    const who = readers[where] || [where];
    for (let i = 0; i < uses; i++) {
      const agent = i < who.length ? who[i] : who[Math.floor(rand() ** 1.6 * who.length)];
      const t = ago(i < who.length ? 1 + rand() * 40 : 1 + rand() * 24 * 28);
      const key = `call${++id}`;
      const file = `~/${FOLDERS[where] || ".codex/skills"}/${name}/SKILL.md`;
      if (agent === "claude") lines.claude.push({ type: "assistant", sessionId: `s${i % 9}`, cwd, timestamp: t.toISOString(), message: { content: [{ type: "tool_use", id: key, name: "Skill", input: { skill: name } }] } });
      else if (agent === "opencode") sql.push(`INSERT INTO session_part VALUES ('${key}','s1',0,'tool',${t.getTime()},'${JSON.stringify({ name: "skill", state: { input: { id: name } } })}');`);
      else sessions[agent].push({ key, t, file });
    }
  }
  const jsonl = (rows) => rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
  w.put(".claude/projects/-Users-maya-code-storefront/session.jsonl", jsonl(lines.claude));
  for (const { key, t, file } of sessions.codex) {
    const timestamp = t.toISOString();
    w.put(`.codex/sessions/2026/rollout-${key}.jsonl`, jsonl([
      { timestamp, type: "session_meta", payload: { id: key, cwd } },
      { timestamp, type: "response_item", payload: { type: "custom_tool_call", call_id: key, name: "exec", input: `cat ${file}` } }]));
  }
  for (const { key, t, file } of sessions.grok) {
    const p = `.grok/agent-host/projects/storefront/agent-transcripts/${key}/${key}.jsonl`;
    w.put(p, jsonl([{ role: "assistant", message: { content: [{ type: "tool_use", id: key, name: "Read", input: { path: file } }] } }]));
    fs.utimesSync(w.at(p), t, t);
  }
  for (const { key, t, file } of sessions.fx) {
    w.put(`.fx/sessions/v2/${key}/log.jsonl`, jsonl([{ kind: "session_created", id: key, workspace: cwd },
      { ts: t.getTime(), kind: "item", type: "tool_call", data: { call_id: key, tool_name: "shell", arguments_json: JSON.stringify({ command: `cat ${file}` }) } }]));
  }
  const db = w.at(".local/share/opencode/opencode.db");
  fs.mkdirSync(path.dirname(db), { recursive: true });
  execFileSync("sqlite3", [db], { input: sql.join("\n") });
}

const PROFILES = [
  ["Everyday", "The skills I reach for in most sessions.", ["code-review", "test-first", "debugging", "git-workflow", "refactor-guide", "docs-writing"]],
  ["Frontend", "Building and polishing interfaces.", ["frontend-design", "react-patterns", "typescript-style", "accessibility-check", "image-optimization", "seo-audit"]],
  ["Backend", "APIs, data and infrastructure.", ["api-design", "postgres-migrations", "sql-queries", "docker-builds", "security-review", "performance-testing", "billing-webhooks"]],
  ["Release week", "Shipping a version and telling people about it.", ["deploy-checklist", "release-notes", "changelog", "incident-response", "metrics-dashboard"]],
  ["Writing", "Docs, notes and research, away from code.", ["docs-writing", "web-research", "meeting-notes", "email-drafts", "pdf-tools", "slide-deck"]],
];

const CATALOG = [
  ["api-review", "Review a proposed API for naming, errors, versioning and pagination.", ["Check names against existing endpoints.", "Confirm every error uses the shared shape.", "Look for breaking changes and ask for a version."]],
  ["browser-testing", "Write stable end-to-end tests for the main user flows.", ["Find elements by role and label.", "Wait for state, never for time."]],
  ["commit-messages", "Write commit messages that explain why a change was made.", ["Summarize in the subject line.", "Give the reason in the body."]],
  ["design-tokens", "Use the shared colour, spacing and type tokens in new components.", ["Prefer semantic tokens.", "Check both themes."]],
  ["logging-guide", "Add structured logs that help during an incident.", ["Log events, not sentences.", "Keep personal data out."]],
  ["pr-description", "Write a pull request description a reviewer can follow.", ["Say what changed and why.", "Explain how you tested it."]],
  ["rust-style", "Conventions for errors, modules and tests in Rust services.", ["Return typed errors from libraries.", "Keep modules small."]],
  ["code-review", "Review a pull request for correctness, clarity and missing tests.", ["Read the description first.", "Check that the change is tested."]],
  ["dependency-updates", "Update dependencies in small, reviewable steps.", ["Read the changelog.", "Update one major version at a time."]],
  ["frontend-design", "Turn a rough idea into a clear, consistent interface.", ["Start from the main task.", "Reuse existing components."]],
  ["incident-review", "Write a blameless review after an incident.", ["Build the timeline first.", "Give each follow-up an owner."]],
  ["search-indexing", "Keep the search index in step with the database.", ["Index after commit.", "Make reindexing repeatable."]],
];

function catalog(hub) {
  const dir = path.join(hub, "catalog");
  fs.mkdirSync(dir);
  const sha = (t) => require("node:crypto").createHash("sha1").update(t).digest("hex");
  const tree = [];
  const add = (file, text) => { const id = sha(text); fs.writeFileSync(path.join(dir, id), text); tree.push({ path: file, mode: "100644", type: "blob", size: Buffer.byteLength(text), sha: id }); };
  for (const [n, about, steps] of CATALOG) add(`skills/${n}/SKILL.md`, skillText(n, about, steps));
  add("skills/api-review/checklist.md", "# Checklist\n\n- Plural resource names\n- Paginated lists\n- Stable error codes\n");
  fs.writeFileSync(path.join(dir, "tree"), JSON.stringify({ truncated: false, tree }));
  fs.writeFileSync(path.join(dir, "commit"), JSON.stringify({ sha: sha("team-skills") }));
}

function sync(home) {
  rpc(home, "cloud_connect", { skills: true, mcp: true });
  const { stamp } = rpc(home, "cloud_preview", { keep: {} });
  rpc(home, "cloud_sync", { keep: {}, stamp });
}

function main() {
  fs.mkdirSync(STATE, { recursive: true });
  const hub = path.join(fs.realpathSync(STATE), "hub");
  fs.rmSync(hub, { recursive: true, force: true });
  fs.mkdirSync(hub);
  catalog(hub);

  const home = fresh(path.join(STATE, "maya"));
  const w = writer(home);
  agents(w, ["claude", "codex", "grok", "opencode", "fx"]);
  w.put(".local/bin/gh", gh(hub), 0o755);
  SKILLS.forEach((s, i) => place(w, s, i));
  w.put(".agents/skills/code-review/references/checklist.md", "# Checklist\n\n- Naming\n- Error handling\n- Tests\n");
  w.put(".agents/skills/pdf-tools/scripts/extract.py", "# Extract text from a PDF.\n");

  const lock = Object.fromEntries(Object.entries(SOURCES).map(([n, repo]) => [n, { source: repo, sourceType: "github", sourceUrl: `https://github.com/${repo}.git` }]));
  w.put(".agents/.skill-lock.json", { version: 3, skills: lock });

  // Instructions: one shared file, and an older copy in fx.
  w.put(".agents/AGENTS.md", rules(RULES));
  w.age(".agents/AGENTS.md", 50);
  for (const p of [".claude/CLAUDE.md", ".config/opencode/AGENTS.md"]) w.link(".agents/AGENTS.md", p);
  w.put(".fx/AGENTS.md", rules(OLD_RULES));
  w.age(".fx/AGENTS.md", 24 * 30);

  w.put(".claude/settings.json", { autoUpdatesChannel: "stable", skillOverrides: { "slide-deck": "off" } });
  w.put(".claude.json", mcpJson(["github", "linear", "notion", "sentry", "figma", "context7", "playwright"]));
  w.put(".codex/config.toml", `model_reasoning_effort = "high"\n${mcpToml(["github", "linear", "notion", "sentry", "context7", "supabase", "atlassian", "playwright"], ["atlassian"])}\n[[skills.config]]\nname = "image-optimization"\nenabled = false\n`);
  w.put(".grok/config.toml", `[compat.claude]\nmcps = false\n\n[skills]\ndisabled = ["email-drafts"]\n${mcpToml(["github", "linear", "context7", "sentry", "atlassian"])}`);
  const remote = (n, disabled = false) => [n, { type: "remote", url: SERVERS[n], disabled }];
  w.put(".config/opencode/opencode.json", { $schema: "https://opencode.ai/config.json", mcp: { servers: Object.fromEntries([remote("github"), remote("linear"), remote("context7"), remote("supabase"), remote("notion", true)]) } });
  w.put(".fx/mcp.json", mcpJson(["github", "linear", "context7"]));

  usage(w);

  for (const [name, about, skills] of PROFILES) {
    const [title, description] = examples?.profiles[name] ?? [name, about];
    cli(home, ["profile", "save", "--about", description, title, ...skills]);
  }

  // History.
  cli(home, ["fix", "missing-rules-codex", "--apply"]);
  cli(home, ["add", "sql-queries", "claude", "--apply"]);
  cli(home, ["off", "seo-audit", "grok"]);
  cli(home, ["add", "meeting-notes", "claude", "--apply"]);
  cli(home, ["off", "docker-builds", "opencode"]);

  // A second machine shares the same private repository.
  const other = fresh(path.join(STATE, "studio"));
  const o = writer(other);
  agents(o, ["claude", "codex"]);
  o.put(".local/bin/gh", gh(hub), 0o755);
  o.put(".codex/config.toml", `model_reasoning_effort = "high"\n`);
  const when = (h) => fs.writeFileSync(path.join(hub, "when"), ago(h).toISOString().replace(/\.\d+Z$/, "Z"));
  when(24 * 6); sync(home);
  when(24 * 3); sync(other);
  o.put(".agents/skills/deploy-flags/SKILL.md", skillText("deploy-flags", "Add, roll out and clean up feature flags.", ["Default new flags to off.", "Name an owner and a removal date."]));
  o.put(".agents/skills/database-caching/SKILL.md", skillText("database-caching", "Choose cache keys and lifetimes, and clear stale entries.", ["Put the schema version in the key.", "Invalidate on write."]));
  when(5); sync(other);
  fs.rmSync(path.join(hub, "when"));
  w.put(".agents/skills/load-testing/SKILL.md", skillText("load-testing", "Plan and run a load test against staging.", ["Model realistic traffic.", "Ramp up gradually and stop at the error budget."]));

  // Spread the history over the past days.
  const data = w.at(process.platform === "darwin" ? "Library/Application Support/nikothine" : ".local/share/nikothine");
  const secs = (h) => Math.floor(ago(h).getTime() / 1000);
  const edit = (f, fn) => { if (fs.existsSync(f)) { const j = JSON.parse(fs.readFileSync(f, "utf8")); fn(j); fs.writeFileSync(f, JSON.stringify(j, null, 2)); } };
  const hours = [2, 20, 47, 75, 130];
  JSON.parse(cli(home, ["undo", "--json"])).forEach((r, i) =>
    edit(path.join(data, "changes", r.id, "change.json"), (j) => { j.at = secs(hours[i] ?? 150); }));
  edit(path.join(data, "cloud.json"), (j) => { if (j.last) j.last = secs(22); });
  console.log(home);
}

main();
