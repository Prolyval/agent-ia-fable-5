import * as THREE from 'three';
import { float, vec2, vec3, vec4, exp, abs, fract, floor, sin, cos, atan, length, smoothstep, max, min, step, mix, pow, dot } from 'three/tsl';
import { uTime, aaLine, particleQuads, shapes, C, arcGeo } from '../kit/tsl.js';
import { G, sigil, crystalMaterial } from '../core.js';
import { slashMaterial, trailMaterial } from './t01_crescent.js';
import { bladeCrystal, billboard, flareShade, rot, TAU } from '../kit/fx.js';
import { coreOrb, anamorphicFlare, floorVortex } from '../kit/horizon.js';

/* T10 · Couronne supernova
 *   a crown of seven sapphire crystal spikes with diamond insets fans out behind
 *   the head around a pulsing star flare; concentric arcs and crescent blades turn
 *   around it inside a great circle studded with star points; a full magic circle
 *   burns on the floor while crystal shards stream outward. */

const D = Math.PI / 180;

export function createSupernovaCrown() {
  const group = new THREE.Group();
  const halo = new THREE.Group();
  halo.position.set(0, 6.7, -1.6);
  group.add(halo);

  // ---- crown of crystal spikes ---------------------------------------------------------
  const spikeMat = crystalMaterial({ deep: '#08208a', light: '#3a7cff', core: '#9cc4ff', glow: 1.0 });
  const insetMat = crystalMaterial({ deep: '#7fb6ff', light: '#ffffff', core: '#ffffff', glow: 1.6 });
  const crown = new THREE.Group();
  halo.add(crown);
  const spikes = [];
  const angs = [-66, -44, -22, 0, 22, 44, 66];
  angs.forEach((deg, i) => {
    const k = Math.abs(deg) / 66;
    const len = 6.8 - k * 3.0;
    const piv = new THREE.Group();
    piv.rotation.z = -deg * D;
    piv.position.z = -k * 0.4;
    const sp = new THREE.Mesh(bladeCrystal(len, 0.62 - k * 0.15, 0.42, 0.78), spikeMat);
    sp.position.y = len * 0.22 + 1.5;
    piv.add(sp);
    const inset = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), insetMat);
    inset.scale.set(0.8, 1.3, 0.6);
    inset.position.set(0, len * 0.22 + 1.5 + len * 0.12, 0.32);
    piv.add(inset);
    crown.add(piv);
    spikes.push({ piv, sp, inset, deg, len });
  });

  // ---- central star flare ---------------------------------------------------------------
  const fCore = C('#ffffff', 1.5);
  const fGlow = C('#3f7dff', 1.2);
  const star = billboard([0, 0, 0.2], 10, flareShade({ core: fCore, glow: fGlow, rays: 8, level: G.level, gain: 1.0, pulse: 2.2 }));
  halo.add(star);
  // horizon path: white-hole core orb with noisy star rays + long anamorphic streak
  const orb = coreOrb({ scale: 3.2, core: '#ffffff', mid: '#6aa8ff', deep: '#1a3bd0', level: G.level, intensity: 1.0, rays: 0.9 });
  orb.position.z = 0.3;
  halo.add(orb);
  const ana = anamorphicFlare({ width: 10, height: 0.34, core: '#f2f8ff', mid: '#3f7dff', level: G.level, intensity: 0.9 });
  ana.position.z = 0.35;
  halo.add(ana);

  // ---- concentric arcs and crescent blades ------------------------------------------------------
  const arcCol = C('#cfe2ff', 1.8);
  const rings = [];
  const ringDefs = [
    [2.3, [[0, 140], [170, 300], [320, 350]], 0.05],
    [3.2, [[20, 110], [130, 250], [280, 340]], 0.07],
    [4.4, [[-30, 60], [90, 200], [230, 300]], 0.04]
  ];
  ringDefs.forEach(([r, spans, w], i) => {
    const g = new THREE.Group();
    for (const [a0, a1] of spans) g.add(new THREE.Mesh(arcGeo({ r, a0: a0 * D, a1: a1 * D, w: () => w, segs: 60 }), trailMaterial({ col: arcCol, gain: 1.1 })));
    g.position.z = 0.1 + i * 0.05;
    halo.add(g);
    rings.push(g);
  });
  const bCore = C('#f2f8ff', 1.6);
  const bMid = C('#69a6ff', 0.95);
  const bEdge = C('#1438c8', 0.5);
  const blades = new THREE.Group();
  halo.add(blades);
  for (let i = 0; i < 4; i++) {
    const a0 = i * 90 + 15;
    const wf = (s) => 0.9 * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.1 + 0.02)), 0.7) * (1.1 - 0.7 * s) + 0.02;
    const m = new THREE.Mesh(
      arcGeo({ r: (s) => 5.4 + 0.25 * Math.sin(s * Math.PI), a0: (a0 + 70) * D, a1: a0 * D, w: wf, w2: (s) => wf(s) * 0.3, segs: 90 }),
      slashMaterial({ core: bCore, mid: bMid, edge: bEdge, teeth: 14, teethDepth: 0.45, speed: 1.1, len: 3, seed: i * 1.9, gain: 0.8, hot: 0.68 })
    );
    blades.add(m);
  }

  // ---- great circle with star points ----------------------------------------------------------
  const outer = new THREE.Group();
  outer.position.z = -0.5;
  halo.add(outer);
  outer.add(new THREE.Mesh(arcGeo({ r: 8.4, a0: 0, a1: TAU, w: () => 0.06, segs: 240 }), trailMaterial({ col: C('#bcd6ff', 1.7), gain: 1.0 })));
  outer.add(new THREE.Mesh(arcGeo({ r: 7.9, a0: 0, a1: TAU, w: () => 0.025, segs: 240 }), trailMaterial({ col: C('#8fb6ff', 1.4), gain: 0.8 })));
  const ptCol = C('#ffffff', 1.6);
  const ptGlow = C('#5b8fff', 1.0);
  outer.add(
    particleQuads(
      8,
      (seed, idx) => {
        const a = idx.div(8.0).mul(TAU).add(uTime.mul(0.08));
        return { pos: vec3(a.cos().mul(8.4), a.sin().mul(8.4), 0.05), size: float(1.5).add(step(0.5, fract(idx.mul(0.5))).mul(0.8)) };
      },
      (puv, seed) => {
        const q = puv.sub(0.5).mul(2.0);
        const s4 = shapes.star(puv);
        const halo2 = exp(dot(q, q).mul(-5.0)).mul(0.4);
        const tw = sin(uTime.mul(3.0).add(seed.mul(40.0))).mul(0.2).add(1.0);
        return vec4(ptCol.mul(s4).add(ptGlow.mul(halo2)).mul(tw).mul(G.level), 1.0);
      }
    )
  );

  // ---- crystal shards streaming outward -----------------------------------------------------------
  const shard = C('#bcd8ff', 1.8);
  group.add(
    particleQuads(
      70,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(3.9)).mul(0.12).add(0.1)).add(seed.mul(11.0)));
        const a = seed.mul(TAU * 13.0);
        const r = life.mul(7.0).add(2.0);
        return { pos: vec3(a.cos().mul(r), a.sin().mul(r).mul(0.8).add(6.7), fract(seed.mul(5.5)).mul(2.0).sub(1.0)), size: fract(seed.mul(7.1)).mul(0.3).add(0.18), stretch: vec2(0.35, 1.0), rot: a.sub(Math.PI / 2), life };
      },
      (puv, seed, life) => vec4(shard.mul(shapes.diamond(puv, 1.2)).mul(smoothstep(0.0, 0.1, life).mul(float(1.0).sub(smoothstep(0.6, 1.0, life)))).mul(G.level), 1.0)
    )
  );

  // ---- floor magic circle --------------------------------------------------------------------------
  const mW = C('#e2eeff', 1.0);
  const mB = C('#2f6cff', 1.0);
  group.add(
    sigil(9.6, (p, r, a) => {
      const q = rot(p, uTime.mul(0.08));
      const sq = (v) => max(abs(v.x), abs(v.y));
      const s1 = sq(q).sub(4.6);
      const s2 = sq(rot(q, Math.PI / 4)).sub(4.6);
      const starL = aaLine(s1, 0.05).add(aaLine(s2, 0.05)).mul(step(r, 6.6));
      const rings2 = aaLine(r.sub(6.55), 0.07).mul(1.4).add(aaLine(r.sub(7.3), 0.04)).add(aaLine(r.sub(8.7), 0.06)).add(aaLine(r.sub(3.1), 0.035)).add(aaLine(r.sub(2.6), 0.02));
      // rune band between 7.3 and 8.7: blocky glyphs from a hash
      const aa = a.sub(uTime.mul(0.05));
      const cell = floor(aa.div(TAU).mul(64.0));
      const fa = fract(aa.div(TAU).mul(64.0));
      const rr = r.sub(7.55).div(0.9);
      const g1 = step(0.5, fract(sin(cell.mul(12.9898)).mul(43758.5453)));
      const glyph = aaLine(fa.sub(0.5).mul(0.9), 0.06).mul(step(0.0, rr)).mul(step(rr, 0.9)).add(aaLine(rr.sub(0.45), 0.04).mul(g1).mul(step(0.15, fa)).mul(step(fa, 0.85)));
      // small circles at the 8 star vertices
      const va = atan(q.y, q.x);
      const vf = fract(va.div(TAU).mul(8.0).add(0.5)).sub(0.5);
      const vr = length(vec2(vf.mul(TAU / 8).mul(6.5), r.sub(6.5)));
      const vc = aaLine(vr.sub(0.38), 0.035);
      const halo2 = exp(abs(r.sub(6.55)).mul(-1.3)).mul(0.45).add(exp(r.mul(r).mul(-0.08)).mul(0.35));
      return mW.mul(starL.mul(1.4).add(rings2.mul(1.5)).add(glyph.mul(0.9)).add(vc.mul(1.2))).add(mB.mul(halo2.add(starL.mul(0.4))));
    })
  );

  function update(t) {
    spikes.forEach((S, i) => {
      const k = Math.abs(S.deg) / 66;
      S.piv.rotation.z = -S.deg * D * (1 + 0.04 * Math.sin(t * 1.2));
      S.sp.scale.y = 1 + 0.04 * Math.sin(t * 2.0 - i * 0.7);
      S.inset.rotation.y = t * 2 + i;
    });
    crown.position.y = 0.12 * Math.sin(t * 0.9);
    rings.forEach((g, i) => (g.rotation.z = (i % 2 ? -1 : 1) * t * (0.35 + i * 0.12)));
    blades.rotation.z = -t * 0.55;
    outer.rotation.z = t * 0.04;
    halo.rotation.y = 0.12 * Math.sin(t * 0.3);
  }
  update(0);

  return {
    id: 10,
    name: 'Couronne supernova',
    rarity: 'Rare',
    group,
    look: { rim: '#4f8dff', floorGlow: 1.5, floorR: 8.5, crack: 0.2, crackCol: '#7aa8ff', light: '#6a9cff', lightI: 85 },
    update
  };
}
