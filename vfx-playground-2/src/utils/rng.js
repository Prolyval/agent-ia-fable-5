/**
 * Deterministic seeded PRNG (Mulberry32).
 *
 * Used by every shot and shared VFX service (particles, decals, fissures,
 * bursts) so deterministic seek (`?shot=<id>&t=<seconds>`) reproduces the
 * exact same frame across runs and browsers.
 */

const DEFAULT_SEED = 0x5f3759df;

/** Hash a string or number into a non-zero 32-bit unsigned seed. */
export function hashSeed(input) {
  if (typeof input === 'number' && Number.isFinite(input)) {
    return (input >>> 0) || DEFAULT_SEED;
  }
  const str = String(input ?? '');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || DEFAULT_SEED;
}

/**
 * Create an independent seeded generator.
 * @param {number|string} [initialSeed]
 */
export function createRng(initialSeed = DEFAULT_SEED) {
  let state = hashSeed(initialSeed);

  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  return {
    /** Reset this generator to a new seed (number or string). */
    seed(value = DEFAULT_SEED) {
      state = hashSeed(value);
    },
    /** Uniform float in [0, 1). */
    random: next,
    /** Uniform float in [min, max). */
    range(min, max) {
      return min + next() * (max - min);
    },
    /** Uniform integer in [min, max] inclusive. */
    int(min, max) {
      return Math.floor(min + next() * (max - min + 1));
    },
    /** Randomly -1 or +1. */
    sign() {
      return next() < 0.5 ? -1 : 1;
    },
    /** Pick one element from a non-empty array. */
    pick(array) {
      return array[Math.floor(next() * array.length)];
    }
  };
}

/**
 * Global simulation RNG — reset by `App` at the start of every `?shot` seek so
 * any randomness spawned by a shot or shared service is reproducible.
 */
export const rng = createRng(DEFAULT_SEED);
