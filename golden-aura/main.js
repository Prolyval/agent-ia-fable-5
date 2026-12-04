import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* ==========================================================================
 * Golden Aura: a solid-gold relic aura, not energy.
 * Every piece is real geometry (beveled extrusions, blades, gems) in a
 * metallic PBR material lit by an environment map, with glowing engravings
 * written into the shader (crisp at any zoom) and a dissolve-in build.
 *
 *   ground seal     4 concentric segmented rings, star ornaments, ticks, veins
 *   spiral blades   twisted gold blades winding up the body
 *   crescents       two barbed crescent blades sweeping around the character
 *   halo            9 engraved tiles + tick dial behind the head
 *   orbits          thin gold orbits carrying crystals and beads
 *   sparkles        4-point star glints
 *
 * URL: ?t=4 (freeze, deterministic) &offAt=5 (deactivate at 5 s) &off (start off) &clean &cam=x,y,z &look=x,y,z
 * ========================================================================== */

const params = new URLSearchParams(location.search);
const FROZEN = params.has('t') ? parseFloat(params.get('t')) : null;
if (params.has('clean')) document.body.classList.add('clean');

/* ---- renderer / scene / camera ------------------------------------------- */

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#141211');
scene.fog = new THREE.Fog('#141211', 26, 70);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.38;

const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 300);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.52;
controls.minDistance = 7;
controls.maxDistance = 60;
controls.autoRotateSpeed = 0.6;
function frameCamera() {
  const p = Math.min(1, Math.max(0, (1.0 - camera.aspect) / 0.55));
  controls.target.set(0, 4.3 + 0.6 * p, 0);
  camera.position.set(0, 5.6 + 1.5 * p, 21 * (1 + 0.55 * p));
}
frameCamera();
if (params.has('cam')) camera.position.fromArray(params.get('cam').split(',').map(Number));
if (params.has('look')) controls.target.fromArray(params.get('look').split(',').map(Number));
controls.update();

/* ---- textures ---------------------------------------------------------------- */

const loader = new THREE.TextureLoader();
const loadTex = (name, { srgb = true, repeat = false } = {}) => {
  const t = loader.load(`./textures/${name}`);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
};
const TEX = {
  noise: loadTex('noise_seamless.png', { srgb: false, repeat: true }),
  sparkle: loadTex('sparkle.png', { srgb: false }),
  tiles: loadTex('tiles.png', { repeat: true }),
  face: loadTex('face.png')
};

/* ---- gold material ----------------------------------------------------------- */
// MeshStandardMaterial (metal 1, env-mapped) + injected GLSL:
//   goldPattern(p, n)  per-piece engraving glow in object space
//   build dissolve      noise threshold with a hot edge (uBuild 0..1)
//   fresnel rim, travelling glint sweep, heartbeat pulse

const SHARED = {
  uTime: { value: 0 },
  uNoise: { value: TEX.noise },
  uGlow: { value: 1 },
  uGlowCol: { value: new THREE.Color(1.0, 0.58, 0.16) },
  uSweep: { value: -99 },
  uSweepDir: { value: new THREE.Vector3(0.55, 0.8, 0.22).normalize() }
};

const GOLD_HEAD = /* glsl */ `
  uniform float uTime, uBuild, uGlow, uRim, uSweep, uSeed;
  uniform vec3 uGlowCol, uSweepDir;
  uniform sampler2D uNoise;
  varying vec3 vLoc; varying vec3 vLocN; varying vec3 vWPos; varying vec2 vGUv;
  float n3(vec3 p) {
    return (texture2D(uNoise, p.xy).r + texture2D(uNoise, p.yz + 0.31).g + texture2D(uNoise, p.zx + 0.67).b) / 3.0;
  }
  float lineAA(float d, float w) { float fw = fwidth(d) + 1e-4; return 1.0 - smoothstep(w - fw, w + fw, abs(d)); }
  float star4(vec2 p, float s) { p = abs(p) / s; return sqrt(p.x) + sqrt(p.y); }
`;

const BUILD_GLSL = /* glsl */ `
  float bN = n3(vLoc * 0.42 + uSeed);
  float bT = uBuild * 1.3 - 0.15;
  if (uBuild < 0.999 && bN > bT) discard;
  float bEdge = uBuild < 0.999 ? 1.0 - smoothstep(0.0, 0.06, bT - bN) : 0.0;
`;

const EMIT_GLSL = /* glsl */ `
  {
    float pat = goldPattern(vLoc, normalize(vLocN));
    float fr = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 3.0);
    float sw = exp(-pow((dot(vWPos, uSweepDir) - uSweep) / 0.55, 2.0));
    float on = 0.25 + 0.75 * uBuild;
    totalEmissiveRadiance += uGlowCol * (pat * uGlow * on + fr * uRim * uGlow) + uGlowCol * bEdge * 5.0;
    totalEmissiveRadiance += vec3(1.0, 0.82, 0.5) * sw * (0.5 + 1.6 * fr) * 1.4;
  }
`;

