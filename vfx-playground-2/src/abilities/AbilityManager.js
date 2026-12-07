import { Vector3 } from 'three';
import { InkAbility } from './shots/InkAbility.js';
import { HorizonAbility } from './shots/HorizonAbility.js';
import { TempestAbility } from './shots/TempestAbility.js';
import { PaperAbility } from './shots/PaperAbility.js';
import { BladesAbility } from './shots/BladesAbility.js';
import { EclipseAbility } from './shots/EclipseAbility.js';
import { GlitchAbility } from './shots/GlitchAbility.js';
import { SakuraAbility } from './shots/SakuraAbility.js';
import { StarfallAbility } from './shots/StarfallAbility.js';
import { MaelstromAbility } from './shots/MaelstromAbility.js';
import { GlacierAbility } from './shots/GlacierAbility.js';
import { SolarAbility } from './shots/SolarAbility.js';
import { VenomAbility } from './shots/VenomAbility.js';
import { AuroraAbility } from './shots/AuroraAbility.js';
import { RootsAuraAbility } from './shots/RootsAuraAbility.js';
import { StormAuraAbility } from './shots/StormAuraAbility.js';
import { NebulaAuraAbility } from './shots/NebulaAuraAbility.js';
import { EclipseAuraAbility } from './shots/EclipseAuraAbility.js';
import { CrownAuraAbility } from './shots/CrownAuraAbility.js';
import { RootsStrikeAbility } from './shots/RootsStrikeAbility.js';
import { StormStrikeAbility } from './shots/StormStrikeAbility.js';
import { NebulaStrikeAbility } from './shots/NebulaStrikeAbility.js';
import { EclipseStrikeAbility } from './shots/EclipseStrikeAbility.js';
import { CrownStrikeAbility } from './shots/CrownStrikeAbility.js';
import { CrescentStrikeAbility } from './shots/CrescentStrikeAbility.js';
import { IvoryStrikeAbility } from './shots/IvoryStrikeAbility.js';
import { RuinStrikeAbility } from './shots/RuinStrikeAbility.js';
import { JadeStrikeAbility } from './shots/JadeStrikeAbility.js';
import { CycloneStrikeAbility } from './shots/CycloneStrikeAbility.js';
import { IchorAbility } from './shots/IchorAbility.js';
import { RequiemAbility } from './shots/RequiemAbility.js';
import { BloomAbility } from './shots/BloomAbility.js';
import { PrismAbility } from './shots/PrismAbility.js';
import { RaijinAbility } from './shots/RaijinAbility.js';
import { FlashStepAbility } from './shots/FlashStepAbility.js';
import { CycloneAbility } from './shots/CycloneAbility.js';
import { SolarisAbility } from './shots/SolarisAbility.js';
import { AbyssAbility } from './shots/AbyssAbility.js';
import { CrimsonAbility } from './shots/CrimsonAbility.js';
import { ChronoAbility } from './shots/ChronoAbility.js';
import { NovaAbility } from './shots/NovaAbility.js';
import { ELEMENTS } from '../config/settings.js';
import { ObjectPool } from '../utils/ObjectPool.js';

/** Registry: one shot class per id in `ELEMENTS`. */
const ABILITY_TYPES = {
  ink: InkAbility,
  horizon: HorizonAbility,
  tempest: TempestAbility,
  paper: PaperAbility,
  blades: BladesAbility,
  eclipse: EclipseAbility,
  glitch: GlitchAbility,
  sakura: SakuraAbility,
  starfall: StarfallAbility,
  maelstrom: MaelstromAbility,
  glacier: GlacierAbility,
  solar: SolarAbility,
  venom: VenomAbility,
  aurora: AuroraAbility,
  prism: PrismAbility,
  raijin: RaijinAbility,
  flashstep: FlashStepAbility,
  cyclone: CycloneAbility,
  solaris: SolarisAbility,
  abyss: AbyssAbility,
  crimson: CrimsonAbility,
  chrono: ChronoAbility,
  nova: NovaAbility,
  roots: RootsAuraAbility,
  sapphire: StormAuraAbility,
  nebula: NebulaAuraAbility,
  colosseum: EclipseAuraAbility,
  supernova: CrownAuraAbility,
  rootsStrike: RootsStrikeAbility,
  stormStrike: StormStrikeAbility,
  nebulaStrike: NebulaStrikeAbility,
  eclipseStrike: EclipseStrikeAbility,
  crownStrike: CrownStrikeAbility,
  crescentStrike: CrescentStrikeAbility,
  ivoryStrike: IvoryStrikeAbility,
  ruinStrike: RuinStrikeAbility,
  jadeStrike: JadeStrikeAbility,
  cycloneStrike: CycloneStrikeAbility,
  ichor: IchorAbility,
  requiem: RequiemAbility,
  bloom: BloomAbility
};

const MAX_CONCURRENT = 4;

/**
 * Virtual rim dummy offsets around `ability.centre` used when casting away from
 * world origin in caster mode (matches `Dummies.js` RING_RADIUS = 4.95, SCALE = 1.65).
 */
