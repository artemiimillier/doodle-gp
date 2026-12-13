// Turns an analysed drawing into a living 3D toy car: the silhouette is inflated into a rounded body
// (marching squares + distance-field height), the drawing itself is the paint, and every detected wheel
// becomes a real spinning wheel on both sides.
import * as THREE from 'three';
import { clamp, sat, lerp, damp, makeCanvas, smoothstep } from './util.js';

export const CAR_LENGTH = 0.15; // metres: a proper toy car in a real-sized room

function maxFilter(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0; const a = Math.max(0, x - r), b = Math.min(w - 1, x + r);
    for (let k = a; k <= b; k++) { const v = src[y * w + k]; if (v > m) m = v; }
    tmp[y * w + x] = m;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let m = 0; const a = Math.max(0, y - r), b = Math.min(h - 1, y + r);
    for (let k = a; k <= b; k++) { const v = tmp[k * w + x]; if (v > m) m = v; }
    out[y * w + x] = m;
  }
  return out;
}

/** Inflated body geometry in model units (metres). Returns { geometry, halfWidthAt(xPx, yPx) }. */
function buildBodyGeometry(an, s, cxPx, mirror) {
  const { w: gw, h: gh, alpha, dist, cell } = an.grid;
  const L = an.bbox.x1 - an.bbox.x0;
  const W = 0.25 * L; // half width in texture px
  // continuous distance to the outline (px)
  const d = new Float32Array(gw * gh);
  let dmax = 0;
  for (let i = 0; i < gw * gh; i++) {
    if (alpha[i] > 0.5) { d[i] = Math.max(0.12, dist[i] - 1 + clamp((alpha[i] - 0.5) * 2, 0, 1)) * cell; if (d[i] > dmax) dmax = d[i]; }
  }
  const R = Math.max(cell * 2, Math.min(0.62 * W, 0.8 * dmax));
  const local = maxFilter(d, gw, gh, Math.max(1, Math.round(R / cell)));
  const zAt = (i) => {
    const lm = Math.max(local[i], cell);
    const Rl = Math.min(R, lm * 0.98), Wl = W * clamp(lm / (0.85 * R), 0.2, 1);
    const t = Math.min(1, d[i] / Rl);
    return Wl * Math.sqrt(1 - (1 - t) * (1 - t)) + 0.1 * W * smoothstep(0, 1, d[i] / Math.max(1, dmax));
  };

  const pos = [], uv = [], idx = [];
  const front = new Int32Array(gw * gh).fill(-1), back = new Int32Array(gw * gh).fill(-1);
  const edges = new Map();
  const sx = mirror ? -1 : 1;
  const addV = (px, py, z) => {
    pos.push(sx * (px - cxPx) * s, (an.groundY - py) * s, z * s);
    uv.push(px / an.texW, 1 - py / an.texH);
    return pos.length / 3 - 1;
  };
  const corner = (gx, gy, side) => {
    const i = gy * gw + gx, arr = side > 0 ? front : back;
    if (arr[i] < 0) arr[i] = addV(gx * cell, gy * cell, side * zAt(i));
    return arr[i];
  };
  const edge = (gx, gy, vert) => {
    const key = (gy * gw + gx) * 2 + (vert ? 1 : 0);
    let v = edges.get(key);
    if (v === undefined) {
      const i = gy * gw + gx, j = vert ? i + gw : i + 1;
      const a = alpha[i] - 0.5, b = alpha[j] - 0.5, t = clamp(a / (a - b), 0.02, 0.98);
      v = addV((gx + (vert ? 0 : t)) * cell, (gy + (vert ? t : 0)) * cell, 0);
      edges.set(key, v);
    }
    return v;
  };
  const CX = [0, 1, 1, 0], CY = [0, 0, 1, 1];
  const polyF = [], polyB = [];
  for (let gy = 0; gy < gh - 1; gy++) for (let gx = 0; gx < gw - 1; gx++) {
    const ins = [0, 0, 0, 0]; let cnt = 0;
    for (let c = 0; c < 4; c++) { ins[c] = alpha[(gy + CY[c]) * gw + gx + CX[c]] > 0.5 ? 1 : 0; cnt += ins[c]; }
    if (!cnt) continue;
    polyF.length = 0; polyB.length = 0;
    for (let c = 0; c < 4; c++) {
      const n = (c + 1) & 3;
      if (ins[c]) { polyF.push(corner(gx + CX[c], gy + CY[c], 1)); polyB.push(corner(gx + CX[c], gy + CY[c], -1)); }
      if (ins[c] !== ins[n]) {
        // edge c->n: 0 top (h), 1 right (v), 2 bottom (h), 3 left (v)
        const e = c === 0 ? edge(gx, gy, false) : c === 1 ? edge(gx + 1, gy, true) : c === 2 ? edge(gx, gy + 1, false) : edge(gx, gy, true);
        polyF.push(e); polyB.push(e);
      }
    }
    for (let k = 1; k < polyF.length - 1; k++) {
      // image-space clockwise == model-space clockwise seen from +z, so the +z side needs the reversed order
      if (mirror) { idx.push(polyF[0], polyF[k], polyF[k + 1]); idx.push(polyB[0], polyB[k + 1], polyB[k]); }
      else { idx.push(polyF[0], polyF[k + 1], polyF[k]); idx.push(polyB[0], polyB[k], polyB[k + 1]); }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  const halfWidthAt = (px, py) => {
    const gx = clamp(Math.round(px / cell), 0, gw - 1), gy = clamp(Math.round(py / cell), 0, gh - 1), i = gy * gw + gx;
    return alpha[i] > 0.5 ? zAt(i) * s : 0;
  };
  return { geometry, halfWidthAt, W: W * s };
}

function wheelGeometry(r, w, mirror) {
  const b = Math.min(w * 0.34, r * 0.24), pts = [];
  pts.push(new THREE.Vector2(0.0001, w / 2)); pts.push(new THREE.Vector2(r - b, w / 2));
  for (let i = 1; i <= 4; i++) { const a = (i / 4) * Math.PI / 2; pts.push(new THREE.Vector2(r - b + Math.sin(a) * b, w / 2 - b + Math.cos(a) * b)); }
  for (let i = 3; i >= 0; i--) { const a = (i / 4) * Math.PI / 2; pts.push(new THREE.Vector2(r - b + Math.sin(a) * b, -(w / 2 - b + Math.cos(a) * b))); }
  pts.push(new THREE.Vector2(r - b, -w / 2)); pts.push(new THREE.Vector2(0.0001, -w / 2));
  pts.reverse(); // bottom -> top, so the faces point outwards
  const g = new THREE.LatheGeometry(pts, 30);
  const p = g.attributes.position, u = g.attributes.uv;
  for (let i = 0; i < p.count; i++) u.setXY(i, 0.5 + (mirror ? -1 : 1) * p.getX(i) / (2 * r) * 0.985, 0.5 - p.getZ(i) / (2 * r) * 0.985);
  g.rotateX(Math.PI / 2);
  return g;
}

let _blobTex = null;
function blobTexture() {
  if (_blobTex) return _blobTex;
  const c = makeCanvas(128, 128), g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 4, 64, 64, 64);
  gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(0.45, 'rgba(0,0,0,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  _blobTex = new THREE.CanvasTexture(c);
  return _blobTex;
}

function heightTexture(tex) {
  // crayon relief: strokes sit slightly proud of the paper, plus fine waxy grain
  const w = 512, h = Math.max(8, Math.round(512 * tex.height / tex.width));
  const c = makeCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true });
  g.filter = 'blur(1.2px)'; g.drawImage(tex, 0, 0, w, h); g.filter = 'none';
  const id = g.getImageData(0, 0, w, h), d = id.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = (d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11) / 255;
    const sat_ = (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2])) / 255;
    const v = clamp(0.5 + sat_ * 0.25 - (1 - l) * 0.18 + (Math.random() - 0.5) * 0.16) * 255;
    d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255;
  }
  g.putImageData(id, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  return t;
}

