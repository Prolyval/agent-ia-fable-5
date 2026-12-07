import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  PlaneGeometry,
  Sphere,
  Vector3
} from 'three';
import {
  Fn,
  If,
  Discard,
  attribute,
  uniform,
  varying,
  uv,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  atan,
  clamp,
  cos,
  exp,
  floor,
  length,
  max,
  mix,
  pow,
  sin,
  smoothstep,
  step
} from 'three/tsl';
import { snoise, snoise01 } from '../../../shaders/tsl/noise.js';
import { createVfxNodeMaterial, softCapHDR } from '../../../shaders/tsl/common.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';
import { createRng } from '../../../utils/rng.js';

/**
 * StormKit — the anime-impact toolkit behind Raijin Descent, Flash Step and
 * Storm Vortex.
 *
 * The look it chases is the "Rnek style" of stylised game VFX: white-hot cores
 * with saturated electric-blue glow, jagged lightning that re-draws itself on a
 * stepped clock (like hand-drawn animation shot "on twos"), starburst flares
 * with a long anamorphic streak, chromatic shock rings and speed lines.
 *
 *   RibbonBatch             camera-facing ribbons rebuilt on the CPU each frame
 *                           (lightning bolts, dash trails, slashes)
 *   lightningPath()         deterministic midpoint-displacement bolt + branches
 *   createBoltMaterial()    lightning shading: hot core, coloured glow, flicker
 *   createStreakMaterial()  dash / slash / wind shading: speed lines, ragged edges
 *   createFlareMaterial()   starburst + anamorphic streak (billboard quad)
 *   createShockRingMaterial() RGB-split ring + radial speed lines (quad)
 *   buildHelixStrip()       static spiral ribbon for vortex winds
 *
 * Every material exposes `material.uniforms` like the rest of the project.
 * "Stepped" animation: `uStep` is meant to be `floor(t * fps)`; noise seeded by it
 * jumps instead of sliding, which is what makes the textures feel hand-animated.
 */

/* ========================================================================== */
/* Ribbon batch                                                                */
/* ========================================================================== */

const _dir = new Vector3();
const _toCam = new Vector3();
const _side = new Vector3();
const _mid = new Vector3();
const _fallback = new Vector3(1, 0, 0);

export class RibbonBatch {
  /** @param {number} maxQuads segments the batch can hold */
  constructor(maxQuads = 2048) {
    this.max = maxQuads;
    const v = maxQuads * 4;
    this.pos = new Float32Array(v * 3);
    this.uvs = new Float32Array(v * 2);
    this.inten = new Float32Array(v);
    this.seed = new Float32Array(v);
    const idx = new Uint32Array(maxQuads * 6);
    for (let q = 0; q < maxQuads; q++) {
      const a = q * 4;
      idx.set([a, a + 1, a + 2, a + 2, a + 1, a + 3], q * 6);
    }
    const geo = new BufferGeometry();
    this.aPos = new BufferAttribute(this.pos, 3).setUsage(DynamicDrawUsage);
    this.aUv = new BufferAttribute(this.uvs, 2).setUsage(DynamicDrawUsage);
    this.aI = new BufferAttribute(this.inten, 1).setUsage(DynamicDrawUsage);
    this.aSeed = new BufferAttribute(this.seed, 1).setUsage(DynamicDrawUsage);
    geo.setAttribute('position', this.aPos);
    geo.setAttribute('uv', this.aUv);
    geo.setAttribute('aI', this.aI);
    geo.setAttribute('aSeed', this.aSeed);
    geo.setIndex(new BufferAttribute(idx, 1));
    geo.boundingSphere = new Sphere(new Vector3(), 1e4);
    geo.setDrawRange(0, 0);
    this.geometry = geo;
    this.n = 0;
    this.cam = new Vector3(0, 5, 15);
  }

  /** Start a frame. `camLocal` is the camera position in the batch's space. */
  begin(camLocal) {
    this.n = 0;
    if (camLocal) this.cam.copy(camLocal);
  }

