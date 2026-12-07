import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/* ==========================================================================
 * Energy Ball Explosion
 *
 * Style: stylised "Unity VFX pack" energy — glossy obsidian orb with a golden
 * swirl trapped inside, HDR additive gold, fresnel energy dome with a crackle
 * web, anime splash crown on the ground, star flare, radial spikes, sparks,
 * refraction shockwave. Very different from the cel-shaded fireball: here the
 * look comes from glass reflections, fresnel and bloom on HDR gold.
 *
 *   orb glass      dark glossy shell: fake env reflection, sharp spec, gold rim,
 *                  crackle veins that light up just before the burst
 *   orb core       additive swirl of ridged noise bands seen through the glass
 *   ribbons        golden arcs spiralling in while it charges
 *   ground swirl   swirl.png decal turning faster and faster
 *   flash + star   white-gold flash sphere, flare_star.png + anamorphic streak
 *   domes          two fresnel shells with a scrolling crackle.png web that
 *                  dissolve with a glowing edge
 *   splash crown   two rings of splash_petal.png petals bursting from the ground
 *   spikes/sparks  slash.png radial spikes, spark.png sparks with gravity/bounce
 *   ground         shock_ring.png floor + air rings, gold glow, point light
 *   post           swirl + shockwave refraction (with chromatic split) + bloom
 *
 * Timeline (×1 speed):
 *   0.00-0.45 the orb pops in
 *   0.30-1.75 charge: ribbons spiral in, sparks converge, swirl spins up
 *   1.20-1.85 the glass cracks, the orb compresses
 *   1.85      burst: flash, star flare, dome, crown, spikes, sparks, rings
 *   1.85-5.2  dome and crown dissolve, sparks bounce and die out
 *
 * URL: ?t=2.0 freezes the timeline (deterministic), &clean hides the UI,
 *      &cam=x,y,z / &look=x,y,z set the camera.
 * ========================================================================== */

const T_BOOM = 1.85;
const T_END = 5.2;
const BASE_R = 1.25;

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
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#2b2d33');
scene.fog = new THREE.Fog('#2b2d33', 26, 60);

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 200);
camera.position.set(0, 3.6, 13.5);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.8, 0);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.49;
controls.minDistance = 4;
controls.maxDistance = 40;
if (params.has('cam')) camera.position.fromArray(params.get('cam').split(',').map(Number));
if (params.has('look')) controls.target.fromArray(params.get('look').split(',').map(Number));
controls.update();

/* -------------------------------------------------------------------------- */
/* Textures                                                                    */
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
  crackle: loadTex('crackle.png', { srgb: false, repeat: true }),
  flare: loadTex('flare_star.png'),
  spark: loadTex('spark.png'),
  slash: loadTex('slash.png'),
  petal: loadTex('splash_petal.png', { srgb: false }),
  ring: loadTex('shock_ring.png'),
  swirl: loadTex('swirl.png'),
  ramp: loadTex('energy_ramp.png'),
  grid: loadTex('grid_floor.png', { repeat: true })
};

const shared = {
  uTime: { value: 0 },
  uNoise: { value: TEX.noise },
  uCrackle: { value: TEX.crackle },
  uRamp: { value: TEX.ramp }
};

const GLSL_COMMON = /* glsl */ `
  uniform float uTime;
  uniform sampler2D uNoise, uCrackle, uRamp;
  vec3 ramp(float heat) { return texture2D(uRamp, vec2(clamp(1.0 - heat, 0.002, 0.998), 0.5)).rgb; }
  // triplanar sample of a tileable texture channel set
  vec4 tri(sampler2D tex, vec3 p, vec3 n) {
    vec3 w = pow(abs(n), vec3(4.0));
    w /= (w.x + w.y + w.z);
    return texture2D(tex, p.yz) * w.x + texture2D(tex, p.zx) * w.y + texture2D(tex, p.xy) * w.z;
  }
`;

const SURF_VERT = /* glsl */ `
  varying vec3 vObj;
  varying vec3 vNw;
  varying vec3 vWorld;
  varying vec2 vUv;
  void main() {
    vObj = position;
    vUv = uv;
    vNw = normalize(mat3(modelMatrix) * normal);
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`;

/* -------------------------------------------------------------------------- */
/* Materials                                                                   */
/* -------------------------------------------------------------------------- */

