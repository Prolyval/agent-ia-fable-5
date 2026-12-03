import {
  Vector2,
  Vector3,
  DataTexture,
  DataUtils,
  RGBAFormat,
  HalfFloatType,
  LinearFilter
} from 'three';
import { uniform, texture } from 'three/tsl';

/** 1x1 linear-depth fallback texture (1000 m = "infinitely far") in filterable HalfFloat. */
function makeFallbackDepthTexture() {
  const farHalf = DataUtils.toHalfFloat(1000);
  const oneHalf = DataUtils.toHalfFloat(1);
  const tex = new DataTexture(
    new Uint16Array([farHalf, 0, 0, oneHalf]),
    1,
    1,
    RGBAFormat,
    HalfFloatType
  );
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/** 1x1 black fallback environment map so shaders compile cleanly before HDR loads. */
function makeFallbackEnvTexture() {
  const tex = new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1, RGBAFormat);
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Shared TSL uniform & texture nodes updated once per frame by App / PostProcessing.
 *
 * Every entry is a TSL `UniformNode` or `TextureNode` exposing a mutable `.value`
 * property, so updating `frame.uTime.value = ...` automatically updates every
 * material that references the node without traversing the scene graph.
 */
/**
 * Transient post-processing boosts that spells may drive for a few frames
 * (e.g. a chromatic-aberration punch on an impact). Added on top of
 * `settings.post`, so the editor values are never overwritten.
 */
export const fxPost = { aberration: 0 };

export const frame = {
  uTime: uniform(0),
  uDelta: uniform(0),
  uResolution: uniform(new Vector2(1, 1)),
  /** Half-res linear eye-space depth (metres) of opaque WORLD geometry — drives soft particles. */
  uSceneDepth: texture(makeFallbackDepthTexture()),
  uCameraNear: uniform(0.1),
  uCameraFar: uniform(400),
  /** Equirectangular HDR used for cheap reflections in custom shaders. */
  uEnvMap: texture(makeFallbackEnvTexture()),
  /**
   * World-space direction *toward* the sun, mirrored from the environment.
   * Custom shaders that fake a normal — ground snow, rubble — need the same key
   * direction the lit meshes are using or the fake reads as a sticker.
   */
  uLightDir: uniform(new Vector3(0.45, 0.78, 0.44).normalize()),
  /** Global multipliers mirrored from settings so shaders can read them. */
  uShaderIntensity: uniform(1),
  uGlobalGlow: uniform(1)
};

/**
 * Merge shared per-frame TSL nodes with material-specific uniforms.
 *
 * Accepts existing TSL nodes (`uniform(...)` / `texture(...)`), raw JS values
 * (auto-wrapped via `uniform()`), or legacy `{ value }` boxes (passed through
 * untouched so unported files remain importable during migration).
 */
export function sharedUniforms(extra = {}) {
  const out = {
    uTime: frame.uTime,
    uResolution: frame.uResolution,
    uSceneDepth: frame.uSceneDepth,
    uCameraNear: frame.uCameraNear,
    uCameraFar: frame.uCameraFar,
    uLightDir: frame.uLightDir,
    uShaderIntensity: frame.uShaderIntensity,
    uGlobalGlow: frame.uGlobalGlow
  };

  for (const [key, val] of Object.entries(extra)) {
    if (val && val.isNode) {
      out[key] = val;
    } else if (val && typeof val === 'object' && 'value' in val) {
      out[key] = val;
    } else {
      out[key] = uniform(val);
    }
  }

  return out;
}
