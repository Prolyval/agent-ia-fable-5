import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { Fn, float, vec2, vec3, vec4, exp, abs, fract, floor, sin, cos, atan, length, smoothstep, max, min, step, mix, pow, uv, positionWorld, normalWorld } from 'three/tsl';
import { snoise } from '../../../../shaders/tsl/noise.js';
import { uTime, aaLine, particleQuads, shapes, C, fresnel, softCap, bands } from '../tsl.js';
import { G, sigil } from '../AuraCore.js';
import { taperedTube, merge, TAU } from '../fx.js';

/* T4 · Racines spectrales
 *   glowing lime root tendrils rising behind the golem and curling into a heart /
 *   arch, studded with thorns; lime cracks radiate from the feet through the
 *   flagstones; leaf shards drift upward. */

const V = (x, y, z) => new THREE.Vector3(x, y, z);

function rootMaterial({ dark, mid, hot, seed = 0 }) {
  const m = new MeshBasicNodeMaterial({ fog: false });
  m.colorNode = Fn(() => {
    const s = uv().y;
    const a = uv().x;
    // sap pulses travelling up the root + veins along it
    const pulse = pow(fract(s.mul(3.0).sub(uTime.mul(0.45)).add(seed)), 6.0);
    const vein = aaLine(snoise(vec3(a.mul(4.0), s.mul(26.0), seed)).mul(0.5), 0.09);
    const rim = fresnel(positionWorld, normalWorld, 1.6);
    const v = rim.mul(0.55).add(vein.mul(0.35)).add(pulse.mul(0.5)).add(s.mul(0.15));
    const col = bands(v, dark, mid, hot, 0.3, 0.62);
    return softCap(col.mul(G.level.mul(0.85).add(0.15)), 2.2, 0.8);
  })();
  return m;
}

