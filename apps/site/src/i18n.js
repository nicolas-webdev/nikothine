// Words the scripts put on a page after it has loaded, by the page's language.
export const messages = {
  en: {
    darkTheme: "Dark theme",
    lightTheme: "Light theme",
    copy: "Copy",
    copiedButton: "Copied",
    pressCopy: "Press ⌘C",
    copied: "Copied to clipboard",
    copyFailed: "Could not copy",
    searchFailed: "Search could not load. Try again.",
    results: (n) => `${n} result${n === 1 ? "" : "s"}`,
    nothingFound: (q) => `Nothing found for “${q}”.`,
  },
  ja: {
    darkTheme: "ダークテーマ",
    lightTheme: "ライトテーマ",
    copy: "コピー",
    copiedButton: "コピー済み",
    pressCopy: "⌘C でコピー",
    copied: "クリップボードにコピーしました",
    copyFailed: "コピーできませんでした",
    searchFailed: "検索を読み込めませんでした。もう一度お試しください。",
    results: (n) => `${n} 件の結果`,
    nothingFound: (q) => `「${q}」は見つかりませんでした。`,
  },
};

export function messagesFor(lang) {
  const base = lang?.split("-")[0];
  if (Object.hasOwn(messages, lang)) return messages[lang];
  return Object.hasOwn(messages, base) ? messages[base] : messages.en;
}
