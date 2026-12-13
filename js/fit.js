/* サイズ比較（同じ人物・姿勢・カメラのまま、服の着丈・身幅・肩・袖だけを動かす）
 * 人物は固定座標の基準人物（頭頂 y=50、靴底 y=1050、viewBox 600×1100）。
 * 身長・体重は「その人に対して服がどう見えるか」の相対表示にだけ使い、保存・送信しない。
 */
'use strict';
window.Fit = (() => {
  const T = (k) => I18N.t(k);
  const NS = 'http://www.w3.org/2000/svg';
  const BASE_H = 172, BASE_W = 65;
  const HPS_Y = 212;                       // 首の付け根（着丈の起点）
  const ACR = { x: 100, y: 232 };          // 肩先（中心からの距離）
  const WRIST = { x: 152, y: 570 };     // 腕はわずかに体から離して下ろす（袖と胴が重ならないように）
  const VIS = 0.78;                       // 着用時の見かけの身幅＝平置き身幅×0.78（布が体の側面へ回る分）
  const ARM_DIR = (() => { const dx = WRIST.x - ACR.x, dy = WRIST.y - ACR.y, l = Math.hypot(dx, dy); return [dx / l, dy / l]; })();
  const ARM_LEN = Math.hypot(WRIST.x - ACR.x, WRIST.y - ACR.y);
  let uid = 0;

  function el(name, attrs, parent) { const e = document.createElementNS(NS, name); for (const k in attrs) e.setAttribute(k, attrs[k]); if (parent) parent.append(e); return e; }
  const rgb = (c) => `rgb(${c[0]},${c[1]},${c[2]})`;

  /* 服の形（画面座標）。m＝実寸cm、k＝px/cm、b＝体格の目安 */
  function shape(style, m, k, b) {
    const hood = style === 'hoodie', rib = hood || style === 'sweat', longArm = style !== 'tee';
    const sb = Math.sqrt(b);
    const neckHalf = hood ? 36 : 31;
    const sh = m.shoulder / 2 * k / sb;
    const bw = Math.max(m.chest * VIS / 2 * k / b, 92);      // 胴より細くはしない（下で注記）
    const tight = m.chest * VIS / 2 * k / b < 98;
    let seam;
    if (sh <= ACR.x) seam = { x: sh, y: HPS_Y + (sh - neckHalf) / (ACR.x - neckHalf) * (ACR.y - HPS_Y) };
    else { const o = sh - ACR.x; seam = { x: ACR.x + o * 0.42, y: ACR.y + o * 0.92 }; }
    const holeDepth = (hood ? 27 : 24) * k / sb;
    const under = { x: bw, y: Math.max(seam.y + holeDepth * 0.9, HPS_Y + holeDepth) };
    const hemY = HPS_Y + m.length * k;
    const sl = m.sleeve * k;
    const d = ARM_DIR, n = [d[1], -d[0]];                    // n＝外向き法線（右側基準）
    // 袖は腕を芯にした筒。開始は肩線の高さの腕の中心、袖丈ぶん腕の向きへ
    const axisX = (y) => ACR.x + (y - ACR.y) * d[0] / d[1];
    const hwE = (rib ? 4.2 : longArm ? 4.7 : 7.8) * k / sb + (longArm ? 0 : 2);   // 袖口の見かけの半幅
    const c0 = { x: axisX(seam.y), y: seam.y };
    const end = { x: c0.x + d[0] * sl, y: c0.y + d[1] * sl };
    const w0 = 0, wE = hwE;
    const outerTop = { x: Math.max(ACR.x + 6, seam.x, c0.x + hwE * 0.9), y: Math.min(seam.y, ACR.y + 6) };
    const hwTop = Math.max(hwE, 6.8 * k / sb);
    const iy = Math.min(under.y, end.y - 14);
    const innerTop = { x: axisX(iy) - hwTop * 0.85, y: iy };
    const holeTop = { x: Math.min(c0.x - hwTop * 0.7, ACR.x - 14), y: ACR.y - 2 };
    return { hood, rib, neckHalf, seam, under, hemY, bw, sl, w0, wE, end, n, d, outerTop, innerTop, holeTop, tight, hemBand: rib ? 6.5 * k : 0, cuffBand: rib ? 7 * k : 0, cuffY: end.y + Math.abs(n[1]) * hwE };
  }

  function bodyPath(s, cx) {
    const L = (x) => cx - x, R = (x) => cx + x;
    const hemIn = s.rib ? s.bw * 0.94 : s.bw * 1.01;
    const sx = Math.max(ACR.x + 6, s.seam.x), sy = ACR.y - 8;   // 肩先の上を布が覆う
    return `M ${L(s.neckHalf)} ${HPS_Y}
      Q ${L(ACR.x - 10)} ${ACR.y - 18} ${L(sx)} ${Math.min(sy + (s.seam.x > ACR.x ? 8 : 0), s.seam.y)}
      L ${L(s.seam.x)} ${s.seam.y}
      L ${L(s.under.x)} ${s.under.y}
      L ${L(s.bw * 1.005)} ${s.hemY - s.hemBand}
      L ${L(hemIn)} ${s.hemY}
      Q ${cx} ${s.hemY + 6} ${R(hemIn)} ${s.hemY}
      L ${R(s.bw * 1.005)} ${s.hemY - s.hemBand}
      L ${R(s.under.x)} ${s.under.y}
      L ${R(s.seam.x)} ${s.seam.y}
      L ${R(sx)} ${Math.min(sy + (s.seam.x > ACR.x ? 8 : 0), s.seam.y)}
      Q ${R(ACR.x - 10)} ${ACR.y - 18} ${R(s.neckHalf)} ${HPS_Y} Z`;
  }
  function sleevePath(s, cx, side) {
    const X = (x) => cx + side * x;
    const eo = { x: s.end.x + s.n[0] * s.wE, y: s.end.y + s.n[1] * s.wE };      // 袖口の外側
    const ei = { x: s.end.x - s.n[0] * s.wE, y: s.end.y - s.n[1] * s.wE };      // 袖口の内側
    const o = s.outerTop, u = s.under;
    const it = s.innerTop;
    const ht = s.holeTop;
    return `M ${X(o.x)} ${o.y} Q ${X(o.x + 4)} ${(o.y + eo.y) / 2} ${X(eo.x)} ${eo.y} L ${X(ei.x)} ${ei.y} L ${X(it.x)} ${it.y} L ${X(ht.x)} ${ht.y} Z`;
  }
  function cuffPath(s, cx, side) {
    if (!s.rib) return '';
    const X = (x) => cx + side * x;
    const back = [-s.d[0] * s.cuffBand, -s.d[1] * s.cuffBand];
    const eo = { x: s.end.x + s.n[0] * s.wE, y: s.end.y + s.n[1] * s.wE };
    const ei = { x: s.end.x - s.n[0] * s.wE, y: s.end.y - s.n[1] * s.wE };
    return `M ${X(eo.x)} ${eo.y} L ${X(ei.x)} ${ei.y} L ${X(ei.x + back[0])} ${ei.y + back[1]} L ${X(eo.x + back[0])} ${eo.y + back[1]} Z`;
  }
  function hoodPath(s, cx, fromBack) {
    const w = s.neckHalf + 34;
    if (fromBack) return `M ${cx - s.neckHalf - 6} ${HPS_Y - 6} Q ${cx - w - 10} ${HPS_Y + 70} ${cx} ${HPS_Y + 150} Q ${cx + w + 10} ${HPS_Y + 70} ${cx + s.neckHalf + 6} ${HPS_Y - 6} Q ${cx} ${HPS_Y - 30} ${cx - s.neckHalf - 6} ${HPS_Y - 6} Z`;
    return `M ${cx - s.neckHalf - 8} ${HPS_Y + 6} Q ${cx - w + 6} ${HPS_Y - 40} ${cx} ${HPS_Y - 58} Q ${cx + w - 6} ${HPS_Y - 40} ${cx + s.neckHalf + 8} ${HPS_Y + 6} Z`;
  }

  function figure(svg, fromBack) {
    const g = el('g', { class: 'fit-figure' }, svg);
    const id = 'fg' + (++uid);
    const defs = el('defs', {}, svg);
    const lg = el('linearGradient', { id, x1: 0, x2: 1, y1: 0, y2: 0 }, defs);
    el('stop', { offset: '0', 'stop-color': '#6f6961' }, lg); el('stop', { offset: '0.45', 'stop-color': '#958d82' }, lg); el('stop', { offset: '1', 'stop-color': '#5e5952' }, lg);
    const f = `url(#${id})`;
    el('ellipse', { cx: 300, cy: 1056, rx: 150, ry: 14, fill: 'rgba(0,0,0,.45)' }, g);
    // 脚・靴
    el('path', { d: 'M 252 600 L 244 1000 M 348 600 L 356 1000', stroke: f, 'stroke-width': 78, 'stroke-linecap': 'round', fill: 'none' }, g);
    el('path', { d: 'M 210 1020 q 2 -34 40 -34 q 30 0 34 34 z M 390 1020 q -2 -34 -40 -34 q -30 0 -34 34 z', fill: '#2b2826' }, g);
    el('rect', { x: 206, y: 1018, width: 82, height: 32, rx: 12, fill: '#2b2826' }, g);
    el('rect', { x: 312, y: 1018, width: 82, height: 32, rx: 12, fill: '#2b2826' }, g);
    // 胴
    el('path', { d: 'M 276 205 C 250 212 214 218 200 236 C 194 270 204 300 208 332 C 214 420 222 470 222 500 C 214 540 205 570 205 600 C 230 640 270 650 300 650 C 330 650 370 640 395 600 C 395 570 386 540 378 500 C 378 470 386 420 392 332 C 396 300 406 270 400 236 C 386 218 350 212 324 205 Z', fill: f }, g);
    // 首・頭
    el('rect', { x: 276, y: 160, width: 48, height: 62, rx: 18, fill: f }, g);
    el('ellipse', { cx: 300, cy: 112, rx: 50, ry: 62, fill: f }, g);
    if (!fromBack) el('path', { d: 'M 282 150 q 18 10 36 0', stroke: 'rgba(0,0,0,.18)', 'stroke-width': 2, fill: 'none' }, g);
    return { g, fill: f };
  }
  function arms(svg, f) {
    const g = el('g', { class: 'fit-arms' }, svg);
    const ex = (ACR.x + WRIST.x) / 2 + 4, ey = (ACR.y + WRIST.y) / 2;
    el('path', { d: `M ${300 - ACR.x + 4} ${ACR.y + 14} L ${300 - ex} ${ey} L ${300 - WRIST.x} ${WRIST.y} M ${300 + ACR.x - 4} ${ACR.y + 14} L ${300 + ex} ${ey} L ${300 + WRIST.x} ${WRIST.y}`, stroke: f, 'stroke-width': 40, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', fill: 'none' }, g);
    el('ellipse', { cx: 300 - WRIST.x - 3, cy: WRIST.y + 46, rx: 19, ry: 44, fill: f, transform: `rotate(8 ${300 - WRIST.x} ${WRIST.y + 46})` }, g);
    el('ellipse', { cx: 300 + WRIST.x + 3, cy: WRIST.y + 46, rx: 19, ry: 44, fill: f, transform: `rotate(-8 ${300 + WRIST.x} ${WRIST.y + 46})` }, g);
    return g;
  }

  /* 基準線（手首と腰の高さ）：人物は固定なので、裾・袖口の差が読める */
  function guides(svg) {
    const g = el('g', { class: 'fit-guides' }, svg);
    el('line', { x1: 40, x2: 560, y1: WRIST.y, y2: WRIST.y, class: 'fit-guide' }, g);
    el('line', { x1: 40, x2: 560, y1: 600, y2: 600, class: 'fit-guide' }, g);
    return g;
  }

  function mount(host, opts) {
    const p = opts.product;
    const sizes = Catalog.sizesOf(p);
    const geo = Catalog.geo[p.geometryTemplate || p.id] || {};
    const face = p.rackView;                       // 柄の面（宵歩き・桃太郎・花魁は背中）
    const fromBack = face === 'back';
    const fabric = (fromBack ? geo.backFabric : geo.frontFabric) || [30, 30, 30];
    const hanger = (fromBack ? geo.backHanger : geo.frontHanger) || { y0: 0.17, y1: 0.17 };
    const hook = p[face + 'Hook'];
    const bbox = geo.bbox || [0.1, 0.12, 0.9, 0.98];
    let size = opts.size && sizes.includes(opts.size) ? opts.size : sizes[Math.min(1, sizes.length - 1)];
    let other = null, alt = false, altTimer = 0, units = 'metric';
    let H = null, Wt = null;                       // 入力値（メモリ内のみ）
    let cur = null, anim = 0;

    host.innerHTML = '';
    host.classList.add('fit');
    const head = document.createElement('div'); head.className = 'fit-head';
    const demo = Catalog.measurements(p, size)?.demo;
    head.innerHTML = `<p class="fit-title">${T('tryOnTitle')}</p>${demo ? `<p class="fit-demo" role="note">${T('demoSizes')}</p>` : ''}`;
    host.append(head);

    const stage = document.createElement('div'); stage.className = 'fit-stage';
    const svg = el('svg', { viewBox: '0 0 600 1100', role: 'img', 'aria-label': T('tryOnTitle') });
    stage.append(svg); host.append(stage);
    const defs = el('defs', {}, svg);
    const clipId = 'fc' + (++uid);
    const clip = el('clipPath', { id: clipId }, defs);
    const clipBody = el('path', {}, clip);
    const clip2Id = 'fb' + (++uid);
    const clip2 = el('clipPath', { id: clip2Id }, defs);
    const clipShape = el('path', {}, clip2);
    guides(svg);
    const hoodBack = el('path', { fill: rgb(fabric), opacity: 1 }, svg);
    const fig = figure(svg, fromBack);
    const gGarment = el('g', { class: 'fit-garment', filter: '' }, svg);
    const body = el('path', { fill: rgb(fabric) }, gGarment);
    const gTex = el('g', { 'clip-path': `url(#${clip2Id})` }, gGarment);
    const tex = el('image', { href: Catalog.tex(p.id, face), preserveAspectRatio: 'none', 'clip-path': `url(#${clipId})` }, gTex);
    const shadeId = 'fs' + (++uid);
    const sg = el('linearGradient', { id: shadeId, x1: 0, x2: 1, y1: 0, y2: 0 }, defs);
    el('stop', { offset: 0, 'stop-color': '#000', 'stop-opacity': 0.28 }, sg); el('stop', { offset: 0.25, 'stop-color': '#000', 'stop-opacity': 0 }, sg);
    el('stop', { offset: 0.75, 'stop-color': '#000', 'stop-opacity': 0 }, sg); el('stop', { offset: 1, 'stop-color': '#000', 'stop-opacity': 0.3 }, sg);
    const shade = el('path', { fill: `url(#${shadeId})`, 'pointer-events': 'none' }, gGarment);
    const hemBand = el('path', { fill: rgb(fabric.map(c => Math.max(0, c - 10))) }, gGarment);
    const neck = el('path', { fill: 'none', stroke: 'rgba(0,0,0,.35)', 'stroke-width': 3 }, gGarment);
    svg.insertBefore(arms(svg, fig.fill), gGarment);       // 腕は胴の下、袖は腕の上
    const gSleeves = el('g', { class: 'fit-sleeves' }, svg);
    const sleeveL = el('path', { fill: rgb(fabric), stroke: 'rgba(0,0,0,.22)', 'stroke-width': 1.5 }, gSleeves);
    const sleeveR = el('path', { fill: rgb(fabric), stroke: 'rgba(0,0,0,.22)', 'stroke-width': 1.5 }, gSleeves);
    const cuffL = el('path', { fill: rgb(fabric.map(c => Math.max(0, c - 12))) }, gSleeves);
    const cuffR = el('path', { fill: rgb(fabric.map(c => Math.max(0, c - 12))) }, gSleeves);
    const hoodFront = el('path', { fill: rgb(fabric), stroke: 'rgba(0,0,0,.25)', 'stroke-width': 2 }, svg);
    const ghost = el('g', { class: 'fit-ghost' }, svg);
    const ghostBody = el('path', {}, ghost), ghostSL = el('path', {}, ghost), ghostSR = el('path', {}, ghost);
    const marks = el('g', { class: 'fit-marks' }, svg);

    const ctrl = document.createElement('div'); ctrl.className = 'fit-ctrl';
    ctrl.innerHTML = `
      <div class="fit-sizes" role="group" aria-label="${T('tryingSize')}"></div>
      <div class="fit-row">
        <button type="button" class="fit-alt" aria-pressed="false">${T('fitAlt')}</button>
        <button type="button" class="fit-apply">${T('applySize')}</button>
      </div>
      <details class="fit-body">
        <summary>${T('heightLabel')} · ${T('weightLabel')} <span>(${T('optional')})</span></summary>
        <div class="fit-units" role="group">
          <button type="button" data-u="metric" aria-pressed="true">${T('unitsMetric')}</button>
          <button type="button" data-u="imperial" aria-pressed="false">${T('unitsImperial')}</button>
        </div>
        <div class="fit-inputs"></div>
        <p class="fit-note">${T('fitPrivacy')}</p>
      </details>
      <p class="fit-status" aria-live="polite"></p>
      <table class="fit-table"><caption></caption><thead></thead><tbody></tbody></table>
      <p class="fit-note">${T('fitDisclaimer')}</p>`;
    host.append(ctrl);
    const sizesEl = ctrl.querySelector('.fit-sizes'), status = ctrl.querySelector('.fit-status');

    function renderInputs() {
      const box = ctrl.querySelector('.fit-inputs');
      const v = (x) => (x == null ? '' : x);
      if (units === 'metric') {
        box.innerHTML = `<label>${T('heightLabel')}<span><input type="number" inputmode="decimal" min="130" max="215" step="1" data-k="hcm" value="${v(H && Math.round(H))}" placeholder="172"> cm</span></label>
          <label>${T('weightLabel')}<span><input type="number" inputmode="decimal" min="35" max="160" step="1" data-k="wkg" value="${v(Wt && Math.round(Wt))}" placeholder="65"> kg</span></label>`;
      } else {
        const ft = H ? Math.floor(H / 30.48) : '', inch = H ? Math.round((H / 2.54) - Math.floor(H / 30.48) * 12) : '';
        box.innerHTML = `<label>${T('heightLabel')}<span><input type="number" inputmode="numeric" min="4" max="7" data-k="ft" value="${ft}" placeholder="5"> ft <input type="number" inputmode="numeric" min="0" max="11" data-k="in" value="${inch}" placeholder="8"> in</span></label>
          <label>${T('weightLabel')}<span><input type="number" inputmode="decimal" min="77" max="350" data-k="lb" value="${Wt ? Math.round(Wt / 0.4536) : ''}" placeholder="143"> lb</span></label>`;
      }
      box.querySelectorAll('input').forEach(i => i.addEventListener('input', readInputs));
    }
    function readInputs() {
      const q = (k) => { const e = ctrl.querySelector(`[data-k="${k}"]`); const n = e && e.value !== '' ? Number(e.value) : null; return Number.isFinite(n) ? n : null; };
      if (units === 'metric') { H = q('hcm'); Wt = q('wkg'); }
      else { const ft = q('ft'), inch = q('in'); H = ft != null ? (ft * 12 + (inch || 0)) * 2.54 : null; const lb = q('lb'); Wt = lb != null ? lb * 0.4536 : null; }
      update(false);
    }
    ctrl.querySelectorAll('.fit-units button').forEach(b => b.addEventListener('click', () => {
      units = b.dataset.u;
      ctrl.querySelectorAll('.fit-units button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      renderInputs();
    }));

    function person() {
      const h = H && H >= 130 && H <= 215 ? H : null;
      const w = Wt && Wt >= 35 && Wt <= 160 ? Wt : null;
      const hh = h || BASE_H, ww = w || (h ? BASE_W * (h / BASE_H) ** 2 : BASE_W);
      const b = Math.min(1.35, Math.max(0.82, Math.sqrt((ww / hh) / (BASE_W / BASE_H))));
      const out = (H && !h) || (Wt && !w);
      return { k: 1000 / hh, b, entered: !!(h || w), out };
    }

    function renderSizes() {
      sizesEl.innerHTML = '';
      sizes.forEach(s => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'fit-size'; b.textContent = s;
        b.setAttribute('aria-pressed', String(s === size));
        if (s === opts.cartSize) { b.classList.add('in-bag'); b.title = T('currentInBag'); b.setAttribute('aria-label', `${s}（${T('currentInBag')}）`); }
        b.addEventListener('click', () => { stopAlt(); setSize(s); });
        sizesEl.append(b);
      });
    }
    function table() {
      const t = ctrl.querySelector('.fit-table');
      const anyDemo = sizes.some(s => Catalog.measurements(p, s)?.demo);
      t.querySelector('caption').textContent = `${T('sizeGuide')} (cm)${anyDemo ? ' — ' + T('demoSizes') : ''}`;
      t.querySelector('thead').innerHTML = `<tr><th></th>${sizes.map(s => `<th scope="col"${s === size ? ' class="on"' : ''}>${s}</th>`).join('')}</tr>`;
      t.querySelector('tbody').innerHTML = ['length', 'chest', 'shoulder', 'sleeve'].map(k => `<tr><th scope="row">${T(k)}</th>${sizes.map(s => `<td${s === size ? ' class="on"' : ''}>${Catalog.measurements(p, s)?.[k] ?? '—'}</td>`).join('')}</tr>`).join('');
    }

    function params(s) {
      const m = Catalog.measurements(p, s); const pr = person();
      return shape(p.style, m, pr.k, pr.b);
    }
    function lerp(a, b, t) {
      if (typeof a === 'number') return a + (b - a) * t;
      if (Array.isArray(a)) return a.map((v, i) => lerp(v, b[i], t));
      if (a && typeof a === 'object') { const o = {}; for (const k in a) o[k] = lerp(a[k], b[k], t); return o; }
      return t < 0.5 ? a : b;
    }
    function draw(s) {
      const cx = 300;
      body.setAttribute('d', bodyPath(s, cx)); clipShape.setAttribute('d', bodyPath(s, cx));
      shade.setAttribute('d', bodyPath(s, cx));
      sleeveL.setAttribute('d', sleevePath(s, cx, -1)); sleeveR.setAttribute('d', sleevePath(s, cx, 1));
      cuffL.setAttribute('d', cuffPath(s, cx, -1)); cuffR.setAttribute('d', cuffPath(s, cx, 1));
      const hemIn = s.rib ? s.bw * 0.94 : s.bw * 1.01;
      hemBand.setAttribute('d', s.rib ? `M ${cx - s.bw * 1.005} ${s.hemY - s.hemBand} L ${cx - hemIn} ${s.hemY} Q ${cx} ${s.hemY + 6} ${cx + hemIn} ${s.hemY} L ${cx + s.bw * 1.005} ${s.hemY - s.hemBand} Z` : '');
      if (s.hood) {
        hoodBack.setAttribute('d', fromBack ? '' : hoodPath(s, cx, false));
        hoodFront.setAttribute('d', '');
        neck.setAttribute('d', fromBack ? '' : `M ${cx - s.neckHalf} ${HPS_Y} Q ${cx} ${HPS_Y + 70} ${cx + s.neckHalf} ${HPS_Y}`);
      } else {
        hoodBack.setAttribute('d', ''); hoodFront.setAttribute('d', '');
        neck.setAttribute('d', `M ${cx - s.neckHalf} ${HPS_Y} Q ${cx} ${HPS_Y + (fromBack ? 12 : 34)} ${cx + s.neckHalf} ${HPS_Y}`);
      }
      // 柄：布に固定。版寸は共通なのでサイズで拡大しない（px/cm だけに従う）
      const pr = person();
      const mM = Catalog.measurements(p, sizes[Math.min(1, sizes.length - 1)]);       // 素材画像はMサイズ相当として換算
      const texBody = (geo[face + 'BodyW'] || 0.55) * (p.style === 'hoodie' ? 0.72 : 1);
      const cmPerUnit = mM.chest * VIS / texBody;
      const scale = cmPerUnit * pr.k;                       // 画像1単位 → px（サイズでは変えない）
      const collarY = (geo[face + 'CollarY'] || (hanger.y0 + hanger.y1) / 2) - 0.012;
      const x = cx - hook[0] * scale, y = HPS_Y - collarY * scale;
      tex.setAttribute('x', x); tex.setAttribute('y', y); tex.setAttribute('width', scale); tex.setAttribute('height', scale);
      // 素材の袖・裾リブは使わず、胴の内側だけ
      const half = texBody / 2 * scale * 0.94;
      const texHem = y + (bbox[3] - 0.035) * scale;
      clipBody.setAttribute('d', `M ${cx - half} ${HPS_Y - 40} L ${cx + half} ${HPS_Y - 40} L ${cx + half} ${Math.min(texHem, s.hemY - s.hemBand)} L ${cx - half} ${Math.min(texHem, s.hemY - s.hemBand)} Z`);
    }
    function drawGhost(s) {
      if (!s) { ghost.style.display = 'none'; return; }
      ghost.style.display = '';
      ghostBody.setAttribute('d', bodyPath(s, 300)); ghostSL.setAttribute('d', sleevePath(s, 300, -1)); ghostSR.setAttribute('d', sleevePath(s, 300, 1));
    }
    function drawMarks(s, o) {
      marks.innerHTML = '';
      const mk = (y, label, x1, x2, cls) => {
        el('line', { x1, x2, y1: y, y2: y, class: 'fit-mark ' + cls }, marks);
        const t = el('text', { x: x2 + 8, y: y + 5, class: 'fit-mark-t ' + cls }, marks); t.textContent = label;
      };
      mk(s.hemY, `${T('hem')} ${size}`, 300 - s.bw - 30, 300 + s.bw + 14, 'now');
      mk(s.cuffY, `${T('cuff')} ${size}`, 300 + s.end.x - 30, 300 + s.end.x + s.wE + 16, 'now');
      if (o) {
        mk(o.hemY, `${other}`, 300 - o.bw - 30, 300 - o.bw - 8, 'was');
        mk(o.cuffY, `${other}`, 300 - o.end.x - o.wE - 26, 300 - o.end.x - o.wE - 4, 'was');
      }
    }

    function setSize(s) {
      if (s === size && cur) return;
      other = size !== s ? size : other;
      size = s;
      renderSizes(); table();
      update(true);
    }
    function update(animate) {
      const target = params(size);
      const o = other ? params(other) : null;
      const pr = person();
      status.textContent = [
        pr.entered ? '' : T('baseline'),
        pr.out ? (I18N.lang === 'ja' ? '範囲外の値は目安に使えないため、基準の人物で表示しています。' : 'Values outside the usual range are not used; showing the reference figure.') : '',
        target.tight ? (I18N.lang === 'ja' ? 'このサイズは胴回りのゆとりが少なく見える目安です。' : 'This size may look snug around the body.') : '',
      ].filter(Boolean).join(' ');
      drawGhost(o); drawMarks(target, o);
      ctrl.querySelector('.fit-apply').disabled = !opts.onApply || size === opts.cartSize;
      if (!animate || !cur || matchMedia('(prefers-reduced-motion: reduce)').matches) { cur = target; draw(cur); return; }
      cancelAnimationFrame(anim);
      const from = cur, t0 = performance.now(), dur = 420;
      const step = (now) => {
        const t = Math.min(1, (now - t0) / dur), e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        cur = lerp(from, target, e); draw(cur);
        if (t < 1) anim = requestAnimationFrame(step); else cur = target;
      };
      anim = requestAnimationFrame(step);
    }
    function stopAlt() { clearInterval(altTimer); alt = false; const b = ctrl.querySelector('.fit-alt'); b.setAttribute('aria-pressed', 'false'); b.textContent = T('fitAlt'); }
    ctrl.querySelector('.fit-alt').addEventListener('click', (e) => {
      if (alt) { stopAlt(); return; }
      alt = true; e.currentTarget.setAttribute('aria-pressed', 'true'); e.currentTarget.textContent = T('fitStop');
      const i = sizes.indexOf(size);
      const a = size, b = sizes[i + 1] || sizes[i - 1];
      const tick = () => setSize(size === a ? b : a);
      tick(); altTimer = setInterval(tick, 1400);
    });
    ctrl.querySelector('.fit-apply').addEventListener('click', () => {
      if (!opts.onApply) return;
      stopAlt();
      opts.onApply(size);
      opts.cartSize = size; renderSizes(); update(false);
      status.textContent = T('applied');
    });

    renderInputs(); renderSizes(); table(); update(false);
    return {
      get size() { return size; }, setSize, stop: stopAlt,
      destroy() { stopAlt(); cancelAnimationFrame(anim); host.innerHTML = ''; host.classList.remove('fit'); },
      debug() { return { size, other, cur }; },
    };
  }
  return { mount };
})();
