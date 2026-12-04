import { AuraStrikeShot } from './AuraStrikeShot.js';
import { crescentKit } from '../../materials/shots/aura/wraps/crescentWrap.js';

/*
 * Silver Crescent attack particles (aura T1) — `crescentStrike`
 *   Crescent slashes spin around the attack like a buzz blade; giant crescents slash an X through the target.
 *   Test bench and timeline: AuraStrikeShot.js. Particles: materials/shots/aura/wraps/crescentWrap.js.
 */
export class CrescentStrikeAbility extends AuraStrikeShot {
  constructor(context) {
    super('crescentStrike', context);
  }

  kit() {
    return crescentKit;
  }
}
