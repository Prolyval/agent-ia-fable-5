import * as THREE from 'three';
import { float, vec3, vec4, exp, abs, fract, sin, cos, step, mix, uniform } from 'three/tsl';
import { uTime, aaLine, particleQuads, shapes, C } from '../tsl.js';
import { G, sigil, asDistortion } from '../AuraCore.js';
import { merge, TAU } from '../fx.js';
import {
  eventHorizonSphereMaterial,
  lensedHaloMaterial,
  accretionDiskGeometry,
  accretionDiskMaterial,
  lensDistortionMesh,
  infallStreaks,
  floorVortex,
  anamorphicFlare,
  coreOrb
} from '../horizon.js';
import { goldMaterial } from '../auras/t09_colosseum_eclipse.js';
import { auraValue, uGrow } from './common.js';

/* --------------------------------------------------------------------------
 * Colosseum Eclipse — attack particles (aura T9, Event Horizon path)
 *
 *   createEclipseWrap()    the attack carries a mini event horizon: black
 *                          sphere with photon ring, lensed halo, a Keplerian
 *                          accretion disk around the travel axis, real
 *                          screen-space lensing, infalling blue/gold streaks
 *                          and golden colosseum shards orbiting it.
 *   createEclipseImpact()  on the target the horizon swells and implodes,
 *                          then bursts into a golden core with an anamorphic
 *                          streak and a gold shock ring of arches running
 *                          over a HUD seal and an infall vortex.
 *
 * Local frame of the wrap: head at the origin, travel along +Z.
 * -------------------------------------------------------------------------- */

const BLUE = '#3f86ff';
const GOLD = '#ffb347';
const _z = new THREE.Vector3();
const _qw = new THREE.Quaternion();

/** A mini event horizon of radius h (sphere + halo + disk + lens) in its own group. */
function miniHorizon(h, { diskNormal, spin = 1.4, lens = 1.0 }) {
  const hole = new THREE.Group();
  hole.add(new THREE.Mesh(new THREE.SphereGeometry(h, 40, 28), eventHorizonSphereMaterial({ core: '#f2f8ff', mid: BLUE, level: G.level.mul(0.85).add(0.15) })));
  hole.add(lensedHaloMaterial({ core: '#eef6ff', mid: '#4a90ff', outer: '#1b3fd6', radius: float(h), diskNormal, level: G.level, glow: 1.0, spin }));
  const diskFrame = new THREE.Group();
  hole.add(diskFrame);
  const disk = new THREE.Mesh(
    accretionDiskGeometry(h * 1.1, h * 2.0, 16, 96),
    accretionDiskMaterial({ core: '#fff4dc', mid: GOLD, outer: '#1636c8', diskNormal, level: G.level, glow: 1.0, spin: spin * 1.3 })
  );
  disk.renderOrder = 7;
  diskFrame.add(disk);
  if (lens > 0) hole.add(asDistortion(lensDistortionMesh({ radius: float(h), strength: float(lens), level: G.level })));
  return { hole, diskFrame };
}

export function createEclipseWrap({ radius = 0.36, length: L = 1.9 } = {}) {
  const group = new THREE.Group();
  const h = radius * 0.72;
  const diskNormal = uniform(new THREE.Vector3(0, 0, 1));
  const { hole, diskFrame } = miniHorizon(h, { diskNormal });
  diskFrame.rotation.x = Math.PI / 2; //  disk plane ⟂ travel axis (local +Z)
  group.add(hole);

  // infalling streaks drawn into the hole
  group.add(infallStreaks({ count: 10, center: uniform(new THREE.Vector3()), colA: '#3f7dff', colB: GOLD, level: G.level, glow: 1.1, rMin: h * 2.4, rSpan: h * 1.6, width: 0.35, seed: 5 }));

  // golden colosseum shards orbiting in the disk plane
  const shardGeo = merge([new THREE.BoxGeometry(0.16, 0.05, 0.05), new THREE.BoxGeometry(0.04, 0.09, 0.06).translate(-0.06, 0.04, 0)]);
  const ring = new THREE.Group();
  group.add(ring);
  const gold = goldMaterial();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU;
    const m = new THREE.Mesh(shardGeo, gold);
    m.position.set(Math.cos(a) * h * 2.7, Math.sin(a) * h * 2.7, 0);
    m.rotation.z = a + Math.PI / 2;
    ring.add(m);
  }

  // blue and gold sparks left behind
  const cB = C('#9cc3ff', 1.7);
  const cG = C('#ffd27a', 1.7);
  group.add(
    particleQuads(
      40,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(4.3)).mul(0.8).add(1.3)).add(seed.mul(9.0)));
        const a = seed.mul(TAU * 7.0).add(uTime.mul(2.0));
        const r = fract(seed.mul(13.3)).mul(1.2).add(0.6).mul(h).mul(float(1.0).add(life.mul(1.5)));
        return { pos: vec3(cos(a).mul(r), sin(a).mul(r), life.mul(-L)), size: fract(seed.mul(7.9)).mul(0.04).add(0.03), life };
      },
      (puv, seed, life) => vec4(mix(cB, cG, step(0.5, fract(seed.mul(9.1)))).mul(shapes.soft(puv)).mul(float(1.0).sub(life)).mul(G.level), 1.0)
    )
  );

  function update(t) {
    ring.rotation.z = t * 2.4;
    hole.rotation.z = t * 0.5;
    group.getWorldQuaternion(_qw);
    diskNormal.value.copy(_z.set(0, 0, 1).applyQuaternion(_qw));
  }
  return { group, update };
}

