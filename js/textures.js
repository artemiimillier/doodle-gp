// Procedural PBR textures (no image files): oak floor, wallpaper, fabrics, rugs, toy wood, posters, sky.
import * as THREE from 'three';
import { rng, makeCanvas, clamp, TAU, fbm2, noise2 } from './util.js';

let MAX_ANISO = 8;
export function setMaxAniso(a) { MAX_ANISO = a; }

export function tex(canvas, { srgb = true, repeat = null, aniso = MAX_ANISO, wrap = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (repeat) t.repeat.set(repeat[0], repeat[1]);
  t.anisotropy = aniso;
  return t;
}

/** Tangent-space normal map from a grayscale height canvas (tiles). */
export function normalFromHeight(hc, strength = 2) {
  const w = hc.width, h = hc.height, src = hc.getContext('2d').getImageData(0, 0, w, h).data;
  const out = makeCanvas(w, h), og = out.getContext('2d'), id = og.createImageData(w, h), d = id.data;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const l = src[(y * w + ((x - 1 + w) % w)) * 4], r = src[(y * w + ((x + 1) % w)) * 4];
    const u = src[(((y - 1 + h) % h) * w + x) * 4], dn = src[(((y + 1) % h) * w + x) * 4];
    let nx = (l - r) / 255 * strength, ny = (dn - u) / 255 * strength;
    const il = 1 / Math.hypot(nx, ny, 1), o = (y * w + x) * 4;
    d[o] = (nx * il * 0.5 + 0.5) * 255; d[o + 1] = (ny * il * 0.5 + 0.5) * 255; d[o + 2] = (il * 0.5 + 0.5) * 255; d[o + 3] = 255;
  }
  og.putImageData(id, 0, 0);
  return out;
}

export function noiseHeight(size, freq, seed = 1, oct = 4, contrast = 1) {
  const c = makeCanvas(size, size), g = c.getContext('2d'), id = g.createImageData(size, size), d = id.data;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    // tileable: blend 4 corners
    const u = x / size, v = y / size;
    const n = (fbm2(u * freq + seed, v * freq, oct) * (1 - u) + fbm2((u - 1) * freq + seed, v * freq, oct) * u) * (1 - v) + (fbm2(u * freq + seed, (v - 1) * freq, oct) * (1 - u) + fbm2((u - 1) * freq + seed, (v - 1) * freq, oct) * u) * v;
    const val = clamp(0.5 + (n - 0.5) * contrast) * 255, o = (y * size + x) * 4;
    d[o] = d[o + 1] = d[o + 2] = val; d[o + 3] = 255;
  }
  g.putImageData(id, 0, 0);
  return c;
}

