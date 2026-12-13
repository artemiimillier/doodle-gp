// The kids' room: shell, window with evening sun, furniture, toys, lights. Real-world scale (metres).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { L } from './track.js';
import * as TX from './textures.js';
import { rng, TAU, makeCanvas } from './util.js';

const V3 = THREE.Vector3;

function uvBox(w, h, d, k = 2) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
  for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) { const q = f * 4 + i; uv.setXY(q, uv.getX(q) * dims[f][0] * k, uv.getY(q) * dims[f][1] * k); }
  return g;
}

/** Collects static geometry per material and merges it into a handful of draw calls. */
export class Batch {
  constructor() { this.m = new Map(); this.e = new THREE.Euler(); this.q = new THREE.Quaternion(); this.mx = new THREE.Matrix4(); }
  add(geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    this.e.set(rx, ry, rz, 'YXZ'); this.q.setFromEuler(this.e);
    g.applyMatrix4(this.mx.compose(new V3(x, y, z), this.q, new V3(sx, sy, sz)));
    if (!this.m.has(mat)) this.m.set(mat, []);
    this.m.get(mat).push(g);
    return this;
  }
  box(w, h, d, mat, x, y, z, ry = 0, rx = 0, rz = 0) { return this.add(uvBox(w, h, d), mat, x, y, z, rx, ry, rz); }
  rbox(w, h, d, r, mat, x, y, z, ry = 0, rx = 0, rz = 0) { return this.add(new RoundedBoxGeometry(w, h, d, 4, r), mat, x, y, z, rx, ry, rz); }
  cyl(rt, rb, h, mat, x, y, z, seg = 14, rx = 0, rz = 0, ry = 0) { return this.add(new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z, rx, ry, rz); }
  sph(r, mat, x, y, z, sx = 1, sy = 1, sz = 1, seg = 16) { return this.add(new THREE.SphereGeometry(r, seg, Math.max(8, seg * 0.7 | 0)), mat, x, y, z, 0, 0, 0, sx, sy, sz); }
  /** thin cylinder between two points */
  rod(a, b, r, mat, seg = 6) {
    const d = new V3().subVectors(b, a), len = d.length(), g = new THREE.CylinderGeometry(r, r, len, seg);
    const q = new THREE.Quaternion().setFromUnitVectors(new V3(0, 1, 0), d.normalize()), e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
    return this.add(g, mat, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2, e.x, e.y, e.z);
  }
  build(parent, { cast = true, receive = true, name = '' } = {}) {
    const out = [];
    for (const [mat, list] of this.m) {
      const mesh = new THREE.Mesh(mergeGeometries(list, false), mat);
      mesh.castShadow = cast; mesh.receiveShadow = receive; mesh.name = name; parent.add(mesh); out.push(mesh);
      for (const g of list) g.dispose();
    }
    this.m.clear();
    return out;
  }
}

const std = (o) => new THREE.MeshStandardMaterial(o);
const phys = (o) => new THREE.MeshPhysicalMaterial(o);
const glow = (r, g, b) => new THREE.MeshBasicMaterial({ color: new THREE.Color(r, g, b), toneMapped: false });

export function makeMaterials() {
  const fuzzN = TX.tex(TX.normalFromHeight(TX.noiseHeight(256, 60, 7, 3, 3), 2.5), { srgb: false, repeat: [3, 3] });
  const plasterN = TX.tex(TX.normalFromHeight(TX.noiseHeight(256, 30, 2, 4, 2), 0.7), { srgb: false, repeat: [6, 3] });
  const wood = TX.toyWood(3);
  const plastic = (c) => phys({ color: c, roughness: 0.28, clearcoat: 0.8, clearcoatRoughness: 0.15 });
  const plush = (c) => phys({ color: c, roughness: 0.95, sheen: 1, sheenRoughness: 0.6, sheenColor: new THREE.Color(c).lerp(new THREE.Color(1, 1, 1), 0.5), normalMap: fuzzN, normalScale: new THREE.Vector2(1.2, 1.2) });
  const cloth = (base, pattern, ink, rep = 3) => { const f = TX.fabric(base, pattern, ink); f.map.repeat.set(rep, rep); f.normalMap.repeat.set(rep * 6, rep * 6); return std({ map: f.map, normalMap: f.normalMap, roughness: 0.92 }); };
  return {
    plasterN, fuzzN,
    white: std({ color: 0xf2efe8, roughness: 0.42 }),
    whiteGloss: phys({ color: 0xf4f2ee, roughness: 0.25, clearcoat: 0.4, clearcoatRoughness: 0.3 }),
    birch: std({ map: wood, color: 0xf2dfc0, roughness: 0.5 }),
    oakDark: std({ map: wood, color: 0x9a6a3c, roughness: 0.55 }),
    underside: std({ color: 0x1c1510, roughness: 0.95, envMapIntensity: 0.15 }),
    metal: std({ color: 0xc9ccd2, roughness: 0.25, metalness: 1 }),
    darkMetal: std({ color: 0x2a2c31, roughness: 0.4, metalness: 0.8 }),
    black: std({ color: 0x15161a, roughness: 0.6 }),
    rubber: std({ color: 0x1b1b1e, roughness: 0.85 }),
    paper: std({ color: 0xf6f3ea, roughness: 0.9 }),
    card: std({ color: 0xb98d5c, roughness: 0.9 }),
    duvet: cloth('#27407a', 'stars', '#f7f3e6', 2.2),
    sheet: cloth('#f3efe6', 'plain', '#fff', 2),
    pillow: cloth('#e9c35b', 'dots', '#fff7df', 1.5),
    blanket: cloth('#d9534a', 'check', '#f7ead0', 2),
    tent: cloth('#f1e7d2', 'stripes', '#e7d9bd', 1),
    curtain: std({ color: 0xfff3dc, roughness: 0.95, side: THREE.DoubleSide, emissive: 0xffd9a0, emissiveIntensity: 0.22, transparent: true, opacity: 0.93 }),
    bean: cloth('#3f9c8f', 'plain', '#fff', 2),
    binA: cloth('#e86a5c', 'plain', '#fff', 2), binB: cloth('#5b8fd6', 'plain', '#fff', 2), binC: cloth('#f0c04a', 'plain', '#fff', 2),
    red: plastic(0xe0352f), blue: plastic(0x2f6fe0), yellow: plastic(0xf7c81e), green: plastic(0x3cb34d), orange: plastic(0xf2811d), purple: plastic(0x8d4fd0), pink: plastic(0xf06aa8), teal: plastic(0x19b3a6),
    duck: phys({ color: 0xffd21c, roughness: 0.22, clearcoat: 1, clearcoatRoughness: 0.08 }),
    plushBrown: plush(0x9a6a3e), plushCream: plush(0xeadbc0), plushPink: plush(0xf0a4b8), plushGrey: plush(0x9aa3ad),
    bulb: glow(6, 4.2, 2.2), bulbCool: glow(3, 4.5, 6), lampShade: glow(2.3, 1.85, 1.3),
    plastic, plush, cloth, glow,
  };
}

// ---------- characters & toys ----------

