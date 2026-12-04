import * as THREE from 'three';
import {
  Fn,
  uniform,
  float,
  vec2,
  vec3,
  vec4,
  exp,
  abs,
  fract,
  floor,
  sin,
  cos,
  atan,
  length,
  smoothstep,
  step,
  mix,
  pow,
  select,
  normalize,
  uv,
  positionGeometry,
  varyingProperty,
  modelViewMatrix,
  cameraProjectionMatrix,
  positionWorld,
  normalWorld
} from 'three/tsl';
import { snoise } from '../../../../shaders/tsl/noise.js';
import { uTime, aaLine, particleQuads, shapes, C, softCap, bands, fresnel, vfxMat } from '../tsl.js';
import { G, sigil, crystalMaterial } from '../AuraCore.js';
import { taperedTube, merge, TAU } from '../fx.js';

/* --------------------------------------------------------------------------
 * Spectral Roots — attack particles (aura T4)
 *
 * Two pieces you can hang on any monster attack that carries the Spectral
 * Roots aura:
 *
 *   createRootsWrap()      wraps a moving attack (projectile, dash, swing):
 *                          three thorned vines coil around its path, leaf
 *                          shards and spores peel off behind it, a thorny
 *                          bud glows at its head.
 *                          Local frame: head at the origin, travel along +Z,
 *                          trail along -Z. Orient it with `group.lookAt(...)`.
 *
 *   createRootsEruption()  where the attack lands: spectral roots erupt from
 *                          the ground and close on the target over a cracked,
 *                          glowing floor seal.
 *
 * Both read their clock and presence per draw from `object.userData.aura`
 * ({ time, level, grow }) — set it with `bindAuraState(obj, state)`.
 * Sizes are metres (arena scale); scale the group to resize.
 * -------------------------------------------------------------------------- */

/** Growth 0..1 of the erupting roots, per object. */
const uGrow = uniform(1).onObjectUpdate(({ object }) => object?.userData?.aura?.grow ?? 1);

/** Point every node of `obj` at the same per-cast state and disable culling. */
export function bindAuraState(obj, state) {
  obj.traverse((o) => {
    o.userData.aura = state;
    if (o.isMesh) o.frustumCulled = false;
  });
  return obj;
}

const DARK = '#1e6b06';
const MID = '#7cff2a';
const HOT = '#e9ffb0';

/* ---- 1. coiling thorned vines (camera-facing ribbons, shader-driven) ------------- */

