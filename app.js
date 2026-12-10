/* 極楽浄土 GOKURAKU JODO — Rack store preview v4
 * 商品データ: products.json（価格・在庫・送料・購入URL・着用写真 wearPhotos はここで差し替え）
 *   wearPhotos: [{ "src": "assets/wear/xxx.jpg", "alt": "…" }]  … 1枚目をラック下とカートに使う
 *   stock: 数値なら数量の上限 / null は未登録
 *   shipping: 表示する送料の文言 / null は未登録
 */
'use strict';

const SHOP = {
  sizes: ['S', 'M', 'L', 'XL'],   // 未提供のため試作値（商品に sizes があればそちらを優先）
  checkoutUrl: null,              // 決済未接続
};

/* ---- レイアウト調整値 ---- */
const LAYOUT = {
  pc:     { size: (W, H) => Math.min(H * 0.50, W * 0.34), pitch: 0.15, railY: 0.085 },
  mobile: { size: (W, H) => Math.min(W * 0.74, H * 0.40), pitch: 0.16,  railY: 0.06 },
  side: 78,          // 横向き時の角度（度）
  persp: 4.2,        // 遠近（服の一辺に対する倍率）
  open: 0.37,        // 選んだ服の両隣が横にずれる量（服の一辺に対する比）
  railRatio: 0.012,
  wireRatio: -0.0055,
  friction: 0.94,    // 慣性の減衰（16ms あたり）
};

const LABEL = {
  color: { white: '白', black: '黒' },
  style: { tee: '半袖Tシャツ', hoodie: 'パーカー' },
  face: { front: '表', back: '裏' },
};
const yen = (n) => '¥' + Number(n).toLocaleString('ja-JP');
const $ = (id) => document.getElementById(id);
const mod = (a, n) => ((a % n) + n) % n;
const store = {
  get(k, s) { try { return JSON.parse((s ? sessionStorage : localStorage).getItem(k)); } catch (e) { return null; } },
  set(k, v, s) { try { (s ? sessionStorage : localStorage).setItem(k, JSON.stringify(v)); } catch (e) { /* 保存不可でも動作は続ける */ } },
};
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

const home = $('home'), rackEl = $('rack'), pool = $('pool');
const detail = $('detail'), dStage = $('dStage'), dFigure = $('dFigure'), dImgA = $('dImgA'), dImgB = $('dImgB');
const bag = $('bag'), flyLayer = $('flyLayer');

let products = [], byId = {}, N = 0;
let geo = null;
const rack = { pos: 0, v: 0, sel: null, open: false, raf: 0, els: [], animTo: null };
const view = { name: 'rack', id: null, face: null, size: null, pushed: false, busy: false };
let frontImg = dImgA;
let cart = { lines: [], sel: null };

/* ================= 起動 ================= */
fetch('products.json').then(r => r.json()).then(list => {
  products = list; N = list.length;
  products.forEach((p, i) => { byId[p.id] = p; p.index = i; });
  cart = sanitizeCart(store.get('grjd.bag.v1')) || cart;
  const saved = store.get('grjd.rack.v1', true);
  layoutRack();
  if (saved && Number.isFinite(saved.pos)) {
    rack.pos = saved.pos;
    if (Number.isInteger(saved.sel) && byId[productAt(saved.sel).id]) { rack.sel = saved.sel; rack.open = !!saved.open; }
  }
  buildSrList();
  bindRack();
  render();
  syncPick();
  updateBagCount();
  route(false);
  addEventListener('popstate', () => route(true));
  addEventListener('resize', onResize);
  products.forEach(p => [p.front, p.back].forEach(src => { const i = new Image(); i.src = src; }));
});

function productAt(k) { return products[mod(k, N)]; }
function faceOf(p) { return p.rackView; }          // 柄が見える面（宵歩き・武者・花魁は背中）
function hookOf(p, face) { return p[(face || faceOf(p)) + 'Hook']; }
function specText(p) { return [LABEL.color[p.color], LABEL.style[p.style]].filter(Boolean).join(' / '); }
function wearOf(p) { return (p.wearPhotos && p.wearPhotos[0]) || null; }