  /**
   * Append a polyline as camera-facing quads.
   * @param {Vector3[]} pts      points (at least 2)
   * @param {number|function} width  half-width, or `(s) => halfWidth` with s in 0..1
   * @param {number} intensity   per-ribbon brightness
   * @param {number} seed        per-ribbon noise seed
   * @param {number} [count]     use only the first `count` points
   */
  addPolyline(pts, width, intensity, seed, count = pts.length) {
    const segs = count - 1;
    if (segs < 1) return;
    for (let i = 0; i < segs; i++) {
      if (this.n >= this.max) return;
      const a = pts[i];
      const b = pts[i + 1];
      const s0 = i / segs;
      const s1 = (i + 1) / segs;
      const w0 = typeof width === 'function' ? width(s0) : width;
      const w1 = typeof width === 'function' ? width(s1) : width;
      _dir.subVectors(b, a);
      _mid.addVectors(a, b).multiplyScalar(0.5);
      _toCam.subVectors(this.cam, _mid);
      _side.crossVectors(_dir, _toCam);
      if (_side.lengthSq() < 1e-10) _side.copy(_fallback);
      _side.normalize();

      const q = this.n++;
      const p = q * 12;
      const P = this.pos;
      P[p + 0] = a.x - _side.x * w0; P[p + 1] = a.y - _side.y * w0; P[p + 2] = a.z - _side.z * w0;
      P[p + 3] = a.x + _side.x * w0; P[p + 4] = a.y + _side.y * w0; P[p + 5] = a.z + _side.z * w0;
      P[p + 6] = b.x - _side.x * w1; P[p + 7] = b.y - _side.y * w1; P[p + 8] = b.z - _side.z * w1;
      P[p + 9] = b.x + _side.x * w1; P[p + 10] = b.y + _side.y * w1; P[p + 11] = b.z + _side.z * w1;
      const u = q * 8;
      const U = this.uvs;
      U[u + 0] = 0; U[u + 1] = s0;
      U[u + 2] = 1; U[u + 3] = s0;
      U[u + 4] = 0; U[u + 5] = s1;
      U[u + 6] = 1; U[u + 7] = s1;
      const k = q * 4;
      for (let j = 0; j < 4; j++) {
        this.inten[k + j] = intensity;
        this.seed[k + j] = seed;
      }
    }
  }

  end() {
    const v = this.n * 4;
    this.aPos.needsUpdate = true;
    this.aUv.needsUpdate = true;
    this.aI.needsUpdate = true;
    this.aSeed.needsUpdate = true;
    // Upload only what was written this frame.
    this.aPos.clearUpdateRanges?.();
    this.aPos.addUpdateRange?.(0, v * 3);
    this.aUv.clearUpdateRanges?.();
    this.aUv.addUpdateRange?.(0, v * 2);
    this.aI.clearUpdateRanges?.();
    this.aI.addUpdateRange?.(0, v);
    this.aSeed.clearUpdateRanges?.();
    this.aSeed.addUpdateRange?.(0, v);
    this.geometry.setDrawRange(0, this.n * 6);
  }
}

/* ========================================================================== */
/* Lightning path                                                              */
/* ========================================================================== */

const _rng = createRng(1);
const _perp = new Vector3();
const _axis = new Vector3();
const _tmp = new Vector3();

/** A pool of Vector3s, reset every frame, so bolts allocate nothing. */
export class PointPool {
  constructor(size = 8192) {
    this.items = Array.from({ length: size }, () => new Vector3());
    this.i = 0;
  }
  reset() {
    this.i = 0;
  }
  get() {
    const v = this.items[this.i % this.items.length];
    this.i++;
    return v;
  }
}

/**
 * Deterministic lightning: midpoint displacement from `a` to `b`, plus branches.
 * Calls `emit(points, isBranch)` once for the trunk and once per branch.
 *
 * @param {number} seed     same seed → same bolt (seed it with floor(t * fps) for stepped flicker)
 * @param {Vector3} a       start
 * @param {Vector3} b       end
 * @param {object} o        { levels=5, jag=0.32, branches=2, branchLen=0.35 }
 * @param {PointPool} pool
 * @param {function} emit
 */
