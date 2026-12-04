import * as THREE from 'three';
import { float, vec2, vec3, vec4, exp, abs, fract, floor, sin, atan, length, smoothstep, max, min, step, mix } from 'three/tsl';
import { snoise } from '../../../../shaders/tsl/noise.js';
import { uTime, aaLine, particleQuads, shapes, C, mulberry } from '../tsl.js';
import { G, sigil, stoneMaterial, camera } from '../AuraCore.js';
import { boltBatch, lightningPath, billboard, flareShade, glowStripMaterial, lineStrip, TAU } from '../fx.js';
import { anamorphicFlare } from '../horizon.js';

/* T7 · Orage de saphir
 *   a jagged central bolt and two lightning pillars (camera-facing ribbons rebuilt
 *   ~14×/s from a seeded midpoint displacement, as in the repo's StormKit), branches
 *   arcing to four floating stone slabs, flares at every strike point, a cracked
 *   storm ring on the floor. */

const V = (x, y, z) => new THREE.Vector3(x, y, z);

export function createSapphireStorm() {
  const group = new THREE.Group();

  // ---- floating slabs ---------------------------------------------------------------
  const stone = stoneMaterial({ local: true, tint: '#7d8494', under: 1.0, crackGlow: 0.6 });
  const slabs = [];
  const slabDefs = [
    { p: V(-3.9, 10.2, -1.4), s: [2.2, 0.5, 1.5], r: [0.2, 0.4, 0.25] },
    { p: V(4.1, 10.6, -1.2), s: [2.0, 0.45, 1.4], r: [-0.15, -0.5, -0.3] },
    { p: V(-6.6, 5.6, -0.4), s: [1.6, 0.42, 1.3], r: [0.1, 0.8, -0.35] },
    { p: V(6.9, 6.0, -0.6), s: [1.7, 0.45, 1.2], r: [-0.2, -0.7, 0.3] }
  ];
  for (const d of slabDefs) {
    const g = new THREE.Group();
    const main = new THREE.Mesh(new THREE.BoxGeometry(...d.s), stone);
    g.add(main);
    const chip = new THREE.Mesh(new THREE.BoxGeometry(d.s[0] * 0.4, d.s[1] * 0.9, d.s[2] * 0.6), stone);
    chip.position.set(d.s[0] * 0.35, -d.s[1] * 0.6, 0.1);
    chip.rotation.z = 0.3;
    g.add(chip);
    g.userData = d;
    group.add(g);
    slabs.push(g);
  }

  // ---- lightning -----------------------------------------------------------------------
  const core = C('#ffffff', 2.2);
  const glow = C('#2f6bff', 1.4);
  const bolts = boltBatch(18, 33, { core, glow, level: G.level, gain: 1.0 });
  group.add(bolts);

  // volume columns behind the main strikes
  const colCore = C('#cfe0ff', 0.9);
  const colGlow = C('#1d4dff', 1.0);
  const column = (x, z, h, w, g) => {
    const m = new THREE.Mesh(lineStrip(V(x, 0, z), V(x, h, z), w, V(0, 0, 1), 30), glowStripMaterial({ core: colCore, glow: colGlow, coreW: 0.1, glowW: 0.55, gain: g, fadeIn: 0.02, fadeOut: 0.25, flow: 2, level: G.level }));
    m.renderOrder = 5;
    group.add(m);
  };
  column(0, -1.8, 13.5, 1.6, 0.35);
  column(-5.4, -0.6, 11.5, 1.3, 0.38);
  column(5.4, -0.6, 11.5, 1.3, 0.38);

  // flares at strike points
  const flareCore = C('#ffffff', 1.4);
  const flareGlow = C('#3d78ff', 1.0);
  const flares = [
    [0, 0.3, -1.6, 4.5],
    [-5.4, 0.3, -0.6, 4.0],
    [5.4, 0.3, -0.6, 4.0],
    [0, 12.2, -1.8, 2.6]
  ].map(([x, y, z, s], i) => {
    const b = billboard([x, y, z], s, flareShade({ core: flareCore, glow: flareGlow, rays: 4, level: G.level, gain: 1, pulse: 9 + i * 2.3 }));
    group.add(b);
    return b;
  });

  // horizon path: anamorphic streaks across each strike point
  for (const [x, z, w] of [[0, -1.6, 6], [-5.4, -0.6, 4.5], [5.4, -0.6, 4.5]]) {
    const a = anamorphicFlare({ width: w, height: 0.22, core: '#f2f7ff', mid: '#3a72ff', level: G.level, intensity: 0.8 });
    a.position.set(x, 0.35, z);
    group.add(a);
  }

  // sparks spat from the strikes
  const spark = C('#dbe7ff', 2.0);
  group.add(
    particleQuads(
      90,
      (seed) => {
        const life = fract(uTime.mul(0.9).add(seed.mul(17.0)));
        const which = floor(fract(seed.mul(3.3)).mul(3.0));
        const bx = which.sub(1.0).mul(5.4);
        const a = seed.mul(TAU * 23.0);
        const v = fract(seed.mul(7.7)).mul(3.0).add(1.5);
        const x = bx.add(a.cos().mul(v).mul(life));
        const y = life.mul(v).mul(1.6).sub(life.mul(life).mul(4.0)).add(0.3).max(0.05);
        return { pos: vec3(x, y, a.sin().mul(v).mul(life).mul(0.6).sub(0.8)), size: float(0.16).mul(float(1.0).sub(life)), stretch: vec2(0.3, 1.3), rot: a, life };
      },
      (puv, seed, life) => vec4(spark.mul(shapes.diamond(puv, 1.0)).mul(float(1.0).sub(life)).mul(G.level), 1.0)
    )
  );

  // storm ring + jagged cracks on the floor
  const ringCol = C('#d6e4ff', 1.0);
  const ringGlow = C('#2457ff', 1.0);
  group.add(
    sigil(9.5, (p, r, a) => {
      const ring = aaLine(r.sub(6.3), 0.1).mul(2.2).add(aaLine(r.sub(6.85), 0.035)).add(aaLine(r.sub(5.75), 0.03).mul(0.8));
      // dashes between the rings, rotating
      const aa = a.add(uTime.mul(0.12));
      const dash = step(0.5, fract(aa.div(TAU).mul(40.0))).mul(step(5.95, r)).mul(float(1.0).sub(step(6.15, r)));
      // jagged radial cracks
      const N = 9.0;
      const w = snoise(vec3(p.mul(0.5), 7.0)).mul(0.35);
      const zig = abs(fract(r.mul(0.9)).sub(0.5)).mul(0.25);
      const ca = a.div(TAU).mul(N).add(w).add(zig);
      const fa = fract(ca).sub(0.5);
      const len = fract(sin(floor(ca).mul(78.233)).mul(43758.5453)).mul(4.0).add(5.0);
      const taper = float(1.0).sub(smoothstep(len.mul(0.6), len, r)).mul(smoothstep(0.8, 1.5, r));
      const crack = aaLine(fa.mul(r).mul(TAU / N), taper.mul(0.07).add(0.012)).mul(taper);
      const flick = snoise(vec3(p.mul(0.3), uTime.mul(3.0))).mul(0.35).add(0.85);
      const halo = exp(abs(r.sub(6.3)).mul(-1.2)).mul(0.5).add(exp(r.mul(r).mul(-0.08)).mul(0.25));
      return ringCol.mul(ring.add(dash.mul(0.9)).add(crack.mul(1.8).mul(flick))).add(ringGlow.mul(halo.add(crack.mul(0.6))));
    })
  );

  // ---- update: rebuild bolts from a seed that changes ~14×/s ----------------------------
  const list = [];
  const top = V(0, 12.4, -1.8);
  const anchor = (g) => g.position.clone().add(V(0, -0.3, 0));
  let lastKey = -1;
  function rebuild(key) {
    const rnd = mulberry(key * 7919 + 17);
    list.length = 0;
    const flick = () => 0.75 + rnd() * 0.5;
    // centre bolt (two strands)
    list.push({ pts: lightningPath(top, V(0, 0.2, -1.6), rnd, { depth: 5, disp: 0.12 }), w: 0.2, bright: flick() });
    list.push({ pts: lightningPath(top, V(0, 0.2, -1.6), rnd, { depth: 5, disp: 0.18 }), w: 0.08, bright: 0.6 * flick() });
    // pillars
    for (const s of [-1, 1]) {
      const a = V(s * 5.4, 12.0, -0.6);
      const b = V(s * 5.4, 0.2, -0.6);
      list.push({ pts: lightningPath(a, b, rnd, { depth: 5, disp: 0.1 }), w: 0.17, bright: flick() });
      list.push({ pts: lightningPath(a, b, rnd, { depth: 5, disp: 0.16 }), w: 0.07, bright: 0.55 * flick() });
    }
    // branches to the slabs
    const cpts = list[0].pts;
    const up0 = anchor(slabs[0]);
    const up1 = anchor(slabs[1]);
    list.push({ pts: lightningPath(cpts[6], up0, rnd, { depth: 5, disp: 0.22 }), w: 0.1, bright: flick() });
    list.push({ pts: lightningPath(cpts[8], up1, rnd, { depth: 5, disp: 0.22 }), w: 0.1, bright: flick() });
    const lp = list[2].pts;
    const rp = list[4].pts;
    list.push({ pts: lightningPath(lp[14], anchor(slabs[2]), rnd, { depth: 4, disp: 0.25 }), w: 0.08, bright: flick() });
    list.push({ pts: lightningPath(rp[12], anchor(slabs[3]), rnd, { depth: 4, disp: 0.25 }), w: 0.08, bright: flick() });
    list.push({ pts: lightningPath(up0, lp[6], rnd, { depth: 4, disp: 0.25 }), w: 0.07, bright: flick() * 0.9 });
    list.push({ pts: lightningPath(up1, rp[6], rnd, { depth: 4, disp: 0.25 }), w: 0.07, bright: flick() * 0.9 });
    // small forks off every trunk
    for (const trunk of [list[0].pts, lp, rp]) {
      for (let k = 0; k < 2; k++) {
        const i = 6 + Math.floor(rnd() * 22);
        const p = trunk[i];
        const end = p.clone().add(V((rnd() - 0.5) * 4, -1 - rnd() * 2.5, (rnd() - 0.5) * 1.5));
        list.push({ pts: lightningPath(p, end, rnd, { depth: 4, disp: 0.3 }), w: 0.05, bright: 0.7 * flick() });
      }
    }
  }

  function update(t) {
    slabs.forEach((g, i) => {
      const d = g.userData;
      g.position.set(d.p.x, d.p.y + Math.sin(t * 0.9 + i * 1.6) * 0.25, d.p.z);
      g.rotation.set(d.r[0] + Math.sin(t * 0.6 + i) * 0.06, d.r[1] + Math.sin(t * 0.4 + i * 2) * 0.12, d.r[2]);
    });
    const key = Math.floor(t * 14);
    if (key !== lastKey) {
      lastKey = key;
      rebuild(key);
    }
    if (camera) bolts.update(list, camera);
  }
  update(0);

  return {
    id: 7,
    name: 'Orage de saphir',
    rarity: 'Rare',
    group,
    look: { rim: '#4d84ff', floorGlow: 1.4, floorR: 8, crack: 0.5, crackCol: '#5d8fff', light: '#5a8cff', lightI: 80 },
    update
  };
}
