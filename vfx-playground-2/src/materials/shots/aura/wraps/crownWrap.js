import * as THREE from 'three';
import { float, vec2, vec3, vec4, abs, fract, sin, cos, max, step, smoothstep } from 'three/tsl';
import { uTime, aaLine, particleQuads, shapes, C, arcGeo } from '../tsl.js';
import { G, sigil, crystalMaterial } from '../AuraCore.js';
import { slashMaterial, trailMaterial } from '../auras/t01_crescent.js';
import { bladeCrystal, billboard, flareShade, rot, TAU } from '../fx.js';
import { coreOrb, anamorphicFlare } from '../horizon.js';
import { auraValue, uGrow, uFlash } from './common.js';

/* --------------------------------------------------------------------------
 * Supernova Crown — attack particles (aura T10)
 *
 *   createCrownWrap()    a crown of six sapphire blade crystals spins around
 *                        the attack, points forward; two crescent slashes and
 *                        a thin arc ring turn around a white supernova core;
 *                        diamond shards stream back.
 *   createCrownImpact()  seven crystal blades rain down and stab the floor in
 *                        a ring around the target, a supernova flares at its
 *                        chest with an anamorphic streak, a star magic circle
 *                        burns underneath.
 *
 * Local frame of the wrap: head at the origin, travel along +Z.
 * -------------------------------------------------------------------------- */

const D = Math.PI / 180;
const spikeMat = () => crystalMaterial({ deep: '#08208a', light: '#3a7cff', core: '#9cc4ff', glow: 1.05 });
const insetMat = () => crystalMaterial({ deep: '#7fb6ff', light: '#ffffff', core: '#ffffff', glow: 1.6 });

export function createCrownWrap({ radius = 0.36, length: L = 1.8 } = {}) {
  const group = new THREE.Group();

  // crown of blade crystals, pointing forward and splayed outward
  const crown = new THREE.Group();
  group.add(crown);
  const sMat = spikeMat();
  const iMat = insetMat();
  const blade = bladeCrystal(0.85, 0.1, 0.065, 0.72);
  const inset = new THREE.OctahedronGeometry(0.035, 0);
  for (let i = 0; i < 6; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i / 6) * TAU;
    crown.add(arm);
    const piv = new THREE.Group();
    piv.position.y = radius * 0.95;
    piv.rotation.x = Math.PI / 2 - 0.42; //   blade +Y → forward (+Z), tilted outward
    arm.add(piv);
    piv.add(new THREE.Mesh(blade, sMat));
    const ins = new THREE.Mesh(inset, iMat);
    ins.position.set(0, 0.1, 0.045);
    ins.scale.set(0.8, 1.4, 0.6);
    piv.add(ins);
  }

  // crescent slashes + arc ring turning around the core (plane ⟂ travel)
  const halo = new THREE.Group();
  group.add(halo);
  const bCore = C('#f2f8ff', 1.6);
  const bMid = C('#69a6ff', 0.95);
  const bEdge = C('#1438c8', 0.5);
  for (let i = 0; i < 2; i++) {
    const a0 = i * 180 + 20;
    const wf = (s) => 0.16 * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.1 + 0.02)), 0.7) * (1.1 - 0.7 * s) + 0.005;
    halo.add(
      new THREE.Mesh(
        arcGeo({ r: (s) => radius * 1.55 + 0.04 * Math.sin(s * Math.PI), a0: (a0 + 110) * D, a1: a0 * D, w: wf, w2: (s) => wf(s) * 0.3, segs: 60 }),
        slashMaterial({ core: bCore, mid: bMid, edge: bEdge, teeth: 10, teethDepth: 0.45, speed: 1.6, len: 2, seed: i * 1.9, gain: 0.9, hot: 0.68 })
      )
    );
  }
  const ringMat = trailMaterial({ col: C('#cfe2ff', 1.8), dash: 6, speed: 2.0, gain: 1.0 });
  halo.add(new THREE.Mesh(arcGeo({ r: radius * 1.15, a0: 0, a1: TAU, w: () => 0.012, segs: 120 }), ringMat));
  halo.position.z = -0.05;

  // supernova core
  group.add(coreOrb({ scale: radius * 1.5, core: '#ffffff', mid: '#6aa8ff', deep: '#1a3bd0', level: G.level, intensity: 0.6, rays: 0.9 }));
  group.add(billboard([0, 0, 0], radius * 2.8, flareShade({ core: C('#ffffff', 1.4), glow: C('#3f7dff', 1.1), rays: 8, level: G.level, gain: 0.45, pulse: 7 })));

  // diamond shards streaming back
  const shard = C('#bcd8ff', 1.8);
  group.add(
    particleQuads(
      40,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(3.9)).mul(0.7).add(1.2)).add(seed.mul(11.0)));
        const a = seed.mul(TAU * 13.0).add(uTime.mul(1.5));
        const r = fract(seed.mul(5.5)).mul(1.0).add(0.7).mul(radius).mul(life.mul(0.8).add(1.0));
        return { pos: vec3(cos(a).mul(r), sin(a).mul(r), life.mul(-L)), size: fract(seed.mul(7.1)).mul(0.05).add(0.05), stretch: vec2(0.4, 1.0), rot: a.sub(Math.PI / 2), life };
      },
      (puv, seed, life) => vec4(shard.mul(shapes.diamond(puv, 1.2)).mul(smoothstep(0.0, 0.08, life).mul(float(1.0).sub(smoothstep(0.55, 1.0, life)))).mul(G.level), 1.0)
    )
  );

  function update(t) {
    crown.rotation.z = t * 4.0;
    halo.rotation.z = -t * 6.0;
  }
  return { group, update };
}

