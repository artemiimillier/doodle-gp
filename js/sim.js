// Deterministic race simulation. Every drawing's stats drive speed, cornering, landings and how it takes hits;
// abilities fire from a charge meter. Many seeds are simulated and the most dramatic honest race is played back.
import { F } from './track.js';
import { rng, clamp, sat, lerp, TAU } from './util.js';

const DT = 1 / 120, REC = 2;        // sim step, record every REC steps (60 Hz)
export const REC_DT = DT * REC;
const V_BASE = 1.0;
export const FL = { AIR: 1, BOOST: 2, SHIELD: 4, SLOW: 8, HOP: 16, SKID: 32, DONE: 64, PAD: 128 };

function simulate(track, cars, seed, tune = 1) {
  const R = rng(seed), mk = track.marks, fin = track.finishS;
  const ev = [], st = cars.map((c, i) => ({
    i, c, s: 0.06, d: i ? -0.082 : 0.082, lane: i ? -0.082 : 0.082, v: 0, air: false, airS0: 0, trick: 0, flip: 0, roll: 0, landQ: 1,
    spin: 0, spinLeft: 0, hopT: 0, hop: 0, boostT: 0, boostMul: 1, slowT: 0, slowMul: 1, shieldT: 0, padT: 0, skidT: 0,
    charge: R.range(0.15, 0.4), uses: 0, done: -1, avoid: null, pend: {}, gate: false, cups: false, mist: {}, rollHit: {}, wob: 0,
    rs: [], rd: [], rv: [], rh: [], rf: [], rr: [], rsp: [], rfl: [],
  }));
  const S = (c, k) => c.stats[k];
  const event = (t, car, type, extra = {}) => ev.push({ t, car, type, ...extra });
  const laneObs = [{ id: 'slipper', s: mk.slipper, d: 0.115, w: 0.085 }, { id: 'sock', s: mk.sock, d: -0.11, w: 0.08 }];
  const zones = [{ id: 'crayons', s0: mk.crayons + 0.08, s1: mk.crayons + 0.55, n: 2 }, { id: 'balls', s0: mk.landing + 0.25, s1: mk.balls + 0.45, n: 2 }];
  const corners = [mk.dominoStart - 0.15, mk.stuntEnd - 0.1, mk.crayons + 0.5, mk.balls - 0.7, mk.balls + 0.3];
  let t = 0, step = 0, lead = -1, leadChanges = 0, lastLeadT = 0, maxGap = 0, leadAt85 = -1;

  const useAbility = (a, o) => {
    const kind = a.c.ability; a.charge = 0; a.uses++;
    const near = Math.abs(o.s - a.s) < 1.6 && o.done < 0;
    if (kind === 'fire') { a.boostT = 1.5; a.boostMul = 1.42; }
    else if (kind === 'bolt') { a.v = Math.min(2.2, a.v + 0.85); a.boostT = 0.55; a.boostMul = 1.85; }
    else if (kind === 'rainbow') { a.boostT = 2.0; a.boostMul = 1.3; }
    else if (kind === 'spring') { a.hopT = 0.8; a.boostT = 1.1; a.boostMul = 1.3; }
    else if (kind === 'magic') { a.shieldT = 2.1; a.boostT = 1.6; a.boostMul = 1.24; }
    else if (kind === 'ice') { a.boostT = 1.0; a.boostMul = 1.16; if (near) { o.slowT = 1.5; o.slowMul = 0.7; } }
    else { a.shieldT = 1.7; a.boostT = 1.0; a.boostMul = 1.2; if (Math.abs(o.s - a.s) < 0.55 && o.done < 0 && !o.air) { o.v *= 0.75; o.spinLeft = TAU; o.skidT = 0.6; } }
    event(t, a.i, 'ability', { kind, hit: near });
  };

  const hitObstacle = (a, id, keep, spinChance = 0) => {
    if (a.shieldT > 0 || a.hopT > 0.1) { event(t, a.i, 'pass', { id, how: a.hopT > 0.1 ? 'hop' : 'ghost' }); return; }
    a.v *= keep; a.wob = 1;
    if (R() < spinChance) { a.spinLeft = TAU; a.skidT = 0.7; }
    event(t, a.i, 'hit', { id, keep });
  };

  while (t < 46) {
    for (const a of st) {
      const o = st[1 - a.i], c = a.c, fl = track.flagAt(a.s);
      if (a.done >= 0) { // after the line: roll out and stop
        a.v = Math.max(0, a.v - 1.5 * DT); a.s = Math.min(track.len - 0.05 - a.i * 0.22, a.s + a.v * DT);
        if (a.s >= track.len - 0.06 - a.i * 0.22) a.v = 0;
        a.d += clamp((a.lane - a.d) * 4, -0.3, 0.3) * DT;
        continue;
      }
      // ---- timers
      a.boostT = Math.max(0, a.boostT - DT); a.slowT = Math.max(0, a.slowT - DT); a.shieldT = Math.max(0, a.shieldT - DT); a.padT = Math.max(0, a.padT - DT); a.skidT = Math.max(0, a.skidT - DT);
      if (a.hopT > 0) { a.hopT = Math.max(0, a.hopT - DT); const u = 1 - a.hopT / 0.8; a.hop = 0.13 * 4 * u * (1 - u); } else a.hop = 0;
      if (a.spinLeft > 0) { const dsp = Math.min(a.spinLeft, 9.5 * DT); a.spin += dsp; a.spinLeft -= dsp; }
      a.wob = Math.max(0, a.wob - DT * 2.2);
      // ---- air
      if (fl & F.AIR) {
        if (!a.air) {
          a.air = true; a.airS0 = a.s; const j = S(c, 'jump');
          a.trick = j > 0.5 ? (R() < 0.5 ? 1 : 2) : j > 0.33 ? 3 : 0; a.landQ = sat(0.3 + 0.7 * j + R.range(-0.18, 0.18));
          event(t, a.i, 'takeoff', { trick: a.trick });
        }
        const u = sat((a.s - mk.takeoff) / (mk.landing - mk.takeoff)), e = u * u * (3 - 2 * u);
        a.flip = a.trick === 1 ? TAU * e : a.trick === 3 ? Math.sin(u * Math.PI) * 0.5 : Math.sin(u * 9) * 0.12 * (1 - a.landQ);
        a.roll = a.trick === 2 ? TAU * e : a.trick === 0 ? Math.sin(u * 7) * 0.25 * (1 - a.landQ) : 0;
        a.s += a.v * DT;
        if (!a.castle && a.s > mk.landing - 0.34) { a.castle = true; event(t, a.i, 'smash', { id: 'castle' }); a.v *= a.shieldT > 0 ? 1 : 0.84 + 0.14 * S(c, 'ram'); }
        continue;
      }
      if (a.air) { // touchdown
        a.air = false; a.flip = 0; a.roll = 0;
        a.v *= 0.72 + 0.27 * a.landQ; if (a.landQ < 0.45) { a.skidT = 0.5; a.wob = 1; }
        event(t, a.i, 'land', { q: a.landQ });
      }
      // ---- ability charge & decision
      const gapTo = o.s - a.s, behind = gapTo > 0.04;
      a.charge = Math.min(1, a.charge + DT / 8.2 * (1 + 0.45 * c.detail) * (behind ? 1.35 : 1));
      const kap = track.kappaAt(a.s), straight = Math.abs(kap) < 0.45 && Math.abs(track.kappaAt(a.s + 0.5)) < 0.6;
      if (a.charge >= 1 && !(fl & (F.LOOP | F.RAMP | F.BANK)) && a.padT <= 0 && t > 2.2 && a.s < fin - 0.15) {
        const k = c.ability, toGate = mk.gate - a.s, toCups = mk.cups - a.s, sprint = a.s > mk.finalStraight - 0.1;
        const obstacleAhead = (toGate > 0.1 && toGate < 0.6) || (toCups > 0.1 && toCups < 0.55) || laneObs.some((ob) => ob.s - a.s > 0.1 && ob.s - a.s < 0.5 && Math.abs(a.d - ob.d) < ob.w + 0.03);
        const tooLate = mk.booster2 - a.s < 1.2 && mk.booster2 - a.s > -0.2;
        let go = false;
        if (k === 'spring' || k === 'magic') go = obstacleAhead || (straight && (behind || sprint) && R() < DT * 1.5);
        else if (k === 'ice') go = (o.done < 0 && Math.abs(gapTo) < 1.3 && (gapTo > 0 || sprint)) && (straight || sprint) && R() < DT * 3;
        else if (k === 'ram') go = (Math.abs(gapTo) < 0.5 && R() < DT * 4) || obstacleAhead || (sprint && R() < DT * 2);
        else go = straight && (behind || sprint || R() < DT * 0.25) && R() < DT * 3;
        if (go && !tooLate) useAbility(a, o);
      }
      // ---- obstacles
      if (!a.gate && a.s >= mk.gate - 0.06) { a.gate = true; if (a.shieldT > 0 || a.hopT > 0.1) event(t, a.i, 'pass', { id: 'gate', how: a.hopT > 0.1 ? 'hop' : 'ghost' }); else { a.v *= 0.5 + 0.42 * S(c, 'ram'); a.wob = 1; } event(t, a.i, 'smash', { id: 'gate' }); }
      if (!a.cups && a.s >= mk.cups - 0.05) { a.cups = true; if (a.shieldT > 0 || a.hopT > 0.1) event(t, a.i, 'pass', { id: 'cups', how: a.hopT > 0.1 ? 'hop' : 'ghost' }); else { a.v *= 0.68 + 0.3 * S(c, 'ram'); a.wob = 1; } event(t, a.i, 'smash', { id: 'cups' }); }
      for (const ob of laneObs) {
        const p = a.pend[ob.id];
        if (p === undefined && ob.s - a.s < 0.7 && ob.s - a.s > 0) {
          if (Math.abs(a.lane - ob.d) < ob.w + 0.06) {
            if (R() < 0.3 + 0.6 * S(c, 'grip')) { a.pend[ob.id] = 'dodge'; a.avoid = { until: ob.s + 0.18, d: -Math.sign(ob.d) * 0.1 }; }
            else a.pend[ob.id] = 'hit';
          } else a.pend[ob.id] = 'clear';
        }
        if (p && p !== 'done' && a.s >= ob.s - 0.04) {
          if (p === 'hit' && Math.abs(a.d - ob.d) < ob.w + 0.05) hitObstacle(a, ob.id, 0.45 + 0.32 * S(c, 'ram'), 0.5);
          else if (p === 'dodge') event(t, a.i, 'dodge', { id: ob.id });
          a.pend[ob.id] = 'done';
        }
      }
      for (const z of zones) {
        if (a.s > z.s0 && a.s < z.s1) {
          const k = Math.floor((a.s - z.s0) / (z.s1 - z.s0) * z.n);
          if (!a.rollHit[z.id + k]) { a.rollHit[z.id + k] = 1; if (R() < 0.55 - 0.38 * S(c, 'grip')) hitObstacle(a, z.id, 0.72 + 0.2 * S(c, 'jump'), z.id === 'balls' ? 0.45 : 0.15); }
        }
      }
      for (let q = 0; q < corners.length; q++) {
        if (!a.mist[q] && a.s >= corners[q]) { a.mist[q] = 1; if (R() < 0.2 * (1 - S(c, 'grip')) && a.shieldT <= 0) { a.v *= 0.84; a.skidT = 0.6; a.wide = 0.6; event(t, a.i, 'mistake', {}); } }
      }
      // boosters
      for (const b of [mk.booster1, mk.booster2]) if (a.s >= b && a.s - a.v * DT * 1.5 < b && a.padT <= 0) { a.padT = b === mk.booster2 ? 1.5 : 1.25; a.v = Math.max(a.v, 1.55 + 0.25 * S(c, 'accel')); event(t, a.i, 'booster', { which: b === mk.booster1 ? 1 : 2 }); }
      // ---- target speed
      let vmax = V_BASE * tune * (0.86 + 0.28 * S(c, 'speed'));
      if (fl & F.STUNT) vmax *= 1.1;
      if (fl & F.FLUFFY) vmax *= a.hopT > 0 || a.shieldT > 0 ? 1 : 0.6 + 0.38 * S(c, 'jump');
      if (a.padT > 0 || (fl & (F.LOOP | F.RAMP))) vmax = Math.max(vmax, 1.62 + 0.2 * S(c, 'speed'));
      if (a.boostT > 0) vmax *= a.boostMul;
      if (a.slowT > 0) vmax *= a.slowMul;
      // slipstream + rubber band keep the fight alive
      const dd = Math.abs(a.d - o.d);
      if (o.done < 0) {
        if (gapTo > 0.12 && gapTo < 0.6 && dd < 0.1) vmax *= 1.07;
        if (gapTo > 0) vmax *= 1 + Math.min(0.075, 0.05 * gapTo); else vmax *= 1 - Math.min(0.03, 0.02 * -gapTo);
      }
      // cornering limit with look-ahead braking
      const aLat = 1.25 * (0.72 + 0.6 * S(c, 'grip')) * (a.skidT > 0 ? 0.8 : 1);
      let vt = vmax;
      for (let la = 0; la <= 0.6; la += 0.1) {
        const f2 = track.flagAt(a.s + la); if (f2 & (F.LOOP | F.RAMP | F.AIR)) continue;
        const k2 = Math.abs(track.kappaAt(a.s + la)); if (k2 < 0.3) continue;
        const vc = Math.sqrt(aLat * ((f2 & F.BANK) ? 2.2 : 1) / k2) * (a.boostT > 0 ? 1.12 : 1);
        vt = Math.min(vt, Math.sqrt(vc * vc + 2 * 2.0 * la));
      }
      const acc = 0.85 * (0.7 + 0.8 * S(c, 'accel')) * (a.boostT > 0 ? 2.4 : 1) * (a.padT > 0 ? 2 : 1);
      if (a.v < vt) a.v = Math.min(vt, a.v + acc * DT); else a.v = Math.max(vt, a.v - 2.2 * DT);
      if (t < 0.001) a.v = 0;
      // ---- lateral: lanes, corner line, avoiding, overtaking
      const hw = track.hwAt(a.s) - 0.055;
      let dT = a.lane - 0.05 * clamp(kap / 1.5, -1, 1);
      if (a.avoid) { if (a.s > a.avoid.until) a.avoid = null; else dT = a.avoid.d; }
      if (a.wide > 0) { a.wide -= DT; dT += Math.sign(-kap || 1) * 0.07; }
      const ds = a.s - o.s;
      if (o.done < 0 && Math.abs(ds) < 0.24) {
        if (-ds > 0 && a.v > o.v + 0.02 && Math.abs(a.d - o.d) < 0.1 && !a.avoid) dT = o.d + (o.d > 0 ? -0.115 : 0.115);
        if (Math.abs(dT - o.d) < 0.1) dT = o.d + (a.d >= o.d ? 0.1 : -0.1);
      }
      dT = clamp(dT, -hw, hw);
      a.d += clamp((dT - a.d) * 7, -0.55, 0.55) * DT;
      // no driving through each other
      if (o.done < 0 && Math.abs(ds) < 0.15 && Math.abs(a.d - o.d) < 0.082 && ds < 0 && a.v > o.v && !o.air) {
        const push = (0.082 - Math.abs(a.d - o.d)) * 0.5, sg = a.d >= o.d ? 1 : -1;
        a.d = clamp(a.d + sg * push, -hw, hw); o.d = clamp(o.d - sg * push, -hw, hw);
        if (Math.abs(a.d - o.d) < 0.07) { a.v = Math.min(a.v, o.v * 0.98); if (!a.bumpT || t - a.bumpT > 0.7) { a.bumpT = t; event(t, a.i, 'bump', {}); } }
      }
      const s0 = a.s; a.s += a.v * DT;
      if (s0 < mk.loopIn && a.s >= mk.loopIn) event(t, a.i, 'loop', {});
      if (a.s >= fin && a.done < 0) { a.done = t + (fin - s0) / Math.max(0.01, a.v) * 1 - DT; event(a.done, a.i, 'finish', { place: o.done >= 0 ? 2 : 1 }); }
    }
    // lead tracking
    const g = st[0].s - st[1].s;
    if (st[0].done < 0 && st[1].done < 0 && t > 1.2) {
      maxGap = Math.max(maxGap, Math.abs(g));
      const nl = g > 0.035 ? 0 : g < -0.035 ? 1 : lead;
      if (nl !== lead) { if (lead >= 0) { leadChanges++; lastLeadT = t; event(t, nl, 'lead', {}); } lead = nl; }
      if (leadAt85 < 0 && Math.max(st[0].s, st[1].s) > fin * 0.85) leadAt85 = lead;
    }
    if (step % REC === 0) {
      for (const a of st) {
        a.rs.push(a.s); a.rd.push(a.d); a.rv.push(a.v); a.rh.push(a.hop); a.rf.push(a.flip); a.rr.push(a.roll); a.rsp.push(a.spin + (a.wob > 0 ? Math.sin(t * 38) * 0.1 * a.wob : 0));
        a.rfl.push((a.air ? FL.AIR : 0) | (a.boostT > 0 ? FL.BOOST : 0) | (a.shieldT > 0 ? FL.SHIELD : 0) | (a.slowT > 0 ? FL.SLOW : 0) | (a.hopT > 0 ? FL.HOP : 0) | (a.skidT > 0 ? FL.SKID : 0) | (a.done >= 0 ? FL.DONE : 0) | (a.padT > 0 ? FL.PAD : 0));
      }
    }
    t += DT; step++;
    if (st[0].done >= 0 && st[1].done >= 0 && t > Math.max(st[0].done, st[1].done) + 3.2) break;
  }
  const times = st.map((a) => (a.done >= 0 ? a.done : 99));
  const winner = times[0] <= times[1] ? 0 : 1;
  ev.sort((p, q) => p.t - q.t);
  return {
    seed, events: ev, winner, times, gap: Math.abs(times[0] - times[1]), leadChanges, lastLeadT, maxGap, comeback: leadAt85 >= 0 && leadAt85 !== winner, duration: t, frames: st[0].rs.length,
    cars: st.map((a) => ({ s: Float32Array.from(a.rs), d: Float32Array.from(a.rd), v: Float32Array.from(a.rv), hop: Float32Array.from(a.rh), flip: Float32Array.from(a.rf), roll: Float32Array.from(a.rr), spin: Float32Array.from(a.rsp), fl: Uint8Array.from(a.rfl), uses: a.uses })),
  };
}

