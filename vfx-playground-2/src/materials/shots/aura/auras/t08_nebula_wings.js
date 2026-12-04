import * as THREE from 'three';
import { float, vec2, vec3, vec4, exp, abs, fract, floor, sin, cos, atan, length, smoothstep, max, min, step, mix, pow, log, dot } from 'three/tsl';
import { snoise, fbm3, hash12 } from '../../../../shaders/tsl/noise.js';
import { uTime, aaLine, particleQuads, shapes, C, softCap } from '../tsl.js';
import { G, sigil } from '../AuraCore.js';
import { decalPlane, billboard, flareShade, rot, TAU } from '../fx.js';
import { floorVortex, coreOrb } from '../horizon.js';

/* T8 · Ailes de nébuleuse
 *   two great wings made of galaxy: feather lobes defined by a union of pointed
 *   ellipses, filled with drifting nebula fbm and twinkling stars, hot pink edges;
 *   a blue swirl vortex on the floor and sparkles everywhere. */

const D = Math.PI / 180;
// feather lobes: angle from +x (deg), length, half-width
const LOBES = [
  [78, 7.6, 1.05],
  [58, 9.0, 1.25],
  [38, 9.4, 1.3],
  [18, 8.6, 1.2],
  [-2, 7.0, 1.05],
  [-26, 5.0, 0.95],
  [-48, 3.8, 0.8]
];

export function wingShade({ deep, purple, pink, starCol, seed }) {
  return (p0) => {
    const p = p0.add(vec2(8.0, 4.0)); // root of the wing at (-8, -4) in plane space
    let e = float(10.0);
    let vein = float(0.0);
    for (const [deg, L, W] of LOBES) {
      const q = rot(p, -deg * D);
      const ux = q.x.sub(L / 2).div(L / 2);
      const uy = q.y.div(W);
      const ek = pow(abs(ux), 1.6).add(uy.mul(uy));
      e = min(e, ek);
      vein = max(vein, aaLine(q.y, 0.03).mul(step(0.0, q.x)).mul(float(1.0).sub(smoothstep(0.2, 1.0, abs(ux)))));
    }
    const mask = float(1.0).sub(smoothstep(0.86, 1.0, e));
    const edge = smoothstep(0.45, 0.97, e).mul(mask);
    const t = uTime.mul(0.06);
    const n = fbm3(vec3(p.mul(0.32).add(vec2(t, t.mul(-0.6))), seed)).mul(0.5).add(0.5);
    const n2 = fbm3(vec3(p.mul(0.9).sub(vec2(t.mul(1.5), 0.0)), seed + 5.0)).mul(0.5).add(0.5);
    const neb = mix(deep, purple, smoothstep(0.35, 0.75, n)).mul(n2.mul(0.8).add(0.45));
    // stars on a jittered grid
    const g = p.mul(3.2);
    const cell = floor(g);
    const h = hash12(cell.add(seed));
    const off = vec2(hash12(cell.add(17.0)), hash12(cell.add(41.0))).sub(0.5).mul(0.6);
    const sd = length(fract(g).sub(0.5).sub(off));
    const tw = sin(uTime.mul(h.mul(4.0).add(1.5)).add(h.mul(60.0))).mul(0.4).add(0.6);
    const star = step(0.86, h).mul(exp(sd.mul(sd).mul(-160.0))).mul(tw).mul(2.4);
    const col = neb.mul(0.9).add(pink.mul(pow(edge, 1.5).mul(1.6))).add(starCol.mul(star)).add(purple.mul(vein.mul(0.25)));
    // soft outer glow beyond the silhouette
    const outer = exp(max(e.sub(1.0), 0.0).mul(-6.0)).mul(float(1.0).sub(mask)).mul(0.25);
    return col.mul(mask).add(pink.mul(outer)).mul(G.level);
  };
}

