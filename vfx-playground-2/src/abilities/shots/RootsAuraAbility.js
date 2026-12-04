import { AuraShot } from './AuraShot.js';
import { createSpectralRoots } from '../../materials/shots/aura/auras/t04_spectral_roots.js';

/*
 * Spectral Roots (aura T4) — `roots`
 *   glowing lime roots curl into a heart behind the golem, cracks run through the flagstones, leaf shards drift up.
 *   Timeline and golem: see AuraShot.js. Look: aura-tiers/js/auras/t04_spectral_roots.js.
 */
export class RootsAuraAbility extends AuraShot {
  constructor(context) {
    super('roots', context);
  }

  createAura() {
    return createSpectralRoots();
  }
}
