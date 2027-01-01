# アーキテクチャ

nikothine の構成、エージェントのファイルへの変更を安全に保つルール、各エージェントについての前提の根拠となるドキュメントを説明します。

## 全体像

処理は 1 つの Rust 製エンジンが担います。コマンドラインツールとデスクトップアプリは、その 2 つのフロントエンドです。

| パス | 内容 |
| --- | --- |
| `crates/core` | `nikothine-core`: スキャン、ルール、修復、同期、SSH ヘルパー、更新、ゲートウェイクライアント |
| `crates/cli` | `nikothine` コマンド |
| `apps/desktop` | Mac アプリ: `src/` は React、TypeScript、Vite、Tailwind、`src-tauri/` は Tauri 2 |
| `apps/gateway` | 任意で使うセルフホスト型の MCP ゲートウェイ |
| `apps/site` | `docs/` のページをレンダリングする、GitHub Pages 上の ウェブサイト |
| `scripts` | チェック、インストーラー、リリースツール、実環境の受け入れテスト |
| `.github` | CI、リリース、ウェブサイトのワークフロー、issue フォーム、Dependabot |
| `assets` | アイコン、メニューバーのマーク、ブランドファイル、スクリーンショット |

## エンジン

| `crates/core/src` のモジュール | 役割 |
| --- | --- |
| `scan.rs`, `agents/` | エージェントを検出し、各スキルのどのコピーを読み込むかを判定する |
| `rules/` | 1 つのエージェントにおける 1 つのスキルの検出結果 |
| `audit.rs` | スキル内の危険なテキストに対するパターンチェック |
| `instructions/` | 読み込み順に並べた指示ファイルと、その問題 |
| `usage/` | エージェントのログから数えたスキルの使用状況 |
| `mcp.rs`, `mcp/` | MCP の登録と接続確認 |
| `origin.rs`, `installer.rs` | スキルの入手元と、管理しているもの |
| `repair/` | エージェントのファイルへのすべての書き込み |
| `ask/` | エージェントからの提案 |
| `profiles/` | スキルプロファイルとセットアップファイル |
| `cloud/` | 探す、GitHub 同期、ライブラリ、共有ソース、直接転送 |
| `machine/` | アプリと SSH ヘルパーが共有するリクエスト群、監視、更新 |
| `gateway/` | ゲートウェイのクライアント側 |
| `verify.rs` | エージェント自身の報告内容との比較 |
| `store.rs`, `app_data.rs`, `intent.rs` | nikothine 自身のデータ |

`scan` は読み取り専用です。起動するプロセスはエージェントのバージョン確認だけです。

## データモデル

型は `crates/core/src/model.rs` にあります。

- `Agent` は `roots`（読み込むフォルダー）を読み込み順に持ちます。各フォルダーには `Scope` があり、同梱、ユーザー、アカウント、プラグインのいずれかです。
- `SkillCopy` はディスク上の 1 つのフォルダーです。ID は解決後のパスなので、同じフォルダーを指す 2 つのリンクは 1 つのコピーです。ハッシュ、解析済みマニフェスト、`Owner`、`Origin` を持ちます。
- `Skill` はエージェントごとに 1 つの `Cell` を持ちます。セルには、エージェントがその名前で検出したすべての `Entry`、`Colour`、`Switch` が入ります。
- `Entry` は `Loaded`、または理由（シャドウされた、無効化、除外、隠しフォルダー、壊れたリンク、読み取り不可）付きの `Off` で、検出結果を持ちます。

セルの色は、最も良いエントリで決まります。

| 色 | 意味 |
| --- | --- |
| 緑 | 読み込まれ、検出結果がない |
| 琥珀 | 読み込まれるが、検出結果により制限がある |
| 赤 | 読み込まれるが、検出結果によりブロックされる |
| 灰 | オフ、または存在しない |

## ルール