/** A sitting plush toy. kind: 'bear' | 'bunny'. Roughly 0.3 m tall at scale 1. Adds into batch b at (x,y,z) facing ry. */
function plushToy(b, M, kind, mat, x, y, z, ry = 0, s = 1) {
  const c = Math.cos(ry), sn = Math.sin(ry);
  const P = (lx, ly, lz) => [x + (lx * c + lz * sn) * s, y + ly * s, z + (-lx * sn + lz * c) * s];
  const sp = (r, lx, ly, lz, sx = 1, sy = 1, sz = 1, m = mat) => { const p = P(lx, ly, lz); b.add(new THREE.SphereGeometry(r * s, 18, 14), m, p[0], p[1], p[2], 0, ry, 0, sx, sy, sz); };
  sp(0.1, 0, 0.1, 0, 1, 1.05, 0.95);            // body
  sp(0.075, 0, 0.245, 0.01, 1.05, 0.95, 1);     // head
  sp(0.034, 0, 0.228, 0.07, 1.2, 0.9, 0.9, M.plushCream); // muzzle
  sp(0.011, 0, 0.238, 0.1, 1.2, 0.9, 0.8, M.black);  // nose
  for (const sd of [-1, 1]) {
    sp(0.008, sd * 0.03, 0.268, 0.069, 1, 1, 0.7, M.black); // eyes
    if (kind === 'bunny') sp(0.022, sd * 0.035, 0.36, -0.005, 0.8, 3.0, 0.5); else sp(0.027, sd * 0.058, 0.305, 0, 1, 1, 0.5);
    sp(0.036, sd * 0.105, 0.14, 0.03, 0.8, 1.5, 0.8);   // arms
    sp(0.042, sd * 0.065, 0.035, 0.1, 0.9, 0.8, 1.6);   // legs
    sp(0.024, sd * 0.065, 0.04, 0.16, 1, 1, 0.5, M.plushCream); // paw pads
  }
  sp(0.05, 0, 0.1, 0.085, 1, 1, 0.4, M.plushCream); // belly
}

function rubberDuck(b, M, x, y, z, ry = 0, s = 1) {
  const c = Math.cos(ry), sn = Math.sin(ry);
  const P = (lx, ly, lz) => [x + (lx * c + lz * sn) * s, y + ly * s, z + (-lx * sn + lz * c) * s];
  const sp = (r, lx, ly, lz, sx, sy, sz, m) => { const p = P(lx, ly, lz); b.add(new THREE.SphereGeometry(r * s, 18, 14), m, p[0], p[1], p[2], 0, ry, 0, sx, sy, sz); };
  sp(0.03, 0, 0.024, 0, 1, 0.8, 1.35, M.duck);
  sp(0.012, 0, 0.034, -0.036, 1, 0.9, 1.3, M.duck);  // tail
  sp(0.019, 0, 0.056, 0.02, 1, 1, 1, M.duck);        // head
  sp(0.009, 0, 0.052, 0.04, 1.3, 0.55, 1.2, M.orange); // beak
  for (const sd of [-1, 1]) sp(0.0035, sd * 0.009, 0.062, 0.035, 1, 1, 1, M.black);
}

function robotToy(b, M, x, y, z, ry = 0, s = 1) {
  const g = new THREE.Group(); // local batch then baked transform
  const lb = new Batch();
  lb.rbox(0.09, 0.1, 0.06, 0.012, M.blue, 0, 0.11, 0).rbox(0.07, 0.06, 0.06, 0.012, M.metal, 0, 0.2, 0);
  for (const sd of [-1, 1]) {
    lb.rbox(0.025, 0.09, 0.03, 0.008, M.red, sd * 0.062, 0.115, 0).rbox(0.032, 0.065, 0.04, 0.008, M.metal, sd * 0.025, 0.032, 0);
    lb.sph(0.009, M.bulbCool, sd * 0.016, 0.205, 0.031).cyl(0.003, 0.003, 0.03, M.metal, sd * 0.02, 0.245, 0);
    lb.sph(0.006, M.red, sd * 0.02, 0.262, 0);
  }
  lb.box(0.03, 0.006, 0.002, M.black, 0, 0.185, 0.031);
  for (const [mat, list] of lb.m) for (const geo of list) b.add(geo, mat, x, y, z, 0, ry, 0, s, s, s);
}

// ---------- the room ----------

