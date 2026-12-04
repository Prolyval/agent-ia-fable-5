import { AuraStrikeShot } from './AuraStrikeShot.js';
import { nebulaKit } from '../../materials/shots/aura/wraps/nebulaWrap.js';

/*
 * Nebula Wings attack particles (aura T8) — `nebulaStrike`
 *   A ribbon of nebula full of stars streams behind the attack between two wings of star feathers; a nebula burst blooms over a floor vortex.
 *   Test bench and timeline: AuraStrikeShot.js. Particles: materials/shots/aura/wraps/nebulaWrap.js.
 */
export class NebulaStrikeAbility extends AuraStrikeShot {
  constructor(context) {
    super('nebulaStrike', context);
  }

  kit() {
    return nebulaKit;
  }
}
