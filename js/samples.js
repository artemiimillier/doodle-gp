// Built-in example "photos" of children's marker drawings (so the site can be tried without uploading anything,
// and so the recognition pipeline can be tested on realistic input: wobbly lines, scribbled fills, paper, uneven light).
import { rng, makeCanvas, TAU } from './util.js';

// Car-local coordinates: x 0..400 to the right, y up from the ground line (0).
const KINDS = {
  racer: {
    name: 'Молния', facing: 1,
    parts: [
      { poly: [[18, 42], [14, 86], [62, 96], [122, 100], [168, 136], [240, 136], [292, 100], [362, 86], [393, 62], [391, 42]], fill: '#e3202a', line: '#1b1b1f' },
      { poly: [[10, 86], [4, 132], [64, 132], [64, 118], [30, 118], [34, 92]], fill: '#22232a', line: '#1b1b1f' },
      { poly: [[178, 106], [183, 128], [236, 128], [270, 104]], fill: '#7fd0f5', line: '#1b1b1f' },
      { poly: [[40, 52], [112, 78], [92, 60], [146, 66], [104, 50], [134, 44], [58, 44]], fill: '#ffb81f', line: '#e8730c', lw: 4 },
      { circle: [372, 66, 11], fill: '#ffe54a', line: '#1b1b1f', lw: 4 },
      { circle: [214, 74, 19], fill: '#ffffff', line: '#1b1b1f', lw: 4 },
      { text: '7', at: [214, 74], size: 30, color: '#1b1b1f' },
    ],
    wheels: [[96, 31, 31], [306, 31, 31]], tire: '#17171b', hub: '#b9bcc4',
  },
  monster: {
    name: 'Громила', facing: -1,
    parts: [
      { poly: [[28, 96], [28, 152], [150, 152], [166, 204], [252, 204], [270, 152], [372, 142], [378, 96]], fill: '#2a6fe0', line: '#14182a' },
      { poly: [[178, 158], [187, 192], [242, 192], [254, 158]], fill: '#bfe9ff', line: '#14182a' },
      { poly: [[40, 112], [40, 128], [150, 128], [150, 112]], fill: '#3bc457', line: '#14182a', lw: 4 },
      { poly: [[280, 110], [280, 126], [366, 122], [366, 108]], fill: '#3bc457', line: '#14182a', lw: 4 },
      { poly: [[118, 152], [118, 226], [140, 226], [140, 152]], fill: '#8a8d96', line: '#14182a', lw: 4 },
      { circle: [364, 132, 9], fill: '#ffe54a', line: '#14182a', lw: 4 },
      { circle: [196, 214, 8], fill: '#ff8a1f', line: '#14182a', lw: 3 },
      { circle: [224, 214, 8], fill: '#ff8a1f', line: '#14182a', lw: 3 },
    ],
    wheels: [[104, 60, 60], [300, 60, 60]], tire: '#15151a', hub: '#f2c230',
  },
  rocket: {
    name: 'Комета', facing: 1,
    parts: [
      { poly: [[-58, 96], [-18, 86], [-44, 72], [14, 62], [16, 106]], fill: '#ff8a1f', line: '#e03a12', lw: 4 },
      { poly: [[16, 50], [12, 112], [72, 126], [152, 152], [232, 142], [332, 102], [396, 64], [332, 46]], fill: '#8a3fd6', line: '#231433' },
      { poly: [[22, 108], [2, 180], [66, 126]], fill: '#ff5fa8', line: '#231433' },
      { poly: [[162, 150], [178, 184], [228, 182], [246, 140]], fill: '#ffb3d9', line: '#231433' },
      { star: [112, 92, 15], fill: '#ffe54a', line: '#c99a00', lw: 3 },
      { star: [282, 84, 12], fill: '#ffe54a', line: '#c99a00', lw: 3 },
      { star: [200, 104, 10], fill: '#ffe54a', line: '#c99a00', lw: 3 },
    ],
    wheels: [[98, 37, 37], [288, 37, 37]], tire: '#2a1b3d', hub: '#ff5fa8',
  },
  bus: {
    name: 'Бублик', facing: 1,
    parts: [
      { poly: [[20, 46], [20, 190], [330, 190], [372, 152], [382, 46]], fill: '#ffc928', line: '#2a2210' },
      { poly: [[20, 172], [20, 190], [330, 190], [346, 172]], fill: '#2fae4e', line: '#2a2210', lw: 4 },
      { poly: [[40, 112], [40, 160], [94, 160], [94, 112]], fill: '#bfe9ff', line: '#2a2210', lw: 5 },
      { poly: [[112, 112], [112, 160], [166, 160], [166, 112]], fill: '#bfe9ff', line: '#2a2210', lw: 5 },
      { poly: [[184, 112], [184, 160], [238, 160], [238, 112]], fill: '#bfe9ff', line: '#2a2210', lw: 5 },
      { poly: [[262, 62], [262, 160], [318, 160], [348, 132], [348, 62]], fill: '#ffe9a6', line: '#2a2210', lw: 5 },
      { circle: [372, 74, 9], fill: '#ff3b30', line: '#2a2210', lw: 3 },
    ],
    wheels: [[92, 36, 36], [300, 36, 36]], tire: '#1b1b1f', hub: '#e5e7ee',
  },
  beetle: {
    name: 'Жучок', facing: -1,
    parts: [
      { poly: [[24, 50], [22, 96], [60, 120], [110, 168], [200, 186], [286, 164], [336, 116], [382, 96], [386, 50]], fill: '#35b54a', line: '#12301a' },
      { poly: [[124, 124], [140, 164], [196, 172], [196, 124]], fill: '#d7f3ff', line: '#12301a', lw: 5 },
      { poly: [[212, 124], [212, 172], [270, 156], [300, 124]], fill: '#d7f3ff', line: '#12301a', lw: 5 },
      { circle: [362, 92, 12], fill: '#fff06b', line: '#12301a', lw: 4 },
      { circle: [70, 80, 7], fill: '#111', line: '#111', lw: 2 },
      { circle: [162, 90, 9], fill: '#111', line: '#111', lw: 2 },
      { circle: [250, 84, 8], fill: '#111', line: '#111', lw: 2 },
      { circle: [320, 70, 6], fill: '#111', line: '#111', lw: 2 },
    ],
    wheels: [[100, 42, 42], [302, 42, 42]], tire: '#1d1d22', hub: '#ff4d4d',
  },
  pencil: {
    name: 'Эскиз', facing: 1, pencil: true,
    parts: [
      { poly: [[20, 50], [20, 104], [110, 110], [150, 160], [262, 160], [300, 110], [384, 100], [388, 50]], fill: null, line: '#4b4f5c', lw: 4 },
      { poly: [[160, 116], [176, 150], [212, 150], [212, 116]], fill: null, line: '#4b4f5c', lw: 3 },
      { poly: [[226, 116], [226, 150], [254, 150], [280, 116]], fill: null, line: '#4b4f5c', lw: 3 },
      { circle: [368, 80, 9], fill: null, line: '#4b4f5c', lw: 3 },
    ],
    wheels: [[100, 38, 38], [300, 38, 38]], tire: null, hub: null, line: '#4b4f5c',
  },
};

