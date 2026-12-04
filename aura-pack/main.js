import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* ==========================================================================
 * Aura Pack — three looping character auras
 *
 *   0  BLACK HOLE       black event horizon above the head, tilted golden
 *                       accretion disk with differential rotation, lensed
 *                       photon ring, orbiting gold streaks, whirlpool rings on
 *                       the ground, in-spiralling flecks, screen-space lensing
 *   1  NEBULA WINGS     ten flame-feather blades with a flowing nebula interior,
 *                       twinkling stars and tip flicker, flapping; a pink spiral
 *                       galaxy under the feet, rising sparkles
 *   2  SUPERNOVA CROWN  faceted crystal star (two counter-rotating layers) on the
 *                       back, pulsing core flare and god rays, holographic bubble
 *                       with dashed orbit rings, HUD rings on the floor, orbiting
 *                       crystal shards
 *
 * Every particle is simulated on the GPU (position is a pure function of time),
 * so the auras loop forever at no CPU cost.
 *
 * URL: ?aura=0|1|2  ?t=3.2 (freeze time)  &clean (hide UI)  &cam=x,y,z  &look=x,y,z
 * ========================================================================== */

const params = new URLSearchParams(location.search);
const FROZEN = params.has('t') ? parseFloat(params.get('t')) : null;
if (params.has('clean')) document.body.classList.add('clean');

const AURA_COLORS = [new THREE.Color('#ffb24a'), new THREE.Color('#ff4fd2'), new THREE.Color('#5fe3ff')];

/* -------------------------------------------------------------------------- */
/* Renderer, scene, camera                                                     */
/* -------------------------------------------------------------------------- */

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const BG = new THREE.Color('#070a1c');
scene.background = BG;

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 400);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.53;
controls.minDistance = 6;
controls.maxDistance = 45;
controls.autoRotateSpeed = 0.6;
function frameCamera() {
  const portrait = Math.min(1, camera.aspect);
  const dist = 19 / Math.pow(Math.max(portrait, 0.5), 0.85);
  controls.target.set(0, 4.6, 0);
  camera.position.set(0, 5.6, dist);
}
frameCamera();
if (params.has('cam')) camera.position.fromArray(params.get('cam').split(',').map(Number));
if (params.has('look')) controls.target.fromArray(params.get('look').split(',').map(Number));
controls.update();

/* -------------------------------------------------------------------------- */
/* Textures and shared uniforms                                                */
/* -------------------------------------------------------------------------- */

const loader = new THREE.TextureLoader();
const loadTex = (name, { srgb = true, repeat = false } = {}) => {
  const t = loader.load(`./textures/${name}`);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
};
const TEX = {
  noise: loadTex('noise_seamless.png', { srgb: false, repeat: true }),
  streaks: loadTex('streaks.png', { srgb: false, repeat: true }),
  flare: loadTex('flare_star.png'),
  spark: loadTex('spark.png'),
  sparkle: loadTex('sparkle.png'),
  shard: loadTex('shard.png'),
  feather: loadTex('feather.png', { srgb: false })
};

const uTime = { value: 0 };
const uNoise = { value: TEX.noise };
const uStreaks = { value: TEX.streaks };

const HEAD = /* glsl */ `
  uniform float uTime, uLevel;
  uniform sampler2D uNoise;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
`;

const PLAIN_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vW;
  varying vec3 vObj;
  void main() {
    vUv = uv;
    vObj = position;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

function additive(uniforms, fragmentShader, { vertexShader = PLAIN_VERT, side = THREE.DoubleSide, depthTest = true } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest,
    side,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime, uNoise, ...uniforms },
    vertexShader,
    fragmentShader
  });
}

/* -------------------------------------------------------------------------- */
/* Sky, stars, floor                                                           */
/* -------------------------------------------------------------------------- */

const uTint = { value: AURA_COLORS[0].clone() };
const uTintAmt = { value: 0 };

const sky = new THREE.Mesh(
  new THREE.SphereGeometry(200, 48, 24),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: { uTime, uNoise, uTint, uTintAmt },
    vertexShader: PLAIN_VERT,
    fragmentShader: /* glsl */ `
      uniform float uTime, uTintAmt;
      uniform sampler2D uNoise;
      uniform vec3 uTint;
      varying vec3 vW;
      void main() {
        vec3 d = normalize(vW);
        vec2 uv = vec2(atan(d.z, d.x) / 6.28318 * 3.0, d.y * 1.2);
        float c = texture2D(uNoise, uv + vec2(uTime * 0.004, 0.0)).r;
        float c2 = texture2D(uNoise, uv * 2.0 + 0.3).g;
        float neb = pow(smoothstep(0.45, 0.95, c * 0.7 + c2 * 0.45), 3.0) * smoothstep(-0.05, 0.4, d.y);
        vec3 col = mix(vec3(0.012, 0.016, 0.05), vec3(0.03, 0.045, 0.12), smoothstep(-0.2, 0.6, d.y));
        col += mix(vec3(0.02, 0.03, 0.08), uTint * 0.05, uTintAmt) * neb * 0.6;
        gl_FragColor = vec4(col, 1.0);
      }
    `
  })
);
scene.add(sky);

{
  const n = 1800;
  const pos = new Float32Array(n * 3);
  const rnd = new Float32Array(n);
  const r = mulberry(5);
  for (let i = 0; i < n; i++) {
    const u = r() * 2 - 1;
    const a = r() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const y = Math.abs(u) * 0.9 + 0.02;
    pos.set([Math.cos(a) * s * 150, y * 150 - 10, Math.sin(a) * s * 150], i * 3);
    rnd[i] = r();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aR', new THREE.BufferAttribute(rnd, 1));
  scene.add(
    new THREE.Points(
      g,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        uniforms: { uTime, uPx: { value: renderer.getPixelRatio() } },
        vertexShader: /* glsl */ `
          attribute float aR; uniform float uTime, uPx; varying float vA;
          void main() {
            vA = (0.35 + 0.65 * aR) * (0.6 + 0.4 * sin(uTime * (1.0 + aR * 3.0) + aR * 50.0));
            gl_PointSize = (1.0 + aR * aR * 3.0) * uPx;
            gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          }
        `,
        fragmentShader: /* glsl */ `
          varying float vA;
          void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.75, 0.85, 1.0) * vA * smoothstep(0.5, 0.0, d), 1.0); }
        `
      })
    )
  );
}