function vineRibbons({ vines = 3, segs = 90, radius, length: L, width, turns = 2.2, spin = 5.0 }) {
  const pos = [];
  const idx = [];
  for (let k = 0; k < vines; k++) {
    const b = pos.length / 3;
    for (let i = 0; i <= segs; i++) {
      pos.push(i / segs, -1, k, i / segs, 1, k);
    }
    for (let i = 0; i < segs; i++) {
      const a = b + i * 2;
      idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);

  const vUv = varyingProperty('vec2', 'vVineUv');
  const vK = varyingProperty('float', 'vVineK');
  const helix = (s, k) => {
    const ang = k.mul(TAU / vines).add(s.mul(turns * TAU)).sub(uTime.mul(spin));
    const wob = sin(s.mul(17.0).add(uTime.mul(3.0)).add(k.mul(2.1))).mul(0.12).add(1.0);
    const r = mix(float(1.0), float(0.28), s).mul(wob).mul(radius);
    return vec3(cos(ang).mul(r), sin(ang).mul(r), s.mul(-L));
  };
  const m = vfxMat();
  m.vertexNode = Fn(() => {
    const s = positionGeometry.x;
    const side = positionGeometry.y;
    const k = positionGeometry.z;
    const a = modelViewMatrix.mul(vec4(helix(s, k), 1.0)).toVar();
    const b = modelViewMatrix.mul(vec4(helix(s.add(0.012), k), 1.0));
    const t2 = normalize(b.xy.sub(a.xy).add(vec2(1e-5, 0.0)));
    const n2 = vec2(t2.y.negate(), t2.x);
    const scl = length(modelViewMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    const w = float(width).mul(float(1.0).sub(s.mul(0.65))).mul(scl).mul(2.2);
    a.xy.addAssign(n2.mul(side.mul(w)));
    vUv.assign(vec2(s, side.mul(0.5).add(0.5)));
    vK.assign(k);
    return cameraProjectionMatrix.mul(a);
  })();
  const dark = C(DARK, 0.6);
  const mid = C(MID, 1.0);
  const hot = C(HOT, 1.8);
  m.fragmentNode = Fn(() => {
    const s = vUv.x;
    const across = abs(vUv.y.mul(2.0).sub(1.0)).mul(2.2); //   1.0 = vine body edge
    // thorns: saw teeth alternating sides along the vine
    const N = 16.0;
    const seg = s.mul(N).add(vK.mul(0.37));
    const alt = fract(floor(seg).mul(0.5)).mul(2.0); //          0 / 1
    const onSide = select(vUv.y.greaterThan(0.5), alt, float(1.0).sub(alt));
    const tooth = pow(float(1.0).sub(fract(seg)), 3.0).mul(onSide).mul(1.1);
    const prof = float(0.42).add(tooth);
    const body = smoothstep(prof.add(0.06), prof.sub(0.06), across);
    const core = exp(across.mul(across).mul(-14.0));
    const glow = exp(across.mul(across).mul(-0.9)).mul(0.28);
    // sap pulses racing toward the head + bark veins
    const pulse = pow(fract(s.mul(3.0).add(uTime.mul(1.7)).add(vK.mul(0.33))), 8.0);
    const vein = aaLine(snoise(vec3(s.mul(22.0), vK.mul(3.0), uTime.mul(0.5))).mul(0.5), 0.08);
    const v = core.mul(0.55).add(vein.mul(0.25)).add(pulse.mul(0.55)).add(tooth.mul(0.25));
    const col = bands(v, dark, mid, hot, 0.3, 0.62).mul(body).add(mid.mul(glow));
    const fade = smoothstep(0.0, 0.06, s).mul(float(1.0).sub(smoothstep(0.55, 1.0, s)));
    return vec4(softCap(col.mul(fade).mul(G.level), 2.0, 0.8), 1.0);
  })();
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = 18;
  return mesh;
}

/* ---- leaf shade (same leaf as the T4 aura) ------------------------------------- */

const leafShade = (puv, life, k = 1) => {
  const q = puv.sub(0.5).mul(2.0);
  const d = abs(q.x).add(q.y.mul(q.y).mul(0.6));
  const body = float(1.0).sub(smoothstep(0.75, 0.95, d));
  const rib = aaLine(q.x, 0.06);
  const fade = smoothstep(0.0, 0.08, life).mul(float(1.0).sub(smoothstep(0.7, 1.0, life)));
  return mix(C('#2f9a0a', 1.0), C('#b4ff4a', 1.7 * k), rib.add(float(1.0).sub(d)).min(1.0)).mul(body).mul(fade);
};

/**
 * Wrap a moving attack in Spectral Roots particles.
 * @returns {{ group: THREE.Group, seed: THREE.Mesh }} `seed` is an optional
 *          sap-crystal core you can hide when wrapping your own attack mesh.
 */
export function createRootsWrap({ radius = 0.38, length: L = 2.0, leaves = 30, spores = 40 } = {}) {
  const group = new THREE.Group();
  const SPIN = 5.0;

  group.add(vineRibbons({ radius, length: L, width: 0.055, spin: SPIN }));

  // leaf shards peeling off the vines and tumbling back along the trail
  group.add(
    particleQuads(
      leaves,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(5.1)).mul(0.6).add(0.9)).add(seed.mul(7.0)));
        const ang = seed.mul(TAU * 9.0).add(life.mul(4.0)).sub(uTime.mul(SPIN));
        const r = fract(seed.mul(11.3)).mul(0.8).add(0.7).mul(life.mul(0.9).add(1.0)).mul(radius);
        return {
          pos: vec3(cos(ang).mul(r), sin(ang).mul(r), life.mul(-L * 1.1)),
          size: fract(seed.mul(3.7)).mul(0.09).add(0.09),
          stretch: vec2(0.45, 1.0),
          rot: seed.mul(20.0).add(uTime.mul(fract(seed.mul(2.3)).sub(0.5).mul(8.0))),
          life
        };
      },
      (puv, seed, life) => vec4(leafShade(puv, life).mul(G.level), 1.0)
    )
  );

  // spores flung outward from the head
  const spore = C('#d8ff9a', 1.6);
  group.add(
    particleQuads(
      spores,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(3.3)).mul(0.8).add(1.4)).add(seed.mul(13.0)));
        const ang = seed.mul(TAU * 13.0).add(life.mul(2.0));
        const r = float(0.3).add(life.mul(fract(seed.mul(7.7)).mul(1.6).add(0.4))).mul(radius);
        return { pos: vec3(cos(ang).mul(r), sin(ang).mul(r), life.mul(-L * 0.7)), size: fract(seed.mul(9.7)).mul(0.035).add(0.03), life };
      },
      (puv, seed, life) =>
        vec4(spore.mul(shapes.soft(puv)).mul(float(1.0).sub(life)).mul(sin(uTime.mul(9.0).add(seed.mul(40.0))).mul(0.35).add(0.75)).mul(G.level), 1.0)
    )
  );

  // thorny bud glowing at the head
  const mid = C(MID, 1.0);
  const hot = C(HOT, 1.6);
  group.add(
    particleQuads(
      2,
      () => ({ pos: vec3(0.0, 0.0, 0.0), size: float(radius * 2.6) }),
      (puv, seed) => {
        const q = puv.sub(0.5).mul(2.0);
        const r = length(q);
        const a = atan(q.y, q.x).add(uTime.mul(seed.sub(0.5).mul(6.0)));
        const spikes = pow(cos(a.mul(3.5)).mul(0.5).add(0.5), 10.0);
        const thorn = smoothstep(spikes.mul(0.75).add(0.22), spikes.mul(0.75).add(0.12), r);
        const c = exp(r.mul(r).mul(-16.0));
        const halo = exp(r.mul(-4.0)).mul(0.35);
        return vec4(softCap(hot.mul(c.mul(1.4)).add(mid.mul(thorn.mul(0.55).add(halo))).mul(G.level), 2.0, 0.8), 1.0);
      }
    )
  );

  // sap-crystal core: stands in for the attack in the demo
  const seed = new THREE.Mesh(new THREE.OctahedronGeometry(radius * 0.42, 0), crystalMaterial({ deep: '#1e6b06', light: '#8cff3a', core: '#f0ffd0', glow: 1.1 }));
  seed.scale.set(0.8, 0.8, 1.5);
  group.add(seed);

  return { group, seed };
}

