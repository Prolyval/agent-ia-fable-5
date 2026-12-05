import * as THREE from 'three';
import { Fn, float, vec3, vec4, abs, dot, normalize, normalView, positionView, pow, smoothstep, uv } from 'three/tsl';
import { snoise } from '../../../shaders/tsl/noise.js';
import { uTime, vfxMat, softCap, bands, aaStep, stripGeo, arcGeo, C, mulberry } from '../aura/tsl.js';
import { G } from '../aura/AuraCore.js';
import { slashMaterial } from '../aura/auras/t01_crescent.js';
import { auraValue } from '../aura/wraps/common.js';

/* --------------------------------------------------------------------------
 * Violet Requiem — pieces of the spell (see abilities/shots/RequiemAbility.js)
 *
 *   beam()          magenta-white column, wider at the top, streaks racing up
 *   ribbonFan()     fountain of twisted ribbons (stepped anime bands, jagged
 *                   edges) that shoot out, then erode away
 *   spikeCrown()    blades bursting out of the ground: black with a violet
 *                   rim (normal blend) or glowing red (additive)
 *   crescent()      crescent slash drawn tip-first (T1 slash bands)
 *
 * Per-object state (`object.userData.aura`): time, level, and where noted
 * `reveal` (0..1 grows root → tip) and `erode` (0..1 dissolves).
 * -------------------------------------------------------------------------- */

export const PAL = {
  violet: { edge: C('#3414d8', 0.5), mid: C('#8a2cff', 0.72), core: C('#ff6aec', 1.15) },
  magenta: { edge: C('#a010c8', 0.55), mid: C('#ff2ad0', 0.8), core: C('#ff9ae8', 1.2) },
  red: { edge: C('#a00018', 0.6), mid: C('#ff1c34', 0.9), core: C('#ff8f80', 1.25) }
};

const uReveal = auraValue('reveal', 1);
const uErode = auraValue('erode', 0);

/* ------------------------------ beam ------------------------------------ */

/**
 * Column of light standing on the floor: `r0` at the ground, `r1` at the top.
 * Bright where the surface faces the camera, so it reads as a volume.
 */
export function beam({ height = 10, r0 = 0.2, r1 = 0.6, seed = 0, gain = 1 } = {}) {
  const core = C('#ff9fe4', 1.15);
  const mid = C('#ff22b8', 0.85);
  const edge = C('#9a12ff', 0.55);
  const make = (ra, rb, k) => {
    const geo = new THREE.CylinderGeometry(rb, ra, height, 28, 1, true).translate(0, height / 2, 0);
    const m = vfxMat({ side: THREE.FrontSide });
    m.fragmentNode = Fn(() => {
      const y = uv().y;
      const facing = abs(dot(normalize(normalView), normalize(positionView.negate())));
      const n = snoise(vec3(uv().x.mul(9.0), y.mul(7.0).sub(uTime.mul(9.0)), seed)).mul(0.5).add(0.5);
      const n2 = snoise(vec3(uv().x.mul(22.0), y.mul(3.0).sub(uTime.mul(15.0)), seed + 5.0)).mul(0.5).add(0.5);
      const v = pow(facing, 1.6).mul(n.mul(0.5).add(0.6)).add(n2.mul(0.18));
      const col = bands(v, edge, mid, core, 0.36, 0.8);
      const top = float(1.0).sub(smoothstep(0.45, 1.0, y));
      const foot = smoothstep(0.0, 0.015, y);
      return vec4(softCap(col.mul(smoothstep(0.08, 0.4, v)).mul(top).mul(foot).mul(G.level).mul(gain * k), 2.6, 0.8), 1.0);
    })();
    const mesh = new THREE.Mesh(geo, m);
    mesh.renderOrder = 11;
    return mesh;
  };
  const g = new THREE.Group();
  g.add(make(r0, r1, 1.0));
  g.add(make(r0 * 2.1, r1 * 1.8, 0.18));
  return g;
}

/* ------------------------------ ribbons --------------------------------- */

