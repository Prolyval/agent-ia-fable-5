import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* Shared scene, character, particle systems and materials for every skill. */

export const params = new URLSearchParams(location.search);

/* ---- renderer / scene / camera ------------------------------------------ */

export const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

export const scene = new THREE.Scene();
scene.background = new THREE.Color('#0b0d12');
scene.fog = new THREE.Fog('#0b0d12', 28, 70);

export const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 300);
export const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 6;
controls.maxDistance = 80;
export function frameCamera() {
  // portrait screens: pull back and recentre so caster and target both fit
  const p = Math.min(1, Math.max(0, (1.0 - camera.aspect) / 0.55));
  const ang = -0.08 * p;
  const dist = 19 * (1 + 1.6 * p);
  controls.target.set(0.5 + 0.5 * p, 3.2 + 2.4 * p, 0);
  camera.position.set(controls.target.x - 2 * (1 - p) + Math.sin(ang) * dist, 6.5 + 3 * p, Math.cos(ang) * dist);
}
frameCamera();
if (params.has('cam')) camera.position.fromArray(params.get('cam').split(',').map(Number));
if (params.has('look')) controls.target.fromArray(params.get('look').split(',').map(Number));
controls.update();

/* ---- textures -------------------------------------------------------------- */

const loader = new THREE.TextureLoader();
const loadTex = (name, { srgb = false, repeat = false } = {}) => {
  const t = loader.load(`./textures/${name}`);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
};
export const TEX = {
  noise: loadTex('noise_seamless.png', { repeat: true }),
  spark: loadTex('spark.png', { srgb: true }),
  flare: loadTex('flare_star.png', { srgb: true }),
  water: loadTex('water_streaks.png', { repeat: true }),
  foam: loadTex('foam_ring.png'),
  runes: loadTex('rune_circle.png'),
  fireRing: loadTex('fire_ring.png'),
  scorch: loadTex('scorch.png'),
  puff: loadTex('puff.png'),
  cobble: loadTex('cobble.png', { srgb: true, repeat: true })
};

export const uTime = { value: 0 };
export const uNoise = { value: TEX.noise };

export const GLSL = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uNoise;
  vec3 fireRamp(float h) {
    h = clamp(h, 0.0, 1.0);
    vec3 c = mix(vec3(0.25, 0.02, 0.0), vec3(1.0, 0.22, 0.02), smoothstep(0.0, 0.35, h));
    c = mix(c, vec3(1.0, 0.62, 0.12), smoothstep(0.35, 0.65, h));
    c = mix(c, vec3(1.0, 0.92, 0.6), smoothstep(0.65, 0.9, h));
    return mix(c, vec3(1.0, 1.0, 0.95), smoothstep(0.9, 1.0, h));
  }
  vec3 waterRamp(float h) {
    h = clamp(h, 0.0, 1.0);
    vec3 c = mix(vec3(0.02, 0.09, 0.18), vec3(0.12, 0.45, 0.7), smoothstep(0.0, 0.45, h));
    c = mix(c, vec3(0.55, 0.85, 1.0), smoothstep(0.45, 0.8, h));
    return mix(c, vec3(0.95, 0.99, 1.0), smoothstep(0.8, 1.0, h));
  }
`;

export const PLAIN_VERT = /* glsl */ `
  varying vec2 vUv; varying vec3 vW; varying vec3 vObj; varying vec3 vNw;
  void main() {
    vUv = uv; vObj = position;
    vNw = normalize(mat3(modelMatrix) * normal);
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

export function fxMat(fragmentShader, uniforms = {}, { vertexShader = PLAIN_VERT, additive = true, side = THREE.DoubleSide, depthTest = true, depthWrite = false } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite,
    depthTest,
    side,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    uniforms: { uTime, uNoise, ...uniforms },
    vertexShader,
    fragmentShader
  });
}

/* ---- world ------------------------------------------------------------------ */

TEX.cobble.repeat.set(14, 14);
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(90, 90),
  new THREE.MeshStandardMaterial({ map: TEX.cobble, bumpMap: TEX.cobble, bumpScale: 1.2, roughness: 0.8, color: '#c4c6d0' })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
