import {
  AdditiveBlending,
  Color,
  DoubleSide,
  FrontSide,
  NormalBlending
} from 'three';
import {
  Fn,
  If,
  Discard,
  attribute,
  uniform,
  varying,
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
  dot,
  exp,
  length,
  max,
  min,
  mix,
  select,
  sin,
  smoothstep,
  step
} from 'three/tsl';
import { fbm3, snoise01, voronoi2 } from '../../../shaders/tsl/noise.js';
import {
  createVfxNodeMaterial,
  safeNorm,
  safePow,
  softCapHDR
} from '../../../shaders/tsl/common.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';

/** WGSL-safe descending smoothstep: 1.0 - smoothstep(low, high, x). */
const smoothstepDesc = (high, low, x) => float(1.0).sub(smoothstep(low, high, x));

/**
 * Exact 1:1 match for GLSL `my * mx * mz * v` where:
 *   mz = mat3(cz, -sz, 0,  sz, cz, 0,  0, 0, 1)  (column-major)
 *   mx = mat3(1, 0, 0,  0, cx, -sx,  0, sx, cx)
 *   my = mat3(cy, 0, sy,  0, 1, 0,  -sy, 0, cy)
 * Expressed as three sequential 2D rotations (faster & avoids mat3 layout ambiguity).
 */
const applyRotXYZ = Fn(([v, rx, ry, rz]) => {
  const cz = cos(rz);
  const sz = sin(rz);
  const x1 = v.x.mul(cz).add(v.y.mul(sz)).toVar();
  const y1 = v.x.mul(sz.negate()).add(v.y.mul(cz)).toVar();
  const z1 = v.z;

  const cx = cos(rx);
  const sx = sin(rx);
  const y2 = y1.mul(cx).add(z1.mul(sx)).toVar();
  const z2 = y1.mul(sx.negate()).add(z1.mul(cx)).toVar();

  const cy = cos(ry);
  const sy = sin(ry);
  const x3 = x1.mul(cy).sub(z2.mul(sy));
  const z3 = x1.mul(sy).add(z2.mul(cy));
  return vec3(x3, y2, z3);
});

/** Crisp procedural 5-petal sakura blossom sprig mask (used by canopy clusters). */
const blossomMask = Fn(([uvIn, seedIn]) => {
  const p = uvIn.mul(2.0).sub(1.0).toVar();
  const r = length(p).toVar();
  const res = float(0.0).toVar();

  If(r.lessThanEqual(1.02), () => {
    const ang = atan(p.y, p.x).add(seedIn.mul(6.2831853)).toVar();
    // 5 lobed cherry blossom rosette + overlapping micro-florets
    const lobe5 = float(0.72)
      .add(cos(ang.mul(5.0)).mul(0.24))
      .sub(cos(ang.mul(10.0)).mul(0.07))
      .toVar();
    const mainFloret = smoothstepDesc(lobe5, lobe5.sub(0.26), r);

    // Two satellite sub-blossoms for lush painterly sakura cluster density
    const pA = p.sub(vec2(cos(seedIn.mul(12.0)).mul(0.32), sin(seedIn.mul(12.0)).mul(0.30)));
    const subA = smoothstepDesc(0.56, 0.28, length(pA));
    const pB = p.sub(vec2(sin(seedIn.mul(9.0)).mul(-0.30), cos(seedIn.mul(9.0)).mul(0.28)));
    const subB = smoothstepDesc(0.52, 0.24, length(pB));

    res.assign(clamp(max(mainFloret, max(subA.mul(0.92), subB.mul(0.88))), 0.0, 1.0));
  });

  return res;
});