ルールは、スキルとエージェントの特性を読み取ります。確信がない場合は、琥珀にとどめるか、何も報告しません。ルールの対象は、説明の欠落、大きすぎる frontmatter やファイル、`context: fork` や `disable-model-invocation` などの無視されるフィールド、エージェントが置換しないプレースホルダ、存在しない MCP サーバー、存在しない関連スキル、`allowed-tools` に指定された存在しないコマンド、別のエージェントに属するパス、そのエージェントを対象外にする `compatibility` フィールドです。

エージェント内のすべてのスキルに当てはまる事実は、各スキルの検出結果ではなく、エージェントに対する注記になります。指示ファイルのチェックは、二重に読み込まれるテキスト、追跡されないインポート、他を参照するだけのファイル、サイズ上限、元と異なるコピー、内容が異なる `CLAUDE.md` と `AGENTS.md` を対象にします。指示ファイルのレポートが保持するのはパス、サイズ、検出結果で、本文は含みません。

## 変更と取り消し

エージェントのファイルへの編集はすべて `crates/core/src/repair/` を経由し、`repair/change.rs` が適用します。

1. 変更は、スタンプを付けた編集のリストです。ユーザーがプレビューします。プレビューを省略するのは、1 つのスキルの元に戻せる切り替えだけです。
2. 適用時に古いスタンプは拒否されるため、プレビュー後にファイルが編集されていると、変更は中止されます。
3. 元のファイルはプライベートなフォルダーに保存されます。途中で失敗した変更は元に戻されます。
4. スキルの変更後、nikothine は再スキャンし、エージェントが要求どおりに動作しない場合は変更を戻します。
5. 変更後にファイルが編集されていた場合、取り消しは拒否されます。

各修復にはモードがあります。`Automatic` は動作しているものを何も失わせず、`Review` は事前の確認が必要で、`ByYou` はユーザーが実行するコマンドです。コマンドはクリックした後にのみ、画面に表示されるターミナルで実行されます。設定の編集では、コメントを含め、ファイルの残りの部分が保持されます。

### 所有権

インストールされた各コピーには、所有者が 1 つあります。nikothine は、インストーラー、`npx skills`、プラグイン、エージェント、claude.ai アカウントが所有するスキルを移動も削除もせず、プラグインにファイルをコピーすることもありません。

実体のパスが Nix ストア、Guix ストア、Homebrew の Cellar または Caskroom にあるファイルは、そのパッケージマネージャーに属します。GNU Stow が作るような他のリンクや、chezmoi が作ったコピーは編集可能なままです。

nikothine のデータフォルダーに任意の `managed.json` を置くと、別のツールが管理するものを指定できます。すべてのフィールドは省略可能です。

```json
{
  "paths": ["~/my-kit", "~/.codex/AGENTS.md"],
  "skills": ["deploy-checklist"],
  "marker": ".managed-by-my-kit"
}
```

`paths` はファイルとフォルダーで、絶対パス、`~/` で始まるパス、またはホームフォルダーからの相対パスです。指定したリンクは、リンク先も対象になります。`skills` はスキル名で、大文字と小文字を区別せずにフォルダー名と照合し、スキルがインストールされる前から予約されます。`marker` は、そのツールがインストールする各スキルフォルダーに残すファイルの名前です。nikothine が作るコピーには、このファイルを含めません。管理されているファイルは編集せず、同期の対象にもしません。`managed.json` を読み取れない間、nikothine は何も変更しません。

### 提案

`ask/` は、問題と影響を受けるファイルの抜粋をエージェントに送り、JSON の回答を読み取ります。エージェントには設定も書き込み権限も与えません。`repair/proposal.rs` は各ステップをローカルで検証し、実行できないものを除外します。

| エージェント | 実行方法 | 制限 |
| --- | --- | --- |
| Claude Code | `claude -p --safe-mode --tools ""`。設定、MCP サーバー、保存されるセッションなし | ツールなし |
| Codex | `codex exec --sandbox read-only --ephemeral`。ユーザー設定なし | 読み取り専用サンドボックス。ファイルの読み取りは可能 |
| Grok Build | タスクリストツールのみを有効にした `grok --prompt-file --sandbox read-only` | 承認が必要な操作は拒否する。フックは実行され、セッションは保存される |