scene.add(new THREE.HemisphereLight('#9aa5c4', '#2a2725', 1.9));
const moon = new THREE.DirectionalLight('#c9d2ff', 1.0);
moon.position.set(-6, 12, 9);
scene.add(moon);

/* ---- character (blocky R6 figure facing +X) --------------------------------- */

export const hero = new THREE.Group();
hero.position.set(-6, 0, 0);
hero.rotation.y = Math.PI / 2;
scene.add(hero);
const M = {
  skin: new THREE.MeshStandardMaterial({ color: '#f5cd30', roughness: 0.55 }),
  shirt: new THREE.MeshStandardMaterial({ color: '#1f3d8c', roughness: 0.6 }),
  pants: new THREE.MeshStandardMaterial({ color: '#2c7a3d', roughness: 0.6 }),
  face: new THREE.MeshBasicMaterial({ color: '#141414' })
};
const box = (w, h, d, x, y, z, mat, parent = hero) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
};
export const legL = new THREE.Group();
export const legR = new THREE.Group();
legL.position.set(-0.5, 2, 0);
legR.position.set(0.5, 2, 0);
hero.add(legL, legR);
box(0.98, 2, 1, 0, -1, 0, M.pants, legL);
box(0.98, 2, 1, 0, -1, 0, M.pants, legR);
export const torso = box(2, 2, 1, 0, 3, 0, M.shirt);
export const head = new THREE.Group();
head.position.set(0, 4.6, 0);
hero.add(head);
box(1.2, 1.2, 1.2, 0, 0, 0, M.skin, head);
box(0.14, 0.26, 0.02, -0.24, 0.12, 0.61, M.face, head);
box(0.14, 0.26, 0.02, 0.24, 0.12, 0.61, M.face, head);
box(0.5, 0.08, 0.02, 0, -0.22, 0.61, M.face, head);
export const armL = new THREE.Group(); // the casting arm (towards the camera)
export const armR = new THREE.Group();
armL.position.set(-1.5, 3.9, 0);
armR.position.set(1.5, 3.9, 0);
hero.add(armL, armR);
box(0.98, 2, 1, 0, -0.9, 0, M.skin, armL);
box(0.98, 2, 1, 0, -0.9, 0, M.skin, armR);
const _hand = new THREE.Vector3();
export function handPos(out = new THREE.Vector3()) {
  hero.updateMatrixWorld(true);
  return armL.localToWorld(out.set(0, -2.05, 0));
}

/** pose: raise 0..1 = arm forward, up 0..1 = arm towards the sky, crouch 0..1 */
export function pose({ raise = 0, up = 0, crouch = 0, other = 0, t = 0 } = {}) {
  const idle = Math.sin(t * 1.7);
  armL.rotation.set(-raise * Math.PI * 0.5 - up * Math.PI * 0.95, 0, -0.06 - raise * 0.08);
  armR.rotation.set(-other * 0.9 + idle * 0.03, 0, 0.06 + other * 0.25);
  head.position.y = 4.6 + idle * 0.025 - crouch * 0.35;
  head.rotation.x = -up * 0.4 + crouch * 0.15;
  torso.position.y = 3 - crouch * 0.35;
  armL.position.y = armR.position.y = 3.9 - crouch * 0.35;
  legL.rotation.x = -crouch * 0.35;
  legR.rotation.x = crouch * 0.25;
}

/* ---- CPU particle pool --------------------------------------------------------
 * One InstancedMesh per pool. Each particle carries its own colours (aC0 hot ->
 * aC1 cold), so a single pool serves water, photons and fire.
 *   kind 'spark': quad stretched along velocity, additive
 *   kind 'puff' : rotated billow (puff.png + noise erosion); additive (fire, glow
 *                 mist) or alpha blended (smoke, dust, mist)
 * ------------------------------------------------------------------------------ */

