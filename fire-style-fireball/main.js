import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* ==========================================================================
 * Fire Style — Grand Fireball
 *
 * Style: painted / cel-shaded anime fire. Every flame surface is an opaque
 * cut-out with hard colour bands and a dark-red ink outline, so the ball keeps
 * a crisp silhouette and real volume (layered shells you can see through the
 * holes of) instead of a soft glowing sphere.
 *
 *   core shell    white-yellow, barely eroded
 *   inner shell   yellow-orange, swirling vortex bands, holes
 *   outer shell   orange-red, displaced into flame tongues, eroded
 *   wisp shell    red tips, heavily eroded
 *   tongues       curved double ribbons textured with flame_mask.png, curling
 *   sprites       flame_flipbook.png particles: crown, mouth stream, tail, burst
 *   embers        ember.png, velocity-stretched
 *   ground        ground_cracks.png glow + shockwave_ring.png + orange lights
 *   post          heat-haze distortion (noise_seamless.png) + bloom
 *
 * Timeline (×1 speed):
 *   0.0-0.9  charge: embers gather at the mouth, mouth glow
 *   0.6-2.2  fire stream from the mouth inflates the fireball
 *   2.4-3.25 launch: the ball accelerates forward trailing a fiery tail
 *   3.25     impact: the ball bursts, shockwave, cracks, embers
 *   3.25-7.0 burn-out and fading embers
 *
 * URL: ?t=2.0 freezes the timeline at 2.0 s (deterministic), &clean hides UI.
 * ========================================================================== */

const T_CHARGE_END = 0.9;
const T_STREAM = [0.6, 2.2];
const T_LAUNCH = 2.4;
const FLIGHT = 0.85;
const T_IMPACT = T_LAUNCH + FLIGHT;
const T_END = 7.0;
const BASE_R = 2.4;

const params = new URLSearchParams(location.search);
const FROZEN = params.has('t') ? parseFloat(params.get('t')) : null;
if (params.has('clean')) document.body.classList.add('clean');

/* -------------------------------------------------------------------------- */
/* Renderer, scene, camera                                                     */
/* -------------------------------------------------------------------------- */

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = false;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#111116');
scene.fog = new THREE.Fog('#111116', 32, 75);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 200);
camera.position.set(-1.5, 4.2, 17.5);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(2.5, 2.0, 0);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 5;
controls.maxDistance = 45;
if (params.has('cam')) camera.position.fromArray(params.get('cam').split(',').map(Number));
if (params.has('look')) controls.target.fromArray(params.get('look').split(',').map(Number));
controls.update();

/* -------------------------------------------------------------------------- */
/* Textures                                                                    */
/* -------------------------------------------------------------------------- */

const loader = new THREE.TextureLoader();
const loadTex = (name, { srgb = true, repeat = false, nearest = false } = {}) => {
  const t = loader.load(`./textures/${name}`);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (nearest) t.minFilter = t.magFilter = THREE.NearestFilter;
  t.anisotropy = 4;
  return t;
};
const TEX = {
  noise: loadTex('noise_seamless.png', { srgb: false, repeat: true }),
  flip: loadTex('flame_flipbook.png'),
  mask: loadTex('flame_mask.png', { srgb: false }),
  ember: loadTex('ember.png'),
  ring: loadTex('shockwave_ring.png'),
  cracks: loadTex('ground_cracks.png'),
  ramp: loadTex('fire_ramp.png'),
  stud: loadTex('baseplate_stud.png', { repeat: true })
};
TEX.ramp.wrapS = TEX.ramp.wrapT = THREE.ClampToEdgeWrapping;

/* -------------------------------------------------------------------------- */
/* Shared GLSL                                                                 */
/* -------------------------------------------------------------------------- */

const OUTLINE = 'vec3(0.32, 0.03, 0.02)';
const GLSL_COMMON = /* glsl */ `
  uniform sampler2D uNoise;
  uniform sampler2D uRamp;
  uniform float uTime;
  // triplanar lookup of the tileable noise; returns all four channels
  vec4 tri4(vec3 p, vec3 w) {
    return texture2D(uNoise, p.yz) * w.x + texture2D(uNoise, p.xz) * w.y + texture2D(uNoise, p.xy) * w.z;
  }
  vec3 fireRamp(float heat) {
    return texture2D(uRamp, vec2(1.0 - clamp(heat, 0.0, 1.0), 0.5)).rgb;
  }
`;

const shared = {
  uNoise: { value: TEX.noise },
  uRamp: { value: TEX.ramp },
  uTime: { value: 0 }
};

/* -------------------------------------------------------------------------- */
/* Flame shell material: displaced, swirling, eroded, cel-shaded              */
/* -------------------------------------------------------------------------- */

