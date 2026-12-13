// Photo of a child's drawing -> cut-out car, wheels, shape metrics, racing stats.
// Pure typed-array image processing, no ML: paper illumination fit, ink map, closing + flood fill,
// component selection, silhouette-based wheel detection, colour/shape analysis.
import { clamp, sat, makeCanvas, rgbToHsv, hsvToRgb, hex } from './util.js';

const AN = 480; // analysis resolution (longest side)

// ---------- low-level helpers ----------

function edt1d(f, n, d, v, z) {
  let k = 0; v[0] = 0; z[0] = -1e30; z[1] = 1e30;
  for (let q = 1; q < n; q++) {
    let s;
    for (;;) {
      const p = v[k];
      s = ((f[q] + q * q) - (f[p] + p * p)) / (2 * q - 2 * p);
      if (s <= z[k] && k > 0) k--; else break;
    }
    k++; v[k] = q; z[k] = s; z[k + 1] = 1e30;
  }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
  }
}
/** Euclidean distance from every pixel to the nearest pixel where mask[i] === val. */
function distTo(mask, W, H, val = 1) {
  const INF = 1e12, n = Math.max(W, H);
  const f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const out = new Float32Array(W * H);
  for (let x = 0; x < W; x++) {
    for (let y = 0; y < H; y++) f[y] = mask[y * W + x] === val ? 0 : INF;
    edt1d(f, H, d, v, z);
    for (let y = 0; y < H; y++) out[y * W + x] = d[y];
  }
  for (let y = 0; y < H; y++) {
    const o = y * W;
    for (let x = 0; x < W; x++) f[x] = out[o + x];
    edt1d(f, W, d, v, z);
    for (let x = 0; x < W; x++) out[o + x] = Math.sqrt(d[x]);
  }
  return out;
}

function boxBlur(src, W, H, r, passes = 2) {
  let a = src, b = new Float32Array(W * H);
  const win = 2 * r + 1;
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < H; y++) {
      const o = y * W; let s = 0;
      for (let x = -r; x <= r; x++) s += a[o + clamp(x, 0, W - 1)];
      for (let x = 0; x < W; x++) {
        b[o + x] = s / win;
        s += a[o + Math.min(W - 1, x + r + 1)] - a[o + Math.max(0, x - r)];
      }
    }
    const c = p === 0 ? new Float32Array(W * H) : a;
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += b[clamp(y, 0, H - 1) * W + x];
      for (let y = 0; y < H; y++) {
        c[y * W + x] = s / win;
        s += b[Math.min(H - 1, y + r + 1) * W + x] - b[Math.max(0, y - r) * W + x];
      }
    }
    a = c;
  }
  return a;
}

/** Flood from the image border through pixels where pass[i] === 1. Returns Uint8 reached. */
function floodFromBorder(pass, W, H) {
  const out = new Uint8Array(W * H), stack = new Int32Array(W * H);
  let sp = 0;
  const push = (i) => { if (pass[i] && !out[i]) { out[i] = 1; stack[sp++] = i; } };
  for (let x = 0; x < W; x++) { push(x); push((H - 1) * W + x); }
  for (let y = 0; y < H; y++) { push(y * W); push(y * W + W - 1); }
  while (sp) {
    const i = stack[--sp], x = i % W;
    if (x > 0) push(i - 1);
    if (x < W - 1) push(i + 1);
    if (i >= W) push(i - W);
    if (i < W * (H - 1)) push(i + W);
  }
  return out;
}

/** Connected components (4- or 8-connectivity). */
function label(mask, W, H, eight = false) {
  const lab = new Int32Array(W * H), stack = new Int32Array(W * H), comps = [];
  for (let s = 0; s < W * H; s++) {
    if (!mask[s] || lab[s]) continue;
    const id = comps.length + 1;
    let sp = 0, area = 0, x0 = W, y0 = H, x1 = 0, y1 = 0, sx = 0, sy = 0, border = 0;
    lab[s] = id; stack[sp++] = s;
    while (sp) {
      const i = stack[--sp], x = i % W, y = (i / W) | 0;
      area++; sx += x; sy += y;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x === 0 || y === 0 || x === W - 1 || y === H - 1) border++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        if (!eight && dx && dy) continue;
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (mask[j] && !lab[j]) { lab[j] = id; stack[sp++] = j; }
      }
    }
    comps.push({ id, area, x0, y0, x1, y1, cx: sx / area, cy: sy / area, border });
  }
  return { lab, comps };
}

function solve(A, B, n, m) { // A n*n, B n*m (row-major) in place -> X in B
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[piv * n + c])) piv = r;
    if (Math.abs(A[piv * n + c]) < 1e-12) return false;
    if (piv !== c) {
      for (let k = 0; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[piv * n + k]; A[piv * n + k] = t; }
      for (let k = 0; k < m; k++) { const t = B[c * m + k]; B[c * m + k] = B[piv * m + k]; B[piv * m + k] = t; }
    }
    const d = A[c * n + c];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = A[r * n + c] / d;
      if (!f) continue;
      for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      for (let k = 0; k < m; k++) B[r * m + k] -= f * B[c * m + k];
    }
  }
  for (let r = 0; r < n; r++) { const d = A[r * n + r]; for (let k = 0; k < m; k++) B[r * m + k] /= d; }
  return true;
}

function percentile(arr, p) {
  const a = Float32Array.from(arr).sort();
  return a.length ? a[clamp(Math.round(p * (a.length - 1)), 0, a.length - 1)] : 0;
}

// ---------- paper illumination ----------