OpenCode、Antigravity、fx には、セッションを保存せず、操作権限も持たせずに 1 回だけ回答させる既知の方法がありません。

## デスクトップアプリ

webview は、ファイルやシェルに直接アクセスできません。`src-tauri/build.rs` で宣言し、`src-tauri/src/main.rs` で登録し、`src-tauri/capabilities/main.json` で許可した名前付きコマンドを呼び出します。コマンドは識別子とスタンプを受け取り、任意のパスやシェルの文字列は受け取りません。

`apps/desktop/src/types.ts` は Rust の型から生成されます。`UPDATE_TYPES=1 cargo test -p nikothine-desktop` で再生成してください。`nav.ts` はナビゲーションを定義します。フロントエンドの永続データは、[アプリデータ](app-data.md)で説明している `storage.ts` を経由します。インターフェースのルールは[デザイン](design.md)にあります。

## 他のマシン

アプリは `machine/mod.rs` の固定されたリクエスト群を、この Mac では直接、他のマシンでは SSH パイプ越しに使います。相手側では非公開の `nikothine machine` コマンドが応答するため、インストールするリスナーはありません。取り消し用のデータは、変更されたマシンに残ります。

- すべてのリクエストには、対象として選択したマシンが指定されます。遅れて届いたリクエストが別のマシンに適用されることはありません。
- 応答がなかった変更は、決して再実行されません。
- ヘルパーは設定ファイルの行をプレビューに含めず、設定された MCP のアドレスやコマンド引数を送信しません。
- どちらの側も、SSH 経由の GitHub 同期を拒否します。

比較では、別の読み取り専用接続がソースの一覧を提供します。この一覧にファイルの本文は含まれません。転送されるのは選択した項目だけです。宛先はパス、所有権、内容を検証し、スタンプを確認して、結果を確かめます。

## 同期とストレージ

GitHub 同期はユーザーの `gh` を経由するため、nikothine は GitHub のキーを保持しません。前回の同期時のハッシュを使って両側を比較し、公開リポジトリは拒否します。受信データは、見知らぬ人から受け取ったファイルと同じように検証します。ライブラリはこの Mac にマスターコピーを保持し、確認済みのコピーを各エージェント固有の場所に書き込みます。

nikothine のデータは、macOS では `~/Library/Application Support/nikothine`、Linux では `~/.local/share/nikothine` にあります。SSH セッションとログインシェルが同じデータを参照できるように、`XDG_DATA_HOME` は無視します。以前のバージョンが Linux 上の macOS 形式の場所に残したデータは、1 回のリネームで移動します。移動できない場合は、その場所のまま使い続けます。削除したフォルダーは、macOS では `~/.Trash`、Linux では `~/.local/share/Trash` にある freedesktop.org 仕様のゴミ箱に移動します。

| ファイル | 内容 |
| --- | --- |
| `changes/` | 取り消し用のレシートと元のファイル |
| `usage.sqlite` | 各使用のスキル、エージェント、プロジェクトフォルダー、セッション、時刻 |
| `profiles.json`, `ignored.json`, `protected-files.json` | プロファイル、無視した問題、ファイル保護 |
| `library-index.json`, `library-*.json`, `skill-sources.json` | ライブラリのマスターと、記録されたソース |
| `cloud.json`, `inventory-id.json` | GitHub 同期の状態 |
| `skill-intent.json` | CLI と共有する、そのままにした差分。名前やパスは含まない |
| `app-data.json` | デスクトップアプリのデータ |
| `managed.json` | 別のツールが管理するファイルとスキルの省略可能な一覧 |
| `gateway/` | ゲートウェイトークン。Linux では `~/.local/state/nikothine/gateway/`。オーナーキーは macOS ではログインキーチェーンに保存される |

