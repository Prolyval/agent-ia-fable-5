import { Color } from 'three';

/**
 * Cached hex-string → THREE.Color conversion.
 *
 * The editor stores colours as `#rrggbb` strings; shaders need Colors every
 * frame. Allocating a Color per frame per uniform would churn the GC, so we
 * memoise one instance per string and mutate uniform values from it.
 */
const cache = new Map();

export function getColor(hex) {
  let c = cache.get(hex);
  if (!c) {
    // three's colour management already converts `#rrggbb` (sRGB) into the
    // linear working space — no manual conversion here, or it would be applied
    // twice and everything would come out too dark.
    c = new Color(hex);
    cache.set(hex, c);
  }
  return c;
}

/** Copy a settings colour into a uniform's Color value without allocating. */
export function copyColor(target, hex) {
  target.copy(getColor(hex));
  return target;
}

/** Fresh (non-shared) Color from a settings string — for one-off construction. */
export function makeColor(hex) {
  return getColor(hex).clone();
}

/* ------------------------------------------------------------------ */
/* Re-colouring (see shaders/lib/retint.glsl.js)                       */
/* ------------------------------------------------------------------ */

const _hsvA = { h: 0, s: 0, l: 0 };
const _hsvB = { h: 0, s: 0, l: 0 };

function toHsv(color, out) {
  const r = Math.max(0, color.r), g = Math.max(0, color.g), b = Math.max(0, color.b);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 1e-10) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
    if (h < 0) h += 1;
  }
  out.h = h;
  out.s = max > 1e-10 ? d / max : 0;
  out.l = max;
  return out;
}

/**
 * The (hueShift, satRatio, valueRatio) that takes a setting's default colour to
 * the picked one, for `retint()` in GLSL or `retintColor()` here. Exactly
 * (0, 1, 1) when the pick equals the default.
 *
 * @param {{x:number,y:number,z:number,set:Function}} out a THREE.Vector3
 */
export function retintParams(out, defaultHex, currentHex) {
  if (defaultHex === currentHex) return out.set(0, 1, 1);
  const d = toHsv(getColor(defaultHex), _hsvA);
  const c = toHsv(getColor(currentHex), _hsvB);
  // A grey default has no hue to rotate from: treat it as fully saturated so a
  // coloured pick still tints.
  const satRatio = d.s < 0.05 ? (c.s < 0.05 ? 1 : c.s / 0.05) : c.s / d.s;
  return out.set(c.h - d.h, satRatio, (c.l + 1e-3) / (d.l + 1e-3));
}

/** CPU twin of GLSL `retint()`: re-colour `source` into `out` (THREE.Color). */
export function retintColor(out, source, k) {
  if (k.x === 0 && k.y === 1 && k.z === 1) return out.copy(source);
  const h = toHsv(source, _hsvA);
  const hue = (((h.h + k.x) % 1) + 1) % 1;
  const sat = Math.min(1, Math.max(0, h.s * k.y));
  const val = h.l * k.z;
  // hsv → rgb
  const f = (n) => {
    const kk = (n + hue * 6) % 6;
    return val - val * sat * Math.max(0, Math.min(kk, 4 - kk, 1));
  };
  out.r = f(5);
  out.g = f(3);
  out.b = f(1);
  return out;
}
