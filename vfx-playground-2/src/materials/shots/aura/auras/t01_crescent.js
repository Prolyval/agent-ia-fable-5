import * as THREE from 'three';
import { Fn, float, vec2, vec3, vec4, exp, fract, floor, mix, pow, smoothstep, sin, uv, step, abs } from 'three/tsl';
import { snoise } from '../../../../shaders/tsl/noise.js';
import { uTime, vfxMat, arcGeo, softCap, aaLine, aaStep, bands, particleQuads, shapes, C } from '../tsl.js';
import { G, sigil, stoneMaterial } from '../AuraCore.js';

/* T1 · Croissant d'argent
 *   giant silver crescent slash sweeping around the golem (anime stepped bands,
 *   jagged inner teeth, streaks flowing toward the tip), thin trailing arcs,
 *   floating Roman ruins, drifting shards, clock-dial floor ring. */

const TAU = Math.PI * 2;

/** Anime slash on an arc strip: uv.x 0 inner → 1 outer, uv.y 0 start → 1 tip. */
export function slashMaterial({ core, mid, edge, teeth = 26, teethDepth = 0.55, speed = 0.9, len = 7, seed = 0, gain = 1, hot = 0.62 }) {
  const m = vfxMat();
  m.fragmentNode = Fn(() => {
    const s = uv().y;
    const x = uv().x;
    const flow = s.mul(len).sub(uTime.mul(speed));
    const n1 = snoise(vec3(flow, x.mul(5.0), seed)).mul(0.5).add(0.5);
    const n2 = snoise(vec3(flow.mul(2.6), x.mul(13.0), seed + 3.0)).mul(0.5).add(0.5);
    const saw = fract(s.mul(teeth).sub(uTime.mul(speed * 0.35)).add(n2.mul(0.25)));
    const toothEdge = pow(saw, 1.8).mul(teethDepth);
    const inner = aaStep(toothEdge.add(n1.mul(0.06)), x);
    const outer = float(1.0).sub(aaStep(0.96, x.add(n2.mul(0.05))));
    const prof = exp(pow(x.sub(hot).mul(2.4), 2.0).negate());
    const v = prof.mul(0.8).add(n1.mul(0.42)).add(n2.mul(0.22)).sub(0.22);
    const tip = smoothstep(0.0, 0.05, s).mul(float(1.0).sub(smoothstep(0.8, 1.0, s)));
    const mask = inner.mul(outer).mul(tip);
    const col = bands(v, edge, mid, core, 0.3, 0.7);
    const lum = mask.mul(smoothstep(0.02, 0.25, v));
    return vec4(softCap(col.mul(lum).mul(G.level).mul(gain), 2.2, 0.7), 1.0);
  })();
  return m;
}

/** Thin bright line on an arc strip with dashes running along it. */
export function trailMaterial({ col, dash = 0, speed = 1, gain = 1 }) {
  const m = vfxMat();
  m.fragmentNode = Fn(() => {
    const s = uv().y;
    const x = uv().x;
    const core = exp(pow(x.sub(0.5).mul(5.0), 2.0).negate());
    const fade = smoothstep(0.0, 0.25, s).mul(float(1.0).sub(smoothstep(0.75, 1.0, s)));
    const d = dash > 0 ? smoothstep(0.35, 0.5, fract(s.mul(dash).sub(uTime.mul(speed)))).mul(0.7).add(0.3) : float(1.0);
    return vec4(col.mul(core.mul(fade).mul(d).mul(G.level).mul(gain)), 1.0);
  })();
  return m;
}

