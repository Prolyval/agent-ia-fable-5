import * as THREE from 'three';
import { Fn, float, vec2, vec3, vec4, abs, atan, cos, dot, exp, fwidth, length, max, min, mix, normalize, normalView, positionView, pow, sin, smoothstep, uv } from 'three/tsl';
import { snoise, fbm3 } from '../../../shaders/tsl/noise.js';
import { uTime, vfxMat, particleQuads, softCap } from '../aura/tsl.js';
import { G } from '../aura/AuraCore.js';
import { rot, taperedTube } from '../aura/fx.js';
import { auraValue } from '../aura/wraps/common.js';

/* --------------------------------------------------------------------------
 * Ichor — black viscous liquid with blood-red glowing rims.
 *
 * One procedural field drives every piece of the spell: a burst of black
 * liquid strands (domain-warped noise inside a 4-lobed envelope that expands
 * and then dissolves), lit only by its edges — a hot red rim line on every
 * boundary, a red band just inside it, thin red veins in the body, white-pink
 * hot pools near the edges and a soft red halo outside.
 *
 * Normal blending with premultiplied alpha: the black body really darkens
 * what is behind it, the red light is added on top.
 *
 * Per-object state (`object.userData.aura`, see wraps/common.js):
 *   time, level, k (0..1 burst phase), and for tendrils `reveal` / `retract`.
 * -------------------------------------------------------------------------- */

export const ICHOR = {
  red: '#ff1a12',
  hot: '#ffc6cc',
  deep: '#3a0000'
};

const RED = vec3(1.0, 0.045, 0.03);
const HOT = vec3(1.0, 0.72, 0.76);
const BODY = vec3(0.012, 0.0, 0.0);

/** Phase of the burst, per object. */
export const uK = auraValue('k', 0);
const uSeed = auraValue('seed', 0);

/**
 * The ichor field at p (unit disc, |p| = 1 at the edge of the quad).
 * Returns { rgb, a } — premultiplied colour (HDR) and coverage.
 */
export function ichorField(p, k, seed, { lobes = 4, twist = 1.4, heat = 1.0, holeMax = 0.3, rim = RED, hot: hotCol = HOT, body: bodyCol = BODY } = {}) {
  const kk = k.clamp(0.0, 1.0);
  const g = float(1.0).sub(pow(float(1.0).sub(kk.mul(1.6).min(1.0)), 3.0)).max(0.04); //  expansion
  const r = length(p);
  const rr = r.div(g);
  const a = atan(p.y, p.x);

  // swirl + warp (the strands curl around the centre)
  const qr = rot(p.div(g), float(twist).mul(float(1.0).sub(rr).max(0.0)).add(kk.mul(0.7)));
  const w1 = fbm3(vec3(qr.mul(1.7), seed));
  const w2 = fbm3(vec3(qr.mul(1.7).add(4.3), seed.add(1.7)));
  const qw = qr.add(vec2(w1, w2).mul(0.6));
  const n1 = fbm3(vec3(qw.mul(1.6), seed.add(kk.mul(0.6))));
  const rid = float(1.0).sub(abs(snoise(vec3(qw.mul(3.0), seed.mul(1.3).add(2.0).add(kk.mul(0.4))))));

  // 4-lobed envelope with a hollow heart
  const lobe = cos(a.mul(lobes).add(w1.mul(1.4)).add(seed)).mul(0.5).add(0.5);
  const outerR = pow(lobe, 1.2).mul(0.5).add(0.47);
  const env = smoothstep(outerR, outerR.mul(0.62), rr);
  const hole = kk.mul(holeMax).add(0.03);
  const envIn = smoothstep(hole, hole.add(0.16), rr);

  // liquid density; 0 is the surface
  const dissolve = smoothstep(0.45, 1.0, kk).mul(0.62);
  const shape = env.mul(envIn);
  // radial strands: noise fast around the centre, slow along the radius (no angle seam)
  const aw = atan(qw.y, qw.x);
  const rw = length(qw);
  const streak = fbm3(vec3(cos(aw).mul(2.4), sin(aw).mul(2.4), rw.mul(0.9).sub(kk.mul(0.9)).add(seed)));
  const holes = snoise(vec3(qw.mul(4.2), seed.add(11.0)));
  const d = n1.mul(0.4).add(streak.mul(0.85)).add(rid.mul(0.15)).add(shape.mul(1.15)).sub(0.78).sub(holes.mul(0.22)).sub(dissolve);
  const fw = fwidth(d).max(0.002);
  const body = smoothstep(fw.negate(), fw, d);

  // light: rim line, inner band, veins, hot pools, outer halo
  const rimL = exp(abs(d).div(fw.mul(1.1).add(0.006)).negate());
  const contour = exp(abs(d.mul(3.0).fract().sub(0.5)).div(fw.mul(3.0).add(0.02)).negate()).mul(body).mul(exp(d.mul(-5.0))).mul(0.08);
  const band = float(1.0).sub(smoothstep(0.0, 0.06, d)).mul(body);
  const vein = exp(abs(snoise(vec3(qw.mul(5.2), seed.add(9.0)))).div(0.05).negate()).mul(body).mul(smoothstep(0.04, 0.25, d));
  const hn = snoise(vec3(qw.mul(2.1), seed.add(5.0).add(kk.mul(0.3)))).mul(0.5).add(0.5);
  const hot = smoothstep(0.68, 0.88, hn).mul(smoothstep(0.0, 0.05, d)).mul(float(1.0).sub(smoothstep(0.12, 0.32, d)));
  const halo = exp(min(d, 0.0).mul(10.0)).mul(float(1.0).sub(body)).mul(shape);

  const burn = float(heat).mul(float(1.25).sub(kk.mul(0.75)));
  const emis = rim.mul(rimL.mul(1.8).add(band.mul(0.22)).add(vein.mul(0.18)).add(contour).add(halo.mul(0.45)).add(hot.mul(1.4)))
    .add(hotCol.mul(hot.mul(1.6)))
    .mul(burn);
  const fadeEdge = float(1.0).sub(smoothstep(0.88, 1.0, r));
  const rgb = bodyCol.mul(body).add(bodyCol.mul(band).mul(3.0)).add(emis).mul(fadeEdge);
  const alpha = body.mul(0.95).add(halo.mul(0.3)).min(1.0).mul(fadeEdge);
  return { rgb, a: alpha };
}