/** Robust quadratic fit of the sheet's brightness/colour (handles shadows and warm light). */
function fitPaper(R, G, B, W, H) {
  const GX = 24, GY = Math.max(8, Math.round(24 * H / W));
  const cells = [];
  const hist = new Int32Array(32);
  for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) {
    const xa = Math.floor(gx * W / GX), xb = Math.floor((gx + 1) * W / GX), ya = Math.floor(gy * H / GY), yb = Math.floor((gy + 1) * H / GY);
    hist.fill(0); let n = 0;
    for (let y = ya; y < yb; y += 2) for (let x = xa; x < xb; x += 2) {
      const i = y * W + x; hist[Math.min(31, (Math.min(R[i], G[i], B[i]) * 32) | 0)]++; n++;
    }
    let acc = 0, tb = 31;
    for (; tb > 0; tb--) { acc += hist[tb]; if (acc >= n * 0.25) break; }
    const thr = tb / 32;
    let r = 0, g = 0, b = 0, k = 0;
    for (let y = ya; y < yb; y += 2) for (let x = xa; x < xb; x += 2) {
      const i = y * W + x;
      if (Math.min(R[i], G[i], B[i]) >= thr) { r += R[i]; g += G[i]; b += B[i]; k++; }
    }
    if (!k) continue;
    r /= k; g /= k; b /= k;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    cells.push({ x: ((gx + 0.5) / GX) * 2 - 1, y: ((gy + 0.5) / GY) * 2 - 1, r, g, b, lum: (r + g + b) / 3, sat: mx > 0 ? (mx - mn) / mx : 0, w: 1 });
  }
  const ref = percentile(cells.map((c) => c.lum), 0.85);
  for (const c of cells) c.base = (c.lum > ref * 0.62 ? 1 : 0.02) * Math.pow(1 - Math.min(0.9, c.sat * 1.6), 2);
  const coef = new Float64Array(18);
  let ok = false;
  for (const c of cells) c.w = c.base;
  for (let it = 0; it < 5; it++) {
    const A = new Float64Array(36), Bm = new Float64Array(18);
    let wsum = 0;
    for (const c of cells) {
      const f = [1, c.x, c.y, c.x * c.x, c.x * c.y, c.y * c.y], w = c.w; wsum += w;
      for (let i = 0; i < 6; i++) {
        for (let j = 0; j < 6; j++) A[i * 6 + j] += w * f[i] * f[j];
        Bm[i * 3] += w * f[i] * c.r; Bm[i * 3 + 1] += w * f[i] * c.g; Bm[i * 3 + 2] += w * f[i] * c.b;
      }
    }
    if (wsum < 4) break;
    for (let i = 1; i < 6; i++) A[i * 6 + i] += (i > 2 ? 0.02 : 0.002) * wsum; // gentle ridge: stay close to a flat sheet
    if (!solve(A, Bm, 6, 3)) break;
    for (let i = 0; i < 6; i++) { coef[i] = Bm[i * 3]; coef[6 + i] = Bm[i * 3 + 1]; coef[12 + i] = Bm[i * 3 + 2]; }
    ok = true;
    for (const c of cells) {
      const f = [1, c.x, c.y, c.x * c.x, c.x * c.y, c.y * c.y];
      let p = 0; for (let i = 0; i < 6; i++) p += f[i] * (coef[i] + coef[6 + i] + coef[12 + i]) / 3;
      const res = c.lum - p;
      c.w = c.base * (res < -0.07 ? 0.01 : res < -0.03 ? 0.25 : 1);
    }
  }
  if (!ok) { coef.fill(0); coef[0] = coef[6] = coef[12] = Math.max(0.3, ref); }
  const at = (xn, yn, ch) => {
    const o = ch * 6;
    return clamp(coef[o] + coef[o + 1] * xn + coef[o + 2] * yn + coef[o + 3] * xn * xn + coef[o + 4] * xn * yn + coef[o + 5] * yn * yn, 0.12, 1.3);
  };
  return { at };
}

// ---------- segmentation ----------

function segment(ink, W, H) {
  const N = W * H;
  // threshold from the paper noise floor
  const hist = new Int32Array(256);
  for (let i = 0; i < N; i++) hist[Math.min(255, (ink[i] * 255) | 0)]++;
  let acc = 0, p30 = 0;
  for (let b = 0; b < 256; b++) { acc += hist[b]; if (acc >= N * 0.3) { p30 = b / 255; break; } }
  const T = clamp(p30 * 2.2 + 0.09, 0.10, 0.2), TH = Math.max(T * 1.7, 0.19);
  // hysteresis
  const weak = new Uint8Array(N), I = new Uint8Array(N), stack = new Int32Array(N);
  let sp = 0;
  for (let i = 0; i < N; i++) { if (ink[i] > T) weak[i] = 1; if (ink[i] > TH) { I[i] = 1; stack[sp++] = i; } }
  while (sp) {
    const i = stack[--sp], x = i % W;
    const tryP = (j) => { if (weak[j] && !I[j]) { I[j] = 1; stack[sp++] = j; } };
    if (x > 0) tryP(i - 1); if (x < W - 1) tryP(i + 1); if (i >= W) tryP(i - W); if (i < N - W) tryP(i + W);
  }
  // table / background that is not paper: big blobs glued to the photo border
  const removed = new Uint8Array(N);
  {
    const { lab, comps } = label(I, W, H, true);
    const perim = 2 * (W + H), kill = new Uint8Array(comps.length + 1);
    for (const c of comps) if (c.border > perim * 0.12 || (c.area > N * 0.22 && c.border > perim * 0.03)) kill[c.id] = 1;
    for (let i = 0; i < N; i++) if (kill[lab[i]]) { I[i] = 0; removed[i] = 1; }
  }

  const sc = Math.max(W, H) / 480;
  const pickMain = (F) => {
    const { lab, comps } = label(F, W, H, false);
    let best = null, bestScore = 0;
    const diag = Math.hypot(W, H);
    for (const c of comps) {
      if (c.area < N * 0.004) continue;
      const bw = c.x1 - c.x0 + 1, bh = c.y1 - c.y0 + 1;
      const cen = 1 - Math.hypot(c.cx - W / 2, c.cy - H / 2) / (0.6 * diag);
      const bf = c.border / (2 * (bw + bh));
      const score = c.area * (0.35 + 0.65 * sat(cen)) * (1 - Math.min(0.92, bf * 2.5));
      if (score > bestScore) { bestScore = score; best = c; }
    }
    return { lab, comps, best };
  };

  const fillAt = (Iin, r) => {
    const dI = distTo(Iin, W, H, 1);
    const pass = new Uint8Array(N);
    for (let i = 0; i < N; i++) pass[i] = dI[i] > r ? 1 : 0;
    const bg = floodFromBorder(pass, W, H);
    // erode the filled region back by r (keeps outline thickness, keeps the enclosed interior)
    const dBg = distTo(bg, W, H, 1);
    const F = new Uint8Array(N);
    for (let i = 0; i < N; i++) F[i] = (Iin[i] || (!bg[i] && dBg[i] > r + 0.5)) ? 1 : 0;
    return F;
  };

  let Icur = I, result = null;
  for (let attempt = 0; attempt < 2 && !result; attempt++) {
    const radii = [1.2, 2.6, 4.5, 7.5].map((r) => r * sc);
    const tries = radii.map((r) => { const F = fillAt(Icur, r); const m = pickMain(F); return { r, F, ...m, area: m.best ? m.best.area : 0 }; });
    const sane = tries.filter((t) => t.best && t.area < N * 0.78);
    if (sane.length) {
      const maxA = Math.max(...sane.map((t) => t.area));
      result = sane.find((t) => t.area >= maxA * 0.88);
    } else if (tries.some((t) => t.best)) {
      // everything got enclosed: the sheet edge / a drawn frame. Remove ink hugging the outer contour and retry.
      const t = tries.find((q) => q.best);
      const inside = new Uint8Array(N);
      for (let i = 0; i < N; i++) inside[i] = t.lab[i] === t.best.id ? 1 : 0;
      const dOut = distTo(inside, W, H, 0);
      const band = 0.05 * Math.min(W, H);
      const I2 = new Uint8Array(N);
      for (let i = 0; i < N; i++) I2[i] = Icur[i] && dOut[i] > band ? 1 : 0;
      Icur = I2;
    }
  }
  if (!result || !result.best) return null;

  // main component + nearby detached details (flames, smoke, flags)
  const { lab, comps, best } = result;
  const keep = new Uint8Array(comps.length + 1);
  keep[best.id] = 1;
  const mx = (best.x1 - best.x0) * 0.09 + 3, my = (best.y1 - best.y0) * 0.09 + 3;
  for (const c of comps) {
    if (c === best || c.area < best.area * 0.004 || c.area > best.area * 0.4) continue;
    if (c.border > 6) continue;
    const cwid = c.x1 - c.x0 + 1, chei = c.y1 - c.y0 + 1;
    if (cwid > chei * 7 && cwid > (best.x1 - best.x0) * 0.5) continue; // a road / ground line
    if (c.x1 >= best.x0 - mx && c.x0 <= best.x1 + mx && c.y1 >= best.y0 - my && c.y0 <= best.y1 + my) keep[c.id] = 1;
  }
  const M = new Uint8Array(N);
  for (let i = 0; i < N; i++) M[i] = keep[lab[i]] ? 1 : 0;
  // soften stair-steps and close hairline notches
  const f = new Float32Array(N); for (let i = 0; i < N; i++) f[i] = M[i];
  const bl = boxBlur(f, W, H, Math.max(1, Math.round(1.2 * sc)), 2);
  for (let i = 0; i < N; i++) M[i] = bl[i] > 0.5 ? 1 : 0;
  removeGroundLine(M, W, H);
  return { M, I: Icur, T, removed };
}