/** Blade rain around the target, supernova flare, star circle. */
export function createCrownImpact({ radius = 0.75 } = {}) {
  const group = new THREE.Group();
  const uNova = auraValue('nova', 0);

  // seven blades dropping from the sky into a ring
  const sMat = spikeMat();
  const blade = bladeCrystal(1.1, 0.12, 0.08, 0.3); //  long point down
  const blades = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + 0.3;
    const m = new THREE.Mesh(blade, sMat);
    m.rotation.order = 'YXZ';
    blades.push({ m, a, delay: i * 0.035 });
    group.add(m);
  }

  // supernova at the chest
  const nova = new THREE.Group();
  nova.position.y = 1.05;
  group.add(nova);
  nova.add(coreOrb({ scale: 1.6, core: '#ffffff', mid: '#6aa8ff', deep: '#1a3bd0', level: G.level.mul(uNova), intensity: 1.2, rays: 1.0 }));
  nova.add(billboard([0, 0, 0], 3.4, flareShade({ core: C('#ffffff', 1.4), glow: C('#3f7dff', 1.0), rays: 8, level: G.level.mul(uFlash), gain: 1.2 })));
  nova.add(anamorphicFlare({ width: 4.5, height: 0.12, core: '#f2f8ff', mid: '#3f7dff', level: G.level.mul(uNova), intensity: 1.0 }));

  // star magic circle (the T10 floor, tightened) drawn by uGrow
  const mW = C('#e2eeff', 1.0);
  const mB = C('#2f6cff', 1.0);
  const R = radius * 3.0;
  group.add(
    sigil(R, (p0, r0, a) => {
      const k = 9.6 / R;
      const q = rot(p0.mul(k), uTime.mul(0.4));
      const r = r0.mul(k);
      const show = smoothstep(r.sub(0.5), r, uGrow.mul(9.0));
      const sq = (v) => max(abs(v.x), abs(v.y));
      const starL = aaLine(sq(q).sub(4.6), 0.07).add(aaLine(sq(rot(q, Math.PI / 4)).sub(4.6), 0.07)).mul(step(r, 6.6));
      const rings = aaLine(r.sub(6.55), 0.1).mul(1.4).add(aaLine(r.sub(7.3), 0.06)).add(aaLine(r.sub(8.7), 0.08)).add(aaLine(r.sub(3.1), 0.05));
      const glyph = aaLine(fract(a.div(TAU).mul(36.0)).sub(0.5).mul(r).mul(TAU / 36), 0.05).mul(step(7.4, r)).mul(float(1.0).sub(step(8.5, r)));
      return mW.mul(starL.add(rings).add(glyph.mul(0.7)).mul(1.5)).add(mB.mul(starL.add(rings).mul(0.6))).mul(show);
    })
  );

  const ss = (a, b, x) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };
  function update(t, state) {
    const age = state.age;
    for (const B of blades) {
      const u = ss(0, 0.22, age - B.delay);
      const r = radius * 1.35;
      // falls from 3.4 m, lands tip-first tilted toward the target
      B.m.position.set(Math.cos(B.a) * r, 3.4 * (1 - u) + 0.32, Math.sin(B.a) * r);
      B.m.rotation.set(0.0, -B.a, 0.0);
      B.m.rotateZ(-0.35); //        lean the top outward
      B.m.visible = age > B.delay - 0.02;
      // sink back into the ground at the end
      B.m.position.y -= 1.2 * ss(1.3, 2.1, age);
    }
    state.nova = age > 0.28 ? Math.exp(-(age - 0.28) * 2.6) * 1.5 : 0;
    nova.scale.setScalar(0.5 + 1.3 * ss(0.28, 0.6, age));
  }
  return { group, update };
}

/** Strike kit (see common.js). */
export const crownKit = {
  palette: { light: '#6a9cff', hot: '#f2f8ff', mid: '#69a6ff', deep: '#1438c8', flash: '#bcd6ff', rim: '#4f8dff' },
  trail: [
    { name: 'crown.shards', shape: 'STREAK', gravity: [0, -1.0, 0], drag: 1.6, turbulence: 0.3, rate: 100, burst: 80, size: 0.07, speed: 1.6, spread: 1.0, life: 0.6, spin: 0, burstSpeed: 5.0, tint: ['#f2f8ff', '#9cc0ff'] },
    { name: 'crown.stars', shape: 'SOFT', gravity: [0, 0.3, 0], drag: 2.0, turbulence: 0.6, rate: 60, burst: 50, size: 0.05, speed: 0.4, spread: 1.0, life: 1.0, spin: 0, burstSpeed: 2.4, tint: ['#ffffff', '#6a9cff'] }
  ],
  createWrap: () => createCrownWrap(),
  createImpact: () => createCrownImpact()
};
