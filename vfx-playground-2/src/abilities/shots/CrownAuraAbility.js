import { AuraShot } from './AuraShot.js';
import { createSupernovaCrown } from '../../materials/shots/aura/auras/t10_supernova_crown.js';

/*
 * Supernova Crown (aura T10) — `supernova`
 *   a crown of crystal blades around a supernova core orb, crescent slashes and a full-arena sigil.
 *   Timeline and golem: see AuraShot.js. Look: aura-tiers/js/auras/t10_supernova_crown.js.
 */
export class CrownAuraAbility extends AuraShot {
  constructor(context) {
    super('supernova', context);
  }

  createAura() {
    return createSupernovaCrown();
  }
}