export function createSpectralRoots() {
  const group = new THREE.Group();
  const roots = new THREE.Group();
  roots.position.z = -1.4;
  group.add(roots);

  const dark = C('#1e6b06', 0.55);
  const mid = C('#7cff2a', 1.0);
  const hot = C('#e9ffb0', 2.0);
  const mat = rootMaterial({ dark, mid, hot });
  const thornMat = rootMaterial({ dark, mid, hot, seed: 0.37 });

  const paths = [];
  for (const s of [-1, 1]) {
    const m = (x, y, z) => V(s * x, y, z);
    // main heart lobe: from behind the feet up and out, over the top, curling inward
    paths.push({ pts: [m(0.9, -0.2, 0), m(2.1, 2.2, -0.2), m(4.2, 4.8, -0.3), m(5.3, 7.6, -0.2), m(4.6, 10.4, 0), m(2.7, 11.6, 0.1), m(0.9, 10.6, 0.2), m(1.0, 9.0, 0.3), m(2.2, 8.7, 0.3), m(2.5, 9.7, 0.3), m(1.8, 10.0, 0.3)], r: 0.34 });
    // outer tendril curling outward
    paths.push({ pts: [m(4.3, 5.0, -0.3), m(5.9, 5.6, 0.1), m(7.1, 7.0, 0.3), m(7.0, 8.6, 0.4), m(6.0, 9.0, 0.5), m(5.6, 8.1, 0.5), m(6.2, 7.7, 0.5)], r: 0.2 });
    // inner thin vine
    paths.push({ pts: [m(1.6, 0.0, 0.4), m(3.3, 1.8, 0.3), m(3.9, 4.0, 0.2), m(3.2, 6.6, 0.4), m(2.0, 7.4, 0.6), m(1.7, 6.6, 0.7), m(2.3, 6.3, 0.7)], r: 0.13 });
    // low ground tendril in front
    paths.push({ pts: [m(2.4, -0.15, 2.0), m(4.0, 0.9, 2.6), m(5.6, 1.2, 2.4), m(6.4, 2.3, 2.0), m(5.8, 3.1, 1.9), m(5.1, 2.6, 1.9), m(5.5, 2.1, 1.9)], r: 0.17 });
    // upper sprig near the top of the lobe
    paths.push({ pts: [m(3.9, 10.9, 0), m(4.6, 12.4, 0.3), m(3.8, 13.2, 0.4), m(3.2, 12.6, 0.4), m(3.7, 12.2, 0.4)], r: 0.11 });
  }

  const geos = [];
  const thorns = [];
  const cone = new THREE.ConeGeometry(1, 1, 5, 1);
  cone.translate(0, 0.5, 0);
  const Q = new THREE.Quaternion();
  const up = V(0, 1, 0);
  const M = new THREE.Matrix4();
  for (const [pi, P] of paths.entries()) {
    const curve = new THREE.CatmullRomCurve3(P.pts, false, 'centripetal');
    const segs = Math.round(curve.getLength() * 9);
    const g = taperedTube(curve, segs, 9, (s) => P.r * (1 - 0.82 * s) * (1 + 0.25 * Math.sin(s * 40)) + 0.02);
    geos.push(g);
    // thorns along the root, alternating sides, pointing outward and slightly forward along the root
    const frames = g.userData.frames;
    const n = Math.floor(curve.getLength() * 1.6);
    for (let k = 1; k < n; k++) {
      const s = k / n;
      if (s > 0.9) continue;
      const i = Math.round(s * segs);
      const p = curve.getPointAt(s);
      const ang = k * 2.3 + pi;
      const dir = V(0, 0, 0).addScaledVector(frames.normals[i], Math.cos(ang)).addScaledVector(frames.binormals[i], Math.sin(ang)).normalize();
      dir.addScaledVector(frames.tangents[i], 0.55).normalize();
      const rr = P.r * (1 - 0.82 * s) + 0.02;
      const len = 0.25 + rr * 2.6;
      Q.setFromUnitVectors(up, dir);
      M.compose(p.clone().addScaledVector(dir, rr * 0.6), Q, V(rr * 0.55 + 0.03, len, rr * 0.55 + 0.03));
      const c = cone.clone().applyMatrix4(M);
      thorns.push(c);
    }
  }
  const rootMesh = new THREE.Mesh(merge(geos), mat);
  roots.add(rootMesh);
  const thornMesh = new THREE.Mesh(merge(thorns), thornMat);
  roots.add(thornMesh);

  // ---- ground cracks radiating from the feet ---------------------------------------
  const crackHot = C('#d9ff8a', 1.0);
  const crackGlow = C('#56d10e', 1.0);
  group.add(
    sigil(10.5, (p, r, a) => {
      const N = 11.0;
      const w = snoise(vec3(p.mul(0.35), 2.0)).mul(0.55).add(snoise(vec3(p.mul(1.2), 5.0)).mul(0.12));
      const aa = a.div(TAU).mul(N).add(w);
      const fa = fract(aa).sub(0.5);
      const id = floor(aa);
      const len = fract(sin(id.mul(12.9898)).mul(43758.5453)).mul(5.5).add(4.0);
      const d = fa.mul(r).mul(TAU / N);
      const taper = float(1.0).sub(smoothstep(len.mul(0.5), len, r)).mul(smoothstep(0.8, 1.6, r));
      const main = aaLine(d, taper.mul(0.09).add(0.015)).mul(taper);
      // side branches
      const fb = fract(aa.mul(3.0).add(snoise(vec3(p.mul(0.8), 9.0)).mul(0.6))).sub(0.5);
      const br = aaLine(fb.mul(r).mul(TAU / (N * 3)), 0.03).mul(smoothstep(2.5, 3.5, r)).mul(float(1.0).sub(smoothstep(4.0, 7.0, r))).mul(0.6);
      const flick = snoise(vec3(p.mul(0.4), uTime.mul(0.8))).mul(0.25).add(0.9);
      const pool = exp(r.mul(r).mul(-0.06));
      return crackHot.mul(main.add(br).mul(2.0).mul(flick)).add(crackGlow.mul(main.add(br).mul(0.8).add(pool.mul(0.35))));
    })
  );

  // ---- leaf shards + motes ------------------------------------------------------------
  const leaf = C('#b4ff4a', 1.6);
  const leafEdge = C('#2f9a0a', 1.0);
  group.add(
    particleQuads(
      48,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(5.1)).mul(0.06).add(0.05)).add(seed.mul(7.0)));
        const a = seed.mul(TAU * 9.0).add(life.mul(2.0));
        const r = fract(seed.mul(11.3)).mul(5.0).add(3.0);
        return {
          pos: vec3(a.cos().mul(r), life.mul(13.0).add(0.3), a.sin().mul(r).mul(0.6).add(0.3)),
          size: fract(seed.mul(3.7)).mul(0.35).add(0.28),
          stretch: vec2(0.45, 1.0),
          rot: seed.mul(20.0).add(uTime.mul(fract(seed.mul(2.3)).sub(0.5).mul(3.0))),
          life
        };
      },
      (puv, seed, life) => {
        const q = puv.sub(0.5).mul(2.0);
        const d = abs(q.x).add(q.y.mul(q.y).mul(0.6));
        const body = float(1.0).sub(smoothstep(0.75, 0.95, d));
        const rib = aaLine(q.x, 0.06);
        const fade = smoothstep(0.0, 0.1, life).mul(float(1.0).sub(smoothstep(0.75, 1.0, life)));
        return vec4(mix(leafEdge, leaf, rib.add(float(1.0).sub(d)).min(1.0)).mul(body).mul(fade).mul(G.level), 1.0);
      }
    )
  );
  const mote = C('#d8ff9a', 1.4);
  group.add(
    particleQuads(
      60,
      (seed) => {
        const a = seed.mul(TAU * 13.0).add(uTime.mul(0.2));
        const r = fract(seed.mul(7.3)).mul(7.0).add(1.5);
        const y = fract(seed.mul(3.1).add(uTime.mul(0.04))).mul(12.0);
        return { pos: vec3(a.cos().mul(r), y, a.sin().mul(r).mul(0.6)), size: fract(seed.mul(9.7)).mul(0.12).add(0.06) };
      },
      (puv, seed) => vec4(mote.mul(shapes.soft(puv)).mul(sin(uTime.mul(2.5).add(seed.mul(40.0))).mul(0.4).add(0.7)).mul(G.level), 1.0)
    )
  );

  function update(t) {
    roots.rotation.y = 0.08 * Math.sin(t * 0.3);
    const k = 1 + 0.012 * Math.sin(t * 1.4);
    roots.scale.set(k, 1 + 0.018 * Math.sin(t * 1.4 + 0.6), k);
  }

  return {
    id: 4,
    name: 'Racines spectrales',
    rarity: 'Peu commun',
    group,
    look: { rim: '#8cff3a', floorGlow: 1.3, floorR: 7, crack: 0.25, crackCol: '#9cff4a', light: '#9dff4a', lightI: 70 },
    update
  };
}
