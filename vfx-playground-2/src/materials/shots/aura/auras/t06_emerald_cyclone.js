import * as THREE from 'three';
import { float, vec2, vec3, vec4, exp, abs, fract, floor, sin, atan, length, smoothstep, max, min, step, mix, pow } from 'three/tsl';
import { uTime, aaLine, particleQuads, shapes, C, stripGeo } from '../tsl.js';
import { G, sigil, crystalMaterial } from '../AuraCore.js';
import { slashMaterial, trailMaterial } from './t01_crescent.js';
import { bipyramid, TAU } from '../fx.js';

/* T6 · Cyclone d'émeraude
 *   three jagged slash ribbons spiralling up around the golem like a tornado,
 *   thin wind streaks, orbiting bipyramid crystals and concentric swirl rings. */

export function helix({ a0, turns, r0, r1, y0, y1, w, segs = 260 }) {
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  const p2 = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const side = new THREE.Vector3();
  const at = (s, out) => {
    const a = a0 + s * turns * TAU;
    const r = r0 + (r1 - r0) * Math.pow(s, 1.25);
    return out.set(Math.cos(a) * r, y0 + (y1 - y0) * s, Math.sin(a) * r);
  };
  return stripGeo((s) => {
    at(s, p);
    at(Math.min(1, s + 0.002), p2);
    tan.subVectors(p2, p).normalize();
    // side: vertical, made perpendicular to the path, leaning outward a little
    side.copy(up).addScaledVector(tan, -up.dot(tan));
    side.addScaledVector(new THREE.Vector3(p.x, 0, p.z).normalize(), 0.35).normalize();
    return { p, side, w: w(s), w2: w(s) * 0.35 };
  }, segs);
}

