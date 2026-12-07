import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { Fn, Discard, float, vec2, vec3, vec4, abs, atan, cos, dot, exp, faceDirection, fract, length, mix, normalize, normalView, positionView, pow, sin, smoothstep, uv } from 'three/tsl';
import { snoise } from '../../../shaders/tsl/noise.js';
import { uTime, softCap, bands, aaLine, particleQuads, C } from '../aura/tsl.js';
import { G, sigil } from '../aura/AuraCore.js';
import { taperedTube } from '../aura/fx.js';
import { auraValue, uGrow } from '../aura/wraps/common.js';

/* --------------------------------------------------------------------------
 * Golden Lotus — pieces of the spell (see abilities/shots/BloomAbility.js)
 *
 *   petalGeo()      a cupped petal that curls back toward its tip
 *   petalMaterial() opaque petal: stepped rose → pink → pale gold bands, fan
 *                   of veins, golden rim, darker outside, burns away from the
 *                   edges with a golden ember line (`erode`)
 *   flower()        rings of petals on pivots; the spell opens each ring
 *   vine()          tube that grows along a curve (`reveal`), emerald and gold
 *   mandala()       rosette of light drawn on the floor (`grow`)
 *   pollen()        golden motes spiralling up
 *
 * Per-object state (`object.userData.aura`): time, level, and where noted
 * `erode` (0..1), `flash` (0..1), `reveal` (0..1), `grow` (0..1).
 * Petals and vines are opaque and write depth, so they sort correctly with
 * each other and with the dummy; their glow comes from HDR colours.
 * -------------------------------------------------------------------------- */

export const LOTUS = {
  base: '#b3124f',
  mid: '#ff4f96',
  tip: '#ffe9c9',
  rim: '#ffcf6a',
  light: '#ffb86a'
};

const uErode = auraValue('erode', 0);
const uFlash = auraValue('flash', 0);
const uReveal = auraValue('reveal', 1);

/* ------------------------------ petals ---------------------------------- */

/**
 * Petal along +Y, root at the origin, outside facing +Z. `curl` (radians)
 * bends the tip outward, `cup` curls the edges toward the flower's heart.
 * uv.x across (0..1), uv.y along (0..1).
 */