/** Glossy obsidian glass shell. */
const glassMat = new THREE.ShaderMaterial({
  transparent: true,
  uniforms: { ...shared, uCharge: { value: 0 }, uCrack: { value: 0 } },
  vertexShader: SURF_VERT,
  fragmentShader: /* glsl */ `
    ${GLSL_COMMON}
    uniform float uCharge, uCrack;
    varying vec3 vObj; varying vec3 vNw; varying vec3 vWorld;
    void main() {
      vec3 n = normalize(vNw);
      vec3 v = normalize(cameraPosition - vWorld);
      float facing = clamp(dot(n, v), 0.0, 1.0);
      float fres = pow(1.0 - facing, 3.0);
      vec3 r = reflect(-v, n);
      // fake studio environment: dark floor, grey sky, bright soft box + hard key
      vec3 env = mix(vec3(0.035, 0.033, 0.03), vec3(0.16, 0.165, 0.18), smoothstep(-0.12, 0.25, r.y));
      env += vec3(0.9) * smoothstep(0.78, 0.96, dot(r, normalize(vec3(0.5, 0.75, 0.45))));
      env += vec3(1.0, 0.92, 0.75) * pow(max(dot(r, normalize(vec3(-0.45, 0.6, 0.65))), 0.0), 260.0) * 14.0;
      // the golden ground swirl reflected on the lower half
      env += vec3(1.0, 0.62, 0.16) * smoothstep(0.0, -0.5, r.y) * uCharge * 1.6;
      vec3 base = vec3(0.010, 0.008, 0.006);
      vec3 col = base + env * (0.06 + 0.94 * fres) ;
      col += env * smoothstep(0.7, 1.0, dot(r, normalize(vec3(-0.45, 0.6, 0.65)))) * 0.6;
      // gold rim energy
      col += vec3(1.0, 0.62, 0.18) * fres * (0.12 + 1.1 * uCharge);
      // crackle veins light up before the burst
      float c = tri(uCrackle, vObj * 0.55 + 0.3, normalize(vObj)).r;
      float vein = smoothstep(1.0 - uCrack * 0.95, 1.05 - uCrack * 0.9, c) * step(0.001, uCrack);
      col += ramp(0.55) * vein * 3.5;
      float alpha = mix(0.74, 1.0, fres);
      alpha = max(alpha, vein);
      gl_FragColor = vec4(col, alpha);
    }
  `
});

/** Golden swirl trapped inside the orb (additive, seen through the glass). */
const coreMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
  uniforms: { ...shared, uPower: { value: 0.4 }, uSpin: { value: 0 } },
  vertexShader: SURF_VERT,
  fragmentShader: /* glsl */ `
    ${GLSL_COMMON}
    uniform float uPower, uSpin;
    varying vec3 vObj; varying vec3 vNw; varying vec3 vWorld;
    void main() {
      vec3 n = normalize(vNw);
      vec3 v = normalize(cameraPosition - vWorld);
      float facing = abs(dot(n, v));
      float ang = atan(vObj.z, vObj.x) / 6.28318;
      float y = vObj.y;
      vec2 uv = vec2(ang * 2.0 + y * 0.55 - uSpin, y * 0.3 + uTime * 0.07);
      float r1 = texture2D(uNoise, uv).a;
      float r2 = texture2D(uNoise, uv * vec2(1.0, 1.7) + vec2(0.37, 0.11) + vec2(uSpin * 0.5, 0.0)).a;
      float band = pow(r1, 5.0) * 2.2 + pow(r2, 7.0) * 1.6;
      float heat = band * (0.35 + 0.9 * facing) + pow(facing, 4.0) * 0.45 * uPower;
      heat = clamp(heat, 0.0, 1.2);
      gl_FragColor = vec4(ramp(min(heat * 0.75, 0.8)) * heat * uPower * 1.5, 1.0);
    }
  `
});

/** Energy dome: fresnel + crackle web, dissolves with a glowing edge. */
function createDomeMat({ gain = 2.2, webScale = 1.2 } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { ...shared, uAlpha: { value: 0 }, uDissolve: { value: -1 }, uWeb: { value: 1 }, uGain: { value: gain }, uWebScale: { value: webScale } },
    vertexShader: SURF_VERT,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform float uAlpha, uDissolve, uWeb, uGain, uWebScale;
      varying vec3 vObj; varying vec3 vNw; varying vec3 vWorld;
      void main() {
        vec3 n = normalize(vNw);
        vec3 v = normalize(cameraPosition - vWorld);
        float facing = abs(dot(n, v));
        float fres = pow(1.0 - facing, 2.2);
        vec3 on = normalize(vObj);
        float c = tri(uCrackle, vObj * uWebScale + vec3(0.0, -uTime * 0.22, 0.0), on).r;
        float e = tri(uNoise, vObj * 0.45 + vec3(0.0, uTime * 0.05, 0.0), on).r;
        e = e * 0.75 + c * 0.25;
        float keep = e - uDissolve;
        if (keep < 0.0) discard;
        float edge = 1.0 - smoothstep(0.0, 0.07, keep);
        float lowFade = smoothstep(-0.05, 0.25, vWorld.y);   // softens where the floor cuts it
        float heat = fres * 0.95 + pow(c, 1.6) * 0.75 * uWeb + edge * 0.9 * step(-0.5, uDissolve) + 0.05;
        heat = clamp(heat, 0.0, 1.0);
        gl_FragColor = vec4(ramp(heat * 0.8) * heat * uGain * uAlpha * lowFade, 1.0);
      }
    `
  });
}

/** Bright flash sphere (centre brightest). */
const flashMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: { ...shared, uAlpha: { value: 0 } },
  vertexShader: SURF_VERT,
  fragmentShader: /* glsl */ `
    ${GLSL_COMMON}
    uniform float uAlpha;
    varying vec3 vNw; varying vec3 vWorld;
    void main() {
      float facing = abs(dot(normalize(vNw), normalize(cameraPosition - vWorld)));
      float h = pow(facing, 1.6);
      gl_FragColor = vec4(ramp(0.5 + 0.4 * h) * h * uAlpha * 2.2, 1.0);
    }
  `
});

/** Spiralling charge ribbons. */
const ribbonMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
  uniforms: { ...shared, uAlpha: { value: 0 } },
  vertexShader: /* glsl */ `
    attribute float aSeed;
    varying vec2 vUv; varying float vSeed;
    void main() { vUv = uv; vSeed = aSeed; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    ${GLSL_COMMON}
    uniform float uAlpha;
    varying vec2 vUv; varying float vSeed;
    void main() {
      float head = pow(vUv.x, 1.8);                       // u = 1 is the head
      float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
      float core = pow(across, 6.0);
      float soft = pow(across, 1.5) * 0.35;
      float n = texture2D(uNoise, vec2(vUv.x * 2.5 - uTime * 1.3 + vSeed, vUv.y * 0.4 + vSeed)).g;
      float i = (core + soft) * head * (0.55 + 0.9 * n) * smoothstep(1.0, 0.94, vUv.x);
      gl_FragColor = vec4(ramp(0.4 + 0.4 * core * head) * i * uAlpha * 2.0, 1.0);
    }
  `
});

/** Generic additive decal / billboard with a texture. */
function createAddMat(map, { tint = [1, 1, 1], gain = 1, side = THREE.DoubleSide, depthTest = true } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest,
    side,
    blending: THREE.AdditiveBlending,
    uniforms: { uMap: { value: map }, uTint: { value: new THREE.Vector3(...tint) }, uAlpha: { value: 0 }, uGain: { value: gain } },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform vec3 uTint; uniform float uAlpha, uGain;
      varying vec2 vUv;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        gl_FragColor = vec4(t.rgb * uTint * t.a * uAlpha * uGain, 1.0);
      }
    `
  });
}