/** Kids love to draw a road under the car. Strip thin horizontal runs at ground level so they don't glue to the wheels. */
function removeGroundLine(M, W, H) {
  let x0 = W, y0 = H, x1 = 0, y1 = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (M[y * W + x]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 <= x0) return;
  const bh = y1 - y0 + 1, thin = Math.max(3, 0.05 * bh), zone = y1 - 0.24 * bh;
  let changed = 0;
  const cut = [];
  for (let x = x0; x <= x1; x++) {
    let y = y1; while (y >= y0 && !M[y * W + x]) y--;
    if (y < zone) continue;
    let t = 0; while (y - t >= y0 && M[(y - t) * W + x]) t++;
    if (t <= thin) cut.push([x, y, t]);
  }
  // only when it really is a long line (not a tiny detail)
  if (cut.length < (x1 - x0) * 0.3) return;
  for (const [x, y, t] of cut) { for (let k = 0; k < t; k++) M[(y - k) * W + x] = 0; changed++; }
  if (!changed) return;
  const { lab, comps } = label(M, W, H, false);
  if (comps.length > 1) {
    const main = comps.reduce((a, b) => (b.area > a.area ? b : a));
    for (let i = 0; i < W * H; i++) if (M[i] && lab[i] !== main.id) { const c = comps[lab[i] - 1]; if (c.area < main.area * 0.02) M[i] = 0; }
  }
}

// ---------- wheels ----------

function bboxOf(M, W, H) {
  let x0 = W, y0 = H, x1 = -1, y1 = -1, area = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (M[y * W + x]) { area++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  return { x0, y0, x1, y1, area };
}

/** Gradient Hough for circle centres: every concentric circle of a wheel (tyre, hub, rim) votes for the same point. */
function houghField(M, ink, W, H, box) {
  const { x0, y0, x1, y1 } = box, bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const rmin = Math.max(4, 0.05 * bw), rmax = Math.min(0.31 * bw, 0.62 * bh);
  const cw = bw + 8, chh = bh + 8, ox = x0 - 4, oy = y0 - 4;
  const E = new Float32Array(cw * chh), GXv = new Float32Array(cw * chh), GYv = new Float32Array(cw * chh);
  const src = new Float32Array(cw * chh);
  for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
    const X = clamp(x + ox, 0, W - 1), Y = clamp(y + oy, 0, H - 1), i = Y * W + X;
    src[y * cw + x] = ink[i] * 0.8 + M[i] * 0.6;
  }
  const sb = boxBlur(src, cw, chh, 1, 2);
  let emax = 0;
  for (let y = 1; y < chh - 1; y++) for (let x = 1; x < cw - 1; x++) {
    const i = y * cw + x, gx = sb[i + 1] - sb[i - 1], gy = sb[i + cw] - sb[i - cw], m = Math.hypot(gx, gy);
    E[i] = m; GXv[i] = gx; GYv[i] = gy; if (m > emax) emax = m;
  }
  const C = new Float32Array(cw * chh), thr = emax * 0.22;
  const rstep = Math.max(1, (rmax - rmin) / 36);
  for (let y = Math.floor(chh * 0.2); y < chh - 1; y++) for (let x = 1; x < cw - 1; x++) {
    const i = y * cw + x, m = E[i];
    if (m < thr) continue;
    const nx = GXv[i] / m, ny = GYv[i] / m, wgt = Math.min(m, emax * 0.6);
    for (let r = rmin; r <= rmax; r += rstep) {
      for (let s = -1; s <= 1; s += 2) {
        const cx = Math.round(x + s * r * nx), cy = Math.round(y + s * r * ny);
        if (cx >= 0 && cy >= 0 && cx < cw && cy < chh) C[cy * cw + cx] += wgt / r;
      }
    }
  }
  const Cb = boxBlur(C, cw, chh, Math.max(1, Math.round(bw * 0.012)), 2);
  let cmax = 0; for (let i = 0; i < Cb.length; i++) if (Cb[i] > cmax) cmax = Cb[i];
  const peaks = [];
  for (let k = 0; k < 8; k++) {
    let bi = -1, bv = cmax * 0.35;
    for (let y = Math.floor(chh * 0.38); y < chh; y++) for (let x = 0; x < cw; x++) {
      const v = Cb[y * cw + x];
      if (v <= bv) continue;
      let okk = true;
      for (const t of peaks) if (Math.hypot(t.px - x, t.py - y) < 0.11 * bw) { okk = false; break; }
      if (okk) { bv = v; bi = y * cw + x; }
    }
    if (bi < 0) break;
    const px = bi % cw, py = (bi / cw) | 0;
    peaks.push({ px, py, x: px + ox, y: py + oy, c: bv / cmax });
  }
  /** Strongest ring around a centre by edge energy (works for wheels drawn inside the body or as outlines). */
  const ringAt = (cx, cy) => {
    let best = 0, br = 0, sum = 0, cnt = 0;
    for (let r = rmin; r <= rmax; r += 1) {
      let e = 0;
      for (let a = 0; a < 40; a++) {
        const t = a / 40 * Math.PI * 2, x = Math.round(cx + Math.cos(t) * r) - ox, y = Math.round(cy + Math.sin(t) * r) - oy;
        if (x >= 0 && y >= 0 && x < cw && y < chh) e += E[y * cw + x];
      }
      e /= 40; sum += e; cnt++;
      const v = e * Math.pow(r, 0.3);
      if (v > best) { best = v; br = r; }
    }
    return { r: br, strength: cnt ? best / (Math.pow(br, 0.3) * (sum / cnt + 1e-6)) : 0 };
  };
  return { peaks, ringAt, rmin, rmax };
}

/**
 * A road line under the car closes the gap between wheels, underbody and road, and the fill turns it into a slab.
 * Carve that slab away (column by column: thin ink at ground level, paper above it, then the real underbody).
 */
