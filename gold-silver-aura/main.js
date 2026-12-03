import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* ==========================================================================
 * Gold / Silver Aura
 *
 * One layered aura system, two looks driven by the same shaders:
 *   GOLD    molten energy, white-gold highlights, soft flowing flame ribbons,
 *           fine sparkling dust
 *   SILVER  liquid platinum, icy-white highlights, sharp segmented streaks,
 *           shimmering metallic fragments
 * Switching cross-fades the palette and a "sharpness" parameter (uSharp) that
 * every shader uses to morph soft flame shapes into hard streaks.
 *
 * Layers (inside -> out):
 *   body shells    two capsules hugging the body; rising flame / streak pattern
 *                  drawn mostly on the silhouette (fresnel) so the character
 *                  stays readable
 *   rising ribbons 10 helical ribbons built in the vertex shader, textured with
 *                  ribbon_flow.png / ribbon_sharp.png scrolling upward
 *   orbit arcs     6 slow tilted arcs
 *   particles      GPU particles: dust (gold), fragments (silver), sparks,
 *                  surge burst
 *   ground         ornate ground_ring.png circle, ripple_ring.png ripples on
 *                  the pulse, surge shockwave, soft glow, coloured light
 *
 * Rhythm: a heartbeat pulse (1.6 s), smooth noise turbulence, and an energy
 * surge every 4.5-7 s (brightness spike, burst of sparks, big ripple).
 * Activation grows the aura from the feet up behind a bright front; the idle
 * loop is seamless; deactivation retracts it back into the ground.
 *
 * URL: ?v=gold|silver  ?t=3 (freeze time, deterministic)  &clean  &cam=x,y,z  &look=x,y,z
 * ========================================================================== */

const params = new URLSearchParams(location.search);
const FROZEN = params.has('t') ? parseFloat(params.get('t')) : null;
if (params.has('clean')) document.body.classList.add('clean');

const PALETTES = {
  gold: {
    deep: new THREE.Color(0.5, 0.17, 0.01),
    mid: new THREE.Color(1.0, 0.55, 0.08),
    hi: new THREE.Color(1.0, 0.84, 0.42),
    white: new THREE.Color(1.0, 0.97, 0.84)
  },
  silver: {
    deep: new THREE.Color(0.16, 0.2, 0.3),
    mid: new THREE.Color(0.55, 0.64, 0.8),
    hi: new THREE.Color(0.82, 0.9, 1.0),
    white: new THREE.Color(0.94, 0.98, 1.0)
  }
};

/* -------------------------------------------------------------------------- */
/* Renderer, scene, camera                                                     */
/* -------------------------------------------------------------------------- */

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#121217');
scene.fog = new THREE.Fog('#121217', 30, 80);

const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 300);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.5;
controls.minDistance = 6;
controls.maxDistance = 40;
controls.autoRotateSpeed = 0.7;
function frameCamera() {
  const portrait = Math.min(1, camera.aspect);
  const dist = 17 / Math.pow(Math.max(portrait, 0.5), 0.85);
  controls.target.set(0, 3.2, 0);
  camera.position.set(0, 5.2, dist);
}
frameCamera();
if (params.has('cam')) camera.position.fromArray(params.get('cam').split(',').map(Number));
if (params.has('look')) controls.target.fromArray(params.get('look').split(',').map(Number));
controls.update();

/* -------------------------------------------------------------------------- */
/* Textures, shared uniforms, GLSL                                             */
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
  flow: loadTex('ribbon_flow.png', { srgb: false, repeat: true }),
  sharp: loadTex('ribbon_sharp.png', { srgb: false, repeat: true }),
  spark: loadTex('spark.png', { srgb: false }),
  dust: loadTex('dust.png', { srgb: false }),
  frag: loadTex('fragment.png', { srgb: false }),
  ring: loadTex('ground_ring.png', { srgb: false }),
  ripple: loadTex('ripple_ring.png', { srgb: false }),
  stud: loadTex('baseplate_stud.png', { repeat: true })
};
TEX.flow.wrapT = TEX.sharp.wrapT = THREE.ClampToEdgeWrapping;

// all aura shaders read these
const U = {
  uTime: { value: 0 },
  uNoise: { value: TEX.noise },
  uFlow: { value: TEX.flow },
  uSharpTex: { value: TEX.sharp },
  uDeep: { value: PALETTES.gold.deep.clone() },
  uMid: { value: PALETTES.gold.mid.clone() },
  uHi: { value: PALETTES.gold.hi.clone() },
  uWhite: { value: PALETTES.gold.white.clone() },
  uSharp: { value: 0 }, // 0 gold (soft flame) .. 1 silver (sharp streaks)
  uLevel: { value: 0 }, // overall presence * intensity
  uReveal: { value: -1 }, // world height of the activation front
  uPulse: { value: 0 },
  uSurge: { value: 0 },
  uSurgeT: { value: 99 } // seconds since the last surge
};

