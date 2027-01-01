// Each feature owns its copy. Shared controls and actions live in common.
import app from "./ja/app";
import common from "./ja/common";
import connectors from "./ja/connectors";
import home from "./ja/home";
import machines from "./ja/machines";
import navigation from "./ja/navigation";
import profiles from "./ja/profiles";
import repair from "./ja/repair";
import search from "./ja/search";
import settings from "./ja/settings";
import skills from "./ja/skills";
import sync from "./ja/sync";
import words from "./ja/words";
import changes from "./ja/engine/changes";
import inspection from "./ja/engine/inspection";
import services from "./ja/engine/services";

export { default as counts } from "./ja/counts";
export const engine = { ...changes, ...inspection, ...services };
export const messages = {
  ...engine, ...common, ...app, ...connectors, ...home, ...machines, ...navigation,
  ...profiles, ...repair, ...search, ...settings, ...skills, ...sync, ...words,
};