/** Oak plank floor: one tile = 1.8 m. Returns { map, roughnessMap, normalMap }. */
export function woodFloor() {
  const S = 2048, R = rng(77), rows = 15, ph = S / rows, ppm = S / 1.8;
  const c = makeCanvas(S, S), g = c.getContext('2d');
  const hc = makeCanvas(S, S), hg = hc.getContext('2d');
  const rc = makeCanvas(S, S), rg = rc.getContext('2d');
  hg.fillStyle = '#808080'; hg.fillRect(0, 0, S, S);
  rg.fillStyle = '#5c5c5c'; rg.fillRect(0, 0, S, S);
  for (let row = 0; row < rows; row++) {
    const y0 = row * ph; let x = -R() * ppm * 1.2;
    while (x < S) {
      const len = R.range(0.85, 1.55) * ppm, hue = R.range(26, 34), sat = R.range(34, 48), lig = R.range(47, 61);
      for (const xo of [x, x - S]) {
        if (xo > S || xo + len < 0) continue;
        g.save(); g.beginPath(); g.rect(xo, y0, len, ph); g.clip();
        const gr = g.createLinearGradient(0, y0, 0, y0 + ph);
        gr.addColorStop(0, `hsl(${hue},${sat}%,${lig - 3}%)`); gr.addColorStop(0.5, `hsl(${hue + 1},${sat}%,${lig + 1}%)`); gr.addColorStop(1, `hsl(${hue},${sat}%,${lig - 2}%)`);
        g.fillStyle = gr; g.fillRect(xo, y0, len, ph);
        const R2 = rng(row * 131 + Math.floor(x + 5000));
        for (let k = 0; k < 110; k++) { // grain
          const gy = y0 + R2() * ph, amp = R2.range(0.5, 5), fr = R2.range(0.002, 0.008), ph0 = R2() * 6;
          g.strokeStyle = R2.chance(0.75) ? `rgba(70,38,12,${R2.range(0.04, 0.16)})` : `rgba(255,225,170,${R2.range(0.03, 0.1)})`;
          g.lineWidth = R2.range(0.6, 2.4); g.beginPath();
          for (let px = 0; px <= len; px += 24) { const yy = gy + Math.sin(px * fr + ph0) * amp; if (px === 0) g.moveTo(xo + px, yy); else g.lineTo(xo + px, yy); }
          g.stroke();
        }
        if (R2.chance(0.3)) { // knot
          const kx = xo + R2.range(0.15, 0.85) * len, ky = y0 + R2.range(0.25, 0.75) * ph, kr = R2.range(6, 15);
          for (let q = 6; q >= 1; q--) { g.strokeStyle = `rgba(52,26,8,${0.1 + 0.06 * (6 - q)})`; g.lineWidth = 1.6; g.beginPath(); g.ellipse(kx, ky, kr * q * 0.9, kr * q * 0.33, 0, 0, TAU); g.stroke(); }
          g.fillStyle = 'rgba(45,22,8,0.7)'; g.beginPath(); g.ellipse(kx, ky, kr * 0.8, kr * 0.4, 0, 0, TAU); g.fill();
        }
        g.restore();
        // plank ends
        g.fillStyle = 'rgba(28,14,6,0.85)'; g.fillRect(xo - 1, y0, 2.2, ph);
        hg.fillStyle = '#202020'; hg.fillRect(xo - 2, y0, 4, ph);
        const rv = (70 + R2() * 46) | 0; rg.fillStyle = `rgb(${rv},${rv},${rv})`;
        rg.globalAlpha = 0.55; rg.fillRect(xo, y0, len, ph); rg.globalAlpha = 1;
      }
      x += len;
    }
    g.fillStyle = 'rgba(26,13,5,0.9)'; g.fillRect(0, y0 - 1, S, 2.2);
    hg.fillStyle = '#1c1c1c'; hg.fillRect(0, y0 - 2, S, 4);
    rg.fillStyle = '#d8d8d8'; rg.fillRect(0, y0 - 2, S, 4);
  }
  // wear: polished lanes and dull patches
  for (let i = 0; i < 60; i++) {
    const x = R() * S, y = R() * S, r = R.range(60, 260), dark = R.chance(0.5);
    const gr = rg.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, dark ? 'rgba(30,30,30,0.35)' : 'rgba(190,190,190,0.3)'); gr.addColorStop(1, 'rgba(128,128,128,0)');
    rg.fillStyle = gr; rg.fillRect(x - r, y - r, r * 2, r * 2);
  }
  // fine pores
  const id = g.getImageData(0, 0, S, S), d = id.data, hid = hg.getImageData(0, 0, S, S), hd = hid.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (Math.random() - 0.5) * 14;
    d[i] += n; d[i + 1] += n * 0.9; d[i + 2] += n * 0.7;
    const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
    if (hd[i] > 60) hd[i] = hd[i + 1] = hd[i + 2] = clamp(96 + (l - 120) * 0.45 + n * 0.8, 0, 255);
  }
  g.putImageData(id, 0, 0); hg.putImageData(hid, 0, 0);
  return { map: tex(c, { aniso: 16 }), roughnessMap: tex(rc, { srgb: false }), normalMap: tex(normalFromHeight(hc, 2.2), { srgb: false, aniso: 16 }) };
}