const uGlowCol = { value: AURA_COLORS[0].clone() };
const uGlow = { value: 0 };
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(500, 500),
  new THREE.ShaderMaterial({
    uniforms: { uGlowCol, uGlow, uBg: { value: new THREE.Vector3(0.0165, 0.023, 0.065) } },
    vertexShader: PLAIN_VERT,
    fragmentShader: /* glsl */ `
      uniform vec3 uGlowCol, uBg;
      uniform float uGlow;
      varying vec3 vW;
      void main() {
        vec2 p = vW.xz;
        float r = length(p);
        vec2 q = p / 2.5;
        vec2 g = abs(fract(q - 0.5) - 0.5) / fwidth(q);
        float line = 1.0 - min(min(g.x, g.y), 1.0);
        vec3 col = vec3(0.012, 0.017, 0.045) + line * vec3(0.035, 0.06, 0.16) * (1.0 - smoothstep(8.0, 30.0, r));
        col += uGlowCol * (exp(-r * r / 14.0) * 0.45 + exp(-r * r / 60.0) * 0.12) * uGlow;
        col = mix(col, uBg, smoothstep(18.0, 90.0, r));
        gl_FragColor = vec4(col, 1.0);
      }
    `
  })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

/* -------------------------------------------------------------------------- */
/* Character (blocky R6-style figure)                                          */
/* -------------------------------------------------------------------------- */

scene.add(new THREE.HemisphereLight('#9fb2ff', '#141830', 1.1));
const keyLight = new THREE.DirectionalLight('#e6ecff', 1.2);
keyLight.position.set(4, 9, 10);
scene.add(keyLight);
const auraLight = new THREE.PointLight('#ffffff', 0, 22, 1.4);
auraLight.position.set(0, 4.5, -1.2);
scene.add(auraLight);
const rimLight = new THREE.PointLight('#ffffff', 0, 14, 1.6);
rimLight.position.set(0, 1.0, 2.5);
scene.add(rimLight);

const hero = new THREE.Group();
scene.add(hero);
const skin = new THREE.MeshStandardMaterial({ color: '#dcdde3', roughness: 0.62, metalness: 0.0 });
const box = (w, h, d, x, y, z, parent = hero) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), skin);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
};
box(0.95, 2, 1, -0.5, 1, 0);
box(0.95, 2, 1, 0.5, 1, 0);
const torso = box(2, 2, 1, 0, 3, 0);
const head = box(1.15, 1.15, 1.15, 0, 4.6, 0);
const armL = new THREE.Group();
const armR = new THREE.Group();
armL.position.set(-1.5, 3.9, 0);
armR.position.set(1.5, 3.9, 0);
hero.add(armL, armR);
box(0.95, 2, 1, 0, -0.9, 0, armL);
box(0.95, 2, 1, 0, -0.9, 0, armR);

/* -------------------------------------------------------------------------- */
/* GPU particles: position is a pure function P(time, random)                  */
/* -------------------------------------------------------------------------- */

function gpuParticles({ count, map, body, size = 0.15, stretch = 0, color = [1, 1, 1], gain = 1, seed = 1 }) {
  const base = new THREE.PlaneGeometry(1, 1);
  const g = new THREE.InstancedBufferGeometry();
  g.index = base.index;
  g.setAttribute('position', base.getAttribute('position'));
  g.setAttribute('uv', base.getAttribute('uv'));
  const r = mulberry(seed);
  const a = new Float32Array(count * 4);
  for (let i = 0; i < a.length; i++) a[i] = r();
  g.setAttribute('aRand', new THREE.InstancedBufferAttribute(a, 4));
  g.instanceCount = count;
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime,
      uLevel: { value: 0 },
      uMap: { value: map },
      uSize: { value: size },
      uStretch: { value: stretch },
      uColor: { value: new THREE.Vector3(...color) },
      uGain: { value: gain },
      uFrame: { value: new THREE.Matrix4() }
    },
    vertexShader: /* glsl */ `
      uniform float uTime, uLevel, uSize, uStretch;
      uniform mat4 uFrame;
      attribute vec4 aRand;
      varying vec2 vUv;
      varying float vA;
      vec3 P(float t, vec4 r, out float a) { ${body} }
      void main() {
        float a, a2;
        vec3 p = P(uTime, aRand, a);
        vec3 p2 = P(uTime + 0.03, aRand, a2);
        vec4 mv = viewMatrix * uFrame * vec4(p, 1.0);
        vec4 mv2 = viewMatrix * uFrame * vec4(p2, 1.0);
        vec2 d = mv2.xy - mv.xy;
        float l = length(d);
        float s = uSize * (0.45 + aRand.w * 0.9);
        vec2 dir;
        float len = s;
        if (uStretch > 0.0) {
          dir = l > 1e-5 ? d / l : vec2(0.0, 1.0);
          len = s * (1.0 + uStretch * l / 0.03);
        } else {
          float sp = uTime * (aRand.x - 0.5) * 3.0 + aRand.y * 6.28;
          dir = vec2(sin(sp), cos(sp));
          len = s * (uStretch < 0.0 ? -uStretch : 1.0);
        }
        vec2 side = vec2(dir.y, -dir.x);
        mv.xy += position.x * s * side + position.y * len * dir;
        vUv = uv;
        vA = a * uLevel;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      uniform vec3 uColor;
      uniform float uGain;
      varying vec2 vUv;
      varying float vA;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        gl_FragColor = vec4(t.rgb * uColor * t.a * vA * uGain, 1.0);
      }
    `
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  return m;
}

