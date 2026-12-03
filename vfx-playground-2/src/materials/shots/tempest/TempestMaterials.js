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
  texture,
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
  floor,
  length,
  log,
  max,
  min,
  mix,
  select,
  sin,
  smoothstep
} from 'three/tsl';
import {
  fbm3,
  fbm4,
  ridged,
  snoise
} from '../../../shaders/tsl/noise.js';
import {
  createVfxNodeMaterial,
  safeNorm,
  safePow,
  softCapHDR
} from '../../../shaders/tsl/common.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';
import { LICHTENBERG_EXTENT } from './TempestGeometry.js';

/* ========================================================================== */
/* 1. Layered Swirling Dark Storm Cloud Vortex                     */
/*    Spiral domain-warped FBM clouds lit dynamically from inside by the      */
/*    violet vortex eye and peak lightning flashes.                           */
/* ========================================================================== */
export function createStormCloudMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uTighten: uniform(0),
    uEyeGlow: uniform(0),
    uFlash: uniform(0),
    uThin: uniform(0),
    uColorCloudDark: uniform(new Color('#080d1a')),
    uColorCloudLight: uniform(new Color('#5c6c88')),
    uColorEye: uniform(new Color('#9642ff')),
    uColorFlash: uniform(new Color('#b898ff'))
  });

  const vLayer = varying(attribute('aLayer', 'float'), 'vStormCloudLayer');
  const vLocalPos = varying(positionGeometry, 'vStormCloudLocalPos');

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const fUv = uv();
    const xz = vLocalPos.xz;
    const r = max(float(0.08), length(xz));
    const ang = atan(xz.y, xz.x);

    // Logarithmic hurricane spiral coordinates + layer shear for deep 3D storm volume
    const layerSpeed = float(0.56).add(vLayer.mul(0.14));
    const logR = log(max(float(0.45), r));
    const twistAmt = mix(float(2.2), float(3.6), u.uTighten).mul(
      float(1.25).div(r.mul(0.35).add(0.55))
    );
    const swirlAng = ang.sub(u.uShotTime.mul(layerSpeed)).add(twistAmt).add(vLayer.mul(1.1));

    const sp = vec2(cos(swirlAng), sin(swirlAng)).mul(float(0.62).add(r.mul(0.38)));
    const warp = fbm3(vec3(sp.mul(0.68), u.uShotTime.mul(0.20).add(vLayer.mul(2.3))));
    const n1 = fbm4(
      vec3(
        sp.mul(1.18).add(vec2(warp.mul(0.92), warp.mul(-0.80))),
        u.uShotTime.mul(0.18).add(vLayer.mul(3.7))
      )
    );
    const n2 = fbm3(
      vec3(
        sp.mul(2.55).sub(vec2(warp.mul(0.72), warp.mul(0.72))),
        u.uShotTime.mul(0.30).add(vLayer.mul(5.1))
      )
    );

    // Sculpted billowing cumulus arms spiraling into the eye (dense thunderhead rolls!)
    const spiralPhase = logR.mul(5.6).sub(swirlAng.mul(3.0)).add(warp.mul(3.0)).add(vLayer.mul(1.1));
    const armA = float(0.5).add(sin(spiralPhase).mul(0.5));
    const armB = float(0.5).add(
      sin(logR.mul(10.2).sub(swirlAng.mul(5.0)).add(n1.mul(3.1))).mul(0.5)
    );
    const innerFace = float(0.5).add(cos(spiralPhase.add(0.55)).mul(0.5));

    const cumulus = clamp(
      float(0.48)
        .add(n1.mul(0.42))
        .add(n2.mul(0.22))
        .add(armA.sub(0.5).mul(0.34))
        .add(armB.sub(0.5).mul(0.16)),
      0.0,
      1.0
    );

    // Wide full-sky cloud canopy with feathery organic outer edge (zero mesh-border clipping)
    const innerFade = smoothstep(0.0, 0.10, fUv.x);
    const edgeBreak = n1.sub(0.5).mul(0.22).add(n2.sub(0.5).mul(0.12));
    const outerFade = float(1.0)
      .sub(smoothstep(float(0.56).add(edgeBreak.mul(0.65)), float(0.95), fUv.x))
      .mul(float(1.0).sub(smoothstep(0.92, 0.995, fUv.x)));
    const radialMask = innerFade.mul(outerFade);

    const layerWeight = select(vLayer.lessThan(0.5), float(0.98), float(0.78));

    // Dissolution thinning: erodes dense thunderhead into wispy spiral bands
    const erodeThresh = mix(float(0.14), float(0.62), u.uThin);
    const wispyMask = smoothstep(
      erodeThresh,
      erodeThresh.add(0.26),
      cumulus.mul(float(0.80).add(armA.mul(0.40)))
    );
    const alpha = wispyMask.mul(radialMask).mul(layerWeight).mul(u.uOpacity);

    If(alpha.lessThan(0.01), () => {
      Discard();
    });

    // Sculpted storm thunderhead shading: deep dark charcoal-navy crevices + bright moonlit silver-slate billows!
    const billowCrest = smoothstep(
      0.22,
      0.80,
      armA.mul(0.48).add(innerFace.mul(0.24)).add(n1.mul(0.34)).add(n2.mul(0.20))
    );
    const puffHeight = smoothstep(0.16, 0.76, cumulus);
    const darkLin = u.uColorCloudDark.mul(0.10);
    const midLin = mix(u.uColorCloudDark.mul(0.26), u.uColorCloudLight.mul(0.54), puffHeight);
    const lightLin = u.uColorCloudLight.mul(0.92);
    const baseCol0 = mix(darkLin, midLin, smoothstep(0.08, 0.52, cumulus));
    const baseCol1 = mix(baseCol0, lightLin, safePow(billowCrest, float(1.25)).mul(0.78));
    // Keep outer rim slightly darker for dramatic vignette framing, and upper anvil deeper
    const baseCol = baseCol1
      .mul(mix(float(1.0), float(0.62), smoothstep(0.45, 0.95, fUv.x)))
      .mul(select(vLayer.greaterThan(0.5), float(0.72), float(1.0)))
      .toVar();

    // Vivid violet illumination from recessed vortex eye lighting inner spiral cloud walls!
    const eyeProx = exp(max(float(0.0), r.sub(0.90)).mul(-0.76));
    const innerRim = eyeProx.mul(
      float(0.28).add(billowCrest.mul(0.92).mul(float(0.55).add(innerFace.mul(0.45))))
    );
    const eyeLit = mix(u.uColorEye, vec3(0.88, 0.78, 1.0), clamp(eyeProx.mul(0.55), 0.0, 1.0));
    baseCol.addAssign(eyeLit.mul(innerRim).mul(u.uEyeGlow).mul(0.88));

    // Peak lightning flash: illuminates inner hurricane spirals lavender-white while outer rolls stay moody!
    const flashReach = exp(max(float(0.0), r.sub(0.92)).mul(-0.44)).mul(
      float(0.22).add(billowCrest.mul(0.86).mul(float(0.45).add(innerFace.mul(0.55))))
    );
    baseCol.addAssign(mix(u.uColorEye, u.uColorFlash, 0.65).mul(flashReach).mul(u.uFlash).mul(0.72));

    baseCol.mulAssign(mix(float(1.0), u.uGlobalGlow, 0.18));
    return vec4(softCapHDR(baseCol, float(0.96), float(1.68)), clamp(alpha, 0.0, 0.97));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'TempestStormCloud';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2. Glowing Swirling Violet Vortex Eye Disc                       */