const SPRITE_VERT = /* glsl */ `
  attribute vec3 aDir;
  attribute float aLife, aSeed, aRot;
  attribute vec3 aC0, aC1;
  uniform float uAlign, uLift;
  varying vec2 vUv; varying float vLife, vSeed; varying vec3 vC0, vC1;
  void main() {
    vUv = uv; vLife = aLife; vSeed = aSeed; vC0 = aC0; vC1 = aC1;
    vec2 sc = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
    vec4 wc = modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    wc.y = max(wc.y, sc.y * 0.34 * uLift); // keep soft puffs from slicing into the floor
    vec4 mv = viewMatrix * wc;
    vec2 d;
    if (uAlign > 0.5) {
      d = (viewMatrix * vec4(aDir, 0.0)).xy;
      float l = length(d);
      d = l > 1e-4 ? d / l : vec2(0.0, 1.0);
    } else {
      d = vec2(sin(aRot), cos(aRot));
    }
    vec2 side = vec2(d.y, -d.x);
    mv.xy += position.x * sc.x * side + position.y * sc.y * d;
    gl_Position = projectionMatrix * mv;
  }
`;

const SPARK_FRAG = /* glsl */ `
  uniform sampler2D uMap;
  varying vec2 vUv; varying float vLife, vSeed; varying vec3 vC0, vC1;
  void main() {
    vec4 t = texture2D(uMap, vUv);
    float f = smoothstep(0.0, 0.05, vLife) * (1.0 - smoothstep(0.55, 1.0, vLife));
    vec3 c = mix(vC0, vC1, smoothstep(0.0, 0.8, vLife));
    gl_FragColor = vec4(c * t.a * f * (0.6 + 0.6 * t.r), 1.0);
  }
`;

const PUFF_FRAG = /* glsl */ `
  uniform sampler2D uMap, uNoise;
  uniform float uAdd;
  varying vec2 vUv; varying float vLife, vSeed; varying vec3 vC0, vC1;
  void main() {
    vec4 p = texture2D(uMap, vUv);
    float n = texture2D(uNoise, vUv * 0.7 + vec2(vSeed * 0.37, vSeed * 0.71 - vLife * 0.25)).r;
    float shape = p.a * (0.55 + 0.45 * p.r) + (n - 0.5) * 0.55;
    float er = vLife * 0.85;
    float rad = 1.0 - smoothstep(0.32, 0.5, length(vUv - 0.5));
    float m = smoothstep(er, er + 0.22, shape) * rad * smoothstep(0.0, 0.2, p.a);
    if (m < 0.003) discard;
    float fadeIn = smoothstep(0.0, 0.08, vLife);
    if (uAdd > 0.5) {
      float heat = clamp((shape - er) * 1.6, 0.0, 1.0) * (1.0 - vLife * 0.6);
      vec3 c = mix(vC1, vC0, smoothstep(0.1, 0.85, heat)) * (0.15 + heat * 0.5);
      gl_FragColor = vec4(c * m * fadeIn, 1.0);
    } else {
      float lit = mix(0.55, 1.15, p.g) * (0.8 + 0.4 * n);
      vec3 c = mix(vC1, vC0, p.g) * lit;
      gl_FragColor = vec4(c, m * fadeIn * (1.0 - smoothstep(0.6, 1.0, vLife)));
    }
  }
`;