/** Soft wallpaper with little stars, clouds and dots; tile = 1 m. */
export function wallpaper(base = '#d7e6e2', ink = '#ffffff', accent = '#f4c84a', seed = 5) {
  const S = 1024, R = rng(seed), c = makeCanvas(S, S), g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  const star = (x, y, r, col) => { g.fillStyle = col; g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * TAU / 10, rr = i % 2 ? r * 0.45 : r; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.fill(); };
  const cloud = (x, y, s) => { g.fillStyle = ink; g.beginPath(); for (const [dx, dy, r] of [[-1.1, 0.15, 0.7], [-0.3, -0.3, 0.9], [0.6, -0.1, 0.8], [1.3, 0.2, 0.6]]) { g.moveTo(x + dx * s + r * s, y + dy * s); g.arc(x + dx * s, y + dy * s, r * s, 0, TAU); } g.rect(x - 1.5 * s, y + 0.1 * s, 3.1 * s, 0.7 * s); g.fill(); };
  const N = 6;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = (i + 0.5 + (j % 2) * 0.5) * S / N, y = (j + 0.5) * S / N, k = (i * 3 + j * 5) % 4;
    for (const ox of [0, -S, S]) {
      if (k === 0) cloud(x + ox, y, 20);
      else if (k === 1) star(x + ox, y, 15, accent);
      else if (k === 2) { g.fillStyle = ink; g.beginPath(); g.arc(x + ox, y, 7, 0, TAU); g.fill(); }
      else star(x + ox, y, 9, ink);
    }
  }
  const id = g.getImageData(0, 0, S, S), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const n = (R() - 0.5) * 7; d[i] += n; d[i + 1] += n; d[i + 2] += n; }
  g.putImageData(id, 0, 0);
  return tex(c);
}

/** Woven cloth. pattern: 'stars' | 'stripes' | 'plain' | 'dots' | 'check'. */
export function fabric(base = '#27407a', pattern = 'stars', ink = '#f7f3e6', seed = 3) {
  const S = 512, R = rng(seed), c = makeCanvas(S, S), g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, S, S);
  if (pattern === 'stripes') { g.fillStyle = ink; for (let i = 0; i < 8; i += 2) g.fillRect(i * S / 8, 0, S / 8, S); }
  if (pattern === 'check') { g.fillStyle = ink; g.globalAlpha = 0.55; for (let i = 0; i < 8; i += 2) { g.fillRect(i * S / 8, 0, S / 8, S); g.fillRect(0, i * S / 8, S, S / 8); } g.globalAlpha = 1; }
  if (pattern === 'dots') { g.fillStyle = ink; for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) { g.beginPath(); g.arc((i + 0.5 + (j % 2) * 0.5) * S / 8 % S, (j + 0.5) * S / 8, 11, 0, TAU); g.fill(); } }
  if (pattern === 'stars') {
    for (let j = 0; j < 5; j++) for (let i = 0; i < 5; i++) {
      const x = (i + 0.5 + (j % 2) * 0.5) * S / 5, y = (j + 0.5) * S / 5, r = (i + j) % 3 === 0 ? 20 : 11;
      for (const ox of [0, -S]) { g.fillStyle = (i + j) % 3 === 0 ? '#f6cf52' : ink; g.beginPath(); for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * TAU / 10, rr = k % 2 ? r * 0.45 : r; g.lineTo(x + ox + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.fill(); }
    }
  }
  // weave
  const hc = makeCanvas(S, S), hg = hc.getContext('2d'), hid = hg.createImageData(S, S), hd = hid.data, id = g.getImageData(0, 0, S, S), d = id.data;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const o = (y * S + x) * 4, wv = (Math.sin(x * TAU / 4) * 0.5 + 0.5) * (Math.sin(y * TAU / 4) * 0.5 + 0.5), n = (R() - 0.5) * 0.3;
    const hv = clamp(0.35 + wv * 0.5 + n * 0.3); hd[o] = hd[o + 1] = hd[o + 2] = hv * 255; hd[o + 3] = 255;
    const sh = 0.9 + wv * 0.14 + n * 0.08; d[o] *= sh; d[o + 1] *= sh; d[o + 2] *= sh;
  }
  g.putImageData(id, 0, 0); hg.putImageData(hid, 0, 0);
  return { map: tex(c), normalMap: tex(normalFromHeight(hc, 1.6), { srgb: false }) };
}

