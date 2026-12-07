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
  fract,
  fwidth,
  length,
  max,
  min,
  mix,
  select,
  sin,
  smoothstep,
  sqrt,
  step
} from 'three/tsl';
import { snoise } from '../../../shaders/tsl/noise.js';
import {
  createVfxNodeMaterial,
  safeNorm,
  safePow,
  softCapHDR
} from '../../../shaders/tsl/common.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';

/** Exact 1:1 TSL port of `SAFE_GLSL.gHash11` (immutable intermediates). */
const gHash11 = Fn(([p_in]) => {
  const p0 = fract(float(p_in).mul(0.1031)).toVar();
  const p1 = p0.mul(p0.add(33.33)).toVar();
  const p2 = p1.mul(p1.add(p1));
  return fract(p2);
});

/** Exact 1:1 TSL port of `SAFE_GLSL.gHash21` (immutable intermediates). */
const gHash21 = Fn(([p_in]) => {
  const p0 = fract(vec3(p_in.x, p_in.y, p_in.x).mul(0.1031)).toVar();
  const d = dot(p0, p0.yzx.add(33.33)).toVar();
  const p1 = p0.add(d).toVar();
  return fract(p1.x.add(p1.y).mul(p1.z));
});

/** Descending smoothstep helper `1 - smoothstep(low, high, x)` (WGSL-safe). */
const smoothstepDesc = (high, low, x) => float(1.0).sub(smoothstep(low, high, x));

/* ========================================================================== */
/* 1. Holographic Neon Wireframe Cube (Primary Cyan + Chromatic Magenta Ghost)*/
/* ========================================================================== */
export function createWireframeCubeMaterial(isGhost = false) {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uGlow: uniform(isGhost ? 0.92 : 1.24),
    uGlitchJitter: uniform(0),
    uHotBoost: uniform(0),
    uColorCore: uniform(new Color(isGhost ? '#ffd6fb' : '#dcffff')),
    uColorEdge: uniform(new Color(isGhost ? '#ff1ee0' : '#14f0ff')),
    uColorDeep: uniform(new Color(isGhost ? '#74008c' : '#006896')),
    uDefaultDeep: uniform(new Color(isGhost ? '#74008c' : '#006896'))
  });

  const aEdgePhase = attribute('aEdgePhase', 'float');
  const pfx = isGhost ? 'vWireGhost' : 'vWireCube';
  const vWorldNormal = varyingProperty('vec3', `${pfx}WorldNormal`);
  const vWorldPos = varyingProperty('vec3', `${pfx}WorldPos`);
  const vPhase = varyingProperty('float', `${pfx}Phase`);

  const vert = Fn(() => {
    vPhase.assign(aEdgePhase);
    const pos = positionGeometry.toVar();

    // Quantized digital slice jitter during corruption buildup
    If(u.uGlitchJitter.greaterThan(0.002), () => {
      const slice = floor(pos.y.add(0.5).mul(6.0)).toVar();
      const tick = floor(u.uShotTime.mul(18.0)).toVar();
      const h = gHash21(vec2(slice, tick));
      If(h.greaterThan(0.72), () => {
        pos.x.addAssign(
          gHash21(vec2(slice.add(9.1), tick)).sub(0.5).mul(0.24).mul(u.uGlitchJitter)
        );
        pos.z.addAssign(
          gHash21(vec2(slice.add(4.7), tick)).sub(0.5).mul(0.24).mul(u.uGlitchJitter)
        );
      });
    });

    const wp = modelWorldMatrix.mul(vec4(pos, 1.0)).toVar();
    vWorldPos.assign(wp.xyz);
    vWorldNormal.assign(modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz);
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const N = safeNorm(vWorldNormal);
    const V = safeNorm(cameraPosition.sub(vWorldPos));
    const facing = clamp(abs(dot(N, V)), 0.0, 1.0).toVar();

    // Saturated neon body + razor-thin bright core spine (never blows out to white!)
    const pulse = float(0.85).add(sin(vPhase.mul(12.0).sub(u.uShotTime.mul(11.0))).mul(0.20));
    const flicker = float(0.90).add(
      step(0.18, gHash11(floor(u.uShotTime.mul(22.0)).add(floor(vPhase.mul(4.0))))).mul(0.10)
    );
    const coreMix = smoothstep(0.62, 0.98, facing).mul(float(0.34).add(u.uHotBoost.mul(0.16)));

    const deepDelta = u.uColorDeep.sub(u.uDefaultDeep);
    const edgeTint = max(
      u.uColorEdge.add(deepDelta.mul(float(0.45).add(float(0.55).mul(float(1.0).sub(facing))))),
      vec3(0.0)
    );
    const col = mix(edgeTint, u.uColorCore, clamp(coreMix, 0.0, 0.48))
      .mul(float(0.72).add(facing.mul(0.42)))
      .mul(pulse)
      .mul(flicker)
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(0.96), float(1.55)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = isGhost ? 'GlitchWireframeGhostCube' : 'GlitchWireframeCube';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2. Translucent Holographic Scanline Cube Faces                   */
/* ========================================================================== */
export function createHoloCubeFaceMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uGlow: uniform(0.72),
    uCorruption: uniform(0),
    uColorCyan: uniform(new Color('#14f0ff')),
    uColorMagenta: uniform(new Color('#ff1ee0'))
  });

  const aUv = attribute('uv', 'vec2');
  const vUv = varyingProperty('vec2', 'vHoloFaceUv');
  const vWorldPos = varyingProperty('vec3', 'vHoloFaceWorldPos');
  const vWorldNormal = varyingProperty('vec3', 'vHoloFaceWorldNormal');

  const vert = Fn(() => {
    vUv.assign(aUv);
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1.0)).toVar();
    vWorldPos.assign(wp.xyz);
    vWorldNormal.assign(modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz);
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const N = safeNorm(vWorldNormal);
    const V = safeNorm(cameraPosition.sub(vWorldPos));
    const ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
    const fres = safePow(float(1.0).sub(ndv), float(2.2));

    // Horizontal holographic scanlines + fine internal digital grid
    const scan = float(0.55).add(sin(vUv.y.mul(88.0).sub(u.uShotTime.mul(16.0))).mul(0.45));
    const edgeDist = max(abs(vUv.x.sub(0.5)), abs(vUv.y.sub(0.5))).mul(2.0);
    const edgeRim = smoothstep(0.74, 0.99, edgeDist);

    const cell = floor(vUv.mul(8.0)).toVar();
    const tick = floor(u.uShotTime.mul(12.0)).toVar();
    const cellFlicker = step(
      float(0.76).sub(u.uCorruption.mul(0.25)),
      gHash21(cell.add(vec2(tick.mul(0.13), tick.mul(0.37))))
    );
    const isMag = step(0.55, gHash21(cell.add(vec2(3.7, tick.mul(0.21))))).mul(u.uCorruption);

    const baseCol = mix(u.uColorCyan, u.uColorMagenta, isMag.mul(0.85));
    const fill = float(0.09)
      .add(fres.mul(0.32))
      .add(edgeRim.mul(0.45))
      .add(cellFlicker.mul(0.26).mul(u.uCorruption))
      .mul(scan);
    const col = baseCol.mul(fill).mul(u.uOpacity).mul(u.uGlow).mul(u.uGlobalGlow).toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.003), () => {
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
  mat.name = 'GlitchHoloCubeFace';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 3. Sky Vertical Data Beams (Magenta Framing Beams + Cyan Core Stream)      */
/*    Y-axis cylindrical billboards so beams read crisp from all 360°         */
/* ========================================================================== */
export function createDataBeamMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uBeamProgress: uniform(0),
    uOpacity: uniform(0),
    uGlow: uniform(1.15),
    uColorCyan: uniform(new Color('#14f0ff')),
    uColorCyanCore: uniform(new Color('#dcffff')),
    uColorMagenta: uniform(new Color('#ff1ee0')),
    uColorMagentaCore: uniform(new Color('#ffd6fb'))
  });

  const aUv = attribute('uv', 'vec2');
  const aDataA = attribute('aDataA', 'vec4'); // (x, z, width, colorMix: 0=cyan, 1=magenta)
  const aDataB = attribute('aDataB', 'vec4'); // (yBottom, yTop, phase, delay)
  const aDataC = attribute('aDataC', 'vec4'); // (intensity, scrollSpd, unused, unused)

  const vUv = varyingProperty('vec2', 'vBeamUv');
  const vColorMix = varyingProperty('float', 'vBeamColorMix');
  const vAlpha = varyingProperty('float', 'vBeamAlpha');
  const vPhase = varyingProperty('float', 'vBeamPhase');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vColorMix.assign(aDataA.w);
    vPhase.assign(aDataB.z);

    const yBot = aDataB.x;
    const yTop = aDataB.y;
    // Beams descend smoothly from sky into the dropping cube
    const reach = clamp(
      u.uBeamProgress.sub(aDataB.w).div(max(float(1.0).sub(aDataB.w), float(0.15))),
      0.0,
      1.0
    ).toVar();
    const curBot = mix(yTop, yBot, smoothstep(0.0, 1.0, reach));
    const yPos = mix(curBot, yTop, positionGeometry.y);

    const baseW = modelWorldMatrix.mul(vec4(aDataA.x, yPos, aDataA.y, 1.0)).xyz.toVar();
    const toCamXZ = vec3(cameraPosition.x.sub(baseW.x), 0.0, cameraPosition.z.sub(baseW.z));
    const rightAxis = safeNorm(cross(vec3(0.0, 1.0, 0.0), safeNorm(toCamXZ)));

    const wp = baseW.add(rightAxis.mul(positionGeometry.x.mul(aDataA.z)));
    vAlpha.assign(aDataC.x.mul(smoothstep(0.0, 0.08, reach)));

    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  });

  const frag = Fn(() => {
    const alpha = vAlpha.mul(u.uOpacity).toVar();
    If(alpha.lessThanEqual(0.004), () => {
      Discard();
    });

    const cx = abs(vUv.x.sub(0.5)).mul(2.0).toVar();
    const cx2 = cx.mul(cx).toVar();
    const core = exp(cx2.mul(-18.0)).toVar();
    const halo = exp(cx2.mul(-3.8)).mul(0.48);

    // Vertical packet streaming downward
    const stream = float(0.72).add(
      sin(vUv.y.mul(28.0).add(u.uShotTime.mul(18.0)).add(vPhase.mul(6.28))).mul(0.28)
    );
    const ends = smoothstep(0.0, 0.07, vUv.y).mul(smoothstepDesc(1.0, 0.88, vUv.y));

    const edgeC = mix(u.uColorCyan, u.uColorMagenta, vColorMix);
    const coreC = mix(u.uColorCyanCore, u.uColorMagentaCore, vColorMix);
    const col = mix(edgeC, coreC, clamp(core.mul(0.42), 0.0, 0.46))
      .mul(core.mul(0.92).add(halo.mul(0.65)))
      .mul(stream)
      .mul(ends)
      .mul(alpha)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.003), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.98), float(1.55)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'GlitchDataBeam';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 4. Cube Impact Floor Digital Splash & Corruption Halo            */
