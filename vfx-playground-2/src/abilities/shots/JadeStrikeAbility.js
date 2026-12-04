import { AuraStrikeShot } from './AuraStrikeShot.js';
import { jadeKit } from '../../materials/shots/aura/wraps/jadeWrap.js';

/*
 * Jade Fan attack particles (aura T5) — `jadeStrike`
 *   Jade feathers fletch the attack and beat; a fan of jade feathers snaps open behind the target.
 *   Test bench and timeline: AuraStrikeShot.js. Particles: materials/shots/aura/wraps/jadeWrap.js.
 */
export class JadeStrikeAbility extends AuraStrikeShot {
  constructor(context) {
    super('jadeStrike', context);
  }

  kit() {
    return jadeKit;
  }
}