const GOLD = new THREE.Color('#d9952a');
let seedCounter = 0;
function goldMat({ pattern, key, uniforms = {}, color = GOLD, rough = 0.26, rim = 0.2, side = THREE.FrontSide, flat = false }) {
  const m = new THREE.MeshStandardMaterial({ color, metalness: 1, roughness: rough, side, flatShading: flat });
  const own = { uBuild: { value: 1 }, uRim: { value: rim }, uSeed: { value: (seedCounter++ * 0.137) % 1 }, ...uniforms };
  m.userData.u = own;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, SHARED, own);
    sh.vertexShader =
      'varying vec3 vLoc; varying vec3 vLocN; varying vec3 vWPos; varying vec2 vGUv;\n' +
      sh.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvLoc = position; vLocN = normal; vGUv = uv; vWPos = (modelMatrix * vec4(position, 1.0)).xyz;'
      );
    sh.fragmentShader =
      GOLD_HEAD +
      pattern +
      sh.fragmentShader
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n' + BUILD_GLSL)
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + EMIT_GLSL);
  };
  m.customProgramCacheKey = () => 'gold-' + key;
  return m;
}

/* ---- geometry helpers -------------------------------------------------------- */

function sectorShape(r0, r1, a0, a1, seg = 64) {
  const s = new THREE.Shape();
  for (let i = 0; i <= seg; i++) {
    const a = a0 + ((a1 - a0) * i) / seg;
    if (i === 0) s.moveTo(r1 * Math.cos(a), r1 * Math.sin(a));
    else s.lineTo(r1 * Math.cos(a), r1 * Math.sin(a));
  }
  for (let i = seg; i >= 0; i--) {
    const a = a0 + ((a1 - a0) * i) / seg;
    s.lineTo(r0 * Math.cos(a), r0 * Math.sin(a));
  }
  return s;
}
function extrude(shape, depth, bevel, { segs = 2, curve = 12 } = {}) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: segs, curveSegments: curve });
  g.translate(0, 0, -depth / 2);
  return g;
}
// 4-point star, long axis along x
function starShape(L, W, k = 0.2) {
  const s = new THREE.Shape();
  s.moveTo(L, 0);
  s.quadraticCurveTo(L * k, W * k, 0, W);
  s.quadraticCurveTo(-L * k, W * k, -L, 0);
  s.quadraticCurveTo(-L * k, -W * k, 0, -W);
  s.quadraticCurveTo(L * k, -W * k, L, 0);
  return s;
}

/* ---- world: baseplate, lights, character -------------------------------------- */

TEX.tiles.repeat.set(92, 92);
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(120, 120),
  new THREE.MeshStandardMaterial({ map: TEX.tiles, bumpMap: TEX.tiles, bumpScale: 2, roughness: 0.6, metalness: 0.1, envMapIntensity: 0.15, color: '#8a8580' })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);

scene.add(new THREE.HemisphereLight('#6a6470', '#141211', 0.6));
const key = new THREE.DirectionalLight('#fff1dc', 0.55);
key.position.set(4, 12, 9);
scene.add(key);
const auraLight = new THREE.PointLight('#ffae3c', 0, 18, 1.5);
auraLight.position.set(0, 2.2, 0);
scene.add(auraLight);
const frontLight = new THREE.PointLight('#ffc067', 0, 24, 1.2);
frontLight.position.set(0, 4.5, 11);
scene.add(frontLight);

const hero = new THREE.Group();
scene.add(hero);
const heroRim = { value: 0 };
const heroMat = new THREE.MeshStandardMaterial({ color: '#2e2b29', roughness: 0.7, metalness: 0.05, envMapIntensity: 0.5 });
heroMat.onBeforeCompile = (sh) => {
  sh.uniforms.uHeroRim = heroRim;
  sh.fragmentShader = 'uniform float uHeroRim;\n' + sh.fragmentShader.replace(
    '#include <emissivemap_fragment>',
    `#include <emissivemap_fragment>
     totalEmissiveRadiance += vec3(1.0, 0.58, 0.15) * pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 4.0) * uHeroRim;`
  );
};
const part = (w, h, d, x, y, z, parent = hero, r = 0.08) => {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 3, r), heroMat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
};
part(0.98, 2, 1, -0.5, 1, 0);
part(0.98, 2, 1, 0.5, 1, 0);
part(2, 2, 1, 0, 3, 0);
const head = new THREE.Group();
head.position.set(0, 4.62, 0);
hero.add(head);
part(1.25, 1.2, 1.2, 0, 0, 0, head, 0.3);
const face = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.0), new THREE.MeshBasicMaterial({ map: TEX.face, transparent: true, depthWrite: false }));
face.position.set(0, 0, 0.605);
head.add(face);
const armL = new THREE.Group();
const armR = new THREE.Group();
armL.position.set(-1.5, 3.9, 0);
armR.position.set(1.5, 3.9, 0);
hero.add(armL, armR);
part(0.98, 2, 1, 0, -0.9, 0, armL);
part(0.98, 2, 1, 0, -0.9, 0, armR);

