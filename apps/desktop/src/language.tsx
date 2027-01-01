import { useState } from "react";
import { isLanguage, language, languages, resolveLanguage, savedLanguage, t, type LanguageChoice } from "./i18n";
import { flushStorage, saveLanguage } from "./storage";

export function LanguagePicker({ disabled }: { disabled?: boolean }) {
  const [value, setValue] = useState(savedLanguage);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  async function choose(next: LanguageChoice) {
    setSaving(true);
    setFailed(false);
    try {
      const reload = resolveLanguage(next) !== language;
      if (reload && !await flushStorage()) {
        setFailed(true);
        return;
      }
      saveLanguage(next);
      setValue(next);
      if (reload) window.location.reload();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
      <label className="font-medium" htmlFor="language">{t("Display language")}</label>
      <select id="language" className="field-control max-w-full" value={value} disabled={disabled || saving}
        onChange={event => {
          const next = event.currentTarget.value;
          if (isLanguage(next) || next === "system") void choose(next);
        }}>
        <option value="system">{t("Follow macOS")}</option>
        {Object.entries(languages).map(([code, name]) => <option key={code} value={code} lang={code}>{name}</option>)}
      </select>
      {failed && <p role="alert" className="w-full text-blocked">{t("Couldn't save the language. Try again.")}</p>}
    </div>
  );
}