const HEAD = /* glsl */ `
  uniform float uTime, uSharp, uLevel, uReveal, uPulse, uSurge, uSurgeT;
  uniform sampler2D uNoise, uFlow, uSharpTex;
  uniform vec3 uDeep, uMid, uHi, uWhite;
  vec3 palette(float h) {
    h = clamp(h, 0.0, 1.0);
    vec3 c = mix(uDeep, uMid, smoothstep(0.0, 0.42, h));
    c = mix(c, uHi, smoothstep(0.42, 0.78, h));
    return mix(c, uWhite, smoothstep(0.78, 1.0, h));
  }
  // 1 below the activation front, with a bright band right at the front
  float revealMask(float y) { return 1.0 - smoothstep(uReveal - 0.35, uReveal, y); }
  float revealFront(float y) { return exp(-pow((y - uReveal + 0.15) / 0.22, 2.0)); }
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
`;

function auraMat(fragmentShader, vertexShader, extra = {}, { side = THREE.DoubleSide } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side,
    blending: THREE.AdditiveBlending,
    uniforms: { ...U, ...extra },
    vertexShader,
    fragmentShader
  });
}

const PLAIN_VERT = /* glsl */ `
  varying vec2 vUv; varying vec3 vW; varying vec3 vObj;
  void main() {
    vUv = uv; vObj = position;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

/* -------------------------------------------------------------------------- */
/* World: dark baseplate + character                                           */
/* -------------------------------------------------------------------------- */

TEX.stud.repeat.set(100, 100);
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(100, 100),
  new THREE.MeshStandardMaterial({ map: TEX.stud, bumpMap: TEX.stud, bumpScale: 0.5, roughness: 0.5, metalness: 0.15, color: '#e2e2ea' })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
scene.add(new THREE.HemisphereLight('#b8bed4', '#2c2c33', 1.7));
const key = new THREE.DirectionalLight('#ffffff', 1.3);
key.position.set(5, 10, 8);
scene.add(key);
const auraLight = new THREE.PointLight('#ffb040', 0, 16, 1.5);
auraLight.position.set(0, 2.2, 0);
scene.add(auraLight);
const fillLight = new THREE.PointLight('#ffb040', 0, 12, 1.6);
fillLight.position.set(0, 3, 3.2);
scene.add(fillLight);

const hero = new THREE.Group();
scene.add(hero);
const mats = {
  head: new THREE.MeshStandardMaterial({ color: '#f5cd30', roughness: 0.55 }),
  torso: new THREE.MeshStandardMaterial({ color: '#1f3d8c', roughness: 0.6 }),
  arms: new THREE.MeshStandardMaterial({ color: '#f5cd30', roughness: 0.55 }),
  legs: new THREE.MeshStandardMaterial({ color: '#2c7a3d', roughness: 0.6 }),
  face: new THREE.MeshBasicMaterial({ color: '#141414' })
};
const box = (w, h, d, x, y, z, mat, parent = hero) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
};
box(0.98, 2, 1, -0.5, 1, 0, mats.legs);
box(0.98, 2, 1, 0.5, 1, 0, mats.legs);
const torso = box(2, 2, 1, 0, 3, 0, mats.torso);
const headGroup = new THREE.Group();
headGroup.position.set(0, 4.6, 0);
hero.add(headGroup);
box(1.2, 1.2, 1.2, 0, 0, 0, mats.head, headGroup);
box(0.14, 0.26, 0.02, -0.24, 0.12, 0.61, mats.face, headGroup);
box(0.14, 0.26, 0.02, 0.24, 0.12, 0.61, mats.face, headGroup);
box(0.5, 0.08, 0.02, 0, -0.22, 0.61, mats.face, headGroup);
const armL = new THREE.Group();
const armR = new THREE.Group();
armL.position.set(-1.5, 3.9, 0);
armR.position.set(1.5, 3.9, 0);
hero.add(armL, armR);
box(0.98, 2, 1, 0, -0.9, 0, mats.arms, armL);
box(0.98, 2, 1, 0, -0.9, 0, mats.arms, armR);

/* -------------------------------------------------------------------------- */
/* Layer 1 · body shells                                                       */
/* -------------------------------------------------------------------------- */

const SHELL_VERT = /* glsl */ `
  uniform float uTime, uAmp, uSeed;
  varying vec3 vW; varying vec3 vNw; varying vec3 vObj;
  void main() {
    vObj = position;
    vec3 p = position;
    float a = atan(p.z, p.x);
    p += normal * (sin(p.y * 2.6 - uTime * 2.1 + a * 3.0 + uSeed) * 0.5 + sin(p.y * 5.1 - uTime * 3.3 - a * 2.0) * 0.25) * uAmp;
    p.y += max(p.y - 1.2, 0.0) * uAmp * 1.6 * (0.6 + 0.4 * sin(a * 4.0 + uTime * 1.5 + uSeed));
    vNw = normalize(mat3(modelMatrix) * normal);
    vec4 w = modelMatrix * vec4(p, 1.0);
    vW = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

function shellMat({ seed, speed, gain, thr, scale }) {
  return auraMat(
    /* glsl */ `
      ${HEAD}
      uniform float uSeed, uSpeed, uGain, uThr, uScale;
      varying vec3 vW; varying vec3 vNw; varying vec3 vObj;
      void main() {
        vec3 n = normalize(vNw);
        vec3 v = normalize(cameraPosition - vW);
        float facing = abs(dot(n, v));
        float rim = pow(1.0 - facing, 1.7);
        float ang = atan(vObj.z, vObj.x) / 6.28318;
        float y = vW.y;
        vec2 q = vec2(ang * 5.0 + uSeed, y * 0.11 * uScale - uTime * uSpeed * 0.6);
        vec2 warp = (texture2D(uNoise, q * 0.6 + vec2(0.0, -uTime * 0.07)).rg - 0.5) * 0.45;
        float f = texture2D(uNoise, q + warp).r * 0.62 + texture2D(uNoise, q * 2.1 + warp * 1.6 + 0.37).g * 0.48;
        // silver: sharp vertical streaks
        float st = texture2D(uNoise, vec2(ang * 6.0 + uSeed, y * 0.06 - uTime * uSpeed * 1.6) + warp * 0.15).a;
        float s = mix(f, pow(st, 2.2) * 1.35 + f * 0.15, uSharp);
        float top = (1.0 - smoothstep(3.6, 6.6, y)) * (0.75 + 0.25 * smoothstep(0.0, 1.5, y));
        float thr = uThr - rim * 0.06 - uPulse * 0.05 - uSurge * 0.14 - (1.0 - uSharp) * 0.06;
        float w = mix(0.14, 0.035, uSharp);
        float m = smoothstep(thr, thr + w, s * top);
        float heat = m * (0.35 + rim * 0.75) + uPulse * 0.08 + uSurge * 0.35 + revealFront(y) * 0.6;
        float a = m * (mix(0.3, 0.18, uSharp) + rim * 0.8) * revealMask(y) * smoothstep(-0.1, 0.4, y);
        vec3 col = palette(heat) * (0.75 + 0.35 * uPulse + 1.1 * uSurge) + uWhite * revealFront(y) * 1.2 * step(0.0, uReveal);
        gl_FragColor = vec4(col * a * uGain * uLevel, 1.0);
      }
    `,
    SHELL_VERT,
    {
      uSeed: { value: seed },
      uSpeed: { value: speed },
      uGain: { value: gain },
      uThr: { value: thr },
      uScale: { value: scale },
      uAmp: { value: 0.1 }
    }
  );
}

const capsule = new THREE.CapsuleGeometry(1, 2.2, 14, 56);
const shellInner = new THREE.Mesh(capsule, shellMat({ seed: 0.0, speed: 0.55, gain: 1.0, thr: 0.56, scale: 1.0 }));
shellInner.scale.set(2.2, 1.4, 1.3);
shellInner.position.y = 2.75;
const shellOuter = new THREE.Mesh(capsule, shellMat({ seed: 3.7, speed: 0.8, gain: 0.75, thr: 0.62, scale: 0.75 }));
shellOuter.scale.set(2.6, 1.62, 1.6);
shellOuter.position.y = 3.0;
shellOuter.material.uniforms.uAmp.value = 0.16;
shellInner.renderOrder = 2;
shellOuter.renderOrder = 3;
scene.add(shellInner, shellOuter);

/* -------------------------------------------------------------------------- */
/* Layer 2 · rising helical ribbons (geometry is a flat grid; the vertex       */
/* shader wraps it around the body)                                            */
/* -------------------------------------------------------------------------- */

const ribbonGrid = (() => {
  const g = new THREE.PlaneGeometry(1, 1, 120, 2);
  g.translate(0.5, 0, 0); // x: 0..1 along, y: -0.5..0.5 across
  return g;
})();

const RIBBON_VERT = /* glsl */ `
  uniform float uTime, uPhase, uTurns, uR0, uR1, uH, uY0, uWidth, uSpin, uWob, uPulse, uSurge, uSharp;
  varying vec2 vUv; varying vec3 vW; varying float vU;
  vec3 helix(float u) {
    float ang = uPhase + u * uTurns * 6.28318 + uTime * uSpin;
    float rad = mix(uR0, uR1, u) * (1.0 + 0.06 * uPulse + 0.12 * uSurge) + sin(u * 7.0 - uTime * 1.3 + uPhase) * uWob;
    return vec3(cos(ang) * rad, uY0 + u * uH + sin(u * 4.0 + uTime + uPhase) * 0.15, sin(ang) * rad * 0.78);
  }
  void main() {
    float u = position.x;
    vec3 c = helix(u);
    vec3 c2 = helix(u + 0.01);
    vec3 T = normalize(c2 - c);
    vec3 R = normalize(vec3(c.x, 0.0, c.z));
    vec3 B = normalize(cross(T, R));
    float w = uWidth * mix(1.6, 0.8, uSharp) * (0.25 + 0.75 * sin(min(u * 1.15, 1.0) * 3.1416));
    vec3 p = c + B * position.y * w;
    vUv = vec2(u, position.y + 0.5);
    vU = u;
    vec4 wp = modelMatrix * vec4(p, 1.0);
    vW = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const RIBBON_FRAG = /* glsl */ `
  ${HEAD}
  uniform float uScroll, uRepeat, uGain, uPhase;
  varying vec2 vUv; varying vec3 vW; varying float vU;
  void main() {
    vec2 st = vec2(vUv.x * uRepeat - uTime * uScroll + uPhase, vUv.y);
    float n = texture2D(uNoise, vec2(vUv.x * 2.0 - uTime * 0.3, vUv.y * 0.3) + uPhase).r;
    vec4 soft = texture2D(uFlow, st + vec2(0.0, (n - 0.5) * 0.25));
    vec4 hard = texture2D(uSharpTex, vec2(st.x * 1.3, vUv.y));
    soft.a = pow(soft.a, 0.65);
    vec4 t = mix(soft, hard, uSharp);
    float ends = smoothstep(0.0, 0.12, vU) * (1.0 - smoothstep(0.7, 1.0, vU));
    float a = t.a * ends * revealMask(vW.y);
    float heat = t.r * 0.75 + 0.15 + uPulse * 0.08 + uSurge * 0.3 + (1.0 - vU) * 0.1;
    vec3 col = palette(heat) * (0.85 + 0.3 * uPulse + 1.0 * uSurge);
    gl_FragColor = vec4(col * a * uGain * uLevel, 1.0);
  }
`;

const RIBBONS = [];
{
  const r = mulberry(11);
  for (let i = 0; i < 10; i++) {
    const inner = i < 6;
    const m = new THREE.Mesh(
      ribbonGrid,
      auraMat(RIBBON_FRAG, RIBBON_VERT, {
        uPhase: { value: (i / 10) * Math.PI * 2 + r() * 0.4 },
        uTurns: { value: (0.55 + r() * 0.45) * (i % 2 ? -1 : 1) },
        uR0: { value: inner ? 2.0 + r() * 0.4 : 2.7 + r() * 0.5 },
        uR1: { value: inner ? 1.1 + r() * 0.3 : 1.6 + r() * 0.4 },
        uH: { value: inner ? 6.2 + r() * 1.2 : 7.2 + r() * 1.5 },
        uY0: { value: -0.1 },
        uWidth: { value: inner ? 0.42 + r() * 0.2 : 0.3 + r() * 0.15 },
        uSpin: { value: (0.25 + r() * 0.25) * (i % 2 ? -1 : 1) },
        uWob: { value: 0.12 + r() * 0.12 },
        uScroll: { value: 0.35 + r() * 0.3 },
        uRepeat: { value: 1.6 + r() * 0.8 },
        uGain: { value: inner ? 1.1 : 0.8 }
      })
    );
    m.frustumCulled = false;
    m.renderOrder = 4;
    scene.add(m);
    RIBBONS.push(m);
  }
}

/* -------------------------------------------------------------------------- */
/* Layer 3 · slow orbiting arcs                                                */
/* -------------------------------------------------------------------------- */

function arcGeo(span) {
  const g = new THREE.PlaneGeometry(1, 1, 96, 1);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5;
    const a = u * span;
    const y = p.getY(i);
    p.setXYZ(i, Math.cos(a), y, Math.sin(a));
  }
  g.computeBoundingSphere();
  return g;
}
const ARC_FRAG = /* glsl */ `
  ${HEAD}
  uniform float uGain, uSeed, uWidthScale;
  varying vec2 vUv; varying vec3 vW;
  void main() {
    float head = pow(vUv.x, 1.5) * smoothstep(1.0, 0.93, vUv.x);
    float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
    float coreW = mix(5.0, 14.0, uSharp);
    float core = pow(across, coreW);
    float glow = pow(across, 1.6) * mix(0.35, 0.12, uSharp);
    float n = texture2D(uNoise, vec2(vUv.x * 2.5 - uTime * 0.5 + uSeed, uSeed)).g;
    float seg = mix(1.0, step(0.25, fract(vUv.x * 9.0 - uTime * 0.6 + uSeed)), uSharp * 0.85);
    float a = (core + glow) * head * (0.55 + 0.8 * n) * seg * revealMask(vW.y);
    gl_FragColor = vec4(palette(0.45 + core * head * 0.55 + uSurge * 0.3) * a * uGain * uLevel * (1.0 + uSurge), 1.0);
  }
`;
const ARCS = [];
{
  const r = mulberry(23);
  for (let i = 0; i < 6; i++) {
    const pivot = new THREE.Group();
    pivot.position.y = 1.4 + i * 0.75;
    pivot.rotation.set((r() - 0.5) * 0.7, r() * 6.28, (r() - 0.5) * 0.7);
    const spin = new THREE.Group();
    pivot.add(spin);
    const rad = 2.7 + r() * 0.9;
    const m = new THREE.Mesh(arcGeo(Math.PI * (0.55 + r() * 0.6)), auraMat(ARC_FRAG, PLAIN_VERT, { uGain: { value: 1.2 }, uSeed: { value: r() * 10 }, uWidthScale: { value: 1 } }));
    m.scale.set(rad, 0.12 + r() * 0.08, rad);
    m.renderOrder = 5;
    spin.add(m);
    scene.add(pivot);
    ARCS.push({ spin, mesh: m, speed: (0.25 + r() * 0.3) * (i % 2 ? -1 : 1), phase: r() * 6.28 });
  }
}

/* -------------------------------------------------------------------------- */
/* Layer 4 · GPU particles                                                     */
/* -------------------------------------------------------------------------- */

function gpuParticles({ count, map, body, size, stretch = 0, gain = 1, seed = 1, weight = { value: 1 }, flip = 0, hot = 0.6 }) {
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
  const mat = auraMat(
    /* glsl */ `
      ${HEAD}
      uniform sampler2D uMap; uniform float uGain, uHot, uWeight;
      varying vec2 vUv; varying float vA; varying float vGlint;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        float heat = uHot + t.r * 0.35 + vGlint * 0.4 + uSurge * 0.2;
        gl_FragColor = vec4(palette(heat) * t.a * vA * uGain * (1.0 + vGlint * 2.5), 1.0);
      }
    `,
    /* glsl */ `
      uniform float uTime, uSize, uStretch, uLevel, uReveal, uSurgeT, uSurge, uWeight, uFlip;
      attribute vec4 aRand;
      varying vec2 vUv; varying float vA; varying float vGlint;
      vec3 P(float t, vec4 r, out float a) { ${body} }
      void main() {
        float a, a2;
        vec3 p = P(uTime, aRand, a);
        vec3 p2 = P(uTime + 0.03, aRand, a2);
        vec4 mv = viewMatrix * vec4(p, 1.0);
        vec4 mv2 = viewMatrix * vec4(p2, 1.0);
        vec2 d = mv2.xy - mv.xy;
        float l = length(d);
        float s = uSize * (0.5 + aRand.w * 0.9);
        vec2 dir = vec2(0.0, 1.0);
        float len = s;
        float wid = s;
        vGlint = 0.0;
        if (uStretch > 0.0) {
          dir = l > 1e-5 ? d / l : dir;
          len = s * (1.0 + uStretch * l / 0.03);
        } else if (uFlip > 0.0) {
          float sp = uTime * (1.5 + aRand.x * 3.0) + aRand.y * 6.28;
          dir = vec2(sin(sp * 0.4), cos(sp * 0.4));
          float c = cos(sp);
          wid = s * max(abs(c), 0.08);
          len = s * 1.5;
          vGlint = pow(abs(c), 24.0);
        }
        vec2 side = vec2(dir.y, -dir.x);
        mv.xy += position.x * wid * side + position.y * len * dir;
        vUv = uv;
        float rv = 1.0 - smoothstep(uReveal - 0.3, uReveal, p.y);
        vA = a * uLevel * uWeight * rv;
        gl_Position = projectionMatrix * mv;
      }
    `,
    {
      uMap: { value: map },
      uSize: { value: size },
      uStretch: { value: stretch },
      uGain: { value: gain },
      uHot: { value: hot },
      uWeight: weight,
      uFlip: { value: flip }
    }
  );
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.renderOrder = 6;
  scene.add(m);
  return m;
}

const wGold = { value: 1 };
const wSilver = { value: 0 };

// fine sparkling dust (gold): drifts up with smooth turbulence, twinkles
gpuParticles({
  count: 520,
  map: TEX.dust,
  size: 0.16,
  gain: 1.6,
  seed: 3,
  weight: wGold,
  hot: 0.7,
  body: /* glsl */ `
    float life = 3.5 + r.x * 3.0;
    float age = fract(t / life + r.y);
    float rad = 1.3 + r.z * 2.6;
    float ang = r.y * 6.2832 + t * 0.18 * (r.x - 0.3) + age * 1.4;
    vec3 p = vec3(cos(ang) * rad, age * (6.5 + r.w * 2.5), sin(ang) * rad * 0.8);
    p.x += sin(t * 0.9 + r.z * 20.0 + p.y * 0.8) * 0.25;
    p.z += cos(t * 0.8 + r.x * 20.0 + p.y * 0.7) * 0.25;
    a = smoothstep(0.0, 0.12, age) * (1.0 - smoothstep(0.65, 1.0, age)) * (0.35 + 0.65 * pow(0.5 + 0.5 * sin(t * (4.0 + r.w * 6.0) + r.x * 60.0), 3.0));
    return p;
  `
});
// metallic fragments (silver): tumble and flash when they face the camera
gpuParticles({
  count: 170,
  map: TEX.frag,
  size: 0.2,
  gain: 1.1,
  seed: 5,
  weight: wSilver,
  flip: 1,
  hot: 0.55,
  body: /* glsl */ `
    float life = 4.0 + r.x * 3.0;
    float age = fract(t / life + r.y);
    float rad = 1.6 + r.z * 2.4;
    float ang = r.y * 6.2832 + t * (0.25 + 0.3 * r.w) * (r.x > 0.5 ? 1.0 : -1.0);
    vec3 p = vec3(cos(ang) * rad, 0.2 + age * (6.0 + r.w * 2.0), sin(ang) * rad * 0.8);
    p.y += sin(t * 1.3 + r.z * 30.0) * 0.15;
    a = smoothstep(0.0, 0.1, age) * (1.0 - smoothstep(0.75, 1.0, age));
    return p;
  `
});
// rising sparks (both)
gpuParticles({
  count: 150,
  map: TEX.spark,
  size: 0.09,
  stretch: 0.7,
  gain: 1.7,
  seed: 7,
  hot: 0.75,
  body: /* glsl */ `
    float life = 1.4 + r.x * 1.4;
    float age = fract(t / life + r.y);
    float rad = mix(1.2 + r.z * 1.4, 0.6 + r.z * 0.8, age);
    float ang = r.y * 6.2832 + age * (2.5 + r.w * 2.0) * (r.x > 0.5 ? 1.0 : -1.0);
    a = smoothstep(0.0, 0.08, age) * (1.0 - smoothstep(0.6, 1.0, age));
    return vec3(cos(ang) * rad, age * age * (7.0 + r.w * 2.5) + 0.2, sin(ang) * rad * 0.8);
  `
});
// surge burst: fires outward from the body each time a surge starts
gpuParticles({
  count: 220,
  map: TEX.spark,
  size: 0.11,
  stretch: 0.9,
  gain: 2.0,
  seed: 9,
  hot: 0.85,
  body: /* glsl */ `
    float life = 0.7 + r.x * 0.8;
    float age = uSurgeT / life;
    float ang = r.y * 6.2832;
    float el = mix(-0.15, 1.2, r.z);
    vec3 d = vec3(cos(ang) * cos(el), sin(el), sin(ang) * cos(el));
    float sp = 5.0 + r.w * 7.0;
    float k = 1.0 - exp(-age * 3.0);
    vec3 p = vec3(0.0, 1.0 + r.z * 4.0, 0.0) + d * sp * k * life * 0.45;
    p.y -= age * age * 1.2;
    a = step(age, 1.0) * (1.0 - smoothstep(0.4, 1.0, age));
    return p;
  `
});

/* -------------------------------------------------------------------------- */
/* Layer 5 · ground                                                            */
/* -------------------------------------------------------------------------- */

const quad = new THREE.PlaneGeometry(1, 1);
function decal(fragmentShader, extra, y) {
  const m = new THREE.Mesh(quad, auraMat(fragmentShader, PLAIN_VERT, extra));
  m.rotation.x = -Math.PI / 2;
  m.position.y = y;
  m.renderOrder = 1;
  scene.add(m);
  return m;
}
const DECAL_FRAG = /* glsl */ `
  ${HEAD}
  uniform sampler2D uMap; uniform float uAlpha, uHeat;
  varying vec2 vUv;
  void main() {
    float t = texture2D(uMap, vUv).a;
    gl_FragColor = vec4(palette(uHeat + t * 0.25 + uSurge * 0.2) * t * uAlpha * uLevel, 1.0);
  }
