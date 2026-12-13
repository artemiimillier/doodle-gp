// ТУРБО-РИСУНКИ — app glue: garage (upload → 3D car), intro, countdown, race playback, finish, awards.
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildRoom, makeMaterials } from './room.js';
import { Pipeline, bakeEnvironment } from './post.js';
import { Track, L, F } from './track.js';
import { Debris } from './physics.js';
import { buildProps } from './props.js';
import { FX } from './fx.js';
import { Director } from './camera.js';
import { chooseRace, sampleCar, FL } from './sim.js';
import { analyzeDrawing, loadImage, STAT_KEYS, STAT_LABELS, ABILITIES } from './vision.js';
import { makeSample, SAMPLE_KINDS, sampleName } from './samples.js';
import { Car } from './carbuilder.js';
import { AudioEngine } from './audio.js';
import { setMaxAniso, tex as mkTex } from './textures.js';
import { clamp, damp, lerp, ease, TAU, makeCanvas } from './util.js';

const V3 = THREE.Vector3, $ = (s, r = document) => r.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextFrame = () => new Promise((r) => setTimeout(r, 30));
const GRID_S = 0.06, GRID_D = [0.082, -0.082], POD = new V3(-0.36, 0, 0.56), POD_A = 1.9;

class App {
  constructor() {
    this.state = 'boot'; this.time = 0; this.slots = [0, 1].map((i) => ({ i, car: null, an: null, src: null, name: `Машинка ${i + 1}`, inflate: 1, sample: i, busy: false, facing: 0 }));
    this.audio = new AudioEngine(); this.muted = false;
    this._T = new V3(); this._U = new V3(); this._R = new V3(); this._P = new V3(); this._m4 = new THREE.Matrix4(); this._v = new V3();
    this.cs = [{}, {}]; this.heroIdx = 0; this.lastToast = {}; this.fpsAcc = 0; this.fpsN = 0; this.autoQ = 2;
  }