/* ---- 2. eruption on impact -------------------------------------------------------- */

function eruptionMaterial() {
  const m = vfxMat();
  const dark = C(DARK, 0.6);
  const mid = C(MID, 1.0);
  const hot = C(HOT, 2.0);
  m.fragmentNode = Fn(() => {
    const s = uv().y;
    const front = uGrow;
    const shown = smoothstep(front.add(0.005), front.sub(0.02), s);
    const tip = exp(abs(s.sub(front)).mul(-30.0)).mul(shown);
    const pulse = pow(fract(s.mul(2.5).sub(uTime.mul(1.2))), 6.0);
    const vein = aaLine(snoise(vec3(uv().x.mul(4.0), s.mul(18.0), 1.7)).mul(0.5), 0.09);
    const rim = fresnel(positionWorld, normalWorld, 1.4);
    const v = rim.mul(0.6).add(vein.mul(0.3)).add(pulse.mul(0.4)).add(tip);
    const col = bands(v, dark, mid, hot, 0.3, 0.62).mul(shown).add(hot.mul(tip.mul(0.8)));
    return vec4(softCap(col.mul(G.level), 2.2, 0.8), 1.0);
  })();
  return m;
}

/**
 * Roots erupting around a target and closing over it, with a cracked seal.
 * Origin on the floor at the target's feet. `userData.aura.grow` drives the
 * roots from 0 (in the ground) to 1 (closed over the target).
 */
