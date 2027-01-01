import type { AgentId } from "./types";

// From the update and install help of each agent's CLI.
// Alpha and dev are the actual opt-in channels. Neither promises a nightly build.
export type UpdateMode = "Update all" | "Stable" | "Prerelease";
export const releases: Record<UpdateMode, Partial<Record<AgentId, string>>> = {
  "Update all": { claude_code: "claude update", codex: "codex update", grok: "grok update",
    open_code: "opencode upgrade", antigravity: "agy update", fx: "fx upgrade" },
  "Stable": { grok: "grok update --stable", fx: "fx upgrade --channel stable" },
  "Prerelease": { grok: "grok update --alpha", fx: "fx upgrade --channel dev" },
};

export function channel(version: string | null) {
  return version?.match(/(?:^|[.\s(+_-])(nightly|canary|beta|alpha|dev|preview|rc)(?=\d|[.\s)+_-]|$)/i)?.[1]?.toLowerCase();
}
