import * as THREE from 'three';
import { float, vec3, vec4, exp, abs, fract, sin, cos, step, smoothstep } from 'three/tsl';
import { uTime, aaLine, particleQuads, shapes, C, stripGeo } from '../tsl.js';
import { G, sigil, crystalMaterial } from '../AuraCore.js';
import { glowStripMaterial, TAU } from '../fx.js';
import { featherW, jadeMaterial } from '../auras/t05_jade_fan.js';
import { uGrow } from './common.js';

/* --------------------------------------------------------------------------
 * Jade Fan — attack particles (aura T5)
 *
 *   createJadeWrap()    five stepped jade blade-feathers fletch the attack
 *                       like an arrow, beating open and shut, each with a
 *                       glow sheath; a jade boss at the head, jade cubes
 *                       orbit, glints trail behind.
 *   createJadeImpact()  a fan of seven jade feathers rises behind the target
 *                       and snaps open, jade cubes burst around it, the T5
 *                       notched ring is cut into the floor.
 *
 * Local frame of the wrap: head at the origin, travel along +Z.
 * -------------------------------------------------------------------------- */

const DARK = '#04402a';
const MID = '#17b56c';
const PALE = '#c9ffe2';

/** One jade feather along local +Y (root at y0), with its additive sheath. */
function feather(len, W, seed, y0 = 0.0) {
  const g = new THREE.Group();
  const geo = stripGeo((s) => ({ p: new THREE.Vector3(0, y0 + s * len, 0), side: new THREE.Vector3(1, 0, 0), w: W * featherW(s) }), 120);
  g.add(new THREE.Mesh(geo, jadeMaterial({ dark: C(DARK, 0.7), mid: C(MID, 1.0), pale: C(PALE, 1.8), seed: float(seed) })));
  const sheath = new THREE.Mesh(
    stripGeo((s) => ({ p: new THREE.Vector3(0, y0 + s * len, -0.01), side: new THREE.Vector3(1, 0, 0), w: (W * featherW(s) + 0.03) * 1.6 }), 40),
    glowStripMaterial({ core: C('#d8ffe9', 1.2), glow: C('#1fd47c', 0.9), coreW: 0.35, glowW: 0.7, gain: 0.45, fadeIn: 0.1, fadeOut: 0.1, flow: 2.5, level: G.level })
  );
  sheath.renderOrder = 9;
  g.add(sheath);
  return g;
}

const cubeMat = () => crystalMaterial({ deep: '#03462a', light: '#36e88f', core: '#bfffe0', glow: 1.0 });

export function createJadeWrap({ radius = 0.36, length: L = 1.8 } = {}) {
  const group = new THREE.Group();

  // fletching: five feathers around the travel axis, sweeping back
  const fan = new THREE.Group();
  group.add(fan);
  const feathers = [];
  for (let i = 0; i < 5; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i / 5) * TAU;
    fan.add(arm);
    const piv = new THREE.Group();
    arm.add(piv);
    piv.add(feather(0.95, 0.13, i * 0.37, 0.05));
    feathers.push(piv);
  }

  // jade boss at the head
  const boss = new THREE.Mesh(new THREE.OctahedronGeometry(radius * 0.42, 0), crystalMaterial({ deep: '#064d2c', light: '#5dffae', core: '#d8ffe9', glow: 1.15 }));
  boss.scale.set(0.8, 0.8, 1.4);
  group.add(boss);

  // orbiting cubes
  const cm = cubeMat();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cubes = [0, 1, 2, 3].map((i) => {
    const m = new THREE.Mesh(box, cm);
    m.scale.setScalar(0.07 + (i % 2) * 0.03);
    group.add(m);
    return m;
  });

  // glints
  const glint = C('#d9ffe9', 1.7);
  group.add(
    particleQuads(
      36,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(4.3)).mul(0.6).add(1.1)).add(seed.mul(7.0)));
        const a = seed.mul(TAU * 7.0).add(uTime.mul(1.2));
        const r = fract(seed.mul(13.1)).mul(1.2).add(0.6).mul(radius).mul(life.mul(0.8).add(1.0));
        return { pos: vec3(cos(a).mul(r), sin(a).mul(r), life.mul(-L)), size: fract(seed.mul(8.1)).mul(0.06).add(0.05), rot: float(0.0), life };
      },
      (puv, seed, life) => vec4(glint.mul(shapes.star(puv)).mul(float(1.0).sub(life)).mul(sin(uTime.mul(8.0).add(seed.mul(60.0))).mul(0.4).add(0.7)).mul(G.level), 1.0)
    )
  );

  function update(t) {
    // feathers point back (+Y → -Z) and splay outward, beating open and shut
    const open = 0.4 + 0.18 * Math.sin(t * 10.0);
    feathers.forEach((p, i) => (p.rotation.x = -(Math.PI / 2 - open - 0.04 * Math.sin(t * 7 + i))));
    fan.rotation.z = t * 1.8;
    boss.rotation.z = t * 5;
    cubes.forEach((m, i) => {
      const a = t * 3.0 + (i / 4) * TAU;
      m.position.set(Math.cos(a) * radius * 1.7, Math.sin(a) * radius * 1.7, -0.3 - (i % 2) * 0.4);
      m.rotation.set(t * 3 + i, t * 2.2, 0.6);
    });
  }
  return { group, update };
}

