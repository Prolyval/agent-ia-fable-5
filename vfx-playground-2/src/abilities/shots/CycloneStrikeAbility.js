import { AuraStrikeShot } from './AuraStrikeShot.js';
import { cycloneKit } from '../../materials/shots/aura/wraps/cycloneWrap.js';

/*
 * Emerald Cyclone attack particles (aura T6) — `cycloneStrike`
 *   A small tornado drills along the attack; a tornado spins up around the target.
 *   Test bench and timeline: AuraStrikeShot.js. Particles: materials/shots/aura/wraps/cycloneWrap.js.
 */
export class CycloneStrikeAbility extends AuraStrikeShot {
  constructor(context) {
    super('cycloneStrike', context);
  }

  kit() {
    return cycloneKit;
  }
}