export function lightningPath(seed, a, b, o, pool, emit) {
  _rng.seed(seed);
  const levels = o.levels ?? 5;
  const jag = o.jag ?? 0.32;
  const trunk = displace(a, b, levels, jag, pool);
  emit(trunk, false);

  const branches = o.branches ?? 2;
  for (let k = 0; k < branches; k++) {
    const i = 2 + Math.floor(_rng.random() * Math.max(1, trunk.length - 5));
    const start = trunk[i];
    _dir.subVectors(b, a);
    const len = _dir.length() * (o.branchLen ?? 0.35) * (0.5 + _rng.random());
    _dir.normalize();
    randomPerp(_dir, _perp);
    const end = pool.get().copy(start).addScaledVector(_dir, len * 0.7).addScaledVector(_perp, len * 0.7);
    emit(displace(start, end, Math.max(2, levels - 2), jag * 1.1, pool), true);
  }
}

function displace(a, b, levels, jag, pool) {
  let pts = [pool.get().copy(a), pool.get().copy(b)];
  for (let l = 0; l < levels; l++) {
    const next = [pts[0]];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i];
      const p1 = pts[i + 1];
      _dir.subVectors(p1, p0);
      const len = _dir.length();
      _dir.divideScalar(Math.max(len, 1e-6));
      randomPerp(_dir, _perp);
      const m = pool.get().addVectors(p0, p1).multiplyScalar(0.5)
        .addScaledVector(_perp, (_rng.random() - 0.5) * 2 * len * jag);
      next.push(m, p1);
    }
    pts = next;
  }
  return pts;
}

function randomPerp(dir, out) {
  _axis.set(_rng.random() - 0.5, _rng.random() - 0.5, _rng.random() - 0.5);
  out.crossVectors(dir, _axis);
  if (out.lengthSq() < 1e-8) out.crossVectors(dir, _tmp.set(0, 1, 0.3));
  return out.normalize();
}

/* ========================================================================== */
/* Materials                                                                   */
/* ========================================================================== */

