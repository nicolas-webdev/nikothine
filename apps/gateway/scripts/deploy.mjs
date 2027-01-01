#!/usr/bin/env node
// Deploys the nikothine gateway to your own Vercel account. Safe to run again.
//   node apps/gateway/scripts/deploy.mjs [--help]
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { accessSync, constants, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, join, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const GATEWAY = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = "apps/gateway";
const DEFAULT_PROJECT = "nikothine-gateway";
const SECRET = "GATEWAY_SECRET";
const OWNER = "GATEWAY_ADMIN_PASSWORD";
const PASSWORD = "GATEWAY_PASSWORD";

const HELP = `Deploy the nikothine gateway to your Vercel account.

Usage: node apps/gateway/scripts/deploy.mjs [options]

Creates or reuses a Vercel project, a private Blob store and the secrets, then deploys.
Run it again to update. An existing ${SECRET} is never replaced.

Options:
  --team <slug>            Vercel team to deploy to
  --project <name>         Vercel project name (default ${DEFAULT_PROJECT})
  --region <id>            Region for a new Blob store, such as fra1 (default iad1)
  --origin <https://...>   Address to use for the gateway instead of the one Vercel reports
  -y, --yes                Don't ask questions; use defaults for anything not given
  --dry-run                Show what would happen without changing anything
  --no-open                Don't open or print a sign-in link afterwards
  --print-link             Print a one-time sign-in link instead of opening it
                           (always the case outside macOS)
  --owner-key-file <path>  Write a new owner key to this new file instead of showing it
  --rotate-owner-key       Replace an existing owner key. This also removes passkeys
                           and the personal password and signs everyone out
  -h, --help               Show this help

Needs a current Vercel CLI (npm i -g vercel@latest). VERCEL_TOKEN works for automation.`;

class Stop extends Error {}
const stop = (m) => {
  throw new Stop(m);
};

const NAME = /^[a-z0-9][a-z0-9._-]{0,99}$/;
const SCOPE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;

function findOnPath(cmd, env, extra = []) {
  for (const dir of [...(env.PATH ?? "").split(delimiter), ...extra]) {
    if (!dir) continue;
    const p = join(dir, cmd);
    try {
      accessSync(p, constants.X_OK);
      return p;
    } catch {}
  }
  return null;
}

function exec(cmd, args, { input, env, cwd, inherit = false, timeout } = {}) {
  return new Promise((ok) => {
    const c = spawn(cmd, args, { env, cwd, stdio: inherit ? "inherit" : ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = timeout ? setTimeout(() => c.kill("SIGTERM"), timeout) : null;
    c.stdout?.on("data", (d) => (out += d));
    c.stderr?.on("data", (d) => (err += d));
    c.on("error", (e) => {
      clearTimeout(timer);
      ok({ code: 127, out, err: e.message });
    });
    c.on("close", (code) => {
      clearTimeout(timer);
      ok({ code: code ?? 1, out, err });
    });
    if (c.stdin) {
      c.stdin.on("error", () => {});
      c.stdin.end(input ?? "");
    }
  });
}

function parseJson(text) {
  const t = text.trim();
  for (const s of [t, t.slice(Math.max(0, t.search(/[[{]/)))]) {
    try {
      return JSON.parse(s);
    } catch {}
  }
  return null;
}

const clean = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").trim();

function httpsOrigin(v, what) {
  let u;
  try {
    u = new URL(/^https?:\/\//.test(v) ? v : `https://${v}`);
  } catch {
    stop(`${what} is not a valid address.`);
  }
  if (u.protocol !== "https:" || u.username || u.password) stop(`${what} must be an https:// address.`);
  return u.origin;
}

const generate = () => randomBytes(32).toString("base64url");

/** Copies only what the build needs, keeping the monorepo layout unless `flat`. */
function stage(dir, flat = false) {
  const repo = resolve(GATEWAY, "../..");
  const skip = new Set(["node_modules", ".vercel", "dist", "data", ".git", ".DS_Store"]);
  cpSync(GATEWAY, flat ? dir : join(dir, ROOT), {
    recursive: true,
    filter: (src) => {
      const top = relative(GATEWAY, src).split(sep)[0];
      return !skip.has(top) && !basename(src).startsWith(".env") && !/\.sqlite/.test(src);
    },
  });
  // Run from a standalone copy, such as one the Deploy Button made.
  if (flat || !GATEWAY.endsWith(join("apps", "gateway")) || !existsSync(join(repo, "pnpm-workspace.yaml"))) return;
  for (const f of ["pnpm-workspace.yaml", "pnpm-lock.yaml", "package.json", ".npmrc"]) if (existsSync(join(repo, f))) cpSync(join(repo, f), join(dir, f));
  // Other workspace members stay known to pnpm without being uploaded in full.
  const apps = join(repo, "apps");
  if (existsSync(apps))
    for (const a of readdirSync(apps)) {
      const pkg = join(apps, a, "package.json");
      if (a === "gateway" || !existsSync(pkg)) continue;
      mkdirSync(join(dir, "apps", a), { recursive: true });
      cpSync(pkg, join(dir, "apps", a, "package.json"));
    }
}

export async function main(argv, deps = {}) {
  const env = { ...(deps.env ?? process.env) };
  const platform = deps.platform ?? process.platform;
  const http = deps.fetch ?? fetch;
  const wait = deps.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const secrets = [];
  const scrub = (s) => secrets.reduce((t, x) => t.split(x).join("[hidden]"), String(s));
  const write = deps.log ?? ((s) => console.log(s));
  const writeErr = deps.error ?? ((s) => console.error(s));
  const say = (s = "") => write(scrub(s));
  const step = (s) => say(`✓ ${s}`);

  let opts;
  try {
    opts = parseArgs({
      args: argv,
      options: {
        team: { type: "string" }, scope: { type: "string" }, project: { type: "string" }, region: { type: "string" }, origin: { type: "string" },
        yes: { type: "boolean", short: "y" }, "non-interactive": { type: "boolean" }, "dry-run": { type: "boolean" }, "no-open": { type: "boolean" },
        "print-link": { type: "boolean" }, "owner-key-file": { type: "string" }, "rotate-owner-key": { type: "boolean" }, help: { type: "boolean", short: "h" },
      },
    }).values;
  } catch (e) {
    writeErr(`${e.message}\nRun with --help to see the options.`);
    return 2;
  }
  if (opts.help) {
    say(HELP);
    return 0;
  }

  const dry = !!opts["dry-run"];
  const tty = deps.interactive ?? (!!process.stdin.isTTY && !!process.stdout.isTTY);
  const interactive = tty && !opts.yes && !opts["non-interactive"];
  const ask = deps.ask ?? (async (q) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    try {
      return (await rl.question(q)).trim();
    } finally {
      rl.close();
    }
  });
  const confirm = async (q, def = true) => {
    const a = (await ask(`${q} ${def ? "[Y/n]" : "[y/N]"} `)).toLowerCase();
    return a ? a.startsWith("y") : def;
  };

  let work = null;
  let ownerKey = null; // Set once a new key may be live on Vercel.
  let handedOver = false;
  let url = null;

  const showKey = (where) => {
    handedOver = true;
    write([
      "",
      "Your owner key (shown only this once):",
      "",
      `  ${ownerKey}`,
      "",
      "Save it in your password manager now. Vercel won't show it again.",
      `It is the value of ${OWNER} and always gets you back in.`,
      `To sign in with \`nikothine gateway login\`, store it with:`,
      `  nikothine gateway owner save ${where ?? "<your gateway address>"}`,
      "",
    ].join("\n"));
  };
  const keepKey = (where) => {
    const file = opts["owner-key-file"];
    if (!file) return showKey(where);
    try {
      writeFileSync(resolve(file), `${ownerKey}\n`, { mode: 0o600, flag: "wx" });
      handedOver = true;
      step(`Wrote the owner key to ${file}. Move it somewhere safe.`);
    } catch (e) {
      say(`Couldn't write ${file} (${e.code ?? "error"}).`);
      showKey(where);
    }
  };

  const rescue = () => {
    if (!ownerKey || handedOver) return;
    writeErr("A new owner key was set before this stopped. Keep it; running the script again won't replace it.");
    keepKey(url);
  };
  const interrupted = () => {
    writeErr("\nStopped.");
    rescue();
    if (work) rmSync(work, { recursive: true, force: true });
    process.exit(130);
  };
  if (!deps.log) process.once("SIGINT", interrupted);

  try {
    if (!tty && !opts.yes && !opts["non-interactive"] && !dry) stop("This isn't an interactive terminal. Pass --yes, and --team and --project if needed. See --help.");
    let team = opts.team ?? opts.scope;
    if (team !== undefined && !SCOPE.test(team)) stop("--team must be a Vercel team slug or ID.");
    if (opts.project !== undefined && !NAME.test(opts.project)) stop("--project may contain lowercase letters, digits, '.', '_' and '-'.");
    if (opts.region !== undefined && !/^[a-z]{3}\d$/.test(opts.region)) stop("--region must be a Vercel region such as fra1.");
    const fixed = opts.origin ? httpsOrigin(opts.origin, "--origin") : null;
    if (opts["owner-key-file"] && existsSync(resolve(opts["owner-key-file"]))) stop(`${opts["owner-key-file"]} already exists. Choose a new file.`);

    const bin = findOnPath("vercel", env);
    if (!bin) stop("The Vercel CLI isn't installed. Install it with `npm i -g vercel@latest`, then run this again.");
    // These would silently point the CLI at another project.
    for (const k of ["VERCEL_ORG_ID", "VERCEL_PROJECT_ID"]) delete env[k];
    env.NO_COLOR = "1";
    work = realpathSync(mkdtempSync(join(tmpdir(), "nikothine-deploy-")));

    const vc = (args, o = {}) => exec(bin, [...args, ...(team && !o.global ? ["--scope", team] : []), "--non-interactive"], { env, cwd: work, input: o.input });
    const why = (r) => {
      const j = parseJson(r.out) ?? parseJson(r.err);
      const m = j?.message ?? clean(r.err || r.out).split("\n").slice(-6).join("\n");
      return /unknown or unexpected option|unknown command|unknown subcommand/i.test(m) ? `${m}\nUpdate the Vercel CLI with \`npm i -g vercel@latest\`.` : m || `exit code ${r.code}`;
    };
    const must = async (args, what, o) => {
      const r = await vc(args, o);
      if (r.code !== 0) stop(`${what} failed: ${why(r)}`);
      return r;
    };
    const json = async (args, what, o) => {
      const r = await must([...args, "--json"], what, o);
      return parseJson(r.out) ?? stop(`${what} returned something unexpected. Update the Vercel CLI with \`npm i -g vercel@latest\`.`);
    };
    const change = async (args, what, o) => {
      if (dry) return say(`  would run: vercel ${args.join(" ")}`), { code: 0, out: "", err: "" };
      return must(args, what, o);
    };

    if (dry) say("Dry run. Nothing will be changed.\n");

    // ---- login ----
    let me = await vc(["whoami", "--json"], { global: true });
    if (me.code !== 0) {
      if (!interactive || dry) stop("You aren't signed in to Vercel. Run `vercel login` (or set VERCEL_TOKEN), then run this again.");
      say("Sign in to Vercel to continue.");
      await exec(bin, ["login"], { env, cwd: work, inherit: true });
      me = await must(["whoami", "--json"], "Signing in to Vercel", { global: true });
    }
    const who = parseJson(me.out);
    step(`Signed in to Vercel${who?.username ? ` as ${who.username}` : ""}`);

    // ---- team ----
    const listed = await json(["teams", "list", "--limit", "100"], "Listing Vercel teams", { global: true });
    const teams = Array.isArray(listed) ? listed : listed.teams ?? [];
    let chosen;
    if (team) {
      chosen = teams.find((t) => t.slug === team || t.id === team);
      if (!chosen && teams.length) stop(`No Vercel team "${team}". Available: ${teams.map((t) => t.slug).join(", ")}.`);
    } else if (teams.length === 1) chosen = teams[0];
    else if (teams.length > 1) {
      const def = Math.max(0, teams.findIndex((t) => t.current));
      if (!interactive) {
        if (!teams[def].current && !dry) stop(`Choose a team with --team. Available: ${teams.map((t) => t.slug).join(", ")}.`);
        chosen = teams[def];
      } else {
        say("\nWhich Vercel team should host the gateway?");
        teams.forEach((t, i) => say(`  ${i + 1}. ${t.name ?? t.slug} (${t.slug})${t.plan ? `, ${t.plan}` : ""}`));
        for (;;) {
          const a = await ask(`Team [${def + 1}]: `);
          chosen = a ? teams.find((t, i) => String(i + 1) === a || t.slug === a) : teams[def];
          if (chosen) break;
          say("Enter a number from the list.");
        }
      }
    } else stop("No Vercel team was found for this account. Pass --team <slug>.");
    if (chosen) team = chosen.slug ?? chosen.id;
    step(`Team: ${team}`);
    if (chosen?.plan === "hobby") say("  Note: Hobby includes few Blob operations a month. Use Pro for regular use.");

    // ---- project ----
    const inspect = async (name) => {
      const r = await vc(["project", "inspect", name, "--json"]);
      const j = parseJson(r.out) ?? parseJson(r.err);
      if (r.code === 0 && j?.id) return j;
      if (j?.reason === "project_not_found" || j?.reason === "not_found" || (r.code !== 0 && /not found|there is no project/i.test(why(r)))) return null;
      stop(`Looking up project ${name} failed: ${why(r)}`);
    };
    const readEnv = async (id) => {
      const j = await json(["env", "list", "--project", id, "--environment", "production"], "Reading environment variables");
      const list = Array.isArray(j) ? j : j.envs;
      // Guessing here could hide an existing secret.
      if (!Array.isArray(list)) stop("Couldn't read the list of environment variables. Nothing was changed.");
      return new Set(list.filter((e) => !e.target || [].concat(e.target).includes("production")).map((e) => e.key));
    };

    let project = opts.project;
    if (!project) {
      project = DEFAULT_PROJECT;
      if (interactive) {
        const j = await json(["project", "list", "--query", "gateway", "--limit", "10"], "Listing projects");
        const names = (j.projects ?? []).map((p) => p.name);
        if (names.length) say(`\nProjects that may be gateways: ${names.join(", ")}`);
        for (;;) {
          const a = (await ask(`Project name [${DEFAULT_PROJECT}]: `)) || DEFAULT_PROJECT;
          if (NAME.test(a)) {
            project = a;
            break;
          }
          say("Use lowercase letters, digits and dashes.");
        }
      }
    }

    let info = await inspect(project);
    let vars = info ? await readEnv(info.id) : new Set();
    // A project made with the Deploy Button: its own repository, a chosen password, and a secret kept in storage.
    const byPassword = vars.has(PASSWORD);
    let flat = false;
    if (info) {
      const root = (info.rootDirectory ?? "").replace(/^\.\/?|\/$/g, "");
      const ours = vars.has(SECRET) || vars.has(OWNER) || byPassword;
      flat = !root && byPassword;
      if (root !== ROOT && !flat) {
        let deployed = false;
        if (!root && !ours) {
          const j = await json(["project", "list", "--query", project, "--limit", "100"], "Listing projects");
          deployed = (j.projects ?? []).some((p) => p.id === info.id && /^https?:/.test(p.latestProductionUrl ?? ""));
        }
        if (root || deployed) stop(`The Vercel project "${project}" already exists and doesn't look like a gateway (root directory: ${root || "repository root"}). Choose another name with --project.`);
      }
      step(`Using existing project ${project}`);
    } else say(`Project ${project} will be created.`);

    if (interactive && !dry) {
      if (!(await confirm(`${info ? "Update" : "Create and deploy"} ${project} in ${team}?`))) stop("Cancelled. Nothing was changed.");
      if (opts["rotate-owner-key"] && vars.has(OWNER) && !(await confirm("Replacing the owner key removes your passkeys and personal password. Continue?", false))) stop("Cancelled. Nothing was changed.");
    }

    const settings = ["--root-directory", ROOT, "--framework", "other", "--source-files-outside-root-directory"];
    if (!info) {
      await change(["project", "create", project], "Creating the project");
      info = dry ? { id: project, rootDirectory: null } : (await inspect(project)) ?? stop(`Project ${project} was created but can't be found.`);
      if (!dry) step(`Created project ${project}`);
    }
    if (info.rootDirectory !== ROOT && !flat) {
      await change(["project", "update", info.id, ...settings], "Setting the root directory");
      if (!dry) step(`Root directory set to ${ROOT}`);
    }
    const id = info.id;
    const exists = !(dry && id === project);

    // ---- storage ----
    const hasBlob = () => vars.has("BLOB_STORE_ID") || vars.has("BLOB_READ_WRITE_TOKEN");
    const stores = async () => (await json(["blob", "list-stores", "--all"], "Listing Blob stores")).stores ?? [];
    if (hasBlob()) {
      if (!vars.has(SECRET) && !byPassword) {
        const full = (await stores()).find((s) => (s.projects ?? []).some((p) => p.id === id) && s.count > 0);
        if (full) stop(`The Blob store ${full.name} holds data but ${SECRET} is missing. Restore the original ${SECRET} in the project's environment variables, or empty the store to start over. Nothing was changed.`);
      }
      step("Blob store is connected");
    } else {
      const all = await stores();
      const linked = all.find((s) => (s.projects ?? []).some((p) => p.id === id));
      if (linked) stop(`The Blob store ${linked.name} is connected to ${project} but provides no BLOB_STORE_ID for Production. Connect it to Production without a custom prefix in Vercel, then run this again.`);
      const name = `${project}-store`.slice(0, 100);
      // Left over from an interrupted run.
      let store = all.find((s) => s.name === name && !(s.projects ?? []).length && !s.count);
      if (!store) {
        const r = await change(["storage", "create", name, "--type", "blob", "--access", "private", ...(opts.region ? ["--region", opts.region] : []), "--json"], "Creating the Blob store");
        store = dry ? { id: name } : parseJson(r.out)?.store ?? (await stores()).find((s) => s.name === name);
        if (!store?.id) stop("The Blob store was created but its ID wasn't returned. Run this again.");
      }
      await change(["storage", "connect", store.id, "--project", id, "--environment", "production", "--yes"], "Connecting the Blob store");
      if (!dry) {
        vars = await readEnv(id);
        if (!hasBlob()) stop("The Blob store is connected, but the project has no BLOB_STORE_ID yet. Wait a moment and run this again.");
        step(`Private Blob store ${name} connected to Production`);
      }
    }

    // ---- secrets ----
    // Never --force for GATEWAY_SECRET: Vercel itself then refuses to replace an existing one.
    const add = (k, v, kind, o = {}) => change(["env", "add", k, "--environment", "production", "--project", id, kind, "--yes", ...(o.force ? ["--force"] : [])], `Setting ${k}`, { input: v });
    if (vars.has(SECRET)) step(`Kept the existing ${SECRET}`);
    else if (byPassword) step("The gateway keeps its own secret in storage");
    else {
      const v = generate();
      secrets.push(v);
      await add(SECRET, v, "--sensitive");
      if (!dry) step(`Generated ${SECRET}`);
    }
    const passwordOnly = byPassword && !vars.has(OWNER) && !opts["rotate-owner-key"];
    if (passwordOnly) step(`Kept the existing password (${PASSWORD})`);
    else if (vars.has(OWNER) && !opts["rotate-owner-key"]) step(`Kept the existing owner key (${OWNER})`);
    else {
      const v = generate();
      secrets.push(v);
      const force = vars.has(OWNER);
      if (dry) await add(OWNER, v, "--sensitive", { force });
      else {
        const r = await vc(["env", "add", OWNER, "--environment", "production", "--project", id, "--sensitive", "--yes", ...(force ? ["--force"] : [])], { input: v });
        if (r.code !== 0) {
          // The write may have landed anyway. Don't lose the key if it might be live.
          const now = await readEnv(id).catch(() => null);
          if (!/already exists/i.test(why(r)) && (force || !now || now.has(OWNER))) ownerKey = v;
          stop(`Setting ${OWNER} failed: ${why(r)}`);
        }
        ownerKey = v;
        step(`Generated ${force ? "a new" : "an"} owner key (${OWNER})`);
      }
    }
    for (const [k, v] of [["GATEWAY_VERCEL_PROJECT", project], ["GATEWAY_VERCEL_TEAM", team]])
      if (!vars.has(k) && !byPassword && SCOPE.test(v)) await add(k, v, "--no-sensitive");

    // ---- deploy ----
    const deployArgs = ["deploy", "--prod", "--yes", "--project", id, "--json"];
    if (dry) {
      await change(deployArgs, "");
      say(`\n${passwordOnly ? `You keep signing in with ${PASSWORD}.` : exists && vars.has(OWNER) && !opts["rotate-owner-key"] ? "Your owner key stays as it is." : platform === "darwin" ? "The new owner key would be saved in your Keychain through `nikothine gateway owner save`, or shown once." : "The new owner key would be shown once."}`);
      say("Dry run finished. Nothing was changed.");
      return 0;
    }
    stage(work, flat);
    say("Deploying. Vercel runs the tests and builds the gateway, which takes a minute or two…");
    const d = await must(deployArgs, "Deploying");
    const dj = parseJson(d.out);
    let dep = dj?.deployment ?? dj ?? {};
    const target = dep.id ?? dep.url ?? /https:\/\/[^\s"']+/.exec(d.out)?.[0];
    if (!target) stop("Vercel didn't report a deployment address.");
    if (dep.readyState !== "READY" || (!dep.productionUrl && !fixed)) {
      const seen = await json(["inspect", target, "--wait", "--timeout", "15m"], "Waiting for the deployment");
      if (seen.readyState && seen.readyState !== "READY") stop(`The deployment ended in state ${seen.readyState}. See \`vercel inspect ${target} --logs --scope ${team}\`.`);
      const alias = (seen.aliases ?? seen.alias ?? [])[0];
      dep = { ...dep, url: dep.url ?? seen.url, productionUrl: dep.productionUrl ?? alias };
    }
    if (!fixed && !dep.productionUrl) stop(`The deployment has no production address yet. Check it with \`vercel inspect ${target} --scope ${team}\` and run this again with --origin.`);
    url = fixed ?? httpsOrigin(dep.productionUrl, "The production address");

    // ---- wait until the gateway answers ----
    let last = "no answer";
    let up = false;
    for (let i = 0; i < 20 && !up; i++) {
      if (i) await wait(3000);
      try {
        // With two domains, pages on the MCP host redirect to the dashboard.
        const page = await http(`${url}/signin`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
        const to = page.headers.get("location");
        if (page.status === 302 && to) url = httpsOrigin(to, "The dashboard address");
        const r = await http(`${url}/.well-known/oauth-authorization-server`, { redirect: "manual", signal: AbortSignal.timeout(10_000) });
        const body = await r.json().catch(() => null);
        if (r.status === 200 && body?.issuer) {
          up = true;
          if (typeof body.issuer === "string" && body.issuer.startsWith("https://")) url = httpsOrigin(body.issuer, "The dashboard address");
        } else last = body?.error === "not_configured" ? "the gateway reports that it isn't configured" : r.status === 401 || r.status === 403 || (r.status >= 300 && r.status < 400) ? "Vercel Deployment Protection seems to block it" : `HTTP ${r.status}`;
      } catch (e) {
        if (e instanceof Stop) throw e;
        last = "no answer";
      }
    }
    if (!up) stop(`${url} isn't serving the gateway (${last}). Open it in a browser to see why, then run this again.`);
    step("The gateway is running");
    say(`\nYour gateway: ${url}\n`);

    // ---- owner key ----
    const home = env.HOME || homedir();
    const cli = findOnPath("nikothine", env, deps.cliDirs ?? [join(home, ".local/bin"), join(home, ".cargo/bin")]);
    let saved = false;
    if (ownerKey) {
      if (platform === "darwin" && cli && !opts["owner-key-file"]) {
        const r = await exec(cli, ["gateway", "owner", "save", url], { env, input: `${ownerKey}\n`, timeout: 120_000 });
        if (r.code === 0) {
          saved = handedOver = true;
          step("Saved the owner key in your Keychain. `nikothine gateway login` signs you in from now on.");
        } else say(`nikothine couldn't save the owner key: ${clean(r.err || r.out).split("\n")[0] || `exit code ${r.code}`}`);
      }
      if (!saved) {
        keepKey(url);
        if (interactive && !opts["owner-key-file"]) await ask("Press Enter once you have saved the key. ");
      }
    } else if (passwordOnly) say(`Sign in with your ${PASSWORD}. Add --rotate-owner-key to also create an owner key; that signs everyone out and removes passkeys.`);
    else say("The owner key is unchanged. If you lost it, run this again with --rotate-owner-key.");

    say(`Connect a computer with: nikothine gateway connect ${url}`);

    // ---- sign in ----
    // Elsewhere the opener's arguments, and so the ticket, are readable by other local users.
    const mac = platform === "darwin";
    const opener = deps.open ?? (async (u) => (await exec("open", [u], { env, timeout: 15_000 })).code === 0);
    const print = !!opts["print-link"] || (!mac && !opts["no-open"]);
    // On a rerun only nikothine holds the key, and it may ask for Touch ID.
    if (passwordOnly) say(`To sign in, open ${url}`);
    else if (opts["print-link"] || (!opts["no-open"] && (ownerKey || (interactive && mac)))) {
      if (ownerKey) {
        let link = null;
        try {
          const r = await http(`${url}/api/owner/link`, { method: "POST", redirect: "error", headers: { "content-type": "application/json" }, body: JSON.stringify({ key: ownerKey }), signal: AbortSignal.timeout(15_000) });
          const j = r.ok ? await r.json() : null;
          if (typeof j?.url === "string" && j.url.startsWith(`${url}/signin#`)) link = j.url;
        } catch {}
        if (!link) say(`Couldn't get a sign-in link. Open ${url} and sign in with the owner key.`);
        else if (!print && (await opener(link))) step("Opened the dashboard in your browser. Add a passkey there for next time.");
        else write(`Open this link within 60 seconds to sign in. It works once.\n${link}`);
      } else if (cli) {
        const r = await exec(cli, ["gateway", "login", url, ...(print ? ["--no-open"] : [])], { env, timeout: 120_000 });
        if (r.code === 0) write(clean(r.out));
        else say(`To sign in, open ${url}`);
      } else say(`To sign in, open ${url}`);
    } else if (!ownerKey) say(`To sign in, run \`nikothine gateway login ${url}\` or open ${url}`);
    return 0;
  } catch (e) {
    writeErr(`\n${scrub(e instanceof Stop ? e.message : `Unexpected error: ${e?.message ?? e}`)}`);
    rescue();
    return 1;
  } finally {
    process.off("SIGINT", interrupted);
    if (work) rmSync(work, { recursive: true, force: true });
  }
}

const entry = process.argv[1] && existsSync(process.argv[1]) ? pathToFileURL(realpathSync(process.argv[1])).href : "";
if (entry === import.meta.url) process.exitCode = await main(process.argv.slice(2));