export function createNebulaWings() {
  const group = new THREE.Group();
  const deep = C('#0b1f8a', 0.9);
  const purple = C('#7a35ff', 1.0);
  const pink = C('#ff58d8', 1.0);
  const starCol = C('#ffffff', 1.0);

  const wings = [];
  for (const s of [-1, 1]) {
    const piv = new THREE.Group();
    piv.position.set(s * 0.7, 5.6, -1.7);
    const w = decalPlane(20, 18, wingShade({ deep, purple, pink, starCol, seed: s > 0 ? 1.3 : 7.9 }));
    w.position.set(8.0, 4.0, 0);
    piv.add(w);
    piv.scale.set(s * 0.86, 0.86, 0.86);
    group.add(piv);
    wings.push({ piv, s });
  }

  // heart of the wings: a soft star behind the golem's back
  const flareCore = C('#ffe6fb', 1.0);
  const flareGlow = C('#6a5cff', 1.0);
  group.add(billboard([0, 6.0, -2.0], 5.5, flareShade({ core: flareCore, glow: flareGlow, rays: 4, level: G.level, gain: 0.8, pulse: 1.6 })));

  // sparkles
  const sp1 = C('#bcd0ff', 1.8);
  const sp2 = C('#ff8ae6', 1.6);
  group.add(
    particleQuads(
      110,
      (seed) => {
        const a = seed.mul(TAU * 17.0).add(uTime.mul(0.08));
        const r = fract(seed.mul(9.3)).mul(10.0).add(1.5);
        const y = fract(seed.mul(4.1).add(uTime.mul(0.03))).mul(13.0);
        return { pos: vec3(a.cos().mul(r), y, a.sin().mul(r).mul(0.5).sub(0.5)), size: fract(seed.mul(6.1)).mul(0.3).add(0.12), rot: float(0.0) };
      },
      (puv, seed) => {
        const tw = sin(uTime.mul(2.6).add(seed.mul(80.0))).mul(0.5).add(0.55);
        return vec4(mix(sp1, sp2, step(0.65, fract(seed.mul(3.7)))).mul(shapes.star(puv)).mul(tw).mul(G.level), 1.0);
      }
    )
  );

  // blue swirl vortex on the floor (horizon path: ridged infall vortex + analytic swirl)
  group.add(floorVortex({ radius: 8.5, inner: '#7f9cff', outer: '#b04dff', level: G.level, intensity: 1.6, speed: 0.7 }));
  const vxA = C('#1a3cff', 1.0);
  const vxB = C('#9fb8ff', 1.0);
  const vxP = C('#b04dff', 1.0);
  group.add(
    sigil(9.5, (p, r, a) => {
      const lr = log(r.add(0.3));
      const sw = a.mul(3.0).add(lr.mul(5.0)).sub(uTime.mul(1.2));
      const arms = pow(sin(sw).mul(0.5).add(0.5), 3.0);
      const n = fbm3(vec3(rot(p, uTime.mul(-0.25)).mul(0.45), 3.0)).mul(0.5).add(0.5);
      const body = arms.mul(n.mul(1.2).add(0.2)).mul(exp(r.mul(-0.32)));
      const fine = aaLine(fract(sw.div(TAU).mul(2.0)).sub(0.5), 0.04).mul(exp(r.mul(-0.25))).mul(0.6);
      const ring = aaLine(r.sub(7.2), 0.05).mul(0.9).add(aaLine(r.sub(7.7), 0.025).mul(0.5));
      const eye = exp(r.mul(r).mul(-0.5)).mul(0.8);
      return vxA.mul(body.mul(2.4)).add(vxB.mul(fine.add(ring).add(eye))).add(vxP.mul(body.mul(n).mul(0.6)));
    })
  );

  function update(t) {
    for (const W of wings) {
      const flap = Math.sin(t * 1.25);
      W.piv.rotation.y = W.s * (-0.32 + 0.16 * flap);
      W.piv.rotation.z = W.s * 0.04 * flap;
      W.piv.position.y = 5.3 + 0.15 * Math.sin(t * 1.25 - 0.6);
    }
  }
  update(0);

  return {
    id: 8,
    name: 'Ailes de nébuleuse',
    rarity: 'Rare',
    group,
    look: { rim: '#6b6dff', floorGlow: 1.4, floorR: 8, crack: 0.15, crackCol: '#8a7dff', light: '#7c6dff', lightI: 80, light2: '#ff66dd' },
    update
  };
}