/** Soft radial ground glow. */
const groundGlowMat = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: { ...shared, uAlpha: { value: 0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    ${GLSL_COMMON}
    uniform float uAlpha;
    varying vec2 vUv;
    void main() {
      vec2 d = vUv - 0.5;
      float r = length(d) * 2.0;
      float n = texture2D(uNoise, vUv * 1.5 + uTime * 0.02).r;
      float g = exp(-r * r * 5.0) * (0.75 + 0.5 * n) + exp(-r * r * 40.0) * 0.8;
      gl_FragColor = vec4(ramp(0.3 + 0.35 * g) * g * uAlpha * 0.55, 1.0);
    }
  `
});

/** Splash crown petal: opaque cut-out, burns from the tips with a hot edge. */
function createPetalMat(seed) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...shared, uPetal: { value: TEX.petal }, uKeep: { value: 1.2 }, uHot: { value: 2.4 }, uSeed: { value: seed } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
    `,
    fragmentShader: /* glsl */ `
      ${GLSL_COMMON}
      uniform sampler2D uPetal;
      uniform float uKeep, uHot, uSeed;
      varying vec2 vUv;
      void main() {
        vec4 tx = texture2D(uPetal, vUv);
        if (tx.a < 0.5) discard;
        float n = texture2D(uNoise, vUv * vec2(0.6, 1.2) + vec2(uSeed, -uTime * 0.6)).r;
        float n2 = texture2D(uNoise, vUv * vec2(1.4, 2.2) + vec2(uSeed * 0.31, uSeed)).g;
        float er = tx.g * 0.75 + (n - 0.5) * 0.3 + (n2 - 0.5) * 0.55;
        float keep = uKeep - er;
        if (keep < 0.0) discard;
        float edge = 1.0 - smoothstep(0.0, 0.09, keep);
        float flow = texture2D(uNoise, vUv * vec2(0.8, 0.5) + vec2(uSeed * 1.7, -uTime * 1.4)).a;
        float heat = clamp(tx.r * 0.7 + pow(flow, 3.0) * 0.35 + edge * 0.55 + 0.08, 0.0, 1.0);
        gl_FragColor = vec4(ramp(0.22 + heat * 0.6) * uHot * (0.35 + heat * 0.65), 1.0);
      }
    `
  });
}

/* -------------------------------------------------------------------------- */
/* Instanced sprites (spikes and sparks)                                       */
/* -------------------------------------------------------------------------- */

const SPRITE_VERT = /* glsl */ `
  attribute vec3 aDir;
  attribute float aLife;
  varying vec2 vUv;
  varying float vLife;
  void main() {
    vUv = uv;
    vLife = aLife;
    vec4 mv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    vec2 sc = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
    vec2 d = (viewMatrix * vec4(aDir, 0.0)).xy;
    float l = length(d);
    d = l > 1e-4 ? d / l : vec2(0.0, 1.0);
    vec2 side = vec2(d.y, -d.x);
    mv.xy += position.x * sc.x * side + position.y * sc.y * d;
    gl_Position = projectionMatrix * mv;
  }
`;

