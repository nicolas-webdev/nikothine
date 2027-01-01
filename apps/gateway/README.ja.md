# nikothine ゲートウェイ

[English](README.md) · 日本語

nikothine ゲートウェイは、自分でホストする非公開の MCP ゲートウェイです。Notion、Linear、Gmail などの各サービスには一度だけ接続します。すると、Claude、ChatGPT、Grok Build、そしてマシン上のすべてのコーディングエージェントが、1 つの URL を通じてそれらのサービスを利用できます。権限、承認、アクティビティ履歴は、それぞれ個別に管理されます。[MIT ライセンス](LICENSE)で公開している、無料のオープンソースソフトウェアです。ホスト型のゲートウェイサービスはありません。

これは運用者向けガイドです。日常的な使い方は[ゲートウェイガイド](https://nicolas-webdev.github.io/nikothine/ja/docs/gateway)を参照してください。通信の形式は [CONTRACT.md](CONTRACT.md) にあります。

自分でホストせずに使いたい場合は、[Zapier MCP](https://zapier.com/mcp) を利用できます。[nikothine で Zapier を使う方法](https://nicolas-webdev.github.io/nikothine/ja/docs/mcp-servers#zapier-mcp)を参照してください。

## デプロイ

ゲートウェイは好きな場所で実行できます。自分のサーバーで Docker を使う、Node.js で直接実行する、ワンクリックでクラウドにデプロイする、のいずれかです。どの方法でも、12 文字以上のパスワードを決めます。暗号鍵は、ゲートウェイが初回起動時に作成します。

### Docker を使う

ドメインをサーバーに向け、コードを取得します。

```sh
git clone https://github.com/nicolas-webdev/nikothine.git
cd nikothine/apps/gateway
```

次に、以下を実行します。

```sh
cp .env.example .env    # GATEWAY_DOMAIN と GATEWAY_PASSWORD を設定する
docker compose up -d
```

[compose.yaml](compose.yaml) は、HTTPS 証明書を取得する Caddy の背後でゲートウェイを実行します。データは `gateway-data` ボリュームに保存されます。`GATEWAY_SECRET` や `GATEWAY_ADMIN_PASSWORD` などの任意の設定は、同じ `.env` ファイルに記述します。一覧は [.env.example](.env.example) にあります。2 つ目のドメインを使う場合は、同じファイルで `GATEWAY_MCP_DOMAIN` を設定します。自分のリバースプロキシを使う場合は、[Dockerfile](Dockerfile) をビルドし、下記の変数を指定して実行します。コンテナはポート 8080 で待ち受け、データを `/data` に保存します。このポートはプロキシに対してだけ公開してください（例: `-p 127.0.0.1:8080:8080`）。

### Node.js を使う

Node.js 24 以降が必要です。同じフォルダーで実行します。

```sh
npm install
npm run build:server
GATEWAY_ORIGIN=https://gateway.example.com GATEWAY_PASSWORD='four unrelated words here' HOST=127.0.0.1 GATEWAY_TRUST_PROXY=1 npm start
```

同じマシンに HTTPS 対応のリバースプロキシを置き、その背後で実行します。`GET /healthz` は `ok` を返します。Caddy では `reverse_proxy 127.0.0.1:8080` だけで足ります。nginx では、次のヘッダーを渡してください。渡さないと、すべての訪問者が 1 つのアドレスとして扱われます。

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Host $host;
    proxy_read_timeout 120s;
}
```

| 変数 | デフォルト | 用途 |
| --- | --- | --- |
| `GATEWAY_ORIGIN` | 必須 | 公開する `https://` のアドレス。`http://` は `localhost` の場合のみ使えます。 |
| `PORT`、`HOST` | `8080`、`127.0.0.1` | サーバーが待ち受ける場所。Docker イメージは `0.0.0.0` を使います。 |
| `GATEWAY_DATA_DIR` | `./data` | `gateway.sqlite` を置くフォルダー。 |
| `GATEWAY_TRUST_PROXY` | `0` | サーバーの前段にあるリバースプロキシの数。プロキシが 1 つの場合は `1` にすると、レート制限が `X-Forwarded-For` から各訪問者のアドレスを判別します。クライアントが直接接続する場合は `0` のままにします。 |
| `GATEWAY_TRUSTED_PROXIES` | ループバック | プロキシの接続元アドレスまたは範囲を、カンマ区切りで指定します。それ以外から届いた転送ヘッダーは無視されます。Docker イメージのデフォルトはプライベートネットワークです。 |

`GATEWAY_PASSWORD`、`GATEWAY_ADMIN_PASSWORD`、`GATEWAY_SECRET`、`GATEWAY_MCP_ORIGIN` の動作は下記のとおりです。`gateway.sqlite` はサーバーを停止してからバックアップし、バックアップを保護してください。`GATEWAY_SECRET` を設定していない場合、このファイルにはデータと一緒に暗号鍵も含まれます。

### ワンクリックでクラウドにデプロイする

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fnicolas-webdev%2Fnikothine%2Ftree%2Fmain%2Fapps%2Fgateway&project-name=nikothine-gateway&repository-name=nikothine-gateway&stores=%5B%7B%22type%22%3A%22blob%22%2C%22access%22%3A%22private%22%7D%5D&env=GATEWAY_PASSWORD&envDescription=Choose%20a%20password%20of%20at%20least%2012%20characters.%20You%20will%20use%20it%20to%20sign%20in%20to%20your%20gateway.&demo-title=nikothine%20gateway)

1. 上のリンクを開き、チームを選びます。
2. プライベートな Blob ストアを承認します。
3. `GATEWAY_PASSWORD` に 12 文字以上のパスワードを入力します。
4. デプロイが完了したら、新しいゲートウェイを開き、そのパスワードでサインインします。

