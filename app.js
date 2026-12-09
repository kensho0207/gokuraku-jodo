/* 極楽浄土 GOKURAKU JODO — Rack store preview
 * 商品データ: products.json（価格・購入URL・サイズ・在庫はここで差し替え）
 * 共通の試作値: SHOP（商品側に同名キーがあればそちらを優先）
 */
'use strict';

const SHOP = {
  sizes: ['S', 'M', 'L', 'XL'],     // 未提供のため試作値
  currency: '¥',
  notice: '価格・在庫・送料は未定です（試作表示）。',
};

/* ---- レイアウト調整値（推定値。参考と照合して変えるのはここ） ---- */
const LAYOUT = {
  pc:     { size: (W, H) => Math.min(H * 0.56, W * 0.36), pitch: 0.58, firstX: 0.10 },
  mobile: { size: (W, H) => Math.min(W * 0.84, H * 0.47), pitch: 0.60, firstX: 0.06 },
  railRatio: 0.012,   // レールの太さ / 服画像の一辺
  wireRatio: -0.0055, // フック点→レール上端の補正（実画面で調整：フック内側の頂点にレールが触れる位置）
  hit: { left: 0.21, width: 0.58 }, // クリック判定（胴体部分。隣の服と重ならない幅）
};

const LABEL = {
  color: { white: '白', black: '黒' },
  style: { tee: '半袖Tシャツ', hoodie: 'パーカー' },
  face: { front: '表', back: '裏' },
};

const $ = (id) => document.getElementById(id);
const rackEl = $('rack'), scroller = $('scroller'), track = $('track'), rail = $('rail'), caption = $('caption');
const detail = $('detail'), dStage = $('dStage'), dFigure = $('dFigure'), dImgA = $('dImgA'), dImgB = $('dImgB');
const flyLayer = $('flyLayer');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

