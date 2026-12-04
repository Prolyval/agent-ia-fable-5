import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { Fn, float, vec2, vec3, vec4, exp, abs, fract, floor, sin, atan, length, smoothstep, max, min, step, mix, pow, uv, positionWorld, normalWorld } from 'three/tsl';
import { snoise } from '../../../../shaders/tsl/noise.js';
import { uTime, aaLine, aaStep, particleQuads, shapes, C, fresnel, softCap, bands, stripGeo } from '../tsl.js';
import { G, sigil, crystalMaterial } from '../AuraCore.js';
import { TAU, glowStripMaterial } from '../fx.js';

/* T5 · Éventail de jade
 *   a fan of nine stepped jade blade-feathers opening behind the golem, floating
 *   green crystal cubes, a single notched ring on the floor. */

/** Stepped feather profile: grows from the root, three shoulders, needle tip. */
export function featherW(s) {
  if (s < 0.14) return 0.3 + 0.7 * Math.sin((s / 0.14) * Math.PI * 0.5);
  if (s < 0.46) return 1.0;
  if (s < 0.5) return 1.0 - ((s - 0.46) / 0.04) * 0.18;
  if (s < 0.68) return 0.82;
  if (s < 0.71) return 0.82 - ((s - 0.68) / 0.03) * 0.18;
  if (s < 0.84) return 0.64;
  return 0.64 * Math.pow(Math.max(0, 1 - (s - 0.84) / 0.16), 0.8);
}

export function jadeMaterial({ dark, mid, pale, seed }) {
  const m = new MeshBasicNodeMaterial({ fog: false, side: THREE.DoubleSide });
  m.colorNode = Fn(() => {
    const s = uv().y;
    const d = abs(uv().x.sub(0.5)).mul(2.0);
    const ridge = aaLine(d, 0.07);
    const edge = aaStep(0.84, d);
    const chev = aaLine(fract(s.mul(9.0).sub(d.mul(0.9)).sub(uTime.mul(0.5)).add(seed)).sub(0.5), 0.07).mul(float(1.0).sub(edge));
    const n = snoise(vec3(uv().x.mul(3.0), s.mul(6.0), seed)).mul(0.5).add(0.5);
    const shimmer = pow(fract(s.mul(1.2).sub(uTime.mul(0.35)).add(seed.mul(0.3))), 8.0);
    const v = float(0.32).add(ridge.mul(0.55)).add(edge.mul(0.42)).add(chev.mul(0.22)).add(n.mul(0.12)).add(s.mul(0.12)).add(shimmer.mul(0.3)).sub(d.mul(0.15));
    const col = bands(v, dark, mid, pale, 0.42, 0.8);
    return softCap(col.mul(G.level.mul(0.85).add(0.15)), 2.2, 0.8);
  })();
  return m;
}

