import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DoubleSide,
  FrontSide,
  NormalBlending,
  OctahedronGeometry,
  ConeGeometry
} from 'three';
import {
  Fn,
  If,
  Discard,
  uniform,
  varying,
  uv,
  positionGeometry,
  positionWorld,
  normalWorld,
  cameraPosition,
  instanceIndex,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  atan,
  clamp,
  cos,
  dot,
  exp,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  normalize,
  pow,
  sin,
  smoothstep,
  step
} from 'three/tsl';
import { hash11, snoise, snoise01, fbm3 } from '../../../shaders/tsl/noise.js';
import { createVfxNodeMaterial, softCapHDR } from '../../../shaders/tsl/common.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';

/**
 * ExtraKit — the three building blocks shared by the five "extra" spells
 * (Glacial Bloom, Solar Judgment, Venom Bloom, Aurora Veil, Prism Array).
 *
 *   1. `createExtraFloorMaterial`  — a 16 m floor quad that paints one of five
 *                                    procedural patterns (selected by `uMode`).
 *   2. `createExtraShellMaterial`  — additive light shells: beams, pillars, domes,
 *                                    aurora curtains, geysers. UV.y runs along the
 *                                    length of the shape, UV.x around / across it.
 *   3. `createExtraSolidMaterial`  — lit-looking crystalline solids (ice spikes,
 *                                    prism crystals) with a fresnel rim.
 *
 * Every uniform is exposed on `material.uniforms`, exactly like the ten original
 * spells, so an ability just writes `mat.uniforms.uX.value = ...` each frame.
 */

/** Pattern ids understood by the floor material's `uMode`. */
export const FloorMode = Object.freeze({
  SUN: 0, //     radial rays + concentric rings
  FROST: 1, //   crack network + snow sparkle
  TOXIC: 2, //   bubbling blotches + drifting spores
  AURORA: 3, //  flowing coloured bands
  PRISM: 4, //   triangle lattice + star
  STORM: 5 //    flickering electric cracks + scorch ring (stepped)
});

const smoothDesc = (high, low, x) => float(1.0).sub(smoothstep(low, high, x));

/* ========================================================================== */
/* 1. Floor                                                                    */
/* ========================================================================== */

export function buildExtraFloorQuad(size = 16) {
  const h = size * 0.5;
  const geo = new BufferGeometry();
  geo.setAttribute(
    'position',
    new BufferAttribute(new Float32Array([-h, 0, -h, h, 0, -h, h, 0, h, -h, 0, h]), 3)
  );
  geo.setAttribute('uv', new BufferAttribute(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]), 2));
  geo.setIndex([0, 2, 1, 0, 3, 2]);
  return geo;
}

