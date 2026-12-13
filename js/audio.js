// ТУРБО-РИСУНКИ — fully synthesized WebAudio engine. No asset files, no dependencies.
//
//   const audio = new AudioEngine();
//   await audio.init();                         // from a user gesture
//   audio.music('garage' | 'race' | 'victory' | 'none', { startAt });   // startAt = ctx time of bar 0 (race: the GO moment;
//                                                                          // if it lies ahead, a tension pre-roll leads up to it)
//   audio.play('woodCrash', { gain, pan, pitch, delay });
//   audio.engineVoice(0, { pitch, growl });  audio.engineSet(0, { rpm, gain, pan, boost, air });
//   audio.setTimeScale(0.25);  audio.setIntensity(0.8);  audio.setMuted(true);
//
// Graph:  sfx ─┐                       ┌─ reverb send (generated impulse) ─┐
//         music ┴─ slow-mo low-pass ───┴──────────────────────────────────┴─ master ─ compressor ─ limiter ─ out
//         engines ─ own (milder) low-pass ─ master          (engines pitch down in slow motion instead)

const TAU = Math.PI * 2;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const num = (x, d) => (Number.isFinite(+x) ? +x : d);
const rnd = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

const MUSIC = {
  garage: { bpm: 96, gain: 0.5 },
  race: { bpm: 152, gain: 0.85 },
  victory: { bpm: 120, gain: 0.8 },
};

// ---- race: D minor, i – VI – III – VII (Dm – Bb – F – C): minor drive with a heroic lift
const RACE_CH = [
  { root: 38, tones: [62, 65, 69] },
  { root: 34, tones: [58, 62, 65] },
  { root: 41, tones: [60, 65, 69] },
  { root: 36, tones: [60, 64, 67] },
];
// lead hook, one bar per chord: [step (16ths), midi, length in steps]
const RACE_HOOK = [
  [[0, 69, 2], [2, 74, 2], [4, 77, 3], [7, 76, 1], [8, 74, 4], [12, 72, 2], [14, 74, 2]],
  [[0, 77, 3], [3, 74, 3], [6, 70, 2], [8, 74, 4], [12, 70, 2], [14, 72, 2]],
  [[0, 72, 2], [2, 77, 2], [4, 81, 3], [7, 79, 1], [8, 77, 4], [12, 76, 2], [14, 77, 2]],
  [[0, 79, 3], [3, 76, 3], [6, 72, 2], [8, 76, 2], [10, 79, 2], [12, 84, 4]],
];
const RACE_ARP = [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1, 2, 3];
const TOMS = [220, 185, 147, 110];

// ---- garage: C major, Cmaj7 – Am7 – Fmaj7 – G6
const GAR_CH = [
  { root: 48, tones: [60, 64, 67, 71] },
  { root: 45, tones: [57, 60, 64, 67] },
  { root: 41, tones: [57, 60, 65, 69] },
  { root: 43, tones: [59, 62, 67, 69] },
];
const GAR_MEL = [
  [[0, 76], [4, 79], [8, 84], [12, 79]],
  [[0, 81], [4, 76], [8, 72], [10, 76], [12, 81]],
  [[0, 77], [4, 81], [8, 84], [12, 81]],
  [[0, 79], [4, 74], [8, 71], [10, 74], [12, 79], [14, 83]],
  [[0, 84], [6, 79], [8, 76], [12, 72]],
  [[0, 76], [4, 72], [8, 69], [12, 72], [14, 76]],
  [[0, 77], [2, 81], [4, 84], [8, 81], [12, 77]],
  [[0, 79], [4, 83], [8, 86], [12, 79]],
];

// ---- victory: C major, C – F – G – C
const VIC_CH = [
  { root: 36, tones: [60, 64, 67] },
  { root: 41, tones: [60, 65, 69] },
  { root: 43, tones: [59, 62, 67] },
  { root: 36, tones: [60, 64, 67] },
];
const VIC_MEL = [
  [[0, 72, 3], [3, 72, 1], [4, 76, 4], [8, 79, 4], [12, 84, 4]],
  [[0, 81, 6], [6, 77, 2], [8, 81, 4], [12, 84, 4]],
  [[0, 83, 6], [6, 79, 2], [8, 83, 4], [12, 86, 4]],
  [[0, 84, 8], [8, 79, 2], [10, 81, 2], [12, 83, 4]],
];
const VIC_SNARE = [0.5, 0, 0, 0, 0.45, 0, 0.3, 0.3, 0.5, 0, 0, 0, 0.45, 0, 0.3, 0.35];