/** Premultiplied normal-blend material. */
export function ichorMat(opts = {}) {
  const m = vfxMat({ additive: false, ...opts });
  m.premultipliedAlpha = true;
  return m;
}

/** Shade a quad (uv 0..1) with the field; reads k / seed / level per object. */
function fieldShade(opts) {
  return (puv) => {
    const p = puv.sub(0.5).mul(2.0);
    const F = ichorField(p, uK, uSeed, opts);
    return vec4(softCap(F.rgb.mul(G.level), 2.6, 0.8), F.a.mul(G.level));
  };
}

/** Flat ichor pool on the floor, `radius` metres. */
export function ichorPool(radius, opts = {}) {
  const m = ichorMat();
  const shade = fieldShade(opts);
  m.fragmentNode = Fn(() => shade(uv()))();
  const g = new THREE.PlaneGeometry(radius * 2, radius * 2);
  g.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(g, m);
  mesh.position.y = 0.035;
  mesh.renderOrder = 3;
  return mesh;
}

/** Camera-facing ichor burst, `size` metres, centred at `pos`. */
export function ichorBurst(size, pos = [0, 0, 0], opts = {}) {
  const shade = fieldShade(opts);
  return particleQuads(1, () => ({ pos: vec3(pos[0], pos[1], pos[2]), size: float(size) }), (puv) => shade(puv), { additive: false });
}

/** Make particleQuads' material premultiplied (it is created inside). */
export function premultiply(mesh) {
  mesh.material.premultipliedAlpha = true;
  return mesh;
}

/**
 * Ichor tendril: a tapered tube along `curve`, black liquid with a red fresnel
 * rim, red veins flowing toward the tip and hot pools. `reveal` (0..1) grows it
 * from root to tip, `retract` (0..1) pulls it back from the root.
 */
export function ichorTendril(curve, { radius = 0.14, segs = 140, seed = 0 } = {}) {
  const geo = taperedTube(curve, segs, 10, (s) => radius * (0.35 + 0.65 * Math.pow(1 - s, 0.7)) * (1 + 0.25 * Math.sin(s * 23 + seed * 5)) + 0.012);
  const m = ichorMat({ side: THREE.FrontSide, depthWrite: false });
  const uReveal = auraValue('reveal', 1);
  const uRetract = auraValue('retract', 0);
  m.fragmentNode = Fn(() => {
    const s = uv().y;
    const ang = uv().x;
    const front = uReveal.mul(1.08);
    const cut = smoothstep(front, front.sub(0.04), s).mul(smoothstep(uRetract.mul(1.05).sub(0.04), uRetract.mul(1.05), s));
    // pseudo-fresnel from the tube angle (bright at the silhouette, black at the core)
    const facing = abs(dot(normalize(normalView), normalize(positionView.negate())));
    const sil = pow(float(1.0).sub(facing), 2.6);
    const q = vec2(ang.mul(3.0), s.mul(26.0).sub(uTime.mul(3.5)));
    const n = snoise(vec3(q, float(seed)));
    const vein = exp(abs(n).div(0.07).negate());
    const hn = snoise(vec3(q.mul(vec2(1.0, 0.35)), float(seed).add(4.0))).mul(0.5).add(0.5);
    const hot = smoothstep(0.72, 0.9, hn);
    const tipGlow = smoothstep(front.sub(0.12), front, s).mul(1.5);
    const emis = RED.mul(sil.mul(2.4).add(vein.mul(0.35)).add(tipGlow).add(hot.mul(sil).mul(1.2))).add(HOT.mul(hot.mul(sil).mul(1.6)));
    const rgb = BODY.add(emis).mul(cut).mul(G.level);
    return vec4(softCap(rgb, 2.6, 0.8), cut.mul(G.level).mul(0.97));
  })();
  const mesh = new THREE.Mesh(geo, m);
  mesh.renderOrder = 9;
  return mesh;
}

