import * as THREE from 'three';
import { float, vec2, vec3, vec4, exp, abs, fract, floor, sin, cos, atan, length, smoothstep, max, min, step, mix, uv } from 'three/tsl';
import { uTime, aaLine, particleQuads, shapes, C, vfxMat } from '../kit/tsl.js';
import { G, sigil, stoneMaterial, crystalMaterial } from '../core.js';
import { arcGeo } from '../kit/tsl.js';
import { trailMaterial } from './t01_crescent.js';
import { flameTongueMaterial, glowStripMaterial, bipyramid, rot, TAU } from '../kit/fx.js';

/* T3 · Sceau des ruines
 *   five carved ruin blocks floating in an arc above the golem, strung together by
 *   glowing threads with diamond beads; broken arc segments ring the head; white
 *   lightning-flame tongues rise on both sides; a stone seal with a star on the floor. */

export function createRuinSeal() {
  const group = new THREE.Group();
  const D = Math.PI / 180;

  const stone = stoneMaterial({ local: true, tint: '#8e8c88', under: 0.8, crackGlow: 0.45 });

  // ---- five ruin blocks on an arc ---------------------------------------------
  const center = new THREE.Vector3(0, 5.2, -1.2);
  const blocks = [];
  const angles = [160, 128, 90, 52, 20];
  const carved = (w, h, d) => {
    const g = new THREE.Group();
    const main = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), stone);
    g.add(main);
    const top = new THREE.Mesh(new THREE.BoxGeometry(w * 1.12, h * 0.18, d * 1.1), stone);
    top.position.y = h * 0.5;
    g.add(top);
    const groove = new THREE.Mesh(new THREE.BoxGeometry(w * 0.7, h * 0.12, d * 1.04), stone);
    groove.position.y = -h * 0.12;
    g.add(groove);
    const chip = new THREE.Mesh(new THREE.BoxGeometry(w * 0.35, h * 0.35, d * 0.5), stone);
    chip.position.set(w * 0.45, -h * 0.45, d * 0.1);
    chip.rotation.z = 0.5;
    g.add(chip);
    return g;
  };
  angles.forEach((deg, i) => {
    const big = i === 2;
    const b = carved(big ? 2.0 : 1.55, big ? 1.6 : 1.2, big ? 1.4 : 1.1);
    const a = deg * D;
    const r = 6.4;
    b.userData.base = new THREE.Vector3(center.x + Math.cos(a) * r * 1.08, center.y + Math.sin(a) * r * 0.92, center.z - Math.abs(Math.cos(a)) * 0.6);
    b.userData.rot = new THREE.Euler(0.15 * Math.sin(i * 2.1), 0.5 * Math.cos(i * 1.7), (deg - 90) * D * 0.35);
    group.add(b);
    blocks.push(b);
  });

  // ---- glowing threads between blocks + diamond beads ---------------------------
  const threadCore = C('#ffffff', 1.4);
  const threadGlow = C('#9fc4ff', 0.9);
  const threads = [];
  const threadMat = glowStripMaterial({ core: threadCore, glow: threadGlow, coreW: 0.12, glowW: 0.7, gain: 1.0, fadeIn: 0.04, fadeOut: 0.04, flow: 5, level: G.level });
  for (let i = 0; i < blocks.length - 1; i++) {
    const g = new THREE.BufferGeometry();
    const m = new THREE.Mesh(g, threadMat);
    m.frustumCulled = false;
    group.add(m);
    threads.push(m);
  }
  const beadMat = crystalMaterial({ deep: '#6f8cff', light: '#ffffff', core: '#ffffff', glow: 1.6 });
  const beadGeo = bipyramid(4, 0.7, 0.24);
  const beads = [];
  for (let i = 0; i < (blocks.length - 1) * 2; i++) {
    const m = new THREE.Mesh(beadGeo, beadMat);
    group.add(m);
    beads.push(m);
  }
  // ---- broken arc segments around the head -----------------------------------------
  const halo = new THREE.Group();
  halo.position.set(0, 6.2, -0.5);
  group.add(halo);
  const segCol = C('#eef4ff', 2.0);
  const segs = [[100, 150, 0.1], [160, 200, 0.07], [210, 260, 0.1], [-60, -20, 0.08], [-10, 40, 0.1], [48, 84, 0.06]];
  for (const [a0, a1, w] of segs) {
    halo.add(new THREE.Mesh(arcGeo({ r: 2.35, a0: a0 * D, a1: a1 * D, w: () => w, segs: 40 }), trailMaterial({ col: segCol, gain: 1.2 })));
  }
  for (const [a0, a1, w] of [[20, 130, 0.05], [150, 250, 0.05], [275, 340, 0.04]]) {
    halo.add(new THREE.Mesh(arcGeo({ r: 3.05, a0: a0 * D, a1: a1 * D, w: () => w, segs: 40 }), trailMaterial({ col: C('#b8d0ff', 1.6), gain: 1.0 })));
  }

  // ---- lightning-flame tongues on both sides ------------------------------------------
  const fEdge = C('#3d6bff', 0.7);
  const fMid = C('#b9d2ff', 1.3);
  const fCore = C('#ffffff', 2.1);
  const tongues = [];
  for (const s of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const h = [6.5, 4.8, 3.6][k];
      const w = [1.5, 1.1, 0.85][k];
      const geo = new THREE.PlaneGeometry(w * 2, h, 1, 1);
      geo.translate(0, h / 2, 0);
      const m = new THREE.Mesh(geo, flameTongueMaterial({ edge: fEdge, mid: fMid, core: fCore, seed: s * 3 + k * 1.7, speed: 2.4 + k * 0.5, gain: 1 - k * 0.15, level: G.level }));
      m.position.set(s * (4.3 + k * 0.85), 0.05, -0.2 - k * 0.5);
      m.rotation.z = -s * (0.06 + k * 0.08);
      m.renderOrder = 12;
      group.add(m);
      tongues.push(m);
    }
  }

  // ---- stone seal on the floor + star ornament ---------------------------------------
  const sealStone = stoneMaterial({ tint: '#6c6a68', under: 0.0, crackGlow: 0.35 });
  const ring = (r0, r1, h, y) => {
    const g = new THREE.CylinderGeometry(r1, r1, h, 96, 1, true);
    const g2 = new THREE.RingGeometry(r0, r1, 96, 1);
    g2.rotateX(-Math.PI / 2);
    g2.translate(0, h / 2, 0);
    const m1 = new THREE.Mesh(g2, sealStone);
    const m2 = new THREE.Mesh(g, sealStone);
    const m = new THREE.Group();
    m.add(m1, m2);
    m.position.y = y;
    return m;
  };
  group.add(ring(7.0, 7.7, 0.24, 0.0));
  group.add(ring(5.0, 5.4, 0.16, 0.0));

  const sealCol = C('#e8f0ff', 1.0);
  const sealGlow = C('#6f93ff', 1.0);
  group.add(
    sigil(9.2, (p, r, a) => {
      // 8-point star made of two squares, inside the inner ring
      const q = rot(p, uTime.mul(0.06));
      const sq = (v) => max(abs(v.x), abs(v.y));
      const s1 = sq(q).sub(3.1);
      const s2 = sq(rot(q, Math.PI / 4)).sub(3.1);
      const star = aaLine(s1, 0.045).add(aaLine(s2, 0.045));
      // runes between the rings: short arcs + dots
      const aa = a.sub(uTime.mul(0.04));
      const fa = fract(aa.div(TAU).mul(24.0));
      const runeBand = step(5.75, r).mul(float(1.0).sub(step(6.7, r)));
      const runes = aaLine(fa.sub(0.5).mul(r).mul(TAU / 24), 0.04).mul(runeBand).mul(step(0.5, fract(floor(aa.div(TAU).mul(24.0)).mul(0.37))).mul(0.6).add(0.4));
      const ringsL = aaLine(r.sub(4.6), 0.04).add(aaLine(r.sub(7.95), 0.06)).add(aaLine(r.sub(8.5), 0.025));
      const glow = exp(abs(r.sub(7.35)).mul(-1.3)).mul(0.55).add(exp(abs(r.sub(5.2)).mul(-1.6)).mul(0.4)).add(exp(abs(s1).min(abs(s2)).mul(-2.4)).mul(0.3));
      return sealCol.mul(star.mul(1.6).add(runes.mul(1.4)).add(ringsL.mul(1.6))).add(sealGlow.mul(glow));
    })
  );

  // ---- sparks rising from the tongues ------------------------------------------------------
  const spark = C('#e6efff', 1.8);
  group.add(
    particleQuads(
      60,
      (seed) => {
        const side = step(0.5, seed).mul(2.0).sub(1.0);
        const life = fract(uTime.mul(fract(seed.mul(7.7)).mul(0.25).add(0.25)).add(seed.mul(13.0)));
        const x = side.mul(fract(seed.mul(3.7)).mul(3.0).add(3.8)).add(sin(life.mul(6.0).add(seed.mul(30.0))).mul(0.3));
        return { pos: vec3(x, life.mul(9.0).add(0.3), fract(seed.mul(5.3)).mul(2.0).sub(1.2)), size: float(0.22).mul(float(1.0).sub(life)), stretch: vec2(0.4, 1.4), life };
      },
      (puv, seed, life) => vec4(spark.mul(shapes.diamond(puv, 1.0)).mul(float(1.0).sub(life)).mul(G.level), 1.0)
    )
  );

  // ---- update ------------------------------------------------------------------------------
  const tmp = new THREE.Vector3();
  const side = new THREE.Vector3();
  function threadGeo(m, a, b, sag, t) {
    const n = 28;
    const pos = new Float32Array((n + 1) * 6);
    const uvs = new Float32Array((n + 1) * 4);
    const idx = [];
    const dir = new THREE.Vector3().subVectors(b, a);
    side.set(-dir.y, dir.x, 0).normalize();
    for (let i = 0; i <= n; i++) {
      const s = i / n;
      tmp.copy(a).lerp(b, s);
      tmp.y -= Math.sin(Math.PI * s) * sag;
      const w = 0.16;
      pos.set([tmp.x - side.x * w, tmp.y - side.y * w, tmp.z, tmp.x + side.x * w, tmp.y + side.y * w, tmp.z], i * 6);
      uvs.set([0, s, 1, s], i * 4);
      if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    }
    const g = m.geometry;
    if (!g.attributes.position) {
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      g.setIndex(idx);
    } else {
      g.attributes.position.array.set(pos);
      g.attributes.position.needsUpdate = true;
    }
  }
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();
  function update(t) {
    blocks.forEach((b, i) => {
      const B = b.userData.base;
      b.position.set(B.x, B.y + Math.sin(t * 0.8 + i * 1.3) * 0.22, B.z);
      b.rotation.set(b.userData.rot.x + Math.sin(t * 0.5 + i) * 0.05, b.userData.rot.y + Math.sin(t * 0.3 + i * 2) * 0.15, b.userData.rot.z);
    });
    for (let i = 0; i < threads.length; i++) {
      pA.copy(blocks[i].position);
      pB.copy(blocks[i + 1].position);
      threadGeo(threads[i], pA, pB, 0.55 + 0.1 * Math.sin(t + i), t);
      for (let k = 0; k < 2; k++) {
        const s = (k + 1) / 3;
        const bead = beads[i * 2 + k];
        bead.position.copy(pA).lerp(pB, s);
        bead.position.y -= Math.sin(Math.PI * s) * (0.55 + 0.1 * Math.sin(t + i)) - 0.0;
        bead.rotation.set(0, t * 1.5 + i, 0);
        const p = 1 + 0.12 * Math.sin(t * 3 + i * 2 + k);
        bead.scale.setScalar(p);
      }
    }
    halo.rotation.z = t * 0.12;
    halo.children.forEach((c, i) => (c.rotation.z = (i % 2 ? -1 : 1) * t * 0.08 * (1 + (i % 3) * 0.3)));
    tongues.forEach((m, i) => (m.scale.y = 1 + 0.06 * Math.sin(t * 4.1 + i * 1.7)));
  }
  update(0);

  return {
    id: 3,
    name: 'Sceau des ruines',
    rarity: 'Commun',
    group,
    look: { rim: '#a7c0ff', floorGlow: 1.0, floorR: 8, crack: 0.3, crackCol: '#b5ccff', light: '#bcd0ff', lightI: 70 },
    update
  };
}
