// Cinematic render pipeline: planar floor reflections, HDR scene with depth, bokeh depth of field with volumetric
// sun shafts, camera motion blur (cars masked out), bloom, filmic grade with grain / vignette / chromatic aberration.
import * as THREE from 'three';
import { L } from './track.js';

const VERT = /* glsl */`varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const DOF_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tColor; uniform sampler2D tDepth;
uniform vec2 uTexel; uniform float uNear, uFar, uFocus, uAperture, uMaxBlur, uTime, uRays, uIters;
uniform mat4 uInvProj, uCamWorld; uniform vec3 uCamPos, uSunDir, uSunCol;
uniform vec4 uWin; // z0, z1, y0, y1
uniform float uWinX;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float linZ(float d){ return uNear * uFar / (uFar - d * (uFar - uNear)); }
float coc(float z){ return clamp(uAperture * abs(1.0 / uFocus - 1.0 / z), 0.0, uMaxBlur); }
float beam(vec3 p){
  if (p.y < 0.0 || p.x > uWinX) return 0.0;
  float k = (uWinX - p.x) / (-uSunDir.x);
  vec3 q = p - uSunDir * k;
  float zc = 0.5 * (uWin.x + uWin.y), yb = uWin.z + (uWin.w - uWin.z) * 0.62;
  float m = smoothstep(uWin.x, uWin.x + 0.05, q.z) * smoothstep(uWin.y, uWin.y - 0.05, q.z) * smoothstep(uWin.z, uWin.z + 0.05, q.y) * smoothstep(uWin.w, uWin.w - 0.05, q.y);
  m *= smoothstep(0.02, 0.05, abs(q.z - zc)) * smoothstep(0.015, 0.04, abs(q.y - yb));
  return m;
}
void main(){
  float dC = texture2D(tDepth, vUv).x, zC = linZ(dC), cC = coc(zC);
  vec3 col = texture2D(tColor, vUv).rgb;
  if (uMaxBlur > 0.5) {
    float tot = 1.0, radius = 0.6, ang = hash(vUv + fract(uTime)) * 6.2831;
    for (int i = 0; i < 96; i++) {
      if (radius > uMaxBlur || float(i) >= uIters) break;
      ang += 2.39996323;
      vec2 tc = vUv + vec2(cos(ang), sin(ang)) * uTexel * radius;
      float zS = linZ(texture2D(tDepth, tc).x), cS = coc(zS);
      if (zS > zC) cS = clamp(cS, 0.0, cC * 2.0);
      float m = smoothstep(radius - 0.5, radius + 0.5, cS);
      vec3 sc = texture2D(tColor, tc).rgb;
      col += mix(col / tot, min(sc, vec3(24.0)), m); tot += 1.0;
      radius += uMaxBlur * 0.9 / (radius * uIters * 0.062 + 0.5);
    }
    col /= tot;
  }
  if (uRays > 0.001) {
    vec4 v = uInvProj * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec3 dir = normalize((uCamWorld * vec4(normalize(v.xyz / v.w), 0.0)).xyz);
    float cosv = dot(dir, normalize((uCamWorld * vec4(0.0, 0.0, -1.0, 0.0)).xyz));
    float tMax = min(zC / max(cosv, 0.05), 9.0);
    float cs = dot(dir, -uSunDir), g = 0.5;
    float phase = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * cs, 1.5) * 0.28 + 0.12;
    const int STEPS = 22;
    float dt = tMax / float(STEPS), t = dt * hash(vUv * 1.7 + fract(uTime * 0.37)), acc = 0.0;
    for (int i = 0; i < STEPS; i++) {
      vec3 p = uCamPos + dir * t;
      float dust = 0.75 + 0.25 * sin(p.x * 5.1 + p.y * 7.3 + uTime * 0.25) * sin(p.z * 6.2 - p.y * 3.1 - uTime * 0.18);
      acc += beam(p) * dust * dt;
      t += dt;
    }
    col += uSunCol * acc * phase * uRays * 0.045;
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const MB_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tColor; uniform sampler2D tDepth; uniform sampler2D tMask;
uniform mat4 uInvVP, uPrevVP; uniform float uStrength, uZoom; uniform vec2 uCenter;
void main(){
  float d = texture2D(tDepth, vUv).x;
  vec4 wp = uInvVP * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); wp /= wp.w;
  vec4 pc = uPrevVP * wp; vec2 prev = pc.xy / pc.w * 0.5 + 0.5;
  vec2 vel = (vUv - prev) * uStrength + (vUv - uCenter) * uZoom;
  float l = length(vel); if (l > 0.05) vel *= 0.05 / l;
  float mC = texture2D(tMask, vUv).r;
  vel *= 1.0 - mC;
  vec3 col = texture2D(tColor, vUv).rgb; float tot = 1.0;
  if (l > 0.0006) {
    for (int i = 1; i < 10; i++) {
      float f = (float(i) / 9.0 - 0.5);
      vec2 tc = vUv + vel * f;
      float w = 1.0 - texture2D(tMask, tc).r * (1.0 - mC);
      col += texture2D(tColor, tc).rgb * w; tot += w;
    }
  }
  gl_FragColor = vec4(col / tot, 1.0);
}`;