この方法では、ゲートウェイのフォルダーが自分のリポジトリにコピーされます。無料プランを常用する前に、[コストと上限](#コスト)を確認してください。

## 最初のステップ

1. サービスを選び、**読み取りのみ（Read only）** か **読み取りと書き込み（Read & write）** を選択します。サービス側でサインインすると、接続された状態で戻ります。
2. **ツールを接続する（Connect your tools）** で MCP URL `https://<your-gateway>/mcp` をコピーし、Claude、ChatGPT、Grok Build、VS Code の手順に従います。アプリからダッシュボードに戻されたら、そのアプリを承認します。
3. Mac または Linux コンピューター上のすべてのコーディングエージェントを一度に接続するには、[nikothine](https://nicolas-webdev.github.io/nikothine/ja/docs/getting-started) をインストールして `nikothine gateway connect https://<your-gateway>` を実行します。

選択したアクセス権は 1 つのプロファイルに入り、新しいアプリやマシンにはデフォルトでそのプロファイルが提示されます。自分で選択しない限り、何も許可されません。

## 設定

### 環境変数

| 変数 | 必須 | 用途 |
| --- | --- | --- |
| `GATEWAY_PASSWORD` | 2 つのうちどちらか | サインインに使うパスワード。12 〜 256 文字。 |
| `GATEWAY_ADMIN_PASSWORD` | 2 つのうちどちらか | 24 文字以上のランダムなオーナーキー。`nikothine gateway login` 用の 1 回限りのサインインリンクを作成できるのは、このキーだけです。 |
| `GATEWAY_SECRET` | 任意 | 32 文字以上のランダムな文字列。暗号化と署名の鍵はこの値から導出されます。指定しない場合、ゲートウェイが初回起動時に生成し、自身のストレージに保存します。 |
| `BLOB_STORE_ID` または `BLOB_READ_WRITE_TOKEN` | Vercel では必須 | Blob ストアを接続すると Vercel が設定します。 |
| `GATEWAY_ORIGIN` | Vercel 以外では必須 | 正規の `https://` オリジン。Vercel では、デフォルトでプロジェクトの本番ドメインになります。 |
| `GATEWAY_MCP_ORIGIN` | 任意 | MCP 用の 2 つ目の `https://` オリジン。`GATEWAY_ORIGIN` が必要です。[2 つのドメインを使う](#2-つのドメインを使う)を参照してください。 |
| `GATEWAY_VERCEL_PROJECT`、`GATEWAY_VERCEL_TEAM` | 任意 | ダッシュボードに表示する `vercel connect` コマンドに付け加えます。通常は Vercel から自動で読み取ります。 |

必須の値がないか弱い場合、ブラウザーには、該当する変数名と修正方法を示すページが表示されます。プログラムには `503 not_configured` が返り、ログに変数名が記録されます。Vercel では、環境変数の変更は再デプロイ後に反映されます。

Vercel では、Production だけがリクエストを処理します。Preview やその他のデプロイは、Blob ストアが接続されていてもすべてのリクエストを拒否し、ストレージを開きません。アプリとマシンは Vercel のログインを通過できないため、本番 URL は Vercel の Deployment Protection なしで到達できるようにしてください。認証はゲートウェイ自身が行います。

生成された `GATEWAY_SECRET` は、暗号化対象のデータと同じプライベートなストレージに置かれます。そのため、このストレージを読み取れる人は、保存された認証情報も読み取れます。両者を分けたい場合は、初回起動の前に自分の `GATEWAY_SECRET` を設定してください。データができた後は、使っていた `GATEWAY_SECRET` がなくなった場合や、後から追加した場合、ゲートウェイは起動を拒否します。値を変更すると、保存された認証情報は読み取れなくなります。

## サインイン

ダッシュボードの表示言語は、初期設定ではブラウザーの言語に従います。サインイン画面またはナビゲーションの **言語** で「システム」「English」「日本語」から選べます。選択はブラウザーごとに保存されます。

- **パスワード。** `GATEWAY_PASSWORD` の値です。
- **既知のブラウザー。** サインインすると、ゲートウェイはそのブラウザーを 180 日間記憶します。サインアウトした後も同様です。第三者の誤入力で共有の上限が使い切られている間も、そのブラウザーからはパスワードでサインインできます。記憶されていること自体ではアクセスできません。
- **パスキー。** サインイン後にダッシュボードが追加を提案します。**アカウント（Account）** でいつでも追加できます。パスキーは追加したドメインに紐づくため、先にカスタムドメインを決めてください。パスワードの入力がロックされている間も、パスキーならサインインできます。
- **追加のパスワード。** 任意で、12 文字以上です。これも **アカウント（Account）** で設定します。
- **nikothine から。** オーナーキーを保存していれば、アプリで **ダッシュボードを開く（Open dashboard）** を選択するか、`nikothine gateway login` を実行します。キーを使って、60 秒間だけ有効な 1 回限りのリンクを取得します。`GATEWAY_PASSWORD` ではこのリンクを作成できません。
- **エージェントとの分離を強める。** パスキーを用意できたら、`nikothine gateway owner forget` で、ローカルに保存したオーナーキーを削除できます。
- **アカウント（Account）** の **すべてサインアウト（Sign out everywhere）** は、すべてのダッシュボードセッションを終了します。サイドバーの **サインアウト（Sign out）** ボタンも同じ動作です。

サインイン方法を変更するには、15 分以内にサインインしている必要があります。パスワードの変更や削除、パスキーの削除を行うと、他のブラウザーはサインアウトされます。

### 復旧

パスワードの誤入力が多すぎてサインインがロックされた場合は、パスキーか、以前サインインしたことのあるブラウザーを使ってください。自分のサーバーでは、他の設定を変えずにロックアウトを解除できます。

```sh
docker compose exec gateway node server.mjs unlock   # Docker
npm run unlock                                       # Node.js（同じ GATEWAY_DATA_DIR を指定）
```

パスワードを忘れた場合や、他人がダッシュボードに侵入した可能性がある場合は、新しい `GATEWAY_PASSWORD` を設定して再デプロイ（またはサーバーを再起動）してください。`GATEWAY_PASSWORD` または `GATEWAY_ADMIN_PASSWORD` を追加、変更、削除すると、次のことが行われます。

- すべてのブラウザーがサインアウトされます。
- すべてのパスキーと追加のパスワードが削除されます。
- 既知のブラウザーの記憶が消去されます。
- 誤入力によるロックアウトが解除されます。

接続済みのサービス、プロファイル、ペアリング済みのマシン、接続済みのアプリは維持されます。**マシン（Machines）** を確認し、心当たりのないものは取り消してください。デプロイスクリプトでは、`--rotate-owner-key` でオーナーキーを置き換えます。

## 2 つのドメインを使う

両方のドメインをプロジェクトに追加し、たとえば `GATEWAY_ORIGIN=https://gateway.example.com` と `GATEWAY_MCP_ORIGIN=https://mcp.example.com` を設定します。

- リンクとサインインのコールバックには、ダッシュボード側のドメインを使います。MCP ドメインのページは、そちらへリダイレクトします。
- `/api` と `/mcp` は、古い `*.vercel.app` を含め、プロジェクトのすべてのドメインで引き続き動作するため、ペアリング済みのマシンは切断されません。ダッシュボードも、それらの他のドメインで引き続き開けます。

## コネクタ

### OAuth でサインインする

ゲートウェイは、標準の MCP 認可を使って、自身が MCP サーバーにサインインします。カタログにあるほとんどのサービスでは、サービスを選んでサインインするだけです。ゲートウェイがサービス側の認可サーバーを検出し、自身を登録して、トークンの保存と更新を行います。

- **カスタムサーバー。** 任意のリモート MCP サーバーの URL を入力すると、OAuth や API キーが必要か、何も不要かをゲートウェイが判定します。
- **自分の OAuth クライアント。** GitHub MCP、HubSpot、Asana、Slack MCP は、アプリを自動登録しません。サービス側で OAuth アプリを作成し、リダイレクト URL に `https://<your-gateway>/oauth/callback` を指定して、クライアント ID とシークレットを入力してください。同じ入力欄は、すべてのサービスの **他の接続方法（Other ways to connect）** にあります。
- **承認済みのアプリのみ。** Figma、Square、Canva など一部のサービスは、自動登録に対応していると案内していても、承認したアプリしか受け付けない場合があります。登録が拒否されると、ダッシュボードがその旨を表示し、代替手段を提示します。カタログは、2027 年 1 月に確認した公開メタデータを反映しています。
- **スコープ。** ゲートウェイは、サーバーが求めるスコープを要求します。エージェントに何を許可するかは、プロファイルで別に決めます。
- **Context7 と Hugging Face** はアカウントなしで使えます。サインインは任意です。
- 再サインイン中は、承認が必要な呼び出しは待機します。サインインを完了またはキャンセルすると、それ以前の承認は無効になります。放置されたサインインは、15 分後に自動で終了します。
- コネクタを削除すると、そのトークンが削除され、対応しているサービスにはトークンの失効を要求します。

### 組み込みコネクタ

公開された MCP サーバーがないサービスには、ゲートウェイが REST API を使う独自のツールを提供します。GitHub と Slack は API キーを使います。Gmail、Google ドライブ、Google カレンダーは、自分の OAuth クライアントを使います。

#### Google の書き込みアクセス

1. [Google Cloud Console](https://console.cloud.google.com/apis/credentials) で、Gmail、Drive、または Calendar の API を有効にし、OAuth 同意画面を設定します。
2. 種類が **Web application** の OAuth クライアントを作成し、リダイレクト URL に `https://<your-gateway>/oauth/callback` を指定します。
3. ダッシュボードでサービスを選び、クライアント ID とシークレットを入力して、**読み取りのみ（Read only）** か **読み取りと書き込み（Read & write）** を選択します。

| サービス | 読み取りのみ | 読み取りと書き込み |
| --- | --- | --- |
| Gmail | `gmail.readonly` | `gmail.modify` |
| Google ドライブ | `drive.readonly` | `drive` |
| Google カレンダー | `calendar.readonly` | `calendar.readonly`、`calendar.events` |

1 つのクライアントで 3 つすべてに対応できます。同意画面がテスト中の場合は、自分をテストユーザーとして追加してください。この状態では、Google は 7 日後にアクセスを終了します。避けるにはアプリを公開してください。Google の画面で権限のチェックを外すと、その権限が必要なツールは非表示になります。

### Vercel Connect コネクタ

任意の機能で、ゲートウェイが Vercel 上で動作する場合にのみ利用できます。Vercel Connect が OAuth トークンを保持して更新するため、ゲートウェイはトークンを保存しません。サービスで **他の接続方法（Other ways to connect）** を選び、次に **Vercel Connect（上級者向け）（Vercel Connect (advanced)）** を選択します。[Vercel CLI](https://vercel.com/docs/cli) が必要です。

```sh
vercel connect discover --connection-method mcp          # MCP に対応するサービス
vercel connect create notion --connection-method mcp --name notion
vercel connect attach <connector-id> -e production --project <project>
vercel connect list                                      # コネクタ ID（uid）を表示する
```

Vercel の一覧にないサービスは、代わりに MCP ホストを指定します（例: `vercel connect create mcp.linear.app --name linear`）。サービスが対応する内容は、`vercel connect create <service> --help` で確認できます。

複数の Vercel チームに所属している場合は、`--scope <team>` を追加してください。これらのコマンドは、ダッシュボードが値を埋めて表示します。

- **自分（ユーザーサインイン）（You (user sign-in)）**（MCP サーバーのデフォルト）: ダッシュボードから一度サインインします。ゲートウェイは、常に固定のサブジェクト ID `owner` を使います。`vercel connect token` で取得したトークンは別のサブジェクトのものになるため、対象になりません。
- **アプリ（インストール）（The app (installation)）**: コネクタのデフォルトのインストールを使います。ダッシュボードでのサインインは不要です。
- **スコープ**は省略できます。空欄の場合は、コネクタのデフォルトが使われます。Vercel Connect がリクエストを拒否した場合は、ダッシュボードに理由が表示されます。
- サインインの進行中は、承認が必要な呼び出しは待機します。ダッシュボードに戻るか、**サインインを完了（Finish sign-in）** を選択すると、サインインが終了し、それ以前の承認は無効になります。放置されたサインインは、15 分後に自動で終了します。

Vercel Connect 経由の組み込みコネクタは、[Vercel Connect](https://vercel.com/docs/connect/concepts/tokens) の仕様に従います（2027 年 1 月に確認）。

| サービス | `vercel connect create` | 実行する主体 | スコープ |
| --- | --- | --- | --- |
| Gmail | `google-gmail --connection-method google-child` | ユーザー | `gmail.readonly`。自分のクライアントを使う場合は `gmail.modify` |
| Google ドライブ | `google-drive --connection-method google-child` | ユーザー | `drive.readonly`。自分のクライアントを使う場合は `drive` |
| Google カレンダー | `google-calendar --connection-method google-child` | ユーザー | `calendar.readonly`。自分のクライアントを使う場合は `calendar.events` も |
| GitHub | `github` | アプリ（デフォルト）またはユーザー | なし。GitHub アプリの権限が適用されます |
| Slack | `slack --connection-method slack-app` | アプリ（デフォルト）またはユーザー | アプリ: コネクタのデフォルト。ユーザー: チャンネル、履歴、ユーザー、投稿の各スコープ |

GitHub アプリや Slack アプリは、コネクタの作成中にインストールしてください。アプリとして動作する場合、Slack は招待されたチャンネルだけを読み取ります。GitHub と Slack は API キーにも対応します。ホスト型の MCP サーバーは、**GitHub MCP** と **Slack MCP** として引き続きカタログにあります。

#### Vercel Connect 経由の Google

Vercel が管理する Google コネクタ（`google-child`）は、読み取り専用のスコープしか受け付けません。そのため、これがデフォルトになり、書き込みツールは非表示になります。別のスコープで保存したコネクタを Vercel が拒否した場合、ゲートウェイは読み取り専用のスコープに切り替え、そのコネクタを **読み取り専用（Read only）** と表示します。

Vercel Connect 経由で書き込みアクセスを使うには、自分の Google OAuth クライアントを利用します。

1. [Google Cloud Console](https://console.cloud.google.com/apis/credentials) で、Gmail、Drive、または Calendar の API を有効にし、種類が Web application の OAuth クライアントを作成して、リダイレクト URL に `https://connect.vercel.com/callback` を指定します。同意画面がテスト中の場合は、自分をテストユーザーとして追加します。
2. `{"clientId": "…", "clientSecret": "…"}` を非公開のファイルに保存し、コネクタを作成します。

   ```sh
   vercel connect create google --connection-method oauth --name gmail --data @google-oauth.json
   vercel connect attach <connector-id> -e production --project <project>
   ```

3. ダッシュボードの **要求する権限（Permissions to request）** で **読み取りと書き込み（自分の Google OAuth クライアント）（Read and write (your own Google OAuth client)）** を選び、そのコネクタの ID を入力します。カスタムスコープにも、自分のクライアントが必要です。

## CLI を使わないアプリ

Claude、ChatGPT、Grok Build、または MCP 認可に対応した任意の MCP クライアントで、`https://<your-gateway>/mcp` をカスタムコネクタとして追加します。**ツールを接続する（Connect your tools）** パネルに、それぞれの手順があります。ダッシュボードで承認を求められるので、プロファイルを選びます。アプリは自分で名前を決めて登録できるため、戻り先のアドレスを確認してください。接続したアプリは **マシン（Machines）** に一覧表示され、プロファイルの変更、上書きの追加、取り消しができます。クライアントが **検索（Search）** モードをうまく扱えない場合は、**一覧（List all）** に設定したプロファイルを割り当ててください。

## 権限

- 許可するまで、すべて拒否されます。初期状態のプロファイル（Development、Design、Business、Personal）は空です。サービスの接続時に **読み取りのみ（Read only）** か **読み取りと書き込み（Read & write）** を選ぶと、表示されている 1 つのプロファイルにそのアクセス権が付与されます。
- プロファイル内の各コネクタには、**なし（None）**、**読み取り（Read）**、**書き込み（Write）** のいずれかを設定します。ツール単位では、常に許可、承認のうえ許可、拒否を設定できます。
- ツールは、サーバーが `readOnlyHint` を付けている場合にのみ、読み取り専用とみなされます。それ以外はすべて書き込みです。書き込みは、`destructiveHint` が付いている場合か、注釈がなく `delete_*` のような名前の場合に、破壊的とみなされます。分類は **コネクタ（Connectors） → 管理（Manage）** で修正できます。注釈がなく `list_*` のような名前のツールは、そこで読み取り専用の候補として提示されます。承認するまで何も変わりません。
- マシン上の各エージェントには、1 つのプロファイルと任意の上書きがあります。上書きが優先されます。上書きを「なし（None）」にすると、プロファイルから継承したツール単位の許可も取り除かれます。上書きは、作成時のプロファイルに属します。そのプロファイルの削除や消去、またはエージェントの別プロファイルへの切り替えを行うと、上書きは削除されます。
- 承認ルールには、確認しない、破壊的なツール、すべての書き込み、すべての呼び出しがあります。最も具体的な指定が優先されます。順に、エージェントの上書き、プロファイル内のコネクタ、コネクタ自体のルール、プロファイルです。ツール単位の「常に許可」は承認を省略します。
- 許可の**リソース制限**は、引数を許可する値またはグロブ（`*`、`?`）に対応づけます（例: `repo` → `acme/*`）。そのコネクタへのすべての呼び出しは、許可された値を持つ当該引数を含む必要があります。常に許可に設定したツールも同様です。その引数を宣言していないツールは非表示になりブロックされます。制限が有効な間は、ツールが宣言していない引数は拒否されます。上書きでは、同じ引数に対するプロファイルの値が制限で置き換えられます。
  - グロブに一致する値には、`..` のパスセグメント、不正な `%` エスケープ、そしてグロブ自体に含まれない限り `,` と `;` を含められません。URL のグロブでは、ホストとパスを別々に照合します。
  - 組み込みコネクタでは、関連するすべての操作に制限が適用されます。Gmail: `to`、`cc`、`bcc` のいずれかの制限はすべての受信者を対象にし、`add` または `remove` はすべてのラベル変更を対象にします。Drive: `folder_id` は、移動を含め、ファイル操作ツールをそのフォルダー直下のファイルに限定します。Calendar: `calendar_id` は空き時間の照会も対象にし、`attendees` は、変更や削除の対象となる予定にすでに招待されている人も対象にします。GitHub: `base` と `head` はマージにも適用されます。タイトルのように新しい内容を渡すだけのフィールドは制限できません。
- **検索（Search）** モード（デフォルト）は、`list_connectors`、`search_tools`、`get_tool`、`call_tool` を公開します。**一覧（List all）** モードは、各ツールを `connector__tool` として公開します。どちらも同じ適用コードを使います。

## コスト

Docker または Node.js でゲートウェイを実行する場合、リクエストごとの費用はかかりません。Vercel では、次の料金と上限が適用されます（2027 年 1 月に公開情報を確認）。

- [Vercel Blob](https://vercel.com/docs/vercel-blob/usage-and-pricing): **Hobby に含まれるのは、月に単純操作（読み取り）10,000 回と高度な操作（書き込み）2,000 回だけで、超過すると Blob が 30 日間ブロックされます。** Pro では、100 万回あたり読み取りが $0.40、書き込みが $5 です。常用する場合は、自分のサーバーか有料プランで実行してください。
- [Vercel Connect](https://vercel.com/docs/connect/pricing)（使う場合のみ）: Pro ではトークンリクエスト 1,000 回あたり $3。Hobby には月 500 回が含まれます。
- Vercel Functions の使用量は通常どおり課金されます。

Vercel 上では、ゲートウェイは次のように操作回数を節約します。

- 各インスタンスは、エージェントとマシンの認証時に、制御状態を最大 3 秒間再利用します。ダッシュボードのリクエストとすべての書き込みは、最新の状態を使います。
- アクティビティはまとめて書き込みます。しばらく呼び出しがなかった後の最初の呼び出しはすぐに書き込みます。そのインスタンスの以降の呼び出しは、最大 30 秒または 25 件まで保持します。インスタンスが突然停止すると、保持していたエントリは失われます。他のインスタンスには遅れて表示されます。
- ツール一覧は 10 分間メモリに保持し、サービス側からは 1 日に 1 回更新します。マシンに表示する承認待ちの件数は、15 秒前のものになることがあります。
- ダッシュボードは、3 分間操作がないと自動更新を停止します。

コネクタ 3 つでの測定結果:

| 処理 | 以前の読み取り | 現在の読み取り | 以前の書き込み | 現在の書き込み |
| --- | --- | --- | --- | --- |
| ツール呼び出し 21 回（1 秒に 1 回） | 42 | 8 | 21 | 2 |
| ツール呼び出し 10 回（45 秒間隔） | 30 | 20 | 10 | 10 |
| ダッシュボードの読み込み | 6 | 2 | 0 | 0 |

OAuth トークンの更新には、コネクタごとに追加で 2 回の書き込みがかかります。通常、使用 1 時間につき 1 回です。

## セキュリティモデル

- **トークン。** マシントークンとエージェントトークンは、256 ビットの乱数に HMAC タグを付けたものです。そのため、偽造されたトークンやペアリング要求は、ストレージを読み取る前に拒否されます。保存するのは SHA-256 ハッシュだけです。トークンは、マシンが取りに来た時点で作成し、一度だけ渡します。セルフホストでは、リクエストのたびに制御状態を読み直します。Vercel では別のインスタンスが最大 3 秒間再利用する場合があるため、取り消しはその時間内に反映されます。承認によって実行される呼び出しは、常に最新の状態を再確認します。すでに実行中の呼び出しは完了します。
- **OAuth。** PKCE S256 を使う認可コード、対象（audience）を限定した有効期間 1 時間のアクセストークン、有効期間 30 日のローテーションするリフレッシュトークンを使います。使用済みのリフレッシュトークンやコードを再利用すると、その許可は取り消されます。登録情報は保存せず、署名します。クライアントメタデータドキュメントは、サインイン済みのオーナーに対してのみ、同じ外向き通信の保護を通して取得します。同意ページは、クロスサイトのナビゲーションでは送られないセッション Cookie を使わずに読み込み、その後ページからセッションを確認します。
- **権限の分離。** マシントークンは、状態の読み取りと自身の取り消しができます。エージェントトークンが使えるのは `/mcp` だけです。どちらも管理や承認はできません。
- **接続先の認証情報。** API キー、OAuth トークン、クライアントシークレット、コネクタの URL は AES-256-GCM で暗号化し、それぞれのコネクタに紐づけます。API がこれらを返すことはありません。接続先の応答に認証情報が含まれている場合はマスクします。
- **接続先の OAuth。** 検出は、RFC 9728 と RFC 8414、または OpenID Connect に従います。公開されたリソースはサーバーと、issuer はそのメタデータと一致する必要があります。サインインには PKCE S256 とリソースインジケーター（RFC 8707）を使います。`state` の値は 1 回だけ有効で、15 分間持続し、サインインを開始したダッシュボードセッションに紐づきます。`iss`（RFC 9207）は、存在すれば必ず検証し、サービス側が対応を公開している場合は必須にします。トークンを更新するのは、一度に 1 つのインスタンスだけです。保存したトークンを破棄するのは、サービス側から許可（grant）またはクライアントが無効だと応答があった場合だけです。その他の失敗は後で再試行します。入力されたクライアントシークレットは、最初に使った issuer にだけ送ります。
- **外向きのリクエスト。** HTTPS のみです。プライベート、ループバック、リンクローカル、その他の予約済みの範囲はブロックします。名前解決したアドレスは検証したうえで接続に固定し、リダイレクトは追跡しません。例外は、OAuth メタデータの読み取り時の同一オリジン内の数回だけです。エージェントトークンごとに、接続先との専用セッションを持ちます。
- **非表示のツール。** エージェントが使用できないツールは、存在しないツールとまったく同じように見えます。
- **承認。** エージェントトークン、コネクタとその現在の認証情報、ツール、正規化した引数の鍵付きハッシュに紐づきます。1 回限りで、10 分間有効です。呼び出しの実行前に、compare-and-swap で消費します。引数は、承認待ちの間だけ暗号化して保存します。
- **アクティビティ。** 時刻、マシン、エージェント、コネクタ、ツール、結果、所要時間を記録します。引数と実行結果は記録しません。
- **ダッシュボード。** 署名付きの `HttpOnly; Secure; SameSite=Strict` セッションで、有効期間は 7 日間です。サインアウトすると、すべてのセッションが終了します。変更には、一致する `Origin` と CSRF トークンが必要です。厳格な CSP を適用し、フレームへの埋め込みはできません。
- **サインインリンク。** 発行できるのはオーナーキーだけで、`GATEWAY_PASSWORD` では発行できません。チケットは 256 ビットの乱数を持ち、URL のフラグメントで渡すため、サーバーやリファラーには届きません。ページの読み込み後すぐに、ブラウザーの履歴から削除されます。保存するのはハッシュだけです。有効期間は 60 秒で、1 つのオリジンに紐づき、compare-and-swap で消費します。移動できる先は、既知のダッシュボードページだけです。
- **パスキー。** ES256 または RS256（2048 ビット以上）の WebAuthn を使います。ユーザーの存在確認と本人確認が必須です。ゲートウェイは、チャレンジ、オリジン、リライングパーティー、署名を検証し、増加しない署名カウンターを拒否します。チャレンジは署名付きで、5 分間有効、1 回だけ使えます。アテステーションは要求しません。
- **個人用パスワード。** `GATEWAY_SECRET` を鍵とする HMAC を適用した後、ランダムなソルトを使う scrypt（N=2^16、r=8、p=2）でハッシュ化します。`GATEWAY_SECRET` が生成されたものである場合、その鍵は同じストレージにあるため、そこでは scrypt だけが保護になります。`GATEWAY_PASSWORD` 自体は保存しません。セッションをパスワードに紐づけるフィンガープリントも、scrypt で導出します。
- **同時編集。** ダッシュボードの編集にはリビジョンが付きます。古いタブからの編集は拒否され、ページが再読み込みされます。
- **レート制限。** パスワードやオーナーキーの誤りは、IP ごとに 15 分あたり 8 回までで、インスタンスごとに数えます。`GATEWAY_PASSWORD` または個人用パスワードを使う場合は、確認の前に、試行回数を永続的にも記録します。15 分あたり IP（IPv6 は /48）ごとに 5 回、全体で 20 回まで、さらに 1 日 60 回までです。推測を試みる第三者がこの枠を使い切ると、新しいブラウザーからのパスワードサインインが一時停止することがあります。既知のブラウザーは、設定されたパスワードに紐づく署名付き Cookie を持ち、15 分あたり 5 回、1 日 20 回の専用の枠があります。パスキーとオーナーキーは引き続き使えます。[復旧](#復旧)を参照してください。ペアリングの開始は、10 分あたり IP（IPv6 は /64）ごとに 10 回、全体で 60 回、1 日 300 回までです。インスタンスは上限への到達を確認すると、ストレージに触れずに以降の開始を拒否します。OAuth の登録は、インスタンスごとに 10 分あたり IP ごとに 10 回、全体で 60 回までです。ポーリングと MCP の呼び出しには、インスタンスごとの上限があります。
- **ファイアウォール。** Vercel では、各インスタンスで最初に拒否するペアリング開始と、再送された取り消し済みトークンについては、ストレージを読み取ります。[Vercel WAF](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) でレート制限ルールを追加してください。たとえば、`/api/pair/start`、`/api/owner/link`、`/api/admin/login`、`/api/admin/passkey/*`、`/oauth/register` は IP ごとに毎分 20 リクエストとし、`/mcp` はより緩いルールにします。

## 制限事項

- 対象はツールのみです。MCP のリソース、プロンプト、サンプリング、エリシテーション、サーバー通知は転送しません。`outputSchema` は削除します。
- MCP 2024-11-05 から 2025-11-25 までに対応します。より新しいクライアントは、この範囲のバージョンにフォールバックします。接続先は、`initialize` を含む Streamable HTTP に対応している必要があります。旧式の SSE のみのサーバーは動作しません。
- MCP サーバーでは、リソース制限は指定した引数だけを検査します。同じツールが別の引数を通じて他のデータに到達できる場合は、その引数も制限してください。分類は、接続先の注釈を信頼します。
- マシンがエージェントを追加または復元するときは、`nikothine gateway add <agent>` で申請し、**承認（Approvals）** で承認します。マシントークンにリフレッシュトークンはありません。
- 組み込みコネクタが対応するのは一般的な操作だけです。テキストを読み取りますが、PDF や添付ファイルは読み取りません。
- ペアリングは誰でも開始できるため、承認の前にコードを照合してください。ペアリング要求が大量に届くと、新しいペアリングが遅れることがありますが、ペアリング済みのマシンには影響しません。
- 期限切れの承認の引数は、次に承認を読み書きするときに消去します。
- アクティビティはベストエフォートです。記録に失敗しても、呼び出しは成功します。
- 接続先のサーバーは、セルフホストの場合でも、公開インターネットから HTTPS で到達できる必要があります。
- 接続先への呼び出しは 50 秒でタイムアウトします。レスポンスの上限は 3 MB、リクエストは 1 MB です。承認制の呼び出しは、引数を 16 KB まで受け付けます。
- 上限は、コネクタ 50、コネクタあたりのツール 500、プロファイル 30、マシン 50、OAuth アプリ 30、エージェントあたりの承認待ち 10、アクティビティのエントリ 500、パスキー 10 です。

## トラブルシューティング

- **「ゲートウェイのセットアップを完了してください（Finish setting up your gateway）」と表示される。** ページの指示に従ってください。多くの場合、`GATEWAY_PASSWORD` が 12 文字未満、Blob ストアがない、またはプロジェクトを再デプロイしていないことが原因です。
- **「これはプレビューデプロイです（This is a preview deployment）」と表示される。** 本番アドレスを開いてください。
- **「Too many wrong passwords」（パスワードの誤入力が多すぎます）。** パスキーか、以前サインインしたことのあるブラウザーを使う、時間をおく、または[復旧](#復旧)を参照してください。
- **サービスがゲートウェイの登録を拒否する。** 承認したアプリしか許可しないサービスの可能性があります。API キーや自分の OAuth クライアントに対応していれば、それを使ってください。
- **読み取りのみにするとツールが表示されない。** サーバーがツールに読み取り専用の印を付けていません。コネクタの **管理（Manage）** を開き、該当するツールに指定してください。
- **マシンが接続できない、または Vercel のログイン画面が表示される。** 本番ドメインの Deployment Protection をオフにしてください。
- **セルフホストでのサインインで、クロスオリジンのリクエストは許可されないと表示される。** `GATEWAY_ORIGIN` に指定したアドレスそのものを開いてください。
- **デプロイスクリプトが不明なオプションを報告する。** `npm i -g vercel@latest` で Vercel CLI を更新してください。
- **ビルドが失敗する。** `vercel inspect <deployment> --logs --scope <team>` を実行してください。
- **Hobby で多用した後、すべてが停止した。** Vercel Blob が月間の上限に達した可能性があります。[コスト](#コスト)を参照してください。
- **コネクタにサインインが必要。** **コネクタ（Connectors）** で、そのコネクタの横にある **サインイン（Sign in）** を選択してください。

その他の回答は[トラブルシューティング](https://nicolas-webdev.github.io/nikothine/ja/docs/troubleshooting)にあります。不具合は [GitHub の Issue](https://github.com/nicolas-webdev/nikothine/issues) で、セキュリティの問題は[非公開の脆弱性報告](https://github.com/nicolas-webdev/nikothine/security/advisories/new)で報告してください。

### デプロイを確認する

`scripts/live-check.mjs` は、デプロイ済みのゲートウェイをエンドツーエンドで検証します。対象は、サインイン、接続先の OAuth 検出、CLI を使ったペアリング、同時呼び出し、リソース制限、後からのエージェント追加、承認、取り消し、アプリ向けの OAuth フローです。パスワードまたはオーナーキーは標準入力から読み込みます。

```sh
node scripts/live-check.mjs https://gateway.example.com https://gateway.example.com "$(command -v nikothine)" < password.txt
```

2 つのドメインを使う場合、2 番目の引数は MCP のオリジンです。マシンのペアリングを伴うチェックを省略するには、CLI のパスを指定しないでください。このスクリプトは、`live-check-…` という名前の一時的な DeepWiki コネクタ、プロファイル、マシン、OAuth アプリを追加し、後で削除します。CLI は使い捨てのホームフォルダーで実行します。呼び出しの記録は **アクティビティ（Activity）** に残ります。最後にサインアウトするため、すべてのダッシュボードセッションが終了します。

## スクリプトでデプロイする

このスクリプトは、Vercel でのワンクリックデプロイに代わる方法です。`GATEWAY_SECRET` とオーナーキーを生成するため、`nikothine gateway login` が使えるようになります。Node.js 24 以降と、最新の [Vercel CLI](https://vercel.com/docs/cli)（`npm i -g vercel@latest`）が必要です。

```sh
git clone https://github.com/nicolas-webdev/nikothine.git
cd nikothine
node apps/gateway/scripts/deploy.mjs
```

スクリプトは、使用する Vercel のチームとプロジェクトを尋ねた後、次の処理を行います。

1. ルートディレクトリを `apps/gateway` に設定したプロジェクトを作成します。
2. プライベートな Vercel Blob ストアを作成し、Production に接続します。
3. `GATEWAY_SECRET` と `GATEWAY_ADMIN_PASSWORD`（オーナーキー）を生成し、Production の機密（sensitive）変数として設定します。値は標準入力で Vercel CLI に渡し、コマンドラインには載せません。
4. ゲートウェイに必要なファイルだけをアップロードし、Production にデプロイして、ゲートウェイが応答するまで待ちます。
5. macOS では、オーナーキーを `nikothine gateway owner save` に渡し、キーチェーンに保存します。それ以外の環境や保存できない場合は、キーを一度だけ表示します。パスワードマネージャーに保存してください。
6. macOS では、1 回限りのサインインリンクでダッシュボードを開きます。Linux では代わりにリンクを表示するため、リンクがプロセス一覧に現れることはありません。

スクリプトは、チェックアウトには何も書き込みません。手順を事前に確認するには `--dry-run` を追加します。

| フラグ | 効果 |
| --- | --- |
| `--team <slug>`、`--project <name>` | Vercel のチームとプロジェクトを指定します。プロジェクトのデフォルトは `nikothine-gateway` です。 |
| `--yes` | 確認なしで実行します。ターミナル以外では必須です。 |
| `--region <id>` | 新しい Blob ストアのリージョン（例: `fra1`）。デフォルトは `iad1` です。 |
| `--origin <url>` | Vercel が返すアドレスの代わりに、このアドレスをゲートウェイに使います。 |
| `--no-open`、`--print-link` | サインインリンクの処理を省略するか、開かずに表示します。 |
| `--owner-key-file <path>` | 新しいオーナーキーを、新しい非公開ファイルに書き込みます。 |
| `--rotate-owner-key` | オーナーキーを置き換えます。[復旧](#復旧)を参照してください。 |

自動化する場合は、`VERCEL_TOKEN` を設定して `node apps/gateway/scripts/deploy.mjs --yes --team <slug> --no-open --owner-key-file <path>` を実行します。

### 更新

```sh
git pull
node apps/gateway/scripts/deploy.mjs
```

同じプロジェクトを選んでください。スクリプトはプロジェクト、ストレージ、シークレットを再利用し、新しいコードをデプロイします。既存の `GATEWAY_SECRET` を置き換えることはありません。Deploy Button で作成したプロジェクトでは、パスワードを維持し、シークレットを追加しません。元に戻すには、Vercel プロジェクトの Instant Rollback を使います。

### 手動でデプロイする

1. リポジトリを Vercel にインポートします。nikothine リポジトリ全体をインポートする場合は、**Root Directory** に `apps/gateway` を設定します。`vercel.json` により、フレームワークは Other、ビルドコマンドは型チェックとビルドを行う `npm run vercel-build` になります。テストは CI で実行します。
2. プロジェクトの Production に、**プライベート**な Vercel Blob ストアを接続します（Storage → Create → Blob → Private）。
3. Production に `GATEWAY_PASSWORD` を追加します。
4. デプロイして、本番 URL を開きます。

## ゲートウェイを削除する

各マシンで `nikothine gateway disconnect`（キーを保存した場合は `nikothine gateway owner forget` も）を実行し、接続したサービス側でアクセスを取り消してから、Vercel プロジェクトとその Blob ストア、またはコンテナとそのボリュームを削除します。

## 開発

このフォルダーで実行します。`pnpm` も使えます。

```sh
npm install
npm run dev                          # http://127.0.0.1:4410。パスワードとサインインリンクを表示する
GATEWAY_DEV_AUTOPAIR=1 npm run dev   # すべてのエージェントのペアリングを承認済みにする
GATEWAY_DEV_DEMO=1 npm run dev       # スクリーンショット用のデモデータ
GATEWAY_DEV_DEMO=new npm run dev     # 模擬サービスを備えた空のゲートウェイ
GATEWAY_DEV_PORT=4500 npm run dev    # 別のポート
npm run check
npm test
npm run build
npm run build:server
```

開発サーバーは状態をメモリに保持し、モックコネクタ `sample`（`list_files`、`read_file`、`write_file`、`delete_file`、`echo`。`hello.txt` が存在します）を含みます。`delete_file` には承認が必要です。開発時の Vercel Connect は、`VERCEL_OIDC_TOKEN` を設定しない限り無効です。パスキーを試すには、`http://localhost:<port>` を開いてください。ブラウザーは IP アドレスではパスキーを許可しません。

`GATEWAY_DEV_DEMO=1` は、サンプルのコネクタ、プロファイル、マシン、承認待ち 1 件、アクティビティを読み込みます。外部サービスには接続しません。サービスへのサインインはすぐに戻ります。`GATEWAY_DEV_DEMO=new` は空の状態で起動し、初回利用の流れを試せます。パスワードサインインを試すには `GATEWAY_PASSWORD` を設定します。このコードを含むのは開発サーバーだけで、Vercel 上や `NODE_ENV=production` では、デモモードでの起動を拒否します。`GATEWAY_DEV_PORT` を指定しない場合は `PORT` が使われます。

`npm run build` は、[Build Output API v3](https://vercel.com/docs/build-output-api) のバンドルを `.vercel/output` に書き出します。ネストしたルートや `/.well-known/*` を含むすべてのパスを、1 つの Node.js 関数が処理します。`npm run build:server` は、単独で動作するサーバーを `dist/server/index.mjs` に書き出します。どちらにもダッシュボードがバンドルされます。

このフォルダーは単独でビルドできます。依存関係を変更した後は、ここの `pnpm-lock.yaml`（`pnpm install --lockfile-only --ignore-workspace` を実行）と、リポジトリのルートにある `pnpm-lock.yaml` の両方を更新してください。
