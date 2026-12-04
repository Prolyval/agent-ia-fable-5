import * as THREE from 'three';
import { float, vec2, vec3, vec4, exp, fract, sin, cos, smoothstep } from 'three/tsl';
import { uTime, aaLine, particleQuads, shapes, C } from '../tsl.js';
import { G, sigil, crystalMaterial } from '../AuraCore.js';
import { slashMaterial, trailMaterial } from '../auras/t01_crescent.js';
import { helix } from '../auras/t06_emerald_cyclone.js';
import { bipyramid, TAU } from '../fx.js';
import { uGrow } from './common.js';

/* --------------------------------------------------------------------------
 * Emerald Cyclone — attack particles (aura T6)
 *
 *   createCycloneWrap()    a small tornado drills along the attack: three
 *                          jagged emerald slash ribbons spiral out behind it,
 *                          two thin wind streaks, bipyramid crystals orbit,
 *                          leaves of light are flung out.
 *   createCycloneImpact()  a tornado spins up around the target (the T6
 *                          ribbons, shrunk), crystals ride it up, concentric
 *                          swirl rings turn on the floor.
 *
 * Local frame of the wrap: head at the origin, travel along +Z.
 * -------------------------------------------------------------------------- */

const CORE = '#c8ffd9';
const MID = '#22d86a';
const EDGE = '#047a3c';
const crysMat = () => crystalMaterial({ deep: '#03502a', light: '#3cf08a', core: '#c9ffdc', glow: 1.0 });

/** The T6 ribbons around +Y (y0 → y1); `rot` turns +Y into the wanted axis. */
function cyclone({ r0, r1, h, w, turns = 1.2, ribbons = 3, gain = 0.7, streaks = 2 }) {
  const g = new THREE.Group();
  const core = C(CORE, 1.45);
  const mid = C(MID, 0.85);
  const edge = C(EDGE, 0.6);
  const W = (s) => w * (0.2 + Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.05)), 0.8) * (0.55 + 0.45 * s));
  for (let i = 0; i < ribbons; i++) {
    g.add(
      new THREE.Mesh(
        helix({ a0: (i / ribbons) * TAU, turns, r0, r1, y0: 0, y1: h * (1 - i * 0.06), w: W, segs: 120 }),
        slashMaterial({ core, mid, edge, teeth: 18, teethDepth: 0.55, speed: 2.4, len: 4, seed: i * 2.3, gain, hot: 0.72 })
      )
    );
  }
  for (let i = 0; i < streaks; i++) {
    g.add(new THREE.Mesh(helix({ a0: i * 2.1 + 0.6, turns: 0.6, r0: r0 * 1.2, r1: r1 * 1.15, y0: h * 0.1, y1: h * 0.8, w: () => w * 0.05, segs: 60 }), trailMaterial({ col: C('#c8ffd8', 1.8), gain: 0.9 })));
  }
  return g;
}

export function createCycloneWrap({ radius = 0.36, length: L = 1.8 } = {}) {
  const group = new THREE.Group();
  const spin = cyclone({ r0: radius * 0.35, r1: radius * 1.6, h: L, w: 0.16 });
  const axis = new THREE.Group();
  axis.rotation.x = -Math.PI / 2; //  tornado +Y → -Z (behind the head)
  axis.add(spin);
  group.add(axis);

  // orbiting crystals
  const cm = crysMat();
  const geo = bipyramid(6, 2.0, 0.42, 1.4);
  const crystals = [0, 1, 2, 3].map((i) => {
    const m = new THREE.Mesh(geo, cm);
    m.scale.setScalar(0.06 + (i % 2) * 0.02);
    group.add(m);
    return m;
  });

  // leaves of light flung out of the vortex
  const flake = C('#a9ffc4', 1.7);
  group.add(
    particleQuads(
      40,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(3.1)).mul(0.6).add(1.1)).add(seed.mul(9.0)));
        const a = seed.mul(TAU * 5.0).sub(uTime.mul(8.0)).sub(life.mul(3.0));
        const r = life.mul(1.4).add(0.5).mul(radius).add(fract(seed.mul(7.7)).mul(0.1));
        return { pos: vec3(cos(a).mul(r), sin(a).mul(r), life.mul(-L * 0.9)), size: fract(seed.mul(5.3)).mul(0.05).add(0.05), stretch: vec2(0.35, 1.0), rot: a, life };
      },
      (puv, seed, life) => vec4(flake.mul(shapes.diamond(puv, 1.0)).mul(smoothstep(0.0, 0.1, life).mul(float(1.0).sub(smoothstep(0.7, 1.0, life)))).mul(G.level), 1.0)
    )
  );

  function update(t) {
    spin.rotation.y = -t * 12.0;
    crystals.forEach((m, i) => {
      const a = -t * 6.0 + (i / 4) * TAU;
      const r = radius * (1.3 + 0.3 * (i % 2));
      m.position.set(Math.cos(a) * r, Math.sin(a) * r, -0.25 - i * 0.25);
      m.rotation.set(t * 4 + i, t * 3, 0.4);
    });
  }
  return { group, update };
}

