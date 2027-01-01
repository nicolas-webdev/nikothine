# はじめに

nikothine をインストールして初めて開き、コーディングエージェントが何を読み込んでいるかを確認します。スキャンはファイルを読み取るだけなので、何かを変更する前に一通り見て回れます。

## 必要なもの

| プラットフォーム | 利用できるもの |
| --- | --- |
| Apple silicon または Intel の macOS 13 以降 | デスクトップアプリとコマンドラインツール |
| arm64 または x64 の Linux | コマンドラインツール。SSH で接続する Mac 向けのヘルパーも兼ねます |

Windows 向けのビルドはありません。[対応エージェント](guide.md#対応エージェント)が少なくとも 1 つ必要です。アカウントは不要です。

## インストール

ターミナルで次を実行します。

```sh
curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh
```

Mac では、チップに合ったビルドを選び、アプリを `/Applications`（`/Applications` に書き込めない場合は `~/Applications`）に、`nikothine` コマンドを `~/.local/bin` に配置します。Linux ではコマンドのみをインストールします。ダウンロードしたファイルはすべて SHA-256 チェックサムで検証されます。実行前に[スクリプトを読む](https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh)こともできます。

オプションを渡すには、`sh` の後ろに `-s --` を付けます。

```sh
curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh -s -- --cli-only
```

| オプション | 効果 |
| --- | --- |
| `--cli-only` | コマンドラインツールのみをインストールします |
| `--version X.Y.Z` | `1.0.0` のように特定のバージョンをインストールします |
| `--uninstall` | nikothine を削除します。コマンドだけを削除するには `--cli-only` も指定します |

別の場所にインストールするには、`sh` の前で `NIKOTHINE_BIN_DIR` または `NIKOTHINE_APP_DIR` に絶対パスを設定します。Mac では、`nikothine update` がコマンドを管理できるのは `~/.local/bin` か `~/.cargo/bin` にある場合のみです。別のフォルダーにあるコピーを更新するには、同じ `NIKOTHINE_BIN_DIR` を指定してインストーラーを再実行してください。アプリが自分自身を更新できるのは `Applications` フォルダーにある場合のみです。Linux では、コマンドはどこにインストールしても自分自身を更新できます。

インストール後にシェルが `nikothine` を見つけられない場合は、`~/.local/bin` を `PATH` に追加してください。

### 手動でダウンロードする

すべてのファイルは[リリースページ](https://github.com/nicolas-webdev/nikothine/releases/latest)からも入手できます。お使いの Mac の種類は **Apple メニュー → この Mac について**で確認できます。

| ファイル | 内容 |
| --- | --- |
| [nikothine-macos-arm64.dmg](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-arm64.dmg) | Apple silicon 向け Mac アプリ（ディスクイメージ） |
| [nikothine-macos-arm64.app.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-arm64.app.tar.gz) | Apple silicon 向け Mac アプリ（アーカイブ） |
| [nikothine-cli-macos-arm64.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-cli-macos-arm64.tar.gz) | Apple silicon 向けコマンドラインツール |
| [nikothine-macos-x64.dmg](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-x64.dmg) | Intel 向け Mac アプリ（ディスクイメージ） |
| [nikothine-macos-x64.app.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-macos-x64.app.tar.gz) | Intel 向け Mac アプリ（アーカイブ） |
| [nikothine-cli-macos-x64.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-cli-macos-x64.tar.gz) | Intel 向けコマンドラインツール |
| [nikothine-cli-linux-arm64.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-cli-linux-arm64.tar.gz) | Linux arm64 向けコマンドラインツール |
| [nikothine-cli-linux-x64.tar.gz](https://github.com/nicolas-webdev/nikothine/releases/latest/download/nikothine-cli-linux-x64.tar.gz) | Linux x64 向けコマンドラインツール |

ダウンロードを検証するには、[SHA256SUMS](https://github.com/nicolas-webdev/nikothine/releases/latest/download/SHA256SUMS) を同じフォルダーに保存して、`shasum -a 256 -c SHA256SUMS --ignore-missing` を実行します。

### 手動ダウンロード版の初回起動

Mac 向けビルドは Apple の公証を受けていないため、ブラウザーでダウンロードしたアプリを初めて開くと macOS がブロックします。

1. ディスクイメージを開き、nikothine を **Applications** にドラッグします。
2. nikothine を開き、警告を閉じます。
3. **システム設定 → プライバシーとセキュリティ**を開き、下にスクロールして**このまま開く**を選びます。
4. パスワードまたは Touch ID で確認します。

この操作は一度だけです。`install.sh` でインストールすればこの手順は不要で、アプリ内からの以降の更新でも繰り返す必要はありません。

## アプリを開く

![nikothine のホーム画面](../../assets/screenshots/ja/home.png)

初回起動時に、nikothine が Mac をスキャンして検出したエージェントを一覧表示します。最初に開く画面を選んで **続ける** をクリックするか、**スキップ** でホームに進みます。

表示言語は macOS の設定に従います。初回起動時の **表示言語**、または **設定 → 外観 → 表示言語** で日本語と英語を切り替えられます。変更するとアプリの画面が再読み込みされます。

ホームでは現在の状況を確認できます。メインボタンから、未解決の問題、GitHub 同期の待機中の変更、そのままにした後に内容が変わった差分のうち、対応が必要な項目を開けます。その下には、最大 3 件の問題、エージェントごとのカード、よく使う操作へのショートカットが表示されます。

## 最初に試すこと

1. **エージェントを 1 つ調べる。** ホームでカードをクリックすると、何をどのフォルダーから読み込んでいるかを確認できます。
2. **問題を修正する。** **アクティビティ → 問題**を開いて 1 つ選び、プレビューを読んでから適用します。[修復](repair.md)を参照してください。
3. **スキルを追加する。** ホームで**スキルを追加**を選びます。[スキル](skills.md#スキルを探してインストールする)を参照してください。
4. **現在の構成を保存する。** **現在の構成をプロファイルに保存**を選びます。保存してもエージェントには何も変更が加わりません。[プロファイル](profiles.md)を参照してください。
5. **別のマシンを接続する。** [マシン](machines.md)を参照してください。

## ターミナルから始める

```sh
nikothine scan              # エージェント、スキル、各エージェントが読み込む内容
nikothine show <skill>      # 1 つのスキルを全エージェントについて表示
nikothine fix               # 既知の修復方法がある問題
nikothine --help
```

ファイルを変更するコマンドの多くは、`--apply` を付けるまでプレビューのみを表示します。すべてのコマンドは[コマンドラインリファレンス](cli.md)に掲載しています。

## ソースからビルドする

Rust、Node.js、pnpm が必要です。

```sh
git clone https://github.com/nicolas-webdev/nikothine.git
cd nikothine
pnpm install
pnpm --dir apps/desktop tauri build        # アプリ（target/release/bundle/macos に出力）
cargo install --locked --path crates/cli   # コマンド（~/.cargo/bin にインストール）
```

## 更新とアンインストール

ダウンロードしたビルドは署名済みの GitHub リリースから更新されます。ソースからのビルドは `main` ブランチに追従します。[更新](updates.md)を参照してください。

nikothine を削除するには次を実行します。

```sh
curl -fsSL https://github.com/nicolas-webdev/nikothine/releases/latest/download/install.sh | sh -s -- --uninstall
```

アンインストールしても、エージェントのファイルと nikothine のデータ（`~/Library/Application Support/nikothine`、Linux では `~/.local/share/nikothine`）は残ります。このデータの削除方法は[プライバシー](privacy.md#マシンに残るもの)で説明しています。ゲートウェイを接続していた場合は、エージェントからゲートウェイのエントリが削除されるように、先に[接続を解除](gateway.md#接続を解除する)してください。

次は[ガイド](guide.md)でアプリの全体像を確認してください。