export function createExtraFloorMaterial(mode = FloorMode.SUN) {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(0),
    uRadius: uniform(4.5),
    uReveal: uniform(0),
    uMode: uniform(mode),
    uColorA: uniform(new Color('#ffffff')),
    uColorB: uniform(new Color('#ffffff')),
    uColorC: uniform(new Color('#ffffff'))
  });

  const vLocal = varying(positionGeometry, 'vExtraFloorLocal');

  const frag = Fn(() => {
    const p = vLocal.xz.toVar();
    const r = length(p).toVar();
    const ang = atan(p.y, p.x).toVar();
    const t = u.uShotTime;

    // radial reveal: the pattern floods outward from the centre
    const reach = max(u.uRadius.mul(u.uReveal), float(0.001)).toVar();
    const reveal = smoothDesc(reach.add(0.35), reach.sub(0.25), r).toVar();
    const bounds = smoothDesc(u.uRadius.mul(1.15).add(0.4), u.uRadius.mul(1.15).sub(0.5), r);

    const total = vec3(0.0).toVar();

    /* ---- mode 0 : SUN — rays and rings ---- */
    const wSun = step(abs(u.uMode.sub(0.0)), 0.5);
    If(wSun.greaterThan(0.5), () => {
      const rays = pow(abs(sin(ang.mul(14.0).add(t.mul(0.9)))), 10.0)
        .mul(smoothDesc(u.uRadius, 0.0, r)).toVar();
      const d1 = r.sub(u.uRadius.mul(0.94)).toVar();
      const ring1 = exp(d1.mul(d1).negate().div(0.012));
      const d2 = r.sub(u.uRadius.mul(0.62)).toVar();
      const ring2 = exp(d2.mul(d2).negate().div(0.02)).mul(float(0.6).add(sin(ang.mul(8.0).sub(t.mul(2.0))).mul(0.4)));
      const core = exp(r.mul(r).negate().div(u.uRadius.mul(u.uRadius).mul(0.18)));
      const m = rays.mul(0.55).add(ring1).add(ring2.mul(0.8)).add(core.mul(0.7)).toVar();
      total.addAssign(mix(u.uColorB, u.uColorA, clamp(core.add(ring1.mul(0.4)), 0.0, 1.0)).mul(m));
    });

    /* ---- mode 1 : FROST — crack network ---- */
    const wFrost = step(abs(u.uMode.sub(1.0)), 0.5);
    If(wFrost.greaterThan(0.5), () => {
      const n1 = snoise(vec3(p.mul(0.85), 3.1)).toVar();
      const n2 = snoise(vec3(p.mul(1.7), 9.7)).toVar();
      const crackA = float(1.0).sub(smoothstep(0.0, 0.085, abs(n1)));
      const crackB = float(1.0).sub(smoothstep(0.0, 0.05, abs(n2))).mul(0.6);
      const cracks = max(crackA, crackB).toVar();
      const frostPatch = smoothstep(-0.2, 0.5, snoise(vec3(p.mul(0.5), 1.3))).mul(smoothDesc(u.uRadius, 0.0, r));
      const cell = floor(p.mul(5.0));
      const cellF = fract(p.mul(5.0)).sub(0.5);
      const sparkSeed = hash11(dot(cell, vec2(12.9, 78.2)));
      const sparkle = step(0.93, sparkSeed)
        .mul(float(1.0).sub(smoothstep(0.0, 0.2, length(cellF))))
        .mul(float(0.5).add(sin(t.mul(5.0).add(sparkSeed.mul(60.0))).mul(0.5)));
      const d1 = r.sub(u.uRadius.mul(0.97)).toVar();
      const rim = exp(d1.mul(d1).negate().div(0.02));
      const m = cracks.mul(smoothDesc(u.uRadius.mul(1.05), 0.0, r)).mul(1.1)
        .add(frostPatch.mul(0.22)).add(sparkle.mul(0.9)).add(rim.mul(0.9)).toVar();
      total.addAssign(mix(u.uColorC, u.uColorA, clamp(cracks.add(sparkle), 0.0, 1.0)).mul(m));
    });

    /* ---- mode 2 : TOXIC — blotches and bubbles ---- */
    const wToxic = step(abs(u.uMode.sub(2.0)), 0.5);
    If(wToxic.greaterThan(0.5), () => {
      const n = snoise01(vec3(p.mul(0.7), t.mul(0.35))).toVar();
      const pool = smoothDesc(u.uRadius, 0.0, r).mul(float(0.35).add(n.mul(0.75)));
      const scaled = p.mul(2.6).toVar();
      const cell = floor(scaled).toVar();
      const f = fract(scaled).sub(0.5).toVar();
      const h = hash11(dot(cell, vec2(41.3, 17.9))).toVar();
      const life = fract(h.mul(7.0).add(t.mul(0.35)));
      const bubR = life.mul(0.34);
      const bd = length(f.sub(vec2(h.sub(0.5).mul(0.3), h.mul(3.7).sub(floor(h.mul(3.7))).sub(0.5).mul(0.3)))).toVar();
      const bubble = float(1.0).sub(smoothstep(0.0, 0.03, abs(bd.sub(bubR)))).mul(step(0.55, h)).mul(float(1.0).sub(life));
      const d1 = r.sub(u.uRadius.mul(0.95)).toVar();
      const rim = exp(d1.mul(d1).negate().div(0.03)).mul(float(0.55).add(n.mul(0.6)));
      const m = pool.mul(0.55).add(bubble.mul(1.4)).add(rim).toVar();
      total.addAssign(mix(u.uColorB, u.uColorA, clamp(bubble.add(n.mul(0.4)), 0.0, 1.0)).mul(m));
    });

    /* ---- mode 3 : AURORA — flowing bands ---- */
    const wAur = step(abs(u.uMode.sub(3.0)), 0.5);
    If(wAur.greaterThan(0.5), () => {
      const warp = snoise(vec3(p.mul(0.35), t.mul(0.2))).mul(2.2).toVar();
      const band = sin(p.x.mul(1.1).add(warp).add(t.mul(0.8))).mul(0.5).add(0.5);
      const band2 = sin(p.y.mul(1.4).sub(warp).sub(t.mul(0.6))).mul(0.5).add(0.5);
      const field = pow(band.mul(band2), 1.5).toVar();
      const d1 = r.sub(u.uRadius.mul(0.9)).toVar();
      const rim = exp(d1.mul(d1).negate().div(0.04));
      const m = field.mul(smoothDesc(u.uRadius, 0.0, r)).mul(0.9).add(rim.mul(0.7)).toVar();
      total.addAssign(mix(mix(u.uColorB, u.uColorA, band), u.uColorC, band2.mul(0.6)).mul(m));
    });

    /* ---- mode 4 : PRISM — triangle lattice ---- */
    const wPrism = step(abs(u.uMode.sub(4.0)), 0.5);
    If(wPrism.greaterThan(0.5), () => {
      const k = float(2.2);
      const l1 = abs(sin(dot(p, vec2(1.0, 0.0)).mul(k)));
      const l2 = abs(sin(dot(p, vec2(-0.5, 0.866)).mul(k)));
      const l3 = abs(sin(dot(p, vec2(-0.5, -0.866)).mul(k)));
      const grid = max(max(float(1.0).sub(smoothstep(0.0, 0.07, l1)), float(1.0).sub(smoothstep(0.0, 0.07, l2))), float(1.0).sub(smoothstep(0.0, 0.07, l3))).toVar();
      const spin = ang.mul(6.0).sub(t.mul(1.2));
      const star = pow(abs(sin(spin)), 14.0).mul(smoothDesc(u.uRadius, 0.0, r));
      const d1 = r.sub(u.uRadius.mul(0.92)).toVar();
      const ring = exp(d1.mul(d1).negate().div(0.01));
      const hue = sin(ang.mul(3.0).add(t)).mul(0.5).add(0.5);
      const m = grid.mul(smoothDesc(u.uRadius, 0.0, r)).mul(0.65).add(star.mul(0.5)).add(ring).toVar();
      total.addAssign(mix(mix(u.uColorA, u.uColorB, hue), u.uColorC, clamp(star, 0.0, 1.0)).mul(m));
    });

    /* ---- mode 5 : STORM — electric cracks that re-draw on a stepped clock ---- */
    const wStorm = step(abs(u.uMode.sub(5.0)), 0.5);
    If(wStorm.greaterThan(0.5), () => {
      const stepT = floor(t.mul(14.0)).toVar();
      const n1 = snoise(vec3(p.mul(0.75), stepT.mul(0.37))).toVar();
      const n2 = snoise(vec3(p.mul(1.9), stepT.mul(0.53).add(5.0))).toVar();
      const arcA = float(1.0).sub(smoothstep(0.0, 0.035, abs(n1)));
      const arcB = float(1.0).sub(smoothstep(0.0, 0.025, abs(n2))).mul(0.7);
      // only some of the network is lit on any given step
      const gate = smoothstep(0.45, 0.7, snoise01(vec3(p.mul(0.35), stepT.mul(0.21).add(9.0))));
      const arcs = max(arcA, arcB).mul(gate).mul(smoothDesc(u.uRadius, 0.0, r)).toVar();
      const d1 = r.sub(u.uRadius.mul(0.96)).toVar();
      const rim = exp(d1.mul(d1).negate().div(0.006)).mul(float(0.6).add(snoise01(vec3(ang.mul(6.0), stepT.mul(0.4), 1.0)).mul(0.8)));
      const core = exp(r.mul(r).negate().div(u.uRadius.mul(u.uRadius).mul(0.05)));
      const m = arcs.mul(1.3).add(rim.mul(0.9)).add(core.mul(0.6)).toVar();
      total.addAssign(mix(u.uColorB, u.uColorA, clamp(arcs.add(core), 0.0, 1.0)).mul(m));
    });

    const out = total.mul(reveal).mul(bounds).mul(u.uIntensity).toVar();
    If(max(out.r, max(out.g, out.b)).lessThan(0.003), () => {
      Discard();
    });
    return vec4(softCapHDR(out, float(0.7), float(1.9)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'ExtraFloor';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2. Additive shell (beams, pillars, domes, curtains)                         */
/* ========================================================================== */

/**
 * Open cylinder / cone-frustum, UV.x around, UV.y from base (0) to top (1).
 * Defaults to a unit-height tube along +Y with its base on y = 0.
 */
export function buildExtraTube({
  radiusTop = 1,
  radiusBottom = 1,
  height = 1,
  radial = 40,
  heightSegs = 12
} = {}) {
  const geo = new CylinderGeometry(radiusTop, radiusBottom, height, radial, heightSegs, true);
  geo.translate(0, height * 0.5, 0);
  return geo;
}

/**
 * A vertical curtain strip bent along an arc (for aurora ribbons).
 * UV.x runs along the arc, UV.y from bottom to top.
 */
export function buildExtraCurtain({
  radius = 5,
  arc = Math.PI * 1.2,
  startAngle = 0,
  height = 4,
  cols = 72,
  rows = 12
} = {}) {
  const pos = [];
  const uvs = [];
  const idx = [];
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const u = i / cols;
      const v = j / rows;
      const a = startAngle + u * arc;
      pos.push(Math.cos(a) * radius, v * height, Math.sin(a) * radius);
      uvs.push(u, v);
    }
  }
  const stride = cols + 1;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * stride + i;
      idx.push(a, a + stride, a + 1, a + 1, a + stride, a + stride + 1);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(idx);
  return geo;
}

/** Hemisphere dome shell, UV.y = 0 at the rim and 1 at the pole. */
export function buildExtraDome({ radius = 1, radial = 48, rings = 16 } = {}) {
  const pos = [];
  const uvs = [];
  const idx = [];
  for (let j = 0; j <= rings; j++) {
    const v = j / rings;
    const phi = v * Math.PI * 0.5;
    for (let i = 0; i <= radial; i++) {
      const u = i / radial;
      const th = u * Math.PI * 2;
      pos.push(Math.cos(th) * Math.cos(phi) * radius, Math.sin(phi) * radius, Math.sin(th) * Math.cos(phi) * radius);
      uvs.push(u, v);
    }
  }
  const stride = radial + 1;
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < radial; i++) {
      const a = j * stride + i;
      idx.push(a, a + 1, a + stride, a + 1, a + stride + 1, a + stride);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(idx);
  return geo;
}

export function createExtraShellMaterial({ blending = AdditiveBlending } = {}) {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(0),
    uReveal: uniform(1), //     0..1 how much of the shape (from the base) has grown in
    uFadeBase: uniform(0.04), // soft fade at the base of the shape
    uFadeTop: uniform(0.35), //  soft fade at the tip
    uStreaks: uniform(10), //    streak count around the shape
    uScroll: uniform(0.6), //    streak scroll speed along the length
    uNoise: uniform(0.7), //     0 = clean gradient, 1 = heavy turbulence
    uSeed: uniform(0),
    uFresnel: uniform(0.0), //   brighten at grazing angles (domes)
    uColorA: uniform(new Color('#ffffff')),
    uColorB: uniform(new Color('#ffffff')),
    uColorC: uniform(new Color('#ffffff'))
  });

  const aUv = uv();

  const frag = Fn(() => {
    const t = u.uShotTime;
    const x = aUv.x;
    const y = aUv.y;

    const reveal = smoothDesc(u.uReveal.add(0.04), u.uReveal.sub(0.04), y);
    const fadeBase = smoothstep(0.0, max(u.uFadeBase, 0.001), y);
    const fadeTop = smoothDesc(1.0, max(float(1.0).sub(u.uFadeTop), 0.0), y);

    const warp = snoise(vec3(x.mul(6.0), y.mul(2.0).sub(t.mul(u.uScroll)), u.uSeed)).mul(u.uNoise).toVar();
    const streak = pow(
      sin(x.mul(u.uStreaks).mul(6.2831853).add(warp.mul(3.0))).mul(0.5).add(0.5),
      2.0
    );
    const flow = snoise01(vec3(x.mul(3.0), y.mul(3.5).sub(t.mul(u.uScroll).mul(1.6)), u.uSeed.add(4.0)));
    const body = float(0.35).add(streak.mul(0.65)).mul(float(0.5).add(flow.mul(0.7)));

    const view = normalize(cameraPosition.sub(positionWorld));
    const fres = pow(float(1.0).sub(abs(dot(view, normalize(normalWorld)))), 2.5).mul(u.uFresnel);

    const m = body.mul(reveal).mul(fadeBase).mul(fadeTop).add(fres.mul(reveal).mul(fadeTop)).toVar();
    const col = mix(mix(u.uColorB, u.uColorA, y), u.uColorC, clamp(streak.mul(flow), 0.0, 1.0).mul(0.6)).toVar();
    const out = col.mul(m).mul(u.uIntensity).toVar();
    If(max(out.r, max(out.g, out.b)).lessThan(0.003), () => {
      Discard();
    });
    return vec4(softCapHDR(out, float(0.7), float(1.9)), m.mul(u.uIntensity).min(1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending,
    uniforms: u
  });
  mat.name = 'ExtraShell';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 3. Crystalline solids                                                       */
/* ========================================================================== */

/** Unit-height spike, base on y = 0, tip on y = 1. */
export function buildExtraSpike(radial = 6) {
  const geo = new ConeGeometry(0.5, 1, radial, 1, false);
  geo.translate(0, 0.5, 0);
  return geo;
}

/** Elongated double-pyramid crystal, centred on the origin, height 1. */
export function buildExtraCrystal() {
  const geo = new OctahedronGeometry(0.5, 0);
  return geo;
}

export function createExtraSolidMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(1),
    uOpacity: uniform(1),
    uRim: uniform(1.6),
    uHueShift: uniform(0), //  per-instance colour variation 0..1
    uColorCore: uniform(new Color('#ffffff')),
    uColorEdge: uniform(new Color('#ffffff')),
    uColorDeep: uniform(new Color('#000000'))
  });

  const frag = Fn(() => {
    const view = normalize(cameraPosition.sub(positionWorld));
    const n = normalize(normalWorld);
    const ndv = abs(dot(view, n));
    const fres = pow(float(1.0).sub(ndv), 2.2).mul(u.uRim);
    const id = hash11(float(instanceIndex));
    const facet = snoise01(positionWorld.mul(2.3).add(id.mul(10.0)));
    const sparkle = pow(max(sin(u.uShotTime.mul(2.0).add(id.mul(40.0)).add(positionWorld.y.mul(6.0))), 0.0), 8.0);
    const height = clamp(positionWorld.y.mul(0.35), 0.0, 1.0);
    const base = mix(u.uColorDeep, u.uColorCore, clamp(facet.mul(0.6).add(height.mul(0.5)), 0.0, 1.0));
    const tint = mix(base, u.uColorEdge, clamp(id.mul(u.uHueShift), 0.0, 1.0));
    const col = mix(tint, u.uColorEdge, clamp(fres, 0.0, 1.0)).add(u.uColorCore.mul(sparkle.mul(0.5))).toVar();
    col.mulAssign(u.uIntensity);
    const alpha = clamp(float(0.55).add(fres.mul(0.5)), 0.0, 1.0).mul(u.uOpacity);
    return vec4(col, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'ExtraSolid';
  mat.fragmentNode = frag();
  return mat;
}
