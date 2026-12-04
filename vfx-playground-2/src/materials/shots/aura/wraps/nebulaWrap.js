import * as THREE from 'three';
import {
  Fn,
  float,
  vec2,
  vec3,
  vec4,
  exp,
  abs,
  fract,
  floor,
  sin,
  cos,
  log,
  atan,
  length,
  smoothstep,
  step,
  mix,
  pow,
  normalize,
  positionGeometry,
  varyingProperty,
  modelViewMatrix,
  cameraProjectionMatrix
} from 'three/tsl';
import { fbm3, hash12 } from '../../../../shaders/tsl/noise.js';
import { uTime, aaLine, particleQuads, shapes, C, softCap, vfxMat } from '../tsl.js';
import { G, sigil } from '../AuraCore.js';
import { decalPlane, billboard, flareShade, rot, TAU } from '../fx.js';
import { floorVortex, coreOrb } from '../horizon.js';
import { wingShade } from '../auras/t08_nebula_wings.js';
import { uGrow, uFlash } from './common.js';

/* --------------------------------------------------------------------------
 * Nebula Wings — attack particles (aura T8)
 *
 *   createNebulaWrap()    the attack flies as a star: a ribbon of nebula
 *                         (drifting galaxy fbm, twinkling stars, hot pink
 *                         edges) streams behind it, four small galaxy wings
 *                         (the T8 wing shader) sweep back and flap around it,
 *                         star sparkles and pink feathers peel off.
 *   createNebulaImpact()  a nebula bloom swells over the target, a galaxy
 *                         swirl and an infall vortex open on the floor, star
 *                         feathers drift down.
 *
 * Local frame of the wrap: head at the origin, travel along +Z.
 * -------------------------------------------------------------------------- */

const DEEP = '#0b1f8a';
const PURPLE = '#7a35ff';
const PINK = '#ff58d8';

/** Nebula colour + stars at plane point p (metres-ish), seed float. */
function nebula(p, seed, deep, purple, pink) {
  const t = uTime.mul(0.25);
  const n = fbm3(vec3(p.mul(1.6).add(vec2(t, t.mul(-0.6))), seed)).mul(0.5).add(0.5);
  const n2 = fbm3(vec3(p.mul(4.0).sub(vec2(t.mul(1.5), 0.0)), seed + 5.0)).mul(0.5).add(0.5);
  const neb = mix(deep, purple, smoothstep(0.35, 0.75, n)).mul(n2.mul(0.8).add(0.45)).add(pink.mul(smoothstep(0.62, 0.9, n2).mul(0.5)));
  const g = p.mul(14.0);
  const cell = floor(g);
  const h = hash12(cell.add(seed));
  const off = vec2(hash12(cell.add(17.0)), hash12(cell.add(41.0))).sub(0.5).mul(0.6);
  const sd = length(fract(g).sub(0.5).sub(off));
  const tw = sin(uTime.mul(h.mul(5.0).add(2.0)).add(h.mul(60.0))).mul(0.4).add(0.6);
  const star = step(0.84, h).mul(exp(sd.mul(sd).mul(-120.0))).mul(tw).mul(2.6);
  return { neb, star, n };
}

