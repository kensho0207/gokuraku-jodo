/* 極楽浄土 / WebGL1 商品ラック。
 * 前後は各商品の写真、横は型別の無地の綿素材を同じ布メッシュに投影する。
 * 金属フックを固定し、木のハンガーと服を一緒に回す。y は下向き。
 */
'use strict';
window.Rack3D = (() => {
  let gl = null, canvas = null, dpr = 1, W = 0, H = 0, D = 0;
  let progG = null, progS = null;
  const meshes = {}, textures = {}, sideTextures = {};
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
  // 商品画像と無地の側面素材を、同じ立体上に位置合わせする。
  const VS = `
    attribute vec3 aPos; attribute vec4 aSection; attribute vec2 aUV; attribute vec2 aUVb;
    uniform mat4 uPV; uniform mat4 uModel; uniform vec4 uProjection; uniform vec2 uSight;
    varying vec2 vFront; varying vec2 vBack; varying vec2 vSide; varying float vAcross;
    void main() {
      vFront = aUV; vBack = aUVb;
      float midSide = (aSection.z + aSection.w) * 0.5;
      float spanSide = (aSection.w - aSection.z) * 0.5;
      vec2 center = vec2(aSection.x, (midSide - uProjection.x) * uProjection.y);
      float radius = max(0.0002, length(vec2(aSection.y, spanSide * uProjection.y) * uSight));
      float across = dot(aPos.xz - center, uSight) / radius;
      vAcross = 0.5 + 0.5 * across * (uSight.y < 0.0 ? -1.0 : 1.0);
      vSide = vec2(mix(aSection.z, aSection.w, vAcross), (aPos.y - uProjection.z) * uProjection.w);
      // 袖口の位置を側面資料に寄せる。裾の下で左右の袖の間に生地が伸びるのを防ぐ。
      float profileX = (vSide.x - uProjection.x) * uProjection.y * (uSight.y < 0.0 ? -1.0 : 1.0);
      float adjust = smoothstep(0.72, 0.995, abs(uSight.y)) * (0.38 + 0.60 * smoothstep(0.79, 0.96, vSide.y));
      vec3 draped = aPos;
      draped.xz += uSight * adjust * (profileX - dot(aPos.xz, uSight));
      gl_Position = uPV * uModel * vec4(draped, 1.0);
    }`;
  const FS = `
    precision mediump float;
    uniform sampler2D uFace; uniform sampler2D uSide;
    uniform vec3 uBase; uniform float uBack; uniform float uReveal; uniform float uHasSide;
    varying vec2 vFront; varying vec2 vBack; varying vec2 vSide; varying float vAcross;
    void main() {
      vec4 face = texture2D(uFace, mix(vFront, vBack, uBack));
      vec4 side = texture2D(uSide, vSide);
      float across = mix(vAcross, 1.0 - vAcross, uBack);
      float w = uHasSide * (1.0 - smoothstep(uReveal - 0.18, uReveal + 0.18, across));
      // 綿の折れ目の陰影は撮影風の側面素材から取得。白い生地のハイライトを圧縮する。
      float dark = 1.0 - smoothstep(0.12, 0.6, dot(uBase, vec3(0.2126,0.7152,0.0722)));
      vec3 mid = uBase * mix(0.97, 1.0, dark) + vec3(0.012 * dark);
      float light = side.r;
      vec3 low = mid * pow(clamp(light / 0.565, 0.14, 1.0), 1.13);
      vec3 high = min(vec3(0.99), mid + vec3(mix(0.15, 0.25, dark)));
      vec3 cotton = mix(low, high, clamp((light - 0.565) / 0.39, 0.0, 1.0));
      float alpha = mix(face.a, side.a, w);
      if (alpha < 0.40) discard;
      gl_FragColor = vec4(mix(face.rgb, cotton, w * side.a / max(0.001, alpha)), 1.0);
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
  // 型別側面の輪郭。各行の左右端は、側面素材の横座標（0–255）。
  const profiles = {
    hoodie: {"aspect": 0.286, "anchor": 0.53, "rows": [97, 141, 59, 159, 31, 171, 18, 179, 17, 186, 17, 191, 19, 197, 18, 201, 14, 203, 9, 204, 4, 207, 2, 210, 2, 214, 3, 218, 8, 221, 13, 225, 15, 228, 17, 231, 24, 233, 37, 234, 57, 235, 56, 235, 54, 236, 53, 237, 52, 237, 51, 238, 50, 239, 49, 239, 48, 240, 47, 241, 46, 242, 45, 242, 44, 243, 44, 243, 43, 244, 42, 245, 41, 247, 40, 248, 39, 249, 38, 250, 37, 250, 37, 251, 36, 252, 35, 252, 34, 252, 33, 253, 33, 253, 32, 253, 32, 253, 32, 253, 32, 253, 32, 253, 33, 252, 33, 250, 34, 246, 36, 243, 42, 243, 44, 244, 45, 244, 44, 238, 45, 203, 62, 195, 113, 194, 135, 195, 136, 193]},
    tee: {"aspect": 0.21, "anchor": 0.45, "rows": [74, 102, 63, 122, 54, 135, 48, 149, 42, 163, 37, 172, 31, 174, 27, 177, 23, 180, 20, 184, 17, 189, 15, 193, 13, 198, 12, 203, 11, 207, 11, 210, 10, 212, 9, 212, 9, 213, 9, 214, 8, 214, 8, 216, 8, 217, 7, 218, 7, 219, 7, 220, 7, 221, 6, 222, 6, 223, 6, 224, 6, 226, 6, 227, 5, 228, 5, 229, 5, 230, 5, 230, 5, 232, 4, 233, 4, 233, 4, 234, 4, 235, 3, 236, 3, 237, 3, 238, 3, 239, 3, 240, 3, 241, 2, 242, 2, 242, 2, 243, 2, 244, 2, 245, 2, 246, 2, 247, 2, 247, 2, 248, 2, 249, 2, 250, 3, 251, 3, 252, 2, 253, 2, 247, 2, 216, 13, 206, 58, 143]}
  };
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  function sectionAt(rows, y) {
    const last = rows.length / 2 - 1, row = clamp(y, 0, 1) * last;
    const a = Math.floor(row), b = Math.min(last, a + 1), f = row - a;
    return [0, 1].map(k => rows[2 * a + k] * (1 - f) + rows[2 * b + k] * f);
  }

  function silhouetteRows(g) {
    const field = atob(g.depth), G = g.grid;
    const rows = new Float32Array(2 * G);
    const left = new Int16Array(G).fill(-1);
    for (let j = 0; j < G; j++) {
      const row = j * G;
      let lo = 0, hi = G - 1;
      // Encoded signed distance 0.04 / 0.29 * 255 = 35.17.
      while (lo < G && field.charCodeAt(row + lo) < 36) lo++;
      if (lo === G) continue;
      while (hi > lo && field.charCodeAt(row + hi) < 36) hi--;
      left[j] = lo;
      rows[j * 2] = clamp((lo - 0.5) / (G - 1), 0, 1);
      rows[j * 2 + 1] = clamp((hi + 0.5) / (G - 1), 0, 1);
    }
    let nearest = left.findIndex(x => x >= 0);
    if (nearest < 0) {
      for (let j = 0; j < G; j++) rows.set([g.bbox[0], g.bbox[2]], j * 2);
      return rows;
    }
    for (let j = 0; j < G; j++) {
      if (left[j] >= 0) nearest = j;
      else rows.set(rows.subarray(2 * nearest, 2 * nearest + 2), 2 * j);
    }
    return rows;
  }

  function buildGarment(p, g) {
    const kind = p.style === 'hoodie' ? 'hoodie' : 'tee';
    const profile = profiles[kind], outline = silhouetteRows(g);
    const fh = p.frontHook, bh = p.backHook;
    const top = g.bbox[1], height = g.bbox[3] - top, widthZ = height * profile.aspect * (p.style === 'long' ? 0.56 : 0.74);
    const columns = 49, levels = 85, n = columns * levels;
    const front = new Float32Array(3 * n), back = new Float32Array(3 * n);
    const uv = new Float32Array(2 * n), uvb = new Float32Array(2 * n);
    const sections = new Float32Array(4 * n);
    const indices = [];
    for (let j = 0; j < levels; j++) {
      const y = j / (levels - 1), v = top + y * height;
      const [left, right] = sectionAt(outline, v);
      const [rearPx, forePx] = sectionAt(profile.rows, y);
      const rear = rearPx / 255, fore = forePx / 255;
      const midX = (right + left) * 0.5, span = (right - left) * 0.5;
      const midZ = ((fore + rear) * 0.5 - profile.anchor) * widthZ;
      const halfDepth = (fore - rear) * 0.5 * widthZ;
      for (let i = 0; i < columns; i++) {
        const k = j * columns + i, a = (i / (columns - 1) - 0.5) * Math.PI;
        const x = Math.sin(a), arc = Math.cos(a), u = midX + span * x;
        // 前後の布は左右の脇で同じ座標に届き、下端は開いたまま垂れる。
        const pleat = Math.sin(x * 9.5 + y * 1.4) + 0.45 * Math.sin(x * 15.8 - y * 2.4);
        const axis = midZ + halfDepth * 0.075 * pleat * Math.min(1, y * 2) * arc;
        const spread = halfDepth * arc * (0.97 + 0.03 * Math.cos(x * 6 - y));
        front.set([u - fh[0], v - fh[1], axis + spread], k * 3);
        back.set([u - fh[0], v - fh[1], axis - spread], k * 3);
        uv.set([u, v], k * 2);
        uvb.set([bh[0] - (u - fh[0]), v - fh[1] + bh[1]], k * 2);
        sections.set([midX - fh[0], span, rear, fore], k * 4);
        if (i + 1 < columns && j + 1 < levels) {
          const b = k + 1, c = k + columns;
          indices.push(k, c, b, b, c, c + 1);
        }
      }
    }
    const shell = {
      uv: buffer(uv), uvb: buffer(uvb), section: buffer(sections),
      idx: buffer(new Uint16Array(indices), gl.ELEMENT_ARRAY_BUFFER), n: indices.length
    };
    const colors = ['front', 'back'].map(face => g[face + 'Fabric'] || g[face + 'Color'] || [40, 40, 40]);

    return {
      front: { ...shell, pos: buffer(front) }, back: { ...shell, pos: buffer(back) }, kind,
      base: colors[0].map((v, i) => (v + colors[1][i]) / 510),
      projection: [profile.anchor, widthZ, top - fh[1], 1 / height],
      bar: sharedBar || (sharedBar = buildBar())
    };
  }

  /* 木のハンガー：二次曲線に沿った楕円断面の管（服の一辺に対する比の座標） */
  let sharedBar;
  function buildBar() {
    const fh = [0, 0];
    const peak = 0.070;
    const x0 = -0.165, x1 = 0.165, y0 = 0.235, y1 = 0.235;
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
      del(shared.rail); new Set(Object.values(shared.hooks)).forEach(del);
    }
    const rail = tube([[-200, 0, 0], [W + 200, 0, 0]], railR, 20);
    const R = railR + wireR;
    const hooks = {}; let commonHook;
    Object.keys(meshes).forEach(id => {
      if (commonHook) { hooks[id] = commonHook; return; }
      const g = meshes[id];
      // 軸：ハンガーの頂点からまっすぐ上がり、レールの手前を通って上を越え、奥へ少し下がる（回らない）
      const bottom = g.bar ? Math.max(R, g.bar.peak * S - R) : 0.1 * S;
      const path = [];
      for (let i = 0; i <= 4; i++) path.push([0, bottom * (1 - i / 4), R]);
      for (let i = 1; i <= 22; i++) { const a = i / 22 * (Math.PI + 0.7); path.push([0, -R * Math.sin(a) + 0, R * Math.cos(a)]); }
      hooks[id] = commonHook = tube(path, wireR, 8);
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
      if (!gl || t.retired) return;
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
    img.onerror = () => { if (!t.retired) { t.failed = true; cb && cb(); } };
    img.src = url;
    return t;
  }

  // A 113-piece rack needs only the visible prints and a small preload margin.
  const faces = new Map();
  let repaint = 0;
  function refresh() {
    if (!repaint) repaint = requestAnimationFrame(() => { repaint = 0; if (gl) onReady(); });
  }
  function getFace(path) {
    const face = faces.get(path) || loadTex(path, refresh);
    faces.delete(path); faces.set(path, face);
    return face;
  }
  function trimFaces(count) {
    while (faces.size > Math.max(count + 6, 20)) {
      const key = faces.keys().next().value, old = faces.get(key);
      old.retired = true; gl.deleteTexture(old); faces.delete(key);
    }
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
    for (const kind of Object.keys(profiles)) {
      sideTextures[kind] = loadTex(base + 'tex/cloth-' + kind + '-side.webp', refresh);
    }
    const templates = new Map();
    products.forEach(p => {
      const key = p.geometryTemplate || p.id;
      if (!geo[key]) return;
      if (!templates.has(key)) templates.set(key, buildGarment(p, geo[key]));
      meshes[p.id] = templates.get(key);
      textures[p.id] = { front: base + 'tex/' + p.id + '-front.webp', back: base + 'tex/' + p.id + '-back.webp' };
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
      if (Math.abs(it.x - W * 0.5) > W * 0.5 + S * 1.26) return;
      const rot = M.rotY(it.yaw);
      const model = M.mul(M.mul(M.trans(it.x, railY - R, R), rot), M.scale(S, S, S));
      if (g.bar) {
        gl.useProgram(progS.p);
        drawS(g.bar, model, rot, [0.60, 0.42, 0.25], 0.35);
      }
      gl.useProgram(progG.p);
      gl.uniformMatrix4fv(progG.loc.uPV, false, PV);
      // 画面の両端ではカメラの見込み角も加味する。
      const angle = it.yaw - Math.atan2(eye[0] - it.x, D - R);
      const backView = Math.cos(angle) < 0;
      const face = getFace(backView ? tx.back : tx.front);
      if (!face.ready) return;
      const side = sideTextures[g.kind];
      gl.uniformMatrix4fv(progG.loc.uModel, false, model);
      gl.uniform4fv(progG.loc.uProjection, g.projection);
      gl.uniform1f(progG.loc.uBack, backView ? 1 : 0);
      const sin = Math.sin(angle), cos = Math.cos(angle);
      const turn = Math.atan2(Math.abs(sin), Math.abs(cos)) / (Math.PI * 0.5);
      const reveal = clamp((turn - 0.35) / 0.65, 0, 1);
      const eased = reveal * reveal * (3 - 2 * reveal);
      gl.uniform2f(progG.loc.uSight, cos, sin);
      gl.uniform1f(progG.loc.uReveal, -0.19 + 1.38 * eased);
      gl.uniform1f(progG.loc.uHasSide, side && side.ready ? 1 : 0);
      gl.uniform3fv(progG.loc.uBase, g.base);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, face); gl.uniform1i(progG.loc.uFace, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, side && side.ready ? side : face); gl.uniform1i(progG.loc.uSide, 1);
      [g.front, g.back].forEach(surf => {
        attrib(progG, 'aPos', surf.pos, 3); attrib(progG, 'aSection', surf.section, 4);
        attrib(progG, 'aUV', surf.uv, 2); attrib(progG, 'aUVb', surf.uvb, 2);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, surf.idx);
        gl.drawElements(gl.TRIANGLES, surf.n, gl.UNSIGNED_SHORT, 0);
      });
    });
    trimFaces(instances.length);
  }
  return {
    init, resize, draw,
    get ok() { return !!gl; },
    meshInfo(id) { const g = meshes[id]; return g ? { front: g.front.n / 3, back: g.back.n / 3 } : null; },
  };
})();
