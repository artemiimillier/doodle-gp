// Everything that sits on the course: the orange stunt track (loop, banked turn, mega ramp), boosters,
// start / finish arches, and all the smashable structures (brick gate, block city, cup wall, castle, ball pile).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { Batch } from './room.js';
import { L, F } from './track.js';
import * as TX from './textures.js';
import { rng, makeCanvas, TAU, clamp, ease } from './util.js';

const V3 = THREE.Vector3;
export const TAG = { GATE: 1, CUPS: 2, CASTLE: 4, BALLS: 8, CRAYON: 16, LOST: 32, CITY: 64 };

function ribbon(track, s0, s1, hw, rail = 0.013) {
  const pos = [], uv = [], idx = [], P = new V3(), U = new V3(), R = new V3();
  const prof = [[-hw - 0.012, rail], [-hw - 0.004, rail], [-hw, -0.0015], [hw, -0.0015], [hw + 0.004, rail], [hw + 0.012, rail]];
  let rows = 0;
  for (let s = s0; s <= s1 + 1e-6; s += 0.015) {
    track.pointAt(s, 0, 0, P); track.frameAt(s, null, U, R);
    for (let k = 0; k < prof.length; k++) { pos.push(P.x + R.x * prof[k][0] + U.x * prof[k][1], P.y + R.y * prof[k][0] + U.y * prof[k][1], P.z + R.z * prof[k][0] + U.z * prof[k][1]); uv.push(k / (prof.length - 1), s * 4); }
    if (rows) { const a = (rows - 1) * prof.length, b = rows * prof.length; for (let k = 0; k < prof.length - 1; k++) idx.push(a + k, b + k, a + k + 1, a + k + 1, b + k, b + k + 1); }
    rows++;
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}

function bannerTex(text, bg, fg, check = false) {
  const c = makeCanvas(768, 160), g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, 768, 160);
  if (check) for (let y = 0; y < 4; y++) for (let x = 0; x < 20; x++) { g.fillStyle = (x + y) % 2 ? '#111' : '#f6f6f6'; if (x < 4 || x > 15) g.fillRect(x * 38.4, y * 40, 38.4, 40); }
  g.fillStyle = fg; g.font = '900 112px "Arial Black", "Segoe UI Black", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.lineWidth = 10; g.strokeStyle = 'rgba(0,0,0,0.35)'; g.strokeText(text, 384, 86); g.fillText(text, 384, 86);
  return TX.tex(c, { wrap: false });
}

