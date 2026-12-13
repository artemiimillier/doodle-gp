// The film director: a shot list tied to track positions (chase, low statics, side dollies, crane, orbit),
// hard cuts, focus pulling, handheld shake, and the slow-motion beats.
import * as THREE from 'three';
import { L } from './track.js';
import { clamp, damp, lerp, smooth, noise1, ease } from './util.js';

const V3 = THREE.Vector3;

export class Director {
  constructor(camera, track, look) {
    this.cam = camera; this.track = track; this.look = look;
    this.pos = new V3(0, 1, 3); this.tgt = new V3(); this.fov = 50; this.up = new V3(0, 1, 0);
    this.shot = null; this.shotIdx = -1; this.shotT = 0; this.trauma = 0; this.time = 0; this.cut = true; this.timeScale = 1; this.onCut = null;
    this.focus = 1; this.aperture = 2.4; this.orbitA = 0;
    this._a = new V3(); this._b = new V3(); this._c = new V3(); this._T = new V3(); this._U = new V3(); this._R = new V3();
    this._buildShots();
  }

  _buildShots() {
    const m = this.track.marks, at = (s, d = 0, h = 0) => this.track.pointAt(s, d, h, new V3());
    const loopC = at(m.loopIn).add(new V3(-0.085, 0.22, 0));
    this.shots = [
      { from: -1, type: 'chase', dist: 0.34, h: 0.11, fov: 64, side: 0.03, ap: 2.2 },
      { from: m.gate - 0.85, type: 'static', pos: at(m.gate + 0.5, -0.1, 0.05), fov: 44, ap: 3.2, slow: [m.gate - 0.07, m.gate + 0.2, 0.28] },
      { from: m.gate + 0.42, type: 'side', d: -0.62, h: 0.085, fov: 40, lead: 0.12, ap: 3.4 },
      { from: m.dominoEnd + 0.15, type: 'chase', dist: 0.3, h: 0.085, fov: 72, side: -0.02, ap: 2.0 },
      { from: m.loopIn - 0.75, type: 'static', pos: new V3(loopC.x - 0.82, 0.16, loopC.z + 0.42), fov: 50, ap: 2.6, slow: [m.loopIn + 0.55, m.loopIn + 0.95, 0.45] },
      { from: m.loopOut + 0.3, type: 'static', pos: at(m.stuntEnd - 0.05, 0.36, 0.04), fov: 60, ap: 2.4, whoosh: true },
      { from: m.stuntEnd + 0.1, type: 'static', pos: new V3(0.42, 0.085, -1.52), fov: 52, ap: 2.6 },
      { from: m.crayons + 0.35, type: 'chase', dist: 0.3, h: 0.08, fov: 68, side: 0.05, ap: 2.2 },
      { from: m.bedIn - 0.12, type: 'chase', dist: 0.25, h: 0.07, fov: 74, side: 0, ap: 2.0, maxY: 0.2 },
      { from: m.sock - 0.1, type: 'static', pos: new V3(-1.02, 0.07, -1.62), fov: 46, ap: 3.0 },
      { from: m.bedOut - 0.12, type: 'static', pos: at(m.cups + 0.5, 0.13, 0.085), fov: 48, ap: 3.0, slow: [m.cups - 0.06, m.cups + 0.2, 0.3] },
      { from: m.cups + 0.36, type: 'side', d: 0.52, h: 0.06, fov: 36, lead: 0.1, ap: 3.8 },
      { from: m.fluffOut - 0.05, type: 'chase', dist: 0.36, h: 0.12, fov: 70, side: 0.06, ap: 2.0 },
      { from: m.takeoff - 0.3, type: 'orbit', r: 0.62, h: 0.2, fov: 52, ap: 2.4, a0: 2.2, speed: 0.9, slow: [m.takeoff + 0.25, m.landing - 0.5, 0.2] },
      { from: m.landing - 0.5, type: 'static', pos: at(m.landing + 0.72, 0.3, 0.06), fov: 50, ap: 2.6, slow: [m.landing - 0.36, m.landing + 0.06, 0.26] },
      { from: m.landing + 0.42, type: 'lead', dist: 0.46, h: 0.09, fov: 52, ap: 2.8 },
      { from: m.finalStraight - 0.25, type: 'side', d: 0.6, h: 0.07, fov: 34, lead: 0.16, ap: 3.8 },
      { from: m.finish - 0.8, type: 'static', pos: at(m.finish + 0.62, -0.3, 0.05), fov: 44, ap: 3.2, slow: [m.finish - 0.2, m.finish + 0.03, 0.18] },
    ];
  }

  reset() { this.shotIdx = -1; this.shot = null; this.cut = true; this.trauma = 0; this.timeScale = 1; }
  shake(k) { this.trauma = Math.min(1, this.trauma + k); }
  snap(pos, tgt, fov) { this.pos.copy(pos); this.tgt.copy(tgt); this.fov = fov; this.cut = true; }

