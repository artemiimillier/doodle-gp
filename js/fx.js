// Visual effects: a CPU particle system drawn as instanced camera-facing sprites (soft-alpha and additive),
// glowing boost ribbons behind the cars, ground shock-wave rings, confetti.
import * as THREE from 'three';
import { makeCanvas, TAU, clamp, lerp } from './util.js';

function atlas() {
  const C = 128, c = makeCanvas(C * 4, C * 2), g = c.getContext('2d');
  const cell = (i) => [(i % 4) * C + C / 2, ((i / 4) | 0) * C + C / 2];
  { const [x, y] = cell(0), gr = g.createRadialGradient(x, y, 0, x, y, C / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.7)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x - C / 2, y - C / 2, C, C); }
  { const [x, y] = cell(1); for (let k = 0; k < 9; k++) { const a = k * 2.4, r = 14 + (k % 3) * 6, px = x + Math.cos(a) * 20 * (k ? 1 : 0), py = y + Math.sin(a) * 20 * (k ? 1 : 0); const gr = g.createRadialGradient(px, py, 0, px, py, r + 18); gr.addColorStop(0, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.beginPath(); g.arc(px, py, r + 18, 0, TAU); g.fill(); } }
  { const [x, y] = cell(2); g.fillStyle = '#fff'; g.beginPath(); for (let k = 0; k < 8; k++) { const a = k * TAU / 8, r = k % 2 ? 6 : 58; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } g.fill(); const gr = g.createRadialGradient(x, y, 0, x, y, 30); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(x - 30, y - 30, 60, 60); }
  { const [x, y] = cell(3); g.fillStyle = '#fff'; g.beginPath(); for (let k = 0; k < 10; k++) { const a = -Math.PI / 2 + k * TAU / 10, r = k % 2 ? 24 : 56; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); } g.fill(); }
  { const [x, y] = cell(4), gr = g.createRadialGradient(x, y + 14, 0, x, y, C / 2); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,0.6)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.beginPath(); g.moveTo(x, y - 60); g.bezierCurveTo(x + 50, y - 10, x + 44, y + 50, x, y + 58); g.bezierCurveTo(x - 44, y + 50, x - 50, y - 10, x, y - 60); g.fill(); }
  { const [x, y] = cell(5); g.strokeStyle = '#fff'; g.lineWidth = 7; g.lineCap = 'round'; for (let k = 0; k < 6; k++) { const a = k * TAU / 6; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 54, y + Math.sin(a) * 54); g.stroke(); for (const s of [-1, 1]) { g.beginPath(); g.moveTo(x + Math.cos(a) * 34, y + Math.sin(a) * 34); g.lineTo(x + Math.cos(a + s * 0.5) * 50, y + Math.sin(a + s * 0.5) * 50); g.stroke(); } } }
  { const [x, y] = cell(6); g.strokeStyle = '#fff'; g.lineWidth = 9; g.beginPath(); g.arc(x, y, 50, 0, TAU); g.stroke(); g.lineWidth = 3; g.globalAlpha = 0.5; g.beginPath(); g.arc(x, y, 58, 0, TAU); g.stroke(); g.globalAlpha = 1; }
  { const [x, y] = cell(7); g.fillStyle = '#fff'; g.fillRect(x - 44, y - 28, 88, 56); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.NoColorSpace; t.flipY = false;
  return t;
}

const VERT = /* glsl */`
attribute vec4 iPS; attribute vec4 iCol; attribute vec3 iMisc;
varying vec2 vUv; varying vec4 vCol;
void main(){
  float cs = cos(iMisc.x), sn = sin(iMisc.x);
  vec2 q = position.xy * iPS.w * vec2(1.0, iMisc.z);
  q = vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
  vec4 mv = viewMatrix * vec4(iPS.xyz, 1.0);
  mv.xy += q;
  gl_Position = projectionMatrix * mv;
  float cell = iMisc.y;
  vUv = (vec2(mod(cell, 4.0), floor(cell / 4.0)) + uv) * vec2(0.25, 0.5);
  vCol = iCol;
}`;
const FRAG = /* glsl */`
uniform sampler2D tMap; varying vec2 vUv; varying vec4 vCol;
void main(){ float a = texture2D(tMap, vUv).a * vCol.a; if (a < 0.004) discard; gl_FragColor = vec4(vCol.rgb * a, a * ADDK); }`;