export class Car {
  /**
   * @param an    result of analyzeDrawing()
   * @param opts  { index, name, maxAniso }
   */
  constructor(an, opts = {}) {
    this.an = an; this.index = opts.index || 0; this.name = opts.name || `Гонщик ${this.index + 1}`;
    this.stats = an.stats; this.ability = an.ability;
    this.accent = new THREE.Color(an.accent[0], an.accent[1], an.accent[2]);
    const mirror = an.facing < 0;
    const Lpx = an.bbox.x1 - an.bbox.x0, Hpx = an.groundY - an.bbox.y0;
    let s = CAR_LENGTH / Lpx;
    if (Hpx * s > 0.118) s = 0.118 / Hpx;
    this.scale = s;
    const cxPx = (an.bbox.x0 + an.bbox.x1) / 2;
    this.length = Lpx * s; this.height = Hpx * s;
    this.hover = an.wheels.length === 0;

    // hierarchy: root (on track) > tilt (flips/spin) > shell (inflate/squash) > bodyPivot (suspension) > body
    this.group = new THREE.Group(); this.group.name = 'car' + this.index;
    this.tilt = new THREE.Group(); this.group.add(this.tilt);
    this.shell = new THREE.Group(); this.tilt.add(this.shell);
    this.bodyPivot = new THREE.Group(); this.shell.add(this.bodyPivot);

    const { geometry, halfWidthAt, W } = buildBodyGeometry(an, s, cxPx, mirror);
    this.halfWidth = W * 1.1; this.width = this.halfWidth * 2;
    const map = new THREE.CanvasTexture(an.tex);
    map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = opts.maxAniso || 8; map.generateMipmaps = true;
    map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
    this.bodyMat = new THREE.MeshPhysicalMaterial({
      map, roughness: 0.46, metalness: 0.0, clearcoat: 0.7, clearcoatRoughness: 0.22,
      bumpMap: heightTexture(an.tex), bumpScale: 0.55, envMapIntensity: 1.0,
    });
    this.body = new THREE.Mesh(geometry, this.bodyMat);
    this.body.castShadow = true; this.body.receiveShadow = true;
    this.bodyPivot.add(this.body);

    // wheels
    this.wheels = [];
    const ww = clamp(W * 0.62, 0.012, 0.03);
    const tyreAvg = new THREE.Color(0.1, 0.1, 0.12);
    let frontX = -1e9;
    for (const w of an.wheels) {
      const r = w.r * s, x = (mirror ? -1 : 1) * (w.x - cxPx) * s;
      frontX = Math.max(frontX, x);
      const tex = new THREE.CanvasTexture(w.canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const mat = new THREE.MeshPhysicalMaterial({ map: tex, roughness: 0.62, clearcoat: 0.25, clearcoatRoughness: 0.5, envMapIntensity: 0.9 });
      const geo = wheelGeometry(r, ww, mirror);
      const hwBody = Math.max(W * 0.7, halfWidthAt(w.x, w.y - w.r * 0.6));
      for (const side of [-1, 1]) {
        const steer = new THREE.Group(), spin = new THREE.Mesh(geo, mat);
        spin.castShadow = true; spin.receiveShadow = true;
        steer.position.set(x, r, side * (hwBody - ww * 0.18));
        steer.add(spin); this.shell.add(steer);
        this.wheels.push({ steer, spin, r, x, side, baseY: r, susp: 0, suspV: 0, phase: Math.random() * 6.28 });
      }
      tyreAvg.setRGB(w.tyre[0], w.tyre[1], w.tyre[2]);
      const axle = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.12, r * 0.12, hwBody * 2, 8), new THREE.MeshStandardMaterial({ color: 0x1b1b1f, roughness: 0.6, metalness: 0.4 }));
      axle.rotation.x = Math.PI / 2; axle.position.set(x, r, 0); this.shell.add(axle);
    }
    for (const w of this.wheels) w.front = w.x > frontX - 1e-4 && an.wheels.length > 1;
    this.wheelR = this.wheels.length ? this.wheels.reduce((a, w) => a + w.r, 0) / this.wheels.length : 0.02;
    this.rideHeight = this.hover ? 0.022 : 0;