/** Arc band of radius 1 in the XZ plane, width along Y; uv.x runs tail -> head. */
function ribbonGeo(span, width, seed) {
  const seg = 80;
  const pos = [];
  const uv = [];
  const sd = [];
  const idx = [];
  for (let i = 0; i <= seg; i++) {
    const u = i / seg;
    const a = u * span;
    const w = width * (0.2 + 0.8 * Math.pow(u, 0.6));
    for (let j = 0; j <= 1; j++) {
      pos.push(Math.cos(a), (j - 0.5) * w, Math.sin(a));
      uv.push(u, j);
      sd.push(seed);
    }
  }
  for (let i = 0; i < seg; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(sd, 1));
  g.setIndex(idx);
  return g;
}

const quad = new THREE.PlaneGeometry(1, 1);
function groundDecal(mat, size) {
  const m = new THREE.Mesh(quad, mat);
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.02;
  m.scale.setScalar(size);
  return m;
}

/* ========================================================================== */
/* 0 · BLACK HOLE                                                             */
/* ========================================================================== */

function buildBlackHole() {
  const lvl = { value: 0 };
  const group = new THREE.Group();
  const H = new THREE.Vector3(0, 9.0, -2.2);
  const RH = 2.05;

  // event horizon
  const horizon = new THREE.Mesh(new THREE.SphereGeometry(RH, 64, 32), new THREE.MeshBasicMaterial({ color: '#000000' }));
  horizon.position.copy(H);
  group.add(horizon);

  // tilted accretion disk
  const diskFrame = new THREE.Group();
  diskFrame.position.copy(H);
  diskFrame.rotation.set(0.32, 0, -0.2);
  group.add(diskFrame);
  const diskMat = additive(
    { uLevel: lvl, uStreaks, uIn: { value: RH * 1.12 }, uOut: { value: RH * 3.1 } },
    /* glsl */ `
      ${HEAD}
      uniform sampler2D uStreaks;
      uniform float uIn, uOut;
      varying vec3 vObj;
      void main() {
        float rr = length(vObj.xy);
        float r = (rr - uIn) / (uOut - uIn);
        float a = atan(vObj.y, vObj.x) / 6.28318;
        float spin = uTime * 0.18 / (r * 0.8 + 0.25);
        float s1 = texture2D(uStreaks, vec2(a * 2.0 - spin, r * 1.6)).r;
        float s2 = texture2D(uStreaks, vec2(a * 3.0 - spin * 1.4 + 0.3, r * 2.3 + 0.5)).r;
        float s = s1 * 0.8 + s2 * 0.6;
        float n = texture2D(uNoise, vec2(a * 4.0 - spin * 0.5, r * 0.8)).r;
        float body = smoothstep(0.0, 0.07, r) * (1.0 - smoothstep(0.55, 1.0, r));
        float inner = pow(1.0 - clamp(r, 0.0, 1.0), 2.2);
        float doppler = 0.55 + 0.45 * cos(a * 6.28318 + 0.6);
        float i = body * (s * (0.6 + inner * 1.4) + inner * 0.45 + n * 0.12) * (0.6 + 0.8 * doppler);
        vec3 col = mix(vec3(1.0, 0.42, 0.08), vec3(1.0, 0.86, 0.55), clamp(inner * 1.3 + s * 0.3, 0.0, 1.0));
        gl_FragColor = vec4(col * i * uLevel * 1.15, 1.0);
      }
    `
  );
  const disk = new THREE.Mesh(new THREE.RingGeometry(RH * 1.12, RH * 3.1, 160, 6), diskMat);
  disk.rotation.x = -Math.PI / 2;
  diskFrame.add(disk);

  // lensed image of the far disk + photon ring: camera-facing
  const lens = new THREE.Mesh(
    quad,
    additive(
      { uLevel: lvl, uStreaks, uRH: { value: RH } },
      /* glsl */ `
        ${HEAD}
        uniform sampler2D uStreaks;
        uniform float uRH;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0 * uRH * 2.6;
          float rr = length(p);
          float a = atan(p.y, p.x) / 6.28318;
          float r = (rr - uRH * 1.02) / (uRH * 0.75);
          float s = texture2D(uStreaks, vec2(a * 2.0 - uTime * 0.22, r * 1.2 + 0.2)).r;
          float band = smoothstep(-0.02, 0.06, r) * (1.0 - smoothstep(0.35, 1.0, r));
          float top = 0.45 + 0.55 * smoothstep(-0.6, 0.9, p.y / max(rr, 1e-3));
          float photon = exp(-pow((rr - uRH * 1.03) / (uRH * 0.018), 2.0));
          float i = band * (s * 0.9 + 0.25) * top * pow(1.0 - clamp(r, 0.0, 1.0), 1.5) + photon * 1.4;
          vec3 col = mix(vec3(1.0, 0.5, 0.12), vec3(1.0, 0.92, 0.7), clamp(photon + s * 0.4, 0.0, 1.0));
          gl_FragColor = vec4(col * i * uLevel * 1.0, 1.0);
        }
      `,
      { vertexShader: PLAIN_VERT }
    )
  );
  lens.position.copy(H);
  lens.scale.setScalar(RH * 5.2);
  group.add(lens);

  // loose orbiting streak arcs
  const arcMat = additive(
    { uLevel: lvl },
    /* glsl */ `
      ${HEAD}
      varying vec2 vUv; varying float vSeed;
      void main() {
        float head = pow(vUv.x, 1.6) * smoothstep(1.0, 0.93, vUv.x);
        float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float n = texture2D(uNoise, vec2(vUv.x * 3.0 - uTime * 0.9 + vSeed, vSeed)).g;
        float i = (pow(across, 5.0) + pow(across, 1.5) * 0.25) * head * (0.5 + n);
        gl_FragColor = vec4(mix(vec3(1.0, 0.5, 0.12), vec3(1.0, 0.9, 0.65), pow(across, 4.0) * head) * i * uLevel * 1.2, 1.0);
      }
    `,
    {
      vertexShader: /* glsl */ `
        attribute float aSeed; varying vec2 vUv; varying float vSeed;
        void main() { vUv = uv; vSeed = aSeed; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
      `
    }
  );
  const arcs = [];
  const rr = mulberry(31);
  for (let i = 0; i < 14; i++) {
    const pivot = new THREE.Group();
    pivot.position.copy(H);
    pivot.rotation.set(0.32 + (rr() - 0.5) * 0.5, 0, -0.2 + (rr() - 0.5) * 0.5);
    const spin = new THREE.Group();
    pivot.add(spin);
    const rad = RH * (1.5 + rr() * 2.3);
    const m = new THREE.Mesh(ribbonGeo(Math.PI * (0.5 + rr() * 0.9), 0.05 + rr() * 0.08, rr() * 10), arcMat);
    m.scale.set(rad, 1, rad);
    spin.add(m);
    group.add(pivot);
    arcs.push({ spin, speed: 0.9 / (rad / RH), phase: rr() * 6.28 });
  }

  // whirlpool rings on the ground
  const floorSwirl = groundDecal(
    additive(
      { uLevel: lvl, uStreaks },
      /* glsl */ `
        ${HEAD}
        uniform sampler2D uStreaks;
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          float a = atan(p.y, p.x) / 6.28318;
          float s = texture2D(uStreaks, vec2(a * 2.0 + uTime * 0.12 / (r + 0.2), r * 1.4)).r;
          float s2 = texture2D(uStreaks, vec2(a * 3.0 + uTime * 0.2 / (r + 0.2) + 0.5, r * 2.1 + 0.3)).r;
          float band = smoothstep(0.16, 0.26, r) * (1.0 - smoothstep(0.62, 1.0, r));
          float ring = exp(-pow((r - 0.2) / 0.012, 2.0)) * 0.9;
          float i = (s * 0.9 + s2 * 0.6) * band + ring;
          vec3 col = mix(vec3(1.0, 0.45, 0.1), vec3(1.0, 0.88, 0.6), clamp(s * s2 * 2.0 + ring, 0.0, 1.0));
          gl_FragColor = vec4(col * i * uLevel * 1.1, 1.0);
        }
      `
    ),
    13
  );
  group.add(floorSwirl);

  // in-spiralling flecks around the hole (frame = disk plane)
  const flecks = gpuParticles({
    count: 260,
    map: TEX.spark,
    size: 0.11,
    stretch: 0.9,
    color: [1.0, 0.75, 0.35],
    gain: 2.0,
    seed: 41,
    body: /* glsl */ `
      float life = 3.0 + r.x * 4.0;
      float age = fract(t / life + r.y);
      float rad = mix(7.2, 1.9, pow(age, 0.8)) * (0.75 + 0.5 * r.z);
      float ang = r.y * 6.2832 + t * (0.25 + 1.6 / rad) + age * 2.0;
      a = smoothstep(0.0, 0.15, age) * (1.0 - smoothstep(0.85, 1.0, age));
      return vec3(cos(ang) * rad, (r.z - 0.5) * 0.25 * rad, sin(ang) * rad);
    `
  });
  group.add(flecks);
  // flecks circling the feet
  const footFlecks = gpuParticles({
    count: 160,
    map: TEX.spark,
    size: 0.1,
    stretch: 0.8,
    color: [1.0, 0.7, 0.3],
    gain: 1.8,
    seed: 43,
    body: /* glsl */ `
      float life = 2.5 + r.x * 3.0;
      float age = fract(t / life + r.y);
      float rad = mix(6.2, 1.6, age) * (0.7 + 0.5 * r.z);
      float ang = r.y * 6.2832 + t * (0.3 + 1.2 / rad);
      a = smoothstep(0.0, 0.2, age) * (1.0 - smoothstep(0.8, 1.0, age));
      return vec3(cos(ang) * rad, 0.1 + age * age * 2.5 * r.w, sin(ang) * rad);
    `
  });
  group.add(footFlecks);

  const frame = new THREE.Matrix4();
  return {
    name: 'Trou noir',
    lvl,
    group,
    lensCenter: H,
    lensRadius: RH,
    update(t) {
      diskFrame.updateMatrixWorld(true);
      frame.copy(diskFrame.matrixWorld);
      flecks.material.uniforms.uFrame.value.copy(frame);
      flecks.material.uniforms.uLevel.value = lvl.value;
      footFlecks.material.uniforms.uLevel.value = lvl.value;
      lens.quaternion.copy(camera.quaternion);
      for (const a of arcs) a.spin.rotation.y = -(a.phase + t * a.speed);
      const bob = Math.sin(t * 0.8) * 0.12;
      horizon.position.y = lens.position.y = diskFrame.position.y = H.y + bob;
      for (const a of arcs) a.spin.parent.position.y = H.y + bob;
    }
  };
}

