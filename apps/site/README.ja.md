# nikothine のウェブサイト

[English](README.md) · 日本語

[nicolas-webdev.github.io/nikothine](https://nicolas-webdev.github.io/nikothine/ja/) の静的サイトです。ランディングページ、ダウンロード、ドキュメント、変更履歴を英語と日本語で公開し、GitHub Pages でホストしています。

```sh
pnpm install
pnpm --dir apps/site dev      # http://127.0.0.1:4321/nikothine/、変更のたびに再ビルド（ポートは PORT で変更）
pnpm --dir apps/site check
pnpm --dir apps/site test
pnpm --dir apps/site build    # dist/ に出力
```

## 設定

どちらの変数も省略できます。

| 変数 | デフォルト | 意味 |
| --- | --- | --- |
| `SITE_URL` | `https://nicolas-webdev.github.io/nikothine` | 公開アドレス。そのパスが、すべてのリンクとファイルのベースパスになります。ルートから配信するには、`https://example.com` のようにドメインだけを指定します |
| `SITE_REPO` | `nicolas-webdev/nikothine` | ソース、ダウンロード、インストール、デプロイの各リンクに使う GitHub リポジトリ（`owner/name` 形式） |

`SITE_REPO` だけを別のリポジトリに設定した場合、`SITE_URL` のデフォルトはそのリポジトリの GitHub Pages のアドレスになります。

```sh
SITE_REPO=owner/name SITE_URL=https://owner.github.io/name pnpm --dir apps/site build
```

## 入力と出力の対応

| 入力 | 出力 |
| --- | --- |
| `docs/<slug>.md` | `/docs/<slug>`（`docs/<slug>.html` として書き出し） |
| `CHANGELOG.md` | `/changelog` |
| `assets/screenshots/<name>.png` と `<name>-dark.png` | `/img/` 内の各サイズの WebP |
| `assets/brand/`、`assets/social/og.png` | ロゴ、ファビコン、`/og.png` |
| `assets/media/trailer-web.mp4`、`trailer-poster.jpg` | `/media/` |
| `docs/ja/<slug>.md`、`CHANGELOG.ja.md` | `/ja/docs/<slug>`、`/ja/changelog` |
| `assets/screenshots/ja/<name>.png` と `<name>-dark.png` | 日本語ページのスクリーンショット（ある場合） |

## 言語

言語を追加するときは[翻訳ガイド](../../docs/ja/localization.md)も参照してください。

英語版のアドレスは変わりません。日本語版は `/ja/` 以下にあります。言語は `build/config.mjs` の `languages` に定義し、すべてのページを両方の言語で出力します。

- ページの文章は `build/locales/en.mjs` と `ja.mjs` にあり、2 つは同じ構造にする必要があります。ブラウザーで動くスクリプトの文言は `src/i18n.js` にあります。
- 言語切り替えは、もう一方の言語の同じページを開き、現在の見出しを保ちます。見出しは位置で対応付けるため、翻訳ファイルの見出しレベルは、英語版と同じ順序にそろえてください。`scripts/check-docs.mjs` がこれを確認します。
- 日本語のファイルでは、`sync.md#見出し` のように日本語のアンカーで見出しにリンクします。`docs/ja/` からリポジトリ直下のファイルへのリンクは `../../` で始めます。
- 日本語のスクリーンショットがない場合は、英語版を使います。ライト版と `-dark` 版は一緒に追加してください。
- ライセンスの日本語の文言は、`build/config.mjs` の `licenseJa` です。
- GitHub Pages の `404.html` は 1 つだけです。このページは両言語で書かれ、`/ja/` 以下のアドレスではスクリプトが日本語版に差し替えます。
- トレーラー動画と `og.png` は両言語で共通です。

`build/config.mjs` には、各アドレス、インストールコマンド、ライセンスに関するすべての文言、ドキュメントの順序をまとめています。バージョンは `package.json` から取得します。ランディングページのレイアウトは `build/landing.mjs` と `build/tour.mjs` にあり、文章は `build/locales/` にあります。機能ツアーは通常の 4 つのセクションとして描画されます。大きな画面では、`src/motion.js` がそのセクションの横にスクリーンショットを固定し、スクロール位置に追従させます。視差効果を減らす設定（reduced motion）では、静的なレイアウトのままです。

テンプレートでは、`/docs` のようにルートからのリンクを書きます。ページを書き出すときに、`build/html.mjs` の `rebase` がベースパスを追加します。

本番ビルドは、ドキュメント、スクリーンショット、トレーラー動画が見つからない場合や、内部リンクやアンカーが壊れている場合に失敗します。`dev` と `node build/build.mjs --draft` は、代わりにプレースホルダーを使います。

## ドキュメントを書く

各ファイルは、1 つの `# Title` と 1 段落の要約で始めます。リンクは `sync.md#anchor` の形式で書きます。アンカーは GitHub のルールに従います。サイトにないリポジトリ内ファイルへのリンクは、GitHub に飛びます。`../assets/` 以下の画像は最適化され、ダークモードでは `-dark` 付きの画像が使われます。`> [!NOTE]`、`[!TIP]`、`[!IMPORTANT]`、`[!WARNING]`、`[!CAUTION]` はコールアウトとして表示されます。Vercel のデプロイバッジは、サイトが描画するボタンに置き換わります。ページを追加するには、`docs/` と `docs/ja/` の両方にファイルを作り、`build/config.mjs` の `docGroups` と `scripts/check-docs.mjs` に登録して、`build/locales/ja.mjs` の `docs.labels` に日本語のラベルを追加します。

## デプロイ

`.github/workflows/pages.yml` は、`main` への push のたびにサイトをビルドし、`apps/site/dist` を GitHub Pages にデプロイします。**Settings → Pages → Source → GitHub Actions** で一度だけ有効にしてください。ワークフローは `SITE_REPO` と `SITE_URL` を自動で設定し、`SITE_URL` という名前のリポジトリ変数があればアドレスを上書きします。ビルドは `docs/`、`assets/`、両方の変更履歴を読み込むため、リポジトリ全体をチェックアウトしてください。

GitHub Pages は、`docs/sync.html` を `/docs/sync` で配信し、存在しないアドレスには `404.html` を返します。`.nojekyll` により、Jekyll がファイルを処理しないようにします。

GitHub Pages ではレスポンスヘッダーを設定できません。そのため、各ページは `<meta>` タグで Content Security Policy を指定します。このポリシーは同一オリジンのファイルのみを許可するため、ページでインラインスクリプトや `style` 属性は使えません。`frame-ancestors` などのヘッダー専用の保護は利用できません。