    // hover pads for wheel-less drawings
    this.pads = [];
    if (this.hover) {
      const padMat = new THREE.MeshBasicMaterial({ color: this.accent.clone().lerp(new THREE.Color(1, 1, 1), 0.4), transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
      for (const fx of [-0.3, 0.3]) {
        const pad = new THREE.Mesh(new THREE.RingGeometry(0.006, 0.02, 24), padMat);
        pad.rotation.x = -Math.PI / 2; pad.position.set(fx * this.length, -0.012, 0); this.shell.add(pad); this.pads.push(pad);
      }
    }

    // lights: emissive lamps + a real headlight beam (kept at 0 intensity outside dark places — no shader recompiles)
    const box = geometry.boundingBox;
    const lampGeo = new THREE.SphereGeometry(0.0052, 10, 8);
    // lamps sit on the real surface of the nose / tail, wherever the drawing puts them
    const endPoint = (dir) => { // dir +1 = front (model +x)
      const { w: gw, h: gh, alpha, cell } = an.grid;
      let best = null;
      for (const hf of [0.42, 0.34, 0.5, 0.26, 0.6]) {
        const gy = clamp(Math.round((an.groundY - this.height * hf / s) / cell), 0, gh - 1);
        const imgDir = dir * (mirror ? -1 : 1); // direction in image x
        let gx = imgDir > 0 ? gw - 1 : 0, found = -1;
        for (let k = 0; k < gw; k++, gx -= imgDir) if (alpha[gy * gw + gx] > 0.5) { found = gx; break; }
        if (found < 0) continue;
        const inner = clamp(found - imgDir * Math.round(0.06 * Lpx / cell), 0, gw - 1);
        const hw = halfWidthAt(inner * cell, gy * cell);
        const xm = (mirror ? -1 : 1) * (inner * cell - cxPx) * s;
        if (hw > 0.004 && (!best || dir * xm > dir * best.x)) best = { x: xm, y: this.height * hf, hw };
      }
      return best || { x: dir > 0 ? box.max.x - 0.01 : box.min.x + 0.01, y: this.height * 0.4, hw: W * 0.5 };
    };
    const fp = endPoint(1), tp = endPoint(-1), lampY = fp.y;
    this.headMat = new THREE.MeshBasicMaterial({ color: 0xfff1c4, toneMapped: false });
    this.tailMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a, toneMapped: false });
    this.lamps = [];
    for (const side of [-1, 1]) {
      const h = new THREE.Mesh(lampGeo, this.headMat); h.position.set(fp.x, fp.y, side * fp.hw * 0.86); h.scale.set(0.6, 1, 1); this.bodyPivot.add(h); this.lamps.push(h);
      const t = new THREE.Mesh(lampGeo, this.tailMat); t.position.set(tp.x, tp.y, side * tp.hw * 0.86); t.scale.set(0.5, 0.8, 0.8); this.bodyPivot.add(t); this.lamps.push(t);
    }
    this.headlight = new THREE.SpotLight(0xffe9b8, 0, 2.2, 0.5, 0.6, 1.6);
    this.headlight.position.set(fp.x + 0.01, lampY + 0.01, 0);
    this.headlight.target.position.set(box.max.x + 1, -0.05, 0);
    this.bodyPivot.add(this.headlight); this.bodyPivot.add(this.headlight.target);
    this.setLights(0);