class Sprites {
  constructor(scene, cap, additive, tex) {
    this.cap = cap; this.n = 0;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2)); g.setIndex([0, 1, 2, 0, 2, 3]);
    this.aPS = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aMisc = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPS', this.aPS); g.setAttribute('iCol', this.aCol); g.setAttribute('iMisc', this.aMisc);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG.replace('ADDK', additive ? '0.0' : '1.0'), uniforms: { tMap: { value: tex } },
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendEquation: THREE.AddEquation, toneMapped: false,
    });
    this.mesh = new THREE.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 6 : 5; scene.add(this.mesh);
    this.geo = g;
    // simulation state
    this.p = new Float32Array(cap * 3); this.v = new Float32Array(cap * 3); this.life = new Float32Array(cap); this.max = new Float32Array(cap);
    this.s0 = new Float32Array(cap); this.s1 = new Float32Array(cap); this.c0 = new Float32Array(cap * 4); this.c1 = new Float32Array(cap * 4);
    this.grav = new Float32Array(cap); this.drag = new Float32Array(cap); this.rot = new Float32Array(cap); this.rv = new Float32Array(cap); this.cell = new Float32Array(cap); this.asp = new Float32Array(cap); this.flut = new Float32Array(cap);
  }
  emit(o) {
    let i = this.n; if (i >= this.cap) { i = (Math.random() * this.cap) | 0; } else this.n++;
    this.p.set(o.p, i * 3); this.v.set(o.v || [0, 0, 0], i * 3); this.life[i] = 0; this.max[i] = o.life || 1;
    this.s0[i] = o.s0 ?? 0.02; this.s1[i] = o.s1 ?? this.s0[i]; this.c0.set(o.c0 || [1, 1, 1, 1], i * 4); this.c1.set(o.c1 || [this.c0[i * 4], this.c0[i * 4 + 1], this.c0[i * 4 + 2], 0], i * 4);
    this.grav[i] = o.g ?? 0; this.drag[i] = o.drag ?? 0; this.rot[i] = o.rot ?? Math.random() * TAU; this.rv[i] = o.rv ?? 0; this.cell[i] = o.cell ?? 0; this.asp[i] = o.asp ?? 1; this.flut[i] = o.flut ?? 0;
  }
  update(dt) {
    const ps = this.aPS.array, col = this.aCol.array, misc = this.aMisc.array;
    let i = 0;
    while (i < this.n) {
      this.life[i] += dt;
      if (this.life[i] >= this.max[i]) { // swap-remove
        const l = --this.n;
        if (i !== l) {
          this.p.copyWithin(i * 3, l * 3, l * 3 + 3); this.v.copyWithin(i * 3, l * 3, l * 3 + 3); this.c0.copyWithin(i * 4, l * 4, l * 4 + 4); this.c1.copyWithin(i * 4, l * 4, l * 4 + 4);
          for (const a of [this.life, this.max, this.s0, this.s1, this.grav, this.drag, this.rot, this.rv, this.cell, this.asp, this.flut]) a[i] = a[l];
        }
        continue;
      }
      const a = i * 3, u = this.life[i] / this.max[i], dk = Math.exp(-this.drag[i] * dt);
      this.v[a] *= dk; this.v[a + 1] = this.v[a + 1] * dk - this.grav[i] * dt; this.v[a + 2] *= dk;
      if (this.flut[i]) { const f = this.flut[i], ph = this.life[i] * 7 + i; this.v[a] += Math.sin(ph) * f * dt; this.v[a + 2] += Math.cos(ph * 1.3) * f * dt; }
      this.p[a] += this.v[a] * dt; this.p[a + 1] += this.v[a + 1] * dt; this.p[a + 2] += this.v[a + 2] * dt;
      if (this.p[a + 1] < 0.004 && this.grav[i] > 0) { this.p[a + 1] = 0.004; this.v[a + 1] *= -0.25; this.v[a] *= 0.6; this.v[a + 2] *= 0.6; this.rv[i] *= 0.5; }
      this.rot[i] += this.rv[i] * dt;
      ps[i * 4] = this.p[a]; ps[i * 4 + 1] = this.p[a + 1]; ps[i * 4 + 2] = this.p[a + 2]; ps[i * 4 + 3] = lerp(this.s0[i], this.s1[i], u);
      const fade = u < 0.08 ? u / 0.08 : 1;
      for (let k = 0; k < 4; k++) col[i * 4 + k] = lerp(this.c0[i * 4 + k], this.c1[i * 4 + k], u) * (k === 3 ? fade : 1);
      misc[i * 3] = this.rot[i]; misc[i * 3 + 1] = this.cell[i]; misc[i * 3 + 2] = this.flut[i] ? this.asp[i] * (0.35 + 0.65 * Math.abs(Math.sin(this.life[i] * 9 + i))) : this.asp[i];
      i++;
    }
    this.geo.instanceCount = this.n;
    this.aPS.needsUpdate = true; this.aCol.needsUpdate = true; this.aMisc.needsUpdate = true;
  }
  clear() { this.n = 0; this.geo.instanceCount = 0; }
}