/* ---- layer 1 · ground seal ------------------------------------------------------ */

const GROUND_PAT = /* glsl */ `
  uniform float uR0, uR1, uKind, uWave;
  float goldPattern(vec3 p, vec3 n) {
    if (n.y < 0.6) return 0.0;
    float r = length(p.xz); float a = atan(p.z, p.x);
    float mid = (uR0 + uR1) * 0.5; float hw = (uR1 - uR0) * 0.5;
    float g = 0.55 * (lineAA(r - uR0 - 0.07, 0.018) + lineAA(r - uR1 + 0.07, 0.018));
    if (uKind < 0.5) {            // outer: double groove + cross notches
      g += lineAA(r - mid - hw * 0.32, 0.024) + lineAA(r - mid + hw * 0.32, 0.024);
      float seg = (fract(a * 28.0 / 6.28318) - 0.5) * 6.28318 / 28.0 * r;
      g += lineAA(seg, 0.022) * step(abs(r - mid), hw * 0.32);
    } else if (uKind < 1.5) {     // barcode ticks
      float t = fract(a * 120.0 / 6.28318);
      float tick = 1.0 - smoothstep(0.16, 0.26, abs(t - 0.5));
      float band = step(abs(r - mid), hw * 0.42);
      g += tick * band * 1.2;
    } else if (uKind < 2.5) {     // crackled veins
      float c = texture2D(uNoise, p.xz * 0.23 + 0.4).a;
      g += (1.0 - smoothstep(0.035, 0.085, c)) * step(abs(r - mid), hw * 0.62) * 1.3;
      g += lineAA(r - mid, 0.016) * 0.6;
    } else {                      // plain inner ring: one bright groove
      g += lineAA(r - mid, 0.03) * 1.4;
    }
    g *= 1.0 + 2.2 * exp(-pow((r - uWave) / 0.7, 2.0));
    return g * 2.4;
  }
`;
const ORN_PAT = /* glsl */ `
  float goldPattern(vec3 p, vec3 n) {
    float s = star4(p.xz, 0.5);
    return (1.0 - smoothstep(0.55, 0.75, s)) * 3.0 * step(0.5, n.y) + 0.25;
  }
`;

const groundWave = { value: -10 };
const ground = new THREE.Group();
scene.add(ground);
const RINGS = [
  { r0: 5.0, r1: 5.85, n: 4, gap: 0.2, off: Math.PI / 4, kind: 0, depth: 0.26, speed: 0.035 },
  { r0: 4.05, r1: 4.7, n: 8, gap: 0.05, off: 0, kind: 1, depth: 0.2, speed: -0.08 },
  { r0: 3.05, r1: 3.75, n: 6, gap: 0.07, off: 0.2, kind: 2, depth: 0.22, speed: 0.12 },
  { r0: 2.2, r1: 2.55, n: 2, gap: 0.03, off: 0, kind: 3, depth: 0.16, speed: -0.2 }
].map((R, i) => {
  const g = new THREE.Group();
  ground.add(g);
  const span = (Math.PI * 2) / R.n;
  const mat = goldMat({
    pattern: GROUND_PAT,
    key: 'ground',
    uniforms: { uR0: { value: R.r0 }, uR1: { value: R.r1 }, uKind: { value: R.kind }, uWave: groundWave },
    rough: 0.42,
    rim: 0.2
  });
  for (let k = 0; k < R.n; k++) {
    const a0 = R.off + k * span + R.gap / 2;
    const geo = extrude(sectorShape(R.r0, R.r1, a0, a0 + span - R.gap), R.depth, 0.05);
    geo.rotateX(-Math.PI / 2);
    g.add(new THREE.Mesh(geo, mat));
  }
  return { ...R, g, mat, start: 0.05 + (3 - i) * 0.12, end: 0.6 + (3 - i) * 0.14 };
});
// star ornaments in the outer ring gaps
const ornGeo = extrude(starShape(0.95, 0.5, 0.18), 0.34, 0.1, { segs: 1 });
ornGeo.rotateX(-Math.PI / 2);
const ornMat = goldMat({ pattern: ORN_PAT, key: 'orn', rough: 0.3, rim: 0.5 });
const ORNS = [0, 1, 2, 3].map((k) => {
  const m = new THREE.Mesh(ornGeo, ornMat);
  const a = k * (Math.PI / 2);
  m.position.set(Math.cos(a) * 5.42, 0.04, Math.sin(a) * 5.42);
  m.rotation.y = -a;
  RINGS[0].g.add(m);
  return m;
});