export function ruinArch(mat) {
  const g = new THREE.Group();
  const box = (w, h, d, x, y, z, rz = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.z = rz;
    g.add(m);
  };
  box(3.2, 0.5, 1.0, 0, 0.75, 0); //   top beam
  box(3.3, 0.3, 1.05, 0, 0.35, 0); //  cornice
  for (const x of [-1.4, -0.47, 0.47, 1.4]) box(0.34, 1.2, 0.95, x, -0.4, 0);
  for (const x of [-0.93, 0, 0.93]) {
    const a = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.11, 4, 14, Math.PI), mat);
    a.position.set(x, 0.0, 0);
    a.scale.z = 4;
    g.add(a);
  }
  box(0.6, 0.35, 0.7, -1.1, 1.15, 0.05, 0.3); // rubble
  box(0.45, 0.3, 0.6, 0.9, 1.1, -0.1, -0.2);
  return g;
}
export function ruinColumn(mat) {
  const g = new THREE.Group();
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 1.9, 14), mat);
  g.add(shaft);
  const cap = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.28, 1.15), mat);
  cap.position.y = 1.08;
  g.add(cap);
  const cap2 = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.48, 0.22, 14), mat);
  cap2.position.y = 0.86;
  g.add(cap2);
  const broken = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.44, 0.4, 14), mat);
  broken.position.set(0.05, -1.25, 0.05);
  broken.rotation.z = 0.25;
  g.add(broken);
  return g;
}
export function ruinArchFrag(mat) {
  const g = new THREE.Group();
  const a = new THREE.Mesh(new THREE.TorusGeometry(0.95, 0.3, 4, 16, Math.PI * 0.85), mat);
  a.scale.z = 1.8;
  g.add(a);
  const b = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.45, 1.05), mat);
  b.position.y = 1.15;
  g.add(b);
  const c = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.1, 1.05), mat);
  c.position.set(1.0, 0.1, 0);
  g.add(c);
  return g;
}

