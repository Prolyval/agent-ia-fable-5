import * as THREE from 'three';
import { WebGPURenderer, MeshStandardNodeMaterial, MeshBasicNodeMaterial, RenderPipeline } from 'three/webgpu';
import {
  Fn,
  uniform,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  atan,
  clamp,
  exp,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  pow,
  smoothstep,
  step,
  dot,
  sin,
  pass,
  renderOutput,
  screenUV,
  positionWorld,
  positionLocal,
  normalWorld,
  uv,
  texture
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { snoise, fbm3, voronoi2, hash11 } from './kit/noise.js';
import { uTime, vfxMat, aaLine, fresnel, softCap } from './kit/tsl.js';

export const params = new URLSearchParams(location.search);

/* ---- renderer -------------------------------------------------------------- */

export const renderer = new WebGPURenderer({ antialias: true, forceWebGL: params.get('backend') === 'webgl' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;
document.body.appendChild(renderer.domElement);
await renderer.init();

export const scene = new THREE.Scene();
scene.background = new THREE.Color('#05070f');
scene.fog = new THREE.Fog('#05070f', 30, 75);

export const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.1, 300);
export const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.maxPolarAngle = Math.PI * 0.53;
controls.minDistance = 8;
controls.maxDistance = 70;
controls.autoRotateSpeed = 0.45;
export function frameCamera() {
  const p = Math.min(1, Math.max(0, (1.0 - camera.aspect) / 0.55));
  controls.target.set(0, 5.0 - 1.2 * p, 0);
  camera.position.set(0, 5.6 + 7.0 * p, 22 * (1 + 1.25 * p));
}
frameCamera();
if (params.has('cam')) camera.position.fromArray(params.get('cam').split(',').map(Number));
if (params.has('look')) controls.target.fromArray(params.get('look').split(',').map(Number));
controls.update();

/* ---- shared aura state (each aura writes these every frame) ------------------ */

export const G = {
  level: uniform(0), //       presence of the current aura 0..1
  rim: uniform(new THREE.Color('#7fb0ff')), //  rim / floor tint
  floorGlow: uniform(0.6),
  floorR: uniform(7),
  crack: uniform(0.0), //     glowing floor cracks amount
  crackCol: uniform(new THREE.Color('#9fd0ff'))
};

/* ---- lights ------------------------------------------------------------------- */

scene.add(new THREE.HemisphereLight('#3b4a78', '#05060a', 0.9));
const key = new THREE.DirectionalLight('#c9d6ff', 1.1);
key.position.set(3, 12, 10);
scene.add(key);
export const auraLight = new THREE.PointLight('#8fb4ff', 0, 26, 1.4);
auraLight.position.set(0, 3.0, 2.8);
scene.add(auraLight);
export const backLight = new THREE.PointLight('#8fb4ff', 0, 22, 1.4);
backLight.position.set(0, 6.5, -3.5);
scene.add(backLight);

/* ---- floor: cracked flagstones (procedural) --------------------------------------- */

const floorMat = new MeshStandardNodeMaterial({ roughness: 0.32, metalness: 0.0 });
{
  const p = positionWorld.xz;
  // flagstones: voronoi cells, seams where the cell id changes
  const sp = p.mul(0.32);
  const c0 = voronoi2(sp);
  const cx = voronoi2(sp.add(vec2(0.045, 0.0)));
  const cz = voronoi2(sp.add(vec2(0.0, 0.045)));
  const seam = clamp(step(0.0001, abs(c0.y.sub(cx.y))).add(step(0.0001, abs(c0.y.sub(cz.y)))), 0.0, 1.0);
  // hairline cracks
  const n1 = abs(snoise(vec3(p.mul(0.55), 1.7)));
  const n2 = abs(snoise(vec3(p.mul(1.4), 4.2)));
  const crack = max(aaLine(n1, 0.018), aaLine(n2, 0.012).mul(0.6));
  const grain = fbm3(vec3(p.mul(2.2), 0.5)).mul(0.5).add(0.5);
  const tone = c0.y.mul(0.35).add(0.75);
  const base = vec3(0.055, 0.06, 0.075).mul(tone).mul(grain.mul(0.5).add(0.75));
  floorMat.colorNode = base.mul(float(1.0).sub(seam.mul(0.8))).mul(float(1.0).sub(crack.mul(0.55)));
  floorMat.roughnessNode = mix(float(0.28), float(0.75), seam.max(crack)).add(grain.mul(0.12));

  const r = length(p);
  const pool = exp(r.mul(r).div(G.floorR.mul(G.floorR)).negate());
  const flick = snoise(vec3(p.mul(0.25), uTime.mul(0.7))).mul(0.35).add(0.8);
  const crackGlow = max(seam.mul(0.9), crack).mul(pool).mul(flick).mul(G.crack);
  floorMat.emissiveNode = G.rim.mul(pool.mul(G.floorGlow).mul(0.08)).add(G.crackCol.mul(crackGlow.mul(1.6))).mul(G.level);
}
const floorMesh = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), floorMat);
floorMesh.rotation.x = -Math.PI / 2;
scene.add(floorMesh);