function createShellMaterial(o) {
  return new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uDisp: { value: o.disp },
      uHeat: { value: o.heat },
      uErode: { value: o.erode },
      uRimCut: { value: o.rimCut },
      uSwirl: { value: o.swirl ?? 2.5 },
      uSpin: { value: o.spin ?? 0.6 },
      uHot: { value: o.hot ?? 1.6 },
      uSeed: { value: o.seed ?? 0 },
      uFreq: { value: o.freq ?? 0.5 },
      uFlowDir: { value: new THREE.Vector3(0, 1, 0) },
      uBurn: { value: 0 } //      0..1 extra erosion + cooling during the burst
    },
    vertexShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform float uDisp, uSeed, uFreq;
      uniform vec3 uFlowDir;
      varying vec3 vDir;
      varying vec3 vN;
      varying vec3 vView;
      varying float vDisp;
      void main() {
        vec3 n = normalize(position);
        vec3 w = abs(n); w /= (w.x + w.y + w.z);
        vec3 q = n * uFreq + uSeed - uFlowDir * uTime * 0.22;
        vec4 a = tri4(q, w);
        vec4 b = tri4(q * 2.4 + 1.7, w);
        // flames lick along the flow direction (up while forming, backward in flight)
        float lick = 0.35 + 0.65 * max(0.0, dot(n, uFlowDir));
        float disp = (a.r * a.r * 1.3 + b.a * 0.45) * uDisp * lick;
        vec3 p = position * (1.0 + disp);
        vDir = n;
        vDisp = disp;
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vN = normalize(mat3(modelMatrix) * n);
        vView = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform float uHeat, uErode, uRimCut, uSwirl, uSpin, uHot, uSeed, uFreq, uBurn;
      uniform vec3 uFlowDir;
      varying vec3 vDir;
      varying vec3 vN;
      varying vec3 vView;
      varying float vDisp;
      void main() {
        vec3 n = normalize(vDir);
        // vortex: twist the lookup around the flow axis, more toward the poles
        float a = uSwirl * n.y + uTime * uSpin;
        float c = cos(a), s = sin(a);
        vec3 sw = vec3(c * n.x - s * n.z, n.y, s * n.x + c * n.z);
        vec3 w = abs(sw); w /= (w.x + w.y + w.z);
        vec3 flow = uFlowDir * uTime * 0.35;
        vec4 A = tri4(sw * uFreq * 1.1 + uSeed - flow, w);
        vec4 B = tri4(sw * uFreq * 2.6 + uSeed + 3.1 - flow * 1.7, w);
        float rim = 1.0 - abs(dot(normalize(vN), normalize(vView)));
        float body = A.r * 0.55 + B.a * 0.45;
        float cut = uErode + rim * uRimCut + uBurn * 0.55;
        if (body < cut) discard;
        float heat = uHeat + (A.g - 0.5) * 0.8 + (B.r - 0.5) * 0.5 - rim * 0.25 + vDisp * 0.35
                   + (body - cut) * 0.9 - uBurn * 0.45;
        vec3 col = fireRamp(heat);
        // ink line where the flame is eaten away
        float edge = smoothstep(cut, cut + 0.03, body);
        col = mix(${OUTLINE} * 0.7, col, edge);
        float hot = smoothstep(0.62, 0.64, heat);
        gl_FragColor = vec4(col * (1.0 + hot * uHot), 1.0);
      }
    `
  });
}

/* -------------------------------------------------------------------------- */
/* Flame tongue ribbons                                                        */
/* -------------------------------------------------------------------------- */

/** A curling flame tongue: two crossed strips following a spiral arc. */
function buildTongueGeometry(seed) {
  const rng = mulberry(seed * 9301 + 49297);
  const segs = 28;
  const sweep = 1.3 + rng() * 1.1;
  const r0 = 0.78;
  const r1 = 1.45 + rng() * 0.55;
  const w0 = 0.5 + rng() * 0.25;
  const pos = [];
  const uv = [];
  const idx = [];
  for (let strip = 0; strip < 2; strip++) {
    const base = pos.length / 3;
    for (let i = 0; i <= segs; i++) {
      const s = i / segs;
      const a = s * sweep;
      // spiral outward, then hook back inward at the tip like a painted flame
      const r = r0 + (r1 - r0) * Math.sin(s * Math.PI * 0.62) ** 1.2;
      const cx = Math.cos(a) * r;
      const cy = Math.sin(a) * r;
      const w = w0 * Math.pow(1 - s, 0.75) * Math.min(1, s * 6 + 0.25);
      if (strip === 0) {
        const nx = Math.cos(a);
        const ny = Math.sin(a);
        pos.push(cx - nx * w, cy - ny * w, 0, cx + nx * w, cy + ny * w, 0);
      } else {
        pos.push(cx, cy, -w, cx, cy, w);
      }
      uv.push(0, s, 1, s);
    }
    for (let i = 0; i < segs; i++) {
      const a = base + i * 2;
      idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function createTongueMaterial(seed) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...shared, uMask: { value: TEX.mask }, uSeed: { value: seed }, uBurn: { value: 0 }, uHot: { value: 0.7 } },
    vertexShader: /* glsl */ `
      uniform float uTime, uSeed;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 p = position;
        // the tip flicks: rotate in the strip plane, more toward the tip
        float a = sin(uTime * 7.0 + uSeed * 5.0) * 0.12 * uv.y * uv.y;
        float c = cos(a), s = sin(a);
        p.xy = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform sampler2D uMask;
      uniform float uSeed, uBurn, uHot;
      varying vec2 vUv;
      void main() {
        vec4 m = texture2D(uMask, vUv);
        vec4 n = texture2D(uNoise, vec2(vUv.x * 0.45 + uSeed, vUv.y * 0.7 - uTime * 1.1 + uSeed));
        float body = m.r * (0.75 + n.r * 0.6) - uBurn * 0.6;
        if (m.a < 0.5 || body < 0.12) discard;
        float heat = m.r * 0.75 + (n.g - 0.5) * 0.45 - vUv.y * 0.35 + 0.22 - uBurn * 0.4;
        vec3 col = fireRamp(heat);
        col = mix(${OUTLINE} * 0.7, col, smoothstep(0.12, 0.17, body));
        float hot = smoothstep(0.62, 0.64, heat);
        gl_FragColor = vec4(col * (1.0 + hot * uHot), 1.0);
      }
    `
  });
}

/* -------------------------------------------------------------------------- */
/* Stream / tail material: a flame tube scrolling along its length            */
/* -------------------------------------------------------------------------- */

function createStreamMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      ...shared,
      uR0: { value: 0.2 },
      uR1: { value: 1.0 },
      uScroll: { value: 3.0 },
      uLen: { value: 3.0 },
      uFade: { value: 1.0 },
      uHeat: { value: 0.7 },
      uCut: { value: 0.3 },
      uHot: { value: 0.8 }
    },
    vertexShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform float uR0, uR1, uScroll, uLen;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        vUv = uv;
        float v = uv.y;
        vec4 n = texture2D(uNoise, vec2(uv.x, v * uLen * 0.25 - uTime * uScroll * 0.25));
        float r = mix(uR0, uR1, pow(v, 1.4)) * (0.8 + n.r * 0.55);
        vec3 p = vec3(position.x * r, position.y, position.z * r);
        vec4 wp = modelMatrix * vec4(p, 1.0);
        vN = normalize(mat3(modelMatrix) * vec3(position.x, 0.0, position.z));
        vView = normalize(cameraPosition - wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform float uScroll, uLen, uFade, uHot, uHeat, uCut;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        vec4 n = texture2D(uNoise, vec2(vUv.x * 2.0, vUv.y * uLen * 0.3 - uTime * uScroll * 0.3));
        vec4 m = texture2D(uNoise, vec2(vUv.x * 3.0 + 0.37, vUv.y * uLen * 0.6 - uTime * uScroll * 0.5));
        float rim = 1.0 - abs(dot(normalize(vN), normalize(vView)));
        float body = n.r * 0.6 + m.a * 0.4;
        float cut = uCut + rim * 0.3 + (1.0 - uFade) * 0.7 + vUv.y * 0.12;
        if (body < cut) discard;
        float heat = uHeat - rim * 0.45 + (m.g - 0.5) * 0.6 + (body - cut) * 0.7 - (1.0 - uFade) * 0.3 - vUv.y * 0.15;
        vec3 col = fireRamp(heat);
        col = mix(${OUTLINE} * 0.7, col, smoothstep(cut, cut + 0.03, body));
        float hot = smoothstep(0.62, 0.64, heat);
        gl_FragColor = vec4(col * (1.0 + hot * uHot), 1.0);
      }
    `
  });
}