/* ========================================================================== */
/* 1. Spirit Cherry Tree Bark (Grow-in along branch length -> Peak Pink ->    */
/*    Ghostly Translucent Spirit Silhouette -> Noise Dissolve into Petals)    */
/* ========================================================================== */
export function createSakuraBarkMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGrow: uniform(0),
    uTreeScale: uniform(1),
    uWind: uniform(0),
    uGoldUnderlight: uniform(0),
    uPeakPink: uniform(0),
    uGhost: uniform(0),
    uDissolve: uniform(0),
    uOpacity: uniform(1),
    uColorBarkDark: uniform(new Color('#1c1212')),
    uColorBarkWarm: uniform(new Color('#4d352d')),
    uColorGold: uniform(new Color('#ffcb5c')),
    uColorPink: uniform(new Color('#ff74bc')),
    uColorGhost: uniform(new Color('#c8b6de'))
  });

  const aUv = attribute('uv', 'vec2');
  const aGrowth = attribute('aGrowth', 'vec2');
  const aCenter = attribute('aCenter', 'vec3');

  const vWorldPos = varyingProperty('vec3', 'vBarkWorldPos');
  const vWorldNorm = varyingProperty('vec3', 'vBarkWorldNorm');
  const vLocalPos = varyingProperty('vec3', 'vBarkLocalPos');
  const vUv = varyingProperty('vec2', 'vBarkUv');
  const vGrowth = varyingProperty('vec2', 'vBarkGrowth');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vGrowth.assign(aGrowth);

    // Smooth radial taper right behind the active growing tip so branches sprout organically!
    const tipReveal = smoothstep(aGrowth.x.sub(0.06), aGrowth.x.add(0.08), u.uGrow);
    const offset = positionGeometry.sub(aCenter);
    const pos0 = aCenter.add(offset.mul(float(0.06).add(tipReveal.mul(0.94)))).toVar();

    // Subtle organic sway in upper branches when the petal tempest blows
    const hMask = smoothstep(0.9, 3.8, pos0.y).toVar();
    const swayX = sin(u.uShotTime.mul(2.8).add(pos0.y.mul(1.4)).add(pos0.z.mul(0.9)))
      .mul(0.065)
      .mul(u.uWind)
      .mul(hMask);
    const swayZ = cos(u.uShotTime.mul(2.3).add(pos0.y.mul(1.2)).add(pos0.x.mul(0.9)))
      .mul(0.055)
      .mul(u.uWind)
      .mul(hMask);

    // Sapling-to-full-tree scale
    const pos = vec3(pos0.x.add(swayX), pos0.y, pos0.z.add(swayZ)).mul(u.uTreeScale).toVar();
    vLocalPos.assign(pos);

    const wp = modelWorldMatrix.mul(vec4(pos, 1.0)).toVar();
    vWorldPos.assign(wp.xyz);
    vWorldNorm.assign(modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz);
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });
    If(vGrowth.x.greaterThan(u.uGrow.add(0.025)), () => {
      Discard();
    });

    // Organic dissolve erosion from tips inward during late spirit release
    const dissNoise = snoise01(vLocalPos.mul(1.9).add(vec3(0.0, u.uShotTime.mul(-0.55), 0.0)));
    const dissCoord = dissNoise.mul(0.62).add(float(1.0).sub(vGrowth.x).mul(0.38)).toVar();
    If(u.uDissolve.greaterThan(0.004).and(dissCoord.lessThan(u.uDissolve)), () => {
      Discard();
    });

    const N = safeNorm(vWorldNorm).toVar();
    const V = safeNorm(cameraPosition.sub(vWorldPos));
    const ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
    const fres = safePow(float(1.0).sub(ndv), float(2.2)).toVar();

    // Gnarled fibrous cherry bark texture
    const barkRidge = snoise01(
      vec3(vUv.x.mul(9.0), vUv.y.mul(14.0).add(vGrowth.y.mul(3.1)), vLocalPos.y.mul(1.4))
    );
    const fineGrain = snoise01(vLocalPos.mul(7.5));
    const barkPat = barkRidge.mul(0.68).add(fineGrain.mul(0.32)).toVar();

    // Lighting: warm golden glow from below roots + soft cool moonlight from upper back + pink canopy bounce
    const goldRim = clamp(
      dot(N, safeNorm(vec3(vLocalPos.x, max(float(0.2), vLocalPos.y.sub(0.15)), vLocalPos.z)).negate()),
      0.0,
      1.0
    );
    const goldWrap = clamp(dot(N, vec3(0.0, -1.0, 0.25)).add(0.55).div(1.55), 0.0, 1.0).mul(
      exp(vLocalPos.y.mul(-0.52))
    );

    const Lmoon = safeNorm(vec3(-0.35, 0.85, -0.55));
    const diffMoon = clamp(dot(N, Lmoon).mul(0.55).add(0.45), 0.0, 1.0);

    const barkCol0 = mix(
      u.uColorBarkDark,
      u.uColorBarkWarm,
      barkPat.mul(0.55).add(diffMoon.mul(0.28))
    );
    // Crisp warm golden edge rim along lower gnarled trunk & boughs (keeps dark espresso wood rich!)
    const barkCol1 = barkCol0.add(
      u.uColorGold.mul(goldWrap.mul(0.22).add(fres.mul(goldRim).mul(0.48))).mul(u.uGoldUnderlight).mul(0.92)
    );
    // Soft sakura pink bounce from canopy above
    const topBounce = clamp(N.y.mul(0.5).add(0.5), 0.0, 1.0).mul(smoothstep(0.55, 2.1, vLocalPos.y));
    const barkCol2 = barkCol1.add(u.uColorPink.mul(topBounce).mul(float(0.14).add(u.uPeakPink.mul(0.52))));
    // Luminous pink-rose edge rim at peak bloom (keeps silhouette legible!)
    const barkCol = barkCol2.add(
      mix(u.uColorPink, vec3(1.0, 0.80, 0.92), 0.26)
        .mul(float(0.12).add(fres.mul(0.72)))
        .mul(u.uPeakPink)
        .mul(0.78)
    );

    // Luminous pearlescent lavender-pink spirit silhouette
    const ghostBody = mix(
      u.uColorGhost.mul(0.52),
      vec3(0.98, 0.82, 0.95),
      fres.mul(0.82).add(barkPat.mul(0.16))
    ).add(u.uColorPink.mul(float(0.24).add(fres.mul(0.48))));
    const col0 = mix(barkCol, ghostBody, u.uGhost);

    // Growing tip soft pink-gold sprout gleam
    const tipEdge = smoothstep(u.uGrow.sub(0.08), u.uGrow.add(0.02), vGrowth.x).mul(
      float(1.0).sub(smoothstep(0.95, 1.0, u.uGrow))
    );
    const col1 = col0.add(mix(u.uColorGold, u.uColorPink, 0.6).mul(tipEdge).mul(0.75));

    // Bright pink-white dissolve seam right along disappearing edges
    const dissEdge = smoothstepDesc(u.uDissolve.add(0.14), u.uDissolve, dissCoord).mul(
      smoothstep(0.0, 0.08, u.uDissolve)
    );
    const col = col1.add(
      mix(u.uColorPink, vec3(1.0, 0.86, 0.95), 0.45).mul(dissEdge).mul(1.35).mul(u.uGlobalGlow)
    );

    // Alpha: solid while dark bark, smoothly ghostly-translucent in release!
    const ghostAlpha = mix(float(1.0), float(0.42).add(fres.mul(0.54)), u.uGhost);
    const alpha = clamp(ghostAlpha.mul(u.uOpacity), 0.0, 1.0).toVar();
    If(alpha.lessThan(0.01), () => {
      Discard();
    });

    return vec4(softCapHDR(col, float(1.08), float(1.45)), alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'SakuraBark';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2. Instanced Luminous Cherry Blossom Canopy (~2,200 3D Clusters)           */
/* ========================================================================== */
export function createBlossomCanopyMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGrow: uniform(0),
    uTreeScale: uniform(1),
    uWind: uniform(0),
    uPeakBloom: uniform(0),
    uGhost: uniform(0),
    uDissolve: uniform(0),
    uOpacity: uniform(1),
    uColorDeep: uniform(new Color('#d1488e')),
    uColorMid: uniform(new Color('#ff8ac6')),
    uColorLight: uniform(new Color('#ffdbf0'))
  });

  const aUv = attribute('uv', 'vec2');
  const aInstPos = attribute('aInstPos', 'vec3');
  const aInstNorm = attribute('aInstNorm', 'vec3');
  const aInstMeta = attribute('aInstMeta', 'vec4'); // (growAt, crownOut, baseScale, seed)

  const vUv = varyingProperty('vec2', 'vCanopyUv');
  const vCrownOut = varyingProperty('float', 'vCanopyCrownOut');
  const vSeed = varyingProperty('float', 'vCanopySeed');
  const vAlpha = varyingProperty('float', 'vCanopyAlpha');
  const vOutNorm = varyingProperty('vec3', 'vCanopyOutNorm');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vCrownOut.assign(aInstMeta.y);
    vSeed.assign(aInstMeta.w);
    vOutNorm.assign(aInstNorm);

    // Bloom pop-in right as the parent branch reaches this cluster
    const bloomIn = smoothstep(aInstMeta.x.sub(0.06), aInstMeta.x.add(0.14), u.uGrow).toVar();

    // Progressive petal dissolve in release (outer clusters peel away first!)
    const dissStart = float(1.0).sub(aInstMeta.y).mul(0.42).add(aInstMeta.w.mul(0.44)).toVar();
    const dissOut = smoothstep(dissStart, dissStart.add(0.24), u.uDissolve).toVar();
    const alive = bloomIn.mul(float(1.0).sub(dissOut)).toVar();

    vAlpha.assign(0.0);
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(alive.greaterThan(0.005), () => {
      vAlpha.assign(alive);

      // Scale with slight bloom swell at peak
      const sc = aInstMeta.z
        .mul(u.uTreeScale)
        .mul(float(0.28).add(bloomIn.mul(0.72)))
        .mul(float(1.0).add(u.uPeakBloom.mul(0.14)))
        .mul(float(1.0).sub(dissOut.mul(0.48)));

      // Gentle wind flutter rotation around cluster center
      const flutter = sin(
        u.uShotTime
          .mul(float(3.2).add(aInstMeta.w.mul(3.0)))
          .add(aInstPos.x.mul(2.2))
          .add(aInstPos.z.mul(1.9))
      )
        .mul(float(0.08).add(u.uWind.mul(0.24)))
        .toVar();
      const cf = cos(flutter);
      const sf = sin(flutter);

      // Per-instance fixed yaw so every cluster reads uniquely
      const yaw = aInstMeta.w.mul(6.2831853).toVar();
      const cy = cos(yaw);
      const sy = sin(yaw);

      const lp = positionGeometry.mul(sc).toVar();
      // Apply flutter tilt + yaw
      const fp = vec3(
        lp.x,
        lp.y.mul(cf).sub(lp.z.mul(sf)),
        lp.y.mul(sf).add(lp.z.mul(cf))
      ).toVar();
      const rp = vec3(
        fp.x.mul(cy).add(fp.z.mul(sy)),
        fp.y,
        fp.x.mul(sy.negate()).add(fp.z.mul(cy))
      );

      // Canopy wind sway + slight outward release drift as cluster dissolves into petals
      const bp0 = aInstPos.mul(u.uTreeScale).toVar();
      const hMask = smoothstep(1.0, 3.8, bp0.y).toVar();
      const bpX = bp0.x
        .add(
          sin(u.uShotTime.mul(2.8).add(bp0.y.mul(1.4)).add(bp0.z.mul(0.9)))
            .mul(float(0.04).add(u.uWind.mul(0.09)))
            .mul(hMask)
        )
        .toVar();
      const bpZ = bp0.z
        .add(
          cos(u.uShotTime.mul(2.3).add(bp0.y.mul(1.2)).add(bpX.mul(0.9)))
            .mul(float(0.04).add(u.uWind.mul(0.08)))
            .mul(hMask)
        )
        .toVar();
      const basePos = vec3(bpX, bp0.y, bpZ)
        .add(aInstNorm.mul(dissOut.mul(0.42)))
        .add(vec3(0.0, dissOut.mul(0.28), 0.0));

      const wp = modelWorldMatrix.mul(vec4(basePos.add(rp), 1.0));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.01).or(u.uOpacity.lessThanEqual(0.004)), () => {
      Discard();
    });

    const mask = blossomMask(vUv, vSeed).toVar();
    If(mask.lessThan(0.22), () => {
      Discard();
    });

    const r = length(vUv.mul(2.0).sub(1.0)).toVar();
    const petalTip = smoothstep(0.18, 0.82, r).toVar();

    // Rich 3-tone sakura palette: deep rose inner crown -> vibrant sakura pink -> delicate pastel tips
    const topLight = clamp(vOutNorm.y.mul(0.5).add(0.5), 0.0, 1.0);
    const clumpVar = sin(vSeed.mul(43.0)).mul(0.16);
    const shade = clamp(
      vCrownOut.mul(0.50).add(topLight.mul(0.34)).add(petalTip.mul(0.16)).add(clumpVar),
      0.0,
      1.0
    ).toVar();

    const col0 = mix(u.uColorDeep.mul(0.78), u.uColorMid, smoothstep(0.14, 0.66, shade));
    const col1 = mix(col0, u.uColorLight, smoothstep(0.68, 0.99, shade).mul(0.62));

    // Subtle dark-rose stamen heart & inner shadow depth so individual blossom tufts pop!
    const heart = smoothstepDesc(0.34, 0.04, r);
    const col2 = mix(
      col1,
      u.uColorDeep.mul(0.62),
      heart.mul(0.42).mul(float(1.0).sub(u.uPeakBloom.mul(0.48)))
    );

    // Peak bloom: vibrant SATURATED sakura-pink radiance (strictly capped — NEVER white blowout!)
    const peakPink0 = mix(u.uColorDeep, u.uColorMid, float(0.58).add(petalTip.mul(0.24)));
    const peakPink = mix(peakPink0, u.uColorLight, smoothstep(0.65, 1.0, vCrownOut).mul(0.42));
    const col3 = mix(col2, peakPink.mul(1.24), u.uPeakBloom.mul(0.72));
    // Ghost release: soft luminous translucent pink-lavender glow
    const col4 = mix(col3, mix(u.uColorMid, vec3(0.98, 0.78, 0.92), 0.44), u.uGhost.mul(0.52));

    // Restrained emissive lift so blossoms stay richly saturated pink against the night sky!
    const lumLift = float(0.86)
      .add(u.uPeakBloom.mul(0.28))
      .add(u.uGhost.mul(0.12))
      .mul(float(0.88).add(u.uGlobalGlow.mul(0.12)));
    const col = col4.mul(lumLift);

    const alpha = smoothstep(0.22, 0.56, mask)
      .mul(vAlpha)
      .mul(u.uOpacity)
      .mul(mix(float(1.0), float(0.74), u.uGhost));
    return vec4(softCapHDR(col, float(0.96), float(1.75)), alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'SakuraBlossomCanopy';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 3. Floor Golden Root Glow & Rings + Peak Pink Bloom + Petal Carpet Sheen   */
/*    (STRICTLY squares signed ring distances directly: d * d, NO safePow!)   */
/* ========================================================================== */
export function createFloorSakuraMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGoldIntensity: uniform(0),
    uGoldRadius: uniform(0.8),
    uPinkBloom: uniform(0),
    uCarpetIntensity: uniform(0),
    uColorGold: uniform(new Color('#ffbe3d')),
    uColorGoldHot: uniform(new Color('#fff0a8')),
    uColorPinkDeep: uniform(new Color('#c92a7c')),
    uColorPinkMid: uniform(new Color('#ff6cb8')),
    uColorPinkLight: uniform(new Color('#ffd4ea'))
  });

  const vLocalPos = varying(positionGeometry, 'vFloorSakuraLocalPos');

  const frag = Fn(() => {
    const p = vLocalPos.xz.toVar();
    const r = length(p).toVar();
    const ang = atan(p.y, p.x).toVar();

    const total = vec3(0.0).toVar();

    /* ---- A. Golden Root Pool + Concentric Swirling Golden Rings ---- */
    If(u.uGoldIntensity.greaterThan(0.004), () => {
      const rad = max(float(0.32), u.uGoldRadius).toVar();
      // Restrained golden pool right around roots (never blows out trunk base!)
      const pool = exp(r.mul(r).negate().div(rad.mul(rad).mul(0.34)));
      const sparkleNoise = snoise01(vec3(p.mul(3.8), u.uShotTime.mul(1.4)));
      const poolShimmer = pool.mul(float(0.36).add(sparkleNoise.mul(0.48)));

      // Crisp thin concentric golden magic rings using DIRECT squared signed distance (d * d)!
      const d1 = r.sub(rad).toVar();
      const ring1 = exp(d1.mul(d1).negate().div(0.016))
        .mul(float(0.72).add(sin(ang.mul(4.0).sub(u.uShotTime.mul(4.5))).mul(0.28)))
        .toVar();
      const d2 = r.sub(rad.mul(0.76)).toVar();
      const ring2 = exp(d2.mul(d2).negate().div(0.012)).mul(
        float(0.65).add(cos(ang.mul(6.0).add(u.uShotTime.mul(3.8))).mul(0.35))
      );
      const d3 = r.sub(rad.mul(1.16)).toVar();
      const ring3 = exp(d3.mul(d3).negate().div(0.015))
        .mul(0.42)
        .mul(smoothstep(1.1, 1.8, rad));

      const goldMask = poolShimmer
        .mul(0.38)
        .add(ring1.add(ring2.mul(0.68)).add(ring3).mul(0.68));
      const gCol = mix(u.uColorGold, u.uColorGoldHot, clamp(ring1.mul(0.45), 0.0, 0.55));
      total.addAssign(gCol.mul(goldMask).mul(u.uGoldIntensity));
    });

    /* ---- B. Saturated Sakura-Pink Floor Radiance & Ripple ---- */
    If(u.uPinkBloom.greaterThan(0.004), () => {
      const nPink = snoise01(vec3(p.mul(0.65), u.uShotTime.mul(0.6)));
      const corePink = exp(r.mul(r).negate().div(7.2))
        .mul(float(0.72).add(nPink.mul(0.28)))
        .toVar();
      const outerPink = exp(r.mul(r).negate().div(24.0)).mul(0.28);
      const dWave = r.sub(float(1.6).add(smoothstep(0.0, 1.0, u.uPinkBloom).mul(2.8))).toVar();
      const waveRing = exp(dWave.mul(dWave).negate().div(0.38)).mul(0.26);
      const pCol = mix(u.uColorPinkDeep, u.uColorPinkMid, clamp(corePink.mul(0.85), 0.0, 0.92));
      total.addAssign(pCol.mul(corePink.mul(0.42).add(outerPink).add(waveRing)).mul(u.uPinkBloom));
    });

    /* ---- C. Glowing Pink Petal Carpet Sheen ---- */
    If(u.uCarpetIntensity.greaterThan(0.004), () => {
      const carpetMask = smoothstepDesc(6.2, 1.4, r).toVar();
      const cloud = fbm3(vec3(p.mul(0.62), 1.7)).mul(0.5).add(0.5).toVar();
      // Luminous scattered micro-petal dots carpeting the stone floor without washing out gold runes!
      const vCell = voronoi2(p.mul(2.95)).toVar();
      const microPetal = smoothstepDesc(0.24, 0.05, vCell.x).mul(step(0.36, vCell.y)).toVar();
      const vCell2 = voronoi2(p.mul(5.2).add(vec2(7.3, 3.1))).toVar();
      const microPetal2 = smoothstepDesc(0.22, 0.04, vCell2.x).mul(step(0.48, vCell2.y)).toVar();

      const carpetGlow = carpetMask
        .mul(float(0.11).add(cloud.mul(0.14)))
        .add(carpetMask.mul(microPetal.mul(0.62).add(microPetal2.mul(0.48))));
      const cCol0 = mix(
        u.uColorPinkDeep,
        u.uColorPinkMid,
        clamp(cloud.mul(0.6).add(microPetal.mul(0.5)), 0.0, 1.0)
      );
      const cCol = mix(
        cCol0,
        u.uColorPinkLight,
        clamp(microPetal.mul(0.58).add(microPetal2.mul(0.46)), 0.0, 0.82)
      );
      total.addAssign(cCol.mul(carpetGlow).mul(u.uCarpetIntensity));
    });

    // Soft circular outer boundary fade so quad edges are completely invisible
    const edgeFade = smoothstepDesc(7.8, 5.6, r);
    const outCol = total.mul(edgeFade).mul(float(0.85).add(u.uGlobalGlow.mul(0.15))).toVar();

    If(max(outCol.r, max(outCol.g, outCol.b)).lessThan(0.003), () => {
      Discard();
    });
    return vec4(softCapHDR(outCol, float(0.78), float(1.85)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'SakuraFloor';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 4. Swirling Lower Golden Wind Vortex Ribbons                     */
/* ========================================================================== */
export function createGoldVortexMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uRise: uniform(0),
    uOpacity: uniform(0),
    uGlow: uniform(1.08),
    uColorGold: uniform(new Color('#ffbe3d')),
    uColorGoldHot: uniform(new Color('#fff2b8'))
  });

  const aUv = attribute('uv', 'vec2');
  const aStrand = attribute('aStrand', 'vec4'); // (speed, ang0, uFrac, seed)

  const vUv = varyingProperty('vec2', 'vGoldVortexUv');
  const vSeed = varyingProperty('float', 'vGoldVortexSeed');
  const vSpeed = varyingProperty('float', 'vGoldVortexSpeed');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vSeed.assign(aStrand.w);
    vSpeed.assign(aStrand.x);

    // Spin each golden wind helix smoothly around Y axis
    const rot = u.uShotTime.mul(aStrand.x).toVar();
    const c = cos(rot);
    const s = sin(rot);
    const py = positionGeometry.y.mul(mix(float(0.24), float(1.08), u.uRise));
    const rPos = vec3(
      positionGeometry.x.mul(c).sub(positionGeometry.z.mul(s)),
      py,
      positionGeometry.x.mul(s).add(positionGeometry.z.mul(c))
    );

    const wp = modelWorldMatrix.mul(vec4(rPos, 1.0));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    // Crisp luminous golden filament profile (saturated amber-gold, never white blowout!)
    const dw = vUv.y.sub(0.5).toVar();
    const dw2 = dw.mul(dw).toVar();
    const core = exp(dw2.negate().div(0.015)).toVar();
    const halo = exp(dw2.negate().div(0.11)).mul(0.34);

    // Flowing wind filaments racing along strand length
    const endMask = smoothstep(0.0, 0.14, vUv.x).mul(smoothstepDesc(1.0, 0.84, vUv.x));
    const flow1 = float(0.45).add(
      sin(
        vUv.x
          .mul(16.0)
          .sub(u.uShotTime.mul(float(5.5).add(abs(vSpeed))))
          .add(vSeed.mul(12.0))
      ).mul(0.55)
    );
    const flow2 = float(0.55).add(
      cos(vUv.x.mul(28.0).sub(u.uShotTime.mul(9.0)).add(vSeed.mul(21.0))).mul(0.45)
    );
    const streak = core
      .mul(0.88)
      .add(halo)
      .mul(endMask)
      .mul(float(0.35).add(flow1.mul(flow2).mul(0.65)));

    const col = mix(u.uColorGold, u.uColorGoldHot, clamp(core.mul(0.42), 0.0, 0.52))
      .mul(streak)
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.003), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.78), float(1.85)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'SakuraGoldVortex';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 5. Upper Lilac-Lavender Tornado Wind Crown                       */
/* ========================================================================== */
export function createUpperVortexMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uExpand: uniform(0),
    uOpacity: uniform(0),
    uGlow: uniform(0.78),
    uColorLilac: uniform(new Color('#b496e8')),
    uColorPink: uniform(new Color('#f6a6d8'))
  });

  const aUv = attribute('uv', 'vec2');
  const aRing = attribute('aRing', 'vec4'); // (speed, phase, layerFrac, seed)

  const vUv = varyingProperty('vec2', 'vUpperVortexUv');
  const vSeed = varyingProperty('float', 'vUpperVortexSeed');
  const vLayer = varyingProperty('float', 'vUpperVortexLayer');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vSeed.assign(aRing.w);
    vLayer.assign(aRing.z);

    const rot = u.uShotTime.mul(aRing.x).add(aRing.y).toVar();
    const c = cos(rot);
    const s = sin(rot);
    const xzScale = mix(float(0.76), float(1.12), u.uExpand);
    const px = positionGeometry.x.mul(xzScale).toVar();
    const pz = positionGeometry.z.mul(xzScale).toVar();
    const rPos = vec3(px.mul(c).sub(pz.mul(s)), positionGeometry.y, px.mul(s).add(pz.mul(c)));

    const wp = modelWorldMatrix.mul(vec4(rPos, 1.0));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    // Airy wispy circular wind streaks with ultra-soft edges (zero hard geometric ring edges!)
    const dw = vUv.y.sub(0.5).toVar();
    const edgeFeather = smoothstep(0.0, 0.26, vUv.y).mul(smoothstepDesc(1.0, 0.74, vUv.y));
    const band = exp(dw.mul(dw).negate().div(0.042)).mul(edgeFeather).toVar();
    const wisp1 = sin(vUv.x.mul(12.56637).sub(u.uShotTime.mul(5.6)).add(vSeed.mul(9.0)))
      .mul(0.5)
      .add(0.5)
      .toVar();
    const ang = vUv.x.mul(6.28318).toVar();
    const wisp2 = snoise01(
      vec3(
        cos(ang).mul(1.8),
        sin(ang).mul(1.8),
        vUv.y.mul(3.2).sub(u.uShotTime.mul(1.8)).add(vSeed.mul(5.0))
      )
    ).toVar();
    const fineLines = float(0.50).add(sin(vUv.y.mul(18.0).add(wisp2.mul(3.5))).mul(0.50));

    const intensity = band
      .mul(float(0.24).add(wisp2.mul(0.76)))
      .mul(float(0.38).add(wisp1.mul(0.62)))
      .mul(fineLines);
    const col0 = mix(
      u.uColorLilac,
      vec3(0.96, 0.88, 1.0),
      clamp(band.mul(0.55).add(wisp1.mul(0.25)), 0.0, 0.75)
    );
    const col = mix(col0, u.uColorPink, vLayer.mul(0.22))
      .mul(intensity)
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(float(0.85).add(u.uGlobalGlow.mul(0.15)))
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.003), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.88), float(1.65)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'SakuraUpperVortex';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 6. Razor-Sharp Sweeping Pink Slash-Trail Ribbons                 */
/* ========================================================================== */
export function createSlashRibbonMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGlow: uniform(1.15),
    uColorMagenta: uniform(new Color('#ff1e84')),
    uColorPink: uniform(new Color('#ff74be')),
    uColorCore: uniform(new Color('#ffeaf5'))
  });

  const vTiming = varying(attribute('aTiming', 'vec4'), 'vSlashTiming'); // (tStart, tDur, tailLen, intensity)
  const vMeta = varying(attribute('aMeta', 'vec4'), 'vSlashMeta'); // (seed, widthWeight, isOuter, dummyFlag)

  const frag = Fn(() => {
    const tStart = vTiming.x;
    const tDur = max(float(0.05), vTiming.y);
    const tailLen = vTiming.z.toVar();
    const inten = vTiming.w;

    // Leading razor tip races from 0.0 -> 1.0 + tailLen so the entire ribbon clears cleanly!
    const head = u.uShotTime.sub(tStart).div(tDur).toVar();
    If(head.lessThanEqual(0.0).or(head.greaterThanEqual(float(1.05).add(tailLen))), () => {
      Discard();
    });

    const fUv = uv();
    const uCoord = fUv.x.toVar();
    // Distance behind the razor leading edge (0 at head, tailLen at tail tip)
    const distBehind = head.sub(uCoord).toVar();
    If(distBehind.lessThan(-0.025).or(distBehind.greaterThan(tailLen)), () => {
      Discard();
    });

    // Razor sharp front tip + long sweeping luminous trail behind it
    const frontTip = smoothstep(-0.025, 0.045, distBehind);
    const tailFade = smoothstepDesc(max(tailLen, float(0.065)), float(0.06), distBehind);
    const arcEnv = smoothstep(0.0, 0.06, uCoord).mul(smoothstepDesc(1.0, 0.92, uCoord));
    const along = frontTip.mul(safePow(clamp(tailFade, 0.0, 1.0), float(0.72))).mul(arcEnv).toVar();
    If(along.lessThan(0.005), () => {
      Discard();
    });

    // Blade cross-section: razor-thin glowing core spine + rich saturated neon magenta-pink aura!
    const dw = fUv.y.sub(0.5).toVar();
    const dw2 = dw.mul(dw).toVar();
    const coreWidth = mix(
      float(0.006),
      float(0.015),
      smoothstepDesc(max(tailLen, float(1e-4)), float(0.0), distBehind)
    );
    const core = exp(dw2.negate().div(coreWidth));
    const body = exp(dw2.negate().div(0.068)).toVar();
    const outerAura = exp(dw2.negate().div(0.19)).mul(0.34);

    // Fine directional speed streaks rushing along the slash blade!
    const streakNoise = snoise01(
      vec3(uCoord.mul(14.0).sub(u.uShotTime.mul(9.0)), fUv.y.mul(5.0), vMeta.x.mul(11.0))
    );
    const speedStreaks = float(0.70).add(streakNoise.mul(0.36));

    const col = u.uColorMagenta
      .mul(outerAura.add(body.mul(0.68)))
      .add(u.uColorPink.mul(body.mul(0.56)))
      .add(u.uColorCore.mul(core.mul(0.62)))
      .mul(along)
      .mul(speedStreaks)
      .mul(inten)
      .mul(vMeta.y)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.96), float(1.72)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'SakuraSlashRibbon';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 7. Dummy Slash-Impact 3D Spiky Pink Starbursts                   */
/* ========================================================================== */
export function createSlashStarburstMaterial() {
  const u = sharedUniforms({
    uIntensity: uniform(0),
    uColorMagenta: uniform(new Color('#ff2a94')),
    uColorCore: uniform(new Color('#fff0f8'))
  });

  const vSpike = varying(attribute('aSpike', 'vec2'), 'vStarburstSpike'); // (isHeroSlash, seed)

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const fUv = uv();
    const dw = fUv.y.sub(0.5).toVar();
    const dw2 = dw.mul(dw).toVar();
    const spine = exp(dw2.negate().div(0.028)).toVar();
    const glow = exp(dw2.negate().div(0.14)).mul(0.58);
    const along = smoothstep(0.0, 0.18, fUv.x).mul(smoothstepDesc(1.0, 0.12, fUv.x));

    const col = mix(u.uColorMagenta, u.uColorCore, clamp(spine.mul(0.82), 0.0, 0.92))
      .mul(spine.add(glow))
      .mul(along)
      .mul(float(0.75).add(vSpike.x.mul(0.45)))
      .mul(u.uIntensity)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.28), float(1.3)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'SakuraSlashStarburst';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 8. Radial Volumetric Rays (Golden Early -> Saturated Pink Peak)            */
/* ========================================================================== */
export function createVolumetricRaysMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uScale: uniform(1),
    uIntensity: uniform(0),
    uColorCore: uniform(new Color('#ffb0da')),
    uColorOuter: uniform(new Color('#e82c8e'))
  });

  const vMeta = varying(attribute('aRayMeta', 'vec4'), 'vVolRayMeta'); // (phase, lenNorm, planeIdx, seed)

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const fUv = uv();
    // Soft shaft across width & smooth radial fade from heart outward
    const dw = fUv.y.sub(0.5).toVar();
    const across = exp(dw.mul(dw).negate().div(0.055));
    const along = smoothstep(0.0, 0.14, fUv.x).mul(
      safePow(clamp(float(1.0).sub(fUv.x), 0.0, 1.0), float(1.55))
    );
    const shimmer = float(0.68).add(
      sin(u.uShotTime.mul(2.8).add(vMeta.x.mul(2.0)).add(fUv.x.mul(3.0))).mul(0.32)
    );

    const col = mix(u.uColorCore, u.uColorOuter, smoothstep(0.06, 0.72, fUv.x))
      .mul(across)
      .mul(along)
      .mul(shimmer)
      .mul(u.uIntensity)
      .mul(float(0.85).add(u.uGlobalGlow.mul(0.15)))
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.003), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.76), float(1.85)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'SakuraVolumetricRays';
  mat.positionNode = positionGeometry.mul(u.uScale);
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 9. Saturated Pink Heart Aura & Soft Anamorphic Horizon Flare               */
/* ========================================================================== */
export function createSakuraFlareMaterial(isHorizon = false) {
  const u = sharedUniforms({
    uIntensity: uniform(0),
    uIsHorizon: uniform(isHorizon ? 1.0 : 0.0),
    uColorMid: uniform(new Color('#ff48a6')),
    uColorCore: uniform(new Color('#ffd0ea'))
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const p = uv().mul(2.0).sub(1.0).toVar();
    const mask = float(0.0).toVar();
    const core = float(0.0).toVar();

    If(u.uIsHorizon.greaterThan(0.5), () => {
      // Sleek horizontal optical sakura flare
      const px2 = p.x.mul(p.x).toVar();
      const py2 = p.y.mul(p.y).toVar();
      const gx = exp(px2.negate().div(0.42));
      const gy = exp(py2.negate().div(0.055));
      mask.assign(gx.mul(gy));
      core.assign(exp(px2.negate().div(0.10)).mul(exp(py2.negate().div(0.018))));
    }).Else(() => {
      // Compact saturated pink heart glow behind tree trunk
      const r2 = dot(p, p).toVar();
      mask.assign(exp(r2.mul(-4.4)));
      core.assign(exp(r2.mul(-14.0)));
    });

    const col = mix(u.uColorMid, u.uColorCore, clamp(core.mul(0.65), 0.0, 0.68))
      .mul(mask.mul(0.85).add(core.mul(0.42)))
      .mul(u.uIntensity)
      .mul(float(0.85).add(u.uGlobalGlow.mul(0.15)))
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.003), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.84), float(1.85)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = isHorizon ? 'SakuraHorizonFlare' : 'SakuraHeartFlare';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 10. Instanced 3D Sakura Petals on Analytic GPU Vortex Flow Field (~1,800)  */
/* ========================================================================== */
export function createAnalyticPetalsMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uSizeScale: uniform(1),
    uGlobalOpacity: uniform(1),
    uGlow: uniform(1.05),
    uColorDeep: uniform(new Color('#e63c94')),
    uColorMid: uniform(new Color('#ff82c4')),
    uColorLight: uniform(new Color('#ffe4f4'))
  });

  const aUv = attribute('uv', 'vec2');
  const aStartPos = attribute('aStartPos', 'vec3');
  const aVelData = attribute('aVelData', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // (tStart, life, size, seed)
  const aExtra = attribute('aExtra', 'vec4'); // (mode, auxA, auxB, colorMix)

  const vUv = varyingProperty('vec2', 'vPetalUv');
  const vAlpha = varyingProperty('float', 'vPetalAlpha');
  const vColorMix = varyingProperty('float', 'vPetalColorMix');
  const vGlowBoost = varyingProperty('float', 'vPetalGlowBoost');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vColorMix.assign(aExtra.w);
    vAlpha.assign(0.0);
    vGlowBoost.assign(0.0);

    const age = u.uShotTime.sub(aParams.x).toVar();
    const life = max(float(0.05), aParams.y).toVar();
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    const isLive = age
      .greaterThan(0.0)
      .and(age.lessThan(life))
      .and(u.uGlobalOpacity.greaterThan(0.004));

    If(isLive, () => {
      const uT = age.div(life).toVar();
      const mode = aExtra.x;
      const seed = aParams.w;

      const worldCenter = aStartPos.toVar();
      const rx = seed.mul(6.28).toVar();
      const ry = seed.mul(9.42).toVar();
      const rz = seed.mul(4.71).toVar();
      const settleFlat = float(0.0).toVar();
      const fadeIn = smoothstep(0.0, 0.10, uT).toVar();
      const fadeOut = float(1.0).sub(smoothstep(0.80, 1.0, uT)).toVar();
      const glowBoost = float(0.0).toVar();

      If(mode.lessThan(0.5), () => {
        /* Mode 0: Spiralling Tornado Tear-Off around the Tree -> Gentle Floor Settle */
        const ang0 = atan(aStartPos.z, aStartPos.x);
        const r0 = max(float(0.35), length(aStartPos.xz));
        const omega = aExtra.y; // vortex angular speed (rad/s)
        const radialGrow = aExtra.z; // outward expansion metres

        // Vortex slows smoothly after peak (t > 3.65s) so petals float gracefully down!
        const activeSwirl = age.sub(max(float(0.0), u.uShotTime.sub(3.65)).mul(0.62));
        const ang = ang0
          .add(omega.mul(activeSwirl))
          .add(sin(age.mul(2.4).add(seed.mul(12.0))).mul(0.25))
          .toVar();
        const rad = r0
          .add(radialGrow.mul(float(1.0).sub(exp(age.mul(-0.95)))))
          .add(sin(age.mul(3.1).add(seed.mul(19.0))).mul(0.28))
          .toVar();

        // Lift in the tornado updraft, then descend gently onto the arena floor
        const fallTime = max(float(0.0), u.uShotTime.sub(float(3.45).add(seed.mul(0.45)))).toVar();
        const yVortex = aStartPos.y
          .add(aVelData.y.mul(sin(min(age.mul(1.35), float(2.6)))))
          .add(sin(age.mul(3.8).add(seed.mul(15.0))).mul(0.16));
        const yRaw = yVortex
          .sub(fallTime.mul(float(0.85).add(seed.mul(0.55))))
          .sub(fallTime.mul(fallTime).mul(0.22))
          .toVar();
        const floorY = float(0.028).add(seed.mul(0.032)).toVar();
        const onFloor = smoothstepDesc(floorY.add(0.14), floorY, yRaw).toVar();
        settleFlat.assign(onFloor);

        worldCenter.assign(vec3(cos(ang).mul(rad), max(floorY, yRaw), sin(ang).mul(rad)));
        // Aerodynamic flutter rotation while airborne, smoothly flattens on floor!
        const air = float(1.0).sub(onFloor).toVar();
        rx.assign(sin(age.mul(float(5.2).add(seed.mul(4.2))).add(seed.mul(10.0))).mul(1.15).mul(air));
        ry.assign(ang.add(age.mul(float(2.6).add(seed.mul(2.4))).mul(float(1.0).sub(onFloor.mul(0.92)))));
        rz.assign(cos(age.mul(float(4.4).add(seed.mul(3.8))).add(seed.mul(8.0))).mul(0.95).mul(air));
        glowBoost.assign(smoothstep(3.0, 3.6, u.uShotTime).mul(0.35));
      })
        .ElseIf(mode.lessThan(1.5), () => {
          /* Mode 1: Peak Bloom Luminous Petal Dome & Drifting Shower */
          const drag = aExtra.y;
          const dampT = float(1.0).sub(exp(age.negate().mul(drag))).div(max(float(0.1), drag));
          const p0 = aStartPos.add(aVelData.mul(dampT)).toVar();

          // Gentle helical swirl & airy flutter descent
          const swirlAng = age.mul(aExtra.z).toVar();
          const cs = cos(swirlAng);
          const sn = sin(swirlAng);
          const rotXZ = vec2(p0.x.mul(cs).sub(p0.z.mul(sn)), p0.x.mul(sn).add(p0.z.mul(cs))).toVar();
          const flutterX = sin(age.mul(2.8).add(seed.mul(17.0))).mul(0.22);
          const flutterZ = cos(age.mul(2.4).add(seed.mul(23.0))).mul(0.22);

          const yRaw = p0.y
            .sub(age.mul(float(0.42).add(seed.mul(0.34))))
            .sub(age.mul(age).mul(0.09))
            .toVar();
          const floorY = float(0.03).add(seed.mul(0.035)).toVar();
          const onFloor = smoothstepDesc(floorY.add(0.15), floorY, yRaw).toVar();
          settleFlat.assign(onFloor);

          const air = float(1.0).sub(onFloor).toVar();
          worldCenter.assign(
            vec3(rotXZ.x.add(flutterX.mul(air)), max(floorY, yRaw), rotXZ.y.add(flutterZ.mul(air)))
          );
          rx.assign(seed.mul(6.28).add(age.mul(float(3.6).add(seed.mul(3.2)))).mul(air));
          ry.assign(
            seed
              .mul(6.28)
              .add(age.mul(float(2.4).add(seed.mul(2.6))).mul(float(1.0).sub(onFloor.mul(0.94))))
          );
          rz.assign(sin(age.mul(4.5).add(seed.mul(11.0))).mul(0.85).mul(air));
          fadeIn.assign(smoothstep(0.0, 0.08, uT));
          glowBoost.assign(float(0.45).mul(float(1.0).sub(uT.mul(0.4))));
        })
        .ElseIf(mode.lessThan(2.5), () => {
          /* Mode 2: Glowing Pink Petal Carpet settling smoothly across the floor */
          const dropDur = max(float(0.25), aExtra.y);
          const dropU = clamp(age.div(dropDur), 0.0, 1.0).toVar();
          const invDrop = float(1.0).sub(dropU).toVar();
          const easeDrop = float(1.0).sub(invDrop.mul(invDrop)).toVar();

          const floorY = float(0.025).add(seed.mul(0.038));
          const y = mix(aStartPos.y, floorY, easeDrop);
          const flutterAmp = float(1.0).sub(easeDrop).mul(0.36).toVar();
          const fx = sin(age.mul(3.4).add(seed.mul(15.0))).mul(flutterAmp);
          const fz = cos(age.mul(2.9).add(seed.mul(21.0))).mul(flutterAmp);

          worldCenter.assign(
            vec3(
              aStartPos.x.add(aVelData.x.mul(easeDrop)).add(fx),
              y,
              aStartPos.z.add(aVelData.z.mul(easeDrop)).add(fz)
            )
          );
          const sf = smoothstep(0.65, 0.98, easeDrop).toVar();
          settleFlat.assign(sf);
          const air = float(1.0).sub(sf).toVar();
          rx.assign(sin(age.mul(5.0).add(seed.mul(12.0))).mul(0.9).mul(air));
          ry.assign(seed.mul(6.2831853).add(air.mul(age).mul(2.2)));
          rz.assign(cos(age.mul(4.2).add(seed.mul(9.0))).mul(0.7).mul(air));
          fadeIn.assign(smoothstep(0.0, 0.12, uT));
          fadeOut.assign(float(1.0).sub(smoothstep(0.76, 1.0, uT)));
          glowBoost.assign(0.38);
        })
        .Else(() => {
          /* Mode 3: Dummy Slash-Impact Petal Burst! */
          const drag = aExtra.y;
          const dampT = float(1.0).sub(exp(age.negate().mul(drag))).div(max(float(0.1), drag));
          const p = aStartPos.add(aVelData.mul(dampT)).toVar();
          const yRaw = p.y.sub(age.mul(age).mul(0.78)).toVar();
          const floorY = float(0.028).add(seed.mul(0.03)).toVar();
          const onFloor = smoothstepDesc(floorY.add(0.12), floorY, yRaw).toVar();
          settleFlat.assign(onFloor);

          const air = float(1.0).sub(onFloor).toVar();
          worldCenter.assign(
            vec3(
              p.x.add(sin(age.mul(4.8).add(seed.mul(11.0))).mul(0.14).mul(air)),
              max(floorY, yRaw),
              p.z.add(cos(age.mul(4.1).add(seed.mul(17.0))).mul(0.14).mul(air))
            )
          );
          rx.assign(age.mul(float(7.5).add(seed.mul(5.0))).mul(air));
          ry.assign(seed.mul(6.28).add(age.mul(6.2).mul(float(1.0).sub(onFloor.mul(0.95)))));
          rz.assign(age.mul(float(6.2).add(seed.mul(4.0))).mul(air));
          fadeIn.assign(smoothstep(0.0, 0.04, uT));
          fadeOut.assign(float(1.0).sub(smoothstep(0.70, 1.0, uT)));
          glowBoost.assign(float(0.55).mul(float(1.0).sub(uT.mul(0.5))));
        });

      const sc = aParams.z
        .mul(u.uSizeScale)
        .mul(float(0.45).add(fadeIn.mul(0.55)))
        .mul(float(1.0).add(settleFlat.mul(0.16)));
      const localP = applyRotXYZ(positionGeometry.mul(sc), rx, ry, rz);

      vGlowBoost.assign(glowBoost);
      vAlpha.assign(fadeIn.mul(fadeOut).mul(u.uGlobalOpacity));

      const wp = modelWorldMatrix.mul(vec4(worldCenter.add(localP), 1.0));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.01), () => {
      Discard();
    });

    // Rich sakura petal gradient: saturated rose base -> luminous pale pink notched tips!
    const baseCol0 = mix(u.uColorDeep, u.uColorMid, smoothstep(0.0, 0.58, vUv.y));
    const baseCol = mix(
      baseCol0,
      u.uColorLight,
      smoothstep(0.45, 1.0, vUv.y).mul(float(0.58).add(vColorMix.mul(0.32)))
    );

    // Luminous glowing pink petal sheen (so petals read clearly glowing against the night sky & floor!)
    const lum = float(1.05)
      .add(vGlowBoost)
      .mul(u.uGlow)
      .mul(float(0.85).add(u.uGlobalGlow.mul(0.15)));
    const col = baseCol.mul(lum);

    return vec4(softCapHDR(col, float(1.18), float(1.45)), vAlpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'SakuraAnalyticPetals';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 11. Analytic GPU Gold Pollen Sparks & Pink Slash Impact Spark Needles      */
/* ========================================================================== */
export function createSakuraSparkMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uSizeScale: uniform(1),
    uGlow: uniform(1.18),
    uColorGold: uniform(new Color('#ffbe3a')),
    uColorGoldHot: uniform(new Color('#fff6c8')),
    uColorPink: uniform(new Color('#ff48a4')),
    uColorPinkCore: uniform(new Color('#ffe6f4'))
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // (tStart, life, size, seed)
  const aExtra = attribute('aExtra', 'vec4'); // (mode, auxA, stretch, brightness)

  const vUv = varyingProperty('vec2', 'vSparkUv');
  const vAlpha = varyingProperty('float', 'vSparkAlpha');
  const vMode = varyingProperty('float', 'vSparkMode');
  const vSeed = varyingProperty('float', 'vSparkSeed');
  const vBright = varyingProperty('float', 'vSparkBright');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vMode.assign(aExtra.x);
    vSeed.assign(aParams.w);
    vBright.assign(aExtra.w);
    vAlpha.assign(0.0);

    const age = u.uShotTime.sub(aParams.x).toVar();
    const life = max(float(0.05), aParams.y).toVar();
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(age.greaterThan(0.0).and(age.lessThan(life)), () => {
      const uT = age.div(life).toVar();
      const seed = aParams.w;
      const mode = aExtra.x;

      const center = aStart.toVar();
      const vel = aVel.toVar();
      const fadeIn = smoothstep(0.0, 0.14, uT).toVar();
      const fadeOut = float(1.0).sub(smoothstep(0.68, 1.0, uT)).toVar();
      const twinkle = float(0.65).add(
        sin(u.uShotTime.mul(float(7.5).add(seed.mul(8.0))).add(seed.mul(25.0))).mul(0.35)
      );

      If(mode.lessThan(0.5), () => {
        /* Mode 0: Golden Pollen Sparks (Root Bed -> Rising Vortex Spiral -> Canopy Flank Fireflies) */
        const ang0 = atan(aStart.z, aStart.x);
        const r0 = length(aStart.xz);
        const omega = aExtra.y;
        const ang = ang0.add(age.mul(omega)).toVar();
        const rad = r0
          .add(aVel.x.mul(age))
          .add(sin(age.mul(2.8).add(seed.mul(14.0))).mul(0.14))
          .toVar();
        const y = aStart.y
          .add(aVel.y.mul(age))
          .add(sin(age.mul(3.6).add(seed.mul(19.0))).mul(0.12));
        center.assign(vec3(cos(ang).mul(rad), max(float(0.04), y), sin(ang).mul(rad)));
        vel.assign(vec3(sin(ang).negate().mul(rad).mul(omega), aVel.y, cos(ang).mul(rad).mul(omega)));
      })
        .ElseIf(mode.lessThan(1.5), () => {
          /* Mode 1: Velocity-Stretched Pink Slash Impact Spark Needles off Struck Dummies! */
          const drag = aExtra.y;
          const expDrag = exp(age.negate().mul(drag)).toVar();
          const dampT = float(1.0).sub(expDrag).div(max(float(0.1), drag));
          const c1 = aStart
            .add(aVel.mul(dampT))
            .add(vec3(0.0, age.mul(age).mul(-1.1), 0.0))
            .toVar();
          center.assign(vec3(c1.x, max(float(0.04), c1.y), c1.z));
          vel.assign(aVel.mul(expDrag).add(vec3(0.0, age.mul(-2.2), 0.0)));
          fadeIn.assign(smoothstep(0.0, 0.05, uT));
          fadeOut.assign(float(1.0).sub(smoothstep(0.55, 1.0, uT)));
        })
        .Else(() => {
          /* Mode 2: Soft Floating Pink/Gold Spirit Motes in Linger */
          const c2 = aStart
            .add(aVel.mul(age))
            .add(
              vec3(
                sin(age.mul(1.9).add(seed.mul(11.0))).mul(0.22),
                cos(age.mul(1.5).add(seed.mul(17.0))).mul(0.16),
                cos(age.mul(1.8).add(seed.mul(13.0))).mul(0.22)
              )
            )
            .toVar();
          center.assign(vec3(c2.x, max(float(0.06), c2.y), c2.z));
        });

      const wp = modelWorldMatrix.mul(vec4(center, 1.0)).xyz;
      // Columns of cameraWorldMatrix == rows of viewMatrix (orthonormal camera basis)
      const camRight = cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz;
      const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
      const camFwd = cameraWorldMatrix.mul(vec4(0.0, 0.0, 1.0, 0.0)).xyz;

      const sz = aParams.z
        .mul(u.uSizeScale)
        .mul(float(0.55).add(fadeIn.mul(0.45)))
        .mul(float(1.0).sub(uT.mul(0.28)))
        .toVar();
      const stretch = aExtra.z;
      const worldOffset = vec3(0.0).toVar();

      If(stretch.greaterThan(0.2), () => {
        // Velocity-aligned billboard needle for crisp pink impact streaks!
        const vProj = vel.sub(camFwd.mul(dot(vel, camFwd))).toVar();
        const vLen = length(vProj).toVar();
        const axis = select(vLen.greaterThan(1e-4), vProj.div(max(vLen, float(1e-4))), camUp).toVar();
        const perp = safeNorm(cross(camFwd, axis));
        worldOffset.assign(
          perp
            .mul(positionGeometry.x.mul(sz).mul(0.72))
            .add(axis.mul(positionGeometry.y.mul(sz).mul(stretch)))
        );
      }).Else(() => {
        worldOffset.assign(
          camRight.mul(positionGeometry.x.mul(sz)).add(camUp.mul(positionGeometry.y.mul(sz)))
        );
      });

      vAlpha.assign(fadeIn.mul(fadeOut).mul(twinkle));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp.add(worldOffset), 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.01), () => {
      Discard();
    });

    const p = vUv.mul(2.0).sub(1.0).toVar();
    const core = float(0.0).toVar();
    const halo = float(0.0).toVar();
    const col0 = vec3(0.0).toVar();

    If(vMode.greaterThan(0.5).and(vMode.lessThan(1.5)), () => {
      // Crisp glowing pink impact spark needle!
      const d2 = p.x.mul(p.x).mul(2.4).add(p.y.mul(p.y).mul(1.1)).toVar();
      const cVal = exp(d2.mul(-6.5)).toVar();
      core.assign(cVal);
      halo.assign(exp(d2.mul(-2.2)).mul(0.62));
      col0.assign(mix(u.uColorPink, u.uColorPinkCore, clamp(cVal.mul(0.78), 0.0, 0.88)));
    }).Else(() => {
      // Twinkling warm golden pollen dot (or soft pink spirit mote in mode 2)
      const r2 = dot(p, p).toVar();
      const cVal = exp(r2.mul(-8.5)).toVar();
      core.assign(cVal);
      halo.assign(exp(r2.mul(-2.4)).mul(0.58));
      const isPinkMote = step(1.5, vMode).mul(step(0.38, vSeed));
      const gCol = mix(u.uColorGold, u.uColorGoldHot, clamp(cVal.mul(0.75), 0.0, 0.85));
      const pCol = mix(u.uColorPink, u.uColorPinkCore, clamp(cVal.mul(0.70), 0.0, 0.82));
      col0.assign(mix(gCol, pCol, isPinkMote));
    });

    const col = col0
      .mul(core.add(halo))
      .mul(vAlpha)
      .mul(vBright)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.15), float(1.45)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'SakuraSparks';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}