  /** hero / other: { pos:V3, s, d, v, boost:bool }.  leaderS drives the shot list. */
  race(dt, hero, other, leaderS) {
    let idx = 0;
    for (let i = 0; i < this.shots.length; i++) if (leaderS >= this.shots[i].from) idx = i;
    if (idx !== this.shotIdx) { this.shotIdx = idx; this.shot = this.shots[idx]; this.shotT = 0; this.cut = true; this.orbitA = this.shot.a0 || 0; if (this.onCut) this.onCut(this.shot); }
    const sh = this.shot; this.shotT += dt;
    const tr = this.track, T = this._T, U = this._U, R = this._R, P = this._a, G = this._b;
    const gap = hero.pos.distanceTo(other.pos), both = gap < 0.75 ? 0.4 : gap < 1.3 ? 0.2 : 0;
    const mid = this._c.copy(hero.pos).lerp(other.pos, both); mid.y += 0.03;
    tr.frameAt(hero.s, T, U, R);
    let fov = sh.fov, lam = 7;
    if (sh.type === 'chase') {
      P.copy(hero.pos).addScaledVector(T, -sh.dist).addScaledVector(U, sh.h).addScaledVector(R, sh.side - hero.d * 0.5);
      G.copy(mid).addScaledVector(T, 0.22).addScaledVector(U, 0.02);
      fov += hero.boost ? 9 : 0; lam = 8;
    } else if (sh.type === 'lead') {
      P.copy(mid).addScaledVector(T, sh.dist).addScaledVector(U, sh.h).addScaledVector(R, 0.12); G.copy(mid); lam = 7;
    } else if (sh.type === 'side') {
      const sm = lerp(hero.s, other.s, both) + sh.lead; tr.pointAt(sm, sh.d, sh.h, P); G.copy(mid); lam = 9;
    } else if (sh.type === 'top') {
      P.copy(mid).add(new V3(0.12, sh.h, 0.1)); G.copy(mid); lam = 5;
    } else if (sh.type === 'orbit') {
      this.orbitA += dt * sh.speed; P.set(mid.x + Math.cos(this.orbitA) * sh.r, Math.max(0.06, mid.y + sh.h - 0.1), mid.z + Math.sin(this.orbitA) * sh.r); G.copy(mid); lam = 9;
    } else { // static tripod: pan + gentle zoom to keep the cars framed
      P.copy(sh.pos); G.copy(mid);
      const d = P.distanceTo(mid); fov = clamp(sh.fov * (0.75 + 0.5 * clamp(0.9 / Math.max(0.25, d), 0, 1.2)), 22, 72);
      lam = 11;
    }
    if (sh.maxY) P.y = Math.min(P.y, sh.maxY);
    this._apply(dt, P, G, fov, lam, sh.type === 'static');
    this.focus = damp(this.focus, this.cam.position.distanceTo(hero.pos), this.cut ? 1e3 : 9, dt); this.aperture = sh.ap;
    // slow motion window
    let ts = 1;
    if (sh.slow && leaderS > sh.slow[0] && leaderS < sh.slow[1]) ts = sh.slow[2];
    this.timeScale = damp(this.timeScale, ts, ts < this.timeScale ? 14 : 5, dt);
    this.cut = false;
  }

  /** generic: move towards pos/target (used by garage, intro, podium) */
  free(dt, pos, tgt, fov, lam = 4, focusPoint = null, ap = 3) {
    this._apply(dt, pos, tgt, fov, lam, false);
    this.focus = damp(this.focus, this.cam.position.distanceTo(focusPoint || tgt), this.cut ? 1e3 : 6, dt); this.aperture = ap;
    this.timeScale = damp(this.timeScale, 1, 5, dt); this.cut = false;
  }

  _apply(dt, P, G, fov, lam, fixedPos) {
    const room = L.room;
    P.x = clamp(P.x, room.x0 + 0.06, room.x1 - 0.06); P.z = clamp(P.z, room.z0 + 0.06, room.z1 - 0.06); P.y = clamp(P.y, 0.028, room.h - 0.1);
    if (this.cut) { this.pos.copy(P); this.tgt.copy(G); this.fov = fov; }
    else {
      if (fixedPos) this.pos.copy(P); else { this.pos.x = damp(this.pos.x, P.x, lam, dt); this.pos.y = damp(this.pos.y, P.y, lam, dt); this.pos.z = damp(this.pos.z, P.z, lam, dt); }
      this.tgt.x = damp(this.tgt.x, G.x, lam * 1.5, dt); this.tgt.y = damp(this.tgt.y, G.y, lam * 1.5, dt); this.tgt.z = damp(this.tgt.z, G.z, lam * 1.5, dt);
      this.fov = damp(this.fov, fov, 4, dt);
    }
    this.time += dt; this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const cam = this.cam, k = this.trauma * this.trauma, t = this.time;
    cam.position.copy(this.pos);
    cam.position.x += noise1(t * 0.7) * 0.004 + noise1(t * 31) * 0.012 * k; cam.position.y += noise1(t * 0.6 + 9) * 0.003 + noise1(t * 29 + 5) * 0.012 * k; cam.position.z += noise1(t * 0.8 + 3) * 0.004;
    cam.up.set(0, 1, 0); cam.lookAt(this.tgt);
    cam.rotateZ(noise1(t * 0.5 + 20) * 0.006 + noise1(t * 27 + 40) * 0.05 * k); cam.rotateX(noise1(t * 26 + 60) * 0.03 * k); cam.rotateY(noise1(t * 25 + 80) * 0.03 * k);
    if (Math.abs(cam.fov - this.fov) > 0.01) { cam.fov = this.fov; cam.updateProjectionMatrix(); }
    this.look.focus = this.focus; this.look.aperture = this.aperture;
  }
}