let products = [], byId = {}, items = {};
let geo = null;                 // ラックの寸法
let state = { view: 'rack', id: null, face: null, size: null, savedScroll: 0, pushed: false, busy: false };
let frontImg = dImgA;
let keyNav = false;             // キーボード操作中だけフォーカスに合わせてラックを送る
addEventListener('keydown', (e) => { if (e.key === 'Tab' || e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') keyNav = true; }, true);
addEventListener('pointerdown', () => keyNav = false, true);           // 詳細で表示中の img

/* ================= 起動 ================= */
fetch('products.json').then(r => r.json()).then(list => {
  products = list;
  products.forEach(p => byId[p.id] = p);
  $('count').textContent = `${products.length} ITEMS`;
  buildRack();
  layoutRack();
  bindRack();
  route(false);
  addEventListener('popstate', () => route(true));
  addEventListener('resize', onResize);
  // 先読み
  products.forEach(p => [p.front, p.back].forEach(src => { const i = new Image(); i.src = src; }));
});

/* ================= ラック ================= */
function buildRack() {
  products.forEach((p, i) => {
    const b = document.createElement('button');
    b.className = 'garment';
    b.type = 'button';
    b.dataset.id = p.id;
    b.dataset.index = i;
    b.setAttribute('aria-label', `${p.name}（${LABEL.face[p.rackView]}）を見る`);
    const img = document.createElement('img');
    img.src = p[p.rackView];
    img.alt = '';
    img.draggable = false;
    img.decoding = 'async';
    const hit = document.createElement('span');
    hit.className = 'hit';
    b.append(img, hit);
    track.append(b);
    items[p.id] = b;
  });
}

function rackGeometry() {
  const W = innerWidth, H = innerHeight, mobile = W <= 760;
  const L = mobile ? LAYOUT.mobile : LAYOUT.pc;
  const S = Math.round(L.size(W, H));
  const pitch = S * L.pitch;
  const railH = Math.max(4, Math.round(S * LAYOUT.railRatio));
  // 服（フック上端〜裾）を画面の縦中央に。キャプション分わずかに上
  const railY = Math.round((H - S * 0.97) / 2 + (mobile ? -H * 0.02 : 0));
  const firstX = W * L.firstX + S * 0.5;
  const width = firstX * 2 + pitch * (products.length - 1);
  return { W, H, mobile, S, pitch, railH, railY, firstX, width };
}

function slotX(i) { return geo.firstX + i * geo.pitch; }

function layoutRack() {
  geo = rackGeometry();
  const { S, railH, railY } = geo;
  document.documentElement.style.setProperty('--S', S + 'px');
  document.documentElement.style.setProperty('--railY', railY + 'px');
  document.documentElement.style.setProperty('--railH', railH + 'px');
  track.style.width = geo.width + 'px';
  products.forEach((p, i) => {
    const hook = p[p.rackView + 'Hook'];
    const x = slotX(i) - hook[0] * S;
    const y = railY - railH / 2 - (hook[1] + LAYOUT.wireRatio) * S;
    const b = items[p.id];
    b.style.transform = `translate(${x}px, ${y}px)`;
    b.dataset.x = x; b.dataset.y = y;
    const hit = b.querySelector('.hit');
    hit.style.left = LAYOUT.hit.left * 100 + '%';
    hit.style.width = LAYOUT.hit.width * 100 + '%';
    hit.style.top = hook[1] * 100 - 2 + '%';
    hit.style.bottom = '1%';
  });
}

function bindRack() {
  // 縦ホイール → 横スクロール
  scroller.addEventListener('wheel', (e) => {
    if (state.view !== 'rack') return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      scroller.scrollLeft += e.deltaY;
    }
  }, { passive: false });

  // マウスドラッグ
  let drag = null;
  scroller.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    drag = { x: e.clientX, s: scroller.scrollLeft, moved: false };
  });
  addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) > 5) { drag.moved = true; scroller.classList.add('dragging'); }
    if (drag.moved) scroller.scrollLeft = drag.s - dx;
  });
  addEventListener('pointerup', () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    scroller.classList.remove('dragging');
    if (moved) { const kill = (ev) => { ev.stopPropagation(); ev.preventDefault(); }; addEventListener('click', kill, { capture: true, once: true }); setTimeout(() => removeEventListener('click', kill, { capture: true }), 0); }
  });

  track.addEventListener('click', (e) => {
    const b = e.target.closest('.garment');
    if (!b || state.busy || state.view !== 'rack') return;
    openItem(b.dataset.id);
  });

  // 名前表示（ホバー／フォーカス）
  track.addEventListener('pointerover', (e) => {
    const b = e.target.closest('.garment'); if (b && e.target.classList.contains('hit')) caption.textContent = byId[b.dataset.id].name;
  });
  track.addEventListener('pointerout', (e) => { if (e.target.classList.contains('hit')) caption.textContent = ''; });
  track.addEventListener('focusin', (e) => {
    const b = e.target.closest('.garment'); if (!b) return;
    caption.textContent = byId[b.dataset.id].name;
    if (keyNav && state.view === 'rack' && !state.busy) ensureVisible(+b.dataset.index, true);
  });
  track.addEventListener('focusout', () => caption.textContent = '');

  // キーボード：← → で隣の服、Home/End
  scroller.addEventListener('keydown', (e) => {
    const cur = document.activeElement.closest?.('.garment');
    let idx = cur ? +cur.dataset.index : -1;
    if (e.key === 'ArrowRight') idx = Math.min(products.length - 1, idx + 1);
    else if (e.key === 'ArrowLeft') idx = Math.max(0, idx - 1);
    else if (e.key === 'Home') idx = 0;
    else if (e.key === 'End') idx = products.length - 1;
    else return;
    e.preventDefault();
    items[products[Math.max(idx, 0)].id].focus({ preventScroll: true });
  });
  scroller.addEventListener('scroll', () => { if (state.view === 'rack') caption.textContent = caption.textContent; }, { passive: true });
}

function ensureVisible(i, smooth) {
  const margin = Math.min(geo.S * 0.45, geo.W * 0.18);
  const x = slotX(i);
  const lo = scroller.scrollLeft + margin, hi = scroller.scrollLeft + geo.W - margin;
  let target = null;
  if (x < lo) target = x - margin;
  else if (x > hi) target = x - geo.W + margin;
  if (target !== null) scroller.scrollTo({ left: target, behavior: smooth && !reduceMotion.matches ? 'smooth' : 'auto' });
}

/* ================= ルーティング ================= */
function parseHash() {
  const m = location.hash.match(/^#item-([\w-]+)$/);
  return m && byId[m[1]] ? m[1] : null;
}
function route(animate) {
  const id = parseHash();
  if (id && state.view === 'rack') {
    state.pushed = false;
    if (animate) openDetail(id, true);
    else { centerOn(id); openDetail(id, false); }
  } else if (id && state.view === 'detail' && id !== state.id) {
    setVariant(id, false);
  } else if (!id && state.view === 'detail') {
    closeDetail(animate);
  }
}
function centerOn(id) {
  const i = products.indexOf(byId[id]);
  scroller.scrollLeft = slotX(i) - geo.W / 2;
}
function openItem(id) {
  history.pushState({ grjd: 1 }, '', '#item-' + id);
  state.pushed = true;
  openDetail(id, true);
}
$('dBack').addEventListener('click', goBack);
addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.view === 'detail') goBack(); });
function goBack() {
  if (state.busy) return;
  if (state.pushed && history.state && history.state.grjd) history.back();
  else { history.replaceState(null, '', location.pathname + location.search); closeDetail(true); }
}
$('dBuy').addEventListener('click', (e) => { if ($('dBuy').getAttribute('aria-disabled') === 'true') e.preventDefault(); });