/* ---- layer 2 · spiral blades ------------------------------------------------------ */

function bladeGeo({ r, y0, y1, turns, w, th = 0.06, segs = 200, phase = 0 }) {
  const pos = [];
  const uv = [];
  const idx = [];
  const P = (s, out) => {
    const a = phase + s * turns * Math.PI * 2;
    const rr = r * (1 + 0.12 * Math.sin(s * Math.PI));
    return out.set(rr * Math.cos(a), y0 + (y1 - y0) * s, rr * Math.sin(a));
  };
  const p = new THREE.Vector3();
  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();
  const T = new THREE.Vector3();
  const radial = new THREE.Vector3();
  const B = new THREE.Vector3();
  const v = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    P(s, p);
    T.subVectors(P(Math.min(1, s + 1e-3), pa), P(Math.max(0, s - 1e-3), pb)).normalize();
    radial.set(p.x, 0, p.z).normalize();
    B.crossVectors(radial, T).normalize();
    const env = Math.pow(Math.sin(Math.PI * s), 0.75);
    const width = w * env;
    const thick = th * Math.sqrt(env) + 0.006;
    const ring = [
      [width, 0, 1],
      [width * 0.2, thick, 0],
      [-width * 0.45, 0, 1],
      [width * 0.2, -thick, 0]
    ];
    for (const [b, n, e] of ring) {
      v.copy(p).addScaledVector(B, b).addScaledVector(radial, n);
      pos.push(v.x, v.y, v.z);
      uv.push(s, e);
    }
  }
  for (let i = 0; i < segs; i++)
    for (let k = 0; k < 4; k++) {
      const a = i * 4 + k;
      const b = i * 4 + ((k + 1) % 4);
      idx.push(a, a + 4, b, b, a + 4, b + 4);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
const BLADE_PAT = /* glsl */ `
  uniform float uGrow;
  float goldPattern(vec3 p, vec3 n) {
    if (vGUv.x > uGrow) discard;
    float e = pow(vGUv.y, 7.0) * 2.4;
    float tip = smoothstep(uGrow - 0.05, uGrow, vGUv.x) * step(uGrow, 0.999) * 5.0;
    float run = exp(-pow((vGUv.x - fract(uTime * 0.3 + uSeed * 3.0)) / 0.045, 2.0));
    return e + tip + run * (0.6 + 2.0 * e);
  }
`;
const BLADES = [
  { r: 1.55, y0: 0.35, y1: 2.5, turns: 1.15, w: 0.36, speed: 0.75, phase: 0.3 },
  { r: 2.3, y0: 2.0, y1: 4.5, turns: 1.05, w: 0.32, speed: -0.55, phase: 2.2 },
  { r: 1.45, y0: 4.1, y1: 6.3, turns: 1.0, w: 0.26, speed: 0.9, phase: 4.0 },
  { r: 2.75, y0: 1.0, y1: 5.8, turns: 0.75, w: 0.2, speed: -0.35, phase: 1.1 }
].map((b, i) => {
  const mat = goldMat({ pattern: BLADE_PAT, key: 'blade', uniforms: { uGrow: { value: 1 } }, side: THREE.DoubleSide, rough: 0.22, rim: 0.4 });
  const m = new THREE.Mesh(bladeGeo(b), mat);
  scene.add(m);
  return { ...b, m, mat, start: 0.45 + i * 0.16, end: 1.35 + i * 0.16 };
});

/* ---- layer 3 · crescent blades ------------------------------------------------------ */

function crescentShape({ R, th, w, barbs }) {
  const N = 260;
  const outer = [];
  const inner = [];
  for (let i = 0; i <= N; i++) {
    const s = -1 + (2 * i) / N;
    const a = s * th;
    const wid = w * Math.pow(Math.max(0, 1 - s * s), 0.8);
    let bump = 0;
    for (const b of barbs) {
      // barbs on the upper half point to the upper tip, mirrored below
      const ss = Math.sign(b.s) * s;
      const bs = Math.abs(b.s);
      if (ss > bs - b.l && ss <= bs) bump = Math.max(bump, (b.h * (ss - (bs - b.l))) / b.l);
    }
    outer.push([(R + bump) * Math.cos(a), (R + bump) * Math.sin(a)]);
    inner.push([(R - wid) * Math.cos(a), (R - wid) * Math.sin(a)]);
  }
  const s = new THREE.Shape();
  s.moveTo(outer[0][0], outer[0][1]);
  for (const q of outer) s.lineTo(q[0], q[1]);
  for (let i = N; i >= 0; i--) s.lineTo(inner[i][0], inner[i][1]);
  return s;
}
const CRES_PAT = /* glsl */ `
  uniform float uR, uW, uTh;
  float goldPattern(vec3 p, vec3 n) {
    float r = length(p.xy); float s = atan(p.y, p.x) / uTh;
    float w = uW * pow(max(1.0 - s * s, 0.0), 0.8);
    float inner = uR - w;
    float g = (1.0 - smoothstep(0.0, 0.07, r - inner)) * 0.9;           // glowing cutting edge
    if (abs(n.z) > 0.6) {
      g += lineAA(r - (uR - w * 0.55), 0.028) * step(abs(s), 0.88) * 1.2; // engraved spine
      g += lineAA(r - (uR - w * 0.18), 0.016) * step(abs(s), 0.8) * 0.6;
    }
    return g * 2.0;
  }
`;
const GEM_PAT = /* glsl */ `
  float goldPattern(vec3 p, vec3 n) {
    float s = star4(p.xy, 0.55);
    return 0.5 + (1.0 - smoothstep(0.4, 0.7, s)) * 3.5;
  }
`;
const gemGeo = extrude(starShape(0.75, 0.55, 0.16), 0.42, 0.14, { segs: 1 });
const crescents = new THREE.Group();
scene.add(crescents);
const CRESCENTS = [
  { R: 4.5, th: 1.36, w: 1.0, y: 4.45, yaw: Math.PI + 0.3, roll: 0.08, depth: 0.3, barbs: [{ s: 0.3, l: 0.24, h: 0.6 }, { s: 0.62, l: 0.2, h: 0.45 }, { s: -0.3, l: 0.24, h: 0.6 }, { s: -0.62, l: 0.2, h: 0.45 }] },
  { R: 3.7, th: 1.22, w: 0.8, y: 4.0, yaw: -0.3, roll: -0.12, depth: 0.26, barbs: [{ s: 0.4, l: 0.26, h: 0.5 }, { s: -0.4, l: 0.26, h: 0.5 }] }
].map((c, i) => {
  const mat = goldMat({ pattern: CRES_PAT, key: 'cres', uniforms: { uR: { value: c.R }, uW: { value: c.w }, uTh: { value: c.th } }, rough: 0.3, rim: 0.4 });
  const pivot = new THREE.Group();
  pivot.position.y = c.y;
  pivot.rotation.set(0, c.yaw, c.roll);
  crescents.add(pivot);
  const m = new THREE.Mesh(extrude(crescentShape(c), c.depth, 0.07, { segs: 2 }), mat);
  pivot.add(m);
  const gemMat = goldMat({ pattern: GEM_PAT, key: 'gem', rough: 0.3, rim: 0.6 });
  const gem = new THREE.Mesh(gemGeo, gemMat);
  gem.position.set(c.R - c.w * 0.5, 0, 0);
  gem.rotation.z = Math.PI / 2;
  m.add(gem);
  return { ...c, pivot, m, mat, gemMat, start: 0.9 + i * 0.2, end: 1.8 + i * 0.2 };
});

/* ---- layer 4 · halo ------------------------------------------------------------------ */

const TILE_PAT = /* glsl */ `
  uniform float uHalf, uRm, uHw;
  float goldPattern(vec3 p, vec3 n) {
    if (n.z < 0.6) return 0.0;
    float r = length(p.xy); float a = atan(p.y, p.x);
    vec2 q = vec2(a * r, r - uRm);
    float d = min(uHalf * r - abs(q.x), uHw - abs(q.y));
    float g = lineAA(d - 0.15, 0.022) * 1.1;                              // inset border
    float inside = step(0.24, d);
    g += (1.0 - smoothstep(0.75, 0.92, star4(q, 0.36))) * 2.0;            // star
    g += lineAA(q.y + abs(q.x) * 0.85 - 0.3, 0.02) * inside;              // chevrons
    g += lineAA(q.y - abs(q.x) * 0.85 + 0.3, 0.02) * inside;
    g += lineAA(abs(q.x) - 0.55 - q.y * q.y * 0.6, 0.018) * inside * 0.8; // curved strokes
    return g * 2.2;
  }
`;
const halo = new THREE.Group();
halo.position.set(0, 5.5, -1.55);
scene.add(halo);
const HALO_N = 9;
const H_SPAN = (Math.PI * 2) / HALO_N;
const H_HALF = H_SPAN / 2 - 0.05;
const H_R0 = 3.05;
const H_R1 = 4.1;
const tileGeo = extrude(sectorShape(H_R0, H_R1, -H_HALF, H_HALF, 40), 0.3, 0.07, { segs: 2 });
const haloSpin = new THREE.Group();
halo.add(haloSpin);
const TILES = Array.from({ length: HALO_N }, (_, k) => {
  const mat = goldMat({
    pattern: TILE_PAT,
    key: 'tile',
    uniforms: { uHalf: { value: H_HALF }, uRm: { value: (H_R0 + H_R1) / 2 }, uHw: { value: (H_R1 - H_R0) / 2 } },
    rough: 0.24,
    rim: 0.35
  });
  const pivot = new THREE.Group();
  pivot.rotation.z = Math.PI / 2 + k * H_SPAN;
  haloSpin.add(pivot);
  const m = new THREE.Mesh(tileGeo, mat);
  pivot.add(m);
  return { m, mat, start: 1.15 + k * 0.07, end: 1.75 + k * 0.07 };
});
// dial: thin circle + ticks + a small top star
const hot = (k = 1) => new THREE.MeshBasicMaterial({ color: new THREE.Color(2.4 * k, 1.35 * k, 0.38 * k), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
const dial = new THREE.Group();
halo.add(dial);
const dialMat = hot(1);
dial.add(new THREE.Mesh(new THREE.TorusGeometry(2.62, 0.014, 6, 220), dialMat));
const TICKS = 96;
const ticks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.022, 1, 0.022), dialMat, TICKS);
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _p = new THREE.Vector3();
for (let i = 0; i < TICKS; i++) {
  const a = (i / TICKS) * Math.PI * 2;
  const len = i % 8 === 0 ? 0.28 : i % 2 === 0 ? 0.14 : 0.08;
  _p.set(Math.cos(a) * (2.62 + len / 2), Math.sin(a) * (2.62 + len / 2), 0);
  _q.setFromAxisAngle(new THREE.Vector3(0, 0, 1), a - Math.PI / 2);
  _s.set(1, len, 1);
  ticks.setMatrixAt(i, _m.compose(_p, _q, _s));
}
dial.add(ticks);

/* ---- layer 5 · orbits, crystals, beads --------------------------------------------- */

const CRYSTAL_PAT = /* glsl */ `
  float goldPattern(vec3 p, vec3 n) { return 0.45 + 1.6 * smoothstep(0.6, 1.0, abs(p.y)); }
`;
const crystalGeo = new THREE.OctahedronGeometry(1, 0);
crystalGeo.scale(0.38, 1, 0.38);
const beadGeo = new THREE.SphereGeometry(0.06, 10, 8);
const ORBITS = [
  { r: 5.4, y: 3.6, tilt: [0.22, 0, 0.12], speed: 0.22, crystals: 4 },
  { r: 6.3, y: 2.6, tilt: [-0.16, 0, -0.1], speed: -0.15, crystals: 3 },
  { r: 4.8, y: 6.2, tilt: [0.35, 0, -0.25], speed: 0.3, crystals: 3 }
].map((o, i) => {
  const g = new THREE.Group();
  g.position.y = o.y;
  g.rotation.set(...o.tilt);
  scene.add(g);
  const lineMat = hot(0.55);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(o.r, 0.011, 5, 260), lineMat);
  ring.rotation.x = Math.PI / 2;
  g.add(ring);
  const items = [];
  for (let k = 0; k < o.crystals; k++) {
    const mat = goldMat({ pattern: CRYSTAL_PAT, key: 'crystal', rough: 0.34, rim: 0.7 });
    const m = new THREE.Mesh(crystalGeo, mat);
    m.scale.setScalar(0.32 + ((k * 7 + i * 3) % 5) * 0.06);
    g.add(m);
    items.push({ m, mat, a: (k / o.crystals) * Math.PI * 2 + i, bob: k * 1.7 + i });
  }
  const beads = [];
  for (let k = 0; k < 7; k++) {
    const m = new THREE.Mesh(beadGeo, hot(1.3));
    g.add(m);
    beads.push({ m, a: (k / 7) * Math.PI * 2 + 0.3 });
  }
  return { ...o, g, ring, lineMat, items, beads, start: 1.45 + i * 0.15, end: 2.25 + i * 0.12 };
});