/* ========================================================================== */
export function createVortexEyeMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(0),
    uFlash: uniform(0),
    uColorCore: uniform(new Color('#f6eeff')),
    uColorMid: uniform(new Color('#a85cff')),
    uColorOuter: uniform(new Color('#5818d8'))
  });

  const vLocalPos = varying(positionGeometry, 'vEyeLocalPos');

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const r = uv().x;
    If(r.greaterThan(0.99), () => {
      Discard();
    });

    const ang = atan(vLocalPos.z, vLocalPos.x);
    const swirl = ang.sub(u.uShotTime.mul(2.6)).add(float(5.2).div(r.add(0.30)));

    const nRad = float(1.2).add(r.mul(2.4));
    const n = fbm3(vec3(cos(swirl).mul(nRad), sin(swirl).mul(nRad), u.uShotTime.mul(0.8)));
    const bands = float(0.5).add(sin(r.mul(18.0).sub(swirl.mul(3.0)).add(n.mul(2.8))).mul(0.5));

    // Compact hot throat + vivid swirling electric violet rings (NO top-sky whiteout!)
    const core = exp(r.mul(r).mul(-11.5));
    const spiralRing = smoothstep(0.96, 0.14, r)
      .mul(float(0.38).add(safePow(bands, float(1.40)).mul(0.72)))
      .mul(float(0.78).add(n.mul(0.34)));
    const mask = core.mul(1.08).add(spiralRing.mul(0.78)).mul(smoothstep(1.0, 0.58, r));

    const col0 = mix(u.uColorOuter, u.uColorMid, smoothstep(0.14, 0.64, mask));
    const col = mix(
      col0,
      u.uColorCore,
      smoothstep(0.52, 1.06, core.mul(1.08).add(u.uFlash.mul(0.36)))
    )
      .mul(mask)
      .mul(u.uIntensity)
      .mul(float(0.98).add(u.uFlash.mul(0.55)))
      .mul(u.uGlobalGlow);

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.18), float(1.65)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'TempestVortexEye';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 3. Eight Vertical Arcane Rune-Light Rods                        */
/* ========================================================================== */
export function createRuneRodMaterial(runeTex) {
  const u = sharedUniforms({
    uRuneMap: texture(runeTex),
    uShotTime: uniform(0),
    uRuneGlow: uniform(1.0),
    uCharge: uniform(0.0),
    uFlicker: uniform(0.0),
    uScorchBounce: uniform(0.0),
    uColorRuneCore: uniform(new Color('#eef2ff')),
    uColorRuneHalo: uniform(new Color('#626bff')),
    uColorScorch: uniform(new Color('#ff6c16'))
  });

  // Match legacy GLSL `vWorldNormal = mat3(modelMatrix) * normal` 1:1 (rods use non-uniform Y scale)
  const vWorldPos = varying(modelWorldMatrix.mul(vec4(positionGeometry, 1.0)).xyz, 'vRodWorldPos');
  const vWorldNormal = varying(
    modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz,
    'vRodWorldNormal'
  );

  const frag = Fn(() => {
    const fUv = uv();
    const N = safeNorm(vWorldNormal);
    const V = safeNorm(cameraPosition.sub(vWorldPos));
    const ndv = clamp(dot(N, V), 0.0, 1.0);
    const fres = safePow(float(1.0).sub(ndv), float(2.5));

    // Deep linear dark obsidian / charred forged-iron stone pillar base
    const lightDir = safeNorm(vec3(0.35, 0.78, 0.52));
    const diff = clamp(dot(N, lightDir).mul(0.5).add(0.5), 0.0, 1.0);
    const H = safeNorm(lightDir.add(V));
    const spec = safePow(clamp(dot(N, H), 0.0, 1.0), float(32.0));

    const baseMetal = mix(vec3(0.005, 0.006, 0.012), vec3(0.018, 0.022, 0.036), diff)
      .add(vec3(0.045, 0.055, 0.085).mul(spec).mul(0.65))
      .add(vec3(0.025, 0.042, 0.095).mul(fres).mul(0.45));

    // Shaft mask (keep top finial bulb & bottom plinth metallic/dark)
    const shaftMask = smoothstep(0.05, 0.09, fUv.y).mul(
      float(1.0).sub(smoothstep(0.89, 0.93, fUv.y))
    );
    const finialMask = smoothstep(0.93, 0.96, fUv.y);

    // Sample vertical glowing arcane runes
    const rUv = vec2(fUv.x, clamp(fUv.y, 0.0, 1.0));
    const tex = u.uRuneMap.sample(rUv);
    const runeSharp = tex.r.mul(shaftMask);
    const runeHalo = tex.g.mul(shaftMask);
    const vein = tex.b.mul(shaftMask);

    // Electric pulse running up the rod + optional burnout flicker
    const surgeWave = float(0.84).add(
      sin(fUv.y.mul(14.0).sub(u.uShotTime.mul(7.5)).add(vWorldPos.x.mul(2.1))).mul(0.16)
    );
    const burnNoise = snoise(vec3(fUv.y.mul(6.0), u.uShotTime.mul(11.0), vWorldPos.z.mul(3.0)))
      .mul(0.5)
      .add(0.5);
    const flick = mix(float(1.0), smoothstep(0.28, 0.78, burnNoise), u.uFlicker);

    const glowAmt = u.uRuneGlow.mul(surgeWave).mul(flick);
    // Deep vivid electric indigo-violet halo + crisp lavender-white carved rune cores!
    const runeCol = u.uColorRuneHalo
      .mul(runeHalo.mul(0.96).add(vein.mul(0.12).mul(float(0.4).add(u.uCharge.mul(0.6)))))
      .add(
        mix(u.uColorRuneHalo, u.uColorRuneCore, 0.72)
          .mul(runeSharp)
          .mul(float(1.18).add(u.uCharge.mul(0.22)))
      )
      .add(
        mix(u.uColorRuneHalo, u.uColorRuneCore, 0.45)
          .mul(finialMask)
          .mul(float(0.16).add(fres.mul(0.50)))
          .mul(u.uCharge)
          .mul(0.42)
      );

    // Warm orange under-bounce from molten Lichtenberg scorch
    const lowBounce = safePow(float(1.0).sub(clamp(fUv.y, 0.0, 1.0)), float(2.8));
    const bounceCol = u.uColorScorch
      .mul(lowBounce)
      .mul(float(0.18).add(fres.mul(0.65)))
      .mul(u.uScorchBounce)
      .mul(0.24);

    const col = baseMetal.add(runeCol.mul(glowAmt).mul(u.uGlobalGlow)).add(bounceCol);
    return vec4(softCapHDR(col, float(0.96), float(1.85)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: false,
    depthWrite: true,
    depthTest: true,
    side: FrontSide,
    uniforms: u
  });
  mat.name = 'TempestRuneRod';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 4. Rod Base Floor Reflection Glow                                */
/* ========================================================================== */
export function createRodFloorGlowMaterial() {
  const u = sharedUniforms({
    uIntensity: uniform(1.0),
    uColor: uniform(new Color('#6a72ff'))
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const p = uv().sub(0.5).mul(2.0);
    // Elongated reflection pool matching glossy dark marble sheen under each rod
    const r2 = dot(p, p);
    If(r2.greaterThan(1.0), () => {
      Discard();
    });

    const glow = exp(r2.mul(-4.2)).mul(float(1.0).sub(r2));
    const col = u.uColor.mul(glow).mul(u.uIntensity).mul(0.62).mul(u.uGlobalGlow);
    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.95), float(1.5)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'TempestRodFloorGlow';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 5. Dynamic 3D Crossed-Tube Lightning Bolt Material               */
/* ========================================================================== */
export function createLightningBoltMaterial() {
  const u = sharedUniforms({
    uGlow: uniform(1.0),
    uColorViolet: uniform(new Color('#5e3cff')),
    uColorCyan: uniform(new Color('#30dcff')),
    uDefaultCyan: uniform(new Color('#30dcff')),
    uColorCore: uniform(new Color('#f6f8ff'))
  });

  const vBoltData = varying(attribute('aBoltData', 'vec4'), 'vBoltData');

  const frag = Fn(() => {
    const intensity = vBoltData.x;
    If(intensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const d = abs(uv().x.sub(0.5)).mul(2.0);
    If(d.greaterThanEqual(0.995), () => {
      Discard();
    });

    // Crisp white-hot bolt spine (crosses bloom selectively) + rich saturated electric violet sheath!
    const core = exp(d.mul(d).mul(-54.0));
    const sheath = exp(d.mul(d).mul(-8.8));
    const outerHalo = safePow(float(1.0).sub(d), float(3.0)).mul(0.18);

    const cMix = clamp(vBoltData.y, 0.0, 1.0);
    const edgeCol = mix(u.uColorViolet, u.uColorCyan, cMix);
    const cyanDelta = u.uColorCyan.sub(u.uDefaultCyan);
    const innerCol = max(
      edgeCol.add(cyanDelta.mul(float(0.45).mul(float(1.0).sub(cMix)))),
      vec3(0.0)
    );
    const coreCol = max(
      mix(edgeCol, u.uColorCore, 0.90).add(cyanDelta.mul(0.35)),
      vec3(0.0)
    );
    const col = mix(edgeCol, innerCol, sheath)
      .mul(sheath.mul(0.85).add(outerHalo))
      .add(coreCol.mul(core).mul(1.08))
      .mul(intensity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.18), float(1.65)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'TempestLightningBolt';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 6. Plasma Corona & Ball-Lightning Orb Billboard Material         */
/* ========================================================================== */
export function createPlasmaOrbMaterial(seed = 0, ringMode = 0.65) {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uScale: uniform(0.45),
    uIntensity: uniform(0),
    uSeed: uniform(seed),
    uRingMode: uniform(ringMode),
    uColorCore: uniform(new Color('#f6f8ff')),
    uColorHalo: uniform(new Color('#6446ff'))
  });

  const vLocal = varyingProperty('vec2', 'vPlasmaOrbLocal');

  const vert = Fn(() => {
    const centerW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    const camRight = cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz;
    const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    vLocal.assign(positionGeometry.xy);
    const wp = centerW.add(
      camRight.mul(positionGeometry.x).add(camUp.mul(positionGeometry.y)).mul(u.uScale)
    );
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const r = length(vLocal);
    If(r.greaterThanEqual(0.995), () => {
      Discard();
    });

    const ang = atan(vLocal.y, vLocal.x);
    const tStep = floor(u.uShotTime.mul(20.0).add(u.uSeed.mul(7.0)));
    const n = snoise(
      vec3(cos(ang).mul(3.2), sin(ang).mul(3.2), tStep.mul(0.43).add(u.uSeed.mul(5.0)))
    );
    // Signed radial offset squared (NEVER safePow on signed values — avoids flooding interior!)
    const ringD = r.sub(0.44).sub(n.mul(0.09)).div(0.10);
    const arcRing = exp(ringD.mul(ringD).negate());
    const core = exp(r.mul(r).mul(mix(float(14.0), float(22.0), u.uRingMode)).negate());
    const halo = safePow(float(1.0).sub(r), float(2.6)).mul(0.34);
    const spokes = safePow(
      float(0.5).add(sin(ang.mul(7.0).add(tStep.mul(1.9)).add(n.mul(2.5))).mul(0.5)),
      float(4.0)
    )
      .mul(smoothstep(0.95, 0.25, r))
      .mul(0.36);

    const energy = core
      .mul(0.88)
      .add(arcRing.mul(mix(float(0.38), float(0.72), u.uRingMode)))
      .add(halo.mul(0.52))
      .add(spokes.mul(0.54));
    const col = mix(
      u.uColorHalo,
      u.uColorCore,
      clamp(core.mul(0.88).add(arcRing.mul(0.34)), 0.0, 1.0)
    )
      .mul(energy)
      .mul(u.uIntensity)
      .mul(u.uGlobalGlow);

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.08), float(1.70)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'TempestPlasmaOrb';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 7. Bright Cyan-White Radial Floor Energy Burst & Scalloped Wave  */
/* ========================================================================== */
export function createFloorBurstMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOuterR: uniform(0),
    uInnerR: uniform(0),
    uCenterCore: uniform(0),
    uWaveOpacity: uniform(0),
    uGlow: uniform(1.0),
    uColorCore: uniform(new Color('#ecffff')),
    uColorCyan: uniform(new Color('#14d8ff')),
    uColorViolet: uniform(new Color('#6446ff'))
  });

  const vLocalXZ = varying(positionGeometry.xz, 'vFloorBurstLocalXZ');

  const frag = Fn(() => {
    If(u.uWaveOpacity.lessThanEqual(0.004).and(u.uCenterCore.lessThanEqual(0.004)), () => {
      Discard();
    });

    const p = vLocalXZ;
    const r = length(p);
    If(r.greaterThan(max(u.uOuterR.add(1.2), float(2.2))), () => {
      Discard();
    });

    const ang = atan(p.y, p.x);
    const dir = select(r.greaterThan(1e-4), p.div(max(r, float(1e-4))), vec2(1.0, 0.0));

    // Jagged scalloped electric-cyan flame petals racing outward
    const petalN1 = fbm3(vec3(dir.mul(3.8), u.uShotTime.mul(1.4).add(1.3)));
    const petalN2 = snoise(vec3(dir.mul(8.5), u.uShotTime.mul(2.3).add(4.7)));
    const spikes = float(0.5).add(sin(ang.mul(14.0).add(petalN1.mul(3.8))).mul(0.5));
    const jaggedOuter = u.uOuterR.mul(
      float(0.76).add(spikes.mul(0.26)).add(petalN2.mul(0.12))
    );

    // Radial electric plasma streaks blasting straight out from center strike
    const rays = ridged(vec3(dir.mul(5.2), r.mul(0.45).sub(u.uShotTime.mul(2.8))), 4);
    const fineRays = ridged(vec3(dir.mul(11.0), r.mul(0.78).sub(u.uShotTime.mul(3.6))), 4);
    const streakField = safePow(rays, float(2.3))
      .mul(0.78)
      .add(safePow(fineRays, float(3.0)).mul(0.48));

    // Expanding scalloped cyan floor sheet / ring with dark stone contrast between plasma tongues!
    const outerEdge = smoothstep(jaggedOuter.add(0.14), jaggedOuter.sub(0.30), r);
    const innerHollow = select(
      u.uInnerR.greaterThan(0.05),
      smoothstep(u.uInnerR.sub(0.36), u.uInnerR.add(0.56), r.add(petalN1.mul(0.42))),
      float(1.0)
    );
    const rimFlare = smoothstep(0.46, 0.0, abs(r.sub(jaggedOuter.mul(0.90)))).mul(0.68);

    const waveMask = outerEdge
      .mul(innerHollow)
      .mul(float(0.12).add(streakField.mul(0.66)).add(rimFlare.mul(0.74)))
      .mul(u.uWaveOpacity);

    // Compact bright strike starburst heart + radiant radial streaks
    const centerDisc = exp(r.mul(r).mul(-1.75)).mul(float(0.44).add(streakField.mul(0.56)));
    const centerTight = exp(r.mul(r).mul(-4.5));
    const centerRays = exp(r.mul(-1.12)).mul(safePow(rays, float(2.8))).mul(0.78);
    const coreMask = centerDisc
      .mul(0.64)
      .add(centerTight.mul(1.0))
      .add(centerRays.mul(0.64))
      .mul(u.uCenterCore);

    // Vivid saturated electric cyan flame petals + bright white-cyan compact strike heart
    const waveCol = mix(
      u.uColorCyan.mul(0.86),
      u.uColorCore,
      clamp(rimFlare.mul(0.26).add(streakField.mul(0.22)), 0.0, 1.0)
    );
    const coreCol0 = mix(
      u.uColorViolet,
      u.uColorCyan,
      smoothstep(0.14, 0.70, centerDisc.add(centerRays))
    );
    const coreCol = mix(
      coreCol0,
      u.uColorCore,
      clamp(centerTight.mul(0.94).add(centerDisc.mul(0.24)), 0.0, 1.0)
    );

    const col = waveCol
      .mul(waveMask)
      .add(coreCol.mul(coreMask))
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);
    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.12), float(1.65)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'TempestFloorBurst';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 8. Upward-Flaring 3D Cyan-White Floor Burst Shards               */
/* ========================================================================== */
export function createFloorSpikesMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uExpand: uniform(0),
    uHeightScale: uniform(1),
    uOpacity: uniform(0),
    uColorCore: uniform(new Color('#f6ffff')),
    uColorCyan: uniform(new Color('#44ecff'))
  });

  const aMeta = attribute('aMeta', 'vec4'); // (ang, rBase, height, seed)
  const vSeed = varying(aMeta.w, 'vSpikeSeed');

  const posFn = Fn(() => {
    // Push shards slightly outward as floor burst expands + rapid electrical jitter
    const push = u.uExpand.mul(float(0.45).add(aMeta.w.mul(0.55)));
    const px = positionGeometry.x.add(cos(aMeta.x).mul(push));
    const py = positionGeometry.y
      .mul(u.uHeightScale)
      .mul(float(0.82).add(sin(u.uShotTime.mul(22.0).add(aMeta.w.mul(19.0))).mul(0.26)));
    const pz = positionGeometry.z.add(sin(aMeta.x).mul(push));
    return vec3(px, py, pz);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const fUv = uv();
    const d = abs(fUv.x.sub(0.5)).mul(2.0);
    const h = fUv.y;
    const n = snoise(vec3(fUv.x.mul(4.0), h.mul(5.0).sub(u.uShotTime.mul(7.0)), vSeed.mul(17.0)));
    const taper = mix(float(0.88), float(0.10), safePow(h, float(0.72))).add(n.mul(0.12));
    const shape = smoothstep(taper, taper.mul(0.20), d)
      .mul(smoothstep(0.0, 0.10, h))
      .mul(smoothstep(1.0, 0.24, h));

    If(shape.mul(u.uOpacity).lessThan(0.01), () => {
      Discard();
    });

    const col = mix(
      u.uColorCyan.mul(0.90),
      u.uColorCore,
      clamp(float(1.0).sub(h).mul(0.48).add(float(1.0).sub(d).mul(0.18)), 0.0, 1.0)
    )
      .mul(shape)
      .mul(u.uOpacity)
      .mul(0.64)
      .mul(u.uGlobalGlow);
    return vec4(softCapHDR(col, float(0.94), float(1.85)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'TempestFloorSpikes';
  mat.positionNode = posFn();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 9. Lichtenberg Fractal Scorch Decals Racing Outward & Cooling   */
/*    Dual-read NormalBlending shader: dark charred soot + HDR molten veins!  */
/* ========================================================================== */
export function createLichtenbergScorchMaterial(tex) {
  const u = sharedUniforms({
    uMap: texture(tex),
    uShotTime: uniform(0),
    uGrowFront: uniform(0),
    uHeat: uniform(1.0),
    uOpacity: uniform(0),
    uGlow: uniform(1.0),
    uColorHot: uniform(new Color('#fff3c4')),
    uColorMid: uniform(new Color('#ff6c12')),
    uColorCool: uniform(new Color('#a81e06'))
  });

  const vLocalXZ = varying(positionGeometry.xz, 'vLichtenbergLocalXZ');

  const frag = Fn(() => {
    // Sample mipmapped texture BEFORE any Discard() to preserve WGSL uniform control flow (Gotcha #17)
    const texSample = u.uMap.sample(uv());

    If(u.uOpacity.lessThanEqual(0.004).or(u.uGrowFront.lessThanEqual(0.004)), () => {
      Discard();
    });

    const core = texSample.r;
    const halo = texSample.g;
    const soot = texSample.b;
    const thickness = texSample.a;

    If(core.add(halo).add(soot).lessThan(0.008), () => {
      Discard();
    });

    // Distance from center normalized by LICHTENBERG_EXTENT, organically warped
    const distM = length(vLocalXZ);
    const rNorm = distM.div(float(LICHTENBERG_EXTENT));
    const organic = fbm3(vec3(vLocalXZ.mul(0.55), 2.7)).mul(0.07);
    const rEff = max(float(0.0), rNorm.add(organic));

    // Sweeping fracture growth front racing outward from center!
    const reveal = smoothstep(u.uGrowFront.add(0.03), u.uGrowFront.sub(0.09), rEff);
    If(reveal.lessThan(0.004), () => {
      Discard();
    });

    // Dark charred central blast crater ring (r = 0.28..1.45 m) ref!
    // Keeps a crisp compact glowing crack star right at the center (r < 0.28 m).
    const craterDip = float(1.0).sub(
      smoothstep(0.18, 0.44, distM)
        .mul(float(1.0).sub(smoothstep(1.12, 1.82, distM)))
        .mul(0.94)
    );
    const centerStarCap = mix(float(0.60), float(1.0), smoothstep(0.0, 0.45, distM));

    // Advancing fracture tip flash (warm gold surge right behind growing tip)
    const tipSurge = smoothstep(0.11, 0.0, abs(rEff.sub(u.uGrowFront.sub(0.02))))
      .mul(smoothstep(0.04, 0.20, u.uGrowFront))
      .mul(float(1.0).sub(smoothstep(0.95, 1.15, u.uGrowFront)));

    // Organic molten flicker / ember cooling wave (fine twigs cool slightly earlier than trunks)
    const shimmer = float(0.90).add(
      sin(u.uShotTime.mul(5.2).sub(rNorm.mul(9.0)).add(organic.mul(14.0))).mul(0.10)
    );
    const localHeat = clamp(
      u.uHeat.mul(mix(float(0.66), float(1.08), thickness)).mul(shimmer).add(tipSurge.mul(0.38)),
      0.0,
      1.18
    );

    // Charred black stone crater & scorch borders underneath the glowing veins
    const craterSoot = smoothstep(2.15, 0.35, distM).mul(0.85);
    const sootAlpha = max(soot.mul(0.76), craterSoot).mul(reveal);
    const sootCol = vec3(0.008, 0.006, 0.010);

    // Molten Lichtenberg veins: crisp fiery orange-gold (never washed out white!)
    const coreMod = core.mul(craterDip).mul(centerStarCap);
    const haloMod = halo.mul(craterDip).mul(centerStarCap);
    const veinMask = clamp(coreMod.mul(1.12).add(haloMod.mul(0.56)), 0.0, 1.25).mul(reveal);
    const moltenCol0 = mix(
      u.uColorCool,
      u.uColorMid,
      smoothstep(0.06, 0.48, haloMod.mul(localHeat).add(coreMod.mul(0.45)))
    );
    const moltenCol = mix(
      moltenCol0,
      u.uColorHot,
      smoothstep(0.55, 1.02, coreMod.mul(localHeat).add(tipSurge.mul(0.45)))
    );

    // Rich molten orange HDR veins framed by dark charred soot
    const emissive = moltenCol
      .mul(coreMod.mul(1.06).add(haloMod.mul(0.48)))
      .mul(localHeat)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);
    const veinVis = clamp(veinMask.mul(smoothstep(0.02, 0.24, localHeat)), 0.0, 1.0);

    const outCol0 = mix(sootCol, emissive, clamp(veinVis.mul(1.15), 0.0, 1.0));
    const outCol = max(outCol0, emissive.mul(0.86));
    const outAlpha = clamp(max(sootAlpha, veinVis.mul(0.96)).mul(u.uOpacity), 0.0, 0.96);

    If(outAlpha.lessThan(0.008), () => {
      Discard();
    });
    return vec4(softCapHDR(outCol, float(1.02), float(1.85)), outAlpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'TempestLichtenbergScorch';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 10. Rising Volumetric Smoke Column                              */
/*     Analytic GPU puffs ascending from center crater right into vortex eye. */
/* ========================================================================== */
export function createSmokeColumnMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0.52),
    uBaseGlow: uniform(0.0),
    uEyeGlow: uniform(0.0),
    uColorSmoke: uniform(new Color('#444b5a')),
    uColorFire: uniform(new Color('#ff7420')),
    uColorViolet: uniform(new Color('#9c6aff'))
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // (t0, life, size, seed)
  const aExtra = attribute('aExtra', 'vec4');   // (spin, curlAmp, growScale, density)

  const vUv = varyingProperty('vec2', 'vSmokeUv');
  const vAge = varyingProperty('float', 'vSmokeAge');
  const vSeed = varyingProperty('float', 'vSmokeSeed');
  const vHeightNorm = varyingProperty('float', 'vSmokeHeightNorm');
  const vDensity = varyingProperty('float', 'vSmokeDensity');

  const vert = Fn(() => {
    const t0 = aParams.x;
    const life = max(float(0.05), aParams.y);
    const age = u.uShotTime.sub(t0).div(life);

    vUv.assign(aUv);
    vAge.assign(float(-1.0));
    vSeed.assign(aParams.w);
    vHeightNorm.assign(float(0.0));
    vDensity.assign(aExtra.w);
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(age.greaterThan(0.0).and(age.lessThan(1.0)), () => {
      const tau = u.uShotTime.sub(t0);
      const seed = aParams.w;

      // Swirling buoyant rise straight up toward storm vortex eye (y ~ 4.1m)
      const swirlAng = seed.mul(6.28318).add(tau.mul(float(1.1).add(aExtra.x.mul(0.45))));
      const wobbleR = aExtra.y.mul(float(0.28).add(age.mul(0.72)));
      const basePos = aStart.add(aVel.mul(tau));
      // Slight funnel narrowing mid-column then flaring gently into the storm eye!
      const flare = float(1.0).add(smoothstep(2.4, 4.2, basePos.y).mul(0.55));
      const localPos = vec3(
        basePos.x.add(cos(swirlAng).mul(wobbleR)).mul(flare),
        basePos.y,
        basePos.z.add(sin(swirlAng).mul(wobbleR)).mul(flare)
      );

      const sz = aParams.z.mul(mix(float(0.55), aExtra.z, safePow(age, float(0.65))));

      const rot = seed.mul(6.28318).add(tau.mul(aExtra.x));
      const c = cos(rot);
      const s = sin(rot);
      const corner = vec2(
        positionGeometry.x.mul(c).sub(positionGeometry.y.mul(s)),
        positionGeometry.x.mul(s).add(positionGeometry.y.mul(c))
      ).mul(sz);

      const wpCenter = modelWorldMatrix.mul(vec4(localPos, 1.0)).xyz;
      const camRight = cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz;
      const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
      const wp = wpCenter.add(camRight.mul(corner.x)).add(camUp.mul(corner.y));

      vAge.assign(age);
      vHeightNorm.assign(clamp(localPos.y.div(4.2), 0.0, 1.0));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAge.lessThan(0.0).or(u.uOpacity.lessThanEqual(0.004)), () => {
      Discard();
    });

    const p = vUv.sub(0.5).mul(2.0);
    const r = length(p);
    If(r.greaterThanEqual(0.99), () => {
      Discard();
    });

    const n = fbm3(
      vec3(p.mul(2.1).add(vec2(vSeed.mul(9.3), u.uShotTime.mul(-0.35))), vSeed.mul(5.7))
    );
    const billow = smoothstep(0.98, 0.18, r.add(n.mul(0.36)));
    const env = smoothstep(0.0, 0.16, vAge).mul(smoothstep(1.0, 0.38, vAge));
    const alpha = billow.mul(env).mul(vDensity).mul(u.uOpacity);
    If(alpha.lessThan(0.008), () => {
      Discard();
    });

    // Clearly readable cool moonlit slate-grey smoke column curling up against night sky!
    const shade = clamp(float(0.42).add(n.mul(0.38)).add(p.y.mul(0.16)), 0.20, 0.95);
    const botLit = safePow(float(1.0).sub(vHeightNorm), float(2.2)).mul(
      float(0.45).add(smoothstep(0.4, -0.6, p.y).mul(0.55))
    );
    const topLit = safePow(vHeightNorm, float(1.8)).mul(smoothstep(-0.2, 0.8, p.y));
    const col = u.uColorSmoke
      .mul(shade)
      .add(mix(u.uColorViolet, u.uColorFire, 0.72).mul(botLit).mul(u.uBaseGlow).mul(0.55))
      .add(u.uColorViolet.mul(topLit).mul(u.uEyeGlow).mul(0.28));

    return vec4(softCapHDR(col, float(0.85), float(1.6)), clamp(alpha, 0.0, 0.78));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'TempestSmokeColumn';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 11. Unified Analytic GPU Particle System (640 billboards, 5 modes)         */
/*     Mode 0: Rod-top electric spark fountains                     */
/*     Mode 1: Central molten fire/plasma bursts at smoke base      */
/*     Mode 2: Local dummy impact electric sparks                   */
/*     Mode 3: Lingering rising warm orange embers                 */
/*     Mode 4: Lingering drifting cool silver-blue electric motes  */
/* ========================================================================== */
export function createTempestParticleMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGlow: uniform(1.0),
    uColorViolet: uniform(new Color('#8f7cff')),
    uColorCyan: uniform(new Color('#30dcff')),
    uDefaultCyan: uniform(new Color('#30dcff')),
    uColorOrange: uniform(new Color('#ff6614')),
    uColorGold: uniform(new Color('#ffdf88'))
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // (t0, life, size, seed)
  const aExtra = attribute('aExtra', 'vec4');   // (mode, gravOrDrift, stretch, colorMix)

  const vUv = varyingProperty('vec2', 'vPartUv');
  const vAge = varyingProperty('float', 'vPartAge');
  const vMode = varyingProperty('float', 'vPartMode');
  const vSeed = varyingProperty('float', 'vPartSeed');
  const vColorMix = varyingProperty('float', 'vPartColorMix');

  const vert = Fn(() => {
    const t0 = aParams.x;
    const life = max(float(0.05), aParams.y);
    const age = u.uShotTime.sub(t0).div(life);

    vUv.assign(aUv);
    vAge.assign(float(-1.0));
    vMode.assign(aExtra.x);
    vSeed.assign(aParams.w);
    vColorMix.assign(aExtra.w);
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(age.greaterThan(0.0).and(age.lessThan(1.0)), () => {
      const tau = u.uShotTime.sub(t0);
      const mode = aExtra.x;
      const grav = aExtra.y;
      const stretch = aExtra.z;
      const seed = aParams.w;

      const localPos = vec3(0.0).toVar();
      const curVel = vec3(0.0).toVar();

      If(mode.lessThan(0.5).or(mode.greaterThan(1.5).and(mode.lessThan(2.5))), () => {
        // Mode 0 (rod spark fountains) & Mode 2 (dummy hit sparks): ballistic arc with drag
        const drag = exp(tau.mul(-1.15));
        const intDrag = float(1.0).sub(drag).div(1.15);
        const rawPos = aStart
          .add(aVel.mul(intDrag))
          .add(vec3(0.0, grav.mul(0.5).mul(tau).mul(tau), 0.0));
        localPos.assign(vec3(rawPos.x, max(float(0.04), rawPos.y), rawPos.z));
        curVel.assign(aVel.mul(drag).add(vec3(0.0, grav.mul(tau), 0.0)));
      })
        .ElseIf(mode.lessThan(1.5), () => {
          // Mode 1: Central fire burst puffs rising & expanding quickly at smoke base
          const baseP = aStart.add(aVel.mul(tau.mul(float(1.0).sub(age.mul(0.35)))));
          localPos.assign(
            vec3(
              baseP.x.add(sin(tau.mul(4.5).add(seed.mul(12.0))).mul(0.14).mul(age)),
              baseP.y,
              baseP.z.add(cos(tau.mul(4.2).add(seed.mul(9.0))).mul(0.14).mul(age))
            )
          );
          curVel.assign(aVel);
        })
        .Else(() => {
          // Mode 3 (rising warm orange embers) & Mode 4 (floating cool silver-blue motes)
          const swirl = seed.mul(6.28318).add(tau.mul(float(0.95).add(aExtra.w.mul(0.85))));
          const amp = select(mode.lessThan(3.5), float(0.36), float(0.24));
          localPos.assign(
            aStart
              .add(aVel.mul(tau))
              .add(vec3(cos(swirl).mul(amp), sin(swirl.mul(1.4)).mul(0.12), sin(swirl).mul(amp)))
          );
          curVel.assign(aVel);
        });

      const wpCenter = modelWorldMatrix.mul(vec4(localPos, 1.0)).xyz;
      const camRight = cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz;
      const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;

      const sz = aParams.z.mul(
        select(
          mode.greaterThan(0.5).and(mode.lessThan(1.5)),
          mix(float(0.55), float(1.65), age),
          mix(float(1.0), float(0.42), age)
        )
      );

      // Velocity-stretch spark modes (0 & 2) cleanly in view plane
      const rightAx = camRight.toVar();
      const upAx = camUp.toVar();
      const wScale = sz.toVar();
      const hScale = sz.toVar();

      If(stretch.greaterThan(1.05), () => {
        const velW = modelWorldMatrix.mul(vec4(curVel, 0.0)).xyz;
        const camFwd = safeNorm(cameraPosition.sub(wpCenter));
        const projV = velW.sub(camFwd.mul(dot(velW, camFwd)));
        const pLen = length(projV);
        If(pLen.greaterThan(0.08), () => {
          const newUp = projV.div(max(pLen, float(1e-5))).toVar();
          upAx.assign(newUp);
          rightAx.assign(safeNorm(cross(newUp, camFwd)));
          hScale.assign(
            sz.mul(float(1.0).add(min(pLen.mul(0.32), float(2.2)).mul(stretch.sub(1.0))))
          );
          wScale.assign(sz.mul(0.48));
        });
      });

      const wp = wpCenter
        .add(rightAx.mul(positionGeometry.x.mul(wScale)))
        .add(upAx.mul(positionGeometry.y.mul(hScale)));

      vAge.assign(age);
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAge.lessThan(0.0), () => {
      Discard();
    });

    const p = vUv.sub(0.5).mul(2.0);
    const r = length(p);
    If(r.greaterThanEqual(0.99), () => {
      Discard();
    });

    const env = smoothstep(0.0, 0.10, vAge).mul(smoothstep(1.0, 0.25, vAge));
    const col = vec3(0.0).toVar();

    If(vMode.greaterThan(0.5).and(vMode.lessThan(1.5)), () => {
      // Mode 1: Fiery turbulent orange-gold burst puffs at central impact base
      const n = fbm3(
        vec3(p.mul(2.4).add(vec2(vSeed.mul(7.0), vSeed.mul(7.0))), u.uShotTime.mul(2.5))
      );
      const puff = smoothstep(0.96, 0.16, r.add(n.mul(0.38)));
      const fCol = mix(
        u.uColorOrange,
        u.uColorGold,
        clamp(puff.mul(0.52).add(float(1.0).sub(vAge).mul(0.22)), 0.0, 1.0)
      );
      col.assign(fCol.mul(puff).mul(env).mul(0.42));
    })
      .ElseIf(vMode.lessThan(0.5).or(vMode.greaterThan(1.5).and(vMode.lessThan(2.5))), () => {
        // Mode 0 (rod spark fountains) & Mode 2 (dummy hit sparks): crisp electric streaks
        const spark = exp(r.mul(r).mul(-7.5));
        const twinkle = float(0.72).add(sin(u.uShotTime.mul(24.0).add(vSeed.mul(31.0))).mul(0.28));
        const sBase = mix(u.uColorViolet, u.uColorCyan, vColorMix);
        const sCol = max(
          mix(sBase, vec3(0.96, 0.98, 1.0), clamp(spark.mul(0.92), 0.0, 1.0)).add(
            u.uColorCyan.sub(u.uDefaultCyan).mul(0.35)
          ),
          vec3(0.0)
        );
        col.assign(sCol.mul(spark).mul(env).mul(twinkle).mul(0.82));
      })
      .ElseIf(vMode.lessThan(3.5), () => {
        // Mode 3: Warm glowing orange-gold lingering embers
        const core = exp(r.mul(r).mul(-7.5));
        const twinkle = float(0.74).add(sin(u.uShotTime.mul(7.5).add(vSeed.mul(43.0))).mul(0.26));
        const eCol = mix(
          u.uColorOrange,
          u.uColorGold,
          clamp(core.mul(0.75).add(vColorMix.mul(0.25)), 0.0, 1.0)
        );
        col.assign(eCol.mul(core).mul(env).mul(twinkle).mul(0.98));
      })
      .Else(() => {
        // Mode 4: Cool drifting silver-white / pale-blue electric ash motes
        const core = exp(r.mul(r).mul(-8.0));
        const twinkle = float(0.65).add(sin(u.uShotTime.mul(11.0).add(vSeed.mul(57.0))).mul(0.35));
        const mBase = max(
          vec3(0.68, 0.78, 1.0).add(u.uColorCyan.sub(u.uDefaultCyan).mul(0.55)),
          vec3(0.0)
        );
        const mCol = mix(
          mBase,
          vec3(0.94, 0.97, 1.0),
          clamp(core.mul(0.75).add(vColorMix.mul(0.22)), 0.0, 1.0)
        );
        col.assign(mCol.mul(core).mul(env).mul(twinkle).mul(0.82));
      });

    const finalCol = col.mul(u.uGlow).mul(u.uGlobalGlow);
    If(max(finalCol.r, max(finalCol.g, finalCol.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(finalCol, float(0.92), float(1.85)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'TempestParticles';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}
