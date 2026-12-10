# 投票データの保存先と、支払確定の確認の仕組み

## 結論
**プレビューの投票・注文・支払確定はすべて「画面上だけのテスト処理」です。** 実体は閲覧者のブラウザの `localStorage`
（キー `grjd.testserver.v1`）で、端末ごとに別々、サーバーには何も送っていません。本番では同じ手順を非公開サーバーと
決済事業者の通知（Webhook）に置き換えます。置き換え箇所は下表のとおり、関数単位で分けてあります。

## 1. 今のテスト処理（ブランチ `v5-launch-preview`）

| 段階 | 処理 | コード |
|---|---|---|
| カート保存 | 明細を localStorage `grjd.bag.v2` に保存（購入者の端末内のみ） | `js/commerce.js` 23–29行 |
| チェックアウトへ渡す | 明細（バリアントID・サイズ・数量・単価）・配送先・通貨を sessionStorage `grjd.checkout` へ入れ、テスト用決済画面へ | `js/commerce.js` 96–126行 `buildPayload` / `startCheckout` |
| テスト決済画面 | 支払手段は配送先で絞る。カードは選択式のテストカードのみ（番号は入力・保存しない） | `js/app.js` 553行〜 `renderCheckout`、`js/commerce.js` 88行 `TEST_CARDS` |
| 注文作成 | 模擬サーバーが注文を作る。同じチェックアウトセッションは1回だけ（二重注文防止） | `js/commerce.js` 147行 `createOrder` |
| **支払確定の確認** | 模擬の通知 `payment.paid` を受けた時だけ `paid`。イベントIDで重複を無視。コンビニは受付時 `pending`、入金記録（テスト）で `paid` | `js/commerce.js` 171行 `webhook`。呼び出し：`js/app.js` 598行（カード・PayPal・PayPayは決済直後に模擬通知）、624行（コンビニの入金記録ボタン）、715行（テスト管理） |
| 投票権の発行 | `paid` になった注文に1回だけ、ランダムな24バイトのトークンを発行。保存は SHA-256 のハッシュのみ。期限＝翌月7日 23:59 JST | `js/commerce.js` 199行 `issueToken`、16行 `deadlineOf` |
| 投票リンクの配送 | 「テスト受信箱」（画面内）に表示するだけ。メールは送らない | `js/commerce.js` 199行内 `inbox`、`js/app.js` `renderDone` |
| 投票 | リンクを開いただけでは票にしない（212行 `checkToken`）。候補を選んで送信した時だけ、注文IDで一意に1票（224行 `vote`） | `js/commerce.js` 212・224行、`js/app.js` 629行 `renderVote` |
| 返金・期限 | 全額返金（締め前）で権利と票を無効、一部返金は有効、未入金期限切れは権利なし | `js/commerce.js` 171行 `webhook` 内 |
| 集計・月締め | 団体別の票数だけを公開。月締めで税抜換算・送料除外・返金反映の10%を計算、同票は等分、端数は繰越 | `js/commerce.js` 243行 `tally`、250行 `closeMonth` |
| 管理 | 架空注文の入金・返金・期限切れ・重複通知・同時投票・月締めを操作 | `js/app.js` 685行 `renderLab`（`#testlab`） |

**テスト処理なので、本番では使えない点**：
- 誰でもブラウザの開発者ツールで localStorage を書き換えられます（投票の正しさを保証できない）。
- 端末ごとに別データ。集計は1台の中でしか合いません。
- 「支払確定」は画面のボタン操作で起きます。決済事業者の確認を通っていません。

## 2. 本番での置き換え（接続箇所）

```
購入者のブラウザ                  決済事業者                       非公開サーバー（新設）
─────────────────               ──────────                      ─────────────────────
カート → startCheckout() ──→ Shopify cartCreate → checkoutUrl（カード等はここで入力）
                                    │ 支払確定
                                    └──Webhook（署名付き）──→  ① 署名検証・イベントID重複排除
                                                              ② 注文API で支払状態を再確認
                                                              ③ 投票権を1注文1回発行（DBにハッシュ）
                                                              ④ 確認済みメールへ一回用リンク送信
投票ページ ←── メールのリンク
候補を選んで送信 ───────────────────────────────────────────→  ⑤ 一意制約＋トランザクションで1票
寄付ページ ←────────────────────────────────── 団体別集計のみ ─  ⑥ 月締め・報告（オーナー確認後に公開）
```

| テスト処理 | 本番の置き換え | 必要なもの |
|---|---|---|
| `Commerce.startCheckout()` の test 分岐（126行） | 同関数の shopify 分岐（110–124行）を有効化：`cartCreate` → `checkoutUrl` へ移動 | ストア、Storefront トークン、実バリアントID（SHOPIFY-HANDOFF.md） |
| `Server.createOrder()` | 不要（注文は Shopify が作る） | — |
| `Server.webhook()` | サーバーの Webhook 受け口。Shopify `orders/paid`（コンビニ・PayPay は KOMOJU の支払完了通知）を署名検証して受ける | 署名用シークレット、HTTPS の受け先 |
| `Server.issueToken()` | サーバーでトークン生成、DBにハッシュ・注文ID・対象月・期限・使用済みを保存 | DB（例：Postgres／Supabase／Cloudflare D1 など。オーナー選択） |
| テスト受信箱 | メール送信（購入者の確認済みアドレスへ）。送信開始はオーナー承認後 | 差出人ドメイン、送信サービス |
| `Server.checkToken()` / `Server.vote()` | サーバーAPI（`GET /vote/:token` は表示のみ、`POST /vote` で一意制約付き書込み） | 同上 |
| `Server.tally()` / `closeMonth()` | サーバーの集計ジョブ。公開ページは団体別集計のみ取得 | — |
| `#testlab` | 本番では削除。管理画面は別に認証付きで用意 | 管理者認証 |

フロント側の差し替えは `js/commerce.js` の `Server` を、同じ関数名で HTTP API を呼ぶ実装に置き換えるだけで済むように分けてあります
（画面側 `js/app.js` は `Server.*` だけを呼ぶ）。