/* ---- layer 6 · sparkles ------------------------------------------------------------- */

const SPARK_N = 140;
const sparkGeo = new THREE.BufferGeometry();
{
  const pos = new Float32Array(SPARK_N * 3);
  const seed = new Float32Array(SPARK_N);
  const rnd = mulberry(7);
  for (let i = 0; i < SPARK_N; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 2.4 + Math.pow(rnd(), 0.7) * 5.2;
    pos.set([Math.cos(a) * r, 0.4 + rnd() * 9.5, Math.sin(a) * r], i * 3);
    seed[i] = rnd();
  }
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sparkGeo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
}
const sparkMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: { uTime: SHARED.uTime, uMap: { value: TEX.sparkle }, uAlpha: { value: 0 }, uPx: { value: 1 } },
  vertexShader: /* glsl */ `
    uniform float uTime, uPx;
    attribute float aSeed;
    varying float vTw;
    void main() {
      float ang = uTime * (0.05 + 0.1 * aSeed) * (aSeed > 0.5 ? 1.0 : -1.0);
      vec3 p = position;
      p.xz = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * p.xz;
      p.y += sin(uTime * 0.6 + aSeed * 30.0) * 0.25;
      float tw = pow(0.5 + 0.5 * sin(uTime * (1.4 + aSeed * 2.6) + aSeed * 61.0), 5.0);
      vTw = tw;
      vec4 mv = modelViewMatrix * vec4(p, 1.0);
      gl_PointSize = (0.25 + 0.9 * tw) * (0.6 + aSeed) * uPx * 300.0 / -mv.z;
      gl_Position = projectionMatrix * mv;
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D uMap; uniform float uAlpha;
    varying float vTw;
    void main() {
      vec4 t = texture2D(uMap, gl_PointCoord);
      gl_FragColor = vec4(t.rgb * vec3(1.0, 0.72, 0.32) * t.a * (0.6 + 2.2 * vTw) * uAlpha, 1.0);
    }
  `
});
const sparkles = new THREE.Points(sparkGeo, sparkMat);
sparkles.frustumCulled = false;
scene.add(sparkles);