/** Unit tube from y = 0 to y = 1 (radius 1), oriented later with a quaternion. */
function buildTube() {
  const g = new THREE.CylinderGeometry(1, 1, 1, 40, 32, true);
  g.translate(0, 0.5, 0);
  return g;
}

/* -------------------------------------------------------------------------- */
/* Billboard sprite pools (flipbook flames, embers)                           */
/* -------------------------------------------------------------------------- */

const SPRITE_VERT = /* glsl */ `
  attribute vec3 aDir;
  attribute float aLife;
  attribute float aSeed;
  varying vec2 vUv;
  varying float vLife;
  varying float vSeed;
  void main() {
    vUv = uv;
    vLife = aLife;
    vSeed = aSeed;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    vec2 sc = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
    // rotate so the sprite's +Y follows aDir on screen
    vec2 d = (viewMatrix * vec4(aDir, 0.0)).xy;
    float l = length(d);
    d = l > 1e-4 ? d / l : vec2(0.0, 1.0);
    vec2 side = vec2(d.y, -d.x);
    vec2 c = position.x * sc.x * side + (position.y + 0.32) * sc.y * d;
    mv.xy += c;
    gl_Position = projectionMatrix * mv;
  }
`;

class SpritePool {
  constructor(capacity, material, { stretch = 0 } = {}) {
    this.cap = capacity;
    this.stretch = stretch;
    const geo = new THREE.PlaneGeometry(1, 1);
    this.aDir = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aLife = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    this.aSeed = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aDir', this.aDir);
    geo.setAttribute('aLife', this.aLife);
    geo.setAttribute('aSeed', this.aSeed);
    this.mesh = new THREE.InstancedMesh(geo, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.p = [];
  }

  clear() {
    this.p.length = 0;
    this.mesh.count = 0;
  }

  /** o: { pos, vel, size, life, align: +1 tip leads / -1 tip trails, grow, drag, lift, seed } */
  spawn(o) {
    if (this.p.length >= this.cap) return;
    this.p.push({
      pos: o.pos.clone(),
      vel: o.vel.clone(),
      size: o.size,
      grow: o.grow ?? 0.6,
      life: 0,
      max: o.life,
      align: o.align ?? -1,
      drag: o.drag ?? 1.5,
      lift: o.lift ?? 2.0,
      seed: o.seed ?? Math.random()
    });
  }

  update(dt) {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const s = new THREE.Vector3();
    const up = new THREE.Vector3();
    let n = 0;
    for (let i = this.p.length - 1; i >= 0; i--) {
      const p = this.p[i];
      p.life += dt;
      if (p.life >= p.max) {
        this.p[i] = this.p[this.p.length - 1];
        this.p.pop();
      }
    }
    for (const p of this.p) {
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.vel.y += p.lift * dt;
      p.pos.addScaledVector(p.vel, dt);
      if (p.pos.y < 0.05) {
        p.pos.y = 0.05;
        p.vel.y = Math.abs(p.vel.y) * 0.3;
      }
      const k = p.life / p.max;
      const size = p.size * (1 + p.grow * k) * (k < 0.12 ? 0.4 + k * 5 : 1);
      const speed = p.vel.length();
      s.set(size, size * (1 + this.stretch * speed), 1);
      m.compose(p.pos, q, s);
      this.mesh.setMatrixAt(n, m);
      up.copy(p.vel).multiplyScalar(p.align);
      up.y += 0.6;
      this.aDir.setXYZ(n, up.x, up.y, up.z);
      this.aLife.setX(n, k);
      this.aSeed.setX(n, p.seed);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.aDir.needsUpdate = true;
    this.aLife.needsUpdate = true;
    this.aSeed.needsUpdate = true;
  }
}

const flameSpriteMat = new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  uniforms: { ...shared, uFlip: { value: TEX.flip }, uHot: { value: 0.7 } },
  vertexShader: SPRITE_VERT,
  fragmentShader: /* glsl */ `
    ${GLSL_COMMON}
    uniform sampler2D uFlip;
    uniform float uHot;
    varying vec2 vUv;
    varying float vLife;
    varying float vSeed;
    void main() {
      float fr = floor(mod(vSeed * 64.0 + uTime * 26.0, 64.0));
      vec2 cell = vec2(mod(fr, 8.0), 7.0 - floor(fr / 8.0));
      vec4 tx = texture2D(uFlip, (cell + vUv) / 8.0);
      // burn away with age
      float n = texture2D(uNoise, vUv * 0.5 + vSeed * 7.0).r;
      if (tx.a < 0.5 || n < vLife * 1.15 - 0.2) discard;
      // read the painted band back as heat, then cool it with age
      float g = tx.g;
      float heat = g > 0.93 ? 0.9 : g > 0.7 ? 0.71 : g > 0.45 ? 0.53 : g > 0.2 ? 0.35 : g > 0.06 ? 0.19 : 0.04;
      heat -= vLife * 0.55;
      vec3 col = g < 0.06 ? ${OUTLINE} * 0.7 : fireRamp(heat);
      float hot = smoothstep(0.62, 0.64, heat);
      gl_FragColor = vec4(col * (1.0 + hot * uHot), 1.0);
    }
  `
});

const emberMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: { ...shared, uTex: { value: TEX.ember } },
  vertexShader: SPRITE_VERT,
  fragmentShader: /* glsl */ `
    uniform sampler2D uTex;
    varying vec2 vUv;
    varying float vLife;
    varying float vSeed;
    void main() {
      vec4 t = texture2D(uTex, vUv);
      float flick = 0.7 + 0.3 * sin(vSeed * 40.0 + vLife * 30.0);
      float a = t.a * (1.0 - smoothstep(0.6, 1.0, vLife)) * flick;
      vec3 col = mix(t.rgb, vec3(1.0, 0.35, 0.08), smoothstep(0.3, 1.0, vLife));
      gl_FragColor = vec4(col * a * 2.2, 1.0);
    }
  `
});

/* -------------------------------------------------------------------------- */
/* Ground decals: cracks, glow, shockwave                                     */
/* -------------------------------------------------------------------------- */

function createDecalMaterial(tex, { additive = true, cutout = false } = {}) {
  return new THREE.ShaderMaterial({
    transparent: !cutout,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    side: THREE.DoubleSide,
    uniforms: { ...shared, uTex: { value: tex }, uAmount: { value: 0 }, uErode: { value: 0 }, uHot: { value: 1.0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: cutout
      ? /* glsl */ `
        ${GLSL_COMMON}
        uniform sampler2D uTex;
        uniform float uAmount, uErode, uHot;
        varying vec2 vUv;
        void main() {
          vec4 t = texture2D(uTex, vUv);
          float n = texture2D(uNoise, vUv * 1.3 + uTime * 0.05).r;
          if (t.a < 0.5 || n < uErode || uAmount < 0.01) discard;
          float g = t.g;
          float heat = (g > 0.93 ? 0.9 : g > 0.7 ? 0.71 : g > 0.45 ? 0.53 : g > 0.2 ? 0.35 : g > 0.06 ? 0.19 : 0.04) - uErode * 0.5;
          vec3 col = g < 0.06 ? ${OUTLINE} * 0.7 : fireRamp(heat);
          gl_FragColor = vec4(col * (1.0 + smoothstep(0.62, 0.64, heat) * uHot), 1.0);
        }`
      : /* glsl */ `
        uniform sampler2D uTex;
        uniform float uAmount;
        varying vec2 vUv;
        void main() {
          vec4 t = texture2D(uTex, vUv);
          gl_FragColor = vec4(t.rgb * t.a * uAmount, 1.0);
        }`
  });
}

const groundGlowMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: { uAmount: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform float uAmount;
    varying vec2 vUv;
    void main() {
      float r = length(vUv - 0.5) * 2.0;
      float g = exp(-r * r * 4.0);
      vec3 col = mix(vec3(0.9, 0.18, 0.02), vec3(1.0, 0.6, 0.15), g);
      gl_FragColor = vec4(col * g * uAmount, 1.0);
    }
  `
});

/* -------------------------------------------------------------------------- */
/* World: baseplate, caster, target                                            */
/* -------------------------------------------------------------------------- */

TEX.stud.repeat.set(80, 80);
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(80, 80),
  new THREE.MeshStandardMaterial({ map: TEX.stud, bumpMap: TEX.stud, bumpScale: 0.6, roughness: 0.82, metalness: 0.0, color: '#c4c4cc' })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

scene.add(new THREE.HemisphereLight('#9aa3c4', '#3a3230', 1.7));
const moon = new THREE.DirectionalLight('#b9c4ff', 1.1);
moon.position.set(-6, 10, 8);
scene.add(moon);

/** A generic blocky caster crouched forward, breathing fire to +X. */
function buildCaster() {
  const g = new THREE.Group();
  const robe = new THREE.MeshStandardMaterial({ color: '#17151a', roughness: 0.7 });
  const trim = new THREE.MeshStandardMaterial({ color: '#5a1515', roughness: 0.6 });
  const skin = new THREE.MeshStandardMaterial({ color: '#e7c3a4', roughness: 0.6 });
  const hair = new THREE.MeshStandardMaterial({ color: '#0c0b0f', roughness: 0.8 });
  const box = (w, h, d, m, x, y, z, rz = 0) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    b.rotation.z = rz;
    g.add(b);
    return b;
  };
  // legs in a wide stance
  box(0.5, 1.0, 0.5, robe, -0.45, 0.5, 0.35, 0.25);
  box(0.5, 1.0, 0.5, robe, 0.25, 0.45, -0.35, -0.5);
  // torso leaning forward
  box(1.0, 1.1, 0.7, robe, -0.05, 1.25, 0, -0.55);
  box(1.02, 0.12, 0.72, trim, 0.05, 0.95, 0, -0.55);
  // arms: one back, one bracing forward
  box(0.42, 1.0, 0.42, robe, -0.55, 1.35, 0.55, 1.1);
  box(0.42, 1.0, 0.42, robe, 0.35, 1.05, -0.5, -1.2);
  // head with hair and a headband
  box(0.62, 0.62, 0.62, skin, 0.42, 1.78, 0);
  box(0.66, 0.26, 0.66, hair, 0.38, 2.13, 0);
  box(0.2, 0.55, 0.66, hair, 0.12, 1.85, 0);
  box(0.06, 0.12, 0.68, new THREE.MeshStandardMaterial({ color: '#8e9096', metalness: 0.6, roughness: 0.35 }), 0.74, 1.98, 0);
  g.traverse((o) => { if (o.isMesh) o.material.envMapIntensity = 0.3; });
  return g;
}
const caster = buildCaster();
caster.position.set(-6.2, 0, 0);
scene.add(caster);
const MOUTH = new THREE.Vector3(-6.2 + 0.74, 1.7, 0);

function buildTarget() {
  const g = new THREE.Group();
  const m = new THREE.MeshStandardMaterial({ color: '#5d5f66', roughness: 0.85 });
  for (let y = 0; y < 3; y++) {
    for (let z = -1; z <= 1; z++) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(1.2, 1.4, 1.6), m);
      b.position.set(0, 0.7 + y * 1.4, z * 1.65);
      g.add(b);
    }
  }
  return g;
}
const target = buildTarget();
target.position.set(14.2, 0, 0);
scene.add(target);
const IMPACT_X = 12.6;

/* -------------------------------------------------------------------------- */
/* The fireball                                                                */
/* -------------------------------------------------------------------------- */

const ball = new THREE.Group();
scene.add(ball);
const spinRoot = new THREE.Group(); // vortex rotation
ball.add(spinRoot);

const SHELLS = [
  { r: 0.55, mat: createShellMaterial({ disp: 0.08, heat: 1.1, erode: 0.0, rimCut: 0.0, swirl: 3.0, spin: 1.4, hot: 1.6, seed: 0.1, freq: 0.35 }) },
  { r: 0.76, mat: createShellMaterial({ disp: 0.2, heat: 0.74, erode: 0.1, rimCut: 0.12, swirl: 3.4, spin: 1.1, hot: 0.8, seed: 2.3, freq: 0.42 }) },
  { r: 0.9, mat: createShellMaterial({ disp: 0.38, heat: 0.5, erode: 0.2, rimCut: 0.16, swirl: 2.6, spin: 0.8, hot: 0.7, seed: 5.1, freq: 0.5 }) },
  { r: 1.04, mat: createShellMaterial({ disp: 0.6, heat: 0.28, erode: 0.3, rimCut: 0.16, swirl: 2.0, spin: 0.6, hot: 0.6, seed: 8.7, freq: 0.6 }) }
];
const shellGeo = new THREE.IcosahedronGeometry(1, 40);
for (const s of SHELLS) {
  s.mesh = new THREE.Mesh(shellGeo, s.mat);
  s.mesh.scale.setScalar(s.r);
  spinRoot.add(s.mesh);
}

const TONGUES = [];
for (let i = 0; i < 16; i++) {
  const rng = mulberry(i * 131 + 7);
  const mesh = new THREE.Mesh(buildTongueGeometry(i), createTongueMaterial(i * 0.173));
  // random orientation on the sphere; the tongue sweeps in its own plane
  mesh.quaternion.setFromEuler(new THREE.Euler(rng() * Math.PI * 2, rng() * Math.PI * 2, rng() * Math.PI * 2));
  mesh.userData.spin = 0.6 + rng() * 0.9;
  mesh.userData.axis = new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize();
  spinRoot.add(mesh);
  TONGUES.push(mesh);
}

const stream = new THREE.Mesh(buildTube(), createStreamMaterial());
scene.add(stream);
const tail = new THREE.Mesh(buildTube(), createStreamMaterial());
tail.material.uniforms.uScroll.value = 6.0;
tail.material.uniforms.uHeat.value = 0.5;
tail.material.uniforms.uCut.value = 0.4;
stream.material.uniforms.uHeat.value = 0.72;
stream.material.uniforms.uCut.value = 0.34;
scene.add(tail);

const flames = new SpritePool(700, flameSpriteMat);
scene.add(flames.mesh);
const embers = new SpritePool(900, emberMat, { stretch: 0.12 });
scene.add(embers.mesh);

const decalGeo = new THREE.PlaneGeometry(1, 1);
decalGeo.rotateX(-Math.PI / 2);
const crackUnder = new THREE.Mesh(decalGeo, createDecalMaterial(TEX.cracks));
crackUnder.position.y = 0.04;
scene.add(crackUnder);
const crackImpact = new THREE.Mesh(decalGeo, createDecalMaterial(TEX.cracks));
crackImpact.position.set(IMPACT_X, 0.045, 0);
scene.add(crackImpact);
const glowUnder = new THREE.Mesh(decalGeo, groundGlowMat);
glowUnder.position.y = 0.05;
scene.add(glowUnder);
const shockFloor = new THREE.Mesh(decalGeo, createDecalMaterial(TEX.ring, { additive: false, cutout: true }));
shockFloor.position.set(IMPACT_X, 0.06, 0);
scene.add(shockFloor);
const shockAir = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), createDecalMaterial(TEX.ring, { additive: false, cutout: true }));
scene.add(shockAir);

const ballLight = new THREE.PointLight('#ff7a1e', 0, 26, 1.4);
scene.add(ballLight);
const mouthLight = new THREE.PointLight('#ffb050', 0, 8, 1.6);
mouthLight.position.copy(MOUTH).add(new THREE.Vector3(0.4, 0, 0));
scene.add(mouthLight);

/* -------------------------------------------------------------------------- */
/* Post: heat haze + bloom                                                     */
/* -------------------------------------------------------------------------- */

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const haze = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null },
    uNoise: { value: TEX.noise },
    uTime: { value: 0 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uRadius: { value: 0.2 },
    uAspect: { value: 1 },
    uStrength: { value: 0 }
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse, uNoise;
    uniform float uTime, uRadius, uAspect, uStrength;
    uniform vec2 uCenter;
    varying vec2 vUv;
    void main() {
      vec2 d = vUv - uCenter;
      d.x *= uAspect;
      float r = length(d) / max(uRadius, 1e-3);
      // strongest just outside the silhouette, and above it (hot air rises)
      float m = (1.0 - smoothstep(0.9, 2.0, r)) * smoothstep(0.55, 1.0, r) * (1.0 + clamp(d.y / max(uRadius, 1e-3), 0.0, 1.0));
      vec2 n = texture2D(uNoise, vUv * vec2(uAspect, 1.0) * 2.5 + vec2(0.0, -uTime * 0.35)).rg - 0.5;
      gl_FragColor = texture2D(tDiffuse, vUv + n * uStrength * m);
    }
  `
});
composer.addPass(haze);
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.45, 0.25, 1.05);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* -------------------------------------------------------------------------- */
/* Timeline                                                                    */
/* -------------------------------------------------------------------------- */

