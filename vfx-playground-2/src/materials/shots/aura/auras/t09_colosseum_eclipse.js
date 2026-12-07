import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { Fn, float, vec2, vec3, vec4, exp, abs, fract, floor, sin, cos, atan, length, smoothstep, max, min, step, mix, pow, dot, normalize, positionWorld, normalWorld, cameraPosition, reflect } from 'three/tsl';
import { snoise, fbm3 } from '../../../../shaders/tsl/noise.js';
import { uTime, aaLine, particleQuads, shapes, C, softCap, fresnel } from '../tsl.js';
import { G, sigil, crystalMaterial } from '../AuraCore.js';
import { bipyramid, merge, TAU } from '../fx.js';
import { uniform } from 'three/tsl';
import { asDistortion } from '../AuraCore.js';
import { eventHorizonSphereMaterial, lensedHaloMaterial, accretionDiskGeometry, accretionDiskMaterial, lensDistortionMesh, infallStreaks, floorVortex, anamorphicFlare } from '../horizon.js';

/* T9 · Éclipse du Colisée — built on the repo's "Event Horizon" path (kit/horizon.js)
 *   a huge black event-horizon sphere with a razor photon ring, a gravitationally
 *   lensed halo, a Keplerian accretion disk and screen-space lensing hangs behind
 *   the golem, with infalling streaks and a floor infall vortex;
 *   a tilted, segmented golden ring (colosseum arches) orbits it; blue and gold
 *   crystals drift around; blue HUD rings with gold segments cover the floor. */

/** Stylised gold: lambert ramp + moving specular glint, no env map needed. */
export function goldMaterial() {
  const m = new MeshBasicNodeMaterial({ fog: false });
  m.colorNode = Fn(() => {
    const n = normalize(normalWorld);
    const v = normalize(cameraPosition.sub(positionWorld));
    const L = normalize(vec3(0.4, 0.8, 0.6));
    const ndl = dot(n, L).mul(0.5).add(0.5);
    const dark = vec3(0.12, 0.045, 0.008);
    const mid = vec3(0.78, 0.4, 0.07);
    const hi = vec3(1.35, 0.88, 0.3);
    const base = mix(mix(dark, mid, smoothstep(0.2, 0.65, ndl)), hi, smoothstep(0.8, 0.98, ndl));
    const r = reflect(v.negate(), n);
    const spec = pow(max(dot(r, normalize(vec3(cos(uTime.mul(0.7)), 0.6, sin(uTime.mul(0.7))))), 0.0), 24.0);
    const rim = fresnel(positionWorld, n, 3.0);
    const col = base.add(vec3(1.8, 1.25, 0.55).mul(spec)).add(vec3(0.3, 0.5, 1.3).mul(rim.mul(0.45)));
    return softCap(col.mul(G.level.mul(0.8).add(0.2)), 2.0, 0.8);
  })();
  return m;
}

