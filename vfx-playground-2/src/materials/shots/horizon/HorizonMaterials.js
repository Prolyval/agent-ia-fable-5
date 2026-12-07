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
  uniform,
  varying,
  varyingProperty,
  positionGeometry,
  positionWorld,
  positionView,
  normalWorldGeometry,
  normalViewGeometry,
  cameraPosition,
  cameraViewMatrix,
  cameraWorldMatrix,
  cameraProjectionMatrix,
  modelWorldMatrix,
  uv,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  asin,
  atan,
  clamp,
  cos,
  cross,
  dot,
  exp,
  floor,
  fract,
  length,
  max,
  min,
  mix,
  mod,
  normalize,
  select,
  sin,
  smoothstep,
  sqrt,
  step
} from 'three/tsl';
import {
  fbm3,
  ridged,
  snoise
} from '../../../shaders/tsl/noise.js';
import {
  createVfxNodeMaterial,
  safeNorm,
  safeNorm2,
  safePow,
  softCapHDR
} from '../../../shaders/tsl/common.js';
import { retint } from '../../../shaders/tsl/retint.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';

/* ========================================================================== */
/* Shared Vertex Helpers                                                      */
/* ========================================================================== */
const evalSpiralPoint = Fn(([p, ang0, elev0, r0, swirl, center]) => {
  const pc = clamp(p, 0.0, 1.0);
  const rad = mix(r0, float(0.18), safePow(pc, float(1.65)));
  const ang = ang0.add(swirl.mul(safePow(pc, float(1.35))));
  const el = elev0.mul(float(1.0).sub(safePow(pc, float(1.4)).mul(0.85)));
  const cEl = cos(el);
  return center.add(vec3(cos(ang).mul(cEl), sin(el), sin(ang).mul(cEl)).mul(rad));
});

/* ========================================================================== */
/* 1. Perfect Black Event Horizon Sphere + Razor-Thin Inner Photon Ring       */
/* ========================================================================== */
export function createEventHorizonSphereMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uRimIntensity: uniform(1.0),
    uColorCore: uniform(new Color('#fff4d8')),
    uColorMid: uniform(new Color('#ff9d3b'))
  });

  const vLocalPos = varying(positionGeometry, 'vBhLocalPos');

  const frag = Fn(() => {
    const N = safeNorm(normalWorldGeometry);
    const V = safeNorm(cameraPosition.sub(positionWorld));
    const ndv = clamp(dot(N, V), 0.0, 1.0);

    // Pure pitch-black singularity interior (zero haze, zero fill!)
    // Razor-thin incandescent golden-white photon ring strictly hugging the outer limb
    const crisp = smoothstep(0.11, 0.0, ndv);
    const shimmer = float(0.88).add(
      snoise(
        safeNorm(vLocalPos)
          .mul(7.0)
          .add(vec3(u.uShotTime.mul(3.0), 0.0, u.uShotTime.mul(-2.4)))
      ).mul(0.12)
    );
    const rimCol = mix(u.uColorMid, u.uColorCore, crisp);
    const col = rimCol.mul(crisp).mul(0.98).mul(shimmer).mul(u.uRimIntensity).mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(1.05), float(1.4)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: false,
    depthWrite: true,
    depthTest: true,
    side: FrontSide,
    uniforms: u
  });
  mat.name = 'HorizonEventSphere';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2. Gravitationally Lensed Back-Half Halo (Upper + Lower Gargantua Arcs)    */
