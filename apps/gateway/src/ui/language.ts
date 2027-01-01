import { LANGUAGE_KEY, LANGUAGES, isLocale, locale, m, resolveLocale, setLocale, type LanguageChoice } from "../i18n";
import { h, select } from "./dom";

export function savedChoice(): LanguageChoice {
  try {
    const v = localStorage.getItem(LANGUAGE_KEY);
    return isLocale(v) ? v : "system";
  } catch {
    return "system";
  }
}

export function applyLanguage() {
  setLocale(resolveLocale(savedChoice(), navigator.languages));
  document.documentElement.lang = locale;
  document.title = m.title;
}

/** Reloads when the text changes, so nothing keeps the previous language. */
export function languagePicker() {
  const picker = select([["system", m.language.system], ...Object.entries(LANGUAGES)], savedChoice(), (v) => {
    if (isLocale(v)) localStorage.setItem(LANGUAGE_KEY, v);
    else localStorage.removeItem(LANGUAGE_KEY);
    if (resolveLocale(v, navigator.languages) !== locale) location.reload();
  }, m.language.label);
  picker.classList.add("language");
  for (const o of picker.querySelectorAll("option")) if (isLocale(o.value)) o.lang = o.value;
  return h("div", { class: "language-picker" }, picker);
}
