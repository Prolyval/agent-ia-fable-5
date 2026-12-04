import * as THREE from 'three';
import { float, vec2, vec3, vec4, exp, abs, fract, sin, cos, atan, length, smoothstep, step } from 'three/tsl';
import { uTime, aaLine, particleQuads, shapes, C } from '../tsl.js';
import { G, sigil, crystalMaterial } from '../AuraCore.js';
import { bladeCrystal, bipyramid, glowStripMaterial, lineStrip, sdTriangle, sdHexagon, rot, TAU } from '../fx.js';
import { crackSeal, uGrow, uFlash } from './common.js';

/* --------------------------------------------------------------------------
 * Ivory Cross — attack particles (aura T2)
 *
 *   createIvoryWrap()    two crossed violet-white crystal blades fly point
 *                        first, glowing sheaths along them, a spinning
 *                        triangle sigil at the crossing; crystal shards orbit
 *                        and star dust trails behind.
 *   createIvoryImpact()  two giant crystal blades slam down crossed over the
 *                        target, a hexagon of crystal bars rises around it,
 *                        violet cracks and a hex seal glow on the floor.
 *
 * Local frame of the wrap: head at the origin, travel along +Z.
 * -------------------------------------------------------------------------- */

const VIOLET = '#8b4dff';
const PALE = '#f4ecff';

const bladeMat = () => crystalMaterial({ deep: '#3a1c8c', light: '#d9c8ff', core: '#ffffff', glow: 1.05 });
const innerMat = () => crystalMaterial({ deep: '#8a64ff', light: '#ffffff', core: '#ffffff', glow: 1.5 });

/** One crystal blade along its local +Y, with an inner bevel and an additive sheath. */
function crossBlade(len, width, mats) {
  const b = new THREE.Group();
  b.add(new THREE.Mesh(bladeCrystal(len, width, width * 0.36, 0.52), mats.blade));
  b.add(new THREE.Mesh(bladeCrystal(len * 0.9, width * 0.42, width * 0.48, 0.52), mats.inner));
  b.add(
    new THREE.Mesh(
      lineStrip(new THREE.Vector3(0, -len * 0.48, -0.02), new THREE.Vector3(0, len * 0.52, -0.02), width * 2.6, new THREE.Vector3(0, 0, 1), 30, (t) => Math.sin(Math.PI * t) ** 0.6),
      glowStripMaterial({ core: C(PALE, 1.4), glow: C(VIOLET, 0.9), coreW: 0.14, glowW: 0.6, gain: 0.8, fadeIn: 0.12, fadeOut: 0.12, flow: 3, level: G.level })
    )
  );
  return b;
}

/** Spinning triangle sigil billboard. */
function triangleSigil(size, level, pos = [0, 0, 0]) {
  const triCol = C('#e6d8ff', 1.0);
  const triGlow = C('#7a3dff', 1.0);
  return particleQuads(
    1,
    () => ({ pos: vec3(...pos), size: float(size) }),
    (puv) => {
      const p = puv.sub(0.5).mul(7.0);
      const q = rot(p, uTime.mul(1.5));
      const d1 = sdTriangle(q, 1.55);
      const d2 = sdTriangle(rot(q, Math.PI), 0.9);
      const r = length(p);
      const line = aaLine(d1, 0.08).mul(2.2).add(aaLine(d2, 0.05).mul(1.4)).add(aaLine(r.sub(2.15), 0.04));
      const halo = exp(abs(d1).mul(-5.0)).mul(0.5).add(exp(r.mul(r).mul(-1.2)).mul(0.35));
      const fade = float(1.0).sub(smoothstep(2.6, 3.4, r));
      return vec4(triCol.mul(line).add(triGlow.mul(halo)).mul(fade).mul(level), 1.0);
    }
  );
}

export function createIvoryWrap({ radius = 0.36, length: L = 1.8 } = {}) {
  const group = new THREE.Group();
  const mats = { blade: bladeMat(), inner: innerMat() };

  // crossed blades pointing forward, rolling around the travel axis
  const cross = new THREE.Group();
  group.add(cross);
  for (const s of [-1, 1]) {
    const arm = new THREE.Group();
    arm.rotation.z = s * 0.5; //            the X opens around the axis
    const b = crossBlade(1.25, 0.075, mats);
    b.rotation.x = Math.PI / 2; //           blade +Y → +Z (forward)
    b.rotation.y = s * 0.3;
    b.position.z = -0.3;
    arm.add(b);
    cross.add(arm);
  }
  group.add(triangleSigil(radius * 2.4, G.level));

  // orbiting crystal shards
  const shardMat = crystalMaterial({ deep: '#3a1890', light: '#b89cff', core: '#d6c6ff', glow: 1.0 });
  const shardGeo = bipyramid(4, 1, 0.25);
  const shards = [];
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(shardGeo, shardMat);
    m.scale.set(0.09, 0.14, 0.09);
    shards.push({ m, a: (i / 6) * TAU, z: -0.2 - (i % 3) * 0.35 });
    group.add(m);
  }

  // star dust trailing
  const dust = C('#e8dcff', 1.7);
  group.add(
    particleQuads(
      40,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(3.3)).mul(0.6).add(1.1)).add(seed.mul(9.0)));
        const a = seed.mul(TAU * 11.0).add(uTime.mul(1.5));
        const r = fract(seed.mul(17.3)).mul(1.2).add(0.4).mul(radius).mul(life.add(1.0));
        return { pos: vec3(cos(a).mul(r), sin(a).mul(r), life.mul(-L)), size: fract(seed.mul(9.1)).mul(0.06).add(0.05), rot: float(0.785), life };
      },
      (puv, seed, life) => vec4(dust.mul(shapes.star(puv)).mul(float(1.0).sub(life)).mul(sin(uTime.mul(9.0).add(seed.mul(70.0))).mul(0.4).add(0.7)).mul(G.level), 1.0)
    )
  );

  function update(t) {
    cross.rotation.z = t * 3.0;
    shards.forEach((S, i) => {
      const a = S.a + t * 3.2;
      S.m.position.set(Math.cos(a) * radius * 1.6, Math.sin(a) * radius * 1.6, S.z);
      S.m.rotation.set(t * 3 + i, t * 2, 0.4);
    });
  }
  return { group, update };
}

