import {
  Fn,
  If,
  uv,
  float,
  vec2,
  vec3,
  vec4,
  clamp,
  dot,
  fract,
  max,
  mix,
  smoothstep
} from 'three/tsl';
import { hash12 } from '../shaders/tsl/noise.js';

/**
 * Final look pass in TSL (runs after `renderOutput()`, in display sRGB space).
 *
 * Faithful 1:1 port of `GradeShader.js`: radial chromatic aberration, contrast,
 * lift/gain, saturation, temperature, vignette, impact flash, and film grain.
 *
 * @param {import('three/webgpu').TextureNode} inputTexNode tone-mapped sRGB texture node
 * @param {object} u dictionary of TSL `uniform()` nodes matching GradeShader uniforms
 */
export function gradeNode(inputTexNode, u) {
  return Fn(() => {
    const baseUv = uv();
    const centered = baseUv.sub(0.5);
    const r2 = dot(centered, centered);

    // ---- chromatic aberration (radial, strongest at the corners) ------
    // Note: u.uAberration is a uniform so branching is uniform control flow in WGSL.
    const color = vec3(0.0).toVar();
    If(u.uAberration.greaterThan(0.001), () => {
      const offset = centered.mul(r2).mul(u.uAberration).mul(0.02);
      const r = inputTexNode.sample(clamp(baseUv.add(offset), vec2(0.0), vec2(1.0))).r;
      const g = inputTexNode.sample(baseUv).g;
      const b = inputTexNode.sample(clamp(baseUv.sub(offset), vec2(0.0), vec2(1.0))).b;
      color.assign(vec3(r, g, b));
    }).Else(() => {
      color.assign(inputTexNode.sample(baseUv).rgb);
    });

    // ---- grading -------------------------------------------------------
    color.assign(color.sub(0.5).mul(u.uContrast).add(0.5)); // contrast
    color.assign(color.mul(u.uGain).add(u.uLift)); // lift / gain

    const luma = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color.assign(mix(vec3(luma), color, u.uSaturation)); // saturation

    // Temperature: push warm into R/B, cool the other way.
    const tempShift = u.uTemperature.mul(0.12);
    color.assign(vec3(color.r.add(tempShift), color.g, color.b.sub(tempShift)));

    // ---- vignette ------------------------------------------------------
    const vig = float(1.0).sub(u.uVignette.mul(smoothstep(0.15, 0.72, r2.mul(1.9))));
    color.mulAssign(vig);

    // ---- impact flash --------------------------------------------------
    If(u.uFlashStrength.greaterThan(0.001), () => {
      color.assign(mix(color, u.uFlashColor, clamp(u.uFlashStrength, 0.0, 1.0).mul(0.75)));
    });

    // ---- grain ---------------------------------------------------------
    If(u.uGrain.greaterThan(0.0005), () => {
      const grain = hash12(baseUv.mul(vec2(1920.0, 1080.0)).add(fract(u.uTime).mul(137.0))).sub(0.5);
      color.addAssign(grain.mul(u.uGrain));
    });

    return vec4(max(color, vec3(0.0)), 1.0);
  })();
}