  async boot() {
    const prog = (p, t) => { $('#loadFill').style.width = p + '%'; $('#loadText').textContent = t; };
    const canvas = $('#c');
    const renderer = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap; renderer.shadowMap.autoUpdate = false; renderer.toneMapping = THREE.NoToneMapping;
    renderer.info.autoReset = true;
    setMaxAniso(Math.min(16, renderer.capabilities.getMaxAnisotropy()));
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.02, 30); this.camera.layers.enable(1);
    prog(12, 'Клею обои и стелю паркет…'); await nextFrame();
    this.M = makeMaterials();
    this.room = buildRoom(this.scene, renderer, this.M);
    prog(38, 'Раскладываю трассу по комнате…'); await nextFrame();
    this.track = new Track();
    this.debris = new Debris(this.scene);
    this.props = buildProps(this.scene, this.track, this.M, this.debris);
    this.fx = new FX(this.scene);
    this.debris.onImpact = (sound, speed, x, y, z) => this.sfx3(sound, this._v.set(x, y, z), clamp(speed * 0.22, 0.04, 0.55), 0.9 + Math.random() * 0.3);
    this._buildPodium();
    prog(62, 'Включаю свет…'); await nextFrame();
    this.pipe = new Pipeline(renderer, this.scene, this.camera, this.room);
    this.pipe.setQuality('high'); this.pipe.setSize(innerWidth, innerHeight);
    this.director = new Director(this.camera, this.track, this.pipe.look);
    this.director.onCut = (shot) => { if (this.state === 'race') this.audio.play('whoosh', { gain: shot.whoosh ? 0.7 : 0.25, pitch: 0.8 + Math.random() * 0.4 }); };
    const pm = new THREE.PMREMGenerator(renderer);
    this.scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture; this.scene.environmentIntensity = 0.35;
    prog(78, 'Запекаю отражения…'); await nextFrame();
    for (let k = 0; k < 2; k++) { renderer.shadowMap.needsUpdate = true; const env = bakeEnvironment(renderer, this.scene, new V3(-0.2, 0.5, 0.4)); this.scene.environment = env; this.scene.environmentIntensity = 0.62; }
    pm.dispose();
    prog(92, 'Точу карандаши…'); await nextFrame();
    this._initUI();
    this.setState('garage');
    // warm up shaders with one frame, then reveal
    this.step(1 / 60);
    prog(100, 'Готово!'); await sleep(250);
    $('#loading').classList.add('hidden'); $('#garage').classList.remove('hidden');
    addEventListener('resize', () => { this.pipe.setSize(innerWidth, innerHeight); this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); });
    let last = performance.now();
    const loop = (now) => { const dt = Math.min(0.05, (now - last) / 1000); last = now; if (dt > 0) { this.step(dt); this._autoQuality(dt); } requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------------ UI

  _initUI() {
    for (const sl of this.slots) {
      const card = $(`.card[data-i="${sl.i}"]`); card.appendChild($('#cardTpl').content.cloneNode(true)); sl.card = card;
      $('.num', card).textContent = sl.i + 1;
      const name = $('.name', card); name.value = sl.name; name.addEventListener('input', () => { sl.name = name.value.trim() || `Машинка ${sl.i + 1}`; if (sl.car) sl.car.name = sl.name; });
      $('.stats', card).innerHTML = STAT_KEYS.map((k) => `<div class="stat" data-k="${k}"><span>${STAT_LABELS[k]}</span><div class="track"><div class="val"></div></div><em>–</em></div>`).join('');
      const slot = $('.slot', card), file = $('input[type=file]', card);
      slot.addEventListener('click', () => { this._gesture(); file.click(); });
      file.addEventListener('change', async () => { if (file.files[0]) { const f = file.files[0]; file.value = ''; await this.loadFile(sl.i, f); } });
      for (const ev of ['dragenter', 'dragover']) slot.addEventListener(ev, (e) => { e.preventDefault(); slot.classList.add('over'); });
      for (const ev of ['dragleave', 'drop']) slot.addEventListener(ev, (e) => { e.preventDefault(); slot.classList.remove('over'); });
      slot.addEventListener('drop', async (e) => { this._gesture(); const f = [...(e.dataTransfer?.files || [])].find((q) => q.type.startsWith('image/')); if (f) await this.loadFile(sl.i, f); });
      $('.sample', card).addEventListener('click', () => { this._gesture(); this.loadSample(sl.i); });
      $('.flip', card).addEventListener('click', () => { this._gesture(); if (sl.an && !sl.busy) { sl.facing = -sl.an.facing; this.audio.play('click'); this._analyze(sl, true); } });
    }
    addEventListener('dragover', (e) => e.preventDefault()); addEventListener('drop', (e) => e.preventDefault());
    $('#go').addEventListener('click', () => { this._gesture(); this.startRace(); });
    $('#again').addEventListener('click', () => { this._gesture(); this.audio.play('click'); this.startRace(); });
    $('#newcars').addEventListener('click', () => { this._gesture(); this.audio.play('click'); this.setState('garage'); });
    $('#mute').addEventListener('click', () => { this._gesture(); this.muted = !this.muted; this.audio.setMuted(this.muted); $('#mute').textContent = this.muted ? '🔇' : '🔊'; });
    $('#full').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.(); });
    $('#quality').addEventListener('change', (e) => { this.autoQ = 0; this.setQuality(e.target.value); });
    addEventListener('pointerdown', () => this._gesture(), { once: true });
  }

  _gesture() { if (!this.audio.ready) { this.audio.init().then(() => { this.audio.setMuted(this.muted); if (this.state === 'garage') this.audio.music('garage'); }).catch(() => {}); } }

  setQuality(q) { this.pipe.setQuality(q); this.pipe.setSize(innerWidth, innerHeight); $('#quality').value = q; }

  _autoQuality(dt) {
    if (!this.autoQ || document.hidden || this.state !== 'garage' || this.time < 3) return;
    this.fpsAcc += dt; this.fpsN++;
    if (this.fpsN >= 50) {
      const avg = this.fpsAcc / this.fpsN; this.fpsAcc = 0; this.fpsN = 0;
      if (avg > 0.027) { const order = ['low', 'medium', 'high', 'ultra'], k = order.indexOf(this.pipe.quality); if (k > 0) { this.setQuality(order[k - 1]); this.autoQ--; } } else this.autoQ = 0;
    }
  }

  async loadFile(i, file) {
    const sl = this.slots[i]; if (sl.busy || this.state !== 'garage') return;
    try { const img = await loadImage(file); await this.loadSource(i, img); }
    catch (e) { $('.err', sl.card).textContent = 'Не получилось открыть картинку. Попробуй JPG или PNG.'; }
  }
  async loadSample(i) {
    const sl = this.slots[i]; if (sl.busy || this.state !== 'garage') return;
    const other = this.slots[1 - i];
    let kind; do { kind = SAMPLE_KINDS[sl.sample++ % SAMPLE_KINDS.length]; } while (other.sampleKind === kind);
    sl.sampleKind = kind;
    const name = sampleName(kind); sl.name = name; $('.name', sl.card).value = name;
    await this.loadSource(i, makeSample(kind, 3 + i));
  }
  async loadSource(i, src) {
    const sl = this.slots[i]; sl.busy = true; sl.facing = 0;
    const w = src.naturalWidth || src.width, h = src.naturalHeight || src.height, k = Math.min(1, 1400 / Math.max(w, h));
    const cv = makeCanvas(w * k, h * k); cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    sl.src = cv;
    const slot = $('.slot', sl.card), pc = $('canvas.photo', sl.card);
    pc.width = cv.width; pc.height = cv.height; pc.getContext('2d').drawImage(cv, 0, 0);
    slot.classList.remove('done'); slot.classList.add('has', 'scanning'); $('.err', sl.card).textContent = '';
    this.audio.play('drop'); this.audio.play('scan', { gain: 0.7 });
    await sleep(1250);
    await this._analyze(sl, false);
    slot.classList.remove('scanning'); sl.busy = false;
  }
  async _analyze(sl, quick) {
    let an;
    try { an = analyzeDrawing(sl.src, sl.facing ? { facing: sl.facing } : {}); } catch (e) { console.error(e); an = { ok: false, reason: 'Не удалось распознать рисунок.' }; }
    const card = sl.card, slot = $('.slot', card);
    if (!an.ok) { $('.err', card).textContent = an.reason; slot.classList.remove('has', 'scanning', 'done'); return; }
    sl.an = an;
    const st = $('.sticker', card); st.src = an.cutout.toDataURL('image/png'); slot.classList.remove('done'); void slot.offsetWidth; slot.classList.add('done');
    const ab = ABILITIES[an.ability], abEl = $('.ability', card);
    abEl.classList.remove('empty'); abEl.style.setProperty('--ac', ab.color);
    abEl.innerHTML = `<span class="ic">${ab.icon}</span><div><b>${ab.name}</b><small>${ab.desc}</small></div>`;
    card.style.setProperty('--c', an.accentHex); document.documentElement.style.setProperty('--c' + sl.i, an.accentHex);
    STAT_KEYS.forEach((k, n) => {
      const row = $(`.stat[data-k="${k}"]`, card), v = Math.round(an.stats[k] * 10);
      setTimeout(() => { $('.val', row).style.width = an.stats[k] * 100 + '%'; $('em', row).textContent = v; if (!quick) this.audio.play('stat', { pitch: 0.8 + an.stats[k], gain: 0.5 }); }, quick ? 0 : 150 + n * 130);
    });
    $('.traits', card).innerHTML = an.traits.map((t) => `<span>${t}</span>`).join('');
    this._buildCar(sl);
    this._refreshGo();
  }

  _buildCar(sl) {
    if (sl.car) { this.scene.remove(sl.car.group, sl.car.blob); sl.car.dispose(); }
    const car = sl.car = new Car(sl.an, { index: sl.i, name: sl.name, maxAniso: 8 });
    this.scene.add(car.group, car.blob);
    this.poseOnGrid(sl.i);
    sl.inflate = 0; car.setInflate(0);
    this.audio.play('reveal'); this.audio.engineVoice(sl.i, { pitch: clamp(1.25 - sl.an.metrics.wheelRel * 0.9, 0.72, 1.35) * (sl.i ? 1.06 : 0.96), growl: clamp(sl.an.stats.ram * 0.9 + sl.an.parts.big * 0.3, 0, 1) });
    this.room.setDrawing(sl.i, sl.src);
    const img = sl.an.cutout.toDataURL('image/png');
    $(`#pin${sl.i}`).src = img; $(`#tag${sl.i} img`).src = img;
  }

  _refreshGo() {
    const ok = this.slots.every((s) => s.an && s.car), go = $('#go');
    go.disabled = !ok; go.classList.toggle('ready', ok);
    $('#hint').textContent = ok ? 'Обе машинки на старте. Поехали!' : (this.slots.some((s) => s.an) ? 'Отлично! Теперь второй рисунок' : 'Загрузи два рисунка — машинки оживут в 3D и выйдут на старт');
    if (ok) this.audio.play('ready');
  }

  toast(text, color = '#fff', key = text, minGap = 1.2) {
    if (this.lastToast[key] !== undefined && this.time - this.lastToast[key] < minGap) return;
    this.lastToast[key] = this.time;
    const box = $('#toast'), el = document.createElement('div'); el.textContent = text; el.style.setProperty('--tc', color);
    box.appendChild(el); while (box.children.length > 2) box.firstChild.remove();
    setTimeout(() => el.remove(), 2100);
  }

  // ------------------------------------------------------------------ helpers

  poseCar(car, s, d, h = 0) {
    const T = this._T, U = this._U, R = this._R;
    this.track.frameAt(s, T, U, R); this.track.pointAt(s, d, h, car.group.position);
    car.group.quaternion.setFromRotationMatrix(this._m4.makeBasis(T, U, R));
    return T;
  }
  poseOnGrid(i) {
    const car = this.slots[i].car; if (!car) return;
    const T = this.poseCar(car, GRID_S, GRID_D[i], car.rideHeight ? 0 : 0);
    car.tilt.rotation.set(0, 0, 0); car.tilt.position.y = 0; car.shell.position.y = 0;
    car.blob.visible = true; car.blob.position.copy(car.group.position); car.blob.position.y = 0.0075; car.blob.rotation.z = Math.atan2(-T.z, T.x); car.blob.material.opacity = 0.5;
    car.setLights(0.15);
  }
  ndc(p) { return this._v.copy(p).project(this.camera); }
  /** positional one-shot: pan from screen x, gain from distance to the camera */
  sfx3(name, p, gain = 1, pitch = 1) {
    const d = this.camera.position.distanceTo(p), g = gain * clamp(1.2 / (0.6 + d * d * 0.55), 0.12, 1.25), n = this.ndc(p);
    this.audio.play(name, { gain: g, pan: clamp(n.z > 1 ? 0 : n.x * 0.8, -0.9, 0.9), pitch });
  }

  setState(s) {
    this.state = s; this.stateT = 0;
    const racing = s === 'intro' || s === 'count' || s === 'race' || s === 'finish';
    document.body.classList.toggle('racing', racing);
    $('#garage').classList.toggle('hidden', s !== 'garage');
    $('#hud').classList.toggle('hidden', !(s === 'count' || s === 'race' || s === 'finish'));
    $('#result').classList.add('hidden'); $('#versus').classList.add('hidden'); $('#count').innerHTML = '';
    if (s === 'garage') {
      this.debris.reset(); this.props.dominoes.reset(); this.fx.clear(); this.props.setLights(0); this.podium.visible = false; this._crowdHome();
      for (const sl of this.slots) if (sl.car) { this.poseOnGrid(sl.i); sl.car.update(0.016, { speed: 0, idle: true }); }
      this.director.cut = true; this.audio.enginesOff(); this.audio.music('garage'); this.audio.setTimeScale(1);
      this.room.lights.bounce.position.set(-0.3, 0.3, 0.5); this.room.lights.bounce.intensity = 1.1;
      this._refreshGo();
    }
  }

  // ------------------------------------------------------------------ race flow

  startRace() {
    if (!this.slots.every((s) => s.car) || this.state === 'intro' || this.state === 'count') return;
    const info = this.slots.map((s) => ({ stats: s.an.stats, ability: s.an.ability, detail: s.an.metrics.detail }));
    this.rec = chooseRace(this.track, info);
    this.debris.reset(); this.props.dominoes.reset(); this.fx.clear(); this.props.setLights(0); this.podium.visible = false; this._crowdHome();
    for (const sl of this.slots) { sl.inflate = 1; sl.car.setInflate(1); sl.car.name = sl.name; this.poseOnGrid(sl.i); }
    this.simT = 0; this.showT = 0; this.evPtr = 0; this.finishShow = [-1, -1]; this.flags = {}; this.heroIdx = 0; this.leadIdx = -1; this.lastToast = {}; this.wasSlow = false;
    this.director.reset();
    for (const i of [0, 1]) { const b = $(`#tag${i}`); $('b', b).textContent = this.slots[i].name; $('small', b).textContent = ABILITIES[this.slots[i].an.ability].icon + ' ' + ABILITIES[this.slots[i].an.ability].name; $(`#lab${i}`).textContent = this.slots[i].name; b.classList.remove('first'); }
    $('#timer').textContent = '00.00';
    const v = $('#versus'); v.innerHTML = `<span class="a">${esc(this.slots[0].name)}</span><i>VS</i><span class="b">${esc(this.slots[1].name)}</span>`;
    this.setState('intro'); v.classList.remove('hidden');
    this.audio.music('race', { startAt: this.audio.time + 6.2 }); this.audio.play('whoosh', { gain: 0.6, pitch: 0.6 });
    this.room.lights.bounce.position.set(-0.3, 0.3, 0.5); this.room.lights.bounce.intensity = 1.1;
  }

  _events() {
    const ev = this.rec.events;
    while (this.evPtr < ev.length && ev[this.evPtr].t <= this.simT) this._onEvent(ev[this.evPtr++]);
  }

  _onEvent(e) {
    const sl = this.slots[e.car], car = sl.car, st = this.cs[e.car], p = car.group.position, T = this._T, pr = this.props, fx = this.fx, au = this.audio, once = (k) => { if (this.flags[k]) return false; this.flags[k] = 1; return true; };
    this.track.frameAt(st.s || 0, T);
    const col = FX.color(sl.an.ability), hex = ABILITIES[sl.an.ability].color;
    switch (e.type) {
      case 'smash':
        if (e.id === 'gate') { if (once('gate')) { this.debris.explode(pr.gate.x, 0.04, pr.gate.z, 0.36, 1.5, T.x * 0.9, 0.15, T.z * 0.9); this.sfx3('brickCrash', p, 1.1); this.director.shake(0.6); fx.dust(pr.gate, 14, [0.9, 0.85, 0.75], 0.12, 0.3, 0.07); this.toast('💥 ВОРОТА ВДРЕБЕЗГИ!', '#ffd23c'); } else this.sfx3('brick', p, 0.6); car.thump(1.2); fx.sparks(p, 14, [1, 0.85, 0.4], 1.1, T); }
        else if (e.id === 'cups') { if (once('cups')) { this.debris.explode(pr.cups.x, 0.1, pr.cups.z, 0.3, 1.35, T.x * 0.8, 0.2, T.z * 0.8); this.sfx3('cupCrash', p, 1); this.director.shake(0.45); } else this.sfx3('cup', p, 0.6); car.thump(0.8); fx.dust(p, 8); }
        else if (e.id === 'castle') { if (once('castle')) { this.debris.explode(pr.castle.x, 0.1, pr.castle.z, 0.3, 2.1, T.x * 0.75, 0.25, T.z * 0.75); this.sfx3('woodCrash', p, 1.2); this.director.shake(0.85); this.toast('🏰 ЗАМОК РАЗНЕСЁН!', '#ffd23c'); fx.dust(pr.castle, 18, [0.92, 0.86, 0.74], 0.14, 0.35, 0.08); } else { this.debris.explode(p.x, p.y, p.z, 0.16, 1.2, T.x * 0.7, 0.2, T.z * 0.7); this.sfx3('wood', p, 0.8); } fx.sparks(p, 16, [1, 0.9, 0.5], 1.3, T); }
        break;
      case 'land': this.debris.explode(p.x, 0.02, p.z, 0.26, 1.5 + (1 - e.q) * 0.6, T.x * 0.6, 0.3, T.z * 0.6); if (once('splash')) this.sfx3('ballSplash', p, 1); this.sfx3('land', p, 0.9); car.thump(1.4 + (1 - e.q) * 1.4); this.director.shake(0.5); fx.dust(p, 10); fx.ring(p, [1, 0.9, 0.7], 0.3, 0.4); if (e.q > 0.72) this.toast(`✨ Идеальное приземление — ${sl.name}`, hex, 'land' + e.car); break;
      case 'takeoff': this.sfx3('jump', p, 1); if (once('jump')) this.toast('🚀 ПРЫЖОК!', '#7fd6ff'); break;
      case 'booster': pr.boosters[e.which - 1].flash = 1; this.sfx3('boostpad', p, 0.9); fx.glow(p, [0.4, 0.9, 1], 0.35, 0.3, 4); if (once('boost' + e.which)) this.toast('⚡ УСКОРИТЕЛЬ!', '#6fe6ff'); break;
      case 'loop': if (once('loop')) this.toast('🌀 МЁРТВАЯ ПЕТЛЯ!', '#ff9a3c'); this.sfx3('whoosh', p, 0.8, 1.3); break;
      case 'ability': {
        const ab = ABILITIES[e.kind]; this.toast(`${ab.icon} ${ab.name} — ${sl.name}`, ab.color, 'ab' + e.car + this.evPtr, 0);
        au.play(e.kind, { gain: 0.95 }); fx.ring(p, col, 0.42, 0.5); fx.glow(p, col, 0.5, 0.4, 4); fx.stars(p, 14, col, 0.7, e.kind === 'ice' ? 5 : e.kind === 'bolt' ? 2 : 3);
        if (e.kind === 'ram') this.director.shake(0.5);
        if ((e.kind === 'ice' || e.kind === 'ram') && e.hit) { const o = this.slots[1 - e.car].car.group.position; fx.ring(o, col, 0.3, 0.45); fx.stars(o, 16, col, 0.6, e.kind === 'ice' ? 5 : 2); }
        break;
      }
      case 'hit': this.sfx3(e.id === 'balls' ? 'ball' : e.id === 'crayons' ? 'brick' : 'rug', p, 0.9); this.sfx3('bump', p, 0.5); car.thump(0.9); fx.sparks(p, 8, [1, 0.8, 0.4], 0.8); this.director.shake(0.22); break;
      case 'pass': fx.stars(p, 12, col, 0.6); break;
      case 'dodge': this.sfx3('skid', p, 0.4); break;
      case 'mistake': this.sfx3('skid', p, 0.7); fx.dust(p, 8); break;
      case 'bump': this.sfx3('bump', p, 0.8); fx.sparks(p, 10, [1, 0.9, 0.6], 0.9); break;
      case 'lead': if (this.simT > 2.4 && this.state === 'race') { this.toast(`🔥 ОБГОН! Впереди ${sl.name}`, sl.an.accentHex, 'lead', 1.1); au.play('overtake', { gain: 0.8 }); } break;
      case 'finish':
        this.finishShow[e.car] = this.showT;
        if (e.place === 1) { au.play('finish'); au.play('cheer', { gain: 0.9 }); this.toast(`🏁 ФИНИШ! ${sl.name}`, '#ffd23c', 'fin', 0); this.pipe.look.flash = 0.55; pr.cheer(this.track.finishS, 3, 1); for (const c of pr.cannons) { fx.confetti(c, 90, 1.7); this.sfx3('confetti', c, 0.9); } }
        else { for (const c of pr.cannons) fx.confetti(c, 40, 1.4); au.play('confetti', { gain: 0.6 }); }
        break;
    }
  }

  _carFrame(i, dt, ts) {
    const sl = this.slots[i], car = sl.car, rec = this.rec, st = sampleCar(rec, i, this.simT, this.cs[i]), tr = this.track, fx = this.fx;
    const fl = tr.flagAt(st.s), T = this.poseCar(car, st.s, st.d, st.hop), sdt = dt * ts;
    const h = car.height * 0.45; car.tilt.position.y = h; car.shell.position.y = -h;
    car.tilt.rotation.set(st.roll, st.spin - Math.atan2(st.dv, Math.max(0.25, st.v)) * 0.7, st.flip);
    const kap = tr.kappaAt(st.s), air = !!(st.fl & (FL.AIR | FL.HOP)), boost = !!(st.fl & (FL.BOOST | FL.PAD));
    car.update(sdt, { speed: st.v, accel: st.acc, lat: (fl & F.LOOP) ? 0 : st.v * st.v * kap, steer: clamp(kap * 0.5 + st.dv * 1.5, -1, 1), air, rough: (fl & F.FLUFFY) ? 1 : (fl & F.RUG) ? 0.12 : 0.05, boost: boost ? 1 : 0 });
    // contact shadow
    const p = car.group.position, onFloor = !(fl & (F.LOOP | F.RAMP));
    car.blob.visible = onFloor; if (onFloor) { car.blob.position.set(p.x, 0.0075, p.z); car.blob.rotation.z = Math.atan2(-T.z, T.x); car.blob.material.opacity = 0.52 * clamp(1 - (p.y - 0.01) / 0.45, 0.12, 1); }
    // lights in the dark
    sl.dark = damp(sl.dark || 0, (fl & F.DARK) ? 1 : 0.12, 5, dt); car.setLights(sl.dark);
    car.bodyMat.envMapIntensity = lerp(1, 0.3, sl.dark);
    // effects
    const rear = this._P.copy(p).addScaledVector(T, -car.length * 0.5); rear.y += 0.012;
    const rib = fx.ribbons[i], kind = sl.an.ability;
    if (boost && Math.random() < ts + 0.12) { fx.exhaust(rear, this._v.copy(T).multiplyScalar(-1), (st.fl & FL.BOOST) ? kind : 'pad', 1); const c = (st.fl & FL.BOOST) ? FX.color(kind) : [0.3, 0.8, 1]; rib.color.setRGB(c[0], c[1], c[2]); rib.rainbow = kind === 'rainbow' && !!(st.fl & FL.BOOST); }
    tr.frameAt(st.s, null, null, this._R); rib.push(rear, this._R, car.halfWidth * 0.8, boost ? 1 : 0);
    if (st.fl & FL.SHIELD) fx.stars(p, 1, FX.color(kind), 0.25);
    if (st.fl & FL.SLOW) fx.exhaust(p, T, 'ice', 1);
    if ((st.fl & FL.SKID) && Math.random() < 0.5) fx.dust(rear, 1);
    if ((fl & F.FLUFFY) && !air && Math.random() < 0.35) fx.fluff(rear, 1);
    if (st.v > 0.08 && ts > 0.03) this.debris.pushBy(p.x, p.y + 0.03, p.z, car.length * 0.5, T.x * st.v, T.y * st.v, T.z * st.v);
    // engine sound
    const n = this.ndc(p), dist = this.camera.position.distanceTo(p);
    this.audio.engineSet(i, { rpm: clamp(st.v / 1.25, 0.08, 1.4), gain: clamp(1.1 / (0.5 + dist * dist * 0.8), 0.1, 1), pan: clamp(n.x * 0.75, -0.85, 0.85), boost: boost ? 1 : 0, air });
    st.pos = p; st.boost = boost; st.dark = (fl & F.DARK) !== 0; st.flag = fl;
    return st;
  }

  _hud() {
    const rec = this.rec, fin = this.track.finishS, a = this.cs[0], b = this.cs[1];
    $('#timer').textContent = fmt(this.finishShow[this.rec.winner] >= 0 ? this.finishShow[this.rec.winner] : this.showT);
    const lead = a.s >= b.s ? 0 : 1;
    for (const i of [0, 1]) {
      const st = this.cs[i], pin = $(`#pin${i}`); pin.style.left = clamp(st.s / fin, 0, 1) * 100 + '%'; pin.classList.toggle('lead', lead === i);
      const tag = $(`#tag${i}`); tag.classList.toggle('first', lead === i); $('.pos', tag).textContent = lead === i ? '1' : '2';
      const lab = $(`#lab${i}`), car = this.slots[i].car, n = this._v.copy(car.group.position); n.y += car.height + 0.035; n.project(this.camera);
      if (n.z < 1 && Math.abs(n.x) < 1.05 && Math.abs(n.y) < 1.05) { lab.style.opacity = 1; lab.style.transform = `translate(${(n.x * 0.5 + 0.5) * innerWidth}px, ${(-n.y * 0.5 + 0.5) * innerHeight}px) translate(-50%, -100%)`; } else lab.style.opacity = 0;
    }
  }

  // ------------------------------------------------------------------ podium

  _buildPodium() {
    const g = this.podium = new THREE.Group(); g.visible = false; this.scene.add(g);
    const f = new V3(Math.cos(POD_A), 0, Math.sin(POD_A)), side = new V3(-f.z, 0, f.x);
    const face = (n, bg, fg) => { const c = makeCanvas(256, 256), x = c.getContext('2d'); x.fillStyle = bg; x.fillRect(0, 0, 256, 256); x.fillStyle = fg; x.font = '900 190px "Arial Black", Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(n, 128, 140); return mkTex(c, { wrap: false }); };
    const mkBlock = (w, h, d, n, col, off) => {
      const mats = [0, 1, 2, 3, 4, 5].map((k) => new THREE.MeshPhysicalMaterial({ color: k === 4 ? 0xffffff : col, map: k === 4 ? face(n, '#' + new THREE.Color(col).getHexString(), n === '1' ? '#ffffff' : '#2c3850') : null, roughness: 0.35, clearcoat: 0.6, metalness: n === '1' ? 0.25 : 0.05 }));
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mats); m.castShadow = true; m.receiveShadow = true;
      m.position.copy(POD).addScaledVector(side, off); m.position.y = h / 2; m.rotation.y = -POD_A + Math.PI / 2; g.add(m);
      return new V3(m.position.x, h, m.position.z);
    };
    this.podTop = [mkBlock(0.23, 0.11, 0.17, '1', 0xf2b01e, -0.115), mkBlock(0.21, 0.06, 0.17, '2', 0x8fa3bd, 0.11)];
    const carpet = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.42), new THREE.MeshStandardMaterial({ color: 0xc8202a, roughness: 0.95 })); carpet.rotation.x = -Math.PI / 2; carpet.rotation.z = POD_A - Math.PI / 2; carpet.position.copy(POD).addScaledVector(f, 0.05); carpet.position.y = 0.004; carpet.receiveShadow = true; g.add(carpet);
    // trophy
    const pts = [[0.0001, 0], [0.03, 0], [0.032, 0.006], [0.012, 0.012], [0.007, 0.03], [0.007, 0.045], [0.014, 0.052], [0.034, 0.075], [0.04, 0.105], [0.041, 0.118], [0.036, 0.118], [0.033, 0.1], [0.0001, 0.07]].map((q) => new THREE.Vector2(q[0], q[1]));
    const gold = new THREE.MeshPhysicalMaterial({ color: 0xffc533, metalness: 1, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.1, envMapIntensity: 1.8 });
    const tr = this.trophy = new THREE.Group(), cup = new THREE.Mesh(new THREE.LatheGeometry(pts, 36), gold); cup.castShadow = true; tr.add(cup);
    for (const s of [-1, 1]) { const hd = new THREE.Mesh(new THREE.TorusGeometry(0.017, 0.0035, 8, 20, Math.PI), gold); hd.position.set(s * 0.04, 0.092, 0); hd.rotation.z = -s * Math.PI / 2; tr.add(hd); }
    tr.scale.setScalar(1.25); g.add(tr);
  }

  _crowdHome() { for (const c of this.props.crowd) { if (c.home) { c.g.position.copy(c.home); c.g.rotation.y = c.homeRy; c.base = c.home.y; } c.amp = 0; } }

  startCeremony() {
    const w = this.rec.winner, l = 1 - w, pr = this.props;
    this.setState('podium'); this.fx.clear(); this.pipe.look.flash = 1; this.director.cut = true;
    this.podium.visible = true;
    for (const [idx, place] of [[w, 0], [l, 1]]) {
      const car = this.slots[idx].car, top = this.podTop[place];
      car.group.position.copy(top); car.group.rotation.set(0, -POD_A, 0); car.tilt.rotation.set(0, 0, 0); car.tilt.position.y = 0; car.shell.position.y = 0; car.blob.visible = false; car.setLights(0.3); car.bodyMat.envMapIntensity = 1;
      this.fx.ribbons[idx].clear();
    }
    // the plush crowd gathers behind the podium
    pr.crowd.forEach((c, k) => {
      if (!c.home) { c.home = c.g.position.clone(); c.homeRy = c.g.rotation.y; }
      const a = POD_A + Math.PI + (k / (pr.crowd.length - 1) - 0.5) * 2.5, r = 0.5 + (k % 3) * 0.13;
      c.g.position.set(POD.x + Math.cos(a) * r, 0, POD.z + Math.sin(a) * r); c.base = 0; c.g.rotation.y = Math.atan2(POD.x - c.g.position.x, POD.z - c.g.position.z); c.amp = 1;
    });
    this.room.lights.bounce.position.set(POD.x + Math.cos(POD_A) * 0.35, 0.5, POD.z + Math.sin(POD_A) * 0.35); this.room.lights.bounce.intensity = 1.9;
    this.audio.enginesOff(); this.audio.setTimeScale(1);
    this.audio.play('fanfare'); this.audio.play('trophy', { delay: 0.6 }); this.audio.play('cheer', { delay: 0.3 }); this.audio.music('victory', { startAt: this.audio.time + 3.5 });
    const ws = this.slots[w], gap = Math.abs(this.finishShow[0] - this.finishShow[1]);
    $('#who').textContent = ws.name;
    $('#facts').innerHTML = `Время <b>${fmt(this.finishShow[w])} с</b> · отрыв <b>${gap.toFixed(2)} с</b> · смен лидера <b>${this.rec.leadChanges}</b><br>🥈 ${esc(this.slots[l].name)} — <b>${fmt(this.finishShow[l])} с</b> · оба молодцы!`;
    this.nextFire = 0.4; this.nextConf = 0; this.nextHop = 1.6; this.hopT = -1;
  }

  _podium(dt) {
    const t = this.stateT, w = this.rec.winner, fx = this.fx, wcar = this.slots[w].car, lcar = this.slots[1 - w].car, top = this.podTop[0];
    if (t > 1.6 && $('#result').classList.contains('hidden')) $('#result').classList.remove('hidden');
    // winner's victory hops with a spin
    if (t > this.nextHop && this.hopT < 0) { this.hopT = 0; this.nextHop = t + 2.6; this.audio.play('spring', { gain: 0.5 }); }
    let hy = 0, spin = 0;
    if (this.hopT >= 0) { this.hopT += dt / 0.75; const u = Math.min(1, this.hopT); hy = 0.16 * 4 * u * (1 - u); spin = TAU * ease.inOutCubic(u); if (u >= 1) { this.hopT = -1; wcar.thump(1.6); fx.stars(top, 16, [1, 0.85, 0.3], 0.6); fx.ring(top, [1, 0.8, 0.3], 0.25, 0.4); this.audio.play('land', { gain: 0.35 }); } }
    wcar.group.position.set(top.x, top.y + hy, top.z); wcar.tilt.rotation.y = spin;
    wcar.update(dt, { speed: 0.4, idle: true, air: hy > 0.01 }); lcar.update(dt, { speed: 0.15, idle: true });
    lcar.group.position.y = this.podTop[1].y + Math.abs(Math.sin(t * 5)) * 0.008;
    // trophy descends, spins, sparkles
    const ty = top.y + wcar.height + 0.07 + 0.45 * (1 - ease.outBounce(clamp((t - 0.5) / 1.5, 0, 1))) + Math.sin(t * 2) * 0.008 + hy;
    this.trophy.position.set(top.x, ty, top.z); this.trophy.rotation.y = t * 1.6; this.trophy.visible = t > 0.4;
    if (Math.random() < 0.3) fx.stars(this._v.set(top.x, ty + 0.07, top.z), 1, [1, 0.85, 0.35], 0.3, 2);
    // confetti rain and fireworks
    if (t > this.nextConf) { this.nextConf = t + (t < 8 ? 0.16 : 0.5); fx.confetti(this._v.set(POD.x + (Math.random() - 0.5) * 0.9, 0.85 + Math.random() * 0.3, POD.z + (Math.random() - 0.5) * 0.9), 10, 0.4, null, 1.4); }
    if (t > this.nextFire) { this.nextFire = t + 0.55 + Math.random() * 0.9; const a = Math.random() * TAU, c = new THREE.Color().setHSL(Math.random(), 1, 0.6); const p = this._v.set(POD.x + Math.cos(a) * (0.5 + Math.random() * 0.6), 0.55 + Math.random() * 0.5, POD.z + Math.sin(a) * (0.5 + Math.random() * 0.6)); fx.firework(p, [c.r, c.g, c.b]); this.sfx3('firework', p, 0.55); }
    for (const c of this.props.crowd) c.amp = 1;
    const a = POD_A + Math.sin(t * 0.24) * 0.8, r = 0.62 + Math.sin(t * 0.17) * 0.1;
    const cp = this._P.set(POD.x + Math.cos(a) * r, 0.2 + Math.sin(t * 0.3) * 0.05, POD.z + Math.sin(a) * r), ct = new V3(POD.x, 0.13, POD.z);
    this.director.free(dt, cp, ct, 40, 2.5, top, 3.2);
  }

  // ------------------------------------------------------------------ frame

  step(dt) {
    this.time += dt; this.stateT += dt;
    const lk = this.pipe.look, dir = this.director, tr = this.track, s = this.state;
    let ts = 1, exposure = 1.02, bars = 0;
    if (s === 'garage') {
      const c = tr.pointAt(GRID_S + 0.01, 0, 0.035, this._P), a = Math.sin(this.time * 0.22) * 0.6;
      const pos = new V3(c.x + Math.cos(a) * 0.6, 0.15 + Math.sin(this.time * 0.31) * 0.03, c.z + Math.sin(a) * 0.6);
      dir.free(dt, pos, c, 36, 3, c, 3.6);
      for (const sl of this.slots) {
        if (!sl.car) continue;
        if (sl.inflate < 1) {
          sl.inflate = Math.min(1, sl.inflate + dt / 1.5); const e = ease.outBack(sl.inflate, 2.2);
          sl.car.setInflate(clamp(e, 0.001, 1.25)); sl.car.tilt.rotation.y = (1 - ease.outCubic(sl.inflate)) * TAU * 1.5;
          sl.car.tilt.position.y = Math.sin(sl.inflate * Math.PI) * 0.05;
          if (Math.random() < 0.8) this.fx.stars(sl.car.group.position, 1, sl.an.accent, 0.5);
          if (sl.inflate >= 1) { sl.car.thump(1.2); this.fx.ring(sl.car.group.position, sl.an.accent, 0.22, 0.45); sl.car.tilt.position.y = 0; }
        }
        sl.car.update(dt, { speed: 0, idle: true });
      }
    } else if (s === 'intro') {
      bars = 0.055;
      const u = clamp(this.stateT / 3.2, 0, 1), e = ease.inOutCubic(u), g = tr.pointAt(GRID_S, 0, 0.03, this._P);
      const p0 = new V3(1.1, 1.75, 3.05), t0 = new V3(-0.2, 0.15, 0.6), p1 = new V3(g.x - 0.42, 0.14, g.z + 0.02), t1 = new V3(g.x + 0.5, 0.04, g.z);
      if (this.stateT < dt * 1.5) dir.cut = true;
      dir.free(dt, p0.lerp(p1, e), t0.lerp(t1, e), lerp(58, 62, e), 30, g, lerp(1.2, 2.4, e));
      for (const sl of this.slots) { sl.car.update(dt, { speed: 0, idle: true }); this.audio.engineSet(sl.i, { rpm: 0.12 + 0.05 * Math.sin(this.time * 9 + sl.i), gain: 0.35 * u, pan: sl.i ? 0.3 : -0.3 }); }
      if (this.stateT >= 3.2) { this.setState('count'); this.countN = -1; }
    } else if (s === 'count') {
      bars = 0.055;
      const n = Math.floor(this.stateT), g = tr.pointAt(GRID_S, 0, 0.03, this._P);
      if (n !== this.countN && n < 3) { this.countN = n; $('#count').innerHTML = `<span>${3 - n}</span>`; this.audio.play('beep'); this.props.setLights(n === 0 ? 1 : n === 1 ? 2 : 2); }
      const push = this.stateT / 3;
      dir.free(dt, new V3(g.x - 0.42 + push * 0.1, 0.14 - push * 0.03, g.z + 0.02), new V3(g.x + 0.5, 0.04, g.z), 62, 4, g, 2.4);
      for (const sl of this.slots) { const rev = 0.25 + 0.3 * Math.abs(Math.sin(this.stateT * 5 + sl.i * 1.3)); sl.car.update(dt, { speed: 0, idle: true, accel: Math.sin(this.stateT * 10 + sl.i) * 1.5 }); this.audio.engineSet(sl.i, { rpm: rev, gain: 0.6, pan: sl.i ? 0.3 : -0.3 }); if (Math.random() < 0.18) this.fx.dust(this._v.copy(sl.car.group.position).addScaledVector(this._T.set(1, 0, 0), -0.075), 1, [0.85, 0.85, 0.85], 0.008, 0.06, 0.016); }
      if (this.stateT >= 3) { this.setState('race'); $('#count').innerHTML = '<span>СТАРТ!</span>'; setTimeout(() => { if (this.state === 'race') $('#count').innerHTML = ''; }, 950); this.audio.play('go'); this.props.setLights(3); dir.shake(0.4); this.simT = 0; this.showT = 0; }
    } else if (s === 'race' || s === 'finish') {
      bars = 0.055;
      ts = dir.timeScale;
      this.simT += dt * ts * this.rec.rate; this.showT += dt;
      const a = this._carFrame(0, dt, ts), b = this._carFrame(1, dt, ts);
      this._events();
      // the leader is the hero (with hysteresis so the camera does not flip-flop)
      const other = this.cs[1 - this.heroIdx], hero0 = this.cs[this.heroIdx];
      if (other.s > hero0.s + 0.06 && this.director.shotT > 0.35) this.heroIdx = 1 - this.heroIdx;
      const hero = this.cs[this.heroIdx], oth = this.cs[1 - this.heroIdx], leaderS = Math.max(a.s, b.s);
      dir.race(dt, hero, oth, leaderS);
      if (hero.dark) exposure = 1.75;
      lk.zoom = damp(lk.zoom, hero.boost && dir.shot.type === 'chase' ? 0.02 : 0, 6, dt);
      // set pieces tied to track position
      if (leaderS > tr.marks.gate + 0.3) this.props.dominoes.trigger(this.simT);
      const fell = this.props.dominoes.update(this.simT); if (fell) this.sfx3('domino', this.props.dominoes.pos(this.props.dominoes.fallen), 0.7, 0.9 + Math.random() * 0.3);
      if (leaderS > tr.marks.finalStraight) this.props.cheer(leaderS, 0.8, 0.8);
      // slow motion audio cue
      const slow = ts < 0.6; if (slow !== this.wasSlow) { this.audio.play(slow ? 'slowIn' : 'slowOut', { gain: 0.8 }); this.wasSlow = slow; }
      this.audio.setTimeScale(clamp(ts, 0.15, 1)); this.audio.setIntensity(clamp(0.45 + leaderS / tr.finishS * 0.55, 0, 1));
      this._hud();
      if (s === 'race' && this.finishShow[0] >= 0 && this.finishShow[1] >= 0) { this.setState('finish'); $('#hud').classList.remove('hidden'); }
      if (s === 'finish' && this.stateT > 2.3) this.startCeremony();
      if (this.simT > this.rec.duration + 1 && s === 'race') this.startCeremony();
    } else if (s === 'podium') {
      this._podium(dt);
    }
    // look
    lk.exposure = damp(lk.exposure, exposure, exposure > lk.exposure ? 3.5 : 2.2, dt);
    lk.bars = damp(lk.bars, bars, 4, dt); lk.flash = Math.max(0, lk.flash - dt * 1.6);
    lk.sat = damp(lk.sat, ts < 0.6 ? 1.2 : 1.08, 5, dt); lk.mb = s === 'race' || s === 'finish' ? 0.6 : 0.3;
    lk.vignette = damp(lk.vignette, ts < 0.6 ? 0.62 : 0.42, 5, dt);
    const simDt = dt * ts;
    this.room.update(this.time); this.props.update(simDt, this.time);
    this.debris.step(Math.min(simDt, 1 / 30)); this.fx.update(simDt);
    this.pipe.render(dt);
  }

  // ------------------------------------------------------------------ debug / automation

  async debugLoad(k0 = 'racer', k1 = 'monster') {
    for (const [i, k] of [[0, k0], [1, k1]]) { const sl = this.slots[i]; sl.name = sampleName(k); $('.name', sl.card).value = sl.name; sl.src = makeSample(k, 3 + i); sl.facing = 0; await this._analyze(sl, true); sl.inflate = 1; sl.car.setInflate(1); const slot = $('.slot', sl.card); slot.classList.add('has', 'done'); }
    return this.slots.map((s) => s.an && s.an.ability);
  }
  /** advance the show by `sec` seconds in fixed steps without rendering every frame (hidden-pane testing) */
  run(sec, fps = 60, renderEvery = 1e9) {
    const n = Math.round(sec * fps), r = this.pipe.render; let k = 0;
    this.pipe.render = (d) => { if (++k % renderEvery === 0) r.call(this.pipe, d); };
    try { for (let i = 0; i < n; i++) this.step(1 / fps); } finally { this.pipe.render = r; }
    this.pipe.render(1 / fps);
    return { state: this.state, simT: +(this.simT || 0).toFixed(2), showT: +(this.showT || 0).toFixed(2), s: this.cs.map((c) => +(c.s || 0).toFixed(2)), shot: this.director.shotIdx, ts: +this.director.timeScale.toFixed(2) };
  }
}