/* ================= 詳細 ================= */
function detailGeometry() {
  const W = innerWidth, H = innerHeight, mobile = W <= 760;
  if (mobile) {
    const S = Math.round(Math.min(W * 0.94, H * 0.56));
    const top = 0;
    return { mobile, S, left: (W - S) / 2, top, figH: top + S + 6 };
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
  const p = byId[state.id];
  $('d-name').textContent = p.name;
  const price = p.price ?? null;
  $('dPrice').innerHTML = price != null
    ? `${SHOP.currency}${Number(price).toLocaleString('ja-JP')}<span class="tbd">税込</span>`
    : `${SHOP.currency} —<span class="tbd">価格未定</span>`;

  // 表／裏（左 front・右 back、同じ高さ）
  const faces = $('dFaces'); faces.innerHTML = '';
  ['front', 'back'].forEach(f => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'd-face'; b.dataset.face = f;
    b.setAttribute('aria-pressed', String(state.face === f));
    b.setAttribute('aria-label', LABEL.face[f]);
    b.innerHTML = `<img src="${p[f]}" alt=""><span>${LABEL.face[f]}</span>`;
    b.addEventListener('click', () => setFace(f));
    faces.append(b);
  });

  // 色・型（デザイン共通の8点）
  const group = p.design ? products.filter(q => q.design === p.design) : [];
  fillOpts('dColor', 'dColorGroup', group, 'color', p);
  fillOpts('dStyle', 'dStyleGroup', group, 'style', p);

  // サイズ
  const sizes = p.sizes || SHOP.sizes;
  if (!sizes.includes(state.size)) state.size = null;
  const sz = $('dSize'); sz.innerHTML = '';
  sizes.forEach(s => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'd-opt'; b.textContent = s;
    b.setAttribute('aria-pressed', String(state.size === s));
    b.addEventListener('click', () => { state.size = s; sz.querySelectorAll('.d-opt').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
    sz.append(b);
  });
  $('dSizeNote').textContent = p.sizes ? '' : '（試作）';

  // 購入
  const buy = $('dBuy');
  if (p.purchaseUrl) {
    buy.href = p.purchaseUrl; buy.target = '_blank'; buy.rel = 'noopener';
    buy.setAttribute('aria-disabled', 'false'); buy.textContent = '購入する';
  } else {
    buy.removeAttribute('href'); buy.removeAttribute('target');
    buy.setAttribute('aria-disabled', 'true'); buy.textContent = '購入準備中';
  }
  buy.tabIndex = 0;
  $('dSmall').textContent = (p.price == null || !p.purchaseUrl) ? SHOP.notice : '';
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
    b.addEventListener('click', () => { if (target && target.id !== state.id) setVariant(target.id, true); });
    list.append(b);
  });
}

function showImage(src, instant) {
  const back = frontImg === dImgA ? dImgB : dImgA;
  if (instant || reduceMotion.matches) {
    frontImg.src = src; frontImg.classList.remove('off'); back.classList.add('off');
    return;
  }
  back.src = src;
  const swap = () => { back.classList.remove('off'); frontImg.classList.add('off'); frontImg = back; };
  back.decode ? back.decode().then(swap, swap) : swap();
}

function setFace(f) {
  if (state.face === f) return;
  state.face = f;
  showImage(byId[state.id][f]);
  $('dFaces').querySelectorAll('.d-face').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.face === f)));
}

function setVariant(id, push) {
  state.id = id;
  if (push) history.replaceState(history.state, '', '#item-' + id);
  showImage(byId[id][state.face]);
  renderInfo();
}

