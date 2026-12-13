// Lightweight rigid-body debris: boxes and spheres that sleep in tidy stacks until something hits them,
// then tumble with proper contact impulses on the floor and shove each other apart. Rendered with instancing.
import * as THREE from 'three';
import { L } from './track.js';

const G = 9.81;
const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), _m = new THREE.Matrix4(), _s = new THREE.Vector3(1, 1, 1), _p = new THREE.Vector3();
const CORN = [[-1, -1, -1], [1, -1, -1], [-1, 1, -1], [1, 1, -1], [-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1]];

export class Debris {
  constructor(scene, cap = 900) {
    this.scene = scene; this.cap = cap; this.n = 0;
    this.pos = new Float32Array(cap * 3); this.vel = new Float32Array(cap * 3); this.quat = new Float32Array(cap * 4); this.ang = new Float32Array(cap * 3);
    this.half = new Float32Array(cap * 3); this.rad = new Float32Array(cap); this.sphere = new Uint8Array(cap);
    this.awake = new Uint8Array(cap); this.rest = new Float32Array(cap); this.invM = new Float32Array(cap); this.bounce = new Float32Array(cap);
    this.type = new Uint16Array(cap); this.inst = new Uint16Array(cap); this.tag = new Uint8Array(cap);
    this.home = new Float32Array(cap * 7); this.scl = new Float32Array(cap * 3).fill(1);
    this.types = []; this.onImpact = null; this.grid = new Map(); this.anyAwake = false; this.impactBudget = 0;
  }

  /** shape: { half:[x,y,z] } or { radius }, mass (kg), bounce. */
  addType(name, geometry, material, capacity, shape) {
    const mesh = new THREE.InstancedMesh(geometry, material, capacity);
    mesh.count = 0; mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.name = 'debris:' + name;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.scene.add(mesh);
    this.types.push({ name, mesh, shape, dirty: false, sound: shape.sound || 'wood' });
    return this.types.length - 1;
  }

  spawn(typeIdx, x, y, z, q = null, color = null, tag = 0, scale = null) {
    if (this.n >= this.cap) return -1;
    const T = this.types[typeIdx]; if (T.mesh.count >= T.mesh.instanceMatrix.count) return -1;
    const i = this.n++, sh = T.shape;
    this.pos.set([x, y, z], i * 3); this.quat.set(q ? [q.x, q.y, q.z, q.w] : [0, 0, 0, 1], i * 4);
    const sc = scale || [1, 1, 1];
    this.scl.set(sc, i * 3);
    if (sh.radius) { this.sphere[i] = 1; this.rad[i] = sh.radius * sc[0]; this.half.set([this.rad[i], this.rad[i], this.rad[i]], i * 3); }
    else { this.half.set([sh.half[0] * sc[0], sh.half[1] * sc[1], sh.half[2] * sc[2]], i * 3); this.rad[i] = (this.half[i * 3] + this.half[i * 3 + 1] + this.half[i * 3 + 2]) / 3 * 1.02; }
    this.invM[i] = 1 / (sh.mass || 0.03); this.bounce[i] = sh.bounce ?? 0.3;
    this.type[i] = typeIdx; this.inst[i] = T.mesh.count++; this.tag[i] = tag; this.awake[i] = 0;
    this.home.set([x, y, z, this.quat[i * 4], this.quat[i * 4 + 1], this.quat[i * 4 + 2], this.quat[i * 4 + 3]], i * 7);
    if (color) T.mesh.setColorAt(this.inst[i], color);
    this._write(i);
    return i;
  }