/* ================= ラック：寸法 ================= */
function layoutRack() {
  const W = innerWidth, H = innerHeight, mobile = W <= 760;
  const L = mobile ? LAYOUT.mobile : LAYOUT.pc;
  const S = Math.round(L.size(W, H));
  const headerH = mobile ? 54 : 64;
  const railY = Math.round(headerH + H * L.railY);
  const railH = Math.max(4, Math.round(S * LAYOUT.railRatio));
  geo = {
    W, H, mobile, S, railY, railH,
    pitch: S * L.pitch,
    open: S * LAYOUT.open,
    persp: S * LAYOUT.persp,
    rackH: Math.round(railY + S * 1.07),
  };
  const st = document.documentElement.style;
  st.setProperty('--S', S + 'px');
  st.setProperty('--railY', railY + 'px');
  st.setProperty('--railH', railH + 'px');
  st.setProperty('--rackH', geo.rackH + 'px');
  // 要素プール：画面幅＋左右の余裕ぶん（1 要素 = 1 スロット。同じ商品が画面に2回出ても同じ商品として扱う）
  const need = Math.ceil((W + 2 * S + 2 * geo.open) / geo.pitch) + 4;
  while (rack.els.length < need) {
    const el = document.createElement('div'); el.className = 'g';
    const inner = document.createElement('div'); inner.className = 'g-in';
    const img = document.createElement('img'); img.alt = ''; img.draggable = false; img.decoding = 'async';
    inner.append(img); el.append(inner); pool.append(el);
    el._k = null; el._st = '';
    rack.els.push(el);
  }
  rack.els.forEach(el => { el._k = null; el._st = ''; });
}

/* スロット k のフックの画面X（選択中は両隣が開く） */
function slotX(k) { return geo.W / 2 + k * geo.pitch - rack.pos; }
function slotOffset(k) {
  if (!rack.open || rack.sel === null || k === rack.sel) return 0;
  return k < rack.sel ? -geo.open : geo.open;
}

/* ================= ラック：描画 ================= */
function render() {
  const { W, S, pitch, railY, railH } = geo;
  const P = rack.els.length;
  const k0 = Math.floor((rack.pos - W / 2 - S - geo.open) / pitch);
  const k1 = k0 + P - 1;
  const used = new Set();
  for (let k = k0; k <= k1; k++) {
    const el = rack.els[mod(k, P)];
    used.add(el);
    const p = productAt(k);
    const face = faceOf(p);
    const hook = hookOf(p, face);
    if (el._k !== k) {                       // 画面外で別スロットへ付け替え（遷移なし）
      el._k = k;
      el.classList.add('no-tr');
      const img = el.firstChild.firstChild;
      const src = p[face];
      if (img.getAttribute('src') !== src) img.src = src;
      el.style.display = '';
      el._st = '';
      el._needsTr = true;
    }
    const x = slotX(k) - hook[0] * S;
    const y = railY - railH / 2 - (hook[1] + LAYOUT.wireRatio) * S;
    el.style.transform = `translate3d(${x}px, ${y}px, 0)`;
    const isSel = rack.open && k === rack.sel;
    el.style.zIndex = isSel ? 5000 : 1000 + (k - k0);
    const angle = isSel ? 0 : LAYOUT.side;
    const off = slotOffset(k);
    const st = angle + '|' + off;
    if (el._st !== st) {
      el._st = st;
      const inner = el.firstChild;
      inner.style.transformOrigin = `${hook[0] * S}px ${hook[1] * S}px`;   // フックが回転の中心
      inner.style.transform = `translateX(${off}px) perspective(${geo.persp}px) rotateY(${angle}deg)`;
    }
    if (el._needsTr) { el._needsTr = false; void el.offsetWidth; el.classList.remove('no-tr'); }
  }
  rack.els.forEach(el => { if (!used.has(el)) { el.style.display = 'none'; el._k = null; } });
}

function saveRack() {
  store.set('grjd.rack.v1', { pos: Math.round(rack.pos * 10) / 10, sel: rack.sel, open: rack.open }, true);
}

