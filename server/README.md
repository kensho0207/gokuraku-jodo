# 日本向け Stripe Checkout 準備

このディレクトリは決済サーバーの試作です。公開中のサイトは引き続きテスト決済です。キー未設定のままでは起動しません。本番販売に使用する前に下記の確認を終えてください。

## 現在の設定

- 表示価格は税込: パーカー ¥17,200、Tシャツ ¥10,500、トレーナー ¥15,200、ロンT ¥12,800。
- 日本国内のみ、送料 ¥0、日本郵便、ご注文から10日以内に発送。
- サーバーはカートの SKU・サイズ・数量・価格を商品データから再計算します。販売許可商品は環境変数で明示します。
- Stripe Checkout と署名検証付き webhook を用います。注文状態は SQLite に記録します。返却 URL の表示だけで支払い済みにはしません。

## 接続の順番

1. 商品ごとの実寸、サイズ、製造先の納期、在庫・受注条件、返品条件、特定商取引法表示を確定する。現在の商品画像や着用 CG は実商品の保証にはなりません。
2. Stripe の事業者確認、銀行口座、利用する決済方法の審査を完了する。Visa / Mastercard 以外の PayPay、PayPal、コンビニ払いは別途対応状況を確認する。画面上の希望決済方法の表記だけでは有効になりません。
3. EC 利用可能なホスティングにサーバーとフロントを配置し、HTTPS ドメインを設定する。GitHub Pages の試作サイトを本番の商取引ホストにしない。
4. Node.js 22 以降で server ディレクトリの依存関係をインストールし、永続化可能な SQLite ストレージを用意する。複数インスタンスで運用する際は共有 DB に変更する。
5. サーバー環境変数 STRIPE_SECRET_KEY、STRIPE_WEBHOOK_SECRET、SITE_URL、DATABASE_PATH、SELLABLE_PRODUCT_IDS（販売を許可する商品 ID のカンマ区切り）を設定する。秘密鍵はブラウザや Git に置かない。ライブ鍵を使う場合のみ ALLOW_LIVE_CHECKOUT=yes を設定する。
6. Stripe ダッシュボードで POST /api/stripe-webhook を登録し、checkout.session.completed、checkout.session.async_payment_succeeded、checkout.session.async_payment_failed、charge.refunded を受け取る。
7. フロントの config/shop.json で commerce.provider を stripe に、commerce.stripe.checkoutApiUrl を配置した API の HTTPS URL に変える。現在は test のままにしてある。
8. テストモードで成功・拒否・返金・二重通知・期限切れと、価格・送料・クーポン・消費税・注文者通知を実際に確認する。ライブ決済は少額の実注文と返金まで確認してから公開する。

## 未実装・公開前の条件

- 購入者限定の投票、マイラック、クーポン発行・利用制限は、本番の決済済み注文と照合するサーバー連携が未完成です。ブラウザ内のテスト処理を本物の購入記録として扱わないでください。
- 受注後の製造・発送、追跡番号、メール通知、返金、寄付集計の運用を確定してください。
- 決済手段の表示や Stripe 側の税・領収書設定、クーポンの条件は実アカウントで検証が必要です。
