import http from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Stripe from 'stripe';
import Database from 'better-sqlite3';

// Run on a private server with a persistent disk. Never put Stripe secrets in GitHub Pages.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const env = process.env;
for (const key of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'SITE_URL', 'DATABASE_PATH', 'SELLABLE_PRODUCT_IDS']) {
  if (!env[key]) throw new Error('Missing server setting: ' + key);
}
if (env.STRIPE_SECRET_KEY.startsWith('sk_live_') && env.ALLOW_LIVE_CHECKOUT !== 'yes') {
  throw new Error('Live checkout requires an explicit deployment gate');
}
const site = new URL(env.SITE_URL);
if (!['https:', 'http:'].includes(site.protocol)) throw new Error('Invalid SITE_URL');
if (site.protocol !== 'https:' && site.hostname !== 'localhost') throw new Error('HTTPS required');
const stripe = new Stripe(env.STRIPE_SECRET_KEY);
const products = new Map(JSON.parse(readFileSync(resolve(root, 'catalog/products.json'), 'utf8')).map(p => [p.id, p]));
const sellableIds = new Set(env.SELLABLE_PRODUCT_IDS.split(',').map(id => id.trim()).filter(Boolean));
if (!sellableIds.size || [...sellableIds].some(id => !products.has(id))) throw new Error('Invalid sellable product list');
const shop = JSON.parse(readFileSync(resolve(root, 'config/shop.json'), 'utf8'));
if (shop.pricesIncludeTax !== true || shop.markets.find(m => m.code === 'JP')?.shipping !== 0) {
  throw new Error('JP price and shipping settings must be confirmed');
}
mkdirSync(dirname(resolve(env.DATABASE_PATH)), { recursive: true });
const db = new Database(resolve(env.DATABASE_PATH));
db.pragma('journal_mode = WAL');
db.exec('CREATE TABLE IF NOT EXISTS orders (session_id TEXT PRIMARY KEY, status TEXT NOT NULL, items TEXT NOT NULL, payment_intent TEXT, created_at TEXT NOT NULL); CREATE TABLE IF NOT EXISTS stripe_events (id TEXT PRIMARY KEY, received_at TEXT NOT NULL)');
const insertOrder = db.prepare('INSERT INTO orders (session_id,status,items,created_at) VALUES (?,?,?,?)');
const getOrder = db.prepare('SELECT status FROM orders WHERE session_id = ?');
const seenEvent = db.prepare('INSERT OR IGNORE INTO stripe_events (id,received_at) VALUES (?,?)');
const updateOrder = db.prepare("UPDATE orders SET status = ?, payment_intent = COALESCE(?,payment_intent) WHERE session_id = ? AND status NOT IN ('paid','partially_refunded','refunded')");
const markPaid = db.prepare("UPDATE orders SET status = 'paid', payment_intent = COALESCE(?,payment_intent) WHERE session_id = ? AND status NOT IN ('partially_refunded','refunded')");
const refundOrder = db.prepare("UPDATE orders SET status = ? WHERE payment_intent = ? AND status IN ('paid','partially_refunded','refunded')");
const checkoutBase = site.href.replace(/\/$/, '');

