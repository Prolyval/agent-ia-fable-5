import {
  AdditiveBlending,
  Color,
  DoubleSide,
  NormalBlending,
  Vector2
} from 'three';
import {
  Fn,
  If,
  Discard,
  attribute,
  buffer,
  instanceIndex,
  uniform,
  texture,
  varyingProperty,
  uv,
  positionGeometry,
  positionWorld,
  normalGeometry,
  normalWorldGeometry,
  modelWorldMatrix,
  cameraViewMatrix,
  cameraWorldMatrix,
  cameraProjectionMatrix,
  cameraPosition,
  frontFacing,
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
  length,
  max,
  mix,
  select,
  sin,
  smoothstep
} from 'three/tsl';
import {
  fbm3,
  fbm4,
  ridged,
  snoise,
  snoise01,
  voronoi2
} from '../../../shaders/tsl/noise.js';
import {
  createVfxNodeMaterial,
  safeNorm,
  safeNorm2,
  safePow,
  softCapHDR
} from '../../../shaders/tsl/common.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';

const sq = Fn(([x]) => x.mul(x));

/**
 * Retrieve the per-instance 4x4 transform matrix node on an `InstancedMesh`
 * for custom `vertexNode` shaders (all Eclipse instanced meshes have <= 64
 * instances = 4 KB <= uniform buffer limit on both WebGPU and WebGL2).
 */
function getInstanceMatrix(builder) {
  const obj = builder.object;
  const instAttr = obj?.isInstancedMesh ? obj.instanceMatrix : null;
  if (!instAttr) return null;
  const matrixCount = Math.max(instAttr.count, 1);
  return buffer(instAttr.array, 'mat4', matrixCount).element(instanceIndex);
}