function fmt(t) { const s = Math.max(0, t); return (s < 10 ? '0' : '') + s.toFixed(2); }
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

const app = new App();
window.game = app;

// ---- device check: a clear message instead of a black screen when the device can't run the show
function notice(title, text, tech, onGo) {
  $('#noticeTitle').textContent = title; $('#noticeText').textContent = text; $('#noticeTech').textContent = tech || '';
  const go = $('#noticeGo'); go.style.display = onGo ? '' : 'none';
  if (onGo) go.onclick = () => { $('#notice').classList.add('hidden'); onGo(); };
  $('#loading').classList.add('hidden'); $('#notice').classList.remove('hidden');
}
function deviceProblem() {
  let gl = null;
  try { gl = document.createElement('canvas').getContext('webgl2'); } catch (e) { /* no WebGL at all */ }
  if (!gl) return { hard: true, title: 'Здесь не запустится 3D', text: 'Этому браузеру не хватает WebGL 2, без него детскую комнату не нарисовать. Открой ссылку в свежем Chrome, Edge, Firefox или Safari на компьютере или ноутбуке.' };
  const hdr = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  if (!hdr) return { hard: true, title: 'Видеокарта не тянет эту графику', text: 'Гонке нужна поддержка HDR-рендера, а у этого устройства её нет. Открой ссылку на компьютере или ноутбуке посвежее.' };
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  if (innerWidth < 860 || innerHeight < 480 || (coarse && Math.min(screen.width, screen.height) < 700))
    return { hard: false, title: 'Лучше открыть на компьютере', text: 'ТУРБО-РИСУНКИ сделаны для большого экрана и видеокарты ноутбука или ПК. На телефоне кнопки могут не поместиться, а гонка — тормозить. Открой эту ссылку на компьютере.' };
  return null;
}
const start = () => {
  $('#loading').classList.remove('hidden');
  app.boot().catch((e) => { console.error(e); notice('Не получилось запустить', 'Что-то пошло не так при запуске 3D-графики. Попробуй обновить страницу или открыть ссылку в Chrome или Edge на компьютере.', String(e && e.message ? e.message : e)); });
};
const problem = deviceProblem();
if (!problem) start(); else notice(problem.title, problem.text, '', problem.hard ? null : start);
