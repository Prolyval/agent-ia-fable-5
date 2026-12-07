import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Preloaded GLB models for the shots, built headless in Blender (see blender/).
 *
 * `App#load` awaits `preloadModels()` before any ability is constructed, so an
 * ability can read its model synchronously in its constructor with
 * `getModel('aurora/whale')` — nothing loads during a cast, and the `?shot`
 * seek stays deterministic. A missing file is not fatal: `getModel` returns
 * null and the ability falls back to its procedural geometry.
 *
 * To add a model: export it to `public/models/<shot>/<name>.glb` and add
 * `'<shot>/<name>'` to MODEL_KEYS.
 */
export const MODEL_KEYS = [];

const cache = new Map();

export async function preloadModels(onProgress) {
  const loader = new GLTFLoader();
  let done = 0;
  await Promise.all(
    MODEL_KEYS.map(async (key) => {
      try {
        const gltf = await loader.loadAsync(`./models/${key}.glb`);
        cache.set(key, gltf);
      } catch {
        // Not built yet: the shot uses its procedural fallback.
        cache.set(key, null);
      }
      onProgress?.(++done / MODEL_KEYS.length);
    })
  );
}

/** @returns {import('three/addons/loaders/GLTFLoader.js').GLTF | null} */
export function getModel(key) {
  return cache.get(key) ?? null;
}
