import { AuraShot } from './AuraShot.js';
import { createSapphireStorm } from '../../materials/shots/aura/auras/t07_sapphire_storm.js';

/*
 * Sapphire Storm (aura T7) — `sapphire`
 *   floating stone slabs, a jagged central bolt and two lightning pillars, anamorphic flares.
 *   Timeline and golem: see AuraShot.js. Look: aura-tiers/js/auras/t07_sapphire_storm.js.
 */
export class StormAuraAbility extends AuraShot {
  constructor(context) {
    super('sapphire', context);
  }

  createAura() {
    return createSapphireStorm();
  }
}
