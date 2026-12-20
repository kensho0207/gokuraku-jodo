/* カート・配送先・チェックアウト受け渡し・テスト用の注文サーバー／投票／寄付計算
 * 本番の鍵・契約がない部分は「test」プロバイダで完結させる。
 * ここにあるテストサーバーはブラウザ内の模擬（localStorage）。本番では注文事業者の
 * Webhook と非公開サーバーに置き換える（docs/CHECKOUT-VOTE.md）。
 */
'use strict';
window.Commerce = (() => {
  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  };
  const JST = (d) => new Date(d.getTime() + 9 * 3600e3);
  const monthOf = (ts) => { const j = JST(new Date(ts)); return j.getUTCFullYear() + '-' + String(j.getUTCMonth() + 1).padStart(2, '0'); };
  const nextMonth = (m) => { let [y, mo] = m.split('-').map(Number); mo++; if (mo > 12) { mo = 1; y++; } return y + '-' + String(mo).padStart(2, '0'); };
  /* 投票締め：翌月7日 23:59:59 JST（初期案） */
  const deadlineOf = (m) => { const [y, mo] = nextMonth(m).split('-').map(Number); return Date.UTC(y, mo - 1, 7, 23 - 9, 59, 59); };

  /* ================= カート ================= */
  const Cart = (() => {
    let state = { lines: [], sel: null };
    const key = (l) => [l.id, l.color || '-', l.style || '-', l.size].join('|');
    function load(byId) {
      const s = store.get('grjd.bag.v2');
      if (s && Array.isArray(s.lines)) {
        state.lines = s.lines.filter(l => l && byId[l.id]?.price > 0 && typeof l.size === 'string' && Number.isInteger(l.qty) && l.qty > 0);
        state.sel = state.lines.some(l => key(l) === s.sel) ? s.sel : (state.lines[0] ? key(state.lines[0]) : null);
      }
    }
    const save = () => store.set('grjd.bag.v2', state);
    const cap = (p, size, q) => { const inv = Catalog.inventory(p, size); return inv == null ? q : Math.min(q, inv); };
    function add(p, size, qty = 1) {
      if (!(p?.price > 0)) return null;
      const l = { id: p.id, color: p.color || null, style: p.style || null, size, qty };
      const k = key(l);
      const hit = state.lines.find(x => key(x) === k);
      if (hit) hit.qty = cap(p, size, hit.qty + qty); else state.lines.unshift({ ...l, qty: cap(p, size, qty) });
      state.sel = k; save(); return k;
    }
    function setQty(k, q) { const l = state.lines.find(x => key(x) === k); if (!l) return; l.qty = Math.max(1, cap(Catalog.byId[l.id], l.size, q)); save(); }
    function remove(k) {
      const i = state.lines.findIndex(x => key(x) === k); if (i < 0) return;
      state.lines.splice(i, 1);
      if (state.sel === k) { const n = state.lines[Math.min(i, state.lines.length - 1)]; state.sel = n ? key(n) : null; }
      save();
    }
    /* 試着で選んだサイズを明細に反映。同じ明細があれば統合し、在庫を再確認 */
    function applySize(k, size) {
      const l = state.lines.find(x => key(x) === k); if (!l || l.size === size) return k;
      const p = Catalog.byId[l.id];
      const nk = key({ ...l, size });
      const hit = state.lines.find(x => key(x) === nk);
      if (hit) { hit.qty = cap(p, size, hit.qty + l.qty); state.lines.splice(state.lines.indexOf(l), 1); }
      else { l.size = size; l.qty = cap(p, size, l.qty); }
      state.sel = nk; save(); return nk;
    }
    function select(k) { state.sel = k; save(); }
    function clear() { state = { lines: [], sel: null }; save(); }
    const count = () => state.lines.reduce((s, l) => s + l.qty, 0);
    const subtotal = () => state.lines.reduce((s, l) => s + Catalog.byId[l.id].price * l.qty, 0);
    return { load, add, setQty, remove, applySize, select, clear, key, count, subtotal, get lines() { return state.lines; }, get sel() { return state.sel; } };
  })();

  /* ================= 配送先 ================= */
  const Market = (() => {
    let code = null;
    function init(lang) {
      const s = store.get('grjd.market');
      const list = Catalog.shop.markets;
      if (s && list.some(m => m.code === s)) { code = s; return; }
      const region = ((navigator.language || '').split('-')[1] || '').toUpperCase();
      code = list.some(m => m.code === region) ? region : (lang === 'ja' ? 'JP' : 'US');
    }
    return {
      init,
      get code() { return code; },
      set(c) { code = c; store.set('grjd.market', c); },
      get current() { return Catalog.shop.markets.find(m => m.code === code) || Catalog.shop.markets[0]; },
    };
  })();

  /* ================= クーポン =================
   * テスト版：config/shop.json の commerce.testCoupons で検証する（期限・最低金額・配送先）。
   * 本番（provider: shopify）：コードは Shopify の Cart に渡し、適用可否・割引額は Shopify の返答を正とする。
   * 割引は商品代金だけに掛ける（送料には掛けない）。寄付の対象額は割引後の商品代金。 */
  const Coupon = (() => {
    const K = 'grjd.coupon.v1';
    const norm = (c) => String(c || '').trim().toUpperCase().replace(/\s+/g, '');
    const list = () => (Catalog.shop.commerce.testCoupons || []).filter(x => x && x.code);
    function evaluate(code, subtotal, marketCode, at) {
      const c = norm(code);
      if (!c) return { error: 'empty' };
      const def = list().find(x => norm(x.code) === c);
      if (!def) return { error: 'not_found', code: c };
      const t = at ?? Date.now();
      if (def.startsAt && t < Date.parse(def.startsAt)) return { error: 'not_started', code: c, def };
      if (def.endsAt && t > Date.parse(def.endsAt)) return { error: 'expired', code: c, def };
      if (def.markets && !def.markets.includes(marketCode)) return { error: 'market', code: c, def };
      if (!subtotal) return { error: 'empty_cart', code: c, def };
      if (def.minSubtotalJPY && subtotal < def.minSubtotalJPY) return { error: 'min_subtotal', code: c, def, short: def.minSubtotalJPY - subtotal };
      const amount = def.type === 'percent' ? Math.floor(subtotal * def.value / 100) : Math.min(subtotal, def.value);
      return { ok: true, code: c, def, amount };
    }
    return {
      norm, evaluate,
      get code() { const s = store.get(K); return s && s.code ? s.code : null; },
      set(code) { store.set(K, { code: norm(code) }); },
      clear() { try { localStorage.removeItem(K); } catch (e) {} },
      /* いまのカートに対する結果（コード未入力なら null） */
      current(subtotal, marketCode) { const c = this.code; return c ? evaluate(c, subtotal, marketCode) : null; },
    };
  })();

  const METHODS = {
    visa: { ja: 'Visa', en: 'Visa' },
    mastercard: { ja: 'Mastercard', en: 'Mastercard' },
    paypay: { ja: 'PayPay', en: 'PayPay' },
    paypal: { ja: 'PayPal', en: 'PayPal' },
    konbini: { ja: 'コンビニ払い', en: 'Konbini (convenience store)' },
  };
  /* テストカード（入力欄は設けず、一覧から選ぶだけ。カード番号は扱わない） */
  const TEST_CARDS = [
    { id: 'visa-jp', brand: 'visa', last4: '4242', issuer: 'JP', result: 'approve' },
    { id: 'visa-gb', brand: 'visa', last4: '0000', issuer: 'GB', result: 'approve' },
    { id: 'mc-us', brand: 'mastercard', last4: '4444', issuer: 'US', result: 'approve' },
    { id: 'visa-decline', brand: 'visa', last4: '0002', issuer: 'JP', result: 'decline' },
  ];

  /* ================= チェックアウトへの受け渡し ================= */
  function buildPayload() {
    const m = Market.current;
    return {
      sessionId: 'cs_' + rand(10),
      createdAt: Date.now(),
      market: m.code,
      currency: m.checkoutCurrency,                 // null＝未設定
      lines: Cart.lines.map(l => {
        const p = Catalog.byId[l.id];
        return { merchandiseId: Catalog.variantId(p, l.size), productId: l.id, color: l.color, style: l.style, size: l.size, quantity: l.qty, unitPriceJPY: p.price };
      }),
      subtotalJPY: Cart.subtotal(),
      ...(() => {
        // 本番（Shopify 接続）：コードはそのまま渡し、割引額と条件は Shopify が判定する
        if (Catalog.shop.commerce.provider !== 'test') return { discountCodes: Coupon.code ? [Coupon.code] : [], discountJPY: null };
        const r = Coupon.current(Cart.subtotal(), m.code);
        return r && r.ok ? { discountCodes: [r.code], discountJPY: r.amount } : { discountCodes: [], discountJPY: 0 };
      })(),
    };
  }
  async function startCheckout() {
    const cfg = Catalog.shop.commerce;
    const payload = buildPayload();
    if (cfg.provider === 'stripe') {
      if (!cfg.stripe?.checkoutApiUrl || payload.market !== 'JP') return { error: 'checkout_unavailable' };
      const endpoint = new URL('/api/checkout', cfg.stripe.checkoutApiUrl);
      if (endpoint.protocol !== 'https:' && endpoint.hostname !== 'localhost') return { error: 'checkout_unavailable' };
      const response = await fetch(endpoint.href, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ market: payload.market,
          lines: payload.lines.map(l => ({ productId: l.productId, size: l.size, quantity: l.quantity })),
          couponCode: Coupon.code }),
      });
      const result = await response.json();
      if (!response.ok) return { error: result.error === 'coupon_rejected' ? 'coupon_rejected' : 'checkout_unavailable' };
      const checkoutUrl = new URL(result.url);
      if (checkoutUrl.protocol !== 'https:' || !/^([a-z0-9-]+\.)*checkout\.stripe\.com$/.test(checkoutUrl.hostname)) return { error: 'checkout_unavailable' };
      location.assign(checkoutUrl.href); return { redirected: true };
    }
    if (cfg.provider === 'shopify' && cfg.shopify.storeDomain && cfg.shopify.storefrontAccessToken) {
      // 本番候補：Storefront API で Cart を作り、checkoutUrl（ホスト型）へ。カード情報は Shopify 側が受ける
      const q = `mutation cartCreate($input: CartInput!) { cartCreate(input: $input) { cart { id checkoutUrl discountCodes { code applicable } cost { subtotalAmount { amount currencyCode } totalAmount { amount currencyCode } } } userErrors { field message } warnings { code message } } }`;
      // サイズ＝バリアントID、数量、クーポンコードをそのまま Shopify の Cart へ。割引額・条件は Shopify 側で再計算される
      const input = { lines: payload.lines.map(l => ({ merchandiseId: l.merchandiseId, quantity: l.quantity })), buyerIdentity: { countryCode: payload.market }, discountCodes: payload.discountCodes };
      const r = await fetch(`https://${cfg.shopify.storeDomain}/api/${cfg.shopify.apiVersion}/graphql.json`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Storefront-Access-Token': cfg.shopify.storefrontAccessToken },
        body: JSON.stringify({ query: q, variables: { input } }),
      }).then(r => r.json());
      const cart = r && r.data && r.data.cartCreate && r.data.cartCreate.cart;
      if (!cart || !cart.checkoutUrl) return { error: 'cart_failed' };
      const rejected = (cart.discountCodes || []).filter(d => !d.applicable).map(d => d.code);
      if (rejected.length) return { error: 'coupon_rejected', codes: rejected };   // Shopify が使えないと判断したコードは決済へ進めない
      location.href = cart.checkoutUrl; return { redirected: true };
    }
    if (cfg.provider !== 'test') return { error: 'checkout_unavailable' };
    // テスト：隔離したテスト用チェックアウト画面へ全明細を渡す
    try { sessionStorage.setItem('grjd.checkout', JSON.stringify(payload)); } catch (e) {}
    return { payload };
  }
  function readCheckout() { try { return JSON.parse(sessionStorage.getItem('grjd.checkout')); } catch (e) { return null; } }

  /* ================= テスト用 注文サーバー（模擬） ================= */
  function rand(n) { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(b => b.toString(36).padStart(2, '0')).join('').slice(0, n * 2); }
  function b64url(bytes) { let s = ''; bytes.forEach(b => s += String.fromCharCode(b)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  async function sha256(s) {
    if (crypto.subtle) { const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)); return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join(''); }
    let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return 'x' + (h >>> 0).toString(16);
  }
  /* 割引後の商品代金（送料を含まない）。返金・寄付の基準 */
  const netMerch = (o) => o.subtotal - (o.discount || 0);
  const Server = (() => {
    const K = 'grjd.testserver.v1';
    const empty = () => ({ orders: {}, events: {}, tokens: {}, votes: {}, inbox: [], reports: {}, carry: 0, log: [] });
    const db = () => store.get(K) || empty();
    const put = (d) => store.set(K, d);
    let clock = null;                         // テストで時刻を進めるため
    const now = () => clock ?? Date.now();
    const log = (d, msg) => { d.log.unshift({ at: now(), msg }); d.log = d.log.slice(0, 200); };

    function createOrder(payload, method, opts = {}) {
      const d = db();
      // 同じチェックアウトセッションは一度だけ注文化（二重注文防止）
      const existing = Object.values(d.orders).find(o => o.sessionId === payload.sessionId && o.status !== 'failed');
      if (existing) return { order: existing, duplicate: true };
      const m = Catalog.shop.markets.find(x => x.code === payload.market);
      if (!m || !m.methods.includes(method === 'card' ? (opts.card && opts.card.brand) : method)) return { error: 'method_not_available' };
      if (method === 'card' && opts.card && opts.card.result === 'decline') {
        log(d, `決済拒否 ${payload.sessionId}`); put(d); return { error: 'declined' };
      }
      const id = 'T' + String(Object.keys(d.orders).length + 1001);
      const shipping = m.testShipping;          // テスト用の仮送料（本番は配送先で確定）
      const order = {
        id, source: 'test', collectionBuyer: opts.collectionBuyer || null, sessionId: payload.sessionId, createdAt: now(), market: payload.market,
        currency: payload.currency || 'JPY', lines: payload.lines, subtotal: payload.subtotalJPY,
        discountCodes: payload.discountCodes || [], discount: payload.discountJPY || 0,
        shipping, total: payload.subtotalJPY - (payload.discountJPY || 0) + shipping,
        method, card: opts.card ? { brand: opts.card.brand, last4: opts.card.last4, issuer: opts.card.issuer } : null,
        email: opts.email || 'buyer@example.test', status: method === 'konbini' ? 'pending' : 'authorized',
        slip: method === 'konbini' ? String(Math.floor(1e9 + Math.random() * 9e9)) : null,
        paidAt: null, refunded: 0, tokenIssued: false,
      };
      d.orders[id] = order; log(d, `注文作成 ${id} ${method} ${order.status}`); put(d);
      return { order };
    }
    /* 決済事業者からの通知（Webhook）。イベントIDで冪等 */
    async function webhook(evt) {
      let d = db();
      if (d.events[evt.id]) { return { duplicate: true }; }
      d.events[evt.id] = { at: now(), type: evt.type, orderId: evt.orderId };
      const o = d.orders[evt.orderId];
      if (!o) { put(d); return { error: 'no_order' }; }
      let issue = false;
      if (evt.type === 'payment.paid' && (o.status === 'authorized' || o.status === 'pending')) {
        o.status = 'paid'; o.paidAt = now(); o.month = monthOf(o.paidAt); issue = !o.tokenIssued; log(d, `支払確定 ${o.id}（${o.method}）→ 対象月 ${o.month}`);
      } else if (evt.type === 'payment.expired' && o.status === 'pending') {
        o.status = 'expired'; log(d, `未入金で期限切れ ${o.id}`);
      } else if (evt.type === 'order.cancelled' && o.status !== 'paid') {
        o.status = 'cancelled'; log(d, `キャンセル ${o.id}`);
      } else if (evt.type === 'refund.full' && o.status === 'paid') {
        o.status = 'refunded'; o.refunded = netMerch(o); o.refundedAt = now();
        // 締め前の全額返金は投票権と既投票を無効化
        if (now() <= deadlineOf(o.month)) {
          Object.values(d.tokens).forEach(t => { if (t.orderId === o.id) t.revoked = true; });
          if (d.votes[o.id]) { d.votes[o.id].void = true; }
          log(d, `全額返金 ${o.id} → 投票権・票を無効化`);
        } else log(d, `全額返金 ${o.id}（締め後 → 翌月調整）`);
      } else if (evt.type === 'refund.partial' && o.status === 'paid') {
        o.refunded = Math.min(netMerch(o), o.refunded + (evt.amount || 0)); log(d, `一部返金 ${o.id} ¥${evt.amount}（1票のまま）`);
      }
      put(d);
      const token = issue ? await issueToken(o.id) : null;
      return { ok: true, token };
    }
    async function issueToken(orderId) {
      const raw = new Uint8Array(24); crypto.getRandomValues(raw);
      const token = b64url(raw);
      const hash = await sha256(token);
      const d = db(); const o = d.orders[orderId];
      if (!o || o.tokenIssued) return null;          // 1注文1回
      o.tokenIssued = true;
      d.tokens[hash] = { orderId, month: o.month, expiresAt: deadlineOf(o.month), revoked: false, usedAt: null };
      d.inbox.unshift({ at: now(), to: o.email, orderId, subjectJa: '投票のご案内', subjectEn: 'Your voting link', link: '#vote-' + token });
      log(d, `投票リンク発行 ${orderId}（保存はハッシュのみ）`);
      put(d);
      return token;
    }
    async function checkToken(token) {
      const hash = await sha256(token || '');
      const d = db(); const t = d.tokens[hash];
      if (!t) return { error: 'invalid' };
      const o = d.orders[t.orderId];
      if (t.revoked || !o || o.status === 'refunded') return { error: 'refunded' };
      if (o.status !== 'paid') return { error: 'not_paid' };
      if (now() > t.expiresAt) return { error: 'expired' };
      if (d.votes[o.id] && !d.votes[o.id].void) return { error: 'used', month: t.month };
      return { ok: true, month: t.month, orderId: o.id };
    }
    /* 購入完了画面に出す投票の状態（注文IDから。投票そのものはトークンが必要） */
    function voteState(orderId) {
      const d = db(); const o = d.orders[orderId];
      if (!o) return { state: 'invalid' };
      if (o.status === 'refunded') return { state: 'refunded' };
      if (o.status === 'expired' || o.status === 'cancelled') return { state: 'order_' + o.status };
      if (o.status !== 'paid') return { state: 'not_paid' };
      const v = d.votes[o.id];
      if (v && !v.void) return { state: 'voted', candidateId: v.candidateId, month: o.month };
      if (now() > deadlineOf(o.month)) return { state: 'expired', month: o.month };
      return { state: 'open', month: o.month };
    }
    /* 候補を選んで送信した時だけ受理。注文IDで一意（同時送信でも1票） */
    async function vote(token, candidateId) {
      const hash = await sha256(token || '');
      // ここから先は同期処理のみ＝1トランザクション
      const d = db(); const t = d.tokens[hash];
      if (!t) return { error: 'invalid' };
      const o = d.orders[t.orderId];
      if (t.revoked || !o || o.status === 'refunded') return { error: 'refunded' };
      if (o.status !== 'paid') return { error: 'not_paid' };
      if (now() > t.expiresAt) return { error: 'expired' };
      const month = Catalog.shop.donation.months[t.month] ? t.month : Object.keys(Catalog.shop.donation.months).pop();
      const cands = Catalog.shop.donation.months[month].candidates;
      if (!cands.some(c => c.id === candidateId)) return { error: 'invalid_candidate' };
      if (d.votes[o.id] && !d.votes[o.id].void) return { error: 'used' };
      d.votes[o.id] = { month: t.month, candidateId, at: now() };
      t.usedAt = now();
      log(d, `投票受理 ${o.id} → ${candidateId}`);
      put(d);
      return { ok: true };
    }
    function tally(month) {
      const d = db(); const out = {};
      (Catalog.shop.donation.months[month] || { candidates: [] }).candidates.forEach(c => out[c.id] = 0);
      Object.values(d.votes).forEach(v => { if (!v.void && v.month === month && out[v.candidateId] !== undefined) out[v.candidateId]++; });
      return out;
    }
    /* 月締め：税抜の商品売上（送料除く）×10%。端数は翌月へ。同率首位は等分、0票は全候補へ等分 */
    function closeMonth(month) {
      const d = db();
      const cfg = Catalog.shop;
      const incl = cfg.pricesIncludeTax !== false;      // 未設定は税込として仮計算
      const rate = cfg.donation.rate;
      let eligible = 0;
      Object.values(d.orders).forEach(o => {
        if (o.month !== month || (o.status !== 'paid' && o.status !== 'refunded')) return;
        const net = netMerch(o) - (o.refunded || 0);     // 割引後の商品代金 − 返金
        eligible += incl ? net / (1 + cfg.taxRateForDonationCalc) : net;
      });
      eligible = Math.round(eligible);
      const exact = eligible * rate + (d.carry || 0);
      const amount = Math.max(0, Math.floor(exact));
      const carry = exact - amount;
      const votes = tally(month);
      const cands = (cfg.donation.months[month] || { candidates: [] }).candidates.map(c => c.id);
      const max = Math.max(0, ...Object.values(votes));
      let winners = max > 0 ? cands.filter(c => votes[c] === max) : (amount > 0 ? cands.slice() : []);
      const each = winners.length ? Math.floor(amount / winners.length) : 0;
      let rest = amount - each * winners.length;
      const recipients = winners.map(c => ({ id: c, amount: each + (rest-- > 0 ? 1 : 0) }));
      const report = { month, eligible, rate, amount, carryOut: Math.round(carry * 100) / 100, votes, recipients, status: 'awaiting_transfer', closedAt: now(), taxBasis: incl ? '税込価格から税抜換算（仮）' : '税抜' };
      d.reports[month] = report; d.carry = carry; log(d, `月締め ${month} 対象 ¥${eligible} → 寄付 ¥${amount}`);
      put(d);
      return report;
    }
    return {
      createOrder, webhook, issueToken, checkToken, voteState, vote, tally, closeMonth,
      get db() { return db(); }, reset() { put(empty()); },
      setClock(t) { clock = t; }, monthOf, deadlineOf,
    };
  })();

  return { Cart, Market, Coupon, METHODS, TEST_CARDS, buildPayload, startCheckout, readCheckout, Server, monthOf, netMerch };
})();