/* ---- stone (golem + ruins) -------------------------------------------------------- */

/** Lit stone with hairline cracks, aura rim light and optional glow from below. */
export function stoneMaterial({ local = false, tint = '#8f939e', under = 0.0, crackGlow = 0.12 } = {}) {
  const m = new MeshStandardNodeMaterial({ roughness: 0.86, metalness: 0.0 });
  const p = (local ? positionLocal : positionWorld).mul(1.0);
  const n = fbm3(p.mul(1.4)).mul(0.5).add(0.5);
  const c1 = aaLine(snoise(p.mul(0.85).add(3.1)), 0.03);
  const c2 = aaLine(snoise(p.mul(2.2).add(7.7)), 0.02).mul(0.6);
  const cr = max(c1, c2);
  const t = new THREE.Color(tint);
  m.colorNode = vec3(t.r, t.g, t.b).mul(n.mul(0.4).add(0.72)).mul(float(1.0).sub(cr.mul(0.7)));
  const rim = fresnel(positionWorld, normalWorld, 2.6);
  const below = smoothstep(0.1, -0.9, normalWorld.y).mul(under);
  m.emissiveNode = G.rim.mul(rim.mul(0.45).add(cr.mul(crackGlow)).add(below)).mul(G.level);
  return m;
}

/* ---- golem ------------------------------------------------------------------------- */

export const golem = new THREE.Group();
scene.add(golem);
const stone = stoneMaterial({ tint: '#6f737e' });
const block = (w, h, d, x, y, z, rx = 0, rz = 0) => {
  const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.09), stone);
  m.position.set(x, y, z);
  m.rotation.set(rx, 0, rz);
  golem.add(m);
  return m;
};
for (const s of [-1, 1]) {
  block(1.3, 0.6, 1.7, s * 1.12, 0.3, 0.18); //        foot
  block(1.15, 1.35, 1.1, s * 1.0, 1.32, 0, 0, s * 0.04); // shin
  block(1.2, 1.25, 1.15, s * 0.86, 2.62, 0, 0, s * 0.06); // thigh
  block(1.3, 1.15, 1.3, s * 2.22, 4.95, 0); //          shoulder / upper arm
  block(1.2, 1.2, 1.25, s * 2.34, 3.78, 0.05, 0, s * 0.05); // forearm
  block(1.05, 0.95, 1.05, s * 2.38, 2.78, 0.12); //     fist
}
block(2.55, 0.6, 1.25, 0, 3.45, 0); //  belt
block(3.0, 1.85, 1.5, 0, 4.72, 0); //   chest
block(1.2, 1.15, 1.15, 0, 6.25, 0); //  head
const eyeMat = new MeshBasicNodeMaterial({ fog: false });
eyeMat.colorNode = vec3(2.6, 2.0, 1.4).mul(G.level.mul(0.6).add(0.7));
for (const s of [-1, 1]) {
  const e = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.11), eyeMat);
  e.position.set(s * 0.25, 6.33, 0.581);
  e.rotation.z = s * 0.28;
  golem.add(e);
}

/* ---- floor sigils ------------------------------------------------------------------------ */

/**
 * Additive decal on the floor. `pattern(p, r, a)` returns a vec3 colour (HDR) where
 * p is the local position in metres, r the radius and a the angle (radians).
 */
export function sigil(radius, pattern, { y = 0.03 } = {}) {
  const m = vfxMat();
  m.fragmentNode = Fn(() => {
    const p = uv().sub(0.5).mul(radius * 2.0);
    const r = length(p);
    const a = atan(p.y, p.x);
    const col = pattern(p, r, a);
    const edge = float(1.0).sub(smoothstep(radius * 0.94, radius, r));
    return vec4(softCap(col.mul(edge).mul(G.level), 1.6, 0.8), 1.0);
  })();
  const g = new THREE.PlaneGeometry(radius * 2, radius * 2);
  g.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(g, m);
  mesh.position.y = y;
  mesh.renderOrder = 2;
  return mesh;
}

/* ---- crystals ------------------------------------------------------------------------- */

/** Faceted glowing crystal: flat facets, bright core along the axis, fresnel rim. */
export function crystalMaterial({ deep = '#1b3aa8', light = '#9fd0ff', core = '#ffffff', glow = 1.0, opacity = 1 } = {}) {
  const m = new MeshBasicNodeMaterial({ fog: false, transparent: opacity < 1, opacity });
  const d = new THREE.Color(deep);
  const l = new THREE.Color(light);
  const c = new THREE.Color(core);
  m.colorNode = Fn(() => {
    const n = normalWorld;
    const facet = dot(n, vec3(0.45, 0.75, 0.5).normalize()).mul(0.5).add(0.5);
    const facet2 = dot(n, vec3(-0.7, 0.2, 0.6).normalize()).mul(0.5).add(0.5);
    const rim = fresnel(positionWorld, n, 3.2);
    const axial = float(1.0).sub(smoothstep(0.0, 0.6, length(positionLocal.xz)));
    const base = mix(vec3(d.r, d.g, d.b), vec3(l.r, l.g, l.b), pow(facet, 1.6).mul(0.8).add(facet2.mul(0.25)));
    const col = base.mul(0.72).add(vec3(c.r, c.g, c.b).mul(rim.mul(1.05).add(axial.mul(0.25)))).mul(glow);
    return softCap(col, 2.0, 0.8);
  })();
  return m;
}

