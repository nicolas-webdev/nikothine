// A stand-in for the Vercel CLI. State lives in $FAKE_STATE.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const file = process.env.FAKE_STATE;
const s = JSON.parse(readFileSync(file, "utf8"));
const args = process.argv.slice(2);
const input = readFileSync(0, "utf8");
s.calls.push({ args, input });
const save = () => writeFileSync(file, JSON.stringify(s));
const out = (v, code = 0) => {
  save();
  process.stdout.write(typeof v === "string" ? v : JSON.stringify(v));
  process.exit(code);
};
const fail = (reason, message) => out({ status: "error", reason, message }, 1);
const flag = (f) => (args.includes(f) ? args[args.indexOf(f) + 1] : undefined);
const cmd = args.slice(0, 2).join(" ");
const proj = (x) => s.projects.find((p) => p.id === x || p.name === x);

// Only flags that `vercel <command> --help` lists.
const allowed = {
  "whoami": ["--json"],
  "teams list": ["--json", "--limit"],
  "project list": ["--json", "--query", "--limit"],
  "project inspect": ["--json"],
  "project create": [],
  "project update": ["--root-directory", "--framework", "--source-files-outside-root-directory"],
  "env list": ["--json", "--project", "--environment"],
  "env add": ["--environment", "--project", "--sensitive", "--no-sensitive", "--yes", "--force"],
  "blob list-stores": ["--all", "--json"],
  "storage create": ["--type", "--access", "--region", "--json"],
  "storage connect": ["--project", "--environment", "--yes"],
  "deploy": ["--prod", "--yes", "--project", "--json"],
  "inspect": ["--wait", "--timeout", "--json"],
};
const name = allowed[cmd] ? cmd : args[0];
if (!allowed[name]) fail("unknown_command", `unknown command ${cmd}`);
for (const a of args) if (a.startsWith("-") && !["--scope", "--non-interactive", ...allowed[name]].includes(a)) fail("unknown_option", `unknown or unexpected option: ${a}`);
if (s.fail === name) fail("api_error", `boom ${input}`);

if (name === "whoami") s.loggedOut ? fail("login_required", "Log in") : out({ username: "alex", team: null });
if (name === "teams list") out({ teams: s.teams });
if (!flag("--scope")) fail("missing_scope", "Provide --scope explicitly.");

switch (name) {
  case "project list":
    out({ projects: s.projects.map((p) => ({ id: p.id, name: p.name, latestProductionUrl: p.deployed ? `https://${p.name}.vercel.app` : "--" })) });
  case "project inspect": {
    const p = proj(args[2]) ?? fail("project_not_found", "There is no project");
    out({ id: p.id, name: p.name, rootDirectory: p.rootDirectory ?? null });
  }
  case "project create":
    s.projects.push({ id: `prj_${s.projects.length + 1}`, name: args[2], rootDirectory: null, env: {} });
    out("Success!");
  case "project update":
    proj(args[2]).rootDirectory = flag("--root-directory");
    out("Updated");
  case "env list":
    if (s.oddEnv) out({ something: [] });
    out({ envs: Object.keys(proj(flag("--project")).env).map((key) => ({ key, target: ["production"] })) });
  case "env add": {
    const p = proj(flag("--project"));
    if (flag("--environment") !== "production" || !input) fail("missing_value", "no value");
    if (p.env[args[2]] && !args.includes("--force")) fail("conflict", "already exists");
    p.env[args[2]] = input;
    out("Added");
  }
  case "blob list-stores":
    out({ stores: s.stores });
  case "storage create": {
    const store = { id: `store_${s.stores.length + 1}`, name: args[2], access: flag("--access"), region: flag("--region") ?? "iad1", count: 0, projects: [] };
    s.stores.push(store);
    out({ status: "ok", store });
  }
  case "storage connect": {
    const p = proj(flag("--project"));
    const store = s.stores.find((x) => x.id === args[2]);
    store.projects.push({ id: p.id, name: p.name });
    store.env = flag("--environment");
    p.env.BLOB_STORE_ID = store.id;
    out("Connected");
  }
  case "deploy": {
    const p = proj(flag("--project"));
    const dir = join(process.cwd(), p.rootDirectory ?? "");
    if (!existsSync(join(dir, "vercel.json"))) fail("root_directory_not_found", "no root");
    if (existsSync(join(dir, "node_modules")) || existsSync(join(dir, ".vercel"))) fail("junk", "uploaded build output");
    p.deployed = (p.deployed ?? 0) + 1;
    out({ status: "ok", deployment: { id: "dpl_1", url: `https://${p.name}-abc.vercel.app`, productionUrl: s.slow ? null : `https://${p.name}.vercel.app`, readyState: s.slow ? "BUILDING" : "READY" } });
  }
  case "inspect":
    out({ id: "dpl_1", readyState: "READY", aliases: [`${s.projects[0].name}.vercel.app`] });
}