/**
 * Black ichor droplets with red rims, ballistic from `origin`: they spray out
 * at `uK` = 0 and fall under gravity. Pure function of k (seekable).
 */
export function ichorDroplets(count, { speed = 6.0, up = 4.0, gravity = 9.0, span = 1.2, size = 0.12, origin = [0, 0, 0] } = {}) {
  const mesh = particleQuads(
    count,
    (seed) => {
      const tt = uK.mul(span).sub(seed.mul(0.08)).max(0.0);
      const a = seed.mul(Math.PI * 2 * 37.0);
      const sp = seed.mul(13.7).fract().mul(0.7).add(0.3).mul(speed);
      const vy = seed.mul(7.3).fract().mul(up).add(up * 0.25);
      const x = cos(a).mul(sp).mul(tt);
      const z = sin(a).mul(sp).mul(tt);
      const y = max(vy.mul(tt).sub(tt.mul(tt).mul(gravity * 0.5)), float(0.02));
      const life = uK.mul(1.15).min(1.0);
      return { pos: vec3(x.add(origin[0]), y.add(origin[1]), z.add(origin[2])), size: seed.mul(3.1).fract().mul(size).add(size * 0.4), rot: a, stretch: vec2(0.8, 1.25), life };
    },
    (puv, seed, life) => {
      const q = puv.sub(0.5).mul(2.0);
      const r = length(q);
      const body = smoothstep(1.0, 0.8, r);
      const rim = exp(abs(r.sub(0.78)).mul(-14.0));
      const spec = exp(length(q.sub(vec2(-0.3, 0.3))).mul(-9.0));
      const live = float(1.0).sub(smoothstep(0.75, 1.0, life)).mul(smoothstep(0.0, 0.02, life));
      const rgb = BODY.mul(body).add(RED.mul(rim.mul(1.8))).add(HOT.mul(spec.mul(1.2)));
      return vec4(rgb.mul(live).mul(G.level), body.mul(0.95).mul(live).mul(G.level));
    },
    { additive: false }
  );
  return premultiply(mesh);
}

/** Additive red sparks/embers rising (time based, loop) inside `radius`. */
export function ichorEmbers(count, radius, height = 2.5) {
  return particleQuads(
    count,
    (seed) => {
      const life = uTime.mul(seed.mul(4.1).fract().mul(0.5).add(0.45)).add(seed.mul(9.0)).fract();
      const a = seed.mul(Math.PI * 2 * 11.0).add(life.mul(1.5));
      const rr = seed.mul(17.3).fract().sqrt().mul(radius);
      return { pos: vec3(cos(a).mul(rr), life.mul(height), sin(a).mul(rr)), size: seed.mul(5.1).fract().mul(0.05).add(0.03), rot: float(0.0), life };
    },
    (puv, seed, life) => {
      const q = puv.sub(0.5).mul(2.0);
      const glow = exp(q.dot(q).mul(-5.0));
      return vec4(mix(HOT, RED, life).mul(glow).mul(float(1.0).sub(life)).mul(2.0).mul(G.level).mul(auraValue('embers', 0)), 1.0);
    }
  );
}

/** Dark liquid orb (charge) — a sphere with the field mapped by view-facing uv. */
export function ichorOrb(radius) {
  return ichorBurst(radius * 2.6, [0, 0, 0], { lobes: 5, twist: 2.4, holeMax: 0.0 });
}

/** Black-red droplets sucked in from `radius` toward the origin (charge), looping on uTime. */
export function ichorInflow(count, radius, height = 1.2) {
  const mesh = particleQuads(
    count,
    (seed) => {
      const life = uTime.mul(seed.mul(3.7).fract().mul(0.6).add(0.9)).add(seed.mul(9.0)).fract();
      const a = seed.mul(Math.PI * 2 * 13.0).add(life.mul(2.2));
      const rr = float(1.0).sub(life).pow(1.5).mul(radius).add(0.05);
      const y = seed.mul(5.7).fract().sub(0.5).mul(height).mul(float(1.0).sub(life));
      return { pos: vec3(cos(a).mul(rr), y, sin(a).mul(rr)), size: seed.mul(3.3).fract().mul(0.08).add(0.06).mul(float(1.0).sub(life.mul(0.6))), rot: a, stretch: vec2(0.7, 1.4), life };
    },
    (puv, seed, life) => {
      const q = puv.sub(0.5).mul(2.0);
      const r = length(q);
      const body = smoothstep(1.0, 0.75, r);
      const rim = exp(abs(r.sub(0.75)).mul(-12.0));
      const live = smoothstep(0.0, 0.15, life).mul(float(1.0).sub(smoothstep(0.85, 1.0, life)));
      const rgb = BODY.mul(body).add(RED.mul(rim.mul(2.0)));
      return vec4(rgb.mul(live).mul(G.level), body.mul(0.95).mul(live).mul(G.level));
    },
    { additive: false }
  );
  return premultiply(mesh);
}