/* ========================================================================== */
/* 1 · NEBULA WINGS                                                           */
/* ========================================================================== */

function buildNebulaWings() {
  const lvl = { value: 0 };
  const group = new THREE.Group();
  const root = new THREE.Group();
  root.position.set(0, 3.9, -0.6);
  root.rotation.x = -0.12;
  group.add(root);

  const featherGeo = new THREE.PlaneGeometry(1, 1, 6, 20);
  featherGeo.translate(0, 0.5, 0);
  const wings = [];
  const r = mulberry(77);
  for (const side of [-1, 1]) {
    const wing = new THREE.Group();
    wing.rotation.y = side * 0.35;
    root.add(wing);
    wings.push({ wing, side });
    const blades = [
      { ang: 0.42, len: 6.6, w: 2.6 },
      { ang: 0.74, len: 7.2, w: 3.0 },
      { ang: 1.05, len: 6.6, w: 3.0 },
      { ang: 1.36, len: 5.4, w: 2.7 },
      { ang: 1.68, len: 4.2, w: 2.3 },
      { ang: 2.02, len: 3.0, w: 1.8 }
    ];
    blades.forEach((b, i) => {
      const mat = additive(
        { uLevel: lvl, uFeather: { value: TEX.feather }, uPhase: { value: r() * 10 }, uSide: { value: side } },
        /* glsl */ `
          ${HEAD}
          uniform sampler2D uFeather;
          uniform float uPhase;
          varying vec2 vUv; varying vec3 vW;
          void main() {
            vec4 f = texture2D(uFeather, vUv);
            if (f.a < 0.02) discard;
            vec2 q = vW.xy * 0.22 + vec2(uPhase * 0.1, -uTime * 0.12);
            float n1 = texture2D(uNoise, q).r;
            float n2 = texture2D(uNoise, q * 2.4 + vec2(uTime * 0.03, 0.0)).g;
            float neb = smoothstep(0.32, 0.85, n1 * 0.75 + n2 * 0.45);
            vec3 deep = vec3(0.22, 0.04, 0.6);
            vec3 mag = vec3(1.0, 0.16, 0.72);
            vec3 pink = vec3(1.0, 0.62, 0.95);
            vec3 col = mix(deep, mag, neb);
            col = mix(col, pink, f.r * 0.75);
            col += vec3(1.0, 0.85, 1.0) * pow(f.r, 6.0) * 0.8;
            col += pink * f.g * 0.6;
            vec2 cell = vUv * vec2(9.0, 22.0) + vec2(0.0, -uTime * 0.25);
            vec2 id = floor(cell);
            float h = hash(id + uPhase);
            vec2 fp = fract(cell) - 0.5 - (vec2(hash(id + 1.3), hash(id + 2.1)) - 0.5) * 0.6;
            float star = step(0.78, h) * smoothstep(0.13, 0.0, length(fp)) * (0.4 + 0.6 * sin(uTime * 4.0 + h * 40.0));
            col += vec3(1.0, 0.95, 1.0) * star * 2.5;
            float er = texture2D(uNoise, vUv * vec2(0.8, 1.2) + vec2(uPhase, -uTime * 0.35)).r;
            float tip = smoothstep(er - 0.12, er + 0.06, 1.12 - vUv.y * 0.85);
            float alpha = f.a * (0.16 + 0.84 * f.r + neb * 0.32) * tip;
            gl_FragColor = vec4(col * alpha * uLevel * 0.75, 1.0);
          }
        `,
        {
          vertexShader: /* glsl */ `
            uniform float uTime, uPhase, uSide;
            varying vec2 vUv; varying vec3 vW;
            void main() {
              vUv = uv;
              vec3 p = position;
              float y = p.y;
              p.z += sin(y * 2.4 - uTime * 1.7 + uPhase) * 0.09 * y - y * y * 0.18;
              p.x += uSide * y * y * 0.12 + sin(y * 3.0 - uTime * 2.2 + uPhase) * 0.04 * y;
              vec4 w = modelMatrix * vec4(p, 1.0);
              vW = w.xyz;
              gl_Position = projectionMatrix * viewMatrix * w;
            }
          `
        }
      );
      const m = new THREE.Mesh(featherGeo, mat);
      m.rotation.z = -side * b.ang;
      m.rotation.y = side * (0.1 + i * 0.05);
      m.position.set(side * 0.55, -0.1 - i * 0.08, -i * 0.05);
      m.scale.set(b.w, b.len, b.len);
      m.renderOrder = 3;
      wing.add(m);
    });
  }

  // spiral galaxy under the feet
  const galaxy = groundDecal(
    additive(
      { uLevel: lvl },
      /* glsl */ `
        ${HEAD}
        varying vec2 vUv;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          float a = atan(p.y, p.x);
          float arms = 0.5 + 0.5 * cos(a * 2.0 + log(r + 0.04) * 5.5 + uTime * 0.7);
          arms = pow(arms, 2.2);
          float n = texture2D(uNoise, vec2(a / 6.28318 * 3.0 - uTime * 0.02, r * 1.6 - uTime * 0.08)).r;
          float n2 = texture2D(uNoise, p * 0.9 + uTime * 0.01).g;
          float body = smoothstep(1.0, 0.45, r) * smoothstep(0.08, 0.22, r);
          float g = arms * (0.35 + n * 1.1) * body;
          float ring = exp(-pow((r - 0.7) / 0.01, 2.0)) * 0.9 + exp(-pow((r - 0.86) / 0.006, 2.0)) * 0.45;
          float core = exp(-r * r * 30.0) * 0.8;
          vec3 col = mix(vec3(0.35, 0.08, 0.75), vec3(1.0, 0.25, 0.75), arms) * g * 1.6;
          col += vec3(1.0, 0.45, 0.9) * ring + vec3(1.0, 0.75, 1.0) * core;
          float st = step(0.985, hash(floor(p * 60.0))) * body * (0.5 + 0.5 * sin(uTime * 3.0 + n2 * 30.0));
          col += vec3(1.0) * st;
          gl_FragColor = vec4(col * uLevel * 1.25, 1.0);
        }
      `
    ),
    12
  );
  group.add(galaxy);

  const sparkles = gpuParticles({
    count: 220,
    map: TEX.sparkle,
    size: 0.32,
    stretch: 0,
    color: [1.0, 0.7, 1.0],
    gain: 1.8,
    seed: 81,
    body: /* glsl */ `
      float life = 3.0 + r.x * 3.0;
      float age = fract(t / life + r.y);
      float rad = 0.8 + r.z * 5.0;
      float ang = r.y * 6.2832 + t * 0.25 + age * 1.2;
      a = smoothstep(0.0, 0.15, age) * (1.0 - smoothstep(0.6, 1.0, age)) * (0.5 + 0.5 * sin(t * 6.0 + r.w * 40.0));
      return vec3(cos(ang) * rad, age * (5.0 + r.w * 7.0), sin(ang) * rad - 0.6);
    `
  });
  group.add(sparkles);
  const motes = gpuParticles({
    count: 160,
    map: TEX.spark,
    size: 0.09,
    stretch: 0.8,
    color: [1.0, 0.45, 0.9],
    gain: 1.8,
    seed: 83,
    body: /* glsl */ `
      float life = 2.0 + r.x * 2.0;
      float age = fract(t / life + r.y);
      float rad = mix(5.5, 0.9, age) * (0.7 + 0.5 * r.z);
      float ang = r.y * 6.2832 + t * (0.4 + 1.5 / rad);
      a = smoothstep(0.0, 0.2, age) * (1.0 - smoothstep(0.75, 1.0, age));
      return vec3(cos(ang) * rad, 0.08 + age * 0.6, sin(ang) * rad);
    `
  });
  group.add(motes);

  return {
    name: 'Ailes nébuleuse',
    lvl,
    group,
    update(t) {
      for (const { wing, side } of wings) {
        const flap = Math.sin(t * 1.3) * 0.16;
        wing.rotation.y = side * (0.22 + flap);
        wing.rotation.z = -side * Math.sin(t * 1.3 + 0.6) * 0.05;
      }
      root.position.y = 3.7 + Math.sin(t * 1.3) * 0.06;
      sparkles.material.uniforms.uLevel.value = lvl.value;
      motes.material.uniforms.uLevel.value = lvl.value;
    }
  };
}

