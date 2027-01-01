import { backendText, t } from "./i18n";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { useState } from "react";
import icon from "../src-tauri/icons/icon.png";
import { Button, type IconName } from "./ui";

declare const __APP_VERSION__: string;

/** The app maps each name to one fixed address. */
const LINKS: { page: string; text: string; icon: IconName }[] = [
  { page: "website", text: t("Website"), icon: "globe" },
  { page: "docs", text: t("Documentation"), icon: "instructions" },
  { page: "changelog", text: t("Changelog"), icon: "clock" },
  { page: "issue", text: t("Report an issue"), icon: "warning" },
  { page: "license", text: t("License"), icon: "file" },
];

export function About() {
  const [error, setError] = useState("");
  const desktop = isTauri();
  const open = async (page: string) => {
    setError("");
    try {
      await invoke("open_about_link", { page });
    } catch (e) {
      setError(String(e));
    }
  };
  return (
    <div className="card">
      <div className="flex items-center gap-3 px-4 py-3.5">
        <img src={icon} alt="" width={44} height={44} className="size-11 shrink-0" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">nikothine <span className="font-normal text-soft tabular-nums">{t("Version {version}", { version: __APP_VERSION__ })}</span></p>
          <p className="mt-0.5 text-[13px] leading-[18px] text-soft">{t("One home for every coding agent's setup. No account and no telemetry.")}</p>
        </div>
      </div>
      <div className="px-4 py-3.5">
        <div className="flex flex-wrap gap-2">
          {LINKS.map(({ page, text, icon }) => (
            <Button key={page} icon={icon} disabled={!desktop} onClick={() => void open(page)}>{text}</Button>
          ))}
        </div>
        {!desktop && <p className="mt-2 text-[13px] leading-[18px] text-soft">{t("These links open from the Mac app.")}</p>}
        {error && <p role="alert" className="mt-2 text-[13px] leading-[18px] text-blocked [overflow-wrap:anywhere]">{backendText(error)}</p>}
      </div>
    </div>
  );
}