/** Ribbon material: stepped bands, jagged eroding edges, flowing along the strip. */
export function ribbonMaterial({ edge, mid, core }, { seed = 0, len = 3.0, speed = 2.2, gain = 1 } = {}) {
  const m = vfxMat();
  m.fragmentNode = Fn(() => {
    const s = uv().y;
    const x = uv().x;
    const d = abs(x.sub(0.5)).mul(2.0);
    const flow = s.mul(len).sub(uTime.mul(speed));
    const n = snoise(vec3(flow, x.mul(2.6), seed)).mul(0.5).add(0.5);
    const n2 = snoise(vec3(flow.mul(2.4), x.mul(6.0), seed + 3.0)).mul(0.5).add(0.5);
    const front = uReveal.mul(1.12);
    const head = smoothstep(front, front.sub(0.1), s).mul(smoothstep(0.0, 0.05, s));
    const jag = float(1.0).sub(aaStep(float(0.98).sub(n2.mul(0.4)), d));
    const keep = aaStep(uErode.mul(1.15).sub(0.08), n.mul(0.62).add(float(1.0).sub(d).mul(0.3)).add(float(1.0).sub(s).mul(0.08)));
    const v = float(1.0).sub(d).mul(0.7).add(n.mul(0.5)).sub(0.16).sub(s.mul(0.18));
    const col = bands(v, edge, mid, core, 0.3, 0.64);
    const lum = head.mul(jag).mul(keep).mul(smoothstep(0.02, 0.2, v));
    return vec4(softCap(col.mul(lum).mul(G.level).mul(gain), 2.3, 0.75), 1.0);
  })();
  return m;
}

/** One twisted ribbon from the origin outward (+X) and up (+Y). */
function ribbonGeo({ R, H, curl, W, tw0, twRate, r0 = 0.12 }) {
  const P = (s, out) => out.set(r0 + R * Math.pow(s, 0.75), 0.05 + H * Math.pow(s, 1.5), curl * R * 0.5 * Math.sin(Math.PI * s) * s);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const T = new THREE.Vector3();
  const s0 = new THREE.Vector3();
  const s1 = new THREE.Vector3();
  const side = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  return stripGeo((s) => {
    P(s, a);
    P(Math.min(1, s + 0.01), b);
    T.subVectors(b, a).normalize();
    s0.crossVectors(T, up).normalize();
    s1.crossVectors(T, s0).normalize();
    const tw = tw0 + s * twRate;
    side.set(0, 0, 0).addScaledVector(s0, Math.cos(tw)).addScaledVector(s1, Math.sin(tw));
    const w = W * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.08 + 0.02)), 0.6) * (1 - 0.45 * s) + 0.004;
    return { p: a, side, w };
  }, 56);
}

/**
 * Fountain of ribbons. Returns { group, ribbons: [{ pivot, mesh, state, a0, delay, period }] };
 * the spell drives each ribbon's `reveal` / `erode` / pivot angle.
 */
export function ribbonFan(count, palette, { radius = 2.2, height = 3.2, width = 0.3, tall = 0.4, seed = 1 } = {}) {
  const rnd = mulberry(seed * 977 + 5);
  const group = new THREE.Group();
  const ribbons = [];
  for (let i = 0; i < count; i++) {
    const isTall = rnd() < tall;
    const geo = ribbonGeo({
      R: radius * (isTall ? 0.3 + 0.35 * rnd() : 0.65 + 0.5 * rnd()),
      H: height * (isTall ? 0.7 + 0.5 * rnd() : 0.1 + 0.4 * rnd()),
      curl: (rnd() - 0.5) * (isTall ? 1.2 : 2.6),
      W: width * (0.6 + 0.7 * rnd()) * (isTall ? 0.7 : 1.0),
      tw0: rnd() * Math.PI,
      twRate: (rnd() - 0.5) * 3.0
    });
    const mesh = new THREE.Mesh(geo, ribbonMaterial(palette, { seed: i * 1.7 + seed, len: 2.4 + rnd() * 1.5, speed: 1.8 + rnd() * 1.4 }));
    mesh.renderOrder = 12;
    const pivot = new THREE.Group();
    pivot.add(mesh);
    group.add(pivot);
    const state = { time: 0, level: 0, reveal: 0, erode: 0 };
    mesh.userData.aura = state;
    mesh.frustumCulled = false;
    ribbons.push({ pivot, mesh, state, a0: (i / count) * Math.PI * 2 + rnd() * 0.5, delay: rnd() * 0.18, period: 0.55 + rnd() * 0.45, r: rnd() });
  }
  return { group, ribbons };
}