// highest chord tone (any octave) at least a minor third below `note`
function chordBelow(note, tones) {
  let best = note - 12;
  for (const tn of tones) {
    for (let o = -24; o <= 36; o += 12) {
      const c = tn + o;
      if (c <= note - 3 && c > best) best = c;
    }
  }
  return best;
}

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this._ready = false;
    this._initPromise = null;
    this._muted = false;
    this._ts = 1;
    this._tsPitch = 1;
    this._intensity = 0.6;
    this._musicKind = 'none';
    this._m = null;
    this._pendingMusic = null;
    this._timer = null;
    this._lastTick = 0;
    this._tickAvg = 0.025;
    this._live = 0;
    this._rate = Object.create(null);
    this._curves = Object.create(null);
    this._eng = [null, null];
    this._engVoice = [{ pitch: 1, growl: 0.5 }, { pitch: 1.12, growl: 0.35 }];
    this._engLast = [
      { rpm: 0, gain: 0, pan: 0, boost: 0, air: false },
      { rpm: 0, gain: 0, pan: 0, boost: 0, air: false },
    ];
    this._engT = [-1, -1];
    this._sfx = null;
  }

  // ------------------------------------------------------------------ public API

  async init() {
    if (!this._initPromise) this._initPromise = this._build();
    await this._initPromise;
    this._resume();
  }

  get ready() { return this._ready; }

  get time() { return this.ctx ? this.ctx.currentTime : 0; }

  setMuted(m) {
    this._muted = !!m;
    if (this._ready) this.master.gain.setTargetAtTime(this._muted ? 0 : 1, this.ctx.currentTime, 0.05);
  }

  setTimeScale(ts) {
    ts = clamp(num(ts, 1), 0.1, 1);
    if (Math.abs(ts - this._ts) < 0.004) return;
    this._ts = ts;
    this._tsPitch = 0.45 + 0.55 * Math.pow(ts, 0.8);
    if (!this._ready) return;
    const now = this.ctx.currentTime;
    const u = clamp((ts - 0.25) / 0.75, 0, 1);
    const open = ts >= 0.995;
    this.slowLP.frequency.setTargetAtTime(open ? 20000 : 500 * Math.pow(40, u), now, 0.07);
    this.engLP.frequency.setTargetAtTime(open ? 20000 : 1200 * Math.pow(16, u), now, 0.07);
    this.musDuck.gain.setTargetAtTime(0.62 + 0.38 * u, now, 0.08);
    this._applyEngine(0, true);
    this._applyEngine(1, true);
  }

  music(kind, opts = {}) {
    if (!MUSIC[kind]) kind = 'none';
    if (!this._ready) { this._pendingMusic = { kind, opts: opts || {} }; return; }
    if (kind === this._musicKind) return;
    const ctx = this.ctx, now = ctx.currentTime;
    const old = this._m;
    if (old) {
      old.g.gain.cancelScheduledValues(now);
      old.g.gain.setTargetAtTime(0, now, 0.16);          // ~0.5 s fade
      const og = old.g, of = old.f;
      setTimeout(() => { try { of.disconnect(); og.disconnect(); } catch (e) { /* already gone */ } }, 2500);
    }
    this._m = null;
    this._musicKind = kind;
    if (kind === 'none') return;
    const def = MUSIC[kind];
    const g = ctx.createGain();
    g.gain.value = 0;
    g.connect(this.mus);
    g.gain.setTargetAtTime(def.gain, now, 0.14);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 20000; f.Q.value = 0.5;
    f.connect(g);
    const sd = 60 / def.bpm / 4;
    const start = Number.isFinite(opts && opts.startAt) ? opts.startAt : now + 0.08;
    let step = 0;
    if (start > now + 0.03) {
      // race gets a tension pre-roll (heartbeat, riser, snare roll) leading up to GO
      if (kind === 'race') step = -Math.min(64, Math.floor((start - now - 0.03) / sd)) || 0;
    } else {
      step = Math.max(0, Math.ceil((now + 0.03 - start) / sd));
    }
    this._m = { kind, g, f, sd, start, step, pre: false };
    this._applyIntensity();
    this._startTimer();
    this._tick();
  }

  setIntensity(x) {
    this._intensity = clamp(num(x, 0.6), 0, 1);
    this._applyIntensity();
  }

  engineVoice(i, { pitch = 1, growl = 0.5 } = {}) {
    if (i !== 0 && i !== 1) return;
    this._engVoice[i] = { pitch: clamp(num(pitch, 1), 0.5, 2), growl: clamp(num(growl, 0.5), 0, 1) };
    const e = this._eng[i];
    if (e) {
      e.lp.Q.setTargetAtTime(2 + this._engVoice[i].growl * 3, this.ctx.currentTime, 0.05);
      this._applyEngine(i, true);
    }
  }

  engineSet(i, { rpm = 0, gain = 1, pan = 0, boost = 0, air = false } = {}) {
    if (i !== 0 && i !== 1) return;
    const L = this._engLast[i];
    L.rpm = clamp(num(rpm, 0), 0, 1.6);
    L.gain = clamp(num(gain, 0), 0, 1);
    L.pan = clamp(num(pan, 0), -1, 1);
    L.boost = clamp(num(boost, 0), 0, 1);
    L.air = !!air;
    this._applyEngine(i, false);
  }

  enginesOff() {
    for (let i = 0; i < 2; i++) {
      this._engLast[i].gain = 0;
      this._engLast[i].boost = 0;
      this._applyEngine(i, true);
    }
  }

  play(name, { gain = 1, pan = 0, pitch = 1, delay = 0 } = {}) {
    if (!this._ready) return;
    const def = this._sfx[name];
    if (!def) return;
    const now = this.ctx.currentTime;
    // per-name rate limit: the caller may fire one sound per debris piece
    const rl = this._rate[name] || (this._rate[name] = { t: -1, n: 0 });
    if (now - rl.t > 0.03) { rl.t = now; rl.n = 0; }
    if (++rl.n > def.max) return;
    if (this._live > 240 && def.dur < 0.3) return;
    const g = clamp(num(gain, 1), 0, 4) * def.gain;
    if (g <= 0.0005) return;
    const p = clamp(num(pitch, 1), 0.25, 4);
    const pn = clamp(num(pan, 0), -1, 1);
    const t = now + 0.004 + Math.max(0, num(delay, 0));
    const out = this._scope(this.sfx, t, t + def.dur, g, pn);
    try {
      def.fn(out, t, p, { gain: g, pan: pn });
    } catch (e) {
      /* a failed recipe must never break the game loop */
    }
  }

  // ------------------------------------------------------------------ graph

  async _build() {
    const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AC) return;
    let ctx;
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) {
      try { ctx = new AC(); } catch (e2) { return; }
    }
    this.ctx = ctx;

    const out = ctx.createGain();
    out.gain.value = 0.85;
    out.connect(ctx.destination);

    const lim = ctx.createDynamicsCompressor();          // brick-wall-ish safety limiter
    lim.threshold.value = -2.5; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.09;
    lim.connect(out);

    const comp = ctx.createDynamicsCompressor();         // glue
    comp.threshold.value = -12; comp.knee.value = 10; comp.ratio.value = 3.5; comp.attack.value = 0.006; comp.release.value = 0.2;
    comp.connect(lim);

    this.master = ctx.createGain();
    this.master.gain.value = this._muted ? 0 : 1;
    this.master.connect(comp);

    this.slowLP = ctx.createBiquadFilter();
    this.slowLP.type = 'lowpass'; this.slowLP.frequency.value = 20000; this.slowLP.Q.value = 0.6;
    this.slowLP.connect(this.master);

    this.sfx = ctx.createGain(); this.sfx.gain.value = 0.85; this.sfx.connect(this.slowLP);
    this.musDuck = ctx.createGain(); this.musDuck.gain.value = 1; this.musDuck.connect(this.slowLP);
    this.mus = ctx.createGain(); this.mus.gain.value = 0.55; this.mus.connect(this.musDuck);

    this.engLP = ctx.createBiquadFilter();
    this.engLP.type = 'lowpass'; this.engLP.frequency.value = 20000; this.engLP.Q.value = 0.5;
    this.engLP.connect(this.master);
    this.eng = ctx.createGain(); this.eng.gain.value = 0.5; this.eng.connect(this.engLP);

    // short room reverb from a generated impulse
    this.rev = ctx.createConvolver();
    this.rev.buffer = this._makeImpulse(1.25, 2.8);
    const revRet = ctx.createGain(); revRet.gain.value = 0.5;
    this.rev.connect(revRet); revRet.connect(this.slowLP);
    const sSend = ctx.createGain(); sSend.gain.value = 0.24; this.sfx.connect(sSend); sSend.connect(this.rev);
    const mSend = ctx.createGain(); mSend.gain.value = 0.1; this.mus.connect(mSend); mSend.connect(this.rev);
    const eSend = ctx.createGain(); eSend.gain.value = 0.07; this.eng.connect(eSend); eSend.connect(this.rev);

    // shared white noise
    const n = Math.floor(ctx.sampleRate * 2);
    this._noiseBuf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this._noiseBuf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;

    this._sfx = this._defineSfx();
    this._eng[0] = this._makeEngine(0);
    this._eng[1] = this._makeEngine(1);
    this._ready = true;

    // if init() was not called from a gesture the context stays suspended: resume on the next one
    if (typeof window !== 'undefined' && window.addEventListener) {
      const kick = () => this._resume();
      for (const ev of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(ev, kick, { passive: true });
    }

    // apply the timescale that may have been set before init
    if (this._ts < 0.995) { const ts = this._ts; this._ts = 1; this.setTimeScale(ts); }
    if (this._pendingMusic) {
      const pm = this._pendingMusic;
      this._pendingMusic = null;
      this.music(pm.kind, pm.opts);
    }
  }

  _resume() {
    const c = this.ctx;
    if (c && c.state === 'suspended') {
      try { const p = c.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* not allowed yet */ }
    }
  }

  _makeImpulse(dur, decay) {
    const ctx = this.ctx, sr = ctx.sampleRate, n = Math.floor(sr * dur);
    const buf = ctx.createBuffer(2, n, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      const fadeIn = sr * 0.004;
      for (let i = 0; i < n; i++) {
        const u = i / n;
        const env = Math.pow(1 - u, decay) * (i < fadeIn ? i / fadeIn : 1);
        lp += ((Math.random() * 2 - 1) - lp) * (0.22 + 0.7 * (1 - u));   // tail gets darker
        d[i] = lp * env;
      }
      for (let k = 0; k < 7; k++) {                                       // early reflections
        const idx = Math.floor(sr * (0.005 + Math.random() * 0.05));
        if (idx < n) d[idx] += (Math.random() * 2 - 1) * 0.7;
      }
    }
    return buf;
  }

  // ------------------------------------------------------------------ primitives

  // A self-cleaning sub-mix: everything connected into the returned gain is torn down at tEnd.
  _scope(dest, t0, tEnd, gain = 1, pan = 0) {
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = gain;
    let last = out;
    if (pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      out.connect(p);
      last = p;
    }
    last.connect(dest);
    const k = ctx.createConstantSource();
    k.offset.value = 0;
    k.connect(out);
    k.start(t0);
    k.stop(Math.max(t0, tEnd) + 0.06);
    this._live++;
    k.onended = () => {
      this._live--;
      try { k.disconnect(); out.disconnect(); if (last !== out) last.disconnect(); } catch (e) { /* ok */ }
    };
    return out;
  }

  _o(dest, type, f, t0, t1, detune = 0) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    if (detune) o.detune.value = detune;
    o.connect(dest);
    o.start(t0);
    o.stop(Math.max(t1, t0 + 0.005));
    return o;
  }

  _g(dest, v = 0) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    g.connect(dest);
    return g;
  }

  _f(dest, type, f, q = 0.707) {
    const b = this.ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    b.connect(dest);
    return b;
  }

  _n(dest, t0, t1, rate = 1) {
    const s = this.ctx.createBufferSource();
    s.buffer = this._noiseBuf;
    s.loop = true;
    s.playbackRate.value = rate;
    s.connect(dest);
    s.start(t0, Math.random() * 1.5);
    s.stop(Math.max(t1, t0 + 0.005));
    return s;
  }

  _dist(dest, k = 3) {
    const ws = this.ctx.createWaveShaper();
    let c = this._curves[k];
    if (!c) {
      c = new Float32Array(256);
      const norm = Math.tanh(k);
      for (let i = 0; i < 256; i++) c[i] = Math.tanh(k * (i / 255 * 2 - 1)) / norm;
      this._curves[k] = c;
    }
    ws.curve = c;
    const g = this.ctx.createGain();
    g.gain.value = 0.6;
    ws.connect(g);
    g.connect(dest);
    return ws;
  }

  // 0 → peak (linear, a) → silence (exponential, d)
  _perc(param, t, peak, a, d) {
    peak = Math.max(peak, 0.0002);
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + a);
    param.exponentialRampToValueAtTime(0.0001, t + a + d);
  }

  // attack – hold – release, all linear
  _ar(param, t, peak, a, hold, r) {
    param.setValueAtTime(0, t);
    param.linearRampToValueAtTime(peak, t + a);
    param.setValueAtTime(peak, t + Math.max(a, hold));
    param.linearRampToValueAtTime(0, t + Math.max(a, hold) + r);
  }

  _exp(param, t, v0, v1, dur) {
    param.setValueAtTime(Math.max(v0, 0.001), t);
    param.exponentialRampToValueAtTime(Math.max(v1, 0.001), t + dur);
  }

  _lfo(params, freq, depth, t0, t1, type = 'sine') {
    const g = this.ctx.createGain();
    g.gain.value = depth;
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    o.connect(g);
    for (const p of params) g.connect(p);
    o.start(t0);
    o.stop(Math.max(t1, t0 + 0.005));
    return o;
  }

  _blip(dest, t, type, f0, f1, dur, peak, a = 0.002) {
    const g = this._g(dest, 0);
    const o = this._o(g, type, f0, t, t + a + dur + 0.02);
    if (f1 !== f0) this._exp(o.frequency, t, f0, f1, dur);
    this._perc(g.gain, t, peak, a, dur);
    return o;
  }

  _nz(dest, t, ftype, f0, f1, q, peak, a, d, rate = 1) {
    const g = this._g(dest, 0);
    const f = this._f(g, ftype, f0, q);
    if (f1 !== f0) this._exp(f.frequency, t, f0, f1, a + d);
    this._n(f, t, t + a + d + 0.02, rate);
    this._perc(g.gain, t, peak, a, d);
    return f;
  }

  // ------------------------------------------------------------------ instruments

  // toy piano / music box / xylophone: FM sine with a short bright partial
  _bell(dest, t, f, dur, peak, bright = 1) {
    const g = this._g(dest, 0);
    const c = this._o(g, 'sine', f, t, t + dur + 0.05);
    const mg = this.ctx.createGain();
    mg.gain.setValueAtTime(Math.min(2500, f * 1.4 * bright), t);
    mg.gain.exponentialRampToValueAtTime(Math.max(0.5, f * 0.02), t + dur * 0.5);
    this._o(mg, 'sine', f * 3.01, t, t + dur + 0.05);
    mg.connect(c.frequency);
    this._perc(g.gain, t, peak, 0.003, dur);
    if (f * 4.02 < 15000) {
      const g2 = this._g(dest, 0);
      this._o(g2, 'sine', f * 4.02, t, t + dur * 0.3 + 0.03);
      this._perc(g2.gain, t, peak * 0.22 * bright, 0.002, dur * 0.25);
    }
  }

  _marimba(dest, t, f, dur, peak) {
    this._blip(dest, t, 'sine', f, f, dur, peak, 0.004);
    this._blip(dest, t, 'sine', f * 4, f * 4, Math.min(0.09, dur * 0.3), peak * 0.28, 0.002);
    this._blip(dest, t, 'triangle', f * 2, f * 2, dur * 0.5, peak * 0.12, 0.004);
  }

  _wood(dest, t, f, peak) {
    this._blip(dest, t, 'sine', f * 1.04, f, 0.07, peak, 0.001);
    this._blip(dest, t, 'sine', f * 2.63, f * 2.6, 0.035, peak * 0.4, 0.001);
    this._nz(dest, t, 'bandpass', f * 1.8, f * 1.8, 2.5, peak * 0.5, 0.001, 0.025);
  }

  _brick(dest, t, f, peak) {
    this._nz(dest, t, 'bandpass', f, f * 0.9, 5, peak * 0.9, 0.0008, 0.022);
    this._blip(dest, t, 'triangle', f * 0.5, f * 0.46, 0.02, peak * 0.35, 0.0008);
    this._nz(dest, t, 'highpass', 5000, 5000, 0.7, peak * 0.2, 0.0005, 0.01);
  }

  _cupHit(dest, t, f, peak) {
    this._nz(dest, t, 'bandpass', f, f * 0.8, 5, peak, 0.001, 0.06);
    this._blip(dest, t, 'sine', f * 0.62, f * 0.42, 0.06, peak * 0.5, 0.001);
  }

  _ballHit(dest, t, f, peak) {
    const g = this._g(dest, 0);
    const o = this._o(g, 'sine', f, t, t + 0.16);
    o.frequency.setValueAtTime(f * 0.7, t);
    o.frequency.exponentialRampToValueAtTime(f * 1.25, t + 0.018);
    o.frequency.exponentialRampToValueAtTime(f * 0.8, t + 0.12);
    this._perc(g.gain, t, peak, 0.002, 0.11);
    this._nz(dest, t, 'bandpass', f * 3, f * 3, 1.5, peak * 0.25, 0.001, 0.02);
  }

  _squeal(dest, t, dur, f, peak) {
    const g = this._g(dest, 0);
    const bp = this._f(g, 'bandpass', f * 2, 9);
    const s = this._o(bp, 'sawtooth', f, t, t + dur + 0.05);
    s.frequency.setValueAtTime(f * 1.12, t);
    s.frequency.linearRampToValueAtTime(f * 0.92, t + dur);
    this._lfo([s.frequency, bp.frequency], 9 + rnd(3), f * 0.05, t, t + dur + 0.05);
    const ng = this._g(bp, 0.6);
    this._n(ng, t, t + dur + 0.05, 1.4);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.04);
    g.gain.linearRampToValueAtTime(peak * 0.8, t + dur * 0.7);
    g.gain.linearRampToValueAtTime(0, t + dur);
  }

  // a crowd of toys: noise formants + little "yaay" voices + whistles + claps
  _cheer(o, t, dur, peak) {
    const B = [750, 1250, 2400], V = [0.5, 0.42, 0.22];
    for (let i = 0; i < 3; i++) {
      const g = this._g(o, 0), bp = this._f(g, 'bandpass', B[i], 1.1 + i * 0.5);
      this._n(bp, t, t + dur + 0.1, 0.8 + i * 0.25);
      const fr = bp.frequency, steps = Math.ceil(dur / 0.18);
      fr.setValueAtTime(B[i], t);
      for (let k = 1; k <= steps; k++) fr.linearRampToValueAtTime(B[i] * rnd(0.8, 1.3), t + k * 0.18);
      const v = peak * V[i];
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(v, t + dur * 0.15);
      g.gain.linearRampToValueAtTime(v * 0.8, t + dur * 0.6);
      g.gain.linearRampToValueAtTime(0, t + dur);
    }
    const nv = Math.round(3 + dur * 2.2);
    for (let i = 0; i < nv; i++) {
      const tt = t + rnd(0, dur * 0.45), d = rnd(0.45, 0.9) * Math.min(1, dur / 1.2), f0 = rnd(300, 520);
      const g = this._g(o, 0);
      const f1 = this._f(g, 'bandpass', 800, 5), f2 = this._f(g, 'bandpass', 2300, 6);
      const s = this._o(f1, 'sawtooth', f0, tt, tt + d + 0.05);
      s.connect(f2);
      s.frequency.setValueAtTime(f0 * 0.85, tt);
      s.frequency.linearRampToValueAtTime(f0 * 1.2, tt + d * 0.35);
      s.frequency.linearRampToValueAtTime(f0, tt + d);
      f1.frequency.setValueAtTime(380, tt);
      f1.frequency.linearRampToValueAtTime(820, tt + d * 0.3);
      f1.frequency.linearRampToValueAtTime(420, tt + d);
      f2.frequency.setValueAtTime(2300, tt);
      f2.frequency.linearRampToValueAtTime(1900, tt + d * 0.3);
      f2.frequency.linearRampToValueAtTime(2600, tt + d);
      this._lfo([s.frequency], rnd(5, 7), f0 * 0.02, tt, tt + d + 0.05);
      const v = peak * rnd(0.12, 0.22);
      g.gain.setValueAtTime(0, tt);
      g.gain.linearRampToValueAtTime(v, tt + d * 0.2);
      g.gain.linearRampToValueAtTime(v * 0.7, tt + d * 0.7);
      g.gain.linearRampToValueAtTime(0, tt + d);
    }
    const nw = Math.max(1, Math.round(dur * 1.1));
    for (let i = 0; i < nw; i++) {
      const tt = t + rnd(0.05, dur * 0.7), f = rnd(1700, 2300);
      const g = this._g(o, 0), w = this._o(g, 'sine', f, tt, tt + 0.5);
      w.frequency.setValueAtTime(f, tt);
      w.frequency.exponentialRampToValueAtTime(f * 1.5, tt + 0.13);
      w.frequency.exponentialRampToValueAtTime(f * 1.2, tt + 0.42);
      this._lfo([w.frequency], 19, 30, tt, tt + 0.5);
      const v = peak * 0.07;
      g.gain.setValueAtTime(0, tt);
      g.gain.linearRampToValueAtTime(v, tt + 0.03);
      g.gain.linearRampToValueAtTime(v * 0.6, tt + 0.3);
      g.gain.linearRampToValueAtTime(0, tt + 0.45);
    }
    const nc = Math.round(dur * 14);
    for (let i = 0; i < nc; i++) {
      const f = rnd(1000, 1900);
      this._nz(o, t + rnd(0, dur * 0.95), 'bandpass', f, f, 1.5, peak * rnd(0.06, 0.16), 0.001, 0.016);
    }
  }

  // n hits spread over `spread` seconds with decreasing density, fanned across the stereo field
  _scatter(o, t, c, dur, n, spread, pow, hit) {
    const L = this._scope(this.sfx, t, t + dur, c.gain, clamp(c.pan - 0.45, -1, 1));
    const R = this._scope(this.sfx, t, t + dur, c.gain, clamp(c.pan + 0.45, -1, 1));
    const outs = [o, L, R];
    for (let i = 0; i < n; i++) {
      const u = i / n;
      hit(outs[i % 3], t + spread * Math.pow(u, pow) + rnd(0.03), 1 - u, i);
    }
  }

  // ---- drums

  _kick(d, t, g) {
    const o = this._scope(d, t, t + 0.34, g);
    const a = this._g(o, 0), osc = this._o(a, 'sine', 165, t, t + 0.33);
    osc.frequency.setValueAtTime(165, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.09);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.3);
    this._perc(a.gain, t, 0.95, 0.002, 0.26);
    this._nz(o, t, 'highpass', 1800, 1800, 0.7, 0.22, 0.0008, 0.012);
  }

  _snare(d, t, g) {
    const o = this._scope(d, t, t + 0.24, g);
    this._nz(o, t, 'bandpass', 2100, 1700, 0.7, 0.5, 0.001, 0.15);
    this._nz(o, t, 'highpass', 5200, 5200, 0.7, 0.22, 0.001, 0.1);
    this._blip(o, t, 'triangle', 230, 175, 0.09, 0.4, 0.001);
  }

  _clap(d, t, g) {
    const o = this._scope(d, t, t + 0.25, g);
    for (let i = 0; i < 3; i++) this._nz(o, t + i * 0.011, 'bandpass', 1350, 1350, 1.4, 0.4, 0.001, i === 2 ? 0.13 : 0.012);
  }

  _hat(d, t, g, open) {
    const o = this._scope(d, t, t + (open ? 0.26 : 0.08), g);
    this._nz(o, t, 'highpass', 7800, 7800, 0.8, 0.2, 0.001, open ? 0.2 : 0.035, 1.3);
  }

  _crash(d, t, g) {
    const o = this._scope(d, t, t + 1.9, g);
    this._nz(o, t, 'highpass', 5200, 3800, 0.6, 0.3, 0.002, 1.7, 1.2);
    this._nz(o, t, 'bandpass', 9000, 7000, 0.9, 0.18, 0.002, 1.1, 1.5);
  }

  _tom(d, t, f, g) {
    const o = this._scope(d, t, t + 0.3, g);
    this._blip(o, t, 'sine', f * 1.5, f, 0.2, 0.6, 0.002);
    this._nz(o, t, 'lowpass', 900, 900, 0.7, 0.12, 0.001, 0.03);
  }

  _boom(d, t, g) {
    const o = this._scope(d, t, t + 1.5, g);
    this._blip(o, t, 'sine', 95, 32, 1.3, 0.8, 0.004);
    this._nz(o, t, 'lowpass', 500, 120, 0.7, 0.3, 0.003, 0.5);
  }

  _thump(d, t, g) {
    const o = this._scope(d, t, t + 0.4, g);
    this._blip(o, t, 'sine', 78, 40, 0.3, 0.8, 0.004);
  }

  _timp(d, t, midi, g) {
    const f = mtof(midi), o = this._scope(d, t, t + 0.8, g);
    this._blip(o, t, 'sine', f * 1.35, f, 0.6, 0.8, 0.003);
    this._blip(o, t, 'sine', f * 2.02, f * 1.5, 0.25, 0.25, 0.003);
    this._nz(o, t, 'lowpass', 600, 200, 0.7, 0.3, 0.002, 0.08);
  }

  // ---- pitched

  _bass(d, t, midi, dur, g, bright = 1) {
    const f = mtof(midi), o = this._scope(d, t, t + dur + 0.12, g);
    const a = this._g(o, 0), lp = this._f(a, 'lowpass', 220, 7);
    lp.frequency.setValueAtTime(220, t);
    lp.frequency.exponentialRampToValueAtTime(220 + 1500 * bright, t + 0.012);
    lp.frequency.exponentialRampToValueAtTime(260, t + Math.max(0.03, Math.min(dur, 0.22)));
    const end = t + dur + 0.1;
    this._o(lp, 'sawtooth', f, t, end);
    this._o(lp, 'sawtooth', f, t, end, 10);
    const hi = this._g(lp, 0.25);
    this._o(hi, 'square', f * 2, t, end);
    const sub = this._g(a, 0.6);
    this._o(sub, 'sine', f, t, end);
    this._ar(a.gain, t, 0.5, 0.004, dur, 0.06);
  }

  _stab(d, t, midis, dur, g, long = false) {
    const o = this._scope(d, t, t + dur + 0.22, g);
    const a = this._g(o, 0), lp = this._f(a, 'lowpass', 700, 2);
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.exponentialRampToValueAtTime(5200, t + 0.015);
    lp.frequency.exponentialRampToValueAtTime(long ? 1400 : 900, t + (long ? dur : 0.12));
    for (const m of midis) {
      const f = mtof(m);
      this._o(lp, 'sawtooth', f, t, t + dur + 0.18, -8);
      this._o(lp, 'sawtooth', f, t, t + dur + 0.18, 8);
    }
    this._ar(a.gain, t, 0.16, 0.004, dur, long ? 0.15 : 0.05);
  }

  _pluck(d, t, midi, dur, g, pan = 0) {
    const f = mtof(midi), o = this._scope(d, t, t + dur + 0.12, g, pan);
    const a = this._g(o, 0), lp = this._f(a, 'lowpass', 4200, 3);
    this._exp(lp.frequency, t, 4200, 700, dur);
    this._o(lp, 'square', f, t, t + dur + 0.1);
    const up = this._g(lp, 0.4);
    this._o(up, 'sawtooth', f * 2, t, t + dur + 0.1, 5);
    this._perc(a.gain, t, 0.3, 0.003, dur);
  }

  _lead(d, t, midi, dur, g) {
    const f = mtof(midi), o = this._scope(d, t, t + dur + 0.16, g);
    const a = this._g(o, 0), lp = this._f(a, 'lowpass', 900, 2.5);
    lp.frequency.setValueAtTime(900, t);
    lp.frequency.exponentialRampToValueAtTime(4200, t + 0.03);
    lp.frequency.exponentialRampToValueAtTime(2200, t + 0.03 + Math.max(0.06, dur));
    const end = t + dur + 0.12;
    const o1 = this._o(lp, 'sawtooth', f, t, end, -6);
    const sq = this._g(lp, 0.5);
    const o2 = this._o(sq, 'square', f, t, end, 7);
    if (dur > 0.22) this._lfo([o1.frequency, o2.frequency], 5.8, f * 0.006, t + 0.12, end);
    this._ar(a.gain, t, 0.5, 0.012, dur, 0.07);
  }

  _pad(d, t, midis, dur, g) {
    const o = this._scope(d, t, t + dur + 0.9, g);
    const a = this._g(o, 0), lp = this._f(a, 'lowpass', 1700, 0.7);
    const end = t + dur + 0.85;
    for (const m of midis) {
      const f = mtof(m);
      this._o(lp, 'triangle', f, t, end, -5);
      const h = this._g(lp, 0.35);
      this._o(h, 'sine', f * 2, t, end, 4);
    }
    const at = Math.min(0.5, dur * 0.4);
    a.gain.setValueAtTime(0, t);
    a.gain.linearRampToValueAtTime(0.14, t + at);
    a.gain.setValueAtTime(0.14, t + dur);
    a.gain.linearRampToValueAtTime(0, t + dur + 0.75);
  }

  _brass(d, t, midi, dur, g, pan = 0) {
    const f = mtof(midi), o = this._scope(d, t, t + dur + 0.2, g, pan);
    const a = this._g(o, 0), lp = this._f(a, 'lowpass', 450, 1.6);
    lp.frequency.setValueAtTime(450, t);
    lp.frequency.linearRampToValueAtTime(Math.min(9000, 900 + f * 4.5), t + 0.05);
    lp.frequency.linearRampToValueAtTime(Math.min(6000, 700 + f * 2.6), t + 0.05 + Math.max(0.05, dur * 0.6));
    const end = t + dur + 0.15;
    const o1 = this._o(lp, 'sawtooth', f, t, end, -7), o2 = this._o(lp, 'sawtooth', f, t, end, 7);
    if (dur > 0.3) this._lfo([o1.frequency, o2.frequency], 5.4, f * 0.005, t + 0.18, end);
    this._ar(a.gain, t, 0.3, 0.028, dur, 0.09);
  }

  _riser(d, t, dur, g) {
    const o = this._scope(d, t, t + dur + 0.1, g);
    const a = this._g(o, 0), bp = this._f(a, 'bandpass', 300, 1.2);
    this._exp(bp.frequency, t, 300, 7000, dur);
    this._n(bp, t, t + dur + 0.05);
    a.gain.setValueAtTime(0, t);
    a.gain.linearRampToValueAtTime(0.05, t + dur * 0.3);
    a.gain.exponentialRampToValueAtTime(0.4, t + dur);
    a.gain.linearRampToValueAtTime(0, t + dur + 0.04);
    const b = this._g(o, 0), lp = this._f(b, 'lowpass', 2500, 1);
    const s = this._o(lp, 'sawtooth', 110, t, t + dur + 0.05);
    this._exp(s.frequency, t, 110, 880, dur);
    b.gain.setValueAtTime(0, t);
    b.gain.linearRampToValueAtTime(0.1, t + dur);
    b.gain.linearRampToValueAtTime(0, t + dur + 0.04);
  }

  _drone(d, t, dur, midi) {
    const f = mtof(midi), o = this._scope(d, t, t + dur + 0.1, 1);
    const a = this._g(o, 0), lp = this._f(a, 'lowpass', 240, 3);
    this._lfo([lp.frequency], 0.7, 70, t, t + dur + 0.05);
    this._o(lp, 'sawtooth', f, t, t + dur + 0.05);
    this._o(lp, 'sawtooth', f, t, t + dur + 0.05, 12);
    const fifth = this._g(lp, 0.4);
    this._o(fifth, 'sawtooth', f * 1.5, t, t + dur + 0.05);
    const at = Math.min(1, dur * 0.5);
    a.gain.setValueAtTime(0, t);
    a.gain.linearRampToValueAtTime(0.3, t + at);
    a.gain.setValueAtTime(0.3, t + Math.max(at, dur - 0.02));
    a.gain.linearRampToValueAtTime(0, t + dur + 0.04);
  }

  // ------------------------------------------------------------------ music scheduler

  _startTimer() {
    if (this._timer) return;
    this._lastTick = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    this._timer = setInterval(() => this._tick(), 25);
  }

  _tick() {
    const m = this._m;
    if (!m || !this._ready) return;
    const now = this.ctx.currentTime;
    const ms = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const dtTick = (ms - this._lastTick) / 1000;
    this._lastTick = ms;
    if (dtTick > 0) this._tickAvg = clamp(lerp(this._tickAvg, dtTick, 0.3), 0.02, 2);
    // hidden pages throttle timers to ~1 Hz: look further ahead when ticks get sparse
    const ahead = Math.max(0.12, this._tickAvg * 1.6 + 0.05);
    const sd = m.sd;
    let tStep = m.start + m.step * sd;
    if (tStep < now - 0.02) {
      m.step = Math.ceil((now + 0.01 - m.start) / sd);
      tStep = m.start + m.step * sd;
    }
    let guard = 0;
    while (tStep < now + ahead && guard++ < 96) {
      try {
        if (m.kind === 'race') this._stepRace(m, m.step, tStep);
        else if (m.kind === 'garage') this._stepGarage(m, m.step, tStep);
        else this._stepVictory(m, m.step, tStep);
      } catch (e) { /* never let one bad note stop the music */ }
      m.step++;
      tStep = m.start + m.step * sd;
    }
  }

  _applyIntensity() {
    const m = this._m;
    if (!m || !this._ready) return;
    const x = this._intensity;
    const f = m.kind === 'race' ? 3000 * Math.pow(2, x * 2.8) : m.kind === 'garage' ? 9000 : 20000;
    m.f.frequency.setTargetAtTime(Math.min(20000, f), this.ctx.currentTime, 0.2);
  }

  _stepRace(m, step, t) {
    const d = m.f, sd = m.sd, x = this._intensity;

    if (step < 0) {                                       // ---- tension pre-roll before GO
      const n = -step;
      if (!m.pre) {
        m.pre = true;
        this._riser(d, t, n * sd, 0.5);
        this._drone(d, t, n * sd, 38);
      }
      if (n % 4 === 0) this._thump(d, t, 0.35 + 0.5 * (1 - Math.min(1, n / 48)));
      if (n % 2 === 0) this._hat(d, t, 0.25 + 0.5 * (1 - Math.min(1, n / 32)), false);
      if (n <= 8) this._snare(d, t, 0.15 + 0.07 * (8 - n));
      return;
    }

    const bar = Math.floor(step / 16), s = step % 16;
    // 0 intro (0–6 s) · 1 groove A · 2 groove B · 3 breakdown + riser (17–20.5 s) · 4 climax (loops)
    const sec = bar < 4 ? 0 : bar < 8 ? 1 : bar < 11 ? 2 : bar < 13 ? 3 : 4;
    const ci = sec === 3 ? (bar === 11 ? 1 : 3) : sec === 4 ? (bar - 13) % 4 : bar % 4;
    const ch = RACE_CH[ci];
    const hatG = 0.55 + 0.6 * x, arpG = 0.45 + 0.8 * x, leadG = 0.7 + 0.4 * x;

    // ---- section hits
    if (s === 0) {
      if (bar === 0) {
        this._crash(d, t, 0.9);
        this._boom(d, t, 0.9);
        this._stab(d, t, [ch.tones[0] - 12, ch.tones[0], ch.tones[1], ch.tones[2], ch.tones[0] + 12], sd * 12, 0.5, true);
      } else if (bar === 4 || bar === 8) {
        this._crash(d, t, 0.6);
      } else if (bar === 11) {
        this._crash(d, t, 0.7);
        this._boom(d, t, 0.8);
        this._riser(d, t, sd * 31, 0.6);
      } else if (sec === 4 && ci === 0) {
        this._crash(d, t, 0.85);
        this._boom(d, t, bar === 13 ? 1 : 0.5);
      }
      if (sec === 3) this._pad(d, t, [ch.tones[0] - 12, ch.tones[0], ch.tones[1], ch.tones[2]], sd * 16, 1.4);
    }

    // ---- drums
    if (sec !== 3) {
      const four = s % 4 === 0;
      if (four || (sec >= 2 && s === 14) || (sec === 1 && (bar & 1) && s === 10)) this._kick(d, t, four ? 1 : 0.8);
      if ((s === 4 || s === 12) && bar >= 1) {
        this._snare(d, t, 0.9);
        if (sec >= 2) this._clap(d, t, 0.6);
      }
      if (sec <= 1) {
        if (s % 2 === 0) this._hat(d, t, 0.8 * hatG, false);
        else if (sec === 1 && x > 0.5) this._hat(d, t, 0.35 * hatG, false);
      } else {
        this._hat(d, t, (s % 2 === 0 ? 0.8 : 0.5) * hatG, sec === 4 && s % 4 === 2);
      }
      if ((bar === 3 || bar === 10 || (sec === 4 && ci === 3)) && s >= 12) {
        this._snare(d, t, 0.45 + 0.12 * (s - 12));
        this._tom(d, t, TOMS[s - 12], 0.6);
      }
    } else {
      const k = (bar - 11) * 16 + s;                      // 0..31: the build
      const g = 0.12 + 0.6 * (k / 31);
      const gap = bar === 12 && s === 15;                 // a breath before the drop
      if (!gap && (bar === 12 || s % 2 === 0)) this._snare(d, t, g);
      if (bar === 12 && s >= 12 && !gap) this._snare(d, t + sd * 0.5, g);
      if (bar === 12 && s % 4 === 0) this._kick(d, t, 0.5 + 0.12 * (s / 4));
      if (bar === 12 && s >= 12 && !gap) this._tom(d, t, TOMS[s - 12], 0.7);
      if (s % 2 === 0) this._hat(d, t, 0.4 * hatG, false);
      if (s % 2 === 0) this._bell(d, t, mtof(ch.tones[(s / 2) % 3] + 24), 0.3, 0.07 + 0.003 * k);
    }

    // ---- bass
    const r = ch.root;
    if (sec <= 1) {
      if (s % 2 === 0) {
        const up = sec === 1 ? (s === 4 || s === 12 ? 12 : s === 14 ? 7 : 0) : (s === 6 || s === 14 ? 12 : 0);
        this._bass(d, t, r + up, sd * 1.7, 0.75);
      }
    } else if (sec === 2 || sec === 4) {                  // gallop
      if (s % 4 !== 1) this._bass(d, t, r + (s === 4 || s === 12 ? 12 : s === 15 ? 7 : 0), sd * (s % 4 === 0 ? 1.6 : 0.9), 0.8);
    } else if (bar === 11) {
      if (s === 0) this._bass(d, t, r, sd * 15, 0.5, 0.3);
    } else if (s % 2 === 0) {
      this._bass(d, t, r, sd * 1.6, 0.4 + 0.03 * s);
    }

    // ---- chord stabs
    if ((sec === 0 && bar >= 2) || sec === 1 || sec === 2 || sec === 4) {
      if (s === 0 || s === 3 || s === 6 || s === 10 || s === 13 || (sec === 4 && s === 8)) {
        this._stab(d, t, ch.tones, sd * 1.1, sec === 4 ? 0.5 : 0.4);
      }
    }

    // ---- arpeggio
    if (sec >= 1) {
      const ext = [ch.tones[0], ch.tones[1], ch.tones[2], ch.tones[0] + 12, ch.tones[1] + 12];
      const note = ext[RACE_ARP[s]] + 12 + (sec === 4 ? 12 : 0);
      this._pluck(d, t, note, sd * 0.9, (sec >= 3 ? 0.3 : 0.2) * arpG, (s & 1) ? 0.45 : -0.45);
    }

    // ---- hook: saw lead doubled by a toy xylophone
    if (sec !== 3) {
      for (const [hs, hm, hl] of RACE_HOOK[ci]) {
        if (hs !== s) continue;
        const dur = sd * hl * 0.92;
        if (sec === 0) {
          if (bar >= 2) this._bell(d, t, mtof(hm + 12), 0.5, 0.2);
        } else if (sec === 1) {
          this._lead(d, t, hm, dur, 0.3 * leadG);
          this._bell(d, t, mtof(hm + 12), 0.4, 0.13);
        } else if (sec === 2) {
          this._lead(d, t, hm + 12, dur, 0.28 * leadG);
          this._lead(d, t, hm, dur, 0.14 * leadG);
          this._bell(d, t, mtof(hm + 12), 0.4, 0.14);
        } else {
          this._lead(d, t, hm + 12, dur, 0.3 * leadG);
          this._lead(d, t, hm, dur, 0.17 * leadG);
          this._bell(d, t, mtof(hm + 12), 0.4, 0.12);
          this._bell(d, t, mtof(hm + 24), 0.35, 0.09);
        }
      }
    }
  }

  _stepGarage(m, step, t) {
    const d = m.f, sd = m.sd;
    const bar = ((Math.floor(step / 16) % 8) + 8) % 8, s = ((step % 16) + 16) % 16;
    const ch = GAR_CH[bar % 4];
    const hum = rnd(0.85, 1.1);
    if (s === 0) {
      this._pad(d, t, ch.tones, sd * 16, 0.5);
      this._marimba(d, t, mtof(ch.root), 0.9, 0.5);
    }
    if (s === 8) this._marimba(d, t, mtof(ch.root + 7), 0.7, 0.3);
    if (s % 2 === 0 && s !== 0) {
      const o = this._scope(d, t, t + 0.6, 1, (s % 4 === 0) ? -0.3 : 0.3);
      this._marimba(o, t, mtof(ch.tones[(s / 2) % 4]), 0.5, 0.13 * hum);
    }
    if (s === 4 || s === 12) this._hat(d, t, 0.12, false);
    for (const [ms, mm] of GAR_MEL[bar]) {
      if (ms === s) {
        const o = this._scope(d, t, t + 1.3, 1, rnd(-0.2, 0.2));
        this._bell(o, t, mtof(mm), 1.2, 0.2 * hum);
      }
    }
  }

  _stepVictory(m, step, t) {
    const d = m.f, sd = m.sd;
    const bar = ((Math.floor(step / 16) % 4) + 4) % 4, s = ((step % 16) + 16) % 16;
    const ch = VIC_CH[bar];
    if (s === 0 && bar === 0) this._crash(d, t, 0.6);
    if (s === 0) { this._timp(d, t, ch.root, 0.8); this._bass(d, t, ch.root, sd * 3.5, 0.6, 0.4); }
    if (s === 8) { this._timp(d, t, ch.root + 7, 0.55); this._bass(d, t, ch.root + 7, sd * 3.5, 0.5, 0.4); }
    if (s === 14 && bar === 3) this._timp(d, t, ch.root + 7, 0.5);
    if (s === 4 || s === 12) {                           // oom-pah brass section + claps
      for (const tn of ch.tones) this._brass(d, t, tn, sd * 1.4, 0.34, tn % 2 ? 0.25 : -0.25);
      this._clap(d, t, 0.4);
    }
    if (VIC_SNARE[s] > 0) this._snare(d, t, VIC_SNARE[s] * 0.7);
    if (s % 2 === 0) this._bell(d, t, mtof(ch.tones[(s / 2) % 3] + 24), 0.35, 0.09);
    for (const [ms, mm, ml] of VIC_MEL[bar]) {
      if (ms !== s) continue;
      const dur = sd * ml * 0.9;
      this._brass(d, t, mm, dur, 1.0, -0.15);
      this._brass(d, t, chordBelow(mm, ch.tones), dur, 0.7, 0.2);
      this._bell(d, t, mtof(mm + 12), 0.5, 0.08);
    }
  }

  // ------------------------------------------------------------------ engines

  _makeEngine(i) {
    const ctx = this.ctx, t = ctx.currentTime, e = {};
    const run = (dest, type, f) => {
      const o = ctx.createOscillator();
      o.type = type; o.frequency.value = f; o.connect(dest); o.start(t);
      return o;
    };
    e.pan = ctx.createStereoPanner();
    e.pan.connect(this.eng);
    e.out = this._g(e.pan, 0);
    e.am = this._g(e.out, 0.8);
    e.lp = this._f(e.am, 'lowpass', 600, 2 + this._engVoice[i].growl * 3);
    e.g1 = this._g(e.lp, 0.2); e.o1 = run(e.g1, 'sawtooth', 100);
    e.g2 = this._g(e.lp, 0.1); e.o2 = run(e.g2, 'square', 100.7);
    e.gs = this._g(e.lp, 0.2); e.sub = run(e.gs, 'sine', 50);
    e.gw = this._g(e.am, 0); e.wh = run(e.gw, 'triangle', 400);       // electric whine
    e.lfoG = ctx.createGain(); e.lfoG.gain.value = 0.2; e.lfoG.connect(e.am.gain);
    e.lfo = run(e.lfoG, 'sine', 18);                                  // low-rpm putter
    // boost layer: noise roar + turbo whistle
    e.gb = this._g(e.out, 0);
    e.bp = this._f(e.gb, 'bandpass', 1200, 1.2);
    e.nz = ctx.createBufferSource();
    e.nz.buffer = this._noiseBuf; e.nz.loop = true; e.nz.connect(e.bp); e.nz.start(t, i * 0.7);
    e.gwh = this._g(e.out, 0);
    e.whi = run(e.gwh, 'sine', 1800);
    return e;
  }

  _applyEngine(i, force) {
    const e = this._eng[i];
    if (!e || !this._ready) return;
    const now = this.ctx.currentTime;
    if (!force && now - this._engT[i] < 0.03) return;                 // ~30 Hz is plenty
    this._engT[i] = now;
    const L = this._engLast[i], V = this._engVoice[i], tc = 0.06;
    const set = (p, v) => p.setTargetAtTime(v, now, tc);
    const rpm = L.rpm, boost = L.boost, growl = V.growl, tp = this._tsPitch;
    const f = lerp(165, 92, growl) * (0.55 + rpm * 1.1) * V.pitch * (L.air ? 1.25 : 1) * (1 + boost * 0.08) * tp;
    set(e.o1.frequency, f);
    set(e.o2.frequency, f * 1.007);
    set(e.sub.frequency, f * 0.5);
    set(e.wh.frequency, f * 4.02);
    set(e.lp.frequency, clamp((420 + rpm * 2400 + boost * 900) * lerp(1.25, 0.7, growl) * (0.55 + 0.45 * tp), 120, 12000));
    set(e.g1.gain, 0.2 * (1 - 0.35 * growl));
    set(e.g2.gain, 0.06 + 0.12 * growl);
    set(e.gs.gain, 0.1 + 0.3 * growl);
    set(e.gw.gain, 0.06 * (1 - 0.75 * growl) * Math.pow(Math.min(1.3, rpm), 1.5));
    const depth = clamp(0.32 - rpm * 0.3, 0.04, 0.32);
    set(e.am.gain, 1 - depth);
    set(e.lfoG.gain, depth);
    set(e.lfo.frequency, (13 + rpm * 34) * tp);
    set(e.out.gain, L.gain <= 0.001 ? 0 : L.gain * (0.45 + 0.55 * Math.min(1, rpm * 1.3)));
    set(e.pan.pan, L.pan);
    set(e.gb.gain, boost * 0.4);
    set(e.bp.frequency, 800 + boost * 1900 + rpm * 500);
    set(e.gwh.gain, boost * 0.045);
    set(e.whi.frequency, (1500 + boost * 1500 + rpm * 600) * tp);
  }

  // ------------------------------------------------------------------ one-shots

  _defineSfx() {
    const S = Object.create(null);
    // def(name, tail-inclusive duration, level, max plays per 30 ms, recipe(out, t, pitch, {gain, pan}))
    const def = (name, dur, gain, max, fn) => { S[name] = { dur, gain, max, fn }; };

    // ---------------- UI
    def('click', 0.1, 0.5, 3, (o, t, p) => {
      this._blip(o, t, 'sine', 1500 * p, 1050 * p, 0.035, 0.4, 0.001);
      this._nz(o, t, 'highpass', 4000, 4000, 0.7, 0.12, 0.0005, 0.012);
    });
    def('tick', 0.08, 0.5, 3, (o, t, p) => {
      this._blip(o, t, 'sine', 2600 * p, 2400 * p, 0.014, 0.35, 0.0008);
      this._nz(o, t, 'bandpass', 3400 * p, 3400 * p, 3, 0.3, 0.0005, 0.012);
    });
    def('stat', 0.14, 0.45, 4, (o, t, p) => {
      this._blip(o, t, 'sine', 880 * p, 880 * p, 0.07, 0.35, 0.002);
      this._blip(o, t, 'triangle', 1760 * p, 1760 * p, 0.035, 0.12, 0.002);
    });
    def('drop', 0.35, 0.8, 2, (o, t, p) => {
      this._blip(o, t, 'sine', 150 * p, 58 * p, 0.16, 0.6, 0.003);
      this._nz(o, t, 'bandpass', 900, 500, 0.8, 0.3, 0.002, 0.07);
      this._nz(o, t + 0.015, 'highpass', 2500, 2500, 0.7, 0.08, 0.004, 0.09);
    });
    def('ready', 1.0, 0.6, 2, (o, t, p) => {
      this._bell(o, t, 1318.5 * p, 0.5, 0.3);
      this._bell(o, t + 0.09, 1760 * p, 0.6, 0.3);
      this._bell(o, t + 0.18, 2637 * p, 0.7, 0.2);
    });
    def('scan', 2.7, 0.6, 1, (o, t, p) => {
      const trem = this._g(o, 0.72);
      this._lfo([trem.gain], 13, 0.28, t, t + 2.1);
      const g = this._g(trem, 0), bp = this._f(g, 'bandpass', 400, 5);
      this._exp(bp.frequency, t, 400, 5200, 2.0);
      const a = this._o(bp, 'sawtooth', 110 * p, t, t + 2.1), b = this._o(bp, 'sawtooth', 221 * p, t, t + 2.1);
      this._exp(a.frequency, t, 110 * p, 880 * p, 2.0);
      this._exp(b.frequency, t, 221 * p, 1771 * p, 2.0);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.5, t + 0.15);
      g.gain.setValueAtTime(0.5, t + 1.85);
      g.gain.linearRampToValueAtTime(0, t + 2.05);
      for (let i = 0; i < 16; i++) {
        const f = (1700 + i * 200) * p * rnd(0.97, 1.03);
        this._blip(o, t + 0.1 + i * 0.115 + rnd(0.02), 'sine', f, f, 0.09, 0.07, 0.002);
      }
      this._nz(o, t, 'highpass', 3000, 9000, 0.7, 0.05, 1.5, 0.5);
      this._bell(o, t + 2.0, 2093 * p, 0.55, 0.3);
    });
    def('reveal', 1.7, 0.7, 1, (o, t, p) => {
      [72, 76, 79, 84, 88, 91].forEach((m, i) => this._bell(o, t + i * 0.07, mtof(m) * p, 0.7, 0.24));
      const g = this._g(o, 0), bp = this._f(g, 'bandpass', 400, 1.3);
      this._n(bp, t, t + 0.75);
      this._exp(bp.frequency, t, 400, 3600, 0.6);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.28, t + 0.35);
      g.gain.linearRampToValueAtTime(0, t + 0.7);
      for (let i = 0; i < 12; i++) {
        const f = rnd(3000, 7000);
        this._blip(o, t + 0.4 + rnd(0.8), 'sine', f, f, 0.12, 0.05, 0.002);
      }
      [84, 88, 91].forEach((m) => this._bell(o, t + 0.45, mtof(m) * p * 1.003, 1.0, 0.12));
      this._blip(o, t, 'sine', 180, 520, 0.4, 0.15, 0.05);              // the "inflating" woop
    });

    // ---------------- race
    def('beep', 0.35, 0.6, 2, (o, t, p) => {
      const g = this._g(o, 0);
      this._o(g, 'sine', 880 * p, t, t + 0.25);
      const g2 = this._g(g, 0.35); this._o(g2, 'triangle', 880 * p, t, t + 0.25, 4);
      const g3 = this._g(g, 0.12); this._o(g3, 'sine', 1760 * p, t, t + 0.25);
      this._ar(g.gain, t, 0.5, 0.004, 0.14, 0.06);
    });
    def('go', 1.1, 0.75, 1, (o, t, p) => {
      const g = this._g(o, 0), f = 1318.5 * p;
      this._o(g, 'sine', f, t, t + 0.8);
      const a = this._g(g, 0.5); this._o(a, 'triangle', f, t, t + 0.8, 9);
      const b = this._g(g, 0.22); this._o(b, 'sine', f * 2, t, t + 0.8);
      const c = this._g(g, 0.18); this._o(c, 'sine', f * 1.5, t, t + 0.8);
      this._ar(g.gain, t, 0.45, 0.005, 0.5, 0.22);
      this._nz(o, t, 'highpass', 2500, 6000, 0.7, 0.3, 0.002, 0.25);
      this._blip(o, t, 'sine', 110, 42, 0.5, 0.6, 0.003);
    });
    def('whoosh', 0.65, 0.7, 2, (o, t, p) => {
      const g = this._g(o, 0), bp = this._f(g, 'bandpass', 350 * p, 1.4);
      this._n(bp, t, t + 0.55, rnd(0.9, 1.2));
      bp.frequency.setValueAtTime(350 * p, t);
      bp.frequency.exponentialRampToValueAtTime(2600 * p, t + 0.2);
      bp.frequency.exponentialRampToValueAtTime(550 * p, t + 0.5);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.6, t + 0.18);
      g.gain.linearRampToValueAtTime(0, t + 0.5);
    });
    def('boostpad', 0.9, 0.7, 2, (o, t, p) => {
      const g = this._g(o, 0), lp = this._f(g, 'lowpass', 400, 8);
      this._exp(lp.frequency, t, 400, 5200, 0.3);
      const a = this._o(lp, 'sawtooth', 180 * p, t, t + 0.5);
      this._exp(a.frequency, t, 180 * p, 1500 * p, 0.3);
      this._ar(g.gain, t, 0.3, 0.005, 0.28, 0.15);
      this._blip(o, t + 0.05, 'sine', 1200 * p, 3600 * p, 0.45, 0.1, 0.03);
      this._nz(o, t, 'highpass', 3000, 7000, 0.7, 0.22, 0.01, 0.4);
      this._blip(o, t, 'square', 90, 45, 0.12, 0.25, 0.002);
    });
    def('jump', 0.75, 0.7, 2, (o, t, p) => {
      const g = this._g(o, 0), bp = this._f(g, 'bandpass', 400 * p, 1.2);
      this._n(bp, t, t + 0.6);
      this._exp(bp.frequency, t, 400 * p, 3400 * p, 0.45);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.5, t + 0.3);
      g.gain.linearRampToValueAtTime(0, t + 0.55);
      this._blip(o, t, 'sine', 260 * p, 900 * p, 0.38, 0.14, 0.04);
      this._blip(o, t, 'sine', 120, 60, 0.1, 0.4, 0.002);
    });
    def('land', 0.7, 0.9, 2, (o, t, p) => {
      this._blip(o, t, 'sine', 130 * p, 42 * p, 0.3, 0.9, 0.002);
      this._nz(o, t, 'lowpass', 700, 180, 0.7, 0.55, 0.002, 0.14);
      for (let i = 0; i < 5; i++) this._brick(o, t + 0.03 + i * 0.035 + rnd(0.015), rnd(1400, 2600), 0.22 - i * 0.03);
      this._nz(o, t + 0.01, 'bandpass', 2400, 1600, 1, 0.14, 0.004, 0.12);
    });
    def('bump', 0.2, 0.75, 2, (o, t, p) => {
      this._nz(o, t, 'bandpass', 1300 * p, 1100 * p, 2, 0.6, 0.001, 0.03);
      this._blip(o, t, 'sine', 300 * p, 165 * p, 0.07, 0.55, 0.001);
      this._blip(o, t, 'triangle', 900 * p, 620 * p, 0.022, 0.25, 0.001);
    });
    def('spin', 0.9, 0.6, 1, (o, t, p) => {
      this._squeal(o, t, 0.7, 950 * p, 0.2);
      this._nz(o, t, 'bandpass', 700, 400, 0.8, 0.18, 0.05, 0.55);
    });
    def('skid', 0.45, 0.5, 2, (o, t, p) => {
      this._squeal(o, t, 0.3, 1100 * p * rnd(0.94, 1.06), 0.17);
    });
    def('overtake', 0.75, 0.6, 1, (o, t, p) => {
      const g = this._g(o, 0), hp = this._f(g, 'highpass', 2500, 0.8);
      this._n(hp, t, t + 0.25, 1.3);
      this._exp(hp.frequency, t, 2500, 7000, 0.2);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.3, t + 0.14);
      g.gain.linearRampToValueAtTime(0, t + 0.22);
      this._bell(o, t + 0.1, 1760 * p, 0.4, 0.22);
      this._bell(o, t + 0.17, 2637 * p, 0.45, 0.18);
    });

    // ---------------- destruction
    def('wood', 0.16, 0.8, 3, (o, t, p) => this._wood(o, t, rnd(520, 1500) * p, 0.6));
    def('brick', 0.1, 0.7, 3, (o, t, p) => this._brick(o, t, rnd(1900, 3300) * p, 0.6));
    def('cup', 0.18, 0.75, 3, (o, t, p) => this._cupHit(o, t, rnd(520, 860) * p, 0.6));
    def('ball', 0.25, 0.7, 3, (o, t, p) => this._ballHit(o, t, rnd(260, 520) * p, 0.55));
    def('marble', 0.28, 0.55, 3, (o, t, p) => {
      const f = rnd(3200, 5000) * p;
      this._blip(o, t, 'sine', f, f, 0.13, 0.3, 0.0008);
      this._blip(o, t, 'sine', f * 1.52, f * 1.52, 0.07, 0.15, 0.0008);
      this._blip(o, t, 'sine', f * 2.3, f * 2.3, 0.03, 0.08, 0.0008);
      this._nz(o, t, 'highpass', 6000, 6000, 0.7, 0.1, 0.0004, 0.006);
    });
    def('domino', 0.08, 0.6, 3, (o, t, p) => {
      const k = p * rnd(0.9, 1.1);
      this._nz(o, t, 'bandpass', 3600 * k, 3600 * k, 2.5, 0.5, 0.0005, 0.014);
      this._blip(o, t, 'sine', 2000 * k, 1700 * k, 0.012, 0.3, 0.0005);
      this._blip(o, t, 'sine', 700 * k, 640 * k, 0.02, 0.2, 0.0005);
    });
    def('rug', 0.28, 0.8, 2, (o, t, p) => {
      this._nz(o, t, 'lowpass', 220, 140, 0.7, 0.6, 0.004, 0.09);
      this._blip(o, t, 'sine', 95 * p, 60 * p, 0.12, 0.45, 0.004);
    });
    def('duck', 0.55, 0.65, 2, (o, t, p) => {
      const chirp = (tt, f0, f1, d, v) => {
        const g = this._g(o, 0), hp = this._f(g, 'highpass', 600, 0.7), bp = this._f(hp, 'bandpass', 1900 * p, 2.5);
        const a = this._o(bp, 'sawtooth', f0, tt, tt + d + 0.03);
        const sq = this._g(bp, 0.5), b = this._o(sq, 'square', f0 * 1.002, tt, tt + d + 0.03);
        for (const x of [a, b]) {
          x.frequency.setValueAtTime(f0, tt);
          x.frequency.exponentialRampToValueAtTime(f1, tt + d * 0.6);
          x.frequency.exponentialRampToValueAtTime(f1 * 0.9, tt + d);
        }
        this._lfo([a.frequency, b.frequency], 32, f0 * 0.03, tt, tt + d + 0.03);
        this._ar(g.gain, tt, v, 0.008, d * 0.75, d * 0.25);
      };
      const k = rnd(0.94, 1.06) * p;
      chirp(t, 780 * k, 1250 * k, 0.14, 0.5);
      chirp(t + 0.18, 1020 * k, 700 * k, 0.17, 0.32);
    });
    def('woodCrash', 1.8, 0.8, 1, (o, t, p, c) => {
      this._blip(o, t, 'sine', 115, 48, 0.3, 0.7, 0.003);
      this._nz(o, t, 'lowpass', 500, 200, 0.7, 0.35, 0.002, 0.16);
      this._scatter(o, t, c, 1.8, 26, 1.2, 1.7, (d, tt, k) => this._wood(d, tt, rnd(500, 1600) * p, (0.2 + 0.45 * k) * rnd(0.6, 1)));
    });
    def('brickCrash', 1.5, 0.75, 1, (o, t, p, c) => {
      this._nz(o, t, 'bandpass', 2600, 1800, 0.9, 0.45, 0.002, 0.08);
      this._blip(o, t, 'sine', 160, 70, 0.14, 0.4, 0.002);
      this._scatter(o, t, c, 1.5, 30, 1.0, 1.6, (d, tt, k) => this._brick(d, tt, rnd(1800, 3400) * p, (0.2 + 0.45 * k) * rnd(0.6, 1)));
    });
    def('cupCrash', 1.3, 0.8, 1, (o, t, p, c) => {
      this._nz(o, t, 'bandpass', 700, 450, 1.2, 0.5, 0.002, 0.09);
      this._scatter(o, t, c, 1.3, 14, 0.8, 1.5, (d, tt, k) => this._cupHit(d, tt, rnd(480, 900) * p, (0.25 + 0.4 * k) * rnd(0.6, 1)));
    });
    def('ballSplash', 2.1, 0.75, 1, (o, t, p, c) => {
      this._nz(o, t, 'lowpass', 600, 250, 0.7, 0.45, 0.004, 0.2);
      this._blip(o, t, 'sine', 140, 60, 0.2, 0.45, 0.003);
      this._scatter(o, t, c, 2.1, 40, 1.5, 1.5, (d, tt, k) => this._ballHit(d, tt, rnd(240, 620) * p, (0.18 + 0.4 * k) * rnd(0.6, 1)));
    });

    // ---------------- abilities
    def('fire', 1.7, 0.8, 1, (o, t, p) => {
      const sh = this._dist(o, 3), g = this._g(sh, 0), lp = this._f(g, 'lowpass', 300, 2);
      lp.frequency.setValueAtTime(300, t);
      lp.frequency.exponentialRampToValueAtTime(3000, t + 0.45);
      lp.frequency.exponentialRampToValueAtTime(800, t + 1.4);
      this._n(lp, t, t + 1.5, 0.8);
      const sg = this._g(lp, 0.5);
      for (const det of [0, 14]) {
        const s = this._o(sg, 'sawtooth', 55 * p, t, t + 1.5, det);
        s.frequency.setValueAtTime(55 * p, t);
        s.frequency.exponentialRampToValueAtTime(160 * p, t + 0.6);
        s.frequency.exponentialRampToValueAtTime(120 * p, t + 1.4);
      }
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.55, t + 0.06);
      g.gain.linearRampToValueAtTime(0.4, t + 0.8);
      g.gain.linearRampToValueAtTime(0, t + 1.45);
      this._nz(o, t, 'highpass', 1500, 5000, 0.7, 0.3, 0.004, 0.2);
      for (let i = 0; i < 12; i++) this._nz(o, t + 0.1 + rnd(1.1), 'highpass', 3500, 3500, 0.7, rnd(0.05, 0.14), 0.0008, 0.012);
    });
    def('bolt', 1.1, 0.8, 1, (o, t, p) => {
      const g = this._g(o, 0), am = this._g(g, 0.6), hp = this._f(am, 'highpass', 500, 0.8);
      this._lfo([am.gain], 85, 0.4, t, t + 0.3, 'square');
      const z = this._o(hp, 'sawtooth', 2600 * p, t, t + 0.3);
      this._exp(z.frequency, t, 2600 * p, 180 * p, 0.2);
      const z2 = this._o(hp, 'square', 5200 * p, t, t + 0.3);
      this._exp(z2.frequency, t, 5200 * p, 300 * p, 0.16);
      this._perc(g.gain, t, 0.45, 0.002, 0.24);
      this._nz(o, t, 'highpass', 2200, 2200, 0.7, 0.7, 0.0008, 0.035);
      this._nz(o, t, 'bandpass', 1300, 500, 0.9, 0.4, 0.002, 0.28);
      this._nz(o, t + 0.03, 'lowpass', 260, 90, 0.7, 0.6, 0.02, 0.8);
      for (let i = 0; i < 5; i++) this._nz(o, t + 0.05 + rnd(0.3), 'highpass', 4000, 4000, 0.7, rnd(0.1, 0.25), 0.0005, 0.01);
    });
    def('ice', 1.3, 0.7, 1, (o, t, p) => {
      for (let i = 0; i < 10; i++) this._bell(o, t + rnd(0.55), rnd(2500, 6500) * p, rnd(0.3, 0.6), rnd(0.06, 0.14), 0.6);
      for (let i = 0; i < 18; i++) this._nz(o, t + rnd(0.75), 'highpass', 5000, 5000, 0.7, rnd(0.06, 0.18), 0.0005, 0.008);
      this._blip(o, t, 'sine', 3200 * p, 1400 * p, 0.55, 0.08, 0.01);
      this._nz(o, t, 'bandpass', 6500, 4500, 2, 0.12, 0.05, 0.6);
      this._blip(o, t, 'sine', 700 * p, 240 * p, 0.25, 0.2, 0.004);
    });
    def('spring', 0.75, 0.7, 2, (o, t, p) => {
      const dur = 0.55, n = 96, base = 185 * p;
      const cur = new Float32Array(n), cur2 = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1);
        cur[i] = base * (1 + 0.7 * u) * (1 + 0.42 * Math.exp(-3.2 * u) * Math.sin(TAU * (7 * u + 6 * u * u)));
        cur2[i] = cur[i] * 2.01;
      }
      const g = this._g(o, 0);
      const a = this._o(g, 'triangle', base, t, t + dur + 0.05);
      a.frequency.setValueCurveAtTime(cur, t, dur);
      const g2 = this._g(g, 0.35);
      const b = this._o(g2, 'sine', base * 2, t, t + dur + 0.05);
      b.frequency.setValueCurveAtTime(cur2, t, dur);
      this._perc(g.gain, t, 0.5, 0.004, dur);
      this._nz(o, t, 'bandpass', 900, 900, 2, 0.2, 0.001, 0.025);
    });
    def('magic', 1.5, 0.7, 1, (o, t, p) => {
      [72, 74, 76, 79, 81, 84, 88, 91].forEach((m, i) => {
        const f = mtof(m) * p;
        this._bell(o, t + i * 0.055, f, 0.6, 0.18);
        this._bell(o, t + i * 0.055 + 0.012, f * 1.007, 0.6, 0.1);      // chorus
      });
      this._nz(o, t, 'highpass', 4000, 9000, 0.7, 0.07, 0.4, 0.5);
      for (let i = 0; i < 14; i++) {
        const f = rnd(3500, 8000);
        this._blip(o, t + 0.3 + rnd(0.9), 'sine', f, f * 1.02, 0.1, 0.05, 0.002);
      }
    });
    def('ram', 1.1, 0.9, 1, (o, t, p) => {
      const sh = this._dist(o, 4);
      this._blip(sh, t, 'sine', 95 * p, 33 * p, 0.6, 0.8, 0.003);
      this._nz(o, t, 'lowpass', 900, 150, 0.7, 0.6, 0.002, 0.2);
      for (const [f, d, v] of [[523, 0.5, 0.16], [823, 0.42, 0.13], [1247, 0.35, 0.1], [1873, 0.25, 0.08], [2711, 0.18, 0.05]]) {
        this._blip(o, t, 'sine', f * p, f * p * 0.995, d, v, 0.001);
      }
      this._nz(o, t, 'bandpass', 2500, 1800, 1.2, 0.3, 0.001, 0.06);
    });
    def('rainbow', 1.6, 0.7, 1, (o, t, p) => {
      [60, 64, 67, 72, 76, 79, 84, 88, 91, 96].forEach((m, i) => {
        const tt = t + i * 0.045, f = mtof(m) * p;
        const g = this._g(o, 0), bp = this._f(g, 'bandpass', f * 2, 2);
        this._o(bp, 'sawtooth', f, tt, tt + 0.3);
        this._perc(g.gain, tt, 0.22, 0.004, 0.24);
        this._bell(o, tt, f * 2, 0.4, 0.08);
      });
      const g = this._g(o, 0), hp = this._f(g, 'highpass', 2000, 0.8);
      this._n(hp, t, t + 0.6, 1.2);
      this._exp(hp.frequency, t, 2000, 8000, 0.5);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.4);
      g.gain.linearRampToValueAtTime(0, t + 0.55);
      [84, 88, 91, 96].forEach((m) => this._bell(o, t + 0.47, mtof(m) * p, 0.9, 0.12));
    });

    // ---------------- show
    def('slowIn', 1.6, 0.9, 1, (o, t, p) => {
      const g = this._g(o, 0), lp = this._f(g, 'lowpass', 900, 1.5);
      this._exp(lp.frequency, t, 900, 180, 0.9);
      const a = this._o(lp, 'sawtooth', 180 * p, t, t + 1.3), b = this._o(lp, 'sine', 220 * p, t, t + 1.3);
      this._exp(a.frequency, t, 180 * p, 36 * p, 0.9);
      this._exp(b.frequency, t, 220 * p, 34 * p, 0.9);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.5, t + 0.03);
      g.gain.linearRampToValueAtTime(0.35, t + 0.8);
      g.gain.linearRampToValueAtTime(0, t + 1.25);
      const n = this._g(o, 0), bp = this._f(n, 'bandpass', 4500, 1.5);   // air being sucked out
      this._n(bp, t, t + 0.6);
      this._exp(bp.frequency, t, 4500, 250, 0.5);
      n.gain.setValueAtTime(0, t);
      n.gain.linearRampToValueAtTime(0.35, t + 0.42);
      n.gain.linearRampToValueAtTime(0, t + 0.5);
      this._blip(o, t + 0.02, 'sine', 62, 30, 1.2, 0.7, 0.01);
    });
    def('slowOut', 0.85, 0.8, 1, (o, t, p) => {
      const n = this._g(o, 0), bp = this._f(n, 'bandpass', 250, 1.3);
      this._n(bp, t, t + 0.6);
      this._exp(bp.frequency, t, 250, 5200, 0.42);
      n.gain.setValueAtTime(0, t);
      n.gain.linearRampToValueAtTime(0.5, t + 0.38);
      n.gain.linearRampToValueAtTime(0, t + 0.52);
      const g = this._g(o, 0), s = this._o(g, 'sine', 50 * p, t, t + 0.5);
      this._exp(s.frequency, t, 50 * p, 340 * p, 0.42);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.3, t + 0.36);
      g.gain.linearRampToValueAtTime(0, t + 0.46);
      this._blip(o, t + 0.4, 'sine', 160, 60, 0.12, 0.5, 0.002);         // snap back to speed
    });
    def('finish', 1.9, 0.85, 1, (o, t, p) => {
      for (const [f, v] of [[1046.5, 0.3], [1318.5, 0.24], [1568, 0.22], [2093, 0.16]]) this._bell(o, t, f * p, 1.5, v, 1.2);
      this._nz(o, t, 'highpass', 6000, 6000, 0.7, 0.14, 0.002, 0.9);
      this._blip(o, t, 'sine', 120, 50, 0.3, 0.5, 0.003);
      this._cheer(o, t + 0.08, 1.2, 0.5);
    });
    def('cheer', 3.5, 0.8, 1, (o, t) => this._cheer(o, t, 3.0, 0.8));
    def('confetti', 1.0, 0.8, 2, (o, t, p) => {
      this._nz(o, t, 'bandpass', 1500 * p, 900 * p, 0.8, 0.8, 0.0008, 0.045);
      this._blip(o, t, 'sine', 520 * p, 130 * p, 0.06, 0.6, 0.001);
      this._nz(o, t + 0.02, 'highpass', 5000, 7000, 0.7, 0.2, 0.01, 0.55);
      for (let i = 0; i < 10; i++) {
        const f = rnd(3000, 6500);
        this._blip(o, t + 0.05 + rnd(0.6), 'sine', f, f, 0.05, 0.04, 0.001);
      }
    });
    def('fanfare', 4.3, 0.85, 1, (o, t, p, c) => {
      const L = this._scope(this.sfx, t, t + 4.3, c.gain, clamp(c.pan - 0.3, -1, 1));
      const R = this._scope(this.sfx, t, t + 4.3, c.gain, clamp(c.pan + 0.3, -1, 1));
      const tr = 12 * Math.log2(p);
      const mel = [[0, 67, 0.13], [0.16, 72, 0.13], [0.32, 76, 0.13], [0.48, 79, 0.42], [0.96, 76, 0.15], [1.14, 79, 0.22]];
      const har = [[0, 64, 0.13], [0.16, 67, 0.13], [0.32, 72, 0.13], [0.48, 76, 0.42], [0.96, 72, 0.15], [1.14, 76, 0.22]];
      for (const [dt, m, d] of mel) this._brass(L, t + dt, m + tr, d, 1.0);
      for (const [dt, m, d] of har) this._brass(R, t + dt, m + tr, d, 0.8);
      const tc = 1.42;                                                   // the big C major chord
      [48, 60, 64, 67, 72, 76, 79, 84].forEach((m, i) => this._brass(i % 2 ? L : R, t + tc, m + tr, 2.0, m === 84 ? 0.6 : 0.38));
      this._timp(o, t, 48, 0.8);
      this._timp(o, t + 0.48, 43, 0.7);
      this._timp(o, t + 0.96, 48, 0.6);
      this._timp(o, t + 1.14, 43, 0.6);
      this._timp(o, t + tc, 36, 1);
      this._timp(o, t + tc, 48, 0.8);
      for (let i = 0; i < 14; i++) this._timp(o, t + tc + 0.2 + i * 0.075, 36, 0.3 * (1 - i / 16));
      this._snare(o, t + 0.32, 0.4);
      this._snare(o, t + 1.14, 0.4);
      this._snare(o, t + 1.28, 0.5);
      this._crash(o, t + tc, 0.9);
      [84, 88, 91, 96, 100].forEach((m, i) => this._bell(o, t + tc + 0.12 + i * 0.09, mtof(m + tr), 0.9, 0.14));
    });
    def('firework', 2.0, 0.8, 2, (o, t, p) => {
      const g = this._g(o, 0), w = this._o(g, 'sine', 500 * p, t, t + 0.6);
      this._exp(w.frequency, t, 500 * p, 2300 * p, 0.55);
      this._lfo([w.frequency], 26, 45, t, t + 0.6);
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.12, t + 0.1);
      g.gain.linearRampToValueAtTime(0.05, t + 0.5);
      g.gain.linearRampToValueAtTime(0, t + 0.56);
      const tb = t + 0.6;
      this._blip(o, tb, 'sine', 115, 40, 0.5, 0.7, 0.002);
      this._nz(o, tb, 'bandpass', 1800, 700, 0.8, 0.55, 0.002, 0.3);
      for (let i = 0; i < 30; i++) {
        const f = rnd(3000, 6000);
        this._nz(o, tb + 0.05 + Math.pow(Math.random(), 1.4) * 0.95, 'highpass', f, f, 0.7, rnd(0.08, 0.22), 0.0005, 0.012);
      }
      for (let i = 0; i < 6; i++) {
        const f = rnd(2500, 5000);
        this._blip(o, tb + 0.1 + rnd(0.7), 'sine', f, f * 0.9, 0.12, 0.04, 0.002);
      }
    });
    def('trophy', 2.7, 0.7, 1, (o, t, p) => {
      [84, 88, 91, 95, 98].forEach((m, i) => {
        const f = mtof(m) * p, g = this._g(o, 0), tr = this._g(g, 0.7);
        this._o(tr, 'sine', f, t, t + 2.4, -4);
        this._o(tr, 'sine', f, t, t + 2.4, 5);
        this._lfo([tr.gain], 5 + i * 1.3, 0.3, t, t + 2.4);
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.07, t + 1.3);
        g.gain.linearRampToValueAtTime(0.05, t + 1.8);
        g.gain.linearRampToValueAtTime(0, t + 2.35);
      });
      const n = this._g(o, 0), hp = this._f(n, 'highpass', 5000, 0.8);
      this._n(hp, t, t + 2.3, 1.4);
      n.gain.setValueAtTime(0, t);
      n.gain.linearRampToValueAtTime(0.06, t + 1.6);
      n.gain.linearRampToValueAtTime(0, t + 2.2);
      [84, 88, 91, 96, 100, 103].forEach((m, i) => this._bell(o, t + 1.0 + i * 0.11, mtof(m) * p, 0.7, 0.12));
      this._bell(o, t + 1.75, mtof(108) * p, 0.8, 0.14);
    });

    return S;
  }
}
