import {
  Fn,
  If,
  float,
  vec2,
  vec3,
  vec4,
  mat2,
  abs,
  cos,
  cross,
  dot,
  floor,
  fract,
  max,
  min,
  normalize,
  sin,
  sqrt,
  step
} from 'three/tsl';

/**
 * Procedural noise library in TSL — 1:1 port of `src/shaders/lib/noise.glsl.js`.
 *
 * Preserves exact constants, permutation polynomials, octave counts, and seeds so
 * procedural VFX patterns match the WebGL render.
 */

export const mod289v3 = Fn(([x]) => x.sub(floor(x.mul(1.0 / 289.0)).mul(289.0)));
export const mod289v4 = Fn(([x]) => x.sub(floor(x.mul(1.0 / 289.0)).mul(289.0)));
export const permute289 = Fn(([x]) => mod289v4(x.mul(34.0).add(1.0).mul(x)));
export const taylorInvSqrt4 = Fn(([r]) => float(1.79284291400159).sub(r.mul(0.85373472095314)));

export const hash11 = Fn(([p_in]) => {
  const p = fract(float(p_in).mul(0.1031)).toVar();
  p.mulAssign(p.add(33.33));
  p.mulAssign(p.add(p));
  return fract(p);
});

export const hash12 = Fn(([p_in]) => {
  const p3 = fract(vec3(p_in.xyx).mul(0.1031)).toVar();
  p3.addAssign(dot(p3, p3.yzx.add(33.33)));
  return fract(p3.x.add(p3.y).mul(p3.z));
});

export const hash21 = Fn(([p_in]) => {
  const p3 = fract(vec3(p_in).mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  p3.addAssign(dot(p3, p3.yzx.add(33.33)));
  return fract(p3.xx.add(p3.yz).mul(p3.zy));
});

export const hash31 = Fn(([p_in]) => {
  const p3 = fract(vec3(p_in).mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  p3.addAssign(dot(p3, p3.yxz.add(33.33)));
  return fract(p3.xxy.add(p3.yzz).mul(p3.zyx));
});

export const hash13 = Fn(([p3_in]) => {
  const p3 = fract(p3_in.mul(0.1031)).toVar();
  p3.addAssign(dot(p3, p3.zyx.add(31.32)));
  return fract(p3.x.add(p3.y).mul(p3.z));
});

/* ---- Ashima / Stefan Gustavson 3D simplex noise ---- */
export const snoise = Fn(([v]) => {
  const C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const D = vec4(0.0, 0.5, 1.0, 2.0);

  // Keep i0, g0..g3, and m0 immutable: mutating a .toVar() that earlier lazy
  // expressions reference (e.g. `i.assign(mod289v3(i))`) corrupts x0..x3 whenever
  // any input coordinate is negative or >= 289.
  const i0 = floor(v.add(dot(v, C.yyy))).toVar();
  const x0 = v.sub(i0).add(dot(i0, C.xxx)).toVar();

  const g = step(x0.yzx, x0.xyz).toVar();
  const l = float(1.0).sub(g);
  const i1 = min(g.xyz, l.zxy).toVar();
  const i2 = max(g.xyz, l.zxy).toVar();

  const x1 = x0.sub(i1).add(C.xxx).toVar();
  const x2 = x0.sub(i2).add(C.yyy).toVar();
  const x3 = x0.sub(D.yyy).toVar();

  const i = mod289v3(i0).toVar();
  const p = permute289(
    permute289(
      permute289(i.z.add(vec4(0.0, i1.z, i2.z, 1.0)))
        .add(i.y)
        .add(vec4(0.0, i1.y, i2.y, 1.0))
    )
      .add(i.x)
      .add(vec4(0.0, i1.x, i2.x, 1.0))
  ).toVar();

  const n_ = float(0.142857142857);
  const ns = n_.mul(D.wyz).sub(D.xzx).toVar();

  const j = p.sub(floor(p.mul(ns.z).mul(ns.z)).mul(49.0)).toVar();

  const x_ = floor(j.mul(ns.z)).toVar();
  const y_ = floor(j.sub(x_.mul(7.0))).toVar();

  const x = x_.mul(ns.x).add(ns.yyyy).toVar();
  const y = y_.mul(ns.x).add(ns.yyyy).toVar();
  const h = float(1.0).sub(abs(x)).sub(abs(y)).toVar();

  const b0 = vec4(x.xy, y.xy);
  const b1 = vec4(x.zw, y.zw);

  const s0 = floor(b0).mul(2.0).add(1.0);
  const s1 = floor(b1).mul(2.0).add(1.0);
  const sh = step(h, vec4(0.0)).negate();

  const a0 = b0.xzyw.add(s0.xzyw.mul(sh.xxyy)).toVar();
  const a1 = b1.xzyw.add(s1.xzyw.mul(sh.zzww)).toVar();

  const g0 = vec3(a0.xy, h.x).toVar();
  const g1 = vec3(a0.zw, h.y).toVar();
  const g2 = vec3(a1.xy, h.z).toVar();
  const g3 = vec3(a1.zw, h.w).toVar();

  const norm = taylorInvSqrt4(vec4(dot(g0, g0), dot(g1, g1), dot(g2, g2), dot(g3, g3))).toVar();
  const p0 = g0.mul(norm.x);
  const p1 = g1.mul(norm.y);
  const p2 = g2.mul(norm.z);
  const p3 = g3.mul(norm.w);

  const m0 = max(
    float(0.6).sub(vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3))),
    0.0
  ).toVar();
  const m2 = m0.mul(m0).toVar();
  const m4 = m2.mul(m2);
  return float(42.0).mul(
    dot(m4, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)))
  );
});