/* ================= ラック：操作 ================= */
function bindRack() {
  let g = null;   // ジェスチャ
  rackEl.addEventListener('pointerdown', (e) => {
    if (view.name !== 'rack' || (e.pointerType === 'mouse' && e.button !== 0)) return;
    stopInertia();
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), pos: rack.pos, axis: null, samples: [[performance.now(), e.clientX]] };
  });
  rackEl.addEventListener('pointermove', (e) => {
    if (!g || e.pointerId !== g.id) return;
    const dx = e.clientX - g.x, dy = e.clientY - g.y;
    if (!g.axis && (Math.abs(dx) > 7 || Math.abs(dy) > 7)) {
      g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (g.axis === 'x') {
        try { rackEl.setPointerCapture(e.pointerId); } catch (_) {}
        rackEl.classList.add('dragging');
        closeSelection();                       // スワイプ中は全着横向き
      }
    }
    if (g.axis === 'x') {
      e.preventDefault();
      rack.pos = g.pos - (e.clientX - g.x);
      const now = performance.now();
      g.samples.push([now, e.clientX]);
      if (g.samples.length > 6) g.samples.shift();
      render();
    }
  });
  const end = (e, cancelled) => {
    if (!g || e.pointerId !== g.id) return;
    const gg = g; g = null;
    rackEl.classList.remove('dragging');
    if (gg.axis === 'x') {
      const s = gg.samples, a = s[0], b = s[s.length - 1];
      const dt = Math.max(1, b[0] - a[0]);
      const v = performance.now() - b[0] > 80 ? 0 : -(b[1] - a[1]) / dt;   // px/ms
      startInertia(v);
      saveRack();
    } else if (!gg.axis && !cancelled && performance.now() - gg.t < 600) {
      tap(e.clientX, e.clientY);
    }
  };
  rackEl.addEventListener('pointerup', (e) => end(e, false));
  rackEl.addEventListener('pointercancel', (e) => end(e, true));

  // トラックパッドの横スクロール／Shift+ホイール（縦ホイールはページを送る）
  rackEl.addEventListener('wheel', (e) => {
    if (view.name !== 'rack') return;
    const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (e.shiftKey ? e.deltaY : 0);
    if (!dx) return;
    e.preventDefault();
    stopInertia();
    closeSelection();
    rack.pos += dx;
    render();
    clearTimeout(rack._wt); rack._wt = setTimeout(saveRack, 200);
  }, { passive: false });

  // キーボード：← → で隣の服を選ぶ、Enter で詳細
  rackEl.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const base = rack.sel === null ? Math.round(rack.pos / geo.pitch) : rack.sel;
      select(base + (e.key === 'ArrowRight' ? 1 : -1), true);
    } else if (e.key === 'Enter' && rack.sel !== null && rack.open) {
      e.preventDefault(); openFromRack();
    }
  });

  $('pickGo').addEventListener('click', openFromRack);
  $('bagBtn').addEventListener('click', () => openBag({ push: true }));
  $('logo').addEventListener('click', (e) => { e.preventDefault(); if (view.name !== 'rack') goRack(); else scrollTo({ top: 0, behavior: 'smooth' }); });
}

function tap(cx, cy) {
  const r = rackEl.getBoundingClientRect();
  const y = cy - r.top;
  if (y < geo.railY - geo.S * 0.06 || y > geo.railY + geo.S * 0.98) return;
  // 選択中の服の正面範囲をタップ → 詳細へ
  if (rack.open && rack.sel !== null) {
    const sx = slotX(rack.sel);
    if (Math.abs(cx - sx) < geo.S * 0.36) { openFromRack(); return; }
  }
  // いちばん近いフック
  const approx = Math.round((cx - geo.W / 2 + rack.pos) / geo.pitch);
  let best = null, bd = Infinity;
  for (let k = approx - 4; k <= approx + 4; k++) {
    const d = Math.abs(slotX(k) + slotOffset(k) - cx);
    if (d < bd) { bd = d; best = k; }
  }
  if (best !== null && bd < geo.pitch * 1.2) select(best, false);
}

function select(k, keyboard) {
  rack.sel = k; rack.open = true;
  // 正面を向いた服が画面端で切れるなら、その分だけ送る（自動送りはしない）
  const x = slotX(k), half = geo.S * 0.47;
  let target = null;
  if (x < half) target = rack.pos - (half - x);
  else if (x > geo.W - half) target = rack.pos + (x - (geo.W - half));
  if (target !== null) animatePos(target, reduceMotion.matches ? 0 : 450);
  render();
  syncPick();
  saveRack();
}

function closeSelection() {
  if (!rack.open) return;
  rack.open = false;
  render();
}

function startInertia(v) {
  rack.v = v;
  let last = performance.now();
  const step = (now) => {
    const dt = Math.min(48, now - last); last = now;
    rack.pos += rack.v * dt;
    rack.v *= Math.pow(LAYOUT.friction, dt / 16);
    render();
    if (Math.abs(rack.v) > 0.01) rack.raf = requestAnimationFrame(step);
    else { rack.raf = 0; saveRack(); }
  };
  if (Math.abs(v) > 0.01 && !reduceMotion.matches) rack.raf = requestAnimationFrame(step);
}
function stopInertia() { if (rack.raf) cancelAnimationFrame(rack.raf); rack.raf = 0; rack.v = 0; }
function animatePos(to, dur) {
  stopInertia();
  if (!dur) { rack.pos = to; render(); return; }
  const from = rack.pos, t0 = performance.now();
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const step = (now) => {
    const t = Math.min(1, (now - t0) / dur);
    rack.pos = from + (to - from) * ease(t);
    render();
    if (t < 1) rack.raf = requestAnimationFrame(step); else { rack.raf = 0; saveRack(); }
  };
  rack.raf = requestAnimationFrame(step);
}

