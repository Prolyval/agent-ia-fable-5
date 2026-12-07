import { DoubleSide } from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import {
  Fn,
  If,
  float,
  vec2,
  vec3,
  abs,
  clamp,
  dot,
  fwidth,
  length,
  max,
  mix,
  positionView,
  pow,
  saturate as tslSaturate,
  screenUV,
  select,
  smoothstep,
  step
} from 'three/tsl';
import { frame } from '../../core/FrameUniforms.js';

/** Clamp to [0, 1]. */
export const saturate = (x) => tslSaturate(x);

/** Safe pow: avoids WGSL NaN/UB when base <= 0. Matches shot `SAFE_GLSL.safePow`. */
export const safePow = Fn(([x, p]) => {
  return select(x.greaterThan(1e-5), pow(max(x, 1e-5), p), float(0.0));
});

/** Safe 3D normalize: returns (0, 1, 0) when length <= 1e-5. Matches `SAFE_GLSL.safeNorm`. */
export const safeNorm = Fn(([v]) => {
  const l = length(v);
  return select(l.greaterThan(1e-5), v.div(max(l, 1e-5)), vec3(0.0, 1.0, 0.0));
});

/** Safe 2D normalize: returns (1, 0) when length <= 1e-5. Matches `SAFE_GLSL.safeNorm2`. */
export const safeNorm2 = Fn(([v]) => {
  const l = length(v);
  return select(l.greaterThan(1e-5), v.div(max(l, 1e-5)), vec2(1.0, 0.0));
});

/** Soft HDR peak knee compression (prevents large-screen bloom washout). Matches `SAFE_GLSL.softCapHDR`. */
export const softCapHDR = Fn(([col_in, knee, slope]) => {
  const col = col_in.toVar();
  const peak = max(col.r, max(col.g, col.b)).toVar();
  If(peak.greaterThan(knee), () => {
    const ex = peak.sub(knee);
    const scale = knee.add(ex.div(float(1.0).add(ex.mul(slope)))).div(max(peak, 1e-5));
    col.mulAssign(scale);
  });
  return max(col, vec3(0.0));
});

/**
 * Depth-based soft particle fade against the half-res linear depth prepass (`frame.uSceneDepth`).
 * Returns 0 where the fragment intersects opaque WORLD geometry, 1 when well in front of it.
 * Uses explicit LOD 0 (`level(0)`) so sampling stays WGSL-uniform-safe even near `Discard()`.
 *
 * @param {import('three/webgpu').Node|number} fadeDist soft fade distance in metres
 * @param {import('three/webgpu').Node} [fragDistNode] optional custom positive eye-space distance
 *   (pass a vertex varying when a material overrides `vertexNode` directly)
 */
export function softDepthFade(fadeDist, fragDistNode = null) {
  const sceneDist = frame.uSceneDepth.sample(screenUV).level(0).r;
  const fragDist = fragDistNode ?? positionView.z.negate();
  return clamp(sceneDist.sub(fragDist).div(max(float(fadeDist), float(1e-4))), 0.0, 1.0);
}

/**
 * Alias matching the GLSL `softFade` helper name.
 * Accepts `(fadeDist)`, `(fadeDist, fragDistNode)`, or the legacy 6-argument signature
 * `(sceneDepth, uvNode, fragViewZ, near, far, fadeDist)`.
 */
export function softFade(...args) {
  if (args.length <= 2) return softDepthFade(args[0], args[1] ?? null);
  const [sceneDepth, uvNode, fragViewZ, , , fadeDist] = args;
  const sceneDist = sceneDepth.sample(uvNode).level(0).r;
  const fragDist = fragViewZ.negate();
  return clamp(sceneDist.sub(fragDist).div(max(float(fadeDist), float(1e-4))), 0.0, 1.0);
}

/** Standard Schlick-ish rim term. Matches `common.glsl.js#fresnelTerm`. */
export const fresnelTerm = Fn(([viewDir, normal, power, scale]) => {
  const ndv = abs(dot(safeNorm(viewDir), safeNorm(normal)));
  const base = max(float(1.0).sub(ndv), 0.0);
  return clamp(scale.mul(pow(base, power)), 0.0, 4.0);
});

/** Threshold dissolve with an emissive burn edge. Returns vec2(alphaMask, edge). */
export const dissolveMask = Fn(([noiseValue, threshold, edgeWidth]) => {
  const mask = step(threshold, noiseValue);
  const edge = smoothstep(threshold, threshold.add(edgeWidth), noiseValue).sub(mask);
  return vec2(mask, clamp(edge, 0.0, 1.0));
});

/** 4-stop gradient sampled by t in 0..1 (core → mid → edge → tail). */
export const gradient4 = Fn(([c0, c1, c2, c3, t_in]) => {
  const t = clamp(t_in, 0.0, 1.0);
  const a = mix(c0, c1, smoothstep(0.0, 0.34, t));
  const b = mix(a, c2, smoothstep(0.30, 0.68, t));
  return mix(b, c3, smoothstep(0.64, 1.0, t));
});

/**
 * Top-down screen-space UV from a clip-space position (matches WebGPU/TSL `screenUV`).
 * Prefer `screenUV` directly in fragment shaders whenever possible.
 */
export const screenUVFromClip = Fn(([clipPos]) => {
  const ndc = clipPos.xy.div(clipPos.w);
  return vec2(ndc.x.mul(0.5).add(0.5), float(0.5).sub(ndc.y.mul(0.5)));
});

/** Anti-aliased step using screen-space derivatives (call BEFORE any Discard() in WGSL). */
export const aastep = Fn(([threshold, value]) => {
  const afwidth = fwidth(value).mul(0.7);
  return smoothstep(threshold.sub(afwidth), threshold.add(afwidth), value);
});

/**
 * Factory for unlit VFX `MeshBasicNodeMaterial` enforcing all WebGPU r185 safety defaults:
 * - `fog: false` (NodeMaterial defaults fog to true)
 * - `forceSinglePass: true` when `transparent && side === DoubleSide` (prevents 2-pass draw)
 * - attaches `material.uniforms = uniforms` so Ability & Editor `.uniforms.uX.value` writes work unchanged
 */
export function createVfxNodeMaterial({ uniforms = {}, ...options } = {}) {
  const transparent = options.transparent ?? false;
  const side = options.side;
  const mat = new MeshBasicNodeMaterial({
    fog: false,
    ...(transparent && side === DoubleSide ? { forceSinglePass: true } : {}),
    ...options
  });
  mat.uniforms = uniforms;
  return mat;
}