    // soft contact shadow, positioned by the scene (stays on the ground while the car flies)
    this.blob = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity: 0.55, toneMapped: false }));
    this.blob.rotation.x = -Math.PI / 2; this.blob.renderOrder = 2;
    this.blob.scale.set(this.length * 1.5, this.width * 1.9, 1);

    // animation state
    this.spinAngle = 0; this.bounce = 0; this.bounceV = 0; this.pitch = 0; this.pitchV = 0; this.roll = 0; this.rollV = 0;
    this.squash = 0; this.squashV = 0; this.inflate = 1; this.steer = 0; this.time = Math.random() * 10;
    this.tmpQ = new THREE.Quaternion();
    this.setInflate(1);
    this.group.traverse((o) => { o.layers.enable(1); }); // layer 1 = "cars" mask for the motion-blur pass
  }

  /** 0 = flat paper cut-out, 1 = full 3D toy. */
  setInflate(k) {
    this.inflate = k;
    this.shell.scale.z = lerp(0.02, 1, k);
  }

  setLights(k) { // 0 day, 1 dark tunnel
    this.headlight.intensity = k * 2.4;
    this.headMat.color.setRGB(1, 0.92, 0.7).multiplyScalar(0.5 + k * 7.5);
    this.tailMat.color.setRGB(1, 0.12, 0.06).multiplyScalar(0.7 + k * 4);
  }

  /** Kick the suspension (landing, bump). v in m/s downward-positive. */
  thump(v = 1) { this.bounceV -= v * 0.35; this.squashV += v * 2.2; this.pitchV += (Math.random() - 0.5) * v * 3; }

  /**
   * Secondary motion. st: { speed, accel (m/s²), lat (lateral accel m/s², + = to the right), steer (-1..1), air (bool),
   *   rough (0..1 terrain), boost (0..1), idle (bool) }
   */
  update(dt, st) {
    this.time += dt;
    const sp = st.speed || 0;
    // wheels
    for (const w of this.wheels) {
      w.spin.rotation.z -= (sp / w.r) * dt * (st.air ? 1.25 : 1);
      if (w.front) w.steer.rotation.y = damp(w.steer.rotation.y, -(st.steer || 0) * 0.45, 12, dt);
      const tgt = st.air ? -w.r * 0.22 : (st.rough || 0) * Math.sin(this.time * 31 + w.phase) * w.r * 0.2 * Math.min(1, sp);
      w.susp = damp(w.susp, tgt, 18, dt);
      w.steer.position.y = w.baseY + w.susp;
    }
    // body spring: bounce, pitch (squat/dive), roll (lean out of the corner)
    const k = 260, c = 15;
    const roughKick = (st.rough || 0) * Math.sin(this.time * 43) * 0.004 * Math.min(1, sp * 1.5);
    const idle = st.idle ? Math.sin(this.time * 3.1) * 0.0012 : 0;
    this.bounceV += (-k * this.bounce - c * this.bounceV) * dt; this.bounce += this.bounceV * dt;
    const pT = clamp(-(st.accel || 0) * 0.035, -0.16, 0.2) + (st.air ? -0.05 : 0);
    this.pitchV += (-190 * (this.pitch - pT) - 14 * this.pitchV) * dt; this.pitch += this.pitchV * dt;
    const rT = clamp((st.lat || 0) * 0.05, -0.3, 0.3);
    this.rollV += (-170 * (this.roll - rT) - 13 * this.rollV) * dt; this.roll += this.rollV * dt;
    this.squashV += (-320 * this.squash - 16 * this.squashV) * dt; this.squash += this.squashV * dt;
    const hoverBob = this.hover ? Math.sin(this.time * 4.2) * 0.004 : 0;
    this.bodyPivot.position.y = this.rideHeight + this.bounce + roughKick + idle + hoverBob;
    this.bodyPivot.rotation.set(this.roll, 0, this.pitch); // X forward: roll about X, pitch about Z
    const sq = clamp(this.squash, -0.3, 0.3) + (st.boost || 0) * 0.06;
    this.shell.scale.x = 1 + sq * 0.6; this.shell.scale.y = 1 - sq * 0.75;
    for (const p of this.pads) { p.scale.setScalar(1 + Math.sin(this.time * 14) * 0.15 + (st.boost || 0) * 0.5); }
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) { for (const m of [].concat(o.material)) { for (const k of ['map', 'bumpMap']) if (m[k]) m[k].dispose(); m.dispose(); } }
    });
  }
}