/** Implosion → golden burst → shock ring of arches. */
export function createEclipseImpact({ radius = 0.75 } = {}) {
  const group = new THREE.Group();
  const uBurst = auraValue('burst', 0);

  // the horizon that swells then implodes over the target
  const diskNormal = uniform(new THREE.Vector3(0, 1, 0));
  const { hole, diskFrame } = miniHorizon(0.42, { diskNormal, spin: 2.0, lens: 1.2 });
  diskNormal.value.set(0.25, 1, 0.15).normalize();
  diskFrame.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diskNormal.value);
  hole.position.y = 1.05;
  group.add(hole);

  // golden burst
  const burst = new THREE.Group();
  burst.position.y = 1.05;
  group.add(burst);
  burst.add(coreOrb({ scale: 1.4, core: '#ffffff', mid: '#ffc45a', deep: '#c0661a', level: G.level.mul(uBurst), intensity: 1.2, rays: 0.9 }));
  burst.add(anamorphicFlare({ width: 4.2, height: 0.12, core: '#fff4dc', mid: '#3d7bff', level: G.level.mul(uBurst), intensity: 0.9 }));

  // gold shock ring of arches on the floor
  const parts = [];
  const N = 20;
  const RR = 1.0;
  for (let i = 0; i < N; i++) {
    const a = (i / N) * TAU;
    const len = (TAU * RR) / N - 0.06;
    const seg = new THREE.BoxGeometry(len, 0.09, 0.1);
    const pil = new THREE.BoxGeometry(0.06, i % 2 ? 0.16 : 0.26, 0.12).translate(-len / 2 + 0.03, 0.08, 0);
    const g = merge([seg, pil]);
    g.applyMatrix4(new THREE.Matrix4().makeRotationY(-a - Math.PI / 2).setPosition(Math.cos(a) * RR, 0.05, Math.sin(a) * RR));
    parts.push(g);
  }
  const shock = new THREE.Mesh(merge(parts), goldMaterial());
  group.add(shock);

  // floor: infall vortex + HUD seal (blue rings, gold segments)
  group.add(floorVortex({ radius: radius * 3.0, inner: GOLD, outer: '#3a6dff', level: G.level, intensity: 1.5, speed: 1.2 }));
  const hB = C('#5c9bff', 1.0);
  const hW = C('#d8e8ff', 1.0);
  const hG = C('#ffbf45', 1.0);
  const R = radius * 3.0;
  group.add(
    sigil(R, (p, r0, a) => {
      const r = r0.mul(9.8 / R).div(uGrow.max(0.05));
      const rings = aaLine(r.sub(3.0), 0.05).add(aaLine(r.sub(4.5), 0.08)).add(aaLine(r.sub(6.2), 0.05)).add(aaLine(r.sub(7.9), 0.09));
      const seg = step(0.35, fract(a.add(uTime.mul(0.8)).div(TAU).mul(6.0))).mul(aaLine(r.sub(6.55), 0.22));
      const ticks = aaLine(fract(a.div(TAU).mul(60.0)).sub(0.5).mul(r).mul(TAU / 60), 0.04).mul(step(4.6, r)).mul(float(1.0).sub(step(5.2, r)));
      const halo = exp(abs(r.sub(4.5)).mul(-1.5)).mul(0.35);
      return hB.mul(rings.mul(1.7).add(halo)).add(hW.mul(ticks.mul(1.3))).add(hG.mul(seg.mul(1.9)));
    })
  );

  const ss = (a, b, x) => {
    const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return k * k * (3 - 2 * k);
  };
  function update(t, state) {
    const age = state.age;
    // swell 0 → 0.12, hold, implode 0.25 → 0.55
    const hs = ss(0.0, 0.12, age) * (1 - ss(0.25, 0.55, age));
    hole.visible = hs > 0.01;
    hole.scale.setScalar(Math.max(hs, 1e-3));
    hole.rotation.y = t * 1.5;
    state.burst = age > 0.5 ? Math.exp(-(age - 0.5) * 3.0) * 1.6 : 0;
    burst.visible = state.burst > 0.01;
    burst.scale.setScalar(0.4 + 1.4 * ss(0.5, 0.8, age));
    const k = ss(0.5, 1.05, age);
    shock.visible = age > 0.5;
    shock.scale.set(0.3 + 1.9 * k, 1 + 0.6 * Math.exp(-(age - 0.5) * 5), 0.3 + 1.9 * k);
    shock.position.y = -0.35 * ss(1.3, 2.0, age);
    shock.rotation.y = t * 0.6;
  }
  return { group, update };
}

/** Strike kit (see common.js). */
export const eclipseKit = {
  palette: { light: '#ffb84a', hot: '#fff4dc', mid: '#ffb347', deep: '#1b3fd6', flash: '#ffc45a', rim: '#4a8cff' },
  trail: [
    { name: 'eclipse.sparks', shape: 'SOFT', gravity: [0, 0.0, 0], drag: 2.4, turbulence: 0.5, rate: 110, burst: 80, size: 0.06, speed: 0.5, spread: 1.0, life: 0.9, spin: 0, burstSpeed: 4.0, tint: ['#ffd27a', '#9cc3ff', '#ffffff'] },
    { name: 'eclipse.shards', shape: 'CHIP', gravity: [0, -4.0, 0], drag: 0.8, turbulence: 0.2, rate: 20, burst: 22, size: 0.07, speed: 1.0, spread: 0.8, life: 0.9, spin: 8, burstSpeed: 3.4, tint: ['#ffbf45'] }
  ],
  createWrap: () => createEclipseWrap(),
  createImpact: () => createEclipseImpact()
};