/* ========================================================================== */
export function createFloorImpactMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uRadius: uniform(1.6),
    uOpacity: uniform(0),
    uGlow: uniform(1.0),
    uColorCyan: uniform(new Color('#14f0ff')),
    uColorCyanCore: uniform(new Color('#dcffff')),
    uColorMagenta: uniform(new Color('#ff1ee0'))
  });

  const vLocalXZ = varying(positionGeometry.xz, 'vFloorImpactLocalXZ');

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const r = length(vLocalXZ).toVar();
    If(r.greaterThan(u.uRadius.mul(1.65)), () => {
      Discard();
    });

    const ang = atan(vLocalXZ.y, vLocalXZ.x);
    const ringDist = r.sub(u.uRadius).toVar();
    const ringDist2 = ringDist.mul(ringDist).toVar();
    const wCore = max(float(0.14), u.uRadius.mul(0.09)).toVar();
    const wGlow = max(float(0.36), u.uRadius.mul(0.24)).toVar();
    const ringCore = exp(ringDist2.negate().div(wCore.mul(wCore))).toVar();
    const ringGlow = exp(ringDist2.negate().div(wGlow.mul(wGlow))).mul(0.36);

    // Digital segmented arc notches + subtle digital tile blocks inside splash
    const seg = float(0.65).add(sin(ang.mul(12.0).add(u.uShotTime.mul(6.0))).mul(0.35));
    const wIn = max(float(0.75), u.uRadius.mul(0.55)).toVar();
    const innerGlow = exp(r.mul(r).negate().div(wIn.mul(wIn))).mul(0.28);

    const cell = floor(vLocalXZ.mul(2.5)).toVar();
    const tick = floor(u.uShotTime.mul(11.0)).toVar();
    const cellOn = step(0.76, gHash21(cell.add(vec2(tick.mul(0.19), tick.mul(0.43)))));
    const cellLo = u.uRadius.mul(0.25).toVar();
    const cellHi = max(u.uRadius.mul(1.15), cellLo.add(1e-4));
    const cellMask = smoothstepDesc(cellHi, cellLo, r).mul(cellOn).mul(0.45);
    const isMag = step(0.58, gHash21(cell.add(vec2(7.1, tick.mul(0.13)))));

    const col = mix(u.uColorCyan, u.uColorCyanCore, clamp(ringCore.mul(0.72), 0.0, 0.85))
      .mul(ringCore.mul(1.05).add(ringGlow))
      .mul(seg)
      .add(mix(u.uColorCyan, u.uColorMagenta, float(0.42)).mul(innerGlow))
      .add(mix(u.uColorCyan, u.uColorMagenta, isMag).mul(cellMask))
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.003), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.12), float(1.45)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'GlitchFloorImpact';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 5. Instanced 3D Glitch Voxel Cubes (Floor Lift, Sphere, Explosion, Dummy)  */
/*    Dark obsidian body + glowing neon cyan/magenta/mint top & wireframe rim */
/* ========================================================================== */
export function createVoxelCubeMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGlow: uniform(1.15),
    uColorDark: uniform(new Color('#0b101e')),
    uColorCyan: uniform(new Color('#14f0ff')),
    uColorCyanDeep: uniform(new Color('#006896')),
    uDefaultCyanDeep: uniform(new Color('#006896')),
    uColorMagenta: uniform(new Color('#ff1ee0')),
    uColorMagentaDeep: uniform(new Color('#74008c')),
    uDefaultMagentaDeep: uniform(new Color('#74008c')),
    uColorMint: uniform(new Color('#24ff8a'))
  });

  const aVoxelData = attribute('aVoxelData', 'vec4'); // (colorMix; emissiveBoost; faceMode; seed)
  const vLocalNormal = varying(normalGeometry, 'vVoxelLocalNormal');
  const vVoxelData = varying(aVoxelData, 'vVoxelData');

  const frag = Fn(() => {
    const vUv = uv();
    const cMix = vVoxelData.x;
    const eBoost = vVoxelData.y;
    const allLit = vVoxelData.z;
    const seed = vVoxelData.w;

    // Choose saturated neon accent: cyan (<0.42), magenta (0.42..0.82), mint-green (>0.82)
    const neonCol = select(
      cMix.lessThan(0.42),
      u.uColorCyan,
      select(cMix.lessThan(0.82), u.uColorMagenta, u.uColorMint)
    ).toVar();
    const deepDelta = select(
      cMix.lessThan(0.42),
      u.uColorCyanDeep.sub(u.uDefaultCyanDeep),
      select(cMix.lessThan(0.82), u.uColorMagentaDeep.sub(u.uDefaultMagentaDeep), vec3(0.0))
    ).toVar();

    const N = safeNorm(normalWorldGeometry).toVar();
    const V = safeNorm(cameraPosition.sub(positionWorld)).toVar();
    const ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
    const fres = safePow(float(1.0).sub(ndv), float(2.5)).toVar();

    // Crisp neon bevel wireframe hugging all 12 cube edges
    const edgeUV = abs(vUv.sub(0.5)).mul(2.0);
    const edgeMax = max(edgeUV.x, edgeUV.y).toVar();
    const edgeMask = smoothstep(0.80, 0.96, edgeMax);

    // Top face (and optional one side face based on seed) glows bright neon while other sides stay dark obsidian!
    const isTop = smoothstep(0.45, 0.85, vLocalNormal.y);
    const isHotSide = step(0.65, seed).mul(smoothstep(0.45, 0.85, abs(vLocalNormal.z)));
    const litFace = clamp(max(isTop, max(isHotSide.mul(0.72), allLit)), 0.0, 1.0).toVar();

    // Subtle holographic pixel-grid / scanline modulation on lit faces
    const scan = float(0.84).add(
      sin(vUv.y.mul(14.0).add(seed.mul(19.0)).sub(u.uShotTime.mul(10.0))).mul(0.16)
    );
    const innerGrad = smoothstepDesc(0.98, 0.12, edgeMax).toVar();

    // Simple dark obsidian/stone lighting on unlit faces for punchy high-contrast silhouettes!
    const keyLightDir = safeNorm(vec3(0.35, 0.85, 0.45));
    const keyLight = float(0.28).add(clamp(dot(N, keyLightDir), 0.0, 1.0).mul(0.52));
    const darkBase = max(
      u.uColorDark
        .mul(float(0.55).add(keyLight.mul(0.72)))
        .add(neonCol.mul(fres.mul(0.14)))
        .add(deepDelta.mul(float(0.35).add(fres.mul(0.65)))),
      vec3(0.0)
    ).toVar();

    // Saturated neon top face + crisp bevel edges (minimal white-mix so cubes stay neon!)
    const shadeNeon = max(
      neonCol.add(deepDelta.mul(float(0.75).mul(float(1.0).sub(innerGrad.mul(0.5))))),
      vec3(0.0)
    );
    const hotCore = mix(neonCol, vec3(0.92, 0.98, 1.0), innerGrad.mul(0.14));
    const emissive = shadeNeon
      .mul(edgeMask.mul(0.78).add(litFace.mul(0.76).mul(scan)))
      .add(hotCore.mul(litFace.mul(0.18)))
      .mul(eBoost)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow);

    const col = mix(darkBase, darkBase.mul(0.18), litFace.mul(0.80)).add(emissive);
    return vec4(softCapHDR(col, float(0.96), float(1.65)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: false,
    depthWrite: true,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'GlitchVoxelCube';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 6. Falling Columns of Neon Abstract Pixel Glyphs                 */
/*    Strictly procedural 5x7 blocky pixel patterns — ZERO readable text!     */
/* ========================================================================== */
const evalAbstractPixelGlyph = Fn(([cellUv, glyphId]) => {
  const res = float(0.0).toVar();
  const inBounds = cellUv.x
    .greaterThanEqual(0.10)
    .and(cellUv.x.lessThanEqual(0.90))
    .and(cellUv.y.greaterThanEqual(0.12))
    .and(cellUv.y.lessThanEqual(0.88));

  If(inBounds, () => {
    const g = cellUv.sub(vec2(0.10, 0.12)).div(vec2(0.80, 0.76));
    const gScaled = g.mul(vec2(4.0, 6.0)).toVar();
    const px = floor(gScaled).toVar();
    const sub = fract(gScaled).toVar();

    // Slight crisp pixel gap so each pixel block reads sharp
    const pxEdge = step(0.10, sub.x)
      .mul(step(sub.x, 0.90))
      .mul(step(0.10, sub.y))
      .mul(step(sub.y, 0.90));

    // Mirror X on ~50% of glyphs for sleek alien-digital symmetry (never readable letters!)
    const sym = step(0.45, gHash11(glyphId.mul(1.73)));
    const mx = mix(px.x, min(px.x, float(3.0).sub(px.x)), sym).toVar();

    // Combine structural border bars + sparse digital pixel bits
    const hBit = gHash21(vec2(mx.add(glyphId.mul(7.1)), px.y.add(glyphId.mul(13.3))));
    const barRow = step(0.68, gHash11(px.y.mul(3.1).add(glyphId.mul(5.7))));
    const barCol = step(0.72, gHash11(mx.mul(4.3).add(glyphId.mul(9.1))));
    const bitOn = step(0.44, max(hBit, max(barRow.mul(0.82), barCol.mul(0.78))));

    // Knock out center occasionally for hollow digital frame motifs
    const hollow = step(0.60, gHash11(glyphId.mul(11.9)))
      .mul(step(0.5, px.x))
      .mul(step(px.x, 2.5))
      .mul(step(1.5, px.y))
      .mul(step(px.y, 4.5));

    res.assign(clamp(bitOn.sub(hollow), 0.0, 1.0).mul(pxEdge));
  });

  return res;
});

export function createPixelGlyphMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGlow: uniform(1.18),
    uColorCyan: uniform(new Color('#14f0ff')),
    uColorCyanCore: uniform(new Color('#dcffff')),
    uColorMagenta: uniform(new Color('#ff1ee0')),
    uColorMagentaCore: uniform(new Color('#ffd6fb'))
  });

  const aUv = attribute('uv', 'vec2');
  const aDataA = attribute('aDataA', 'vec4'); // (x, z, width, height)
  const aDataB = attribute('aDataB', 'vec4'); // (yBase, fallSpeed, tStart, tEnd)
  const aDataC = attribute('aDataC', 'vec4'); // (seed, colorMix: 0=cyan 1=magenta, density, glowMul)

  const vUv = varyingProperty('vec2', 'vGlyphUv');
  const vColMeta = varyingProperty('vec4', 'vGlyphColMeta');
  const vFallOffset = varyingProperty('float', 'vGlyphFallOffset');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vColMeta.assign(vec4(0.0));
    vFallOffset.assign(0.0);
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    const tStart = aDataB.z;
    const tEnd = aDataB.w;
    const fadeIn = smoothstep(tStart, tStart.add(0.28), u.uShotTime);
    const fadeOut = float(1.0).sub(smoothstep(tEnd.sub(0.38), tEnd, u.uShotTime));
    const colAlpha = fadeIn.mul(fadeOut).mul(aDataC.w).toVar();

    If(colAlpha.greaterThan(0.004), () => {
      // Column drops smoothly from sky downward while glyphs also scroll inside it
      const age = max(float(0.0), u.uShotTime.sub(tStart)).toVar();
      const dropFrac = smoothstep(0.0, 0.72, age);
      const yBot = mix(aDataB.x.add(aDataA.w.mul(0.85)), aDataB.x, dropFrac);
      const yPos = yBot.add(positionGeometry.y.mul(aDataA.w));

      const centerW = modelWorldMatrix.mul(vec4(aDataA.x, yPos, aDataA.y, 1.0)).xyz.toVar();
      const toCamXZ = vec3(cameraPosition.x.sub(centerW.x), 0.0, cameraPosition.z.sub(centerW.z));
      const rightAxis = safeNorm(cross(vec3(0.0, 1.0, 0.0), safeNorm(toCamXZ)));

      const wp = centerW.add(rightAxis.mul(positionGeometry.x.mul(aDataA.z)));
      vColMeta.assign(vec4(aDataC.x, aDataC.y, aDataC.z, colAlpha));
      vFallOffset.assign(age.mul(aDataB.y));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    const alpha = vColMeta.w;
    If(alpha.lessThanEqual(0.004), () => {
      Discard();
    });

    const seed = vColMeta.x;
    const colorMix = vColMeta.y;
    const density = vColMeta.z;

    // Stack 11 abstract pixel glyphs vertically, scrolling straight downward
    const scrolledY = vUv.y.mul(11.0).add(vFallOffset).toVar();
    const rowId = floor(scrolledY).toVar();
    const cellUv = vec2(vUv.x, fract(scrolledY));

    // Quantized digital refresh so individual glyphs mutate crisply in steps
    const tick = floor(u.uShotTime.mul(7.5).add(rowId.mul(0.37)).add(seed.mul(19.0)));
    const cellAlive = step(float(1.0).sub(density), gHash21(vec2(rowId, seed.mul(37.0))));

    // Falling rain head wave inside each column
    const wavePhase = fract(vUv.y.mul(0.85).add(vFallOffset.mul(0.14)).add(seed)).toVar();
    const headBoost = smoothstep(0.0, 0.14, wavePhase)
      .mul(smoothstepDesc(0.88, 0.05, wavePhase))
      .toVar();
    If(cellAlive.lessThan(0.5).or(headBoost.lessThan(0.06)), () => {
      Discard();
    });

    const glyphId = floor(gHash21(vec2(rowId, tick)).mul(64.0)).add(seed.mul(17.0));
    const mask = evalAbstractPixelGlyph(cellUv, glyphId).toVar();
    If(mask.lessThan(0.05), () => {
      Discard();
    });

    // Soft vertical column edges
    const vEdge = smoothstep(0.0, 0.10, vUv.y).mul(smoothstepDesc(1.0, 0.86, vUv.y));
    const flick = float(0.78).add(
      step(0.15, gHash21(vec2(rowId.add(3.0), floor(u.uShotTime.mul(16.0))))).mul(0.22)
    );

    const edgeC = mix(u.uColorCyan, u.uColorMagenta, colorMix);
    const coreC = mix(u.uColorCyanCore, u.uColorMagentaCore, colorMix);
    const isLead = smoothstepDesc(0.24, 0.03, wavePhase);
    const col = mix(edgeC, coreC, isLead.mul(0.36))
      .mul(mask)
      .mul(float(0.45).add(headBoost.mul(0.88)))
      .mul(vEdge)
      .mul(flick)
      .mul(alpha)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.02), float(1.5)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'GlitchPixelGlyph';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 7. RGB-Split / Datamosh 3D Glitch Tear Slabs       */
/* ========================================================================== */
export function createGlitchSlabMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGlow: uniform(1.05),
    uColorCyan: uniform(new Color('#14f0ff')),
    uColorMagenta: uniform(new Color('#ff1ee0')),
    uColorGold: uniform(new Color('#ffca58'))
  });

  const aUv = attribute('uv', 'vec2');
  const aDataA = attribute('aDataA', 'vec4'); // (x, y, z, width)
  const aDataB = attribute('aDataB', 'vec4'); // (height, tStart, tEnd, seed)
  const aDataC = attribute('aDataC', 'vec4'); // (jitterAmp, rateHz, colorBias, intensity)

  const vUv = varyingProperty('vec2', 'vSlabUv');
  const vSeed = varyingProperty('float', 'vSlabSeed');
  const vAlpha = varyingProperty('float', 'vSlabAlpha');
  const vColorBias = varyingProperty('float', 'vSlabColorBias');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vSeed.assign(aDataB.w);
    vColorBias.assign(aDataC.z);
    vAlpha.assign(0.0);
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    const t0 = aDataB.y;
    const t1 = aDataB.z;
    const env = smoothstep(t0, t0.add(0.06), u.uShotTime).mul(
      float(1.0).sub(smoothstep(t1.sub(0.12), t1, u.uShotTime))
    );

    // Quantized stepped glitch burst flicker
    const tick = floor(u.uShotTime.mul(aDataC.y).add(aDataB.w.mul(29.0))).toVar();
    const burstOn = step(0.36, gHash11(tick.mul(1.37).add(aDataB.w.mul(13.0))));
    const alpha = env.mul(burstOn).mul(aDataC.w).toVar();

    If(alpha.greaterThan(0.004), () => {
      const dx = gHash11(tick.mul(2.13).add(aDataB.w.mul(7.0))).sub(0.5).mul(2.0).mul(aDataC.x);
      const dy = gHash11(tick.mul(3.71).add(aDataB.w.mul(11.0))).sub(0.5).mul(0.45).mul(aDataC.x);

      const centerW = modelWorldMatrix
        .mul(vec4(aDataA.x, aDataA.y.add(dy), aDataA.z, 1.0))
        .xyz.toVar();
      const toCamXZ = vec3(cameraPosition.x.sub(centerW.x), 0.0, cameraPosition.z.sub(centerW.z));
      const rightAxis = safeNorm(cross(vec3(0.0, 1.0, 0.0), safeNorm(toCamXZ)));

      const wp = centerW
        .add(rightAxis.mul(dx.add(positionGeometry.x.mul(aDataA.w))))
        .add(vec3(0.0, positionGeometry.y.mul(aDataB.x), 0.0));
      vAlpha.assign(alpha);
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.004), () => {
      Discard();
    });

    const tick = floor(u.uShotTime.mul(15.0).add(vSeed.mul(23.0))).toVar();
    const bandY = floor(vUv.y.mul(4.0)).toVar();
    const shift = gHash21(vec2(bandY, tick)).sub(0.5).mul(0.16).toVar();

    // Stepped RGB-split horizontal datamosh segments
    const uC = vUv.x.add(shift).sub(0.035).toVar();
    const uM = vUv.x.add(shift).add(0.035).toVar();
    const uG = vUv.x.add(shift).toVar();

    const segC = step(0.42, gHash21(vec2(floor(uC.mul(9.0)), bandY.add(tick.mul(0.3)))))
      .mul(smoothstep(0.0, 0.08, uC))
      .mul(smoothstepDesc(1.0, 0.92, uC));
    const segM = step(0.42, gHash21(vec2(floor(uM.mul(9.0)), bandY.add(tick.mul(0.3)))))
      .mul(smoothstep(0.0, 0.08, uM))
      .mul(smoothstepDesc(1.0, 0.92, uM));
    const segG = step(0.68, gHash21(vec2(floor(uG.mul(14.0)), bandY.add(tick.mul(0.7)))))
      .mul(smoothstep(0.0, 0.08, uG))
      .mul(smoothstepDesc(1.0, 0.92, uG));

    const scan = float(0.65).add(step(0.35, fract(vUv.y.mul(12.0))).mul(0.35));
    const yEdge = smoothstep(0.0, 0.16, vUv.y).mul(smoothstepDesc(1.0, 0.84, vUv.y));

    const col = u.uColorCyan
      .mul(segC)
      .mul(float(1.15).sub(vColorBias.mul(0.45)))
      .add(u.uColorMagenta.mul(segM).mul(float(0.75).add(vColorBias.mul(0.55))))
      .add(u.uColorGold.mul(segG).mul(0.55))
      .mul(scan)
      .mul(yEdge)
      .mul(vAlpha)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.18), float(1.4)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'GlitchTearSlab';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 8. Local Screen-Space Horizontal Glitch Tear Distortion (LAYER.DISTORTION) */
