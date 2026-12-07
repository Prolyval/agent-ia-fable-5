import {
  AdditiveBlending,
  Color,
  DoubleSide,
  FrontSide,
  NormalBlending,
  Vector3
} from 'three';
import {
  Fn,
  If,
  Discard,
  attribute,
  buffer,
  instanceIndex,
  uniform,
  varyingProperty,
  uv,
  positionGeometry,
  normalGeometry,
  modelWorldMatrix,
  cameraViewMatrix,
  cameraWorldMatrix,
  cameraProjectionMatrix,
  cameraPosition,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  atan,
  clamp,
  cos,
  cross,
  dFdx,
  dFdy,
  dot,
  exp,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  normalize,
  select,
  sin,
  smoothstep,
  sqrt,
  step
} from 'three/tsl';
import {
  fbm3,
  hash11,
  ridged,
  rot2,
  snoise,
  snoise01,
  voronoi2
} from '../../../shaders/tsl/noise.js';
import {
  createVfxNodeMaterial,
  safeNorm,
  safePow
} from '../../../shaders/tsl/common.js';
import { retint } from '../../../shaders/tsl/retint.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';

/**
 * Retrieve the per-instance 4x4 transform matrix node on an `InstancedMesh`
 * for custom `vertexNode` shaders (Starfall debris has 128 instances = 8 KB
 * <= 16 KB WebGL2 / 64 KB WebGPU uniform buffer limit).
 */
function getInstanceMatrix(builder) {
  const obj = builder.object;
  const instAttr = obj?.isInstancedMesh ? obj.instanceMatrix : null;
  if (!instAttr) return null;
  const matrixCount = Math.max(instAttr.count, 1);
  return buffer(instAttr.array, 'mat4', matrixCount).element(instanceIndex);
}

/** GLSL floored modulo `x - y * floor(x / y)` (matches GLSL `mod()` for floats). */
const glslMod = (x, y) => x.sub(y.mul(floor(x.div(y))));

/** WGSL-safe descending smoothstep: `1.0 - smoothstep(low, high, x)` with `low < high`. */
const smoothstepDesc = (high, low, x) => float(1.0).sub(smoothstep(low, high, x));

/** Exact 1:1 TSL port of `CAP_GLSL.capByMode`. */
const capByMode = Fn(([colIn, defCap, customMode]) => {
  const res = min(colIn, defCap).toVar();
  If(customMode.greaterThanEqual(0.5), () => {
    const col = colIn.toVar();
    const capPeak = max(defCap.r, max(defCap.g, defCap.b));
    const peak = max(col.r, max(col.g, col.b)).toVar();
    If(peak.greaterThan(capPeak), () => {
      col.mulAssign(capPeak.div(max(peak, float(1e-5))));
    });
    res.assign(max(col, vec3(0.0)));
  });
  return res;
});

/** Distance from point `p` to line segment `(a, b)` (used by TargetSigil pentagram). */
const segDist = Fn(([p, a, b]) => {
  const pa = p.sub(a);
  const ba = b.sub(a);
  const denom = max(dot(ba, ba), float(1e-5));
  const h = clamp(dot(pa, ba).div(denom), 0.0, 1.0);
  return length(pa.sub(ba.mul(h)));
});

/** Crisp Gaussian ring line + soft halo using direct `d*d` squaring. */
const ringLine = Fn(([r, rad, halfW]) => {
  const d = r.sub(rad);
  const d2 = d.mul(d).toVar();
  const hw = halfW.mul(3.8);
  const core = exp(d2.negate().div(max(halfW.mul(halfW), float(1e-6))));
  const halo = exp(d2.negate().div(max(hw.mul(hw), float(1e-6)))).mul(0.34);
  return core.add(halo);
});

// Precomputed 5-point pentagram chord vertices (STAR_R = 0.705)
const STAR_R = 0.705;
const PENTAGRAM_SEGMENTS = Array.from({ length: 5 }, (_, i) => {
  const a0 = i * 1.25663706;
  const a1 = (i + 2) * 1.25663706;
  return [
    vec2(Math.cos(a0) * STAR_R, Math.sin(a0) * STAR_R),
    vec2(Math.cos(a1) * STAR_R, Math.sin(a1) * STAR_R)
  ];
});