/* ---- post --------------------------------------------------------------------------- */

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.45, 0.35, 1.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* ---- state: build timeline, heartbeat, glint --------------------------------------- */

const BUILD_END = 2.45;
const ui = { power: 1, speed: 1 };
let t = 0;
let bt = 0; // build timeline 0..BUILD_END (pieces appear in order, vanish in reverse)
let building = !params.has('off');
let delay = 0.3;
let nextSweep = 3.2;
let sweepT = 99;

const sstep = (a, b, x) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
const easeOut = (x) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);

function setActive(on) {
  building = on;
  document.getElementById('toggle').textContent = on ? 'Désactiver' : 'Activer';
  document.getElementById('toggle').classList.toggle('off', !on);
}
function shine() {
  sweepT = 0;
}

function step(dt) {
  t += dt;
  const st = dt * ui.speed;
  SHARED.uTime.value += st;
  const T = SHARED.uTime.value;

  if (delay > 0) delay -= dt;
  else bt = building ? Math.min(BUILD_END, bt + dt) : Math.max(0, bt - dt * 1.4);
  const level = bt / BUILD_END;

  // heartbeat (every 2.6 s) and a periodic glint sweep across all the gold
  const beat = (T % 2.6) / 2.6;
  const pulse = Math.exp(-beat * 7) + 0.5 * Math.exp(-Math.max(0, beat - 0.12) * 9) * (beat > 0.12 ? 1 : 0);
  SHARED.uGlow.value = ui.power * (0.7 + 0.4 * pulse);
  groundWave.value = level > 0.9 ? 1.6 + beat * 9 : -10;
  if (level >= 1 && (nextSweep -= dt) <= 0) {
    shine();
    nextSweep = 5.5;
  }
  sweepT += dt;
  SHARED.uSweep.value = sweepT < 1.6 ? -6 + (sweepT / 1.6) * 22 : -99;

  // ground rings rise out of the floor, inner first; counter-rotate when idle
  for (const R of RINGS) {
    const b = sstep(R.start, R.end, bt);
    R.mat.userData.u.uBuild.value = b;
    R.g.visible = b > 0.001;
    R.g.position.y = -0.3 * (1 - b);
    R.g.scale.setScalar(0.88 + 0.12 * easeOut(b));
    R.g.rotation.y = T * R.speed;
  }
  ornMat.userData.u.uBuild.value = sstep(0.75, 1.25, bt);
  for (const o of ORNS) o.visible = bt > 0.75;

  // spiral blades draw themselves upward then spin
  for (const B of BLADES) {
    const b = sstep(B.start, B.end, bt);
    B.m.visible = b > 0.001;
    B.mat.userData.u.uGrow.value = b;
    B.mat.userData.u.uBuild.value = Math.min(1, b * 2.5);
    B.m.rotation.y = T * B.speed + (1 - b) * 1.5;
    B.m.position.y = Math.sin(T * 0.9 + B.phase) * 0.12;
  }

  // crescents sweep in then orbit slowly around the character
  crescents.rotation.y = Math.sin(T * 0.35) * 0.32;
  for (const C of CRESCENTS) {
    const b = sstep(C.start, C.end, bt);
    C.pivot.visible = b > 0.001;
    C.mat.userData.u.uBuild.value = b;
    C.gemMat.userData.u.uBuild.value = b;
    C.pivot.rotation.y = C.yaw + (1 - easeOut(b)) * 1.8;
    C.pivot.scale.setScalar(0.7 + 0.3 * easeOut(b));
    C.m.rotation.z = Math.sin(T * 0.7 + C.R) * 0.06;
  }

  // halo tiles fly in one by one, then the ring turns
  haloSpin.rotation.z = -T * 0.1;
  halo.position.y = 5.5 + Math.sin(T * 0.8) * 0.08;
  for (const H of TILES) {
    const b = sstep(H.start, H.end, bt);
    H.m.visible = b > 0.001;
    H.mat.userData.u.uBuild.value = b;
    H.m.position.x = (1 - easeOut(b)) * 1.6;
    H.m.position.z = (1 - easeOut(b)) * 0.8;
    H.m.scale.setScalar(1 + 0.03 * pulse);
  }
  const dialB = sstep(1.3, 2.1, bt);
  dial.visible = dialB > 0.001;
  dial.scale.setScalar(0.6 + 0.4 * easeOut(dialB));
  dial.rotation.z = T * 0.22;
  dialMat.opacity = dialB * (0.75 + 0.25 * pulse) * ui.power;

  // orbits
  for (const O of ORBITS) {
    const b = sstep(O.start, O.end, bt);
    O.g.visible = b > 0.001;
    O.ring.scale.setScalar(0.5 + 0.5 * easeOut(b));
    O.lineMat.opacity = b * 0.8 * ui.power;
    for (const c of O.items) {
      const a = c.a + T * O.speed;
      c.m.position.set(Math.cos(a) * O.r * (0.5 + 0.5 * easeOut(b)), Math.sin(T * 1.1 + c.bob) * 0.25, Math.sin(a) * O.r * (0.5 + 0.5 * easeOut(b)));
      c.m.rotation.set(0, T * 1.4 + c.bob, Math.sin(T + c.bob) * 0.2);
      c.mat.userData.u.uBuild.value = b;
    }
    for (const d of O.beads) {
      const a = d.a + T * O.speed * 1.6;
      d.m.position.set(Math.cos(a) * O.r, 0, Math.sin(a) * O.r);
      d.m.material.opacity = b * ui.power;
    }
  }

  sparkMat.uniforms.uAlpha.value = sstep(1.5, 2.45, bt) * ui.power;

  // light from the gold onto the floor and the character
  const L = sstep(0, 1.2, bt) * ui.power * (0.85 + 0.3 * pulse);
  auraLight.intensity = 17 * L;
  frontLight.intensity = 9 * L;
  heroRim.value = 0.9 * L;

  // idle breathing
  hero.position.y = 0;
  head.rotation.y = Math.sin(T * 0.5) * 0.06;
  armL.rotation.z = -0.05 - 0.03 * Math.sin(T * 1.2);
  armR.rotation.z = 0.05 + 0.03 * Math.sin(T * 1.2);
}

