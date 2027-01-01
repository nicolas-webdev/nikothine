import { errorMessage } from "./engine-messages";
import { language } from "./i18n";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./styles.css";

import { openStorage } from "./storage";
import { StorageBlocked, StorageNotice } from "./storage-notice";
import { applyTheme } from "./theme";
document.documentElement.lang = language;
applyTheme();
window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

const root = createRoot(document.getElementById("root")!);

async function start() {
  if (isTauri()) {
    // A native menu failure must not prevent access to the window or its data.
    await invoke("set_language", { language }).catch(() => console.warn("Could not update the native menus."));
    try {
      const mirror = await openStorage((request) => invoke("app_data", { request }));
      const refresh = () => void mirror.refresh();
      window.addEventListener("focus", refresh);
      window.setInterval(refresh, 15_000);
    } catch (error) {
      const reason = errorMessage(error);
      root.render(<StorageBlocked reason={reason} retry={() => void start()} />);
      return;
    }
  }
  // Some modules read storage as they load.
  const { App } = await import("./app");
  root.render(
    <StrictMode>
      <App />
      <StorageNotice />
    </StrictMode>,
  );
}
void start();