エージェントのシークレットは、ログにもデータベースにも記録しません。例外は、取り消し用のプライベートなコピーと、ゲートウェイ自身の認証情報です。[プライバシー](privacy.md)を参照してください。

## ゲートウェイ

`apps/gateway` は独立したサービスです。各マシンはブラウザーでペアリングし、各エージェントは `nikothine gateway serve` を通じてゲートウェイに接続します。クライアントの認証情報と上流の認証情報は、[MCP authorization](https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization) に従って分離されています。ゲートウェイは上流サーバーとの MCP OAuth を自ら実行し、そのトークンを暗号化して保存します。プロトコルは[ゲートウェイのコントラクト](../../apps/gateway/CONTRACT.md)にあります。

## エージェントのルールと情報源

以下の表は、エンジンが前提としている内容と、各前提の根拠を記録したものです。「実測」は、2026 年 12 月にエージェントを実行して観察したことを意味します。Grok Build のガイドは Grok Build に同梱され、`~/.grok/docs/user-guide/` にあります。エージェントの動作が変わった場合は、コードとこのセクションを一緒に更新してください。

### スキル

`crates/core/src/agents/` で実装しています。

| エージェント | ユーザーのスキルフォルダー | 名前が衝突した場合 | 自身による報告 |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/skills`、その `synced` フォルダー、有効なプラグイン | エンタープライズ、ユーザー、プロジェクトの順。プラグインのスキルには接頭辞が付く。（[docs](https://code.claude.com/docs/en/skills)） | プラグインのみ: `claude plugin list --json` |
| Codex | `~/.agents/skills`、`~/.codex/skills`、プラグイン、同梱 | 両方とも一覧に残る。2 回到達したフォルダーは 1 つと数える。（[docs](https://developers.openai.com/codex/skills)、および実測） | `codex debug prompt-input` |
| Grok Build | `~/.grok`、`~/.agents`、`~/.claude`、`~/.cursor` の `skills`、次に `[skills] paths`、同梱、プラグイン | この順で最初のものが優先される。ただし、名前がフォルダー名と一致するスキル同士に限る。プラグインではフォルダー名で決まる。名前が使用済みのプラグインスキルは `plugin:name` として引き続き使える（`~/.grok/docs/user-guide/08-skills.md`、および実測） | `grok inspect --json` |
| OpenCode | 同梱、`~/.claude/skills`、`~/.agents/skills`、`~/.config/opencode/skills`、次に設定の `skills` エントリ。プラグインでさらに追加される | この順で最後のものが優先される。ドキュメントにはプラグインの順位が記載されていない。（[docs](https://opencode.ai/docs/skills)） | サーバー稼働中の `opencode api get /api/skill` |
| Antigravity | `~/.gemini/config/skills`、`~/.agents/skills`、同梱。CLI は `~/.gemini/antigravity-cli/skills` と `~/.gemini/skills` も読み込む | CLI 固有の 2 つのフォルダーが優先され、次にこの順で最初のもの。プラグインのスキルには接頭辞が付く。（[docs](https://antigravity.google/docs/customization-discovery)） | プラグインのみ: `agy plugin list --json` |
| fx | `~/.fx/skills` と `~/.agents/skills`（fx 0.0.21 で実測。`fx.sh/docs` には以前のエージェント横断フォルダーが記載されていた） | すべて一覧に残る。`$name` と入力しても、1 つ選ぶまでどれも読み込まれない。（[docs](https://fx.sh/docs/capabilities/skills)） | 読み込みに失敗するスキルのみ: `fx doctor skills --json`。`nikothine verify` はこれを使わない |

### スキルの切り替え

| エージェント | 1 つのスキルに対する設定 | 情報源 |
| --- | --- | --- |
| Claude Code | `~/.claude/settings.json` の `skillOverrides`。プラグインのスキルは対象外で、アカウントのスキルは claude.ai でオフにする | [Docs](https://code.claude.com/docs/en/skills) |
| Codex | `name` と `enabled` を持つ `[[skills.config]]`。プラグインと同梱のスキルにも有効。最後のものが優先される | 0.180 で実測 |
| Grok Build | `[skills] disabled`。プラグインのスキルにも有効 | 2.0.25 で実測 |
| OpenCode | `permissions` ルール。最後に一致したものが優先される | [Docs](https://opencode.ai/docs/skills) と実際のセッション |
| Antigravity | `~/.gemini/config/skills.json` の `exclude` にフォルダー名を指定する。プラグインのスキルと CLI の 2 つのフォルダーは対象外 | [Docs](https://antigravity.google/docs/customization-discovery) |
| fx | なし | [Docs](https://fx.sh/docs/capabilities/skills) |

fx は自身のフォルダー内のリンクをたどらないため、コピーを使います。

### スキルの使用状況

| エージェント | 情報源 | ラベル |
| --- | --- | --- |
| Claude Code | `Skill` ツールの呼び出し。入力された `/name` コマンドは別に数える | 正確 |
| OpenCode | データベース内の `skill` ツールの呼び出し | 正確 |
| Codex、Grok Build、fx | `<name>/SKILL.md` を読み取るツール呼び出しを含むセッション。1 回の呼び出しで 5 個を超えるスキル名が出る場合は検索とみなす | 推定 |
| Antigravity | ログがバイナリ形式で、デコードしていない | 不明 |

### 指示ファイル

`crates/core/src/instructions/sources.rs` で実装しています。

| エージェント | すべてのプロジェクト | プロジェクト内 | 上限 | 自身による報告 |
| --- | --- | --- | --- | --- |
| Claude Code | `~/.claude/CLAUDE.md` とそのインポート、`~/.claude/rules/` | `CLAUDE.md`、なければ `AGENTS.md`。（[docs](https://code.claude.com/docs/en/memory)） | 1 ファイル 4 MiB | セッション内のみ: `/context all` |
| Codex | `~/.codex/AGENTS.override.md`、なければ `~/.codex/AGENTS.md` | 同じ 2 つの名前で、リポジトリのルートから下へ、フォルダーごとに 1 ファイル。（[docs](https://developers.openai.com/codex/guides/agents-md)） | プロジェクトの全ファイル合計で 32 KiB。グローバルファイルは含まない。実測 | 全文を含む `codex debug prompt-input` |
| Grok Build | `~/.grok/AGENTS.md`、加えて Claude Code のファイルとルール、および `~/.cursor/rules` のルール（インポートは除く） | フォルダーを信頼した後、すべての `AGENTS.md` と `CLAUDE.md`（`~/.grok/docs/user-guide/12-project-rules.md`） | なし | `grok inspect --json` |
| OpenCode | `~/.config/opencode/AGENTS.md`、なければインポートを除く `~/.claude/CLAUDE.md`。次に設定の `instructions` | ホームフォルダーまでの各フォルダーで `AGENTS.md`、なければ `CLAUDE.md`。最も近いフォルダーが先。（[docs](https://opencode.ai/docs/instructions)） | 見つからない | 見つからない |
| Antigravity | `~/.gemini` と `~/.gemini/config` の `AGENTS.md` と `GEMINI.md`、および `~/.gemini/config/rules/` | 同じ 2 つの名前と `.agents/rules/`。（[docs](https://antigravity.google/docs/rules)） | 1 ファイル 24,000 バイト、合計 20,000 トークン。`@[label](path)` と記述したファイルは含まれ、`@path` と記述したものは含まれない | アプリ内またはセッション内のみ |
| fx | `~/.fx/AGENTS.md` | `AGENTS.md`。（[docs](https://fx.sh/docs/configure-fx/project-instructions)） | 1 ファイル 64 KiB、合計 128 KiB | 見つからない |

### MCP サーバー

`crates/core/src/mcp.rs` と `repair/server.rs` で実装しています。形式は、各エージェントの `mcp add` を観察して確認しました。

| エージェント | ファイル | 切り替え | 情報源 |
| --- | --- | --- | --- |
| Claude Code | `~/.claude.json` | 読み取り専用 | 2.1.358 で実測 |
| Codex | `~/.codex/config.toml` | `mcp_servers.<name>.enabled` | [Docs](https://developers.openai.com/codex/mcp/) |
| Grok Build | `~/.grok/config.toml`、加えて Claude Code のファイルと `~/.cursor` のレガシーファイル | `enabled` と `disabled_mcp_servers` | 2.0.25 の `mcp enable`、`mcp disable`、`mcp list --json` で実測。Grok Build のガイドの `07-mcp-servers.md` |
| OpenCode | `~/.config/opencode/opencode.json` または `.jsonc` | `mcp.servers.<name>.disabled`。古いフラット形式のエントリは読み取り専用 | [Docs](https://opencode.ai/docs/mcp-servers/) |
| Antigravity | `~/.gemini/config/mcp_config.json` | 読み取り専用 | 1.6.4 で実測 |
| fx | `~/.fx/mcp.json` | 読み取り専用 | 0.0.21 で実測 |

Grok Build の `inspect` は、`mcp list` が省略する、Claude Code から継承したサーバーも表示します。プラグインによる登録は読み取り専用です。

### 公開 MCP エンドポイント

複数のマシンへの登録と、**接続テスト** での確認ができるのは、これらの組み込みアドレスだけです。相手側のマシンはサービス名を指定するだけで、アドレスを指定することはありません。

| サービス | アドレス | 情報源 |
| --- | --- | --- |
| Figma | `https://mcp.figma.com/mcp` | [Figma](https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/) |
| Notion | `https://mcp.notion.com/mcp` | [Notion](https://developers.notion.com/guides/mcp/get-started-with-mcp) |
| Linear | `https://mcp.linear.app/mcp` | [Linear](https://linear.app/docs/mcp) |
| Zapier | `https://mcp.zapier.com/api/v1/connect` | [Zapier connections](https://docs.zapier.com/mcp/overview/how-connections-work)、[multi-client servers](https://docs.zapier.com/mcp/overview/how-servers-work)、[Antigravity sign-in](https://docs.zapier.com/mcp/get-started/connect/antigravity) |

他のエージェントを読み取り専用で調査する際の情報源は、[エージェントの調査](agent-inspection.md)にあります。

## 既知の制限

- Claude Code、Antigravity、fx には、読み込むすべてのスキルを一覧表示する既知のコマンドがありません。セッション外で指示ファイルを報告するのは、Codex と Grok Build だけです。
- Claude Code の `skillOverrides` と Antigravity の `exclude` は、ドキュメントの記述に従っています。
- 読み取れない frontmatter を OpenCode と Antigravity がどう扱うかは不明です。スキャンでは読み込まれると報告します。
- OpenCode のプラグインはプログラムであり、任意の名前でスキルを登録できます。差異がある場合は `verify` が示します。
- MCP の一覧には、claude.ai アカウントのコネクタのように、設定ファイルやスキルを持つプラグインで宣言されていないサーバーは含まれません。そのため、「MCP サーバーがない」ルールは、Claude Code については何も報告しません。
- Grok Build のログには時刻もプロジェクトもありません。使用回数にはログの更新日時を使います。
- OpenCode の `instructions` 設定にあるパターンと Web アドレス、および Antigravity の `rules.json` にある追加のルールフォルダーは読み込みません。
- 「探す」は skills.sh のバージョン指定のない検索アドレスを使っており、予告なく変更される可能性があります。

## テスト

`scripts/check.sh` はオフラインのチェックを実行します。テストは架空のホームフォルダーを作成するため、共有フィクスチャはありません。`scripts/live/` は、実際のエージェント、SSH ホスト、GitHub に対して受け入れテストを実行します。[コントリビューションガイド](../../CONTRIBUTING.ja.md)と[リリース](releasing.md)を参照してください。