function carveSlab(M, I, W, H, box, protect) {
  const { x0, y0, x1, y1 } = box, bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const thin = Math.max(3, 0.05 * bh), level = y1 - 0.045 * bh, minGap = Math.max(2, 0.03 * bh);
  const cuts = [];
  for (let x = x0; x <= x1; x++) {
    let yb = y1; while (yb >= y0 && !M[yb * W + x]) yb--;
    if (yb < level) continue;
    let y = yb, t = 0;
    while (y >= y0 && M[y * W + x] && !I[y * W + x] && yb - y < 3) y--; // tolerate a soft mask edge below the ink
    while (y >= y0 && M[y * W + x] && I[y * W + x]) { y--; t++; }
    if (t > thin) continue;
    let gap = 0;
    while (y >= y0 && M[y * W + x] && !I[y * W + x]) { y--; gap++; }
    if (gap < minGap || y < y0 || !M[y * W + x]) continue; // must end at more ink inside the car
    if (protect.some((p) => Math.abs(x - p.x) < p.r * 1.05 && yb - p.y < p.r * 1.08)) continue;
    cuts.push([x, yb, y]);
  }
  if (cuts.length < bw * 0.28) return false;
  for (const [x, yb, yu] of cuts) for (let y = yb; y > yu; y--) M[y * W + x] = 0;
  const { lab, comps } = label(M, W, H, false);
  if (comps.length > 1) {
    const main = comps.reduce((a, b) => (b.area > a.area ? b : a));
    for (let i = 0; i < W * H; i++) if (M[i] && lab[i] !== main.id && comps[lab[i] - 1].area < main.area * 0.01) M[i] = 0;
  }
  return true;
}

function findWheels(M, I, W, H, box, hf) {
  const { x0, y0, x1, y1 } = box, bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const inM = (x, y) => x >= 0 && y >= 0 && x < W && y < H && M[(y | 0) * W + (x | 0)] === 1;
  const isInk = (x, y) => x >= 0 && y >= 0 && x < W && y < H && I[(y | 0) * W + (x | 0)] === 1;
  const bottom = new Float32Array(bw).fill(-1);
  for (let x = x0; x <= x1; x++) for (let y = y1; y >= y0; y--) if (M[y * W + x]) { bottom[x - x0] = y; break; }
  let Gy = 0; for (let i = 0; i < bw; i++) if (bottom[i] > Gy) Gy = bottom[i];
  const { rmin, rmax } = hf;

  // --- proposals 1: silhouette bumps below the underbody ---
  const proposals = [];
  const valid = Array.from(bottom).filter((v) => v >= 0);
  const U = percentile(valid, 0.2), clearance = Gy - U;
  if (clearance > 0.035 * bh) {
    const L = Gy - clearance * 0.5;
    let run = -1;
    for (let i = 0; i <= bw; i++) {
      const on = i < bw && bottom[i] >= L;
      if (on && run < 0) run = i;
      if (!on && run >= 0) {
        const w = i - run;
        if (w >= 0.05 * bw) {
          let lo = 0; for (let k = run; k < i; k++) if (bottom[k] > lo) lo = bottom[k];
          const h = Math.max(1, lo - L), r = clamp((w * w / 4 + h * h) / (2 * h), rmin, rmax);
          proposals.push({ x: x0 + run + w / 2, y: lo - r, r, src: 'bump' });
        }
        run = -1;
      }
    }
  }
  // --- proposals 2: Hough centres ---
  for (const p of hf.peaks) proposals.push({ x: p.x, y: p.y, r: 0, src: 'hough', c: p.c });

  // --- validate each proposal: the silhouette below the centre must be a circular arc ---
  const angles = []; for (let a = 25; a <= 155; a += 5) angles.push(a * Math.PI / 180);
  const fan = (cx, cy) => {
    const ds = [];
    for (const a of angles) {
      const dx = Math.cos(a), dy = Math.sin(a);
      let d = 0, lastInk = 0;
      while (d < rmax * 1.6 && inM(cx + dx * (d + 1), cy + dy * (d + 1))) { d += 0.5; if (isInk(cx + dx * d, cy + dy * d)) lastInk = d; }
      ds.push(Math.min(d, lastInk + 1.5)); // a wheel ends where its ink ends (not at a filled road slab below it)
    }
    const centre = ds.slice(6, 21).sort((p, q) => p - q), r = centre[centre.length >> 1];
    const tol = Math.max(1.5, 0.14 * r);
    let good = 0, spread = 0;
    for (const d of ds) { if (Math.abs(d - r) <= tol) good++; spread += Math.min(tol * 2, Math.abs(d - r)); }
    return { r, round: good / ds.length, spread: spread / ds.length / Math.max(1, r) };
  };
  const discInside = (cx, cy, r) => {
    let n = 0, k = 0;
    for (let a = 0; a < 16; a++) for (const q of [0.35, 0.7, 0.92]) {
      const t = a / 16 * Math.PI * 2; n++;
      if (inM(cx + Math.cos(t) * r * q, cy + Math.sin(t) * r * q)) k++;
    }
    return k / n;
  };

  const cands = [];
  for (const p of proposals) {
    let bx = p.x, by = p.y, bf = null, bs = -1;
    const span = Math.max(2, Math.round(bw * 0.02));
    for (let dy = -span * 2; dy <= span * 2; dy += span / 2) for (let dx = -span * 2; dx <= span * 2; dx += span / 2) {
      const x = p.x + dx, y = p.y + dy;
      if (!inM(x, y)) continue;
      const f = fan(x, y), s = f.round - f.spread * 0.6;
      if (s > bs) { bs = s; bf = f; bx = x; by = y; }
    }
    if (!bf) continue;
    let r = bf.r, score = 0;
    const lowEnough = (rr) => by + rr >= Gy - 0.16 * bh;
    if (bf.round >= 0.6 && r >= rmin && r <= rmax * 1.05 && lowEnough(r) && by - y0 > 0.3 * bh) {
      score = bf.round + (p.c || 0.5) * 0.3;
    } else if (p.src === 'hough' && p.c > 0.6) {
      const rd = hf.ringAt(p.x, p.y);
      const colBottom = bottom[clamp(Math.round(p.x) - x0, 0, bw - 1)];
      if (rd.strength > 2.0 && rd.r >= 0.085 * bw && Math.abs(p.y + rd.r - colBottom) < 0.1 * bh && lowEnough(rd.r) && p.y - y0 > 0.4 * bh) {
        bx = p.x; by = p.y; r = rd.r; score = 0.45 + p.c * 0.2;
      }
    }
    if (score <= 0) continue;
    if (discInside(bx, by, r) < 0.7) continue;
    { // a wheel is something drawn: either inked-in, or a clear ring of that size
      let k = 0, nn = 0;
      for (let a = 0; a < 20; a++) for (const q of [0.3, 0.6, 0.85]) { const t = a / 20 * Math.PI * 2; nn++; if (isInk(bx + Math.cos(t) * r * q, by + Math.sin(t) * r * q)) k++; }
      if (k / nn < 0.4) { const rd = hf.ringAt(bx, by); if (!(rd.strength > 1.6 && rd.r > r * 0.3)) continue; }
    }
    cands.push({ x: bx, y: by, r, score });
  }
  cands.sort((a, b) => b.score - a.score);
  const wheels = [];
  for (const c of cands) {
    if (wheels.length >= 4) break;
    if (wheels.every((w) => Math.hypot(w.x - c.x, w.y - c.y) > 0.8 * (w.r + c.r))) wheels.push(c);
  }
  if (wheels.length > 1) {
    const med = wheels.map((w) => w.r).sort((a, b) => a - b)[wheels.length >> 1];
    for (let i = wheels.length - 1; i >= 0; i--) if (wheels[i].r < med * 0.5 || wheels[i].r > med * 2.1) wheels.splice(i, 1);
  }
  wheels.sort((a, b) => a.x - b.x);
  return wheels;
}