export const SAMPLE_KINDS = Object.keys(KINDS);
export const sampleName = (kind) => KINDS[kind]?.name || kind;

function mid(a, b) { return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]; }

function densify(pts, step, closed) {
  const out = [];
  const n = pts.length, m = closed ? n : n - 1;
  for (let i = 0; i < m; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const k = Math.max(1, Math.round(d / step));
    for (let j = 0; j < k; j++) out.push([a[0] + (b[0] - a[0]) * j / k, a[1] + (b[1] - a[1]) * j / k]);
  }
  if (!closed) out.push(pts[n - 1]);
  return out;
}

function trace(ctx, pts, closed) {
  const n = pts.length;
  ctx.beginPath();
  if (closed) {
    const m0 = mid(pts[n - 1], pts[0]);
    ctx.moveTo(m0[0], m0[1]);
    for (let i = 0; i < n; i++) { const p = pts[i], m = mid(p, pts[(i + 1) % n]); ctx.quadraticCurveTo(p[0], p[1], m[0], m[1]); }
    ctx.closePath();
  } else {
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < n - 1; i++) { const m = mid(pts[i], pts[i + 1]); ctx.quadraticCurveTo(pts[i][0], pts[i][1], m[0], m[1]); }
    ctx.lineTo(pts[n - 1][0], pts[n - 1][1]);
  }
}

function circlePts(cx, cy, r, R, wob) {
  const pts = [], n = 18, ph = R() * TAU;
  const ex = 1 + R.range(-wob, wob), ey = 1 + R.range(-wob, wob);
  for (let i = 0; i < n; i++) {
    const a = ph + (i / n) * TAU, rr = r * (1 + R.range(-wob, wob) * 0.6);
    pts.push([cx + Math.cos(a) * rr * ex, cy + Math.sin(a) * rr * ey]);
  }
  return pts;
}
function starPts(cx, cy, r, R) {
  const pts = [], ph = -Math.PI / 2 + R.range(-0.25, 0.25);
  for (let i = 0; i < 10; i++) {
    const a = ph + (i / 10) * TAU, rr = i % 2 ? r * 0.45 : r;
    pts.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
  }
  return pts;
}

