import { engineTranslator, interpolate, slot } from "./engine-messages";
import { readLanguage } from "./storage";
import { createElement, Fragment, type ReactNode } from "react";

/** Language is a window preference, like appearance. Resolve it before evaluating
 * modules that build menus, search indexes and formatters at startup. */
export const languages = { en: "English", ja: "日本語" } as const;
export type Language = keyof typeof languages;
export type LanguageChoice = "system" | Language;
export const isLanguage = (value: string): value is Language => Object.hasOwn(languages, value);

export function savedLanguage(): LanguageChoice {
  const value = readLanguage();
  return value && isLanguage(value) ? value : "system";
}

function systemLanguages(): readonly string[] {
  return globalThis.navigator?.languages?.length ? navigator.languages : [globalThis.navigator?.language ?? "en"];
}

export function resolveLanguage(choice: LanguageChoice, preferred = systemLanguages()): Language {
  if (choice !== "system") return choice;
  for (const tag of preferred) {
    const base = tag.trim().toLowerCase().split(/[-_]/, 1)[0];
    if (base && isLanguage(base)) return base;
  }
  return "en";
}

export const language = resolveLanguage(savedLanguage());
// The first complete catalog defines the keys for every subsequent language.
// This is a type-only dependency. English loads no translation bundle.
type Reference = typeof import("./locales/ja");
export type Message = keyof Reference["messages"];
export type EngineMessage = keyof Reference["engine"];
export type CountNoun = keyof Reference["counts"];
type CountTemplate = string | ({ other: string } & Partial<Record<Intl.LDMLPluralRule, string>>);
type Catalog = {
  [Section in keyof Reference]: Record<keyof Reference[Section], Section extends "counts" ? CountTemplate : string>
};
const load: Record<Exclude<Language, "en">, () => Promise<Catalog>> = {
  ja: () => import("./locales/ja"),
};
const catalog = language === "en" ? undefined : await load[language]();

/** A search alias can also be a product name or an untranslated synonym. */
export function label(source: string): string {
  return catalog && Object.hasOwn(catalog.messages, source) ? catalog.messages[source as Message] : source;
}

/** Substitute once, after translation. An argument is always data, even if
 * it contains braces, dollar signs or the exact text of a menu item. */
export function t(source: Message, args?: Record<string, string | number>): string {
  const text = label(source);
  return args ? interpolate(text, args) : text;
}

/** Allow a translated sentence to move links or emphasis without using HTML. */
export function rich(source: Message, args: Record<string, ReactNode>): ReactNode {
  return label(source).split(slot).map((part, i) =>
    i % 2 === 0 ? part : createElement(Fragment, { key: i }, args[part]));
}

/** For known descriptions produced by the engine, at display time only.
 * Keep protocol values, user names, paths and third-party messages intact. */
export const backendText = catalog ? engineTranslator(language, catalog.engine, catalog.messages) : (value: string) => value;

const plurals = new Intl.PluralRules(language);

/** A single counter is sufficient for Japanese. Other languages can supply
 * the forms used by their plural rules and a fallback for the rest. */
export function countForm(template: CountTemplate, value: number, rules: Intl.PluralRules): string {
  return typeof template === "string" ? template : template[rules.select(value)] ?? template.other;
}

export function countLabel(value: number, formatted: string, one: CountNoun, several: string): string {
  const template = catalog?.counts[one];
  return template
    ? countForm(template, value, plurals).replace("{count}", formatted)
    : `${formatted} ${plurals.select(value) === "one" ? one : several}`;
}
