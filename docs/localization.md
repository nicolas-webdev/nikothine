# Translating nikothine

Use the same language code across the app, gateway, website and GitHub. English is the source language. The Japanese translation (`ja`) is a working example of a complete language.

## Desktop and native menus

Register the language by its own name in `apps/desktop/src/i18n.ts` and add a lazy catalog loader. Start with `src/locales/ja.ts` and the feature files in `src/locales/ja/`. The first supported language in the system preferences wins unless the user makes a choice. The choice stays in this window's local storage and never goes into a shared setup.

- Wrap visible text, tooltips, accessibility labels and search results in `t()`. Use a complete English sentence as the key. Pass values separately, as in `t("Version {version}", { version })`. A translation can move a named placeholder. Keep its spelling and every occurrence.
- Use `rich()` for sentences containing links or emphasis. Pass React elements as named values. Keep HTML out of translations.
- Put full count labels in `counts.ts`. Use a string for a single form or an object keyed by `Intl.PluralRules` categories, including `other` as a fallback. Include `{count}` once in each form. Use the number, date, time and list helpers in `words.ts`.
- Keep commands, routes, request names, identifiers, file contents and user-defined names unchanged. For a message sent by the engine, use `backendText()` when displaying it. Match the engine's exact wording in `engine/`, including punctuation. Give variable parts descriptive names. Leave unknown external messages intact.

Add the same language to `apps/desktop/src-tauri/Info.plist` and `src-tauri/src/language.rs`. Check the application menu, menu bar item, profile confirmation, notifications and Help links. Use the same command names and keyboard shortcuts as in the window.

## Gateway

Add a typed catalog under `apps/gateway/src/i18n/` and register it in `index.ts`. The server chooses the initial language from the request. The dashboard also honors the preference saved in the browser. Use `notice.ts` to display a known error in the selected language. Preserve the API response and any provider details.

## Website and GitHub

Register the language and URL prefix in `apps/site/build/config.mjs`, add a catalog to `build/locales/` and its index, and add the browser messages to `src/i18n.js`. English URLs stay at the root. Each translation has a matching set of pages under its own prefix.

1. Translate every guide into `docs/<code>/`, retaining filenames, heading levels and heading order. The language switch pairs headings by position. Link to translated anchors and adjust relative paths from the extra directory.
2. Translate the README, changelog, community guides and app READMEs using the suffix `.<code>.md`. Add links between versions. Preserve commands, flags, paths and technical examples.
3. Capture light and dark screenshots with the [media scripts](../scripts/media/README.md) using the demo data. For example, run `node scripts/media/capture.cjs --lang=ja`. Inspect the screenshots for clipped labels and private data before publishing.
4. Translate the on-screen text in `scripts/media/trailer/captions.srt` as `captions.<code>.srt`. Preserve cue numbers and timings. The site builds WebVTT tracks from these files.
5. Keep an undated section such as `## [未リリース]` above the dated versions in each changelog. The [release script](releasing.md) dates those sections together.

## Verify the translation

Run `scripts/check.sh` and `pnpm --dir apps/desktop build`. Compare the two languages side by side. Test a first launch, switching languages in Settings, search with an input method, confirmation dialogs, the gateway and switching languages on a documentation heading.

Run `apps/desktop/scripts/check-layout.cjs` with Playwright WebKit and the disposable verification fixture. Include the new language in its test cases. Inspect the smallest window (800 × 560), a normal window (1120 × 740), both themes and the mobile website. Try long names, three-digit percentages and two-digit badges. Check what a button actually does against the words on it.
