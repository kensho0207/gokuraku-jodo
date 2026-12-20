/* 商品・着画・設定の読み込みと、ラック下／詳細／カートで共通の「素材解決」 */
'use strict';
window.Catalog = (() => {
  const BASE = 'catalog/';
  let products = [], byId = {}, media = {}, geo = {}, shop = null;
  async function load() {
    const get = (u) => fetch(u, { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error(u + ' ' + r.status); return r.json(); });
    const [P, Med, L, S, G] = await Promise.all([
      get(BASE + 'products.json'), get(BASE + 'media.json'), get(BASE + 'launch-inputs.template.json'),
      get('config/shop.json'), get(BASE + 'geo.json').catch(() => ({})),
    ]);
    shop = S; geo = G;
    const inputs = {}; (L.products || []).forEach(x => inputs[x.id] = x);
    products = P.map((p, i) => {
      const inp = inputs[p.id] || {};
      return {
        ...p, index: i,
        style: p.style || inp.style, color: p.color || inp.color,
        price: p.price ?? inp.displayPriceJPY,
        variants: inp.variants || [],
        front: BASE + p.front, back: BASE + p.back,
      };
    });
    // Keep each design contiguous, even when a later edit appends a new colour.
    const order = new Map(), group = p => p.design || p.id;
    products.forEach(p => { if (!order.has(group(p))) order.set(group(p), order.size); });
    const styleRank = { hoodie: 0, sweat: 1, tee: 2, long: 3 };
    products.sort((a,b) => (a.waNo ?? Infinity) - (b.waNo ?? Infinity) ||
      order.get(group(a)) - order.get(group(b)) ||
      (styleRank[a.style] ?? 4) - (styleRank[b.style] ?? 4) ||
      (a.color === 'black' ? 0 : 1) - (b.color === 'black' ? 0 : 1));
    byId = {}; media = {};
    products.forEach((p,i) => { p.index = i; byId[p.id] = p; });
    (Med.products || []).forEach(m => media[m.productId] = m.items || []);
    return { products, byId, shop, geo };
  }
  const displaySrc = (src) => BASE + 'display/' + src.split('/').pop().replace(/\.(jpe?g|png|webp)$/i, '.webp');
  /* 実写 → 同一商品IDの着用CG の順。他の色・型の素材は使わない */
  function resolve(id) {
    const items = (media[id] || []).filter(Boolean);
    const photos = items.filter(i => i.kind === 'photo'), cgs = items.filter(i => i.kind === 'cg');
    return [...photos, ...cgs].map(i => ({
      kind: i.kind, view: i.view,
      src: displaySrc(i.src), full: BASE + i.src,
      labelJa: i.labelJa || (i.kind === 'photo' ? '着用写真' : '着用イメージ（CG）'),
      labelEn: i.labelEn || (i.kind === 'photo' ? 'On-model photo' : 'Styling preview · CG'),
    }));
  }
  function sizesOf(p) {
    const v = (p.variants || []).filter(x => x.sizeLabel);
    if (v.length) return v.map(x => x.sizeLabel);
    return shop.sizes[p.style] || ['S', 'M', 'L', 'XL'];
  }
  /* 実寸：variants に入っていればそれを、なければデモ寸法（demo:true） */
  function measurements(p, size) {
    const v = (p.variants || []).find(x => x.sizeLabel === size);
    if (v && v.lengthCm && v.flatChestWidthCm && v.shoulderWidthCm && v.sleeveLengthCm) {
      return { length: v.lengthCm, chest: v.flatChestWidthCm, shoulder: v.shoulderWidthCm, sleeve: v.sleeveLengthCm, demo: false };
    }
    const d = shop.demoMeasurements[p.style] && shop.demoMeasurements[p.style][size];
    return d ? { ...d, demo: true } : null;
  }
  function variantId(p, size) {
    const v = (p.variants || []).find(x => x.sizeLabel === size);
    return (v && v.commerceVariantId) || `test-variant:${p.id}:${size}`;
  }
  function inventory(p, size) {
    const v = (p.variants || []).find(x => x.sizeLabel === size);
    return v && Number.isInteger(v.inventory) ? v.inventory : null;   // null＝未登録（テストでは上限なし）
  }
  return {
    load, resolve, sizesOf, measurements, variantId, inventory, BASE,
    get products() { return products; }, get byId() { return byId; }, get shop() { return shop; }, get geo() { return geo; },
    tex(id, face) { return BASE + 'tex/' + id + '-' + face + '.webp'; },
  };
})();