export function petalGeo({ len = 2.4, width = 0.6, curl = 0.5, cup = 0.5, nu = 8, nv = 18 } = {}) {
  const pos = [];
  const uvs = [];
  const idx = [];
  let y = 0;
  let z = 0;
  const ds = len / nv;
  for (let j = 0; j <= nv; j++) {
    const v = j / nv;
    const th = curl * Math.pow(v, 1.6);
    if (j > 0) {
      y += Math.cos(th) * ds;
      z += Math.sin(th) * ds;
    }
    const w = width * (0.14 + 0.86 * Math.pow(Math.sin(Math.PI * Math.pow(v, 0.6)), 0.9)) * (1 - Math.pow(v, 8));
    for (let i = 0; i <= nu; i++) {
      const u = (i / nu) * 2 - 1;
      const c = cup * w * u * u;
      pos.push(u * w, y + Math.sin(th) * c, z - Math.cos(th) * c);
      uvs.push(i / nu, v);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const b = a + nu + 1;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Opaque petal material. Colours are hex strings. */
export function petalMaterial({ base = LOTUS.base, mid = LOTUS.mid, tip = LOTUS.tip, rim = LOTUS.rim, rimGain = 1.0, seed = 0 } = {}) {
  const m = new MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide });
  const cBase = C(base, 1.0);
  const cMid = C(mid, 1.0);
  const cTip = C(tip, 1.05);
  const cRim = C(rim, 1.0);
  m.colorNode = Fn(() => {
    const u = uv().x;
    const v = uv().y;
    const d = abs(u.sub(0.5)).mul(2.0);
    // burn away from the edges and the tip
    const n = snoise(vec3(u.mul(3.0), v.mul(5.0), float(seed))).mul(0.5).add(0.5);
    const life = n.mul(0.55).add(float(1.0).sub(d).mul(0.25)).add(float(1.0).sub(v).mul(0.2));
    const th = uErode.mul(1.1).sub(0.05);
    Discard(life.lessThan(th));
    const ember = float(1.0).sub(smoothstep(0.0, 0.07, life.sub(th))).mul(smoothstep(0.0, 0.05, uErode));

    // stepped gradient along the petal, pushed by a soft wobble
    const wob = snoise(vec3(u.mul(2.0), v.mul(2.4), float(seed).add(7.0))).mul(0.08);
    const grad = bands(v.add(wob).add(d.mul(0.12)), cBase, cMid, cTip, 0.3, 0.84);
    // veins fan out from the root (lines of constant u), plus the crease
    const veins = aaLine(fract(u.mul(9.0)).sub(0.5), 0.07).mul(smoothstep(0.05, 0.25, v)).mul(float(1.0).sub(smoothstep(0.7, 0.95, v)));
    const crease = aaLine(u.sub(0.5), 0.012).mul(float(1.0).sub(smoothstep(0.5, 0.9, v)));
    // volume: darker at grazing angles, deeper on the outside of the petal
    const facing = abs(dot(normalize(normalView), normalize(positionView.negate())));
    const outside = faceDirection.mul(0.5).add(0.5); //   1 = +Z side (outside)
    let col = grad.mul(facing.mul(0.4).add(0.62)).mul(mix(float(1.0), float(0.62), outside));
    col = col.add(cTip.mul(veins.mul(0.14))).sub(cBase.mul(crease.mul(0.5)));
    // golden rim + glowing tip, both HDR so the post-process bloom picks them up
    const rimL = smoothstep(0.8, 1.0, d).add(smoothstep(0.86, 1.0, v).mul(0.8));
    col = col.add(cRim.mul(rimL.mul(1.25 * rimGain)));
    col = col.add(cRim.mul(ember.mul(3.0)));
    col = col.mul(uFlash.mul(0.7).add(1.0)).mul(G.level);
    return softCap(col, 1.9, 0.8);
  })();
  return m;
}

/**
 * Flower made of rings of petals. `rings`: [{ count, len, width, r0, curl, cup, phase, palette }].
 * Returns { group, rings: [{ petals: [{ tilt, mesh, rnd }], spec }] } — set
 * `tilt.rotation.x` (0 = upright, π/2 = flat) and `mesh.scale` from the spell.
 */
export function flower(rings, { seed = 1 } = {}) {
  const group = new THREE.Group();
  const out = [];
  let k = 0;
  for (const R of rings) {
    const geo = petalGeo({ len: R.len, width: R.width, curl: R.curl ?? 0.5, cup: R.cup ?? 0.5 });
    const mat = petalMaterial({ ...(R.palette ?? {}), seed: seed + k * 3.7 });
    const petals = [];
    for (let i = 0; i < R.count; i++) {
      const yaw = new THREE.Group();
      yaw.rotation.y = (i / R.count) * Math.PI * 2 + (R.phase ?? 0);
      const tilt = new THREE.Group();
      tilt.position.z = R.r0;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      tilt.add(mesh);
      yaw.add(tilt);
      group.add(yaw);
      const s = Math.sin((i + 1) * 127.1 + k * 311.7) * 43758.5453;
      petals.push({ tilt, mesh, rnd: s - Math.floor(s) });
    }
    out.push({ petals, spec: R });
    k++;
  }
  return { group, rings: out };
}

/* ------------------------------ vines ----------------------------------- */

/** Vine tube growing along `curve` as `reveal` goes 0 → 1. */
export function vine(curve, { radius = 0.07, segs = 150, seed = 0 } = {}) {
  const geo = taperedTube(curve, segs, 8, (s) => radius * (0.3 + 0.7 * Math.pow(1 - s, 0.6)) + 0.008);
  const m = new MeshBasicNodeMaterial({ fog: false });
  const dark = C('#0b4a2c', 1.0);
  const midC = C('#1fa862', 1.0);
  const light = C('#b8ffb0', 1.0);
  const gold = C(LOTUS.rim, 1.0);
  m.colorNode = Fn(() => {
    const s = uv().y;
    const front = uReveal.mul(1.04);
    Discard(s.greaterThan(front));
    const facing = abs(dot(normalize(normalView), normalize(positionView.negate())));
    const n = snoise(vec3(uv().x.mul(4.0), s.mul(30.0), float(seed))).mul(0.5).add(0.5);
    const col = bands(facing.mul(0.75).add(n.mul(0.3)), dark, midC, light, 0.42, 0.9);
    const tipGlow = smoothstep(front.sub(0.1), front, s);
    const pulse = exp(abs(fract(s.mul(3.0).sub(uTime.mul(0.9))).sub(0.5)).mul(-16.0)).mul(0.35);
    return softCap(col.add(gold.mul(tipGlow.mul(2.0).add(pulse))).mul(G.level), 2.2, 0.8);
  })();
  const mesh = new THREE.Mesh(geo, m);
  mesh.frustumCulled = false;
  return mesh;
}

/* ------------------------------ floor ----------------------------------- */

/** Rosette of light on the floor, drawn outward by `grow`. */
export function mandala(radius) {
  const pink = C('#ff6fae', 1.0);
  const gold = C('#ffd27a', 1.0);
  return sigil(radius, (p, r0, a) => {
    const r = r0.div(radius).mul(1.06);
    const aa = a.add(uTime.mul(0.15));
    const shown = float(1.0).sub(smoothstep(uGrow.sub(0.08), uGrow, r));
    const rose = (n, R, off) => aaLine(r.sub(abs(cos(aa.mul(n / 2).add(off))).mul(R * 0.55).add(R * 0.45)), 0.012);
    const petals8 = rose(8, 0.92, 0.0).add(rose(8, 0.92, Math.PI / 2));
    const petals6 = rose(12, 0.58, 0.3).mul(0.8);
    const rings = aaLine(r.sub(0.97), 0.008).add(aaLine(r.sub(0.34), 0.008)).add(aaLine(r.sub(0.3), 0.004));
    const dots = exp(length(vec2(fract(aa.div(Math.PI * 2).mul(16.0)).sub(0.5).mul(r).mul(0.4), r.sub(0.64))).mul(-70.0));
    const halo = exp(r.mul(r).mul(-3.5)).mul(0.22);
    return pink.mul(petals8.mul(1.3).add(halo)).add(gold.mul(petals6.add(rings.mul(1.5)).add(dots.mul(1.6)))).mul(shown);
  });
}

/* ------------------------------ pollen ---------------------------------- */

/** Golden motes spiralling up inside `radius` (additive, loops on uTime). */
export function pollen(count, radius, height) {
  const gold = C('#ffd98a', 1.9);
  const amount = auraValue('pollen', 0);
  return particleQuads(
    count,
    (seed) => {
      const life = fract(uTime.mul(fract(seed.mul(4.1)).mul(0.25).add(0.22)).add(seed.mul(9.0)));
      const a = seed.mul(Math.PI * 2 * 11.0).add(life.mul(2.5));
      const rr = fract(seed.mul(17.3)).sqrt().mul(radius).mul(life.mul(0.5).add(0.6));
      return { pos: vec3(cos(a).mul(rr), life.mul(height).add(0.2), sin(a).mul(rr)), size: fract(seed.mul(5.1)).mul(0.07).add(0.04), rot: float(0.0), life };
    },
    (puv, seed, life) => {
      const q = puv.sub(0.5).mul(2.0);
      const glow = exp(dot(q, q).mul(-6.0));
      const tw = sin(uTime.mul(7.0).add(seed.mul(60.0))).mul(0.35).add(0.75);
      return vec4(gold.mul(glow).mul(smoothstep(0.0, 0.1, life)).mul(float(1.0).sub(life)).mul(tw).mul(G.level).mul(amount), 1.0);
    }
  );
}

/** Soft golden heart of the flower (camera-facing glow with a few rays). */
export function heartGlow(size) {
  const gold = C('#ffd27a', 1.0);
  const white = C('#fff6e0', 1.0);
  return particleQuads(
    1,
    () => ({ pos: vec3(0, 0, 0), size: float(size) }),
    (puv) => {
      const q = puv.sub(0.5).mul(2.0);
      const r = length(q);
      const a = atan(q.y, q.x);
      const rays = pow(abs(sin(a.mul(3.0).add(uTime.mul(0.4)))), 14.0).mul(exp(r.mul(-3.2))).mul(0.6);
      const halo = exp(r.mul(r).mul(-7.0));
      const hot = exp(r.mul(r).mul(-60.0));
      const edge = float(1.0).sub(smoothstep(0.8, 1.0, r));
      return vec4(softCap(gold.mul(halo.mul(0.9).add(rays)).add(white.mul(hot.mul(2.0))).mul(edge).mul(G.level), 2.4, 0.8), 1.0);
    }
  );
}

/* ------------------------------ posing ---------------------------------- */

const outBack = (x) => {
  const k = Math.min(1, Math.max(0, x));
  const c1 = 1.70158;
  return 1 + (c1 + 1) * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
};
const sat = (x) => Math.min(1, Math.max(0, x));

/**
 * Pose a flower. `grow` 0..1 raises the closed bud, `openAge` is the time (s)
 * since the bloom started (negative = still a bud), `droop` 0..1 lets the
 * petals fall at the end. Ring specs carry `closed` / `open` tilts (radians
 * from upright) and `delay` (s).
 */
export function poseFlower(F, { grow = 1, openAge = -1, droop = 0, t = 0, speed = 1 } = {}) {
  F.rings.forEach((ring, k) => {
    const S = ring.spec;
    ring.petals.forEach((P, i) => {
      const g = outBack(sat(grow * 1.25 - (S.delay ?? 0) * 0.8 - P.rnd * 0.15));
      const o = outBack(sat(((openAge - (S.delay ?? 0) - P.rnd * 0.05) * speed) / 0.42));
      const breathe = openAge < 0 ? 0.035 * Math.sin(t * 9 + i) * grow : 0.03 * Math.sin(t * 1.7 + i * 1.3 + k);
      P.tilt.rotation.x = S.closed + (S.open - S.closed) * o + breathe + droop * (0.35 + 0.3 * P.rnd);
      P.tilt.rotation.z = 0.05 * Math.sin(t * 1.3 + i * 2.1) * o;
      const s = Math.max(0.001, g);
      P.mesh.scale.set(s * (0.75 + 0.25 * o), s, s);
    });
  });
}

/** The big lotus that closes around a dummy and opens. */
export function lotusRings(scale = 1) {
  const s = scale;
  return [
    // sepals: green leaves lying on the ground
    { count: 6, len: 1.7 * s, width: 0.5 * s, r0: 0.5 * s, curl: 0.25, cup: 0.25, phase: 0.26, closed: 0.5, open: 1.42, delay: 0.0, palette: { base: '#0b4a2c', mid: '#1c9a58', tip: '#a8f0a0', rim: '#d8ff9a', rimGain: 0.35 } },
    // outer, middle, inner petals
    { count: 8, len: 2.75 * s, width: 0.66 * s, r0: 0.52 * s, curl: 0.55, cup: 0.5, phase: 0.0, closed: -0.2, open: 0.98, delay: 0.0 },
    { count: 8, len: 2.35 * s, width: 0.58 * s, r0: 0.44 * s, curl: 0.5, cup: 0.6, phase: Math.PI / 8, closed: -0.17, open: 0.62, delay: 0.07 },
    { count: 6, len: 1.9 * s, width: 0.5 * s, r0: 0.36 * s, curl: 0.4, cup: 0.7, phase: 0.2, closed: -0.14, open: 0.3, delay: 0.14, palette: { base: '#d81b60', mid: '#ff7ab0', tip: '#fff3d6' } }
  ];
}

/** A small five-petal flower for the ring around the lotus. */
export function blossomRings(scale = 1) {
  const s = scale;
  return [
    { count: 5, len: 0.5 * s, width: 0.2 * s, r0: 0.04 * s, curl: 0.5, cup: 0.5, phase: 0.0, closed: -0.1, open: 1.15, delay: 0.0, palette: { base: '#c2185b', mid: '#ff6fa8', tip: '#ffc9dd', rimGain: 0.45 } },
    { count: 5, len: 0.32 * s, width: 0.14 * s, r0: 0.02 * s, curl: 0.4, cup: 0.6, phase: 0.63, closed: -0.1, open: 0.6, delay: 0.05, palette: { base: '#ff6fa8', mid: '#ffb3d0', tip: '#ffe9c9', rimGain: 0.5 } }
  ];
}