class Ribbon {
  constructor(scene, n = 44) {
    this.n = n; this.pts = []; this.pos = new Float32Array(n * 2 * 3); this.col = new Float32Array(n * 2 * 4);
    const g = new THREE.BufferGeometry(), idx = [];
    for (let i = 0; i < n - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage)); g.setIndex(idx);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 4; scene.add(this.mesh); this.geo = g; this.color = new THREE.Color(1, 0.5, 0.1); this.rainbow = false;
  }
  /** push a new cross-section (centre p, right vector r, half width w, intensity k) */
  push(p, r, w, k) {
    this.pts.unshift({ x: p.x, y: p.y, z: p.z, rx: r.x * w, ry: r.y * w, rz: r.z * w, k });
    if (this.pts.length > this.n) this.pts.length = this.n;
  }
  update(dt) {
    const c = new THREE.Color();
    for (let i = 0; i < this.n; i++) {
      const q = this.pts[Math.min(i, this.pts.length - 1)] || { x: 0, y: -5, z: 0, rx: 0, ry: 0, rz: 0, k: 0 }, u = i / (this.n - 1);
      if (i < this.pts.length) q.k *= Math.exp(-dt * 1.4);
      this.pos.set([q.x - q.rx, q.y - q.ry, q.z - q.rz, q.x + q.rx, q.y + q.ry, q.z + q.rz], i * 6);
      const a = (i < this.pts.length ? q.k : 0) * (1 - u) * (1 - u);
      if (this.rainbow) c.setHSL((u * 1.5 + performance.now() * 0.0004) % 1, 1, 0.55); else c.copy(this.color);
      for (let s = 0; s < 2; s++) this.col.set([c.r * a * 3, c.g * a * 3, c.b * a * 3, 1], i * 8 + s * 4);
    }
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.color.needsUpdate = true;
  }
  clear() { this.pts.length = 0; }
}

const ABIL_COL = { fire: [1, 0.42, 0.08], bolt: [1, 0.9, 0.2], spring: [0.3, 1, 0.35], ice: [0.4, 0.8, 1], magic: [0.8, 0.4, 1], rainbow: [1, 0.5, 0.85], ram: [0.85, 0.88, 0.95] };

