// The course through the room: one continuous centre line with exact geometry (straights, arcs, a vertical
// loop, a ramp and a ballistic jump), resampled every centimetre with a full frame (tangent / up / right).
import * as THREE from 'three';
import { clamp, lerp, smooth } from './util.js';

/** Room layout shared by the room builder, the props and the camera. Metres; +x = window wall, +z = door wall. */
export const L = {
  room: { x0: -2.6, x1: 2.6, z0: -3.4, z1: 3.4, h: 2.7 },
  win: { z0: -1.5, z1: 0.3, y0: 0.85, y1: 2.25 },
  sunDir: new THREE.Vector3(-0.78, -0.42, 0.33).normalize(),
  bed: { x0: -2.55, x1: -0.45, z0: -3.35, z1: -2.25, clear: 0.27, top: 0.6 },
  shelf: { x0: -0.22, x1: 0.78, z0: -3.38, z1: -3.04, h: 1.62 },
  desk: { x0: 1.02, x1: 2.5, z0: -3.38, z1: -2.74, top: 0.72 },
  chair: { x: 0.91, z: -2.1, half: 0.2, seat: 0.43 },
  teepee: { x: -2.0, z: 2.72, r: 0.56, h: 1.5 },
  chest: { x: 2.1, z: 2.95 },
  beanbag: { x: 1.2, z: 1.75 },
  rugRoad: { x0: -1.62, x1: 1.5, z0: 0.72, z1: 3.06 },
  rugFluffy: { x: -2.02, z: -1.32, r: 0.6 },
  train: { x: -0.2, z: -0.22, r: 0.42 },
  lamp: { x: 0.1, z: 0.2, y: 2.25 },
};

export const F = { AIR: 1, LOOP: 2, DARK: 4, STUNT: 8, FLUFFY: 16, RUG: 32, RAMP: 64, BANK: 128 };
const DS = 0.01;

class PathBuilder {
  constructor(x, z, headingDeg) {
    this.x = x; this.y = 0; this.z = z; this.th = headingDeg * Math.PI / 180;
    this.pts = []; this.marks = {}; this.flags = 0; this.hw = 0.2; this.len = 0;
    this.push(0, 1, 0);
  }
  push(ux, uy, uz, exact = false) {
    const n = this.pts.length;
    if (n) { const p = this.pts[n - 1]; this.len += Math.hypot(this.x - p.x, this.y - p.y, this.z - p.z); }
    this.pts.push({ x: this.x, y: this.y, z: this.z, ux, uy, uz, f: this.flags, hw: this.hw, s: this.len, exact });
  }
  mark(name) { this.marks[name] = this.len; return this; }
  flag(f, on = true) { this.flags = on ? (this.flags | f) : (this.flags & ~f); return this; }
  width(hw) { this.hw = hw; return this; }
  line(len) {
    const n = Math.max(1, Math.round(len / 0.015)), dx = Math.cos(this.th), dz = Math.sin(this.th);
    for (let i = 0; i < n; i++) { this.x += dx * len / n; this.z += dz * len / n; this.push(0, 1, 0); }
    return this;
  }
  /** turnDeg > 0 = left. bank (rad) leans the surface into the corner. */
  arc(R, turnDeg, bank = 0) {
    const sgn = Math.sign(turnDeg), ang = Math.abs(turnDeg) * Math.PI / 180;
    const n = Math.max(2, Math.round(R * ang / 0.015));
    const side = (th) => (sgn > 0 ? [Math.sin(th), -Math.cos(th)] : [-Math.sin(th), Math.cos(th)]); // unit vector towards the centre
    const s0 = side(this.th), cx = this.x + s0[0] * R, cz = this.z + s0[1] * R, th0 = this.th;
    for (let i = 1; i <= n; i++) {
      const th = th0 - sgn * ang * i / n, sd = side(th);
      this.x = cx - sd[0] * R; this.z = cz - sd[1] * R; this.th = th;
      const b = bank * Math.sin(Math.PI * i / n);
      this.push(sd[0] * Math.sin(b), Math.cos(b), sd[1] * Math.sin(b));
    }
    return this;
  }
  /** Vertical loop of radius R; the exit is shifted sideways (left > 0) so the track does not hit itself. */
  loop(R, shiftLeft) {
    const dx = Math.cos(this.th), dz = Math.sin(this.th), lx = Math.sin(this.th), lz = -Math.cos(this.th);
    const x0 = this.x, z0 = this.z, y0 = this.y, n = Math.round(2 * Math.PI * R / 0.012);
    for (let i = 1; i <= n; i++) {
      const ph = (i / n) * Math.PI * 2, fw = R * Math.sin(ph), up = R * (1 - Math.cos(ph)), lat = shiftLeft * smooth(i / n);
      this.x = x0 + dx * fw + lx * lat; this.z = z0 + dz * fw + lz * lat; this.y = y0 + up;
      this.push(-Math.sin(ph) * dx, Math.cos(ph), -Math.sin(ph) * dz, true);
    }
    this.y = y0;
    return this;
  }
  /** Curved ramp: rises by h over horizontal length len; a = share of linear profile (launch angle control). */
  ramp(len, h, a = 0.35) {
    const dx = Math.cos(this.th), dz = Math.sin(this.th), n = Math.round(len / 0.012), y0 = this.y, x0 = this.x, z0 = this.z;
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      this.x = x0 + dx * len * t; this.z = z0 + dz * len * t; this.y = y0 + h * (a * t + (1 - a) * t * t);
      const slope = h * (a + 2 * (1 - a) * t) / len, il = 1 / Math.hypot(1, slope);
      this.push(-slope * il * dx, il, -slope * il * dz, true);
    }
    this.launchSlope = h * (2 - a) / len;
    return this;
  }
  /** Ballistic flight from the current point with the ramp's launch slope, landing at height endY after `range`. */
  jump(range, endY = 0) {
    const dx = Math.cos(this.th), dz = Math.sin(this.th), n = Math.round(range / 0.012), y0 = this.y, x0 = this.x, z0 = this.z;
    const m = this.launchSlope, c = (y0 - endY + m * range) / (range * range);
    for (let i = 1; i <= n; i++) {
      const u = range * i / n;
      this.x = x0 + dx * u; this.z = z0 + dz * u; this.y = y0 + m * u - c * u * u;
      this.push(0, 1, 0, true);
    }
    this.y = endY; this.apex = y0 + m * m / (4 * c);
    return this;
  }
}

