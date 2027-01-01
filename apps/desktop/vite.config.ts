import { execFile } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { type Plugin, defineConfig } from "vite";
import type { Action, AgentId } from "./src/types";

const COMMAND: Record<AgentId, string> = {
  claude_code: "claude",
  codex: "codex",
  grok: "grok",
  open_code: "opencode",
  antigravity: "agy",
  fx: "fx",
};

function words(action: Action, changes: boolean): string[] {
  if (action.do === "switch") return [action.on ? "on" : "off", action.skill, COMMAND[action.agent]];
  const last = changes ? "--apply" : "--json";
  if (action.do === "sync") return ["sync", action.skill, "--from", action.from, last];
  if (action.do === "delete") return ["delete", action.skill, action.path, last];
  const way = { link: [], copy: ["--copy"], move: ["--move"] }[action.way];
  return ["add", action.skill, COMMAND[action.agent], "--from", action.from, ...way, last];
}

/** Lets a normal browser show this Mac's data in development, read by the command. */
function cli(): Plugin {
  const command = (process.env.NIKOTHINE_DEV_HOME && process.env.NIKOTHINE_DEV_CLI) || fileURLToPath(new URL("../../target/release/nikothine", import.meta.url));
  const allowed = ["scan", "usage", "instructions", "fix", "undo", "preview", "change", "ask", "accept", "rpc", "status"];
  // These change nothing.
  const looks = [
    "profiles_list", "profiles_turn", "setup_export", "setup_preview", "ignored_read",
    "cloud_connection", "cloud_versions", "cloud_preview",
    "instruction_text", "shared_paths", "shared_source", "shared_preview",
    "audit", "preview_install", "preview_new_server", "preview_zapier", "gateway_status",
  ];
  // A copy of a home folder. Only there can the browser make and undo repairs.
  const copy = process.env.NIKOTHINE_DEV_HOME;
  const home = copy ? realpathSync(copy) : homedir();
  return {
    name: "nikothine-cli",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/cli/", (request, response) => {
        const { pathname, searchParams } = new URL(request.url ?? "", "http://localhost");
        const [name = "", method = ""] = pathname.slice(1).split("/");
        const folder = searchParams.get("folder");
        const id = searchParams.get("id");
        const changes = request.method === "POST";
        if (!allowed.includes(name) || (changes && !copy && !looks.includes(method))) {
          response.writeHead(404).end();
          return;
        }
        const reads = name === "ask" || name === "accept" || name === "rpc";
        const action = searchParams.get("action");
        const args = name === "rpc"
          ? ["rpc", method === "gateway_status" ? "gateway" : method]
          : reads
          ? ["ask", ...(name === "accept" ? ["--apply"] : [])]
          : action
          ? words(JSON.parse(action), changes)
          : changes
          ? [name, ...(name === "fix" ? ["--apply"] : []), "--", id ?? ""]
          : [name, "--json", ...(folder ? ["--", folder] : [])];
        const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
        // A fixture must not inherit the developer's own agent folders.
        if (copy) for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "GROK_HOME", "XDG_CONFIG_HOME", "OPENCODE_CONFIG_DIR"]) delete env[name];
        const child = execFile(command, args, { maxBuffer: 2 ** 26, env }, (error, stdout, stderr) => {
          response.writeHead(error ? 500 : 200, { "x-home": home });
          response.end(error ? stderr || error.message : changes && !reads ? "null" : stdout);
        });
        // Without a fixture home the browser may only look at the gateway.
        if (name === "rpc" && method === "gateway_status") child.stdin?.end(JSON.stringify({ op: "status" }));
        else if (reads && child.stdin) request.pipe(child.stdin);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwind(), cli()],
  define: { __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")).version) },
  clearScreen: false,
  server: { port: 5317, strictPort: true },
  build: { target: "safari16" },
});