/*    Vertex-shader aligned to camera & projected disk normal for 360° orbit  */
/* ========================================================================== */
export function createLensedHaloMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uSpin: uniform(0),
    uRadius: uniform(1.0),
    uOpacity: uniform(0),
    uArcAmount: uniform(1.0),
    uGlow: uniform(0.96),
    uDiskNormal: uniform(new Vector3(0, 1, 0)),
    uColorCore: uniform(new Color('#fff4d8')),
    uColorMid: uniform(new Color('#ff9d3b')),
    uColorOuter: uniform(new Color('#b83e0e'))
  });

  const vLocal = varyingProperty('vec2', 'vHaloLocal');
  const vEdgeFactor = varyingProperty('float', 'vHaloEdgeFactor');

  const vert = Fn(() => {
    const centerW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    const toCam = safeNorm(cameraPosition.sub(centerW));

    const diskN = safeNorm(u.uDiskNormal);
    const projUp = diskN.sub(toCam.mul(dot(diskN, toCam)));
    const projLen = length(projUp);
    vEdgeFactor.assign(smoothstep(0.12, 0.58, projLen));

    const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    const upInit = select(
      projLen.greaterThan(0.04),
      projUp.div(max(projLen, float(1e-5))),
      safeNorm(camUp.sub(toCam.mul(dot(camUp, toCam))))
    );
    const rightAxis = safeNorm(cross(upInit, toCam));
    const upAxis = safeNorm(cross(toCam, rightAxis));

    // Quad spans [-2.45, +2.45] in units of R_bh
    const local = positionGeometry.xy.mul(2.45);
    vLocal.assign(local);

    const worldPos = centerW.add(rightAxis.mul(local.x).add(upAxis.mul(local.y)).mul(u.uRadius));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1.0));
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const p = vLocal;
    const r = length(p);
    // Keep the black hole shadow 100% pure pitch black
    If(r.lessThan(0.995).or(r.greaterThan(2.42)), () => {
      Discard();
    });

    const ang = atan(p.y, p.x);
    const sinA = p.y.div(max(r, float(1e-4)));
    const cosA = p.x.div(max(r, float(1e-4)));

    // Smoothly flares into the left & right horizontal accretion wings near p.y ~ 0
    const wingFlare = exp(p.y.mul(p.y).mul(-5.8)).mul(0.58).mul(vEdgeFactor).mul(u.uArcAmount);

    // 1. Razor-bright thin Einstein photon ring hugging r = 1.00 .. 1.10
    const photonCore = exp(safePow(r.sub(1.015).div(0.038), float(2.0)).negate());
    const photonGlow = exp(safePow(r.sub(1.055).div(0.095), float(2.0)).negate()).mul(0.34);
    const photonMask = photonCore.mul(0.95).add(photonGlow).mul(smoothstep(0.995, 1.012, r));

    // 2. Iconic Gargantua UPPER lensed back-half arch sweeping OVER the top of the black sphere
    const upperWeight = smoothstep(-0.18, 0.20, sinA).mul(vEdgeFactor).mul(u.uArcAmount);
    const rUpperOut = float(1.64).add(wingFlare.mul(0.95));
    const uUpper = clamp(r.sub(1.0).div(max(rUpperOut.sub(1.0), float(0.1))), 0.0, 1.0);
    const upperEnv = smoothstep(0.995, 1.028, r)
      .mul(safePow(float(1.0).sub(uUpper), float(1.38)))
      .mul(upperWeight);

    // 3. Tighter secondary LOWER lensed under-arc cradling the bottom of the black sphere
    const lowerWeight = smoothstep(0.14, -0.24, sinA).mul(vEdgeFactor).mul(u.uArcAmount);
    const rLowerOut = float(1.42).add(wingFlare.mul(0.65));
    const uLower = clamp(r.sub(1.0).div(max(rLowerOut.sub(1.0), float(0.1))), 0.0, 1.0);
    const lowerEnv = smoothstep(0.995, 1.028, r)
      .mul(safePow(float(1.0).sub(uLower), float(1.50)))
      .mul(lowerWeight);

    // Attenuate slightly right along horizontal equator so additive sum with 3D disk stays crisp
    const eqBalance = mix(float(0.68), float(1.0), smoothstep(0.08, 0.42, abs(sinA)));

    // Fine concentric swirling golden-orange plasma lanes arching over & under
    const flow = ang.add(u.uSpin.mul(select(sinA.greaterThanEqual(0.0), float(-1.1), float(1.1))));
    const nRad = float(1.7).add(r.mul(0.8));
    const nCoord = vec3(cos(flow).mul(nRad), sin(flow).mul(nRad), r.mul(4.5).sub(u.uShotTime.mul(0.9)));
    const n1 = fbm3(nCoord);
    const n2 = snoise(
      vec3(
        cos(flow.mul(2.0)).mul(2.4),
        sin(flow.mul(2.0)).mul(2.4),
        r.mul(9.5).add(u.uShotTime.mul(1.5))
      )
    );

    const band1 = float(0.5).add(sin(r.mul(28.0).add(n1.mul(3.0)).sub(u.uShotTime.mul(2.0))).mul(0.5));
    const band2 = float(0.5).add(sin(r.mul(48.0).add(n2.mul(2.2)).add(u.uShotTime.mul(2.8))).mul(0.5));
    const lanes = safePow(band1, float(1.45)).mul(0.78).add(safePow(band2, float(2.1)).mul(0.35));
    const plasmaTex = mix(float(0.28), float(1.18), lanes).mul(float(0.82).add(n1.mul(0.30)));

    const archIntensity = upperEnv.mul(1.18).add(lowerEnv.mul(1.02)).mul(plasmaTex).mul(eqBalance);
    const radialHeat = clamp(float(1.0).sub(r.sub(1.0).div(0.68)), 0.0, 1.0);

    // Relativistic Doppler brightening on approaching left side
    const doppler = mix(float(0.80), float(1.26), smoothstep(0.85, -0.85, cosA));

    const archCol0 = mix(
      u.uColorOuter,
      u.uColorMid,
      smoothstep(0.05, 0.48, radialHeat.mul(float(0.78).add(lanes.mul(0.35))))
    );
    const archCol = mix(
      archCol0,
      u.uColorCore,
      smoothstep(0.46, 0.88, radialHeat.mul(float(0.76).add(lanes.mul(0.44))))
    );
    const photonCol = mix(u.uColorMid, u.uColorCore, clamp(photonCore.mul(1.1), 0.0, 1.0));

    const corona = exp(safePow(r.sub(1.10).div(0.34), float(2.0)).negate())
      .mul(0.11)
      .mul(smoothstep(0.995, 1.05, r))
      .mul(u.uArcAmount);

    const col = photonCol
      .mul(photonMask)
      .mul(eqBalance)
      .add(archCol.mul(archIntensity))
      .add(u.uColorOuter.mul(corona))
      .mul(doppler)
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.18), float(1.45)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'HorizonLensedHalo';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 3. Spinning 3D Equatorial Accretion Disk with Relativistic Doppler Beaming */
/* ========================================================================== */
export function createAccretionDiskMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uSpin: uniform(0),
    uOpacity: uniform(0),
    uGlow: uniform(0.96),
    uCenter: uniform(new Vector3(0, 2.58, 0)),
    uDiskNormal: uniform(new Vector3(0, 1, 0)),
    uColorCore: uniform(new Color('#fff4d8')),
    uColorMid: uniform(new Color('#ff9d3b')),
    uColorOuter: uniform(new Color('#b83e0e'))
  });

  const vLocalPos = varying(positionGeometry, 'vDiskLocalPos');
  const vLayer = varying(attribute('aLayer', 'float'), 'vDiskLayer');

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const rNorm = clamp(uv().x, 0.0, 1.0);
    const ang = atan(vLocalPos.z, vLocalPos.x);

    // Strong Keplerian differential shear -> crisp swirling elliptical plasma streams!
    const shear = u.uSpin.mul(float(1.75).div(float(0.34).add(rNorm))).sub(rNorm.mul(6.4));
    const a1 = ang.sub(shear);
    const a2 = ang.sub(shear.mul(1.55)).add(2.1);

    const r1 = float(1.6).add(rNorm.mul(2.6));
    const r2 = float(3.0).add(rNorm.mul(3.8));
    const p1 = vec3(
      cos(a1).mul(r1),
      sin(a1).mul(r1),
      rNorm.mul(4.4).add(vLayer.mul(0.65)).sub(u.uShotTime.mul(0.65))
    );
    const p2 = vec3(
      cos(a2).mul(r2),
      sin(a2).mul(r2),
      rNorm.mul(8.2).sub(vLayer.mul(0.85)).add(u.uShotTime.mul(1.1))
    );
    const f1 = fbm3(p1);
    const f2 = snoise(p2);

    // High-contrast concentric flowing plasma lanes with dark gaps between streams
    const band1 = float(0.5).add(sin(rNorm.mul(26.0).add(f1.mul(4.2)).sub(u.uShotTime.mul(2.2))).mul(0.5));
    const band2 = float(0.5).add(sin(rNorm.mul(46.0).add(f2.mul(3.2)).add(a1.mul(2.0))).mul(0.5));
    const filaments = safePow(band1, float(1.65)).mul(0.78).add(safePow(band2, float(2.2)).mul(0.42));
    const streamMask = smoothstep(
      -0.22,
      0.52,
      f1.mul(0.85).add(f2.mul(0.35)).add(float(1.0).sub(rNorm).mul(0.38))
    );

    // Blazing narrow inner belt, tapering into wispy fiery tendrils at outer rim
    const innerFade = smoothstep(0.0, 0.06, rNorm);
    const outerEdge = float(1.0).sub(smoothstep(0.36, 0.98, rNorm.add(f1.mul(0.18))));
    const innerRibbon = exp(rNorm.mul(-5.6)).mul(0.52);
    const layerWeight = select(abs(vLayer).lessThan(0.5), float(1.0), float(0.28));
    const density = innerFade
      .mul(outerEdge)
      .mul(float(0.10).add(filaments.mul(streamMask).mul(1.08)).add(innerRibbon))
      .mul(layerWeight);

    If(density.mul(u.uOpacity).lessThan(0.005), () => {
      Discard();
    });

    // 3D Relativistic Doppler Beaming (works from all 360° camera orbits!)
    const radW = positionWorld.sub(u.uCenter);
    const tangW = safeNorm(cross(safeNorm(u.uDiskNormal), radW));
    const toCam = safeNorm(cameraPosition.sub(positionWorld));
    const doppler = dot(tangW, toCam);
    const beamBoost = mix(float(0.64), float(1.36), clamp(doppler.mul(0.5).add(0.5), 0.0, 1.0));
    const tempShift = clamp(doppler.mul(0.18), -0.15, 0.20);

    // Rich incandescent gradient: white-gold inner core -> fiery amber -> burnt deep orange outer tendrils
    const heat = clamp(
      float(1.0)
        .sub(rNorm.mul(0.86))
        .mul(float(0.62).add(filaments.mul(0.55)))
        .add(innerRibbon.mul(0.62))
        .add(tempShift),
      0.0,
      1.0
    );
    const col0 = mix(u.uColorOuter, u.uColorMid, smoothstep(0.06, 0.50, heat));
    const col = mix(col0, u.uColorCore, smoothstep(0.50, 0.90, heat))
      .mul(density)
      .mul(beamBoost)
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(1.18), float(1.45)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'HorizonAccretionDisk';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 4. Gravitational Lensing Distortion (LAYER.DISTORTION)                     */
/* ========================================================================== */
export function createBlackHoleDistortionMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uRadius: uniform(1.0),
    uStrength: uniform(0)
  });

  const vLocal = varyingProperty('vec2', 'vBhLensLocal');

  const vert = Fn(() => {
    const centerW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    const toCam = safeNorm(cameraPosition.sub(centerW));
    const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    const rightAxis = safeNorm(cross(camUp, toCam));
    const upAxis = safeNorm(cross(toCam, rightAxis));

    const local = positionGeometry.xy.mul(2.15);
    vLocal.assign(local);
    const wp = centerW.add(rightAxis.mul(local.x).add(upAxis.mul(local.y)).mul(u.uRadius));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  });

  const frag = Fn(() => {
    If(u.uStrength.lessThanEqual(0.002), () => {
      Discard();
    });

    const r = length(vLocal);
    If(r.lessThan(1.10).or(r.greaterThan(2.12)), () => {
      Discard();
    });

    // Clean smooth Einstein-ring deflection outside the photon ring
    const innerMask = smoothstep(1.10, 1.38, r);
    const outerMask = smoothstep(2.10, 1.48, r);
    // Keep distortion gentlest along the horizontal accretion disk plane
    const diskProtect = mix(
      float(0.38),
      float(1.0),
      smoothstep(0.18, 0.65, abs(vLocal.y.div(max(r, float(0.001)))))
    );
    const mask = innerMask.mul(outerMask).mul(diskProtect);
    If(mask.lessThan(0.005), () => {
      Discard();
    });

    const radial = safeNorm2(vLocal);
    const swirl = vec2(radial.y.negate(), radial.x);
    const ripple = float(0.90).add(sin(r.mul(9.0).sub(u.uShotTime.mul(4.5))).mul(0.10));
    const dir = safeNorm2(radial.mul(0.88).add(swirl.mul(0.30)));
    return vec4(dir.mul(0.5).add(0.5), u.uStrength.mul(ripple), mask);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'HorizonBlackHoleDistortion';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

export function createRippleDistortionMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStrength: uniform(0)
  });

  const frag = Fn(() => {
    If(u.uStrength.lessThanEqual(0.002).or(positionWorld.y.lessThan(-0.05)), () => {
      Discard();
    });

    const N = safeNorm(normalViewGeometry);
    const V = safeNorm(positionView.negate());
    const ndv = clamp(dot(N, V), 0.0, 1.0);

    const rimBand = smoothstep(0.02, 0.22, ndv).mul(smoothstep(0.65, 0.20, ndv));
    const wave = float(0.82).add(sin(ndv.mul(16.0).sub(u.uShotTime.mul(8.0))).mul(0.18));
    const mask = rimBand.mul(smoothstep(-0.05, 0.35, positionWorld.y));
    If(mask.lessThan(0.005), () => {
      Discard();
    });

    const dir = safeNorm2(N.xy);
    return vec4(dir.mul(0.5).add(0.5), u.uStrength.mul(wave), mask);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'HorizonRippleDistortion';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 5. Infalling Curved Violet & Gold Energy Streaks                 */
/* ========================================================================== */
export function createInfallStreakMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uCenter: uniform(new Vector3(0, 2.58, 0)),
    uGlow: uniform(1.15),
    uColorViolet: uniform(new Color('#7e32ff')),
    uColorGold: uniform(new Color('#ff982a')),
    uRetintViolet: uniform(new Vector3(0, 1, 1)),
    uRetintGold: uniform(new Vector3(0, 1, 1)),
    uCompViolet: uniform(1.0),
    uCompGold: uniform(1.0)
  });

  const aUv = attribute('uv', 'vec2');
  const aOrbA = attribute('aOrbA', 'vec4'); // (startAngle, elevAngle, startR, swirlTurns)
  const aOrbB = attribute('aOrbB', 'vec4'); // (tStart, duration, width, colorMix)

  const vUv = varyingProperty('vec2', 'vStreakUv');
  const vColorMix = varyingProperty('float', 'vStreakColorMix');
  const vAlpha = varyingProperty('float', 'vStreakAlpha');

  const vert = Fn(() => {
    const s = positionGeometry.x;
    const side = positionGeometry.y;
    const strip = positionGeometry.z;

    const tStart = aOrbB.x;
    const dur = max(aOrbB.y, float(0.05));
    const headProg = u.uShotTime.sub(tStart).div(dur);

    vUv.assign(aUv);
    vColorMix.assign(aOrbB.w);
    vAlpha.assign(float(0.0));

    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(headProg.greaterThan(0.0).and(headProg.lessThan(1.36)), () => {
      const tailLen = mix(float(0.12), float(0.52), smoothstep(0.05, 0.85, headProg));
      const pHead = clamp(headProg, 0.0, 1.0);
      const pTail = clamp(headProg.sub(tailLen), 0.0, 1.0);
      const p = mix(pHead, pTail, s);

      If(pHead.sub(pTail).greaterThanEqual(0.005), () => {
        const pos = evalSpiralPoint(p, aOrbA.x, aOrbA.y, aOrbA.z, aOrbA.w, u.uCenter);
        const posNext = evalSpiralPoint(
          clamp(p.add(0.018), 0.0, 1.0),
          aOrbA.x,
          aOrbA.y,
          aOrbA.z,
          aOrbA.w,
          u.uCenter
        );
        const tang = safeNorm(posNext.sub(pos));

        const toCam = safeNorm(cameraPosition.sub(pos));
        const sideA = safeNorm(cross(tang, toCam));
        const sideB = safeNorm(cross(tang, sideA));
        const widthDir = select(strip.lessThan(0.5), sideA, sideB);

        const profile = sin(clamp(s, 0.0, 1.0).mul(3.14159));
        const headBulb = smoothstep(0.0, 0.14, s).mul(
          mix(float(1.18), float(0.14), safePow(s, float(0.65)))
        );
        const halfW = aOrbB.z.mul(max(profile.mul(0.42), headBulb));

        const worldPos = pos.add(widthDir.mul(side.mul(halfW)));
        const fadeIn = smoothstep(0.0, 0.14, headProg);
        const fadeOut = float(1.0).sub(smoothstep(0.94, 1.34, headProg));
        vAlpha.assign(fadeIn.mul(fadeOut));

        outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1.0)));
      });
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.004), () => {
      Discard();
    });

    const s = vUv.x;
    const across = abs(vUv.y.mul(2.0).sub(1.0));
    const core = exp(across.mul(across).mul(-11.0));
    const halo = smoothstep(1.0, 0.0, across).mul(0.65);

    const along = smoothstep(0.0, 0.06, s).mul(safePow(float(1.0).sub(s), float(1.2)));
    const headHot = exp(s.mul(-8.5));

    // Richly saturated electric violet and golden-orange bodies with crisp thin white-hot core!
    const baseCol = mix(u.uColorViolet, u.uColorGold, vColorMix);
    const hotCore = mix(
      retint(vec3(0.92, 0.80, 1.0), u.uRetintViolet),
      retint(vec3(1.0, 0.94, 0.78), u.uRetintGold),
      vColorMix
    );
    const col = baseCol
      .mul(halo)
      .mul(1.15)
      .add(mix(baseCol, hotCore, clamp(core.mul(0.82).add(headHot.mul(0.4)), 0.0, 1.0)).mul(core).mul(1.25))
      .mul(along)
      .mul(vAlpha)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .mul(mix(u.uCompViolet, u.uCompGold, vColorMix));

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.35), float(1.15)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'HorizonInfallStreaks';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 6. Floor Infall Gravity Vortex                                   */
/* ========================================================================== */
export function createFloorVortexMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(0),
    uColorGold: uniform(new Color('#ff9d3b')),
    uColorViolet: uniform(new Color('#8f48ff'))
  });

  const vLocalXZ = varying(positionGeometry.xz, 'vVortexLocalXZ');

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const r = length(vLocalXZ);
    If(r.greaterThan(6.0), () => {
      Discard();
    });

    const ang = atan(vLocalXZ.y, vLocalXZ.x);
    const spiralAng = ang.add(r.mul(0.72)).sub(u.uShotTime.mul(2.2));
    const inScroll = r.mul(1.65).add(u.uShotTime.mul(3.4));

    const s1 = ridged(
      vec3(cos(spiralAng).mul(4.2), sin(spiralAng).mul(4.2), inScroll.mul(0.55)),
      4
    );
    const s2 = snoise(
      vec3(cos(spiralAng.mul(2.0)).mul(5.8), sin(spiralAng.mul(2.0)).mul(5.8), inScroll.mul(0.85))
    )
      .mul(0.5)
      .add(0.5);
    const streaks = smoothstep(0.68, 0.96, s1).mul(float(0.40).add(s2.mul(0.60)));

    const ringEnv = smoothstep(0.45, 1.75, r).mul(smoothstep(5.8, 2.1, r));
    const warmPool = exp(r.mul(r).mul(-0.16)).mul(0.14);

    const streakCol = mix(u.uColorViolet.mul(0.65), u.uColorGold, smoothstep(5.2, 1.5, r));
    const col = streakCol
      .mul(streaks)
      .mul(ringEnv)
      .mul(0.52)
      .add(u.uColorGold.mul(warmPool))
      .mul(u.uIntensity)
      .mul(u.uGlobalGlow);

    If(max(col.r, max(col.g, col.b)).lessThan(0.003), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.78), float(1.5)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'HorizonFloorVortex';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 7. White-Hole Core Orb / Pinpoint Spark + Horizontal Anamorphic Flare      */
