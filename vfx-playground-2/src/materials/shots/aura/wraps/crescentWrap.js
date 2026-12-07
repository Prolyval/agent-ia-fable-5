import * as THREE from 'three';
import { float, vec2, vec3, vec4, exp, abs, fract, floor, sin, cos, step, mix, smoothstep, uv } from 'three/tsl';
import { uTime, aaLine, particleQuads, shapes, C, arcGeo } from '../tsl.js';
import { G, sigil, stoneMaterial } from '../AuraCore.js';
import { slashMaterial, trailMaterial, ruinColumn, ruinArchFrag } from '../auras/t01_crescent.js';
import { billboard, flareShade, TAU } from '../fx.js';
import { uGrow, uFlash } from './common.js';

/* --------------------------------------------------------------------------
 * Silver Crescent — attack particles (aura T1)
 *
 *   createCrescentWrap()    two silver crescent slashes (anime stepped bands,
 *                           jagged teeth) spin around the attack like a buzz
 *                           blade, thin trailing arcs whirl behind it, tiny
 *                           ruin fragments tumble in its wake, shards glint.
 *   createCrescentImpact()  two giant crescents slash through the target in
 *                           an X, drawn tip-first, over the T1 clock-dial ring.
 *
 * Local frame of the wrap: head at the origin, travel along +Z.
 * -------------------------------------------------------------------------- */

const D = Math.PI / 180;
const CORE = '#f4f8ff';
const MID = '#86a6ff';
const EDGE = '#2440d8';

/** Slash material whose strip is drawn from start to tip as `reveal` goes 0 → 1. */
function revealSlash(opts, reveal) {
  const m = slashMaterial(opts);
  const base = m.fragmentNode;
  const s = uv().y;
  const front = reveal.mul(1.15);
  const mask = smoothstep(front, front.sub(0.1), s).mul(smoothstep(front.sub(1.0), front.sub(0.55), s));
  m.fragmentNode = vec4(base.xyz.mul(mask), 1.0);
  return m;
}

export function createCrescentWrap({ radius = 0.36, length: L = 1.8 } = {}) {
  const group = new THREE.Group();
  const core = C(CORE, 1.7);
  const mid = C(MID, 0.95);
  const edge = C(EDGE, 0.5);

  // two crescents spinning around the travel axis
  const blade = new THREE.Group();
  group.add(blade);
  const wIn = (s) => 0.2 * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.15 + 0.04)), 0.65) * (1.1 - 0.8 * s) + 0.006;
  for (let i = 0; i < 2; i++) {
    const a0 = i * 180;
    const m = new THREE.Mesh(
      arcGeo({ r: (s) => radius * (1.5 + 0.15 * Math.sin(s * Math.PI)), a0: (a0 + 150) * D, a1: a0 * D, w: wIn, w2: (s) => wIn(s) * 0.3, segs: 80 }),
      slashMaterial({ core, mid, edge, teeth: 14, teethDepth: 0.55, speed: 2.2, len: 3, seed: 1.3 + i * 4.1, gain: 1.0 })
    );
    blade.add(m);
  }

  // thin arcs whirling behind
  const arcs = [];
  for (let i = 0; i < 3; i++) {
    const g = new THREE.Group();
    g.position.z = -0.35 - i * 0.4;
    g.add(new THREE.Mesh(arcGeo({ r: radius * (1.7 + i * 0.35), a0: (i * 120) * D, a1: (i * 120 + 110) * D, w: () => 0.012, segs: 50 }), trailMaterial({ col: C('#cfe0ff', 2.2), gain: 1.1 - i * 0.25 })));
    group.add(g);
    arcs.push(g);
  }

  // tiny ruin fragments tumbling in the wake
  const rmat = stoneMaterial({ local: true, tint: '#a9adb8', under: 0.55, crackGlow: 0.35 });
  const ruins = [ruinColumn(rmat), ruinArchFrag(rmat), ruinColumn(rmat)];
  ruins.forEach((o, i) => {
    o.scale.setScalar(0.07 + i * 0.01);
    group.add(o);
  });

  // head flare + silver shards
  group.add(billboard([0, 0, 0], radius * 2.6, flareShade({ core: C(CORE, 1.3), glow: C(MID, 1.0), rays: 4, level: G.level, gain: 0.6, pulse: 9 })));
  const shard = C('#d8e6ff', 1.8);
  group.add(
    particleQuads(
      36,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(4.1)).mul(0.7).add(1.2)).add(seed.mul(9.0)));
        const a = seed.mul(TAU * 7.0).add(uTime.mul(4.0));
        const r = fract(seed.mul(13.7)).mul(1.0).add(0.8).mul(radius);
        return { pos: vec3(cos(a).mul(r), sin(a).mul(r), life.mul(-L)), size: fract(seed.mul(3.1)).mul(0.05).add(0.05), stretch: vec2(0.32, 1.0), rot: a, life };
      },
      (puv, seed, life) => vec4(shard.mul(shapes.diamond(puv, 1.2)).mul(float(1.0).sub(life)).mul(G.level), 1.0)
    )
  );

  function update(t) {
    blade.rotation.z = -t * 14.0;
    arcs.forEach((g, i) => (g.rotation.z = -t * (9 - i * 2)));
    ruins.forEach((o, i) => {
      const a = t * 2.5 + i * 2.1;
      o.position.set(Math.cos(a) * radius * 1.9, Math.sin(a) * radius * 1.9, -0.5 - i * 0.45);
      o.rotation.set(t * 2 + i, t * 1.4, i);
    });
  }
  return { group, update };
}

