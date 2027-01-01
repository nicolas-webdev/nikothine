// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { MachineContext, type Api } from "../api";
import type { Data } from "../app";
import type { Destination, Server } from "../types";
import { McpScreen } from "./mcp";

const server: Server = {
  name: "notion",
  target: "https://mcp.notion.com/mcp",
  remote: true,
  needs: [],
  add: [],
  identity_hash: "notion-fixture",
  share: null,
  zapier: false,
  places: [
    { agent: "codex", name: "notion", path: "/fixture/.codex/config.toml", on: true, from: { kind: "settings" }, editable: true, login: null, connection_test: "notion" },
    { agent: "claude_code", name: "notion", path: "/fixture/.claude.json", on: true, from: { kind: "settings" }, editable: false, login: null, connection_test: "notion" },
  ],
};
const data = {
  home: "/fixture",
  changes: { busy: false },
  scan: {
    agents: [{ id: "codex", name: "Codex" }, { id: "claude_code", name: "Claude Code" }],
    problems: [],
    servers: [server],
  },
} as unknown as Data;

afterEach(() => vi.unstubAllGlobals());

test("connector access is shown per agent and machine and only an explicit click tests it", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const local = vi.fn<Api["connectorAccess"]>()
    .mockResolvedValueOnce("working")
    .mockResolvedValueOnce("expired")
    .mockResolvedValueOnce("revoked")
    .mockResolvedValueOnce("rejected")
    .mockRejectedValueOnce("private-helper-output");
  const remote = vi.fn<Api["connectorAccess"]>().mockResolvedValue("unknown");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (session: number, api: Api["connectorAccess"], destination: Destination | null, filter?: string) =>
    act(() => {
      root.render(
        <MachineContext.Provider key={session} value={{ session, api: { connectorAccess: api } as Api, destination }}>
          <McpScreen data={data} filter={filter} />
        </MachineContext.Provider>,
      );
    });
  const button = (agent: string) => host.querySelector<HTMLButtonElement>(`button[aria-label="Test notion connection in ${agent}"]`)!;
  const status = (agent: string) => button(agent).parentElement!.querySelector('[role="status"]')!.textContent;
  const click = (agent: string) => act(async () => { button(agent).click(); });

  try {
    show(0, local, null);
    act(() => { host.querySelector("summary")!.click(); });
    expect(local).not.toHaveBeenCalled();
    expect(status("Codex")).toContain("Registered · Not tested");
    expect(status("Claude Code")).toContain("Registered · Not tested");

    await click("Codex");
    expect(local).toHaveBeenCalledExactlyOnceWith("codex", "notion", "notion");
    expect(status("Codex")).toContain("Working");
    expect(status("Claude Code")).toContain("Registered · Not tested");

    const transitions = [
      ["Claude Code", "Expired"], ["Codex", "Revoked"], ["Claude Code", "Access rejected"], ["Codex", "Unknown"],
    ] as const;
    for (const [agent, state] of transitions) {
      await click(agent);
      expect(status(agent)).toContain(state);
    }
    expect(local).toHaveBeenCalledTimes(5);
    expect(host.textContent).not.toContain("private-helper-output");
    expect(status("Codex")).toContain("Check failed");

    for (const [result, label, guidance] of [
      ["missing_credential", "Token missing", "environment variable"],
      ["invalid_credential", "Invalid token format", "No token was sent"],
      ["authentication_required", "Authentication required", "sign-in method"],
      ["forbidden", "Access forbidden", "permissions"],
      ["unreachable", "Server unreachable", "VPN"],
      ["unavailable", "Service unavailable", "Try again later"],
      ["unsupported", "Check unavailable", "Refresh the registration"],
      ["unexpected_response", "Unexpected reply", "endpoint"],
    ] as const) {
      local.mockResolvedValueOnce(result);
      await click("Codex");
      expect(status("Codex")).toContain(label);
      expect(button("Codex").parentElement!.textContent).toContain(guidance);
      expect(status("Claude Code")).toContain("Access rejected");
    }

    show(1, remote, { host: "fixture-two", port: null }, "codex");
    expect(host.textContent).toContain("fixture-two");
    expect(remote).not.toHaveBeenCalled();
    expect(status("Codex")).toContain("Registered · Not tested");
    await click("Codex");
    expect(remote).toHaveBeenCalledExactlyOnceWith("codex", "notion", "notion");
    expect(status("Codex")).toContain("Unknown");
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});

test("unsupported checks explain why", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const connectorAccess = vi.fn<Api["connectorAccess"]>();
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (destination: Destination | null, change: Partial<Server>) => act(() => {
    const fixture = { ...data, scan: { ...data.scan, servers: [{ ...server, ...change }] } };
    root.render(
      <MachineContext.Provider value={{ session: destination ? 1 : 0, api: { connectorAccess } as unknown as Api, destination }}>
        <McpScreen data={fixture} filter={undefined} />
      </MachineContext.Provider>,
    );
  });
  const places = server.places.map((p, index) => ({ ...p, on: index === 0, connection_test: undefined }));
  try {
    show(null, { places });
    expect(host.textContent).toContain("Server is off");
    expect(host.querySelector('button[aria-label^="Test "]')).toBeNull();
    show(null, { places: [{ ...places[1]!, agent: "grok" }] });
    expect(host.textContent).toContain("Only Codex and Claude Code");
    expect(host.textContent).not.toContain("Server is off");
    for (const destination of [null, { host: "other-mac", port: null }]) {
      show(destination, { remote: false, target: "private-program", needs: ["FIXTURE_KEY"], places });
      expect(host.textContent).toContain("Local commands");
      expect(host.textContent).toContain("FIXTURE_KEY");
    }
    expect(connectorAccess).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