/* ================= ラック直下・着用写真 ================= */
function syncPick() {
  const has = rack.sel !== null;
  $('pickHint').hidden = has;
  $('pickBody').hidden = !has;
  $('wear').hidden = !has;
  if (!has) return;
  const p = productAt(rack.sel);
  $('pickName').textContent = p.name;
  $('pickMeta').textContent = specText(p);
  $('pickPrice').textContent = yen(p.price);
  const w = wearOf(p), fr = $('wearFrame'), img = $('wearImg');
  if (w) {
    fr.classList.remove('is-product');
    img.src = w.src; img.alt = w.alt || `${p.name} 着用写真`;
    $('wearTag').textContent = '';
    $('wearCap').textContent = `着用写真 — ${p.name}`;
  } else {
    fr.classList.add('is-product');
    img.src = p[faceOf(p)]; img.alt = `${p.name}（${LABEL.face[faceOf(p)]}）`;
    $('wearTag').textContent = '商品イメージ';
    $('wearCap').textContent = `${p.name} — 着用写真は準備中のため、商品イメージを表示しています。`;
  }
}

function buildSrList() {
  const ul = $('srList');
  products.forEach(p => {
    const li = document.createElement('li');
    const b = document.createElement('button'); b.type = 'button';
    b.textContent = `${p.name} ${yen(p.price)}`;
    b.addEventListener('click', () => { select(nearestSlotOf(p.id), true); openFromRack(); });
    li.append(b); ul.append(li);
  });
}

/* 指定商品の、いま選択中（なければ画面中央）にいちばん近いスロット */
function nearestSlotOf(id) {
  const i = byId[id].index;
  const base = rack.sel !== null ? rack.sel : Math.round(rack.pos / geo.pitch);
  const d = mod(i - base, N);
  return d <= N / 2 ? base + d : base + d - N;
}

/* ================= ルーティング（#item-xxx / #bag） ================= */
function parseHash() {
  const h = location.hash;
  if (h === '#bag') return { name: 'bag' };
  const m = h.match(/^#item-([\w-]+)$/);
  if (m && byId[m[1]]) return { name: 'detail', id: m[1] };
  return { name: 'rack' };
}
function route(animate) {
  const r = parseHash();
  if (r.name === 'detail') {
    if (view.name === 'bag') closeBag(false);
    if (view.name === 'detail') { if (r.id !== view.id) setVariant(r.id, false); return; }
    if (rack.sel === null || productAt(rack.sel).id !== r.id) { rack.sel = nearestSlotOf(r.id); rack.open = true; render(); syncPick(); }
    openDetail(r.id, animate);
  } else if (r.name === 'bag') {
    if (view.name === 'detail') closeDetail(false);
    if (view.name !== 'bag') openBag({ push: false });
  } else {
    if (view.name === 'detail') closeDetail(animate);
    else if (view.name === 'bag') closeBag(true);
  }
}
function goRack() {
  if (view.busy) return;
  if (view.pushed && history.state && history.state.grjd) history.back();
  else { history.replaceState(null, '', location.pathname + location.search); route(true); }
}
function openFromRack() {
  if (rack.sel === null || view.busy) return;
  const id = productAt(rack.sel).id;
  history.pushState({ grjd: 1 }, '', '#item-' + id);
  view.pushed = true;
  openDetail(id, true);
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && view.name !== 'rack') goRack(); });

/* ================= 詳細 ================= */
function detailGeometry() {
  const W = innerWidth, H = innerHeight, mobile = W <= 760;
  if (mobile) {
    const S = Math.round(Math.min(W * 0.94, H * 0.56));
    return { mobile, S, left: (W - S) / 2, top: 0, figH: S + 6 };
  }
  const colW = W * 0.58;
  const S = Math.round(Math.min(H * 0.86, colW * 0.92));
  return { mobile, S, left: colW * 0.53 - S / 2, top: (H - S) / 2 + H * 0.01, figH: H };
}
function layoutDetail() {
  const g = detailGeometry();
  Object.assign(dStage.style, { left: g.left + 'px', top: g.top + 'px', width: g.S + 'px', height: g.S + 'px' });
  dFigure.style.height = g.mobile ? g.figH + 'px' : '';
}