  _write(i) {
    const T = this.types[this.type[i]];
    _q.set(this.quat[i * 4], this.quat[i * 4 + 1], this.quat[i * 4 + 2], this.quat[i * 4 + 3]);
    _p.set(this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]); _s.set(this.scl[i * 3], this.scl[i * 3 + 1], this.scl[i * 3 + 2]);
    T.mesh.setMatrixAt(this.inst[i], _m.compose(_p, _q, _s)); T.dirty = true;
  }

  finalize() { for (const T of this.types) { T.mesh.instanceMatrix.needsUpdate = true; if (T.mesh.instanceColor) T.mesh.instanceColor.needsUpdate = true; T.mesh.computeBoundingSphere(); } }

  /** Put everything back into its original tidy state (rematch). */
  reset() {
    for (let i = 0; i < this.n; i++) {
      this.pos.set(this.home.subarray(i * 7, i * 7 + 3), i * 3); this.quat.set(this.home.subarray(i * 7 + 3, i * 7 + 7), i * 4);
      this.vel.fill(0, i * 3, i * 3 + 3); this.ang.fill(0, i * 3, i * 3 + 3); this.awake[i] = 0; this.rest[i] = 0; this._write(i);
    }
    this.finalize();
  }

  wake(i, vx = 0, vy = 0, vz = 0, spin = 0) {
    this.awake[i] = 1; this.rest[i] = 0; this.anyAwake = true;
    this.vel[i * 3] += vx; this.vel[i * 3 + 1] += vy; this.vel[i * 3 + 2] += vz;
    if (spin) { this.ang[i * 3] += (Math.random() - 0.5) * spin; this.ang[i * 3 + 1] += (Math.random() - 0.5) * spin; this.ang[i * 3 + 2] += (Math.random() - 0.5) * spin; }
  }

  /** Blast: everything within radius flies outward (plus dir bias), stacks above lose support and wake too. */
  explode(cx, cy, cz, radius, power, dx = 0, dy = 0, dz = 0, tagMask = 255) {
    let hits = 0;
    for (let i = 0; i < this.n; i++) {
      if (!(this.tag[i] & tagMask) && tagMask !== 255) continue;
      const x = this.pos[i * 3] - cx, y = this.pos[i * 3 + 1] - cy, z = this.pos[i * 3 + 2] - cz, d = Math.hypot(x, y, z);
      if (d > radius) continue;
      const f = power * (1 - d / radius) * (0.6 + Math.random() * 0.8), il = 1 / Math.max(d, 0.02);
      this.wake(i, x * il * f * 0.7 + dx * f, Math.abs(y * il) * f * 0.5 + f * 0.55 + dy * f, z * il * f * 0.7 + dz * f, 22 * Math.min(1.5, power));
      hits++;
    }
    return hits;
  }

  /** Wake a structure by tag without an impulse (it lost its support). */
  release(tagMask, jitter = 0.15) { for (let i = 0; i < this.n; i++) if (this.tag[i] & tagMask) this.wake(i, (Math.random() - 0.5) * jitter, 0, (Math.random() - 0.5) * jitter, 3); }

  /** A moving car ploughs through debris. Returns number of pieces touched. */
  pushBy(cx, cy, cz, radius, vx, vy, vz) {
    let n = 0; const sp = Math.hypot(vx, vy, vz);
    for (let i = 0; i < this.n; i++) {
      const x = this.pos[i * 3] - cx, z = this.pos[i * 3 + 2] - cz;
      if (Math.abs(x) > radius + 0.05 || Math.abs(z) > radius + 0.05) continue;
      const y = this.pos[i * 3 + 1] - cy, rr = radius + this.rad[i], d2 = x * x + y * y + z * z;
      if (d2 > rr * rr) continue;
      const d = Math.sqrt(d2) || 0.01, nx = x / d, ny = y / d, nz = z / d, k = 0.75 + Math.random() * 0.6;
      const was = this.awake[i];
      if (!was) this.wake(i, 0, 0, 0, 14);
      // carried along with the car + thrown outward and up
      this.vel[i * 3] = this.vel[i * 3] * 0.3 + (vx * 0.9 + nx * sp * 0.55) * k; this.vel[i * 3 + 1] = Math.max(this.vel[i * 3 + 1], (0.35 + Math.abs(ny) * 0.5) * sp * k + 0.25); this.vel[i * 3 + 2] = this.vel[i * 3 + 2] * 0.3 + (vz * 0.9 + nz * sp * 0.55) * k;
      const pen = rr - d; this.pos[i * 3] += nx * pen; this.pos[i * 3 + 2] += nz * pen;
      n++;
    }
    return n;
  }

  step(dt) {
    if (!this.anyAwake) return;
    const sub = 2, h = dt / sub, room = L.room;
    this.impactBudget = 4;
    for (let s = 0; s < sub; s++) {
      let awakeCount = 0;
      const grid = this.grid; grid.clear();
      for (let i = 0; i < this.n; i++) {
        if (!this.awake[i]) continue;
        awakeCount++;
        const a = i * 3, qa = i * 4;
        this.vel[a + 1] -= G * h;
        let px = this.pos[a] + this.vel[a] * h, py = this.pos[a + 1] + this.vel[a + 1] * h, pz = this.pos[a + 2] + this.vel[a + 2] * h;
        // orientation
        const wx = this.ang[a], wy = this.ang[a + 1], wz = this.ang[a + 2];
        let qx = this.quat[qa], qy = this.quat[qa + 1], qz = this.quat[qa + 2], qw = this.quat[qa + 3];
        const hx2 = 0.5 * h;
        const nqx = qx + hx2 * (wx * qw + wy * qz - wz * qy), nqy = qy + hx2 * (wy * qw + wz * qx - wx * qz), nqz = qz + hx2 * (wz * qw + wx * qy - wy * qx), nqw = qw - hx2 * (wx * qx + wy * qy + wz * qz);
        const il = 1 / Math.hypot(nqx, nqy, nqz, nqw); qx = nqx * il; qy = nqy * il; qz = nqz * il; qw = nqw * il;
        this.quat[qa] = qx; this.quat[qa + 1] = qy; this.quat[qa + 2] = qz; this.quat[qa + 3] = qw;
        const invM = this.invM[i], e = this.bounce[i];
        let contact = false, flat = 0;
        if (this.sphere[i]) {
          const r = this.rad[i];
          if (py < r) {
            py = r; contact = true; flat = 4;
            if (this.vel[a + 1] < -0.25) { this._impact(i, -this.vel[a + 1]); this.vel[a + 1] *= -e; } else this.vel[a + 1] = 0;
            // rolling: spin follows velocity, slow rolling resistance
            this.ang[a] = this.vel[a + 2] / r; this.ang[a + 2] = -this.vel[a] / r; this.ang[a + 1] *= 0.98;
            const fr = Math.exp(-0.55 * h); this.vel[a] *= fr; this.vel[a + 2] *= fr;
          }
        } else {
          // box vs floor: deepest corners
          const hx = this.half[a], hy = this.half[a + 1], hz = this.half[a + 2];
          const r00 = 1 - 2 * (qy * qy + qz * qz), r01 = 2 * (qx * qy - qz * qw), r02 = 2 * (qx * qz + qy * qw);
          const r10 = 2 * (qx * qy + qz * qw), r11 = 1 - 2 * (qx * qx + qz * qz), r12 = 2 * (qy * qz - qx * qw);
          const r20 = 2 * (qx * qz - qy * qw), r21 = 2 * (qy * qz + qx * qw), r22 = 1 - 2 * (qx * qx + qy * qy);
          let minY = 1e9, cx = 0, cy = 0, cz = 0, cn = 0;
          for (let c = 0; c < 8; c++) {
            const lx = CORN[c][0] * hx, ly = CORN[c][1] * hy, lz = CORN[c][2] * hz;
            const ry = r10 * lx + r11 * ly + r12 * lz, y = py + ry;
            if (y < minY) minY = y;
            if (y < 0.004) { flat++; if (y < 0) { cx += r00 * lx + r01 * ly + r02 * lz; cy += ry; cz += r20 * lx + r21 * ly + r22 * lz; cn++; } }
          }
          if (minY < 0 && cn) {
            contact = true; py -= minY; cx /= cn; cy /= cn; cz /= cn;
            const I = (hx * hx + hy * hy + hz * hz) / (3 * invM) * 1.1, invI = 1 / I;
            // velocity of the contact point
            let vcx = this.vel[a] + wy * cz - wz * cy, vcy = this.vel[a + 1] + wz * cx - wx * cz, vcz = this.vel[a + 2] + wx * cy - wy * cx;
            if (vcy < 0) {
              // r x n with n = (0,1,0) -> (-cz, 0, cx)
              const rn2 = cz * cz + cx * cx, j = -(1 + (vcy < -0.5 ? e : 0)) * vcy / (invM + rn2 * invI);
              if (vcy < -0.7) this._impact(i, -vcy);
              this.vel[a + 1] += j * invM; this.ang[a] += -cz * j * invI; this.ang[a + 2] += cx * j * invI;
              // friction
              const vt = Math.hypot(vcx, vcz);
              if (vt > 1e-4) {
                const tx = vcx / vt, tz = vcz / vt;
                // r x t = (cy*tz - 0, cz*tx - cx*tz, -cy*tx)
                const ax = cy * tz, ay = cz * tx - cx * tz, az = -cy * tx;
                const jt = Math.min(0.55 * j, vt / (invM + (ax * ax + ay * ay + az * az) * invI));
                this.vel[a] -= tx * jt * invM; this.vel[a + 2] -= tz * jt * invM;
                this.ang[a] -= ax * jt * invI; this.ang[a + 1] -= ay * jt * invI; this.ang[a + 2] -= az * jt * invI;
              }
            }
            const dm = Math.exp(-(flat >= 3 ? 9 : 2.2) * h); this.ang[a] *= dm; this.ang[a + 1] *= dm; this.ang[a + 2] *= dm;
            if (flat >= 3) { const fr = Math.exp(-7 * h); this.vel[a] *= fr; this.vel[a + 2] *= fr; }
          }
        }
        // walls
        const rr = this.rad[i];
        if (px < room.x0 + rr) { px = room.x0 + rr; this.vel[a] = Math.abs(this.vel[a]) * 0.4; } else if (px > room.x1 - rr) { px = room.x1 - rr; this.vel[a] = -Math.abs(this.vel[a]) * 0.4; }
        if (pz < room.z0 + rr) { pz = room.z0 + rr; this.vel[a + 2] = Math.abs(this.vel[a + 2]) * 0.4; } else if (pz > room.z1 - rr) { pz = room.z1 - rr; this.vel[a + 2] = -Math.abs(this.vel[a + 2]) * 0.4; }
        this.pos[a] = px; this.pos[a + 1] = py; this.pos[a + 2] = pz;
        // sleeping
        const sp2 = this.vel[a] ** 2 + this.vel[a + 1] ** 2 + this.vel[a + 2] ** 2, w2 = this.ang[a] ** 2 + this.ang[a + 1] ** 2 + this.ang[a + 2] ** 2;
        if (contact && flat >= 3 && sp2 < 0.0012 && w2 < 0.6) { this.rest[i] += h; if (this.rest[i] > 0.45) { this.awake[i] = 0; this.vel.fill(0, a, a + 3); this.ang.fill(0, a, a + 3); } } else this.rest[i] = 0;
        const key = ((px * 12) | 0) * 4099 + ((pz * 12) | 0);
        const cell = grid.get(key); if (cell) cell.push(i); else grid.set(key, [i]);
      }
      // pairwise separation among awake pieces (bounding spheres) — cheap, but keeps piles believable
      for (const [key, cell] of grid) {
        for (const nk of [key, key + 1, key + 4099, key + 4100, key - 4098]) {
          const other = nk === key ? cell : grid.get(nk); if (!other) continue;
          for (let ia = 0; ia < cell.length; ia++) for (let ib = nk === key ? ia + 1 : 0; ib < other.length; ib++) {
            const i = cell[ia], j = other[ib], a = i * 3, b = j * 3;
            const dx = this.pos[b] - this.pos[a], dy = this.pos[b + 1] - this.pos[a + 1], dz = this.pos[b + 2] - this.pos[a + 2], rr = (this.rad[i] + this.rad[j]) * (this.sphere[i] && this.sphere[j] ? 1 : 0.86);
            const d2 = dx * dx + dy * dy + dz * dz; if (d2 >= rr * rr || d2 < 1e-9) continue;
            const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, nz = dz / d, pen = (rr - d) * 0.5;
            this.pos[a] -= nx * pen; this.pos[a + 1] -= ny * pen * 0.5; this.pos[a + 2] -= nz * pen; this.pos[b] += nx * pen; this.pos[b + 1] += ny * pen * 0.5; this.pos[b + 2] += nz * pen;
            const rv = (this.vel[b] - this.vel[a]) * nx + (this.vel[b + 1] - this.vel[a + 1]) * ny + (this.vel[b + 2] - this.vel[a + 2]) * nz;
            if (rv < 0) { const jimp = -rv * 0.62; this.vel[a] -= nx * jimp; this.vel[a + 1] -= ny * jimp; this.vel[a + 2] -= nz * jimp; this.vel[b] += nx * jimp; this.vel[b + 1] += ny * jimp; this.vel[b + 2] += nz * jimp; }
          }
        }
      }
      if (!awakeCount) { this.anyAwake = false; break; }
    }
    for (let i = 0; i < this.n; i++) if (this.awake[i] || this.rest[i] > 0) this._write(i);
    for (const T of this.types) if (T.dirty) { T.mesh.instanceMatrix.needsUpdate = true; T.dirty = false; }
  }

  _impact(i, speed) {
    if (this.impactBudget <= 0 || !this.onImpact) return;
    this.impactBudget--;
    this.onImpact(this.types[this.type[i]].sound, speed, this.pos[i * 3], this.pos[i * 3 + 1], this.pos[i * 3 + 2]);
  }
}