/** Marker scribble: zig-zag strokes clipped to the shape, with the small gaps kids leave. */
function scribble(ctx, pts, color, R, w) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, D = Math.hypot(x1 - x0, y1 - y0) / 2 + w;
  ctx.save();
  trace(ctx, pts, true); ctx.clip();
  ctx.translate(cx, cy); ctx.rotate(R.range(-0.7, 0.7) + (R.chance(0.3) ? Math.PI / 2 : 0));
  ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    ctx.lineWidth = w * (pass ? 0.8 : 1); ctx.globalAlpha = pass ? 0.5 : 0.9;
    ctx.beginPath();
    let y = -D + R() * w, dir = 1;
    ctx.moveTo(-D, y);
    while (y < D) { ctx.lineTo(dir * (D + R.range(-8, 8)), y + R.gauss() * 1.5); y += w * R.range(0.55, pass ? 1.5 : 0.98); dir = -dir; }
    ctx.stroke();
    ctx.rotate(R.range(0.2, 0.5));
  }
  ctx.restore();
}

function outline(ctx, pts, color, R, w, closed = true) {
  ctx.strokeStyle = color; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let pass = 0; pass < 2; pass++) {
    const jit = pts.map((p) => [p[0] + R.gauss() * (pass ? 1.1 : 0.4), p[1] + R.gauss() * (pass ? 1.1 : 0.4)]);
    ctx.globalAlpha = pass ? 0.55 : 0.95; ctx.lineWidth = w * (pass ? 0.7 : 1);
    trace(ctx, jit, closed); ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

/**
 * Returns a canvas that looks like a phone photo of a child's drawing.
 * opts.table — show a bit of the table around the sheet; opts.clean — flat scan without lighting.
 */
export function makeSample(kind = 'racer', seed = 1, opts = {}) {
  const K = KINDS[kind] || KINDS.racer;
  const R = rng(seed * 7919 + kind.length * 131);
  const PW = 1500, PH = 1100;
  const paper = makeCanvas(PW, PH), p = paper.getContext('2d');
  p.fillStyle = '#f6f3ea'; p.fillRect(0, 0, PW, PH);
  // paper fibres
  for (let i = 0; i < 2600; i++) {
    p.fillStyle = `rgba(${R.chance(0.5) ? '120,110,90' : '255,255,255'},${R.range(0.02, 0.07)})`;
    p.fillRect(R() * PW, R() * PH, R.range(1, 9), 1);
  }

  const S = R.range(2.25, 2.55), flip = K.facing < 0;
  const ox = PW / 2 - 200 * S + R.range(-40, 40), oy = PH / 2 + 118 * S + R.range(-30, 20);
  const wob = K.pencil ? 2.2 : 3.2;
  const T = (pt) => [ox + S * (flip ? 400 - pt[0] : pt[0]) + R.gauss() * wob, oy - S * pt[1] + R.gauss() * wob];
  const mw = K.pencil ? 3 : 15; // marker width for fills
  const defLw = K.pencil ? 4 : 7.5;

  const shapePts = (part) => {
    if (part.poly) return densify(part.poly, 30, true).map(T);
    if (part.circle) { const [cx, cy, r] = part.circle; const c = T([cx, cy]); return circlePts(c[0], c[1], r * S, R, 0.08); }
    if (part.star) { const [cx, cy, r] = part.star; const c = T([cx, cy]); return starPts(c[0], c[1], r * S, R); }
    return null;
  };

  const drawPart = (part) => {
    if (part.text) {
      const c = T(part.at);
      p.save(); p.translate(c[0], c[1]); p.rotate(R.range(-0.15, 0.15));
      p.font = `900 ${part.size * S}px "Comic Sans MS", "Segoe Print", cursive`; p.textAlign = 'center'; p.textBaseline = 'middle';
      p.fillStyle = part.color; p.globalAlpha = 0.92; p.fillText(part.text, 0, 2); p.restore();
      return;
    }
    const pts = shapePts(part);
    if (!pts) return;
    if (part.fill) scribble(p, pts, part.fill, R, mw * R.range(0.9, 1.15));
    outline(p, pts, part.line, R, (part.lw || defLw) * (K.pencil ? 1 : S / 2.4), true);
  };

  // ground scribble under the car (kids love a road line) — only sometimes, and kept separate from the wheels
  if (opts.ground) {
    const gy = oy + 10 * S;
    outline(p, densify([[ox - 120, gy], [ox + 400 * S + 120, gy + 6]], 60, false).map((q) => [q[0], q[1] + R.gauss() * 3]), '#3a8f3a', R, 8, false);
  }

  for (const part of K.parts) drawPart(part);

  // wheels
  for (const [wx, wy, wr] of K.wheels) {
    const c = T([wx, wy]);
    const tirePts = circlePts(c[0], c[1], wr * S, R, 0.07);
    if (K.tire) {
      scribble(p, tirePts, K.tire, R, mw * 1.1);
      outline(p, tirePts, K.tire, R, defLw * S / 2.4, true);
      const hubPts = circlePts(c[0] + R.gauss() * 2, c[1] + R.gauss() * 2, wr * S * 0.42, R, 0.1);
      scribble(p, hubPts, K.hub, R, mw * 0.8);
      outline(p, hubPts, '#0d0d10', R, 4, true);
      // spokes
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI + R.range(-0.2, 0.2), rr = wr * S * 0.36;
        outline(p, [[c[0] - Math.cos(a) * rr, c[1] - Math.sin(a) * rr], [c[0] + Math.cos(a) * rr, c[1] + Math.sin(a) * rr]], '#0d0d10', R, 3, false);
      }
    } else {
      outline(p, tirePts, K.line, R, 4, true);
      outline(p, circlePts(c[0], c[1], wr * S * 0.45, R, 0.12), K.line, R, 3, true);
      outline(p, circlePts(c[0], c[1], wr * S * 0.12, R, 0.2), K.line, R, 3, true);
    }
  }

  // extras a kid would add: sun in the corner, a signature
  if (!opts.plain) {
    const sx = flip ? PW - 190 : 190, sy = 170;
    const sun = circlePts(sx, sy, 62, R, 0.08);
    scribble(p, sun, '#ffd21f', R, 15); outline(p, sun, '#f2a900', R, 6, true);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU + 0.2;
      outline(p, [[sx + Math.cos(a) * 82, sy + Math.sin(a) * 82], [sx + Math.cos(a) * 128, sy + Math.sin(a) * 128]], '#f2a900', R, 6, false);
    }
  }

  // ---- "photo" of the sheet ----
  const W = 1280, H = 960;
  const out = makeCanvas(W, H), g = out.getContext('2d');
  if (opts.table) {
    const wood = g.createLinearGradient(0, 0, W, H);
    wood.addColorStop(0, '#8b5a34'); wood.addColorStop(1, '#6f4526');
    g.fillStyle = wood; g.fillRect(0, 0, W, H);
    for (let i = 0; i < 220; i++) { g.fillStyle = `rgba(40,20,5,${R.range(0.04, 0.14)})`; g.fillRect(0, R() * H, W, R.range(1, 5)); }
  } else { g.fillStyle = '#f6f3ea'; g.fillRect(0, 0, W, H); }
  g.save();
  g.translate(W / 2, H / 2); g.rotate(opts.clean ? 0 : R.range(-0.045, 0.045));
  const sc = opts.table ? 0.76 : 0.94;
  if (opts.table) { g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = 26; g.shadowOffsetX = 8; g.shadowOffsetY = 12; }
  g.drawImage(paper, -PW * sc / 2, -PH * sc / 2, PW * sc, PH * sc);
  g.restore();
  if (!opts.clean) {
    // uneven warm light + soft shadow of the phone/hand
    g.globalCompositeOperation = 'multiply';
    const a = R.range(0, TAU), lg = g.createLinearGradient(W / 2 - Math.cos(a) * 700, H / 2 - Math.sin(a) * 700, W / 2 + Math.cos(a) * 700, H / 2 + Math.sin(a) * 700);
    lg.addColorStop(0, 'rgb(255,250,236)'); lg.addColorStop(1, 'rgb(186,190,205)');
    g.fillStyle = lg; g.fillRect(0, 0, W, H);
    const vg = g.createRadialGradient(W / 2, H / 2, H * 0.35, W / 2, H / 2, H * 0.95);
    vg.addColorStop(0, 'rgb(255,255,255)'); vg.addColorStop(1, 'rgb(205,200,195)');
    g.fillStyle = vg; g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'source-over';
    // sensor noise
    const id = g.getImageData(0, 0, W, H), d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (R() + R() + R() - 1.5) * 9;
      d[i] += n; d[i + 1] += n; d[i + 2] += n;
    }
    g.putImageData(id, 0, 0);
  }
  return out;
}
