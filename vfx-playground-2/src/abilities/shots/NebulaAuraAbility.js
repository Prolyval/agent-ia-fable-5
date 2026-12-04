import { AuraShot } from './AuraShot.js';
import { createNebulaWings } from '../../materials/shots/aura/auras/t08_nebula_wings.js';

/*
 * Nebula Wings (aura T8) — `nebula`
 *   huge violet nebula wings unfold behind the golem over a floor infall vortex.
 *   Timeline and golem: see AuraShot.js. Look: aura-tiers/js/auras/t08_nebula_wings.js.
 */
export class NebulaAuraAbility extends AuraShot {
  constructor(context) {
    super('nebula', context);
  }

  createAura() {
    return createNebulaWings();
  }
}
