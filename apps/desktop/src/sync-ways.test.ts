import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import { SyncWays } from "./screens/sync-ways";
import { agentComparison } from "./sync";

vi.mock("./api", () => ({ useMachine: () => ({ destination: null }) }));

const comparison = agentComparison({ agents: [], unsupported: [], skills: [], servers: [], copies: [], problems: [] }, []);
const overview = { comparison, peers: [{ host: "lab", port: null }], github: "2 changes to review", connectionError: false, repair: undefined };

test("one line keeps every status without repeating the tabs or triggering writes", () => {
  const html = renderToStaticMarkup(createElement(SyncWays, { overview, active: "github" }));
  expect(html).toContain("2 changes to review");
  expect(html).toContain("1 other machine");
  expect(html).toContain("Needs two agents");
  expect(html).toContain('href="#/sync"');
  expect(html).toContain('href="#/sync/machines"');
  expect(html).not.toContain('href="#/sync/github"');
  expect(html).not.toMatch(/<nav|<button|aria-current/);
  expect(renderToStaticMarkup(createElement(SyncWays, { overview: { ...overview, peers: [] } }))).toContain("No saved machines");
});

test("the line says how many differences are kept, and when one of them changed", () => {
  const line = (part: Partial<typeof comparison>) =>
    renderToStaticMarkup(createElement(SyncWays, { overview: { ...overview, comparison: { ...comparison, ...part } } }));
  const quiet = line({ status: "Nothing to review · 2 kept" });
  expect(quiet).toContain("Nothing to review · 2 kept");
  expect(quiet).not.toContain("you kept");
  expect(line({ changed: 1 })).toContain("1 difference you kept has changed.");
  expect(line({ changed: 2 })).toContain("2 differences you kept have changed.");
});
