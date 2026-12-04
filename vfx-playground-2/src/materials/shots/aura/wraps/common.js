import { uniform, float, vec3, fract, floor, sin, exp, smoothstep, step } from 'three/tsl';
import { snoise } from '../../../../shaders/tsl/noise.js';
import { aaLine } from '../tsl.js';
import { sigil } from '../AuraCore.js';
import { mulberry } from '../tsl.js';
import { TAU } from '../fx.js';

/* --------------------------------------------------------------------------
 * Shared pieces of the aura attack particles (wraps/*.js).
 *
 * A "strike kit" describes one aura's attack particles:
 *   {
 *     palette: { light, hot, mid, deep, flash },   hex colours
 *     trail:   [{ name, shape, gravity, drag, turbulence, rate, burst,
 *                 size, speed, spread, life, spin, tint }],   world-space trail
 *     createWrap()   → { group, seed?, update?(t, state) }    around the attack
 *     createImpact() → { group, update?(t, state) }           on the target
 *   }
 * Every node reads its clock / presence from `object.userData.aura`:
 *   wrap   { time, level }
 *   impact { time, level, grow (0..1 spread), flash (1 → 0 after the hit), age }
 * -------------------------------------------------------------------------- */

/** Point every node of `obj` at the same per-cast state and disable culling. */
export function bindAuraState(obj, state) {
  obj.traverse((o) => {
    o.userData.aura = state;
    if (o.isMesh) o.frustumCulled = false;
  });
  return obj;
}

/** A float uniform read per draw from `object.userData.aura[key]`. */
export function auraValue(key, def = 0) {
  return uniform(def).onObjectUpdate(({ object }) => object?.userData?.aura?.[key] ?? def);
}

/** Spread 0..1 of an impact, per object. */
export const uGrow = auraValue('grow', 1);
/** Hit flash 1 → 0, per object. */
export const uFlash = auraValue('flash', 0);

/** Deterministic random generator for CPU-side layouts / bolt rebuilds. */
export const rand = (seed) => mulberry(Math.floor(seed * 7919) + 13);

/**
 * Radiating floor cracks that spread with `uGrow` (the T4 crack seal,
 * tightened to an impact). Colours are vec3 nodes.
 */
export function crackSeal(radius, { hot, glow, branches = 9, ring = true }) {
  return sigil(radius, (p, r, a) => {
    const k = 3.2 / (radius / 1.95);
    const q = p.mul(k);
    const rq = r.mul(k);
    const w = snoise(vec3(q.mul(0.35), 2.0)).mul(0.55);
    const aa = a.div(TAU).mul(branches).add(w);
    const len = fract(sin(floor(aa).mul(12.9898)).mul(43758.5453)).mul(2.5).add(4.0).mul(uGrow);
    const d = fract(aa).sub(0.5).mul(rq).mul(TAU / branches);
    const taper = float(1.0).sub(smoothstep(len.mul(0.5), len, rq));
    const main = aaLine(d, taper.mul(0.12).add(0.03)).mul(taper);
    const rr = ring ? aaLine(r.sub(radius * 0.44), 0.025).mul(step(0.2, uGrow)) : float(0.0);
    const pool = exp(rq.mul(rq).mul(-0.12)).mul(uGrow);
    return hot.mul(main.mul(2.0).add(rr.mul(1.2))).add(glow.mul(main.mul(0.8).add(pool.mul(0.45))));
  });
}