/* ========================================================================== */
/* 1. 3D Cratered Silver Moon Sphere (View-Aligned Behind Black Eclipse Disc) */
/* ========================================================================== */
export function createSilverMoonMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uRadius: uniform(1.02),
    uDepthOffset: uniform(6.95),
    uOffsetXY: uniform(new Vector2(-0.50, -0.20)),
    uOpacity: uniform(0),
    uEclipseBounce: uniform(1.0),
    uColorMoonLight: uniform(new Color('#d8e2f2')),
    uColorMoonDark: uniform(new Color('#4a556c')),
    uColorCrimson: uniform(new Color('#ff0e1e'))
  });

  const vLocalDir = varyingProperty('vec3', 'vMoonLocalDir');
  const vViewOffsetDir = varyingProperty('vec2', 'vMoonViewOffsetDir');

  const vert = Fn(() => {
    const anchorW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    const toCamXZ = safeNorm(
      vec3(cameraPosition.x.sub(anchorW.x), 0.0, cameraPosition.z.sub(anchorW.z))
    );
    const toCam = safeNorm(cameraPosition.sub(anchorW));
    const camRight0 = safeNorm(cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    const camUp = safeNorm(cross(toCam, camRight0));
    const camRight = safeNorm(cross(camUp, toCam));

    // Anchor horizontally behind the eclipse disc along -toCamXZ so planar reflections & 360° orbit align cleanly!
    const sphereCenter = anchorW
      .sub(toCamXZ.mul(u.uDepthOffset))
      .add(camRight.mul(u.uOffsetXY.x))
      .add(camUp.mul(u.uOffsetXY.y));
    const localN = safeNorm(positionGeometry);
    const worldOffset = camRight
      .mul(localN.x)
      .add(camUp.mul(localN.y))
      .add(toCam.mul(localN.z))
      .mul(u.uRadius);
    const wp = sphereCenter.add(worldOffset);

    vLocalDir.assign(localN);
    vViewOffsetDir.assign(safeNorm2(u.uOffsetXY.negate()));

    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const d = safeNorm(vLocalDir);
    // Procedural lunar geology: bold dark basalt maria + crisp highlands + Voronoi craters
    const maria = fbm4(d.mul(2.55).add(vec3(1.4, -0.8, 2.2)));
    const highlands = fbm3(d.mul(8.2).add(vec3(-2.1, 3.4, 0.7)));

    const cUv = vec2(
      atan(d.x, max(d.z, float(-0.99))).mul(1.45),
      asin(clamp(d.y, -0.999, 0.999)).mul(1.45)
    );
    const cr1 = voronoi2(cUv.mul(4.4).add(vec2(3.1, 1.7)));
    const cr2 = voronoi2(cUv.mul(9.8).add(vec2(-2.4, 5.2)));
    const craterPit = smoothstep(0.10, 0.42, cr1.x)
      .mul(0.72)
      .add(smoothstep(0.08, 0.34, cr2.x).mul(0.28));
    const craterRim = smoothstep(0.28, 0.43, cr1.x)
      .mul(smoothstep(0.55, 0.43, cr1.x))
      .mul(0.42);

    const mareMask = smoothstep(-0.18, 0.35, maria);
    const albedo0 = clamp(
      float(0.32).add(mareMask.mul(0.56)).add(highlands.mul(0.14)),
      0.14,
      1.0
    );
    const albedo = mix(albedo0.mul(0.62), albedo0.mul(1.08), craterPit).add(craterRim.mul(0.24));

    // Crisp cool silver crescent lighting from left/lower-left so the peeking silver sliver shines clearly
    const lightDir = safeNorm(vec3(-0.62, 0.18, 0.76));
    const ndl = clamp(dot(d, lightDir).mul(0.68).add(0.38), 0.12, 1.0);
    const limb = clamp(d.z, 0.0, 1.0);
    const fresnelRim = safePow(float(1.0).sub(limb), float(2.4));

    const col = mix(u.uColorMoonDark, u.uColorMoonLight, clamp(albedo.mul(ndl), 0.0, 1.0)).toVar();
    col.addAssign(u.uColorMoonLight.mul(fresnelRim).mul(0.30));

    // Subtle blood-red eclipse glow ONLY hugging the inner edge right next to the black disc
    const towardEclipse = clamp(dot(safeNorm2(d.xy), vViewOffsetDir).mul(0.5).add(0.5), 0.0, 1.0);
    const redKiss = safePow(towardEclipse, float(3.2)).mul(
      float(0.28).add(float(0.45).mul(float(1.0).sub(limb.mul(0.5))))
    );
    col.addAssign(u.uColorCrimson.mul(redKiss).mul(u.uEclipseBounce).mul(0.24).mul(u.uGlobalGlow));

    // Soft outer anti-alias edge
    const edgeAlpha = smoothstep(0.0, 0.10, limb);
    const alpha = clamp(edgeAlpha.mul(u.uOpacity), 0.0, 1.0);
    If(alpha.lessThan(0.004), () => {
      Discard();
    });

    // Cap below bloom threshold (0.92) so the cratered silver moon stays crisp silver and never blooms into white fog!
    return vec4(softCapHDR(col, float(0.82), float(1.8)), alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'EclipseSilverMoon';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2. Eclipsing Black Disc Billboard (Pitch-Black Core + Hair-Thin Red Rim)   */
/* ========================================================================== */
export function createEclipseDiscMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uRadius: uniform(0.96),
    uDepthOffset: uniform(5.45),
    uSlideXY: uniform(new Vector2(0, 0)),
    uOpacity: uniform(0),
    uBottomFade: uniform(-1.6),
    uRimIntensity: uniform(1.0),
    uColorRim: uniform(new Color('#ff0e1e')),
    uColorCore: uniform(new Color('#ffcfc8'))
  });

  const vLocal = varyingProperty('vec2', 'vEclipseDiscLocal');

  const vert = Fn(() => {
    const anchorW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    const toCamXZ = safeNorm(
      vec3(cameraPosition.x.sub(anchorW.x), 0.0, cameraPosition.z.sub(anchorW.z))
    );
    const toCam = safeNorm(cameraPosition.sub(anchorW));
    const camRight0 = safeNorm(cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    const camUp = safeNorm(cross(toCam, camRight0));
    const camRight = safeNorm(cross(camUp, toCam));

    const local = positionGeometry.xy.mul(1.04);
    vLocal.assign(local);

    const center = anchorW
      .sub(toCamXZ.mul(u.uDepthOffset))
      .add(camRight.mul(u.uSlideXY.x))
      .add(camUp.mul(u.uSlideXY.y));
    const wp = center.add(camRight.mul(local.x).add(camUp.mul(local.y)).mul(u.uRadius));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const r = length(vLocal);
    If(r.greaterThan(1.015), () => {
      Discard();
    });

    // Crisp anti-aliased disc edge
    const discMask = smoothstep(1.012, 0.988, r);
    // Optional gentle bottom mist fade during early rise
    const bottomMask = smoothstep(u.uBottomFade.sub(0.35), u.uBottomFade.add(0.25), vLocal.y);
    const alpha = discMask.mul(bottomMask).mul(u.uOpacity);
    If(alpha.lessThan(0.004), () => {
      Discard();
    });

    // 100% PITCH-BLACK eclipse interior — ONLY a hair-thin blood-red edge strictly at r = 0.98..1.00!
    const innerEdge = exp(sq(r.sub(0.996).div(0.015)).negate()).mul(smoothstep(0.94, 0.985, r));
    const ang = atan(vLocal.y, vLocal.x);
    const flicker = float(0.88).add(
      snoise(vec3(cos(ang).mul(4.5), sin(ang).mul(4.5), u.uShotTime.mul(2.4))).mul(0.12)
    );

    const col = vec3(0.002, 0.0, 0.001).add(
      u.uColorRim
        .mul(innerEdge)
        .mul(0.72)
        .mul(flicker)
        .mul(u.uRimIntensity)
        .mul(u.uGlobalGlow)
    );

    return vec4(softCapHDR(col, float(0.95), float(1.8)), alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'EclipseDisc';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 3. Blood-Red Eclipse Corona Ring, Radial Streamers & Solar Prominences     */
/* ========================================================================== */
export function createEclipseCoronaMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uRadius: uniform(0.96),
    uDepthOffset: uniform(5.45),
    uSlideXY: uniform(new Vector2(0, 0)),
    uOpacity: uniform(0),
    uBottomFade: uniform(-1.6),
    uGlow: uniform(1.02),
    uRayStrength: uniform(1.0),
    uColorCore: uniform(new Color('#ffcfc8')),
    uColorMid: uniform(new Color('#ff0e1e')),
    uColorOuter: uniform(new Color('#68000a'))
  });

  const vLocal = varyingProperty('vec2', 'vEclipseCoronaLocal');

  const vert = Fn(() => {
    const anchorW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    const toCamXZ = safeNorm(
      vec3(cameraPosition.x.sub(anchorW.x), 0.0, cameraPosition.z.sub(anchorW.z))
    );
    const toCam = safeNorm(cameraPosition.sub(anchorW));
    const camRight0 = safeNorm(cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
    const camUp = safeNorm(cross(toCam, camRight0));
    const camRight = safeNorm(cross(camUp, toCam));

    // Quad spans [-2.85, +2.85] in units of eclipse disc radius
    const local = positionGeometry.xy.mul(2.85);
    vLocal.assign(local);

    const center = anchorW
      .sub(toCamXZ.mul(u.uDepthOffset.sub(0.03)))
      .add(camRight.mul(u.uSlideXY.x))
      .add(camUp.mul(u.uSlideXY.y));
    const wp = center.add(camRight.mul(local.x).add(camUp.mul(local.y)).mul(u.uRadius));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const r = length(vLocal);
    // Strict interior cutoff so NOTHING bleeds inside the pitch-black eclipse disc!
    If(r.lessThan(0.985).or(r.greaterThan(2.82)), () => {
      Discard();
    });

    const bottomMask = smoothstep(u.uBottomFade.sub(0.55), u.uBottomFade.add(0.35), vLocal.y);
    If(bottomMask.lessThan(0.004), () => {
      Discard();
    });

    const ang = atan(vLocal.y, vLocal.x);
    const dir = vLocal.div(max(r, float(1e-4)));
    const outerClip = smoothstep(2.80, 1.95, r);
    const insideCut = smoothstep(0.985, 1.008, r);

    // 1. Thin razor-crisp saturated blood-red corona ring hugging r = 1.00
    const coreRing = exp(sq(r.sub(1.008).div(0.022)).negate());
    const warmRing = exp(sq(r.sub(1.052).div(0.115)).negate());
    // Crown & equatorial flares stronger on top and sides
    const arcBias = float(0.64)
      .add(smoothstep(-0.55, 0.72, dir.y).mul(0.46))
      .add(sq(abs(dir.x)).mul(0.28));

    // 2. Silky fiery radial blood-red eclipse streamers / solar flares
    const rayCoord1 = vec3(dir.mul(4.4), r.mul(0.42).sub(u.uShotTime.mul(0.72)));
    const rayCoord2 = vec3(dir.mul(9.6), r.mul(0.78).sub(u.uShotTime.mul(1.28)));
    const nRay1 = snoise01(rayCoord1);
    const nRay2 = snoise01(rayCoord2);
    const streaks = safePow(nRay1.mul(0.64).add(nRay2.mul(0.36)), float(1.55));

    const rayLen = float(1.10)
      .add(smoothstep(-0.25, 0.88, dir.y).mul(0.62))
      .add(safePow(abs(dir.x), float(2.2)).mul(0.42));
    const rayDecay = exp(max(float(0.0), r.sub(1.0)).negate().div(max(float(0.20), rayLen.mul(0.36))));
    const radialRays = streaks.mul(rayDecay).mul(insideCut).mul(u.uRayStrength);

    // 3. Flickering blood-red solar prominences licking right off the eclipse rim (r = 1.0..1.34)
    const promNoise = fbm3(
      vec3(dir.mul(4.6).add(vec2(0.0, u.uShotTime.mul(0.32))), r.mul(3.8).sub(u.uShotTime.mul(2.0)))
    );
    const promTongue = smoothstep(
      0.18,
      0.70,
      promNoise.add(sin(ang.mul(6.0).add(u.uShotTime.mul(2.2))).mul(0.26))
    );
    const promBand = exp(sq(r.sub(1.10).div(0.18)).negate()).mul(insideCut);
    const prominences = promTongue.mul(promBand).mul(0.82);

    // 4. Tight dark blood-red atmospheric aura (no pale haze)
    const softHalo = exp(sq(r.sub(1.04).div(0.50)).negate()).mul(insideCut).mul(0.24);

    // Keep G/B super low so the corona stays deep glowing blood-red (ONLY tiny warm glint at very inner edge!)
    const ringCol = mix(u.uColorMid, u.uColorCore, clamp(coreRing.mul(0.36), 0.0, 0.38));
    const rayCol = mix(
      u.uColorOuter,
      u.uColorMid,
      clamp(streaks.mul(1.05).add(warmRing.mul(0.40)), 0.0, 1.0)
    );
    const promCol = mix(u.uColorOuter, u.uColorMid, clamp(promTongue.mul(0.95), 0.0, 1.0));

    const col = ringCol
      .mul(coreRing.mul(1.10).add(warmRing.mul(0.60)))
      .mul(arcBias)
      .add(rayCol.mul(radialRays).mul(0.92))
      .add(promCol.mul(prominences).mul(0.65))
      .add(u.uColorOuter.mul(softHalo).mul(arcBias))
      .mul(outerClip)
      .mul(bottomMask)
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });

    return vec4(softCapHDR(col, float(0.98), float(1.85)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'EclipseCorona';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 4. 3D Curved Crimson Crescent Blades (Saturated Crimson + Thin Hot Edge)   */
/* ========================================================================== */
export function createCrescentBladeMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGlow: uniform(1.08),
    uColorCore: uniform(new Color('#ffd6cf')),
    uColorCrimson: uniform(new Color('#ff0e1c')),
    uColorDeep: uniform(new Color('#580008'))
  });

  const aUv = attribute('uv', 'vec2');
  const aBladeData = attribute('aBladeData', 'vec4'); // x = opacity, y = heat, z = edgeBoost, w = seed

  const vUv = varyingProperty('vec2', 'vBladeUv');
  const vWorldNormal = varyingProperty('vec3', 'vBladeWorldNormal');
  const vWorldPos = varyingProperty('vec3', 'vBladeWorldPos');
  const vBladeData = varyingProperty('vec4', 'vBladeData');

  const vert = Fn((_, builder) => {
    vUv.assign(aUv);
    vBladeData.assign(aBladeData);

    const instMat = getInstanceMatrix(builder);
    const worldMat = instMat ? modelWorldMatrix.mul(instMat) : modelWorldMatrix;
    const wp = worldMat.mul(vec4(positionGeometry, 1.0));
    vWorldPos.assign(wp.xyz);
    vWorldNormal.assign(worldMat.mul(vec4(normalGeometry, 0.0)).xyz);

    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    const op = vBladeData.x;
    If(op.lessThanEqual(0.004), () => {
      Discard();
    });

    const uCoord = clamp(vUv.x, 0.0, 1.0); // horn-to-horn
    const vCoord = clamp(vUv.y, 0.0, 1.0); // 0 = inner concave spine, 1 = razor outer cutting edge
    const hornEnv = smoothstep(0.0, 0.14, uCoord).mul(smoothstep(1.0, 0.86, uCoord));

    const N = safeNorm(vWorldNormal);
    const V = safeNorm(cameraPosition.sub(vWorldPos));
    const fresnel = safePow(float(1.0).sub(abs(dot(N, V))), float(2.2));

    const flow = snoise01(
      vec3(uCoord.mul(5.6).sub(u.uShotTime.mul(5.8)), vCoord.mul(3.2), vBladeData.w.mul(11.0))
    );
    const wisp = snoise01(
      vec3(uCoord.mul(11.0).sub(u.uShotTime.mul(8.4)), vCoord.mul(5.0), vBladeData.w.mul(7.0))
    );

    // Luminous crimson energy crescent: softly feathering concave inner wake -> vivid fiery red arc -> thin white-hot outer cutting edge!
    const innerFeather = smoothstep(0.0, 0.46, vCoord.add(flow.sub(0.5).mul(0.22)));
    const brightCrimson = smoothstep(0.45, 0.88, vCoord);
    const razorEdge = smoothstep(0.84, 0.995, vCoord).mul(float(0.72).add(hornEnv.mul(0.28)));
    const hornSoft = smoothstep(0.0, 0.08, uCoord).mul(smoothstep(1.0, 0.92, uCoord));

    const energyDensity = innerFeather
      .mul(float(0.58).add(flow.mul(0.65).add(wisp.mul(0.35)).mul(0.38)))
      .add(razorEdge.mul(0.85))
      .mul(hornSoft)
      .mul(op);
    If(energyDensity.lessThan(0.004), () => {
      Discard();
    });

    const col0 = mix(
      u.uColorDeep,
      u.uColorCrimson,
      smoothstep(0.10, 0.68, vCoord.add(flow.mul(0.18)))
    );
    const col1 = mix(col0, u.uColorCrimson.mul(1.28), brightCrimson.mul(0.55));
    const col2 = mix(
      col1,
      u.uColorCore,
      clamp(razorEdge.mul(0.86).add(fresnel.mul(razorEdge).mul(0.16)), 0.0, 0.92)
    );

    const emissive = float(0.72)
      .add(brightCrimson.mul(0.44))
      .add(razorEdge.mul(0.92))
      .mul(vBladeData.y)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);
    const col = col2.mul(emissive).mul(energyDensity);

    return vec4(softCapHDR(col, float(1.08), float(1.72)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'EclipseCrescentBlade';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 5. Camera-Aligned Glowing Crimson Ribbons (Blade Trails, Pillar, Drain)    */
/* ========================================================================== */
export function createRibbonTrailMaterial(opts = {}) {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(1.0),
    uGlow: uniform(opts.glow ?? 0.96),
    uCoreSharp: uniform(opts.coreSharp ?? 24.0),
    uCoreMix: uniform(opts.coreMix ?? 0.42),
    uFlowSpeed: uniform(opts.flowSpeed ?? 3.8),
    uColorCore: uniform(new Color(opts.colorCore ?? '#ffcfc8')),
    uColorMid: uniform(new Color(opts.colorMid ?? '#ff0e1e')),
    uColorDeep: uniform(new Color(opts.colorDeep ?? '#68000a'))
  });

  const aUv = attribute('uv', 'vec2');
  const aTangent = attribute('aTangent', 'vec3');
  const aRibbonMeta = attribute('aRibbonMeta', 'vec4'); // x = side (-1/+1), y = halfWidth, z = alpha, w = seed

  const vUv = varyingProperty('vec2', 'vRibbonUv');
  const vAlpha = varyingProperty('float', 'vRibbonAlpha');
  const vSeed = varyingProperty('float', 'vRibbonSeed');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vAlpha.assign(aRibbonMeta.z);
    vSeed.assign(aRibbonMeta.w);

    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1.0)).xyz;
    const tanW = safeNorm(modelWorldMatrix.mul(vec4(aTangent, 0.0)).xyz);
    const toCam = safeNorm(cameraPosition.sub(wp));

    const sideDir = cross(toCam, tanW).toVar();
    If(length(sideDir).lessThan(1e-4), () => {
      const alt = cross(vec3(0.0, 1.0, 0.0), tanW).toVar();
      If(length(alt).lessThan(1e-4), () => {
        alt.assign(vec3(1.0, 0.0, 0.0));
      });
      sideDir.assign(alt);
    });
    const sideNorm = safeNorm(sideDir);

    const finalW = wp.add(sideNorm.mul(aRibbonMeta.x.mul(aRibbonMeta.y)));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(finalW, 1.0));
  });

  const frag = Fn(() => {
    const al = vAlpha.mul(u.uOpacity);
    If(al.lessThanEqual(0.004), () => {
      Discard();
    });

    const uCoord = clamp(vUv.x, 0.0, 1.0); // 0 = leading head, 1 = fading tail
    const across = abs(vUv.y.sub(0.5)).mul(2.0); // 0 = ribbon centerline, 1 = ribbon edge

    // Animated wispy crimson flame striations running back along the trail
    const n1 = snoise01(
      vec3(uCoord.mul(6.5).sub(u.uShotTime.mul(u.uFlowSpeed)), vUv.y.mul(3.0), vSeed.mul(19.0))
    );
    const n2 = snoise01(
      vec3(
        uCoord.mul(13.0).sub(u.uShotTime.mul(u.uFlowSpeed.mul(1.4))),
        vUv.y.mul(5.2),
        vSeed.mul(7.3)
      )
    );
    const wisp = mix(float(0.55), float(1.25), n1.mul(0.65).add(n2.mul(0.35)));

    // Thin bright scarlet-white centerline + wide saturated crimson flame wake!
    const coreLine = exp(across.mul(across).negate().mul(u.uCoreSharp));
    const body = safePow(max(float(0.0), float(1.0).sub(across)), float(1.30));
    const edgeBreak = smoothstep(
      0.06,
      0.68,
      float(1.0).sub(across).add(n1.sub(0.5).mul(0.42).mul(uCoord))
    );

    const tailFade = smoothstep(1.0, 0.12, uCoord);
    const headSoft = smoothstep(0.0, 0.04, uCoord);
    const density = coreLine
      .mul(0.85)
      .mul(float(1.0).sub(uCoord.mul(0.68)))
      .add(body.mul(0.82).mul(wisp).mul(edgeBreak))
      .mul(tailFade)
      .mul(headSoft)
      .mul(al);
    If(density.lessThan(0.005), () => {
      Discard();
    });

    const heat = clamp(coreLine.mul(float(1.0).sub(uCoord.mul(0.72))), 0.0, 1.0);
    const col0 = mix(
      u.uColorDeep,
      u.uColorMid,
      smoothstep(0.04, 0.55, body.mul(wisp).add(heat.mul(0.35)))
    );
    const col = mix(col0, u.uColorCore, smoothstep(0.62, 0.98, heat).mul(u.uCoreMix))
      .mul(density)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(0.98), float(1.80)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'EclipseRibbonTrail';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 6. Blood-Moon Ritual Floor Sigil (2048px Geometry + Animated Crimson Fire) */
/* ========================================================================== */
export function createFloorSigilMaterial(sigilTex, glowTex) {
  const u = sharedUniforms({
    uSigilMap: texture(sigilTex),
    uGlowMap: texture(glowTex),
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uReveal: uniform(0),
    uPeakHeat: uniform(0),
    uGlow: uniform(0.96),
    uColorCore: uniform(new Color('#ffcfc8')),
    uColorCrimson: uniform(new Color('#ff0e1e')),
    uColorDeep: uniform(new Color('#68000a'))
  });

  const frag = Fn(() => {
    // Sample textures BEFORE any Discard() for WGSL uniform control flow (Gotcha #17)
    const fUv = uv();
    const lineMask = u.uSigilMap.sample(fUv).a.toVar();
    const haloMask = u.uGlowMap.sample(fUv).a.toVar();

    If(u.uOpacity.lessThanEqual(0.004).or(u.uReveal.lessThanEqual(0.004)), () => {
      Discard();
    });

    const p = fUv.sub(0.5).mul(2.0); // -1..+1
    const r = length(p);
    If(r.greaterThan(1.02), () => {
      Discard();
    });

    // Radial burn-in sweep with thin hot crimson frontier ring
    const sweepFront = u.uReveal.mul(1.14);
    const revealMask = smoothstep(sweepFront, sweepFront.sub(0.14), r);
    const burnFront = exp(sq(r.sub(sweepFront.sub(0.05)).div(0.042)).negate()).mul(
      smoothstep(1.0, 0.86, u.uReveal)
    );

    const ang = atan(p.y, p.x);
    // Subtle crimson ember shimmer along the sigil lines
    const pulseWave = float(0.88).add(
      sin(r.mul(15.0).sub(u.uShotTime.mul(5.2)).add(ang.mul(3.0))).mul(0.12)
    );
    const emberTex = float(0.84).add(snoise(vec3(p.mul(11.0), u.uShotTime.mul(1.3))).mul(0.20));

    // Exact GLSL `p * 6.0 * rot2(-uShotTime * 1.1)` (row-vector * column-major mat2(c, -s, s, c))
    const rotA = u.uShotTime.mul(-1.1);
    const rc = cos(rotA);
    const rs = sin(rotA);
    const p6 = p.mul(6.0);
    const p6Rot = vec2(p6.x.mul(rc).sub(p6.y.mul(rs)), p6.x.mul(rs).add(p6.y.mul(rc)));

    // Keep the dark floor READABLE between hexagram lines: tight dark-ruby center ring only, NO bright floor wash!
    const innerVortex = smoothstep(0.24, 0.06, r).mul(
      float(0.35).add(snoise01(vec3(p6Rot, u.uShotTime.mul(1.2))).mul(0.45))
    );
    const centerBurst = exp(r.mul(r).mul(-36.0)).mul(u.uPeakHeat).mul(0.55);

    // Electric saturated blood-red sigil lines with crisp dark floor readable between every line!
    const lineCol = mix(
      u.uColorCrimson,
      u.uColorCore,
      clamp(
        lineMask.mul(float(0.14).add(u.uPeakHeat.mul(0.14))).add(burnFront.mul(0.22)),
        0.0,
        0.34
      )
    );
    const haloCol = mix(
      u.uColorDeep,
      u.uColorCrimson,
      clamp(haloMask.mul(0.95).add(u.uPeakHeat.mul(0.18)), 0.0, 1.0)
    );

    // Subtle dark crimson blood-mist rim hugging ONLY r ~ 0.84
    const rimMist = exp(sq(r.sub(0.84).div(0.11)).negate())
      .mul(snoise01(vec3(p.mul(5.0), u.uShotTime.mul(0.85))))
      .mul(0.16);

    const col = lineCol
      .mul(lineMask)
      .mul(float(1.36).add(u.uPeakHeat.mul(0.28)))
      .mul(pulseWave)
      .mul(emberTex)
      .add(haloCol.mul(haloMask).mul(float(0.42).add(u.uPeakHeat.mul(0.16))))
      .add(u.uColorDeep.mul(innerVortex).mul(float(0.24).add(u.uPeakHeat.mul(0.20))))
      .add(mix(u.uColorCrimson, u.uColorCore, 0.32).mul(centerBurst.add(burnFront.mul(0.42))))
      .add(u.uColorDeep.mul(rimMist))
      .mul(revealMask)
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });

    return vec4(softCapHDR(col, float(1.04), float(1.90)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'EclipseFloorSigil';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 7. Layered Vertical Crimson Light Pillar (Narrow Beam + Thin Hot Core)     */
/* ========================================================================== */
export function createPillarMaterial(layerMode = 0) {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uRise: uniform(0),
    uGlow: uniform(0.90),
    uLayerMode: uniform(layerMode), // 0 = thin white-hot core, 1 = mid saturated crimson plasma, 2 = tight deep-red sheath
    uColorCore: uniform(new Color('#ffcfc8')),
    uColorMid: uniform(new Color('#ff0e1e')),
    uColorDeep: uniform(new Color('#68000a'))
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004).or(u.uRise.lessThanEqual(0.004)), () => {
      Discard();
    });

    const fUv = uv();
    const h = clamp(fUv.y, 0.0, 1.0); // 0 = floor base, 1 = sky top (16 m)
    const riseMask = smoothstep(u.uRise, max(float(0.0), u.uRise.sub(0.14)), h);
    If(riseMask.lessThan(0.004), () => {
      Discard();
    });

    const N = safeNorm(normalWorldGeometry);
    const V = safeNorm(cameraPosition.sub(positionWorld));
    const ndv = abs(dot(N, V));

    // Cylindrical angle for seamless 360° wrapping around the beam!
    const ang = fUv.x.mul(6.2831853);
    const ring = vec2(cos(ang), sin(ang));

    // Smooth vertical fade at floor contact and high sky
    const baseFade = smoothstep(0.0, 0.025, h);
    const topFade = smoothstep(1.0, 0.80, h);
    const baseHeat = exp(h.mul(-7.5));

    const col = vec3(0.0).toVar();

    If(u.uLayerMode.lessThan(0.5), () => {
      // Layer 0: Narrow razor-crisp white-hot inner axis wrapped in intense crimson
      const radialCore = safePow(ndv, float(1.9));
      const hotAxis = safePow(ndv, float(3.6));
      const streak1 = snoise01(vec3(ring.mul(3.0), h.mul(11.0).sub(u.uShotTime.mul(9.0))));
      const streak2 = snoise01(vec3(ring.mul(6.0), h.mul(20.0).sub(u.uShotTime.mul(14.0))));
      const striations = float(0.68).add(
        safePow(streak1.mul(0.6).add(streak2.mul(0.4)), float(1.4)).mul(0.45)
      );

      const coreInt = radialCore.mul(striations).mul(float(0.95).add(baseHeat.mul(0.35)));
      const c = mix(
        u.uColorMid,
        u.uColorCore,
        clamp(hotAxis.mul(0.82).add(baseHeat.mul(0.25)), 0.0, 0.90)
      );
      col.assign(c.mul(coreInt).mul(1.02));
    })
      .ElseIf(u.uLayerMode.lessThan(1.5), () => {
        // Layer 1: Tight saturated crimson flame column (NO white blowout!)
        const edgeSoft = safePow(ndv, float(2.2));
        const twistAng = ang.add(h.mul(5.8)).sub(u.uShotTime.mul(4.2));
        const tRing = vec2(cos(twistAng), sin(twistAng));
        const f1 = ridged(vec3(tRing.mul(2.4), h.mul(7.0).sub(u.uShotTime.mul(6.0))), 4);
        const f2 = fbm3(vec3(ring.mul(3.8), h.mul(9.5).sub(u.uShotTime.mul(8.2))));
        const curtains = safePow(
          clamp(f1.mul(0.72).add(f2.mul(0.5).add(0.5).mul(0.42)), 0.0, 1.0),
          float(1.7)
        );

        const c0 = mix(
          u.uColorDeep,
          u.uColorMid,
          smoothstep(0.08, 0.58, curtains.add(baseHeat.mul(0.28)))
        );
        const c = mix(
          c0,
          u.uColorCore,
          smoothstep(0.86, 1.0, curtains.add(baseHeat.mul(0.22))).mul(0.24)
        );
        col.assign(
          c
            .mul(edgeSoft)
            .mul(float(0.28).add(curtains.mul(0.92)))
            .mul(float(0.90).add(baseHeat.mul(0.35)))
        );
      })
      .Else(() => {
        // Layer 2: Restrained deep arterial-red outer sheath
        const edgeSoft = safePow(ndv, float(2.8));
        const mist = snoise01(vec3(ring.mul(2.0), h.mul(3.8).sub(u.uShotTime.mul(3.0))));
        const c = mix(u.uColorDeep.mul(0.8), u.uColorMid, float(0.30).add(mist.mul(0.35)));
        col.assign(
          c
            .mul(edgeSoft)
            .mul(float(0.14).add(mist.mul(0.18)))
            .mul(float(0.85).add(baseHeat.mul(0.25)))
        );
      });

    col.mulAssign(
      baseFade.mul(topFade).mul(riseMask).mul(u.uOpacity).mul(u.uGlow).mul(u.uGlobalGlow)
    );
    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });

    // Strict HDR cap so peak frames stay dark & saturated blood-red with a crisp narrow beam!
    const knee = select(
      u.uLayerMode.lessThan(0.5),
      float(1.08),
      select(u.uLayerMode.lessThan(1.5), float(0.92), float(0.64))
    );
    return vec4(softCapHDR(col, knee, float(1.92)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = `EclipsePillarL${layerMode}`;
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 8. Pillar Distortion Cylinder (LAYER.DISTORTION Heat Shimmer)              */
/* ========================================================================== */
export function createPillarDistortionMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStrength: uniform(0)
  });

  const frag = Fn(() => {
    If(u.uStrength.lessThanEqual(0.004), () => {
      Discard();
    });

    const N = safeNorm(normalWorldGeometry);
    const V = safeNorm(cameraPosition.sub(positionWorld));
    const edge = safePow(abs(dot(N, V)), float(1.6));
    const h = clamp(uv().y, 0.0, 1.0);
    const mask = edge.mul(smoothstep(0.0, 0.08, h)).mul(smoothstep(1.0, 0.72, h));

    const nx = snoise(
      vec3(positionWorld.xz.mul(1.4), positionWorld.y.mul(1.2).sub(u.uShotTime.mul(5.2)))
    );
    const ny = snoise(
      vec3(positionWorld.xz.mul(1.4).add(9.2), positionWorld.y.mul(1.2).sub(u.uShotTime.mul(4.7)))
    );
    const disp = vec2(nx, ny).mul(mask).mul(u.uStrength);

    return vec4(disp.mul(0.5).add(0.5), 0.0, clamp(mask.mul(u.uStrength), 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'EclipsePillarDistortion';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 9. Pillar Base Eruption Starburst & Upward Light Needles                   */
/* ========================================================================== */
export function createBaseFlareMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uGlow: uniform(0.85),
    uColorCore: uniform(new Color('#ffcfc8')),
    uColorMid: uniform(new Color('#ff0e1e')),
    uColorDeep: uniform(new Color('#68000a'))
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    If(r.greaterThan(1.0), () => {
      Discard();
    });

    const ang = atan(p.y, p.x);
    const rays = safePow(
      snoise01(vec3(cos(ang).mul(5.8), sin(ang).mul(5.8), r.mul(2.8).sub(u.uShotTime.mul(4.8)))),
      float(1.75)
    );
    const ring = exp(sq(r.sub(0.36).div(0.14)).negate()).mul(0.48);
    const core = exp(r.mul(r).mul(-14.0));
    const radFade = smoothstep(1.0, 0.12, r);

    const intensity = core
      .mul(0.85)
      .add(ring.add(rays.mul(0.65)).mul(radFade))
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);
    If(intensity.lessThan(0.005), () => {
      Discard();
    });

    const col0 = mix(u.uColorDeep, u.uColorMid, smoothstep(0.06, 0.55, rays.add(ring)));
    const col = mix(col0, u.uColorCore, smoothstep(0.65, 0.99, core).mul(0.45)).mul(intensity);

    return vec4(softCapHDR(col, float(0.90), float(1.95)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'EclipseBaseFlare';
  mat.fragmentNode = frag();
  return mat;
}

export function createPillarSpikeMaterial() {
  const u = sharedUniforms({
    uOpacity: uniform(0),
    uGlow: uniform(0.78),
    uColorCore: uniform(new Color('#ffcfc8')),
    uColorMid: uniform(new Color('#ff0e1e'))
  });

  const aUv = attribute('uv', 'vec2');
  const vUv = varyingProperty('vec2', 'vSpikeUv');

  const vert = Fn((_, builder) => {
    vUv.assign(aUv);
    const instMat = getInstanceMatrix(builder);
    const worldMat = instMat ? modelWorldMatrix.mul(instMat) : modelWorldMatrix;
    return cameraProjectionMatrix
      .mul(cameraViewMatrix)
      .mul(worldMat.mul(vec4(positionGeometry, 1.0)));
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const h = clamp(vUv.y, 0.0, 1.0);
    const env = smoothstep(0.0, 0.14, h).mul(safePow(float(1.0).sub(h), float(1.35)));
    const col = mix(u.uColorMid, u.uColorCore, smoothstep(0.32, 0.04, h).mul(0.42))
      .mul(env)
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.92), float(1.85)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'EclipsePillarSpike';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 10. Local Dummy Impact Slash-Arc VFX (Razor Crimson-White Cut Flash)       */
/* ========================================================================== */
export function createSlashArcMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGlow: uniform(1.15),
    uColorCore: uniform(new Color('#ffcfc8')),
    uColorCrimson: uniform(new Color('#ff0e1e')),
    uColorDeep: uniform(new Color('#68000a'))
  });

  const aUv = attribute('uv', 'vec2');
  const aSlashData = attribute('aSlashData', 'vec4'); // x = progress (0..1), y = opacity, z = seed, w = unused

  const vUv = varyingProperty('vec2', 'vSlashUv');
  const vSlashData = varyingProperty('vec4', 'vSlashData');

  const vert = Fn((_, builder) => {
    vUv.assign(aUv);
    vSlashData.assign(aSlashData);
    const instMat = getInstanceMatrix(builder);
    const worldMat = instMat ? modelWorldMatrix.mul(instMat) : modelWorldMatrix;
    return cameraProjectionMatrix
      .mul(cameraViewMatrix)
      .mul(worldMat.mul(vec4(positionGeometry, 1.0)));
  });

  const frag = Fn(() => {
    const op = vSlashData.y;
    If(op.lessThanEqual(0.004), () => {
      Discard();
    });

    const prog = clamp(vSlashData.x, 0.0, 1.0);
    const uCoord = clamp(vUv.x, 0.0, 1.0);
    const vCoord = clamp(vUv.y, 0.0, 1.0); // 1.0 = outer razor edge

    // Rapid slash sweep from u=0 -> u=1 followed by glowing wake erosion
    const head = clamp(prog.mul(2.1), 0.0, 1.25);
    const tail = clamp(prog.sub(0.18).mul(1.45), 0.0, 1.05);
    const arcWindow = smoothstep(head.add(0.06), head.sub(0.14), uCoord).mul(
      smoothstep(tail.sub(0.08), tail.add(0.22), uCoord)
    );
    const tipTaper = smoothstep(0.0, 0.12, uCoord).mul(smoothstep(1.0, 0.88, uCoord));

    const n = snoise01(
      vec3(uCoord.mul(8.0), vCoord.mul(4.0), vSlashData.z.mul(17.0).add(u.uShotTime.mul(5.0)))
    );
    const razorEdge = smoothstep(0.80, 0.99, vCoord);
    const wake = smoothstep(0.06, 0.88, vCoord).mul(float(0.58).add(n.mul(0.48)));

    const density = razorEdge.mul(1.15).add(wake.mul(0.85)).mul(arcWindow).mul(tipTaper).mul(op);
    If(density.lessThan(0.005), () => {
      Discard();
    });

    const col0 = mix(u.uColorDeep, u.uColorCrimson, clamp(wake.mul(1.25), 0.0, 1.0));
    const col = mix(col0, u.uColorCore, clamp(razorEdge.mul(0.78), 0.0, 0.85))
      .mul(density)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);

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
  mat.name = 'EclipseSlashArc';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 11. 3D Velvet Crimson Rose Petals     */
/* ========================================================================== */
export function createPetalMaterial() {
  const u = sharedUniforms({
    uColorBase: uniform(new Color('#45000c')),
    uColorMid: uniform(new Color('#d90922')),
    uColorRim: uniform(new Color('#ff344a'))
  });

  const aUv = attribute('uv', 'vec2');
  const aPetalData = attribute('aPetalData', 'vec4'); // x = opacity, y = glow, z = seed, w = tintVar

  const vUv = varyingProperty('vec2', 'vPetalUv');
  const vWorldNormal = varyingProperty('vec3', 'vPetalWorldNormal');
  const vWorldPos = varyingProperty('vec3', 'vPetalWorldPos');
  const vPetalData = varyingProperty('vec4', 'vPetalData');

  const vert = Fn((_, builder) => {
    vUv.assign(aUv);
    vPetalData.assign(aPetalData);

    const instMat = getInstanceMatrix(builder);
    const worldMat = instMat ? modelWorldMatrix.mul(instMat) : modelWorldMatrix;
    const wp = worldMat.mul(vec4(positionGeometry, 1.0));
    vWorldPos.assign(wp.xyz);
    vWorldNormal.assign(worldMat.mul(vec4(normalGeometry, 0.0)).xyz);

    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    const op = vPetalData.x;
    If(op.lessThanEqual(0.004), () => {
      Discard();
    });

    const n0 = safeNorm(vWorldNormal);
    const N = select(frontFacing, n0, n0.negate());
    const V = safeNorm(cameraPosition.sub(vWorldPos));

    // Light from the crimson eclipse overhead and central floor sigil
    const Ltop = safeNorm(vec3(0.0, 3.2, -3.5).sub(vWorldPos));
    const Lfloor = safeNorm(vec3(0.0, 0.2, 0.0).sub(vWorldPos));

    const diffTop = abs(dot(N, Ltop)).mul(0.52).add(0.42);
    const diffFloor = abs(dot(N, Lfloor)).mul(0.34);
    const fresnel = safePow(float(1.0).sub(abs(dot(N, V))), float(2.1));

    // Subtle petal velvet sheen
    const H = safeNorm(Ltop.add(V));
    const spec = safePow(max(float(0.0), abs(dot(N, H))), float(22.0)).mul(0.32);

    // Deep velvety blood-crimson rose petals (never washed-out pink/salmon!)
    const vCoord = clamp(vUv.y, 0.0, 1.0);
    const edgeDist = abs(vUv.x.sub(0.5)).mul(2.0);
    const veins = float(0.92).add(sin(edgeDist.mul(18.0).add(vCoord.mul(6.0))).mul(0.08));

    const col0 = mix(
      u.uColorBase,
      u.uColorMid,
      smoothstep(0.08, 0.80, vCoord).mul(float(0.82).add(vPetalData.w.mul(0.25)))
    );
    const col1 = mix(
      col0,
      u.uColorRim,
      clamp(fresnel.mul(0.44).add(smoothstep(0.78, 1.0, vCoord).mul(0.20)), 0.0, 0.72)
    );
    const col = col1
      .mul(diffTop.add(diffFloor))
      .mul(veins)
      .add(u.uColorRim.mul(spec.add(fresnel.mul(0.26))).mul(vPetalData.y).mul(u.uGlobalGlow))
      // Rich crimson translucency so petals pop starkly against the pitch-black eclipse disc
      .add(u.uColorMid.mul(0.22).mul(vPetalData.y).mul(u.uGlobalGlow));

    return vec4(softCapHDR(col, float(0.92), float(1.85)), clamp(op.mul(0.96), 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'EclipseRosePetal';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 12. Analytic GPU Particles (Moon Dust, Sparks, Dummy Blood Spray & Drain)  */
/* ========================================================================== */
export function createEclipseParticleMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGlow: uniform(0.92),
    uColorSilver: uniform(new Color('#e8f2ff')),
    uColorSilverHalo: uniform(new Color('#98b8ea')),
    uColorCrimson: uniform(new Color('#ff0e1e')),
    uColorHot: uniform(new Color('#ffcfc8'))
  });

  const aCorner = attribute('aCorner', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');     // mode 0,1,2: velocity; mode 3: target point in central pillar
  const aParams = attribute('aParams', 'vec4'); // x = tStart, y = life, z = size, w = seed
  const aExtra = attribute('aExtra', 'vec4');   // x = mode (0 dust, 1 spark, 2 dummy blood spark, 3 drain orb), y = grav/swirl, z = stretch, w = colVar

  const vCorner = varyingProperty('vec2', 'vEclipsePartCorner');
  const vMode = varyingProperty('float', 'vEclipsePartMode');
  const vAge = varyingProperty('float', 'vEclipsePartAge');
  const vSeed = varyingProperty('float', 'vEclipsePartSeed');
  const vColVar = varyingProperty('float', 'vEclipsePartColVar');
  const vStretch = varyingProperty('float', 'vEclipsePartStretch');

  const vert = Fn(() => {
    vCorner.assign(aCorner);
    vMode.assign(aExtra.x);
    vSeed.assign(aParams.w);
    vColVar.assign(aExtra.w);
    vStretch.assign(aExtra.z);

    const tStart = aParams.x;
    const life = max(float(0.001), aParams.y);
    const age = u.uShotTime.sub(tStart).div(life);
    vAge.assign(age);

    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(age.greaterThan(0.0).and(age.lessThan(1.0)), () => {
      const dt = u.uShotTime.sub(tStart);
      const localPos = aStart.toVar();
      const instVel = aVel.toVar();
      const size = aParams.z.toVar();
      const mode = aExtra.x;

      If(mode.lessThan(0.5), () => {
        // Mode 0: Sparkling Silver Moon Dust
        const phase = aParams.w.mul(6.28318).add(dt.mul(float(1.4).add(aExtra.w.mul(1.2))));
        const driftAmp = aExtra.y;
        const px = aStart.x.add(aVel.x.mul(dt)).add(sin(phase).mul(driftAmp));
        const py = max(float(0.06), aStart.y.add(aVel.y.mul(dt)).sub(float(0.16).mul(dt).mul(dt)));
        const pz = aStart.z.add(aVel.z.mul(dt)).add(cos(phase.mul(0.85)).mul(driftAmp));
        localPos.assign(vec3(px, py, pz));
        instVel.assign(vec3(0.0, 1.0, 0.0));
        size.mulAssign(smoothstep(0.0, 0.14, age).mul(smoothstep(1.0, 0.58, age)));
      })
        .ElseIf(mode.lessThan(1.5), () => {
          // Mode 1: Crimson Blade & Pillar Rising Sparks (velocity-stretched fiery needles)
          const drag = float(0.72);
          const expD = exp(drag.negate().mul(dt));
          const eDrag = float(1.0).sub(expD).div(drag);
          const grav = aExtra.y;
          const swirl = sin(dt.mul(4.5).add(aParams.w.mul(12.0))).mul(0.35);
          const baseP = aStart.add(aVel.mul(eDrag));
          const px = baseP.x.add(swirl.mul(dt).mul(0.25));
          const py = max(float(0.04), baseP.y.add(float(0.5).mul(grav).mul(dt).mul(dt)));
          localPos.assign(vec3(px, py, baseP.z));
          instVel.assign(aVel.mul(expD).add(vec3(0.0, grav.mul(dt), 0.0)));
          size.mulAssign(smoothstep(0.0, 0.08, age).mul(smoothstep(1.0, 0.45, age)));
        })
        .ElseIf(mode.lessThan(2.5), () => {
          // Mode 2: Local Dummy Blood-Red Spark Spray (visceral brisk ballistic spray on slash!)
          const grav = aExtra.y;
          const baseP = aStart.add(aVel.mul(dt));
          const py = max(float(0.05), baseP.y.add(float(0.5).mul(grav).mul(dt).mul(dt)));
          localPos.assign(vec3(baseP.x, py, baseP.z));
          instVel.assign(aVel.add(vec3(0.0, grav.mul(dt), 0.0)));
          size.mulAssign(smoothstep(0.0, 0.06, age).mul(smoothstep(1.0, 0.35, age)));
        })
        .Else(() => {
          // Mode 3: Life-Drain Crimson Motes pulled from dummy torso (aStart) into central pillar (aVel)!
          const ease = safePow(age, float(1.38));
          const midArc = mix(aStart, aVel, ease);
          const sinPi = sin(age.mul(3.1415926));
          const arcLift = sinPi.mul(float(0.42).add(aExtra.w.mul(0.35)));
          const wave = sin(age.mul(9.5).add(aParams.w.mul(18.0))).mul(0.16).mul(sinPi);
          const toCenter = aVel.sub(aStart);
          const perp = safeNorm(cross(vec3(0.0, 1.0, 0.0), toCenter));
          localPos.assign(midArc.add(vec3(0.0, arcLift, 0.0)).add(perp.mul(wave)));
          instVel.assign(safeNorm(toCenter).add(vec3(0.0, cos(age.mul(3.1415926)).mul(0.35), 0.0)));
          size.mulAssign(smoothstep(0.0, 0.14, age).mul(smoothstep(1.0, 0.78, age)));
        });

      const wp = modelWorldMatrix.mul(vec4(localPos, 1.0)).xyz;
      const toCam = safeNorm(cameraPosition.sub(wp));
      const camRight0 = safeNorm(cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
      const camUp = safeNorm(cross(toCam, camRight0));
      const camRight = safeNorm(cross(camUp, toCam));

      const rightAx = camRight.toVar();
      const upAx = camUp.toVar();
      const wScale = size.toVar();
      const hScale = size.toVar();

      If(mode.greaterThanEqual(0.5).and(aExtra.z.greaterThan(1.05)), () => {
        // Velocity-aligned streak axis in screen plane
        const velW = modelWorldMatrix.mul(vec4(instVel, 0.0)).xyz;
        const proj = velW.sub(toCam.mul(dot(velW, toCam)));
        const pLen = length(proj);
        If(pLen.greaterThan(1e-3), () => {
          const newUp = proj.div(max(pLen, float(1e-5))).toVar();
          upAx.assign(newUp);
          rightAx.assign(safeNorm(cross(newUp, toCam)));
          hScale.assign(size.mul(aExtra.z));
        });
      });

      const finalW = wp
        .add(rightAx.mul(aCorner.x.mul(wScale)))
        .add(upAx.mul(aCorner.y.mul(hScale)));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(finalW, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAge.lessThanEqual(0.0).or(vAge.greaterThanEqual(1.0)), () => {
      Discard();
    });

    const r = length(vCorner);
    If(r.greaterThan(1.0), () => {
      Discard();
    });

    const col = vec3(0.0).toVar();

    If(vMode.lessThan(0.5), () => {
      // Twinkling Silver Moon Dust (crisp tiny pinpoint star sparkles + delicate crimson dust motes!)
      const twinkle = float(0.50).add(
        sin(u.uShotTime.mul(float(7.5).add(vColVar.mul(6.5))).add(vSeed.mul(42.0))).mul(0.50)
      );
      const core = exp(r.mul(r).mul(-18.0));
      const starCross = exp(abs(vCorner.x).mul(-11.5))
        .mul(exp(abs(vCorner.y).mul(-3.2)))
        .add(exp(abs(vCorner.y).mul(-11.5)).mul(exp(abs(vCorner.x).mul(-3.2))));
      const halo = exp(r.mul(r).mul(-4.5)).mul(0.22);

      const mask = core.mul(1.25).add(starCross.mul(0.54)).add(halo).mul(twinkle);
      // 72% crisp silver-white moon dust, 28% saturated crimson embers
      const silverTint = mix(
        u.uColorSilverHalo,
        u.uColorSilver,
        clamp(core.add(starCross.mul(0.45)), 0.0, 1.0)
      );
      const crimsonTint = mix(u.uColorCrimson, u.uColorHot, clamp(core.mul(0.35), 0.0, 0.40));
      const tint = select(vColVar.lessThan(0.72), silverTint, crimsonTint);
      col.assign(tint.mul(mask).mul(1.08));
    })
      .ElseIf(vMode.lessThan(1.5), () => {
        // Crimson Blade & Pillar Sparks (saturated vivid blood-crimson needles!)
        const core = exp(
          vCorner.x.mul(vCorner.x).mul(-13.0).sub(vCorner.y.mul(vCorner.y).mul(3.2))
        );
        const glow = exp(r.mul(r).mul(-3.8)).mul(0.42);
        const tint = mix(
          u.uColorCrimson,
          u.uColorHot,
          clamp(core.mul(0.42).add(vColVar.mul(0.08)), 0.0, 0.52)
        );
        col.assign(tint.mul(core.mul(1.18).add(glow)));
      })
      .ElseIf(vMode.lessThan(2.5), () => {
        // Local Dummy Blood-Red Spark Spray (saturated vivid crimson!)
        const core = exp(
          vCorner.x.mul(vCorner.x).mul(-11.0).sub(vCorner.y.mul(vCorner.y).mul(2.8))
        );
        const glow = exp(r.mul(r).mul(-3.4)).mul(0.48);
        const tint = mix(u.uColorCrimson, u.uColorHot, clamp(core.mul(0.36), 0.0, 0.45));
        col.assign(tint.mul(core.mul(1.25).add(glow)));
      })
      .Else(() => {
        // Life-Drain Crimson Orbs flowing into pillar
        const core = exp(
          vCorner.x.mul(vCorner.x).mul(-11.0).sub(vCorner.y.mul(vCorner.y).mul(2.8))
        );
        const glow = exp(r.mul(r).mul(-3.4)).mul(0.44);
        const tint = mix(u.uColorCrimson, u.uColorHot, clamp(core.mul(0.28), 0.0, 0.36));
        col.assign(tint.mul(core.mul(1.05).add(glow)));
      });

    const finalCol = col.mul(u.uGlow).mul(u.uGlobalGlow);
    If(max(finalCol.r, max(finalCol.g, finalCol.b)).lessThan(0.004), () => {
      Discard();
    });

    return vec4(softCapHDR(finalCol, float(0.96), float(1.85)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'EclipseParticles';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}