/* ========================================================================== */
/* 1. Overhead Sky Storm-Cloud Rift (`SkyRiftMaterial`)                       */
/*    - Dark parting storm clouds framing a glowing steel-blue celestial eye  */
/*    - Upper-right sky portal; stays clean in 360° orbit    */
/* ========================================================================== */
export function createSkyRiftMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpen: uniform(0),
    uOpacity: uniform(0.92),
    uMeteorFlash: uniform(0),
    uColorSky: uniform(new Color('#7ab2e8')),
    uColorCloud: uniform(new Color('#152038')),
    uRetintSky: uniform(new Vector3(0, 1, 1)),
    uRetintFire: uniform(new Vector3(0, 1, 1)),
    uCustomMode: uniform(0)
  });

  const frag = Fn(() => {
    If(u.uOpen.lessThanEqual(0.004).or(u.uOpacity.lessThanEqual(0.004)), () => {
      Discard();
    });

    const p = uv().sub(0.5).mul(2.0).toVar();

    // Soft almond / eye-shaped opening in parting storm clouds
    const pe = vec2(p.x.mul(0.95), p.y.mul(1.28));
    const baseR = length(pe).toVar();
    If(baseR.greaterThan(1.25), () => {
      Discard();
    });

    const n1 = fbm3(
      vec3(p.mul(2.6).add(vec2(u.uShotTime.mul(0.08), u.uShotTime.mul(-0.05))), 1.7)
    ).toVar();
    const n2 = fbm3(
      vec3(p.mul(5.2).sub(vec2(u.uShotTime.mul(0.12), u.uShotTime.mul(0.07))), 5.3)
    ).toVar();
    const edgePerturb = n1.mul(0.20).add(n2.mul(0.09)).toVar();

    // Inner bright celestial opening radius expands smoothly with uOpen
    const holeR = mix(float(0.08), float(0.56), u.uOpen).add(edgePerturb);
    const rDist = baseR.sub(holeR).toVar();

    // Bright steel-blue sky glow inside the parted cloud eye
    const innerMask = float(1.0).sub(smoothstep(-0.14, 0.08, rDist)).toVar();
    const innerCore = exp(baseR.mul(baseR).negate().mul(3.6)).mul(u.uOpen).toVar();

    // Dense dark storm-cloud ring surrounding the opening
    const cloudRing = smoothstep(-0.08, 0.14, rDist)
      .mul(float(1.0).sub(smoothstep(0.62, 1.12, baseR.sub(edgePerturb.mul(0.65)))))
      .toVar();
    const cloudTex = clamp(float(0.45).add(n1.mul(0.45)).add(n2.mul(0.30)), 0.0, 1.0).toVar();

    // Silver-blue moonlit rim right along the parted cloud lip (using d*d, NOT safePow!)
    const rimBand = exp(rDist.mul(rDist).negate().div(0.011)).mul(u.uOpen).toVar();
    const rimDetail = clamp(float(0.55).add(n2.mul(0.75)), 0.15, 1.35).toVar();

    // Subtle warm glow from passing meteors reflected off the inner cloud rim
    const warmBounce = retint(vec3(1.0, 0.48, 0.16), u.uRetintFire).mul(
      u.uMeteorFlash.mul(0.32).mul(rimBand)
    );

    const skyLift = retint(vec3(0.14, 0.18, 0.24), u.uRetintSky);
    const rimLift = retint(vec3(0.18, 0.24, 0.32), u.uRetintSky);
    const skyCol = mix(u.uColorSky.mul(0.52), u.uColorSky.mul(1.18).add(skyLift), innerCore);
    const cloudCol = mix(u.uColorCloud.mul(0.42), u.uColorCloud.mul(1.22), cloudTex)
      .add(u.uColorSky.mul(0.95).add(rimLift).mul(rimBand.mul(rimDetail).mul(0.85)))
      .add(warmBounce);

    const skyAlpha = innerMask.mul(float(0.48).add(innerCore.mul(0.38))).mul(u.uOpen);
    const cldAlpha = cloudRing
      .mul(float(0.58).add(cloudTex.mul(0.34)))
      .mul(smoothstep(0.0, 0.35, u.uOpen));
    const alpha = clamp(max(skyAlpha, cldAlpha).mul(u.uOpacity), 0.0, 0.95).toVar();
    If(alpha.lessThan(0.006), () => {
      Discard();
    });

    const col0 = mix(cloudCol, skyCol, clamp(innerMask.mul(0.92), 0.0, 1.0));
    const col1 = col0.add(u.uColorSky.mul(0.55).add(vec3(0.15)).mul(rimBand.mul(rimDetail).mul(0.55)));
    // Keep well below full blowout so stars/meteors pop boldly in front
    const col = capByMode(col1, vec3(0.95, 1.05, 1.22), u.uCustomMode);
    return vec4(col, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'StarfallSkyRift';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2. Glowing Red-Gold Arcane Target Sigil (`TargetSigilMaterial`)            */
/*    - Concentric rings + rotating geometric star lines + tick-band notches  */
/*    - Direct d*d squaring (NEVER safePow on signed distances!)              */
/* ========================================================================== */
export function createTargetSigilMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uReveal: uniform(0),
    uIntensity: uniform(1.0),
    uCharge: uniform(0.0),
    uSeed: uniform(0.0),
    uColorHot: uniform(new Color('#ffcf54')),
    uColorMid: uniform(new Color('#ff4e12')),
    uColorDeep: uniform(new Color('#a81404')),
    uCustomMode: uniform(0)
  });

  const frag = Fn(() => {
    If(u.uReveal.lessThanEqual(0.004).or(u.uIntensity.lessThanEqual(0.004)), () => {
      Discard();
    });

    const p = uv().sub(0.5).mul(2.0).toVar();
    const r = length(p).toVar();
    If(r.greaterThan(1.02), () => {
      Discard();
    });

    // Smooth radial reveal from center outward
    const revEdge = u.uReveal.mul(1.04).toVar();
    const radReveal = float(1.0)
      .sub(smoothstep(revEdge.sub(0.14), revEdge.add(0.02), r))
      .toVar();
    If(radReveal.lessThanEqual(0.004), () => {
      Discard();
    });

    const ang = atan(p.y, p.x).toVar();
    const spinDir = select(
      glslMod(floor(u.uSeed.mul(10.0)), float(2.0)).lessThan(0.5),
      float(1.0),
      float(-1.0)
    ).toVar();

    // 1. Concentric glowing rings
    const rings = ringLine(r, float(0.35), float(0.017))
      .mul(1.08)
      .add(ringLine(r, float(0.62), float(0.014)).mul(0.86))
      .add(ringLine(r, float(0.72), float(0.013)).mul(0.78))
      .add(ringLine(r, float(0.90), float(0.018)).mul(1.15))
      .add(ringLine(r, float(0.96), float(0.010)).mul(0.48))
      .toVar();

    // 2. Inscribed rotating 5-point pentagram geometry between r=0.36 and r=0.71
    const pStar = rot2(u.uShotTime.mul(0.42).mul(spinDir).add(u.uSeed.mul(6.283)))
      .mul(p)
      .toVar();
    let minStarD = float(10.0);
    for (let i = 0; i < 5; i++) {
      const [v0, v1] = PENTAGRAM_SEGMENTS[i];
      minStarD = min(minStarD, segDist(pStar, v0, v1));
    }
    const minStarD2 = minStarD.mul(minStarD).toVar();
    const starMask = smoothstep(0.33, 0.38, r).mul(float(1.0).sub(smoothstep(0.70, 0.74, r)));
    const starLine = exp(minStarD2.negate().div(0.00032))
      .add(exp(minStarD2.negate().div(0.0024)).mul(0.28))
      .mul(starMask)
      .mul(0.85);

    // 3. Outer rotating geometric tick / segmented notch ring (r = 0.74..0.88) — NO letters!
    const angTick = ang.sub(u.uShotTime.mul(0.55).mul(spinDir)).add(u.uSeed.mul(4.0)).toVar();
    const bandMask = smoothstep(0.73, 0.755, r)
      .mul(float(1.0).sub(smoothstep(0.865, 0.89, r)))
      .toVar();
    const tickWave = abs(sin(angTick.mul(18.0)));
    const radialTicks = smoothstep(0.84, 0.96, tickWave).mul(bandMask);

    // Segmented geometric arcs & dots inside the outer ring band
    const angScaled = angTick.mul(3.8197).toVar();
    const segCell = fract(angScaled).toVar(); // 24 cells around circle
    const cellId = floor(angScaled);
    const cellHash = hash11(cellId.add(u.uSeed.mul(31.0)));
    const midBandD = r.sub(0.81);
    const dashArc = exp(midBandD.mul(midBandD).negate().div(0.00045))
      .mul(smoothstep(0.18, 0.28, segCell))
      .mul(float(1.0).sub(smoothstep(0.68, 0.82, segCell)));
    const innerDotD = length(
      vec2(segCell.sub(0.5).mul(0.24), r.sub(float(0.785).add(cellHash.mul(0.05))))
    );
    const geoDot = exp(innerDotD.mul(innerDotD).negate().div(0.00055));
    const ticks = radialTicks
      .mul(0.65)
      .add(dashArc.mul(0.72))
      .add(geoDot.mul(0.58))
      .mul(bandMask);

    // 4. Inner subtle crosshair / 4 cardinal ticks between r=0.62 and r=0.90
    const angCard = ang.add(u.uShotTime.mul(0.28).mul(spinDir));
    const cardTicks = safePow(max(float(0.0), abs(cos(angCard.mul(2.0)))), float(26.0))
      .mul(smoothstep(0.60, 0.64, r))
      .mul(float(1.0).sub(smoothstep(0.89, 0.93, r)));

    // 5. Subtle fiery energy noise flickering around the outer perimeter
    const flameN = fbm3(vec3(p.mul(4.2), u.uShotTime.mul(1.8).add(u.uSeed.mul(7.0))))
      .mul(0.5)
      .add(0.5);
    const rRim = r.sub(0.89);
    const rimWisp = exp(rRim.mul(rRim).negate().div(0.012))
      .mul(smoothstep(0.45, 0.92, flameN))
      .mul(0.42);

    // Soft dark-crimson ambient glow floor wash inside circle (very low so floor stays crisp)
    const innerWash = float(1.0)
      .sub(smoothstep(0.25, 0.98, r))
      .mul(float(0.09).add(u.uCharge.mul(0.14)));

    const pattern = rings
      .add(starLine)
      .add(ticks)
      .add(cardTicks.mul(0.65))
      .add(rimWisp)
      .toVar();
    const pulse = float(0.88)
      .add(sin(u.uShotTime.mul(7.5).add(u.uSeed.mul(12.0))).mul(0.12))
      .add(u.uCharge.mul(0.48));
    const strength = pattern.mul(pulse).add(innerWash).mul(radReveal).mul(u.uIntensity).toVar();

    const col0 = mix(u.uColorDeep, u.uColorMid, clamp(pattern.mul(0.82), 0.0, 1.0));
    const col1 = mix(
      col0,
      u.uColorHot,
      clamp(smoothstep(1.05, 1.85, pattern.mul(float(1.0).add(u.uCharge.mul(0.40)))), 0.0, 1.0)
    );
    // Capped crimson-red-gold so sigils stay saturated against the gold arena runes
    const col = capByMode(col1.mul(strength), vec3(1.48, 0.56, 0.16), u.uCustomMode);
    const alpha = clamp(strength.mul(0.88), 0.0, 1.0).toVar();
    If(alpha.lessThan(0.004), () => {
      Discard();
    });
    return vec4(col, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StarfallTargetSigil';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 3. Craggy Molten Meteor Core Rock (`MeteorRockMaterial`)                   */
/*    - Dark charred volcanic crust with incandescent voronoi/ridged magma    */
/*    - Intense blue-white atmospheric bow-shock rim on forward nose face     */
/* ========================================================================== */
export function createMeteorRockMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uSeed: uniform(0),
    uMagmaGlow: uniform(1.25),
    uNoseDir: uniform(new Vector3(-0.5, -0.6, 0.6).normalize()),
    uColorDark: uniform(new Color('#161114')),
    uColorMid: uniform(new Color('#302426')),
    uColorMagmaDeep: uniform(new Color('#b81a04')),
    uColorMagmaMid: uniform(new Color('#ff6410')),
    uColorMagmaHot: uniform(new Color('#ffe278')),
    uColorPlasma: uniform(new Color('#7ecbff')),
    uCustomMode: uniform(0)
  });

  const aRockPos = attribute('aRockPos', 'vec3');
  const vWorldPos = varyingProperty('vec3', 'vMeteorWorldPos');
  const vWorldNormal = varyingProperty('vec3', 'vMeteorWorldNormal');
  const vRockPos = varyingProperty('vec3', 'vMeteorRockPos');

  const vert = Fn(() => {
    vRockPos.assign(aRockPos);
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1.0)).toVar();
    vWorldPos.assign(wp.xyz);
    const wn = modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz;
    vWorldNormal.assign(safeNorm(wn));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    const dpx = dFdx(vWorldPos);
    const dpy = dFdy(vWorldPos);
    const fn = cross(dpx, dpy).toVar();
    const fnLen = length(fn).toVar();
    const N = select(
      fnLen.greaterThan(1e-5),
      safeNorm(mix(vWorldNormal, fn.div(max(fnLen, float(1e-5))), 0.55)),
      safeNorm(vWorldNormal)
    ).toVar();
    const V = safeNorm(cameraPosition.sub(vWorldPos).add(vec3(1e-5)));

    // Bold chunky obsidian boulder with wide glowing magma rivers
    const rp = vRockPos
      .mul(1.28)
      .add(vec3(u.uSeed.mul(9.3), u.uSeed.mul(4.7), u.uSeed.mul(13.1)))
      .toVar();
    const warp = fbm3(rp.mul(0.95)).toVar();
    const crackNet = ridged(rp.add(vec3(warp.mul(0.52))), 4).toVar();
    // Chunky lava rivers contrasting against dark volcanic rock crust
    const magmaWide = smoothstep(0.68, 0.86, crackNet).toVar();
    const magmaCore = smoothstep(0.80, 0.94, crackNet).toVar();
    const rockGrain = fbm3(rp.mul(3.8)).mul(0.5).add(0.5);

    // Deep dark basalt crust so the meteor reads as a bold dark boulder silhouette!
    const Lkey = normalize(vec3(0.45, 0.72, 0.52));
    const ndl = max(dot(N, Lkey), float(0.0));
    const crustShade = clamp(float(0.08).add(ndl.mul(0.48)).add(rockGrain.mul(0.16)), 0.0, 1.0);
    const crustCol = mix(u.uColorDark, u.uColorMid, crustShade);

    // Blazing molten magma rivers glowing deep inside crevices
    const pulse = float(0.92).add(sin(u.uShotTime.mul(9.0).add(warp.mul(5.0))).mul(0.08));
    const magma0 = mix(u.uColorMagmaDeep, u.uColorMagmaMid, magmaWide);
    const magma1 = mix(magma0, u.uColorMagmaHot, magmaCore);
    const magmaCol = magma1.mul(float(1.18).add(magmaCore.mul(0.65))).mul(u.uMagmaGlow).mul(pulse);

    const col0 = mix(crustCol, magmaCol, clamp(magmaWide.mul(1.15), 0.0, 1.0));
    const col1 = col0.add(
      u.uColorMagmaMid.mul(smoothstep(0.56, 0.72, crackNet).mul(float(1.0).sub(magmaWide)).mul(0.28))
    );

    // Crisp electric blue atmospheric entry rim strictly on outer silhouette
    const fres = safePow(max(float(1.0).sub(abs(dot(N, V))), float(0.0)), float(3.0));
    const noseFace = smoothstep(0.05, 0.85, dot(N, safeNorm(u.uNoseDir.add(vec3(1e-5)))));
    const col2 = col1.add(u.uColorPlasma.mul(fres.mul(float(0.65).add(noseFace.mul(0.75)))));

    const col = capByMode(col2, vec3(1.55, 0.96, 0.68), u.uCustomMode);
    return vec4(col, 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: false,
    depthWrite: true,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'StarfallMeteorRock';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 4. 3D Aerodynamic Entry-Plasma Bow Shock & Flame Tail (`PlasmaSheathMat`)  */
/*    - Intense ice-blue/white plasma bow shock at front nose (v < 0.30)      */
/*    - Transitions smoothly into roaring orange-red flame tongues down wake  */
/* ========================================================================== */
export function createPlasmaSheathMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(1.0),
    uSeed: uniform(0.0),
    uColorPlasmaCore: uniform(new Color('#eef9ff')),
    uColorPlasmaMid: uniform(new Color('#58b4ff')),
    uColorPlasmaDeep: uniform(new Color('#1858d8')),
    uColorFireMid: uniform(new Color('#ff6410')),
    uColorFireHot: uniform(new Color('#ffe278')),
    uCustomMode: uniform(0)
  });

  const aUv = attribute('uv', 'vec2');
  const aShellLayer = attribute('aShellLayer', 'float');
  const vUv = varyingProperty('vec2', 'vSheathUv');
  const vLayer = varyingProperty('float', 'vSheathLayer');
  const vWorldPos = varyingProperty('vec3', 'vSheathWorldPos');
  const vWorldNormal = varyingProperty('vec3', 'vSheathWorldNormal');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vLayer.assign(aShellLayer);

    // Subtle high-speed aerodynamic flutter along the trailing wake
    const wake = smoothstep(0.16, 1.0, aUv.y);
    const flutter = sin(
      aUv.y.mul(14.0).sub(u.uShotTime.mul(22.0)).add(aUv.x.mul(12.566)).add(u.uSeed.mul(9.0))
    )
      .mul(0.08)
      .mul(wake)
      .toVar();
    const p = vec3(
      positionGeometry.x.add(normalGeometry.x.mul(flutter)),
      positionGeometry.y.add(normalGeometry.y.mul(flutter)),
      positionGeometry.z
    );

    const wp = modelWorldMatrix.mul(vec4(p, 1.0)).toVar();
    vWorldPos.assign(wp.xyz);
    const wn = modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz;
    vWorldNormal.assign(safeNorm(wn));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const N = safeNorm(vWorldNormal.add(vec3(1e-5)));
    const V = safeNorm(cameraPosition.sub(vWorldPos).add(vec3(1e-5)));
    const ndv = abs(dot(N, V)).toVar();

    const v = vUv.y; // 0 = nose tip, 1 = wake end
    const ang = vUv.x.mul(6.2831853);

    // High-speed turbulent plasma/flame streaks streaming backward
    const nCoord = vec3(
      cos(ang).mul(1.9),
      sin(ang).mul(1.9),
      v.mul(5.2).sub(u.uShotTime.mul(9.5)).add(u.uSeed.mul(11.0))
    ).toVar();
    const streak = fbm3(nCoord).mul(0.5).add(0.5).toVar();
    const sharp = ridged(nCoord.mul(1.35).add(vec3(0.0, 0.0, u.uShotTime.mul(-4.0))), 4).toVar();

    // Turbulent aerodynamic plasma bow-shock rim (soft roaring plasma, zero hard glass contour!)
    const rockMask = smoothstep(0.16, 0.34, v);
    const oneMinusNdv = max(float(1.0).sub(ndv), float(0.0)).toVar();
    const fresNose = safePow(oneMinusNdv, float(1.42)).toVar();
    const fresWake = safePow(oneMinusNdv, float(0.90)).toVar();
    const rimSoft = smoothstep(0.0, 0.36, ndv); // completely dissolves outer mesh silhouette!
    const bowRim = smoothstepDesc(0.36, 0.02, v)
      .mul(fresNose)
      .mul(rimSoft)
      .mul(float(0.72).add(streak.mul(0.85)))
      .mul(1.28);
    const wakeBody = rockMask
      .mul(float(1.0).sub(smoothstep(0.56, 1.0, v)))
      .mul(smoothstep(0.0, 0.24, ndv));

    // Fiery turbulent slipstream breakup along the wake
    const tailMask = smoothstep(
      float(0.08).add(v.mul(0.48)),
      float(0.68).add(v.mul(0.22)),
      streak.mul(0.56).add(sharp.mul(0.60))
    );
    const density = bowRim
      .add(wakeBody.mul(float(0.34).add(fresWake.mul(0.66))).mul(tailMask))
      .mul(mix(float(0.86), float(0.96), vLayer));

    // Saturated electric-blue plasma at bow & upper wake -> fiery orange flame tail!
    const fireMix = smoothstep(0.40, 0.74, v.add(streak.sub(0.5).mul(0.22)));
    const plasma0 = mix(
      u.uColorPlasmaDeep,
      u.uColorPlasmaMid,
      clamp(fresWake.mul(0.70).add(streak.mul(0.50)), 0.0, 1.0)
    );
    const plasmaCol = mix(
      plasma0,
      u.uColorPlasmaCore,
      clamp(
        safePow(max(fresNose, float(0.0)), float(1.35))
          .mul(0.68)
          .add(smoothstepDesc(0.44, 0.20, v).mul(sharp).mul(0.42)),
        0.0,
        1.0
      )
    );

    const fireCol = mix(u.uColorFireMid, u.uColorFireHot, clamp(sharp.mul(0.74), 0.0, 1.0));
    const col0 = mix(plasmaCol, fireCol, fireMix);

    const alpha = clamp(density.mul(u.uIntensity).mul(0.92), 0.0, 1.0).toVar();
    If(alpha.lessThan(0.006), () => {
      Discard();
    });
    const col = capByMode(col0.mul(alpha).mul(1.15), vec3(1.12, 1.26, 1.52), u.uCustomMode);
    return vec4(col, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StarfallPlasmaSheath';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 5. Volumetric Meteor Smoke Trail Ribbon (`SmokeTrailRibbonMaterial`)       */
/*    - Crossed 3D turbulent smoke column behind each plunging meteor         */
/*    - Warm orange fire-lit base transitioning to billowing dark charcoal    */
/* ========================================================================== */
export function createSmokeTrailRibbonMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0.82),
    uHeadFire: uniform(1.0),
    uSeed: uniform(0.0),
    uColorSmokeDark: uniform(new Color('#262328')),
    uColorSmokeMid: uniform(new Color('#56545e')),
    uColorFire: uniform(new Color('#ff6410')),
    uColorFireHot: uniform(new Color('#ffdf6e')),
    uCustomMode: uniform(0)
  });

  const aUv = attribute('uv', 'vec2');
  const aPlaneId = attribute('aPlaneId', 'float');
  const vUv = varyingProperty('vec2', 'vRibbonUv');
  const vPlaneId = varyingProperty('float', 'vRibbonPlaneId');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vPlaneId.assign(aPlaneId);
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1.0));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const across = abs(vUv.x.sub(0.5)).mul(2.0).toVar(); // 0 center .. 1 edge
    const along = vUv.y; // 0 near meteor .. 1 far sky

    const np = vec3(
      vUv.x.mul(2.6).add(vPlaneId.mul(5.1)).add(u.uSeed.mul(7.3)),
      along.mul(7.5).sub(u.uShotTime.mul(1.4)),
      u.uShotTime.mul(0.35)
    ).toVar();
    const n = fbm3(np).mul(0.5).add(0.5).toVar();
    const nFine = snoise01(np.mul(2.3).add(vec3(3.1))).toVar();

    // Scalloped cumulus cloud edges along the trail
    const edgeCut = float(1.0).sub(smoothstep(float(0.32).add(n.mul(0.42)), float(0.96), across));
    const headFade = smoothstep(0.0, 0.09, along);
    const tailFade = float(1.0).sub(smoothstep(0.76, 1.0, along));
    const density = edgeCut
      .mul(headFade)
      .mul(tailFade)
      .mul(smoothstep(0.18, 0.72, n.mul(0.75).add(nFine.mul(0.35))));

    const alpha = clamp(density.mul(u.uOpacity).mul(0.78), 0.0, 0.88).toVar();
    If(alpha.lessThan(0.008), () => {
      Discard();
    });

    // Sculpted dark charcoal-to-grey smoke shading + warm fire glow near meteor head
    const shade = clamp(float(0.22).add(n.mul(0.55)).add(float(1.0).sub(across).mul(0.25)), 0.0, 1.0);
    const col0 = mix(u.uColorSmokeDark, u.uColorSmokeMid, shade);

    const fireBand = float(1.0).sub(smoothstep(0.0, 0.30, along)).mul(u.uHeadFire).toVar();
    const emberPockets = smoothstep(0.46, 0.84, nFine).mul(fireBand);
    const col1 = mix(col0, u.uColorFire, clamp(fireBand.mul(0.65), 0.0, 0.82)).add(
      u.uColorFireHot.mul(emberPockets.mul(0.75))
    );

    // Occasional hot ember specks inside the upper smoke trail
    const sparkCell = smoothstep(
      0.84,
      0.95,
      snoise01(vec3(vUv.x.mul(9.0), along.mul(24.0).sub(u.uShotTime.mul(2.5)), u.uSeed.mul(19.0)))
    );
    const col2 = col1.add(u.uColorFire.mul(sparkCell.mul(float(1.0).sub(along.mul(0.6))).mul(1.15)));

    return vec4(capByMode(col2, vec3(1.25, 0.95, 0.65), u.uCustomMode), alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'StarfallSmokeTrailRibbon';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 6. 3D Kinetic Impact Starburst Spikes (`ImpactStarburstMaterial`)          */
/*    - Crisp blue-white radiating spikes on dummy hits & peak*/
/*    - Capped HDR so spikes stay razor sharp without washing the frame white */
/* ========================================================================== */
export function createImpactStarburstMaterial() {
  const u = sharedUniforms({
    uIntensity: uniform(1.0),
    uWarmMix: uniform(0.0),
    uColorCore: uniform(new Color('#eef9ff')),
    uColorEdge: uniform(new Color('#58b4ff')),
    uColorWarm: uniform(new Color('#ff9428')),
    uCustomMode: uniform(0)
  });

  const aSpikeData = attribute('aSpikeData', 'vec3'); // x: tipFrac (0..1), y: hash, z: elev
  const vTip = varyingProperty('float', 'vBurstTip');

  const vert = Fn(() => {
    vTip.assign(aSpikeData.x);
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1.0));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    // Crisp bright base tapering cleanly to electric-blue spike tips (NEVER white wash!)
    const tipFade = safePow(max(float(1.0).sub(vTip), float(0.0)), float(1.18));
    const coreBoost = exp(vTip.mul(vTip).negate().mul(14.0)).toVar();
    const edgeCol = mix(u.uColorEdge, u.uColorWarm, u.uWarmMix);
    const col0 = mix(edgeCol, u.uColorCore, clamp(coreBoost.mul(0.75).add(0.14), 0.0, 1.0));
    const alpha = clamp(tipFade.mul(0.88).add(coreBoost.mul(0.25)).mul(u.uIntensity), 0.0, 1.0).toVar();
    If(alpha.lessThan(0.006), () => {
      Discard();
    });
    const col1 = col0.mul(alpha).mul(float(0.80).add(coreBoost.mul(0.20)));
    const col = capByMode(col1, vec3(0.84, 1.02, 1.24), u.uCustomMode);
    return vec4(col, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StarfallImpactStarburst';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 7. Molten Orange Flame Splash Crown (`MoltenSplashCrownMaterial`)          */
/*    - Blazing V-crown of fiery orange-yellow splash jets at dummy impacts   */
/* ========================================================================== */
export function createMoltenSplashCrownMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(1.0),
    uProgress: uniform(0.0),
    uColorCore: uniform(new Color('#ffdf6e')),
    uColorMid: uniform(new Color('#ff7012')),
    uColorDeep: uniform(new Color('#b82204')),
    uCustomMode: uniform(0)
  });

  const aUv = attribute('uv', 'vec2');
  const aSeed = attribute('aSeed', 'float');
  const vUv = varyingProperty('vec2', 'vSplashUv');
  const vSeed = varyingProperty('float', 'vSplashSeed');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vSeed.assign(aSeed);
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1.0));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const across = abs(vUv.x.sub(0.5)).mul(2.0);
    const along = vUv.y;

    // Jet shoots outward along v with rapid fiery streaks (WGSL-safe descending smoothstep)
    const reachLow = max(u.uProgress.mul(1.15).sub(0.18), float(0.0)).toVar();
    const reachHigh = max(u.uProgress.mul(1.15).add(0.12), reachLow.add(1e-4));
    const jetReach = float(1.0).sub(smoothstep(reachLow, reachHigh, along));

    const n = ridged(
      vec3(vUv.x.mul(3.2).add(vSeed.mul(7.0)), along.mul(5.0).sub(u.uShotTime.mul(7.5)), vSeed.mul(13.0)),
      4
    );
    const coreBlade = exp(across.mul(across).negate().mul(3.8));
    const tipTaper = float(1.0).sub(smoothstep(0.45, 1.0, along));

    const shape = coreBlade.mul(tipTaper).mul(jetReach).mul(float(0.55).add(n.mul(0.65))).toVar();
    const alpha = clamp(shape.mul(u.uIntensity), 0.0, 1.0).toVar();
    If(alpha.lessThan(0.006), () => {
      Discard();
    });

    const col0 = mix(u.uColorDeep, u.uColorMid, clamp(shape.mul(1.15), 0.0, 1.0));
    const col1 = mix(
      col0,
      u.uColorCore,
      clamp(smoothstep(0.42, 0.95, shape.mul(float(1.0).sub(along.mul(0.45)))), 0.0, 1.0)
    );
    const col = capByMode(col1.mul(alpha).mul(1.25), vec3(1.52, 0.96, 0.34), u.uCustomMode);
    return vec4(col, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StarfallMoltenSplashCrown';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 8. Jagged Electric-Blue Floor Shockwave Ring (`BlueShockwaveMaterial`)     */
/*    - Matches the jagged ice-blue rings around each dummy impact  */
/*    - Direct dr*dr squaring so ring interior stays clean & unflooded        */
/* ========================================================================== */
export function createBlueShockwaveMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uRadius: uniform(0.4), // normalized [0..1] across quad
    uIntensity: uniform(1.0),
    uSeed: uniform(0.0),
    uColorCore: uniform(new Color('#eef9ff')),
    uColorMid: uniform(new Color('#58b4ff')),
    uColorDeep: uniform(new Color('#1858d8')),
    uCustomMode: uniform(0)
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004).or(u.uRadius.lessThanEqual(0.01)), () => {
      Discard();
    });

    const p = uv().sub(0.5).mul(2.0).toVar();
    const r = length(p).toVar();
    If(r.greaterThan(1.0), () => {
      Discard();
    });

    const ang = atan(p.y, p.x).toVar();
    const ca = cos(ang).toVar();
    const sa = sin(ang).toVar();

    // Jagged electric plasma wave deformation around the ring perimeter
    const jag1 = snoise(
      vec3(ca.mul(4.5), sa.mul(4.5), u.uShotTime.mul(3.5).add(u.uSeed.mul(9.0)))
    ).toVar();
    const jag2 = ridged(
      vec3(ca.mul(7.0), sa.mul(7.0), u.uShotTime.mul(2.2).add(u.uSeed.mul(4.0))),
      4
    ).toVar();
    const targetR = u.uRadius
      .add(jag1.mul(0.068))
      .add(jag2.sub(0.5).mul(0.065))
      .toVar();

    const dr = r.sub(targetR);
    const dr2 = dr.mul(dr).toVar();
    const sharpRing = exp(dr2.negate().div(0.0018)).toVar();
    const outerGlow = exp(dr2.negate().div(0.0125)).mul(0.48).toVar();

    // Subtle radial plasma striations trailing slightly inside the wave front
    const trailMask = smoothstep(targetR.sub(0.24), targetR, r).mul(
      float(1.0).sub(smoothstep(targetR, targetR.add(0.06), r))
    );
    const streaks = safePow(
      max(float(0.5).add(sin(ang.mul(22.0).add(jag1.mul(4.0))).mul(0.5)), float(0.0)),
      float(3.0)
    )
      .mul(trailMask)
      .mul(0.45)
      .toVar();

    const edgeFade = float(1.0).sub(smoothstep(0.86, 1.0, r));
    const val = sharpRing
      .mul(float(0.72).add(jag2.mul(0.55)))
      .add(outerGlow)
      .add(streaks)
      .mul(edgeFade)
      .mul(u.uIntensity)
      .toVar();
    If(val.lessThan(0.006), () => {
      Discard();
    });

    const col0 = mix(
      u.uColorDeep,
      u.uColorMid,
      clamp(outerGlow.mul(1.4).add(streaks), 0.0, 1.0)
    );
    const col1 = mix(col0, u.uColorCore, clamp(sharpRing.mul(0.92), 0.0, 1.0));
    const col = capByMode(col1.mul(val).mul(1.15), vec3(1.15, 1.32, 1.52), u.uCustomMode);
    return vec4(col, clamp(val, 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StarfallBlueShockwave';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 9. Jagged Radial Fiery Sunburst Floor Shockwave (`FlameShockwaveMaterial`) */
/*    - Matches the huge jagged flame wave racing across the floor  */
/*    - Leading edge hits r = 4.95 m at exact T_SHOCK_HIT = 3.08 s            */
/* ========================================================================== */
export function createFlameShockwaveMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uLeadRadius: uniform(1.0), // world metres of jagged leading tip
    uQuadHalfSize: uniform(9.5), // half width of floor quad in metres
    uIntensity: uniform(1.0),
    uColorCore: uniform(new Color('#ffdf6e')),
    uColorMid: uniform(new Color('#ff7012')),
    uColorDeep: uniform(new Color('#b82204')),
    uCustomMode: uniform(0)
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004).or(u.uLeadRadius.lessThanEqual(0.15)), () => {
      Discard();
    });

    const worldXZ = uv().sub(0.5).mul(2.0).mul(u.uQuadHalfSize).toVar();
    const r = length(worldXZ).toVar();
    If(r.greaterThan(u.uQuadHalfSize.mul(0.99)), () => {
      Discard();
    });

    const ang = atan(worldXZ.y, worldXZ.x).toVar();
    const ca = cos(ang).toVar();
    const sa = sin(ang).toVar();

    // Dramatic sunburst flame tongues around 360°
    const waveA = sin(ang.mul(26.0).add(0.5)).mul(0.5).add(0.5);
    const waveB = sin(ang.mul(41.0).sub(1.2)).mul(0.5).add(0.5);
    const nRad = fbm3(vec3(ca.mul(4.2), sa.mul(4.2), u.uShotTime.mul(1.4))).toVar();
    const jagOffset = waveA
      .mul(0.55)
      .add(waveB.mul(0.30))
      .add(nRad.mul(0.45))
      .sub(0.38)
      .mul(clamp(u.uLeadRadius.mul(0.24), 0.35, 1.65));

    const outerEdge = u.uLeadRadius.add(jagOffset).toVar();
    // Hollow trailing band widens smoothly as the wave expands outward
    const bandWidth = clamp(u.uLeadRadius.mul(0.52), 1.2, 3.8).toVar();
    const innerEdge = max(float(0.45), outerEdge.sub(bandWidth)).toVar();

    const frontCut = float(1.0)
      .sub(smoothstep(outerEdge.sub(0.28), outerEdge.add(0.14), r))
      .toVar();
    const backFade = smoothstep(innerEdge.sub(0.55), innerEdge.add(bandWidth.mul(0.42)), r);
    const radialMask = frontCut.mul(backFade).toVar();
    If(radialMask.lessThanEqual(0.005), () => {
      Discard();
    });

    // Crisp radial flame filaments streaming outward inside the wave band
    const streamN = ridged(
      vec3(ca.mul(9.5), sa.mul(9.5), r.mul(0.55).sub(u.uShotTime.mul(2.8))),
      4
    );
    const fineStreak = safePow(
      max(float(0.5).add(sin(ang.mul(34.0).add(nRad.mul(3.5))).mul(0.5)), float(0.0)),
      float(2.2)
    );

    // Hot bright leading rim right along the jagged tips (direct d*d!)
    const dFront = r.sub(outerEdge.sub(0.22));
    const rimHot = exp(dFront.mul(dFront).negate().div(0.26)).mul(frontCut).toVar();

    const fireDensity = radialMask
      .mul(float(0.34).add(streamN.mul(0.58)).add(fineStreak.mul(0.35)))
      .add(rimHot.mul(0.58))
      .toVar();
    const edgeQuadFade = float(1.0).sub(
      smoothstep(u.uQuadHalfSize.mul(0.84), u.uQuadHalfSize.mul(0.99), r)
    );
    const val = fireDensity.mul(edgeQuadFade).mul(u.uIntensity).toVar();
    If(val.lessThan(0.008), () => {
      Discard();
    });

    // Rich saturated orange-yellow fire gradient — NEVER bleached white!
    const col0 = mix(u.uColorDeep, u.uColorMid, clamp(fireDensity.mul(1.05), 0.0, 1.0));
    const col1 = mix(
      col0,
      u.uColorCore,
      clamp(smoothstep(0.78, 1.48, fireDensity.add(rimHot.mul(0.42))), 0.0, 1.0)
    );
    const col = capByMode(
      col1.mul(clamp(val.mul(0.88), 0.0, 1.25)),
      vec3(1.36, 0.68, 0.16),
      u.uCustomMode
    );
    return vec4(col, clamp(val.mul(0.88), 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StarfallFlameShockwave';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 10. Cooling Glowing Lava Crater Decal (`CraterMaterial`)                   */
/*     - Cracked molten bowl left at all 4 impact sites     */
/*     - Radial + voronoi fissures cooling smoothly from bright orange -> char*/
/* ========================================================================== */
export function createCraterMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uAppear: uniform(0),
    uHeat: uniform(1.0),
    uOpacity: uniform(1.0),
    uSeed: uniform(0.0),
    uColorChar: uniform(new Color('#0c090a')),
    uColorMagmaDeep: uniform(new Color('#b81a04')),
    uColorMagmaMid: uniform(new Color('#ff6410')),
    uColorMagmaHot: uniform(new Color('#ffe278')),
    uCustomMode: uniform(0)
  });

  const frag = Fn(() => {
    If(u.uAppear.lessThanEqual(0.004).or(u.uOpacity.lessThanEqual(0.004)), () => {
      Discard();
    });

    const p = uv().sub(0.5).mul(2.0).toVar();
    const r = length(p).toVar();
    If(r.greaterThan(1.0), () => {
      Discard();
    });

    const ang = atan(p.y, p.x);
    const n = fbm3(vec3(p.mul(3.4).add(u.uSeed.mul(5.0)), u.uSeed.mul(11.0))).toVar();
    const distWarp = r.add(n.mul(0.14));

    // Dark charred crater depression & scorched splash rim
    const craterMask = float(1.0).sub(smoothstep(0.56, 0.96, distWarp)).mul(u.uAppear).toVar();
    If(craterMask.lessThanEqual(0.008), () => {
      Discard();
    });

    // Bold cracked lava crater bowl
    const radialCracks = ridged(
      vec3(cos(ang).mul(4.2), sin(ang).mul(4.2), r.mul(2.0).add(u.uSeed.mul(7.0))),
      4
    ).toVar();
    const vor = voronoi2(p.mul(3.4).add(vec2(u.uSeed.mul(9.3), u.uSeed.mul(4.1))));
    const cellCrack = float(1.0).sub(smoothstep(0.05, 0.28, vor.x));

    const bowlPool = exp(r.mul(r).negate().mul(4.4));
    const drRim = r.sub(0.48);
    const rimCrackRing = exp(drRim.mul(drRim).negate().div(0.028)).mul(
      smoothstep(0.46, 0.80, radialCracks)
    );
    const outerCracks = smoothstep(0.58, 0.84, radialCracks).mul(
      float(1.0).sub(smoothstep(0.48, 0.96, r))
    );

    // Cooling cools outer fractures first while the central pit stays vividly molten
    const localHeat = clamp(u.uHeat.mul(float(1.35).sub(r.mul(0.58))), 0.0, 1.45);
    const flicker = float(0.90).add(sin(u.uShotTime.mul(6.5).add(n.mul(8.0))).mul(0.10));
    const glowField = bowlPool
      .mul(1.25)
      .add(rimCrackRing.mul(1.08))
      .add(cellCrack.mul(float(1.0).sub(r.mul(0.65))).mul(0.92))
      .add(outerCracks.mul(0.88))
      .mul(localHeat)
      .mul(flicker)
      .toVar();

    const lava0 = mix(u.uColorMagmaDeep, u.uColorMagmaMid, clamp(glowField.mul(1.05), 0.0, 1.0));
    const lavaCol = mix(
      lava0,
      u.uColorMagmaHot,
      clamp(smoothstep(0.58, 1.22, glowField), 0.0, 1.0)
    );

    const col0 = mix(u.uColorChar, lavaCol.mul(1.48), clamp(glowField, 0.0, 1.0));
    const col = capByMode(col0, vec3(1.52, 0.92, 0.30), u.uCustomMode);

    const alpha = clamp(max(craterMask.mul(0.92), glowField.mul(0.96)).mul(u.uOpacity), 0.0, 0.98);
    return vec4(col, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'StarfallCrater';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 11. Instanced Ballistic Craggy Debris Rocks (`DebrisRockMaterial`)         */
/*     - Bold dark basalt silhouette against the fireball + glowing hot edges */
/* ========================================================================== */
export function createDebrisRockMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uColorDark: uniform(new Color('#130f12')),
    uColorMid: uniform(new Color('#2e2528')),
    uColorMagma: uniform(new Color('#ff5e0c')),
    uColorHot: uniform(new Color('#ffd964')),
    uCustomMode: uniform(0)
  });

  const aDebrisData = attribute('aDebrisData', 'vec4'); // x: heat (0..1), y: seed, z: alpha, w: unused
  const vWorldPos = varyingProperty('vec3', 'vDebrisWorldPos');
  const vLocalPos = varyingProperty('vec3', 'vDebrisLocalPos');
  const vNormal = varyingProperty('vec3', 'vDebrisNormal');
  const vHeat = varyingProperty('float', 'vDebrisHeat');
  const vSeed = varyingProperty('float', 'vDebrisSeed');
  const vAlpha = varyingProperty('float', 'vDebrisAlpha');

  const vert = Fn((_, builder) => {
    vLocalPos.assign(positionGeometry);
    vHeat.assign(aDebrisData.x);
    vSeed.assign(aDebrisData.y);
    vAlpha.assign(aDebrisData.z);

    const instMat = getInstanceMatrix(builder);
    const worldMat = instMat ? modelWorldMatrix.mul(instMat) : modelWorldMatrix;
    const wp = worldMat.mul(vec4(positionGeometry, 1.0)).toVar();
    vWorldPos.assign(wp.xyz);
    const wn = worldMat.mul(vec4(normalGeometry, 0.0)).xyz;
    vNormal.assign(safeNorm(wn));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.01), () => {
      Discard();
    });

    const N = safeNorm(vNormal.add(vec3(1e-5))).toVar();
    const Lkey = normalize(vec3(0.35, 0.80, 0.48));
    const ndl = max(dot(N, Lkey), float(0.0));

    // Warm backlight bounce from the central explosion at (0, 1.6, 0)
    const toCenter = vec3(0.0, 1.6, 0.0).sub(vWorldPos).toVar();
    const distC = length(toCenter).toVar();
    const Lc = select(
      distC.greaterThan(1e-4),
      toCenter.div(max(distC, float(1e-4))),
      vec3(0.0, 1.0, 0.0)
    );
    const fireRim = max(dot(N, Lc), float(0.0)).mul(exp(distC.mul(-0.22))).mul(vHeat);

    // Deep bold dark basalt boulder silhouette with selective chunky lava crevices
    const col0 = mix(u.uColorDark, u.uColorMid, float(0.08).add(ndl.mul(0.42)));

    // Low-frequency chunky cracks only on hot sides (no speckled noise!)
    const crack = ridged(vLocalPos.mul(1.95).add(vec3(vSeed.mul(13.0))), 4);
    const hotMask = smoothstep(0.32, 0.88, vHeat);
    const glow = smoothstep(0.78, 0.93, crack).mul(hotMask).toVar();
    const col1 = col0.add(
      mix(u.uColorMagma, u.uColorHot, glow).mul(glow.mul(1.15).add(fireRim.mul(0.32)))
    );

    return vec4(capByMode(col1, vec3(1.25, 0.72, 0.28), u.uCustomMode), vAlpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'StarfallDebrisRock';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 12A. Analytic GPU Billowing Smoke & Ground-Dust Puffs (`SmokeBillowMat`)   */
/*      - Sculpted 3D spherical cloud shading + warm orange under-lighting    */
/*      - Used for meteor smoke puffs, dummy dust rings, rolling base surge,  */
/*        and towering mushroom smoke column                                  */
/* ========================================================================== */
export function createSmokeBillowMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0.85),
    uDustOpacity: uniform(0.85),
    uFireLight: uniform(0.0), // central explosion under-lighting intensity
    uSizeScale: uniform(1.0),
    uColorDark: uniform(new Color('#262328')),
    uColorMid: uniform(new Color('#5a5862')),
    uColorDust: uniform(new Color('#7a726c')),
    uColorFire: uniform(new Color('#ff6b14')),
    uCustomMode: uniform(0)
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // x: tStart, y: life, z: sizeStart, w: seed
  const aExtra = attribute('aExtra', 'vec4'); // x: sizeEndMul, y: drag, z: kind (0=dark smoke, 1=ground dust, 2=rising column), w: alphaMul

  const vUv = varyingProperty('vec2', 'vSmokeUv');
  const vAge = varyingProperty('float', 'vSmokeAge');
  const vSeed = varyingProperty('float', 'vSmokeSeed');
  const vKind = varyingProperty('float', 'vSmokeKind');
  const vAlpha = varyingProperty('float', 'vSmokeAlpha');
  const vWorldCenter = varyingProperty('vec3', 'vSmokeWorldCenter');

  const vert = Fn(() => {
    const age = u.uShotTime.sub(aParams.x).toVar();
    const life = max(aParams.y, float(0.05));
    const uAge = age.div(life).toVar();

    vUv.assign(aUv);
    vAge.assign(float(0.0));
    vSeed.assign(float(0.0));
    vKind.assign(float(0.0));
    vAlpha.assign(float(0.0));
    vWorldCenter.assign(vec3(0.0));
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(age.greaterThanEqual(0.0).and(uAge.lessThan(1.0)), () => {
      vAge.assign(uAge);
      vSeed.assign(aParams.w);
      vKind.assign(aExtra.z);

      const drag = max(aExtra.y, float(0.15)).toVar();
      const disp = float(1.0).sub(exp(drag.negate().mul(age))).div(drag);
      const center = aStart.add(aVel.mul(disp)).toVar();

      // Gentle buoyancy / curling drift
      const swirl = aParams.w.mul(28.0).add(age.mul(1.4)).toVar();
      const kind = aExtra.z;
      If(kind.greaterThan(1.5), () => {
        // Mushroom smoke column drifts upward and rolls outward at crown
        center.y.addAssign(age.mul(0.45));
        center.x.addAssign(cos(swirl).mul(0.22).mul(uAge));
        center.z.addAssign(sin(swirl).mul(0.22).mul(uAge));
      })
        .ElseIf(kind.greaterThan(0.5), () => {
          // Ground dust hugs the floor and billows gently upward
          center.y.assign(max(float(0.18), center.y.add(sin(uAge.mul(2.4)).mul(0.22))));
        })
        .Else(() => {
          // Meteor trail smoke drifts upward softly
          center.y.addAssign(age.mul(0.32));
          center.x.addAssign(cos(swirl).mul(0.14).mul(uAge));
        });

      const worldCenter = modelWorldMatrix.mul(vec4(center, 1.0)).xyz.toVar();
      vWorldCenter.assign(worldCenter);

      const sz = aParams.z
        .mul(mix(float(1.0), aExtra.x, safePow(max(uAge, float(0.0)), float(0.72))))
        .mul(u.uSizeScale);
      const fadeIn = smoothstep(0.0, 0.12, uAge);
      const fadeOut = float(1.0).sub(smoothstep(0.56, 1.0, uAge));
      vAlpha.assign(fadeIn.mul(fadeOut).mul(aExtra.w));

      // Rotated camera-facing billboard
      const rotSign = select(aParams.w.greaterThan(0.5), float(1.0), float(-1.0));
      const rot = aParams.w
        .mul(6.28318)
        .add(age.mul(float(0.28).add(aParams.w.mul(0.35))).mul(rotSign))
        .toVar();
      const cr = cos(rot);
      const sr = sin(rot);
      const lp = vec2(
        positionGeometry.x.mul(cr).sub(positionGeometry.y.mul(sr)),
        positionGeometry.x.mul(sr).add(positionGeometry.y.mul(cr))
      ).mul(sz);

      const camRight = cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz;
      const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
      const worldPos = worldCenter.add(camRight.mul(lp.x)).add(camUp.mul(lp.y));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    const isDust = step(0.5, vKind).mul(float(1.0).sub(step(1.5, vKind))).toVar();
    const layerOp = mix(u.uOpacity, u.uDustOpacity, isDust).toVar();
    If(vAlpha.lessThanEqual(0.005).or(layerOp.lessThanEqual(0.005)), () => {
      Discard();
    });

    const p = vUv.sub(0.5).mul(2.0).toVar();
    const r2 = dot(p, p).toVar();
    If(r2.greaterThan(1.0), () => {
      Discard();
    });
    const r = sqrt(r2);

    // Crisp, chunky, sculpted cumulus puff silhouette
    const n1 = fbm3(
      vec3(p.mul(2.35).add(vec2(vSeed.mul(11.0), vAge.mul(0.65))), vSeed.mul(7.0))
    )
      .mul(0.5)
      .add(0.5)
      .toVar();
    const n2 = fbm3(
      vec3(p.mul(4.8).sub(vec2(0.0, u.uShotTime.mul(0.35))), vSeed.mul(19.0))
    )
      .mul(0.5)
      .add(0.5)
      .toVar();
    const puffEdge = r.add(float(0.50).sub(n1).mul(0.32)).add(float(0.50).sub(n2).mul(0.12));
    const puffShape = float(1.0).sub(smoothstep(0.58, 0.92, puffEdge));
    const alpha = clamp(
      puffShape.mul(float(0.76).add(n2.mul(0.24))).mul(vAlpha).mul(layerOp),
      0.0,
      0.96
    ).toVar();
    If(alpha.lessThan(0.01), () => {
      Discard();
    });

    // Strong 3D spherical cumulus shading (dark charcoal crevices + cool slate lit crowns)
    const nz = sqrt(max(float(1.0).sub(r2), float(0.0)));
    const sphN = safeNorm(vec3(p.x.mul(0.88), p.y.mul(0.88), nz).add(vec3(0.0, 0.0, 1e-4)));
    const topLight = clamp(
      dot(sphN, normalize(vec3(0.28, 0.84, 0.46))).mul(0.5).add(0.5),
      0.0,
      1.0
    ).toVar();
    const billowShade = clamp(
      safePow(max(topLight, float(0.0)), float(1.35)).mul(0.72).add(n1.sub(0.30).mul(0.52)),
      0.0,
      1.0
    );

    const baseDark = mix(u.uColorDark, u.uColorDark.mul(1.65), isDust);
    const baseLight = mix(u.uColorMid, u.uColorDust, isDust);
    const col0 = mix(baseDark, baseLight, billowShade);

    // Focused warm rim illumination ONLY on puffs hugging the active blast/craters (never wide grey fog!)
    const distC = length(vWorldCenter.sub(vec3(0.0, 1.1, 0.0)));
    const warmProx = exp(distC.mul(-0.44)).mul(u.uFireLight);
    const innerRim = smoothstep(0.45, 0.95, float(1.0).sub(topLight)).mul(
      float(0.35).add(n2.mul(0.65))
    );
    const col1 = col0.add(u.uColorFire.mul(warmProx.mul(innerRim).mul(0.58)));

    // Strictly below bloom threshold so cumulus clouds look rich & sculpted!
    const col = capByMode(col1, vec3(0.76, 0.58, 0.48), u.uCustomMode);
    return vec4(col, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'StarfallSmokeBillow';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 12B. Volumetric Pyroclastic Fireball Dome (`FireballDomeMaterial`)         */
/*      - NormalBlending alpha-blended billowing fireballs (NEVER white wash!)*/
/*      - Saturated golden-yellow core -> fiery orange -> dark cooling smoke  */
/*      - Mushrooming dome & hero meteor wake fireballs       */
/* ========================================================================== */
export function createFireballDomeMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGlow: uniform(0.94),
    uOpacity: uniform(1.0),
    uSizeScale: uniform(1.0),
    uColorCore: uniform(new Color('#ffdf6e')),
    uColorMid: uniform(new Color('#ff7012')),
    uColorDeep: uniform(new Color('#b82204')),
    uColorSmoke: uniform(new Color('#282226')),
    uCustomMode: uniform(0)
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // x: tStart, y: life, z: sizeStart, w: seed
  const aExtra = attribute('aExtra', 'vec4'); // x: sizeEndMul, y: drag, z: coolRate (0.6..1.3), w: heatBias (0.6..1.2)

  const vUv = varyingProperty('vec2', 'vFireballUv');
  const vAge = varyingProperty('float', 'vFireballAge');
  const vSeed = varyingProperty('float', 'vFireballSeed');
  const vHeat = varyingProperty('float', 'vFireballHeat');
  const vAlpha = varyingProperty('float', 'vFireballAlpha');
  const vWorldY = varyingProperty('float', 'vFireballWorldY');

  const vert = Fn(() => {
    const age = u.uShotTime.sub(aParams.x).toVar();
    const life = max(aParams.y, float(0.05));
    const uAge = age.div(life).toVar();

    vUv.assign(aUv);
    vAge.assign(float(0.0));
    vSeed.assign(float(0.0));
    vHeat.assign(float(0.0));
    vAlpha.assign(float(0.0));
    vWorldY.assign(float(0.0));
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(age.greaterThanEqual(0.0).and(uAge.lessThan(1.0)), () => {
      vAge.assign(uAge);
      vSeed.assign(aParams.w);

      const drag = max(aExtra.y, float(0.35)).toVar();
      const disp = float(1.0).sub(exp(drag.negate().mul(age))).div(drag);
      const center0 = aStart.add(aVel.mul(disp));
      // Buoyant mushroom stem lift as fireball expands & cools
      const center = vec3(center0.x, center0.y.add(age.mul(age).mul(0.34)), center0.z);

      // Smooth rapid expansion then gentle billowing swell
      const uPos = max(uAge, float(0.0)).toVar();
      const grow = safePow(uPos, float(0.42));
      const sz = aParams.z.mul(mix(float(0.45), aExtra.x, grow)).mul(u.uSizeScale);

      // Temperature cools smoothly over lifetime from hot golden-orange -> embers -> charcoal-grey smoke!
      vHeat.assign(
        clamp(
          float(1.0).sub(safePow(uPos, float(0.85)).mul(aExtra.z).mul(1.18)).mul(aExtra.w),
          0.0,
          1.25
        )
      );

      const fadeIn = smoothstep(0.0, 0.09, uAge);
      const fadeOut = float(1.0).sub(smoothstep(0.68, 1.0, uAge));
      vAlpha.assign(fadeIn.mul(fadeOut));

      const rotSign = select(aParams.w.greaterThan(0.5), float(1.0), float(-1.0));
      const rot = aParams.w.mul(6.28318).add(age.mul(0.45).mul(rotSign)).toVar();
      const cr = cos(rot);
      const sr = sin(rot);
      const lp = vec2(
        positionGeometry.x.mul(cr).sub(positionGeometry.y.mul(sr)),
        positionGeometry.x.mul(sr).add(positionGeometry.y.mul(cr))
      ).mul(sz);

      const camRight = cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz;
      const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
      const worldCenter = modelWorldMatrix.mul(vec4(center, 1.0)).xyz;
      const worldPos = worldCenter.add(camRight.mul(lp.x)).add(camUp.mul(lp.y)).toVar();
      vWorldY.assign(worldPos.y);

      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.005).or(u.uOpacity.lessThanEqual(0.005)), () => {
      Discard();
    });

    const p = vUv.sub(0.5).mul(2.0).toVar();
    const r2 = dot(p, p).toVar();
    If(r2.greaterThan(1.0), () => {
      Discard();
    });
    const r = sqrt(r2).toVar();

    // Soft floor contact fade eliminates ANY hard horizontal clipping line at y = 0!
    const floorFade = smoothstep(0.02, 0.36, vWorldY).toVar();
    If(floorFade.lessThanEqual(0.005), () => {
      Discard();
    });

    // Bold sculpted pyroclastic cauliflower lobes
    const np = vec3(
      p.mul(2.55).add(vec2(vSeed.mul(13.7), vAge.mul(-1.25))),
      vSeed.mul(9.1).add(u.uShotTime.mul(0.48))
    ).toVar();
    const billow = fbm3(np).mul(0.5).add(0.5).toVar();
    const billow2 = fbm3(np.mul(2.15).add(vec3(4.2))).mul(0.5).add(0.5);
    const cells = ridged(np.mul(1.55), 4);

    // Crisp cumulus cauliflower silhouette
    const edgeMask = float(1.0).sub(smoothstep(0.60, 0.94, r.add(float(0.48).sub(billow).mul(0.30))));
    const alpha = clamp(
      edgeMask.mul(float(0.88).add(billow.mul(0.12))).mul(vAlpha).mul(floorFade).mul(u.uOpacity),
      0.0,
      0.98
    ).toVar();
    If(alpha.lessThan(0.01), () => {
      Discard();
    });

    // 3D spherical lighting for dark smoky cooled mushroom rims (velvety charcoal-grey!)
    const nz = sqrt(max(float(1.0).sub(r2), float(0.0)));
    const sphN = safeNorm(vec3(p.x.mul(0.85), p.y.mul(0.85), nz).add(vec3(0.0, 0.0, 1e-4)));
    const smokeShade = clamp(
      dot(sphN, normalize(vec3(0.25, 0.82, 0.50))).mul(0.5).add(0.5),
      0.0,
      1.0
    );

    // Pyroclastic temperature field: hot golden-yellow cores -> blazing orange -> dark grey smoke!
    const radialTemp = float(1.0).sub(smoothstep(0.08, 0.90, r));
    const temp = clamp(
      vHeat.mul(
        float(0.34).add(radialTemp.mul(0.58)).add(cells.mul(0.44)).add(billow2.sub(0.48).mul(0.35))
      ),
      0.0,
      1.45
    ).toVar();

    // Sculpted dark charcoal-grey smoke -> brief glowing ember -> blazing orange -> golden yellow
    const ashCol = mix(
      u.uColorSmoke.mul(1.15),
      u.uColorSmoke.mul(3.15).add(vec3(0.06, 0.06, 0.08)),
      smokeShade.mul(0.72).add(billow.mul(0.28))
    );
    const col1 = mix(ashCol, u.uColorDeep.mul(1.15), smoothstep(0.36, 0.56, temp));
    const col2 = mix(col1, u.uColorMid.mul(1.38), smoothstep(0.42, 0.68, temp));
    const col3 = mix(col2, u.uColorCore.mul(1.32), smoothstep(0.66, 1.02, temp));

    // Glow strictly modulates active fire pockets so cooled mushroom smoke reads velvety charcoal-grey!
    const fireMask = smoothstep(0.32, 0.74, temp);
    const col4 = col3.mul(mix(float(1.0), u.uGlow, fireMask));

    // STRICT saturated orange-yellow cap — ZERO white blowout!
    const col = capByMode(col4, vec3(1.42, 0.96, 0.28), u.uCustomMode);
    return vec4(col, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'StarfallFireballDome';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 12C. Flickering Crater & Dummy Flame Tongues (`CraterFlameMaterial`)       */
/*      - Rising stylized fire tongues licking up from cooling craters &      */
/*        burning training dummies                        */
/* ========================================================================== */
export function createCraterFlameMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGlow: uniform(1.05),
    uSizeScale: uniform(1.0),
    uColorCore: uniform(new Color('#ffdf6e')),
    uColorMid: uniform(new Color('#ff7012')),
    uColorDeep: uniform(new Color('#b82204')),
    uCustomMode: uniform(0)
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // x: tStart, y: life, z: width, w: seed
  const aExtra = attribute('aExtra', 'vec4'); // x: heightMul, y: swayAmp, z: flickerHz, w: intensityMul

  const vUv = varyingProperty('vec2', 'vCraterFlameUv');
  const vAge = varyingProperty('float', 'vCraterFlameAge');
  const vSeed = varyingProperty('float', 'vCraterFlameSeed');
  const vAlpha = varyingProperty('float', 'vCraterFlameAlpha');

  const vert = Fn(() => {
    const age = u.uShotTime.sub(aParams.x).toVar();
    const life = max(aParams.y, float(0.1));
    const uAge = age.div(life).toVar();

    vUv.assign(aUv);
    vAge.assign(float(0.0));
    vSeed.assign(float(0.0));
    vAlpha.assign(float(0.0));
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(age.greaterThanEqual(0.0).and(uAge.lessThan(1.0)), () => {
      vAge.assign(uAge);
      vSeed.assign(aParams.w);

      const fadeIn = smoothstep(0.0, 0.12, uAge);
      const fadeOut = float(1.0).sub(smoothstep(0.55, 1.0, uAge));
      const flick = float(0.78).add(sin(u.uShotTime.mul(aExtra.z).add(aParams.w.mul(24.0))).mul(0.22));
      vAlpha.assign(fadeIn.mul(fadeOut).mul(flick).mul(aExtra.w));

      // Cylindrical Y-aligned flame tongue (anchored at bottom, rises & flickers upward)
      const base = aStart.add(aVel.mul(age));
      const w = aParams.z.mul(float(1.0).sub(uAge.mul(0.28))).mul(u.uSizeScale).toVar();
      const h = w
        .mul(aExtra.x)
        .mul(float(0.85).add(sin(u.uShotTime.mul(7.0).add(aParams.w.mul(15.0))).mul(0.25)));

      const camRightFull = cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz;
      const camRightXZ = vec3(camRightFull.x, 0.0, camRightFull.z).toVar();
      const rLen = length(camRightXZ).toVar();
      const camRight = select(
        rLen.greaterThan(1e-4),
        camRightXZ.div(max(rLen, float(1e-4))),
        vec3(1.0, 0.0, 0.0)
      );

      const sway = sin(u.uShotTime.mul(6.5).add(aParams.w.mul(18.0)).add(aUv.y.mul(3.0)))
        .mul(aExtra.y)
        .mul(aUv.y);
      const worldBase = modelWorldMatrix.mul(vec4(base, 1.0)).xyz;
      const worldPos = worldBase
        .add(camRight.mul(positionGeometry.x.mul(w).add(sway)))
        .add(vec3(0.0, positionGeometry.y.mul(0.5).add(0.5).mul(h), 0.0));

      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.005), () => {
      Discard();
    });

    const x = vUv.x.sub(0.5).mul(2.0);
    const y = vUv.y; // 0 = base, 1 = flame tip

    // Flame teardrop narrows smoothly as it rises and curls
    const widthAtY = mix(float(0.88), float(0.12), safePow(max(y, float(0.0)), float(0.75)));
    const n = fbm3(
      vec3(x.mul(2.4).add(vSeed.mul(9.0)), y.mul(4.2).sub(u.uShotTime.mul(6.2)), vSeed.mul(5.0))
    ).toVar();
    const dx = x.add(n.mul(0.32).mul(y)).div(max(widthAtY, float(0.08)));
    const core = exp(dx.mul(dx).negate().mul(2.4))
      .mul(smoothstep(0.0, 0.14, y))
      .mul(float(1.0).sub(smoothstep(0.35, 1.0, y.add(n.mul(0.22)))))
      .toVar();

    const val = core.mul(vAlpha).mul(u.uGlow).toVar();
    If(val.lessThan(0.008), () => {
      Discard();
    });

    const col0 = mix(u.uColorDeep, u.uColorMid, clamp(core.mul(1.15), 0.0, 1.0));
    const col1 = mix(
      col0,
      u.uColorCore,
      clamp(smoothstep(0.45, 0.92, core.mul(float(1.0).sub(y.mul(0.45)))), 0.0, 1.0)
    );
    const col = capByMode(col1.mul(val).mul(1.12), vec3(1.45, 0.92, 0.30), u.uCustomMode);
    return vec4(col, clamp(val, 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StarfallCraterFlame';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 12D. Velocity-Stretched Lava Comets, Impact Sparks & Falling Embers        */
/*      - Analytic GPU ballistic sparks (gravity + floor bounce!) + embers    */
/* ========================================================================== */
export function createSparkCometMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(1.15),
    uSizeScale: uniform(1.0),
    uColorCore: uniform(new Color('#ffe88a')),
    uColorMid: uniform(new Color('#ff6c12')),
    uColorDeep: uniform(new Color('#c42404')),
    uCustomMode: uniform(0)
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // x: tStart, y: life, z: radius, w: seed
  const aExtra = attribute('aExtra', 'vec4'); // x: gravity, y: drag, z: stretchMul (0=ember mote, >0=comet streak), w: brightMul

  const vUv = varyingProperty('vec2', 'vSparkUv');
  const vAge = varyingProperty('float', 'vSparkAge');
  const vStretch = varyingProperty('float', 'vSparkStretch');
  const vAlpha = varyingProperty('float', 'vSparkAlpha');

  const vert = Fn(() => {
    const age = u.uShotTime.sub(aParams.x).toVar();
    const life = max(aParams.y, float(0.05));
    const uAge = age.div(life).toVar();

    vUv.assign(aUv);
    vAge.assign(float(0.0));
    vStretch.assign(float(0.0));
    vAlpha.assign(float(0.0));
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(age.greaterThanEqual(0.0).and(uAge.lessThan(1.0)), () => {
      vAge.assign(uAge);
      vStretch.assign(aExtra.z);

      const grav = aExtra.x;
      const drag = max(aExtra.y, float(0.08)).toVar();
      const expD = exp(drag.negate().mul(age)).toVar();
      const disp = float(1.0).sub(expD).div(drag);

      const pos = aStart.add(aVel.mul(disp)).toVar();
      pos.y.subAssign(grav.mul(0.5).mul(age).mul(age));

      // Instantaneous velocity vector for velocity-aligned comet streaks
      const vel = aVel.mul(expD).toVar();
      vel.y.subAssign(grav.mul(age));

      // Gentle deterministic flutter for drifting embers (aExtra.z < 0.1)
      If(aExtra.z.lessThan(0.1), () => {
        const sw = age.mul(2.2).add(aParams.w.mul(28.0)).toVar();
        pos.x.addAssign(cos(sw).mul(0.35).mul(uAge));
        pos.z.addAssign(sin(sw.mul(1.13)).mul(0.35).mul(uAge));
      });

      // Floor bounce at y = 0.04
      If(pos.y.lessThan(0.04), () => {
        pos.y.assign(float(0.04).add(abs(pos.y.sub(0.04)).mul(0.32)));
        vel.y.assign(abs(vel.y).mul(0.32));
      });

      const fadeIn = smoothstep(0.0, 0.06, uAge);
      const fadeOut = float(1.0).sub(smoothstep(0.62, 1.0, uAge));
      const twink = select(
        aExtra.z.lessThan(0.1),
        float(0.65).add(sin(u.uShotTime.mul(9.0).add(aParams.w.mul(40.0))).mul(0.35)),
        float(1.0)
      );
      vAlpha.assign(fadeIn.mul(fadeOut).mul(twink).mul(aExtra.w));

      const worldCenter = modelWorldMatrix.mul(vec4(pos, 1.0)).xyz.toVar();
      const camRight = cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz.toVar();
      const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz.toVar();

      const rad = aParams.z.mul(float(1.0).sub(uAge.mul(0.32))).mul(u.uSizeScale).toVar();
      const worldPos = worldCenter
        .add(camRight.mul(positionGeometry.x.mul(rad)))
        .add(camUp.mul(positionGeometry.y.mul(rad)))
        .toVar();

      If(aExtra.z.greaterThanEqual(0.1), () => {
        // Project velocity onto camera plane for crisp glowing comet streaks!
        const wVel = modelWorldMatrix.mul(vec4(vel, 0.0)).xyz;
        const dir2 = vec2(dot(wVel, camRight), dot(wVel, camUp)).toVar();
        const spd2 = length(dir2).toVar();
        const fwd = select(
          spd2.greaterThan(1e-4),
          dir2.div(max(spd2, float(1e-4))),
          vec2(0.0, 1.0)
        ).toVar();
        const side = vec2(fwd.y.negate(), fwd.x);
        const streakLen = rad.mul(float(1.4).add(min(spd2.mul(0.28), float(4.2)).mul(aExtra.z)));
        const offset = fwd
          .mul(positionGeometry.y.mul(streakLen))
          .add(side.mul(positionGeometry.x.mul(rad)));
        worldPos.assign(worldCenter.add(camRight.mul(offset.x)).add(camUp.mul(offset.y)));
      });

      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.005).or(u.uIntensity.lessThanEqual(0.005)), () => {
      Discard();
    });

    const p = vUv.sub(0.5).mul(2.0).toVar();
    const mask = float(0.0).toVar();
    const hotness = float(0.0).toVar();

    If(vStretch.greaterThanEqual(0.1), () => {
      // Bright comet head at +y tapering smoothly into glowing ember tail at -y
      const headShift = p.y.sub(0.35);
      const width = mix(float(0.28), float(0.92), smoothstep(-1.0, 0.55, p.y));
      const xNorm = p.x.div(max(width, float(0.12)));
      const xCore = exp(xNorm.mul(xNorm).negate().mul(2.8));
      const yEnv = smoothstep(-1.0, 0.30, p.y).mul(float(1.0).sub(smoothstep(0.45, 1.0, p.y)));
      const headDot = exp(
        p.x.mul(p.x).mul(2.5).add(headShift.mul(headShift).mul(5.2)).negate()
      ).toVar();
      mask.assign(clamp(xCore.mul(yEnv).mul(0.85).add(headDot.mul(0.72)), 0.0, 1.0));
      hotness.assign(clamp(headDot.mul(1.15).add(smoothstep(-0.1, 0.75, p.y).mul(0.45)), 0.0, 1.0));
    }).Else(() => {
      const r2 = dot(p, p).toVar();
      If(r2.greaterThan(1.0), () => {
        Discard();
      });
      mask.assign(exp(r2.mul(-3.8)));
      hotness.assign(exp(r2.mul(-7.5)));
    });

    const val = mask.mul(vAlpha).mul(u.uIntensity).toVar();
    If(val.lessThan(0.008), () => {
      Discard();
    });

    const col0 = mix(u.uColorDeep, u.uColorMid, clamp(mask.mul(1.1), 0.0, 1.0));
    const col1 = mix(col0, u.uColorCore, clamp(hotness.mul(float(1.0).sub(vAge.mul(0.42))), 0.0, 1.0));
    const col = capByMode(col1.mul(val).mul(1.25), vec3(1.55, 1.05, 0.42), u.uCustomMode);
    return vec4(col, clamp(val, 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'StarfallSparkComet';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}
