import * as THREE from 'three';
import { float, abs, fract, floor, max, exp, step } from 'three/tsl';
import { uTime, aaLine, C, arcGeo } from '../tsl.js';
import { G, sigil, stoneMaterial, crystalMaterial, camera } from '../AuraCore.js';
import { trailMaterial } from '../auras/t01_crescent.js';
import { boltBatch, flameTongueMaterial, bipyramid, billboard, flareShade, rot, TAU } from '../fx.js';
import { auraValue, uGrow } from './common.js';

/* --------------------------------------------------------------------------
 * Ruin Seal — attack particles (aura T3)
 *
 *   createRuinWrap()    three carved ruin blocks orbit the attack, strung
 *                       together and to the head by glowing threads with
 *                       diamond beads; broken arc segments ring the head;
 *                       white lightning-flame tongues stream behind it.
 *   createRuinImpact()  a stone seal ring with the T3 star rises around the
 *                       target, three ruin blocks drop and slam around it,
 *                       lightning-flame tongues erupt in a circle.
 *
 * Local frame of the wrap: head at the origin, travel along +Z.
 * -------------------------------------------------------------------------- */

const D = Math.PI / 180;
const WHITE = '#ffffff';
const BLUE = '#9fc4ff';

/** A carved ruin block (T3), `s` metres wide. */
function carved(stone, s) {
  const g = new THREE.Group();
  const box = (w, h, d, x = 0, y = 0, z = 0, rz = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w * s, h * s, d * s), stone);
    m.position.set(x * s, y * s, z * s);
    m.rotation.z = rz;
    g.add(m);
  };
  box(1.0, 0.8, 0.72);
  box(1.12, 0.14, 0.8, 0, 0.4);
  box(0.7, 0.1, 0.75, 0, -0.1);
  box(0.35, 0.28, 0.36, 0.45, -0.36, 0.07, 0.5);
  return g;
}

/** Lightning-flame tongue plane growing along its local +Y (two crossed planes). */
function tongue(w, h, seed, level) {
  const g = new THREE.Group();
  const mat = flameTongueMaterial({ edge: C('#3d6bff', 0.7), mid: C('#b9d2ff', 1.3), core: C(WHITE, 1.6), seed, speed: 3.2, gain: 0.8, level });
  for (let k = 0; k < 2; k++) {
    const geo = new THREE.PlaneGeometry(w * 2, h, 1, 1).translate(0, h / 2, 0);
    const m = new THREE.Mesh(geo, mat);
    m.rotation.y = k * Math.PI / 2;
    m.renderOrder = 12;
    g.add(m);
  }
  return g;
}

