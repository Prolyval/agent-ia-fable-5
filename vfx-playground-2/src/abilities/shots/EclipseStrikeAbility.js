import { AuraStrikeShot } from './AuraStrikeShot.js';
import { eclipseKit } from '../../materials/shots/aura/wraps/eclipseWrap.js';

/*
 * Colosseum Eclipse attack particles (aura T9) — `eclipseStrike`
 *   A mini event horizon with accretion disk, lensing and orbiting gold shards; on hit it implodes into a gold shock ring.
 *   Test bench and timeline: AuraStrikeShot.js. Particles: materials/shots/aura/wraps/eclipseWrap.js.
 */
export class EclipseStrikeAbility extends AuraStrikeShot {
  constructor(context) {
    super('eclipseStrike', context);
  }

  kit() {
    return eclipseKit;
  }
}
