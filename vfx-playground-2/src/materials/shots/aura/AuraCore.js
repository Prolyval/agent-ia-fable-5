import * as THREE from 'three';
import { MeshStandardNodeMaterial, MeshBasicNodeMaterial } from 'three/webgpu';
import { Fn, uniform, float, vec3, vec4, length, max, mix, pow, smoothstep, dot, atan, positionWorld, positionLocal, normalWorld, uv } from 'three/tsl';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { snoise, fbm3 } from '../../../shaders/tsl/noise.js';
import { vfxMat, aaLine, fresnel, softCap } from './tsl.js';
import { LAYER } from '../../../core/Layers.js';

/* --------------------------------------------------------------------------
 * Shared core of the aura spells (port of aura-tiers/js/core.js without the
 * renderer, scene or post: the Playground owns those).
 *
 * Every per-cast value is read per draw from `object.userData.aura`
 * (`{ time, level, rim }`), which AuraShot assigns to every mesh of a cast.
 * Two casts of the same aura can therefore run side by side with their own
 * clock and presence.
 * -------------------------------------------------------------------------- */

const _rim = new THREE.Color('#7fb0ff');
export const G = {
  /** Presence of the aura, 0..1 (ramps in on cast, out on fade). */
  level: uniform(0).onObjectUpdate(({ object }) => object?.userData?.aura?.level ?? 0),
  /** Rim tint of the golem. */
  rim: uniform(new THREE.Color('#7fb0ff')).onObjectUpdate(({ object }) => object?.userData?.aura?.rim ?? _rim)
};

/**
 * Camera used by camera-facing bolts (T7). Live binding: AuraShot sets it
 * once from the ability context.
 */
export let camera = null;
export function setAuraCamera(c) {
  camera = c;
}

/** Tag an object (and its children) as a screen-space distortion proxy. */
export function asDistortion(obj) {
  obj.traverse((o) => o.layers.set(LAYER.DISTORTION));
  obj.userData.distortion = true;
  return obj;
}

/** Inverse of the default cast scale (see settings `scale`). */
const STONE_FREQ = 1 / 0.34;

/** Lit stone with hairline cracks, aura rim light and optional glow from below. */
export function stoneMaterial({ local = false, tint = '#8f939e', under = 0.0, crackGlow = 0.12, freq = STONE_FREQ } = {}) {
  const m = new MeshStandardNodeMaterial({ roughness: 0.86, metalness: 0.0 });
  // the auras are authored at golem scale and shrunk ≈ 0.34× in the arena:
  // scale the world-space noise back up so cracks keep their size on the stone
  const p = local ? positionLocal : positionWorld.mul(freq);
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

/* ---- golem ------------------------------------------------------------------------- */

let _stone = null;
let _eye = null;
let _occ = null;

/**
 * The summoned stone golem the auras wrap around (≈ 6.8 m tall before the
 * cast scale). Returns `{ group, occluders }`: `group` is lit stone on
 * LAYER.WORLD, `occluders` are depth-only proxies on LAYER.DISTORTION that
 * keep the event-horizon lensing from bending the golem itself.
 */
export function buildGolem() {
  _stone ??= stoneMaterial({ tint: '#565a64' });
  if (!_eye) {
    _eye = new MeshBasicNodeMaterial({ fog: false });
    _eye.colorNode = vec3(2.6, 2.0, 1.4).mul(G.level.mul(0.6).add(0.7));
  }
  if (!_occ) {
    _occ = new MeshBasicNodeMaterial({ fog: false });
    _occ.fragmentNode = vec4(0.5, 0.5, 0.0, 0.0);
    _occ.blending = THREE.NoBlending;
  }
  const group = new THREE.Group();
  const occluders = [];
  const block = (w, h, d, x, y, z, rx = 0, rz = 0) => {
    const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, Math.min(w, h, d) * 0.09), _stone);
    m.position.set(x, y, z);
    m.rotation.set(rx, 0, rz);
    m.castShadow = true;
    group.add(m);
    const o = new THREE.Mesh(m.geometry, _occ);
    o.layers.set(LAYER.DISTORTION);
    o.renderOrder = -10;
    m.add(o);
    occluders.push(o);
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
  for (const s of [-1, 1]) {
    const e = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.11), _eye);
    e.position.set(s * 0.25, 6.33, 0.581);
    e.rotation.z = s * 0.28;
    group.add(e);
  }
  return { group, occluders };
}