/** Camera-facing nebula ribbon along -Z, widening and swaying behind the head. */
function nebulaRibbon({ length: L, width, segs = 80 }) {
  const pos = [];
  const idx = [];
  for (let i = 0; i <= segs; i++) pos.push(i / segs, -1, 0, i / segs, 1, 0);
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const vUv = varyingProperty('vec2', 'vNebUv');
  const path = (s) => vec3(sin(s.mul(7.0).sub(uTime.mul(5.0))).mul(s).mul(width * 0.5), cos(s.mul(5.0).sub(uTime.mul(4.0))).mul(s).mul(width * 0.35), s.mul(-L));
  const m = vfxMat();
  m.vertexNode = Fn(() => {
    const s = positionGeometry.x;
    const side = positionGeometry.y;
    const a = modelViewMatrix.mul(vec4(path(s), 1.0)).toVar();
    const b = modelViewMatrix.mul(vec4(path(s.add(0.01)), 1.0));
    const t2 = normalize(b.xy.sub(a.xy).add(vec2(1e-5, 0.0)));
    const n2 = vec2(t2.y.negate(), t2.x);
    const scl = length(modelViewMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    const w = float(width).mul(float(0.35).add(s.mul(1.6))).mul(scl);
    a.xy.addAssign(n2.mul(side.mul(w)));
    vUv.assign(vec2(s, side));
    return cameraProjectionMatrix.mul(a);
  })();
  const deep = C(DEEP, 1.0);
  const purple = C(PURPLE, 1.1);
  const pink = C(PINK, 1.0);
  m.fragmentNode = Fn(() => {
    const s = vUv.x;
    const across = abs(vUv.y);
    const p = vec2(s.mul(L * 1.4), vUv.y.mul(float(0.35).add(s.mul(1.6)).mul(width)));
    const N = nebula(p.sub(vec2(uTime.mul(1.2), 0.0)), 1.7, deep, purple, pink);
    const edgeN = N.n.mul(0.35);
    const body = smoothstep(1.0, 0.55, across.add(edgeN.mul(s)));
    const rim = smoothstep(0.5, 0.92, across.add(edgeN.mul(0.5))).mul(body);
    const fade = smoothstep(0.0, 0.05, s).mul(float(1.0).sub(smoothstep(0.45, 1.0, s)));
    const col = N.neb.mul(body).add(pink.mul(rim.mul(1.4))).add(vec3(1.0).mul(N.star.mul(body)));
    return vec4(softCap(col.mul(fade).mul(G.level), 2.0, 0.8), 1.0);
  })();
  const mesh = new THREE.Mesh(g, m);
  mesh.renderOrder = 14;
  return mesh;
}

/** Feather shade on a 0..1 quad: tapered vane, central shaft, pink tip. */
function featherShade(puv, life) {
  const q = puv.sub(0.5).mul(2.0);
  const y = q.y.mul(0.5).add(0.5); //                       0 root → 1 tip
  const half = pow(y, 0.6).mul(float(1.0).sub(pow(y, 4.0))).mul(0.55);
  const vane = smoothstep(half.add(0.04), half.sub(0.04), abs(q.x));
  const barbs = fract(y.mul(14.0).sub(abs(q.x).mul(3.0))).mul(0.35).add(0.65);
  const shaft = aaLine(q.x, 0.04).mul(step(0.05, y));
  const col = mix(C(PURPLE, 1.1), C(PINK, 1.4), y).mul(vane.mul(barbs)).add(C('#ffe6fb', 1.6).mul(shaft));
  const fade = smoothstep(0.0, 0.1, life).mul(float(1.0).sub(smoothstep(0.65, 1.0, life)));
  return col.mul(fade);
}

export function createNebulaWrap({ radius = 0.36, length: L = 2.0 } = {}) {
  const group = new THREE.Group();
  group.add(nebulaRibbon({ length: L, width: radius * 1.3 }));

  // four small galaxy wings sweeping back from the head (T8 wing shader)
  const deep = C(DEEP, 0.9);
  const purple = C(PURPLE, 1.0);
  const pink = C(PINK, 1.0);
  const white = C('#ffffff', 1.0);
  const spin = new THREE.Group();
  group.add(spin);
  const wings = [];
  for (let i = 0; i < 4; i++) {
    const arm = new THREE.Group();
    arm.rotation.z = (i / 4) * TAU + Math.PI / 4;
    spin.add(arm);
    const piv = new THREE.Group();
    piv.rotation.y = Math.PI / 2; //  plane +x → -Z (back), plane +y → outward
    arm.add(piv);
    const w = decalPlane(20, 18, wingShade({ deep, purple, pink, starCol: white, seed: 1.3 + i * 2.1 }));
    w.position.set(8.0, 4.0, 0);
    w.renderOrder = 13;
    piv.add(w);
    piv.scale.setScalar(radius * 0.24);
    wings.push({ arm, piv, i, base: arm.rotation.z });
  }

  // star core at the head
  group.add(coreOrb({ scale: radius * 1.4, core: '#ffffff', mid: '#c07bff', deep: '#3a1fb8', level: G.level, intensity: 0.65, rays: 0.8 }));
  group.add(billboard([0, 0, 0], radius * 2.6, flareShade({ core: C('#ffe6fb', 1.2), glow: C('#6a5cff', 1.0), rays: 4, level: G.level, gain: 0.45, pulse: 6 })));

  // star sparkles + feathers peeling off
  const sp1 = C('#bcd0ff', 1.8);
  const sp2 = C('#ff8ae6', 1.6);
  group.add(
    particleQuads(
      40,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(4.7)).mul(0.6).add(0.9)).add(seed.mul(11.0)));
        const a = seed.mul(TAU * 17.0).add(life.mul(2.0));
        const r = fract(seed.mul(9.3)).mul(1.6).add(0.4).mul(radius).mul(life.add(1.0));
        return { pos: vec3(cos(a).mul(r), sin(a).mul(r), life.mul(-L)), size: fract(seed.mul(6.1)).mul(0.07).add(0.05), life };
      },
      (puv, seed, life) =>
        vec4(mix(sp1, sp2, step(0.6, fract(seed.mul(3.7)))).mul(shapes.star(puv)).mul(float(1.0).sub(life)).mul(sin(uTime.mul(8.0).add(seed.mul(80.0))).mul(0.4).add(0.65)).mul(G.level), 1.0)
    )
  );
  group.add(
    particleQuads(
      16,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(5.3)).mul(0.5).add(0.8)).add(seed.mul(7.0)));
        const a = seed.mul(TAU * 5.0).add(life.mul(1.5));
        const r = float(0.9).add(life.mul(1.4)).mul(radius);
        return { pos: vec3(cos(a).mul(r), sin(a).mul(r), life.mul(-L * 0.8)), size: fract(seed.mul(3.1)).mul(0.08).add(0.13), stretch: vec2(0.5, 1.0), rot: seed.mul(30.0).add(uTime.mul(3.0)), life };
      },
      (puv, seed, life) => vec4(featherShade(puv, life).mul(G.level), 1.0)
    )
  );

  function update(t) {
    spin.rotation.z = t * 1.6;
    for (const W of wings) {
      // beat around the travel axis: pairs of wings close and open like a stroke
      const flap = Math.sin(t * 9.0);
      W.arm.rotation.z = W.base + (W.i % 2 ? -1 : 1) * 0.32 * flap;
    }
  }
  update(0);
  return { group, update };
}