/** Crossed blades slam down over the target, a hexagon of bars rises. */
export function createIvoryImpact({ radius = 0.75 } = {}) {
  const group = new THREE.Group();
  const mats = { blade: bladeMat(), inner: innerMat() };

  // two giant blades crossing in an X over the target, driven into the floor
  const cross = new THREE.Group();
  group.add(cross);
  const big = [];
  for (const s of [-1, 1]) {
    const b = crossBlade(3.0, 0.16, mats);
    cross.add(b);
    big.push({ b, s });
  }
  group.add(triangleSigil(1.4, G.level.mul(uFlash.mul(0.7).add(0.3)), [0, 1.35, 0.35]));

  // hexagon of crystal bars around the target
  const barMat = crystalMaterial({ deep: '#2e1680', light: '#a88cff', core: '#cdb8ff', glow: 1.0 });
  const bars = new THREE.Group();
  group.add(bars);
  const R = radius * 1.7;
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * TAU + Math.PI / 6;
    const a1 = ((i + 1) / 6) * TAU + Math.PI / 6;
    const p0 = new THREE.Vector3(Math.cos(a0) * R, 0, Math.sin(a0) * R);
    const p1 = new THREE.Vector3(Math.cos(a1) * R, 0, Math.sin(a1) * R);
    for (let k = 0; k < 2; k++) {
      const p = p0.clone().lerp(p1, (k + 0.5) / 2);
      const bar = new THREE.Mesh(bladeCrystal(0.55, 0.08, 0.07, 0.5), barMat);
      bar.position.set(p.x, 0, p.z);
      bar.rotation.set(0, -Math.atan2(p1.z - p0.z, p1.x - p0.x), (k - 0.5) * 0.25);
      bars.add(bar);
    }
  }

  // violet cracks + hex seal
  group.add(crackSeal(radius * 2.6, { hot: C('#e6d8ff', 1.0), glow: C('#7b3cff', 1.0), branches: 6, ring: false }));
  const hexCol = C('#d8c6ff', 1.0);
  const hexGlow = C('#7b3cff', 1.0);
  const S = radius * 3.0;
  group.add(
    sigil(S, (p0) => {
      const p = p0.mul(9.0 / S).div(uGrow.max(0.05));
      const q = rot(p, Math.PI / 6);
      const h1 = sdHexagon(q, 5.55);
      const h2 = sdHexagon(q, 4.2);
      const h3 = sdHexagon(rot(p, uTime.mul(0.4)), 7.6);
      const lines = aaLine(h1, 0.1).mul(2.0).add(aaLine(h2, 0.06).mul(1.2)).add(aaLine(h3, 0.05).mul(0.8));
      const a = atan(p.y, p.x).add(uTime.mul(0.4));
      const ticks = aaLine(fract(a.div(TAU).mul(36.0)).sub(0.5).mul(length(p)).mul(TAU / 36), 0.05).mul(step(abs(h3), 0.4));
      const halo = exp(abs(h1).mul(-1.6)).mul(0.35);
      return hexCol.mul(lines.add(ticks.mul(1.2))).add(hexGlow.mul(halo));
    })
  );

  const ss = (a, b, x) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };
  function update(t, state) {
    const age = state.age;
    const fall = ss(0.0, 0.18, age);
    for (const B of big) {
      // from high and tilted to an X driven into the floor
      B.b.position.set(B.s * 0.15, 1.2 + 2.6 * (1 - fall), 0.0);
      B.b.rotation.set(0.15, 0, B.s * (0.62 + 0.3 * (1 - fall)));
      B.b.position.y -= 0.9 * ss(1.4, 2.1, age);
    }
    const rise = ss(0.1, 0.45, age) * (1 - ss(1.4, 2.0, age));
    bars.position.y = -0.6 + 0.85 * rise;
    bars.rotation.y = t * 0.2;
  }
  return { group, update };
}

/** Strike kit (see common.js). */
export const ivoryKit = {
  palette: { light: '#b590ff', hot: '#f4ecff', mid: '#a88cff', deep: '#3a1c8c', flash: '#c9a8ff', rim: '#b48cff' },
  trail: [
    { name: 'ivory.dust', shape: 'SOFT', gravity: [0, 0.3, 0], drag: 1.8, turbulence: 0.7, rate: 100, burst: 70, size: 0.05, speed: 0.5, spread: 1.0, life: 1.0, spin: 0, burstSpeed: 2.8, tint: ['#f4ecff', '#b590ff'] },
    { name: 'ivory.shards', shape: 'CHIP', gravity: [0, -5.0, 0], drag: 0.6, turbulence: 0.1, rate: 24, burst: 26, size: 0.07, speed: 1.2, spread: 0.9, life: 0.9, spin: 8, burstSpeed: 3.6, tint: ['#c9a8ff', '#ffffff'] }
  ],
  createWrap: () => createIvoryWrap(),
  createImpact: () => createIvoryImpact()
};