/** The classic play rug with printed streets. Canvas covers rug rect r = {x0,x1,z0,z1}; roads = list of z (streets along x) and x (cross streets). */
export function roadRug(r, streetsZ, crossX) {
  const W = 2048, H = Math.round(W * (r.z1 - r.z0) / (r.x1 - r.x0)), R = rng(11), c = makeCanvas(W, H), g = c.getContext('2d');
  const X = (x) => (x - r.x0) / (r.x1 - r.x0) * W, Z = (z) => (z - r.z0) / (r.z1 - r.z0) * H, M = W / (r.x1 - r.x0);
  g.fillStyle = '#6fbf5e'; g.fillRect(0, 0, W, H);
  // meadow patches, pond, sand
  for (let i = 0; i < 40; i++) { g.fillStyle = R.pick(['#79c968', '#63b254', '#84d072']); g.beginPath(); g.ellipse(R() * W, R() * H, R.range(40, 170), R.range(30, 110), R() * 3, 0, TAU); g.fill(); }
  g.fillStyle = '#58b7e6'; g.beginPath(); g.ellipse(X(0.2), Z(1.82), 0.34 * M, 0.2 * M, 0.2, 0, TAU); g.fill();
  g.strokeStyle = '#e9dca6'; g.lineWidth = 16; g.stroke();
  g.fillStyle = '#f1dfa0'; g.beginPath(); g.ellipse(X(-1.15), Z(1.8), 0.24 * M, 0.18 * M, 0, 0, TAU); g.fill();
  const rw = 0.42 * M;
  const road = (x0, y0, x1, y1) => { g.strokeStyle = '#4b4f58'; g.lineWidth = rw; g.lineCap = 'butt'; g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
  for (const z of streetsZ) road(0, Z(z), W, Z(z));
  for (const x of crossX) road(X(x), 0, X(x), H);
  g.setLineDash([0.09 * M, 0.07 * M]); g.strokeStyle = '#f5f1dc'; g.lineWidth = 0.022 * M;
  for (const z of streetsZ) { g.beginPath(); g.moveTo(0, Z(z)); g.lineTo(W, Z(z)); g.stroke(); }
  for (const x of crossX) { g.beginPath(); g.moveTo(X(x), 0); g.lineTo(X(x), H); g.stroke(); }
  g.setLineDash([]);
  g.strokeStyle = '#eceadb'; g.lineWidth = 0.014 * M;
  for (const z of streetsZ) for (const s of [-1, 1]) { g.beginPath(); g.moveTo(0, Z(z) + s * rw * 0.46); g.lineTo(W, Z(z) + s * rw * 0.46); g.stroke(); }
  // zebra crossings
  for (const x of crossX) for (const z of streetsZ) for (const s of [-1, 1]) {
    g.fillStyle = '#f5f1dc';
    for (let k = -3; k <= 3; k++) g.fillRect(X(x) + s * rw * 0.72 - 0.035 * M, Z(z) + k * 0.055 * M - 0.018 * M, 0.07 * M, 0.036 * M);
  }
  // houses, trees
  const house = (x, z, w, d, roof, wall) => {
    g.fillStyle = 'rgba(0,0,0,0.18)'; g.fillRect(X(x) - w * M / 2 + 8, Z(z) - d * M / 2 + 10, w * M, d * M);
    g.fillStyle = wall; g.fillRect(X(x) - w * M / 2, Z(z) - d * M / 2, w * M, d * M);
    g.fillStyle = roof; g.beginPath(); g.moveTo(X(x) - w * M / 2, Z(z) - d * M / 2); g.lineTo(X(x), Z(z)); g.lineTo(X(x) + w * M / 2, Z(z) - d * M / 2); g.fill();
    g.beginPath(); g.moveTo(X(x) - w * M / 2, Z(z) + d * M / 2); g.lineTo(X(x), Z(z)); g.lineTo(X(x) + w * M / 2, Z(z) + d * M / 2); g.fill();
    g.strokeStyle = 'rgba(40,30,20,0.6)'; g.lineWidth = 4; g.strokeRect(X(x) - w * M / 2, Z(z) - d * M / 2, w * M, d * M);
  };
  const tree = (x, z, s) => { g.fillStyle = 'rgba(0,0,0,0.16)'; g.beginPath(); g.arc(X(x) + 6, Z(z) + 8, s * M, 0, TAU); g.fill(); g.fillStyle = R.pick(['#2f8f3c', '#3aa04a', '#2b7f37']); g.beginPath(); for (let k = 0; k < 7; k++) { const a = k * TAU / 7; g.moveTo(X(x) + Math.cos(a) * s * M * 0.5, Z(z) + Math.sin(a) * s * M * 0.5); g.arc(X(x) + Math.cos(a) * s * M * 0.45, Z(z) + Math.sin(a) * s * M * 0.45, s * M * 0.6, 0, TAU); } g.fill(); };
  const mid = (streetsZ[0] + streetsZ[1]) / 2;
  const cols = ['#e2574c', '#f0a23b', '#4a86d8', '#9a62c9', '#e9d05a'];
  for (let i = 0; i < 9; i++) {
    const x = r.x0 + 0.3 + i * (r.x1 - r.x0 - 0.6) / 8;
    if (crossX.some((cx) => Math.abs(cx - x) < 0.36)) continue;
    if (Math.abs(x - 0.2) > 0.45 && Math.abs(x + 1.15) > 0.35) house(x, mid + R.range(-0.12, 0.12), R.range(0.2, 0.28), R.range(0.18, 0.26), R.pick(cols), '#f3ead8');
    tree(x + 0.16, streetsZ[1] + 0.33 + R.range(0, 0.06), R.range(0.06, 0.09));
    tree(x - 0.1, streetsZ[0] - 0.32 - R.range(0, 0.05), R.range(0.05, 0.08));
  }
  // border
  g.strokeStyle = '#e9c34a'; g.lineWidth = 0.06 * M; g.strokeRect(0.03 * M, 0.03 * M, W - 0.06 * M, H - 0.06 * M);
  g.strokeStyle = '#d24b3e'; g.lineWidth = 0.02 * M; g.strokeRect(0.075 * M, 0.075 * M, W - 0.15 * M, H - 0.15 * M);
  // carpet pile
  const id = g.getImageData(0, 0, W, H), d = id.data;
  for (let i = 0; i < d.length; i += 4) { const n = 0.86 + Math.random() * 0.22; d[i] *= n; d[i + 1] *= n; d[i + 2] *= n; }
  g.putImageData(id, 0, 0);
  const t = tex(c, { wrap: false, aniso: 16 });
  const nm = tex(normalFromHeight(noiseHeight(256, 90, 3, 2, 3), 2.2), { srgb: false, repeat: [(r.x1 - r.x0) * 9, (r.z1 - r.z0) * 9] });
  return { map: t, normalMap: nm };
}

/** Painted / natural toy wood with fine grain; small tile. */
export function toyWood(seed = 1) {
  const S = 256, R = rng(seed), c = makeCanvas(S, S), g = c.getContext('2d');
  g.fillStyle = '#e9d3a9'; g.fillRect(0, 0, S, S);
  for (let k = 0; k < 70; k++) {
    g.strokeStyle = `rgba(130,84,38,${R.range(0.05, 0.2)})`; g.lineWidth = R.range(0.5, 2.5); g.beginPath();
    const y = R() * S, a = R.range(1, 6), f = R.range(0.01, 0.04);
    for (let x = 0; x <= S; x += 16) g.lineTo(x, y + Math.sin(x * f) * a);
    g.stroke();
  }
  return tex(c);
}

/** One face of an alphabet block (tinted by instance colour): light square, coloured frame, big letter. */
export function blockFace(ch, seed = 1) {
  const S = 256, R = rng(seed), c = makeCanvas(S, S), g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, S, S);
  for (let k = 0; k < 40; k++) { g.strokeStyle = `rgba(120,80,40,${R.range(0.04, 0.12)})`; g.lineWidth = R.range(0.5, 2); g.beginPath(); const y = R() * S; g.moveTo(0, y); g.lineTo(S, y + R.range(-6, 6)); g.stroke(); }
  g.strokeStyle = 'rgba(70,70,70,0.55)'; g.lineWidth = 16; g.strokeRect(22, 22, S - 44, S - 44);
  g.fillStyle = 'rgba(55,55,55,0.8)'; g.font = '900 150px "Arial Rounded MT Bold", "Segoe UI", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(ch, S / 2, S / 2 + 10);
  return tex(c);
}