export function buildRoom(scene, renderer, M) {
  const R = rng(4242), room = L.room, W = room.x1 - room.x0, D = room.z1 - room.z0, H = room.h;
  const root = new THREE.Group(); root.name = 'room'; scene.add(root);
  const B = new Batch();              // static, shadow-casting
  const NB = new Batch();             // static, no shadow casting (tiny or emissive)
  const updaters = [];
  const out = { root, updaters, lights: {}, M };

  // ----- floor -----
  const wf = TX.woodFloor();
  for (const t of [wf.map, wf.roughnessMap, wf.normalMap]) { t.repeat.set(D / 1.8, W / 1.8); t.rotation = Math.PI / 2; }
  const bed = L.bed, desk = L.desk, shelf = L.shelf;
  const ao = TX.floorAO(room, [
    [bed.x0, bed.z0, bed.x1, bed.z1, 0.82, 0.1], [bed.x0 + 0.15, bed.z0, bed.x1 - 0.2, bed.z1 - 0.2, 0.7, 0.05],
    [desk.x0, desk.z0, desk.x1, desk.z1, 0.5, 0.12], [shelf.x0, shelf.z0, shelf.x1, shelf.z1 + 0.05, 0.6, 0.06],
    [L.chest.x - 0.4, L.chest.z - 0.3, L.chest.x + 0.4, L.chest.z + 0.3, 0.55, 0.07],
  ], [[L.teepee.x, L.teepee.z, L.teepee.r * 0.9, 0.5, 0.1], [L.beanbag.x, L.beanbag.z, 0.3, 0.5, 0.07], [L.chair.x, L.chair.z, 0.25, 0.3, 0.1]]);
  const floorMat = std({ map: wf.map, roughnessMap: wf.roughnessMap, normalMap: wf.normalMap, normalScale: new THREE.Vector2(0.7, 0.7), roughness: 1, aoMap: ao, aoMapIntensity: 1, envMapIntensity: 0.55 });
  const fg = new THREE.PlaneGeometry(W, D); fg.rotateX(-Math.PI / 2);
  fg.setAttribute('uv1', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0, 0, 1, 0], 2));
  const floor = new THREE.Mesh(fg, floorMat); floor.receiveShadow = true; floor.name = 'floor'; root.add(floor);
  out.floor = floor;

  // ----- walls, ceiling -----
  const wpBack = TX.wallpaper('#cfe3df', '#ffffff', '#f4c84a'), wpSide = TX.wallpaper('#f3ecdf', '#ffffff', '#e9d9bd', 8);
  const wallBack = std({ map: wpBack, roughness: 0.93, normalMap: M.plasterN, normalScale: new THREE.Vector2(0.25, 0.25), shadowSide: THREE.DoubleSide });
  const wallSide = std({ map: wpSide, roughness: 0.93, normalMap: M.plasterN, normalScale: new THREE.Vector2(0.25, 0.25), shadowSide: THREE.DoubleSide });
  const mkWall = (w, mat, x, z, ry) => {
    const g = new THREE.PlaneGeometry(w, H), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w, uv.getY(i) * H);
    const m = new THREE.Mesh(g, mat); m.position.set(x, H / 2, z); m.rotation.y = ry; m.receiveShadow = true; m.castShadow = true; root.add(m); return m;
  };
  mkWall(W, wallBack, 0, room.z0, 0); mkWall(W, wallSide, 0, room.z1, Math.PI); mkWall(D, wallSide, room.x0, 0, Math.PI / 2);
  { // window wall with a real opening
    const win = L.win, sh = new THREE.Shape();
    sh.moveTo(room.z0, 0); sh.lineTo(room.z1, 0); sh.lineTo(room.z1, H); sh.lineTo(room.z0, H); sh.lineTo(room.z0, 0);
    const hole = new THREE.Path(); hole.moveTo(win.z0, win.y0); hole.lineTo(win.z0, win.y1); hole.lineTo(win.z1, win.y1); hole.lineTo(win.z1, win.y0); hole.lineTo(win.z0, win.y0);
    sh.holes.push(hole);
    const g = new THREE.ShapeGeometry(sh); g.rotateY(-Math.PI / 2); g.translate(room.x1, 0, 0);
    const m = new THREE.Mesh(g, wallSide); m.receiveShadow = true; m.castShadow = true; root.add(m);
    const zc = (win.z0 + win.z1) / 2, yc = (win.y0 + win.y1) / 2, ww = win.z1 - win.z0, wh = win.y1 - win.y0, dp = 0.22;
    // reveal + sill + frame + muntins (these cast the window-cross shadow)
    B.box(dp, 0.04, ww + 0.1, M.whiteGloss, room.x1 + dp / 2 - 0.06, win.y0 - 0.02, zc);
    B.box(dp, 0.03, ww, M.white, room.x1 + dp / 2, win.y1 + 0.015, zc);
    for (const s of [-1, 1]) B.box(dp, wh, 0.03, M.white, room.x1 + dp / 2, yc, zc + s * (ww / 2 + 0.015));
    const fx = room.x1 + 0.12, ft = 0.055;
    for (const s of [-1, 1]) { B.box(0.05, wh, ft, M.whiteGloss, fx, yc, zc + s * (ww / 2 - ft / 2)); B.box(0.05, ft, ww, M.whiteGloss, fx, yc + s * (wh / 2 - ft / 2), zc); }
    B.box(0.045, wh, 0.05, M.whiteGloss, fx, yc, zc); B.box(0.04, 0.035, ww, M.whiteGloss, fx, win.y0 + wh * 0.62, zc);
    // glass + outside
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(ww, wh), phys({ color: 0xffffff, roughness: 0.02, transparent: true, opacity: 0.06, depthWrite: false, envMapIntensity: 1.5 }));
    glass.rotation.y = -Math.PI / 2; glass.position.set(fx, yc, zc); root.add(glass);
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(9, 6), new THREE.MeshBasicMaterial({ map: TX.skyBackdrop(), color: new THREE.Color(3.4, 3.25, 3.0), toneMapped: false }));
    sky.rotation.y = -Math.PI / 2; sky.position.set(room.x1 + 3.2, 1.9, zc); root.add(sky); out.sky = sky;
    // curtains: two gathered panels
    for (const s of [-1, 1]) {
      const cg = new THREE.PlaneGeometry(0.62, 1.78, 36, 6), p = cg.attributes.position;
      for (let i = 0; i < p.count; i++) { const u = p.getX(i) / 0.62 + 0.5, v = p.getY(i) / 1.78 + 0.5; p.setZ(i, Math.sin(u * TAU * 5 + s) * 0.022 * (0.5 + (1 - v) * 0.7) + Math.sin(u * 3.1) * 0.01); }
      cg.computeVertexNormals();
      const cm = new THREE.Mesh(cg, M.curtain); cm.rotation.y = -Math.PI / 2; cm.position.set(room.x1 - 0.07, win.y1 + 0.08 - 0.89, zc + s * (ww / 2 + 0.2)); cm.castShadow = true; cm.receiveShadow = true; root.add(cm);
    }
    B.cyl(0.012, 0.012, ww + 1.4, M.darkMetal, room.x1 - 0.07, win.y1 + 0.1, zc, 10, Math.PI / 2);
    for (const s of [-1, 1]) B.sph(0.025, M.darkMetal, room.x1 - 0.07, win.y1 + 0.1, zc + s * (ww / 2 + 0.7));
    // radiator
    for (let i = 0; i < 13; i++) B.rbox(0.07, 0.56, 0.045, 0.018, M.whiteGloss, room.x1 - 0.07, 0.42, win.z0 + 0.2 + i * 0.105);
    B.cyl(0.012, 0.012, 1.36, M.whiteGloss, room.x1 - 0.07, 0.14, zc - 0.07, 8, Math.PI / 2);
    B.cyl(0.012, 0.012, 1.36, M.whiteGloss, room.x1 - 0.07, 0.69, zc - 0.07, 8, Math.PI / 2);
  }
  {
    const gc = makeCanvas(8, 64), gg = gc.getContext('2d'), grd = gg.createLinearGradient(0, 0, 0, 64);
    grd.addColorStop(0, 'rgba(20,12,6,0)'); grd.addColorStop(0.6, 'rgba(20,12,6,0.22)'); grd.addColorStop(1, 'rgba(20,12,6,0.62)');
    gg.fillStyle = grd; gg.fillRect(0, 0, 8, 64);
    const aoMat = new THREE.MeshBasicMaterial({ map: TX.tex(gc, { wrap: false }), transparent: true, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const strip = (len, hgt, x, y, z, ry, rz = 0) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(len, hgt), aoMat); m.position.set(x, y, z); m.rotation.set(0, ry, rz); m.renderOrder = 1; root.add(m); };
    const e = 0.004;
    for (const [len, x, z, ry] of [[W, 0, room.z0 + e, 0], [W, 0, room.z1 - e, Math.PI], [D, room.x0 + e, 0, Math.PI / 2], [D, room.x1 - e, 0, -Math.PI / 2]]) {
      strip(len, 0.55, x, 0.275, z, ry); strip(len, 0.4, x, H - 0.2, z, ry, Math.PI);
    }
    for (const [x, z, ry] of [[room.x0 + 0.2, room.z0 + e, 0], [room.x1 - 0.2, room.z0 + e, 0], [room.x0 + 0.2, room.z1 - e, Math.PI], [room.x1 - 0.2, room.z1 - e, Math.PI], [room.x0 + e, room.z0 + 0.2, Math.PI / 2], [room.x0 + e, room.z1 - 0.2, Math.PI / 2], [room.x1 - e, room.z0 + 0.2, -Math.PI / 2], [room.x1 - e, room.z1 - 0.2, -Math.PI / 2]]) {
      const left = (ry === 0 && x < 0) || (ry === Math.PI && x > 0) || (ry === Math.PI / 2 && z > 0) || (ry === -Math.PI / 2 && z < 0);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(H, 0.4), aoMat); m.position.set(x, H / 2, z); m.rotation.set(0, ry, left ? Math.PI / 2 : -Math.PI / 2); m.renderOrder = 1; root.add(m);
    }
  }
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), std({ color: 0xf6f3ee, roughness: 0.95 }));
  ceil.rotation.x = Math.PI / 2; ceil.position.y = H; root.add(ceil);
  // baseboards
  B.box(W, 0.085, 0.016, M.whiteGloss, 0, 0.0425, room.z0 + 0.008).box(W, 0.085, 0.016, M.whiteGloss, 0, 0.0425, room.z1 - 0.008);
  B.box(0.016, 0.085, D, M.whiteGloss, room.x0 + 0.008, 0.0425, 0).box(0.016, 0.085, D, M.whiteGloss, room.x1 - 0.008, 0.0425, 0);
  // door on the front wall
  {
    const dx = 0.95, z = room.z1 - 0.012;
    B.box(0.86, 2.02, 0.04, M.whiteGloss, dx, 1.01, z).box(0.07, 2.08, 0.05, M.white, dx - 0.47, 1.04, z).box(0.07, 2.08, 0.05, M.white, dx + 0.47, 1.04, z).box(1.01, 0.07, 0.05, M.white, dx, 2.09, z);
    for (const [py, ph] of [[1.5, 0.78], [0.55, 0.7]]) B.box(0.62, ph, 0.012, M.white, dx, py, z - 0.022);
    B.cyl(0.011, 0.011, 0.12, M.metal, dx - 0.33, 1.02, z - 0.06, 8, 0, Math.PI / 2).sph(0.02, M.metal, dx - 0.33, 1.02, z - 0.035);
  }

  // ----- bed -----
  {
    const cx = (bed.x0 + bed.x1) / 2, cz = (bed.z0 + bed.z1) / 2, bw = bed.x1 - bed.x0, bd = bed.z1 - bed.z0;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.box(0.07, bed.clear + 0.16, 0.07, M.birch, cx + sx * (bw / 2 - 0.05), (bed.clear + 0.16) / 2, cz + sz * (bd / 2 - 0.05));
    B.box(bw, 0.16, 0.028, M.birch, cx, bed.clear + 0.08, bed.z1 - 0.02).box(bw, 0.16, 0.028, M.birch, cx, bed.clear + 0.08, bed.z0 + 0.02);
    B.box(0.035, 0.98, bd, M.birch, bed.x0 + 0.018, 0.49, cz).box(0.035, 0.6, bd, M.birch, bed.x1 - 0.018, 0.3 + bed.clear, cz);
    B.box(bw - 0.08, 0.02, bd - 0.06, M.underside, cx, bed.clear + 0.01, cz);
    for (let i = 0; i < 9; i++) B.box(0.07, 0.016, bd - 0.07, M.underside, bed.x0 + 0.15 + i * 0.225, bed.clear - 0.006, cz);
    B.rbox(bw - 0.1, 0.19, bd - 0.06, 0.05, M.sheet, cx, bed.clear + 0.16 + 0.07, cz);
    // duvet: puffy, hanging over the room-side edge
    const dg = new RoundedBoxGeometry(1.5, 0.11, bd + 0.04, 6, 0.05), p = dg.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); p.setY(i, p.getY(i) + Math.sin(x * 9) * Math.cos(z * 8) * 0.012 + Math.sin(x * 23 + z * 17) * 0.004); }
    dg.computeVertexNormals();
    B.add(dg, M.duvet, cx + 0.22, bed.top + 0.02, cz);
    B.rbox(1.46, 0.2, 0.035, 0.015, M.duvet, cx + 0.22, bed.top - 0.09, bed.z1 + 0.012);
    B.rbox(0.42, 0.12, 0.66, 0.05, M.pillow, bed.x0 + 0.32, bed.top + 0.05, cz, 0, 0, 0.12);
    B.rbox(0.5, 0.05, 0.6, 0.02, M.blanket, bed.x1 - 0.4, bed.top + 0.085, cz + 0.1, 0.2);
    plushToy(B, M, 'bear', M.plushBrown, bed.x0 + 0.62, bed.top + 0.06, cz + 0.12, Math.PI / 2 - 0.5, 1.15);
    plushToy(B, M, 'bunny', M.plushPink, bed.x0 + 0.5, bed.top + 0.06, cz - 0.28, Math.PI / 2 + 0.4, 0.8);
  }

  // ----- bookshelf -----
  {
    const sx0 = shelf.x0, sw = shelf.x1 - shelf.x0, sd = shelf.z1 - shelf.z0, zc = (shelf.z0 + shelf.z1) / 2, rows = 4, cols = 3, cell = shelf.h / rows, t = 0.022;
    for (let c = 0; c <= cols; c++) B.box(t, shelf.h, sd, M.whiteGloss, sx0 + c * sw / cols, shelf.h / 2, zc);
    for (let r = 0; r <= rows; r++) B.box(sw, t, sd, M.whiteGloss, sx0 + sw / 2, r * cell + (r === 0 ? 0.03 : 0), zc);
    B.box(sw, shelf.h, 0.008, M.white, sx0 + sw / 2, shelf.h / 2, shelf.z0 + 0.004);
    const bookCols = [0xd9483b, 0x2f6fe0, 0xf2b632, 0x3aa35a, 0x8d4fd0, 0xf08a5d, 0x2b9c93, 0xe8e2d0, 0x34495e, 0xe76f9b];
    const bookMats = bookCols.map((c) => std({ color: c, roughness: 0.6 }));
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x0 = sx0 + c * sw / cols + t, cw = sw / cols - t * 2, y0 = r * cell + t / 2 + (r === 0 ? 0.03 : 0), kind = (r * 3 + c * 5 + 1) % 5;
      if (r === 0 || kind === 0) { B.rbox(cw - 0.02, cell - 0.07, sd - 0.04, 0.02, [M.binA, M.binB, M.binC][(r + c) % 3], x0 + cw / 2, y0 + (cell - 0.07) / 2, zc + 0.01); B.box(0.1, 0.02, 0.01, M.white, x0 + cw / 2, y0 + cell * 0.6, shelf.z1 - 0.008); }
      else if (kind === 4) { plushToy(B, M, r % 2 ? 'bunny' : 'bear', r % 2 ? M.plushCream : M.plushGrey, x0 + cw / 2, y0, zc, 0, 0.8); }
      else if (kind === 3) { robotToy(B, M, x0 + cw * 0.3, y0, zc + 0.02, 0.3, 1); B.sph(0.065, [M.red, M.yellow, M.blue][c], x0 + cw * 0.74, y0 + 0.065, zc + 0.03); }
      else {
        let x = x0 + 0.01;
        while (x < x0 + cw - 0.05) {
          const bw = R.range(0.018, 0.045), bh = R.range(0.19, cell - 0.07), lean = R.chance(0.12) ? R.range(0.08, 0.2) : 0;
          B.box(bw, bh, sd * R.range(0.6, 0.82), R.pick(bookMats), x + bw / 2 + lean * bh * 0.5, y0 + bh / 2, zc + 0.02, 0, 0, -lean);
          x += bw + 0.002 + lean * bh;
          if (R.chance(0.08)) x += 0.05;
        }
      }
    }
    // on top: globe, lamp-less plant pot, trophy
    B.sph(0.11, phys({ color: 0x3f8fd6, roughness: 0.3, clearcoat: 0.6 }), sx0 + 0.2, shelf.h + 0.16, zc).cyl(0.05, 0.07, 0.04, M.oakDark, sx0 + 0.2, shelf.h + 0.03, zc);
    B.cyl(0.07, 0.055, 0.12, std({ color: 0xd8795a, roughness: 0.8 }), sx0 + 0.75, shelf.h + 0.07, zc);
    for (let i = 0; i < 9; i++) { const a = i * 2.4, r = 0.02 + i * 0.006; B.sph(0.045, std({ color: 0x4f9a54, roughness: 0.7 }), sx0 + 0.75 + Math.cos(a) * r, shelf.h + 0.16 + i * 0.012, zc + Math.sin(a) * r, 1, 0.5, 1, 8); }
  }

  // ----- desk, chair, lamp -----
  {
    const cx = (desk.x0 + desk.x1) / 2, cz = (desk.z0 + desk.z1) / 2, dw = desk.x1 - desk.x0, dd = desk.z1 - desk.z0;
    B.rbox(dw, 0.035, dd, 0.012, M.birch, cx, desk.top - 0.0175, cz);
    for (const [lx, lz] of [[desk.x0 + 0.05, desk.z1 - 0.05], [desk.x0 + 0.05, desk.z0 + 0.05]]) B.cyl(0.02, 0.016, desk.top - 0.035, M.whiteGloss, lx, (desk.top - 0.035) / 2, lz, 12);
    B.box(0.42, desk.top - 0.1, dd - 0.06, M.whiteGloss, desk.x1 - 0.23, (desk.top - 0.1) / 2 + 0.05, cz);
    for (let i = 0; i < 3; i++) { B.box(0.38, 0.17, 0.012, M.white, desk.x1 - 0.23, 0.15 + i * 0.2, desk.z1 - 0.026); B.cyl(0.007, 0.007, 0.1, M.metal, desk.x1 - 0.23, 0.15 + i * 0.2, desk.z1 - 0.012, 8, 0, Math.PI / 2); }
    // desk lamp
    const lx = desk.x0 + 0.22, lz = cz - 0.12;
    B.cyl(0.07, 0.08, 0.02, M.red, lx, desk.top + 0.01, lz, 20);
    B.rod(new V3(lx, desk.top + 0.02, lz), new V3(lx - 0.02, desk.top + 0.3, lz + 0.02), 0.008, M.metal);
    B.rod(new V3(lx - 0.02, desk.top + 0.3, lz + 0.02), new V3(lx + 0.14, desk.top + 0.42, lz + 0.1), 0.008, M.metal);
    B.add(new THREE.ConeGeometry(0.075, 0.1, 20, 1, true), phys({ color: 0xe0352f, roughness: 0.3, side: THREE.DoubleSide, clearcoat: 0.6 }), lx + 0.16, desk.top + 0.4, lz + 0.11, 0.5, 0, -0.5);
    NB.sph(0.022, M.bulb, lx + 0.17, desk.top + 0.385, lz + 0.115);
    out.deskLampPos = new V3(lx + 0.17, desk.top + 0.38, lz + 0.115);
    // pencil cup, books, mug
    B.cyl(0.04, 0.036, 0.1, M.teal, cx + 0.05, desk.top + 0.05, cz - 0.16, 16);
    const pcs = [0xe0352f, 0x2f6fe0, 0xf7c81e, 0x3cb34d, 0xf2811d, 0x8d4fd0];
    for (let i = 0; i < 7; i++) { const a = i * 0.9; B.cyl(0.0045, 0.0045, 0.16, std({ color: pcs[i % 6], roughness: 0.5 }), cx + 0.05 + Math.cos(a) * 0.018, desk.top + 0.12, cz - 0.16 + Math.sin(a) * 0.018, 6, Math.cos(a) * 0.14, Math.sin(a) * 0.14); }
    B.box(0.24, 0.03, 0.17, std({ color: 0x2f6fe0, roughness: 0.6 }), cx - 0.3, desk.top + 0.015, cz + 0.05, 0.2).box(0.22, 0.025, 0.16, std({ color: 0xf2b632, roughness: 0.6 }), cx - 0.29, desk.top + 0.043, cz + 0.05, -0.1);
    B.cyl(0.035, 0.03, 0.08, M.whiteGloss, cx + 0.42, desk.top + 0.04, cz + 0.1, 16);
    // the two drawings lie on the desk and hang on the wall (textures are set when photos are loaded)
    out.sheets = [];
    for (let i = 0; i < 2; i++) {
      const sm = std({ color: 0xffffff, roughness: 0.85 });
      const wallSheet = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.3), sm); wallSheet.position.set(cx - 0.32 + i * 0.52, 1.32 + i * 0.05, room.z0 + 0.006); wallSheet.rotation.z = (i ? -1 : 1) * 0.06; wallSheet.receiveShadow = true; root.add(wallSheet);
      for (const s of [-1, 1]) NB.box(0.05, 0.02, 0.002, std({ color: 0xf2d16b, roughness: 0.5, transparent: true, opacity: 0.85 }), cx - 0.32 + i * 0.52 + s * 0.17, 1.32 + i * 0.05 + 0.14, room.z0 + 0.008, 0, 0, s * 0.5);
      out.sheets.push({ mat: sm, mesh: wallSheet });
    }
    // chair
    const ch = L.chair;
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) B.cyl(0.017, 0.014, ch.seat, M.birch, ch.x + sx * ch.half, ch.seat / 2, ch.z + sz * ch.half, 10, sz * -0.04, sx * 0.04);
    B.rbox(0.44, 0.035, 0.44, 0.015, M.whiteGloss, ch.x, ch.seat + 0.0175, ch.z);
    for (const sx of [-1, 1]) B.cyl(0.015, 0.015, 0.42, M.birch, ch.x + sx * 0.17, ch.seat + 0.23, ch.z + 0.2, 8, 0.08);
    B.rbox(0.42, 0.16, 0.025, 0.012, M.whiteGloss, ch.x, ch.seat + 0.38, ch.z + 0.218, 0, 0.08);
    for (const sz of [-1, 1]) B.cyl(0.009, 0.009, 0.4, M.birch, ch.x, 0.16, ch.z + sz * ch.half, 6, 0, Math.PI / 2);
  }

  // ----- teepee -----
  {
    const t = L.teepee, n = 6, apex = new V3(t.x, t.h, t.z), pts = [], pos = [], uvs = [];
    for (let i = 0; i < n; i++) { const a = (i + 0.5) / n * TAU; pts.push(new V3(t.x + Math.cos(a) * t.r, 0, t.z + Math.sin(a) * t.r)); }
    const tri = (a, b, c, ua, ub, uc) => { pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z); uvs.push(...ua, ...ub, ...uc); };
    for (let i = 0; i < n; i++) {
      const b0 = pts[(i + n - 1) % n], b1 = pts[i];
      if (i === 0) { // opening towards +x (the start grid)
        const m0 = b0.clone().lerp(b1, 0.24), m1 = b0.clone().lerp(b1, 0.76), top = b0.clone().lerp(b1, 0.5).lerp(apex, 0.6);
        tri(apex, b0, m0, [0.5, 1], [0, 0], [0.24, 0]); tri(apex, m0, top, [0.5, 1], [0.24, 0], [0.5, 0.6]);
        tri(apex, top, m1, [0.5, 1], [0.5, 0.6], [0.76, 0]); tri(apex, m1, b1, [0.5, 1], [0.76, 0], [1, 0]);
      } else tri(apex, b0, b1, [0.5, 1], [0, 0], [1, 0]);
    }
    const tg = new THREE.BufferGeometry(); tg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); tg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2)); tg.computeVertexNormals();
    const tm = M.tent.clone(); tm.side = THREE.DoubleSide; tm.emissive = new THREE.Color(0xffb86a); tm.emissiveIntensity = 0.16; tm.shadowSide = THREE.DoubleSide;
    const tent = new THREE.Mesh(tg, tm); tent.castShadow = true; tent.receiveShadow = true; root.add(tent);
    for (let i = 0; i < n; i++) { const p = pts[i], top = p.clone().lerp(apex, 1.16); B.rod(p, top, 0.011, M.birch, 6); }
    B.rbox(0.5, 0.09, 0.5, 0.04, M.pillow, t.x - 0.08, 0.045, t.z, 0.4);
    plushToy(B, M, 'bear', M.plushCream, t.x - 0.12, 0.09, t.z + 0.04, Math.PI / 2, 0.9);
    // fairy lights around the entrance
    out.fairy = [];
    const fa = pts[n - 1], fb = pts[0], ftop = fa.clone().lerp(fb, 0.5).lerp(apex, 0.62);
    for (let i = 0; i <= 16; i++) { const u = i / 16, p = u < 0.5 ? fa.clone().lerp(ftop, u * 2) : ftop.clone().lerp(fb, u * 2 - 1); p.lerp(new V3(t.x, p.y, t.z), -0.03); out.fairy.push(p); }
  }

  // ----- toy chest, pouf, balloons -----
  {
    const c = L.chest;
    B.box(0.72, 0.4, 0.46, M.birch, c.x, 0.2, c.z).box(0.74, 0.03, 0.48, M.oakDark, c.x, 0.56, c.z + 0.2, 0, 1.25);
    B.box(0.62, 0.02, 0.36, M.underside, c.x, 0.385, c.z);
    plushToy(B, M, 'bunny', M.plushGrey, c.x - 0.18, 0.33, c.z, Math.PI + 0.3, 0.9);
    B.sph(0.11, M.red, c.x + 0.17, 0.46, c.z - 0.02).sph(0.07, M.yellow, c.x + 0.02, 0.44, c.z - 0.1);
    const bb = L.beanbag;
    const pg = new THREE.SphereGeometry(0.3, 48, 32), pp = pg.attributes.position;
    for (let i = 0; i < pp.count; i++) { const y = pp.getY(i) / 0.3, x = pp.getX(i), z = pp.getZ(i); const a = Math.atan2(z, x), f = 1 + Math.sin(a * 6) * 0.025 * (1 - y * y) + (y < 0 ? 0.1 * Math.pow(-y, 0.5) : 0); const yy = y > 0 ? 0.2 * Math.pow(y, 0.8) * (1 - 0.18 * Math.exp(-(x * x + z * z) * 40)) : -0.17 * Math.pow(-y, 0.45); pp.setXYZ(i, x * f, yy, z * f); }
    pg.computeVertexNormals();
    B.add(pg, M.bean, bb.x, 0.17, bb.z);
    // balloons tied to the chest
    out.balloons = [];
    const cols = [0xe0352f, 0xf7c81e, 0x2f6fe0];
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group(), bm = phys({ color: cols[i], roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.6 });
      const s = new THREE.Mesh(new THREE.SphereGeometry(0.14, 24, 18), bm); s.scale.set(1, 1.2, 1); s.castShadow = true; g.add(s);
      const knot = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.03, 8), bm); knot.position.y = -0.18; g.add(knot);
      const str = new THREE.Mesh(new THREE.CylinderGeometry(0.0012, 0.0012, 1, 4), M.white); str.position.y = -0.69; g.add(str);
      g.position.set(c.x + 0.3 + i * 0.07, 1.55 + i * 0.16, c.z - 0.25 + i * 0.12); g.userData.base = g.position.clone(); g.userData.ph = i * 2.1;
      root.add(g); out.balloons.push(g);
    }
    updaters.push((t) => { for (const g of out.balloons) { g.position.x = g.userData.base.x + Math.sin(t * 0.6 + g.userData.ph) * 0.03; g.position.z = g.userData.base.z + Math.cos(t * 0.45 + g.userData.ph) * 0.03; g.rotation.z = Math.sin(t * 0.6 + g.userData.ph) * 0.06; } });
  }

  // ----- ceiling lamp, posters, garland, clock -----
  {
    const lp = L.lamp;
    NB.cyl(0.004, 0.004, H - lp.y - 0.2, M.black, lp.x, (H + lp.y + 0.2) / 2, lp.z, 6).cyl(0.05, 0.05, 0.02, M.white, lp.x, H - 0.01, lp.z, 16);
    const shade = new THREE.Mesh(new THREE.SphereGeometry(0.21, 28, 20), M.lampShade); shade.scale.y = 0.92; shade.position.set(lp.x, lp.y, lp.z); root.add(shade); out.lampShade = shade;
    const kinds = ['rocket', 'planet', 'rainbow'];
    kinds.forEach((k, i) => {
      const x = bed.x0 + 0.42 + i * 0.62, y = 1.62 + (i === 1 ? 0.1 : 0);
      const pm = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.525), std({ map: TX.poster(k), roughness: 0.7 })); pm.position.set(x, y, room.z0 + 0.016); pm.receiveShadow = true; root.add(pm);
      B.box(0.47, 0.575, 0.014, i === 1 ? M.oakDark : M.whiteGloss, x, y, room.z0 + 0.008);
    });
    // bunting on the left wall
    const gCols = [M.red, M.yellow, M.blue, M.green, M.orange, M.purple];
    for (let i = 0; i < 20; i++) {
      const u = i / 19, z = -1.9 + u * 4.2, y = 2.2 - Math.sin(u * Math.PI) * 0.22;
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, -0.09, 0, 0, 0.09, 0, -0.2, 0], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 0.5, 0], 2)); g.computeVertexNormals();
      NB.add(g, gCols[i % 6], room.x0 + 0.012, y, z, 0, 0, 0.05);
    }
    for (let i = 0; i < 19; i++) { const u0 = i / 19, u1 = (i + 1) / 19; NB.rod(new V3(room.x0 + 0.012, 2.2 - Math.sin(u0 * Math.PI) * 0.22, -1.9 + u0 * 4.2), new V3(room.x0 + 0.012, 2.2 - Math.sin(u1 * Math.PI) * 0.22, -1.9 + u1 * 4.2), 0.003, M.white, 4); }
    // wall clock
    const cc = makeCanvas(256, 256), cg = cc.getContext('2d');
    cg.fillStyle = '#fffdf6'; cg.beginPath(); cg.arc(128, 128, 126, 0, TAU); cg.fill();
    cg.fillStyle = '#33405e'; cg.font = '900 30px Arial'; cg.textAlign = 'center'; cg.textBaseline = 'middle';
    for (let i = 1; i <= 12; i++) { const a = i / 12 * TAU - Math.PI / 2; cg.fillText(String(i), 128 + Math.cos(a) * 98, 128 + Math.sin(a) * 98); }
    cg.strokeStyle = '#33405e'; cg.lineCap = 'round'; cg.lineWidth = 9; cg.beginPath(); cg.moveTo(128, 128); cg.lineTo(128 + 48, 128 - 30); cg.stroke(); cg.lineWidth = 6; cg.beginPath(); cg.moveTo(128, 128); cg.lineTo(128 - 20, 128 - 82); cg.stroke();
    const clock = new THREE.Mesh(new THREE.CircleGeometry(0.15, 40), std({ map: TX.tex(cc, { wrap: false }), roughness: 0.5 })); clock.rotation.y = Math.PI; clock.position.set(-0.6, 1.95, room.z1 - 0.03); root.add(clock);
    B.cyl(0.165, 0.165, 0.03, M.yellow, -0.6, 1.95, room.z1 - 0.016, 40, Math.PI / 2);
  }

  // ----- rugs -----
  {
    const r = L.rugRoad, rr = TX.roadRug(r, [1.03, 2.6], [-0.75, 0.55]);
    const rg = new THREE.BoxGeometry(r.x1 - r.x0, 0.006, r.z1 - r.z0);
    const side = std({ color: 0xcdb98a, roughness: 1 }), top = std({ map: rr.map, normalMap: rr.normalMap, roughness: 1, normalScale: new THREE.Vector2(0.9, 0.9) });
    const rug = new THREE.Mesh(rg, [side, side, top, side, side, side]); rug.position.set((r.x0 + r.x1) / 2, 0.003, (r.z0 + r.z1) / 2); rug.receiveShadow = true; root.add(rug); out.rugRoad = rug;
    // fluffy rug: shell fur
    const f = L.rugFluffy, layers = 16;
    const an = TX.noiseHeight(256, 150, 5, 1, 4.5);
    const furCol = new THREE.Color(0xf4ecdf);
    for (let i = 0; i < layers; i++) {
      const u = i / (layers - 1);
      const m = std({ color: furCol.clone().multiplyScalar(0.55 + 0.45 * u), roughness: 1, alphaMap: i ? TX.tex(an, { srgb: false, repeat: [9, 9] }) : null, alphaTest: i ? 0.3 + u * 0.52 : 0, side: THREE.DoubleSide });
      const d = new THREE.Mesh(new THREE.CircleGeometry(f.r - u * 0.012, 48), m); d.rotation.x = -Math.PI / 2; d.position.set(f.x, 0.003 + u * 0.03, f.z); d.receiveShadow = true; root.add(d);
    }
    B.cyl(f.r, f.r, 0.004, std({ color: 0xcfc4b2, roughness: 1 }), f.x, 0.002, f.z, 48);
  }

  // ----- under the bed: lost things -----
  {
    B.rbox(0.26, 0.085, 0.1, 0.04, M.plushPink, -0.95, 0.045, -3.05, 0.35);                     // slipper
    B.rbox(0.13, 0.05, 0.085, 0.02, M.plushPink, -0.89, 0.07, -3.03, 0.35);
    B.rbox(0.2, 0.03, 0.07, 0.014, M.binB, -1.7, 0.016, -3.1, -0.5).rbox(0.07, 0.03, 0.1, 0.014, M.binB, -1.62, 0.016, -3.06, -0.5); // sock
    B.box(0.34, 0.2, 0.26, M.card, -2.25, 0.1, -3.12, 0.15);                                      // cardboard box
    for (let i = 0; i < 9; i++) NB.sph(R.range(0.02, 0.045), M.plushGrey, R.range(-2.3, -0.7), 0.02, R.range(-3.25, -2.95), 1, 0.6, 1, 8); // dust bunnies
    // forgotten torch, still on
    B.cyl(0.02, 0.02, 0.12, M.yellow, -1.15, 0.021, -3.16, 12, 0, Math.PI / 2, 0.5).cyl(0.027, 0.022, 0.04, M.darkMetal, -1.22, 0.021, -3.122, 12, 0, Math.PI / 2, 0.5);
    NB.cyl(0.02, 0.02, 0.004, M.bulb, -1.241, 0.021, -3.112, 12, 0, Math.PI / 2, 0.5);
    out.torch = { pos: new V3(-1.24, 0.03, -3.11), dir: new V3(-0.88, 0, 0.48).normalize() };
    // fairy lights hanging along the bed rail
    for (let i = 0; i <= 22; i++) { const u = i / 22; out.fairy.push(new V3(bed.x0 + 0.2 + u * 1.75, bed.clear + 0.01 - Math.abs(Math.sin(u * Math.PI * 4)) * 0.045, bed.z1 - 0.045)); }
  }

  // fairy light bulbs: instanced, twinkling
  {
    const n = out.fairy.length, im = new THREE.InstancedMesh(new THREE.SphereGeometry(0.008, 8, 6), new THREE.MeshBasicMaterial({ toneMapped: false }), n);
    const m4 = new THREE.Matrix4(), col = new THREE.Color(), palette = [[7, 4.6, 2], [7, 2.2, 1.6], [2, 5, 7], [3, 7, 2.5], [7, 6, 2.2]];
    out.fairy.forEach((p, i) => { m4.makeTranslation(p.x, p.y, p.z); im.setMatrixAt(i, m4); const c = palette[i % 5]; im.setColorAt(i, col.setRGB(c[0], c[1], c[2])); });
    im.instanceColor.needsUpdate = true; root.add(im);
    for (let i = 0; i < n - 1; i++) if (out.fairy[i].distanceTo(out.fairy[i + 1]) < 0.3) NB.rod(out.fairy[i], out.fairy[i + 1], 0.0012, M.black, 4);
    updaters.push((t) => { for (let i = 0; i < n; i++) { const c = palette[i % 5], k = 0.65 + 0.35 * Math.sin(t * (2 + (i % 4)) + i * 1.7); im.setColorAt(i, col.setRGB(c[0] * k, c[1] * k, c[2] * k)); } im.instanceColor.needsUpdate = true; });
  }

  // ----- toy train on its wooden ring, rubber ducks inside -----
  {
    const t = L.train;
    const ring = new THREE.Mesh(new THREE.RingGeometry(t.r - 0.035, t.r + 0.035, 64), M.birch); ring.rotation.x = -Math.PI / 2; ring.position.set(t.x, 0.004, t.z); ring.receiveShadow = true; root.add(ring);
    for (const rr of [t.r - 0.018, t.r + 0.018]) B.add(new THREE.TorusGeometry(rr, 0.003, 6, 64), M.oakDark, t.x, 0.006, t.z, Math.PI / 2);
    const train = new THREE.Group(); root.add(train); out.train = train;
    const mkCar = (kind, col) => {
      const lb = new Batch(), g = new THREE.Group();
      if (kind === 'loco') { lb.rbox(0.085, 0.02, 0.04, 0.006, M.red, 0, 0.022, 0).cyl(0.017, 0.017, 0.05, M.blue, 0.012, 0.047, 0, 14, 0, Math.PI / 2).rbox(0.03, 0.045, 0.04, 0.006, M.red, -0.026, 0.055, 0).cyl(0.007, 0.005, 0.022, M.black, 0.03, 0.073, 0, 8).sph(0.005, M.bulb, 0.04, 0.047, 0); }
      else lb.rbox(0.075, 0.02, 0.04, 0.006, col, 0, 0.022, 0).rbox(0.062, 0.03, 0.036, 0.008, kind === 'cargo' ? M.yellow : col, 0, 0.045, 0);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) lb.cyl(0.011, 0.011, 0.006, M.black, sx * 0.024, 0.012, sz * 0.021, 12, Math.PI / 2);
      lb.build(g); return g;
    };
    const cars = [mkCar('loco'), mkCar('cargo', M.green), mkCar('wagon', M.blue), mkCar('wagon', M.yellow)];
    cars.forEach((c) => train.add(c));
    updaters.push((time) => { cars.forEach((c, i) => { const a = -time * 0.9 - i * 0.24; c.position.set(t.x + Math.cos(a) * t.r, 0.006, t.z + Math.sin(a) * t.r); c.rotation.y = -a + Math.PI / 2 + Math.PI; }); });
    out.ducks = [];
    for (let i = 0; i < 7; i++) { const dx = t.x - 0.24 + i * 0.085, dz = t.z + Math.sin(i * 1.3) * 0.02; rubberDuck(B, M, dx, 0, dz, Math.PI / 2 + Math.sin(i) * 0.2, 1.25); out.ducks.push(new V3(dx, 0.05, dz)); }
  }

  // ----- small clutter: crayons, paper, bricks, ball -----
  {
    const pcs = [0xe0352f, 0x2f6fe0, 0xf7c81e, 0x3cb34d, 0xf2811d, 0x8d4fd0, 0xf06aa8, 0x19b3a6];
    for (let i = 0; i < 16; i++) {
      const x = R.range(0.2, 1.5), z = R.range(-2.7, -1.6); if (Math.abs(z + 2.1) < 0.2) continue;
      const m = std({ color: pcs[i % 8], roughness: 0.55 }), a = R() * TAU;
      B.cyl(0.0048, 0.0048, 0.085, m, x, 0.0048, z, 8, Math.PI / 2, 0, a);
      B.add(new THREE.ConeGeometry(0.0048, 0.014, 8), m, x + Math.sin(a) * 0.0495, 0.0048, z + Math.cos(a) * 0.0495, Math.PI / 2, 0, a);
    }
    for (let i = 0; i < 5; i++) NB.box(0.21, 0.0012, 0.297, M.paper, R.range(0.3, 1.9), 0.001 + i * 0.0012, R.range(-2.75, -1.5), R() * 3);
    // beach ball
    const bc = makeCanvas(256, 128), bg = bc.getContext('2d'); ['#e0352f', '#fff', '#2f6fe0', '#fff', '#f7c81e', '#fff'].forEach((c, i) => { bg.fillStyle = c; bg.fillRect(i * 256 / 6, 0, 256 / 6 + 1, 128); });
    const ball = new THREE.Mesh(new THREE.SphereGeometry(0.13, 32, 24), phys({ map: TX.tex(bc), roughness: 0.25, clearcoat: 0.7 })); ball.position.set(-0.9, 0.13, -1.25); ball.rotation.set(0.6, 0.4, 0.9); ball.castShadow = true; ball.receiveShadow = true; root.add(ball);
    // glow stars on the ceiling
    for (let i = 0; i < 26; i++) NB.box(0.035, 0.002, 0.035, glow(0.8, 1.4, 0.7), R.range(-2.3, -0.6), H - 0.002, R.range(-3.2, -1.6), R() * 3);
  }

  B.build(root, { cast: true }); NB.build(root, { cast: false });

  // ----- lights -----
  {
    const win = L.win, wc = new V3(room.x1 + 0.1, (win.y0 + win.y1) / 2, (win.z0 + win.z1) / 2);
    const sun = new THREE.SpotLight(new THREE.Color(1.0, 0.8, 0.55), 11, 0, Math.atan(1.32 / 14), 0.06, 0);
    sun.position.copy(wc).addScaledVector(L.sunDir, -14); sun.target.position.copy(wc).addScaledVector(L.sunDir, 4);
    sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.camera.near = 11; sun.shadow.camera.far = 23; sun.shadow.bias = -0.00012; sun.shadow.normalBias = 0.006; sun.shadow.radius = 2.2;
    root.add(sun, sun.target);
    const lp = L.lamp, lamp = new THREE.SpotLight(new THREE.Color(1.0, 0.86, 0.68), 6.5, 0, 1.2, 0.75, 1.7);
    lamp.position.set(lp.x, lp.y - 0.05, lp.z); lamp.target.position.set(lp.x, 0, lp.z);
    lamp.castShadow = true; lamp.shadow.mapSize.set(2048, 2048); lamp.shadow.camera.near = 0.3; lamp.shadow.camera.far = 6; lamp.shadow.bias = -0.0006; lamp.shadow.normalBias = 0.012; lamp.shadow.radius = 5;
    root.add(lamp, lamp.target);
    const hemi = new THREE.HemisphereLight(new THREE.Color(0.72, 0.84, 1.0), new THREE.Color(0.62, 0.45, 0.3), 0.22); root.add(hemi);
    const fill = new THREE.DirectionalLight(new THREE.Color(0.75, 0.86, 1.0), 0.26); fill.position.set(3, 1.6, -0.6); fill.target.position.set(-1, 0.3, 0.4); root.add(fill, fill.target);
    const bounce = new THREE.PointLight(new THREE.Color(1.0, 0.7, 0.42), 1.1, 3.2, 1.6); bounce.position.set(-0.3, 0.3, 0.5); root.add(bounce);
    const bedGlow = new THREE.PointLight(new THREE.Color(1.0, 0.62, 0.3), 0.32, 1.7, 1.6); bedGlow.position.set(-1.5, 0.16, -2.42); root.add(bedGlow);
    const tentGlow = new THREE.PointLight(new THREE.Color(1.0, 0.68, 0.36), 0.5, 1.8, 1.6); tentGlow.position.set(L.teepee.x + 0.1, 0.5, L.teepee.z); root.add(tentGlow);
    const deskLamp = new THREE.SpotLight(new THREE.Color(1.0, 0.82, 0.6), 2.2, 2.6, 0.75, 0.6, 1.6); deskLamp.position.copy(out.deskLampPos); deskLamp.target.position.set(out.deskLampPos.x + 0.25, 0, out.deskLampPos.z + 0.55); root.add(deskLamp, deskLamp.target);
    const torch = new THREE.SpotLight(new THREE.Color(1.0, 0.93, 0.75), 1.4, 2.4, 0.42, 0.5, 1.4); torch.position.copy(out.torch.pos); torch.target.position.copy(out.torch.pos).addScaledVector(out.torch.dir, 1); root.add(torch, torch.target);
    out.lights = { sun, lamp, hemi, fill, bounce, bedGlow, tentGlow, deskLamp, torch };
  }

  /** Hang the uploaded drawing on the wall above the desk. */
  out.setDrawing = (i, canvas) => {
    const s = out.sheets[i]; if (!s) return;
    if (s.mat.map) s.mat.map.dispose();
    const t = new THREE.CanvasTexture(canvas); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    s.mat.map = t; s.mat.needsUpdate = true;
    const a = canvas.width / canvas.height; s.mesh.scale.set(a > 1 ? 1 : a / (4 / 3), a > 1 ? (4 / 3) / a : 1, 1);
  };
  out.update = (t) => { for (const u of updaters) u(t); };
  return out;
}