function renderInfo() {
  const p = byId[view.id];
  $('d-name').textContent = p.name;
  $('dPrice').textContent = yen(p.price);
  const faces = $('dFaces'); faces.innerHTML = '';
  ['front', 'back'].forEach(f => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'd-face'; b.dataset.face = f;
    b.setAttribute('aria-pressed', String(view.face === f));
    b.setAttribute('aria-label', LABEL.face[f]);
    const im = document.createElement('img'); im.src = p[f]; im.alt = '';
    const sp = document.createElement('span'); sp.textContent = LABEL.face[f];
    b.append(im, sp);
    b.addEventListener('click', () => setFace(f));
    faces.append(b);
  });
  const group = p.design ? products.filter(q => q.design === p.design) : [];
  fillOpts('dColor', 'dColorGroup', group, 'color', p);
  fillOpts('dStyle', 'dStyleGroup', group, 'style', p);
  const sizes = p.sizes || SHOP.sizes;
  if (!sizes.includes(view.size)) view.size = null;
  const sz = $('dSize'); sz.innerHTML = '';
  sizes.forEach(s => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'd-opt'; b.textContent = s; b.dataset.size = s;
    b.setAttribute('aria-pressed', String(view.size === s));
    b.addEventListener('click', () => {
      view.size = s; $('dErr').textContent = '';
      sz.querySelectorAll('.d-opt').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    });
    sz.append(b);
  });
  $('dSizeNote').textContent = p.sizes ? '' : '（試作）';
  $('dErr').textContent = '';
  const notes = [];
  notes.push(p.shipping ? `送料：${p.shipping}` : '送料：未登録');
  if (p.stock != null) notes.push(`在庫：${p.stock}点`);
  notes.push(p.purchaseUrl || SHOP.checkoutUrl ? '' : '決済は未接続です（カートへの追加と小計の確認まで試せます）。');
  $('dSmall').textContent = notes.filter(Boolean).join(' ／ ');
}

function fillOpts(listId, groupId, group, key, p) {
  const list = $(listId), wrap = $(groupId);
  const values = [...new Set(group.map(q => q[key]))];
  wrap.hidden = values.length < 2;
  list.innerHTML = '';
  values.forEach(v => {
    const target = group.find(q => q[key] === v && ['color', 'style'].every(k => k === key || q[k] === p[k]));
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'd-opt';
    b.textContent = LABEL[key][v] || v;
    b.setAttribute('aria-pressed', String(p[key] === v));
    b.disabled = !target;
    b.addEventListener('click', () => { if (target && target.id !== view.id) setVariant(target.id, true); });
    list.append(b);
  });
}

function showImage(src, instant) {
  const back = frontImg === dImgA ? dImgB : dImgA;
  if (instant || reduceMotion.matches) { frontImg.src = src; frontImg.classList.remove('off'); back.classList.add('off'); return; }
  back.src = src;
  const swap = () => { back.classList.remove('off'); frontImg.classList.add('off'); frontImg = back; };
  back.decode ? back.decode().then(swap, swap) : swap();
}
function setFace(f) {
  if (view.face === f) return;
  view.face = f;
  showImage(byId[view.id][f]);
  $('dFaces').querySelectorAll('.d-face').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.face === f)));
}
function setVariant(id, replace) {
  view.id = id;
  if (replace) history.replaceState(history.state, '', '#item-' + id);
  // ラック側の選択も同じ商品に（いちばん近いスロット）
  rack.sel = nearestSlotOf(id); rack.open = true;
  keepSelVisible(); render(); syncPick(); saveRack();
  showImage(byId[id][view.face]);
  renderInfo();
}
function keepSelVisible() {
  const x = slotX(rack.sel), half = geo.S * 0.47;
  if (x < half) rack.pos -= half - x;
  else if (x > geo.W - half) rack.pos += x - (geo.W - half);
}

$('dBack').addEventListener('click', goRack);
$('dAdd').addEventListener('click', () => {
  if (!view.size) { $('dErr').textContent = 'サイズを選んでください。'; $('dSize').querySelector('.d-opt')?.focus(); return; }
  const p = byId[view.id];
  const key = addToCart(p, view.size);
  // 詳細を閉じ、追加した一着の着画でカートを開く
  history.replaceState({ grjd: 1 }, '', '#bag');
  closeDetail(false);
  cart.sel = key; saveCart();
  openBag({ push: false, fromAdd: true });
});