export function checker(n = 8, a = '#111', b = '#f5f5f5') {
  const S = 256, c = makeCanvas(S, S), g = c.getContext('2d');
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { g.fillStyle = (x + y) % 2 ? a : b; g.fillRect(x * S / n, y * S / n, S / n, S / n); }
  return tex(c);
}

/** What is outside the window: bright evening sky and soft tree tops (emissive backdrop). */
export function skyBackdrop() {
  const W = 512, H = 512, R = rng(9), c = makeCanvas(W, H), g = c.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 0, H);
  gr.addColorStop(0, '#8fc4f2'); gr.addColorStop(0.45, '#cfe6f7'); gr.addColorStop(0.7, '#ffe9c4'); gr.addColorStop(1, '#ffd49a');
  g.fillStyle = gr; g.fillRect(0, 0, W, H);
  g.filter = 'blur(10px)';
  for (let i = 0; i < 9; i++) { g.fillStyle = 'rgba(255,255,255,0.75)'; g.beginPath(); g.ellipse(R() * W, R.range(40, 230), R.range(40, 110), R.range(12, 30), 0, 0, TAU); g.fill(); }
  g.filter = 'blur(5px)';
  for (let i = 0; i < 26; i++) { g.fillStyle = R.pick(['#5d8f4a', '#6f9f55', '#4d7f42', '#86ad62']); g.beginPath(); g.arc(R() * W, H - R.range(0, 130), R.range(40, 95), 0, TAU); g.fill(); }
  g.filter = 'none';
  return tex(c, { wrap: false });
}