/* ========================================================================== */
export function createGlitchDistortionMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStrength: uniform(0.34)
  });

  const aUv = attribute('uv', 'vec2');
  const aDataA = attribute('aDataA', 'vec4'); // (x, y, z, width)
  const aDataB = attribute('aDataB', 'vec4'); // (height, tStart, tEnd, seed)
  const aDataC = attribute('aDataC', 'vec4'); // (jitterAmp, rateHz, dirSign, intensity)

  const vUv = varyingProperty('vec2', 'vDistortUv');
  const vSeed = varyingProperty('float', 'vDistortSeed');
  const vStrength = varyingProperty('float', 'vDistortStrength');
  const vDirSign = varyingProperty('float', 'vDistortDirSign');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vSeed.assign(aDataB.w);
    vDirSign.assign(aDataC.z);
    vStrength.assign(0.0);
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    const env = smoothstep(aDataB.y, aDataB.y.add(0.05), u.uShotTime).mul(
      float(1.0).sub(smoothstep(aDataB.z.sub(0.12), aDataB.z, u.uShotTime))
    );
    const tick = floor(u.uShotTime.mul(aDataC.y).add(aDataB.w.mul(31.0))).toVar();
    const on = step(0.40, gHash11(tick.mul(1.91).add(aDataB.w.mul(5.0))));
    const s = env.mul(on).mul(aDataC.w).toVar();

    If(s.greaterThan(0.004), () => {
      const dy = gHash11(tick.mul(2.7).add(aDataB.w.mul(9.0))).sub(0.5).mul(0.9).mul(aDataC.x);
      const centerW = modelWorldMatrix
        .mul(vec4(aDataA.x, aDataA.y.add(dy), aDataA.z, 1.0))
        .xyz.toVar();
      const toCamXZ = vec3(cameraPosition.x.sub(centerW.x), 0.0, cameraPosition.z.sub(centerW.z));
      const rightAxis = safeNorm(cross(vec3(0.0, 1.0, 0.0), safeNorm(toCamXZ)));

      const wp = centerW
        .add(rightAxis.mul(positionGeometry.x.mul(aDataA.w)))
        .add(vec3(0.0, positionGeometry.y.mul(aDataB.x), 0.0));
      vStrength.assign(s);
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    const str = vStrength.mul(u.uStrength).toVar();
    If(str.lessThanEqual(0.002), () => {
      Discard();
    });

    const band = floor(vUv.y.mul(3.0));
    const tick = floor(u.uShotTime.mul(16.0).add(vSeed.mul(19.0)));
    const dirX = select(
      gHash21(vec2(band, tick)).greaterThan(0.5),
      float(1.0),
      float(-1.0)
    ).mul(vDirSign);
    const edgeMask = smoothstep(0.0, 0.14, vUv.x)
      .mul(smoothstepDesc(1.0, 0.86, vUv.x))
      .mul(smoothstep(0.0, 0.18, vUv.y))
      .mul(smoothstepDesc(1.0, 0.82, vUv.y))
      .toVar();
    If(edgeMask.lessThan(0.01), () => {
      Discard();
    });

    // RG encodes horizontal screen-space displacement direction (0.5 + dir * 0.5)
    return vec4(float(0.5).add(dirX.mul(0.5)), 0.5, str, edgeMask);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: false,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'GlitchTearDistortion';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 9. Expanding Neon Wireframe GRID Floor Shockwave                 */
/*    Crisp cyan/magenta digital floor grid + bright leading neon shock ring! */
/* ========================================================================== */
export function createGridShockwaveMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uRingR: uniform(0),
    uRingOpacity: uniform(0),
    uGridOpacity: uniform(0),
    uGlow: uniform(1.04),
    uColorCyan: uniform(new Color('#14f0ff')),
    uColorCyanCore: uniform(new Color('#dcffff')),
    uColorCyanDeep: uniform(new Color('#006896')),
    uDefaultCyanDeep: uniform(new Color('#006896')),
    uColorMagenta: uniform(new Color('#ff1ee0')),
    uColorMagentaDeep: uniform(new Color('#74008c')),
    uDefaultMagentaDeep: uniform(new Color('#74008c'))
  });

  const vLocalXZ = varying(positionGeometry.xz, 'vGridShockLocalXZ');

  const frag = Fn(() => {
    // Evaluate screen-space derivative BEFORE any Discard() for WGSL uniform control flow!
    const gridCoord = vLocalXZ.div(1.05).toVar();
    const fw = max(fwidth(gridCoord), vec2(0.012)).toVar();

    If(u.uGridOpacity.lessThanEqual(0.004).and(u.uRingOpacity.lessThanEqual(0.004)), () => {
      Discard();
    });

    const r = length(vLocalXZ).toVar();
    If(r.greaterThan(13.8), () => {
      Discard();
    });

    // 1. Perspective-antialiased 1.0 m square floor wireframe grid
    const frac = abs(fract(gridCoord.sub(0.5)).sub(0.5)).toVar();
    const line = vec2(1.0).sub(smoothstep(fw.mul(0.55), fw.mul(1.95).add(vec2(0.022)), frac));
    const gridLine = max(line.x, line.y);

    // Subtle glowing grid intersection dots
    const nodeDot = smoothstepDesc(0.11, 0.02, length(frac));

    // Grid reveals across the arena (strong near & inside expanding ring, softer outside)
    const drGrid = r.sub(u.uRingR).toVar();
    const arenaFade = smoothstepDesc(13.6, 8.2, r);
    const nearRingBoost = exp(drGrid.mul(drGrid).negate().div(4.84)).mul(0.72);
    const preAhead = smoothstepDesc(u.uRingR.add(6.5), u.uRingR.add(0.3), r).mul(0.48);
    const behind = smoothstep(0.3, 2.2, r)
      .mul(float(1.0).sub(smoothstep(u.uRingR, u.uRingR.add(0.5), r)))
      .mul(0.68);
    const gridEnv = clamp(max(preAhead, behind).add(nearRingBoost), 0.0, 1.15)
      .mul(arenaFade)
      .mul(u.uGridOpacity);

    // Deterministic flickering magenta corrupted tiles trailing the ring
    const cellId = floor(gridCoord).toVar();
    const tick = floor(u.uShotTime.mul(9.0)).toVar();
    const cellRand = gHash21(cellId.add(vec2(tick.mul(0.17), tick.mul(0.31))));
    const tileCorrupt = step(0.88, cellRand)
      .mul(smoothstepDesc(u.uRingR.add(0.3), u.uRingR.sub(0.5), r))
      .mul(smoothstep(1.2, 3.0, r));
    const isMagLine = step(
      0.76,
      gHash21(cellId.add(vec2(5.1, floor(u.uShotTime.mul(6.0)).mul(0.2))))
    );

    const cyanDelta = u.uColorCyanDeep.sub(u.uDefaultCyanDeep).toVar();
    const magDelta = u.uColorMagentaDeep.sub(u.uDefaultMagentaDeep).toVar();
    const deepCyan = max(u.uColorCyan.add(cyanDelta.mul(0.85)), vec3(0.0)).toVar();
    const deepMag = max(u.uColorMagenta.add(magDelta.mul(0.85)), vec3(0.0)).toVar();

    const gridCol = mix(deepCyan, deepMag, isMagLine.mul(0.55));
    const col = gridCol
      .mul(gridLine.mul(0.76).add(nodeDot.mul(0.24)))
      .mul(gridEnv)
      .add(
        mix(deepMag, deepCyan, step(0.5, gHash21(cellId.add(9.2))))
          .mul(tileCorrupt)
          .mul(0.22)
          .mul(u.uGridOpacity)
      )
      .toVar();

    // 2. Razor-bright expanding neon-cyan leading shockwave ring + trailing radial scan rays!
    If(u.uRingOpacity.greaterThan(0.004).and(u.uRingR.greaterThan(0.2)), () => {
      const dr = r.sub(u.uRingR).toVar();
      const dr2 = dr.mul(dr).toVar();
      // Sharp crisp outer leading ring + tight inner trailing wake (squaring dr avoids negative-pow bug!)
      const ringCore = exp(dr2.negate().div(0.14 * 0.14)).toVar();
      const ringGlow = exp(dr2.negate().div(0.48 * 0.48)).mul(0.42);
      const trailLo = max(float(0.0), u.uRingR.sub(1.95)).toVar();
      const trailHi = max(u.uRingR.sub(0.22), trailLo.add(1e-4));
      const trailMask = smoothstepDesc(u.uRingR.add(0.12), u.uRingR.sub(0.12), r).mul(
        smoothstep(trailLo, trailHi, r)
      );

      const ang = atan(vLocalXZ.y, vLocalXZ.x).toVar();
      const rays0 = float(0.52).add(
        sin(
          ang
            .mul(22.0)
            .add(snoise(vec3(cos(ang).mul(4.0), sin(ang).mul(4.0), u.uShotTime.mul(2.5))).mul(2.2))
        ).mul(0.48)
      );
      const rays = safePow(clamp(rays0, 0.0, 1.0), float(1.4));

      const ringCol = mix(u.uColorCyan, u.uColorCyanCore, clamp(ringCore.mul(0.24), 0.0, 0.28)).toVar();
      const ringGlowCol = max(ringCol.add(cyanDelta.mul(0.75)), vec3(0.0));
      col.addAssign(
        ringCol
          .mul(ringCore)
          .mul(0.88)
          .add(ringGlowCol.mul(ringGlow).mul(0.82))
          .mul(u.uRingOpacity)
      );
      col.addAssign(
        mix(deepCyan, deepMag, float(0.16)).mul(trailMask).mul(rays).mul(0.38).mul(u.uRingOpacity)
      );
    });

    col.mulAssign(u.uGlow.mul(u.uGlobalGlow));
    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.88), float(1.75)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'GlitchGridShockwave';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 10. Compact Saturated Neon Core Starburst Orb                    */
/*     Strictly bloom-disciplined: compact bright core + vivid neon corona!   */
/* ========================================================================== */
export function createGlitchCoreMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uScale: uniform(1.5),
    uIntensity: uniform(0),
    uRayAmount: uniform(1.0),
    uColorCore: uniform(new Color('#f2fcff')),
    uColorCyan: uniform(new Color('#14f0ff')),
    uColorCyanDeep: uniform(new Color('#006896')),
    uDefaultCyanDeep: uniform(new Color('#006896')),
    uColorMagenta: uniform(new Color('#ff1ee0')),
    uColorMagentaDeep: uniform(new Color('#74008c')),
    uDefaultMagentaDeep: uniform(new Color('#74008c'))
  });

  const vLocal = varyingProperty('vec2', 'vGlitchCoreLocal');

  const vert = Fn(() => {
    const centerW = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz.toVar();
    const toCam = safeNorm(cameraPosition.sub(centerW)).toVar();
    const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
    const rightAxis = safeNorm(cross(camUp, toCam)).toVar();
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

    const r = length(vLocal).toVar();
    If(r.greaterThan(1.0), () => {
      Discard();
    });

    const ang = atan(vLocal.y, vLocal.x).toVar();
    const r2 = r.mul(r).toVar();
    // Very tight bright pinpoint center so peak stays hyper-saturated neon (NO white blob!)
    const hotCore = exp(r2.mul(-42.0));
    const midHalo = exp(r2.mul(-7.5)).mul(0.44).toVar();

    // Sharp rotating radial neon spikes in cyan & magenta
    const spikesA = safePow(
      float(0.5).add(cos(ang.mul(12.0).add(u.uShotTime.mul(5.5))).mul(0.5)),
      float(5.0)
    );
    const spikesB = safePow(
      float(0.5).add(cos(ang.mul(18.0).sub(u.uShotTime.mul(7.2)).add(1.1)).mul(0.5)),
      float(6.0)
    );
    const spikeEnv = smoothstepDesc(1.0, 0.14, r)
      .mul(smoothstep(0.06, 0.24, r))
      .mul(u.uRayAmount)
      .toVar();

    const deepMag = max(
      u.uColorMagenta.add(u.uColorMagentaDeep.sub(u.uDefaultMagentaDeep).mul(0.75)),
      vec3(0.0)
    );
    const deepCyan = max(
      u.uColorCyan.add(u.uColorCyanDeep.sub(u.uDefaultCyanDeep).mul(0.75)),
      vec3(0.0)
    );

    const col = deepMag
      .mul(midHalo.mul(0.78).add(spikesA.mul(spikeEnv).mul(0.78)))
      .add(deepCyan.mul(midHalo.mul(0.48).add(spikesB.mul(spikeEnv).mul(0.68))))
      .add(u.uColorCore.mul(hotCore).mul(0.88))
      .mul(u.uIntensity)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.94), float(1.75)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'GlitchCoreOrb';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 11. Instanced 3D Saturated Neon Starburst Rays                   */
/*     Cyan, Hot Magenta, and Acid Mint-Green laser spikes radiating in 3D    */
/* ========================================================================== */
export function createStarburstRayMaterial() {
  const u = sharedUniforms({
    uOpacity: uniform(0),
    uGlow: uniform(1.12),
    uColorCyan: uniform(new Color('#14f0ff')),
    uColorMagenta: uniform(new Color('#ff1ee0')),
    uColorMint: uniform(new Color('#24ff8a'))
  });

  const aRayData = attribute('aRayData', 'vec4'); // (colorMix: 0=cyan, 0.5=magenta, 1=mint; brightMul; phase; unused)
  const vColorMix = varying(aRayData.x, 'vRayColorMix');
  const vBright = varying(aRayData.y, 'vRayBright');

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const vUv = uv();
    const along = vUv.y.toVar();
    const across = abs(vUv.x.sub(0.5)).mul(2.0).toVar();
    const core = exp(across.mul(across).mul(-6.5)).toVar();
    const taper = smoothstep(0.0, 0.14, along).mul(safePow(float(1.0).sub(along), float(0.85)));

    const baseCol = select(
      vColorMix.lessThan(0.36),
      u.uColorCyan,
      select(vColorMix.lessThan(0.74), u.uColorMagenta, u.uColorMint)
    );

    // Keep rays vividly saturated neon, barely tinting white only right at inner core
    const col = mix(baseCol, vec3(0.95, 0.99, 1.0), core.mul(float(1.0).sub(along)).mul(0.16))
      .mul(float(0.38).add(core.mul(0.78)))
      .mul(taper)
      .mul(vBright)
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.92), float(1.65)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'GlitchStarburstRay';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 12. Swirling 3D Neon Magenta & Cyan Orbital Glitch Arcs          */
/* ========================================================================== */
const evalOrbitPoint = Fn(([ang, r, tx, tz, center]) => {
  const p0 = vec3(cos(ang).mul(r), 0.0, sin(ang).mul(r)).toVar();
  // Rotate around X by tx
  const cx = cos(tx);
  const sx = sin(tx);
  const p1 = vec3(
    p0.x,
    p0.y.mul(cx).sub(p0.z.mul(sx)),
    p0.y.mul(sx).add(p0.z.mul(cx))
  ).toVar();
  // Rotate around Z by tz
  const cz = cos(tz);
  const sz = sin(tz);
  const p2 = vec3(
    p1.x.mul(cz).sub(p1.y.mul(sz)),
    p1.x.mul(sz).add(p1.y.mul(cz)),
    p1.z
  );
  return center.add(p2);
});

export function createOrbitalArcMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uRadiusScale: uniform(1.0),
    uOpacity: uniform(0),
    uGlow: uniform(1.22),
    uCenter: uniform(new Vector3(0, 1.68, 0)),
    uColorCyan: uniform(new Color('#14f0ff')),
    uColorCyanCore: uniform(new Color('#dcffff')),
    uColorCyanDeep: uniform(new Color('#006896')),
    uDefaultCyanDeep: uniform(new Color('#006896')),
    uColorMagenta: uniform(new Color('#ff1ee0')),
    uColorMagentaCore: uniform(new Color('#ffd6fb')),
    uColorMagentaDeep: uniform(new Color('#74008c')),
    uDefaultMagentaDeep: uniform(new Color('#74008c'))
  });

  const aUv = attribute('uv', 'vec2');
  const aArcA = attribute('aArcA', 'vec4'); // (tiltX, tiltZ, radius, arcSpan)
  const aArcB = attribute('aArcB', 'vec4'); // (phase0, angSpeed, halfWidth, colorMix)

  const vUv = varyingProperty('vec2', 'vOrbitArcUv');
  const vColorMix = varyingProperty('float', 'vOrbitArcColorMix');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vColorMix.assign(aArcB.w);

    const s = positionGeometry.x;
    const side = positionGeometry.y;
    const r = aArcA.z.mul(u.uRadiusScale).toVar();
    const ang0 = aArcB.x.add(u.uShotTime.mul(aArcB.y));
    const ang = ang0.add(s.sub(0.5).mul(aArcA.w)).toVar();

    const p = evalOrbitPoint(ang, r, aArcA.x, aArcA.y, u.uCenter).toVar();
    const pNext = evalOrbitPoint(ang.add(0.04), r, aArcA.x, aArcA.y, u.uCenter);
    const tang = safeNorm(pNext.sub(p));

    const centerW = modelWorldMatrix.mul(vec4(p, 1.0)).xyz.toVar();
    const tangW = safeNorm(modelWorldMatrix.mul(vec4(tang, 0.0)).xyz);
    const toCam = safeNorm(cameraPosition.sub(centerW));
    const sideDir = safeNorm(cross(tangW, toCam));

    const profile = sin(clamp(s, 0.0, 1.0).mul(3.14159));
    const hw = aArcB.z.mul(float(0.25).add(safePow(profile, float(0.55)).mul(0.85)));
    const wp = centerW.add(sideDir.mul(side.mul(hw)));

    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0));
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const across = abs(vUv.y.sub(0.5)).mul(2.0).toVar();
    const across2 = across.mul(across).toVar();
    const core = exp(across2.mul(-9.0)).toVar();
    const halo = exp(across2.mul(-2.4)).mul(0.45);
    const along = sin(clamp(vUv.x, 0.0, 1.0).mul(3.14159));
    const ends = safePow(along, float(0.6));

    const edgeC = mix(u.uColorCyan, u.uColorMagenta, vColorMix).toVar();
    const coreC = mix(u.uColorCyanCore, u.uColorMagentaCore, vColorMix);
    const deepDelta = mix(
      u.uColorCyanDeep.sub(u.uDefaultCyanDeep),
      u.uColorMagentaDeep.sub(u.uDefaultMagentaDeep),
      vColorMix
    );
    const haloC = max(edgeC.add(deepDelta.mul(0.85)), vec3(0.0));
    const coreTint = mix(edgeC, coreC, clamp(core.mul(0.28), 0.0, 0.34));
    const col = coreTint
      .mul(core)
      .mul(0.88)
      .add(haloC.mul(halo).mul(0.55))
      .mul(ends)
      .mul(u.uOpacity)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.94), float(1.65)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'GlitchOrbitalArc';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 13. Analytic GPU Pixel Sparks, Comet Streaks & Dummy Glitch Block Flickers */