/** Lightning: white-hot core, coloured glow, per-bolt flicker, stepped crackle. */
export function createBoltMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStep: uniform(0),
    uIntensity: uniform(1),
    uCore: uniform(0.22),
    uColorCore: uniform(new Color('#ffffff')),
    uColorGlow: uniform(new Color('#2f8bff')),
    uColorEdge: uniform(new Color('#7a4dff'))
  });
  const vI = varying(attribute('aI', 'float'), 'vBoltI');
  const vSeed = varying(attribute('aSeed', 'float'), 'vBoltSeed');
  const aUv = uv();

  const frag = Fn(() => {
    const x = abs(aUv.x.sub(0.5)).mul(2.0).toVar();
    // crackle: stepped noise along the bolt eats into the glow
    const crack = snoise01(vec3(aUv.y.mul(18.0), vSeed.mul(7.0), u.uStep.mul(1.37))).toVar();
    const core = float(1.0).sub(smoothstep(0.0, u.uCore, x));
    const glow = exp(x.mul(x).negate().mul(5.0)).mul(float(0.45).add(crack.mul(0.75)));
    const halo = exp(x.mul(x).negate().mul(1.6)).mul(0.25);
    const col = mix(u.uColorEdge, u.uColorGlow, clamp(glow.mul(1.4), 0.0, 1.0))
      .mul(glow.add(halo))
      .add(u.uColorCore.mul(core.mul(2.2)))
      .toVar();
    const out = col.mul(vI).mul(u.uIntensity).toVar();
    If(max(out.r, max(out.g, out.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(out, float(1.1), float(1.4)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StormBolt';
  mat.fragmentNode = frag();
  return mat;
}

/**
 * Streaks: dash trails, slashes, wind ribbons. UV.y runs tail (0) → head (1).
 * The head is white-hot, the body breaks into scrolling speed lines.
 */
export function createStreakMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStep: uniform(0),
    uIntensity: uniform(1),
    uScroll: uniform(3.0),
    uLines: uniform(26.0), //  speed-line density across the ribbon
    uHeadPower: uniform(2.2), // how strongly the brightness piles up at the head
    uColorCore: uniform(new Color('#ffffff')),
    uColorA: uniform(new Color('#53b6ff')),
    uColorB: uniform(new Color('#2340ff'))
  });
  const vI = varying(attribute('aI', 'float'), 'vStreakI');
  const vSeed = varying(attribute('aSeed', 'float'), 'vStreakSeed');
  const aUv = uv();

  const frag = Fn(() => {
    const x = aUv.x.sub(0.5).mul(2.0).toVar();
    const y = aUv.y.toVar();
    const ax = abs(x);
    const n = snoise(vec3(x.mul(2.5), y.mul(6.0).sub(u.uShotTime.mul(u.uScroll)), vSeed.add(u.uStep.mul(0.61)))).toVar();
    // ragged edge: the width itself wobbles with noise
    const edge = float(1.0).sub(smoothstep(float(0.25), float(0.95).add(n.mul(0.15)), ax));
    const lines = pow(abs(sin(x.mul(u.uLines).add(n.mul(2.5)).add(vSeed.mul(3.0)))), 6.0);
    const head = pow(y, u.uHeadPower);
    const tail = smoothstep(0.0, 0.18, y);
    const core = float(1.0).sub(smoothstep(0.0, 0.32, ax)).mul(head);
    const body = edge.mul(float(0.35).add(lines.mul(0.65))).mul(float(0.35).add(head.mul(0.9))).mul(tail);
    const col = mix(u.uColorB, u.uColorA, clamp(body.add(head.mul(0.3)), 0.0, 1.0)).mul(body.mul(1.3))
      .add(u.uColorCore.mul(core.mul(1.8)))
      .toVar();
    const out = col.mul(vI).mul(u.uIntensity).toVar();
    If(max(out.r, max(out.g, out.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(out, float(1.0), float(1.5)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StormStreak';
  mat.fragmentNode = frag();
  return mat;
}

/** Unit quad centred on the origin, facing +Z (billboard it with the camera quaternion). */
export function buildStormQuad() {
  return new PlaneGeometry(1, 1, 1, 1);
}

/**
 * Starburst flare: hot core, a crown of stepped rays and a long horizontal
 * anamorphic streak. Draw on a wide quad (e.g. 12 × 6) facing the camera.
 */
export function createFlareMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStep: uniform(0),
    uIntensity: uniform(0),
    uAspect: uniform(2.0), //   quad width / height
    uRays: uniform(14),
    uStreak: uniform(1.0), //   anamorphic streak strength
    uSeed: uniform(0),
    uColorCore: uniform(new Color('#ffffff')),
    uColorA: uniform(new Color('#7ec8ff')),
    uColorB: uniform(new Color('#3a5cff'))
  });
  const aUv = uv();

  const frag = Fn(() => {
    const p = aUv.sub(0.5).mul(2.0).toVar(); // -1..1 both axes
    const q = vec2(p.x.mul(u.uAspect), p.y).toVar(); // isotropic
    const r = length(q).toVar();
    const ang = atan(q.y, q.x).toVar();
    const jitter = snoise(vec3(ang.mul(3.0), u.uStep.mul(0.73), u.uSeed)).toVar();
    const rays = pow(abs(cos(ang.mul(u.uRays.mul(0.5)).add(jitter.mul(0.8)))), 28.0)
      .mul(exp(r.mul(-2.2)))
      .mul(float(0.6).add(snoise01(vec3(ang.mul(9.0), u.uStep.mul(1.31), u.uSeed.add(3.0))).mul(0.8)));
    const core = exp(r.mul(r).mul(-55.0));
    const halo = exp(r.mul(-4.5)).mul(0.45);
    const streak = exp(abs(p.y).mul(-70.0)).mul(exp(abs(p.x).mul(-2.4))).mul(u.uStreak);
    const streakSoft = exp(abs(p.y).mul(-14.0)).mul(exp(abs(p.x).mul(-3.5))).mul(u.uStreak).mul(0.35);
    // keep the quad's border invisible
    const border = float(1.0).sub(smoothstep(0.82, 1.0, abs(p.x))).mul(float(1.0).sub(smoothstep(0.82, 1.0, abs(p.y))));
    const col = u.uColorCore.mul(core.mul(3.0).add(streak.mul(1.6)))
      .add(u.uColorA.mul(rays.mul(1.6).add(halo).add(streakSoft)))
      .add(u.uColorB.mul(halo.mul(0.6)))
      .mul(border)
      .toVar();
    const out = col.mul(u.uIntensity).toVar();
    If(max(out.r, max(out.g, out.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(out, float(1.2), float(1.2)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StormFlare';
  mat.fragmentNode = frag();
  return mat;
}

/**
 * Shock ring with an RGB split (each channel at a slightly different radius)
 * and radial speed lines inside it. Square quad; `uRadius` is in quad units 0..1.
 */
export function createShockRingMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStep: uniform(0),
    uIntensity: uniform(0),
    uRadius: uniform(0.5),
    uWidth: uniform(0.035),
    uSplit: uniform(0.03), //  chromatic split between channels
    uLines: uniform(48), //    radial speed-line count
    uLineAmount: uniform(1.0),
    uSeed: uniform(0),
    uColorA: uniform(new Color('#9fd8ff')),
    uColorB: uniform(new Color('#3a6bff'))
  });
  const aUv = uv();

  const ring = (r, rad, w) => {
    const d = r.sub(rad);
    return exp(d.mul(d).negate().div(max(w.mul(w), float(1e-5))));
  };

  const frag = Fn(() => {
    const p = aUv.sub(0.5).mul(2.0).toVar();
    const r = length(p).toVar();
    const ang = atan(p.y, p.x).toVar();
    const n = snoise01(vec3(ang.mul(5.0), u.uStep.mul(0.9), u.uSeed)).toVar();
    const w = u.uWidth.mul(float(0.7).add(n.mul(0.6)));
    const rr = ring(r, u.uRadius.add(u.uSplit), w);
    const rg = ring(r, u.uRadius, w);
    const rb = ring(r, u.uRadius.sub(u.uSplit), w);
    const rgb = vec3(rr, rg, rb).toVar();
    const lines = pow(abs(sin(ang.mul(u.uLines.mul(0.5)).add(n.mul(4.0)))), 40.0)
      .mul(smoothstep(u.uRadius.mul(0.25), u.uRadius.mul(0.95), r))
      .mul(step(r, u.uRadius))
      .mul(u.uLineAmount);
    const inner = exp(r.mul(r).negate().div(max(u.uRadius.mul(u.uRadius).mul(0.35), float(1e-4)))).mul(0.18);
    const border = float(1.0).sub(smoothstep(0.9, 1.0, r));
    const col = rgb.mul(mix(vec3(1.0), u.uColorA, 0.35)).mul(1.6)
      .add(u.uColorA.mul(lines.mul(1.1)))
      .add(u.uColorB.mul(inner))
      .mul(border)
      .toVar();
    const out = col.mul(u.uIntensity).toVar();
    If(max(out.r, max(out.g, out.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(out, float(1.0), float(1.4)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StormShockRing';
  mat.fragmentNode = frag();
  return mat;
}

/**
 * A spiral ribbon climbing around +Y. UV.y runs along the spiral (0 bottom → 1 top),
 * UV.x across its width. The ribbon lies tangent to the cylinder it winds around.
 */
export function buildHelixStrip({ turns = 2.5, r0 = 0.6, r1 = 3.0, height = 6, width = 0.6, segs = 180, phase = 0 } = {}) {
  const pos = [];
  const uvs = [];
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const a = phase + s * turns * Math.PI * 2;
    const r = r0 + (r1 - r0) * s;
    const y = s * height;
    const w = width * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, s * 1.15)));
    // across the ribbon: mostly vertical, so it reads as a band of wind
    pos.push(Math.cos(a) * r, y - w * 0.5, Math.sin(a) * r);
    pos.push(Math.cos(a) * (r + w * 0.25), y + w * 0.5, Math.sin(a) * (r + w * 0.25));
    uvs.push(0, s, 1, s);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  // constant per-ribbon attributes so the streak material can be shared
  const count = (segs + 1) * 2;
  geo.setAttribute('aI', new BufferAttribute(new Float32Array(count).fill(1), 1));
  geo.setAttribute('aSeed', new BufferAttribute(new Float32Array(count).fill(phase), 1));
  geo.setIndex(idx);
  return geo;
}
