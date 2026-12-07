import { AuraStrikeShot } from './AuraStrikeShot.js';
import { ruinKit } from '../../materials/shots/aura/wraps/ruinWrap.js';

/*
 * Ruin Seal attack particles (aura T3) — `ruinStrike`
 *   Ruin blocks orbit the attack strung by glowing threads, flame tongues stream back; a stone seal rises, blocks slam down, flames erupt.
 *   Test bench and timeline: AuraStrikeShot.js. Particles: materials/shots/aura/wraps/ruinWrap.js.
 */
export class RuinStrikeAbility extends AuraStrikeShot {
  constructor(context) {
    super('ruinStrike', context);
  }

  kit() {
    return ruinKit;
  }
}