const DOWN_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv; uniform sampler2D tColor; uniform vec2 uTexel; uniform float uThreshold;
vec3 pre(vec3 c){ if (uThreshold <= 0.0) return c; float br = max(c.r, max(c.g, c.b)); float k = max(br - uThreshold, 0.0) / max(br, 1e-4); return min(c * k, vec3(18.0)); }
void main(){
  vec2 t = uTexel;
  vec3 a = pre(texture2D(tColor, vUv + t * vec2(-2, -2)).rgb), b = pre(texture2D(tColor, vUv + t * vec2(0, -2)).rgb), c = pre(texture2D(tColor, vUv + t * vec2(2, -2)).rgb);
  vec3 d = pre(texture2D(tColor, vUv + t * vec2(-2, 0)).rgb), e = pre(texture2D(tColor, vUv).rgb), f = pre(texture2D(tColor, vUv + t * vec2(2, 0)).rgb);
  vec3 g = pre(texture2D(tColor, vUv + t * vec2(-2, 2)).rgb), h = pre(texture2D(tColor, vUv + t * vec2(0, 2)).rgb), i = pre(texture2D(tColor, vUv + t * vec2(2, 2)).rgb);
  vec3 j = pre(texture2D(tColor, vUv + t * vec2(-1, -1)).rgb), k = pre(texture2D(tColor, vUv + t * vec2(1, -1)).rgb), l = pre(texture2D(tColor, vUv + t * vec2(-1, 1)).rgb), m = pre(texture2D(tColor, vUv + t * vec2(1, 1)).rgb);
  vec3 o = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  gl_FragColor = vec4(o, 1.0);
}`;

const UP_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv; uniform sampler2D tColor; uniform sampler2D tAdd; uniform vec2 uTexel; uniform float uRadius;
void main(){
  vec2 t = uTexel * uRadius;
  vec3 o = texture2D(tColor, vUv).rgb * 4.0;
  o += (texture2D(tColor, vUv + vec2(t.x, 0)).rgb + texture2D(tColor, vUv - vec2(t.x, 0)).rgb + texture2D(tColor, vUv + vec2(0, t.y)).rgb + texture2D(tColor, vUv - vec2(0, t.y)).rgb) * 2.0;
  o += texture2D(tColor, vUv + t).rgb + texture2D(tColor, vUv - t).rgb + texture2D(tColor, vUv + vec2(t.x, -t.y)).rgb + texture2D(tColor, vUv + vec2(-t.x, t.y)).rgb;
  gl_FragColor = vec4(o / 16.0 + texture2D(tAdd, vUv).rgb, 1.0);
}`;

const FINAL_FRAG = /* glsl */`
precision highp float;
varying vec2 vUv;
uniform sampler2D tColor; uniform sampler2D tBloom;
uniform float uExposure, uBloom, uTime, uVignette, uGrain, uCA, uFlash, uFade, uSat, uBars, uAspect, uWarm;
float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
vec3 aces(vec3 x){ return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main(){
  vec2 c = vUv - 0.5; float r2 = dot(c, c);
  vec2 off = c * r2 * uCA;
  vec3 col = vec3(texture2D(tColor, vUv + off).r, texture2D(tColor, vUv).g, texture2D(tColor, vUv - off).b);
  vec3 bl = texture2D(tBloom, vUv).rgb;
  col += bl * uBloom;
  col *= uExposure;
  col *= 1.0 - uVignette * smoothstep(0.12, 0.85, r2 * 1.9);
  col = aces(col);
  // grade: gentle S-curve, teal shadows / warm highlights, saturation
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, uSat);
  col = mix(col, col * col * (3.0 - 2.0 * col), 0.22);
  col += (vec3(-0.012, 0.004, 0.02) * (1.0 - l) + vec3(0.02, 0.008, -0.018) * l) * uWarm;
  col = mix(col, vec3(1.0), uFlash);
  col = pow(max(col, 0.0), vec3(1.0 / 2.2));
  col += (hash(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 91.7) - 0.5) * uGrain;
  col *= 1.0 - uFade;
  float bar = step(abs(c.y), 0.5 - uBars);
  gl_FragColor = vec4(col * bar, 1.0);
}`;