export class Track {
  constructor() {
    const P = new PathBuilder(-1.25, 2.6, 0);
    // 1 — start street on the play rug, through the brick gate
    P.flag(F.RUG).mark('start').line(1.75).mark('gate').line(0.8).mark('dominoStart');
    // 2 — sweeping left around the bean bag, dominoes on the outside
    P.arc(0.6, 90).flag(F.RUG, false).mark('dominoEnd');
    // 3 — stunt track along the window wall: booster, loop-the-loop
    P.width(0.15).flag(F.STUNT).line(0.5).mark('booster1').line(1.9).mark('loopIn').flag(F.LOOP).loop(0.22, 0.17).flag(F.LOOP, false).mark('loopOut');
    P.line(1.2).flag(F.STUNT, false).width(0.2).mark('stuntEnd');
    // 4 — hairpin under the desk chair, crayons on the floor
    P.arc(0.5, 90).mark('chair').line(0.6).mark('crayons').arc(0.6, -65).arc(0.6, 65);
    // 5 — under the bed, in the dark
    P.mark('bedIn').flag(F.DARK).width(0.21).line(0.45).mark('slipper').line(0.45).mark('sock').line(0.3).arc(0.42, 90).flag(F.DARK, false).mark('bedOut');
    // 6 — cup wall, then the fluffy rug
    P.width(0.2).line(0.32).mark('cups').line(0.28).flag(F.FLUFFY).mark('fluffIn').line(0.95).flag(F.FLUFFY, false).mark('fluffOut').line(0.2);
    // 7 — banked turn, booster, mega ramp, the big jump over the toy train
    P.flag(F.STUNT).width(0.16).mark('bankIn').flag(F.BANK).arc(0.4, 90, 0.42).flag(F.BANK, false).mark('booster2');
    P.flag(F.RAMP).ramp(0.7, 0.3, 0.35).flag(F.RAMP, false).flag(F.STUNT, false).mark('takeoff');
    P.width(0.22).flag(F.AIR).jump(1.6, 0).flag(F.AIR, false).mark('landing');
    // 8 — through the wreckage of the castle and rolling balls
    P.line(0.15).arc(0.45, -90).mark('balls').line(0.35).arc(0.45, -90).flag(F.RUG).mark('finalStraight');
    // 9 — sprint to the line
    P.line(1.77).mark('finish').line(0.95).mark('end');
    this.apex = P.apex;
    this._bake(P);
  }

