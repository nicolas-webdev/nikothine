# nikothine のリリース

メンテナー向けのページです。変更のチェック、バージョンの準備、ダウンロードファイルのビルドと署名、GitHub での公開を扱います。ユーザーから見た更新の動作は[更新](updates.md)にあります。

リリースの流れを簡単に示します。

```sh
scripts/release.sh 1.1.0          # ブランチ上で: バージョンを設定し、チェックを実行する
git commit -am "Release 1.1.0"    # その後、このコミットを main にマージする
git switch main && git pull --ff-only
git tag -a v1.1.0 -m "nikothine 1.1.0"
git push origin v1.1.0
scripts/publish.sh 1.1.0          # または Release ワークフローに任せる
```

## 変更をチェックする

```sh
scripts/check.sh
```

フォーマット、Clippy、Rust のテスト、デスクトップアプリ、ゲートウェイ、ウェブサイトのチェックとテスト、`node scripts/check-docs.mjs` を実行します。`umask 022` を使い、最初の失敗で停止します。`.github/workflows/ci.yml` は、GitHub の macOS ランナーで同じスクリプトを実行します。2 つ目のジョブは、Linux でコアとコマンドラインツールの Clippy とテストを実行します。

## リリースを準備する

1. `CHANGELOG.md` の `## [Unreleased]` と、各翻訳版の対応する見出し（日本語版は `CHANGELOG.ja.md` の `## [未リリース]`）に変更点を追記し、まとめてコミットします。GitHub のリリースには英語の変更点と日本語版へのリンクが掲載されます。
2. `scripts/release.sh 1.1.0` を実行します。

このスクリプトは、`Cargo.toml`、`Cargo.lock`、`apps/desktop`、`apps/gateway`、`apps/site` の `package.json`、そして `tauri.conf.json` にバージョンがあればそれも設定します。未リリースのノートを新しいバージョンの下に移し、`scripts/check.sh` を実行します。チェックが失敗すると、ファイルは元の状態に戻ります。

バージョンは `1.1.0` のような 3 つの数字です。`-beta` などのサフィックスはサポートしていません。バージョンは現在より大きくする必要があります。ただし、現在のバージョンに一度もタグを付けていない場合は、同じ値にできます。

このスクリプトは、コミット、タグ付け、プッシュを行いません。結果をコミットして `main` に取り込み、スカッシュマージした場合はその後に、`main` 上のそのコミットにタグを付けてください。

## ビルドに必要なもの

- Apple シリコン搭載の Mac、Rust、Node.js、pnpm、GitHub CLI（`gh auth login`）。
- Intel Mac 用の Rust ターゲット: `rustup target add x86_64-apple-darwin`。Rosetta は不要です。
- Linux 用クロスツールチェーン:

```sh
brew install zig
cargo install cargo-zigbuild --locked
rustup target add aarch64-unknown-linux-musl x86_64-unknown-linux-musl
```

`zig` と `cargo-zigbuild` は `PATH` に含まれている必要があります。`scripts/build-linux-helpers.sh --check` で不足しているものを確認できます。