export function createRootsEruption({ radius = 0.75, height = 1.9, count = 6 } = {}) {
  const group = new THREE.Group();
  const geos = [];
  const thorns = [];
  const cone = new THREE.ConeGeometry(1, 1, 5, 1).translate(0, 0.5, 0);
  const up = new THREE.Vector3(0, 1, 0);
  const Q = new THREE.Quaternion();
  const M = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    const a = (i / count) * TAU + 0.35 * Math.sin(i * 7.3);
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const r0 = radius * (1.15 + 0.2 * Math.sin(i * 3.1));
    const h = height * (0.8 + 0.25 * Math.sin(i * 5.7 + 1));
    const tw = 0.5 + 0.3 * Math.sin(i * 2.3); //      twist around the target
    const P = (r, y, da = 0) => new THREE.Vector3(Math.cos(a + da) * r, y, Math.sin(a + da) * r);
    const curve = new THREE.CatmullRomCurve3([P(r0 * 1.15, -0.2), P(r0, 0.25 * h, 0.1 * tw), P(r0 * 0.78, 0.6 * h, 0.4 * tw), P(r0 * 0.42, 0.92 * h, 0.8 * tw), P(r0 * 0.12, 1.02 * h, 1.1 * tw)], false, 'centripetal');
    const segs = 60;
    const rad = 0.075 + 0.025 * Math.sin(i * 4.1);
    const g = taperedTube(curve, segs, 8, (s) => rad * (1 - 0.85 * s) + 0.008);
    geos.push(g);
    const fr = g.userData.frames;
    for (let k = 1; k < 7; k++) {
      const s = k / 7.5;
      const j = Math.round(s * segs);
      const p = curve.getPointAt(s);
      const ang = k * 2.4 + i;
      const dir = new THREE.Vector3().addScaledVector(fr.normals[j], Math.cos(ang)).addScaledVector(fr.binormals[j], Math.sin(ang)).normalize();
      dir.addScaledVector(fr.tangents[j], 0.6).normalize();
      const rr = rad * (1 - 0.85 * s) + 0.008;
      Q.setFromUnitVectors(up, dir);
      M.compose(p.clone().addScaledVector(dir, rr * 0.6), Q, new THREE.Vector3(rr * 0.6, 0.06 + rr * 1.6, rr * 0.6));
      const c = cone.clone().applyMatrix4(M);
      // thorns share the root's uv.y so they appear with the growth front
      const uvs = c.getAttribute('uv');
      for (let n = 0; n < uvs.count; n++) uvs.setY(n, s);
      thorns.push(c);
    }
  }
  const mat = eruptionMaterial();
  group.add(new THREE.Mesh(merge([...geos, ...thorns]), mat));

  // cracked seal under the target (the T4 floor cracks, tightened)
  const crackHot = C('#d9ff8a', 1.0);
  const crackGlow = C('#56d10e', 1.0);
  const seal = sigil(radius * 2.6, (p, r, a) => {
    const N = 9.0;
    const q = p.mul(3.2);
    const rq = r.mul(3.2);
    const w = snoise(vec3(q.mul(0.35), 2.0)).mul(0.55);
    const aa = a.div(TAU).mul(N).add(w);
    const len = fract(sin(floor(aa).mul(12.9898)).mul(43758.5453)).mul(2.5).add(4.0).mul(uGrow);
    const d = fract(aa).sub(0.5).mul(rq).mul(TAU / N);
    const taper = float(1.0).sub(smoothstep(len.mul(0.5), len, rq));
    const main = aaLine(d, taper.mul(0.12).add(0.03)).mul(taper);
    const ring = aaLine(r.sub(radius * 1.15), 0.025).mul(step(0.2, uGrow));
    const pool = exp(rq.mul(rq).mul(-0.12)).mul(uGrow);
    return crackHot.mul(main.mul(2.0).add(ring.mul(1.2))).add(crackGlow.mul(main.mul(0.8).add(pool.mul(0.45))));
  });
  group.add(seal);
  return { group };
}