/* ========================================================================== */
/* 2 · SUPERNOVA CROWN                                                        */
/* ========================================================================== */

function bipyramidGeo() {
  const tip = [0, 1, 0];
  const back = [0, -0.16, 0];
  const ring = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    ring.push([Math.cos(a) * 0.24, 0.12, Math.sin(a) * 0.12]);
  }
  const pos = [];
  const h = [];
  for (let i = 0; i < 4; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % 4];
    pos.push(...a, ...b, ...tip);
    h.push(0.1, 0.1, 1);
    pos.push(...b, ...a, ...back);
    h.push(0.1, 0.1, 0);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aH', new THREE.Float32BufferAttribute(h, 1));
  return g;
}

function buildSupernova() {
  const lvl = { value: 0 };
  const group = new THREE.Group();
  const C = new THREE.Vector3(0, 4.1, -0.8);

  const crystalMat = (gain) =>
    additive(
      { uLevel: lvl, uGain: { value: gain } },
      /* glsl */ `
        ${HEAD}
        uniform float uGain;
        varying vec3 vV; varying float vH;
        void main() {
          vec3 n = normalize(cross(dFdx(vV), dFdy(vV)));
          float f1 = abs(dot(n, normalize(vec3(0.4, 0.7, 0.6))));
          float f2 = abs(dot(n, normalize(vec3(-0.6, -0.2, 0.75))));
          float fres = pow(1.0 - abs(n.z), 2.0);
          vec3 deep = vec3(0.02, 0.35, 0.8);
          vec3 bright = vec3(0.55, 0.95, 1.0);
          vec3 col = mix(deep, bright, pow(f1, 1.5)) + vec3(0.3, 0.7, 1.0) * f2 * 0.35 + vec3(0.85, 1.0, 1.0) * fres * 0.7;
          col *= mix(1.3, 0.8, vH);
          float shimmer = 0.85 + 0.15 * sin(uTime * 3.0 + vH * 9.0);
          gl_FragColor = vec4(col * shimmer * uGain * uLevel, 1.0);
        }
      `,
      {
        side: THREE.FrontSide,
        vertexShader: /* glsl */ `
          attribute float aH;
          varying vec3 vV; varying float vH;
          void main() {
            vH = aH;
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            vV = mv.xyz;
            gl_Position = projectionMatrix * mv;
          }
        `
      }
    );

  const spikeGeo = bipyramidGeo();
  const star = new THREE.Group();
  star.position.copy(C);
  group.add(star);
  const front = new THREE.Group();
  const backL = new THREE.Group();
  star.add(front, backL);
  const matA = crystalMat(0.62);
  const matB = crystalMat(0.32);
  for (let i = 0; i < 12; i++) {
    const m = new THREE.Mesh(spikeGeo, matA);
    const long = i % 2 === 0;
    m.rotation.z = (i / 12) * Math.PI * 2;
    m.rotation.x = (long ? 0.12 : -0.18) * (i % 4 < 2 ? 1 : -1);
    const L = long ? 5.2 : 3.4;
    m.scale.set(L * 0.55, L, L * 0.55);
    front.add(m);
  }
  for (let i = 0; i < 10; i++) {
    const m = new THREE.Mesh(spikeGeo, matB);
    m.rotation.z = ((i + 0.5) / 10) * Math.PI * 2;
    m.rotation.x = -0.35;
    const L = 3.8 + (i % 2) * 1.0;
    m.scale.set(L * 0.5, L, L * 0.5);
    backL.add(m);
  }
  backL.position.z = -0.35;

  // core flare
  const flareMat = additive(
    { uLevel: lvl, uMap: { value: TEX.flare }, uGain: { value: 1.3 } },
    /* glsl */ `
      ${HEAD}
      uniform sampler2D uMap; uniform float uGain;
      varying vec2 vUv;
      void main() { vec4 t = texture2D(uMap, vUv); gl_FragColor = vec4(t.rgb * vec3(0.8, 0.97, 1.0) * t.a * uGain * uLevel, 1.0); }
    `
  );
  const flare = new THREE.Mesh(quad, flareMat);
  flare.renderOrder = 5;
  group.add(flare);

  // god rays (in the star plane)
  const rayMat = additive(
    { uLevel: lvl },
    /* glsl */ `
      ${HEAD}
      varying vec2 vUv;
      void main() {
        float across = exp(-pow((vUv.x - 0.5) / 0.12, 2.0));
        float along = pow(1.0 - vUv.y, 2.2) * smoothstep(0.0, 0.04, vUv.y);
        float fl = 0.7 + 0.3 * sin(uTime * 2.3 + vUv.y * 3.0);
        gl_FragColor = vec4(vec3(0.55, 0.9, 1.0) * across * along * fl * uLevel * 0.55, 1.0);
      }
    `
  );
  const rays = new THREE.Group();
  rays.position.copy(C);
  rays.position.z -= 0.5;
  group.add(rays);
  const rayGeo = new THREE.PlaneGeometry(1, 1);
  rayGeo.translate(0, 0.5, 0);
  const rr = mulberry(91);
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(rayGeo, rayMat);
    m.rotation.z = (i / 8) * Math.PI * 2 + rr() * 0.3;
    m.scale.set(0.22 + rr() * 0.12, 7 + rr() * 5, 1);
    rays.add(m);
  }

  // holographic bubble
  const bubble = new THREE.Mesh(
    new THREE.SphereGeometry(1, 64, 48),
    additive(
      { uLevel: lvl },
      /* glsl */ `
        ${HEAD}
        varying vec3 vW; varying vec3 vObj;
        void main() {
          vec3 n = normalize(vObj);
          vec3 v = normalize(cameraPosition - vW);
          float fres = pow(1.0 - abs(dot(n, v)), 5.0);
          float lat = exp(-pow(fract(n.y * 6.0 + 0.5) - 0.5, 2.0) / 0.0006) * 0.12;
          float scan = exp(-pow(n.y - (fract(uTime * 0.22) * 2.2 - 1.1), 2.0) / 0.003) * 0.5;
          float low = smoothstep(-0.55, -0.2, n.y);
          float i = (fres * 1.0 + lat + scan * (0.25 + fres)) * low;
          gl_FragColor = vec4(vec3(0.45, 0.88, 1.0) * i * uLevel, 1.0);
        }
      `
    )
  );
  bubble.position.set(0, 3.4, 0);
  bubble.scale.setScalar(5.6);
  group.add(bubble);

  // dashed orbit rings
  const dashMat = (count, speed, gain) =>
    additive(
      { uLevel: lvl, uCount: { value: count }, uSpeed: { value: speed }, uGain: { value: gain } },
      /* glsl */ `
        ${HEAD}
        uniform float uCount, uSpeed, uGain;
        varying vec3 vObj;
        void main() {
          float a = atan(vObj.y, vObj.x) / 6.28318;
          float dash = smoothstep(0.0, 0.05, fract(a * uCount + uTime * uSpeed)) * (1.0 - smoothstep(0.55, 0.6, fract(a * uCount + uTime * uSpeed)));
          gl_FragColor = vec4(vec3(0.5, 0.92, 1.0) * dash * uGain * uLevel, 1.0);
        }
      `
    );
  const orbitRings = [
    { r: 4.8, w: 0.035, tilt: [1.2, 0, 0.3], spin: 0.25, mat: dashMat(36, 0.15, 1.3) },
    { r: 5.2, w: 0.025, tilt: [1.75, 0, -0.45], spin: -0.18, mat: dashMat(90, -0.1, 1.0) },
    { r: 3.6, w: 0.04, tilt: [1.45, 0, 0.9], spin: 0.4, mat: dashMat(12, 0.3, 1.1) }
  ].map((o) => {
    const pivot = new THREE.Group();
    pivot.position.set(0, 3.4, 0);
    pivot.rotation.set(...o.tilt);
    const m = new THREE.Mesh(new THREE.RingGeometry(o.r - o.w, o.r + o.w, 200, 1), o.mat);
    pivot.add(m);
    group.add(pivot);
    return { m, spin: o.spin };
  });

  // HUD rings on the floor
  const hud = groundDecal(
    additive(
      { uLevel: lvl },
      /* glsl */ `
        ${HEAD}
        varying vec2 vUv;
        float ring(float r, float c, float w) { return exp(-pow((r - c) / w, 2.0)); }
        float dashes(float a, float n, float s, float duty) { return step(fract(a * n + uTime * s), duty); }
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          float a = atan(p.y, p.x) / 6.28318;
          float i = 0.0;
          i += ring(r, 0.16, 0.012) * 1.6;
          i += ring(r, 0.2, 0.004) * 0.8;
          i += ring(r, 0.3, 0.006) * dashes(a, 24.0, 0.08, 0.6);
          i += ring(r, 0.42, 0.01) * 0.9;
          i += ring(r, 0.47, 0.004) * dashes(a, 3.0, -0.05, 0.7);
          i += ring(r, 0.6, 0.005) * dashes(a, 60.0, -0.03, 0.5) * 0.9;
          i += ring(r, 0.72, 0.008) * 0.7;
          i += step(0.78, r) * step(r, 0.82) * step(0.75, fract(a * 96.0)) * 0.5;
          float wave = fract(uTime * 0.45);
          i += ring(r, wave * 0.95, 0.02) * (1.0 - wave) * 0.9;
          i += exp(-r * r * 40.0) * 0.6;
          i += (1.0 - smoothstep(0.0, 0.85, r)) * 0.08;
          i *= 1.0 - smoothstep(0.85, 1.0, r);
          vec3 col = mix(vec3(0.15, 0.55, 1.0), vec3(0.75, 0.98, 1.0), clamp(i, 0.0, 1.0));
          gl_FragColor = vec4(col * i * uLevel * 1.1, 1.0);
        }
      `
    ),
    14
  );
  group.add(hud);

  const shards = gpuParticles({
    count: 120,
    map: TEX.shard,
    size: 0.2,
    stretch: -1.8,
    color: [0.6, 0.95, 1.0],
    gain: 1.6,
    seed: 97,
    body: /* glsl */ `
      float life = 5.0 + r.x * 4.0;
      float age = fract(t / life + r.y);
      float rad = 2.4 + r.z * 3.2;
      float ang = r.y * 6.2832 + t * (0.15 + 0.35 * r.w) * (r.x > 0.5 ? 1.0 : -1.0);
      a = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.8, 1.0, age));
      return vec3(cos(ang) * rad, 0.4 + age * 8.0 + sin(t + r.x * 9.0) * 0.3, sin(ang) * rad);
    `
  });
  const glints = gpuParticles({
    count: 140,
    map: TEX.sparkle,
    size: 0.28,
    stretch: 0,
    color: [0.7, 0.95, 1.0],
    gain: 1.6,
    seed: 99,
    body: /* glsl */ `
      float life = 2.0 + r.x * 2.0;
      float age = fract(t / life + r.y);
      vec3 d = normalize(vec3(r.x - 0.5, r.z - 0.5, r.w - 0.5) + 1e-3);
      a = sin(age * 3.1416) * (0.4 + 0.6 * sin(t * 7.0 + r.y * 50.0));
      return vec3(0.0, 3.6, -0.6) + d * (1.5 + age * 4.5);
    `
  });
  group.add(shards, glints);

  return {
    name: 'Couronne supernova',
    lvl,
    group,
    update(t) {
      front.rotation.z = t * 0.22;
      backL.rotation.z = -t * 0.15;
      const pulse = 1 + Math.sin(t * 2.2) * 0.04;
      star.scale.setScalar(pulse);
      rays.rotation.z = t * 0.05;
      flare.position.copy(C);
      flare.position.z += 0.2;
      flare.quaternion.copy(camera.quaternion);
      flare.scale.setScalar(4.2 * (1 + Math.sin(t * 2.2) * 0.12));
      bubble.rotation.y = t * 0.1;
      for (const o of orbitRings) o.m.rotation.z = t * o.spin;
      shards.material.uniforms.uLevel.value = lvl.value;
      glints.material.uniforms.uLevel.value = lvl.value;
    }
  };
}