export function createCrescent() {
  const group = new THREE.Group();
  const D = Math.PI / 180;

  const core = C('#f4f8ff', 1.7);
  const mid = C('#86a6ff', 0.95);
  const edge = C('#2440d8', 0.5);

  // main crescent: thick bulge on the left, thinning to a needle tip on the right
  const slash = new THREE.Group();
  slash.position.set(0.2, 5.6, -0.6);
  group.add(slash);
  const wIn = (s) => 2.1 * Math.pow(Math.sin(Math.PI * Math.min(1, s * 1.15 + 0.04)), 0.65) * (1.1 - 0.8 * s) + 0.03;
  const main = new THREE.Mesh(
    arcGeo({ r: (s) => 6.2 + 0.5 * Math.sin(s * Math.PI), a0: 250 * D, a1: 16 * D, w: (s) => wIn(s), w2: (s) => wIn(s) * 0.3, segs: 240 }),
    slashMaterial({ core, mid, edge, teeth: 30, teethDepth: 0.6, speed: 1.0, len: 6.5, seed: 1.3, gain: 1.0 })
  );
  slash.add(main);
  const inner = new THREE.Mesh(
    arcGeo({ r: (s) => 4.9 + 0.3 * Math.sin(s * Math.PI), a0: 238 * D, a1: 110 * D, w: (s) => wIn(s) * 0.55, w2: (s) => wIn(s) * 0.2, segs: 160 }),
    slashMaterial({ core, mid, edge, teeth: 22, teethDepth: 0.5, speed: 1.4, len: 5, seed: 7.1, gain: 0.75 })
  );
  inner.position.z = 0.3;
  slash.add(inner);
  // trailing thin arcs above
  for (const [r, a0, a1, w, g] of [[8.0, 150, 28, 0.09, 1.3], [8.7, 120, 40, 0.05, 0.9], [7.3, 200, 150, 0.06, 0.8]]) {
    const m = new THREE.Mesh(arcGeo({ r, a0: a0 * D, a1: a1 * D, w: () => w, segs: 120 }), trailMaterial({ col: C('#cfe0ff', 2.2), dash: 0, gain: g }));
    m.position.z = -0.4;
    slash.add(m);
  }

  // floating ruins
  const rmat = stoneMaterial({ local: true, tint: '#a9adb8', under: 0.55, crackGlow: 0.25 });
  const ruins = [
    { o: ruinArch(rmat), p: [-4.6, 10.4, -1.6], r: [0.15, 0.4, 0.12], s: 0.95 },
    { o: ruinColumn(rmat), p: [4.6, 9.1, -1.2], r: [0.2, 0.3, -0.35], s: 0.85 },
    { o: ruinArchFrag(rmat), p: [6.9, 6.0, -1.0], r: [0.1, -0.5, -0.25], s: 0.8 }
  ];
  for (const R of ruins) {
    R.o.scale.setScalar(R.s);
    group.add(R.o);
  }

  // shards
  const shardCol = C('#d8e6ff', 1.8);
  group.add(
    particleQuads(
      46,
      (seed) => {
        const a = seed.mul(TAU * 7.0).add(uTime.mul(seed.sub(0.5).mul(0.25)));
        const r = fract(seed.mul(13.7)).mul(5.0).add(4.0);
        const y = fract(seed.mul(7.31)).mul(10.0).add(1.0).add(sin(uTime.mul(0.8).add(seed.mul(40.0))).mul(0.3));
        return {
          pos: vec3(a.cos().mul(r), y, a.sin().mul(r).mul(0.6).sub(1.0)),
          size: fract(seed.mul(3.1)).mul(0.35).add(0.25),
          stretch: vec2(0.32, 1.0),
          rot: seed.mul(6.0).add(uTime.mul(0.4))
        };
      },
      (puv, seed) => {
        const tw = sin(uTime.mul(2.0).add(seed.mul(50.0))).mul(0.3).add(0.85);
        return vec4(shardCol.mul(shapes.diamond(puv, 1.2)).mul(tw).mul(G.level), 1.0);
      }
    )
  );

  // clock-dial floor ring
  const ringCol = C('#cfe0ff', 1.0);
  group.add(
    sigil(8.4, (p, r, a) => {
      const N = 60;
      const aa = a.add(uTime.mul(0.05));
      const fa = fract(aa.div(TAU).mul(N));
      const arcD = fa.sub(0.5).mul(TAU / N).mul(r);
      const idx = floor(aa.div(TAU).mul(N));
      const long = float(1.0).sub(step(0.1, fract(idx.div(5.0).add(0.01))));
      const ticks = aaLine(arcD, 0.04).mul(step(5.75, r)).mul(float(1.0).sub(step(mix(6.45, 7.05, long), r)));
      const r1 = aaLine(r.sub(5.35), 0.075);
      const r2 = aaLine(r.sub(7.45), 0.065);
      const r3 = aaLine(r.sub(3.3), 0.02).mul(0.5);
      const halo = exp(abs(r.sub(5.35)).mul(-2.2)).mul(0.22).add(exp(abs(r.sub(7.45)).mul(-2.2)).mul(0.18));
      return ringCol.mul(r1.mul(2.6).add(r2.mul(2.2)).add(ticks.mul(1.6)).add(r3).add(halo));
    })
  );

  function update(t) {
    slash.rotation.set(0.08 * Math.sin(t * 0.4), 0.35 * Math.sin(t * 0.33) - 0.1, 0.04 * Math.sin(t * 0.5));
    const k = 1 + 0.025 * Math.sin(t * 2.2);
    slash.scale.set(k, k, 1);
    ruins.forEach((R, i) => {
      R.o.position.set(R.p[0], R.p[1] + Math.sin(t * 0.7 + i * 2) * 0.25, R.p[2]);
      R.o.rotation.set(R.r[0] + Math.sin(t * 0.3 + i) * 0.08, R.r[1] + t * 0.12 * (i % 2 ? -1 : 1), R.r[2]);
    });
  }

  return {
    id: 1,
    name: "Croissant d'argent",
    rarity: 'Commun',
    group,
    look: { rim: '#9fb8ff', floorGlow: 1.0, floorR: 8, crack: 0.12, crackCol: '#bcd2ff', light: '#a8c0ff', lightI: 70 },
    update
  };
}
