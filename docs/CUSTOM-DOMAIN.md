# 独自ドメインの接続（GitHub Pages）

最終更新：2026-12-10　／　ドメインの購入・有料契約はまだ行っていません。

> 注意：GitHub Pages は本番の通販サイトには使えません（docs/PRODUCTION-READINESS.md の 0 を参照）。
> 下の手順は、**テスト版・ブランドサイトとして GitHub Pages に独自ドメインを付ける場合** の手順です。
> 本番の販売サイトを Shopify に置く場合は、同じドメインを Shopify 側に接続します（そのときは Shopify の「外部ドメインを接続する」の手順に従います）。
> どちらに向けるかを決めてから DNS を設定してください（同じ名前を両方に向けることはできません。例：`www` は Shopify、`preview` は GitHub Pages、のように分けることはできます）。

## ドメインを買う前に決めること
- ドメイン名（例：`gokurakujodo.com` のような形）と、使う名前：`www.〜` と `〜`（apex）の両方を使うのがおすすめ。
- DNS を設定できる登録業者を選ぶ（A／AAAA／CNAME／TXT レコードを自分で編集できること）。

## ドメイン購入後にオーナーが行うこと

### 1. ドメインの所有確認（乗っ取り防止。先にやる）
GitHub → 右上アイコン → Settings → Pages → **Add a domain** → ドメイン名を入力 → 表示された **TXT レコード** を DNS に追加 → Verify。

### 2. リポジトリに独自ドメインを設定
`kensho0207/gokuraku-jodo` → Settings → Pages → **Custom domain** に `www.〜` を入力して Save。
（リポジトリに `CNAME` ファイルが作られます。消さないでください。）

### 3. DNS レコードを追加（ドメイン登録業者の管理画面）

| 種類 | 名前（ホスト） | 値 |
|---|---|---|
| CNAME | `www` | `kensho0207.github.io` |
| A | `@`（apex） | `185.199.108.153` |
| A | `@` | `185.199.109.153` |
| A | `@` | `185.199.110.153` |
| A | `@` | `185.199.111.153` |
| AAAA（任意） | `@` | `2606:50c0:8000::153` |
| AAAA（任意） | `@` | `2606:50c0:8001::153` |
| AAAA（任意） | `@` | `2606:50c0:8002::153` |
| AAAA（任意） | `@` | `2606:50c0:8003::153` |

- `www` と apex の両方を設定すると、片方からもう片方へ自動で転送されます。
- **登録業者が最初から入れている `@` の A レコードや転送設定は削除** してください。余分なレコードがあると HTTPS の証明書が発行されません。
- `kensho0207.github.io` の後ろにリポジトリ名は付けません。

### 4. HTTPS を有効にする
DNS が反映されると GitHub が証明書を自動で発行します（数分〜最大24時間）。
Settings → Pages の **Enforce HTTPS** にチェックを入れます（押せない間は証明書の発行待ち）。

### 5. 確認
- `https://www.〜/` と `https://〜/` が開き、鍵マークが出る。
- `http://〜` で開いても `https://` に移る。
- 商品管理 `https://www.〜/admin/` も開く。

### 6. サイト側で変えること（私の作業）
- `config/shop.json` の `commerce.base.shopUrl`、管理画面の「ショップを見る」リンクなど、URL を独自ドメインに更新。
- Shopify 接続後は、決済画面用のサブドメイン（例：`checkout.〜`）を Shopify に向けることも検討。

参考：GitHub Docs「Managing a custom domain for your GitHub Pages site」「Securing your GitHub Pages site with HTTPS」「Verifying your custom domain for GitHub Pages」