export function createEmeraldCyclone() {
  const group = new THREE.Group();
  const spin = new THREE.Group();
  group.add(spin);

  const core = C('#c8ffd9', 1.45);
  const mid = C('#22d86a', 0.85);
  const edge = C('#047a3c', 0.6);

  const W = (s) => 0.2 + 1.0 * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.05)), 0.8) * (0.55 + 0.45 * s);
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(
      helix({ a0: (i / 3) * TAU, turns: 1.2, r0: 3.3, r1: 7.0, y0: 0.2 + i * 0.4, y1: 11.5 - i * 0.6, w: W }),
      slashMaterial({ core, mid, edge, teeth: 34, teethDepth: 0.55, speed: 1.3, len: 6, seed: i * 2.3, gain: 0.62, hot: 0.72 })
    );
    spin.add(m);
  }
  // inner tighter ribbons
  for (let i = 0; i < 2; i++) {
    const m = new THREE.Mesh(
      helix({ a0: (i / 2) * TAU + 0.8, turns: 0.9, r0: 2.9, r1: 4.2, y0: 0.4, y1: 8.0, w: (s) => W(s) * 0.4 }),
      slashMaterial({ core, mid, edge, teeth: 22, teethDepth: 0.45, speed: 1.8, len: 4, seed: 9 + i, gain: 0.4 })
    );
    spin.add(m);
  }
  // wind streaks
  const streak = C('#c8ffd8', 1.8);
  for (let i = 0; i < 6; i++) {
    const m = new THREE.Mesh(
      helix({ a0: i * 1.1, turns: 0.55, r0: 3.4 + i * 0.5, r1: 4.8 + i * 0.55, y0: 1 + i * 1.4, y1: 3 + i * 1.6, w: () => 0.05, segs: 90 }),
      trailMaterial({ col: streak, gain: 0.9 })
    );
    spin.add(m);
  }

  // bipyramid crystals
  const crysMat = crystalMaterial({ deep: '#03502a', light: '#3cf08a', core: '#c9ffdc', glow: 1.0 });
  const geo = bipyramid(6, 2.0, 0.42, 1.4);
  const crystals = [];
  const rnd = (i) => {
    const x = Math.sin(i * 78.233 + 2.1) * 43758.5453;
    return x - Math.floor(x);
  };
  for (let i = 0; i < 10; i++) {
    const m = new THREE.Mesh(geo, crysMat);
    const s = 0.55 + rnd(i) * 0.6;
    m.scale.setScalar(s);
    crystals.push({ m, a: (i / 10) * TAU, r: 5.2 + rnd(i + 3) * 2.2, y: 1.5 + rnd(i + 5) * 9, sp: 0.35 + rnd(i + 7) * 0.3, ph: rnd(i + 1) * TAU });
    group.add(m);
  }
  for (const s of [-1, 1]) {
    const m = new THREE.Mesh(bipyramid(6, 3.4, 0.7, 2.4), crysMat);
    m.position.set(s * 7.4, 2.2, 0.5);
    m.rotation.z = -s * 0.15;
    m.userData.big = s;
    group.add(m);
    crystals.push({ m, big: true, s });
  }

  // leaves of light swept by the wind
  const flake = C('#a9ffc4', 1.6);
  group.add(
    particleQuads(
      80,
      (seed) => {
        const life = fract(uTime.mul(0.12).add(seed.mul(9.0)));
        const a = seed.mul(TAU * 5.0).add(uTime.mul(fract(seed.mul(3.1)).mul(0.6).add(0.9)));
        const r = life.mul(3.5).add(2.5).add(fract(seed.mul(7.7)).mul(1.5));
        return { pos: vec3(a.cos().mul(r), life.mul(12.0), a.sin().mul(r)), size: fract(seed.mul(5.3)).mul(0.18).add(0.1), stretch: vec2(0.35, 1.0), rot: a, life };
      },
      (puv, seed, life) => vec4(flake.mul(shapes.diamond(puv, 1.0)).mul(smoothstep(0.0, 0.1, life).mul(float(1.0).sub(smoothstep(0.7, 1.0, life)))).mul(G.level), 1.0)
    )
  );

  // concentric swirl rings on the floor
  const swCol = C('#c3ffd9', 1.0);
  const swGlow = C('#0fbf5c', 1.0);
  group.add(
    sigil(9.0, (p, r, a) => {
      let acc = float(0.0);
      const radii = [2.3, 3.5, 4.7, 5.9, 7.1, 8.1];
      radii.forEach((R, i) => {
        const dir = i % 2 ? 1 : -1;
        const aa = a.add(uTime.mul(0.35 * dir / (1 + i * 0.3))).add(r.mul(0.25));
        const gaps = smoothstep(0.15, 0.25, fract(aa.div(TAU).mul(2 + (i % 3))));
        acc = acc.add(aaLine(r.sub(R), 0.05 + 0.01 * (i % 2)).mul(gaps).mul(1.0 - i * 0.07));
      });
      const arms = aaLine(fract(r.mul(0.18).sub(a.div(TAU)).sub(uTime.mul(0.15)).mul(3.0)).sub(0.5), 0.05).mul(smoothstep(1.5, 3.0, r)).mul(0.55);
      const halo = exp(r.mul(r).mul(-0.04)).mul(0.25);
      return swCol.mul(acc.mul(1.8).add(arms)).add(swGlow.mul(halo.add(acc.mul(0.3))));
    })
  );

  function update(t) {
    spin.rotation.y = -t * 0.9;
    for (const Cr of crystals) {
      if (Cr.big) {
        Cr.m.position.y = 2.2 + Math.sin(t * 1.1 + Cr.s) * 0.2;
        Cr.m.rotation.y = t * 0.5 * Cr.s;
        continue;
      }
      const a = Cr.a - t * Cr.sp;
      Cr.m.position.set(Math.cos(a) * Cr.r, Cr.y + Math.sin(t * 1.4 + Cr.ph) * 0.35, Math.sin(a) * Cr.r * 0.75);
      Cr.m.rotation.set(0.35 * Math.sin(t + Cr.ph), t * 1.2 + Cr.ph, 0.25);
    }
  }

  return {
    id: 6,
    name: "Cyclone d'émeraude",
    rarity: 'Peu commun',
    group,
    look: { rim: '#34ff8c', floorGlow: 1.2, floorR: 7.5, crack: 0.12, crackCol: '#4dffa0', light: '#3dff90', lightI: 70 },
    update
  };
}