- [署名鍵](#署名鍵)。

## パッケージング

```sh
scripts/package.sh [--out DIR]
```

`scripts/package.sh` には、クリーンな作業ツリーが必要です。すべてを `NIKOTHINE_CHANNEL=release` でビルドするため、成果物は署名付きリリースから更新されます。次のファイルを `DIR`（デフォルトは `${CARGO_TARGET_DIR:-target}/dist`）に書き出します。

| ファイル | 内容 |
| --- | --- |
| `nikothine-macos-arm64.dmg` | Apple シリコン用アプリと `/Applications` へのリンクを含むディスクイメージ |
| `nikothine-macos-arm64.app.tar.gz` | Apple シリコン用の `nikothine.app`。インストーラーとアップデーターが使用する |
| `nikothine-cli-macos-arm64.tar.gz` | Apple シリコン用の `nikothine` コマンド |
| `nikothine-macos-x64.dmg` | Intel Mac 用アプリのディスクイメージ |
| `nikothine-macos-x64.app.tar.gz` | Intel Mac 用の `nikothine.app` |
| `nikothine-cli-macos-x64.tar.gz` | Intel Mac 用の `nikothine` コマンド |
| `nikothine-cli-linux-arm64.tar.gz` | Linux arm64 用の静的リンク版 `nikothine` |
| `nikothine-cli-linux-x64.tar.gz` | Linux x64 用の静的リンク版 `nikothine` |
| `install.sh` | このリリースのリポジトリからダウンロードする `scripts/install.sh` のコピー |
| `THIRD_PARTY_LICENSES.txt` | 同梱するサードパーティソフトウェアのライセンス本文 |
| `SHA256SUMS` | 上記ファイルのチェックサム |
| `release.json` | バージョン、コミット、日付、ノートのリンク、各ファイルの名前、サイズ、SHA-256 |
| `release.json.sig` | `release.json` の ed25519 署名（base64） |

ファイル名にバージョンは含まれないため、`/releases/latest/download/<file>` は常に機能します。インストール済みのコピーは、これらの名前と `release.json` の構造に依存しています。マニフェストに追加した新しいフィールドは、古いコピーでは無視されます。フィールドの名前を変えたり削除したりすると、古いコピーの更新が壊れます。

Intel 版はクロスコンパイルします。パッケージングは、すべての Mac 実行ファイルが正しいチップ向けで正しいバージョンを持つことを確認しますが、いずれも実行しません。インストーラーとアップデーターが、対象の Mac でそれらを起動します。

各アプリバンドルの `Contents/Resources` には、`LICENSE`、`THIRD_PARTY_LICENSES.txt`、両方の Linux ヘルパーも含まれます。アップデーターがシンボリックリンクを拒否するため、バンドルにシンボリックリンクを含めてはいけません。

`scripts/third-party-licenses.mjs` は、[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)、4 つのビルドにリンクされるクレート、デスクトップアプリのランタイム依存関係から、このファイルを生成します。依存関係のライセンス本文が見つからない場合、パッケージングは停止します。

ビルドはローカルパスをリマップし、シンボルを削除します。バイナリやビルド済みページに、ホームフォルダーやチェックアウトのパスが残っている場合、パッケージングは失敗します。出荷するコードに `env!("CARGO_MANIFEST_DIR")` やその他の絶対ビルドパスを埋め込まないでください。

## 公開

```sh
scripts/publish.sh 1.1.0 --dry-run
scripts/publish.sh 1.1.0
```

`scripts/publish.sh` は、プッシュ済みのタグ `v1.1.0` を指すクリーンな `main` にいること、`Cargo.toml` のバージョンが一致すること、そのリリースがまだ存在しないことを確認します。次にパッケージングし、`CHANGELOG.md` のノートを付けた下書きリリースにすべてのファイルをアップロードして、下書きを最新リリースとして公開します。

| オプション | 効果 |
| --- | --- |
| `--dry-run` | チェックを実行してノートを出力する。ビルドも公開もしない |
| `--assets DIR` | `scripts/package.sh` で作成済みのファイルを、検証したうえで公開する |
| `--extra FILE` | 動画など、別のファイルを添付する。複数回指定できる |

インストール済みのコピーは、次回の確認時にこのリリースを認識します。

### GitHub Actions で公開する

`.github/workflows/release.yml` は、`v*` タグがプッシュされたとき、または既存のタグに対して手動で起動したときに、同じ手順を実行します。ワークフローと `scripts/publish.sh` は、どちらか一方を使い、両方は使わないでください。リポジトリがプライベートの間は、ワークフローのすべてのジョブがスキップされます。ワークフローは Mac の両バージョンと Linux の両バージョンを 1 つのジョブでビルドするため、数時間かかることがあります。`zig` と `cargo-zigbuild` のバージョンとチェックサムは、このファイルで固定しています。

本家リポジトリの `release` 環境では、タグからのみデプロイできます。一時的な障害で再実行する場合は、ワークフローの実行元にリリースタグを選び、入力欄にも同じタグを指定します。ワークフロー自体に修正が必要な場合は、修正をマージしてパッチバージョンを 1 つ上げます。既存のタグはそのまま残し、未公開のリリースノートを新しいバージョンに引き継ぎます。

署名鍵の内容は、シークレット `NIKOTHINE_SIGNING_KEY` として、できれば `release` 環境に保存してください。

```sh
gh secret set NIKOTHINE_SIGNING_KEY --env release < ~/.config/nikothine-release/signing.key
```

## ウェブサイト

`.github/workflows/pages.yml` は、`main` へのプッシュのたびに `apps/site` をビルドし、`apps/site/dist` を GitHub Pages にデプロイします。**Settings → Pages → Source → GitHub Actions** で一度有効にしてから、ワークフローを手動で実行してください。それまでは、プッシュしても警告を出してデプロイをスキップします。

アドレスは `https://<owner>.github.io/<repository>`、または Pages の設定で指定したカスタムドメインです。リポジトリ変数 `SITE_URL` で上書きできます。ビルドは、この値を `SITE_URL` として、`owner/name` を設定した `SITE_REPO` とともに受け取ります。

## フォークからリリースする

フォークは、独自の署名付きリリースを公開できます。そこからインストールしたコピーは、フォークから更新されます。

1. `Cargo.toml` の `[workspace.package]` で、`repository` を `https://github.com/<owner>/<name>` に、`homepage` を自分の ウェブサイト（例: `https://<owner>.github.io/<name>`）に設定します。
2. 自分の鍵を作成し、`crates/core/release-key.pub` の鍵をその公開鍵に置き換えます。

   ```sh
   key=$(cargo run -q -p nikothine-core --example release -- keygen) && echo "$key" > crates/core/release-key.pub
   ```

3. GitHub Actions を使う場合は、フォークでワークフローを有効にし、`release` という名前の環境を作成して、そこに秘密鍵を保存します。

   ```sh
   gh api -X PUT repos/<owner>/<name>/environments/release
   gh secret set NIKOTHINE_SIGNING_KEY --env release < ~/.config/nikothine-release/signing.key
   ```

4. `main` にコミットしてから、引き継いだ最後のバージョンより大きいバージョンを準備してタグを付けます。[リリースを準備する](#リリースを準備する)を参照してください。

パッケージング、公開、アップデーター、パッケージに含まれる `install.sh` は、アドレスを `Cargo.toml` から取得します。GitHub Actions では代わりに `GITHUB_REPOSITORY` を使うため、リリースは常にビルドしたリポジトリを指します。`Cargo.toml` を変更しない場合、ウェブサイトのアドレスは GitHub Pages のデフォルトになります。ローカルでは、`origin` が `Cargo.toml` とは別の GitHub リポジトリの場合、`scripts/publish.sh` は実行を拒否します。

CI にシークレットは必要ありません。`NIKOTHINE_SIGNING_KEY` がなく、元のリポジトリ名を指定したままのフォークは、通知を出してリリースをスキップします。Apple の署名は任意のままです。

アプリ内のいくつかのリンクはソースに直接記述されており、元のプロジェクトを指し続けます。`apps/desktop/src-tauri/src/about.rs` の About のリンク、`crates/core/src/gateway/mod.rs`、`crates/core/src/repair/gateway.rs`、`apps/desktop/src/gateway.ts`、`apps/gateway/src/` のゲートウェイ関連のリンク、そして `apps/desktop/package.json` と `tauri.conf.json` のアドレスです。`nicolas-webdev` を検索すると、これらと、その値を期待するテストが見つかります。ドキュメント内のこれらのリンクは、ウェブサイトが自動的に置き換えます。

ソースからのビルドでは、これらはいずれも不要です。クローン元リポジトリの `main` に追従します。

## 署名鍵

更新は、1 つの ed25519 鍵によって信頼されます。秘密鍵は `~/.config/nikothine-release/signing.key`（ファイルモード 0600、フォルダー 0700）にあります。オフラインのバックアップを保管してください。コミットしたり出力したりしてはいけません。公開鍵は `crates/core/release-key.pub` に 1 行に 1 つずつ記述し、すべてのビルドにコンパイルされます。

`NIKOTHINE_SIGNING_KEY` は、デフォルトの場所を、別のパスまたは鍵そのもので上書きします。パッケージングは、`release-key.pub` にない鍵を拒否します。

```sh
alias nk-release='cargo run -q -p nikothine-core --example release --'
nk-release keygen [FILE]   # 鍵を作成して公開鍵部分を出力する。上書きはしない
nk-release public          # 現在の鍵の公開鍵を出力する
nk-release verify DIR      # パッケージ済みリリースを検証する
```

### 鍵をローテーションする

1. 古い鍵の隣に新しい鍵を作成します: `nk-release keygen ~/.config/nikothine-release/next.signing.key`。
2. その公開鍵を `release-key.pub` に追加し、**古い**鍵で署名したリリースを公開します。
3. ほとんどのユーザーがそのリリースを実行するようになったら、ファイルを入れ替え、GitHub のシークレットを更新して、新しい鍵で署名します。
4. 後のリリースで、古い公開鍵を削除します。

手順 2 のリリースを飛ばしたユーザーは、それ以降のリリースを検証できないため、インストーラーをもう一度実行する必要があります。秘密鍵を紛失または漏洩した場合は、鍵を置き換えてリリースを公開し、ユーザーに `install.sh` での再インストールを依頼してください。

## Apple の署名と公証

Apple の認証情報がない場合、アプリはアドホック署名されます。Developer ID で署名するには、パッケージング前に次を設定してください。

| 変数 | 値 |
| --- | --- |
| `APPLE_SIGNING_IDENTITY` | `Developer ID Application: Name (TEAMID)` |
| `APPLE_KEYCHAIN` | その ID を保持するキーチェーン（任意） |
| `APPLE_API_KEY`, `APPLE_API_ISSUER`, `APPLE_API_KEY_PATH` | 公証用の App Store Connect API キー |
| `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID` | API キーの代わりに使うもの |

GitHub Actions では、シークレット `APPLE_CERTIFICATE`（base64 エンコードした `.p12`）、`APPLE_CERTIFICATE_PASSWORD`、任意で `APPLE_SIGNING_IDENTITY`、加えて `APPLE_API_KEY`、`APPLE_API_ISSUER`、`APPLE_API_KEY_CONTENT`（`.p8` ファイルの内容）を設定します。リリースを公証するようになったら、[はじめに](getting-started.md#手動ダウンロード版の初回起動)の初回起動に関する注記を更新してください。

## インストーラーとアップデーターをテストする

`scripts/install.sh` は、`NIKOTHINE_BASE_URL`、`NIKOTHINE_BIN_DIR`、`NIKOTHINE_APP_DIR` を読み取ります。ベース URL はリポジトリの代わりになるもので、`file://` や `http://127.0.0.1:<port>` も指定できます。

```sh
t=$(mktemp -d)
mkdir -p "$t/releases/latest"
cp -R target/dist "$t/releases/latest/download"
NIKOTHINE_BASE_URL="file://$t" NIKOTHINE_BIN_DIR="$t/bin" NIKOTHINE_APP_DIR="$t/Applications" sh scripts/install.sh
```

`cargo test signed_update` はアップデーターをカバーします。パッケージ済みリリースを、実際のアップデーターを通して使い捨てフォルダーにインストールするには、次を実行します。

```sh
NIKOTHINE_LIVE_RELEASE="$PWD/target/dist" NIKOTHINE_LIVE_ROOT="$(mktemp -d)" \
  cargo test -p nikothine-core live_signed_update -- --ignored --nocapture
```

## 不具合のあるリリースを取り下げる

より大きいバージョン番号で修正版を公開します。それまでの間、ユーザーはロールバックできます。アップデーターはダウングレードを拒否するため、リリースを削除したり、古いリリースを最新に指定したりしても、誰も元には戻りません。ソースからのビルドの場合は、`main` 上のコミットを取り消してください。

## 実環境チェック

`scripts/check.sh` はオフラインで動作します。リリース前には、`scripts/live/` のスクリプトも、実際の SSH ホスト、GitHub、エージェントに対して実行してください。これらのスクリプトは `python3` を必要とし、一時的なホームフォルダーのみで動作して後で削除し、最初の失敗で非ゼロ終了します。各実行は、`.ui-shots/release/live/`、または `NIKOTHINE_LIVE_LOGS` にあるログを置き換えます。

```bash
cargo build
scripts/build-linux-helpers.sh aarch64
cli=target/debug/nikothine
scripts/live/ssh.py --old $cli linux-host target/aarch64-unknown-linux-musl/release/nikothine
scripts/live/ssh.py $cli other-mac $cli
scripts/live/github.sh $cli
scripts/live/agents.py $cli
```

- `ssh.py <mac cli> <host> <remote cli path>` は、SSH 越しに `nikothine machine` プロトコルで通信します。第 3 引数は、相手のマシン用にこの Mac でビルドしたもので、相手にコピーされます。相手のマシンにすでにあるものをコピーする場合は、`remote:/path` と指定します。スキャン、一覧取得、双方向の転送、古いプレビュー、MCP の切り替え、セットアップ、プロファイル、取り消しをカバーします。`--old` は、そのホストにインストール済みの nikothine も変更せずに実行し、アプリが古いヘルパーに送るすべてのリクエストに応答があることを確認します。`--old-path PATH` は、そのホスト上の別の古いヘルパーを指定します。`apps/desktop/src-tauri/src/ssh.rs` で新しいリクエストにバージョン条件を付ける場合は、このスクリプトの `GATES` を更新してください。
- `github.sh [cli]` は、サインイン済みの `gh` を通じて 2 つのホームを同期します。接続、アップロード、ダウンロード、競合、取り消し、バージョンの復元を扱います。`gh` の前段に置いたガードが、`nikothine-settings` を新しいプライベートリポジトリ `nikothine-livetest-<random>` にリダイレクトし、他のすべてのリポジトリを拒否します。`gh` に `delete_repo` スコープがあれば、リポジトリは実行後に削除されます。なければアーカイブされ、名前が出力されます。`crates/core/src/cloud/github.rs` に追加する GitHub への新しいリクエストは、`scripts/live/gh_guard.py` で許可する必要があります。
- `agents.py [cli]` は、インストール済みの Codex と Grok Build について、スキルをオフにし、プロファイルを適用します。各変更と各取り消しの後、`nikothine verify` とエージェント自身の一覧（`codex app-server` の `skills/list` と `grok inspect --json`）が一致する必要があります。サインインは不要です。

## ソースからの更新

`NIKOTHINE_CHANNEL=release` を指定せずに作成したビルドは、`main` に追従します。`nikothine update` と **最新版に更新** は、`main` を `~/Library/Caches/nikothine/source` に取得し、確認されたコミットをビルドして、その Mac にアプリ、コマンド、Linux ヘルパーをインストールします。`main` のすべてのコミットがこれらのユーザーに届くため、`main` は常にリリース可能な状態に保ってください。ログは `~/Library/Logs/nikothine/update.log` です。

公開ローンチ前にビルドしたコピーは、古い履歴に基づいています。これらは `nikothine update --force` で一度だけ移行します。この移行は古いアップデーターで実行されるため、古いアップデーターが依存するものを維持してください。クレート名 `nikothine-cli`、パス `target/release/bundle/macos/nikothine.app`、`nikothine-build:` と `nikothine-source:` のレコード、`SOURCE_DATE_EPOCH`、`nikothine/1` ハンドシェイク、そして 1.0.0 以上のバージョンです。

`~/Library/Application Support/nikothine/update.json` では、`"channel"`（`"release"` または `"source"`）、`"repository"`、`"branch"` を設定できます。

### ソースビルド用の Linux ヘルパー

```sh
scripts/build-linux-helpers.sh                    # 両方をビルドする
scripts/build-linux-helpers.sh --install aarch64  # 1 つをビルドしてインストールする
```

ビルド結果は `${CARGO_TARGET_DIR:-target}/<arch>-unknown-linux-musl/release/nikothine` に出力されます。インストール済みのヘルパーは `~/Library/Application Support/nikothine/helpers/linux-<arch>/nikothine` にあります。クロスツールチェーンがない場合やヘルパーのビルドが失敗した場合でも、アプリとコマンドは更新されます。原因を解消してから `nikothine update` をもう一度実行すると、ヘルパーだけがビルドされます。

### ローカルビルド

**ローカルビルドとほかのマシン** が、nikothine をビルドしたチェックアウトのリリースビルドを提示するのは、未コミットの変更がなく、別のコミットに基づき、インストール済みのものより新しい場合だけです。別のビルドを提示するには、次の変数で指定します。

| 変数 | 指定先 |
| --- | --- |
| `NIKOTHINE_APP` | `nikothine.app` バンドル |
| `NIKOTHINE_CLI` | `nikothine` 実行ファイル |
| `NIKOTHINE_HELPERS` | `linux-<arch>/nikothine` を含むフォルダー |

既知のダウングレードは、この場合も拒否されます。ダウングレードにはロールバックを使ってください。

ソースビルドから、異なるチップを搭載した別の Mac を更新するには、クリーンなチェックアウトでアプリをクロスコンパイルします。アップデーターは `target/<arch>-apple-darwin/release/bundle/macos/nikothine.app` にあるものを見つけます。

```sh
rustup target add x86_64-apple-darwin
pnpm --dir apps/desktop tauri build --bundles app --target x86_64-apple-darwin
```