// ---------- stats ----------

export const STAT_KEYS = ['speed', 'accel', 'grip', 'jump', 'ram'];
export const STAT_LABELS = { speed: 'Скорость', accel: 'Разгон', grip: 'Сцепление', jump: 'Прыгучесть', ram: 'Таран' };

export const ABILITIES = {
  fire: { name: 'Огненное нитро', icon: '🔥', color: '#ff5a1f', desc: 'мощный рывок на форсаже' },
  bolt: { name: 'Разряд молнии', icon: '⚡', color: '#ffd92e', desc: 'мгновенный бросок вперёд' },
  spring: { name: 'Супер-прыжок', icon: '🌿', color: '#49d65f', desc: 'перепрыгивает препятствия' },
  ice: { name: 'Ледяной след', icon: '❄️', color: '#58c8ff', desc: 'замораживает соперника' },
  magic: { name: 'Волшебный призрак', icon: '✨', color: '#c66bff', desc: 'проходит сквозь преграды' },
  rainbow: { name: 'Радужный турбо', icon: '🌈', color: '#ff7bd5', desc: 'ускорение на радуге' },
  ram: { name: 'Бульдозер', icon: '💥', color: '#c9ced8', desc: 'таран с ударной волной' },
};

function hueAbility(h) {
  if (h >= 345 || h < 37) return 'fire';
  if (h < 72) return 'bolt';
  if (h < 165) return 'spring';
  if (h < 246) return 'ice';
  return 'magic';
}
const HUE_NAMES = [[14, 'красный'], [37, 'оранжевый'], [72, 'жёлтый'], [165, 'зелёный'], [200, 'бирюзовый'], [246, 'синий'], [292, 'фиолетовый'], [345, 'розовый'], [361, 'красный']];
const hueName = (h) => HUE_NAMES.find((q) => h < q[0])[1];

function computeStats(m) {
  const sleek = sat((m.aspect - 1.3) / 1.9);
  const big = m.wheelCount ? sat((m.wheelRel - 0.26) / 0.42) : 0.45;
  const boxy = sat((m.fill - 0.5) / 0.32);
  const wedge = sat(m.wedge / 0.6);
  const spiky = sat((0.93 - m.solidity) / 0.22);
  const many = sat((m.wheelCount - 1) / 3);
  const raw = {
    speed: 0.22 + 0.46 * sleek + 0.2 * wedge + 0.1 * (1 - big) + 0.08 * m.warm,
    accel: 0.2 + 0.34 * (1 - boxy) + 0.3 * (1 - big) + 0.12 * many + 0.08 * (1 - sleek),
    grip: 0.2 + 0.3 * spiky + 0.18 * sleek + 0.22 * many + 0.16 * (1 - big) + 0.06 * m.detail,
    jump: 0.14 + 0.72 * big + 0.12 * (1 - sleek) + 0.06 * (1 - boxy),
    ram: 0.14 + 0.42 * boxy + 0.26 * (1 - sleek) + 0.2 * m.dark + 0.1 * big,
  };
  // equalise the total so every drawing is competitive, but keeps its own profile
  const stats = {};
  let sum = 0; for (const k of STAT_KEYS) sum += raw[k];
  let over = 0;
  for (const k of STAT_KEYS) stats[k] = raw[k] * 2.8 / sum;
  for (let it = 0; it < 3; it++) {
    over = 0; let free = 0;
    for (const k of STAT_KEYS) { if (stats[k] > 0.97) { over += stats[k] - 0.97; stats[k] = 0.97; } else if (stats[k] < 0.14) { over -= 0.14 - stats[k]; stats[k] = 0.14; } else free++; }
    if (Math.abs(over) < 1e-4 || !free) break;
    for (const k of STAT_KEYS) if (stats[k] < 0.97 && stats[k] > 0.14) stats[k] += over / free;
  }
  return { stats, parts: { sleek, big, boxy, wedge, spiky, many } };
}

// ---------- main entry ----------

/**
 * @param source  HTMLImageElement | ImageBitmap | HTMLCanvasElement
 * @returns {{ok:boolean, reason?:string, ...}}
 */