/** Simple framed kid-room posters. */
export function poster(kind) {
  const W = 512, H = 640, R = rng(kind.length * 17), c = makeCanvas(W, H), g = c.getContext('2d');
  if (kind === 'rocket') {
    g.fillStyle = '#1f2a5c'; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 70; i++) { g.fillStyle = `rgba(255,255,255,${R.range(0.4, 1)})`; g.beginPath(); g.arc(R() * W, R() * H, R.range(1, 3.5), 0, TAU); g.fill(); }
    g.save(); g.translate(W / 2, H / 2 + 20); g.rotate(0.5);
    g.fillStyle = '#ff7a3d'; g.beginPath(); g.moveTo(-34, 120); g.quadraticCurveTo(0, 250, 34, 120); g.fill();
    g.fillStyle = '#f2f2f2'; g.beginPath(); g.moveTo(0, -170); g.bezierCurveTo(80, -90, 70, 60, 50, 130); g.lineTo(-50, 130); g.bezierCurveTo(-70, 60, -80, -90, 0, -170); g.fill();
    g.fillStyle = '#e2453a'; g.beginPath(); g.moveTo(-50, 60); g.lineTo(-110, 150); g.lineTo(-50, 130); g.fill(); g.beginPath(); g.moveTo(50, 60); g.lineTo(110, 150); g.lineTo(50, 130); g.fill();
    g.fillStyle = '#58b7e6'; g.beginPath(); g.arc(0, -40, 32, 0, TAU); g.fill(); g.strokeStyle = '#33405e'; g.lineWidth = 8; g.stroke();
    g.restore();
    g.fillStyle = '#ffd94a'; g.beginPath(); g.arc(410, 110, 46, 0, TAU); g.fill();
  } else if (kind === 'rainbow') {
    g.fillStyle = '#fdf3dc'; g.fillRect(0, 0, W, H);
    const cols = ['#e2453a', '#f39a2f', '#f6d743', '#4fb85c', '#3f8fdc', '#8a57c8'];
    cols.forEach((col, i) => { g.strokeStyle = col; g.lineWidth = 30; g.beginPath(); g.arc(W / 2, H * 0.68, 210 - i * 30, Math.PI, 0); g.stroke(); });
    g.fillStyle = '#fff'; for (const x of [70, 440]) { g.beginPath(); g.arc(x, H * 0.69, 44, 0, TAU); g.arc(x + (x < 200 ? 50 : -50), H * 0.7, 36, 0, TAU); g.fill(); }
    g.fillStyle = '#33405e'; g.font = '900 54px "Arial Rounded MT Bold", Arial'; g.textAlign = 'center'; g.fillText('УРА!', W / 2, H * 0.9);
  } else {
    g.fillStyle = '#bfe3d0'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#f6c343'; g.beginPath(); g.arc(W / 2, H / 2 - 20, 150, 0, TAU); g.fill();
    g.fillStyle = '#e2a12c'; for (const [x, y, r] of [[-50, -60, 30], [60, 20, 44], [-30, 70, 22], [70, -80, 18]]) { g.beginPath(); g.arc(W / 2 + x, H / 2 - 20 + y, r, 0, TAU); g.fill(); }
    g.strokeStyle = '#e8734a'; g.lineWidth = 22; g.beginPath(); g.ellipse(W / 2, H / 2 - 20, 250, 60, -0.35, 0.15, Math.PI - 0.15); g.stroke();
    g.fillStyle = '#33405e'; g.font = '900 48px "Arial Rounded MT Bold", Arial'; g.textAlign = 'center'; g.fillText('КОСМОС', W / 2, H * 0.9);
  }
  return tex(c, { wrap: false });
}