`;
const groundRing = decal(DECAL_FRAG, { uMap: { value: TEX.ring }, uAlpha: { value: 1 }, uHeat: { value: 0.5 } }, 0.03);
const groundRing2 = decal(DECAL_FRAG, { uMap: { value: TEX.ring }, uAlpha: { value: 0.6 }, uHeat: { value: 0.4 } }, 0.035);
const ripples = [0, 1, 2].map(() => decal(DECAL_FRAG, { uMap: { value: TEX.ripple }, uAlpha: { value: 0 }, uHeat: { value: 0.55 } }, 0.04));
const surgeRipple = decal(DECAL_FRAG, { uMap: { value: TEX.ripple }, uAlpha: { value: 0 }, uHeat: { value: 0.75 } }, 0.045);
const glow = decal(
  /* glsl */ `
    ${HEAD}
    varying vec2 vUv;
    void main() {
      float r = length(vUv - 0.5) * 2.0;
      float g = exp(-r * r * 6.0) * 0.5 + exp(-r * r * 30.0) * 0.4;
      float n = texture2D(uNoise, vUv * 2.0 + vec2(uTime * 0.03, 0.0)).r;
      gl_FragColor = vec4(palette(0.35 + g * 0.4) * g * (0.7 + 0.5 * n) * (0.7 + 0.4 * uPulse + uSurge) * uLevel * 0.6, 1.0);
    }
  `,
  {},
  0.025
);
glow.scale.setScalar(9);

/* -------------------------------------------------------------------------- */
/* Post                                                                        */
/* -------------------------------------------------------------------------- */

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.42, 0.28, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* -------------------------------------------------------------------------- */
/* State: activation, idle loop, deactivation, surges                          */
/* -------------------------------------------------------------------------- */

const ui = { variant: params.get('v') === 'silver' ? 1 : 0, power: 1 };
const REVEAL_TOP = 9.5;
let t = 0;
let act = 0; // 0 off .. 1 fully on
let actTarget = 1;
let actDelay = 0.35; // short pause before the first activation
let varMix = ui.variant;
let rng = mulberry(1);
let nextSurge = 3.2;
let surgeT = 99;
const _a = new THREE.Color();
const _b = new THREE.Color();

const ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

function triggerSurge() {
  surgeT = 0;
  nextSurge = t + 4.5 + rng() * 2.5;
}

function setActive(on) {
  actTarget = on ? 1 : 0;
  if (on && act < 0.05) triggerSurge();
  document.getElementById('toggle').textContent = on ? 'Désactiver' : 'Activer';
  document.getElementById('toggle').classList.toggle('off', !on);
}

function step(dt) {
  t += dt;
  U.uTime.value = t;

  // activation (1.4 s up) / deactivation (1.0 s down)
  if (actDelay > 0) actDelay -= dt;
  else act = actTarget > act ? Math.min(1, act + dt / 1.4) : Math.max(0, act - dt / 1.0);
  if (actDelay <= 0 && act > 0 && actTarget === 1 && act - dt / 1.4 <= 0 && surgeT > 90) triggerSurge();
  const e = ease(act);
  U.uReveal.value = act <= 0 ? -1 : -0.4 + e * (REVEAL_TOP + 0.4);
  U.uLevel.value = Math.min(1, e * 1.6) * ui.power;

  // palette crossfade
  varMix += (ui.variant - varMix) * (1 - Math.exp(-dt * 3.5));
  for (const k of ['deep', 'mid', 'hi', 'white']) {
    _a.copy(PALETTES.gold[k]).lerp(PALETTES.silver[k], varMix);
    U['u' + k[0].toUpperCase() + k.slice(1)].value.copy(_a);
  }
  U.uSharp.value = varMix;
  wGold.value = 1 - varMix;
  wSilver.value = varMix;

  // heartbeat pulse (double beat every 1.6 s)
  const ph = (t % 1.6) / 1.6;
  U.uPulse.value = Math.exp(-Math.pow((ph - 0.05) / 0.05, 2)) + 0.6 * Math.exp(-Math.pow((ph - 0.2) / 0.05, 2));

  // surges
  if (act > 0.95 && actTarget === 1 && t >= nextSurge) triggerSurge();
  surgeT += dt;
  U.uSurgeT.value = surgeT;
  U.uSurge.value = surgeT < 0.08 ? surgeT / 0.08 : Math.exp(-(surgeT - 0.08) * 3.2);
  U.uSurge.value *= act > 0 ? 1 : 0;

  // ground
  const ringScale = 7.2 * (0.6 + 0.4 * e) * (1 + U.uSurge.value * 0.04);
  groundRing.scale.setScalar(ringScale);
  groundRing.rotation.z = t * 0.12;
  groundRing.material.uniforms.uAlpha.value = 0.75 + 0.3 * U.uPulse.value;
  groundRing2.scale.setScalar(4.2 * (0.5 + 0.5 * e));
  groundRing2.rotation.z = -t * 0.2;
  ripples.forEach((m, i) => {
    const p = ((t / 1.6 + i / 3) % 1 + 1) % 1;
    m.scale.setScalar(2.5 + p * 9.5);
    m.material.uniforms.uAlpha.value = Math.pow(1 - p, 1.6) * clamp01(p / 0.06) * 0.9 * (act >= 1 || actTarget === 1 ? 1 : e);
  });
  const sp = surgeT / 1.1;
  surgeRipple.scale.setScalar(2 + 16 * (1 - Math.pow(1 - clamp01(sp), 3)));
  surgeRipple.material.uniforms.uAlpha.value = sp < 1 ? (1 - sp) * 1.4 : 0;

  // meshes
  for (const a of ARCS) a.spin.rotation.y = a.phase + t * a.speed;
  const sw = 1 + U.uSurge.value * 0.06 + U.uPulse.value * 0.015;
  shellInner.scale.set(2.2 * sw, 1.4, 1.3 * sw);
  shellOuter.scale.set(2.6 * sw, 1.62, 1.6 * sw);
  const visible = act > 0;
  for (const o of [shellInner, shellOuter, ...RIBBONS, glow, groundRing, groundRing2, ...ripples, surgeRipple]) o.visible = visible;
  for (const a of ARCS) a.mesh.visible = visible;

  // lights
  _b.copy(U.uMid.value).lerp(U.uHi.value, 0.4);
  auraLight.color.copy(_b);
  fillLight.color.copy(_b);
  auraLight.intensity = U.uLevel.value * (14 + 6 * U.uPulse.value + 30 * U.uSurge.value);
  fillLight.intensity = U.uLevel.value * (5 + 10 * U.uSurge.value);

  // idle character
  const b = Math.sin(t * 1.6);
  headGroup.position.y = 4.6 + b * 0.03;
  armL.rotation.z = -0.08 - b * 0.02 - e * 0.1;
  armR.rotation.z = 0.08 + b * 0.02 + e * 0.1;
  armL.rotation.x = Math.sin(t * 1.1) * 0.05;
  armR.rotation.x = -Math.sin(t * 1.1) * 0.05;
}

/* -------------------------------------------------------------------------- */
/* Loop + UI                                                                   */
/* -------------------------------------------------------------------------- */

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
const vButtons = [...document.querySelectorAll('[data-v]')];
function selectVariant(i) {
  ui.variant = i;
  vButtons.forEach((b) => b.classList.toggle('on', +b.dataset.v === i));
}
vButtons.forEach((b) => b.addEventListener('click', () => selectVariant(+b.dataset.v)));
selectVariant(ui.variant);
$('toggle').addEventListener('click', () => setActive(actTarget === 0));
$('surge').addEventListener('click', () => {
  if (act > 0.5) triggerSurge();
});
$('power').addEventListener('input', (e) => {
  ui.power = parseFloat(e.target.value);
  $('powerOut').textContent = ui.power.toFixed(2);
});
$('spin').addEventListener('change', (e) => (controls.autoRotate = e.target.checked));
controls.autoRotate = FROZEN === null && $('spin').checked;

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

if (FROZEN !== null) {
  varMix = ui.variant;
  while (t < FROZEN - 1e-6) step(Math.min(1 / 60, FROZEN - t));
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