const ui = {
  size: 1,
  speed: 1,
  loop: true
};
let t = 0;
let rng = mulberry(1);
const acc = {};
const _v = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _flowLocal = new THREE.Vector3();
let shake = 0;

function reset() {
  t = 0;
  rng = mulberry(1);
  for (const k in acc) delete acc[k];
  flames.clear();
  embers.clear();
  shake = 0;
}

function emit(key, rate, dt, fn) {
  acc[key] = (acc[key] ?? 0) + rate * dt;
  while (acc[key] >= 1) {
    acc[key] -= 1;
    fn();
  }
}

const smooth = (a, b, x) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/** Ball radius and positions depend on the size control. */
function layout() {
  const R = BASE_R * ui.size;
  const form = new THREE.Vector3(MOUTH.x + R + 1.4, Math.max(R * 0.92 + 0.2, 1.6), 0);
  const impact = new THREE.Vector3(IMPACT_X - R * 0.35, form.y, 0);
  return { R, form, impact };
}

function step(dt) {
  t += dt;
  const { R, form, impact } = layout();
  shared.uTime.value = t;

  /* ---- phases ---- */
  const charge = smooth(0, T_CHARGE_END, t) * (1 - smooth(T_STREAM[1], T_STREAM[1] + 0.3, t));
  const grow = smooth(T_STREAM[0] + 0.1, T_STREAM[1], t);
  const streamOn = smooth(T_STREAM[0], T_STREAM[0] + 0.25, t) * (1 - smooth(T_STREAM[1] - 0.15, T_STREAM[1] + 0.15, t));
  const flight = Math.min(1, Math.max(0, (t - T_LAUNCH) / FLIGHT));
  const flying = t >= T_LAUNCH && t < T_IMPACT;
  const exploded = t >= T_IMPACT;
  const te = t - T_IMPACT;
  const burst = exploded ? Math.exp(-te * 2.2) : 0;

  /* ---- ball transform ---- */
  const ease = flight * flight * (1.6 - 0.6 * flight); // accelerate into the target
  const pos = _pos.copy(form).lerp(impact, ease);
  const swell = 1 + 0.08 * smooth(T_STREAM[1], T_LAUNCH, t) * (1 - flight);
  const boom = exploded ? 1 + 0.9 * (1 - Math.exp(-te * 7)) : 1;
  const scale = R * Math.max(0.001, grow) * swell * boom;
  ball.position.copy(pos);
  ball.scale.setScalar(scale);
  ball.visible = grow > 0.01 && te < 1.2;
  // flight squash: stretch along the travel axis a little
  if (flying) ball.scale.x *= 1 + 0.18 * Math.min(1, flight * 4);

  spinRoot.rotation.z = -t * 1.2; //  vortex rolling forward
  spinRoot.rotation.y = t * 0.35;

  // flow direction (local): up while forming, backward + up in flight
  const flowWorld = _w.set(flying ? -1 : -0.15, flying ? 0.35 : 1, 0).normalize();
  _q.copy(spinRoot.getWorldQuaternion(new THREE.Quaternion())).invert();
  _flowLocal.copy(flowWorld).applyQuaternion(_q).normalize();
  const burn = exploded ? Math.min(1, te / 0.75) : 0;
  for (const s of SHELLS) {
    s.mat.uniforms.uFlowDir.value.copy(_flowLocal);
    s.mat.uniforms.uBurn.value = burn;
  }
  for (const tg of TONGUES) {
    tg.rotateOnAxis(tg.userData.axis, dt * tg.userData.spin * (flying ? 2.5 : 1));
    tg.material.uniforms.uBurn.value = burn;
  }

  /* ---- mouth stream ---- */
  stream.visible = streamOn > 0.01 && grow > 0.02;
  if (stream.visible) {
    const end = _w.copy(pos).addScaledVector(_v.set(-1, 0, 0), scale * 0.55);
    const dir = end.clone().sub(MOUTH);
    const len = dir.length();
    stream.position.copy(MOUTH);
    stream.quaternion.setFromUnitVectors(_up, dir.normalize());
    stream.scale.set(1, len, 1);
    const u = stream.material.uniforms;
    u.uR0.value = 0.12 + 0.1 * streamOn;
    u.uR1.value = Math.max(0.3, scale * 0.6) * streamOn;
    u.uLen.value = len;
    u.uScroll.value = 4.5;
    u.uFade.value = streamOn;
  }

  /* ---- tail ---- */
  const tailK = flying ? Math.min(1, flight * 3) : exploded ? Math.max(0, 1 - te * 5) : 0;
  tail.visible = tailK > 0.01;
  if (tail.visible) {
    const len = R * (1.2 + 2.6 * tailK);
    tail.position.copy(pos);
    tail.quaternion.setFromUnitVectors(_up, _w.set(-1, 0.12, 0).normalize());
    tail.scale.set(1, len, 1);
    const u = tail.material.uniforms;
    u.uR0.value = scale * 0.85;
    u.uR1.value = scale * 0.25;
    u.uLen.value = len;
    u.uScroll.value = -7.0;
    u.uFade.value = tailK;
  }

  /* ---- particles ---- */
  // charge: embers spiralling into the mouth
  if (t < T_STREAM[0] + 0.3) {
    emit('gather', 90 * charge + 10, dt, () => {
      const a = rng() * Math.PI * 2;
      const r = 1.2 + rng() * 1.5;
      const p = new THREE.Vector3(MOUTH.x + 0.6 + Math.cos(a) * r * 0.6, MOUTH.y + Math.sin(a) * r, (rng() - 0.5) * r * 1.6);
      const v = MOUTH.clone().sub(p).multiplyScalar(2.2).add(new THREE.Vector3(0, 0, Math.cos(a) * 1.5));
      embers.spawn({ pos: p, vel: v, size: 0.07, life: 0.45, align: 1, drag: 0.5, lift: 0, seed: rng() });
    });
  }
  // stream flames riding from the mouth into the ball
  if (streamOn > 0.05 && grow > 0.02) {
    emit('stream', 70 * streamOn, dt, () => {
      const dir = pos.clone().sub(MOUTH).normalize();
      const v = dir.multiplyScalar(9 + rng() * 4).add(new THREE.Vector3(0, (rng() - 0.3) * 1.5, (rng() - 0.5) * 2));
      flames.spawn({ pos: MOUTH.clone().add(new THREE.Vector3(0.2, 0, 0)), vel: v, size: 0.35 + rng() * 0.3, grow: 1.6, life: 0.35 + rng() * 0.15, align: -1, drag: 2.5, lift: 1, seed: rng() });
    });
  }
  // crown: flames licking off the ball's surface
  if (ball.visible && !exploded) {
    emit('crown', (flying ? 130 : 55) * grow, dt, () => {
      const n = new THREE.Vector3(rng() - 0.5, rng() - 0.3, rng() - 0.5).normalize();
      const p = pos.clone().addScaledVector(n, scale * (0.78 + rng() * 0.2));
      const v = n.multiplyScalar(1.2 + rng() * 1.5);
      if (flying) v.add(new THREE.Vector3(-4 - rng() * 4, 0.5, 0));
      flames.spawn({ pos: p, vel: v, size: scale * (0.28 + rng() * 0.22), grow: 0.8, life: 0.4 + rng() * 0.35, align: -1, drag: 1.5, lift: 2.5, seed: rng() });
    });
    emit('sparks', (flying ? 90 : 30) * grow, dt, () => {
      const n = new THREE.Vector3(rng() - 0.5, rng() - 0.2, rng() - 0.5).normalize();
      const p = pos.clone().addScaledVector(n, scale * 0.9);
      const v = n.multiplyScalar(2 + rng() * 3).add(new THREE.Vector3(flying ? -6 : 0, 1.5, 0));
      embers.spawn({ pos: p, vel: v, size: 0.06 + rng() * 0.05, life: 0.8 + rng() * 0.8, align: 1, drag: 0.8, lift: 1.5, seed: rng() });
    });
  }
  // the burst
  if (exploded && !acc.boomDone) {
    acc.boomDone = 1;
    shake = 1;
    const c = impact.clone();
    for (let i = 0; i < 90; i++) {
      const n = new THREE.Vector3(rng() - 0.5, rng() * 0.8 - 0.1, rng() - 0.5).normalize();
      const sp = 5 + rng() * 9;
      flames.spawn({ pos: c.clone().addScaledVector(n, R * 0.5), vel: n.multiplyScalar(sp), size: R * (0.35 + rng() * 0.35), grow: 1.4, life: 0.6 + rng() * 0.6, align: 1, drag: 2.6, lift: 2.2, seed: rng() });
    }
    for (let i = 0; i < 420; i++) {
      const n = new THREE.Vector3(rng() - 0.5, rng() * 0.9, rng() - 0.5).normalize();
      embers.spawn({ pos: c.clone().addScaledVector(n, R * 0.4), vel: n.multiplyScalar(5 + rng() * 14), size: 0.06 + rng() * 0.08, life: 1.2 + rng() * 2.2, align: 1, drag: 0.9, lift: -3.5, seed: rng() });
    }
  }
  // lingering fire on the ground after the burst
  if (exploded && te < 2.2) {
    emit('after', 45 * Math.exp(-te * 1.3), dt, () => {
      const a = rng() * Math.PI * 2;
      const r = rng() * R * 2.2;
      const p = new THREE.Vector3(impact.x + Math.cos(a) * r, 0.2, Math.sin(a) * r);
      flames.spawn({ pos: p, vel: new THREE.Vector3(0, 1.5 + rng(), 0), size: 0.4 + rng() * 0.6, grow: 0.8, life: 0.5 + rng() * 0.4, align: -1, drag: 1.0, lift: 1.5, seed: rng() });
    });
  }
  flames.update(dt);
  embers.update(dt);

  /* ---- ground ---- */
  const groundHeat = ball.visible ? grow * (exploded ? Math.max(0, 1 - te * 3) : 1) : 0;
  crackUnder.position.x = pos.x;
  crackUnder.scale.setScalar(scale * 3.2);
  crackUnder.material.uniforms.uAmount.value = groundHeat * (0.55 + 0.15 * Math.sin(t * 23)) * (flying ? 0.6 : 1);
  glowUnder.position.x = pos.x;
  glowUnder.scale.setScalar(scale * 5);
  groundGlowMat.uniforms.uAmount.value = groundHeat * 0.75 + burst * 1.2;
  if (exploded) glowUnder.position.x = impact.x;
  crackImpact.scale.setScalar(R * 6);
  crackImpact.material.uniforms.uAmount.value = exploded ? Math.min(1, te * 8) * Math.exp(-te * 0.55) * 1.3 : 0;

  const ringK = exploded ? Math.min(1, te / 0.8) : 0;
  const ringEase = 1 - (1 - ringK) ** 3;
  shockFloor.visible = exploded && ringK < 1;
  shockFloor.scale.setScalar(R * (1 + 9 * ringEase));
  shockFloor.material.uniforms.uAmount.value = 1;
  shockFloor.material.uniforms.uErode.value = ringK * 0.95;
  shockAir.visible = exploded && te < 0.5;
  if (shockAir.visible) {
    const k = te / 0.5;
    shockAir.position.copy(impact);
    shockAir.quaternion.copy(camera.quaternion);
    shockAir.scale.setScalar(R * (1.5 + 7 * (1 - (1 - k) ** 3)));
    shockAir.material.uniforms.uAmount.value = 1;
    shockAir.material.uniforms.uErode.value = k * 0.9;
  }

  /* ---- lights ---- */
  const flick = 0.85 + 0.15 * Math.sin(t * 31) * Math.sin(t * 17.3);
  ballLight.position.copy(pos).add(_w.set(0, 0.2, 0));
  if (exploded) ballLight.position.copy(impact);
  ballLight.intensity = (grow * (exploded ? 0 : 1) * 60 + burst * 260) * flick * ui.size;
  ballLight.distance = 18 + R * 6;
  mouthLight.intensity = (charge * 14 + streamOn * 18) * flick;

  /* ---- haze ---- */
  haze.uniforms.uTime.value = t;
  haze.uniforms.uStrength.value = (ball.visible ? 0.012 * grow : 0) + burst * 0.02;

  /* ---- camera shake ---- */
  shake *= Math.exp(-dt * 5);
}