  _bake(P) {
    const src = P.pts, total = P.len, N = Math.floor(total / DS) + 1;
    this.n = N; this.len = (N - 1) * DS; this.marks = P.marks; this.finishS = P.marks.finish;
    const pos = new Float32Array(N * 3), upH = new Float32Array(N * 3);
    this.flags = new Uint8Array(N); this.hw = new Float32Array(N);
    const exact = new Uint8Array(N);
    let j = 0;
    for (let i = 0; i < N; i++) {
      const s = i * DS;
      while (j < src.length - 2 && src[j + 1].s < s) j++;
      const a = src[j], b = src[j + 1], t = clamp((s - a.s) / Math.max(1e-6, b.s - a.s), 0, 1);
      pos[i * 3] = lerp(a.x, b.x, t); pos[i * 3 + 1] = lerp(a.y, b.y, t); pos[i * 3 + 2] = lerp(a.z, b.z, t);
      upH[i * 3] = lerp(a.ux, b.ux, t); upH[i * 3 + 1] = lerp(a.uy, b.uy, t); upH[i * 3 + 2] = lerp(a.uz, b.uz, t);
      this.flags[i] = b.f; this.hw[i] = b.hw; exact[i] = b.exact ? 1 : 0;
    }
    // stunt track pieces sit a few millimetres above the floor
    for (let i = 0; i < N; i++) if ((this.flags[i] & F.STUNT) && !exact[i]) pos[i * 3 + 1] += 0.006;
    // soften curvature steps where straights meet arcs (keep exact pieces exact)
    for (let pass = 0; pass < 6; pass++) {
      const cp = pos.slice();
      for (let i = 3; i < N - 3; i++) {
        if (exact[i]) continue;
        for (let k = 0; k < 3; k++) pos[i * 3 + k] = cp[i * 3 + k] * 0.5 + (cp[(i - 2) * 3 + k] + cp[(i + 2) * 3 + k]) * 0.25;
      }
    }
    // smooth the up hints too (banking / loop entries)
    for (let pass = 0; pass < 8; pass++) {
      const cp = upH.slice();
      for (let i = 2; i < N - 2; i++) for (let k = 0; k < 3; k++) upH[i * 3 + k] = cp[i * 3 + k] * 0.5 + (cp[(i - 2) * 3 + k] + cp[(i + 2) * 3 + k]) * 0.25;
    }
    this.pos = pos; this.tan = new Float32Array(N * 3); this.up = new Float32Array(N * 3); this.right = new Float32Array(N * 3);
    this.kappa = new Float32Array(N);
    const T = new THREE.Vector3(), U = new THREE.Vector3(), Rv = new THREE.Vector3();
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
      T.set(pos[b * 3] - pos[a * 3], pos[b * 3 + 1] - pos[a * 3 + 1], pos[b * 3 + 2] - pos[a * 3 + 2]).normalize();
      U.set(upH[i * 3], upH[i * 3 + 1], upH[i * 3 + 2]);
      Rv.crossVectors(T, U).normalize(); U.crossVectors(Rv, T).normalize();
      this.tan.set([T.x, T.y, T.z], i * 3); this.up.set([U.x, U.y, U.z], i * 3); this.right.set([Rv.x, Rv.y, Rv.z], i * 3);
    }
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - 3), b = Math.min(N - 1, i + 3), ds = (b - a) * DS;
      const dx = (this.tan[b * 3] - this.tan[a * 3]) / ds, dy = (this.tan[b * 3 + 1] - this.tan[a * 3 + 1]) / ds, dz = (this.tan[b * 3 + 2] - this.tan[a * 3 + 2]) / ds;
      this.kappa[i] = -(dx * this.right[i * 3] + dy * this.right[i * 3 + 1] + dz * this.right[i * 3 + 2]); // > 0 = left turn
    }
    for (let pass = 0; pass < 2; pass++) { const c = this.kappa.slice(); for (let i = 1; i < N - 1; i++) this.kappa[i] = (c[i - 1] + c[i] * 2 + c[i + 1]) / 4; }
  }

  idx(s) { return clamp(s / DS, 0, this.n - 1.001); }
  flagAt(s) { return this.flags[Math.round(this.idx(s))]; }
  hwAt(s) { return this.hw[Math.round(this.idx(s))]; }
  kappaAt(s) { const f = this.idx(s), i = f | 0, t = f - i; return lerp(this.kappa[i], this.kappa[i + 1], t); }
  slopeAt(s) { return this.tan[Math.round(this.idx(s)) * 3 + 1]; }

  /** World position of a point at arc length s, lateral offset d (+ = right) and height h above the surface. */
  pointAt(s, d = 0, h = 0, out = new THREE.Vector3()) {
    const f = this.idx(s), i = f | 0, t = f - i, a = i * 3, b = a + 3, P = this.pos, R = this.right, U = this.up;
    return out.set(
      lerp(P[a], P[b], t) + lerp(R[a], R[b], t) * d + lerp(U[a], U[b], t) * h,
      lerp(P[a + 1], P[b + 1], t) + lerp(R[a + 1], R[b + 1], t) * d + lerp(U[a + 1], U[b + 1], t) * h,
      lerp(P[a + 2], P[b + 2], t) + lerp(R[a + 2], R[b + 2], t) * d + lerp(U[a + 2], U[b + 2], t) * h,
    );
  }
  /** Fills tangent / up / right vectors at s. */
  frameAt(s, T, U, Rv) {
    const f = this.idx(s), i = f | 0, t = f - i, a = i * 3, b = a + 3;
    if (T) T.set(lerp(this.tan[a], this.tan[b], t), lerp(this.tan[a + 1], this.tan[b + 1], t), lerp(this.tan[a + 2], this.tan[b + 2], t)).normalize();
    if (U) U.set(lerp(this.up[a], this.up[b], t), lerp(this.up[a + 1], this.up[b + 1], t), lerp(this.up[a + 2], this.up[b + 2], t)).normalize();
    if (Rv) Rv.set(lerp(this.right[a], this.right[b], t), lerp(this.right[a + 1], this.right[b + 1], t), lerp(this.right[a + 2], this.right[b + 2], t)).normalize();
  }
}

export const DSTEP = DS;