function createSpriteMat(map, { gain = 3, fadeIn = 0.04, fadeOut = 0.55 } = {}) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: { uMap: { value: map }, uGain: { value: gain }, uIn: { value: fadeIn }, uOut: { value: fadeOut } },
    vertexShader: SPRITE_VERT,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform float uGain, uIn, uOut;
      varying vec2 vUv; varying float vLife;
      void main() {
        vec4 t = texture2D(uMap, vUv);
        float f = smoothstep(0.0, uIn, vLife) * (1.0 - smoothstep(uOut, 1.0, vLife));
        vec3 cool = mix(vec3(1.0), vec3(1.0, 0.55, 0.18), smoothstep(0.3, 1.0, vLife));
        gl_FragColor = vec4(t.rgb * cool * t.a * f * uGain, 1.0);
      }
    `
  });
}

class Pool {
  constructor(capacity, material, { gravity = 0, drag = 1, bounce = 0.35 } = {}) {
    this.cap = capacity;
    this.gravity = gravity;
    this.drag = drag;
    this.bounce = bounce;
    const geo = new THREE.PlaneGeometry(1, 1);
    this.aDir = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aLife = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aDir', this.aDir);
    geo.setAttribute('aLife', this.aLife);
    this.mesh = new THREE.InstancedMesh(geo, material, capacity);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.p = [];
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._s = new THREE.Vector3();
  }

  clear() {
    this.p.length = 0;
    this.mesh.count = 0;
  }

  /** o: { pos, vel, w, l, life, stretch, shrink } */
  spawn(o) {
    if (this.p.length >= this.cap) return;
    this.p.push({
      pos: o.pos.clone(),
      vel: o.vel.clone(),
      dir: o.vel.clone().normalize(),
      w: o.w,
      l: o.l,
      stretch: o.stretch ?? 0,
      shrink: o.shrink ?? 0,
      life: 0,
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
    let n = 0;
    for (const p of this.p) {
      p.vel.multiplyScalar(Math.exp(-this.drag * dt));
      p.vel.y -= this.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      if (this.gravity > 0 && p.pos.y < 0.03) {
        p.pos.y = 0.03;
        p.vel.y = Math.abs(p.vel.y) * this.bounce;
        p.vel.x *= 0.6;
        p.vel.z *= 0.6;
      }
      const speed = p.vel.length();
      if (speed > 0.05) p.dir.copy(p.vel).divideScalar(speed);
      const k = p.life / p.max;
      const sh = 1 - p.shrink * k;
      this._s.set(p.w * sh, (p.l + p.stretch * speed) * sh, 1);
      this._m.compose(p.pos, this._q, this._s);
      this.mesh.setMatrixAt(n, this._m);
      this.aDir.setXYZ(n, p.dir.x, p.dir.y, p.dir.z);
      this.aLife.setX(n, k);
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.aDir.needsUpdate = true;
    this.aLife.needsUpdate = true;
  }
}

/* -------------------------------------------------------------------------- */
/* Geometry builders                                                           */
/* -------------------------------------------------------------------------- */

/** Arc band of radius 1 in the XZ plane, width along Y; uv.x runs tail -> head. */
function buildRibbonGeo(span, width, seed) {
  const seg = 72;
  const pos = [];
  const uv = [];
  const seeds = [];
  const idx = [];
  for (let i = 0; i <= seg; i++) {
    const u = i / seg;
    const a = u * span;
    const taper = width * (0.25 + 0.75 * Math.pow(u, 0.7));
    for (let j = 0; j <= 1; j++) {
      pos.push(Math.cos(a), (j - 0.5) * taper, Math.sin(a));
      uv.push(u, j);
      seeds.push(seed);
    }
  }
  for (let i = 0; i < seg; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seeds, 1));
  g.setIndex(idx);
  return g;
}

/** Curved crown petal: local +Y up, +Z outward, X tangent. Unit height. */
function buildPetalGeo() {
  const su = 10;
  const sv = 18;
  const pos = [];
  const uv = [];
  const idx = [];
  for (let j = 0; j <= sv; j++) {
    const s = j / sv;
    for (let i = 0; i <= su; i++) {
      const u = (i / su) * 2 - 1;
      const x = u * 0.5;
      const y = s;
      const z = s * s * 0.6 - u * u * 0.16 * (0.4 + s); // flares outward, sides cup inward
      pos.push(x, y, z);
      uv.push(i / su, s);
    }
  }
  for (let j = 0; j < sv; j++) {
    for (let i = 0; i < su; i++) {
      const a = j * (su + 1) + i;
      const b = a + su + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* -------------------------------------------------------------------------- */
/* World                                                                       */
/* -------------------------------------------------------------------------- */

TEX.grid.repeat.set(40, 40);
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(80, 80),
  new THREE.MeshStandardMaterial({ map: TEX.grid, roughness: 0.78, metalness: 0.0, color: '#d2d4da' })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
scene.add(new THREE.HemisphereLight('#c4cadb', '#4a4744', 2.1));
const key = new THREE.DirectionalLight('#dfe4ff', 0.7);
key.position.set(-5, 10, 7);
scene.add(key);

/* -------------------------------------------------------------------------- */
/* Effect objects                                                              */
/* -------------------------------------------------------------------------- */

const fx = new THREE.Group(); // sits at the orb centre
scene.add(fx);

const sphereGeo = new THREE.SphereGeometry(1, 96, 64);
const orb = new THREE.Group();
fx.add(orb);
const core = new THREE.Mesh(sphereGeo, coreMat);
core.scale.setScalar(0.8);
core.renderOrder = 1;
orb.add(core);
const glass = new THREE.Mesh(sphereGeo, glassMat);
glass.renderOrder = 2;
orb.add(glass);

const flash = new THREE.Mesh(sphereGeo, flashMat);
flash.renderOrder = 5;
fx.add(flash);

const domeOuter = new THREE.Mesh(sphereGeo, createDomeMat({ gain: 1.15, webScale: 0.9 }));
const domeInner = new THREE.Mesh(sphereGeo, createDomeMat({ gain: 0.8, webScale: 1.6 }));
domeOuter.renderOrder = 4;
domeInner.renderOrder = 3;
fx.add(domeOuter, domeInner);

const RIBBONS = [];
{
  const r = mulberry(7);
  for (let i = 0; i < 8; i++) {
    const pivot = new THREE.Group();
    pivot.rotation.set((r() - 0.5) * 1.6, r() * Math.PI * 2, (r() - 0.5) * 1.6);
    const spin = new THREE.Group();
    pivot.add(spin);
    const m = new THREE.Mesh(buildRibbonGeo(Math.PI * (0.9 + r() * 0.8), 0.14 + r() * 0.12, r() * 10), ribbonMat);
    m.renderOrder = 6;
    spin.add(m);
    fx.add(pivot);
    RIBBONS.push({ pivot, spin, mesh: m, speed: (r() < 0.5 ? -1 : 1) * (0.8 + r() * 0.6), rad: 0.85 + r() * 0.5, phase: r() * 6.28 });
  }
}

// star flare + anamorphic streak (always on top)
const quad = new THREE.PlaneGeometry(1, 1);
const star = new THREE.Mesh(quad, createAddMat(TEX.flare, { tint: [1.0, 0.88, 0.6], gain: 2.4, depthTest: false }));
const streak = new THREE.Mesh(quad, createAddMat(TEX.flare, { tint: [1.0, 0.7, 0.3], gain: 1.6, depthTest: false }));
star.renderOrder = streak.renderOrder = 20;
scene.add(star, streak);

// ground decals
const decal = (mat) => {
  const m = new THREE.Mesh(quad, mat);
  m.rotation.x = -Math.PI / 2;
  scene.add(m);
  return m;
};
const swirlDecal = decal(createAddMat(TEX.swirl, { tint: [1.0, 0.72, 0.3], gain: 1.6 }));
const glowDecal = decal(groundGlowMat);
const shockFloor = decal(createAddMat(TEX.ring, { tint: [1.0, 0.8, 0.45], gain: 1.8 }));
const shockFloor2 = decal(createAddMat(TEX.ring, { tint: [1.0, 0.6, 0.2], gain: 1.2 }));
swirlDecal.position.y = 0.02;
glowDecal.position.y = 0.025;
shockFloor.position.y = 0.03;
shockFloor2.position.y = 0.035;
const airRings = [0, 1].map((i) => {
  const m = new THREE.Mesh(quad, createAddMat(TEX.ring, { tint: [1.0, 0.82, 0.5], gain: 1.5 }));
  m.rotation.x = -Math.PI / 2 + (i ? 0.22 : -0.16);
  m.rotation.z = i * 1.3;
  m.renderOrder = 8;
  scene.add(m);
  return m;
});

// splash crown
const petalGeo = buildPetalGeo();
const PETALS = [];
{
  const r = mulberry(21);
  const rings = [
    { n: 18, r0: 2.0, h: 1.35, w: 0.85, delay: 0.03, out: 0.7 },
    { n: 14, r0: 2.5, h: 0.85, w: 0.95, delay: 0.1, out: 1.1 }
  ];
  for (const ring of rings) {
    for (let i = 0; i < ring.n; i++) {
      const theta = ((i + (r() - 0.5) * 0.5) / ring.n) * Math.PI * 2 + (ring.delay ? 0.2 : 0);
      const mesh = new THREE.Mesh(petalGeo, createPetalMat(r() * 10));
      mesh.rotation.y = Math.PI / 2 - theta;
      mesh.rotation.x = (r() - 0.5) * 0.15;
      mesh.visible = false;
      scene.add(mesh);
      PETALS.push({
        mesh,
        theta,
        r0: ring.r0 * (0.9 + r() * 0.2),
        h: ring.h * (0.75 + r() * 0.5),
        w: ring.w * (0.85 + r() * 0.3),
        delay: ring.delay + r() * 0.05,
        out: ring.out,
        burn: 0.75 + r() * 0.5
      });
    }
  }
}

const sparks = new Pool(700, createSpriteMat(TEX.spark, { gain: 1.9, fadeOut: 0.6 }), { gravity: 11, drag: 0.9, bounce: 0.35 });
const motes = new Pool(300, createSpriteMat(TEX.spark, { gain: 1.5, fadeIn: 0.25, fadeOut: 0.8 }), { gravity: 0, drag: 0 });
const spikes = new Pool(160, createSpriteMat(TEX.slash, { gain: 2.2, fadeIn: 0.02, fadeOut: 0.3 }), { gravity: 0, drag: 3.5 });
scene.add(sparks.mesh, motes.mesh, spikes.mesh);
spikes.mesh.renderOrder = 9;

const light = new THREE.PointLight('#ffb347', 0, 30, 1.5);
scene.add(light);

/* -------------------------------------------------------------------------- */
/* Post: swirl / shockwave refraction + bloom                                  */
/* -------------------------------------------------------------------------- */

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const warp = new ShaderPass({
  uniforms: {
    tDiffuse: { value: null },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uAspect: { value: 1 },
    uRing: { value: 0 },
    uRingW: { value: 0.04 },
    uRingStr: { value: 0 },
    uSwirl: { value: 0 },
    uSwirlR: { value: 0.1 }
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uCenter;
    uniform float uAspect, uRing, uRingW, uRingStr, uSwirl, uSwirlR;
    varying vec2 vUv;
    void main() {
      vec2 d = vUv - uCenter;
      d.x *= uAspect;
      float r = length(d);
      vec2 dir = r > 1e-5 ? d / r : vec2(0.0);
      float g = exp(-pow((r - uRing) / uRingW, 2.0));
      vec2 off = -dir * g * uRingStr;
      float sw = uSwirl * smoothstep(uSwirlR * 2.6, uSwirlR * 1.0, r) * smoothstep(uSwirlR * 0.7, uSwirlR * 1.05, r);
      float ca = cos(sw), sa = sin(sw);
      off += vec2(ca * d.x - sa * d.y, sa * d.x + ca * d.y) - d;
      off.x /= uAspect;
      vec2 ab = dir / vec2(uAspect, 1.0) * g * uRingStr * 0.35;
      vec2 uv = vUv + off;
      gl_FragColor = vec4(texture2D(tDiffuse, uv + ab).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - ab).b, 1.0);
    }
  `
});
composer.addPass(warp);
const bloom = new UnrealBloomPass(new THREE.Vector2(window.innerWidth, window.innerHeight), 0.55, 0.4, 1.0);
composer.addPass(bloom);
composer.addPass(new OutputPass());

