/* 極楽浄土 / GOKURAKU JODO — ストア本体（ラック・着画・詳細・バッグ・テスト決済・投票） */
'use strict';
(() => {
  const $ = (id) => document.getElementById(id);
  const T = (k) => I18N.t(k);
  const yen = (n) => I18N.yen(n);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const mod = (a, n) => ((a % n) + n) % n;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const ss = {
    get(k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  };
  const { Cart, Market, Server, Coupon } = Commerce;
  const LL = (ja, en) => I18N.lang === 'ja' ? ja : en;
  const jstDate = (ts, withTime) => { const d = new Date(ts + 9 * 3600e3); const y = d.getUTCFullYear(), m = d.getUTCMonth() + 1, day = d.getUTCDate(), hh = String(d.getUTCHours()).padStart(2, '0'), mm = String(d.getUTCMinutes()).padStart(2, '0');
    return I18N.lang === 'ja' ? `${y}年${m}月${day}日${withTime ? ` ${hh}:${mm}` : ''}` : `${d.toLocaleDateString('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' })}${withTime ? ` ${hh}:${mm} JST` : ''}`; };
  let allProducts = [], P = [], N = 0, byId = {};
  const view = { name: 'home', id: null, pushed: false };

  /* ================= ラック ================= */
  const rack = {
    el: $('rack'), cv: $('rackCanvas'), pos: 0, sel: null, open: false, v: 0, raf: 0,
    slots: new Map(),          // k -> { yaw, off, tween }
    geo: null, three: false, motion: 0, flip: false, nodes: new Map(),
  };
  const SIDE = 37 * Math.PI / 180;
  const TURN_MS = 480;

  function layout() {
    const W = innerWidth, H = innerHeight, mobile = W <= 760;
    const hdr = 12;
    const S = Math.round(mobile ? Math.min(W * 0.80, H * 0.45) : Math.min(H * 0.60, W * 0.34));
    const railY = Math.round(hdr + (mobile ? 14 : 22));
    const rackH = Math.round(railY + S * 0.99 + (mobile ? 26 : 30));
    rack.geo = { W, H, mobile, S, railY, rackH, pitch: S * (mobile ? 0.76 : 0.75), open: S * (mobile ? 0.16 : 0.14) };
    document.documentElement.style.setProperty('--rackH', rackH + 'px');
    rack.el.style.setProperty('--rail-y', railY + 'px');
    rack.el.style.setProperty('--shirt-size', S + 'px');
    if (rack.three) Rack3D.resize(W, rackH, { S, railY });
  }
  const slotX = (k) => rack.geo.W / 2 + k * rack.geo.pitch - rack.pos;
  function targetOf(k) {
    const p = P[mod(k, N)];
    const isSel = rack.open && rack.sel === k;
    return {
      yaw: isSel ? ((p.rackView === 'back') !== rack.flip ? Math.PI : 0) : (p.rackView === 'back' ? Math.PI - SIDE : -SIDE),
      off: rack.open && rack.sel !== null && k !== rack.sel ? Math.sign(k - rack.sel) * rack.geo.open : 0,
    };
  }
  const ease = (t) => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  function slotState(k, now) {
    let s = rack.slots.get(k);
    const tg = targetOf(k);
    if (!s) { s = { yaw: tg.yaw, off: tg.off, from: null }; rack.slots.set(k, s); return s; }
    if (s.to && (s.to.yaw !== tg.yaw || s.to.off !== tg.off)) { s.from = { yaw: s.yaw, off: s.off }; s.to = tg; s.t0 = now; }
    else if (!s.to && (s.yaw !== tg.yaw || s.off !== tg.off)) { s.from = { yaw: s.yaw, off: s.off }; s.to = tg; s.t0 = now; }
    if (s.to) {
      const t = reduce.matches ? 1 : Math.min(1, (now - s.t0) / TURN_MS), e = ease(t);
      s.yaw = s.from.yaw + (s.to.yaw - s.from.yaw) * e; s.off = s.from.off + (s.to.off - s.from.off) * e;
      if (t >= 1) { s.yaw = s.to.yaw; s.off = s.to.off; s.to = null; }
    }
    return s;
  }
  function visibleRange() {
    const g = rack.geo;
    const k0 = Math.floor((rack.pos - g.W / 2 - g.S - g.open) / g.pitch);
    const k1 = Math.ceil((rack.pos + g.W / 2 + g.S + g.open) / g.pitch);
    return [k0, k1];
  }
  let animating = false;
  function render() {
    if (!rack.geo || !N || view.name !== 'home') return false;
    const now = performance.now();
    const [k0, k1] = visibleRange();
    const inst = []; let busy = false;
    for (let k = k0; k <= k1; k++) {
      const s = slotState(k, now); if (s.to) busy = true;
      inst.push({ id: P[mod(k, N)].id, x: slotX(k) + s.off, yaw: s.yaw, sel: rack.open && k === rack.sel, k });
    }
    for (const k of rack.slots.keys()) if (k < k0 - 4 || k > k1 + 4) rack.slots.delete(k);
    // 選択中は最後に描く必要はない（深度テストで正しく重なる）
    if (rack.three) Rack3D.draw(inst);
    else draw2d(inst);
    syncNav();
    return busy;
  }
  function kick() {
    if (animating) return;
    animating = true;
    let last = performance.now();
    const loop = (now) => {
      const dt = Math.min(50, (now || performance.now()) - last); last = now || performance.now();
      const inertia = Math.abs(rack.v) > 0.01 && view.name === 'home';
      if (inertia) { rack.pos += rack.v * dt; rack.v *= Math.pow(0.94, dt / 16); } else rack.v = 0;
      const busy = render();
      if (busy || inertia) requestAnimationFrame(loop);
      else { animating = false; saveRack(); }
    };
    requestAnimationFrame(loop);
  }
  function saveRack() { ss.set('grjd.rack.design2', { slot: rack.pos / rack.geo.pitch, sel: rack.sel, open: rack.open, flip: rack.flip, y: Math.round(scrollY) }); }

  const groupKey = p => p.design || p.id;
  const titles = {
    'wa-01':['花街夜曲','Pleasure Quarter Nocturne'],'wa-02':['雷響','Thunderwave'],'wa-03':['骸の夜奏','Bone Serenade'],'wa-04':['猫又録音帖','Nekomata Tapes'],
    'wa-09':['狐火商店','Foxfire Market'],'wa-11':['狸急便','Tanuki Express'],'wa-12':['月兎茶房','Moon Hare Café'],'wa-13':['金裂般若','Golden Fracture'],
    'wa-14':['夢見蝶','Dreamwing'],'wa-15':['時渡り鯉','Koi Across Time'],'wa-19':['鶴の糸','Crane Thread'],'wa-20':['風神滑走','Wind God Drift'],
    yoi:['宵灯り','Dusk Lantern'],momotaro:['鬼ヶ島','Oni Island'],oiran:['花魁道中','Oiran Parade'],chochin:['夜行獣','Night Prowler'],
    cash:['札喰い','Cash Eater'],grjd:['野性の笑み','Wild Grin'],coin:['黄金牙','Golden Fang']
  };
  const groupTitle = p => I18N.name(p);
  const code = p => p.waNo ? String(p.waNo).padStart(2, '0') : '';
  const variant = p => [T(p.style), T(p.color)].filter(Boolean).join(' · ');
  const fullName = p => I18N.name(p) + ' · ' + variant(p);
  let navState;
  function syncNav() {
    if (!rack.geo || !N) return;
    const p = P[mod(rack.sel ?? Math.round(rack.pos / rack.geo.pitch),N)];
    const key = [I18N.lang,p.id,rack.open,rack.flip].join('/');
    if (key === navState) return;
    navState = key;
    const primary = p.rackView === 'back';
    const label = primary !== rack.flip ? LL('表を見る','View front') : LL('裏を見る','View back');
    $('designName').textContent = rack.open ? label + '  ↻' : [code(p),groupTitle(p)].filter(Boolean).join('　');
    $('designMeta').textContent = rack.open ? [code(p), groupTitle(p)].filter(Boolean).join(' · ') : variant(p);
    $('designCurrent').setAttribute('aria-label', rack.open ? label : LL('選ぶ　','Select ') + fullName(p));
    $('rackHint').textContent = rack.open ? LL('スワイプで次の一着へ','Swipe for the next piece') : T('rackHint');
  }
  function changeDesign(dir) {
    if (!N) return;
    const start = rack.sel ?? Math.round(rack.pos / rack.geo.pitch), current = P[mod(start,N)];
    let k = start;
    do { k += dir; } while (Math.abs(k - start) < N && groupKey(P[mod(k,N)]) === groupKey(current));
    const next = groupKey(P[mod(k,N)]);
    if (next === groupKey(current)) return;
    const candidates = P.filter(p => groupKey(p) === next);
    const target = candidates.find(p => p.style === current.style && p.color === current.color) ||
      candidates.find(p => p.style === current.style) || candidates.find(p => p.color === current.color) || candidates[0];
    select(k + target.index - mod(k,N));
  }
  $('designPrev').addEventListener('click', () => changeDesign(-1));
  $('designNext').addEventListener('click', () => changeDesign(1));
  $('designCurrent').addEventListener('click', () => {
    if (!N) return;
    if (!rack.open) return select(Math.round(rack.pos / rack.geo.pitch));
    rack.flip = !rack.flip; syncNav(); kick(); saveRack();
  });
  function select(k) {
    rack.sel = k; rack.open = true; rack.flip = false;
    animatePos(k * rack.geo.pitch);
    kick(); syncPick(); syncNav(); saveRack();
  }
  function closeSel() {
    if (!rack.open) return;
    rack.open = false; rack.flip = false; rack.sel = null;
    syncPick(); syncNav(); kick();
  }
  function animatePos(to) {
    const motion = ++rack.motion, delta = to - rack.pos;
    const from = Math.abs(delta) > 2 * rack.geo.pitch ? to - Math.sign(delta) * rack.geo.pitch : rack.pos;
    const t0 = performance.now(), dur = 390;
    rack.v = 0;
    if (reduce.matches || Math.abs(delta) < .1) { rack.pos = to; render(); saveRack(); return; }
    rack.pos = from;
    const step = (now) => {
      if (motion !== rack.motion || view.name !== 'home') return;
      const t = Math.max(0, Math.min(1, (now - t0) / dur));
      rack.pos = from + (to - from) * ease(t); render();
      if (t < 1) requestAnimationFrame(step); else saveRack();
    };
    requestAnimationFrame(step);
  }
  function nearestSlotOf(id) {
    const i = P.findIndex(p => groupKey(p) === groupKey(byId[id]));
    const base = rack.sel !== null ? rack.sel : Math.round(rack.pos / rack.geo.pitch);
    const d = mod(i - base, N);
    return d <= N / 2 ? base + d : base + d - N;
  }

  function bindRack() {
    const el = rack.el;
    let g = null;
    el.addEventListener('pointerdown', (e) => {
      if (!N || view.name !== 'home' || (e.pointerType === 'mouse' && e.button !== 0)) return;
      rack.v = 0; rack.motion++;
      g = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp, pos: rack.pos, axis: null, s: [[e.timeStamp, e.clientX]] };
    });
    el.addEventListener('pointermove', (e) => {
      if (!g || e.pointerId !== g.id) return;
      const dx = e.clientX - g.x, dy = e.clientY - g.y;
      if (!g.axis && (Math.abs(dx) > 7 || Math.abs(dy) > 7)) {
        g.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
        if (g.axis === 'x') { try { el.setPointerCapture(e.pointerId); } catch (_) {} el.classList.add('dragging'); closeSel(); }
      }
      if (g.axis === 'x') {
        e.preventDefault();
        rack.pos = g.pos - dx;
        g.s.push([e.timeStamp, e.clientX]); if (g.s.length > 8) g.s.shift();
        if (!rack.drawQ) { rack.drawQ = true; requestAnimationFrame(() => { rack.drawQ = false; render(); }); }   // 1フレーム1回だけ描く
      }
    });
    const end = (e, cancel) => {
      if (!g || e.pointerId !== g.id) return;
      const gg = g; g = null; el.classList.remove('dragging');
      if (gg.axis === 'x') {
        // 指を離す直前 100ms の速度（イベント時刻で計算）
        const b = gg.s[gg.s.length - 1];
        let a = gg.s[0];
        for (let i = gg.s.length - 2; i >= 0; i--) { a = gg.s[i]; if (b[0] - a[0] >= 16) break; }
        const span = b[0] - a[0];
        rack.v = (e.timeStamp - b[0] > 120 || span > 250 || span <= 0) ? 0 : -(b[1] - a[1]) / span;
        rack.v = Math.max(-4, Math.min(4, rack.v));
        if (reduce.matches) rack.v = 0;
        kick();
      } else if (!gg.axis && !cancel && e.timeStamp - gg.t < 600) tap(e.clientX, e.clientY);   // 指離しで商品は開かない
    };
    el.addEventListener('pointerup', (e) => end(e, false));
    el.addEventListener('pointercancel', (e) => end(e, true));
    el.addEventListener('wheel', (e) => {
      if (view.name !== 'home') return;
      const dx = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : (e.shiftKey ? e.deltaY : 0);
      if (!dx) return;
      e.preventDefault(); rack.motion++; rack.v = 0; closeSel(); rack.pos += dx; render(); clearTimeout(rack.wt); rack.wt = setTimeout(saveRack, 200);
    }, { passive: false });
    el.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        e.preventDefault();
        const base = rack.sel ?? Math.round(rack.pos / rack.geo.pitch);
        select(base + (e.key === 'ArrowRight' ? 1 : -1), true);
      } else if (e.key === 'Enter' && rack.sel !== null) { e.preventDefault(); chooseDesign(P[mod(rack.sel, N)]); }
    });
  }
  $('pickGo').addEventListener('click', () => { if (rack.sel !== null) chooseDesign(P[mod(rack.sel, N)]); });
  function tap(cx, cy) {
    const r = rack.el.getBoundingClientRect(), y = cy - r.top, g = rack.geo;
    if (y < g.railY - 10 || y > g.railY + g.S) return;
    if (rack.open && rack.sel !== null && Math.abs(cx - slotX(rack.sel)) < g.S * 0.34) return;   // 選択中の服：自動で詳細へは飛ばない
    const approx = Math.round((cx - g.W / 2 + rack.pos) / g.pitch);
    let best = null, bd = Infinity;
    for (let k = approx - 5; k <= approx + 5; k++) {
      const s = rack.slots.get(k); const x = slotX(k) + (s ? s.off : targetOf(k).off);
      const d = Math.abs(x - cx); if (d < bd) { bd = d; best = k; }
    }
    if (best !== null && bd < g.pitch * 1.1) select(best);
  }

  // 同じラックの座標・スワイプ・周回を WebGL 非対応端末でも使う。
  function build2d() {
    rack.el.classList.add('no3d');
    const strip = document.createElement('div'); strip.className = 'rack-2d';
    strip.setAttribute('aria-hidden','true'); rack.el.append(strip); rack.strip = strip;
  }
  function draw2d(instances) {
    const active = new Set();
    for (const it of instances) {
      active.add(it.k);
      let node = rack.nodes.get(it.k);
      if (!node) {
        node = document.createElement('div'); node.className = 'rail-piece';
        node.innerHTML = '<div><svg viewBox="0 0 500 150"><path d="M151 115 Q250 -45 349 115" fill="none" stroke="#99643a" stroke-width="12" stroke-linecap="round"/></svg><img alt="" draggable="false"></div>';
        rack.nodes.set(it.k, node); rack.strip.append(node);
      }
      const back = Math.cos(it.yaw) < 0, face = back ? 'back' : 'front';
      const angle = it.yaw - (back ? Math.PI : 0);
      if (node.dataset.face !== face) {
        node.querySelector('img').src = Catalog.tex(it.id,face); node.dataset.face = face;
      }
      node.style.transform = 'translate3d(' + (it.x-rack.geo.S/2) + 'px,0,0)';
      node.style.zIndex = it.sel ? 3 : 1;
      node.firstElementChild.style.transform = 'perspective(' + (rack.geo.S*3.8) + 'px) rotateY(' + angle + 'rad)';
    }
    for (const [k,node] of rack.nodes) if (!active.has(k)) { node.remove(); rack.nodes.delete(k); }
  }

  /* ================= 着画（ラック下・詳細・バッグ 共通） ================= */
  function mediaInto(fig, p, opts = {}) {
    const items = Catalog.resolve(p.id);
    let idx = 0;
    fig.innerHTML = '';
    fig.classList.toggle('contain', !!opts.contain);
    const img = document.createElement('img'); img.className = 'm-main'; img.decoding = 'async';
    const label = document.createElement('span'); label.className = 'm-label';
    const note = document.createElement('p'); note.className = 'm-note';
    fig.append(img, label, note);
    const show = (i, fade) => {
      idx = i;
      const it = items[i];
      if (!it) {         // 着画がない／読み込めない場合は商品画像
        img.src = p[p.rackView]; img.alt = `${I18N.name(p)} — ${T('productImage')}`;
        label.className = 'm-label photo'; label.textContent = `${T('productImage')}`;
        note.textContent = ''; fig.classList.add('contain'); fig.dataset.kind = 'product'; return;
      }
      fig.dataset.kind = it.kind; fig.dataset.src = it.src;
      label.className = 'm-label ' + it.kind;
      label.textContent = I18N.lang === 'ja' ? it.labelJa : it.labelEn;
      note.textContent = it.kind === 'cg' ? T('cgNote') : '';
      const apply = () => { img.src = it.src; img.alt = `${I18N.name(p)} — ${label.textContent}`; img.classList.remove('off'); };
      if (fade && !reduce.matches) { img.classList.add('off'); setTimeout(apply, 160); } else apply();
    };
    img.onerror = () => { if (fig.dataset.kind !== 'product') show(items.length + 99); };
    if (items.length > 1) {
      const dots = document.createElement('div'); dots.className = 'm-dots';
      items.forEach((it, i) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = i + 1;
        b.setAttribute('aria-label', `${i + 1} / ${items.length}`);
        b.setAttribute('aria-pressed', String(i === 0));
        b.addEventListener('click', (e) => { e.stopPropagation(); show(i, true); dots.querySelectorAll('button').forEach((x, j) => x.setAttribute('aria-pressed', String(j === i))); });
        dots.append(b);
      });
      fig.append(dots);
    }
    show(0, !!opts.fade);
    return { show, get items() { return items; } };
  }

  /* ================= ラック直下 ================= */
  function syncPick() {
    const pick = $('pick');
    if (rack.sel === null) { pick.hidden = true; return; }
    const p = P[mod(rack.sel, N)];
    pick.hidden = false;
    $('pickName').textContent = I18N.name(p);
    $('pickSub').textContent = [I18N.altName(p), T(p.color), T(p.style)].filter(Boolean).join(' · ');
    $('pickPrice').textContent = yen(p.price);
    $('pickGo').textContent = LL('アイテムを選ぶ','Choose style');
    if (pick.dataset.id !== p.id || pick.dataset.lang !== I18N.lang) { mediaInto($('pickMedia'), p, { fade: !!pick.dataset.id }); pick.dataset.id = p.id; pick.dataset.lang = I18N.lang; }
    $('listGrid').querySelectorAll('button').forEach(b => b.setAttribute('aria-current', String(b.dataset.id === p.id)));
  }

  /* ================= 文言 ================= */
  function applyLang() {
    document.documentElement.lang = I18N.lang;
    document.querySelectorAll('[data-t]').forEach(e => e.textContent = T(e.dataset.t));
    document.querySelectorAll('[data-back]').forEach(e => e.textContent = T('backToRack'));
    $('langBtn').textContent = T('lang'); $('langBtn').setAttribute('aria-label', I18N.lang === 'ja' ? 'Switch to English' : '日本語に切り替え');
    $('listLink').textContent = T('list').toUpperCase();
    rack.el.setAttribute('aria-label', T('rackLabel'));
    $('rackHint').textContent = T('rackHint');
    $('motto').textContent = T('motto'); $('mottoAlt').textContent = I18N.other('motto');
    $('mottoBody').textContent = T('mottoBody'); $('mottoBodyAlt').textContent = I18N.other('mottoBody');
    const japanese = I18N.lang === 'ja';
    $('storyTitle').textContent = japanese ? '10％寄付' : '10% of sales donated';
    $('storyBody').textContent = japanese ? '毎月の売り上げの10%を寄付' : '10% of monthly sales';
    $('storyBodyAlt').hidden = true;
    $('storyGiving').textContent = japanese ? '寄付先を選ぶ →' : 'Choose a cause →';
    $('storyNotes').textContent = japanese ? '購入者投票で決定・現在はプレビュー' : 'Buyer vote · Preview';
    $('listTitle').textContent = I18N.lang === 'ja' ? `全${P.length}柄` : `${P.length} designs`;
    $('footNote').textContent = I18N.lang === 'ja' ? 'プレビュー版。実際の販売・決済・寄付はまだ行っていません。' : 'Preview. No real sales, payments or donations are processed yet.';
    $('footDonation').textContent = I18N.lang === 'ja' ? '10%寄付について' : 'About the 10% donation';
    $('footLab').textContent = T('testAdmin');
    $('tabPhoto').textContent = T('bagPhotoTab'); $('tabFit').textContent = T('bagFitTab');
    $('dAdd').textContent = T('addToBag'); $('dFit').textContent = T('tryOn');
    $('designNav').setAttribute('aria-label', LL('柄で移動', 'Browse by design'));
    $('designPrev').querySelector('small').textContent = LL('前の柄', 'Previous');
    $('designNext').querySelector('small').textContent = LL('次の柄', 'Next');
    buildList(); syncPick(); syncNav(); updateBagCount();
    if (view.name !== 'home') route(true);
  }
  function representatives(products) {
    const groups = new Map();
    for (const p of products) {
      const key = groupKey(p);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(p);
    }
    const whites = [3,4,12,14,19], tees = [2,4,9,13,14,19];
    return Array.from(groups.values(), (group, index) => {
      const no = group[0].waNo;
      const style = tees.includes(no) ? 'tee' : 'hoodie';
      const color = whites.includes(no) ? 'white' : 'black';
      const choice = group.find(p => p.style === style && p.color === color)
        || group.find(p => p.style === style)
        || group.find(p => p.style === 'tee' || p.style === 'hoodie') || group[0];
      return { ...choice, index };
    });
  }
  function chooseDesign(p) {
    const dialog = $('stylesDialog'), rows = $('styleRows');
    $('stylesName').textContent = groupTitle(p);
    $('stylesLabel').textContent = LL('アイテムと色を選ぶ','Choose style and color');
    $('stylesClose').setAttribute('aria-label', LL('閉じる','Close'));
    rows.replaceChildren();
    const group = allProducts.filter(q => groupKey(q) === groupKey(p));
    for (const style of new Set(group.map(q => q.style))) {
      const items = group.filter(q => q.style === style);
      const row = document.createElement('div');
      const label = document.createElement('strong');
      label.textContent = T(style);
      row.append(label);
      for (const q of items) {
        const b = document.createElement('button');
        b.type = 'button';
        b.innerHTML = '<img alt=""><span></span><small></small>';
        b.querySelector('img').src = Catalog.tex(q.id,q.rackView);
        b.querySelector('span').textContent = T(q.color);
        b.querySelector('small').textContent = yen(q.price);
        b.setAttribute('aria-label', [variant(q), yen(q.price)].join(' · '));
        b.onclick = () => { dialog.close(); openDetail(q.id); };
        row.append(b);
      }
      rows.append(row);
    }
    dialog.showModal();
    dialog.scrollTop = 0;
  }
  $('stylesClose').onclick = () => $('stylesDialog').close();
  $('stylesDialog').onclick = e => {
    if (e.target === $('stylesDialog')) e.target.close();
  };
  function buildList() {
    const ul = $('listGrid'), jump = $('designJump'); ul.replaceChildren();
    const jumpLabel = LL('柄を選ぶ','Choose design');
    jump.setAttribute('aria-label', jumpLabel);
    jump.replaceChildren(new Option(jumpLabel,''));
    jump.onchange = () => {
      if (!jump.value) return;
      const p = byId[jump.value]; jump.value = '';
      chooseDesign(p);
    };
    P.forEach(p => {
      const title = groupTitle(p);
      jump.add(new Option([code(p),title].filter(Boolean).join('  '),p.id));
      const li = document.createElement('li');
      li.innerHTML = '<button type="button" aria-haspopup="dialog"><img alt="" loading="lazy"><span class="n"></span><span class="action"></span></button>';
      const b = li.firstElementChild;
      b.dataset.id = p.id;
      b.querySelector('img').src = Catalog.tex(p.id,p.rackView);
      b.querySelector('.n').textContent = title;
      b.querySelector('.action').textContent = LL('アイテムを選ぶ','Choose style') + ' ＋';
      b.onclick = () => chooseDesign(p);
      ul.append(li);
    });
  }

  /* ================= ルーティング ================= */
  const OVERLAYS = ['detail', 'bag', 'checkout', 'done', 'vote', 'donation', 'collection', 'testlab'];
  function parse() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (!h) return { name: 'home' };
    if (h === 'list') return { name: 'list' };
    if (h.startsWith('item-') && byId[h.slice(5)]) return { name: 'detail', id: h.slice(5) };
    if (h === 'bag') return { name: 'bag' };
    if (h === 'checkout') return { name: 'checkout' };
    if (h.startsWith('order-')) return { name: 'done', id: h.slice(6) };
    if (h.startsWith('vote-')) return { name: 'vote', id: h.slice(5) };
    if (h === 'donation') return { name: 'donation' };
    if (h === 'collection') return { name: 'collection' };
    if (h === 'testlab') return { name: 'testlab' };
    return { name: 'home' };
  }
  function go(hash, replace) {
    if (replace) history.replaceState({ grjd: 1 }, '', hash || location.pathname + location.search);
    else { history.pushState({ grjd: 1 }, '', hash || location.pathname + location.search); view.pushed = true; }
    route(false);
  }
  function goBack() {
    if (view.pushed && history.state && history.state.grjd) history.back();
    else go('', true);
  }
  function showOverlay(name) {
    OVERLAYS.forEach(n => { $(n).hidden = n !== name; });
    document.body.classList.toggle('locked', !!name);
    document.body.classList.toggle('in-view', !!name);
    document.body.classList.toggle('in-co', !!name && $(name).classList.contains('co'));   // 読み物の画面はヘッダーに地色
    $('home').setAttribute('aria-hidden', name ? 'true' : 'false');
    if (!name) { $('home').removeAttribute('aria-hidden'); }
  }
  function route() {
    if ($('stylesDialog').open) $('stylesDialog').close();
    updateCollectionLink();
    const r = parse();
    if (r.name !== 'detail') closeFitPanel();
    if (r.name === 'home' || r.name === 'list') {
      const was = view.name;
      view.name = 'home';
      showOverlay(null);
      render();
      if (r.name === 'list' && was === 'home') $('listView').scrollIntoView({ behavior: reduce.matches ? 'auto' : 'smooth' });
      else if (was !== 'home') { const s = ss.get('grjd.rack.design2'); if (s && Number.isFinite(s.y)) scrollTo(0, s.y); rack.el.focus({ preventScroll: true }); }
      return;
    }
    if (view.name === 'home') {
      rack.v = 0; rack.motion++;
      if (rack.open) rack.pos = rack.sel * rack.geo.pitch;
      rack.slots.clear(); saveRack();
    }
    view.name = r.name; view.id = r.id;
    showOverlay(r.name);
    ({ detail: renderDetail, bag: renderBag, checkout: renderCheckout, done: renderDone, vote: renderVote, donation: renderDonation, collection: renderCollection, testlab: renderLab })[r.name](r.id);
    $(r.name).scrollTop = 0;
  }
  addEventListener('popstate', () => route());
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || $('stylesDialog').open) return;
    if (!$('dFitPanel').hidden) { closeFitPanel(); return; }
    if (view.name !== 'home') goBack();
  });
  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', goBack));

  /* ================= 詳細 ================= */
  let dSize = null, dMedia = null, fitCtl = null;
  function openDetail(id) { go('#item-' + id); }
  function renderDetail(id) {
    const p = byId[id];
    // ラックの選択も同じ商品に（戻った時に同じ服）
    if (rack.sel === null || P[mod(rack.sel, N)].id !== id) { rack.sel = nearestSlotOf(id); rack.pos = rack.sel * rack.geo.pitch; rack.open = true; rack.flip = false; rack.slots.clear(); syncPick(); saveRack(); }
    if (dSize && !Catalog.sizesOf(p).includes(dSize)) dSize = null;
    $('dName').textContent = I18N.name(p);
    $('dAlt').textContent = [I18N.altName(p), p.waNo && variant(p)].filter(Boolean).join(' · ');
    $('dPrint').hidden = !p.frontPrint;
    $('dPrint').textContent = p.frontPrint === 'box'
      ? LL('胸に「極楽浄土」のボックスロゴ。背中に和柄。', 'Box logo on the chest. Full graphic on the back.')
      : LL('胸に「極楽浄土」の筆文字。背中に和柄。', 'Brush lettering on the chest. Full graphic on the back.');
    $('dPrice').textContent = yen(p.price);
    $('dPriceNote').textContent = p.price > 0 ? T('priceNote') : '';
    $('dAdd').disabled = !(p.price > 0);
    $('dAdd').textContent = p.price > 0 ? T('addToBag') : LL('販売準備中','Coming soon');
    const th = $('dThumbs'), fig = $('dMedia');
    const prior = th.dataset.design === groupKey(p) ? th.querySelector('[aria-pressed="true"]')?.dataset.face : null;
    th.dataset.design = groupKey(p); th.innerHTML = '';
    dMedia = mediaInto(fig, p);
    const media = dMedia.items.map((it,i) => ({face:'cg'+i, label:it.kind==='cg' ? LL('着用CG','On model') : LL('着用写真','Photo'),src:it.src,i}));
    for (const face of ['front','back']) media.push({face,label:T(face),src:Catalog.tex(id,face)});
    for (const it of media) {
      const b = document.createElement('button'); b.type = 'button'; b.dataset.face = it.face;
      b.setAttribute('aria-pressed','false');
      b.innerHTML = '<img alt=""><span></span>'; b.querySelector('img').src = it.src;
      b.querySelector('span').textContent = it.label;
      b.addEventListener('click', () => {
        if (it.i !== undefined) {
          dMedia = mediaInto(fig,p);
          dMedia.show(it.i,false);
        } else {
          fig.innerHTML = ''; fig.dataset.kind = 'product'; fig.dataset.src = it.src;
          fig.classList.add('contain');
          const a = document.createElement('a'); a.href = p[it.face]; a.target = '_blank'; a.rel = 'noopener';
          a.setAttribute('aria-label', T('openImage') + ' · ' + it.label);
          const img = document.createElement('img'); img.className = 'm-main'; img.src = it.src;
          img.alt = fullName(p) + ' · ' + it.label; a.append(img); fig.append(a);
        }
        th.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed',String(x === b)));
      });
      th.append(b);
    }
    const active = [...th.children].find(b => b.dataset.face === prior) || th.firstElementChild;
    if (active.dataset.face === 'cg0') active.setAttribute('aria-pressed','true'); else active.click();
    const group = p.design ? allProducts.filter(q => q.design === p.design) : [];
    opts('dColor', 'dColorGroup', group, 'color', p);
    opts('dStyle', 'dStyleGroup', group, 'style', p);
    const sz = $('dSize'); sz.innerHTML = '';
    const sizes = Catalog.sizesOf(p);
    sizes.forEach(s => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'opt'; b.textContent = s; b.dataset.size = s;
      const inv = Catalog.inventory(p, s);
      if (inv === 0) { b.disabled = true; b.title = 'Sold out'; }
      b.setAttribute('aria-pressed', String(dSize === s));
      b.addEventListener('click', () => { dSize = s; $('dErr').textContent = ''; sz.querySelectorAll('.opt').forEach(x => x.setAttribute('aria-pressed', String(x === b))); });
      sz.append(b);
    });
    $('dDemo').textContent = sizes.some(s => Catalog.measurements(p, s)?.demo) ? T('demoSizes') : '';
    $('dErr').textContent = '';
    shipInfo($('dShip'));
    $('dName').focus({ preventScroll: true });
  }
  function opts(listId, groupId, group, key, p) {
    const list = $(listId), wrap = $(groupId);
    const values = [...new Set(group.map(q => q[key]))];
    wrap.hidden = values.length < 2; list.innerHTML = '';
    values.forEach(v => {
      const target = group.find(q => q[key] === v && ['color', 'style'].every(k => k === key || q[k] === p[k])) ||
        (key === 'style' && group.find(q => q.style === v));
      const b = document.createElement('button'); b.type = 'button'; b.className = 'opt'; b.textContent = T(v);
      b.setAttribute('aria-pressed', String(p[key] === v)); b.disabled = !target;
      b.addEventListener('click', () => { if (target && target.id !== p.id) go('#item-' + target.id, true); });
      list.append(b);
    });
  }
  function shipInfo(dl) {
    const m = Market.current;
    const row = (k, v) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`;
    dl.innerHTML = [
      row(T('shipTo'), I18N.lang === 'ja' ? m.nameJa : m.nameEn),
      row(T('checkoutCurrency'), m.checkoutCurrency || `${T('notSet')}（JPY ${I18N.lang === 'ja' ? '表示' : 'shown'}）`),
      row(T('shippingLine'), m.shipping != null ? yen(m.shipping) : T('shippingTBD')),
      row(T('dispatchLine'), m.dispatch || T('notSet')),
      row(T('dutiesLine'), m.duties === 'none' ? (I18N.lang === 'ja' ? 'なし（国内）' : 'None (domestic)') : (m.duties || T('notSet'))),
      row(T('returnsLine'), m.returnsUrl || T('notSet')),
      row(T('contactLine'), T('notSet')),
    ].join('');
  }
  $('dAdd').addEventListener('click', () => {
    const p = byId[view.id];
    if (!(p.price > 0)) return;
    if (!dSize) { $('dErr').textContent = T('chooseSize'); $('dSize').querySelector('.opt:not(:disabled)')?.focus(); return; }
    Cart.add(p, dSize, 1);
    updateBagCount();
    go('#bag', true);           // 追加した一着を選んだ状態でバッグを開く（戻るとラックへ）
  });
  $('dFit').addEventListener('click', () => {
    const p = byId[view.id];
    const panel = $('dFitPanel'); panel.hidden = false; document.body.classList.add('fit-open');
    const close = document.createElement('button'); close.type = 'button'; close.className = 'back'; close.textContent = '← ' + I18N.name(p);
    close.addEventListener('click', closeFitPanel);
    fitCtl && fitCtl.destroy();
    const host = document.createElement('div');
    panel.innerHTML = ''; panel.append(close, host);
    fitCtl = Fit.mount(host, { product: p, size: dSize || undefined, cartSize: null, onApply: (s) => { dSize = s; renderDetailSize(); closeFitPanel(); } });
    host.querySelector('.fit-apply').textContent = I18N.lang === 'ja' ? 'このサイズを選ぶ' : 'Choose this size';
    close.focus();
  });
  function renderDetailSize() { $('dSize').querySelectorAll('.opt').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.size === dSize))); }
  function closeFitPanel() { const p = $('dFitPanel'); document.body.classList.remove('fit-open'); if (p.hidden) return; fitCtl && fitCtl.destroy(); fitCtl = null; p.hidden = true; p.innerHTML = ''; $('dFit').focus({ preventScroll: true }); }

  /* ================= バッグ ================= */
  let bagMedia = null, bagFitCtl = null, bagTab = 'photo';
  function updateBagCount() { $('bagCount').textContent = Cart.count(); $('bagBtn').setAttribute('aria-label', `${T('bag')} ${Cart.count()}`); }
  $('bagBtn').addEventListener('click', () => go('#bag'));
  $('tabPhoto').addEventListener('click', () => setBagTab('photo'));
  $('tabFit').addEventListener('click', () => setBagTab('fit'));
  function setBagTab(t) {
    bagTab = t;
    $('tabPhoto').setAttribute('aria-selected', String(t === 'photo')); $('tabFit').setAttribute('aria-selected', String(t === 'fit'));
    $('bagMedia').hidden = t !== 'photo'; $('bagFit').hidden = t !== 'fit';
    if (t === 'fit') mountBagFit(); else { bagFitCtl && bagFitCtl.destroy(); bagFitCtl = null; }
  }
  function mountBagFit() {
    const l = Cart.lines.find(x => Cart.key(x) === Cart.sel); if (!l) return;
    bagFitCtl && bagFitCtl.destroy();
    // 試着しても注文サイズは変えない。「このサイズをカートに反映」の時だけ明細を更新
    bagFitCtl = Fit.mount($('bagFit'), { product: byId[l.id], size: l.size, cartSize: l.size, onApply: (s) => { const k = Cart.applySize(Cart.key(l), s); Cart.select(k); renderLines(); renderSum(); } });
  }
  function renderBag() {
    $('bagTitle').innerHTML = `${esc(T('bag'))}<span>${Cart.count() ? Cart.count() + (I18N.lang === 'ja' ? '点' : ' items') : ''}</span>`;
    const empty = !Cart.lines.length;
    $('bagEmpty').hidden = !empty; $('bagFoot').hidden = empty;
    $('bagLines').hidden = empty;
    document.querySelector('.bag-stage').style.visibility = empty ? 'hidden' : '';
    $('donateLine').textContent = T('donateLine'); $('donateToggle').textContent = T('seeCandidates');
    $('emptyDonate').textContent = T('donateLine') + ' ' + T('seeCandidates') + ' →';
    marketSelect();
    renderLines(); renderSum(); setBagTab(bagTab === 'fit' && !empty ? 'fit' : 'photo');
    showBagMedia(false);
    $('bagTitle').focus({ preventScroll: true });
  }
  function showBagMedia(fade) {
    const l = Cart.lines.find(x => Cart.key(x) === Cart.sel); if (!l) return;
    const fig = $('bagMedia');
    if (fade && !reduce.matches) { fig.style.transition = 'opacity 220ms linear'; fig.style.opacity = 0; setTimeout(() => { bagMedia = mediaInto(fig, byId[l.id], { contain: true }); fig.style.opacity = 1; }, 200); }
    else bagMedia = mediaInto(fig, byId[l.id], { contain: true });
    fig.dataset.line = Cart.key(l);
  }
  function renderLines() {
    const ul = $('bagLines'); ul.innerHTML = '';
    Cart.lines.forEach(l => {
      const p = byId[l.id], k = Cart.key(l);
      const li = document.createElement('li'); li.className = 'bl' + (k === Cart.sel ? ' sel' : ''); li.tabIndex = 0; li.dataset.key = k;
      li.setAttribute('aria-current', String(k === Cart.sel));
      const inv = Catalog.inventory(p, l.size);
      li.innerHTML = `<div class="bl-thumb"><img src="${esc(Catalog.tex(p.id, p.rackView))}" alt=""></div>
        <div><p class="bl-name"></p><p class="bl-spec"></p><p class="bl-unit"></p>${inv === 0 ? `<p class="bl-stock">Sold out</p>` : ''}</div>
        <div class="bl-right"><span class="bl-total"></span>
          <div class="qty" role="group"><button type="button" class="m" aria-label="${esc(T('qtyMinus'))}">−</button><output></output><button type="button" class="p" aria-label="${esc(T('qtyPlus'))}">＋</button></div>
          <button type="button" class="bl-del">${esc(T('remove'))}</button></div>`;
      li.querySelector('.bl-name').textContent = I18N.name(p);
      li.querySelector('.bl-spec').textContent = [T(l.color), T(l.style), `${T('size')} ${l.size}`].filter(Boolean).join(' / ');
      li.querySelector('.bl-unit').textContent = `${T('unit')} ${yen(p.price)}`;
      li.querySelector('.bl-total').textContent = yen(p.price * l.qty);
      li.querySelector('output').textContent = l.qty;
      li.querySelector('.m').disabled = l.qty <= 1;
      li.querySelector('.p').disabled = inv != null && l.qty >= inv;
      li.querySelector('.m').addEventListener('click', (e) => { e.stopPropagation(); Cart.setQty(k, l.qty - 1); renderLines(); renderSum(); updateBagCount(); });
      li.querySelector('.p').addEventListener('click', (e) => { e.stopPropagation(); Cart.setQty(k, l.qty + 1); renderLines(); renderSum(); updateBagCount(); });
      li.querySelector('.bl-del').addEventListener('click', (e) => { e.stopPropagation(); Cart.remove(k); updateBagCount(); renderBag(); });
      const pick = () => { if (Cart.sel === k) return; Cart.select(k); ul.querySelectorAll('.bl').forEach(x => { x.classList.toggle('sel', x.dataset.key === k); x.setAttribute('aria-current', String(x.dataset.key === k)); }); if (bagTab === 'fit') mountBagFit(); else showBagMedia(true); };
      li.addEventListener('click', pick);
      li.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === li) { e.preventDefault(); pick(); } });
      ul.append(li);
    });
    $('bagTitle').querySelector('span') && ($('bagTitle').querySelector('span').textContent = Cart.count() ? Cart.count() + (I18N.lang === 'ja' ? '点' : ' items') : '');
  }
  function marketSelect() {
    const sel = $('marketSel'); sel.innerHTML = '';
    Catalog.shop.markets.forEach(m => { const o = document.createElement('option'); o.value = m.code; o.textContent = I18N.lang === 'ja' ? m.nameJa : m.nameEn; sel.append(o); });
    sel.value = Market.code;
  }
  $('marketSel').addEventListener('change', (e) => { Market.set(e.target.value); renderSum(); });
  const testMode = () => Catalog.shop.mode === 'test' || Catalog.shop.commerce.provider === 'test';
  /* いまのカートのクーポン判定。テスト版はブラウザ内で、本番は決済開始時に Shopify が判定 */
  function couponNow() {
    const code = Coupon.code; if (!code) return null;
    if (!testMode()) return { pendingShopify: true, code };
    return Coupon.evaluate(code, Cart.subtotal(), Market.code);
  }
  function couponMessage(r) {
    const d = r.def || {};
    switch (r.error) {
      case 'empty': return LL('クーポンコードを入力してください。', 'Please enter a coupon code.');
      case 'not_found': return LL('このクーポンコードは見つかりません。入力内容をご確認ください。', 'We couldn’t find this coupon code. Please check and try again.');
      case 'expired': return LL(`このクーポンは有効期限（${jstDate(Date.parse(d.endsAt))}）が過ぎています。`, `This coupon expired on ${jstDate(Date.parse(d.endsAt))}.`);
      case 'not_started': return LL(`このクーポンは${jstDate(Date.parse(d.startsAt))}から使えます。`, `This coupon can be used from ${jstDate(Date.parse(d.startsAt))}.`);
      case 'market': return LL('このクーポンは、選んでいる配送先では使えません。', 'This coupon can’t be used for the selected destination.');
      case 'min_subtotal': return LL(`商品小計${yen(d.minSubtotalJPY)}以上で使えます（あと${yen(r.short)}）。`, `Available on merchandise subtotals of ${yen(d.minSubtotalJPY)} or more (${yen(r.short)} to go).`);
      case 'empty_cart': return LL('カートに商品を入れてから適用してください。', 'Add an item before applying a coupon.');
      case 'coupon_rejected': return LL('このクーポンは決済サービス側で使えないと判定されました。削除してから進んでください。', 'The checkout service declined this coupon. Remove it to continue.');
      default: return LL('クーポンを確認できませんでした。', 'We couldn’t check this coupon.');
    }
  }
  let couponNote = null;      // 直近の適用操作の結果（エラー表示用）
  function renderCoupon() {
    const box = $('couponBox'); if (!box) return;
    const r = couponNow();
    const lab = (d) => d ? esc(I18N.lang === 'ja' ? d.labelJa : d.labelEn) : '';
    if (r && (r.ok || r.pendingShopify || r.error)) {
      const ok = r.ok || r.pendingShopify;
      box.innerHTML = `<p class="coupon-label">${esc(LL('クーポン', 'Coupon'))}</p>
        <div class="coupon-applied ${ok ? '' : 'warn'}"><span class="coupon-code">${esc(r.code)}</span>
          <span class="coupon-state">${r.ok ? `${esc(LL('適用中', 'Applied'))} · ${lab(r.def)} <strong>−${yen(r.amount)}</strong>` : r.pendingShopify ? esc(LL('決済画面で適用されます（割引額は決済サービスが確定）', 'Applied at checkout (the checkout service confirms the amount)')) : esc(LL('条件を満たしていないため、適用されていません', 'Not applied — conditions not met'))}</span>
          <button type="button" class="link" id="couponRemove">${esc(LL('削除', 'Remove'))}</button></div>
        ${r.error ? `<p class="coupon-msg err" role="alert">${esc(couponMessage(r))}</p>` : (couponNote && couponNote.error ? `<p class="coupon-msg err" role="alert">${esc(couponMessage(couponNote))}</p>` : '')}`;
      $('couponRemove').addEventListener('click', () => { Coupon.clear(); couponNote = null; renderSum(); $('couponInput')?.focus(); });
      return;
    }
    const keep = $('couponInput') ? $('couponInput').value : '';
    box.innerHTML = `<label class="coupon-label" for="couponInput">${esc(LL('クーポンコード', 'Coupon code'))}</label>
      <form class="coupon-form" id="couponForm" novalidate>
        <input id="couponInput" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="40" placeholder="${esc(LL('例：GRJD10', 'e.g. GRJD10'))}" aria-describedby="couponMsg">
        <button type="submit" class="btn btn-line" id="couponApply">${esc(LL('適用', 'Apply'))}</button>
      </form>
      <p class="coupon-msg ${couponNote && couponNote.error ? 'err' : 'muted'}" id="couponMsg" role="${couponNote && couponNote.error ? 'alert' : 'status'}">${couponNote && couponNote.error ? esc(couponMessage(couponNote)) : (testMode() ? esc(LL('テスト用：GRJD10 / WELCOME1000（¥15,000以上）/ JAPAN500（日本のみ）/ AUTUMN2026（期限切れ）', 'Test codes: GRJD10 / WELCOME1000 (¥15,000+) / JAPAN500 (Japan only) / AUTUMN2026 (expired)')) : '')}</p>`;
    $('couponInput').value = keep;
    $('couponForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const code = $('couponInput').value;
      if (!testMode()) { if (Coupon.norm(code)) { Coupon.set(code); couponNote = null; } else couponNote = { error: 'empty' }; renderSum(); return; }
      const res = Coupon.evaluate(code, Cart.subtotal(), Market.code);
      if (res.ok) { Coupon.set(res.code); couponNote = null; renderSum(); $('couponRemove')?.focus(); }
      else { couponNote = res; renderSum(); const i = $('couponInput'); i.focus(); i.select(); }
    });
  }
  function renderSum() {
    const m = Market.current;
    const sub = Cart.subtotal();
    const r = couponNow();
    const disc = r && r.ok ? r.amount : 0;
    const ship = testMode() ? m.testShipping : null;       // 本番の送料は決済画面で配送先から確定
    renderCoupon();
    $('bagSum').innerHTML = `<dt>${esc(LL('商品小計（割引前）', 'Merchandise subtotal (before discount)'))}</dt><dd id="sumSub">${yen(sub)}</dd>
      ${disc ? `<dt>${esc(LL('割引', 'Discount'))}（${esc(r.code)}）</dt><dd class="disc" id="sumDisc">−${yen(disc)}</dd>` : ''}
      <dt>${esc(T('shippingLine'))}（${esc(I18N.lang === 'ja' ? m.nameJa : m.nameEn)}${ship != null ? esc(LL('・テスト用の仮送料', ' · test placeholder')) : ''}）</dt><dd id="sumShip">${ship != null ? yen(ship) : esc(LL('決済画面で確定', 'Calculated at checkout'))}</dd>
      <dt>${esc(LL('支払い総額', 'Total'))}</dt><dd class="grand" id="sumTotal">${yen(sub - disc + (ship || 0))}${ship != null ? '' : ' +'}</dd>
      <dt></dt><dd class="muted" style="font-size:11px">${esc(T('checkoutCurrency'))}: ${esc(m.checkoutCurrency || T('notSet'))}${disc ? ' · ' + esc(LL('寄付は割引後の商品代金が基準', 'Donation is based on merchandise after discount')) : ''}</dd>`;
    // スマホでは下部の購入欄が固定表示。その高さだけ余白を取り、クーポン欄が隠れないようにする
    requestAnimationFrame(() => { const f = $('bagFoot'); if (f && !f.hidden) $('bag').style.setProperty('--footH', f.offsetHeight + 'px'); });
    $('bagMethods').textContent = `${T('methods')}: ` + m.methods.map(x => Commerce.METHODS[x][I18N.lang]).join(' · ');
    $('bagCheckout').textContent = T('checkout');
  }
  $('donateToggle').addEventListener('click', () => {
    const panel = $('donatePanel'), open = panel.hidden;
    panel.hidden = !open; $('donateToggle').setAttribute('aria-expanded', String(open));
    if (open) panel.innerHTML = candidatesHtml(true);
  });
  function currentMonth() { const m = Catalog.shop.donation.months; return Object.keys(m).sort().pop(); }
  function candidatesHtml(short) {
    const cs = Catalog.shop.donation.months[currentMonth()].candidates;
    return `<p>${esc(T('donateLong'))}</p><p>${esc(T('donateCost'))}</p>
      <p class="muted">${esc(T('candidatesProposal'))} — ${esc(currentMonth())}</p>
      <ul class="cand">${cs.map(c => `<li><strong>${esc(I18N.lang === 'ja' ? c.nameJa : c.nameEn)}</strong><span>${esc(I18N.lang === 'ja' ? c.aboutJa : c.aboutEn)}</span><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(T('officialSite'))} ↗</a></li>`).join('')}</ul>
      ${short ? `<p><a href="#donation">${esc(T('donateHow'))} →</a></p>` : ''}`;
  }
  $('bagCheckout').addEventListener('click', async () => {
    if (!Cart.lines.length) return;
    const btn = $('bagCheckout'); if (btn.disabled) return; btn.disabled = true;
    let r;
    try { r = await Commerce.startCheckout(); } catch (e) { r = { error: 'cart_failed' }; }
    btn.disabled = false;
    if (r.redirected) return;
    if (r.error === 'coupon_rejected') { couponNote = { error: 'coupon_rejected' }; renderSum(); $('couponBox').scrollIntoView({ block: 'center' }); return; }
    if (r.error) { couponNote = null; alert(LL('決済画面を開けませんでした。時間をおいてもう一度お試しください。', 'We couldn’t open checkout. Please try again later.')); return; }
    go('#checkout');
  });

  /* ================= テスト用チェックアウト ================= */
  function renderCheckout() {
    const pl = Commerce.readCheckout();
    const sum = $('coSummary'), form = $('coPay');
    if (!pl) { sum.innerHTML = `<p>${esc(T('empty'))}</p>`; form.innerHTML = ''; return; }
    const m = Catalog.shop.markets.find(x => x.code === pl.market);
    const nm = (id) => fullName(byId[id]);
    sum.innerHTML = `<table><thead><tr><th>${I18N.lang === 'ja' ? '商品' : 'Item'}</th><th>${esc(T('size'))}</th><th class="r">${I18N.lang === 'ja' ? '数量' : 'Qty'}</th><th class="r">${esc(T('unit'))}</th><th class="r">${I18N.lang === 'ja' ? '小計' : 'Line'}</th></tr></thead>
      <tbody>${pl.lines.map(l => `<tr data-variant="${esc(l.merchandiseId)}"><td>${esc(nm(l.productId))}<br><span class="muted" style="font-size:11px">${esc([T(l.color), T(l.style)].join(' / '))} · ${esc(l.merchandiseId)}</span></td><td>${esc(l.size)}</td><td class="r">${l.quantity}</td><td class="r">${yen(l.unitPriceJPY)}</td><td class="r">${yen(l.unitPriceJPY * l.quantity)}</td></tr>`).join('')}
      <tr><td colspan="4">${esc(LL('商品小計（割引前）', 'Merchandise subtotal (before discount)'))}</td><td class="r" id="coSub">${yen(pl.subtotalJPY)}</td></tr>
      ${pl.discountJPY ? `<tr><td colspan="4">${esc(LL('割引', 'Discount'))}（${esc(pl.discountCodes.join(', '))}）</td><td class="r disc" id="coDisc">−${yen(pl.discountJPY)}</td></tr>` : ''}
      <tr><td colspan="4">${esc(T('shippingLine'))} — ${esc(I18N.lang === 'ja' ? m.nameJa : m.nameEn)} <span class="muted">（${I18N.lang === 'ja' ? 'テスト用の仮送料' : 'test placeholder'}）</span></td><td class="r">${yen(m.testShipping)}</td></tr>
      <tr class="tot"><td colspan="4">${esc(LL('支払い総額', 'Total'))}</td><td class="r" id="coTotal">${yen(pl.subtotalJPY - (pl.discountJPY || 0) + m.testShipping)}</td></tr></tbody></table>
      <p class="muted" style="font-size:12px">${esc(T('checkoutCurrency'))}: ${esc(pl.currency || (T('notSet') + ' → JPY (test)'))}</p>`;
    const methods = m.methods;
    const cardBrands = methods.filter(x => x === 'visa' || x === 'mastercard');
    const L = (ja, en) => I18N.lang === 'ja' ? ja : en;
    form.innerHTML = `
      <fieldset><legend>${esc(T('payWith'))}</legend>
        ${cardBrands.length ? `<label><input type="radio" name="pm" value="card" checked> ${cardBrands.map(b => Commerce.METHODS[b].en).join(' / ')}</label>` : ''}
        ${methods.includes('paypal') ? `<label><input type="radio" name="pm" value="paypal"> PayPal</label>` : ''}
        ${methods.includes('paypay') ? `<label><input type="radio" name="pm" value="paypay"> PayPay</label>` : ''}
        ${methods.includes('konbini') ? `<label><input type="radio" name="pm" value="konbini"> ${esc(Commerce.METHODS.konbini[I18N.lang])}</label>` : ''}
        <p class="hint">${esc(L('この配送先で使えない手段は表示していません。', 'Methods not available for this destination are hidden.'))}</p>
      </fieldset>
      <fieldset id="coCard"><legend>${esc(T('testCard'))}</legend>
        <select id="coCardSel">${Commerce.TEST_CARDS.filter(c => cardBrands.includes(c.brand)).map(c => `<option value="${c.id}">${Commerce.METHODS[c.brand].en} •••• ${c.last4} — ${L('発行国', 'issued in')} ${c.issuer}${c.issuer !== 'JP' ? L('（海外発行）', ' (foreign-issued)') : ''}${c.result === 'decline' ? L('・拒否される', ' · will decline') : ''}</option>`).join('')}</select>
        <p class="hint">${esc(L('テスト用のカードを選ぶだけです。カード番号は入力・保存しません。', 'Pick a test card. No card number is entered or stored.'))}</p>
      </fieldset>
      <fieldset><legend>${esc(L('連絡先（テスト受信箱）', 'Contact (test inbox)'))}</legend>
        <input type="email" id="coEmail" value="buyer@example.test" autocomplete="off">
        <p class="hint">${esc(L('実際のメールは送りません。投票リンクはこのプレビューのテスト受信箱に届きます。', 'No real email is sent. The voting link appears in this preview’s test inbox.'))}</p>
      </fieldset>
      <p class="err" id="coErr" role="alert"></p>
      <button type="submit" class="btn btn-light btn-block" id="coSubmit">${esc(T('payNow'))}</button>
      <button type="button" class="back" data-back-bag>${esc(L('← バッグに戻る', '← Back to bag'))}</button>`;
    const sync = () => { const v = form.querySelector('[name=pm]:checked')?.value; $('coCard').hidden = v !== 'card'; $('coSubmit').textContent = v === 'konbini' ? T('payPending') : T('payNow'); };
    form.querySelectorAll('[name=pm]').forEach(r => r.addEventListener('change', sync)); sync();
    form.querySelector('[data-back-bag]').addEventListener('click', () => go('#bag', true));
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = $('coSubmit'); if (btn.disabled) return; btn.disabled = true;     // 二重送信防止
      const method = form.querySelector('[name=pm]:checked').value;
      const card = method === 'card' ? Commerce.TEST_CARDS.find(c => c.id === $('coCardSel').value) : null;
      const email = $('coEmail').value || 'buyer@example.test';
      const buyer = previewBuyer(email);
      const res = Server.createOrder(pl, method, { card, email, collectionBuyer: buyer.key });
      if (res.error) { $('coErr').textContent = res.error === 'declined' ? T('declined') : res.error; btn.disabled = false; return; }
      const o = res.order;
      if (o.collectionBuyer === buyer.key) ss.set('grjd.collection.buyer', buyer);
      if (method !== 'konbini') { const w = await Server.webhook({ id: 'evt_' + o.id + '_paid', type: 'payment.paid', orderId: o.id }); if (w.token) ss.set('grjd.vote.' + o.id, w.token); }
      Cart.clear(); Coupon.clear(); couponNote = null; updateBagCount();
      try { sessionStorage.removeItem('grjd.checkout'); } catch (_) {}
      go('#order-' + o.id, true);
    };
    $('coTitle').focus({ preventScroll: true });
  }

  // Local test checkout. A fresh identity never inherits orders by entering an email.
  function previewBuyer(email) {
    let buyer = ss.get('grjd.collection.buyer');
    const normalized = email.trim().toLowerCase();
    if (!buyer || buyer.email !== normalized) {
      buyer = { email: normalized, key: crypto.randomUUID() };

    }
    return buyer;
  }
  function ownedProducts() {
    const buyer = ss.get('grjd.collection.buyer');
    const owned = new Set();
    if (!buyer || Catalog.shop.mode !== 'test' || Catalog.shop.commerce.provider !== 'test') return owned;
    for (const o of Object.values(Server.db.orders)) {
      if (o.collectionBuyer !== buyer.key || o.status !== 'paid' || o.refunded >= Commerce.netMerch(o)) continue;
      for (const line of o.lines) if (byId[line.productId]) owned.add(line.productId);
    }
    return owned;
  }
  function updateCollectionLink() {
    $('myRackLink').textContent = I18N.lang === 'ja' ? 'マイラック' : 'My Rack';
  }
  function renderCollection() {
    const owned = ownedProducts(), ja = I18N.lang === 'ja';
    const box = $('collectionBody');
    const heading = '<h1 id="collectionTitle" class="co-title" tabindex="-1">' + (ja ? 'マイラック' : 'My Rack') + '</h1>';
    const back = '<p><a href="#">' + esc(T('backToRack')) + '</a></p>';
    if (!owned.size) {
      box.innerHTML = heading + '<p>' + (ja ? '購入者の方は、入金確定後にラックを開けます。' : 'Your rack opens after a confirmed purchase.') + '</p>' + back;
    } else {
      const slots = allProducts.map(p => owned.has(p.id)
        ? '<li><a href="#item-' + esc(p.id) + '"><img src="catalog/' + esc(p.collectionImage || ('collection/' + p.id + '.webp')) + '" alt=""><span>' + esc(fullName(p)) + '</span></a></li>'
        : '<li class="unowned" aria-label="' + (ja ? '未所持' : 'Uncollected') + '"><span aria-hidden="true">?</span></li>');
      box.innerHTML = heading + '<p>' + owned.size + ' / ' + allProducts.length + (ja ? ' 着をコレクション' : ' collected') + '</p><ul class="personal-rail">' + slots.join('') + '</ul>' + back;
      // 狭い画面では、最初に掛かっている服がレールの中央に来るように送る。
      const rail = box.querySelector('.personal-rail'), first = rail.querySelector('a');
      if (first) {
        const r = rail.getBoundingClientRect(), li = first.parentElement.getBoundingClientRect();
        rail.scrollLeft = Math.max(0, li.left - r.left + rail.scrollLeft - (r.width - li.width) / 2);
      }
    }
    $('collectionTitle').focus({ preventScroll: true });
  }
  /* ================= 注文完了（その場で寄付先に投票） ================= */
  function renderDone(id) {
    const d = Server.db; const o = d.orders[id];
    const box = $('doneBody');
    if (!o) { box.innerHTML = `<p>${esc(T('voteInvalid'))}</p>`; return; }
    const title = o.status === 'paid' ? T('paid') : o.status === 'pending' ? T('pending') : o.status === 'refunded' ? LL('返金済みのご注文', 'Refunded order') : o.status === 'expired' ? LL('お支払い期限切れ', 'Payment period ended') : o.status;
    box.innerHTML = `<p class="test-banner">${esc(T('testBanner'))}</p>
      <h1 class="co-title" id="doneTitle" tabindex="-1">${esc(title)}</h1>
      <p class="done-meta">${esc(T('orderNo'))}: <strong>${esc(o.id)}</strong> · <span class="status-chip ${esc(o.status)}">${esc(o.status)}</span> · ${esc(o.method)}${o.card ? ` (${esc(o.card.brand)} •••• ${esc(o.card.last4)}, ${esc(o.card.issuer)})` : ''}</p>
      ${o.status === 'pending' ? `<div class="note-box"><h3>${esc(LL('コンビニでのお支払い', 'Pay at a convenience store'))}</h3><p>${esc(LL('受付番号', 'Payment number'))}: ${esc(o.slip)}</p>
        <button type="button" class="btn btn-line" id="doneRecord">${esc(T('recordPayment'))}</button></div>` : ''}
      <section class="done-vote" id="doneVote" aria-labelledby="doneVoteTitle"></section>
      <details class="done-order"><summary>${esc(LL('ご注文の内容', 'Order details'))}</summary>
      <table class="tbl"><tbody>${o.lines.map(l => `<tr><td>${esc(fullName(byId[l.productId]))}</td><td>${esc(l.size)}</td><td class="r">×${l.quantity}</td><td class="r">${yen(l.unitPriceJPY * l.quantity)}</td></tr>`).join('')}
      <tr><td colspan="3">${esc(LL('商品小計（割引前）', 'Merchandise subtotal (before discount)'))}</td><td class="r">${yen(o.subtotal)}</td></tr>
      ${o.discount ? `<tr><td colspan="3">${esc(LL('割引', 'Discount'))}（${esc((o.discountCodes || []).join(', '))}）</td><td class="r">−${yen(o.discount)}</td></tr>` : ''}
      <tr><td colspan="3">${esc(T('shippingLine'))} (test)</td><td class="r">${yen(o.shipping)}</td></tr><tr><td colspan="3"><strong>${esc(LL('支払い総額', 'Total'))}</strong></td><td class="r"><strong>${yen(o.total)}</strong></td></tr></tbody></table></details>
      ${ownedProducts().size ? '<p><a class="btn btn-line" href="#collection">' + esc(LL('マイラックを見る', 'Open my rack')) + '</a></p>' : ''}
      <p><a href="#">${esc(T('backToRack'))}</a></p>`;
    renderDoneVote(o.id);
    const rec = $('doneRecord');
    if (rec) rec.addEventListener('click', async () => {
      const w = await Server.webhook({ id: 'evt_' + o.id + '_paid', type: 'payment.paid', orderId: o.id });
      if (w.token) ss.set('grjd.vote.' + o.id, w.token);
      renderDone(id);
    });
    $('doneTitle').focus({ preventScroll: true });
  }
  function renderDoneVote(orderId, flash) {
    const sec = $('doneVote'); if (!sec) return;
    const st = Server.voteState(orderId);
    const token = ss.get('grjd.vote.' + orderId);
    const month = st.month || currentMonth();
    const cs = (Catalog.shop.donation.months[month] || Catalog.shop.donation.months[currentMonth()]).candidates;
    const deadline = Server.deadlineOf(month);
    const canVote = st.state === 'open' && !!token;
    const chosen = st.state === 'voted' ? st.candidateId : null;
    const nm = (c) => I18N.lang === 'ja' ? c.nameJa : c.nameEn;
    const msg = {
      open: token ? LL(`寄付先を1つ選んで「投票する」を押してください。1注文につき1票、締切は${jstDate(deadline, true)}です。`, `Choose one organization and press “Vote”. One vote per order; voting closes ${jstDate(deadline, true)}.`)
                  : LL('このご注文の投票は、ご案内メールのリンクから行えます。', 'You can vote for this order from the link in your email.'),
      not_paid: LL('コンビニでのお支払いが確認されると、この画面（またはご案内メール）から投票できます。', 'Once your convenience-store payment is confirmed, you can vote here or from the link in your email.'),
      voted: chosen ? LL(`投票済みです：「${nm(cs.find(c => c.id === chosen) || { nameJa: chosen, nameEn: chosen })}」に投票しました。`, `Vote recorded: “${nm(cs.find(c => c.id === chosen) || { nameJa: chosen, nameEn: chosen })}”.`) : '',
      expired: LL(`投票期間（${jstDate(deadline, true)}まで）は終了しました。`, `Voting closed on ${jstDate(deadline, true)}.`),
      refunded: LL('返金済みのご注文のため、投票はできません。', 'This order was refunded, so it can’t be used to vote.'),
      order_expired: LL('お支払い期限が過ぎたため、このご注文では投票できません。', 'The payment period for this order ended, so it can’t be used to vote.'),
      order_cancelled: LL('キャンセルされたご注文のため、投票はできません。', 'This order was cancelled, so it can’t be used to vote.'),
      invalid: T('voteInvalid'),
    }[st.state] || '';
    const tone = st.state === 'voted' ? 'ok' : (st.state === 'open' ? '' : 'wait');
    sec.innerHTML = `<h2 id="doneVoteTitle">${esc(LL('寄付先に投票', 'Vote for the donation'))} <span class="opt">${esc(LL('任意', 'optional'))}</span></h2>
      <p class="muted">${LL('毎月の売り上げの10%を寄付｜画像はイメージ','10% of monthly sales · Illustrative images')}</p>
      <p class="vote-state ${tone}" id="doneVoteState" role="status" tabindex="-1">${flash ? esc(T('voteDone')) + ' ' : ''}${esc(msg)}</p>
      <ul class="pick-list" id="doneVoteList">${cs.map(c => `<li class="${chosen === c.id ? 'chosen' : ''}" data-c="${esc(c.id)}">
          <div class="pl-text"><strong>${esc(nm(c))}</strong><span>${esc(I18N.lang === 'ja' ? c.aboutJa : c.aboutEn)}</span><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(T('officialSite'))} ↗</a></div>
          ${canVote ? `<button type="button" class="pick-btn" aria-pressed="false" aria-label="${esc(nm(c))}${esc(LL('を選ぶ', ' — choose'))}">${esc(LL('選ぶ', 'Choose'))}</button>` : chosen === c.id ? `<span class="pick-mark">${esc(LL('投票済み', 'Voted'))}</span>` : ''}
        </li>`).join('')}</ul>
      ${canVote ? `<p class="err" id="doneVoteErr" role="alert"></p><button type="button" class="btn btn-light btn-block" id="doneVoteSubmit" disabled>${esc(LL('投票する', 'Vote'))}</button>
        <p class="muted small">${esc(LL('選んだ後は変更できません。投票しなくても、お買い物や配送には影響しません。', 'Votes can’t be changed afterwards. Not voting doesn’t affect your order or delivery.'))}</p>` : ''}
      <p class="small"><a href="#donation">${esc(T('donateHow'))} →</a></p>`;
    if (!canVote) { if (flash) $('doneVoteState').focus({ preventScroll: false }); return; }
    let pick = null;
    sec.querySelectorAll('.pick-btn').forEach(b => b.addEventListener('click', () => {
      pick = b.closest('li').dataset.c;
      sec.querySelectorAll('#doneVoteList li').forEach(li => {
        const on = li.dataset.c === pick; li.classList.toggle('sel', on);
        const bb = li.querySelector('.pick-btn'); bb.setAttribute('aria-pressed', String(on)); bb.textContent = on ? LL('選択中', 'Selected') : LL('選ぶ', 'Choose');
      });
      $('doneVoteSubmit').disabled = false; $('doneVoteErr').textContent = '';
    }));
    $('doneVoteSubmit').addEventListener('click', async () => {
      if (!pick) { $('doneVoteErr').textContent = LL('候補を1つ選んでください。', 'Please choose one organization.'); return; }
      const btn = $('doneVoteSubmit'); btn.disabled = true;                // 二重送信防止
      const r = await Server.vote(token, pick);
      if (r.ok || r.error === 'used') { renderDoneVote(orderId, r.ok); return; }
      if (r.error === 'not_paid' || r.error === 'expired' || r.error === 'refunded') { renderDoneVote(orderId); return; }
      $('doneVoteErr').textContent = r.error === 'invalid_candidate' ? LL('この候補は選べません。', 'This organization can’t be chosen.') : T('voteInvalid');
      btn.disabled = false;
    });
  }

  /* ================= 投票 ================= */
  async function renderVote(token) {
    const box = $('voteBody');
    const L = (ja, en) => I18N.lang === 'ja' ? ja : en;
    const chk = await Server.checkToken(token);
    const month = chk.month || currentMonth();
    const cs = (Catalog.shop.donation.months[month] || Catalog.shop.donation.months[currentMonth()]).candidates;
    const err = { invalid: T('voteInvalid'), used: T('voteUsed'), not_paid: T('voteNotPaid'), expired: T('voteExpired'), refunded: T('voteRefunded') };
    box.innerHTML = `<p class="test-banner">${esc(T('testBanner'))}</p>
      <h1 class="co-title" id="voteTitle" tabindex="-1">${esc(T('voteTitle'))} — ${esc(month)}</h1>
      <p>${esc(T('donateLong'))}</p>
      ${chk.ok ? `<form id="voteForm"><ul class="vote-list giveVote">${cs.map(c => `<li data-c="${esc(c.id)}"><label><input type="radio" name="c" value="${esc(c.id)}"><span><strong>${esc(I18N.lang === 'ja' ? c.nameJa : c.nameEn)}</strong><br><span class="muted">${esc(I18N.lang === 'ja' ? c.aboutJa : c.aboutEn)}</span><br><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(T('officialSite'))} ↗</a></span></label></li>`).join('')}</ul>
        <p class="err" id="voteErr" role="alert"></p>
        <button type="submit" class="btn btn-light" id="voteSubmit">${esc(T('voteSubmit'))}</button></form>`
        : `<div class="note-box"><p>${esc(err[chk.error] || T('voteInvalid'))}</p></div>`}
      <p class="muted" style="font-size:12px">${esc(T('voteOptional'))} ${esc(L('候補は提案段階です（掲載条件を確認中）。', 'Candidates are proposals (listing terms being confirmed).'))}</p>
      <p><a href="#donation">${esc(T('donateHow'))} →</a></p>`;
    const f = $('voteForm');
    if (f) f.onsubmit = async (e) => {
      e.preventDefault();
      const c = f.querySelector('[name=c]:checked'); if (!c) { $('voteErr').textContent = L('候補を選んでください。', 'Please choose an organization.'); return; }
      $('voteSubmit').disabled = true;
      const r = await Server.vote(token, c.value);
      if (r.ok) { box.querySelector('#voteForm').outerHTML = `<div class="note-box" id="voteDone"><p>${esc(T('voteDone'))}</p></div>`; }
      else { $('voteErr').textContent = err[r.error] || r.error; $('voteSubmit').disabled = r.error !== 'invalid_candidate'; }
    };
    $('voteTitle').focus({ preventScroll: true });
  }

  /* ================= 寄付の説明（誰でも閲覧） ================= */
  function renderDonation() {
    const L = (ja, en) => I18N.lang === 'ja' ? ja : en;
    const month = currentMonth();
    const tally = Server.tally(month);
    const cs = Catalog.shop.donation.months[month].candidates;
    const reps = Object.values(Server.db.reports || {});
    $('donationBody').innerHTML = `<h1 id="donTitle" tabindex="-1">${L('毎月の売り上げの<em>10%</em>を寄付','<em>10%</em> of monthly sales')}</h1>
      <h2 class="giveH">${L('寄付先を選ぶ','Choose a cause')}</h2>
      <div class="giveGrid">${cs.map((c,i)=>`<button class="giveCard" type="button" data-c="${esc(c.id)}" aria-pressed="false">
      <small>0${i+1}　${L(['動物愛護','教育支援','災害支援'][i],['Animal welfare','Education','Disaster relief'][i])}</small>
      <strong>${esc(L(c.nameJa.replace(/^公益財団法人 |^認定NPO法人/,''),({jspca:'JSPCA',katariba:'Katariba',pwj:'Peace Winds Japan'})[c.id]||c.nameEn))}</strong>
      <b>${L('選ぶ →','Choose →')}</b></button>`).join('')}</div>
      <div id="giveInfo" aria-live="polite"></div>
      <p class="giveNote">${L('候補案・画像はイメージ｜投票は購入後に1回','Proposed recipients · Illustrative images · One vote per paid order')}</p>
      <details class="giveMore"><summary>${L('寄付の仕組み・活動報告','How it works & reports')}</summary>
      <p>${esc(T("donateCost"))}</p>
      <div class="note-box"><h3>${esc(L('集計方法（初期案・開始前に確定）', 'How it is calculated (draft, to be confirmed before launch)'))}</h3>
        <ul style="margin:0;padding-left:1.2em;font-size:13px">
          <li>${esc(L('対象：日本時間の暦月に入金・売上確定した商品代金（税抜）。値引き・返金を反映。送料・別徴収の税・関税は含めません。', 'Basis: merchandise sales confirmed in each calendar month (JST), excluding tax, after discounts and refunds. Shipping, separately collected taxes and duties are excluded.'))}</li>
          <li>${esc(L('月全体で10%を計算。円未満は翌月へ繰り越します。', '10% is calculated on the whole month; fractions of a yen carry over.'))}</li>
          <li>${esc(L('投票：お支払いが確認された注文につき1票（複数点でも1票）。締めは翌月7日 23:59 JST（案）。', 'Voting: one vote per paid order (even with several items). Closes on the 7th of the following month, 23:59 JST (draft).'))}</li>
          <li>${esc(L('最多票の1団体へ。同票は等分。有効票0で対象売上がある月は候補へ等分。', 'The top organization receives the donation; ties split equally; if no valid votes, split equally among candidates.'))}</li>
          <li>${esc(L('月次の報告：対象月・対象額・10%相当額・有効票・選定先・送金額・送金日（集計中／送金待ち／送金済み）。', 'Monthly report: month, eligible sales, 10% amount, valid votes, recipient, amount sent and date (counting / awaiting transfer / transferred).'))}</li>
        </ul></div>
      <h2 style="font-size:14px;letter-spacing:.14em">${esc(T('candidatesProposal'))} — ${esc(month)}</h2>
      <ul class="cand">${cs.map(c => `<li><strong>${esc(I18N.lang === 'ja' ? c.nameJa : c.nameEn)}</strong><span>${esc(I18N.lang === 'ja' ? c.aboutJa : c.aboutEn)}</span><a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(T('officialSite'))} ↗</a> <span class="muted">${esc(T('publicTally'))}: ${tally[c.id] || 0}（${esc(T('statusCollecting'))}・test）</span></li>`).join('')}</ul>

      <h2 style="font-size:14px;letter-spacing:.14em;margin-top:26px">${esc(L('活動報告', 'Reports'))}</h2>
      ${reps.length ? `<table class="tbl"><thead><tr><th>${L('対象月', 'Month')}</th><th class="r">${L('対象額', 'Eligible')}</th><th class="r">10%</th><th>${L('選定先', 'Recipient')}</th><th>${L('状態', 'Status')}</th></tr></thead><tbody>${reps.map(r => `<tr><td>${esc(r.month)} (test)</td><td class="r">${yen(r.eligible)}</td><td class="r">${yen(r.amount)}</td><td>${esc(r.recipients.map(x => x.id + ' ' + yen(x.amount)).join(', ') || '—')}</td><td>${esc(r.status === 'awaiting_transfer' ? T('statusAwaiting') : r.status)}</td></tr>`).join('')}</tbody></table>` : `<p class="muted">${esc(L('寄付は開始前です。実施後に送金額・日付・結果を掲載します。', 'Donations have not started yet. Amounts, dates and results will be posted once they begin.'))}</p>`}
      </details>      <p><button type="button" class="back" data-back-home>${esc(T('backToRack'))}</button></p>`;
    const cards = $('donationBody').querySelectorAll('.giveCard');
    cards.forEach((btn,i)=>btn.onclick=()=>{
      const c=cs[i];
      cards.forEach(b=>{
        b.setAttribute('aria-pressed',String(b===btn));
        b.querySelector('b').textContent=b===btn?L('✓ 選択中','✓ Selected'):L('選ぶ →','Choose →');
      });
      $('giveInfo').innerHTML=`<strong>${esc(L(c.nameJa,c.nameEn))}</strong> · <a href="${esc(c.url)}" target="_blank" rel="noopener">${esc(T('officialSite'))} ↗</a><br>${esc(L(c.aboutJa,c.aboutEn))}<br>${L('プレビューのため票は入りません。','Preview only. No vote recorded.')}`;
    });
    $('donationBody').querySelector('[data-back-home]').addEventListener('click', goBack);
    $('donTitle').focus({ preventScroll: true });
  }

  /* ================= テスト管理 ================= */
  function renderLab() {
    const d = Server.db; const L = (ja, en) => I18N.lang === 'ja' ? ja : en;
    const month = currentMonth();
    const orders = Object.values(d.orders).sort((a, b) => b.createdAt - a.createdAt);
    $('labBody').innerHTML = `<p class="test-banner">${esc(L('テスト管理 — 架空注文だけを扱います。実購入とは別の環境です。', 'Test admin — fictional orders only, separate from real purchases.'))}</p>
      <h1 class="co-title" id="labTitle" tabindex="-1">${esc(T('testAdmin'))}</h1>
      <table class="tbl" id="labOrders"><thead><tr><th>${L('注文', 'Order')}</th><th>${L('状態', 'Status')}</th><th>${L('方法', 'Method')}</th><th class="r">${L('商品', 'Items')}</th><th>${L('投票', 'Vote')}</th><th>${L('操作', 'Actions')}</th></tr></thead><tbody>
      ${orders.map(o => `<tr data-o="${esc(o.id)}"><td>${esc(o.id)}<br><span class="muted">${esc(o.month || '—')}</span></td><td><span class="status-chip ${esc(o.status)}">${esc(o.status)}</span></td><td>${esc(o.method)}</td><td class="r">${yen(o.subtotal)}</td><td>${d.votes[o.id] ? esc(d.votes[o.id].candidateId + (d.votes[o.id].void ? ' (void)' : '')) : '—'}</td>
        <td><div class="lab-actions">
          <button data-a="paid">${L('入金/確定通知', 'Paid event')}</button>
          <button data-a="dup">${L('同じ通知をもう一度', 'Duplicate event')}</button>
          <button data-a="refund.partial">${L('一部返金 ¥5,000', 'Partial refund ¥5,000')}</button>
          <button data-a="refund.full">${L('全額返金', 'Full refund')}</button>
          <button data-a="payment.expired">${L('未入金で期限切れ', 'Expire unpaid')}</button>
          <button data-a="race">${L('同じリンクで同時に2票', 'Two votes at once')}</button>
        </div></td></tr>`).join('') || `<tr><td colspan="6" class="muted">${L('まだ注文はありません。', 'No orders yet.')}</td></tr>`}
      </tbody></table>
      <h2 style="font-size:14px;margin-top:24px">${esc(T('testInbox'))}</h2>
      <div class="log">${d.inbox.map(m => `${new Date(m.at).toISOString()} → ${esc(m.to)} ${esc(m.orderId)} <a href="${esc(m.link)}">${esc(m.link.slice(0, 18))}…</a>`).join('<br>') || '—'}</div>
      <h2 style="font-size:14px;margin-top:24px">${L('月締め', 'Month close')} ${esc(month)}</h2>
      <p class="muted" style="font-size:12px">${L('公開されるのは団体別の集計のみ。', 'Only per-organization totals are public.')} ${esc(JSON.stringify(Server.tally(month)))}</p>
      <div class="lab-actions"><button id="labClose">${L('この月を締めて寄付額を計算', 'Close this month and compute')}</button> <button id="labReset">${L('テストデータを消去', 'Reset test data')}</button></div>
      <pre class="log" id="labReport">${esc(d.reports[month] ? JSON.stringify(d.reports[month], null, 2) : '')}</pre>
      <h2 style="font-size:14px;margin-top:24px">Log</h2>
      <div class="log">${d.log.map(l => `${new Date(l.at).toISOString()} ${esc(l.msg)}`).join('<br>')}</div>
      <p><button type="button" class="back" data-back-home>${esc(T('backToRack'))}</button></p>`;
    const body = $('labBody');
    body.querySelector('[data-back-home]').addEventListener('click', goBack);
    body.querySelectorAll('[data-o]').forEach(tr => tr.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', async () => {
      const id = tr.dataset.o, a = b.dataset.a;
      if (a === 'paid' || a === 'dup') await Server.webhook({ id: 'evt_' + id + '_paid', type: 'payment.paid', orderId: id });
      else if (a === 'race') {
        const msg = Server.db.inbox.find(m => m.orderId === id);
        if (msg) { const tok = msg.link.slice(6); const r = await Promise.all([Server.vote(tok, 'jspca'), Server.vote(tok, 'katariba')]); alertBox(JSON.stringify(r)); }
      } else await Server.webhook({ id: 'evt_' + id + '_' + a + '_' + Date.now(), type: a, orderId: id, amount: 5000 });
      renderLab();
    })));
    $('labClose').addEventListener('click', () => { Server.closeMonth(month); renderLab(); });
    $('labReset').addEventListener('click', () => { Server.reset(); renderLab(); });
    $('labTitle').focus({ preventScroll: true });
  }
  function alertBox(t) { const p = document.createElement('p'); p.className = 'note-box'; p.textContent = t; $('labBody').prepend(p); }

  /* ================= 起動 ================= */
  $('langBtn').addEventListener('click', () => { I18N.set(I18N.lang === 'ja' ? 'en' : 'ja'); applyLang(); updateCollectionLink(); });
  $('logo').addEventListener('click', (e) => {
    e.preventDefault();
    if (view.name !== 'home') go('', false);
    if (location.hash === '#list') history.replaceState(null,'',location.pathname + location.search);
    scrollTo({ top: 0, behavior: reduce.matches ? 'auto' : 'smooth' });
  });
  let rT;
  addEventListener('resize', () => { clearTimeout(rT); rT = setTimeout(() => { if (!rack.geo) return; rack.motion++; const c = rack.sel ?? rack.pos / rack.geo.pitch; layout(); rack.pos = c * rack.geo.pitch; rack.slots.clear(); render(); }, 80); });

  Catalog.load().then(({ products }) => {
    for(const p of products) if(titles[p.design]) [p.name,p.nameEn]=titles[p.design];
    allProducts = products;
    products.forEach(p => byId[p.id] = p);
    P = representatives(products);
    N = P.length;
    I18N.set(I18N.lang);
    Cart.load(byId); Market.init(I18N.lang);
    const saved = ss.get('grjd.rack.design2');
    rack.three = !/[?&]no3d\b/.test(location.search) && Rack3D.init(rack.cv, P, Catalog.geo, Catalog.BASE, () => render());
    layout();
    if (!rack.three) build2d();
    else rack.cv.addEventListener('webglcontextlost', () => {
      rack.three = false; build2d(); render();
    }, { once:true });
    if (saved && Number.isFinite(saved.slot)) { rack.pos = saved.slot * rack.geo.pitch; rack.flip = !!saved.flip; if (Number.isInteger(saved.sel)) { rack.sel = saved.sel; rack.open = !!saved.open; } }
    bindRack();
    applyLang();
    render();
    route();
    if (saved && Number.isFinite(saved.y) && view.name === 'home') requestAnimationFrame(() => scrollTo(0, saved.y));
    addEventListener('scroll', () => { clearTimeout(rack.st); rack.st = setTimeout(() => { if (view.name === 'home') saveRack(); }, 150); }, { passive: true });
    window.__grjd = { rack, select, slotX, nearestSlotOf, P, Cart, Server, view, go, Fit, get fit() { return bagFitCtl || fitCtl; }, dbg: () => ({ animating, v: rack.v }) };
  }).catch(err => {
    console.error(err);
    document.body.insertAdjacentHTML('afterbegin', `<p style="padding:80px 20px;color:#f3ece1">Failed to load catalog.</p>`);
  });
})();
