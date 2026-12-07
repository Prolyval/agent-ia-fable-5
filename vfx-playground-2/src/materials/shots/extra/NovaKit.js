import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  Color,
  DoubleSide,
  FrontSide,
  NormalBlending,
  PlaneGeometry,
  SphereGeometry,
  Vector2
} from 'three';
import {
  Fn,
  If,
  Discard,
  uniform,
  uv,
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
  log,
  max,
  min,
  mix,
  normalView,
  positionLocal,
  positionViewDirection,
  pow,
  sin,
  smoothstep,
  step
} from 'three/tsl';
import { snoise, snoise01 } from '../../../shaders/tsl/noise.js';
import { createVfxNodeMaterial, softCapHDR } from '../../../shaders/tsl/common.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';

/**
 * NovaKit — materials for the five "showcase" anime spells
 * (Solaris Lance, Abyss Gate, Crimson Fissure, Chrono Tide, Nova Burst).
 *
 *   createPortalMaterial()     floor rift: burnt black jagged rim around a
 *                              spinning galaxy (spiral arms, stars, hot eye)
 *   createClockMaterial()      floating time sigil: rings, 60 ticks, glyphs,
 *                              counter-rotating rune band and two hands
 *   createFissureMaterial()    ground crack strip, `glow` (lava + hot core)
 *                              or `scorch` (burnt black ground) pass
 *   createWaterVortexMaterial() swirling tide disc with foam arms + crest
 *   createOrbMaterial()        energy sphere (additive) or void sphere (black
 *                              core, coloured fresnel rim)
 *   createOrbitRingMaterial()  dashed scrolling band for gyroscope rings
 *   createScreenFxMaterial()   camera-attached impact frame: radial speed
 *                              lines, coloured vignette, full-frame flash
 *
 * All animated textures read `uStep = floor(t * fps)` for the hand-drawn,
 * "on twos" jitter, and `uShotTime` for smooth motion.
 */

const TAU = Math.PI * 2;

/** Continuous angular noise (no seam at ±π): sample noise on a circle. */
const ringNoise = (ang, freq, z) => snoise(vec3(cos(ang).mul(freq), sin(ang).mul(freq), z));

const rotate2 = (p, a) => {
  const c = cos(a);
  const s = sin(a);
  return vec2(p.x.mul(c).sub(p.y.mul(s)), p.x.mul(s).add(p.y.mul(c)));
};

const discardDark = (out) => {
  If(max(out.r, max(out.g, out.b)).lessThan(0.004), () => {
    Discard();
  });
};

/* ========================================================================== */
/* Geometry                                                                    */
/* ========================================================================== */

/** Flat unit quad on the floor (XZ), centred. */
export function buildFloorDisc() {
  const g = new PlaneGeometry(1, 1, 1, 1);
  g.rotateX(-Math.PI / 2);
  return g;
}

/** Flat strip on the floor running from x = 0 to x = 1 (uv.x along, uv.y across). */
export function buildFloorStrip() {
  const g = new PlaneGeometry(1, 1, 1, 1);
  g.translate(0.5, 0, 0);
  g.rotateX(-Math.PI / 2);
  return g;
}

export function buildOrbSphere() {
  return new SphereGeometry(1, 48, 32);
}

/** Flat annulus in XZ: uv.y runs around (0..1), uv.x across (inner 0 → outer 1). */
export function buildRingBand(radius = 1, width = 0.12, segs = 128) {
  const pos = [];
  const uvs = [];
  const idx = [];
  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const a = s * TAU;
    const c = Math.cos(a);
    const n = Math.sin(a);
    pos.push(c * (radius - width), 0, n * (radius - width));
    pos.push(c * (radius + width), 0, n * (radius + width));
    uvs.push(0, s, 1, s);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  g.setIndex(idx);
  return g;
}

/* ========================================================================== */
/* Portal — galaxy rift                                                        */
/* ========================================================================== */