const RIM_RADIUS = 4.95;
const RIM_SCALE = 1.65;
const SIN_120 = Math.sqrt(3) * 0.5;
const VIRTUAL_RIM_DUMMIES = {
  back: { x: 0, z: -RIM_RADIUS },
  centre: { x: 0, z: -RIM_RADIUS },
  center: { x: 0, z: -RIM_RADIUS },
  left: { x: -RIM_RADIUS * SIN_120, z: RIM_RADIUS * 0.5 },
  right: { x: RIM_RADIUS * SIN_120, z: RIM_RADIUS * 0.5 }
};

/**
 * Hits below this strength before the primary blast (e.g. gentle inward gravity
 * pulls in `horizon` / `maelstrom` or early glitch micro-stutter) do not
 * prematurely kill NPCs before the spell's actual shockwave / strike lands.
 */
const LETHAL_HIT_STRENGTH = 0.55;

function createDummiesProxy(realDummies, castState) {
  return {
    get names() {
      return realDummies?.names ?? ['back', 'left', 'right'];
    },
    get(name) {
      if (castState.showcaseCast) return realDummies?.get?.(name) ?? null;
      // In caster mode, return null so shots fall back to their local DEFAULT_DUMMIES
      // ring centered on `ability.centre` instead of targeting hidden origin dummies.
      return null;
    },
    getWorldPosition(name, out = new Vector3(), localY = 1.1) {
      if (castState.showcaseCast) return realDummies?.getWorldPosition?.(name, out, localY) ?? null;
      const spec = VIRTUAL_RIM_DUMMIES[name];
      if (!spec || !castState.ability) return null;
      const c = castState.ability.centre;
      const y = Math.max(0, Math.min(1.764, Number.isFinite(localY) ? localY : 1.1)) * RIM_SCALE;
      return out.set(c.x + spec.x, y, c.z + spec.z);
    },
    hit(name, opts = {}) {
      realDummies?.hit?.(name, opts);
      if (!castState.showcaseCast && castState.ability) {
        const time = Number.isFinite(opts?.time) ? Number(opts.time) : (castState.ability.t ?? 0);
        const strength = Number.isFinite(opts?.strength) ? Number(opts.strength) : 0.7;
        castState.scheduledHits.push({
          time,
          strength,
          flashColor: opts?.flashColor ?? opts?.color ?? null,
          flashIntensity: opts?.flashIntensity ?? opts?.flash,
          fired: false
        });
      }
    },
    setVisible(nameOrVisible, visible) {
      realDummies?.setVisible?.(nameOrVisible, visible);
    },
    setTint(name, colorHex, amount) {
      realDummies?.setTint?.(name, colorHex, amount);
    },
    setRim(name, colorHex, intensity) {
      realDummies?.setRim?.(name, colorHex, intensity);
    },
    clearHits(name) {
      realDummies?.clearHits?.(name);
    },
    setFreeze(name, amount, freezeTime) {
      realDummies?.setFreeze?.(name, amount, freezeTime);
    },
    setSag(name, amount) {
      realDummies?.setSag?.(name, amount);
    },
    setStatus(name, key, amount, opts) {
      realDummies?.setStatus?.(name, key, amount, opts);
    },
    update(now) {
      realDummies?.update?.(now);
    },
    resetAll() {
      realDummies?.resetAll?.();
    }
  };
}

function resolveFirstLethalTime(hits) {
  let firstStrong = Infinity;
  let firstAny = Infinity;
  for (let i = 0; i < hits.length; i++) {
    const h = hits[i];
    if (h.time < firstAny) firstAny = h.time;
    if (h.strength >= LETHAL_HIT_STRENGTH && h.time < firstStrong) firstStrong = h.time;
  }
  if (firstStrong < Infinity) return firstStrong;
  return firstAny < Infinity ? firstAny : null;
}

/**
 * Shots whose materials have been ported from GLSL `ShaderMaterial` to TSL
 * `NodeMaterial`. Unported shots are skipped during prewarm and cast so the
 * WebGPU app always boots cleanly with zero console errors during incremental
 * migration (Phases 2–6 add two shots per run).
 */
export const PORTED_SHOTS = new Set(['ink', 'horizon', 'tempest', 'paper', 'blades', 'eclipse', 'glitch', 'sakura', 'starfall', 'maelstrom', 'glacier', 'solar', 'venom', 'aurora', 'prism', 'raijin', 'flashstep', 'cyclone', 'solaris', 'abyss', 'crimson', 'chrono', 'nova', 'roots', 'sapphire', 'nebula', 'colosseum', 'supernova', 'rootsStrike', 'stormStrike', 'nebulaStrike', 'eclipseStrike', 'crownStrike', 'crescentStrike', 'ivoryStrike', 'ruinStrike', 'jadeStrike', 'cycloneStrike', 'ichor', 'requiem', 'bloom']);

/**
 * Spawns, updates and recycles shot abilities.
 *
 * Instances are pooled per type so repeated casts reuse existing meshes and
 * materials rather than allocating mid-session. `MAX_CONCURRENT` is shared
 * across types, retiring the oldest cast when exceeded.
 */