/* ---- loop + UI ---------------------------------------------------------------------- */

const clock = new THREE.Clock();
function frame() {
  const real = Math.min(clock.getDelta(), 0.05);
  if (FROZEN === null) {
    let dt = real;
    while (dt > 0) {
      const d = Math.min(dt, 1 / 60);
      step(d);
      dt -= d;
    }
  }
  controls.update();
  composer.render();
  requestAnimationFrame(frame);
}

const $ = (id) => document.getElementById(id);
$('toggle').addEventListener('click', () => setActive(!building));
$('shine').addEventListener('click', () => {
  if (bt >= BUILD_END) shine();
});
$('power').addEventListener('input', (e) => {
  ui.power = parseFloat(e.target.value);
  $('powerOut').textContent = ui.power.toFixed(2);
});
$('speed').addEventListener('input', (e) => {
  ui.speed = parseFloat(e.target.value);
  $('speedOut').textContent = ui.speed.toFixed(2);
});
$('spin').addEventListener('change', (e) => (controls.autoRotate = e.target.checked));
controls.autoRotate = FROZEN === null && $('spin').checked;
setActive(building);

function resize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  sparkMat.uniforms.uPx.value = window.innerHeight / 900;
}
window.addEventListener('resize', () => {
  resize();
  if (!params.has('cam')) frameCamera();
});
resize();

if (FROZEN !== null) {
  delay = 0;
  if (params.has('sweep')) nextSweep = parseFloat(params.get('sweep'));
  const offAt = params.has('offAt') ? parseFloat(params.get('offAt')) : Infinity;
  while (t < FROZEN - 1e-6) {
    if (building && t >= offAt) setActive(false);
    step(Math.min(1 / 60, FROZEN - t));
  }
}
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