export function createPortalMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStep: uniform(0),
    uIntensity: uniform(1),
    uOpen: uniform(0.0), //  rift radius in quad units (0..0.8)
    uSpin: uniform(1.2),
    uTwist: uniform(3.0),
    uArms: uniform(3),
    uSeed: uniform(0),
    uColorDeep: uniform(new Color('#140a3a')),
    uColorMid: uniform(new Color('#5b3dff')),
    uColorHot: uniform(new Color('#f2e9ff')),
    uColorRim: uniform(new Color('#b15cff'))
  });
  const aUv = uv();

  const frag = Fn(() => {
    const p = aUv.sub(0.5).mul(2.0).toVar();
    const r = length(p).toVar();
    const ang = atan(p.y, p.x).toVar();
    const open = max(u.uOpen, float(1e-3));
    // jagged, torn rim; stepped so the tear flickers like drawn frames
    const tear = ringNoise(ang, 2.2, u.uStep.mul(0.21).add(u.uSeed)).mul(0.1)
      .add(ringNoise(ang, 7.0, u.uSeed.add(4.0)).mul(0.05)).toVar();
    const rim = open.mul(float(1.0).add(tear)).toVar();
    const inside = float(1.0).sub(smoothstep(rim.sub(0.015), rim, r)).toVar();
    const rn = r.div(open).toVar();

    // galaxy: twist space toward the eye, then spiral arms + fbm dust + stars
    const twist = float(1.0).sub(min(rn, float(1.0))).mul(u.uTwist).add(u.uShotTime.mul(u.uSpin));
    const q = rotate2(p.div(open), twist).toVar();
    const dust = snoise01(vec3(q.mul(2.6), u.uSeed)).mul(0.6)
      .add(snoise01(vec3(q.mul(6.0), u.uStep.mul(0.13))).mul(0.4)).toVar();
    const arms = pow(abs(sin(ang.mul(u.uArms).add(log(rn.add(0.05)).mul(u.uTwist).mul(1.3)).sub(u.uShotTime.mul(u.uSpin)))), 3.0);
    const spiral = clamp(arms.mul(0.7).add(dust.mul(0.6)).sub(0.25), 0.0, 1.0).toVar();
    const stars = pow(snoise01(vec3(q.mul(22.0), u.uStep.mul(0.37))), 18.0).mul(3.0);
    const eye = exp(rn.mul(rn).mul(-14.0));
    const galaxy = mix(u.uColorDeep, u.uColorMid, spiral)
      .add(u.uColorHot.mul(eye.mul(1.8).add(stars)))
      .add(u.uColorMid.mul(pow(spiral, 3.0).mul(0.8)))
      .toVar();

    // hot inner rim + a burnt black collar outside it
    const dr = r.sub(rim).toVar();
    const rimGlow = exp(dr.mul(dr).mul(-2600.0)).add(exp(dr.mul(dr).mul(-300.0)).mul(0.35));
    const collarN = ringNoise(ang, 4.0, u.uSeed.add(9.0)).mul(0.5).add(0.5);
    const collar = float(1.0).sub(smoothstep(0.0, open.mul(0.25).mul(float(0.6).add(collarN)), dr)).mul(step(0.0, dr));

    const col = mix(vec3(0.0), galaxy, inside).add(u.uColorRim.mul(rimGlow.mul(2.2))).toVar();
    const a = clamp(max(inside, collar.mul(0.92)).add(rimGlow), 0.0, 1.0).mul(u.uIntensity).toVar();
    If(a.lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col.mul(u.uIntensity), float(1.3), float(1.2)), a);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'NovaPortal';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* Clock sigil                                                                 */
/* ========================================================================== */

export function createClockMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStep: uniform(0),
    uIntensity: uniform(1),
    uReveal: uniform(1), //   0..1 angular draw-on
    uHour: uniform(0), //     hand angles (radians, clockwise from 12)
    uMinute: uniform(0),
    uRunes: uniform(0), //    rune-band rotation (radians)
    uColorA: uniform(new Color('#e9fbff')),
    uColorB: uniform(new Color('#47c8ff'))
  });
  const aUv = uv();

  const band = (r, lo, hi, soft) => smoothstep(lo.sub(soft), lo, r).mul(float(1.0).sub(smoothstep(hi, hi.add(soft), r)));
  const ringAt = (r, rad, w) => {
    const d = r.sub(rad);
    return exp(d.mul(d).negate().div(w * w));
  };
  const hand = (p, a, len, w) => {
    const dir = vec2(sin(a), cos(a));
    const k = clamp(dot(p, dir), -0.05, len);
    const d = length(p.sub(dir.mul(k)));
    return float(1.0).sub(smoothstep(w * 0.5, w, d));
  };

  const frag = Fn(() => {
    const p = aUv.sub(0.5).mul(2.0).toVar();
    const r = length(p).toVar();
    // clock angle: 0 at 12 o'clock, clockwise, 0..1
    const a01 = fract(atan(p.x, p.y).div(TAU).add(1.0)).toVar();

    const rings = ringAt(r, 0.95, 0.012).add(ringAt(r, 0.9, 0.006)).add(ringAt(r, 0.62, 0.008))
      .add(ringAt(r, 0.4, 0.01)).toVar();
    const f60 = abs(fract(a01.mul(60.0).add(0.5)).sub(0.5));
    const ticks = float(1.0).sub(smoothstep(0.06, 0.12, f60)).mul(band(r, float(0.82), float(0.89), 0.004));
    const f12 = abs(fract(a01.mul(12.0).add(0.5)).sub(0.5));
    const major = float(1.0).sub(smoothstep(0.035, 0.06, f12)).mul(band(r, float(0.74), float(0.9), 0.004));
    // diamond glyphs where numerals would be
    const dx = f12.mul(TAU / 12).mul(0.68);
    const dy = r.sub(0.68);
    const dia = abs(dx).add(abs(dy));
    const glyph = float(1.0).sub(smoothstep(0.045, 0.055, dia)).mul(smoothstep(0.02, 0.03, dia).mul(0.6).add(0.4));
    // counter-rotating rune band: stepped dashes with tiny gaps
    const ra = fract(a01.add(u.uRunes.div(TAU)));
    const dash = step(0.35, fract(ra.mul(36.0))).mul(step(0.2, fract(ra.mul(6.0).add(0.1))));
    const runes = dash.mul(band(r, float(0.46), float(0.56), 0.006))
      .mul(float(0.55).add(snoise01(vec3(floor(ra.mul(36.0)), u.uStep.mul(0.5), 3.0)).mul(0.6)));
    const hands = hand(p, u.uHour, 0.42, 0.05).add(hand(p, u.uMinute, 0.78, 0.03));
    const hub = float(1.0).sub(smoothstep(0.04, 0.06, r));
    const halo = exp(r.mul(r).mul(-3.0)).mul(0.22).add(ringAt(r, 0.95, 0.08).mul(0.25));

    const reveal = step(a01, u.uReveal).mul(smoothstep(0.0, 0.02, u.uReveal));
    const lines = rings.add(ticks).add(major.mul(1.3)).add(glyph).add(runes.mul(0.8)).mul(reveal).toVar();
    const col = u.uColorA.mul(lines.add(hands.mul(1.6)).add(hub.mul(2.0)))
      .add(u.uColorB.mul(halo.add(lines.mul(0.6))))
      .mul(float(1.0).sub(smoothstep(0.97, 1.0, r)))
      .toVar();
    const out = col.mul(u.uIntensity).toVar();
    discardDark(out);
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
  mat.name = 'NovaClock';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* Fissure                                                                     */
/* ========================================================================== */

/** `mode`: 'glow' (additive lava + white core) or 'scorch' (black burnt ground). */
export function createFissureMaterial(mode = 'glow') {
  const glow = mode === 'glow';
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStep: uniform(0),
    uIntensity: uniform(1),
    uReveal: uniform(1), //   0..1 how far along the strip the crack has run
    uLen: uniform(5), //      world length, keeps the jag scale constant
    uHeat: uniform(1),
    uSeed: uniform(0),
    uColorCore: uniform(new Color('#fff1d6')),
    uColorHot: uniform(new Color('#ff3b1f')),
    uColorDeep: uniform(new Color('#5a0008'))
  });
  const aUv = uv();

  const frag = Fn(() => {
    const x = aUv.x.toVar();
    const y = aUv.y.sub(0.5).mul(2.0).toVar();
    const L = u.uLen;
    const c = snoise(vec2(x.mul(L).mul(0.55), u.uSeed)).mul(0.28)
      .add(snoise(vec2(x.mul(L).mul(2.4), u.uSeed.add(5.0))).mul(0.09)).toVar();
    const d = abs(y.sub(c)).toVar();
    const head = u.uReveal;
    const ran = float(1.0).sub(smoothstep(head.sub(0.02), head, x)).toVar();
    // the crack is thinner at both ends
    const taper = smoothstep(0.0, 0.06, x).mul(float(1.0).sub(smoothstep(0.92, 1.0, x)));
    const result = vec4(0.0).toVar();
    if (glow) {
      const flick = snoise01(vec3(x.mul(L).mul(1.5), u.uStep.mul(0.7), u.uSeed)).toVar();
      const width = taper.mul(float(0.5).add(flick.mul(0.5)));
      const core = exp(d.mul(d).negate().div(max(width.mul(width).mul(0.02), float(1e-5))));
      const lava = exp(d.mul(-4.5).div(max(width, float(0.05)))).mul(float(0.5).add(flick.mul(0.7)));
      const side = pow(float(1.0).sub(abs(snoise(vec2(x.mul(L).mul(1.8), y.mul(2.5).add(u.uSeed))))), 14.0)
        .mul(exp(d.mul(-2.2))).mul(0.9);
      const headHot = exp(abs(x.sub(head)).mul(-30.0)).mul(step(x, head.add(0.01))).mul(1.5);
      const col = u.uColorCore.mul(core.mul(2.0).add(headHot.mul(core.add(0.3))))
        .add(u.uColorHot.mul(lava.add(side)))
        .add(u.uColorDeep.mul(exp(d.mul(-1.6)).mul(0.5)))
        .mul(ran).mul(u.uHeat).mul(u.uIntensity)
        .toVar();
      discardDark(col);
      result.assign(vec4(softCapHDR(col, float(1.1), float(1.3)), 1.0));
    } else {
      const n = snoise01(vec2(x.mul(L).mul(1.1), y.mul(1.7).add(u.uSeed))).toVar();
      const burnt = float(1.0).sub(smoothstep(0.25, 0.95, d.add(n.mul(0.25)))).mul(taper.mul(0.6).add(0.4));
      const a = burnt.mul(ran).mul(u.uIntensity).mul(0.88).toVar();
      If(a.lessThan(0.004), () => {
        Discard();
      });
      result.assign(vec4(u.uColorDeep.mul(0.08).mul(float(1.0).sub(d)), a));
    }
    return result;
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: glow ? AdditiveBlending : NormalBlending,
    uniforms: u
  });
  mat.name = glow ? 'NovaFissureGlow' : 'NovaFissureScorch';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* Water vortex                                                                */
/* ========================================================================== */

export function createWaterVortexMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStep: uniform(0),
    uIntensity: uniform(1),
    uRadius: uniform(0.9), //  disc radius in quad units
    uSpin: uniform(2.0),
    uTwist: uniform(5.0),
    uCrest: uniform(0.0), //   0..1 position of the outgoing tidal crest
    uColorDeep: uniform(new Color('#0a3a7a')),
    uColorWater: uniform(new Color('#2fb6ff')),
    uColorFoam: uniform(new Color('#f2fdff'))
  });
  const aUv = uv();

  const frag = Fn(() => {
    const p = aUv.sub(0.5).mul(2.0).toVar();
    const r = length(p).toVar();
    const R = max(u.uRadius, float(1e-3));
    const rn = r.div(R).toVar();
    const ang = atan(p.y, p.x).toVar();
    const rot = float(1.0).sub(min(rn, float(1.0))).mul(u.uTwist).add(u.uShotTime.mul(u.uSpin));
    const q = rotate2(p.div(R), rot).toVar();
    const n = snoise01(vec3(q.mul(3.0), u.uStep.mul(0.17))).mul(0.65)
      .add(snoise01(vec3(q.mul(8.0), u.uStep.mul(0.31).add(4.0))).mul(0.35)).toVar();
    const arms = pow(abs(sin(ang.mul(4.0).add(log(rn.add(0.04)).mul(u.uTwist)).sub(u.uShotTime.mul(u.uSpin).mul(1.5)))), 6.0);
    const foam = smoothstep(0.68, 0.88, n.add(arms.mul(0.3))).toVar();
    const ripples = pow(abs(sin(rn.mul(26.0).sub(u.uShotTime.mul(7.0)).add(n.mul(3.0)))), 18.0).mul(0.5);
    const edgeN = ringNoise(ang, 5.0, u.uStep.mul(0.3)).mul(0.06);
    const disc = float(1.0).sub(smoothstep(0.88, 1.0, rn.add(edgeN))).toVar();
    const lip = exp(rn.sub(0.96).mul(rn.sub(0.96)).mul(-500.0)).mul(1.4);
    const crestD = rn.sub(u.uCrest.mul(1.5));
    const crest = exp(crestD.mul(crestD).mul(-260.0)).mul(step(0.01, u.uCrest)).mul(float(1.0).sub(smoothstep(1.2, 1.5, rn))).mul(1.3);
    const eye = exp(rn.mul(rn).mul(-30.0)).mul(0.8);
    const water = mix(u.uColorDeep, u.uColorWater, n.mul(0.7).add(arms.mul(0.3)));
    const col = water.mul(disc.mul(0.55))
      .add(u.uColorFoam.mul(foam.mul(0.7).add(ripples).mul(disc).add(lip.mul(disc.add(0.3))).add(eye)))
      .add(mix(u.uColorWater, u.uColorFoam, 0.5).mul(crest))
      .toVar();
    const out = col.mul(u.uIntensity).toVar();
    discardDark(out);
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
  mat.name = 'NovaWaterVortex';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* Orb                                                                         */
/* ========================================================================== */

/** `void`: black core with a coloured rim (normal blending); otherwise an additive energy ball. */
export function createOrbMaterial({ isVoid = false } = {}) {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStep: uniform(0),
    uIntensity: uniform(1),
    uCore: uniform(1.0),
    uScroll: uniform(1.5),
    uColorCore: uniform(new Color('#ffffff')),
    uColorA: uniform(new Color('#b58cff')),
    uColorB: uniform(new Color('#4a2bff'))
  });

  const frag = Fn(() => {
    const ndv = abs(dot(normalView, positionViewDirection)).toVar();
    const fres = float(1.0).sub(ndv).toVar();
    const P = positionLocal.toVar();
    const n = snoise(P.mul(2.6).add(vec3(0.0, u.uShotTime.mul(u.uScroll), u.uStep.mul(0.23)))).toVar();
    const bands = pow(abs(sin(P.y.mul(7.0).add(n.mul(3.0)).add(u.uShotTime.mul(5.0)))), 8.0);
    const veins = pow(float(1.0).sub(abs(snoise(P.mul(4.0).add(vec3(u.uStep.mul(0.41), 0.0, 0.0))))), 10.0);
    const result = vec4(0.0).toVar();
    if (isVoid) {
      const rim = pow(fres, 2.5);
      const col = u.uColorA.mul(rim.mul(2.4)).add(u.uColorB.mul(veins.mul(fres).mul(1.4))).mul(u.uIntensity);
      result.assign(vec4(softCapHDR(col, float(1.2), float(1.2)), clamp(u.uIntensity, 0.0, 1.0)));
    } else {
      const core = pow(ndv, 3.0).mul(u.uCore);
      const col = u.uColorCore.mul(core.mul(1.8))
        .add(u.uColorA.mul(pow(fres, 2.0).mul(1.6).add(bands.mul(fres).mul(0.5))))
        .add(u.uColorB.mul(veins.mul(0.9).add(fres.mul(0.4))))
        .mul(u.uIntensity)
        .toVar();
      discardDark(col);
      result.assign(vec4(softCapHDR(col, float(1.1), float(1.3)), 1.0));
    }
    return result;
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: isVoid ? NormalBlending : AdditiveBlending,
    uniforms: u
  });
  mat.name = isVoid ? 'NovaVoidOrb' : 'NovaOrb';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* Orbit ring                                                                  */
/* ========================================================================== */

export function createOrbitRingMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStep: uniform(0),
    uIntensity: uniform(1),
    uDashes: uniform(7),
    uSpeed: uniform(1.0),
    uColorCore: uniform(new Color('#ffffff')),
    uColorA: uniform(new Color('#b58cff'))
  });
  const aUv = uv();

  const frag = Fn(() => {
    const x = abs(aUv.x.sub(0.5)).mul(2.0).toVar();
    const s = fract(aUv.y.mul(u.uDashes).sub(u.uShotTime.mul(u.uSpeed))).toVar();
    // comet-shaped dashes: bright head, long fading tail
    const dash = pow(s, 2.5).mul(float(1.0).sub(smoothstep(0.94, 1.0, s)));
    const edge = float(1.0).sub(smoothstep(0.2, 1.0, x));
    const core = float(1.0).sub(smoothstep(0.0, 0.3, x));
    const flick = float(0.75).add(snoise01(vec2(aUv.y.mul(20.0), u.uStep.mul(0.9))).mul(0.5));
    const col = u.uColorA.mul(edge.mul(float(0.25).add(dash.mul(1.4))))
      .add(u.uColorCore.mul(core.mul(dash).mul(1.6)))
      .mul(flick).mul(u.uIntensity)
      .toVar();
    discardDark(col);
    return vec4(softCapHDR(col, float(1.0), float(1.4)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'NovaOrbitRing';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* Screen impact frame                                                         */
/* ========================================================================== */

/**
 * Drawn on a quad parked just in front of the camera. Radial speed lines that
 * converge on `uCenter`, a coloured vignette, and a full-frame flash; all
 * re-drawn on the stepped clock like an anime impact frame.
 */
export function createScreenFxMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStep: uniform(0),
    uAspect: uniform(16 / 9),
    uCenter: uniform(new Vector2(0.5, 0.5)), // convergence point in screen uv
    uLines: uniform(0), //      speed-line opacity
    uLineInner: uniform(0.35), // clear radius around the centre
    uVignette: uniform(0),
    uFlash: uniform(0),
    uColorLines: uniform(new Color('#ffffff')),
    uColorVignette: uniform(new Color('#ff0018')),
    uColorFlash: uniform(new Color('#ffffff'))
  });
  const aUv = uv();

  const frag = Fn(() => {
    const c = u.uCenter;
    const p = aUv.sub(c).mul(vec2(u.uAspect, 1.0)).toVar();
    const r = length(p).toVar();
    const ang = atan(p.y, p.x).toVar();
    const n = ringNoise(ang, 38.0, u.uStep.mul(0.77)).mul(0.5).add(0.5).toVar();
    const thin = smoothstep(u.uLineInner, u.uLineInner.add(0.55), r);
    const lines = smoothstep(float(0.78).sub(thin.mul(0.2)), float(0.86).sub(thin.mul(0.2)), n).mul(thin).mul(u.uLines).toVar();
    const e = length(aUv.sub(0.5).mul(2.0));
    const spikes = ringNoise(atan(aUv.y.sub(0.5), aUv.x.sub(0.5)), 14.0, u.uStep.mul(0.5).add(7.0)).mul(0.12);
    const vig = smoothstep(0.88, 1.45, e.add(spikes)).mul(u.uVignette).toVar();
    const col = mix(u.uColorVignette, u.uColorLines, clamp(lines.mul(2.0), 0.0, 1.0)).toVar();
    const a = clamp(max(lines, vig), 0.0, 1.0).toVar();
    const outC = mix(col, u.uColorFlash, u.uFlash).toVar();
    const outA = max(a, u.uFlash).toVar();
    If(outA.lessThan(0.004), () => {
      Discard();
    });
    return vec4(outC, outA);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'NovaScreenFx';
  mat.fragmentNode = frag();
  return mat;
}