/** A tornado spins up around the target. */
export function createCycloneImpact({ radius = 0.75 } = {}) {
  const group = new THREE.Group();
  const spin = cyclone({ r0: radius * 0.7, r1: radius * 1.9, h: 3.0, w: 0.42, turns: 1.3, gain: 0.62, streaks: 3 });
  group.add(spin);

  const cm = crysMat();
  const geo = bipyramid(6, 2.0, 0.42, 1.4);
  const crystals = [];
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(geo, cm);
    m.scale.setScalar(0.1 + (i % 3) * 0.03);
    group.add(m);
    crystals.push({ m, a: (i / 6) * TAU, y: 0.4 + (i % 3) * 0.7 });
  }

  // concentric swirl rings (T6 floor), spreading with uGrow
  const swCol = C('#c3ffd9', 1.0);
  const swGlow = C('#0fbf5c', 1.0);
  const S = radius * 3.0;
  group.add(
    sigil(S, (p, r0, a) => {
      const r = r0.mul(9.0 / S).div(uGrow.max(0.05));
      let acc = float(0.0);
      [2.3, 3.5, 4.7, 5.9, 7.1, 8.1].forEach((R, i) => {
        const dir = i % 2 ? 1 : -1;
        const aa = a.add(uTime.mul((1.4 * dir) / (1 + i * 0.3))).add(r.mul(0.25));
        const gaps = smoothstep(0.15, 0.25, fract(aa.div(TAU).mul(2 + (i % 3))));
        acc = acc.add(aaLine(r.sub(R), 0.08 + 0.02 * (i % 2)).mul(gaps).mul(1.0 - i * 0.07));
      });
      const arms = aaLine(fract(r.mul(0.18).sub(a.div(TAU)).sub(uTime.mul(0.6)).mul(3.0)).sub(0.5), 0.06).mul(smoothstep(1.5, 3.0, r)).mul(0.55);
      const halo = exp(r.mul(r).mul(-0.04)).mul(0.25);
      return swCol.mul(acc.mul(1.8).add(arms)).add(swGlow.mul(halo.add(acc.mul(0.3))));
    })
  );

  const ss = (a, b, x) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };
  function update(t, state) {
    const age = state.age;
    const up = ss(0.0, 0.35, age);
    const die = ss(1.3, 2.1, age);
    spin.rotation.y = -t * 7.0;
    spin.scale.set(0.7 + 0.3 * up + 0.4 * die, Math.max(0.02, up * (1 - 0.5 * die)), 0.7 + 0.3 * up + 0.4 * die);
    crystals.forEach((Cr, i) => {
      const a = Cr.a - t * 5.0;
      const r = radius * (1.1 + 0.5 * up + 0.6 * die);
      Cr.m.visible = age > 0.05 && die < 0.9;
      Cr.m.position.set(Math.cos(a) * r, (Cr.y + 0.8 * die) * up, Math.sin(a) * r);
      Cr.m.rotation.set(t * 3 + i, t * 2, 0.4);
    });
  }
  return { group, update };
}

/** Strike kit (see common.js). */
export const cycloneKit = {
  palette: { light: '#3dff90', hot: '#c8ffd9', mid: '#22d86a', deep: '#047a3c', flash: '#4dffa0', rim: '#34ff8c' },
  trail: [
    { name: 'cyclone.leaves', shape: 'LEAF', gravity: [0, 0.6, 0], drag: 1.4, turbulence: 1.4, rate: 80, burst: 60, size: 0.12, speed: 1.0, spread: 1.0, life: 0.9, spin: 10, burstSpeed: 3.4, tint: ['#c8ffd9', '#3dff90'] },
    { name: 'cyclone.wind', shape: 'STREAK', gravity: [0, 0.0, 0], drag: 1.8, turbulence: 0.8, rate: 60, burst: 50, size: 0.06, speed: 2.0, spread: 1.2, life: 0.5, spin: 0, burstSpeed: 4.5, tint: ['#e6ffee'] }
  ],
  createWrap: () => createCycloneWrap(),
  createImpact: () => createCycloneImpact()
};