/** snoise remapped to 0..1 */
export const snoise01 = Fn(([p]) => snoise(p).mul(0.5).add(0.5));

export const fbm3 = Fn(([p_in]) => {
  const p0 = p_in.toVar();
  const p1 = p0.mul(2.02);
  const p2 = p1.mul(2.02);
  return snoise(p0)
    .mul(0.5)
    .add(snoise(p1).mul(0.25))
    .add(snoise(p2).mul(0.125));
});

export const fbm4 = Fn(([p_in]) => {
  const p0 = p_in.toVar();
  const p1 = p0.mul(2.03).add(vec3(17.3, 5.1, 9.7)).toVar();
  const p2 = p1.mul(2.03).add(vec3(17.3, 5.1, 9.7)).toVar();
  const p3 = p2.mul(2.03).add(vec3(17.3, 5.1, 9.7));
  return snoise(p0)
    .mul(0.5)
    .add(snoise(p1).mul(0.25))
    .add(snoise(p2).mul(0.125))
    .add(snoise(p3).mul(0.0625));
});

/** Ridged multifractal — 4 octaves, matching `noise.glsl.js#ridged(p, unusedOctaves)`. */
export const ridged4 = Fn(([p_in]) => {
  const p0 = p_in.toVar();
  const p1 = p0.mul(2.06).toVar();
  const p2 = p1.mul(2.06).toVar();
  const p3 = p2.mul(2.06);
  return float(1.0)
    .sub(abs(snoise(p0)))
    .mul(0.5)
    .add(float(1.0).sub(abs(snoise(p1))).mul(0.25))
    .add(float(1.0).sub(abs(snoise(p2))).mul(0.125))
    .add(float(1.0).sub(abs(snoise(p3))).mul(0.0625));
});

/** Accepts `ridged(p)` or `ridged(p, octaves)` (matches GLSL call sites). */
export function ridged(p, _unusedOctaves = 4) {
  return ridged4(p);
}

/** Divergence-free curl noise — used to swirl particles and flames. */
export const curlNoise = Fn(([p_in]) => {
  const p = p_in.toVar();
  const e = 0.12;
  const dx = vec3(e, 0.0, 0.0);
  const dy = vec3(0.0, e, 0.0);
  const dz = vec3(0.0, 0.0, e);

  const x0 = snoise(p.sub(dx));
  const x1 = snoise(p.add(dx));
  const y0 = snoise(p.sub(dy));
  const y1 = snoise(p.add(dy));
  const z0 = snoise(p.sub(dz));
  const z1 = snoise(p.add(dz));

  const pb = p.add(vec3(31.416, 47.853, 12.793)).toVar();
  const bx0 = snoise(pb.sub(dx));
  const bx1 = snoise(pb.add(dx));
  const by0 = snoise(pb.sub(dy));
  const by1 = snoise(pb.add(dy));
  const bz0 = snoise(pb.sub(dz));
  const bz1 = snoise(pb.add(dz));

  const inv = 1.0 / (2.0 * e);
  const grad1 = vec3(x1.sub(x0), y1.sub(y0), z1.sub(z0)).mul(inv);
  const grad2 = vec3(bx1.sub(bx0), by1.sub(by0), bz1.sub(bz0)).mul(inv);
  return normalize(cross(grad1, grad2).add(1e-5));
});

/** Cheap 2D voronoi. Returns x = distance to closest cell, y = cell id hash. */
export const voronoi2 = Fn(([p]) => {
  const n = floor(p).toVar();
  const f = fract(p).toVar();
  const minDist = float(8.0).toVar();
  const id = float(0.0).toVar();

  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const g = vec2(i, j);
      const cell = n.add(g);
      const o = hash21(dot(cell, vec2(7.13, 113.17)));
      const r = g.add(o).sub(f);
      const d = dot(r, r).toVar();
      If(d.lessThan(minDist), () => {
        minDist.assign(d);
        id.assign(hash11(dot(cell, vec2(31.7, 57.1))));
      });
    }
  }
  return vec2(sqrt(minDist), id);
});

/** 2x2 rotation matrix matching GLSL `mat2(c, -s, s, c)`. */
export const rot2 = Fn(([a]) => {
  const s = sin(a);
  const c = cos(a);
  return mat2(c, s.negate(), s, c);
});