/* ========================================================================== */
export function createCoreOrbMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uScale: uniform(1.0),
    uIntensity: uniform(0),
    uRayStrength: uniform(0.7),
    uColorCore: uniform(new Color('#ffffff')),
    uColorMid: uniform(new Color('#9e5cff')),
    uColorDeep: uniform(new Color('#4212b8'))
  });

  const vLocal = varyingProperty('vec2', 'vOrbLocal');

  const vert = Fn(() => {
    const centerW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    const toCam = safeNorm(cameraPosition.sub(centerW));
    const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    const rightAxis = safeNorm(cross(camUp, toCam));
    const upAxis = safeNorm(cross(toCam, rightAxis));

    vLocal.assign(positionGeometry.xy);
    const wp = centerW.add(
      rightAxis.mul(positionGeometry.x).add(upAxis.mul(positionGeometry.y)).mul(u.uScale)
    );
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const r = length(vLocal);
    If(r.greaterThan(1.0), () => {
      Discard();
    });

    const ang = atan(vLocal.y, vLocal.x);
    const core = exp(r.mul(r).mul(-24.0));
    const innerHalo = exp(r.mul(r).mul(-6.5));
    const outerHalo = smoothstep(1.0, 0.0, r).mul(exp(r.mul(-3.2)));

    const rayNoise = snoise(vec3(cos(ang).mul(7.0), sin(ang).mul(7.0), u.uShotTime.mul(2.5)))
      .mul(0.5)
      .add(0.5);
    const starRays = safePow(rayNoise, float(3.5))
      .mul(smoothstep(1.0, 0.14, r))
      .mul(smoothstep(0.04, 0.24, r))
      .mul(u.uRayStrength);

    const col = u.uColorDeep
      .mul(outerHalo)
      .mul(0.55)
      .add(u.uColorMid.mul(innerHalo.mul(0.82).add(starRays.mul(0.90))))
      .add(u.uColorCore.mul(core).mul(1.85))
      .mul(u.uIntensity)
      .mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(1.65), float(1.1)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'HorizonCoreOrb';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

export function createAnamorphicFlareMaterial() {
  const u = sharedUniforms({
    uWidth: uniform(9.5),
    uHeight: uniform(0.36),
    uIntensity: uniform(0),
    uColorCore: uniform(new Color('#f6ecff')),
    uColorMid: uniform(new Color('#7e3eff'))
  });

  const vLocal = varyingProperty('vec2', 'vFlareLocal');

  const vert = Fn(() => {
    const centerW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    const toCam = safeNorm(cameraPosition.sub(centerW));
    const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    const rightAxis = safeNorm(cross(camUp, toCam));
    const upAxis = safeNorm(cross(toCam, rightAxis));

    vLocal.assign(positionGeometry.xy);
    const wp = centerW
      .add(rightAxis.mul(positionGeometry.x.mul(u.uWidth)))
      .add(upAxis.mul(positionGeometry.y.mul(u.uHeight)));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const x = abs(vLocal.x);
    const y = abs(vLocal.y);
    const horiz = exp(x.mul(x).mul(-3.4)).mul(smoothstep(1.0, 0.12, x));
    const vertCore = exp(y.mul(y).mul(-55.0));
    const vertGlow = exp(y.mul(y).mul(-8.0)).mul(0.28);

    const col = mix(u.uColorMid, u.uColorCore, vertCore.mul(exp(x.mul(-2.8))))
      .mul(horiz)
      .mul(vertCore.mul(0.72).add(vertGlow))
      .mul(u.uIntensity)
      .mul(u.uGlobalGlow);

    If(max(col.r, max(col.g, col.b)).lessThan(0.003), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.95), float(1.4)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'HorizonAnamorphicFlare';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 8. Instanced 3D Radial Needle Starburst Spikes                   */
/* ========================================================================== */
export function createLightSpikeMaterial() {
  const u = sharedUniforms({
    uOpacity: uniform(0),
    uColorCore: uniform(new Color('#ffffff')),
    uColorMid: uniform(new Color('#9e5cff'))
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const along = uv().y;
    const coreGrad = smoothstep(0.0, 0.14, along).mul(safePow(float(1.0).sub(along), float(0.72)));
    const N = safeNorm(normalWorldGeometry);
    const V = safeNorm(cameraPosition.sub(positionWorld));
    const centerHot = float(0.45).add(abs(dot(N, V)).mul(0.55));

    const col = mix(
      u.uColorMid,
      u.uColorCore,
      clamp(centerHot.mul(0.76).add(float(1.0).sub(along).mul(0.30)), 0.0, 1.0)
    )
      .mul(coreGrad)
      .mul(float(0.65).add(centerHot.mul(0.75)))
      .mul(u.uOpacity)
      .mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(1.38), float(1.15)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'HorizonLightSpikes';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 9. Massive Expanding Violet Plasma Shock Dome                    */
/* ========================================================================== */
export function createShockDomeMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uProgress: uniform(0),
    uOpacity: uniform(0),
    uGlow: uniform(0.85),
    uEarlyWhite: uniform(1.0),
    uColorCore: uniform(new Color('#f2e6ff')),
    uColorMid: uniform(new Color('#8f48ff')),
    uColorDeep: uniform(new Color('#3b0fa8'))
  });

  const vLocalDir = varying(normalize(positionGeometry), 'vDomeLocalDir');

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004).or(positionWorld.y.lessThan(-0.02)), () => {
      Discard();
    });

    const N = safeNorm(normalWorldGeometry);
    const V = safeNorm(cameraPosition.sub(positionWorld));
    const ndv = clamp(abs(dot(N, V)), 0.0, 1.0);

    // Crisp outer rim + deep purple shell volume (NEVER washes out the center!)
    const fresSharp = safePow(float(1.0).sub(ndv), float(4.2));
    const fresBroad = safePow(float(1.0).sub(ndv), float(1.85));

    // High-contrast billowing electric-violet plasma caustics with dark gaps between veins!
    const d = safeNorm(vLocalDir);
    const flow = u.uShotTime.mul(1.15);
    const warp = vec3(
      fbm3(d.mul(3.0).add(vec3(flow.mul(0.35), flow.mul(-0.55), 1.3))),
      fbm3(d.mul(3.0).add(vec3(flow.mul(-0.45), flow.mul(0.40), 5.7))),
      fbm3(d.mul(3.0).add(vec3(2.9, flow.mul(-0.45), flow.mul(-0.35))))
    ).mul(0.62);

    const r1 = clamp(ridged(d.mul(4.2).add(warp).add(vec3(0.0, flow.mul(-0.6), 0.0)), 4), 0.0, 1.0);
    const r2 = clamp(
      ridged(d.mul(7.6).sub(warp.mul(0.55)).add(vec3(flow.mul(0.45), flow.mul(-0.85), 2.4)), 4),
      0.0,
      1.0
    );
    const veins = safePow(r1, float(3.4)).mul(0.92).add(safePow(r2, float(4.2)).mul(0.48));

    // Early starburst radial streaks across the young sphere
    const az = atan(d.z, d.x);
    const el = asin(clamp(d.y, -1.0, 1.0));
    const radNoise = snoise(
      vec3(cos(az).mul(11.0), sin(az).mul(11.0), el.mul(2.5).sub(flow.mul(1.8)))
    )
      .mul(0.5)
      .add(0.5);
    const earlyRadial = safePow(radNoise, float(2.6)).mul(u.uEarlyWhite).mul(0.62);

    // Glowing seam right where the dome slices into the floor
    const floorSeam = exp(max(positionWorld.y, float(0.0)).mul(-3.4)).mul(
      smoothstep(-0.02, 0.06, positionWorld.y)
    );

    // Center opens up cleanly as dome expands so dummies, sparks, rings & debris pop starkly!
    const rimFocus = mix(float(0.45), float(0.06), smoothstep(0.10, 0.58, u.uProgress));
    const bodyViolet = fresBroad.mul(0.46).add(rimFocus).mul(float(1.0).sub(u.uProgress.mul(0.35)));
    const veinWeight = float(0.35).add(fresBroad.mul(0.95)).mul(mix(float(1.0), float(0.72), u.uProgress));

    const col = u.uColorDeep.mul(bodyViolet).mul(0.72).toVar();
    col.addAssign(
      u.uColorMid.mul(fresBroad.mul(0.42).add(veins.mul(veinWeight).mul(0.78)).add(earlyRadial.mul(0.65)))
    );
    const hotCrest = clamp(
      fresSharp
        .mul(0.95)
        .add(smoothstep(0.45, 0.95, veins).mul(veinWeight).mul(0.68))
        .add(floorSeam.mul(0.55))
        .add(earlyRadial.mul(0.45)),
      0.0,
      1.0
    );
    col.addAssign(u.uColorCore.mul(hotCrest).mul(0.72));

    const floorClip = smoothstep(-0.02, 0.05, positionWorld.y);
    col.mulAssign(floorClip.mul(u.uOpacity).mul(u.uGlow).mul(u.uGlobalGlow));

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.08), float(1.65)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'HorizonShockDome';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 10. Jagged Radial-Filament Violet Plasma Floor Shockwave Sheet  */
/* ========================================================================== */
export function createFloorShockwaveMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOuterR: uniform(2.0),
    uInnerR: uniform(0.0),
    uOpacity: uniform(0),
    uGlow: uniform(0.82),
    uColorCore: uniform(new Color('#f2e6ff')),
    uColorMid: uniform(new Color('#8f48ff')),
    uColorDeep: uniform(new Color('#3b0fa8'))
  });

  const vLocalXZ = varying(positionGeometry.xz, 'vFloorWaveLocalXZ');

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const r = length(vLocalXZ);
    If(r.greaterThan(u.uOuterR.add(2.8)), () => {
      Discard();
    });

    const dir = safeNorm2(vLocalXZ);
    const scroll = u.uShotTime.mul(2.2);

    // Sharp jagged outward-shooting radial lightning-plasma streaks across the floor!
    const ray1 = clamp(ridged(vec3(dir.mul(6.5), r.mul(0.34).sub(scroll.mul(0.55))), 4), 0.0, 1.0);
    const ray2 = clamp(
      ridged(vec3(dir.mul(13.5).add(vec2(3.1, -2.4)), r.mul(0.58).sub(scroll.mul(0.85))), 4),
      0.0,
      1.0
    );
    const turb = fbm3(vec3(vLocalXZ.mul(0.48), scroll.mul(0.35)));

    const tongues = ray1.mul(0.72).add(ray2.mul(0.38)).sub(0.38);
    const rOuterMod = u.uOuterR.add(tongues.mul(float(1.05).add(u.uOuterR.mul(0.14))));
    const rInnerMod = max(float(0.0), u.uInnerR.add(turb.mul(0.75)).sub(ray1.mul(0.45)));

    const outerMask = smoothstep(rOuterMod.add(0.45), rOuterMod.sub(0.65), r);
    const innerMask = select(
      u.uInnerR.greaterThan(0.05),
      smoothstep(rInnerMod.sub(0.45), rInnerMod.add(1.05), r),
      float(1.0)
    );
    const band = outerMask.mul(innerMask).mul(smoothstep(14.2, 9.6, r));
    If(band.lessThan(0.005), () => {
      Discard();
    });

    // High-contrast dark stone pockets between electric-violet plasma forks!
    const veins = safePow(ray1, float(3.4)).mul(0.92).add(safePow(ray2, float(4.2)).mul(0.56));
    const frontCrest = exp(
      safePow(
        r.sub(u.uOuterR.sub(0.15)).div(max(float(0.52), u.uOuterR.mul(0.11))),
        float(2.0)
      ).negate()
    );

    const col = u.uColorDeep.mul(band).mul(float(0.12).add(veins.mul(0.42))).toVar();
    col.addAssign(
      u.uColorMid.mul(band).mul(veins.mul(0.88).add(frontCrest.mul(float(0.22).add(veins.mul(0.48)))))
    );
    col.addAssign(
      u.uColorCore.mul(band).mul(safePow(veins, float(1.9))).mul(float(0.62).add(frontCrest.mul(0.58)))
    );
    col.mulAssign(u.uOpacity.mul(u.uGlow).mul(u.uGlobalGlow));

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.06), float(1.70)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'HorizonFloorShockwave';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 11. Floating Mid-Air Multi-Strand Glowing Violet Energy Rings   */
/* ========================================================================== */
export function createFloatingEnergyRingsMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uGlow: uniform(0.95),
    uColorCore: uniform(new Color('#f6eeff')),
    uColorMid: uniform(new Color('#9652ff')),
    uColorDeep: uniform(new Color('#4212b8'))
  });

  const vStrand = varying(attribute('aStrand', 'float'), 'vRingStrand');

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const fUv = uv();
    const ang = fUv.x.mul(6.2831853);
    const across = abs(fUv.y.mul(2.0).sub(1.0));

    const core = exp(across.mul(across).mul(-16.0));
    const aura = smoothstep(1.0, 0.0, across).mul(0.48);

    const spinDir = select(mod(floor(vStrand.add(0.5)), 2.0).lessThan(0.5), float(1.0), float(-1.0));
    const a = ang.add(u.uShotTime.mul(float(1.85).mul(spinDir))).add(vStrand.mul(2.1));
    const w1 = snoise(vec3(cos(a).mul(3.0), sin(a).mul(3.0), vStrand.mul(3.7).add(u.uShotTime.mul(0.7))))
      .mul(0.5)
      .add(0.5);
    const w2 = snoise(
      vec3(cos(a.mul(2.0)).mul(5.0), sin(a.mul(2.0)).mul(5.0), u.uShotTime.mul(1.4).sub(vStrand.mul(1.9)))
    )
      .mul(0.5)
      .add(0.5);
    const streakMod = float(0.50).add(w1.mul(0.65).add(w2.mul(0.35)).mul(0.62));

    const strandWeight = select(
      vStrand.lessThan(0.2),
      float(1.0),
      select(vStrand.lessThan(0.5), float(0.55), float(0.65))
    );

    const col0 = mix(u.uColorDeep, u.uColorMid, clamp(aura.add(core.mul(0.6)), 0.0, 1.0));
    const col = mix(col0, u.uColorCore, clamp(core.mul(float(0.62).add(w2.mul(0.42))), 0.0, 1.0))
      .mul(core.mul(1.15).add(aura.mul(0.48)))
      .mul(streakMod)
      .mul(strandWeight)
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.25), float(1.25)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'HorizonFloatingEnergyRings';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 12. Dark Fractured Stone Floor-Tile Debris Chunks                          */
/* ========================================================================== */
export function createDebrisChunkMaterial() {
  const u = sharedUniforms({
    uSpellPos: uniform(new Vector3(0, 1.55, 0)),
    uSpellColor: uniform(new Color('#8f48ff')),
    uSpellIntensity: uniform(0.9)
  });

  const frag = Fn(() => {
    const N = safeNorm(normalWorldGeometry);
    const V = safeNorm(cameraPosition.sub(positionWorld));
    const L = safeNorm(u.uLightDir);

    // Deep matte obsidian-charcoal stone slabs so chunks silhouette boldly
    const baseAlb = vec3(0.022, 0.026, 0.036);
    const ndl = clamp(dot(N, L).mul(0.5).add(0.5), 0.0, 1.0);
    const col = baseAlb.mul(float(0.35).add(ndl.mul(0.65))).toVar();

    const toSpell = u.uSpellPos.sub(positionWorld);
    const dist = max(length(toSpell), float(0.45));
    const sDir = toSpell.div(dist);
    const sDiff = clamp(dot(N, sDir), 0.0, 1.0);
    const atten = float(1.0).div(float(1.0).add(dist.mul(dist).mul(0.22)));
    const fres = safePow(float(1.0).sub(clamp(dot(N, V), 0.0, 1.0)), float(3.4));

    col.addAssign(u.uSpellColor.mul(sDiff.mul(0.22).add(fres.mul(0.35))).mul(atten).mul(u.uSpellIntensity));
    col.addAssign(vec3(0.18, 0.26, 0.42).mul(fres).mul(0.16));

    return vec4(softCapHDR(col, float(0.75), float(1.4)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: false,
    depthWrite: true,
    depthTest: true,
    side: FrontSide,
    uniforms: u
  });
  mat.name = 'HorizonDebrisChunks';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 13. Analytic GPU Velocity-Stretched Sparks & Infall/Burst/Dummy Streaks    */
/* ========================================================================== */
export function createRadialSparkMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uBhCenter: uniform(new Vector3(0, 2.58, 0)),
    uGlow: uniform(1.18),
    uColorWarm: uniform(new Color('#ffba66')),
    uColorCool: uniform(new Color('#58b8ff')),
    uColorViolet: uniform(new Color('#8f48ff')),
    uRetintViolet: uniform(new Vector3(0, 1, 1)),
    uCompWarm: uniform(1.0),
    uCompCool: uniform(1.0),
    uCompViolet: uniform(1.0)
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // (t0, life, size, seed)
  const aExtra = attribute('aExtra', 'vec4'); // (mode, gravOrSwirl, stretch, colorMix)

  const vUv = varyingProperty('vec2', 'vSparkUv');
  const vAlpha = varyingProperty('float', 'vSparkAlpha');
  const vColorMix = varyingProperty('float', 'vSparkColorMix');
  const vMode = varyingProperty('float', 'vSparkMode');

  const vert = Fn(() => {
    const t0 = aParams.x;
    const life = max(aParams.y, float(0.05));
    const size = aParams.z;
    const seed = aParams.w;
    const mode = aExtra.x;
    const aux = aExtra.y;
    const stretch = aExtra.z;

    const age = u.uShotTime.sub(t0);
    const uLife = age.div(life);

    vUv.assign(aUv);
    vColorMix.assign(aExtra.w);
    vMode.assign(mode);
    vAlpha.assign(float(0.0));

    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(uLife.greaterThan(0.0).and(uLife.lessThan(1.0)), () => {
      const pos = vec3(0.0).toVar();
      const vel = vec3(0.0).toVar();
      const alpha = float(1.0).toVar();

      If(mode.lessThan(0.5), () => {
        const p = safePow(uLife, float(1.45));
        const rel = aStart.sub(u.uBhCenter);
        const swirl = aux.mul(safePow(uLife, float(1.25)));
        const cs = cos(swirl);
        const sn = sin(swirl);
        const rotRel = vec3(rel.x.mul(cs).sub(rel.z.mul(sn)), rel.y, rel.x.mul(sn).add(rel.z.mul(cs)));
        const shrink = mix(float(1.0), float(0.08), p);
        pos.assign(u.uBhCenter.add(rotRel.mul(shrink)));
        const dRot = vec3(
          rel.x.mul(sn).negate().sub(rel.z.mul(cs)),
          0.0,
          rel.x.mul(cs).sub(rel.z.mul(sn))
        ).mul(aux);
        vel.assign(dRot.mul(shrink).sub(rotRel.mul(2.2)));
        alpha.assign(smoothstep(0.0, 0.15, uLife).mul(smoothstep(1.0, 0.80, uLife)));
      })
        .ElseIf(mode.lessThan(1.5), () => {
          const drag = float(0.72);
          const expD = exp(drag.negate().mul(age));
          const disp = float(1.0).sub(expD).div(drag);
          pos.assign(aStart.add(aVel.mul(disp)));
          pos.y.addAssign(aux.mul(0.5).mul(age).mul(age));
          If(pos.y.lessThan(0.06), () => {
            pos.y.assign(float(0.06).add(abs(pos.y.sub(0.06)).mul(0.25)));
          });
          vel.assign(aVel.mul(expD).add(vec3(0.0, aux.mul(age), 0.0)));
          alpha.assign(smoothstep(0.0, 0.05, uLife).mul(float(1.0).sub(safePow(uLife, float(1.85)))));
        })
        .Else(() => {
          pos.assign(aStart.add(aVel.mul(age)).add(vec3(0.0, aux.mul(0.5).mul(age).mul(age), 0.0)));
          pos.y.assign(max(pos.y, float(0.05)));
          vel.assign(aVel.add(vec3(0.0, aux.mul(age), 0.0)));
          alpha.assign(smoothstep(0.0, 0.04, uLife).mul(float(1.0).sub(safePow(uLife, float(1.35)))));
        });

      const wpCenter = modelWorldMatrix.mul(vec4(pos, 1.0));
      const toCam = safeNorm(cameraPosition.sub(wpCenter.xyz));
      const worldVel = modelWorldMatrix.mul(vec4(vel, 0.0)).xyz;
      const projVel = worldVel.sub(toCam.mul(dot(worldVel, toCam)));
      const projSpd = length(projVel);

      const camRight = cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz;
      const axisLong = select(
        projSpd.greaterThan(0.05),
        projVel.div(max(projSpd, float(1e-5))),
        safeNorm(camRight.sub(toCam.mul(dot(camRight, toCam))))
      );
      const axisShort = safeNorm(cross(toCam, axisLong));

      const streakLen = size.mul(float(1.2).add(clamp(projSpd.mul(stretch), 0.0, 15.0)));
      const streakThick = size.mul(
        mix(float(0.45), float(0.82), clamp(sin(uLife.mul(3.14159)), 0.0, 1.0))
      );

      const offset = axisLong
        .mul(positionGeometry.x.mul(streakLen))
        .add(axisShort.mul(positionGeometry.y.mul(streakThick)));
      vAlpha.assign(alpha.mul(float(0.80).add(sin(u.uShotTime.mul(11.0).add(seed.mul(37.0))).mul(0.20))));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wpCenter.xyz.add(offset), 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.004), () => {
      Discard();
    });

    const c = vUv.sub(0.5).mul(2.0);
    const d2 = dot(c, c);
    If(d2.greaterThan(1.0), () => {
      Discard();
    });

    const core = exp(d2.mul(-8.5));
    const halo = smoothstep(1.0, 0.0, sqrt(max(d2, float(0.0)))).mul(0.52);

    const tint = vec3(1.0).toVar();
    const comp = float(1.0).toVar();

    If(vMode.lessThan(0.5), () => {
      const m = step(0.48, vColorMix);
      tint.assign(mix(u.uColorViolet, u.uColorWarm, m));
      comp.assign(mix(u.uCompViolet, u.uCompWarm, m));
    })
      .ElseIf(vMode.lessThan(1.5), () => {
        If(vColorMix.lessThan(0.78), () => {
          tint.assign(u.uColorWarm);
          comp.assign(u.uCompWarm);
        }).Else(() => {
          const tMix = fract(vColorMix.mul(7.3)).mul(0.45);
          tint.assign(mix(u.uColorCool, u.uColorViolet, tMix));
          comp.assign(mix(u.uCompCool, u.uCompViolet, tMix));
        });
      })
      .Else(() => {
        tint.assign(mix(u.uColorViolet, retint(vec3(0.95, 0.90, 1.0), u.uRetintViolet), vColorMix.mul(0.55)));
        comp.assign(u.uCompViolet);
      });

    const col = mix(tint, vec3(1.0, 0.98, 0.95), clamp(core.mul(0.72), 0.0, 1.0))
      .mul(core.mul(1.25).add(halo.mul(0.65)))
      .mul(vAlpha)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .mul(comp);

    return vec4(softCapHDR(col, float(1.48), float(1.1)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'HorizonRadialSparks';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 14. Analytic GPU Billowing Warm Stone-Dust Shock Plume          */
/* ========================================================================== */
export function createDustPlumeMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0.46),
    uColorDust: uniform(new Color('#867663')),
    uColorViolet: uniform(new Color('#8f48ff'))
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // (t0, life, baseSize, seed)
  const aExtra = attribute('aExtra', 'vec4'); // (rotSpeed, growMul, density, unused)

  const vUv = varyingProperty('vec2', 'vDustUv');
  const vAlpha = varyingProperty('float', 'vDustAlpha');
  const vSeed = varyingProperty('float', 'vDustSeed');
  const vAgeFrac = varyingProperty('float', 'vDustAgeFrac');

  const vert = Fn(() => {
    const t0 = aParams.x;
    const life = max(aParams.y, float(0.1));
    const age = u.uShotTime.sub(t0);
    const uLife = age.div(life);

    vUv.assign(aUv);
    vSeed.assign(aParams.w);
    vAgeFrac.assign(clamp(uLife, 0.0, 1.0));
    vAlpha.assign(float(0.0));

    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(uLife.greaterThan(0.0).and(uLife.lessThan(1.0)), () => {
      const drag = float(1.15);
      const disp = float(1.0).sub(exp(drag.negate().mul(age))).div(drag);
      const pos = aStart.add(aVel.mul(disp)).toVar();
      pos.y.assign(max(float(0.28), pos.y));

      const wpCenter = modelWorldMatrix.mul(vec4(pos, 1.0));
      const toCam = safeNorm(cameraPosition.sub(wpCenter.xyz));
      const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
      const rightAxis = safeNorm(cross(camUp, toCam));
      const upAxis = safeNorm(cross(toCam, rightAxis));

      const rot = aExtra.x.mul(age).add(aParams.w.mul(6.28318));
      const cs = cos(rot);
      const sn = sin(rot);
      const rPos = vec2(
        positionGeometry.x.mul(cs).sub(positionGeometry.y.mul(sn)),
        positionGeometry.x.mul(sn).add(positionGeometry.y.mul(cs))
      );

      const sz = aParams.z.mul(mix(float(0.55), aExtra.y, safePow(uLife, float(0.52))));
      const worldPos = wpCenter.xyz.add(rightAxis.mul(rPos.x).add(upAxis.mul(rPos.y)).mul(sz));

      const fadeIn = smoothstep(0.0, 0.18, uLife);
      const fadeOut = float(1.0).sub(smoothstep(0.45, 1.0, uLife));
      vAlpha.assign(fadeIn.mul(fadeOut).mul(aExtra.z));

      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.mul(u.uOpacity).lessThanEqual(0.004), () => {
      Discard();
    });

    const c = vUv.sub(0.5).mul(2.0);
    const d = length(c);
    If(d.greaterThan(1.0), () => {
      Discard();
    });

    const n = fbm3(vec3(c.mul(2.2), vSeed.mul(19.0).add(vAgeFrac.mul(0.8)))).mul(0.5).add(0.5);
    const puff = smoothstep(1.0, 0.18, d.add(float(0.5).sub(n).mul(0.36)));
    const alpha = puff.mul(vAlpha).mul(u.uOpacity);
    If(alpha.lessThan(0.005), () => {
      Discard();
    });

    const col = mix(u.uColorDust.mul(0.52), u.uColorDust.mul(0.92), n)
      .add(u.uColorViolet.mul(float(1.0).sub(vAgeFrac)).mul(0.10).mul(smoothstep(0.3, 0.85, n)));
    return vec4(col, clamp(alpha, 0.0, 0.62));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'HorizonDustPlume';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}
