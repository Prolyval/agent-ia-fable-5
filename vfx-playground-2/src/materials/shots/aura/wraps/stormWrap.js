import * as THREE from 'three';
import { float, vec3, vec4, fract, sin, cos } from 'three/tsl';
import { uTime, particleQuads, shapes, C } from '../tsl.js';
import { G, stoneMaterial, camera } from '../AuraCore.js';
import { boltBatch, lightningPath, billboard, flareShade, TAU } from '../fx.js';
import { anamorphicFlare } from '../horizon.js';
import { crackSeal, uFlash, rand } from './common.js';

/* --------------------------------------------------------------------------
 * Sapphire Storm — attack particles (aura T7)
 *
 *   createStormWrap()    lightning crackles around the attack: a jagged spine
 *                        along its path, arcs jumping across a cylinder around
 *                        it, forks lunging ahead; stone chips (the T7 slabs,
 *                        tiny) orbit it; a 4-ray flare and an anamorphic
 *                        streak burn at its head; blue sparks stream back.
 *   createStormImpact()  a bolt drops from the sky onto the target and
 *                        re-strikes twice, arcs crawl over the floor, blue
 *                        cracks split the ground.
 *
 * Local frame of the wrap: head at the origin, travel along +Z.
 * -------------------------------------------------------------------------- */

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const CORE = '#f2f6ff';
const GLOW = '#3d7bff';

export function createStormWrap({ radius = 0.36, length: L = 1.9 } = {}) {
  const group = new THREE.Group();

  // ---- lightning (camera-facing ribbons rebuilt ~18 times a second) ------------------
  const bolts = boltBatch(10, 17, { core: C(CORE, 1.4), glow: C(GLOW, 1.0), level: G.level, gain: 1.0 });
  group.add(bolts);
  const list = [];
  let lastKey = -1;
  const rebuild = (key) => {
    const rnd = rand(key * 0.37 + 0.11);
    list.length = 0;
    // spine along the path
    list.push({ pts: lightningPath(V(0, 0, 0), V(0, 0, -L * 0.95), rnd, { depth: 4, disp: 0.22, up: V(0, 1, 0) }), w: 0.045, bright: 1.1 });
    // arcs jumping across the cylinder around the trail
    for (let i = 0; i < 5; i++) {
      const z = -rnd() * L * 0.75;
      const rr = radius * (1.0 - (-z / L) * 0.45) * (0.85 + rnd() * 0.4);
      const a = rnd() * TAU;
      const b = a + (0.9 + rnd() * 1.6) * (rnd() < 0.5 ? -1 : 1);
      const p = V(Math.cos(a) * rr, Math.sin(a) * rr, z);
      const q = V(Math.cos(b) * rr, Math.sin(b) * rr, z - 0.15 - rnd() * 0.45);
      list.push({ pts: lightningPath(p, q, rnd, { depth: 3, disp: 0.4, up: V(0, 0, 1) }), w: 0.024, bright: 0.7 + rnd() * 0.5 });
    }
    // forks lunging ahead of the head
    for (let i = 0; i < 3; i++) {
      const a = rnd() * TAU;
      const q = V(Math.cos(a) * radius * (0.6 + rnd() * 0.7), Math.sin(a) * radius * (0.6 + rnd() * 0.7), radius * (0.4 + rnd() * 0.9));
      list.push({ pts: lightningPath(V(0, 0, 0), q, rnd, { depth: 3, disp: 0.35 }), w: 0.02, bright: 0.8 });
    }
  };

  // ---- stone chips orbiting the attack ------------------------------------------------
  const stone = stoneMaterial({ local: true, tint: '#7d8494', under: 1.0, crackGlow: 0.9 });
  const chipGeo = new THREE.DodecahedronGeometry(1, 0);
  const chips = [];
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(chipGeo, stone);
    const r0 = rand(i + 0.5);
    m.scale.set(0.05 + r0() * 0.05, 0.035 + r0() * 0.03, 0.05 + r0() * 0.04);
    chips.push({ m, a: (i / 6) * TAU, z: -0.15 - r0() * L * 0.55, r: radius * (1.15 + r0() * 0.5), sp: 3.5 + r0() * 2.5, ph: r0() * TAU });
    group.add(m);
  }

  // ---- head: flare + anamorphic streak -------------------------------------------------
  group.add(billboard([0, 0, 0], radius * 4.2, flareShade({ core: C(CORE, 1.4), glow: C(GLOW, 1.1), rays: 4, level: G.level, gain: 1.0, pulse: 14 })));
  const ana = anamorphicFlare({ width: radius * 4.5, height: 0.05, core: CORE, mid: GLOW, level: G.level, intensity: 0.8 });
  group.add(ana);

  // ---- sparks streaming back --------------------------------------------------------------
  const spark = C('#cfe0ff', 1.8);
  group.add(
    particleQuads(
      36,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(4.1)).mul(1.2).add(2.0)).add(seed.mul(9.0)));
        const a = seed.mul(TAU * 7.0).add(uTime.mul(3.0));
        const r = fract(seed.mul(13.1)).mul(1.1).add(0.3).mul(radius).mul(life.mul(0.8).add(1.0));
        return { pos: vec3(cos(a).mul(r), sin(a).mul(r), life.mul(-L * 1.15)), size: fract(seed.mul(8.3)).mul(0.03).add(0.03), life };
      },
      (puv, seed, life) => vec4(spark.mul(shapes.diamond(puv, 1.0)).mul(float(1.0).sub(life)).mul(sin(uTime.mul(30.0).add(seed.mul(60.0))).mul(0.4).add(0.7)).mul(G.level), 1.0)
    )
  );

  function update(t) {
    const key = Math.floor(t * 18);
    if (key !== lastKey) {
      lastKey = key;
      rebuild(key);
    }
    if (camera) bolts.update(list, camera);
    chips.forEach((c, i) => {
      const a = c.a + t * c.sp;
      c.m.position.set(Math.cos(a) * c.r, Math.sin(a) * c.r, c.z + Math.sin(t * 2 + c.ph) * 0.05);
      c.m.rotation.set(t * 3 + i, t * 2.2, c.ph);
    });
  }
  rebuild(0);

  return { group, update };
}