/** X of giant crescents through the target over the clock-dial ring. */
export function createCrescentImpact({ radius = 0.75 } = {}) {
  const group = new THREE.Group();
  const core = C(CORE, 1.25);
  const mid = C(MID, 0.8);
  const edge = C(EDGE, 0.45);
  const wIn = (s) => 0.42 * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.15 + 0.04)), 0.65) * (1.1 - 0.8 * s) + 0.01;
  const slashes = new THREE.Group();
  slashes.position.y = 1.0;
  group.add(slashes);
  for (let i = 0; i < 2; i++) {
    const g = new THREE.Group();
    g.rotation.z = i ? 0.75 : -0.75;
    g.rotation.y = i ? 0.35 : -0.35;
    g.add(
      new THREE.Mesh(
        arcGeo({ r: (s) => 1.45 + 0.12 * Math.sin(s * Math.PI), a0: 200 * D, a1: 20 * D, w: wIn, w2: (s) => wIn(s) * 0.3, segs: 120 }),
        revealSlash({ core, mid, edge, teeth: 22, teethDepth: 0.6, speed: 1.4, len: 5, seed: 2.7 + i * 3.3, gain: 0.62 }, i ? uGrow.mul(1.1).sub(0.1).max(0.0) : uGrow)
      )
    );
    slashes.add(g);
  }
  group.add(billboard([0, 1.0, 0], 2.6, flareShade({ core: C(CORE, 1.4), glow: C(MID, 1.0), rays: 4, level: G.level.mul(uFlash), gain: 0.6 })));

  // clock-dial ring (the T1 floor), drawn around by uGrow
  const ringCol = C('#cfe0ff', 1.0);
  const R = radius * 3.0;
  group.add(
    sigil(R, (p, r0, a) => {
      const r = r0.mul(8.4 / R);
      const N = 60;
      const aa = a.add(uTime.mul(0.3));
      const drawn = step(fract(a.div(TAU).add(0.25)), uGrow);
      const fa = fract(aa.div(TAU).mul(N));
      const arcD = fa.sub(0.5).mul(TAU / N).mul(r);
      const idx = floor(aa.div(TAU).mul(N));
      const long = float(1.0).sub(step(0.1, fract(idx.div(5.0).add(0.01))));
      const ticks = aaLine(arcD, 0.06).mul(step(5.75, r)).mul(float(1.0).sub(step(mix(6.45, 7.05, long), r)));
      const r1 = aaLine(r.sub(5.35), 0.1);
      const r2 = aaLine(r.sub(7.45), 0.09);
      const halo = exp(abs(r.sub(5.35)).mul(-2.2)).mul(0.25);
      return ringCol.mul(r1.mul(1.5).add(r2.mul(1.3)).add(ticks.mul(1.0)).add(halo)).mul(drawn).mul(0.75);
    })
  );

  function update(t, state) {
    slashes.rotation.y = 0.15 * Math.sin(t * 2.0);
    slashes.scale.setScalar(1 + 0.08 * (state.flash ?? 0));
  }
  return { group, update };
}

/** Strike kit (see common.js). */
export const crescentKit = {
  palette: { light: '#a8c0ff', hot: '#f4f8ff', mid: '#86a6ff', deep: '#2440d8', flash: '#cfe0ff', rim: '#9fb8ff' },
  trail: [
    { name: 'crescent.shards', shape: 'STREAK', gravity: [0, -1.5, 0], drag: 1.4, turbulence: 0.3, rate: 90, burst: 70, size: 0.07, speed: 1.8, spread: 1.0, life: 0.55, spin: 0, burstSpeed: 5.0, tint: ['#f4f8ff', '#a8c0ff'] },
    { name: 'crescent.rubble', shape: 'CHIP', gravity: [0, -6.0, 0], drag: 0.5, turbulence: 0.1, rate: 14, burst: 16, size: 0.08, speed: 1.0, spread: 0.8, life: 0.9, spin: 6, burstSpeed: 3.0, tint: ['#9aa0ae'] }
  ],
  createWrap: () => createCrescentWrap(),
  createImpact: () => createCrescentImpact()
};
