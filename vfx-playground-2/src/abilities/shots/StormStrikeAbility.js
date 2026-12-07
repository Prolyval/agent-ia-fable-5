import { AuraStrikeShot } from './AuraStrikeShot.js';
import { stormKit } from '../../materials/shots/aura/wraps/stormWrap.js';

/*
 * Sapphire Storm attack particles (aura T7) — `stormStrike`
 *   Lightning crackles around the attack with orbiting stone chips; a bolt strikes the target and arcs run along the floor.
 *   Test bench and timeline: AuraStrikeShot.js. Particles: materials/shots/aura/wraps/stormWrap.js.
 */
export class StormStrikeAbility extends AuraStrikeShot {
  constructor(context) {
    super('stormStrike', context);
  }

  kit() {
    return stormKit;
  }
}