/* ========================================================================== */
export function createPixelSparkMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uGlow: uniform(1.26),
    uColorCyan: uniform(new Color('#14f0ff')),
    uColorMagenta: uniform(new Color('#ff1ee0')),
    uColorMint: uniform(new Color('#24ff8a'))
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // (t0, life, baseSize, seed)
  const aExtra = attribute('aExtra', 'vec4'); // (mode; gravityOrParam; stretch; colorMix)

  const vUv = varyingProperty('vec2', 'vSparkUv');
  const vAlpha = varyingProperty('float', 'vSparkAlpha');
  const vColorMix = varyingProperty('float', 'vSparkColorMix');
  const vMode = varyingProperty('float', 'vSparkMode');
  const vShapeSquare = varyingProperty('float', 'vSparkShapeSquare');

  const vert = Fn(() => {
    const t0 = aParams.x;
    const life = max(aParams.y, float(0.08)).toVar();
    const age = u.uShotTime.sub(t0).toVar();
    const uT = age.div(life).toVar();

    vUv.assign(aUv);
    vColorMix.assign(aExtra.w);
    vMode.assign(aExtra.x);
    const shapeSq = step(0.42, aParams.w).toVar();
    vShapeSquare.assign(shapeSq);
    vAlpha.assign(0.0);
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(uT.greaterThan(0.0).and(uT.lessThan(1.0)), () => {
      const pos = vec3(0.0).toVar();
      const velNow = vec3(0.0).toVar();
      const stretch = aExtra.z.toVar();
      const alpha = float(1.0).toVar();
      const mode = aExtra.x;

      If(mode.lessThan(0.5), () => {
        // Mode 0: Radial exploding neon pixel comet streaks & tumbling glowing pixel cubes!
        const drag = float(0.58);
        const expDrag = exp(drag.negate().mul(age)).toVar();
        const disp = float(1.0).sub(expDrag).div(drag);
        const grav = aExtra.y;
        const p0 = aStart
          .add(aVel.mul(disp))
          .add(vec3(0.0, grav.mul(-0.5).mul(age).mul(age).mul(0.42), 0.0))
          .toVar();
        If(p0.y.lessThan(0.07), () => {
          const bounceY = float(0.07).add(abs(float(0.07).sub(p0.y)).mul(0.35));
          p0.y.assign(bounceY);
        });
        pos.assign(p0);
        velNow.assign(aVel.mul(expDrag).add(vec3(0.0, grav.negate().mul(age).mul(0.42), 0.0)));
        alpha.assign(smoothstep(0.0, 0.05, uT).mul(float(1.0).sub(smoothstep(0.55, 1.0, uT))));
      })
        .ElseIf(mode.lessThan(1.5), () => {
          // Mode 1: Residual drifting square pixel motes with quantized digital twinkle
          const drift = age;
          const p1 = aStart.add(aVel.mul(drift)).toVar();
          p1.x.addAssign(sin(drift.mul(2.2).add(aParams.w.mul(20.0))).mul(0.16));
          const driftY = max(float(0.06), p1.y.add(aExtra.y.mul(drift)));
          p1.y.assign(driftY);
          pos.assign(p1);
          velNow.assign(vec3(0.0, 1.0, 0.0));
          stretch.assign(0.0);
          shapeSq.assign(1.0);
          const twinkle = float(0.55).add(
            step(0.24, gHash11(floor(u.uShotTime.mul(9.0).add(aParams.w.mul(41.0))))).mul(0.45)
          );
          alpha.assign(
            smoothstep(0.0, 0.14, uT)
              .mul(float(1.0).sub(smoothstep(0.60, 1.0, uT)))
              .mul(twinkle)
          );
        })
        .Else(() => {
          // Mode 2: Local quantized pixel-block flickers snapping around each corrupted dummy!
          const tick = floor(u.uShotTime.mul(11.5).add(aParams.w.mul(37.0))).toVar();
          const on = step(0.32, gHash11(tick.mul(1.43).add(aParams.w.mul(11.0))));
          const ox = gHash11(tick.mul(2.31).add(aParams.w.mul(17.0))).sub(0.5).mul(1.05);
          const oy = gHash11(tick.mul(3.17).add(aParams.w.mul(23.0))).sub(0.5).mul(1.35);
          const oz = gHash11(tick.mul(4.09).add(aParams.w.mul(29.0))).sub(0.5).mul(1.05);
          pos.assign(aStart.add(vec3(ox, oy, oz)));
          velNow.assign(vec3(1.0, 0.0, 0.0));
          stretch.assign(aExtra.z); // horizontal glitch bar or crisp square block
          shapeSq.assign(1.0);
          alpha.assign(
            smoothstep(0.0, 0.06, uT)
              .mul(float(1.0).sub(smoothstep(0.82, 1.0, uT)))
              .mul(on)
          );
        });

      vShapeSquare.assign(shapeSq);

      If(alpha.greaterThan(0.004), () => {
        const wpCenter = modelWorldMatrix.mul(vec4(pos, 1.0)).xyz.toVar();
        const toCam = safeNorm(cameraPosition.sub(wpCenter)).toVar();
        const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
        const rightAxis = safeNorm(cross(camUp, toCam)).toVar();
        const upAxis = safeNorm(cross(toCam, rightAxis)).toVar();

        const sz = aParams.z
          .mul(select(mode.lessThan(0.5), mix(float(1.15), float(0.65), uT), float(1.0)))
          .toVar();
        const wp = vec3(0.0).toVar();

        If(mode.lessThan(0.5).and(stretch.greaterThan(0.25)).and(shapeSq.lessThan(0.5)), () => {
          // Velocity-stretched neon comet dash!
          const velW = modelWorldMatrix.mul(vec4(velNow, 0.0)).xyz.toVar();
          const projV = velW.sub(toCam.mul(dot(velW, toCam))).toVar();
          const vLen = length(projV).toVar();
          const dirA = select(
            vLen.greaterThan(1e-4),
            projV.div(max(vLen, float(1e-4))),
            upAxis
          ).toVar();
          const dirB = safeNorm(cross(toCam, dirA));
          const lenMul = float(1.0).add(min(vLen.mul(0.22), float(2.6)).mul(stretch));
          wp.assign(
            wpCenter
              .add(dirA.mul(positionGeometry.y.mul(sz).mul(lenMul)))
              .add(dirB.mul(positionGeometry.x.mul(sz).mul(0.52)))
          );
        })
          .ElseIf(mode.greaterThanEqual(1.5), () => {
            // Horizontal glitch pixel block around dummy
            wp.assign(
              wpCenter
                .add(rightAxis.mul(positionGeometry.x.mul(sz).mul(float(1.0).add(stretch))))
                .add(upAxis.mul(positionGeometry.y.mul(sz).mul(0.58)))
            );
          })
          .Else(() => {
            // Crisp glowing square pixel block
            wp.assign(
              wpCenter.add(
                rightAxis.mul(positionGeometry.x).add(upAxis.mul(positionGeometry.y)).mul(sz)
              )
            );
          });

        vAlpha.assign(alpha);
        outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wp, 1.0)));
      });
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.004), () => {
      Discard();
    });

    const c = vUv.sub(0.5).mul(2.0).toVar();
    const shape = float(0.0).toVar();
    const core = float(0.0).toVar();

    If(vShapeSquare.greaterThan(0.5), () => {
      // Crisp rounded-pixel square block (iconic digital glitch particle!)
      const boxD = max(abs(c.x), abs(c.y)).toVar();
      If(boxD.greaterThan(1.0), () => {
        Discard();
      });
      core.assign(smoothstepDesc(0.76, 0.18, boxD));
      shape.assign(smoothstepDesc(1.0, 0.52, boxD));
    }).Else(() => {
      // Sleek comet streak dash (bright head at +y, tapered neon tail!)
      const d2 = dot(c, c).toVar();
      If(d2.greaterThan(1.0), () => {
        Discard();
      });
      const head = smoothstep(-0.85, 0.65, c.y).toVar();
      core.assign(exp(d2.mul(-7.5)).mul(float(0.55).add(head.mul(0.65))));
      shape.assign(
        smoothstepDesc(1.0, 0.05, sqrt(max(d2, float(0.0)))).mul(float(0.35).add(head.mul(0.65)))
      );
    });

    const baseCol = select(
      vColorMix.lessThan(0.36),
      u.uColorCyan,
      select(vColorMix.lessThan(0.78), u.uColorMagenta, u.uColorMint)
    );

    const col = mix(baseCol, vec3(0.95, 0.99, 1.0), clamp(core.mul(0.22), 0.0, 0.26))
      .mul(core.mul(0.98).add(shape.mul(0.55)))
      .mul(vAlpha)
      .mul(u.uGlow)
      .mul(u.uGlobalGlow)
      .toVar();

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(1.08), float(1.45)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'GlitchPixelSpark';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}
