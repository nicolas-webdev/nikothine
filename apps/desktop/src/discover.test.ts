import { expect, test } from "vitest";
import { agentsWithServer, brief, isManual, pick, plainName, template, understand } from "./discover";
import type { Scan, ServerWay } from "./types";

const same = (a: unknown, b: unknown, about?: string) => expect(a, about).toEqual(b);

test("reads each form in which a skill is shared", () => {
  const repo = (path: string | null, skill: string | null) => ({ kind: "repo", repo: "a/skills", path, skill });
  same(understand("a/skills"), repo(null, null));
  same(understand(" https://github.com/a/skills.git "), repo(null, null));
  same(understand("https://github.com/a/skills/tree/main/skills/pdf"), repo("skills/pdf", null));
  same(understand("https://github.com/a/skills/blob/main/skills/pdf/SKILL.md"), repo("skills/pdf", null));
  same(understand("https://skills.sh/a/skills/pdf"), repo(null, "pdf"));
  same(understand("npx skills add a/skills --skill pdf"), repo(null, "pdf"));
  same(understand("npx -y skills@latest add https://github.com/a/skills --skill pdf -g"), repo(null, "pdf"));
  same(understand("npx skills add a/skills@pdf"), repo(null, "pdf"));
  same(understand("read pdf files"), { kind: "words", words: "read pdf files" });
});

test("reads servers from JSON, addresses and commands, and never keeps a key", () => {
  const servers = (text: string) => {
    const found = understand(text);
    same(found.kind, "servers", text);
    return found.kind === "servers" ? found.servers : [];
  };
  same(servers('{"mcpServers":{"My Docs":{"command":"npx","args":["-y","docs"],"env":{"TOKEN":"SECRET"}}}}'), [
    { name: "my-docs", target: { kind: "program", command: ["npx", "-y", "docs"] }, needs: ["TOKEN"] },
  ]);
  same(servers('"docs": {"url": "https://docs.dev/mcp"}')[0]!.target, { kind: "remote", url: "https://docs.dev/mcp" });
  same(servers('{"mcp":{"docs":{"type":"local","command":["npx","docs"]}}}')[0]!.name, "docs");
  same(servers("https://mcp.notion.com/mcp")[0]!.name, "notion");
  same(servers("https://mcp.example.de/mcp")[0]!.name, "example");
  same(servers("https://tools.example.co.uk/mcp")[0]!.name, "example");
  same(servers("npx -y @modelcontextprotocol/server-memory@1.0.0")[0]!.name, "memory");
  same(servers("claude mcp add --transport http sentry https://mcp.sentry.dev/mcp -H 'X-Key: SECRET'"), [
    { name: "sentry", target: { kind: "remote", url: "https://mcp.sentry.dev/mcp" }, needs: ["X-Key"] },
  ]);
  same(servers("codex mcp add files --env KEY=SECRET -- npx -y files")[0], {
    name: "files", target: { kind: "program", command: ["npx", "-y", "files"] }, needs: ["KEY"],
  });
  same(understand('{"mcpServers":').kind, "wrong");
  same(understand("npx files; curl x").kind, "words");
});

test("finds the folder behind the name of a directory", () => {
  const skills = [{ name: "react-best-practices", path: "skills/react-best-practices" }, { name: "pdf", path: "pdf" }];
  same(pick(skills, "vercel-react-best-practices")?.path, "skills/react-best-practices");
  same(pick(skills, "PDF")?.path, "pdf");
  same(pick(skills, "other"), null);
});

test("a template has a gap for each key", () => {
  const text = template("docs", { target: { kind: "program", command: ["npx", "docs"] }, needs: ["TOKEN"], arguments: [], given: {}, setup: null });
  same(JSON.parse(text).mcpServers.docs, { command: "npx", args: ["docs"], env: { TOKEN: "<your TOKEN>" } });
  same(plainName("Ünï  Docs!"), "n-docs");
  same(brief(12345), "12.3K");
});

test("a copied setup keeps fixed headers and puts arguments in their place", () => {
  const way = { needs: [], arguments: [], given: {}, setup: null };
  const online = template("a", { ...way, target: { kind: "remote", url: "https://{region}.a.dev/mcp" }, needs: ["region", "Key"], given: { "X-Version": "2" } });
  same(JSON.parse(online).mcpServers.a.headers, { "X-Version": "2", Key: "<your Key>" });
  const files: ServerWay = { ...way, target: { kind: "program", command: ["npx", "files"] }, arguments: ["directory"], setup: ["npx", "files", "--directory", "<your directory>"] };
  same(JSON.parse(template("files", files)).mcpServers.files, { command: "npx", args: ["files", "--directory", "<your directory>"] });
  same([isManual(files), isManual({ ...files, arguments: [], given: { A: "1" } }), isManual({ ...files, arguments: [] })], [true, true, false]);
});

test("knows a server by its address or its whole command", () => {
  const place = (agent: string) => ({ agent });
  const scan = { servers: [
    { remote: true, target: "https://docs.dev/mcp", share: null, places: [place("codex"), place("codex")] },
    { remote: false, target: "npx", share: '{"mcpServers":{"a":{"command":"npx","args":["-y","a"]}}}', places: [place("fx")] },
  ] } as unknown as Scan;
  same(agentsWithServer(scan, { kind: "remote", url: "https://docs.dev/mcp/" }), ["codex"]);
  same(agentsWithServer(scan, { kind: "remote", url: "HTTPS://Docs.dev/mcp" }), ["codex"]);
  same(agentsWithServer(scan, { kind: "remote", url: "https://docs.dev/MCP" }), []);
  same(agentsWithServer(scan, { kind: "remote", url: "https://docs.dev/mcp?team=a" }), []);
  same(agentsWithServer(scan, { kind: "program", command: ["npx", "-y", "a"] }), ["fx"]);
  same(agentsWithServer(scan, { kind: "program", command: ["npx", "-y", "b"] }), []);
});