export function createRuinWrap({ radius = 0.36, length: L = 1.8 } = {}) {
  const group = new THREE.Group();
  const stone = stoneMaterial({ local: true, tint: '#8e8c88', under: 0.8, crackGlow: 0.6 });

  // orbiting blocks
  const blocks = [0, 1, 2].map((i) => {
    const b = carved(stone, 0.16 + (i === 1 ? 0.04 : 0));
    group.add(b);
    return b;
  });

  // glowing threads (camera-facing ribbons) + diamond beads
  const threads = boltBatch(4, 3, { core: C(WHITE, 1.4), glow: C(BLUE, 0.9), level: G.level, gain: 0.9 });
  group.add(threads);
  const beadMat = crystalMaterial({ deep: '#6f8cff', light: '#ffffff', core: '#ffffff', glow: 1.6 });
  const beadGeo = bipyramid(4, 0.7, 0.24);
  const beads = [0, 1, 2, 3].map(() => {
    const m = new THREE.Mesh(beadGeo, beadMat);
    m.scale.setScalar(0.11);
    group.add(m);
    return m;
  });

  // broken arc segments around the head
  const halo = new THREE.Group();
  group.add(halo);
  for (const [a0, a1, w] of [[100, 150, 0.022], [160, 200, 0.016], [210, 260, 0.022], [-60, -20, 0.018], [-10, 40, 0.022], [48, 84, 0.014]]) {
    halo.add(new THREE.Mesh(arcGeo({ r: radius * 1.25, a0: a0 * D, a1: a1 * D, w: () => w, segs: 24 }), trailMaterial({ col: C('#eef4ff', 2.0), gain: 1.2 })));
  }

  // lightning-flame tongues streaming back (their +Y points along -Z)
  const tails = [];
  for (let i = 0; i < 3; i++) {
    const tg = tongue(0.16 - i * 0.03, L * (0.85 - i * 0.18), i * 1.7 + 0.4, G.level);
    tg.rotation.x = -Math.PI / 2;
    const a = (i / 3) * TAU;
    tg.position.set(Math.cos(a) * radius * 0.35, Math.sin(a) * radius * 0.35, 0.05);
    group.add(tg);
    tails.push(tg);
  }
  group.add(billboard([0, 0, 0], radius * 2.4, flareShade({ core: C(WHITE, 1.3), glow: C(BLUE, 1.0), rays: 4, level: G.level, gain: 0.32, pulse: 11 })));

  const pts = [];
  const head = new THREE.Vector3();
  function update(t) {
    blocks.forEach((b, i) => {
      const a = t * 2.6 + (i / 3) * TAU;
      b.position.set(Math.cos(a) * radius * 1.9, Math.sin(a) * radius * 1.9, -0.35 - i * 0.22);
      b.rotation.set(t * 1.3 + i, t * 0.9, a);
    });
    // threads: head → block0 → block1 → block2 (bright beads at their middles)
    pts.length = 0;
    const chain = [head, ...blocks.map((b) => b.position)];
    for (let i = 0; i < 3; i++) {
      pts.push({ pts: [chain[i].clone(), chain[i].clone().lerp(chain[i + 1], 0.5), chain[i + 1].clone()], w: 0.012, bright: 1.0, taper: false });
      beads[i].position.copy(chain[i]).lerp(chain[i + 1], 0.5);
      beads[i].rotation.y = t * 4 + i;
    }
    pts.push({ pts: [chain[3].clone(), chain[3].clone().lerp(chain[1], 0.5), chain[1].clone()], w: 0.01, bright: 0.7, taper: false });
    beads[3].position.copy(chain[3]).lerp(chain[1], 0.5);
    if (camera) threads.update(pts, camera);
    halo.rotation.z = -t * 3.0;
  }
  return { group, update };
}