export function buildProps(scene, track, M, debris) {
  const R = rng(909), root = new THREE.Group(); root.name = 'props'; scene.add(root);
  const B = new Batch(), NB = new Batch(), mk = track.marks, out = { root, spinners: [], hops: [] };
  const P = new V3(), T = new V3(), U = new V3(), Rv = new V3();
  const at = (s, d = 0, h = 0) => track.pointAt(s, d, h, new V3());
  const yawAt = (s) => { track.frameAt(s, T); return Math.atan2(-T.z, T.x); }; // rotation.y that turns +x into the tangent

  // ----- orange stunt track -----
  const trackMat = new THREE.MeshPhysicalMaterial({ color: 0xff6a12, roughness: 0.32, clearcoat: 0.7, clearcoatRoughness: 0.2, side: THREE.DoubleSide, emissive: 0x7a2200, emissiveIntensity: 0.18 });
  for (const [a, b, hw] of [[mk.dominoEnd + 0.05, mk.stuntEnd - 0.02, 0.165], [mk.bankIn + 0.02, mk.takeoff, 0.175]]) {
    const m = new THREE.Mesh(ribbon(track, a, b, hw), trackMat); m.castShadow = true; m.receiveShadow = true; root.add(m);
  }
  // loop gantry
  {
    const c = at(mk.loopIn), lx = c.x - 0.085;
    for (const s of [-1, 1]) { B.rbox(0.03, 0.56, 0.03, 0.008, M.blue, lx + s * 0.3, 0.28, c.z); B.rbox(0.09, 0.012, 0.12, 0.004, M.blue, lx + s * 0.3, 0.006, c.z); }
    B.rbox(0.66, 0.035, 0.035, 0.008, M.blue, lx, 0.555, c.z);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.0625), new THREE.MeshStandardMaterial({ map: bannerTex('ПЕТЛЯ', '#f7c81e', '#1b1b1f'), roughness: 0.5, side: THREE.DoubleSide })); sign.material.side = THREE.FrontSide; sign.position.set(lx, 0.61, c.z + 0.001); root.add(sign); { const s2 = sign.clone(); s2.rotation.y = Math.PI; s2.position.z = c.z - 0.012; root.add(s2); }
    B.rbox(0.32, 0.075, 0.01, 0.003, M.blue, lx, 0.61, c.z - 0.006);
    // entry / exit supports under the loop base
    for (const dz of [0.26, -0.26]) B.rbox(0.42, 0.006, 0.05, 0.002, M.blue, lx, 0.003, c.z + dz);
  }
  // boosters: housing + two spinning foam wheels + arrow lights
  out.boosters = [];
  for (const s of [mk.booster1, mk.booster2]) {
    const g = new THREE.Group(), lb = new Batch(), hw = track.hwAt(s) + 0.02;
    for (const sd of [-1, 1]) { lb.rbox(0.13, 0.055, 0.06, 0.01, M.red, 0, 0.0275, sd * (hw + 0.04)); lb.rbox(0.1, 0.012, 0.05, 0.004, M.yellow, 0, 0.061, sd * (hw + 0.04)); }
    lb.build(g);
    const wheels = [];
    for (const sd of [-1, 1]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.022, 20), M.rubber); w.position.set(0, 0.03, sd * (hw + 0.004)); w.castShadow = true; g.add(w); wheels.push(w); const cap = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.004, 0.008), M.yellow); cap.position.y = 0.0125; w.add(cap); }
    const led = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.3, 1.6, 2.4), toneMapped: false });
    for (const sd of [-1, 1]) for (let k = 0; k < 3; k++) { const l = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.004, 0.02), led); l.position.set(-0.04 + k * 0.04, 0.069, sd * (hw + 0.04)); g.add(l); }
    track.pointAt(s, 0, 0, g.position); track.frameAt(s, T, U, Rv); g.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(T, U, Rv));
    root.add(g); out.boosters.push({ s, group: g, wheels, led, flash: 0 });
  }
  // mega ramp supports: a stack of books and block pillars under the lip
  {
    const lip = at(mk.takeoff), dirX = 1;
    const bookMats = [0x2f6fe0, 0xd9483b, 0xf2b632, 0x3aa35a, 0x8d4fd0].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.6 }));
    let y = 0;
    for (let i = 0; i < 6; i++) { const hgt = R.range(0.028, 0.045); B.box(0.3 - i * 0.012, hgt, 0.24, bookMats[i % 5], lip.x - 0.17 * dirX + R.range(-0.01, 0.01), y + hgt / 2, lip.z + R.range(-0.012, 0.012), R.range(-0.08, 0.08)); B.box(0.29 - i * 0.012, hgt * 0.8, 0.232, M.paper, lip.x - 0.165 * dirX, y + hgt / 2, lip.z + 0.006, 0); y += hgt; }
    for (const dz of [-0.13, 0.13]) for (let k = 0; k < 3; k++) B.rbox(0.04, 0.04, 0.04, 0.004, [M.red, M.yellow, M.green][k], lip.x - 0.42, 0.02 + k * 0.04, lip.z + dz);
    B.rbox(0.05, 0.012, 0.42, 0.004, M.blue, lip.x - 0.42, 0.126, lip.z);
    // launch flags on the lip
    for (const sd of [-1, 1]) { B.cyl(0.004, 0.004, 0.2, M.white, lip.x - 0.03, lip.y + 0.09, lip.z + sd * 0.2, 6); NB.add(flagGeo(), sd > 0 ? M.red : M.yellow, lip.x - 0.03, lip.y + 0.16, lip.z + sd * 0.2); }
  }

  // ----- start arch with traffic light -----
  {
    const s = 0.52, c = at(s), ry = yawAt(s);
    for (const sd of [-1, 1]) { const p = at(s, sd * 0.33); for (let k = 0; k < 8; k++) B.cyl(0.016, 0.016, 0.045, k % 2 ? M.whiteGloss : M.red, p.x, 0.0225 + k * 0.045, p.z, 14); B.sph(0.024, M.yellow, p.x, 0.38, p.z); }
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.13), new THREE.MeshStandardMaterial({ map: bannerTex('СТАРТ', '#e0352f', '#ffffff'), roughness: 0.6, side: THREE.DoubleSide }));
    ban.material.side = THREE.FrontSide; ban.position.set(c.x, 0.31, c.z); ban.rotation.y = ry + Math.PI / 2; ban.castShadow = true; root.add(ban);
    { const b2 = ban.clone(); b2.rotation.y += Math.PI; root.add(b2); }
    const tl = new THREE.Group(); tl.position.set(c.x, 0.2, c.z); tl.rotation.y = ry; root.add(tl);
    const boxm = new THREE.Mesh(new RoundedBoxGeometry(0.03, 0.05, 0.16, 3, 0.008), M.black); tl.add(boxm);
    out.lamps = [];
    for (let k = 0; k < 3; k++) { const m = new THREE.MeshBasicMaterial({ color: 0x111111, toneMapped: false }); const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.018, 14, 10), m); lamp.position.set(-0.012, 0, (k - 1) * 0.05); lamp.scale.x = 0.6; tl.add(lamp); out.lamps.push(m); }
    out.startPos = c;
  }
  /** state: 0 off, 1 red, 2 red+yellow, 3 green */
  out.setLights = (state) => {
    const cols = [[4, 0.25, 0.15], [4.2, 2.6, 0.2], [0.3, 4.5, 0.8]];
    out.lamps.forEach((m, k) => { const on = (state === 1 && k === 0) || (state === 2 && k <= 1) || (state === 3 && k === 2); if (on) m.color.setRGB(...cols[k]); else m.color.setRGB(0.05, 0.05, 0.05); });
  };
  out.setLights(0);

  // ----- finish arch -----
  {
    const s = mk.finish, c = at(s), ry = yawAt(s);
    const cubeM = [M.red, M.yellow, M.blue, M.green];
    out.cannons = [];
    for (const sd of [-1, 1]) { const p = at(s, sd * 0.34); for (let k = 0; k < 8; k++) B.rbox(0.045, 0.045, 0.045, 0.005, cubeM[(k + (sd > 0 ? 1 : 0)) % 4], p.x, 0.0285 + k * 0.045, p.z, k * 0.25); out.cannons.push(new V3(p.x, 0.4, p.z)); B.add(new THREE.ConeGeometry(0.03, 0.06, 14), M.yellow, p.x, 0.415, p.z); }
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(0.64, 0.133), new THREE.MeshStandardMaterial({ map: bannerTex('ФИНИШ', '#1b1b1f', '#ffd21c', true), roughness: 0.6, side: THREE.DoubleSide }));
    ban.material.side = THREE.FrontSide; ban.position.set(c.x, 0.33, c.z); ban.rotation.y = ry + Math.PI / 2; ban.castShadow = true; root.add(ban);
    { const b2 = ban.clone(); b2.rotation.y += Math.PI; root.add(b2); }
    const line = new THREE.Mesh(new THREE.PlaneGeometry(0.07, 0.6), new THREE.MeshStandardMaterial({ map: (() => { const t = TX.checker(2); t.repeat.set(1, 9); return t; })(), roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -4 }));
    line.rotation.x = -Math.PI / 2; line.rotation.z = ry; line.position.set(c.x, 0.0068, c.z); line.receiveShadow = true; root.add(line);
    out.finishPos = c;
  }

  // ----- spectators along the final straight and at the start -----
  out.crowd = [];
  {
    const spots = [];
    for (let i = 0; i < 9; i++) spots.push([mk.finalStraight + 0.25 + i * 0.19, (i % 2 ? 1 : -1) * R.range(0.43, 0.52)]);
    spots.push([mk.finish + 0.3, 0.5], [mk.finish + 0.34, -0.5], [0.15, 0.42], [0.2, -0.44]);
    const mats = [M.plushBrown, M.plushCream, M.plushPink, M.plushGrey];
    spots.forEach(([s, d], i) => {
      const p = at(s, d), g = new THREE.Group(), lb = new Batch();
      const kind = i % 3;
      if (kind === 2) { // rubber duck fan
        lb.sph(0.03, M.duck, 0, 0.024, 0, 1, 0.8, 1.35).sph(0.019, M.duck, 0, 0.056, 0.02).sph(0.009, M.orange, 0, 0.052, 0.04, 1.3, 0.55, 1.2);
        for (const sd of [-1, 1]) lb.sph(0.0035, M.black, sd * 0.009, 0.062, 0.035);
      } else {
        const mat = mats[i % 4], sp = (r, x, y, z, sx = 1, sy = 1, sz = 1, m = mat) => lb.sph(r, m, x, y, z, sx, sy, sz, 14);
        sp(0.1, 0, 0.1, 0, 1, 1.05, 0.95); sp(0.075, 0, 0.245, 0.01, 1.05, 0.95, 1); sp(0.034, 0, 0.228, 0.07, 1.2, 0.9, 0.9, M.plushCream); sp(0.011, 0, 0.238, 0.1, 1.2, 0.9, 0.8, M.black);
        for (const sd of [-1, 1]) { sp(0.008, sd * 0.03, 0.268, 0.069, 1, 1, 0.7, M.black); if (kind) sp(0.022, sd * 0.035, 0.36, -0.005, 0.8, 3, 0.5); else sp(0.027, sd * 0.058, 0.305, 0, 1, 1, 0.5); sp(0.036, sd * 0.11, 0.2, 0.02, 0.8, 1.5, 0.8); sp(0.042, sd * 0.065, 0.035, 0.1, 0.9, 0.8, 1.6); }
      }
      lb.build(g);
      const sc = kind === 2 ? R.range(1.1, 1.5) : R.range(0.42, 0.6);
      g.scale.setScalar(sc); g.position.copy(p);
      const c = at(s, 0); g.rotation.y = Math.atan2(c.x - p.x, c.z - p.z);
      root.add(g); out.crowd.push({ g, base: p.y, ph: R() * 6, amp: 0, s });
    });
  }

  // ----- dynamic pieces -----
  const letters = ['А', 'Б', 'В'];
  const cubeGeo = new RoundedBoxGeometry(0.04, 0.04, 0.04, 2, 0.0045);
  const woodPaint = (map) => new THREE.MeshPhysicalMaterial({ map, roughness: 0.45, clearcoat: 0.35, clearcoatRoughness: 0.4 });
  const tCube = letters.map((ch, i) => debris.addType('cube' + i, cubeGeo, woodPaint(TX.blockFace(ch, i + 1)), 120, { half: [0.02, 0.02, 0.02], mass: 0.03, bounce: 0.32, sound: 'wood' }));
  const tPlank = debris.addType('plank', new RoundedBoxGeometry(0.08, 0.02, 0.04, 2, 0.003), woodPaint(TX.toyWood(5)), 60, { half: [0.04, 0.01, 0.02], mass: 0.03, bounce: 0.3, sound: 'wood' });
  const tCol = debris.addType('column', new THREE.CylinderGeometry(0.02, 0.02, 0.08, 18), woodPaint(TX.toyWood(6)), 40, { half: [0.02, 0.04, 0.02], mass: 0.04, bounce: 0.3, sound: 'wood' });
  const roofGeo = (() => { const sh = new THREE.Shape(); sh.moveTo(-0.04, -0.02); sh.lineTo(0.04, -0.02); sh.lineTo(0, 0.02); sh.closePath(); const g = new THREE.ExtrudeGeometry(sh, { depth: 0.04, bevelEnabled: false }); g.translate(0, 0, -0.02); return g; })();
  const tRoof = debris.addType('roof', roofGeo, woodPaint(TX.toyWood(7)), 40, { half: [0.04, 0.02, 0.02], mass: 0.025, bounce: 0.3, sound: 'wood' });
  const legoGeo = (() => { const parts = [new RoundedBoxGeometry(0.048, 0.0192, 0.024, 2, 0.0015).toNonIndexed()]; for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) { const c = new THREE.CylinderGeometry(0.0037, 0.0037, 0.0034, 10).toNonIndexed(); c.translate(-0.018 + i * 0.012, 0.0113, -0.006 + j * 0.012); parts.push(c); } return mergeGeometries(parts.map((g) => { for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k); return g; })); })();
  const tLego = debris.addType('lego', legoGeo, new THREE.MeshPhysicalMaterial({ roughness: 0.22, clearcoat: 0.9, clearcoatRoughness: 0.1 }), 240, { half: [0.024, 0.0096, 0.012], mass: 0.008, bounce: 0.35, sound: 'brick' });
  const cupGeo = (() => { const pts = [new THREE.Vector2(0.0001, 0.0375), new THREE.Vector2(0.0235, 0.0375), new THREE.Vector2(0.032, -0.0375), new THREE.Vector2(0.0335, -0.0375)]; return new THREE.LatheGeometry(pts, 24); })();
  const tCup = debris.addType('cup', cupGeo, new THREE.MeshPhysicalMaterial({ roughness: 0.4, clearcoat: 0.5, side: THREE.DoubleSide }), 20, { half: [0.029, 0.0375, 0.029], mass: 0.006, bounce: 0.4, sound: 'cup' });
  const tBall = debris.addType('ball', new THREE.SphereGeometry(0.032, 20, 14), new THREE.MeshPhysicalMaterial({ roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08 }), 150, { radius: 0.032, mass: 0.008, bounce: 0.62, sound: 'ball' });
  const crayonGeo = (() => { const a = new THREE.CylinderGeometry(0.0052, 0.0052, 0.075, 8).toNonIndexed(), b = new THREE.ConeGeometry(0.0052, 0.016, 8).toNonIndexed(); b.translate(0, 0.0455, 0); const g = mergeGeometries([a, b]); g.rotateZ(Math.PI / 2); return g; })();
  const tCrayon = debris.addType('crayon', crayonGeo, new THREE.MeshStandardMaterial({ roughness: 0.5 }), 30, { half: [0.045, 0.0052, 0.0052], mass: 0.006, bounce: 0.3, sound: 'brick' });
  const tLost = debris.addType('lost', new RoundedBoxGeometry(1, 1, 1, 3, 0.25), M.plushPink, 6, { half: [0.5, 0.5, 0.5], mass: 0.08, bounce: 0.15, sound: 'rug' });

  const PAL = [0xe0352f, 0x2f6fe0, 0xf7c81e, 0x3cb34d, 0xf2811d, 0x8d4fd0, 0xf06aa8, 0x19b3a6].map((c) => new THREE.Color(c));
  const col = () => R.pick(PAL), qY = (a) => new THREE.Quaternion().setFromAxisAngle(new V3(0, 1, 0), a);
  const cube = (x, y, z, tag, yaw = 0) => debris.spawn(tCube[R.int(0, 2)], x, y, z, qY(yaw + R.range(-0.06, 0.06)), col(), tag);

  // brick gate across the start street
  {
    const s = mk.gate, c = at(s), ry = yawAt(s) + Math.PI / 2, q = qY(ry), lat = new V3(); track.frameAt(s, null, null, lat);
    for (let r = 0; r < 5; r++) for (let k = 0; k < 10; k++) { const d = (k - 4.5) * 0.0485 + (r % 2 ? 0.024 : 0); debris.spawn(tLego, c.x + lat.x * d, 0.0096 + r * 0.0192, c.z + lat.z * d, q, col(), TAG.GATE); }
    for (const sd of [-1, 1]) for (let r = 0; r < 13; r++) debris.spawn(tLego, c.x + lat.x * sd * 0.31, 0.0096 + r * 0.0192, c.z + lat.z * sd * 0.31, r % 2 ? q : qY(ry + Math.PI / 2), PAL[r % 8], TAG.GATE);
    out.gate = c;
  }
  // block city along the start street
  {
    for (let i = 0; i < 12; i++) {
      const s = 0.85 + i * 0.16 + R.range(-0.03, 0.03), sd = i % 2 ? 1 : -1, d = sd * R.range(0.4, 0.5), p = at(s, d), yaw = yawAt(s) + R.range(-0.15, 0.15);
      if (Math.abs(s - mk.gate) < 0.22) continue;
      const hgt = R.int(1, 4), wide = R.chance(0.4);
      for (let k = 0; k < hgt; k++) { cube(p.x, 0.02 + k * 0.04, p.z, TAG.CITY, yaw); if (wide) cube(p.x + Math.cos(yaw) * 0.041, 0.02 + k * 0.04, p.z - Math.sin(yaw) * 0.041, TAG.CITY, yaw); }
      debris.spawn(tRoof, p.x + (wide ? Math.cos(yaw) * 0.0205 : 0), hgt * 0.04 + 0.02, p.z - (wide ? Math.sin(yaw) * 0.0205 : 0), qY(yaw), col(), TAG.CITY, wide ? null : [0.5, 1, 1]);
    }
  }
  // crayons spilled across the lane after the chair
  {
    const s0 = mk.crayons + 0.1;
    for (let i = 0; i < 12; i++) { const p = at(s0 + R.range(0, 0.45), R.range(-0.17, 0.17)); debris.spawn(tCrayon, p.x, 0.0052, p.z, qY(R() * TAU), col(), TAG.CRAYON); }
  }
  // lost slipper and sock under the bed (right in the racing lanes)
  {
    const p1 = at(mk.slipper, 0.115), p2 = at(mk.sock, -0.11);
    debris.spawn(tLost, p1.x, 0.035, p1.z, qY(0.5), new THREE.Color(1, 1, 1), TAG.LOST, [0.19, 0.07, 0.085]);
    debris.spawn(tLost, p2.x, 0.016, p2.z, qY(-0.7), new THREE.Color(0.45, 0.62, 1.0), TAG.LOST, [0.17, 0.032, 0.07]);
    out.slipper = p1; out.sock = p2;
  }
  // wall of party cups at the bed exit
  {
    const s = mk.cups, c = at(s), lat = new V3(); track.frameAt(s, null, null, lat);
    const flip = new THREE.Quaternion();
    for (let r = 0; r < 5; r++) for (let k = 0; k < 5 - r; k++) { const d = (k - (4 - r) / 2) * 0.069; debris.spawn(tCup, c.x + lat.x * d, 0.0375 + r * 0.0752, c.z + lat.z * d, flip, PAL[(r * 2 + k) % 3 === 0 ? 0 : (r * 2 + k) % 3 === 1 ? 2 : 1], TAG.CUPS); }
    out.cups = c;
  }
  // the castle the cars land on, and the pile of balls behind it
  {
    const land = at(mk.landing), cx = land.x - 0.27, cz = land.z;
    const sizes = [[5, 3], [4, 3], [3, 2], [2, 2], [1, 1], [1, 1]];
    sizes.forEach(([nx, nz], l) => { for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) cube(cx + (i - (nx - 1) / 2) * 0.0415, 0.02 + l * 0.04, cz + (j - (nz - 1) / 2) * 0.0415, TAG.CASTLE); });
    debris.spawn(tRoof, cx, 0.26, cz, qY(0), PAL[0], TAG.CASTLE);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const tx = cx + sx * 0.135, tz = cz + sz * 0.105;
      for (let k = 0; k < 2; k++) debris.spawn(tCol, tx, 0.04 + k * 0.08, tz, null, col(), TAG.CASTLE);
      debris.spawn(tRoof, tx, 0.18, tz, qY(sz > 0 ? 0 : Math.PI / 2), PAL[2], TAG.CASTLE, [0.55, 1, 1]);
    }
    for (const sz of [-1, 1]) debris.spawn(tPlank, cx, 0.17, cz + sz * 0.105, qY(0), col(), TAG.CASTLE);
    for (let i = 0; i < 95; i++) {
      const layer = i < 60 ? 0 : i < 86 ? 1 : 2, bx = land.x + R.range(-0.14, 0.2) * (1 - layer * 0.25), bz = land.z + R.range(-0.2, 0.2) * (1 - layer * 0.25);
      debris.spawn(tBall, bx, 0.032 + layer * 0.052, bz, null, col(), TAG.BALLS);
    }
    out.castle = new V3(cx, 0.12, cz); out.ballPile = land;
  }
  debris.finalize();

  // ----- dominoes along the outside of the first corner -----
  {
    const n = 38, s0 = mk.gate + 0.42, ds = 0.043, h = 0.05, th = 0.0085;
    const geo = new RoundedBoxGeometry(0.026, h, th, 2, 0.002); geo.translate(0, h / 2, -th / 2);
    const im = new THREE.InstancedMesh(geo, new THREE.MeshPhysicalMaterial({ roughness: 0.25, clearcoat: 0.8 }), n);
    im.castShadow = true; im.receiveShadow = true; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const base = [], yaw = [], c = new THREE.Color();
    for (let i = 0; i < n; i++) { const s = s0 + i * ds, p = at(s, 0.33 + Math.sin(i * 0.5) * 0.012); track.frameAt(s, T); base.push(p); yaw.push(Math.atan2(T.x, T.z)); im.setColorAt(i, c.setHSL(i / n * 0.85, 0.85, 0.55)); }
    root.add(im);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), qx = new THREE.Quaternion(), s1 = new V3(1, 1, 1), X = new V3(1, 0, 0), Y = new V3(0, 1, 0), pv = new V3();
    const dom = { n, t0: -1, fallen: 0, im };
    const pose = (i, ang) => { q.setFromAxisAngle(Y, yaw[i]); qx.setFromAxisAngle(X, ang); q.multiply(qx); pv.set(Math.sin(yaw[i]) * th / 2, 0, Math.cos(yaw[i]) * th / 2).add(base[i]); im.setMatrixAt(i, m4.compose(pv, q, s1)); };
    dom.reset = () => { dom.t0 = -1; dom.fallen = 0; for (let i = 0; i < n; i++) pose(i, 0); im.instanceMatrix.needsUpdate = true; };
    dom.trigger = (t) => { if (dom.t0 < 0) dom.t0 = t; };
    /** returns how many dominoes started falling since last call (for ticks) */
    dom.update = (t) => {
      if (dom.t0 < 0) return 0;
      let started = 0;
      for (let i = 0; i < n; i++) {
        const u = (t - dom.t0 - i * 0.042) / 0.16;
        if (u <= 0) break;
        const final = i === n - 1 ? Math.PI / 2 : 1.12;
        pose(i, final * Math.min(1, u * u));
        if (i >= dom.fallen) { dom.fallen = i + 1; started++; }
      }
      im.instanceMatrix.needsUpdate = true;
      return started;
    };
    dom.pos = (i) => base[clamp(i, 0, n - 1)];
    dom.reset(); out.dominoes = dom;
  }

  B.build(root, { cast: true }); NB.build(root, { cast: false });

  out.update = (dt, t) => {
    for (const b of out.boosters) { for (const w of b.wheels) w.rotation.y += dt * (30 + b.flash * 60) * (w.position.z > 0 ? 1 : -1); b.flash = Math.max(0, b.flash - dt * 2); b.led.color.setRGB(0.3 + b.flash * 3, 1.6 + b.flash * 3, 2.4 + b.flash * 3); }
    for (const c of out.crowd) { c.amp = Math.max(0, c.amp - dt * 0.5); c.g.position.y = c.base + Math.abs(Math.sin(t * 9 + c.ph)) * 0.045 * c.amp; c.g.rotation.z = Math.sin(t * 7 + c.ph) * 0.12 * c.amp; }
  };
  /** make the spectators near track position s jump with joy */
  out.cheer = (s, range = 1.2, amp = 1) => { for (const c of out.crowd) if (Math.abs(c.s - s) < range) c.amp = Math.max(c.amp, amp); };
  return out;
}

function flagGeo() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.035, 0, 0, -0.035, 0, 0.09, 0, 0, 0, -0.035, 0, 0, 0.035, 0, 0.09, 0, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0.5, 0, 0, 0, 1, 1, 0.5], 2));
  g.computeVertexNormals();
  return g;
}