/** A fan of jade feathers opens behind the target over the notched ring. */
export function createJadeImpact({ radius = 0.75 } = {}) {
  const group = new THREE.Group();

  // the fan: seven feathers, closed when it rises, snapping open
  const fan = new THREE.Group();
  fan.position.set(0, 0.0, -0.45);
  group.add(fan);
  const feathers = [];
  const N = 7;
  for (let i = 0; i < N; i++) {
    const u = i / (N - 1) - 0.5;
    const piv = new THREE.Group();
    piv.position.z = -Math.abs(u) * 0.2;
    piv.add(feather(2.3 - Math.abs(u) * 1.5, 0.26 - Math.abs(u) * 0.08, i * 0.41, 0.25));
    fan.add(piv);
    feathers.push({ piv, ang: u * 2 * 1.5 });
  }

  // cubes bursting out
  const cm = cubeMat();
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cubes = [];
  for (let i = 0; i < 8; i++) {
    const m = new THREE.Mesh(box, cm);
    m.scale.setScalar(0.1 + (i % 3) * 0.04);
    group.add(m);
    cubes.push({ m, a: (i / 8) * TAU + 0.2, up: 1.2 + (i % 3) * 0.5 });
  }

  // the T5 notched ring, cut in by uGrow
  const ringCol = C('#c6ffe0', 1.0);
  const ringGlow = C('#13c070', 1.0);
  const S = radius * 2.8;
  group.add(
    sigil(S, (p, r0, a) => {
      const r = r0.mul(8.2 / S);
      const aa = a.add(uTime.mul(0.4));
      const drawn = step(fract(a.div(TAU).add(0.25)), uGrow);
      const fa = fract(aa.div(TAU).mul(12.0)).sub(0.5);
      const arcD = fa.mul(r).mul(TAU / 12);
      const gap = smoothstep(0.1, 0.16, abs(arcD));
      const ring = aaLine(r.sub(6.2), 0.22).mul(gap);
      const notch = aaLine(arcD, 0.16).mul(step(6.45, r)).mul(float(1.0).sub(step(7.1, r)));
      const inner = aaLine(r.sub(5.55), 0.05);
      const halo = exp(abs(r.sub(6.2)).mul(-1.4)).mul(0.6);
      return ringCol.mul(ring.mul(2.2).add(notch.mul(1.8)).add(inner)).mul(drawn).add(ringGlow.mul(halo).mul(uGrow));
    })
  );

  const ss = (a, b, x) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };
  function update(t, state) {
    const age = state.age;
    const rise = ss(0.0, 0.18, age);
    const open = ss(0.12, 0.38, age);
    const sink = ss(1.4, 2.1, age);
    fan.position.y = -2.4 * (1 - rise) - 2.4 * sink;
    feathers.forEach((F, i) => {
      F.piv.rotation.z = -F.ang * (0.15 + 0.85 * open) * (1 + 0.04 * Math.sin(t * 3 + i));
      F.piv.rotation.x = 0.06 * Math.sin(t * 2.6 - i * 0.5);
    });
    fan.scale.setScalar(0.6 + 0.4 * rise);
    cubes.forEach((Cb, i) => {
      const u = ss(0.05, 0.6, age);
      const r = radius * (0.4 + 1.6 * u);
      Cb.m.visible = age > 0.04 && sink < 0.95;
      Cb.m.position.set(Math.cos(Cb.a + t * 0.6) * r, 0.4 + Cb.up * Math.sin(Math.PI * Math.min(1, u * 0.9)) - 1.5 * sink, Math.sin(Cb.a + t * 0.6) * r);
      Cb.m.rotation.set(t * 2 + i, t * 1.4, 0.6);
    });
  }
  return { group, update };
}

/** Strike kit (see common.js). */
export const jadeKit = {
  palette: { light: '#3dff9a', hot: '#d8ffe9', mid: '#17b56c', deep: '#04402a', flash: '#5dffae', rim: '#3dffa0' },
  trail: [
    { name: 'jade.glints', shape: 'SOFT', gravity: [0, 0.4, 0], drag: 1.8, turbulence: 0.6, rate: 90, burst: 60, size: 0.05, speed: 0.5, spread: 1.0, life: 1.0, spin: 0, burstSpeed: 2.6, tint: ['#d8ffe9', '#3dff9a'] },
    { name: 'jade.chips', shape: 'CHIP', gravity: [0, -5.0, 0], drag: 0.6, turbulence: 0.1, rate: 22, burst: 26, size: 0.07, speed: 1.1, spread: 0.9, life: 0.9, spin: 7, burstSpeed: 3.4, tint: ['#36e88f', '#bfffe0'] }
  ],
  createWrap: () => createJadeWrap(),
  createImpact: () => createJadeImpact()
};