/** Stone seal rises, blocks slam down, flame tongues erupt. */
export function createRuinImpact({ radius = 0.75 } = {}) {
  const group = new THREE.Group();
  const uRise = auraValue('rise', 0);
  const stone = stoneMaterial({ local: true, tint: '#8e8c88', under: 0.8, crackGlow: 0.6 });
  const sealStone = stoneMaterial({ local: true, tint: '#6c6a68', under: 0.0, crackGlow: 0.5 });

  // stone seal ring rising out of the floor
  const seal = new THREE.Group();
  group.add(seal);
  const R0 = radius * 1.75;
  const R1 = radius * 1.95;
  const top = new THREE.RingGeometry(R0, R1, 64, 1).rotateX(-Math.PI / 2).translate(0, 0.12, 0);
  seal.add(new THREE.Mesh(top, sealStone));
  seal.add(new THREE.Mesh(new THREE.CylinderGeometry(R1, R1, 0.24, 64, 1, true), sealStone));

  // three blocks dropping around the target
  const drops = [0, 1, 2].map((i) => {
    const b = carved(stone, 0.42);
    group.add(b);
    return { b, a: (i / 3) * TAU + 0.5, delay: i * 0.06 };
  });

  // flame tongues erupting in a circle
  const flames = [];
  for (let i = 0; i < 6; i++) {
    const tg = tongue(0.24, 1.6 + (i % 2) * 0.5, i * 2.3, G.level.mul(uRise));
    const a = (i / 6) * TAU;
    tg.position.set(Math.cos(a) * radius * 1.3, 0.0, Math.sin(a) * radius * 1.3);
    tg.rotation.z = Math.cos(a) * 0.15;
    tg.rotation.x = -Math.sin(a) * 0.15;
    group.add(tg);
    flames.push(tg);
  }

  // the T3 star seal, spreading with uGrow
  const sealCol = C('#e8f0ff', 1.0);
  const sealGlow = C('#6f93ff', 1.0);
  const S = radius * 2.6;
  group.add(
    sigil(S, (p0, r0, a) => {
      const k = 9.2 / S;
      const r = r0.mul(k).div(uGrow.max(0.05));
      const q = rot(p0.mul(k).div(uGrow.max(0.05)), uTime.mul(0.3));
      const sq = (v) => max(abs(v.x), abs(v.y));
      const s1 = sq(q).sub(3.1);
      const s2 = sq(rot(q, Math.PI / 4)).sub(3.1);
      const star = aaLine(s1, 0.07).add(aaLine(s2, 0.07));
      const aa = a.sub(uTime.mul(0.2));
      const runes = aaLine(fract(aa.div(TAU).mul(24.0)).sub(0.5).mul(r).mul(TAU / 24), 0.06).mul(step(5.75, r)).mul(float(1.0).sub(step(6.7, r))).mul(step(0.5, fract(floor(aa.div(TAU).mul(24.0)).mul(0.37))).mul(0.6).add(0.4));
      const ringsL = aaLine(r.sub(4.6), 0.06).add(aaLine(r.sub(7.95), 0.09));
      const glow = exp(abs(r.sub(7.35)).mul(-1.3)).mul(0.55).add(exp(abs(s1).min(abs(s2)).mul(-2.4)).mul(0.3));
      return sealCol.mul(star.mul(1.6).add(runes.mul(1.4)).add(ringsL.mul(1.6))).add(sealGlow.mul(glow));
    })
  );

  const ss = (a, b, x) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };
  function update(t, state) {
    const age = state.age;
    const sink = ss(1.4, 2.1, age);
    seal.position.y = -0.28 + 0.28 * ss(0.0, 0.3, age) - 0.3 * sink;
    drops.forEach((D2, i) => {
      const u = ss(0.0, 0.2, age - 0.12 - D2.delay);
      const r = radius * 1.85;
      D2.b.position.set(Math.cos(D2.a) * r, 0.17 + 3.2 * (1 - u) - 0.6 * sink, Math.sin(D2.a) * r);
      D2.b.rotation.set(0.2 * (1 - u) + 0.08, -D2.a + i, 0.1 * i);
      D2.b.visible = age > 0.1 + D2.delay;
    });
    state.rise = ss(0.05, 0.3, age) * (1 - ss(1.0, 1.8, age));
    flames.forEach((f, i) => f.scale.set(1, Math.max(0.01, state.rise * (0.8 + 0.2 * Math.sin(t * 9 + i))), 1));
  }
  return { group, update };
}

/** Strike kit (see common.js). */
export const ruinKit = {
  palette: { light: '#bcd0ff', hot: '#ffffff', mid: '#9fc4ff', deep: '#3d6bff', flash: '#d6e4ff', rim: '#a7c0ff' },
  trail: [
    { name: 'ruin.embers', shape: 'SOFT', gravity: [0, 0.8, 0], drag: 1.6, turbulence: 0.9, rate: 90, burst: 60, size: 0.05, speed: 0.6, spread: 1.0, life: 0.9, spin: 0, burstSpeed: 2.6, tint: ['#ffffff', '#9fc4ff'] },
    { name: 'ruin.rubble', shape: 'CHIP', gravity: [0, -7.0, 0], drag: 0.5, turbulence: 0.1, rate: 20, burst: 30, size: 0.09, speed: 1.0, spread: 0.9, life: 0.9, spin: 6, burstSpeed: 3.6, tint: ['#8e8c88'] }
  ],
  createWrap: () => createRuinWrap(),
  createImpact: () => createRuinImpact()
};

