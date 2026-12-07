import { AuraStrikeShot } from './AuraStrikeShot.js';
import { ivoryKit } from '../../materials/shots/aura/wraps/ivoryWrap.js';

/*
 * Ivory Cross attack particles (aura T2) — `ivoryStrike`
 *   Crossed crystal blades fly point first with a triangle sigil; giant blades slam down crossed and a hexagon of crystal bars rises.
 *   Test bench and timeline: AuraStrikeShot.js. Particles: materials/shots/aura/wraps/ivoryWrap.js.
 */
export class IvoryStrikeAbility extends AuraStrikeShot {
  constructor(context) {
    super('ivoryStrike', context);
  }

  kit() {
    return ivoryKit;
  }
}
