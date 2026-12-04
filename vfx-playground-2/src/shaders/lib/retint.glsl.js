/**
 * Re-colouring for hand-authored colours.
 *
 * Many spell shaders mix carefully tuned literal colours (a fire orange, a
 * molten gold…) around a settings colour. To let the editor's colour picker
 * recolour ALL of them without changing the shipped look, each literal is
 * re-coloured relative to the setting it belongs to:
 *
 *   hue        += hue(picked)  − hue(default)
 *   saturation *= sat(picked) / sat(default)
 *   value      *= val(picked) / val(default)
 *
 * The three numbers are computed once per frame on the CPU
 * (`utils/color.js#retintParams`) and passed as one vec3 uniform, so the
 * shader cost is one rgb→hsv→rgb round trip. At the default the uniform is
 * (0, 1, 1) and the function is the identity, so the default look is exact.
 * HDR inputs (> 1) are fine: brightness rides in `value`.
 *
 * Usage:
 *   import { RETINT_GLSL } from '../../../shaders/lib/retint.glsl.js';
 *   uniform vec3 uRetintGold;              // from retintParams()
 *   vec3 fireOrange = retint(vec3(1.10, 0.22, 0.003), uRetintGold);
 */
export const RETINT_GLSL = /* glsl */ `
#ifndef RETINT_LIB
#define RETINT_LIB
vec3 rtRgb2Hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x);
}
vec3 rtHsv2Rgb(vec3 c) {
  vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
  return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y);
}
/** k = (hueShift in turns, saturation ratio, value ratio); (0,1,1) = identity. */
vec3 retint(vec3 col, vec3 k) {
  if (k.x == 0.0 && k.y == 1.0 && k.z == 1.0) return col;
  vec3 h = rtRgb2Hsv(max(col, vec3(0.0)));
  h.x = fract(h.x + k.x);
  h.y = clamp(h.y * k.y, 0.0, 1.0);
  h.z *= k.z;
  return rtHsv2Rgb(h);
}
#endif
`;