/** Lightning strike on the target: sky bolt + re-strikes, floor arcs, cracks. */
export function createStormImpact({ radius = 0.75, height = 6.0 } = {}) {
  const group = new THREE.Group();
  const bolts = boltBatch(9, 33, { core: C(CORE, 1.5), glow: C(GLOW, 1.1), level: G.level, gain: 1.0 });
  group.add(bolts);
  const list = [];
  let lastKey = -1;
  const strikeT = [0.0, 0.22, 0.5];

  const rebuild = (key, age) => {
    const rnd = rand(key * 0.53 + 0.29);
    list.length = 0;
    // sky bolt (bright on each re-strike)
    let strike = 0;
    for (const s of strikeT) if (age >= s) strike = Math.max(strike, Math.exp(-(age - s) * 9));
    if (strike > 0.02) {
      const top = V((rnd() - 0.5) * 1.6, height, (rnd() - 0.5) * 1.2);
      list.push({ pts: lightningPath(top, V(0, 0.02, 0), rnd, { depth: 5, disp: 0.16, up: V(0, 0, 1) }), w: 0.075, bright: 1.6 * strike, taper: false });
      // a branch off the main bolt
      const mid = V(top.x * 0.5, height * 0.45, top.z * 0.5);
      list.push({ pts: lightningPath(mid, V(mid.x + (rnd() - 0.5) * 2, 0.6 + rnd(), mid.z + (rnd() - 0.5) * 2), rnd, { depth: 4, disp: 0.25 }), w: 0.03, bright: 0.9 * strike });
    }
    // arcs crawling over the floor
    const n = 6;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rnd() * 0.6;
      const r = radius * (1.6 + rnd() * 1.0);
      list.push({ pts: lightningPath(V(Math.cos(a) * 0.15, 0.04, Math.sin(a) * 0.15), V(Math.cos(a) * r, 0.04, Math.sin(a) * r), rnd, { depth: 4, disp: 0.3, up: V(0, 1, 0) }), w: 0.022, bright: 0.85 });
    }
  };

  // flash at the strike point
  const flareMesh = billboard([0, 1.0, 0], 3.0, flareShade({ core: C(CORE, 1.4), glow: C(GLOW, 1.0), rays: 4, level: G.level.mul(uFlash), gain: 1.2 }));
  group.add(flareMesh);
  group.add(crackSeal(radius * 2.8, { hot: C('#d6e6ff', 1.0), glow: C('#2f6cff', 1.0), branches: 11 }));

  function update(t, state) {
    const key = Math.floor(t * 16);
    if (key !== lastKey || state.age < 0.6) {
      lastKey = key;
      rebuild(key + Math.floor(state.age * 60) * 0.001, state.age);
    }
    if (camera) bolts.update(list, camera);
  }
  return { group, update };
}

/** Strike kit (see common.js). */
export const stormKit = {
  palette: { light: '#5a8cff', hot: '#e8f0ff', mid: '#6aa0ff', deep: '#1b3aa8', flash: '#7aa8ff', rim: '#4d84ff' },
  trail: [
    { name: 'storm.sparks', shape: 'STREAK', gravity: [0, -2.5, 0], drag: 1.4, turbulence: 0.4, rate: 110, burst: 70, size: 0.07, speed: 2.2, spread: 1.2, life: 0.45, spin: 0, burstSpeed: 5.5, tint: ['#e8f0ff', '#6aa0ff'] },
    { name: 'storm.chips', shape: 'CHIP', gravity: [0, -6.0, 0], drag: 0.6, turbulence: 0.1, rate: 18, burst: 18, size: 0.08, speed: 1.4, spread: 0.8, life: 0.9, spin: 7, burstSpeed: 3.6, tint: ['#8a92a6'] }
  ],
  createWrap: () => createStormWrap(),
  createImpact: () => createStormImpact()
};

