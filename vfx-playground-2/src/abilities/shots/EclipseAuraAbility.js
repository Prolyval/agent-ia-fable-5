import { AuraShot } from './AuraShot.js';
import { createColosseumEclipse } from '../../materials/shots/aura/auras/t09_colosseum_eclipse.js';

/*
 * Colosseum Eclipse (aura T9) — `colosseum`
 *   an event horizon with lensed halo, Keplerian accretion disk and screen-space lensing, ringed by a segmented gold colosseum.
 *   Timeline and golem: see AuraShot.js. Look: aura-tiers/js/auras/t09_colosseum_eclipse.js.
 */
export class EclipseAuraAbility extends AuraShot {
  constructor(context) {
    super('colosseum', context);
  }

  createAura() {
    return createColosseumEclipse();
  }
}