export class Pool {
  constructor(capacity, { kind = 'spark', additive = true, renderOrder = 10 } = {}) {
    this.cap = capacity;
    const geo = new THREE.PlaneGeometry(1, 1);
    const A = (n) => new THREE.InstancedBufferAttribute(new Float32Array(capacity * n), n).setUsage(THREE.DynamicDrawUsage);
    this.attr = { aDir: A(3), aLife: A(1), aSeed: A(1), aRot: A(1), aC0: A(3), aC1: A(3) };
    for (const k in this.attr) geo.setAttribute(k, this.attr[k]);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uMap: { value: kind === 'spark' ? TEX.spark : TEX.puff },
        uNoise,
        uAlign: { value: kind === 'spark' ? 1 : 0 },
        uLift: { value: kind === 'spark' ? 0 : 1 },
        uAdd: { value: additive ? 1 : 0 }
      },
      vertexShader: SPRITE_VERT,
      fragmentShader: kind === 'spark' ? SPARK_FRAG : PUFF_FRAG
    });
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = renderOrder;
    scene.add(this.mesh);
    this.kind = kind;
    this.p = [];
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
  }

  clear() {
    this.p.length = 0;
    this.mesh.count = 0;
  }

  /**
   * o: pos, vel, life, size | (w, l), stretch, grow, drag, gravity, bounce (-1 none),
   *    c0, c1 ([r,g,b] HDR), rot, spin, seed, delay
   */
  spawn(o) {
    if (this.p.length >= this.cap) return;
    this.p.push({
      pos: o.pos.clone(),
      vel: o.vel ? o.vel.clone() : new THREE.Vector3(),
      dir: new THREE.Vector3(0, 1, 0),
      w: o.w ?? o.size,
      l: o.l ?? o.size,
      stretch: o.stretch ?? 0,
      grow: o.grow ?? 0,
      drag: o.drag ?? 0,
      gravity: o.gravity ?? 0,
      bounce: o.bounce ?? -1,
      c0: o.c0,
      c1: o.c1 ?? o.c0,
      rot: o.rot ?? Math.random() * 6.28,
      spin: o.spin ?? 0,
      seed: o.seed ?? Math.random() * 10,
      life: -(o.delay ?? 0),
      max: o.life
    });
  }

  update(dt) {
    for (let i = this.p.length - 1; i >= 0; i--) {
      const p = this.p[i];
      p.life += dt;
      if (p.life >= p.max) {
        this.p[i] = this.p[this.p.length - 1];
        this.p.pop();
      }
    }
    const a = this.attr;
    let n = 0;
    for (const p of this.p) {
      if (p.life < 0) continue;
      p.vel.multiplyScalar(Math.exp(-p.drag * dt));
      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      if (p.bounce >= 0 && p.pos.y < 0.03) {
        p.pos.y = 0.03;
        p.vel.y = Math.abs(p.vel.y) * p.bounce;
        p.vel.x *= 0.7;
        p.vel.z *= 0.7;
      }
      p.rot += p.spin * dt;
      const sp = p.vel.length();
      if (sp > 0.05) p.dir.copy(p.vel).divideScalar(sp);
      const k = p.life / p.max;
      const g = 1 + p.grow * k;
      this._s.set(p.w * g, (p.l + p.stretch * sp) * g, 1);
      this._m.compose(p.pos, this._q, this._s);
      this.mesh.setMatrixAt(n, this._m);
      a.aDir.setXYZ(n, p.dir.x, p.dir.y, p.dir.z);
      a.aLife.setX(n, k);
      a.aSeed.setX(n, p.seed);
      a.aRot.setX(n, p.rot);
      a.aC0.setXYZ(n, p.c0[0], p.c0[1], p.c0[2]);
      a.aC1.setXYZ(n, p.c1[0], p.c1[1], p.c1[2]);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    for (const k in a) a[k].needsUpdate = true;
  }
}

export const pools = {
  sparks: new Pool(2200, { kind: 'spark', renderOrder: 12 }),
  glow: new Pool(900, { kind: 'puff', additive: true, renderOrder: 11 }), // fire, glowing mist, foam
  smoke: new Pool(700, { kind: 'puff', additive: false, renderOrder: 9 }) // smoke, dust, mist
};

/* ---- debris: instanced low-poly rocks with glowing hot faces ---------------- */

