import { own } from "../util";
import { calendar } from "./calendar";
import { drive } from "./drive";
import { github } from "./github";
import { gmail } from "./gmail";
import type { Service } from "./rest";
import { slack } from "./slack";

export const BUILTIN: Record<string, Service> = { gmail, "google-drive": drive, "google-calendar": calendar, github, slack };
export const builtin = (name: string | undefined) => (name === undefined ? undefined : own(BUILTIN, name));