export function createJadeFan() {
  const group = new THREE.Group();
  const fan = new THREE.Group();
  fan.position.set(0, 4.4, -1.8);
  group.add(fan);

  const dark = C('#04402a', 0.7);
  const mid = C('#17b56c', 1.0);
  const pale = C('#c9ffe2', 1.8);
  const glowCore = C('#d8ffe9', 1.2);
  const glowCol = C('#1fd47c', 0.9);

  const feathers = [];
  const N = 9;
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1) - 0.5; //  -0.5 … 0.5
    const ang = u * 2 * 1.72; //     ±98°
    const len = 8.6 - Math.abs(u) * 6.2;
    const W = 0.95 - Math.abs(u) * 0.35;
    const piv = new THREE.Group();
    piv.rotation.z = -ang;
    piv.position.z = -Math.abs(u) * 0.8;
    const geo = stripGeo((s) => ({ p: new THREE.Vector3(0, 0.9 + s * len, 0), side: new THREE.Vector3(1, 0, 0), w: W * featherW(s) }), 220);
    const f = new THREE.Mesh(geo, jadeMaterial({ dark, mid, pale, seed: float(i * 0.37) }));
    piv.add(f);
    // additive aura behind each feather
    const sheath = new THREE.Mesh(
      stripGeo((s) => ({ p: new THREE.Vector3(0, 0.9 + s * len, -0.08), side: new THREE.Vector3(1, 0, 0), w: (W * featherW(s) + 0.25) * 1.6 }), 60),
      glowStripMaterial({ core: glowCore, glow: glowCol, coreW: 0.35, glowW: 0.7, gain: 0.45, fadeIn: 0.1, fadeOut: 0.1, flow: 2.5, level: G.level })
    );
    piv.add(sheath);
    fan.add(piv);
    feathers.push({ piv, ang, u });
  }

  // central jade boss where the feathers meet
  const boss = new THREE.Mesh(new THREE.OctahedronGeometry(0.75, 0), crystalMaterial({ deep: '#064d2c', light: '#5dffae', core: '#d8ffe9', glow: 1.1 }));
  boss.position.set(0, 0.9, 0.2);
  boss.scale.set(1, 1.3, 0.6);
  fan.add(boss);

  // floating cubes
  const cubeMat = crystalMaterial({ deep: '#03462a', light: '#36e88f', core: '#bfffe0', glow: 1.0 });
  const cubes = [];
  const rnd = (i) => {
    const x = Math.sin(i * 127.1 + 1.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const box = new THREE.BoxGeometry(1, 1, 1);
  for (let i = 0; i < 14; i++) {
    const m = new THREE.Mesh(box, cubeMat);
    const s = 0.35 + rnd(i) * 0.55;
    m.scale.setScalar(s);
    const a = (i / 14) * TAU + rnd(i + 4) * 0.3;
    const r = 4.5 + rnd(i + 8) * 4.0;
    cubes.push({ m, a, r, y: 0.8 + rnd(i + 2) * 10.5, sp: 0.2 + rnd(i + 6) * 0.4, ph: rnd(i + 9) * TAU });
    group.add(m);
  }

  // glints
  const glint = C('#d9ffe9', 1.6);
  group.add(
    particleQuads(
      50,
      (seed) => {
        const a = seed.mul(TAU * 7.0).add(uTime.mul(0.1));
        const r = fract(seed.mul(13.1)).mul(7.0).add(1.5);
        const y = fract(seed.mul(4.3).add(uTime.mul(0.035))).mul(12.5);
        return { pos: vec3(a.cos().mul(r), y, a.sin().mul(r).mul(0.6)), size: fract(seed.mul(8.1)).mul(0.25).add(0.12), rot: float(0.0) };
      },
      (puv, seed) => vec4(glint.mul(shapes.star(puv)).mul(sin(uTime.mul(3.0).add(seed.mul(60.0))).mul(0.5).add(0.55)).mul(G.level), 1.0)
    )
  );

  // single notched floor ring
  const ringCol = C('#c6ffe0', 1.0);
  const ringGlow = C('#13c070', 1.0);
  group.add(
    sigil(8.2, (p, r, a) => {
      const aa = a.add(uTime.mul(0.08));
      const fa = fract(aa.div(TAU).mul(12.0)).sub(0.5);
      const arcD = fa.mul(r).mul(TAU / 12);
      const gap = smoothstep(0.1, 0.16, abs(arcD));
      const ring = aaLine(r.sub(6.2), 0.16).mul(gap);
      const notch = aaLine(arcD, 0.12).mul(step(6.45, r)).mul(float(1.0).sub(step(6.95, r)));
      const inner = aaLine(r.sub(5.55), 0.025);
      const fa2 = fract(aa.div(TAU).mul(48.0)).sub(0.5);
      const ticks = aaLine(fa2.mul(r).mul(TAU / 48), 0.025).mul(step(5.6, r)).mul(float(1.0).sub(step(5.85, r)));
      const halo = exp(abs(r.sub(6.2)).mul(-1.4)).mul(0.6);
      return ringCol.mul(ring.mul(2.2).add(notch.mul(1.8)).add(inner.mul(1.0)).add(ticks.mul(0.9))).add(ringGlow.mul(halo));
    })
  );

  function update(t) {
    const open = 1 + 0.05 * Math.sin(t * 0.9);
    feathers.forEach((F, i) => {
      F.piv.rotation.z = -F.ang * open + 0.03 * Math.sin(t * 2.1 - i * 0.6);
      F.piv.rotation.x = 0.06 * Math.sin(t * 1.3 - i * 0.5);
    });
    fan.rotation.y = 0.1 * Math.sin(t * 0.3);
    boss.rotation.y = t * 0.8;
    for (const Cb of cubes) {
      const a = Cb.a + t * Cb.sp * 0.25;
      Cb.m.position.set(Math.cos(a) * Cb.r, Cb.y + Math.sin(t * Cb.sp * 2.4 + Cb.ph) * 0.4, Math.sin(a) * Cb.r * 0.6 - 0.4);
      Cb.m.rotation.set(t * Cb.sp + Cb.ph, t * Cb.sp * 1.4, 0.6);
    }
  }

  return {
    id: 5,
    name: 'Éventail de jade',
    rarity: 'Peu commun',
    group,
    look: { rim: '#3dffa0', floorGlow: 1.2, floorR: 7.5, crack: 0.08, crackCol: '#5dffb0', light: '#3dff9a', lightI: 70 },
    update
  };
}
