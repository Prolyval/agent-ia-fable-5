import { AuraStrikeShot } from './AuraStrikeShot.js';
import { rootsKit } from '../../materials/shots/aura/wraps/rootsWrap.js';

/*
 * Spectral Roots attack particles (aura T4) — `rootsStrike`
 *   Thorned vines coil around the attack, leaves and spores peel off; roots erupt and close on the target.
 *   Test bench and timeline: AuraStrikeShot.js. Particles: materials/shots/aura/wraps/rootsWrap.js.
 */
export class RootsStrikeAbility extends AuraStrikeShot {
  constructor(context) {
    super('rootsStrike', context);
  }

  kit() {
    return rootsKit;
  }
}