export class AbilityManager {
  /**
   * @param {object} context shared systems handed to every ability:
   *   { scene, camera, environment, particles, lights, decals, fissures, bursts, shake, flash, runes, dummies, isShowcase, onSpellHit }
   */
  constructor(context) {
    this.ctx = context;
    this.active = [];
    this.selected = ELEMENTS[0];

    this.pools = new Map();
    for (const [element, Type] of Object.entries(ABILITY_TYPES)) {
      this.pools.set(
        element,
        new ObjectPool(() => {
          const castState = {
            ability: null,
            showcaseCast: true,
            scheduledHits: []
          };
          const abilityCtx = {
            ...this.ctx,
            dummies: createDummiesProxy(this.ctx.dummies, castState)
          };
          const ability = new Type(abilityCtx);
          castState.ability = ability;
          ability._castState = castState;
          this.ctx.scene.add(ability.group);
          ability.group.visible = false;
          return ability;
        })
      );
    }
  }

  select(element) {
    if (!ABILITY_TYPES[element]) return;
    this.selected = element;
  }

  /** Registered ability ids, in the order the HUD lists them. */
  get elements() {
    return ELEMENTS.filter((element) => ABILITY_TYPES[element]);
  }

  /** Whether `element`'s materials have been ported to WebGPU/TSL. */
  isPorted(element) {
    return PORTED_SHOTS.has(element);
  }

  /**
   * Build an ability's pooled instances behind the loading screen so the first
   * cast does not pay geometry or shader compilation cost.
   *
   * @returns {import('./Ability.js').Ability[]}
   */
  prewarm(element) {
    if (!PORTED_SHOTS.has(element)) return [];
    const pool = this.pools.get(element);
    if (!pool) return [];
    const warmed = [];
    for (let i = 0; i < MAX_CONCURRENT; i++) warmed.push(pool.acquire());
    for (const ability of warmed) pool.release(ability);
    return warmed;
  }

  /**
   * Cast the selected ability.
   *
   * @param {THREE.Vector3} origin     on the floor
   * @param {THREE.Vector3} direction  unit, flat
   * @param {number} distance          metres (0 in showcase mode)
   * @param {string} [element]
   * @returns {import('./Ability.js').Ability|null}
   */
  cast(origin, direction, distance, element = this.selected) {
    if (!ABILITY_TYPES[element] || !PORTED_SHOTS.has(element)) return null;

    if (this.active.length >= MAX_CONCURRENT) {
      const oldest = this.active.shift();
      oldest.destroy();
      this.pools.get(oldest.element).release(oldest);
    }

    const showcaseCast = this.ctx.isShowcase ? Boolean(this.ctx.isShowcase()) : true;

    this.ctx.dummies?.resetAll();
    this.ctx.runes?.reset();

    const ability = this.pools.get(element).acquire();
    if (ability._castState) {
      ability._castState.showcaseCast = showcaseCast;
      ability._castState.scheduledHits.length = 0;
    }
    ability.spawn(origin, direction, distance);
    this.active.push(ability);
    this._processScheduledHits(ability);
    this.ctx.dummies?.update?.(ability.t ?? 0);
    return ability;
  }

  _processScheduledHits(ability) {
    const state = ability._castState;
    if (!state || state.showcaseCast || state.scheduledHits.length === 0) return;

    const now = ability.t ?? ability.age ?? 0;
    const firstLethal = resolveFirstLethalTime(state.scheduledHits);
    if (firstLethal === null) return;

    let bestHit = null;
    for (let i = 0; i < state.scheduledHits.length; i++) {
      const h = state.scheduledHits[i];
      if (h.fired || h.time > now + 1e-6) continue;
      h.fired = true;
      if (h.strength >= LETHAL_HIT_STRENGTH || h.time >= firstLethal - 1e-6) {
        if (!bestHit || h.strength > bestHit.strength) bestHit = h;
      }
    }

    if (bestHit) {
      this.ctx.onSpellHit?.(ability, bestHit);
    }
  }

  update(dt) {
    let retiredAny = false;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const ability = this.active[i];
      ability.update(dt);
      this._processScheduledHits(ability);
      if (ability.isFinished) {
        this.active.splice(i, 1);
        ability.destroy();
        this.pools.get(ability.element).release(ability);
        retiredAny = true;
      }
    }

    const focus = this.focus;
    if (focus) {
      this.ctx.dummies?.update?.(focus.t ?? focus.age ?? 0);
    } else if (retiredAny) {
      this.ctx.dummies?.resetAll?.();
    }
  }

  /** Cancel everything currently in flight. */
  clear() {
    for (const ability of this.active) {
      ability.destroy();
      this.pools.get(ability.element).release(ability);
    }
    this.active.length = 0;
    this.ctx.dummies?.resetAll?.();
  }

  /** The most recent still-running cast — used to frame the camera in MOBA mode. */
  get focus() {
    for (let i = this.active.length - 1; i >= 0; i--) {
      if (this.active[i].isActive) return this.active[i];
    }
    return null;
  }

  dispose() {
    this.clear();
    for (const pool of this.pools.values()) pool.dispose((ability) => ability.dispose());
    this.pools.clear();
  }
}
