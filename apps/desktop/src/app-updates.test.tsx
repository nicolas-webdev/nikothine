// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { AppUpdatesCard, UpdatePreview } from "./app-updates";
import type { Local, Updated } from "./types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), isTauri: () => true }));

const next = "1.2.0+git.aaaaaaaaaaaa.built.2027-01-01.1798761600";
const local: Local = {
  installed: "here", available: "here", version: next, available_version: next,
  built: 1, path: "/fixture/nikothine.app", helpers: [], cli: null, restart: false,
};
const intel: Updated = {
  host: "imac", port: null, os: "Darwin", arch: "x86_64", path: "~/Applications/nikothine.app",
  installed: "0123456789abcdef", available: `release:${next}`, version: "1.1.0", other_copy: false, backup: null,
};

test("a Mac with the other chip explains where its build comes from", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    await act(async () => root.render(
      <UpdatePreview plan={{ kind: "machines", action: "install", targets: [intel] }} local={local} onCancel={() => {}} onConfirm={() => {}} />,
    ));
    expect(host.textContent).toContain("v1.2.0");
    expect(host.textContent).toContain("Upgrade");
    expect(host.textContent).toContain("The Intel app for imac is downloaded from the signed release when you confirm.");
    expect([...host.querySelectorAll("button")].some(b => b.textContent === "Confirm update" && !b.disabled)).toBe(true);

    await act(async () => root.render(
      <AppUpdatesCard local={local} localError="" reports={new Map([["imac", { ...intel, available: null }]])} listCount={1} locked={false} onUpdate={() => {}} />,
    ));
    expect(host.textContent).toContain("This Mac has no Intel build for imac.");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