/* ------------------------------ spikes ---------------------------------- */

/**
 * Crown of blades bursting out of the ground. Each blade sits in a pivot tilted
 * outward; scale `spike.mesh.scale.y` (0..1) to shoot it out.
 * `rim` = null → additive glowing blades in `glow`; else black blades with a rim.
 */
export function spikeCrown(count, { radius = 0.5, len = 2.2, width = 0.16, tilt = 0.75, rim = '#a43cff', glow = null, seed = 3 } = {}) {
  const rnd = mulberry(seed * 613 + 1);
  const group = new THREE.Group();
  const additive = !!glow;
  const m = vfxMat({ additive, side: THREE.FrontSide });
  if (!additive) m.premultipliedAlpha = true;
  const rimC = C(glow ?? rim, 1.0);
  const hotC = C('#ffe0f8', 1.0);
  m.fragmentNode = Fn(() => {
    const facing = abs(dot(normalize(normalView), normalize(positionView.negate())));
    const sil = pow(float(1.0).sub(facing), 3.2);
    const y = uv().y;
    if (additive) {
      const v = sil.mul(1.4).add(float(1.0).sub(y).mul(0.6)).add(0.25);
      return vec4(softCap(rimC.mul(v).add(hotC.mul(pow(float(1.0).sub(y), 3.0).mul(0.9))).mul(G.level), 2.4, 0.8), 1.0);
    }
    const rgb = rimC.mul(sil.mul(2.2).add(pow(y, 3.0).mul(0.5))).add(vec3(0.004, 0.0, 0.012));
    return vec4(softCap(rgb.mul(G.level), 2.2, 0.8), G.level.mul(0.97));
  })();
  const spikes = [];
  for (let i = 0; i < count; i++) {
    const L = len * (0.45 + 0.75 * rnd());
    const geo = new THREE.ConeGeometry(width * (0.6 + 0.8 * rnd()), L, 4, 1).translate(0, L / 2, 0);
    const mesh = new THREE.Mesh(geo, m);
    mesh.renderOrder = 10;
    const a = (i / count) * Math.PI * 2 + rnd() * 0.5;
    const pivot = new THREE.Group();
    pivot.position.set(Math.cos(a) * radius * (0.4 + 0.8 * rnd()), 0, Math.sin(a) * radius * (0.4 + 0.8 * rnd()));
    pivot.rotation.y = -a;
    const inner = new THREE.Group();
    inner.rotation.z = -tilt * (0.25 + 0.95 * rnd()); //   lean outward (+X after the yaw)
    inner.add(mesh);
    pivot.add(inner);
    group.add(pivot);
    spikes.push({ mesh, delay: rnd() * 0.08 });
  }
  return { group, spikes };
}

/* ------------------------------ crescents ------------------------------- */

/**
 * Crescent slash in the XY plane, drawn from `a0` to `a1` as `reveal` goes 0 → 1.
 * Angles in degrees.
 */
export function crescent({ r = 2.5, a0 = 200, a1 = -20, width = 0.4, palette = PAL.magenta, teeth = 18, seed = 1, gain = 1, segs = 110 } = {}) {
  const D = Math.PI / 180;
  const wIn = (s) => width * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.12 + 0.04)), 0.65) * (1.1 - 0.7 * s) + 0.008;
  const geo = arcGeo({ r: (s) => r * (1 + 0.06 * Math.sin(s * Math.PI)), a0: a0 * D, a1: a1 * D, w: wIn, w2: (s) => wIn(s) * 0.3, segs });
  const m = slashMaterial({ core: palette.core, mid: palette.mid, edge: palette.edge, teeth, teethDepth: 0.5, speed: 1.6, len: 4, seed, gain });
  const base = m.fragmentNode;
  const s = uv().y;
  const front = uReveal.mul(1.15);
  const mask = smoothstep(front, front.sub(0.1), s).mul(smoothstep(front.sub(1.05), front.sub(0.6), s).mul(0.75).add(0.25));
  m.fragmentNode = vec4(base.xyz.mul(mask), 1.0);
  const mesh = new THREE.Mesh(geo, m);
  mesh.renderOrder = 13;
  return mesh;
}

/** Deterministic 0..1 hash for CPU-side variation. */
export function hash(n) {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

