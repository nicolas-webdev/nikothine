import type { Import } from "./types";
import { plural } from "./words";
import { t } from "./i18n";

// Same UTF-8 limit as profiles::setup::LARGEST.
export const SETUP_LIMIT = 20 * 1024 * 1024;
export const TOO_LARGE = t("This setup exceeds 20 MB. Export fewer profiles or leave out the skill files.");

// Never echo parser exceptions, which can quote a file.
export function setupProblem(text: string): string | null {
  if (text.length > SETUP_LIMIT || new TextEncoder().encode(text).length > SETUP_LIMIT) return TOO_LARGE;
  try {
    const setup = JSON.parse(text);
    if (!Number.isSafeInteger(setup?.nikothine) ||
        ("profiles" in setup && !Array.isArray(setup.profiles)) ||
        ("skills" in setup && (!setup.skills || typeof setup.skills !== "object" || Array.isArray(setup.skills)))) {
      return t("Choose a nikothine setup or paste the complete text from Copy as text.");
    }
  } catch {
    return t("This isn’t complete JSON. Paste only the setup, from the opening {open} to the closing {close}.", { open: "{", close: "}" });
  }
  // The core verifies the version, contents and all possible changes before import.
  return null;
}

/** The export has one skills dictionary entry per distinct name, even across profiles. */
export function exportSummary(text: string) {
  try {
    const { skills } = JSON.parse(text);
    const bytes = new TextEncoder().encode(text).length;
    return `${plural(Object.keys(skills).length, "unique skill")} · ${plural(bytes, "byte")}`;
  } catch {
    throw new Error(t("The export is incomplete. Refresh the preview to try again"));
  }
}

export function canImport(preview: Import, approved: string | null) {
  if (!preview.profiles.length && !preview.edits.length) return false;
  return !preview.profiles.some((p) => p.exists) || approved === preview.stamp;
}