function openDetail(id, animate) {
  const p = byId[id];
  state.view = 'detail'; document.body.classList.add('in-detail'); state.id = id; state.face = p.rackView; state.size = null;
  state.savedScroll = scroller.scrollLeft; state.openedId = id;
  frontImg = dImgA;
  dImgA.src = p[state.face]; dImgA.classList.remove('off'); dImgB.classList.add('off');
  renderInfo();
  const doAnim = animate && !reduceMotion.matches;
  // 表示前にクラスを付ける（display:none 中の変更は遷移しない）
  if (doAnim) { detail.classList.add('info-hidden', 'flying'); detail.style.background = 'transparent'; }
  detail.hidden = false; detail.scrollTop = 0;
  layoutDetail();

  if (!doAnim) {
    rackEl.style.visibility = 'hidden';
    detail.classList.remove('info-hidden', 'flying');
    $('d-name').focus({ preventScroll: true });
    return;
  }
  state.busy = true;
  const src = items[id];
  const from = src.getBoundingClientRect();
  const to = dStage.getBoundingClientRect();
  detail.classList.add('info-hidden', 'flying');
  detail.style.background = 'transparent';
  src.classList.add('is-flying-src');
  const fly = makeFly(from, [p[state.face]]);
  src.classList.add('is-hidden');
  rackEl.classList.add('leaving');

  const dur = cssDur();
  const anim = fly.animate([
    { transform: `translate(${from.left}px, ${from.top}px) scale(1)` },
    { transform: `translate(${to.left}px, ${to.top}px) scale(${to.width / from.width})` },
  ], { duration: dur, easing: 'cubic-bezier(.22,.61,.2,1)', fill: 'forwards' });

  // 情報欄は服が止まる少し前から
  setTimeout(() => staggerInfo(true), dur * 0.72);
  anim.onfinish = () => {
    detail.classList.remove('flying');
    detail.style.background = '';
    fly.remove();
    rackEl.style.visibility = 'hidden';
    rackEl.classList.remove('leaving');
    src.classList.remove('is-hidden', 'is-flying-src');
    state.busy = false;
    $('d-name').focus({ preventScroll: true });
  };
}

function staggerInfo(show) {
  const kids = [...$('dInfo').children];
  kids.forEach((k, i) => k.style.transitionDelay = show ? i * 28 + 'ms' : '0ms');
  detail.classList.toggle('info-hidden', !show);
}

function closeDetail(animate) {
  const p = byId[state.id];
  const i = products.indexOf(p);
  // 選択していたラック位置に戻す（色・型を変えた場合はその服が見える範囲に）
  rackEl.style.visibility = '';
  scroller.scrollLeft = state.savedScroll;
  if (p.id !== state.openedId) ensureVisible(i, false);
  const dst = items[p.id];
  const doAnim = animate && !reduceMotion.matches && !detail.hidden;
  state.view = 'rack'; document.body.classList.remove('in-detail');

  if (!doAnim) {
    detail.hidden = true;
    detail.classList.remove('info-hidden', 'flying');
    dst.focus({ preventScroll: true });
    return;
  }
  state.busy = true;
  const from = dStage.getBoundingClientRect();
  const to = dst.getBoundingClientRect();
  const srcs = state.face === p.rackView ? [p[state.face]] : [p[state.face], p[p.rackView]];
  const fly = makeFly(from, srcs, true);
  dst.classList.add('is-hidden');
  staggerInfo(false);
  detail.classList.add('flying');
  detail.style.background = 'transparent';
  rackEl.classList.add('entering');
  requestAnimationFrame(() => rackEl.classList.add('go'));

  const dur = cssDur();
  const anim = fly.animate([
    { transform: `translate(${from.left}px, ${from.top}px) scale(1)` },
    { transform: `translate(${to.left}px, ${to.top}px) scale(${to.width / from.width})` },
  ], { duration: dur, easing: 'cubic-bezier(.22,.61,.2,1)', fill: 'forwards' });
  if (srcs.length > 1) {
    fly.children[0].animate([{ opacity: 1 }, { opacity: 0 }], { duration: dur * 0.6, delay: dur * 0.1, fill: 'forwards' });
    fly.children[1].animate([{ opacity: 0 }, { opacity: 1 }], { duration: dur * 0.6, delay: dur * 0.1, fill: 'forwards' });
  }
  anim.onfinish = () => {
    fly.remove();
    dst.classList.remove('is-hidden');
    detail.hidden = true;
    detail.classList.remove('flying', 'info-hidden');
    detail.style.background = '';
    rackEl.classList.remove('entering', 'go');
    state.busy = false;
    dst.focus({ preventScroll: true });
  };
}

function makeFly(rect, srcs, startFirstVisible) {
  const fly = document.createElement('div');
  fly.className = 'fly';
  fly.style.width = rect.width + 'px';
  fly.style.height = rect.height + 'px';
  fly.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
  srcs.forEach((s, k) => {
    const im = document.createElement('img');
    im.src = s; im.alt = '';
    if (k > 0) im.style.opacity = 0;
    fly.append(im);
  });
  flyLayer.append(fly);
  return fly;
}

function cssDur() {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--dur').trim();
  return parseFloat(v) || 640;
}

/* ================= リサイズ ================= */
let rT;
function onResize() {
  clearTimeout(rT);
  rT = setTimeout(() => {
    const center = (scroller.scrollLeft + geo.W / 2 - geo.firstX) / geo.pitch;
    layoutRack();
    scroller.scrollLeft = geo.firstX + center * geo.pitch - geo.W / 2;
    if (state.view === 'detail') {
      layoutDetail();
      const cs = (state.savedScroll + geo.W / 2);
      state.savedScroll = scroller.scrollLeft;
    }
  }, 80);
}