/* ---- post: distortion + bloom + grade (repo: PostProcessing.js / distortionNode.js) ------ */

/**
 * Screen-space refraction, as in the repo's Event Horizon shot: proxies on
 * LAYER_DISTORTION (invisible to the main pass) write RG = offset direction
 * around 0.5, B = strength, A = coverage into a half-res buffer; the scene
 * colour is then sampled through those offsets before bloom.
 */
export const LAYER_DISTORTION = 2;
const distortionTarget = new THREE.RenderTarget(2, 2, {
  type: THREE.HalfFloatType,
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  depthBuffer: true
});
distortionTarget.texture.generateMipmaps = false;
export const uDistortion = uniform(0.05);
let distortionUsers = 0;
/** Tag an object (and its children) as a distortion proxy. */
export function asDistortion(obj) {
  obj.traverse((o) => o.layers.set(LAYER_DISTORTION));
  distortionUsers++;
  return obj;
}

export const pipeline = new RenderPipeline(renderer);
pipeline.outputColorTransform = false;
const scenePass = pass(scene, camera);
const sceneColor = scenePass.getTextureNode('output');
const distTex = texture(distortionTarget.texture);
const distorted = Fn(() => {
  const baseUv = uv();
  const d = distTex.sample(baseUv);
  const raw = d.rg.sub(0.5).mul(2.0).mul(d.b).mul(d.a).mul(uDistortion);
  const offset = vec2(raw.x, raw.y.negate());
  return sceneColor.sample(clamp(baseUv.add(offset), vec2(0.0), vec2(1.0)));
})();
export const bloomNode = bloom(distorted, 0.5, 0.42, 0.92);
const mapped = renderOutput(vec4(distorted.rgb.add(bloomNode.rgb), 1.0));
export const grade = { vignette: uniform(0.55), contrast: uniform(1.06), saturation: uniform(1.08), flash: uniform(0) };
pipeline.outputNode = Fn(() => {
  const c = mapped.rgb.toVar();
  c.assign(c.sub(0.5).mul(grade.contrast).add(0.5));
  const l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c.assign(mix(vec3(l), c, grade.saturation));
  const q = screenUV.sub(0.5);
  const r2 = dot(q, q);
  c.mulAssign(float(1.0).sub(grade.vignette.mul(smoothstep(0.12, 0.7, r2.mul(1.9)))));
  c.assign(mix(c, vec3(1.0), grade.flash.mul(0.6)));
  return vec4(max(c, vec3(0.0)), 1.0);
})();

/* the golem occludes distortion behind it: depth-only proxies writing zero coverage */
{
  const occ = new MeshBasicNodeMaterial({ fog: false });
  occ.fragmentNode = vec4(0.5, 0.5, 0.0, 0.0);
  occ.blending = THREE.NoBlending;
  const meshes = [];
  golem.traverse((o) => o.isMesh && meshes.push(o));
  for (const o of meshes) {
    const m = new THREE.Mesh(o.geometry, occ);
    m.layers.set(LAYER_DISTORTION);
    m.renderOrder = -10;
    o.add(m);
  }
}

const _clear = new THREE.Color();
const _dclear = new THREE.Color(0, 0, 0);
function sizeDistortion() {
  const w = Math.max(2, Math.floor((window.innerWidth * renderer.getPixelRatio()) / 2));
  const h = Math.max(2, Math.floor((window.innerHeight * renderer.getPixelRatio()) / 2));
  distortionTarget.setSize(w, h);
}
sizeDistortion();
/** Distortion pre-pass, then the post pipeline. */
export function renderFrame() {
  const bg = scene.background;
  const fog = scene.fog;
  const mask = camera.layers.mask;
  renderer.getClearColor(_clear);
  const alpha = renderer.getClearAlpha();
  scene.background = null;
  scene.fog = null;
  camera.layers.set(LAYER_DISTORTION);
  renderer.setRenderTarget(distortionTarget);
  renderer.setClearColor(_dclear, 0);
  renderer.clear();
  if (distortionUsers) renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  renderer.setClearColor(_clear, alpha);
  camera.layers.mask = mask;
  scene.background = bg;
  scene.fog = fog;
  pipeline.render();
}

export function resize() {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  sizeDistortion();
}

export { uTime };
