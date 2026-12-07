import * as THREE from 'three';
import { float, vec2, vec3, vec4, exp, abs, fract, floor, sin, atan, length, smoothstep, max, min, mix, step } from 'three/tsl';
import { snoise } from '../../../../shaders/tsl/noise.js';
import { uTime, aaLine, particleQuads, shapes, C, softCap } from '../tsl.js';
import { G, sigil, crystalMaterial } from '../AuraCore.js';
import { bladeCrystal, bipyramid, glowStripMaterial, lineStrip, decalPlane, sdTriangle, sdHexagon, rot, TAU } from '../fx.js';

/* T2 · Croix d'ivoire
 *   two crossed violet-white crystal blades behind the golem, a glowing triangle
 *   at the crossing, drifting crystal shards, a hexagonal ring of crystal bars on
 *   the floor and violet cracks glowing through the flagstones. */

export function createIvoryCross() {
  const group = new THREE.Group();
  const cross = new THREE.Group();
  cross.position.set(0, 6.9, -1.6);
  group.add(cross);

  const bladeMat = crystalMaterial({ deep: '#3a1c8c', light: '#d9c8ff', core: '#ffffff', glow: 1.05 });
  const glowCore = C('#f4ecff', 1.4);
  const glowCol = C('#8b4dff', 0.9);
  const blades = [];
  for (const s of [-1, 1]) {
    const b = new THREE.Group();
    b.rotation.z = s * 0.74;
    const crystal = new THREE.Mesh(bladeCrystal(13.5, 0.62, 0.22, 0.52), bladeMat);
    b.add(crystal);
    // inner bevel: a slimmer, brighter blade inside
    const inner = new THREE.Mesh(bladeCrystal(12.2, 0.26, 0.3, 0.52), crystalMaterial({ deep: '#8a64ff', light: '#ffffff', core: '#ffffff', glow: 1.5 }));
    b.add(inner);
    // additive glow sheath
    const sheath = new THREE.Mesh(
      lineStrip(new THREE.Vector3(0, -6.6, -0.3), new THREE.Vector3(0, 7.0, -0.3), 1.6, new THREE.Vector3(0, 0, 1), 40, (t) => Math.sin(Math.PI * t) ** 0.6),
      glowStripMaterial({ core: glowCore, glow: glowCol, coreW: 0.14, glowW: 0.6, gain: 0.8, fadeIn: 0.12, fadeOut: 0.12, flow: 3, level: G.level })
    );
    b.add(sheath);
    cross.add(b);
    blades.push(b);
  }

  // triangle sigil at the crossing (outline + inner triangle + a ring)
  const triCol = C('#e6d8ff', 1.0);
  const triGlow = C('#7a3dff', 1.0);
  const tri = decalPlane(7, 7, (p) => {
    const q = rot(p, uTime.mul(0.25));
    const d1 = sdTriangle(q, 1.55);
    const d2 = sdTriangle(rot(q, Math.PI), 0.9);
    const r = length(p);
    const line = aaLine(d1, 0.06).mul(2.2).add(aaLine(d2, 0.035).mul(1.4)).add(aaLine(r.sub(2.15), 0.025).mul(1.0));
    const halo = exp(abs(d1).mul(-5.0)).mul(0.5).add(exp(r.mul(r).mul(-1.2)).mul(0.35));
    const fade = float(1.0).sub(smoothstep(2.6, 3.4, r));
    return triCol.mul(line).add(triGlow.mul(halo)).mul(fade).mul(G.level);
  });
  tri.position.z = 0.5;
  cross.add(tri);

  // floating crystal shards (3D)
  const shardMat = crystalMaterial({ deep: '#3a1890', light: '#b89cff', core: '#d6c6ff', glow: 1.0 });
  const shards = [];
  const shardGeo = bipyramid(4, 1, 0.25);
  const rnd = (i) => { const x = Math.sin(i * 91.7 + 3.1) * 43758.5453; return x - Math.floor(x); };
  for (let i = 0; i < 16; i++) {
    const m = new THREE.Mesh(shardGeo, shardMat);
    const a = (i / 16) * TAU + rnd(i) * 0.4;
    const r = 4.6 + rnd(i + 7) * 3.2;
    const sc = 0.5 + rnd(i + 3) * 0.9;
    m.scale.set(sc, sc * (1.4 + rnd(i + 11)), sc);
    shards.push({ m, a, r, y: 1.2 + rnd(i + 5) * 9.5, sp: 0.25 + rnd(i + 9) * 0.35, ph: rnd(i + 13) * TAU });
    group.add(m);
  }

  // sparkle dust
  const dust = C('#e8dcff', 1.6);
  group.add(
    particleQuads(
      70,
      (seed) => {
        const a = seed.mul(TAU * 11.0).add(uTime.mul(0.12));
        const r = fract(seed.mul(17.3)).mul(6.0).add(2.5);
        const y = fract(seed.mul(5.7).add(uTime.mul(fract(seed.mul(3.3)).mul(0.05).add(0.03)))).mul(12.0);
        return { pos: vec3(a.cos().mul(r), y, a.sin().mul(r).mul(0.7).sub(0.5)), size: fract(seed.mul(9.1)).mul(0.22).add(0.1), rot: float(0.785) };
      },
      (puv, seed) => {
        const tw = sin(uTime.mul(3.0).add(seed.mul(70.0))).mul(0.5).add(0.6);
        return vec4(dust.mul(shapes.star(puv)).mul(tw).mul(G.level), 1.0);
      }
    )
  );

  // hex ring of crystal bars on the floor
  const barMat = crystalMaterial({ deep: '#2e1680', light: '#a88cff', core: '#cdb8ff', glow: 1.0 });
  const bars = new THREE.Group();
  const R = 6.4;
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * TAU + Math.PI / 6;
    const a1 = ((i + 1) / 6) * TAU + Math.PI / 6;
    const p0 = new THREE.Vector3(Math.cos(a0) * R, 0, Math.sin(a0) * R);
    const p1 = new THREE.Vector3(Math.cos(a1) * R, 0, Math.sin(a1) * R);
    for (let k = 0; k < 3; k++) {
      const t = (k + 0.5) / 3;
      const p = p0.clone().lerp(p1, t);
      const bar = new THREE.Mesh(bladeCrystal(2.3 - (k === 1 ? 0 : 0.5), 0.32, 0.28, 0.5), barMat);
      bar.position.set(p.x, 0.25, p.z);
      bar.rotation.set(0, -Math.atan2(p1.z - p0.z, p1.x - p0.x), Math.PI / 2 + (k - 1) * 0.12);
      bars.add(bar);
    }
  }
  group.add(bars);

  const hexCol = C('#d8c6ff', 1.0);
  const hexGlow = C('#7b3cff', 1.0);
  group.add(
    sigil(9.0, (p) => {
      const q = rot(p, Math.PI / 6);
      const h1 = sdHexagon(q, 5.55);
      const h2 = sdHexagon(q, 4.2);
      const h3 = sdHexagon(rot(p, uTime.mul(0.1)), 7.6);
      const lines = aaLine(h1, 0.07).mul(2.0).add(aaLine(h2, 0.04).mul(1.2)).add(aaLine(h3, 0.03).mul(0.8));
      // short radial spokes on the outer hexagon
      const a = atan(p.y, p.x).add(uTime.mul(0.1));
      const fa = fract(a.div(TAU).mul(36.0)).sub(0.5);
      const ticks = aaLine(fa.mul(length(p)).mul(TAU / 36), 0.035).mul(step(abs(h3), 0.35));
      const halo = exp(abs(h1).mul(-1.6)).mul(0.35).add(exp(abs(h2).mul(-2.5)).mul(0.15));
      return hexCol.mul(lines.add(ticks.mul(1.2))).add(hexGlow.mul(halo));
    })
  );

  function update(t) {
    cross.rotation.y = 0.18 * Math.sin(t * 0.35);
    cross.position.y = 6.9 + Math.sin(t * 0.9) * 0.15;
    blades.forEach((b, i) => (b.rotation.z = (i ? 1 : -1) * (0.74 + 0.03 * Math.sin(t * 1.3 + i))));
    for (const S of shards) {
      const a = S.a + t * S.sp * 0.3;
      S.m.position.set(Math.cos(a) * S.r, S.y + Math.sin(t * S.sp * 2 + S.ph) * 0.35, Math.sin(a) * S.r * 0.7 - 0.6);
      S.m.rotation.set(t * S.sp, t * S.sp * 1.3 + S.ph, 0.4);
    }
    bars.rotation.y = t * 0.06;
  }

  return {
    id: 2,
    name: "Croix d'ivoire",
    rarity: 'Commun',
    group,
    look: { rim: '#b48cff', floorGlow: 1.2, floorR: 8, crack: 0.9, crackCol: '#9b5cff', light: '#b590ff', lightI: 70 },
    update
  };
}