/* -------------------------------------------------------------------------- */
/* Loop                                                                        */
/* -------------------------------------------------------------------------- */

const clock = new THREE.Clock();
const _shakeOff = new THREE.Vector3();
let wait = 0;

function updateHaze() {
  const p = ball.position.clone().project(camera);
  haze.uniforms.uCenter.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
  const dist = camera.position.distanceTo(ball.position);
  const rScreen = (ball.scale.y * 1.1) / (dist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * 2);
  haze.uniforms.uRadius.value = rScreen;
  haze.uniforms.uAspect.value = camera.aspect;
}

function frame() {
  const real = Math.min(clock.getDelta(), 0.05);
  if (FROZEN === null) {
    if (t < T_END) {
      let dt = real * ui.speed;
      while (dt > 0) {
        const d = Math.min(dt, 1 / 60);
        step(d);
        dt -= d;
      }
    } else if (ui.loop) {
      wait += real;
      if (wait > 0.8) {
        wait = 0;
        reset();
      }
    }
  }
  controls.update();
  camera.position.sub(_shakeOff);
  _shakeOff.set((Math.random() - 0.5), (Math.random() - 0.5), 0).multiplyScalar(shake * 0.35);
  camera.position.add(_shakeOff);
  updateHaze();
  document.getElementById('progress').style.width = `${Math.min(100, (t / T_END) * 100)}%`;
  composer.render();
  requestAnimationFrame(frame);
}

function freezeAt(time) {
  reset();
  while (t < time - 1e-6) step(Math.min(1 / 60, time - t));
  shake = 0;
}

/* -------------------------------------------------------------------------- */
/* UI                                                                          */
/* -------------------------------------------------------------------------- */

const $ = (id) => document.getElementById(id);
$('replay').addEventListener('click', () => {
  reset();
  wait = 0;
});
$('size').addEventListener('input', (e) => {
  ui.size = parseFloat(e.target.value);
  $('sizeOut').textContent = ui.size.toFixed(2);
});
$('speed').addEventListener('input', (e) => {
  ui.speed = parseFloat(e.target.value);
  $('speedOut').textContent = ui.speed.toFixed(2);
});
$('loop').addEventListener('change', (e) => {
  ui.loop = e.target.checked;
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

THREE.DefaultLoadingManager.onLoad = () => {
  if (FROZEN !== null) freezeAt(FROZEN);
  requestAnimationFrame(() => requestAnimationFrame(() => { window.__ready = true; }));
};
frame();

/* -------------------------------------------------------------------------- */

function mulberry(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
