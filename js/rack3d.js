/* 立体ラック（WebGL1・外部ライブラリなし）
 * 各服＝商品シルエットから作った「前面＋背面」の閉じた布メッシュ。
 *   前面には表、背面には裏の商品画像（ハンガー除去済み）を貼る。肩・袖・裾は縁へ向かって丸く、
 *   パーカーは胴を厚く、フード部分を後方へふくらませる。
 * ハンガー（木部）は服と一緒に回り、金属フックはレールに掛かったまま回らない。
 * 座標：ワールド1単位＝CSSピクセル、y は下向き。z=0 の面が画面ピクセルと一致する。
 */
'use strict';
window.Rack3D = (() => {
  let gl = null, canvas = null, dpr = 1, W = 0, H = 0, D = 0;
  let progG = null, progS = null;
  const meshes = {}, textures = {};
  let shared = null;          // レール・フック（px 単位）
  let onReady = () => {};
  let S = 400, railY = 100, railR = 3, wireR = 1.6;

  /* ---------- 行列 ---------- */
  const M = {
    ident() { return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]); },
    mul(a, b) {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
        let s = 0; for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
        o[c * 4 + r] = s;
      }
      return o;
    },
    trans(x, y, z) { const m = M.ident(); m[12] = x; m[13] = y; m[14] = z; return m; },
    scale(x, y, z) { const m = M.ident(); m[0] = x; m[5] = y; m[10] = z; return m; },
    rotY(t) { const c = Math.cos(t), s = Math.sin(t), m = M.ident(); m[0] = c; m[2] = -s; m[8] = s; m[10] = c; return m; },
    persp(fovy, aspect, n, f) {
      const t = 1 / Math.tan(fovy / 2), m = new Float32Array(16);
      m[0] = t / aspect; m[5] = t; m[10] = (f + n) / (n - f); m[11] = -1; m[14] = 2 * f * n / (n - f);
      return m;
    },
  };

  /* ---------- シェーダ ---------- */
  const VS = `
    attribute vec3 aPos; attribute vec3 aNor; attribute vec2 aUV; attribute vec2 aUVb;
    uniform mat4 uPV; uniform mat4 uModel; uniform mat4 uRot;
    varying vec3 vN; varying vec3 vW; varying vec2 vUV; varying vec2 vUVb; varying float vY; varying vec3 vLN;
    void main(){
      vLN = aNor;
      vec4 w = uModel * vec4(aPos, 1.0);
      vW = w.xyz; vN = (uRot * vec4(aNor, 0.0)).xyz; vUV = aUV; vUVb = aUVb; vY = aUV.y;
      gl_Position = uPV * w;
    }`;
  const FS = `
    precision mediump float;
    uniform sampler2D uTex; uniform sampler2D uMask; uniform float uBack; uniform vec3 uBase; uniform vec3 uEye;
    uniform vec3 uKey; uniform vec3 uRim; uniform float uSel;
    varying vec3 vN; varying vec3 vW; varying vec2 vUV; varying vec2 vUVb; varying float vY; varying vec3 vLN;
    void main(){
      float facing = abs(normalize(vLN).z);
      if (texture2D(uMask, vUV).r < 0.5 && facing > 0.8) discard;
      vec4 t = uBack > 0.5 ? texture2D(uTex, vUVb) : texture2D(uTex, vUV);
      vec3 tex = t.a > 0.5 ? t.rgb : uBase;
      // 側面（縁の丸み）は柄を引き伸ばさず、布の地色にする
      vec3 base = mix(uBase * 0.96, tex, smoothstep(0.32, 0.78, facing));
      vec3 N = normalize(vN); vec3 V = normalize(uEye - vW);
      if (dot(N, V) < 0.0) N = -N;
      float key = max(dot(N, uKey), 0.0);
      float fill = max(dot(N, normalize(vec3(0.6, -0.1, 0.8))), 0.0);
      float up = clamp(-N.y * 0.5 + 0.5, 0.0, 1.0);
      float light = 0.36 + 0.62 * key + 0.16 * fill + 0.08 * up;
      float fres = pow(1.0 - max(dot(N, V), 0.0), 3.0);
      float shoulder = smoothstep(0.55, 0.12, vY);
      vec3 col = base * light + uRim * fres * (0.18 + 0.30 * shoulder);
      vec3 H = normalize(uKey + V);
      col += vec3(0.05) * pow(max(dot(N, H), 0.0), 18.0);
      gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
    }`;
  const VS2 = `
    attribute vec3 aPos; attribute vec3 aNor;
    uniform mat4 uPV; uniform mat4 uModel; uniform mat4 uRot;
    varying vec3 vN; varying vec3 vW;
    void main(){ vec4 w = uModel * vec4(aPos,1.0); vW = w.xyz; vN = (uRot*vec4(aNor,0.0)).xyz; gl_Position = uPV * w; }`;
  const FS2 = `
    precision mediump float;
    uniform vec3 uColor; uniform float uShine; uniform vec3 uEye; uniform vec3 uKey; uniform vec3 uRim;
    varying vec3 vN; varying vec3 vW;
    void main(){
      vec3 N = normalize(vN); vec3 V = normalize(uEye - vW);
      if (dot(N, V) < 0.0) N = -N;
      float d = max(dot(N, uKey), 0.0);
      vec3 H = normalize(uKey + V);
      float s = pow(max(dot(N, H), 0.0), 40.0) * uShine;
      float fres = pow(1.0 - max(dot(N, V), 0.0), 2.0);
      vec3 col = uColor * (0.35 + 0.75 * d) + vec3(s) + uRim * fres * 0.25 * uShine;
      gl_FragColor = vec4(min(col, vec3(1.0)), 1.0);
    }`;

  function compile(vs, fs) {
    const p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([t, src]) => {
      const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const loc = {};
    const na = gl.getProgramParameter(p, gl.ACTIVE_ATTRIBUTES);
    for (let i = 0; i < na; i++) { const a = gl.getActiveAttrib(p, i); loc[a.name] = gl.getAttribLocation(p, a.name); }
    const nu = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < nu; i++) { const u = gl.getActiveUniform(p, i); loc[u.name] = gl.getUniformLocation(p, u.name); }
    return { p, loc };
  }

  function buffer(data, target) {
    const b = gl.createBuffer(); gl.bindBuffer(target || gl.ARRAY_BUFFER, b);
    gl.bufferData(target || gl.ARRAY_BUFFER, data, gl.STATIC_DRAW); return b;
  }

  /* ---------- 服のメッシュ ---------- */
  function buildGarment(p, g) {
    const G = g.grid;
    const raw = atob(g.depth); const sd = new Float32Array(raw.length);
    for (let i = 0; i < raw.length; i++) sd[i] = raw.charCodeAt(i) / 255 * 0.29 - 0.04;   // 符号付き距離
    const inside = (i, j) => i >= 0 && j >= 0 && i < G && j < G && sd[j * G + i] > 0;
    const hoodie = p.style === 'hoodie';
    const r = hoodie ? 0.085 : 0.058;            // 縁の丸み（服の一辺に対する比）
    const fh = p.frontHook, bh = p.backHook;
    const bb = g.bbox;
    const step = 1 / (G - 1);
    const zf = new Float32Array(G * G), zb = new Float32Array(G * G);
    const px = new Float32Array(G * G), py = new Float32Array(G * G), use = new Uint8Array(G * G);
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
      const k = j * G + i;
      let u = i * step, v = j * step;
      const d = sd[k];
      if (d <= 0) {
        // 外側の格子点：内側に隣接していれば輪郭（距離0）へ吸着
        let near = false;
        for (let dj = -1; dj <= 1 && !near; dj++) for (let di = -1; di <= 1; di++) if (inside(i + di, j + dj)) { near = true; break; }
        if (near) {
          const gx = (sd[j * G + Math.min(G - 1, i + 1)] - sd[j * G + Math.max(0, i - 1)]);
          const gy = (sd[Math.min(G - 1, j + 1) * G + i] - sd[Math.max(0, j - 1) * G + i]);
          const gl2 = Math.hypot(gx, gy) || 1;
          const mv = Math.min(-d, step * 1.2);
          u += gx / gl2 * mv; v += gy / gl2 * mv;
          use[k] = 1;
        }
        px[k] = u; py[k] = v; zf[k] = 0; zb[k] = 0;
        continue;
      }
      use[k] = 1; px[k] = u; py[k] = v;
      let z = d >= r ? r : Math.sqrt(Math.max(0, 2 * r * d - d * d));
      // 胴は下へ向かってわずかに厚く（布の重み）
      const body = Math.max(0, 1 - Math.abs(u - fh[0]) / 0.30);
      z *= 0.82 + 0.25 * body * Math.min(1, Math.max(0, (v - bb[1]) / 0.6));
      let zBack = z;
      if (hoodie) {
        // フード：首の後ろで後方へふくらむ
        const hu = (u - fh[0]) / 0.17, hv = (v - (bb[1] + 0.09)) / 0.11;
        const bump = Math.exp(-(hu * hu + hv * hv));
        zBack += 0.07 * bump; z += 0.015 * bump;
        zBack += 0.02 * body * Math.max(0, Math.min(1, (v - bb[1] - 0.15) / 0.3));
      }
      // 裾は前身頃がわずかに前へ（前後差）
      z += 0.012 * Math.max(0, (v - (bb[3] - 0.08)) / 0.08) * body;
      zf[k] = z; zb[k] = zBack;
    }
    // 法線用に z を軽くぼかす（格子の段差が陰影に出ないように）
    function blur(z) {
      const o = new Float32Array(z.length);
      for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
        let s = 0, w = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
          const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= G || jj >= G) continue;
          const ww = (di || dj) ? 1 : 2; s += z[jj * G + ii] * ww; w += ww;
        }
        o[j * G + i] = s / w;
      }
      return o;
    }
    function surface(zArr, sign) {
      const zn = blur(blur(zArr));
      const pos = new Float32Array(G * G * 3), nor = new Float32Array(G * G * 3);
      const uv = new Float32Array(G * G * 2), uvb = new Float32Array(G * G * 2);
      for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
        const k = j * G + i, u = px[k], v = py[k];
        pos[k * 3] = u - fh[0]; pos[k * 3 + 1] = v - fh[1]; pos[k * 3 + 2] = sign * zArr[k];
        const zl = zn[j * G + Math.max(0, i - 1)], zr = zn[j * G + Math.min(G - 1, i + 1)];
        const zu = zn[Math.max(0, j - 1) * G + i], zd = zn[Math.min(G - 1, j + 1) * G + i];
        const dx = (zr - zl) / (2 * step), dy = (zd - zu) / (2 * step);
        const nx = -sign * dx, ny = -sign * dy, nz = sign;
        const l = Math.hypot(nx, ny, nz); nor[k * 3] = nx / l; nor[k * 3 + 1] = ny / l; nor[k * 3 + 2] = nz / l;
        uv[k * 2] = u; uv[k * 2 + 1] = v;
        uvb[k * 2] = bh[0] - (u - fh[0]); uvb[k * 2 + 1] = v - fh[1] + bh[1];
      }
      const idx = [];
      for (let j = 0; j < G - 1; j++) for (let i = 0; i < G - 1; i++) {
        const a = j * G + i, b = a + 1, c = a + G, d = c + 1;
        if (!(sd[a] > 0 || sd[b] > 0 || sd[c] > 0 || sd[d] > 0)) continue;
        idx.push(a, c, b, b, c, d);
      }
      return { pos: buffer(pos), nor: buffer(nor), uv: buffer(uv), uvb: buffer(uvb), idx: buffer(new Uint16Array(idx), gl.ELEMENT_ARRAY_BUFFER), n: idx.length };
    }
    const hanger = g.frontHanger || g.backHanger;
    return { front: surface(zf, 1), back: surface(zb, -1), base: (g.backFabric || g.backColor || [40, 40, 40]).map(c => c / 255), baseF: (g.frontFabric || g.frontColor || [40, 40, 40]).map(c => c / 255), bar: hanger ? buildBar(hanger, fh) : null, hanger };
  }

  /* 木のハンガー：二次曲線に沿った楕円断面の管（服の一辺に対する比の座標） */
  function buildBar(h, fh) {
    const peak = h.yTop + 0.022;
    const x0 = h.x0 - 0.05, x1 = h.x1 + 0.05, y0 = h.y0 + 0.01, y1 = h.y1 + 0.01;
    const cx = (x0 + x1) / 2, cy = (4 * peak - y0 - y1) / 2;
    const N = 24, R = 10, ry = 0.011, rz = 0.017;
    const pos = [], nor = [], idx = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const x = (1 - t) * (1 - t) * x0 + 2 * (1 - t) * t * cx + t * t * x1;
      const y = (1 - t) * (1 - t) * y0 + 2 * (1 - t) * t * cy + t * t * y1;
      const dx = 2 * (1 - t) * (cx - x0) + 2 * t * (x1 - cx), dy = 2 * (1 - t) * (cy - y0) + 2 * t * (y1 - cy);
      const l = Math.hypot(dx, dy), nx = -dy / l, ny = dx / l;
      for (let k = 0; k <= R; k++) {
        const a = k / R * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        pos.push(x - fh[0] + nx * ca * ry, y - fh[1] + ny * ca * ry, sa * rz);
        nor.push(nx * ca, ny * ca, sa);
      }
    }
    for (let i = 0; i < N; i++) for (let k = 0; k < R; k++) {
      const a = i * (R + 1) + k, b = a + R + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    return { pos: buffer(new Float32Array(pos)), nor: buffer(new Float32Array(nor)), idx: buffer(new Uint16Array(idx), gl.ELEMENT_ARRAY_BUFFER), n: idx.length, peak: peak - fh[1] };
  }

  /* レール（x方向の円柱）とフック（y-z 面の弧＋軸）。px 単位 */
  function tube(path, radius, seg) {
    const pos = [], nor = [], idx = [];
    for (let i = 0; i < path.length; i++) {
      const p = path[i], q = path[Math.min(path.length - 1, i + 1)], o = path[Math.max(0, i - 1)];
      let t = [q[0] - o[0], q[1] - o[1], q[2] - o[2]]; const tl = Math.hypot(...t); t = t.map(v => v / tl);
      let n1 = Math.abs(t[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      let n2 = [t[1] * n1[2] - t[2] * n1[1], t[2] * n1[0] - t[0] * n1[2], t[0] * n1[1] - t[1] * n1[0]];
      const l2 = Math.hypot(...n2); n2 = n2.map(v => v / l2);
      n1 = [n2[1] * t[2] - n2[2] * t[1], n2[2] * t[0] - n2[0] * t[2], n2[0] * t[1] - n2[1] * t[0]];
      for (let k = 0; k <= seg; k++) {
        const a = k / seg * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const n = [n1[0] * ca + n2[0] * sa, n1[1] * ca + n2[1] * sa, n1[2] * ca + n2[2] * sa];
        pos.push(p[0] + n[0] * radius, p[1] + n[1] * radius, p[2] + n[2] * radius); nor.push(...n);
      }
    }
    for (let i = 0; i < path.length - 1; i++) for (let k = 0; k < seg; k++) {
      const a = i * (seg + 1) + k, b = a + seg + 1; idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    return { pos: buffer(new Float32Array(pos)), nor: buffer(new Float32Array(nor)), idx: buffer(new Uint16Array(idx), gl.ELEMENT_ARRAY_BUFFER), n: idx.length };
  }
  function buildShared() {
    if (shared) {
      const del = (m) => { gl.deleteBuffer(m.pos); gl.deleteBuffer(m.nor); gl.deleteBuffer(m.idx); };
      del(shared.rail); Object.values(shared.hooks).forEach(del);
    }
    const rail = tube([[-200, 0, 0], [W + 200, 0, 0]], railR, 20);
    const R = railR + wireR;
    const hooks = {};
    Object.keys(meshes).forEach(id => {
      const g = meshes[id];
      // 軸：ハンガーの頂点からまっすぐ上がり、レールの手前を通って上を越え、奥へ少し下がる（回らない）
      const bottom = g.bar ? Math.max(R, g.bar.peak * S - R) : 0.1 * S;
      const path = [];
      for (let i = 0; i <= 4; i++) path.push([0, bottom * (1 - i / 4), R]);
      for (let i = 1; i <= 22; i++) { const a = i / 22 * (Math.PI + 0.7); path.push([0, -R * Math.sin(a) + 0, R * Math.cos(a)]); }
      hooks[id] = tube(path, wireR, 8);
    });
    shared = { rail, hooks };
  }

  function loadTex(url, cb) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([40, 40, 40, 0]));
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      t.ready = true; cb && cb();
    };
    img.onerror = () => { t.failed = true; cb && cb(); };
    img.src = url;
    return t;
  }

  /* ---------- 公開API ---------- */
  function init(cv, products, geo, base, ready) {
    canvas = cv; onReady = ready || (() => {});
    try {
      gl = cv.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: true, powerPreference: 'high-performance' });
    } catch (e) { gl = null; }
    if (!gl) return false;
    try {
      progG = compile(VS, FS); progS = compile(VS2, FS2);
    } catch (e) { console.warn('rack3d shader', e); gl = null; return false; }
    let pending = 0;
    const done = () => { if (--pending === 0) onReady(); else onReady(true); };
    products.forEach(p => {
      if (!geo[p.id]) return;
      meshes[p.id] = buildGarment(p, geo[p.id]);
      pending += 3;
      textures[p.id] = {
        front: loadTex(base + 'tex/' + p.id + '-front.webp', done),
        back: loadTex(base + 'tex/' + p.id + '-back.webp', done),
        mask: loadTex(base + 'tex/' + p.id + '-mask.png', done),
      };
    });
    canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); gl = null; }, false);
    return true;
  }

  function resize(w, h, opts) {
    if (!gl) return;
    W = w; H = h; S = opts.S; railY = opts.railY;
    railR = Math.max(2.6, S * 0.0075); wireR = Math.max(1.4, S * 0.0042);
    dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.width = W + 'px'; canvas.style.height = H + 'px';
    D = Math.max(W, H * 1.6) * 1.7;   // 遠めのカメラで端の服が大きくなりすぎないように
    buildShared();
  }

  function attrib(prog, name, buf, size) {
    const l = prog.loc[name]; if (l === undefined || l < 0) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, 0, 0);
  }

  /* instances: [{ id, x, yaw }]  x＝フックの画面X、yaw＝ラジアン（0 で表が正面） */
  function draw(instances) {
    if (!gl) return;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE);
    const fov = 2 * Math.atan((H / 2) / D);
    const P = M.persp(fov, W / H, D * 0.3, D * 3);
    const V = M.mul(M.scale(1, -1, 1), M.trans(-W / 2, -H / 2, -D));
    const PV = M.mul(P, V);
    const eye = [W / 2, H / 2, D];
    const key = (() => { const v = [-0.42, -0.72, 0.56]; const l = Math.hypot(...v); return v.map(x => x / l); })();
    const rim = [0.72, 0.61, 0.45];          // #B79B72 付近（鈍いシャンパン）

    // レールとフック
    gl.useProgram(progS.p);
    gl.uniformMatrix4fv(progS.loc.uPV, false, PV);
    gl.uniform3fv(progS.loc.uEye, eye); gl.uniform3fv(progS.loc.uKey, key); gl.uniform3fv(progS.loc.uRim, rim);
    const drawS = (m, model, rot, color, shine) => {
      gl.uniformMatrix4fv(progS.loc.uModel, false, model); gl.uniformMatrix4fv(progS.loc.uRot, false, rot);
      gl.uniform3fv(progS.loc.uColor, color); gl.uniform1f(progS.loc.uShine, shine);
      attrib(progS, 'aPos', m.pos, 3); attrib(progS, 'aNor', m.nor, 3);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.idx); gl.drawElements(gl.TRIANGLES, m.n, gl.UNSIGNED_SHORT, 0);
    };
    const I = M.ident();
    drawS(shared.rail, M.trans(0, railY, 0), I, [0.36, 0.35, 0.36], 0.9);
    const R = railR + wireR;
    instances.forEach(it => { const h = shared.hooks[it.id]; if (h) drawS(h, M.trans(it.x, railY, 0), I, [0.55, 0.55, 0.56], 1.0); });

    // 服と木のハンガー
    instances.forEach(it => {
      const g = meshes[it.id], tx = textures[it.id]; if (!g || !tx) return;
      if (!tx.mask.ready) return;
      const rot = M.rotY(it.yaw);
      const model = M.mul(M.mul(M.trans(it.x, railY - R, R), rot), M.scale(S, S, S));
      if (g.bar) {
        gl.useProgram(progS.p);
        drawS(g.bar, model, rot, [0.60, 0.42, 0.25], 0.35);
      }
      gl.useProgram(progG.p);
      gl.uniformMatrix4fv(progG.loc.uPV, false, PV);
      gl.uniform3fv(progG.loc.uEye, eye); gl.uniform3fv(progG.loc.uKey, key); gl.uniform3fv(progG.loc.uRim, rim);
      gl.uniformMatrix4fv(progG.loc.uModel, false, model); gl.uniformMatrix4fv(progG.loc.uRot, false, rot);
      gl.uniform1f(progG.loc.uSel, it.sel ? 1 : 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, tx.mask); gl.uniform1i(progG.loc.uMask, 1);
      [['front', g.front, tx.front, 0, g.baseF], ['back', g.back, tx.back, 1, g.base]].forEach(([, surf, tex, isBack, base]) => {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(progG.loc.uTex, 0);
        gl.uniform1f(progG.loc.uBack, isBack); gl.uniform3fv(progG.loc.uBase, base);
        attrib(progG, 'aPos', surf.pos, 3); attrib(progG, 'aNor', surf.nor, 3);
        attrib(progG, 'aUV', surf.uv, 2); attrib(progG, 'aUVb', surf.uvb, 2);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, surf.idx);
        gl.drawElements(gl.TRIANGLES, surf.n, gl.UNSIGNED_SHORT, 0);
      });
    });
  }
  return {
    init, resize, draw,
    get ok() { return !!gl; },
    meshInfo(id) { const g = meshes[id]; return g ? { front: g.front.n / 3, back: g.back.n / 3 } : null; },
  };
})();