function send(res, status, value, origin = '') {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    ...(origin === site.origin ? { 'Access-Control-Allow-Origin': site.origin, Vary: 'Origin' } : {}) });
  res.end(JSON.stringify(value));
}
async function body(req, max = 32768) {
  const chunks = []; let bytes = 0;
  for await (const chunk of req) { bytes += chunk.length; if (bytes > max) throw new Error('too_large'); chunks.push(chunk); }
  return Buffer.concat(chunks);
}
function validate(input) {
  if (input?.market !== 'JP' || !Array.isArray(input.lines) || !input.lines.length || input.lines.length > 20) throw new Error('invalid_cart');
  const lines = []; let total = 0;
  for (const item of input.lines) {
    const p = products.get(item.productId);
    if (!p || !sellableIds.has(p.id) || !shop.sizes[p.style]?.includes(item.size) || !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 5 || !Number.isInteger(p.price) || p.price <= 0) throw new Error('invalid_item');
    total += p.price * item.quantity;
    lines.push({ productId: p.id, size: item.size, quantity: item.quantity, name: p.name + ' / ' + p.style + ' / ' + p.color + ' / ' + item.size, price: p.price });
  }
  if (total > 500000) throw new Error('cart_limit');
  return lines;
}
async function checkout(req, res, origin) {
  if (origin !== site.origin) return send(res, 403, { error: 'origin' });
  let input, lines;
  try { input = JSON.parse((await body(req)).toString('utf8')); lines = validate(input); }
  catch { return send(res, 400, { error: 'invalid_cart' }, origin); }
  try {
    let discounts;
    if (input.couponCode) {
      if (typeof input.couponCode !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(input.couponCode)) return send(res, 400, { error: 'coupon_rejected' }, origin);
      const list = await stripe.promotionCodes.list({ code: input.couponCode, active: true, limit: 1 });
      if (!list.data.length) return send(res, 400, { error: 'coupon_rejected' }, origin);
      discounts = [{ promotion_code: list.data[0].id }];
    }
    const session = await stripe.checkout.sessions.create({
      mode: 'payment', customer_creation: 'always',
      line_items: lines.map(l => ({ price_data: { currency: 'jpy', unit_amount: l.price, product_data: { name: l.name } }, quantity: l.quantity })),
      ...(discounts ? { discounts } : { allow_promotion_codes: true }),
      shipping_address_collection: { allowed_countries: ['JP'] },
      shipping_options: [{ shipping_rate_data: { type: 'fixed_amount', fixed_amount: { amount: 0, currency: 'jpy' }, display_name: '日本郵便・送料無料' } }],
      success_url: checkoutBase + '/stripe-return.html?session_id={CHECKOUT_SESSION_ID}',
      cancel_url: checkoutBase + '/#bag',
    });
    insertOrder.run(session.id, 'pending', JSON.stringify(lines), new Date().toISOString());
    return send(res, 200, { url: session.url }, origin);
  } catch (err) { console.error('Checkout error:', err.type || err.message); return send(res, 502, { error: 'checkout_unavailable' }, origin); }
}
async function webhook(req, res) {
  let event;
  try { const raw = await body(req, 1048576); event = stripe.webhooks.constructEvent(raw, req.headers['stripe-signature'], env.STRIPE_WEBHOOK_SECRET); }
  catch { return send(res, 400, { error: 'invalid_signature' }); }
  try {
    db.transaction(() => {
      if (!seenEvent.run(event.id, new Date().toISOString()).changes) return;
      const s = event.data.object;
      if (event.type === 'checkout.session.completed') {
        const result = s.payment_status === 'paid'
          ? markPaid.run(s.payment_intent || null, s.id)
          : updateOrder.run('awaiting_payment', s.payment_intent || null, s.id);
        if (!result.changes && !getOrder.get(s.id)) throw new Error('Unknown checkout session');
      }
      if (event.type === 'checkout.session.async_payment_succeeded') {
        const result = markPaid.run(s.payment_intent || null, s.id);
        if (!result.changes && !getOrder.get(s.id)) throw new Error('Unknown checkout session');
      }
      if (event.type === 'checkout.session.async_payment_failed' || event.type === 'checkout.session.expired') updateOrder.run('failed', s.payment_intent || null, s.id);
      if (event.type === 'charge.refunded') refundOrder.run(s.amount_refunded >= s.amount ? 'refunded' : 'partially_refunded', s.payment_intent);
    })();
  } catch (err) { console.error('Webhook storage error:', err); return send(res, 500, { error: 'storage' }); }
  send(res, 200, { received: true });
}

http.createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const origin = req.headers.origin || '';
  if (path === '/api/stripe-webhook' && req.method === 'POST') return webhook(req, res);
  if (path === '/health' && req.method === 'GET') return send(res, 200, { ok: true });
  if (origin && origin !== site.origin) return send(res, 403, { error: 'origin' });
  if (path === '/api/checkout' && req.method === 'OPTIONS') {
    res.writeHead(204, { 'Access-Control-Allow-Origin': site.origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' }); return res.end();
  }
  if (path === '/api/checkout' && req.method === 'POST') return checkout(req, res, origin);
  if (path === '/api/order-status' && req.method === 'GET') {
    const id = new URL(req.url, 'http://localhost').searchParams.get('session_id');
    const order = id && /^cs_(test|live)_[A-Za-z0-9]+$/.test(id) ? getOrder.get(id) : null;
    return send(res, order ? 200 : 404, order ? { status: order.status } : { error: 'not_found' }, origin);
  }
  send(res, 404, { error: 'not_found' });
}).listen(Number(env.PORT || 3000), () => console.log('Checkout server listening'));
