# コマンドラインリファレンス

コマンドラインツール `nikothine` のすべてのコマンドとオプションです。内容は組み込みのヘルプに基づいています。

## 基本

```sh
nikothine <command> [options]
nikothine <command> --help
nikothine --version
```

[インストーラー](getting-started.md#インストール)でインストールします。`--version` はバージョン、コミット、ビルド日を表示します。

- `--apply` オプションを持つコマンドは、指定しない場合はプレビューを表示するだけです。`--apply` を指定すると、実行時点で変更内容を改めて算出します。
- `on`、`off`、`undo <id>`、`profile save`、`profile delete`、`update` は即座に実行されます。
- `--json` がプレビューを出力するコマンドでは、`--apply` と併用できません。
- 変更は[ファイル保護](guide.md#設定)に従い、アプリの履歴に表示されます。
- 特に記載がなければ、終了ステータスは成功時 0、エラー時 1、使い方が不正な場合 2 です。

### エージェント名

| 名前 | エージェント |
| --- | --- |
| `claude` | Claude Code |
| `codex` | Codex |
| `grok` | Grok Build |
| `opencode` | OpenCode |
| `agy` | Antigravity |
| `fx` | fx |

## すべてのコマンド

| コマンド | 説明 |
| --- | --- |
| [`scan`](#nikothine-scan) | エージェント、スキル、各エージェントが各スキルを読み込むかどうかを一覧表示する |
| [`show`](#nikothine-show) | 1 つのスキルをすべてのエージェントについて表示し、各問題の理由を示す |
| [`usage`](#nikothine-usage) | 各スキルの使用回数をエージェントのログから数える |
| [`instructions`](#nikothine-instructions) | AGENTS.md など、各エージェントが読み込む指示ファイルを一覧表示する |
| [`status`](#nikothine-status) | CPU、メモリ、ホームディスクの使用状況を表示する |
| [`verify`](#nikothine-verify) | スキャン結果を、各エージェントが読み込むと報告する内容と比較する |
| [`on`](#nikothine-on) | 1 つのエージェントでスキルをオンにする |
| [`off`](#nikothine-off) | 1 つのエージェントでスキルをオフにする |
| [`add`](#nikothine-add) | 別のエージェントが持つスキルをエージェントに追加する |
| [`delete`](#nikothine-delete) | スキルのフォルダーまたはリンクを 1 つ削除する。フォルダーはゴミ箱に移動する |
| [`sync`](#nikothine-sync) | スキルのすべてのコピーを同じ内容にし、その状態を保つ |
| [`fix`](#nikothine-fix) | 既知の修復方法がある問題を探し、修復を表示または実行する |
| [`undo`](#nikothine-undo) | 変更を取り消す。名前を指定しなければ変更を一覧表示する |
| [`profiles`](#nikothine-profiles) | プロファイル（名前を付けたスキルの集合）を一覧表示する |
| [`profile`](#nikothine-profile) | プロファイルの表示、保存、削除、またはそのスキルのオン／オフを行う |
| [`export`](#nikothine-export) | 共有できる 1 つのファイルにプロファイルを書き出す |
| [`import`](#nikothine-import) | 他の人が共有したファイルからプロファイルを取り込む |
| [`gateway`](#nikothine-gateway) | 自分のゲートウェイを介してエージェント間でコネクタを共有する |
| [`data`](#nikothine-data) | デスクトップアプリが保存しているデータをバックアップまたは復元する |
| [`update`](#nikothine-update) | このマシンの nikothine を更新する、またはこの Mac のビルドを SSH 経由で他のマシンにコピーする |

## 調査

### nikothine scan

エージェント、スキル、各エージェントが各スキルを読み込むかどうかを一覧表示します。

```sh
nikothine scan [OPTIONS]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `--json` | すべてを JSON で出力します。 |

読み取り専用です。起動するプログラムはエージェント自身のバージョン確認だけです。`CODEX_HOME` などの変数が[エージェントのフォルダーを移動している](troubleshooting.md#エージェントのフォルダーが移動された)場合は警告します。

### nikothine show

1 つのスキルをすべてのエージェントについて表示し、各問題の理由を示します。

```sh
nikothine show <SKILL>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<SKILL>` | スキルの名前。 |

### nikothine usage

各スキルの使用回数をエージェントのログから数えます。

```sh
nikothine usage [OPTIONS]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `--json` | すべてを JSON で出力します。 |

各エージェントの数え方は[使用回数](skills.md#使用回数)を参照してください。

### nikothine instructions

AGENTS.md など、各エージェントが読み込む指示ファイルを一覧表示します。

```sh
nikothine instructions [OPTIONS] [FOLDER]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `[FOLDER]` | このプロジェクトフォルダーのファイルも読み込みます。 |
| `--json` | すべてを JSON で出力します。 |

出力するのはパス、サイズ、検出結果で、ファイルの本文は出力しません。

### nikothine status

CPU、メモリ、ホームディスクの使用状況を表示します。

```sh
nikothine status [OPTIONS]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `--json` | 計測値を `resources` の下に入れて JSON で出力します。 |

### nikothine verify

スキャン結果を、各エージェントが読み込むと報告する内容と比較します。

説明のつかない差異がある場合は 1 で、エージェントが応答しなかった場合は 2 で終了します。

```sh
nikothine verify [OPTIONS]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `--json` | すべてを JSON で出力します。 |

各エージェント自身の確認用コマンドを実行します。OpenCode はサーバーが稼働している間だけ応答します。

## スキルの変更

### nikothine on

1 つのエージェントでスキルをオンにします。

```sh
nikothine on <SKILL> <AGENT>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<SKILL>` | スキルの名前。 |
| `<AGENT>` | エージェント。[エージェント名](#エージェント名)を参照してください。 |

即座に実行されます。`nikothine undo <id>` で元に戻せます。

### nikothine off

1 つのエージェントでスキルをオフにします。

```sh
nikothine off <SKILL> <AGENT>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<SKILL>` | スキルの名前。 |
| `<AGENT>` | エージェント。[エージェント名](#エージェント名)を参照してください。 |

即座に実行されます。`nikothine undo <id>` で元に戻せます。

### nikothine add

別のエージェントが持つスキルをエージェントに追加します。

`--apply` を指定しない場合は、変更内容を表示するだけです。リンクにすると、両方のエージェントで 1 つのフォルダーを使います。

```sh
nikothine add [OPTIONS] <SKILL> <AGENT>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<SKILL>` | スキルの名前。 |
| `<AGENT>` | エージェント。[エージェント名](#エージェント名)を参照してください。 |
| `--copy` | リンクではなく独立したコピーを作成します。 |
| `--move` | スキルを元の場所から移します。 |
| `--from <FROM>` | 複数ある場合に、取り込むスキルフォルダーを指定します。 |
| `--apply` | 変更を実行します。 |
| `--json` | プレビューを JSON で出力します。 |

`--copy` と `--move` は併用できません。

### nikothine delete

スキルのフォルダーまたはリンクを 1 つ削除します。フォルダーはゴミ箱に移動します。

`--apply` を指定しない場合は、変更内容を表示するだけです。

```sh
nikothine delete [OPTIONS] <SKILL> <PATH>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<SKILL>` | スキルの名前。 |
| `<PATH>` | `nikothine show` が表示するとおりの場所。 |
| `--apply` | 変更を実行します。 |
| `--json` | プレビューを JSON で出力します。 |

Linux のゴミ箱は `~/.local/share/Trash` です。

### nikothine sync

スキルのすべてのコピーを同じ内容にし、その状態を保ちます。

他のコピーは 1 つのフォルダーへのリンクになります。`--apply` を指定しない場合は、変更内容を表示するだけです。

```sh
nikothine sync [OPTIONS] <SKILL>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<SKILL>` | スキルの名前。 |
| `--from <FROM>` | 優先するコピーを、`nikothine show` が表示するとおりに指定します。省略した場合は最も新しいものです。 |
| `--apply` | 変更を実行します。 |
| `--json` | プレビューを JSON で出力します。 |

このコマンドは 1 台のマシン上のコピーを同期します。[GitHub 同期](sync.md#github-で-mac-を同期する)はアプリでのみ利用できます。

## 修復と取り消し

### nikothine fix

既知の修復方法がある問題を探し、修復を表示または実行します。

`--apply` を指定しない場合は、変更内容を表示するだけです。

```sh
nikothine fix [OPTIONS] [ID]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `[ID]` | `nikothine fix` が一覧表示する、1 つの修復の名前。 |
| `--apply` | 変更を実行します。名前を省略した場合は、安全とマークされたすべての修復を実行します。 |
| `--json` | すべてを JSON で出力します。 |

[修復](repair.md)を参照してください。

### nikothine undo

変更を取り消します。名前を指定しなければ変更を一覧表示します。

```sh
nikothine undo [OPTIONS] [ID]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `[ID]` | 取り消す変更。`nikothine undo` の一覧にあるものを指定します。 |
| `--json` | 変更を JSON で出力します。 |

`undo <id>` は即座に実行されます。変更後にファイルが編集されていた場合は実行を拒否します。

## プロファイル

### nikothine profiles

プロファイル（名前を付けたスキルの集合）を一覧表示します。

```sh
nikothine profiles [OPTIONS]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `--json` | すべてを JSON で出力します。 |

### nikothine profile

プロファイルの表示、保存、削除、またはそのスキルのオン／オフを行います。

```sh
nikothine profile <COMMAND>
```

| サブコマンド | 説明 |
| --- | --- |
| [`show`](#nikothine-profile-show) | プロファイルのスキルを一覧表示する |
| [`save`](#nikothine-profile-save) | プロファイルを作成する。同名のものがあれば置き換える |
| [`delete`](#nikothine-profile-delete) | プロファイルを削除する。スキルはそのまま残る |
| [`on`](#nikothine-profile-on) | プロファイルのスキルをオンにする |
| [`off`](#nikothine-profile-off) | プロファイルのスキルをオフにする |
| [`only`](#nikothine-profile-only) | プロファイルのスキルをオンにし、他はすべてオフにする |

### nikothine profile show

プロファイルのスキルを一覧表示します。

```sh
nikothine profile show <NAME>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<NAME>` | プロファイルの名前。 |

### nikothine profile save

プロファイルを作成します。同名のものがあれば置き換えます。

```sh
nikothine profile save [OPTIONS] <NAME> <SKILLS>...
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<NAME>` | プロファイルの名前。 |
| `<SKILLS>...` | プロファイルに含めるスキル。 |
| `--about <ABOUT>` | プロファイルの用途。省略した場合、既存のプロファイルの説明文は維持されます。 |

即座に実行され、同名の既存プロファイルを置き換えます。

### nikothine profile delete

プロファイルを削除します。スキルはそのまま残ります。

```sh
nikothine profile delete <NAME>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<NAME>` | プロファイルの名前。 |

即座に実行され、取り消せません。

### nikothine profile on

プロファイルのスキルをオンにします。

`--apply` を指定しない場合は、変更内容を表示するだけです。

```sh
nikothine profile on [OPTIONS] <NAME> <AGENTS>...
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<NAME>` | プロファイルの名前。 |
| `<AGENTS>...` | 1 つ以上のエージェント。[エージェント名](#エージェント名)を参照してください。 |
| `--apply` | 変更を実行します。 |
| `--json` | 結果を JSON で出力します。 |

### nikothine profile off

プロファイルのスキルをオフにします。

`--apply` を指定しない場合は、変更内容を表示するだけです。

```sh
nikothine profile off [OPTIONS] <NAME> <AGENTS>...
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<NAME>` | プロファイルの名前。 |
| `<AGENTS>...` | 1 つ以上のエージェント。[エージェント名](#エージェント名)を参照してください。 |
| `--apply` | 変更を実行します。 |
| `--json` | 結果を JSON で出力します。 |

### nikothine profile only

プロファイルのスキルをオンにし、他はすべてオフにします。

`--apply` を指定しない場合は、変更内容を表示するだけです。

```sh
nikothine profile only [OPTIONS] <NAME> <AGENTS>...
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<NAME>` | プロファイルの名前。 |
| `<AGENTS>...` | 1 つ以上のエージェント。[エージェント名](#エージェント名)を参照してください。 |
| `--apply` | 変更を実行します。 |
| `--json` | 結果を JSON で出力します。 |

プロファイルのスキルが 1 つもオンにならないエージェントがある場合は、実行を拒否します。

### nikothine export

共有できる 1 つのファイルにプロファイルを書き出します。

```sh
nikothine export [OPTIONS] [NAMES]...
```

| 引数またはオプション | 説明 |
| --- | --- |
| `[NAMES]...` | 対象のプロファイル。名前を省略した場合はすべてです。 |
| `--files` | 自作スキルのファイルも含めます。 |
| `-o, --output <OUTPUT>` | 書き出し先。省略した場合はターミナルに出力します。 |

### nikothine import

他の人が共有したファイルからプロファイルを取り込みます。

`--apply` を指定しない場合は、変更内容を表示するだけです。

```sh
nikothine import [OPTIONS] <FILE>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<FILE>` | 読み込むファイル。 |
| `--files` | このマシンにないスキルもファイルから取り込みます。 |
| `--apply` | 変更を実行します。 |
| `--json` | 結果を JSON で出力します。 |

同名のプロファイルは置き換えます。添付されたサーバーセットは無視されます。サーバーセットはアプリで取り込んでください。

## ゲートウェイ

### nikothine gateway

自分のゲートウェイを介してエージェント間でコネクタを共有します。

```sh
nikothine gateway <COMMAND>
```

| サブコマンド | 説明 |
| --- | --- |
| [`deploy`](#nikothine-gateway-deploy) | 自分のゲートウェイをホストする方法を表示する |
| [`connect`](#nikothine-gateway-connect) | このマシンをゲートウェイに接続する。ブラウザーで承認する |
| [`login`](#nikothine-gateway-login) | ゲートウェイのダッシュボードを開く。オーナーキーを保存していればサインイン済みになる |
| [`owner`](#nikothine-gateway-owner) | ダッシュボードへのサインインに使うオーナーキーを保存または削除する |
| [`status`](#nikothine-gateway-status) | コネクタと、各エージェントが使用できる範囲を表示する |
| [`add`](#nikothine-gateway-add) | 別のエージェントのアクセスを申請する。アクセスを失ったエージェントの再申請にも使う |
| [`disconnect`](#nikothine-gateway-disconnect) | ゲートウェイでこのマシンのアクセスを取り消し、このマシン上の情報も削除する |
| [`install`](#nikothine-gateway-install) | 共有コネクタを MCP サーバー `nikothine` としてエージェントに追加する |
| [`uninstall`](#nikothine-gateway-uninstall) | MCP サーバー `nikothine` をエージェントから削除する |
| [`serve`](#nikothine-gateway-serve) | 共有コネクタを stdio で提供する。エージェントが自分で起動する |

[ゲートウェイガイド](gateway.md)を参照してください。

### nikothine gateway deploy

自分のゲートウェイをホストする方法を表示します。

Docker または自分のサーバーで使うためのガイドと、Vercel でのワンクリックデプロイ用リンクを出力します。デプロイ後は `nikothine gateway connect <url>` で接続します。

```sh
nikothine gateway deploy [OPTIONS]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `--cloud` | ワンクリックデプロイのページもブラウザーで開きます。 |

[ゲートウェイをセットアップする](gateway.md#ゲートウェイをセットアップする)を参照してください。

### nikothine gateway connect

このマシンをゲートウェイに接続します。ブラウザーで承認します。

```sh
nikothine gateway connect [OPTIONS] [URL]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `[URL]` | 自分のゲートウェイのアドレス（例: https://gateway.example.com）。`https://` は省略でき、/mcp などのパスは無視されます。このマシンが以前に接続したことがあるか、1 つのゲートウェイのオーナーキーを保持している場合は、アドレス自体を省略できます。 |
| `--name <MACHINE>` | ダッシュボードでこのマシンを表す名前。省略した場合はホスト名です。 |
| `--no-open` | ブラウザーを開きません。 |

### nikothine gateway login

ゲートウェイのダッシュボードを開きます。オーナーキーを保存していればサインイン済みになります。

オーナーキーを保存していない場合は、ダッシュボードでゲートウェイのパスワードを使ってサインインします。保存している場合、Mac では Touch ID またはパスワードで確認し、Linux ではリンクを出力します。

```sh
nikothine gateway login [OPTIONS] [URL]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `[URL]` | 対象のゲートウェイ。省略した場合は、接続中のゲートウェイか、キーを保存している唯一のゲートウェイです。 |
| `--no-open` | ブラウザーを開かず、リンクを出力します。 |

### nikothine gateway owner

ダッシュボードへのサインインに使うオーナーキーを保存または削除します。

任意の機能です。GATEWAY_PASSWORD でセットアップしたゲートウェイにはオーナーキーは不要です。

```sh
nikothine gateway owner <COMMAND>
```

| サブコマンド | 説明 |
| --- | --- |
| [`save`](#nikothine-gateway-owner-save) | 1 つのゲートウェイのオーナーキー（GATEWAY_ADMIN_PASSWORD）を保存する |
| [`forget`](#nikothine-gateway-owner-forget) | 保存したオーナーキーをこのマシンから削除する |

### nikothine gateway owner save

1 つのゲートウェイのオーナーキー（GATEWAY_ADMIN_PASSWORD）を保存します。

キーは標準入力から読み込み、引数からは読み込みません。Mac ではログインキーチェーンに、その他の環境では自分だけが読めるファイルに保存します。GATEWAY_PASSWORD のみを設定したゲートウェイにはキーは不要です。

```sh
nikothine gateway owner save <URL>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<URL>` | ゲートウェイのアドレス。キーはこのアドレスにのみ送信されます。 |

ターミナルでは、入力または貼り付けたキーは画面に表示されません。`nikothine gateway owner save <url> < key.txt` のようにパイプで渡すこともできます。

### nikothine gateway owner forget

保存したオーナーキーをこのマシンから削除します。

```sh
nikothine gateway owner forget [URL]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `[URL]` | 対象のゲートウェイ。省略した場合は、キーを保存している唯一のゲートウェイです。 |

キー自体はゲートウェイで引き続き有効です。

### nikothine gateway status

コネクタと、各エージェントが使用できる範囲を表示します。

```sh
nikothine gateway status [OPTIONS]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `--json` | すべてを JSON で出力します。 |

アクセスが取り消されているか、ゲートウェイに到達できない場合は 1 で終了します。

### nikothine gateway add

別のエージェントのアクセスを申請します。アクセスを失ったエージェントの再申請にも使います。

申請はダッシュボードで承認します。このマシンの接続は維持されます。

```sh
nikothine gateway add [OPTIONS] <AGENT>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<AGENT>` | エージェント。[エージェント名](#エージェント名)を参照してください。 |
| `--no-open` | ブラウザーを開きません。 |
| `--no-wait` | 申請してすぐに戻ります。アクセス権は後で `nikothine gateway status` が取得します。 |

エイリアス: `nikothine gateway restore`。

### nikothine gateway disconnect

ゲートウェイでこのマシンのアクセスを取り消し、このマシン上の情報も削除します。

エージェントのエントリは残ります。削除するには `nikothine gateway uninstall` を実行します。

```sh
nikothine gateway disconnect [OPTIONS]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `--local` | ゲートウェイがなくなった場合に、このマシン上のアクセス情報だけを削除します。 |

### nikothine gateway install

共有コネクタを MCP サーバー `nikothine` としてエージェントに追加します。

`--apply` を指定しない場合は、変更内容を表示するだけです。

```sh
nikothine gateway install [OPTIONS] [AGENTS]...
```

| 引数またはオプション | 説明 |
| --- | --- |
| `[AGENTS]...` | 対象のエージェント。名前を省略した場合は、アクセス権を持つインストール済みのすべてのエージェントです。[エージェント名](#エージェント名)を参照してください。 |
| `--apply` | 変更を実行します。 |
| `--json` | プレビューを JSON で出力します。 |

### nikothine gateway uninstall

MCP サーバー `nikothine` をエージェントから削除します。

`--apply` を指定しない場合は、変更内容を表示するだけです。同じ名前の別のサーバーは残ります。

```sh
nikothine gateway uninstall [OPTIONS] [AGENTS]...
```

| 引数またはオプション | 説明 |
| --- | --- |
| `[AGENTS]...` | 対象のエージェント。名前を省略した場合は、このサーバーを持つすべてのエージェントです。[エージェント名](#エージェント名)を参照してください。 |
| `--apply` | 変更を実行します。 |
| `--json` | プレビューを JSON で出力します。 |

### nikothine gateway serve

共有コネクタを stdio で提供します。エージェントが自分で起動します。

```sh
nikothine gateway serve --agent <AGENT>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `--agent <AGENT>` | エージェント。[エージェント名](#エージェント名)を参照してください。 |

## アプリデータと更新

### nikothine data

デスクトップアプリが保存しているデータをバックアップまたは復元します。

```sh
nikothine data <COMMAND>
```

| サブコマンド | 説明 |
| --- | --- |
| [`show`](#nikothine-data-show) | アプリのデータの保存場所とエントリ数を表示する |
| [`export`](#nikothine-data-export) | アプリのデータをバックアップファイルに書き出す |
| [`import`](#nikothine-data-import) | バックアップからアプリのデータを取り込む |

データの場所は、macOS では `~/Library/Application Support/nikothine`、Linux では `~/.local/share/nikothine` です。[アプリデータ](app-data.md)を参照してください。

### nikothine data show

アプリのデータの保存場所とエントリ数を表示します。

```sh
nikothine data show
```

### nikothine data export

アプリのデータをバックアップファイルに書き出します。

```sh
nikothine data export [OPTIONS]
```

| 引数またはオプション | 説明 |
| --- | --- |
| `-o, --output <OUTPUT>` | 新規ファイル。省略した場合はターミナルに出力します。 |

既存のファイルは決して上書きしません。

### nikothine data import

バックアップからアプリのデータを取り込みます。

このマシンにないエントリを追加します。`--apply` を指定しない場合は、変更内容を表示するだけです。

```sh
nikothine data import [OPTIONS] <FILE>
```

| 引数またはオプション | 説明 |
| --- | --- |
| `<FILE>` | 読み込むファイル。 |
| `--replace` | データをバックアップと完全に一致させます。以前のデータはその隣に保存されます。 |
| `--apply` | 変更を実行します。 |
| `--json` | 結果を JSON で出力します。 |

### nikothine update

このマシンの nikothine を更新する、またはこの Mac のビルドを SSH 経由で他のマシンにコピーします。

```sh
nikothine update [OPTIONS] [HOSTS]...
```

| 引数またはオプション | 説明 |
| --- | --- |
| `[HOSTS]...` | SSH エイリアス、ホスト、または user@host。省略した場合はこのマシンを更新します。 |
| `-p, --port <PORT>` | すべてのホストで同じポートを使う場合のポート。 |
| `--check` | このマシンに更新があるかどうかを確認するだけです。 |
| `--force` | このマシンの保護されたビルドを置き換える、またはロールバックで戻した更新を再インストールします。 |
| `--rollback` | このマシンのアプリ、CLI、Linux ヘルパーをバックアップと入れ替えます。 |
| `--yes` | 確認せずにロールバックします。 |
| `--restart` | この Mac のアプリが変わった場合に、nikothine を終了して開き直します。 |
| `--json` | すべてを JSON で出力します。 |

ダウンロード版のビルドは署名付きリリースをインストールします。ソースからのビルドは最新の `main` をビルドします。ホストを指定した場合、更新は即座にインストールされます。`--check`、`--force`、`--rollback`、`--restart` はこのマシンにのみ適用されます。[更新](updates.md)を参照してください。
