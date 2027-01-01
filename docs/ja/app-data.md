# アプリデータ

デスクトップアプリが `app-data.json` に保存する内容、そのバックアップと復元の方法、アプリによる読み書きの仕組みを説明します。

## 保存場所

デスクトップアプリは、アプリ内で保存した内容を `~/Library/Application Support/nikothine/app-data.json` に保持します。このファイルは自分のアカウント専用（モード 0600）で、webview をリセットしても残り、Time Machine などのホームフォルダーのバックアップに含まれます。この Mac から管理する SSH マシンのデータも、同じファイルに保存されます。

プロファイル、ライブラリのマスターコピー、無視した問題、ファイル保護、取り消し履歴は、同じフォルダー内のそれぞれ専用のファイルに保存されます。このページで扱うのは `app-data.json` だけです。他のファイルは[アーキテクチャ](architecture.md#同期とストレージ)に一覧があります。

## バックアップと復元

```bash
nikothine data show
nikothine data export -o ~/nikothine-data.json
nikothine data import ~/nikothine-data.json           # 変更内容を表示する
nikothine data import ~/nikothine-data.json --apply
nikothine data import ~/nikothine-data.json --replace --apply
```

- `export` はプライベートなファイルを新規作成し、既存のファイルは決して上書きしません。`-o` を指定しない場合はデータを出力します。
- `import` はこの Mac にないエントリを追加し、内容が異なるエントリは手元のものを維持します。`--replace` はデータをバックアップと一致させ、その前に以前のデータを同じフォルダーの `app-data.before-import-<time>.json` に保存します。
- 自動修復に対する一回限りの承認（`monitor-approval`）は、エクスポートもインポートもされません。
- サーバーセット、アクティビティ、セットアップ履歴は、ホームフォルダーをキーにしています。ユーザー名が異なる Mac では、これらのエントリはインポートされますが表示されません。

エクスポートには、スキル、サーバー、マシン、リポジトリの名前、ファイルパス、除外理由が含まれます。非公開のまま保管してください。

## 形式

```json
{
  "format": "nikothine-app-data",
  "version": 1,
  "migrated": true,
  "entries": { "monitor-enabled": "yes", "named-setups-v1": "[]" }
}
```

各値は、アプリが保存した文字列そのもので、通常は JSON です。

| キー | 内容 |
| --- | --- |
| `named-setups-v1` | 保存したスナップショット |
| `["server-sets-v1", machine, home]` | サーバーセット |
| `["library", machine, item, agent]` | ライブラリの割り当てと除外 |
| `managed-destinations`, `ssh-destinations` | 管理対象のマシンと最近接続したマシン |
| `machine-checks-v1` | 最近の比較結果 |
| `["kept-differences", machine]` | そのままにした差分 |
| `["activity-v1", machine, home]`、および `:last` と `:seen` を付けたもの | アクティビティ履歴、前回のスキャンのフィンガープリント、確認済みにした時刻 |
| `["setup-v1", machine, home]` | 日次のセットアップ履歴 |
| `["instruction-budget", machine, agent]` | トークン予算 |
| `monitor-enabled`, `monitor-approval` | 監視の設定 |
| `last-sync` | 前回の GitHub 同期で移動した内容 |
| `nikothine.sharedRepository` | 共有ソースリポジトリ |
| `onboarding-dismissed` | オンボーディングを完了したかどうか |
| `ignored-problems` | アプリが専用ファイルに移すまでの間のみ |

テーマ、サイドバー、並び順、最後に選んだエージェントなどの表示設定は、webview の localStorage に保持されます。

## 仕組み

コードは `apps/desktop/src/storage.ts`、`apps/desktop/src-tauri/src/app_data.rs`、`crates/core/src/app_data.rs` にあります。

- `main.tsx` は、アプリの起動前にファイルを読み込みます。`apps/desktop/src/storage.ts` はその内容をメモリに保持し、各変更を `app_data` コマンドを通じて `crates/core/src/app_data.rs` に書き込みます。
- 初回起動時に、表示設定を除くすべての localStorage のエントリをコピーし、同じ書き込みで `migrated` を設定します。古いコピーは使われないまま webview に残り、再び読み込まれることはありません。先に `nikothine data import` でファイルが作成されていた場合は、インポートしたエントリが優先され、残りはそのままコピーされます。
- 書き込む側はフォルダーをロックし、ファイルを読み直して、自分のキーだけを変更し、ファイルをアトミックに置き換えます。アプリは、フォーカスを得たときと 15 秒ごとに、外部からの変更を確認します。
- 2 つの書き込み元が同じキーを変更した場合、アクティビティの行はマージされ、セットアップ履歴などの自動記録は最新の値が採用されます。それ以外は最初の書き込みが残り、もう一方のウインドウには変更が保存されなかったと表示されます。
- 自動修復の承認は、修復の実行前にファイルから削除されるため、実行されるのは最大 1 回です。
- 書き込みに失敗すると通知を表示し、再試行します。アプリを終了すると、未書き込みの変更は失われます。
- 破損したファイルや、バージョンが不明なファイルは、決して上書きしません。アプリは起動時に停止し、理由を説明します。バックアップからファイルを復元するか、ファイルを別の場所に移してエクスポートをインポートしてください。インポートせずに移した場合、webview に古い localStorage の値が残っていれば、アプリはそれを再びコピーします。
- ブラウザーの開発ビルドとテストでは、引き続き localStorage を使います。

## データを追加する

新しい永続データを保存するには、`localStorage` ではなく `storage.ts` の `storage` を使い、上の表にキーを追加してください。