export function analyzeDrawing(source, opts = {}) {
  const sw = source.naturalWidth || source.videoWidth || source.width, sh = source.naturalHeight || source.videoHeight || source.height;
  if (!sw || !sh) return { ok: false, reason: 'Не удалось прочитать изображение' };
  const sc = Math.min(1, AN / Math.max(sw, sh));
  const W = Math.max(16, Math.round(sw * sc)), H = Math.max(16, Math.round(sh * sc)), N = W * H;
  const cv = makeCanvas(W, H), cx = cv.getContext('2d', { willReadFrequently: true });
  cx.imageSmoothingQuality = 'high';
  cx.drawImage(source, 0, 0, W, H);
  const px = cx.getImageData(0, 0, W, H).data;
  const R = new Float32Array(N), G = new Float32Array(N), B = new Float32Array(N);
  for (let i = 0; i < N; i++) { R[i] = px[i * 4] / 255; G[i] = px[i * 4 + 1] / 255; B[i] = px[i * 4 + 2] / 255; }

  const paper = fitPaper(R, G, B, W, H);
  const ink = new Float32Array(N), nr = new Float32Array(N), ng = new Float32Array(N), nb = new Float32Array(N);
  for (let y = 0; y < H; y++) {
    const yn = (y / (H - 1)) * 2 - 1;
    for (let x = 0; x < W; x++) {
      const i = y * W + x, xn = (x / (W - 1)) * 2 - 1;
      const r = Math.min(1, R[i] / paper.at(xn, yn, 0)), g = Math.min(1, G[i] / paper.at(xn, yn, 1)), b = Math.min(1, B[i] / paper.at(xn, yn, 2));
      nr[i] = r; ng[i] = g; nb[i] = b;
      ink[i] = 1 - Math.min(r, g, b);
    }
  }
  const inkS = boxBlur(ink, W, H, 1, 1);
  const seg = segment(inkS, W, H);
  if (!seg) return { ok: false, reason: 'Не нашёл рисунок на фото. Попробуй снять ближе, на светлой бумаге.' };
  const { M } = seg;

  // bounding box, wheels (and a road line fused under the car, if any)
  let box = bboxOf(M, W, H);
  if (box.x1 - box.x0 < 24 || box.y1 - box.y0 < 12 || box.area < N * 0.006) return { ok: false, reason: 'Рисунок слишком мелкий — сфотографируй его крупнее.' };
  let hf = houghField(M, inkS, W, H, box);
  {
    const bh0 = box.y1 - box.y0 + 1, bw0 = box.x1 - box.x0 + 1;
    const protect = hf.peaks.map((p) => ({ ...p, ...hf.ringAt(p.x, p.y) })).filter((p) => p.strength > 1.7 && p.r > 0.07 * bw0 && p.y + p.r > box.y1 - 0.14 * bh0);
    if (carveSlab(M, seg.I, W, H, box, protect)) { removeGroundLine(M, W, H); box = bboxOf(M, W, H); hf = houghField(M, inkS, W, H, box); }
  }
  const { x0, y0, x1, y1, area } = box;
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  let wheels = findWheels(M, seg.I, W, H, box, hf);
  if (opts.noWheels) wheels = [];

  // ----- crop & body mask (wheels cut out, they become real spinning wheels) -----
  const pad = 4;
  const cx0 = Math.max(0, x0 - pad), cy0 = Math.max(0, y0 - pad), cx1 = Math.min(W - 1, x1 + pad), cy1 = Math.min(H - 1, y1 + pad);
  const cw = cx1 - cx0 + 1, ch = cy1 - cy0 + 1;
  const full = new Uint8Array(cw * ch), body = new Uint8Array(cw * ch);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const v = M[(y + cy0) * W + x + cx0];
    full[y * cw + x] = v;
    let b = v;
    if (b) for (const w of wheels) { const dx = x + cx0 - w.x, dy = y + cy0 - w.y; if (dx * dx + dy * dy < w.r * w.r * 1.1) { b = 0; break; } }
    body[y * cw + x] = b;
  }
  if (wheels.length) { // drop slivers left around the wheels
    const { lab, comps } = label(body, cw, ch, false);
    if (comps.length > 1) {
      const main = comps.reduce((a, b) => (b.area > a.area ? b : a));
      const kill = new Uint8Array(comps.length + 1);
      for (const c of comps) {
        if (c === main) continue;
        const nearWheel = wheels.some((w) => Math.hypot(c.cx + cx0 - w.x, c.cy + cy0 - w.y) < w.r * 1.55);
        if (c.area < main.area * 0.012 || (nearWheel && c.area < main.area * 0.08)) kill[c.id] = 1;
      }
      for (let i = 0; i < body.length; i++) if (kill[lab[i]]) body[i] = 0;
    }
  }
  let bodyArea = 0; for (let i = 0; i < body.length; i++) bodyArea += body[i];
  if (bodyArea < area * 0.2) { wheels = []; body.set(full); } // "wheels" ate the car: treat it as a hovering body

  const groundY = wheels.length ? Math.max(...wheels.map((w) => w.y + w.r)) : y1 + 1;

  // ----- shape metrics -----
  const top = new Float32Array(bw), bot = new Float32Array(bw);
  for (let x = x0; x <= x1; x++) {
    let t = -1, b = -1;
    for (let y = y0; y <= y1; y++) if (M[y * W + x]) { if (t < 0) t = y; b = y; }
    top[x - x0] = t; bot[x - x0] = b;
  }
  const heights = []; for (let i = 0; i < bw; i++) if (top[i] >= 0) heights.push(groundY - top[i]);
  const hmax = percentile(heights, 0.95) || bh;
  let cabS = 0, cabN = 0;
  for (let i = 0; i < bw; i++) if (top[i] >= 0) { const h = groundY - top[i]; if (h > 0.78 * hmax) { cabS += i; cabN++; } }
  const cabin = cabN ? cabS / cabN / bw : 0.5;
  const noseCols = Math.max(2, Math.round(bw * 0.18));
  const noseH = (dir) => { let s = 0, n = 0; for (let k = 0; k < noseCols; k++) { const i = dir > 0 ? bw - 1 - k : k; if (top[i] >= 0) { s += groundY - top[i]; n++; } } return n ? s / n : hmax; };
  // the cabin sits towards the rear and the nose is the lower end; ties: most kids draw cars facing left
  const fscore = (0.5 - cabin) * 2 + (noseH(-1) - noseH(1)) / hmax;
  let facing = Math.abs(fscore) > 0.07 ? (fscore > 0 ? 1 : -1) : -1;
  if (opts.facing) facing = opts.facing;
  const hull = (arr, upper) => { // monotone chain on the profile
    const pts = []; for (let i = 0; i < bw; i++) if (arr[i] >= 0) pts.push([i, arr[i]]);
    const st = [];
    for (const p of pts) {
      while (st.length >= 2) {
        const a = st[st.length - 2], b = st[st.length - 1];
        const cr = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
        if (upper ? cr <= 0 : cr >= 0) st.pop(); else break;
      }
      st.push(p);
    }
    let A = 0; for (let i = 1; i < st.length; i++) A += (st[i][0] - st[i - 1][0]) * (st[i][1] + st[i - 1][1]) / 2;
    return A;
  };
  const hullArea = Math.max(1, hull(bot, false) - hull(top, true) + bw);
  const solidity = clamp(area / hullArea, 0.3, 1);

  // colours (on white-balanced pixels inside the drawing)
  const hbin = new Float32Array(12), hr = new Float32Array(12), hg = new Float32Array(12), hb = new Float32Array(12), hcx = new Float32Array(12), hcy = new Float32Array(12);
  let chroma = 0, dark = 0, n = 0, edge = 0, en = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = y * W + x; if (!M[i]) continue;
    n++;
    const [h, s, v] = rgbToHsv(nr[i], ng[i], nb[i]);
    if (v < 0.32) dark++;
    if (s > 0.28 && v > 0.25) { chroma++; const b = Math.min(11, (h / 30) | 0), w = s * v; hbin[b] += w; hcx[b] += Math.cos(h * Math.PI / 180) * w; hcy[b] += Math.sin(h * Math.PI / 180) * w; hr[b] += nr[i] * w; hg[b] += ng[i] * w; hb[b] += nb[i] * w; }
    if (x > x0 && x < x1 && y > y0 && y < y1) { edge += Math.abs(inkS[i + 1] - inkS[i - 1]) + Math.abs(inkS[i + W] - inkS[i - W]); en++; }
  }
  let hsum = 0, peak = 0; for (let b = 0; b < 12; b++) { hsum += hbin[b]; if (hbin[b] > hbin[peak]) peak = b; }
  // merge neighbours for a stable dominant hue
  let hueX = 0, hueY = 0;
  for (const b of [(peak + 11) % 12, peak, (peak + 1) % 12]) { hueX += hcx[b]; hueY += hcy[b]; }
  let hue = Math.atan2(hueY, hueX) * 180 / Math.PI; if (hue < 0) hue += 360;
  const chromaFrac = n ? chroma / n : 0, darkFrac = n ? dark / n : 0;
  let colourful = 0; for (let b = 0; b < 12; b++) if (hbin[b] > hsum * 0.11) colourful++;
  let ability;
  if (chromaFrac < 0.07) ability = 'ram';
  else if (colourful >= 4) ability = 'rainbow';
  else ability = hueAbility(hue);
  let accent;
  if (chromaFrac < 0.07) accent = [0.72, 0.76, 0.84];
  else {
    const w = hbin[peak] || 1; const [h, s, v] = rgbToHsv(hr[peak] / w, hg[peak] / w, hb[peak] / w);
    accent = hsvToRgb(h, clamp(s * 1.15, 0.55, 1), clamp(v * 1.15, 0.75, 1));
  }
  const warm = chromaFrac < 0.07 ? 0 : sat(1 - Math.min(Math.abs(hue - 20), 360 - Math.abs(hue - 20)) / 70) * sat(chromaFrac * 2);

  const wheelRel = wheels.length ? (wheels.reduce((s, w) => s + w.r * 2, 0) / wheels.length) / bh : 0;
  const metrics = {
    aspect: bw / Math.max(1, groundY - y0), fill: area / (bw * bh), solidity, wedge: clamp(1 - noseH(facing) / hmax, 0, 1),
    wheelCount: wheels.length, wheelRel, warm, dark: sat(darkFrac * 2.2), detail: sat((en ? edge / en : 0) / 0.09),
    chroma: chromaFrac, hue, colourful, cabin,
  };
  const { stats, parts } = computeStats(metrics);

  const traits = [];
  traits.push(parts.sleek > 0.62 ? '🏎 низкая и стремительная' : parts.sleek < 0.3 ? '🚚 высокая и мощная' : '🚗 сбалансированный кузов');
  if (!wheels.length) traits.push('🛸 колёс нет — летит на воздушной подушке');
  else traits.push(`🛞 колёс: ${wheels.length}, ${parts.big > 0.62 ? 'огромные' : parts.big < 0.3 ? 'маленькие и шустрые' : 'средние'}`);
  if (parts.spiky > 0.5) traits.push('🪽 спойлеры и выступы — прижимная сила');
  if (parts.wedge > 0.6) traits.push('🔻 острый нос — режет воздух');
  if (chromaFrac >= 0.07) traits.push(`🎨 главный цвет: ${ability === 'rainbow' ? 'вся радуга' : hueName(hue)}`); else traits.push('✏️ карандашный набросок — чистая сталь');
  if (metrics.detail > 0.6) traits.push('⭐ много деталей — способность заряжается быстрее');

  // ----- texture (higher resolution, white-balanced, colours bled past the outline) -----
  const sx0 = cx0 / sc, sy0 = cy0 / sc, scw = cw / sc, sch = ch / sc;
  const TW = Math.round(clamp(scw, 256, 1024)), TH = Math.max(8, Math.round(TW * ch / cw));
  const tex = makeCanvas(TW, TH), tctx = tex.getContext('2d', { willReadFrequently: true });
  tctx.imageSmoothingQuality = 'high';
  tctx.drawImage(source, sx0, sy0, scw, sch, 0, 0, TW, TH);
  const tid = tctx.getImageData(0, 0, TW, TH), td = tid.data;
  const fullF = new Float32Array(cw * ch); for (let i = 0; i < full.length; i++) fullF[i] = full[i];
  const fullS = boxBlur(fullF, cw, ch, 1, 1);
  const sample = (f, fx, fy) => {
    const xx = clamp(fx, 0, cw - 1.001), yy = clamp(fy, 0, ch - 1.001), ix = xx | 0, iy = yy | 0, ax = xx - ix, ay = yy - iy, o = iy * cw + ix;
    return (f[o] * (1 - ax) + f[o + 1] * ax) * (1 - ay) + (f[o + cw] * (1 - ax) + f[o + cw + 1] * ax) * ay;
  };
  const alpha = new Uint8Array(TW * TH);
  const edgeDist = distTo(full, cw, ch, 0);
  for (let y = 0; y < TH; y++) {
    const ay = (y + 0.5) / TH * ch - 0.5, yn = ((cy0 + ay) / (H - 1)) * 2 - 1;
    for (let x = 0; x < TW; x++) {
      const ax = (x + 0.5) / TW * cw - 0.5, xn = ((cx0 + ax) / (W - 1)) * 2 - 1, o = (y * TW + x) * 4;
      let r = Math.min(1, td[o] / 255 / paper.at(xn, yn, 0) * 1.03), g = Math.min(1, td[o + 1] / 255 / paper.at(xn, yn, 1) * 1.03), b = Math.min(1, td[o + 2] / 255 / paper.at(xn, yn, 2) * 1.03);
      const l = 0.3 * r + 0.59 * g + 0.11 * b; // marker colours look dull on photos: restore punch
      r = clamp(l + (r - l) * 1.28); g = clamp(l + (g - l) * 1.28); b = clamp(l + (b - l) * 1.28);
      r = Math.pow(r, 1.12); g = Math.pow(g, 1.12); b = Math.pow(b, 1.12);
      td[o] = r * 255; td[o + 1] = g * 255; td[o + 2] = b * 255;
      alpha[y * TW + x] = clamp(sample(fullS, ax, ay) * 2 - 0.5) * 255;

    }
  }
  // cut-out sticker for the UI (before bleeding)
  const cut = makeCanvas(TW, TH), cctx = cut.getContext('2d');
  const cid = cctx.createImageData(TW, TH);
  for (let i = 0; i < TW * TH; i++) { cid.data[i * 4] = td[i * 4]; cid.data[i * 4 + 1] = td[i * 4 + 1]; cid.data[i * 4 + 2] = td[i * 4 + 2]; cid.data[i * 4 + 3] = alpha[i]; }
  cctx.putImageData(cid, 0, 0);
  // The outermost band of the drawing is repainted with the strongest ink found just inside it (the core of the
  // outline stroke). On the inflated 3D body this band is what you see from above/behind, so it must not be paper.
  {
    const orig = new Uint8ClampedArray(td), kx = TW / cw, ky = TH / ch;
    for (let y = 0; y < TH; y++) {
      const ay = (y + 0.5) / TH * ch - 0.5;
      for (let x = 0; x < TW; x++) {
        if (alpha[y * TW + x] < 40) continue;
        const ax = (x + 0.5) / TW * cw - 0.5, e = sample(edgeDist, ax, ay);
        if (e > 3.4) continue;
        let gx = sample(edgeDist, ax + 1, ay) - sample(edgeDist, ax - 1, ay), gy = sample(edgeDist, ax, ay + 1) - sample(edgeDist, ax, ay - 1);
        const gl = Math.hypot(gx, gy); if (gl < 1e-3) continue; gx /= gl; gy /= gl;
        let best = -1, bo = -1;
        for (let t = 0; t <= 3.6; t += 0.6) {
          const xx = Math.round((ax + gx * t + 0.5) * kx - 0.5), yy = Math.round((ay + gy * t + 0.5) * ky - 0.5);
          if (xx < 0 || yy < 0 || xx >= TW || yy >= TH || alpha[yy * TW + xx] < 200) continue;
          const o2 = (yy * TW + xx) * 4, inkv = 255 - Math.min(orig[o2], orig[o2 + 1], orig[o2 + 2]) + t * 4;
          if (inkv > best) { best = inkv; bo = o2; }
        }
        if (bo >= 0) { const o = (y * TW + x) * 4; td[o] = orig[bo]; td[o + 1] = orig[bo + 1]; td[o + 2] = orig[bo + 2]; }
      }
    }
  }
  // bleed colours outward (BFS), so the 3D rim never shows paper
  {
    const done = new Uint8Array(TW * TH); let frontier = [];
    for (let i = 0; i < TW * TH; i++) if (alpha[i] > 128) done[i] = 1;
    for (let y = 1; y < TH - 1; y++) for (let x = 1; x < TW - 1; x++) { const i = y * TW + x; if (!done[i] && (done[i - 1] || done[i + 1] || done[i - TW] || done[i + TW])) frontier.push(i); }
    for (let depth = 0; depth < 14 && frontier.length; depth++) {
      const next = [], cols = [];
      for (const i of frontier) {
        let r = 0, g = 0, b = 0, k = 0;
        for (const j of [i - 1, i + 1, i - TW, i + TW, i - TW - 1, i - TW + 1, i + TW - 1, i + TW + 1]) if (done[j] === 1) { r += td[j * 4]; g += td[j * 4 + 1]; b += td[j * 4 + 2]; k++; }
        cols.push(k ? [r / k, g / k, b / k] : null);
      }
      frontier.forEach((i, q) => { if (cols[q]) { td[i * 4] = cols[q][0]; td[i * 4 + 1] = cols[q][1]; td[i * 4 + 2] = cols[q][2]; done[i] = 2; } });
      for (const i of frontier) if (done[i] === 2) {
        done[i] = 1;
        const x = i % TW, y = (i / TW) | 0;
        if (x > 1 && x < TW - 2 && y > 1 && y < TH - 2) for (const j of [i - 1, i + 1, i - TW, i + TW]) if (!done[j]) { done[j] = 3; next.push(j); }
      }
      for (const j of next) done[j] = 0;
      frontier = next;
    }
  }
  for (let i = 0; i < TW * TH; i++) td[i * 4 + 3] = 255;
  tctx.putImageData(tid, 0, 0);

  // wheel textures
  const k = TW / cw;
  const wheelsOut = wheels.map((w) => {
    const wx = (w.x - cx0 + 0.5) * k, wy = (w.y - cy0 + 0.5) * k, wr = w.r * k;
    const S = 192, wc = makeCanvas(S, S), wctx = wc.getContext('2d', { willReadFrequently: true });
    wctx.drawImage(cut, wx - wr, wy - wr, wr * 2, wr * 2, 0, 0, S, S);
    const wid = wctx.getImageData(0, 0, S, S), wd = wid.data;
    let r = 0, g = 0, b = 0, q = 0;
    const ring = [];
    for (let a = 0; a < 48; a++) for (const rr of [0.36, 0.41, 0.45]) { // tyre colour = what is drawn on the lower outer ring (always wheel, never body)
      const t = (20 + a / 48 * 140) * Math.PI / 180, x = Math.round(S / 2 + Math.cos(t) * S * rr), y = Math.round(S / 2 + Math.sin(t) * S * rr), o = (y * S + x) * 4;
      if (wd[o + 3] > 128) ring.push([wd[o], wd[o + 1], wd[o + 2], wd[o] + wd[o + 1] + wd[o + 2]]);
    }
    ring.sort((p, c) => p[3] - c[3]);
    for (const c of ring.slice(Math.floor(ring.length * 0.15), Math.max(1, Math.ceil(ring.length * 0.6)))) { r += c[0]; g += c[1]; b += c[2]; q++; }
    if (!q) { r = g = b = 40; q = 1; }
    r /= q; g /= q; b /= q;
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      const o = (y * S + x) * 4, d = Math.hypot(x - S / 2 + 0.5, y - S / 2 + 0.5) / (S / 2);
      let a = wd[o + 3] / 255;
      if (d > 0.7 && y < S * 0.5) { // upper rim: fade out whatever differs from the tyre (it is the car body behind the wheel)
        const diff = (Math.abs(wd[o] - r) + Math.abs(wd[o + 1] - g) + Math.abs(wd[o + 2] - b)) / 255;
        a *= 1 - sat((diff - 0.35) / 0.3) * sat((d - 0.7) / 0.12);
      }
      const m = d > 0.97 ? 0 : a;
      wd[o] = wd[o] * m + r * (1 - m); wd[o + 1] = wd[o + 1] * m + g * (1 - m); wd[o + 2] = wd[o + 2] * m + b * (1 - m); wd[o + 3] = 255;
    }
    wctx.putImageData(wid, 0, 0);
    return { x: wx, y: wy, r: wr, canvas: wc, tyre: [r / 255, g / 255, b / 255] };
  });

  // ----- mesh grid: body alpha + distance field -----
  const step = Math.max(1, Math.ceil(cw / 230));
  const gw = Math.ceil(cw / step) + 1, gh = Math.ceil(ch / step) + 1;
  const bodyF = new Float32Array(cw * ch); for (let i = 0; i < body.length; i++) bodyF[i] = body[i];
  const bodyS = boxBlur(bodyF, cw, ch, 1, 2);
  const galpha = new Float32Array(gw * gh), gbin = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const fx = x * step, fy = y * step;
    const v = (fx >= cw - 1 || fy >= ch - 1 || fx <= 0 || fy <= 0) ? 0 : sample(bodyS, fx, fy);
    galpha[y * gw + x] = v; gbin[y * gw + x] = v > 0.5 ? 1 : 0;
  }
  const gdist = distTo(gbin, gw, gh, 0);

  return {
    ok: true,
    tex, cutout: cut, texW: TW, texH: TH,
    grid: { w: gw, h: gh, alpha: galpha, dist: gdist, cell: step * k }, // cell = texture pixels per grid cell
    wheels: wheelsOut,
    groundY: (groundY - cy0) * k,
    bbox: { x0: (x0 - cx0) * k, y0: (y0 - cy0) * k, x1: (x1 + 1 - cx0) * k, y1: (y1 + 1 - cy0) * k },
    facing, metrics, stats, parts, ability, accent, accentHex: hex(accent[0], accent[1], accent[2]), traits,
    debug: opts.debug ? { W, H, ink: inkS, M, seg, wheels, box: { x0, y0, x1, y1 } } : null,
  };
}

/** Load a File/Blob (photo) into something drawable, honouring EXIF rotation. */
export async function loadImage(fileOrUrl) {
  if (typeof fileOrUrl !== 'string' && typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(fileOrUrl, { imageOrientation: 'from-image' }); } catch (e) { /* fall through */ }
  }
  const url = typeof fileOrUrl === 'string' ? fileOrUrl : URL.createObjectURL(fileOrUrl);
  const img = new Image();
  img.decoding = 'async';
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('image decode failed')); img.src = url; });
  return img;
}