export class FX {
  constructor(scene) {
    const tex = atlas();
    this.alpha = new Sprites(scene, 2600, false, tex); this.add = new Sprites(scene, 2600, true, tex);
    this.ribbons = [new Ribbon(scene), new Ribbon(scene)];
    this.rings = [];
    for (let i = 0; i < 5; i++) { const m = new THREE.Mesh(new THREE.RingGeometry(0.82, 1, 48), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })); m.rotation.x = -Math.PI / 2; m.visible = false; m.renderOrder = 4; scene.add(m); this.rings.push({ m, t: 1, dur: 1, r: 1 }); }
  }
  static color(kind) { return ABIL_COL[kind] || ABIL_COL.ram; }
  rnd(a) { return (Math.random() - 0.5) * 2 * a; }

  dust(p, n = 8, col = [0.82, 0.76, 0.66], spread = 0.03, up = 0.15, size = 0.05) {
    for (let i = 0; i < n; i++) this.alpha.emit({ p: [p.x + this.rnd(spread), p.y + 0.01 + Math.random() * spread, p.z + this.rnd(spread)], v: [this.rnd(0.25), Math.random() * up + 0.03, this.rnd(0.25)], life: 0.6 + Math.random() * 0.8, s0: size * 0.5, s1: size * (1.6 + Math.random()), c0: [col[0], col[1], col[2], 0.34], drag: 2.2, cell: 1, rv: this.rnd(1) });
  }
  sparks(p, n = 12, col = [1, 0.8, 0.3], speed = 1.2, dir = null) {
    for (let i = 0; i < n; i++) { const v = [this.rnd(speed), Math.random() * speed * 0.9 + 0.1, this.rnd(speed)]; if (dir) { v[0] += dir.x * speed; v[1] += dir.y * speed; v[2] += dir.z * speed; } this.add.emit({ p: [p.x, p.y, p.z], v, life: 0.25 + Math.random() * 0.5, s0: 0.014 + Math.random() * 0.012, s1: 0.002, c0: [col[0] * 4, col[1] * 4, col[2] * 4, 1], g: 3.5, drag: 1.2, cell: 2, rv: this.rnd(8) }); }
  }
  glow(p, col, size = 0.3, life = 0.35, k = 3) { this.add.emit({ p: [p.x, p.y, p.z], life, s0: size * 0.4, s1: size, c0: [col[0] * k, col[1] * k, col[2] * k, 0.9], cell: 0, rv: 0 }); }
  stars(p, n, col, speed = 0.5, cell = 3) {
    for (let i = 0; i < n; i++) this.add.emit({ p: [p.x + this.rnd(0.03), p.y + this.rnd(0.03) + 0.03, p.z + this.rnd(0.03)], v: [this.rnd(speed), Math.random() * speed + 0.1, this.rnd(speed)], life: 0.5 + Math.random() * 0.7, s0: 0.02 + Math.random() * 0.02, s1: 0.004, c0: [col[0] * 3, col[1] * 3, col[2] * 3, 1], g: 0.8, drag: 1.5, cell, rv: this.rnd(5) });
  }
  /** exhaust while an ability / booster is active (call every frame) */
  exhaust(p, back, kind, k = 1) {
    const c = FX.color(kind), n = kind === 'fire' ? 3 : 2;
    for (let i = 0; i < n; i++) {
      if (kind === 'fire' || kind === 'pad') this.add.emit({ p: [p.x + this.rnd(0.008), p.y + 0.012 + this.rnd(0.006), p.z + this.rnd(0.008)], v: [back.x * 0.5 + this.rnd(0.08), 0.06 + Math.random() * 0.1, back.z * 0.5 + this.rnd(0.08)], life: 0.2 + Math.random() * 0.18, s0: (kind === 'pad' ? 0.03 : 0.046) * k, s1: 0.01, c0: kind === 'pad' ? [0.35, 1.3, 1.9, 0.7] : [3.2, 1.3 + Math.random(), 0.3, 0.9], c1: kind === 'pad' ? [0.1, 0.3, 1.5, 0] : [1.5, 0.1, 0, 0], cell: 4, rv: this.rnd(3) });
      else if (kind === 'ice') this.add.emit({ p: [p.x + this.rnd(0.03), p.y + 0.02 + Math.random() * 0.04, p.z + this.rnd(0.03)], v: [back.x * 0.2 + this.rnd(0.1), 0.05 + Math.random() * 0.12, back.z * 0.2 + this.rnd(0.1)], life: 0.6 + Math.random() * 0.5, s0: 0.022, s1: 0.008, c0: [1.2, 2.6, 3.5, 1], g: 0.25, drag: 1, cell: 5, rv: this.rnd(3) });
      else this.add.emit({ p: [p.x + this.rnd(0.02), p.y + 0.015 + Math.random() * 0.03, p.z + this.rnd(0.02)], v: [back.x * 0.25 + this.rnd(0.12), 0.08 + Math.random() * 0.15, back.z * 0.25 + this.rnd(0.12)], life: 0.45 + Math.random() * 0.45, s0: 0.02 + Math.random() * 0.012, s1: 0.004, c0: kind === 'rainbow' ? new THREE.Color().setHSL(Math.random(), 1, 0.55).toArray().map((x) => x * 3.5).concat(1) : [c[0] * 3.2, c[1] * 3.2, c[2] * 3.2, 1], g: 0.3, drag: 1.2, cell: kind === 'bolt' ? 2 : 3, rv: this.rnd(6) });
    }
  }
  ring(p, col, radius = 0.5, dur = 0.5) {
    const r = this.rings.find((q) => q.t >= 1) || this.rings[0];
    r.t = 0; r.dur = dur; r.r = radius; r.m.visible = true; r.m.position.set(p.x, Math.max(0.008, p.y), p.z); r.m.material.color.setRGB(col[0] * 3, col[1] * 3, col[2] * 3);
  }
  confetti(p, n = 80, speed = 1.6, dir = null, spread = 1) {
    for (let i = 0; i < n; i++) {
      const c = new THREE.Color().setHSL(Math.random(), 0.9, 0.56), a = Math.random() * TAU, sp = speed * (0.4 + Math.random() * 0.8);
      const v = [Math.cos(a) * sp * 0.45 * spread, sp * (0.7 + Math.random() * 0.6), Math.sin(a) * sp * 0.45 * spread]; if (dir) { v[0] += dir.x * sp; v[2] += dir.z * sp; }
      this.alpha.emit({ p: [p.x, p.y, p.z], v, life: 2.6 + Math.random() * 2.6, s0: 0.016 + Math.random() * 0.012, c0: [c.r * 1.25, c.g * 1.25, c.b * 1.25, 1], c1: [c.r, c.g, c.b, 0.9], g: 1.5, drag: 2.3, cell: 7, rv: this.rnd(9), asp: 0.6, flut: 0.9 });
    }
  }
  fluff(p, n = 6) { for (let i = 0; i < n; i++) this.alpha.emit({ p: [p.x + this.rnd(0.03), p.y + 0.02, p.z + this.rnd(0.03)], v: [this.rnd(0.3), 0.2 + Math.random() * 0.4, this.rnd(0.3)], life: 0.8 + Math.random() * 0.8, s0: 0.012, s1: 0.02, c0: [1, 0.97, 0.9, 0.8], g: 0.8, drag: 2.5, cell: 0, flut: 0.5 }); }
  firework(p, col) {
    this.glow(p, col, 0.9, 0.5, 5);
    for (let i = 0; i < 70; i++) { const a = Math.random() * TAU, b = Math.acos(this.rnd(1)), sp = 0.9 + Math.random() * 0.6; this.add.emit({ p: [p.x, p.y, p.z], v: [Math.sin(b) * Math.cos(a) * sp, Math.cos(b) * sp, Math.sin(b) * Math.sin(a) * sp], life: 0.9 + Math.random() * 0.7, s0: 0.03, s1: 0.004, c0: [col[0] * 4, col[1] * 4, col[2] * 4, 1], g: 0.9, drag: 1.6, cell: 2, rv: this.rnd(5) }); }
  }
  update(dt) {
    this.alpha.update(dt); this.add.update(dt);
    for (const r of this.ribbons) r.update(dt);
    for (const r of this.rings) { if (r.t >= 1) { r.m.visible = false; continue; } r.t += dt / r.dur; const e = 1 - Math.pow(1 - Math.min(1, r.t), 3); r.m.scale.setScalar(Math.max(0.01, r.r * e)); r.m.material.opacity = (1 - r.t) * 0.9; }
  }
  clear() { this.alpha.clear(); this.add.clear(); for (const r of this.ribbons) r.clear(); for (const r of this.rings) { r.t = 1; r.m.visible = false; } }
}