export function createColosseumEclipse() {
  const group = new THREE.Group();
  const C0 = new THREE.Vector3(0, 8.4, -7.5);
  const R = 4.3;

  // ---- event horizon (repo: horizon path) ----------------------------------------------
  const hole = new THREE.Group();
  hole.position.copy(C0);
  group.add(hole);
  const diskNormal = uniform(new THREE.Vector3(0, 1, 0));
  const center = uniform(C0.clone());
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(R, 64, 48), eventHorizonSphereMaterial({ core: '#f2f8ff', mid: '#3f86ff', level: G.level.mul(0.85).add(0.15) }));
  hole.add(sphere);
  const halo = lensedHaloMaterial({ core: '#eef6ff', mid: '#4a90ff', outer: '#1b3fd6', radius: float(R), diskNormal, level: G.level, glow: 1.0, spin: 0.7 });
  hole.add(halo);
  // accretion disk in the plane of the golden ring
  const diskFrame = new THREE.Group();
  hole.add(diskFrame);
  const disk = new THREE.Mesh(
    accretionDiskGeometry(R * 1.08, R * 1.55, 28, 140),
    accretionDiskMaterial({ core: '#f4f9ff', mid: '#58a0ff', outer: '#1636c8', center, diskNormal, level: G.level, glow: 0.95, spin: 0.9 })
  );
  disk.renderOrder = 7;
  diskFrame.add(disk);
  // gravitational lensing: refracts what is behind the hole (stars, floor, golem rim)
  const lens = asDistortion(lensDistortionMesh({ radius: float(R), strength: float(1.0), level: G.level }));
  hole.add(lens);
  // anamorphic streak across the hole
  const streak = anamorphicFlare({ width: 11, height: 0.32, core: '#f2f8ff', mid: '#3d7bff', level: G.level, intensity: 0.75 });
  streak.position.set(0, 0, R * 0.2);
  hole.add(streak);
  // infalling blue and gold streaks
  group.add(infallStreaks({ count: 22, center, colA: '#3f7dff', colB: '#ffb347', level: G.level, glow: 1.0, rMin: R * 1.5, rSpan: R * 1.1, width: 2.2, seed: 3 }));

  // ---- segmented gold ring -----------------------------------------------------------------
  const ring = new THREE.Group();
  ring.position.copy(C0);
  ring.rotation.set(1.2, 0, 0.28);
  group.add(ring);
  const spinner = new THREE.Group();
  ring.add(spinner);
  const parts = [];
  const NSEG = 30;
  const RR = 6.6;
  for (let i = 0; i < NSEG; i++) {
    const a = (i / NSEG) * TAU;
    const len = (TAU * RR) / NSEG - 0.22;
    const seg = new THREE.BoxGeometry(len, 0.42, 0.5);
    const tall = i % 3 === 0;
    const pillar = new THREE.BoxGeometry(0.28, tall ? 0.9 : 0.55, 0.62);
    pillar.translate(-len / 2 + 0.14, tall ? 0.45 : 0.28, 0);
    const arch = new THREE.TorusGeometry(0.28, 0.08, 4, 10, Math.PI);
    arch.translate(0, 0.2, 0.26);
    const g = merge([seg, pillar, arch]);
    const M = new THREE.Matrix4().makeRotationZ(a + Math.PI / 2).setPosition(Math.cos(a) * RR, Math.sin(a) * RR, 0);
    g.applyMatrix4(M);
    parts.push(g);
  }
  // thin inner band
  const band = new THREE.TorusGeometry(RR - 0.5, 0.06, 6, 160);
  parts.push(band);
  spinner.add(new THREE.Mesh(merge(parts), goldMaterial()));

  // ---- crystals -------------------------------------------------------------------------------
  const blue = crystalMaterial({ deep: '#0c2a9a', light: '#5aa0ff', core: '#d0e4ff', glow: 1.05 });
  const gold = crystalMaterial({ deep: '#6a3a05', light: '#ffc54a', core: '#fff0c8', glow: 1.05 });
  const geo = bipyramid(5, 1.6, 0.36, 1.1);
  const rnd = (i) => {
    const x = Math.sin(i * 45.164 + 0.7) * 43758.5453;
    return x - Math.floor(x);
  };
  const crystals = [];
  for (let i = 0; i < 14; i++) {
    const m = new THREE.Mesh(geo, i % 2 ? gold : blue);
    const s = 0.5 + rnd(i) * 0.8;
    m.scale.setScalar(s);
    crystals.push({ m, a: (i / 14) * TAU + rnd(i + 2), r: 7.2 + rnd(i + 5) * 2.0, y: 0.8 + rnd(i + 8) * 11, sp: 0.15 + rnd(i + 3) * 0.2, ph: rnd(i + 6) * TAU });
    group.add(m);
  }

  // motes
  const moteB = C('#9cc3ff', 1.5);
  const moteG = C('#ffd27a', 1.5);
  group.add(
    particleQuads(
      80,
      (seed) => {
        const a = seed.mul(TAU * 7.0).add(uTime.mul(0.15));
        const r = fract(seed.mul(13.3)).mul(3.0).add(5.5);
        return { pos: vec3(a.cos().mul(r), fract(seed.mul(5.1).add(uTime.mul(0.02))).mul(13.0), a.sin().mul(r).mul(0.6).sub(2.0)), size: fract(seed.mul(7.9)).mul(0.14).add(0.06) };
      },
      (puv, seed) => vec4(mix(moteB, moteG, step(0.5, fract(seed.mul(9.1)))).mul(shapes.soft(puv)).mul(sin(uTime.mul(2.0).add(seed.mul(50.0))).mul(0.4).add(0.7)).mul(G.level), 1.0)
    )
  );

  // ---- HUD floor ----------------------------------------------------------------------------
  const hB = C('#5c9bff', 1.0);
  const hW = C('#d8e8ff', 1.0);
  const hG = C('#ffbf45', 1.0);
  // horizon floor infall vortex under the HUD
  group.add(floorVortex({ radius: 8.5, inner: '#ffb347', outer: '#3a6dff', level: G.level, intensity: 1.3, speed: 0.6 }));
  group.add(
    sigil(9.8, (p, r, a) => {
      const blueRings = aaLine(r.sub(3.0), 0.03).add(aaLine(r.sub(4.5), 0.05)).add(aaLine(r.sub(6.2), 0.035)).add(aaLine(r.sub(7.9), 0.06)).add(aaLine(r.sub(8.6), 0.025));
      // gold segments on the 6.2 / 7.9 rings, counter-rotating
      const a1 = a.add(uTime.mul(0.25));
      const seg1 = step(0.35, fract(a1.div(TAU).mul(6.0))).mul(aaLine(r.sub(6.55), 0.16));
      const a2 = a.sub(uTime.mul(0.15));
      const seg2 = step(0.55, fract(a2.div(TAU).mul(3.0))).mul(aaLine(r.sub(7.6), 0.1));
      // tick ring
      const a3 = a.add(uTime.mul(0.05));
      const ticks = aaLine(fract(a3.div(TAU).mul(90.0)).sub(0.5).mul(r).mul(TAU / 90), 0.025).mul(step(4.6, r)).mul(float(1.0).sub(step(5.1, r)));
      // crosshair marks
      const cross = aaLine(abs(p.x).min(abs(p.y)), 0.03).mul(step(8.0, r)).mul(float(1.0).sub(step(9.2, r)));
      const halo = exp(abs(r.sub(4.5)).mul(-1.5)).mul(0.35).add(exp(r.mul(r).mul(-0.05)).mul(0.25));
      return hB.mul(blueRings.mul(1.7).add(halo)).add(hW.mul(ticks.add(cross).mul(1.3))).add(hG.mul(seg1.add(seg2).mul(1.9)));
    })
  );

  function update(t) {
    spinner.rotation.z = t * 0.22;
    ring.rotation.x = 1.2 + 0.05 * Math.sin(t * 0.4);
    const bob = 0.15 * Math.sin(t * 0.5);
    hole.position.y = C0.y + bob;
    ring.position.y = C0.y + bob;
    center.value.set(C0.x, C0.y + bob, C0.z);
    // the disk lies in the ring's plane: ring local +Z is the disk normal
    ring.updateMatrixWorld();
    diskNormal.value.set(0, 0, 1).transformDirection(ring.matrixWorld);
    diskFrame.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), diskNormal.value);
    for (const Cr of crystals) {
      const a = Cr.a + t * Cr.sp;
      Cr.m.position.set(Math.cos(a) * Cr.r, Cr.y + Math.sin(t * 1.1 + Cr.ph) * 0.3, Math.sin(a) * Cr.r * 0.35 - 3.0);
      Cr.m.rotation.set(0.3, t * 0.9 + Cr.ph, 0.2 * Math.sin(t + Cr.ph));
    }
  }
  update(0);

  return {
    id: 9,
    name: 'Éclipse du Colisée',
    rarity: 'Rare',
    group,
    look: { rim: '#4a8cff', floorGlow: 1.3, floorR: 8.5, crack: 0.1, crackCol: '#6aa0ff', light: '#5c96ff', lightI: 75, light2: '#ffb84a' },
    update
  };
}
