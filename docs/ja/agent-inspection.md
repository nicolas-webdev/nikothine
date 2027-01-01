# エージェントの調査

読み取り専用の比較機能（**エージェント → 概要**）がどう動くか、エージェントごとにどの設定を読み取るか、どこに限界があるかを説明します。

## 比較を開く

デスクトップアプリで**エージェント → 読み込み済みの構成を比較**を開きます。エージェントが 1 つだけの場合は**読み込み済みの構成**という名前になります。プロジェクトのルートを選ぶと、プロジェクトの指示ファイルと設定が追加されます。個人設定に戻るか、スキャンを更新すると、選択は解除されます。

プロジェクトの選択画面は、フォルダーを直接 Rust に渡します。コマンドは選択中のセッションがローカルであることを確認し、エージェントを起動せず、設定も保存しません。コードは `apps/desktop/src/agent-inspection.tsx` と `apps/desktop/src-tauri/src/agent_inspection.rs` にあります。

## 比較の読み方

- スキルと MCP のエントリは、現在のマシンのスキャン結果から取得します。
- 呼び出し名、ファイル内容、自動呼び出しの設定が同じスキルは一致とみなします。
- 名前、サーバーの識別情報、有効状態が同じサーバーエントリは一致とみなします。
- 不明な状態は表示されたままになります。無効化されたエントリや、ほかの定義に隠された（シャドウされた）エントリは除外します。
- 指示ファイルには既存の指示ファイルリーダーを使うため、継承やインポートされたファイルも含まれます。内容、オンデマンド状態、読み込み順のすべてが比較に影響するため、順序が変わると複数のファイルが差分ありになることがあります。

## 設定

インスペクターは標準のパスを使います。プロジェクト設定は選択したディレクトリのみを確認し、親ディレクトリはたどりません。指示ファイルリーダーは、各エージェント独自の継承ルールを引き続き使います。

起動引数、信頼設定、管理ポリシー、実行中のセッション、環境変数、独自の設定ルートによって、実際の結果が変わることがあります。インスペクターは、シンボリックリンク、読み取れない設定、1 MiB を超えるファイルをスキップします。表示するのは、認識できるモデル識別子、既知の Claude 更新チャンネル、ソースのパスのみです。どのコマンドも環境変数を展開せず、プロバイダーに設定された独自ディレクトリも開きません。

| エージェント | 読み取る内容 |
| --- | --- |
| Claude Code | [設定](https://code.claude.com/docs/en/settings)は、個人、プロジェクト、プロジェクトローカルの JSON が順に重ねて適用されます。[更新チャンネル](https://code.claude.com/docs/en/setup)はモデルとは独立しています |
| Codex | 標準の TOML ファイルと、指定がある場合は選択中のプロファイルのモデル（[設定](https://developers.openai.com/codex/config-basic/)）。[指示ファイルの優先順位](https://developers.openai.com/codex/guides/agents-md/)は別に計算します |
| OpenCode | グローバルとプロジェクトの JSON または JSONC（[config](https://opencode.ai/docs/config/)） |
| Grok Build | ユーザーレベルの `models.default` 設定。プロジェクト設定では指定されません（[リファレンス](https://docs.grok.com/build/settings/reference)） |
| GitHub Copilot CLI | `settings.json`（[リファレンス](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-config-dir-reference)）。読み取りのみ |
| Gemini CLI | `settings.json`（[リファレンス](https://geminicli.com/docs/reference/configuration/)）。読み取りのみ |

フォルダーがあるだけではローカルデータの存在を示すにすぎず、インストールされている証拠にはなりません。

## プロバイダーのフォルダー

- **T3 Code。** [Codex](https://t3.codes/docs/providers-codex) と [Claude](https://t3.codes/docs/providers-claude) のインスタンスは、別々の設定フォルダーを指定できます。リーダーは `~/.t3/userdata/settings.json` の [`providerInstances` マップ](https://github.com/pingdotgg/t3code/blob/main/packages/contracts/src/settings.ts)にある、明示された `config.homePath` の値を確認します。アカウントのホームと環境変数による上書きは無視します。
- **Orca。** マーカーファイルがある [Codex 管理ホーム](https://github.com/stablyai/orca/blob/main/src/main/codex-accounts/managed-homes/codex-managed-home-path.ts)と [Claude プロファイル](https://github.com/stablyai/orca/blob/main/src/main/claude-accounts/profiles/claude-profile-paths.ts)のレイアウトのみを一覧表示します。マーカーの内容と認証情報は読み取りません。

これらの場所は、使われていないアカウントのものである可能性があります。

管理対象のエージェントがスキル、指示ファイル、MCP サーバーを読み込む方法の情報源は、[アーキテクチャ](architecture.md#エージェントのルールと情報源)にまとめています。
