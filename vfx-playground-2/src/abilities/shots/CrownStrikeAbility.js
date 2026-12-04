import { AuraStrikeShot } from './AuraStrikeShot.js';
import { crownKit } from '../../materials/shots/aura/wraps/crownWrap.js';

/*
 * Supernova Crown attack particles (aura T10) — `crownStrike`
 *   A spinning crown of crystal blades and crescent slashes around a star core; blades rain around the target and a supernova flares.
 *   Test bench and timeline: AuraStrikeShot.js. Particles: materials/shots/aura/wraps/crownWrap.js.
 */
export class CrownStrikeAbility extends AuraStrikeShot {
  constructor(context) {
    super('crownStrike', context);
  }

  kit() {
    return crownKit;
  }
}
