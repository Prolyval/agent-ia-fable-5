import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn,
  uniform,
  attribute,
  varyingProperty,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  clamp,
  cos,
  dot,
  exp,
  fwidth,
  length,
  max,
  min,
  mix,
  normalize,
  pow,
  select,
  sin,
  smoothstep,
  cameraPosition,
  cameraProjectionMatrix,
  modelViewMatrix,
  positionLocal
} from 'three/tsl';

/* --------------------------------------------------------------------------
 * VFX kit, in the spirit of VFX Shots 2 (src/shaders/tsl/common.js and the
 * Storm/Nova/Extra kits): unlit node materials, HDR soft cap, gradient ramps,
 * anti-aliased procedural lines, camera-facing ribbons and GPU particles whose
 * position is a pure function of time (deterministic seek).
 * -------------------------------------------------------------------------- */

/**
 * Aura clock. TSL builds each shader once, so a plain shared uniform would give
 * every live cast the same clock. Instead each mesh carries its cast state in
 * `userData.aura` (set by AuraShot) and the uniform reads it per draw.
 */
export const uTime = uniform(0).onObjectUpdate(({ object }) => object?.userData?.aura?.time ?? 0);

export const C = (hex, k = 1) => {
  const c = new THREE.Color(hex);
  return vec3(c.r * k, c.g * k, c.b * k);
};
export const U = (hex) => uniform(new THREE.Color(hex));

/** Soft HDR knee (repo: softCapHDR) — keeps big additive overlaps from washing to white. */
export function softCap(col, knee = 1.3, slope = 1.0) {
  const peak = max(col.r, max(col.g, col.b));
  const ex = max(peak.sub(knee), 0.0);
  const scale = float(knee).add(ex.div(ex.mul(slope).add(1.0))).div(max(peak, 1e-5));
  return col.mul(select(peak.greaterThan(knee), scale, float(1.0)));
}

/** 4-stop ramp (repo: gradient4) core → mid → edge → tail. */
export function ramp4(c0, c1, c2, c3, t) {
  const x = clamp(t, 0.0, 1.0);
  const a = mix(c0, c1, smoothstep(0.0, 0.34, x));
  const b = mix(a, c2, smoothstep(0.3, 0.68, x));
  return mix(b, c3, smoothstep(0.64, 1.0, x));
}

/** Anime-style stepped ramp: hard bands instead of smooth gradients. */
export function bands(v, cEdge, cMid, cCore, t1 = 0.33, t2 = 0.66) {
  const fw = fwidth(v).add(1e-4);
  const a = smoothstep(float(t1).sub(fw), float(t1).add(fw), v);
  const b = smoothstep(float(t2).sub(fw), float(t2).add(fw), v);
  return mix(mix(cEdge, cMid, a), cCore, b);
}

/** 1 on a line at distance d == 0 with half-width w, anti-aliased with fwidth. */
export function aaLine(d, w) {
  const fw = fwidth(d).add(1e-4);
  return float(1.0).sub(smoothstep(float(w).sub(fw), float(w).add(fw), abs(d)));
}
/** Anti-aliased step: 1 where v > edge. */
export function aaStep(edge, v) {
  const fw = fwidth(v).add(1e-4);
  return smoothstep(float(edge).sub(fw), float(edge).add(fw), v);
}

export function fresnel(posW, nW, p = 3) {
  const v = normalize(cameraPosition.sub(posW));
  return pow(max(float(1.0).sub(abs(dot(v, normalize(nW)))), 0.0), p);
}

/** Unlit VFX material (repo: createVfxNodeMaterial) with WebGPU-safe defaults. */
export function vfxMat({ additive = true, side = THREE.DoubleSide, depthWrite = false, transparent = true, ...o } = {}) {
  return new MeshBasicNodeMaterial({
    fog: false,
    transparent,
    depthWrite,
    side,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    ...(transparent && side === THREE.DoubleSide ? { forceSinglePass: true } : {}),
    ...o
  });
}

/* -------------------------------------------------------------------------- */
/* Geometry                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Static ribbon along a curve. f(s) → { p: Vector3, side: Vector3 (unit), w } with s in 0..1.
 * uv.x runs across (0 = p - side*w, 1 = p + side*w), uv.y along.
 */