/* -------------------------------------------------------------------------- */
/* Timeline                                                                    */
/* -------------------------------------------------------------------------- */

const ui = { size: 1, speed: 1, loop: true };
let t = 0;
let rng = mulberry(1);
let boomed = false;
let spin = 0;
let shake = 0;
const acc = {};
const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const C = new THREE.Vector3();

const sstep = (a, b, x) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
const clamp01 = (x) => Math.min(1, Math.max(0, x));
const easeOut = (x) => 1 - Math.pow(1 - clamp01(x), 3);
const easeOutExpo = (x) => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp01(x)));
const elastic = (x) => {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  return Math.pow(2, -9 * x) * Math.sin((x * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
};

function reset() {
  t = 0;
  rng = mulberry(1);
  boomed = false;
  spin = 0;
  shake = 0;
  for (const k in acc) delete acc[k];
  sparks.clear();
  motes.clear();
  spikes.clear();
}

function emit(key, rate, dt, fn) {
  acc[key] = (acc[key] ?? 0) + rate * dt;
  while (acc[key] >= 1) {
    acc[key] -= 1;
    fn();
  }
}

function randDir(minY = -1) {
  for (;;) {
    _v.set(rng() * 2 - 1, rng() * 2 - 1, rng() * 2 - 1);
    const l = _v.length();
    if (l > 0.05 && l <= 1 && _v.y / l >= minY) return _v.divideScalar(l);
  }
}

function boom(R) {
  // radial spikes
  for (let i = 0; i < 90; i++) {
    const d = randDir(-0.15).clone();
    const sp = (16 + rng() * 22) * R;
    spikes.spawn({
      pos: _p.copy(C).addScaledVector(d, R * (0.6 + rng() * 0.6)),
      vel: d.multiplyScalar(sp),
      w: R * (0.1 + rng() * 0.14),
      l: R * (0.6 + rng() * 1.2),
      stretch: 0.05,
      life: 0.22 + rng() * 0.28
    });
  }
  // sparks
  for (let i = 0; i < 220; i++) {
    const d = randDir(-0.05).clone();
    d.y = d.y * 0.8 + 0.25;
    const sp = (5 + rng() * 15) * Math.sqrt(R);
    sparks.spawn({
      pos: _p.copy(C).addScaledVector(d, R * 0.8),
      vel: d.multiplyScalar(sp),
      w: 0.07 + rng() * 0.06,
      l: 0.18 + rng() * 0.25,
      stretch: 0.045,
      shrink: 0.4,
      life: 0.9 + rng() * 1.6
    });
  }
  shake = 1;
}

function step(dt) {
  t += dt;
  shared.uTime.value = t;
  const R = BASE_R * ui.size;
  C.set(0, R * 1.35, 0);
  fx.position.copy(C);

  const charge = sstep(0.3, 1.75, t);
  const crack = sstep(1.2, T_BOOM, t);
  const k = t - T_BOOM; // time since burst (negative before)

  /* ---- orb ---------------------------------------------------------------- */
  spin += dt * (0.25 + 2.2 * charge);
  const compress = 1 - 0.22 * sstep(1.6, T_BOOM, t);
  const jitter = 1 + Math.sin(t * 57) * 0.018 * charge + Math.sin(t * 91) * 0.01 * crack;
  orb.visible = k < 0;
  orb.scale.setScalar(R * elastic(t / 0.45) * compress * jitter);
  orb.rotation.y = t * 0.3;
  glassMat.uniforms.uCharge.value = charge;
  glassMat.uniforms.uCrack.value = crack;
  coreMat.uniforms.uPower.value = 0.35 + 1.4 * charge + 1.5 * crack;
  coreMat.uniforms.uSpin.value = spin;

  /* ---- charge ribbons ----------------------------------------------------- */
  const ribA = sstep(0.2, 0.7, t) * (1 - sstep(1.7, T_BOOM, t));
  ribbonMat.uniforms.uAlpha.value = ribA;
  for (const rb of RIBBONS) {
    rb.pivot.visible = ribA > 0.001;
    rb.spin.rotation.y = rb.phase + spin * rb.speed * 2.2;
    const rad = R * (rb.rad * 2.2 - (rb.rad * 2.2 - 1.12) * sstep(0.2, T_BOOM, t));
    rb.mesh.scale.set(rad, R, rad);
  }

  /* ---- ground swirl + converging motes ----------------------------------- */
  const swA = sstep(0.15, 1.0, t) * (1 - sstep(T_BOOM, T_BOOM + 0.35, t));
  swirlDecal.material.uniforms.uAlpha.value = swA * (0.55 + 0.6 * charge);
  swirlDecal.scale.setScalar(R * (4.2 - 1.0 * charge));
  swirlDecal.rotation.z = -spin * 1.4;
  swirlDecal.position.x = C.x;
  swirlDecal.position.z = C.z;

  if (t > 0.3 && k < -0.05) {
    emit('motes', 40 + 110 * charge, dt, () => {
      const d = randDir(-0.2).clone();
      const dist = R * (2.2 + rng() * 2.2);
      const life = 0.35 + rng() * 0.3;
      motes.spawn({
        pos: _p.copy(C).addScaledVector(d, dist),
        vel: d.clone().multiplyScalar(-dist / life),
        w: 0.06 + rng() * 0.05,
        l: 0.3 + rng() * 0.3,
        stretch: 0.02,
        life
      });
    });
  }

  /* ---- burst --------------------------------------------------------------- */
  if (k >= 0 && !boomed) {
    boomed = true;
    boom(R);
  }

  flash.visible = k >= 0 && k < 0.4;
  if (flash.visible) {
    flash.scale.setScalar(R * (0.8 + 1.3 * easeOutExpo(k / 0.2)));
    flashMat.uniforms.uAlpha.value = 1 - sstep(0.02, 0.28, k);
  }

  const domeOn = k >= 0 && k < 3.2;
  domeOuter.visible = domeInner.visible = domeOn;
  if (domeOn) {
    const grow = easeOutExpo(k / 0.5);
    domeOuter.scale.setScalar(R * (1.0 + 1.85 * grow + 0.12 * k));
    domeInner.scale.setScalar(R * (0.9 + 1.35 * grow + 0.08 * k));
    domeOuter.rotation.y = k * 0.15;
    domeInner.rotation.y = -k * 0.25;
    const a = 1.1 - 0.25 * sstep(0.05, 0.4, k);
    domeOuter.material.uniforms.uAlpha.value = a * (1 - sstep(2.2, 3.1, k));
    domeOuter.material.uniforms.uDissolve.value = -0.2 + 1.2 * sstep(0.45, 2.6, k);
    domeInner.material.uniforms.uAlpha.value = a * 1.1 * (1 - sstep(1.4, 2.2, k));
    domeInner.material.uniforms.uDissolve.value = -0.1 + 1.15 * sstep(0.25, 1.9, k);
  }

  // star flare
  star.visible = streak.visible = k >= -0.06 && k < 0.6;
  if (star.visible) {
    const kk = k + 0.06;
    const pop = sstep(0, 0.06, kk) * (1 - sstep(0.12, 0.66, kk));
    star.position.copy(C);
    streak.position.copy(C);
    star.quaternion.copy(camera.quaternion);
    streak.quaternion.copy(camera.quaternion);
    star.rotateZ(kk * 0.6);
    star.scale.setScalar(R * (6.5 + 4 * kk));
    streak.scale.set(R * (16 + 14 * kk), R * 1.0, 1);
    star.material.uniforms.uAlpha.value = pop;
    streak.material.uniforms.uAlpha.value = pop * 0.8;
  }

  // splash crown
  for (const pt of PETALS) {
    const kk = k - pt.delay;
    pt.mesh.visible = kk >= 0 && kk < 2.4;
    if (!pt.mesh.visible) continue;
    const rise = easeOut(kk / 0.22);
    const rad = R * (pt.r0 + pt.out * easeOut(kk / 0.7) + 0.15 * kk);
    pt.mesh.position.set(C.x + Math.cos(pt.theta) * rad, 0, C.z + Math.sin(pt.theta) * rad);
    const h = R * pt.h * (0.15 + 0.85 * rise) * (1 + 0.15 * sstep(0.2, 1.2, kk));
    pt.mesh.scale.set(R * pt.w * (0.6 + 0.4 * rise), h, h);
    pt.mesh.material.uniforms.uKeep.value = 1.25 - 1.35 * sstep(0.18 * pt.burn, 1.25 * pt.burn, kk);
    pt.mesh.material.uniforms.uHot.value = 1.5 + 1.3 * (1 - sstep(0, 0.35, kk));
  }

  // rings
  const ringOn = k >= 0 && k < 1.6;
  shockFloor.visible = shockFloor2.visible = ringOn;
  airRings.forEach((m) => (m.visible = ringOn));
  if (ringOn) {
    shockFloor.position.x = shockFloor2.position.x = C.x;
    shockFloor.position.z = shockFloor2.position.z = C.z;
    shockFloor.scale.setScalar(R * (2 + 12 * easeOut(k / 0.75)));
    shockFloor.material.uniforms.uAlpha.value = 1 - sstep(0.15, 0.75, k);
    shockFloor2.scale.setScalar(R * (2 + 7.5 * easeOut(k / 1.4)));
    shockFloor2.material.uniforms.uAlpha.value = sstep(0, 0.1, k) * (1 - sstep(0.4, 1.4, k));
    airRings.forEach((m, i) => {
      const kk = k - i * 0.05;
      m.position.copy(C);
      m.position.y -= R * 0.1;
      m.scale.setScalar(R * (1.5 + (9 - i * 2.5) * easeOut(kk / 0.6)));
      m.material.uniforms.uAlpha.value = sstep(0, 0.04, kk) * (1 - sstep(0.1, 0.6, kk));
    });
  }

  // ground glow + light
  const glowA = sstep(0.2, 1.6, t) * 0.35 * (k < 0 ? 1 : 0) + (k >= 0 ? (1.3 - 1.3 * sstep(0.1, 2.8, k)) : 0);
  groundGlowMat.uniforms.uAlpha.value = glowA;
  glowDecal.scale.setScalar(R * 8);
  glowDecal.position.x = C.x;
  glowDecal.position.z = C.z;
  light.position.copy(C);
  light.intensity = (k < 0 ? 2 + 8 * charge + 6 * crack : 0) + (k >= 0 ? 35 * Math.exp(-k * 3.2) + 8 * (1 - sstep(0.5, 2.8, k)) : 0);
  light.distance = 18 * R;

  // continuous sparks while the dome burns
  if (k > 0.1 && k < 1.6) {
    emit('sparks', 90 * (1 - k / 1.6), dt, () => {
      const d = randDir(0.05).clone();
      const sp = (3 + rng() * 5) * Math.sqrt(R);
      sparks.spawn({
        pos: _p.copy(C).addScaledVector(d, domeOuter.scale.x * 0.95),
        vel: d.multiplyScalar(sp),
        w: 0.06 + rng() * 0.05,
        l: 0.15 + rng() * 0.2,
        stretch: 0.04,
        shrink: 0.5,
        life: 0.6 + rng() * 0.9
      });
    });
  }

  sparks.update(dt);
  motes.update(dt);
  spikes.update(dt);
  shake *= Math.exp(-dt * 6);

  // post params
  warp.uniforms.uSwirl.value = k < 0 ? 0.35 * charge + 0.4 * crack : 0;
  warp.uniforms.uRing.value = k >= 0 ? 0.03 + 1.15 * easeOut(k / 0.9) : 0;
  warp.uniforms.uRingW.value = 0.035 + 0.05 * clamp01(k);
  warp.uniforms.uRingStr.value = k >= 0 ? 0.045 * (1 - sstep(0.05, 0.9, k)) : 0;
  renderer.toneMappingExposure = 1 + (k >= 0 ? 0.25 * Math.exp(-k * 9) : 0.05 * crack);
}

/* -------------------------------------------------------------------------- */
/* Loop                                                                        */
/* -------------------------------------------------------------------------- */

const clock = new THREE.Clock();
const _shakeOff = new THREE.Vector3();
let wait = 0;

function updateWarp() {
  const p = C.clone().project(camera);
  warp.uniforms.uCenter.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5);
  const dist = camera.position.distanceTo(C);
  const R = BASE_R * ui.size;
  warp.uniforms.uSwirlR.value = (R * 1.05) / (dist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * 2);
  warp.uniforms.uAspect.value = camera.aspect;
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
      if (wait > 0.6) {
        wait = 0;
        reset();
      }
    }
  }
  controls.update();
  camera.position.sub(_shakeOff);
  _shakeOff.set(Math.random() - 0.5, Math.random() - 0.5, 0).multiplyScalar(shake * 0.3);
  camera.position.add(_shakeOff);
  updateWarp();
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
step(0);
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