const AURAS = [buildBlackHole(), buildNebulaWings(), buildSupernova()];
for (const a of AURAS) scene.add(a.group);

/* -------------------------------------------------------------------------- */
/* Post: gravitational lens + bloom                                            */
/* -------------------------------------------------------------------------- */

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const lensPass = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uR: { value: 0.05 },
    uAspect: { value: 1 },
    uStrength: { value: 0 }
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uCenter;
    uniform float uR, uAspect, uStrength;
    varying vec2 vUv;
    void main() {
      vec2 d = vUv - uCenter;
      d.x *= uAspect;
      float r = length(d);
      float k = uStrength * uR * uR / max(r, uR * 1.02) * smoothstep(uR * 1.0, uR * 1.6, r) * (1.0 - smoothstep(uR * 5.0, uR * 9.0, r));
      vec2 off = (r > 1e-5 ? d / r : vec2(0.0)) * k;
      off.x /= uAspect;
      gl_FragColor = texture2D(tDiffuse, vUv - off);
    }
  `
});
composer.addPass(lensPass);
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.55, 0.5, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* -------------------------------------------------------------------------- */
/* Loop + UI                                                                   */
/* -------------------------------------------------------------------------- */

const ui = { aura: Math.min(2, Math.max(0, parseInt(params.get('aura') ?? '0', 10) || 0)), speed: 1, power: 1 };
let t = FROZEN ?? 0;
const clock = new THREE.Clock();
const _c = new THREE.Color();

function applyLevels(dt, instant) {
  AURAS.forEach((a, i) => {
    const target = i === ui.aura ? ui.power : 0;
    a.lvl.value = instant ? target : a.lvl.value + (target - a.lvl.value) * (1 - Math.exp(-dt * 4));
    a.group.visible = a.lvl.value > 0.002;
  });
  _c.setRGB(0, 0, 0);
  AURAS.forEach((a, i) => _c.add(AURA_COLORS[i].clone().multiplyScalar(a.lvl.value)));
  const sum = AURAS.reduce((s, a) => s + a.lvl.value, 0) || 1;
  uGlowCol.value.copy(_c).multiplyScalar(1 / sum);
  uTint.value.copy(uGlowCol.value);
  uTintAmt.value = Math.min(1, sum);
  uGlow.value = sum;
  auraLight.color.copy(uGlowCol.value);
  auraLight.intensity = 22 * sum;
  rimLight.color.copy(uGlowCol.value);
  rimLight.intensity = 8 * sum;
}

function animateHero(time) {
  const b = Math.sin(time * 1.6);
  torso.scale.y = 1 + b * 0.01;
  head.position.y = 4.6 + b * 0.03;
  armL.rotation.x = Math.sin(time * 1.1) * 0.06;
  armR.rotation.x = -Math.sin(time * 1.1) * 0.06;
  armL.rotation.z = -0.08 - b * 0.02;
  armR.rotation.z = 0.08 + b * 0.02;
}

function updateLens() {
  const bh = AURAS[0];
  const p = bh.lensCenter.clone();
  p.y += Math.sin(t * 0.8) * 0.12;
  const dist = camera.position.distanceTo(p);
  p.project(camera);
  lensPass.uniforms.uCenter.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
  lensPass.uniforms.uR.value = bh.lensRadius / (dist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * 2);
  lensPass.uniforms.uAspect.value = camera.aspect;
  lensPass.uniforms.uStrength.value = 0.9 * bh.lvl.value * (p.z < 1 ? 1 : 0);
  lensPass.enabled = bh.lvl.value > 0.002;
}

function frame() {
  const real = Math.min(clock.getDelta(), 0.05);
  if (FROZEN === null) t += real * ui.speed;
  uTime.value = t;
  applyLevels(real, FROZEN !== null);
  animateHero(t);
  for (const a of AURAS) if (a.group.visible) a.update(t);
  controls.update();
  updateLens();
  composer.render();
  requestAnimationFrame(frame);
}

const $ = (id) => document.getElementById(id);
const auraButtons = [...document.querySelectorAll('[data-aura]')];
function selectAura(i) {
  ui.aura = i;
  auraButtons.forEach((b) => b.classList.toggle('on', +b.dataset.aura === i));
}
auraButtons.forEach((b) => b.addEventListener('click', () => selectAura(+b.dataset.aura)));
selectAura(ui.aura);
$('power').addEventListener('input', (e) => {
  ui.power = parseFloat(e.target.value);
  $('powerOut').textContent = ui.power.toFixed(2);
});
$('speed').addEventListener('input', (e) => {
  ui.speed = parseFloat(e.target.value);
  $('speedOut').textContent = ui.speed.toFixed(2);
});
$('spin').addEventListener('change', (e) => {
  controls.autoRotate = e.target.checked;
});
controls.autoRotate = FROZEN === null && $('spin').checked;

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

THREE.DefaultLoadingManager.onLoad = () => {
  requestAnimationFrame(() => requestAnimationFrame(() => { window.__ready = true; }));
};
frame();

function mulberry(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}
