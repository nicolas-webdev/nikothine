# nikothine へのコントリビュート

[English](CONTRIBUTING.md) · 日本語

この文書は[英語の原文](CONTRIBUTING.md)の日本語訳です。ライセンスの条件を含め、内容に相違がある場合は英語版が優先されます。

ご協力ありがとうございます。不具合報告、ドキュメントの修正、コードのいずれも歓迎します。参加するすべての人は[行動規範](CODE_OF_CONDUCT.ja.md)に従います。

## 不具合の報告とアイデアの提案

[Issue を作成](https://github.com/nicolas-webdev/nikothine/issues/new/choose)し、内容に合ったフォームを選んでください。先に既存の Issue を検索してください。ログとスクリーンショットからは、非公開のパス、ホスト名、シークレットを削除してください。

セキュリティの問題は非公開で報告してください。[SECURITY.ja.md](SECURITY.ja.md) を参照してください。

## 作業を始める前に

小さな修正より大きな変更は、先に Issue を作成して、変更したい内容を説明してください。マージされないものを作ってしまう事態を避けられます。

## セットアップ

最新の安定版 Rust ツールチェーン、Node.js、pnpm が必要です。デスクトップアプリは macOS でビルドします。コマンドラインツールは Linux でもビルドできます。

```sh
git clone https://github.com/nicolas-webdev/nikothine.git
cd nikothine
pnpm install
cargo build
```

| 作業 | コマンド |
| --- | --- |
| CLI を実行する | `cargo run -- scan` |
| デスクトップアプリを実行する | `pnpm --dir apps/desktop tauri dev` |
| ゲートウェイをローカルで実行する | `pnpm --dir apps/gateway dev` |
| ウェブサイトをローカルで実行する | `pnpm --dir apps/site dev` |

アプリと CLI は、実際のホームフォルダーを操作します。ファイルを書き込む変更は、使い捨てのホームフォルダーで試してください。たとえば `HOME=$(mktemp -d) target/debug/nikothine scan` のように実行します。

## コードと資料の場所

- [アーキテクチャ](docs/ja/architecture.md)では、構成、安全性のルール、各エージェントの挙動の根拠となる情報源を説明しています。
- [デザイン](docs/ja/design.md)では、インターフェースを扱っています。
- [アプリデータ](docs/ja/app-data.md)では、デスクトップアプリが保存する内容を説明しています。
- [AGENTS.md](AGENTS.md) には、このリポジトリで作業するコーディングエージェント向けのルールがあります。

## 変更のルール

- スキャンは読み取り専用のままにします。
- エージェントのファイルの編集はすべて `crates/core/src/repair/` を経由し、プレビューと取り消しができるようにします。
- シークレットとファイルの内容を、ログ、データベース、エラーメッセージに含めないでください。
- テレメトリは入れません。新しいネットワークリクエストを追加するには、ユーザーの明確な操作を起点にすることと、[プライバシー](docs/ja/privacy.md)への記載が必要です。
- アプリが使う Rust の型を変更した場合は、`UPDATE_TYPES=1 cargo test -p nikothine-desktop` を実行します。
- 新しい Tauri コマンドは、`src-tauri/src/main.rs`、`src-tauri/build.rs`、`src-tauri/capabilities/main.json` に登録します。
- エージェントの読み取り方を変更する場合は、そのエージェントのドキュメントか、テストしたバージョンを明記し、[情報源](docs/ja/architecture.md#エージェントのルールと情報源)を更新してください。

## 変更をチェックする

```sh
scripts/check.sh
```

これはフォーマット、lint、テスト、ドキュメントのチェックを実行します。作業中は、必要な部分だけを実行してください。

```sh
cargo fmt --all
cargo test -p nikothine-core
pnpm --dir apps/desktop check && pnpm --dir apps/desktop test
pnpm --dir apps/gateway test
node scripts/check-docs.mjs
```

不具合の修正と新しい挙動には、それぞれテストを追加してください。使い捨てのホームフォルダーでインターフェースを試すには、`.cursor/skills/verify-nikothine/SKILL.md` で説明しているハーネスを使います。

## ドキュメント

ユーザー向けドキュメントは `docs/` にあり、ウェブサイトで公開されます。各ページは 1 つの `# Title` と、1 段落の要約で始めます。ページ間は `sync.md#library` のような相対パスでリンクします。平易に書き、名前は小文字のままにし、em ダッシュは使わないでください。

## 翻訳

翻訳の追加や改善も歓迎します。翻訳を送る方法は、[ローカライズガイド](docs/ja/localization.md)を参照してください。

## プルリクエスト

1. リポジトリをフォークし、`main` からブランチを作成します。
2. プルリクエストは 1 件につき 1 つのトピックに絞ります。
3. ドキュメントを更新し、ユーザーに見える変更については [CHANGELOG.md](CHANGELOG.md) の `## [Unreleased]` の下に 1 行追加します。
4. テンプレートに記入し、インターフェースの変更にはスクリーンショットを添付します。

メンテナー向けのリリース手順は[リリース](docs/ja/releasing.md)にあります。

## コントリビューションのライセンス

nikothine は [MIT ライセンス](LICENSE)で提供されています。コントリビューションは inbound = outbound の考え方に従います。コントリビューションを提出することで、同じ MIT ライセンスでライセンスすることに同意し、そうする権利があることを確認したものとします。別途のコントリビューターライセンス契約はありません。

## フォーク

MIT ライセンスのもとで、nikothine を自由にフォークできます。著作権表示とライセンス表示は残してください。

- ソースからのビルドは、設定なしでフォークに追従します。
- 自分の署名付きリリースを公開するには、[フォークからリリースする](docs/ja/releasing.md#フォークからリリースする)を参照してください。
- ウェブサイトをホストするには、GitHub Pages を有効にし、ソースに **GitHub Actions** を指定します。ビルドは `SITE_REPO` と `SITE_URL` をあなたのリポジトリから取得します。[ウェブサイトのメモ](apps/site/README.ja.md)を参照してください。
- CI にシークレットは必要ありません。ワークフローは公開リポジトリでのみ実行されます。