/** Soft baked occlusion for the floor: darkness under and around furniture. rects: [x0,z0,x1,z1,strength,blur]. */
export function floorAO(room, rects, discs = []) {
  const W = 520, H = 680, c = makeCanvas(W, H), g = c.getContext('2d');
  const X = (x) => (x - room.x0) / (room.x1 - room.x0) * W, Z = (z) => (z - room.z0) / (room.z1 - room.z0) * H, M = W / (room.x1 - room.x0);
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  g.filter = `blur(${0.12 * M}px)`; g.strokeStyle = 'rgba(0,0,0,0.5)'; g.lineWidth = 0.2 * M; g.strokeRect(0, 0, W, H);
  for (const [x0, z0, x1, z1, k, bl] of rects) { g.filter = `blur(${(bl || 0.08) * M}px)`; g.fillStyle = `rgba(0,0,0,${k})`; g.fillRect(X(x0), Z(z0), X(x1) - X(x0), Z(z1) - Z(z0)); }
  for (const [x, z, r, k, bl] of discs) { g.filter = `blur(${(bl || 0.08) * M}px)`; g.fillStyle = `rgba(0,0,0,${k})`; g.beginPath(); g.arc(X(x), Z(z), r * M, 0, TAU); g.fill(); }
  g.filter = 'none';
  const t = tex(c, { srgb: false, wrap: false, aniso: 2 }); t.channel = 1;
  return t;
}
