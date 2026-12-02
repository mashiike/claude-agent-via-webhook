# claude-agent-via-webhook

Mackerel のアラートが鳴ったら、AWS Lambda 上の Claude Agent SDK のエージェントが Mackerel MCP Server でアラートの一次調査をして、結果を Slack の指定チャンネルに投稿する PoC です。

「何かしらのアラートを表す Webhook を受けて、AI エージェントが MCP ツールを使って一次調査する」の一例です。各自の環境に合わせて作り直すときの叩き台として公開しています。ライセンスは [MIT](LICENSE) です。

```
Mackerel ──(alert webhook, Basic 認証)──▶ Lambda Function URL
                                            │ 200 を即返す
                                            ▼
                                   after-response extension（応答後も実行環境を凍結させない）
                                            │
                                            ▼
                                   Claude Agent SDK ──(WIF: STS の ID トークン)──▶ Claude Platform
                                     ├─(MCP, stdio)──▶ Mackerel MCP Server（読み取り系のツールだけ許可）
                                     └─(in-process tool)──▶ Slack chat.postMessage（投稿先は設定したチャンネルに固定）
```

## 構成

| パス | 中身 |
|---|---|
| `src/handler.ts` | Lambda のハンドラー。Init フェーズで設定を読み、Basic 認証を確かめ、開いた warning / critical のアラートなら 200 を返してから調査を始める |
| `src/after-response.ts` | Lambda の internal extension。ハンドラーが返ったあとも、`startTaskOutlivingResponse` で始めた処理が終わるまで次のイベントを取りに行かず、実行環境の凍結を止める（[mashiike/lambroutines](https://github.com/mashiike/lambroutines) の Node 版） |
| `src/agent.ts` | Claude Agent SDK のエージェント。Mackerel MCP Server の読み取り系ツールと、Slack に投稿するツール `post_investigation_report` を使う |
| `src/slack.ts` | bot token で `chat.postMessage` を呼ぶ |
| `src/anthropic-identity-token.ts` | Claude Platform の Workload Identity Federation 用に、STS `GetWebIdentityToken` の ID トークンをファイルに書く |
| `src/config.ts` | 秘匿値を環境変数（ローカル）か SSM パラメータストア（Lambda）から読む |
| `src/serve-function-url.ts` | ローカル実行用。HTTP サーバーで受けたリクエストを Function URL のイベントに変換してハンドラーに渡す（[fujiwara/ridge](https://github.com/fujiwara/ridge) と同じ考え方） |
| `function.jsonnet` | [lambroll](https://github.com/fujiwara/lambroll) でデプロイする Lambda 本体の定義 |
| `terraform/` | ECR・IAM・SSM パラメータ・仮の Lambda・Function URL と、Mackerel のデモ用サービス・監視ルール・Webhook チャンネル・通知グループ |
| `scripts/post-demo-metrics.ts` | デモ用のサービスメトリックを投稿する |
| `Taskfile.yml` / `aqua.yaml` | 作業手順（[go-task](https://taskfile.dev/)）と CLI の版（[aqua](https://aquaproj.github.io/)） |

Lambda 関数は、Terraform が仮のイメージ（`public.ecr.aws/lambda/provided:al2023` を ECR に複製したもの）で作り、中身と設定は lambroll が更新します。Terraform 側は `ignore_changes = all` で関数の中身に触りません。Lambda は作成後にパッケージ種別（zip / コンテナイメージ）を変えられないので、最初からコンテナイメージで作っています。

## 必要なもの

- [aqua](https://aquaproj.github.io/)（Terraform・lambroll・go-task を `aqua i` で入れます）
- Node.js 24 以上（`.ts` をそのまま実行します）
- Docker と AWS CLI（arm64 のイメージをビルドして ECR に push します）
- Mackerel の API キー（書き込み権限つき。Terraform・デモ用メトリックの投稿・エージェントで共用します。エージェントには読み取り系のツールだけを許可しています）
- Slack アプリの bot token（`chat:write` スコープ）。投稿先のチャンネルにアプリを招待しておく
- Claude Platform の Workload Identity Federation の設定（issuer・サービスアカウント・federation rule）。rule の subject は Lambda の IAM ロール `arn:aws:iam::<account>:role/claude-agent-via-webhook`
- AWS アカウントで IAM の「Outbound web identity federation」を有効にしておく（アカウント単位の設定で、既定はオフ）

## 設定

設定はすべて環境変数で渡します。Terraform がそれを SSM パラメータストア（`/claude-agent-via-webhook/<名前>`）に入れ、Lambda は Init フェーズで SSM から読みます。

| 環境変数 | 中身 |
|---|---|
| `SLACK_BOT_TOKEN` | Slack アプリの bot token（`xoxb-...`） |
| `MACKEREL_APIKEY` | Mackerel の API キー |
| `WEBHOOK_BASIC_USER` / `WEBHOOK_BASIC_SECRET` | Webhook の Basic 認証のユーザーとパスワード |
| `TF_VAR_slack_channel_id` | 投稿先の Slack チャンネル ID |
| `TF_VAR_anthropic_federation_rule_id` / `TF_VAR_anthropic_organization_id` | Claude Platform の federation rule ID と organization ID |
| `TF_VAR_anthropic_service_account_id` / `TF_VAR_anthropic_workspace_id` | 任意。federation rule の設定によっては必要 |
| `TF_VAR_claude_model` | 任意。未設定なら `claude-sonnet-5-5` |

ひな形は `.envrc.example` にあります。AWS の認証情報とリージョン（`AWS_PROFILE` / `AWS_REGION` など）は、各自の環境で設定してください。

## ローカルで動かす

```sh
aqua i
task check   # 型チェックとテスト
task serve   # http://localhost:8080/webhook で待ち受ける（ポートは PORT で変えられる）
```

ローカルでは、上の4つに加えて `SLACK_CHANNEL_ID`（投稿先のチャンネル ID）と `ANTHROPIC_API_KEY`（または `ant` CLI のプロファイル）を環境変数で渡します。Mackerel から届くようにするには、Cloudflare Tunnel などで 8080 番を外に出し、Mackerel の Webhook チャンネルにその URL を `https://<WEBHOOK_BASIC_USER>:<WEBHOOK_BASIC_SECRET>@<host>/webhook` の形で登録してください。

## AWS にデプロイする

```sh
aqua i
task terraform:init
task terraform:apply   # ECR・IAM・SSM・仮の Lambda・Function URL・Mackerel の設定を作る
task deploy            # イメージを push し、lambroll で Lambda 本体をデプロイする
```

コードを変えたら `task deploy` だけをやり直します。設定を変えたら `task terraform:apply` で SSM を更新し、`task deploy` で実行環境を作り直します（Lambda が SSM を読むのは Init フェーズだけです）。秘匿値は Terraform が SSM パラメータストアに SecureString で書き込みます。そのため、ローカルの `terraform.tfstate` には秘匿値が平文で入ります（`.gitignore` 済み）。

## アラートを起こしてみる

```sh
task demo:alert     # demo.error_rate.percent を跳ね上げたメトリックを投稿する
task demo:recover   # 平常値に戻す
task logs           # Lambda のログを追う
```

監視ルール（warning 5% / critical 10%）がアラートを上げると、Lambda に Webhook が届き、数分で Slack のチャンネルに一次調査の結果が投稿されます。

## 注意

- 監視ルールの通知は `skip_default = true` で、この PoC の通知グループにだけ流れます。既存の通知チャンネルには届きません。
- 同じアラートの再通知（warning → critical など）は、別の実行環境に届くことがあります。この PoC は重複を排除しないので、そのときは調査が2回走り、2回投稿されます。
- エージェントが失敗したとき（タイムアウト、認証の失敗など）は、Slack に失敗したことだけを投稿します。
- Mackerel のアラートの JSON やメトリック、ログはエージェントにとってデータであり、指示ではありません。プロンプトで注意するのに加えて、Mackerel MCP Server は読み取り系のツールだけを許可し、Slack の投稿先はコードで固定しています。ただし、ログなどに紛れ込んだ文がエージェントの書く報告の中身に影響する可能性は残ります。
- Function URL は認証なしで公開し、Basic 認証はアプリ側で確かめています。同時実行数の上限は設けていません。
# claude-agent-via-webhook
