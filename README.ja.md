<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-dark.svg">
  <img src="assets/brand/logo.svg" alt="nikothine" width="320">
</picture>

**すべてのコーディングエージェントの構成を 1 か所で**

[English](README.md) · 日本語

[![最新リリース](https://img.shields.io/github/v/release/nicolas-webdev/nikothine?color=1a7a51&label=release)](https://github.com/nicolas-webdev/nikothine/releases/latest)
![Apple silicon または Intel の macOS 13 以降](https://img.shields.io/badge/macOS-13%2B-17191a)
![Linux CLI](https://img.shields.io/badge/Linux-CLI-17191a)
[![CI](https://github.com/nicolas-webdev/nikothine/actions/workflows/ci.yml/badge.svg)](https://github.com/nicolas-webdev/nikothine/actions/workflows/ci.yml)
[![ドキュメント](https://img.shields.io/badge/docs-website-1a7a51)](https://nicolas-webdev.github.io/nikothine/ja/docs)
[![ライセンス: MIT](https://img.shields.io/badge/license-MIT-17191a)](LICENSE)

[ウェブサイト](https://nicolas-webdev.github.io/nikothine/ja/) · [ダウンロード](https://github.com/nicolas-webdev/nikothine/releases/latest) · [ドキュメント](https://nicolas-webdev.github.io/nikothine/ja/docs) · [変更履歴](CHANGELOG.ja.md)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/ja/home-dark.png">
  <img src="assets/screenshots/ja/home.png" alt="状況と各エージェントのカードを表示する nikothine のホーム画面">
</picture>

Claude Code、Codex、Grok Build、OpenCode などのスキル、MCP サーバー、指示ファイルを、使っているすべてのマシンで確認、修復、同期できます。nikothine は無料のオープンソースソフトウェアです。

## インストール

```sh
curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh
```

Apple silicon または Intel の macOS 13 以降ではアプリと `nikothine` コマンドを、Linux（arm64 と x64）ではコマンドをインストールします。[Apple silicon](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-arm64.dmg) または [Intel](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-x64.dmg) 向けのディスクイメージもダウンロードできます。手動インストール、初回起動、ソースからのビルドは[セットアップガイド](docs/ja/getting-started.md)を参照してください。

## nikothine を使う理由

コーディングエージェントはそれぞれ独自のフォルダーと形式で、スキル、サーバー、ルールを管理しています。コピーは内容がずれ、リンクは壊れ、各エージェントが実際に何を読み込んでいるかを把握するのは困難です。

- **実際に読み込まれる内容がわかる。** nikothine は各エージェントの読み込みルールに従い、無効や制限がある場合は理由を示します。
- **安心して変更できる。** 編集の結果を適用前に確認でき、後から元に戻せます。
- **ローカルで完結。** アカウントもテレメトリもありません。[マシンの外に送られる内容を確認してください](docs/ja/privacy.md)。

## 機能

### スキルとサーバーを把握する

全エージェントのすべてのスキルについて、各コピーの入手元と使用頻度を確認できます。スキルのオン/オフ、エージェント間の共有、重複の整理ができます。[スキル](docs/ja/skills.md) · [MCP サーバー](docs/ja/mcp-servers.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/ja/skills-dark.png">
  <img src="assets/screenshots/ja/skills.png" alt="複数エージェントのスキルを一覧するスキル画面">
</picture>

### 壊れた箇所を直す

壊れたリンク、内容がずれたコピー、エージェントに読まれない指示ファイルを見つけます。確認した修復を適用するか、エージェントの 1 つに提案を依頼できます。[修復](docs/ja/repair.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/ja/repair-dark.png">
  <img src="assets/screenshots/ja/repair.png" alt="nikothine に表示された問題と推奨される修復">
</picture>

### ツールの追加は一度だけ

skills.sh と公式 MCP レジストリを検索し、内容を確認して、複数のエージェントに一度にインストールできます。[探す](docs/ja/skills.md#スキルを探してインストールする)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/ja/discover-dark.png">
  <img src="assets/screenshots/ja/discover.png" alt="新しいスキルを見つける「探す」画面">
</picture>

### プロファイルで構成を切り替える

作業の種類ごとにスキルと MCP サーバーをまとめ、グループを切り替え、ファイルとして共有できます。[プロファイル](docs/ja/profiles.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/ja/profiles-dark.png">
  <img src="assets/screenshots/ja/profiles.png" alt="プロファイル画面">
</picture>

### エージェントとマシンを同期する

1 台の Mac でエージェントの構成をそろえたり、非公開の GitHub リポジトリを介して Mac を同期したり、SSH で他のマシンを管理したりできます。[同期](docs/ja/sync.md) · [マシン](docs/ja/machines.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/ja/sync-dark.png">
  <img src="assets/screenshots/ja/sync.png" alt="この Mac と GitHub の間でアップロードとダウンロードする変更を一覧する nikothine の GitHub 同期">
</picture>

## 対応エージェント

| エージェント | 構成の確認 | スキルの切り替え | MCP サーバーの追加 | MCP サーバーの切り替え |
| --- | :---: | :---: | :---: | :---: |
| Claude Code | ✓ | ✓ | ✓ | |
| Codex | ✓ | ✓ | ✓ | ✓ |
| Grok Build | ✓ | ✓ | ✓ | ✓ |
| OpenCode | ✓ | ✓ | ✓ | ✓ |
| Antigravity | ✓ | ✓ | ✓ | |
| fx | ✓ | | ✓ | |

Gemini CLI と GitHub Copilot CLI は読み取り専用で確認できます。[詳細と例外](docs/ja/guide.md#対応エージェント)

## コマンドライン

```sh
nikothine scan                          # 各エージェントが読み込む内容
nikothine fix                           # 既知の修復方法がある問題
nikothine add my-skill codex --apply    # 別のエージェントとスキルを共有
nikothine profile only Focus claude     # プロファイル切り替えをプレビュー
nikothine undo                          # 取り消せる変更の一覧
```

[完全なリファレンス](docs/ja/cli.md)

## 共有コネクタ

アプリを一度接続すれば、すべてのエージェントから使えます。方法は 2 つあり、どちらも任意で、アプリの**エージェント → 共有コネクタ**にあります。

- **[Zapier MCP](docs/ja/mcp-servers.md#zapier-mcp)** はすぐに使え、ホスティングは不要です。選んだエージェントに nikothine が追加します。
- **[セルフホストのゲートウェイ](docs/ja/gateway.md)** は、Docker または Node.js を使う自前のサーバーか、ワンクリックのクラウドデプロイで動かします。エージェントごとに権限と承認を設定できます。

ゲートウェイでは、パスワードを決めてサインインし、サービスを接続します。次に `<your gateway>/mcp` を Claude、ChatGPT、Grok Build、または任意の MCP クライアントに貼り付けるか、`nikothine gateway connect <url>` を実行します。[Docker と Node.js のセットアップ](docs/ja/gateway.md#自分のサーバーで実行する)、またはワンクリックデプロイをご利用ください。

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnicolas-webdev%2Fnikothine%2Ftree%2Fmain%2Fapps%2Fgateway&project-name=nikothine-gateway&repository-name=nikothine-gateway&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D&env=GATEWAY_PASSWORD&envDescription=Choose%20a%20password%20of%20at%20least%2012%20characters.%20You%20will%20use%20it%20to%20sign%20in%20to%20your%20gateway.&demo-title=nikothine%20gateway)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/ja/dashboard-dark.png">
  <img src="assets/screenshots/ja/dashboard.png" alt="ゲートウェイのダッシュボード">
</picture>

## ドキュメント

| はじめに | 自分の構成 | 複数のマシン | リファレンス |
| --- | --- | --- | --- |
| [はじめに](docs/ja/getting-started.md) | [スキル](docs/ja/skills.md) | [同期](docs/ja/sync.md) | [コマンドライン](docs/ja/cli.md) |
| [ガイド](docs/ja/guide.md) | [MCP サーバー](docs/ja/mcp-servers.md) | [マシン](docs/ja/machines.md) | [更新](docs/ja/updates.md) |
| [よくある質問](docs/ja/faq.md) | [プロファイル](docs/ja/profiles.md) | [ゲートウェイ](docs/ja/gateway.md) | [プライバシー](docs/ja/privacy.md) |
| [トラブルシューティング](docs/ja/troubleshooting.md) | [修復](docs/ja/repair.md) | | |

## コントリビュート

不具合報告、アイデア、プルリクエストを歓迎します。[コントリビューションガイド](CONTRIBUTING.ja.md)と[行動規範](CODE_OF_CONDUCT.ja.md)をお読みください。ヘルプが必要な場合は[サポート](SUPPORT.ja.md)を参照してください。脆弱性は[セキュリティポリシー](SECURITY.ja.md)に従って非公開で報告してください。

nikothine が役に立ったら、[GitHub でスターを付けてください](https://github.com/nicolas-webdev/nikothine)。

## ライセンス

nikothine は [MIT ライセンス](LICENSE)の無料のオープンソースソフトウェアです。

## 商標

nikothine は独立したプロジェクトです。連携するエージェントやサービスの提供元とは提携しておらず、公認も受けていません。各社の名称とロゴは、それぞれの所有者の商標です。[サードパーティに関する通知](THIRD_PARTY_NOTICES.md)を参照してください。