export function stripGeo(f, segs = 160) {
  const pos = [];
  const uv = [];
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const { p, side, w, w2 } = f(s);
    const wa = w;
    const wb = w2 ?? w;
    pos.push(p.x - side.x * wa, p.y - side.y * wa, p.z - side.z * wa, p.x + side.x * wb, p.y + side.y * wb, p.z + side.z * wb);
    uv.push(0, s, 1, s);
    if (i < segs) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Arc in the XY plane: centre c, radius r(s), angle a(s) (radians), width w(s). */
export function arcGeo({ r, a0, a1, w, w2 = null, segs = 180 }) {
  const p = new THREE.Vector3();
  const side = new THREE.Vector3();
  return stripGeo((s) => {
    const a = a0 + (a1 - a0) * s;
    const rr = typeof r === 'function' ? r(s) : r;
    p.set(Math.cos(a) * rr, Math.sin(a) * rr, 0);
    side.set(Math.cos(a), Math.sin(a), 0);
    return { p, side, w: w(s), w2: w2 ? w2(s) : null };
  }, segs);
}

/** Flat disc on the floor (XZ), uv centred: use `discUv()` for metres. */
export function floorDisc(radius, y = 0.02, segs = 96) {
  const g = new THREE.PlaneGeometry(radius * 2, radius * 2, 1, 1);
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}

/* -------------------------------------------------------------------------- */
/* GPU particle quads (pure function of time)                                  */
/* -------------------------------------------------------------------------- */

/**
 * N billboard quads. Each particle gets aSeed (0..1) and aIdx. The caller supplies
 * `place(seed, idx, t)` → { pos: vec3 node, size: float node, rot: float node }
 * and `shade(uv, seed, life)` → vec4 node. Everything runs on the GPU.
 */
export function particleQuads(count, place, shade, { additive = true } = {}) {
  const pos = new Float32Array(count * 4 * 3);
  const corner = new Float32Array(count * 4 * 2);
  const seed = new Float32Array(count * 4);
  const idxA = new Float32Array(count * 4);
  const index = [];
  const rnd = mulberry(count * 7 + 3);
  const cs = [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]];
  for (let i = 0; i < count; i++) {
    const s = rnd();
    for (let k = 0; k < 4; k++) {
      corner.set(cs[k], (i * 4 + k) * 2);
      seed[i * 4 + k] = s;
      idxA[i * 4 + k] = i;
    }
    const a = i * 4;
    index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aCorner', new THREE.BufferAttribute(corner, 2));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  g.setAttribute('aIdx', new THREE.BufferAttribute(idxA, 1));
  g.setIndex(index);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);

  const aCorner = attribute('aCorner', 'vec2');
  const aSeed = attribute('aSeed', 'float');
  const aIdx = attribute('aIdx', 'float');
  const vUv = varyingProperty('vec2', 'vPUv');
  const vSeed = varyingProperty('float', 'vPSeed');
  const vLife = varyingProperty('float', 'vPLife');

  const mat = vfxMat({ additive });
  mat.vertexNode = Fn(() => {
    const P = place(aSeed, aIdx);
    vUv.assign(aCorner.add(0.5));
    vSeed.assign(aSeed);
    vLife.assign(P.life ?? float(0.5));
    const mv = modelViewMatrix.mul(vec4(P.pos, 1.0)).toVar();
    const r = P.rot ?? float(0.0);
    const c = cos(r);
    const s = sin(r);
    // sizes follow the object's uniform scale (view matrices are rigid)
    const scl = length(modelViewMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    const q = aCorner.mul(P.size ?? float(0.2)).mul(P.stretch ?? vec2(1.0, 1.0)).mul(scl);
    mv.xy.addAssign(vec2(q.x.mul(c).sub(q.y.mul(s)), q.x.mul(s).add(q.y.mul(c))));
    return cameraProjectionMatrix.mul(mv);
  })();
  mat.fragmentNode = Fn(() => shade(vUv, vSeed, vLife))();
  const mesh = new THREE.Mesh(g, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  return mesh;
}

/** Common particle shapes on a 0..1 uv quad. */
export const shapes = {
  soft: (uv) => {
    const d = length(uv.sub(0.5)).mul(2.0);
    return exp(d.mul(d).mul(-4.0));
  },
  diamond: (uv, sharp = 1.0) => {
    const q = abs(uv.sub(0.5)).mul(2.0);
    const d = q.x.mul(1.0).add(q.y.mul(0.45));
    return float(1.0).sub(smoothstep(0.7, 1.0, d)).mul(float(1.0).add(float(1.0).sub(d).mul(sharp)));
  },
  star: (uv) => {
    const q = abs(uv.sub(0.5)).mul(2.0);
    const rays = exp(q.y.mul(-28.0)).mul(max(float(1.0).sub(q.x), 0.0)).add(exp(q.x.mul(-28.0)).mul(max(float(1.0).sub(q.y), 0.0)));
    const core = exp(dot(q, q).mul(-30.0));
    return rays.mul(0.8).add(core.mul(2.0));
  }
};

export function mulberry(a) {
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let r = Math.imul(a ^ (a >>> 15), 1 | a);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

export const sstep = (a, b, x) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

export { THREE, min };