function drama(r) {
  const T = r.times[r.winner];
  let sc = Math.min(r.leadChanges, 6) * 1.0;
  if (r.leadChanges >= 2) sc += 1;
  if (r.lastLeadT > T * 0.72) sc += 1.6;
  if (r.comeback) sc += 1.5;
  sc += r.gap < 0.12 ? 1.2 : r.gap < 0.7 ? 2.6 : r.gap < 1.3 ? 1 : r.gap > 2.2 ? -3 : 0;
  sc -= Math.max(0, r.maxGap - 1.3) * 1.6;
  return sc;
}

/**
 * Picks the race to show. carsInfo: [{ stats, ability, detail }]. The winner is drawn with the probability
 * the simulations give it (so stats matter, and a rematch can go the other way), then the most dramatic race
 * with that winner is chosen and its clock is scaled so the winner crosses the line at `targetTime`.
 */
export function chooseRace(track, carsInfo, { tries = 70, targetTime = 24.2, baseSeed = (Math.random() * 1e9) | 0 } = {}) {
  // calibrate global pace so races last about targetTime
  let tune = 1;
  for (let it = 0; it < 3; it++) { let s = 0; for (let k = 0; k < 4; k++) { const r = simulate(track, carsInfo, 1000 + k, tune); s += r.times[r.winner]; } tune *= clamp((s / 4) / targetTime, 0.7, 1.5); }
  const runs = [];
  for (let k = 0; k < tries; k++) { const r = simulate(track, carsInfo, baseSeed + k * 7919, tune); if (r.times[0] < 90 && r.times[1] < 90) { r.score = drama(r); runs.push(r); } }
  const wins0 = runs.filter((r) => r.winner === 0).length, p0 = clamp(wins0 / Math.max(1, runs.length), 0.22, 0.78);
  let want = Math.random() < p0 ? 0 : 1;
  let pool = runs.filter((r) => r.winner === want);
  if (!pool.length) { pool = runs; want = pool[0].winner; }
  pool.sort((a, b) => b.score - a.score);
  const best = pool[0];
  best.rate = clamp(best.times[best.winner] / targetTime, 0.85, 1.18); // playback speed (sim seconds per show second)
  best.odds = [p0, 1 - p0]; best.tune = tune;
  return best;
}

/** Interpolated car state at sim time t. */
export function sampleCar(rec, i, t, out = {}) {
  const c = rec.cars[i], f = clamp(t / REC_DT, 0, rec.frames - 1.001), k = f | 0, u = f - k;
  out.s = lerp(c.s[k], c.s[k + 1], u); out.d = lerp(c.d[k], c.d[k + 1], u); out.v = lerp(c.v[k], c.v[k + 1], u);
  out.hop = lerp(c.hop[k], c.hop[k + 1], u); out.flip = lerp(c.flip[k], c.flip[k + 1], u); out.roll = lerp(c.roll[k], c.roll[k + 1], u); out.spin = lerp(c.spin[k], c.spin[k + 1], u);
  out.fl = c.fl[k]; out.acc = (c.v[Math.min(rec.frames - 1, k + 2)] - c.v[Math.max(0, k - 1)]) / (3 * REC_DT); out.dv = (c.d[k + 1] - c.d[k]) / REC_DT;
  return out;
}