/** Nebula bloom over the target + galaxy swirl + infall vortex. */
export function createNebulaImpact({ radius = 0.75 } = {}) {
  const group = new THREE.Group();
  const deep = C(DEEP, 1.0);
  const purple = C(PURPLE, 1.2);
  const pink = C(PINK, 1.1);

  // swelling nebula ring
  group.add(
    particleQuads(
      1,
      () => ({ pos: vec3(0.0, 1.05, 0.0), size: float(1.0).add(uGrow.mul(2.3)) }),
      (puv) => {
        const q = puv.sub(0.5).mul(2.0);
        const r = length(q);
        const N = nebula(q.mul(1.4), 3.3, deep, purple, pink);
        const ring = exp(r.sub(0.62).div(0.2).pow(2.0).negate()).mul(N.n.mul(1.3).add(0.2));
        const inner = exp(r.mul(r).mul(-6.0)).mul(uFlash);
        const col = N.neb.mul(ring.mul(1.4)).add(pink.mul(ring.mul(smoothstep(0.55, 0.85, r)).mul(0.9))).add(vec3(1.0).mul(N.star.mul(ring))).add(C('#ffe6fb', 2.0).mul(inner));
        return vec4(softCap(col.mul(float(1.0).sub(smoothstep(0.9, 1.0, r))).mul(G.level), 2.0, 0.8), 1.0);
      }
    )
  );
  // white-pink star flash
  const orb = coreOrb({ scale: 1.5, core: '#ffffff', mid: '#ff7ae6', deep: '#4a2bd0', level: G.level.mul(uFlash), intensity: 1.2, rays: 0.9 });
  orb.position.y = 1.05;
  group.add(orb);

  // floor: infall vortex + galaxy swirl (the T8 floor, tightened)
  group.add(floorVortex({ radius: radius * 3.0, inner: '#7f9cff', outer: '#b04dff', level: G.level, intensity: 1.7, speed: 1.4 }));
  const vxA = C('#1a3cff', 1.0);
  const vxB = C('#9fb8ff', 1.0);
  const vxP = C('#b04dff', 1.0);
  const R = radius * 3.2;
  group.add(
    sigil(R, (p0, r0) => {
      const k = 9.5 / R;
      const p = p0.mul(k);
      const r = r0.mul(k).div(uGrow.max(0.05));
      const a = atan(p.y, p.x);
      const lr = log(r.add(0.3));
      const sw = a.mul(3.0).add(lr.mul(5.0)).sub(uTime.mul(2.0));
      const arms = pow(sin(sw).mul(0.5).add(0.5), 3.0);
      const n = fbm3(vec3(rot(p, uTime.mul(-0.5)).mul(0.45), 3.0)).mul(0.5).add(0.5);
      const body = arms.mul(n.mul(1.2).add(0.2)).mul(exp(r.mul(-0.32)));
      const fine = aaLine(fract(sw.div(TAU).mul(2.0)).sub(0.5), 0.04).mul(exp(r.mul(-0.25))).mul(0.6);
      const ring = aaLine(r.sub(7.2), 0.08).mul(0.9);
      return vxA.mul(body.mul(2.4)).add(vxB.mul(fine.add(ring))).add(vxP.mul(body.mul(n).mul(0.6)));
    })
  );

  // star feathers drifting down around the target
  group.add(
    particleQuads(
      22,
      (seed) => {
        const life = fract(uTime.mul(fract(seed.mul(3.9)).mul(0.25).add(0.35)).add(seed.mul(13.0)));
        const a = seed.mul(TAU * 11.0).add(life.mul(2.5));
        const r = fract(seed.mul(7.3)).mul(1.2).add(0.4);
        return {
          pos: vec3(cos(a).mul(r), float(2.6).sub(life.mul(2.5)), sin(a).mul(r)),
          size: fract(seed.mul(5.7)).mul(0.1).add(0.16),
          stretch: vec2(0.5, 1.0),
          rot: sin(uTime.mul(2.0).add(seed.mul(40.0))).mul(0.8).add(seed.mul(6.0)),
          life
        };
      },
      (puv, seed, life) => vec4(featherShade(puv, life).mul(G.level), 1.0)
    )
  );
  return { group };
}

/** Strike kit (see common.js). */
export const nebulaKit = {
  palette: { light: '#9b6dff', hot: '#ffe6fb', mid: '#b06dff', deep: '#3a1fb8', flash: '#d77bff', rim: '#6b6dff' },
  trail: [
    { name: 'nebula.stars', shape: 'SOFT', gravity: [0, 0.2, 0], drag: 1.8, turbulence: 0.9, rate: 120, burst: 90, size: 0.06, speed: 0.6, spread: 1.0, life: 1.1, spin: 0, burstSpeed: 3.0, tint: ['#ffe6fb', '#bcd0ff', '#ff8ae6'] },
    { name: 'nebula.feathers', shape: 'LEAF', gravity: [0, -0.5, 0], drag: 2.2, turbulence: 1.2, rate: 30, burst: 24, size: 0.17, speed: 0.5, spread: 0.9, life: 1.4, spin: 3, burstSpeed: 2.2, tint: ['#ff58d8', '#b06dff'] }
  ],
  createWrap: () => createNebulaWrap(),
  createImpact: () => createNebulaImpact()
};