function openDetail(id, animate) {
  const p = byId[id];
  view.name = 'detail'; view.id = id; view.face = faceOf(p); view.size = null;
  document.body.classList.add('in-detail', 'locked');
  frontImg = dImgA;
  dImgA.src = p[view.face]; dImgA.classList.remove('off'); dImgB.classList.add('off');
  renderInfo();
  const selEl = rack.open && rack.sel !== null ? rack.els.find(el => el._k === rack.sel) : null;
  const srcRect = selEl ? selEl.firstChild.firstChild.getBoundingClientRect() : null;
  const visible = srcRect && srcRect.bottom > 0 && srcRect.top < innerHeight && srcRect.width > 20;
  const doAnim = animate && !reduceMotion.matches && visible;
  if (doAnim) detail.classList.add('info-hidden', 'flying');
  detail.hidden = false; detail.scrollTop = 0;
  layoutDetail();
  if (!doAnim) {
    detail.classList.remove('info-hidden', 'flying');
    home.style.visibility = 'hidden';
    $('d-name').focus({ preventScroll: true });
    return;
  }
  view.busy = true;
  const to = dStage.getBoundingClientRect();
  const fly = makeFly(srcRect, [p[view.face]]);
  selEl.style.visibility = 'hidden';
  home.classList.add('fade');
  const dur = cssDur();
  const anim = fly.animate([
    { transform: `translate(${srcRect.left}px, ${srcRect.top}px) scale(1)` },
    { transform: `translate(${to.left}px, ${to.top}px) scale(${to.width / srcRect.width})` },
  ], { duration: dur, easing: 'cubic-bezier(.22,.61,.2,1)', fill: 'forwards' });
  setTimeout(() => staggerInfo(true), dur * 0.72);
  anim.onfinish = () => {
    detail.classList.remove('flying');
    fly.remove();
    selEl.style.visibility = '';
    home.style.visibility = 'hidden';
    home.classList.remove('fade');
    view.busy = false;
    $('d-name').focus({ preventScroll: true });
  };
}
function staggerInfo(show) {
  [...$('dInfo').children].forEach((k, i) => k.style.transitionDelay = show ? i * 26 + 'ms' : '0ms');
  detail.classList.toggle('info-hidden', !show);
}
function closeDetail(animate) {
  const id = view.id;
  home.style.visibility = '';
  document.body.classList.remove('in-detail', 'locked');
  view.name = 'rack';
  if (rack.sel === null || productAt(rack.sel).id !== id) { rack.sel = nearestSlotOf(id); }
  rack.open = true; keepSelVisible(); render(); syncPick(); saveRack();
  const selEl = rack.els.find(el => el._k === rack.sel);
  const dstRect = selEl ? selEl.firstChild.firstChild.getBoundingClientRect() : null;
  const visible = dstRect && dstRect.bottom > 0 && dstRect.top < innerHeight;
  const doAnim = animate && !reduceMotion.matches && !detail.hidden && visible;
  if (!doAnim) {
    detail.hidden = true; detail.classList.remove('info-hidden', 'flying');
    if (animate) rackEl.focus({ preventScroll: true });
    return;
  }
  view.busy = true;
  const p = byId[id];
  const from = dStage.getBoundingClientRect();
  const srcs = view.face === faceOf(p) ? [p[view.face]] : [p[view.face], p[faceOf(p)]];
  const fly = makeFly(from, srcs);
  selEl.style.visibility = 'hidden';
  staggerInfo(false);
  detail.classList.add('flying');
  home.classList.add('fade'); void home.offsetWidth; home.classList.remove('fade');
  const dur = cssDur();
  const anim = fly.animate([
    { transform: `translate(${from.left}px, ${from.top}px) scale(1)` },
    { transform: `translate(${dstRect.left}px, ${dstRect.top}px) scale(${dstRect.width / from.width})` },
  ], { duration: dur, easing: 'cubic-bezier(.22,.61,.2,1)', fill: 'forwards' });
  if (srcs.length > 1) {
    fly.children[0].animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur * 0.6, delay: dur * 0.1, fill: 'forwards' });
    fly.children[1].animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur * 0.6, delay: dur * 0.1, fill: 'forwards' });
  }
  anim.onfinish = () => {
    fly.remove();
    selEl.style.visibility = '';
    detail.hidden = true;
    detail.classList.remove('flying', 'info-hidden');
    view.busy = false;
    rackEl.focus({ preventScroll: true });
  };
}
function makeFly(rect, srcs) {
  const fly = document.createElement('div');
  fly.className = 'fly';
  fly.style.width = rect.width + 'px'; fly.style.height = rect.height + 'px';
  fly.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
  srcs.forEach((s, k) => { const im = document.createElement('img'); im.src = s; im.alt = ''; if (k) im.style.opacity = 0; fly.append(im); });
  flyLayer.append(fly);
  return fly;
}
function cssDur() { return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--dur')) || 640; }

/* ================= カート ================= */
function lineKey(l) { return [l.id, l.color || '-', l.style || '-', l.size].join('|'); }
function sanitizeCart(c) {
  if (!c || !Array.isArray(c.lines)) return null;
  const lines = c.lines.filter(l => l && byId[l.id] && typeof l.size === 'string' && Number.isInteger(l.qty) && l.qty > 0);
  const sel = lines.some(l => lineKey(l) === c.sel) ? c.sel : (lines[0] ? lineKey(lines[0]) : null);
  return { lines, sel };
}
function saveCart() { store.set('grjd.bag.v1', cart); updateBagCount(); }
function cap(p, q) { return p.stock != null ? Math.min(q, p.stock) : q; }
function addToCart(p, size) {
  const l = { id: p.id, color: p.color || null, style: p.style || null, size, qty: 1 };
  const key = lineKey(l);
  const hit = cart.lines.find(x => lineKey(x) === key);
  if (hit) hit.qty = cap(p, hit.qty + 1);
  else cart.lines.unshift(l);
  saveCart();
  return key;
}
function updateBagCount() {
  const n = cart.lines.reduce((s, l) => s + l.qty, 0);
  $('bagCount').textContent = n;
  $('bagBtn').setAttribute('aria-label', `カート（${n}点）`);
}
function subtotal() { return cart.lines.reduce((s, l) => s + byId[l.id].price * l.qty, 0); }

function openBag({ push, fromAdd }) {
  if (view.name === 'detail') closeDetail(false);
  if (push) { history.pushState({ grjd: 1 }, '', '#bag'); view.pushed = true; }
  view.name = 'bag';
  document.body.classList.add('in-bag', 'locked');
  if (!cart.sel && cart.lines[0]) cart.sel = lineKey(cart.lines[0]);
  renderBag(true);
  bag.hidden = false;
  if (!reduceMotion.matches) { bag.classList.add('enter'); void bag.offsetWidth; bag.classList.remove('enter'); }
  home.style.visibility = 'hidden';
  $('bagTitle').focus({ preventScroll: true });
}
function closeBag(focusRack) {
  bag.hidden = true;
  document.body.classList.remove('in-bag', 'locked');
  home.style.visibility = '';
  view.name = 'rack';
  if (rack.sel !== null) { rack.open = true; keepSelVisible(); render(); syncPick(); }
  if (focusRack) rackEl.focus({ preventScroll: true });
}
$('bagBack').addEventListener('click', goRack);
$('bagEmptyBack').addEventListener('click', goRack);
$('bagCheckout').addEventListener('click', (e) => { if ($('bagCheckout').getAttribute('aria-disabled') === 'true') e.preventDefault(); });

let bagFront = $('bpA');
function showBagPhoto(instant) {
  const line = cart.lines.find(l => lineKey(l) === cart.sel);
  const ph = $('bagPhoto');
  if (!line) { ph.hidden = false; $('bagTag').textContent = ''; $('bpA').classList.add('off'); $('bpB').classList.add('off'); return; }
  const p = byId[line.id], w = wearOf(p);
  const src = w ? w.src : p[faceOf(p)];
  const alt = w ? (w.alt || `${p.name} 着用写真`) : `${p.name}（商品イメージ）`;
  ph.classList.toggle('is-product', !w);
  $('bagTag').textContent = w ? '' : '商品イメージ（着用写真 未登録）';
  const back = bagFront.id === 'bpA' ? $('bpB') : $('bpA');
  if (instant || reduceMotion.matches) {
    bagFront.src = src; bagFront.alt = alt; bagFront.classList.remove('off'); back.classList.add('off'); return;
  }
  if (bagFront.getAttribute('src') === src && !bagFront.classList.contains('off')) return;
  back.src = src; back.alt = alt;
  const swap = () => { back.classList.remove('off'); bagFront.classList.add('off'); bagFront = back; };
  back.decode ? back.decode().then(swap, swap) : swap();
}

function renderBag(instantPhoto) {
  const ul = $('bagLines'); ul.innerHTML = '';
  const n = cart.lines.reduce((s, l) => s + l.qty, 0);
  $('bagTitleCount').textContent = n ? `${n}点` : '';
  const empty = cart.lines.length === 0;
  $('bagEmpty').hidden = !empty;
  $('bagFoot').hidden = empty;
  $('bagPhoto').style.visibility = empty ? 'hidden' : '';
  cart.lines.forEach(l => {
    const p = byId[l.id], key = lineKey(l);
    const li = document.createElement('li');
    li.className = 'bag-line' + (key === cart.sel ? ' is-sel' : '');
    li.tabIndex = 0;
    li.dataset.key = key;
    li.setAttribute('aria-label', `${p.name} ${l.size}、${l.qty}点。選ぶと着用写真を表示`);
    li.setAttribute('aria-current', String(key === cart.sel));
    li.innerHTML = `
      <div class="bl-thumb"><img alt=""></div>
      <div class="bl-mid">
        <p class="bl-name"></p>
        <p class="bl-spec"></p>
        <p class="bl-unit"></p>
      </div>
      <div class="bl-right">
        <span class="bl-total"></span>
        <div class="bl-qty" role="group" aria-label="数量">
          <button type="button" class="q-minus" aria-label="1つ減らす">−</button>
          <output></output>
          <button type="button" class="q-plus" aria-label="1つ増やす">＋</button>
        </div>
        <button type="button" class="bl-del">削除</button>
      </div>`;
    li.querySelector('img').src = p[faceOf(p)];
    li.querySelector('.bl-name').textContent = p.name;
    li.querySelector('.bl-spec').textContent = [LABEL.color[l.color], LABEL.style[l.style], `サイズ ${l.size}`].filter(Boolean).join(' / ');
    li.querySelector('.bl-unit').textContent = `単価 ${yen(p.price)}`;
    li.querySelector('.bl-total').textContent = yen(p.price * l.qty);
    li.querySelector('output').textContent = l.qty;
    li.querySelector('.q-minus').disabled = l.qty <= 1;
    li.querySelector('.q-plus').disabled = p.stock != null && l.qty >= p.stock;
    li.querySelector('.q-minus').addEventListener('click', (e) => { e.stopPropagation(); changeQty(key, -1); });
    li.querySelector('.q-plus').addEventListener('click', (e) => { e.stopPropagation(); changeQty(key, +1); });
    li.querySelector('.bl-del').addEventListener('click', (e) => { e.stopPropagation(); removeLine(key); });
    const pick = () => { if (cart.sel === key) return; cart.sel = key; saveCart(); markSel(); showBagPhoto(false); };
    li.addEventListener('click', pick);
    li.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === li) { e.preventDefault(); pick(); } });
    ul.append(li);
  });
  $('bagSubtotal').textContent = yen(subtotal());
  const ship = [...new Set(cart.lines.map(l => byId[l.id].shipping).filter(Boolean))];
  $('bagNote').textContent = (ship.length ? `送料：${ship.join('、')}` : '送料：未登録') + ' ／ 決済は未接続のため、購入手続きには進めません。';
  const co = $('bagCheckout');
  if (SHOP.checkoutUrl) { co.href = SHOP.checkoutUrl; co.setAttribute('aria-disabled', 'false'); co.textContent = '購入手続きへ'; }
  else { co.removeAttribute('href'); co.setAttribute('aria-disabled', 'true'); co.textContent = '購入手続きへ（決済未接続）'; }
  showBagPhoto(instantPhoto);
}
function markSel() {
  $('bagLines').querySelectorAll('.bag-line').forEach(li => {
    const on = li.dataset.key === cart.sel;
    li.classList.toggle('is-sel', on);
    li.setAttribute('aria-current', String(on));
  });
}
function changeQty(key, d) {
  const l = cart.lines.find(x => lineKey(x) === key); if (!l) return;
  l.qty = Math.max(1, cap(byId[l.id], l.qty + d));
  saveCart(); renderBag(true);
  $('bagLines').querySelector(`[data-key="${CSS.escape(key)}"] ${d > 0 ? '.q-plus' : '.q-minus'}`)?.focus();
}
function removeLine(key) {
  const i = cart.lines.findIndex(x => lineKey(x) === key); if (i < 0) return;
  cart.lines.splice(i, 1);
  if (cart.sel === key) cart.sel = cart.lines[Math.min(i, cart.lines.length - 1)] ? lineKey(cart.lines[Math.min(i, cart.lines.length - 1)]) : null;
  saveCart(); renderBag(false);
  (cart.lines.length ? $('bagLines').querySelector('.bag-line.is-sel') : $('bagEmptyBack'))?.focus();
}
addEventListener('storage', (e) => {   // 別タブでの変更を反映
  if (e.key !== 'grjd.bag.v1') return;
  cart = sanitizeCart(store.get('grjd.bag.v1')) || { lines: [], sel: null };
  updateBagCount();
  if (view.name === 'bag') renderBag(true);
});

/* ================= リサイズ ================= */
let rT;
function onResize() {
  clearTimeout(rT);
  rT = setTimeout(() => {
    const center = rack.pos / geo.pitch;
    layoutRack();
    rack.pos = center * geo.pitch;
    render();
    if (view.name === 'detail') layoutDetail();
  }, 80);
}