export class Debris {
  constructor(capacity) {
    const geo = new THREE.DodecahedronGeometry(0.5, 0);
    const mat = new THREE.MeshStandardMaterial({ color: '#2a2622', roughness: 0.9, emissive: '#ff5a10', emissiveIntensity: 0 });
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aHeat;\nvarying float vHeat;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHeat = aHeat;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying float vHeat;')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance = vec3(1.0, 0.3, 0.04) * vHeat * vHeat * 1.6;');
    };
    this.heat = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aHeat', this.heat);
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity);
    this.mesh.count = 0;
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.p = [];
    this.cap = capacity;
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
    this._e = new THREE.Euler();
  }
  clear() {
    this.p.length = 0;
    this.mesh.count = 0;
  }
  spawn(pos, vel, size, life, heat = 1) {
    if (this.p.length >= this.cap) return;
    this.p.push({ pos: pos.clone(), vel: vel.clone(), size, life: 0, max: life, heat, rot: new THREE.Vector3(Math.random() * 6, Math.random() * 6, Math.random() * 6), av: new THREE.Vector3().randomDirection().multiplyScalar(4 + Math.random() * 8) });
  }
  update(dt) {
    let n = 0;
    for (let i = this.p.length - 1; i >= 0; i--) {
      if ((this.p[i].life += dt) >= this.p[i].max) {
        this.p[i] = this.p[this.p.length - 1];
        this.p.pop();
      }
    }
    for (const p of this.p) {
      p.vel.y -= 16 * dt;
      p.pos.addScaledVector(p.vel, dt);
      const r = p.size * 0.5;
      if (p.pos.y < r) {
        p.pos.y = r;
        p.vel.y = Math.abs(p.vel.y) * 0.3;
        p.vel.x *= 0.6;
        p.vel.z *= 0.6;
        p.av.multiplyScalar(0.6);
      }
      p.rot.addScaledVector(p.av, dt);
      const k = p.life / p.max;
      const s = p.size * (k > 0.85 ? 1 - (k - 0.85) / 0.15 : 1);
      this._q.setFromEuler(this._e.set(p.rot.x, p.rot.y, p.rot.z));
      this._m.compose(p.pos, this._q, this._s.set(s, s * 0.8, s));
      this.mesh.setMatrixAt(n, this._m);
      this.heat.setX(n, p.heat * Math.max(0, 1 - k * 1.8));
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.heat.needsUpdate = true;
  }
}
export const debris = new Debris(140);

/* ---- common one-off meshes ------------------------------------------------- */

export const quad = new THREE.PlaneGeometry(1, 1);

/** textured additive decal lying on the ground (uses A as mask, colour from uC0/uC1 by R) */
export function groundDecal(map, { y = 0.03, additive = true } = {}) {
  const m = new THREE.Mesh(
    quad,
    fxMat(
      /* glsl */ `
        uniform sampler2D uMap; uniform vec3 uC0, uC1; uniform float uAlpha;
        varying vec2 vUv;
        void main() {
          vec4 t = texture2D(uMap, vUv);
          gl_FragColor = vec4(mix(uC1, uC0, t.r) * t.a * uAlpha, ${additive ? '1.0' : 't.a * uAlpha'});
        }
      `,
      { uMap: { value: map }, uC0: { value: new THREE.Color(1, 1, 1) }, uC1: { value: new THREE.Color(1, 1, 1) }, uAlpha: { value: 0 } },
      { additive }
    )
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = y;
  m.renderOrder = 2;
  m.visible = false;
  scene.add(m);
  return m;
}

/** camera-facing additive sprite (flare etc.) */
export function billboard(map, { depthTest = true } = {}) {
  const m = new THREE.Mesh(
    quad,
    fxMat(
      /* glsl */ `
        uniform sampler2D uMap; uniform vec3 uC0; uniform float uAlpha;
        varying vec2 vUv;
        void main() { vec4 t = texture2D(uMap, vUv); gl_FragColor = vec4(t.rgb * uC0 * t.a * uAlpha, 1.0); }
      `,
      { uMap: { value: map }, uC0: { value: new THREE.Color(1, 1, 1) }, uAlpha: { value: 0 } },
      { depthTest }
    )
  );
  m.renderOrder = 20;
  m.visible = false;
  m.onBeforeRender = () => m.quaternion.copy(camera.quaternion);
  scene.add(m);
  return m;
}

/* ---- post ------------------------------------------------------------------- */

export const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
export const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.5, 0.35, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* ---- helpers ----------------------------------------------------------------- */

export const sstep = (a, b, x) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
export const clamp01 = (x) => Math.min(1, Math.max(0, x));
export const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);
export const easeIn = (x) => Math.pow(clamp01(x), 2.2);
export const lerp = (a, b, k) => a + (b - a) * k;

export function mulberry(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** fixed-rate emitter: calls fn n times per second, deterministic */
export function makeEmitter() {
  const acc = {};
  return {
    reset() {
      for (const k in acc) delete acc[k];
    },
    emit(key, rate, dt, fn) {
      acc[key] = (acc[key] ?? 0) + rate * dt;
      while (acc[key] >= 1) {
        acc[key] -= 1;
        fn();
      }
    }
  };
}

export const shake = { v: 0 };
export function pointLight(color, distance = 20, decay = 1.5) {
  const l = new THREE.PointLight(color, 0, distance, decay);
  scene.add(l);
  return l;
}
