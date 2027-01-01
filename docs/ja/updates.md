# 更新

ダウンロード版の nikothine は、署名済みの GitHub リリースから更新します。新しいバージョンが出るとアプリが知らせ、ユーザーが実行したときだけインストールし、戻せるように以前のバージョンを保持します。

## アプリで更新する

アプリは起動時と、開いている間は 4 時間ごとに新しいバージョンを確認します。新しいバージョンがあると、サイドバーに **1.2.0 に更新**（数字は新しいバージョン）が表示されます。

1. その通知を選ぶか、**設定 → アプリのアップデート**を開いて**更新を確認**を選びます。
2. 必要に応じて**リリースノート**を読み、変更内容を確認します。
3. **今すぐ更新**を選びます。

nikothine はリリースをダウンロードして検証し、インストールしてから再起動します。ダウンロード中も作業を続けられます。エージェントのファイルと設定は変更しません。

アプリが自身を更新するには、`/Applications` または `~/Applications` にある必要があります。この方法でインストールした更新には、ブラウザーでのダウンロードで必要になる**このまま開く**の手順は不要です。[初回起動](getting-started.md#手動ダウンロード版の初回起動)を参照してください。

### 更新されるもの

- アプリと、`~/.local/bin`（または `~/.cargo/bin`）の `nikothine` コマンドは一緒に更新されます。
- 各 Mac には、そのチップ（Apple silicon または Intel）向けのビルドが適用されます。Apple silicon の Rosetta で動いている Intel 版は、次の更新で Apple silicon 版に移行します。
- ディスクイメージからアプリだけをインストールした場合は、最初の更新で `~/.local/bin/nikothine` にコマンドも追加されます。確定前の確認画面に表示されます。
- `--cli-only` でコマンドだけをインストールした場合、更新してもアプリは追加されません。
- Mac では、その他のフォルダーにインストールしたコマンドは、自身の更新やロールバックができません。同じ `NIKOTHINE_BIN_DIR` を指定してインストーラーを再実行すると更新できます。
- この Mac に保存された Linux ヘルパーも更新されます。

## ターミナルから更新する

```sh
nikothine update --check     # 新しいバージョンの有無を表示
nikothine update             # ダウンロード、検証、インストール
nikothine update --restart   # アプリが開いている場合は終了して再起動
```

`nikothine update` はすぐにインストールします。解析可能な出力が必要な場合は `--json` を付けます。[コマンドリファレンス](cli.md#nikothine-update)を参照してください。

### Linux の場合

`nikothine update` は、実行したコマンドをその場で置き換え、横にバックアップを残します。そのフォルダーに書き込めない場合は、インストールしたユーザーとして更新を実行するか、[インストーラー](getting-started.md#インストール)で自分用のコピーをインストールしてください。

## 更新の検証方法

各リリースには、バージョンと、全ファイルのサイズおよび SHA-256 チェックサムを記載したマニフェスト `release.json` があります。マニフェストは ed25519 鍵で署名され、nikothine は対応する公開鍵を内蔵しています。

何かを置き換える前に、nikothine は次の処理を行います。

1. マニフェストの署名を検証します。
2. インストール済みより古いバージョンを拒否します。
3. HTTPS でファイルをダウンロードし、サイズとチェックサムを確認します。
4. 非公開のフォルダーに展開し、想定外の内容があれば拒否します。
5. プログラムが告知されたバージョンであり、正しく起動することを確認します。

いずれかの手順が失敗した場合は、何もインストールされません。Git、Rust、Node.js は不要です。関連するリクエストは[プライバシー](privacy.md#アップデート確認)で説明しています。

## ロールバックする

更新のたびに、置き換えられたバージョンは横の `.nikothine-backups` フォルダーに移動されます。戻すには、**設定 → アプリのアップデート**で**ロールバック…**を選ぶか、次を実行します。

```sh
nikothine update --rollback --check   # 変更内容の表示のみ
nikothine update --rollback           # 確認してから入れ替え
nikothine update --rollback --yes     # 確認せずに入れ替え
```

ロールバックに接続は不要です。直前の更新で置き換えた部分だけを入れ替え、もう一度ロールバックすると新しいバージョンに戻ります。

nikothine は、ロールバックで戻す前のバージョンは再通知しません。次のリリースは通常どおり案内されます。それでもスキップしたバージョンをインストールするには、**再インストール…**を選ぶか、`nikothine update --force` を実行します。

特定の古いバージョンをインストールするには、インストーラーを使います。

```sh
curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh -s -- --version 1.0.0
```

## 他のマシンと Linux ヘルパー

この Mac を更新しても、他のマシンは更新されません。**同期 → マシンの管理**、設定の**すべてのマシンで更新**、または `nikothine update <host>` で更新してください。[マシン](machines.md#マシンに-nikothine-をインストールまたは更新する)を参照してください。

同じ種類のチップを持つ Mac には、この Mac にあるアプリのコピーが送られます。チップが異なる Mac（Apple silicon と Intel）の場合は次のとおりです。

- **ダウンロード版のビルド**は、確認後、または `nikothine update <host>` の実行時に、同じ署名済みリリースから対応するアプリを取得します。アプリは `~/Library/Caches/nikothine/other-macs` に保存されます。
- **ソースからのビルド**には、別のチップ向けのアプリがありません。その Mac で[インストーラー](getting-started.md#インストール)を実行するか、[リリース手順](releasing.md#ローカルビルド)に従ってクロスコンパイルしてください。

Linux マシンには、小さなヘルパーが必要です。これは `nikothine` コマンドの Linux ビルドです。

- **アプリがある場合:** ダウンロード版のアプリには、Linux arm64 と x64 のヘルパーが含まれています。**同期 → マシンの管理**でマシンを追加し、**確認**を選んでから**インストール内容を確認**を選びます。
- **コマンドだけがある場合:** Mac で `nikothine update <host>` を実行します。お使いのバージョンの署名済みリリースから対応するヘルパーをダウンロードし、`~/Library/Application Support/nikothine/helpers` に保存します。
- **マシン上で直接行う場合:** そのマシンでインストーラーを実行します。

## ソースからのビルド

[nikothine を自分でビルドした場合](getting-started.md#ソースからビルドする)、更新はクローンしたリポジトリの `main` の最新コミットに追従します。**最新版に更新**または `nikothine update` は、そのコミットを `~/Library/Caches/nikothine/source` に取得し、Mac 上でビルドしてインストールします。Git、Rust、Node.js、pnpm が必要で、Mac でのみ動作します。ロールバックも同様に使えます。

`scripts/build-linux-helpers.sh --install` でビルドしてインストールした Linux ヘルパーは、クロスツールチェーンがある場合、更新のたびに再ビルドされます。[リリース手順](releasing.md#ソースビルド用の-linux-ヘルパー)を参照してください。

### リポジトリの履歴が変わった場合

たとえばリポジトリが新しい履歴で作り直され、お使いのビルドの元になったコミットが `main` に含まれなくなった場合、`nikothine update` は停止して確認を求めます。新しい履歴に移行するには `nikothine update --force` を実行します。以降の更新は通常どおり動作します。新しい履歴のバージョン番号は、同じかそれより大きい必要があります。

### チャンネルを切り替える

`~/Library/Application Support/nikothine/update.json` を作成します。

```json
{ "channel": "release" }
```

`"release"` は署名済みリリースを、`"source"` は `main` に追従します。ファイルを削除すると、ビルドの既定値に戻ります。このファイルは、自分だけが書き込めるようにする必要があります。ソースビルドでは、`"repository"` と `"branch"` も指定できます。Linux では `~/.local/share/nikothine/update.json` です。

## 更新に失敗した場合

直近の更新のログは `~/Library/Logs/nikothine/update.log`、Linux では `~/.local/state/nikothine/update.log` にあります。

| メッセージ | 対処法 |
| --- | --- |
| Could not download from github.com（github.com からダウンロードできません） | 接続やプロキシを確認して、再試行してください。 |
| Move nikothine to the Applications folder（nikothine をアプリケーションフォルダーに移動してください） | アプリを終了し、Applications にドラッグして、そこから開いてください。 |
| … is outside ~/.local/bin and ~/.cargo/bin（… は ~/.local/bin と ~/.cargo/bin の外にあります） | 同じ `NIKOTHINE_BIN_DIR` を指定してインストーラーを再実行するか、コマンドを `~/.local/bin` に移動してください。 |
| You cannot write to /Applications（/Applications に書き込めません） | [リリースページ](https://github.com/nicolas-webdev/nikothine/releases/latest)から新しいバージョンをダウンロードするか、`~/Applications` に再インストールしてください。 |
| The signature of the release is not valid, or a file does not match（リリースの署名が無効、またはファイルが一致しません） | 数分後に再試行してください。解消しない場合は回避しようとせず、[セキュリティポリシー](../../SECURITY.ja.md)に従って報告してください。 |
| This release needs a newer updater（このリリースには新しいアップデーターが必要です） | インストーラーを再実行してください。 |
| Another nikothine update is already running（別の nikothine の更新が実行中です） | 他の更新が終わるまで待ってください。 |

その他のヘルプは[トラブルシューティング](troubleshooting.md)にあります。