const TIERS = {
  ultra: { pr: 2.0, msaa: 4, dof: 64, mb: 1, refl: 0.5, sun: 4096, lamp: 2048, rays: 1 },
  high: { pr: 1.5, msaa: 4, dof: 44, mb: 1, refl: 0.5, sun: 4096, lamp: 2048, rays: 1 },
  medium: { pr: 1.0, msaa: 2, dof: 26, mb: 1, refl: 0.35, sun: 2048, lamp: 1024, rays: 1 },
  low: { pr: 0.8, msaa: 0, dof: 0, mb: 0, refl: 0, sun: 2048, lamp: 1024, rays: 0 },
};
export const QUALITY_ORDER = ['low', 'medium', 'high', 'ultra'];

export class Pipeline {
  constructor(renderer, scene, camera, room) {
    this.renderer = renderer; this.scene = scene; this.camera = camera; this.room = room;
    this.quality = 'high'; this.tier = TIERS.high;
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null); this.quad.frustumCulled = false;
    this.qScene = new THREE.Scene(); this.qScene.add(this.quad); this.qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mk = (frag, uniforms) => new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false });
    const win = L.win;
    this.mDof = mk(DOF_FRAG, {
      tColor: { value: null }, tDepth: { value: null }, uTexel: { value: new THREE.Vector2() }, uNear: { value: 0.01 }, uFar: { value: 30 },
      uFocus: { value: 1 }, uAperture: { value: 2 }, uMaxBlur: { value: 12 }, uTime: { value: 0 }, uRays: { value: 1 }, uIters: { value: 44 },
      uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() },
      uSunDir: { value: L.sunDir.clone() }, uSunCol: { value: new THREE.Vector3(1.0, 0.74, 0.46) }, uWin: { value: new THREE.Vector4(win.z0, win.z1, win.y0, win.y1) }, uWinX: { value: L.room.x1 },
    });
    this.mMB = mk(MB_FRAG, { tColor: { value: null }, tDepth: { value: null }, tMask: { value: null }, uInvVP: { value: new THREE.Matrix4() }, uPrevVP: { value: new THREE.Matrix4() }, uStrength: { value: 0.6 }, uZoom: { value: 0 }, uCenter: { value: new THREE.Vector2(0.5, 0.5) } });
    this.mDown = mk(DOWN_FRAG, { tColor: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: 0 } });
    this.mUp = mk(UP_FRAG, { tColor: { value: null }, tAdd: { value: null }, uTexel: { value: new THREE.Vector2() }, uRadius: { value: 1 } });
    this.mFinal = mk(FINAL_FRAG, {
      tColor: { value: null }, tBloom: { value: null }, uExposure: { value: 1 }, uBloom: { value: 0.35 }, uTime: { value: 0 }, uVignette: { value: 0.42 }, uGrain: { value: 0.035 },
      uCA: { value: 0.012 }, uFlash: { value: 0 }, uFade: { value: 0 }, uSat: { value: 1.08 }, uBars: { value: 0 }, uAspect: { value: 1 }, uWarm: { value: 1 },
    });
    this.maskMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.black = new THREE.Color(0, 0, 0);
    this.prevVP = new THREE.Matrix4(); this.curVP = new THREE.Matrix4(); this.invVP = new THREE.Matrix4(); this.firstFrame = true;
    this.reflCam = new THREE.PerspectiveCamera(); this.reflMatrix = new THREE.Matrix4();
    this.time = 0;
    // look parameters the director animates
    this.look = { focus: 1, aperture: 2.2, maxBlur: 12, exposure: 1, bloom: 0.34, rays: 1, mb: 0.55, zoom: 0, flash: 0, fade: 0, sat: 1.08, bars: 0, vignette: 0.42, ca: 0.012, grain: 0.035 };
    this._installFloorReflection();
    this.w = 0; this.h = 0; this.targets = null;
  }

  setQuality(q) {
    if (!TIERS[q]) return;
    this.quality = q; this.tier = TIERS[q];
    const { sun, lamp } = this.room.lights;
    for (const [l, s] of [[sun, this.tier.sun], [lamp, this.tier.lamp]]) if (l.shadow.mapSize.x !== s) { l.shadow.mapSize.set(s, s); if (l.shadow.map) { l.shadow.map.dispose(); l.shadow.map = null; } }
    this.floorU.reflStrength.value = this.tier.refl > 0 ? 1 : 0;
    this.room.floor.material.envMapIntensity = this.tier.refl > 0 ? 0.3 : 0.75;
    this.w = 0; // force target rebuild
  }

  pixelRatio() { return Math.min(window.devicePixelRatio || 1, this.tier.pr); }

  setSize(cssW, cssH) {
    const pr = this.pixelRatio(), w = Math.max(2, Math.round(cssW * pr)), h = Math.max(2, Math.round(cssH * pr));
    if (w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.renderer.setPixelRatio(1); this.renderer.setSize(w, h, false);
    if (this.targets) for (const t of this.targets.all) t.dispose();
    const hf = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false };
    const all = [];
    const depth = new THREE.DepthTexture(w, h); depth.type = THREE.UnsignedIntType; depth.minFilter = depth.magFilter = THREE.NearestFilter;
    const scene = new THREE.WebGLRenderTarget(w, h, { ...hf, depthBuffer: true, depthTexture: depth, samples: this.tier.msaa }); all.push(scene);
    const a = new THREE.WebGLRenderTarget(w, h, hf), b = new THREE.WebGLRenderTarget(w, h, hf); all.push(a, b);
    const mask = new THREE.WebGLRenderTarget(Math.max(2, w >> 2), Math.max(2, h >> 2), { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true }); all.push(mask);
    let refl = null;
    if (this.tier.refl > 0) {
      refl = new THREE.WebGLRenderTarget(Math.max(2, Math.round(w * this.tier.refl)), Math.max(2, Math.round(h * this.tier.refl)), { ...hf, depthBuffer: true, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      all.push(refl);
    }
    const bloom = [];
    let bw = w >> 1, bh = h >> 1;
    for (let i = 0; i < 6 && bw > 8 && bh > 8; i++) { const t = new THREE.WebGLRenderTarget(bw, bh, hf), u = new THREE.WebGLRenderTarget(bw, bh, hf); bloom.push({ down: t, up: u, w: bw, h: bh }); all.push(t, u); bw >>= 1; bh >>= 1; }
    this.targets = { scene, depth, a, b, mask, refl, bloom, all };
    this.floorU.tRefl.value = refl ? refl.texture : null;
    this.firstFrame = true;
  }

  _installFloorReflection() {
    const mat = this.room.floor.material;
    this.floorU = { tRefl: { value: null }, reflMatrix: { value: this.reflMatrix }, reflStrength: { value: 1 } };
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, this.floorU);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 reflMatrix; varying vec4 vReflPos;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvReflPos = reflMatrix * modelMatrix * vec4(transformed, 1.0);');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform sampler2D tRefl; uniform float reflStrength; varying vec4 vReflPos;')
        .replace('#include <opaque_fragment>', /* glsl */`
        if (reflStrength > 0.0) {
          vec3 wn = inverseTransformDirection(normal, viewMatrix);
          vec2 ruv = vReflPos.xy / vReflPos.w * 0.5 + 0.5 + wn.xz * 0.035;
          float ndv = saturate(dot(normal, normalize(vViewPosition)));
          float fres = 0.045 + 0.955 * pow(1.0 - ndv, 5.0);
          float gloss = 1.0 - roughnessFactor;
          vec3 rc = textureLod(tRefl, ruv, roughnessFactor * 6.5 + 0.6).rgb;
          outgoingLight += min(rc, vec3(30.0)) * fres * gloss * gloss * 1.35 * reflStrength;
        }
        #include <opaque_fragment>`);
    };
    mat.needsUpdate = true;
  }

  _pass(material, target) {
    this.quad.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.qScene, this.qCam);
  }

  render(dt) {
    const r = this.renderer, T = this.targets, cam = this.camera, lk = this.look, tier = this.tier;
    if (!T) return;
    this.time += dt;
    cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    r.shadowMap.needsUpdate = true;
    // 1 — planar reflection of the room in the polished floor
    if (T.refl) {
      const rc = this.reflCam, pos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
      const fwd = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld), up = new THREE.Vector3(0, 1, 0).transformDirection(cam.matrixWorld);
      rc.fov = cam.fov; rc.aspect = cam.aspect; rc.near = cam.near; rc.far = cam.far; rc.updateProjectionMatrix();
      rc.position.set(pos.x, -pos.y, pos.z); rc.up.set(up.x, -up.y, up.z);
      rc.lookAt(pos.x + fwd.x, -(pos.y + fwd.y), pos.z + fwd.z); rc.updateMatrixWorld();
      this.reflMatrix.multiplyMatrices(rc.projectionMatrix, rc.matrixWorldInverse);
      const floor = this.room.floor; floor.visible = false;
      const rugVis = this.room.rugRoad.visible;
      r.setRenderTarget(T.refl); r.setClearColor(this.black, 1); r.clear(); r.render(this.scene, rc);
      floor.visible = true; this.room.rugRoad.visible = rugVis;
    }
    // 2 — car mask (cars are tracked by the camera: they must stay sharp in the motion blur)
    if (tier.mb) {
      const bg = this.scene.background; this.scene.background = null; this.scene.overrideMaterial = this.maskMat;
      cam.layers.set(1); r.setRenderTarget(T.mask); r.setClearColor(this.black, 1); r.clear(); r.render(this.scene, cam);
      cam.layers.set(0); cam.layers.enable(1); this.scene.overrideMaterial = null; this.scene.background = bg;
    }
    // 3 — HDR scene
    r.setRenderTarget(T.scene); r.setClearColor(this.black, 1); r.clear(); r.render(this.scene, cam);
    // 4 — depth of field + sun shafts
    const u = this.mDof.uniforms;
    u.tColor.value = T.scene.texture; u.tDepth.value = T.depth; u.uTexel.value.set(1 / this.w, 1 / this.h);
    u.uNear.value = cam.near; u.uFar.value = cam.far; u.uFocus.value = Math.max(0.03, lk.focus);
    const pxScale = this.h / 1080;
    u.uAperture.value = lk.aperture * pxScale * (35 / Math.max(10, cam.fov)); u.uMaxBlur.value = tier.dof ? lk.maxBlur * pxScale : 0; u.uIters.value = tier.dof;
    u.uTime.value = this.time; u.uRays.value = tier.rays ? lk.rays : 0;
    u.uInvProj.value.copy(cam.projectionMatrixInverse); u.uCamWorld.value.copy(cam.matrixWorld); u.uCamPos.value.setFromMatrixPosition(cam.matrixWorld);
    this._pass(this.mDof, T.a);
    // 5 — motion blur from camera movement
    this.curVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    let src = T.a;
    if (tier.mb && (lk.mb > 0.01 || lk.zoom > 0.001)) {
      const m = this.mMB.uniforms;
      if (this.firstFrame) this.prevVP.copy(this.curVP);
      this.invVP.copy(this.curVP).invert();
      m.tColor.value = T.a.texture; m.tDepth.value = T.depth; m.tMask.value = T.mask.texture; m.uInvVP.value.copy(this.invVP); m.uPrevVP.value.copy(this.prevVP);
      m.uStrength.value = lk.mb * Math.min(1.5, (1 / 60) / Math.max(dt, 1e-3)); m.uZoom.value = lk.zoom;
      this._pass(this.mMB, T.b); src = T.b;
    }
    this.prevVP.copy(this.curVP); this.firstFrame = false;
    // 6 — bloom pyramid
    const B = T.bloom, dn = this.mDown.uniforms, up = this.mUp.uniforms;
    let prev = src, pw = this.w, ph = this.h;
    for (let i = 0; i < B.length; i++) {
      dn.tColor.value = prev.texture; dn.uTexel.value.set(1 / pw, 1 / ph); dn.uThreshold.value = i === 0 ? 1.0 : 0;
      this._pass(this.mDown, B[i].down); prev = B[i].down; pw = B[i].w; ph = B[i].h;
    }
    let acc = B[B.length - 1].down;
    for (let i = B.length - 2; i >= 0; i--) {
      up.tColor.value = acc.texture; up.tAdd.value = B[i].down.texture; up.uTexel.value.set(1 / B[i + 1].w, 1 / B[i + 1].h); up.uRadius.value = 1.0;
      this._pass(this.mUp, B[i].up); acc = B[i].up;
    }
    // 7 — grade to screen
    const f = this.mFinal.uniforms;
    f.tColor.value = src.texture; f.tBloom.value = acc.texture; f.uExposure.value = lk.exposure; f.uBloom.value = lk.bloom; f.uTime.value = this.time;
    f.uVignette.value = lk.vignette; f.uGrain.value = lk.grain; f.uCA.value = lk.ca; f.uFlash.value = lk.flash; f.uFade.value = lk.fade; f.uSat.value = lk.sat; f.uBars.value = lk.bars;
    this._pass(this.mFinal, null);
  }
}

/** Capture the room into a prefiltered environment map so every glossy surface reflects the real room. */
export function bakeEnvironment(renderer, scene, position, hideList = []) {
  const rt = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  const cc = new THREE.CubeCamera(0.05, 20, rt); cc.position.copy(position);
  for (const o of hideList) o.visible = false;
  cc.update(renderer, scene);
  for (const o of hideList) o.visible = true;
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromCubemap(rt.texture);
  rt.dispose(); pm.dispose();
  return env.texture;
}
