import { CatmullRomCurve3, Color, Group, Vector3 } from 'three';
import { ExtraShot } from './ExtraShot.js';
import { LAYER } from '../../core/Layers.js';
import { ParticleShape } from '../../particles/ParticleSystem.js';
import { settings } from '../../config/settings.js';
import { Easing, saturate, smoothstep } from '../../utils/math.js';
import { rng } from '../../utils/rng.js';
import { bindAuraState } from '../../materials/shots/aura/wraps/common.js';
import { LOTUS, flower, lotusRings, blossomRings, poseFlower, vine, mandala, pollen, heartGlow } from '../../materials/shots/bloom/BloomKit.js';

/* -------------------------------------------------------------------------- */
/* Golden Lotus (`bloom`) — single target                                      */
/*                                                                            */
/*   0.00-0.35s  a seed of light gathers at the caster over a small rosette   */
/*   0.35-0.80s  the seed arcs to the target, shedding petals                 */
/*   0.80s       it lands: a rosette of light draws itself around the dummy   */
/*   0.85-1.55s  vines spiral in and climb the dummy; a giant bud grows       */
/*               closed around it                                             */
/*   1.55-1.85s  the bud trembles and heats up                                */
/*   1.85s       BLOOM: three rings of petals snap open around the dummy,     */
/*               petals and pollen burst out                                  */
/*   2.1-3.9s    the lotus breathes, pollen spirals up, small blossoms pop    */
/*               open in a ring around it, petals drift down                  */
/*   3.9-4.7s    the petals droop and burn away from their edges, the last    */
/*               petals are carried up                                        */
/*                                                                            */
/*   Pieces: materials/shots/bloom/BloomKit.js.                               */
/*   Settings: flowerSize, petalGlow, pollen, vines, blossoms,                */
/*   lightIntensity, colorLight.                                              */
/* -------------------------------------------------------------------------- */
const DURATION = 5.2;
const TARGET = 'back';
const T_THROW = 0.35;
const FLIGHT = 0.45;
const T_LAND = T_THROW + FLIGHT;
const T_BUD = 0.95;
const BUD_TIME = 0.6;
const T_BLOOM = 1.85;
const T_WITHER = 3.9;
const WITHER = 0.85;
const BLOSSOMS = 7;
const SEED_Y = 1.3;

const _p = new Vector3();
const _d = new Vector3();

export class BloomAbility extends ExtraShot {
  constructor(context) {
    super('bloom', context, DURATION);
  }

  build() {
    this.stage = new Group();
    this.root.add(this.stage);
    this.tg = new Group(); //   everything standing on the target
    this.stage.add(this.tg);
    const S = (o, state, parent = this.tg) => {
      if (state) bindAuraState(o, state);
      this._own(o);
      parent.add(o);
      return o;
    };

    // caster: small rosette + the seed
    this.sCast = { time: 0, level: 0, grow: 0 };
    this.castRing = S(mandala(1.3), this.sCast, this.stage);
    this.sSeed = { time: 0, level: 0 };
    this.seed = S(heartGlow(1.5), this.sSeed, this.stage);

    // target: rosette, vines, lotus, heart, pollen
    this.sMand = { time: 0, level: 0, grow: 0 };
    this.mand = S(mandala(3.9), this.sMand);
    this.vines = [0, 1, 2].map((i) => {
      const a0 = (i / 3) * Math.PI * 2 + 0.4;
      const pts = [];
      for (let j = 0; j < 26; j++) {
        const s = j / 25;
        const a = a0 + s * Math.PI * 3.4;
        const r = 2.3 - 1.86 * Math.min(1, s * 1.9);
        pts.push(new Vector3(Math.cos(a) * r, 0.07 + Math.max(0, s - 0.5) * 3.4, Math.sin(a) * r));
      }
      const state = { time: 0, level: 0, reveal: 0 };
      const mesh = S(vine(new CatmullRomCurve3(pts, false, 'centripetal'), { radius: 0.085, seed: i * 2.3 }), state);
      return { mesh, state };
    });
    this.sFlower = { time: 0, level: 0, erode: 0, flash: 0 };
    this.lotus = flower(lotusRings(1), { seed: 2 });
    S(this.lotus.group, this.sFlower);
    this.sHeart = { time: 0, level: 0 };
    this.heart = S(heartGlow(4.2), this.sHeart);
    this.heart.position.y = 1.5;
    this.sPollen = { time: 0, level: 0, pollen: 0 };
    this.pollen = S(pollen(70, 1.9, 4.8), this.sPollen);

    // ring of small blossoms
    this.blossoms = [];
    for (let i = 0; i < BLOSSOMS; i++) {
      const a = (i / BLOSSOMS) * Math.PI * 2 + 0.3;
      const r = 3.0 + 0.5 * ((i * 7) % 3) * 0.5;
      const state = { time: 0, level: 0, erode: 0, flash: 0 };
      const F = flower(blossomRings(1.5 + 0.4 * ((i * 5) % 3) * 0.5), { seed: 10 + i });
      S(F.group, state);
      F.group.position.set(Math.cos(a) * r, 0.03, Math.sin(a) * r);
      F.group.rotation.y = i * 1.3;
      this.blossoms.push({ F, state });
    }
  }

  /** VFX layer + dispose list. */
  _own(group) {
    const seen = new Set();
    group.traverse((o) => {
      if (!o.isMesh) return;
      o.layers.set(LAYER.VFX);
      o.frustumCulled = false;
      for (const r of [o.geometry, o.material]) {
        if (r && !seen.has(r)) {
          seen.add(r);
          this._disposables.push(r);
        }
      }
    });
  }

  buildParticles() {
    this.petals = this.ctx.particles.get('bloom.petals', { capacity: 900, shape: ParticleShape.LEAF, additive: false });
    this.petals.uniforms.uGravity.value.set(0, -1.1, 0);
    this.petals.uniforms.uDrag.value = 1.5;
    this.petals.uniforms.uTurbulence.value = 1.7;
    this.motes = this.ctx.particles.get('bloom.motes', { capacity: 700, shape: ParticleShape.SOFT, additive: true });
    this.motes.uniforms.uGravity.value.set(0, 0.7, 0);
    this.motes.uniforms.uDrag.value = 1.8;
    this.motes.uniforms.uTurbulence.value = 0.9;
    this._tints = ['#ff5fa2', '#ff8fbd', '#ffd0e2', '#fff3d6'].map((h) => new Color(h));
    this._gold = new Color('#ffd98a');
    this._grad = ['#fff3d6', '#ff8fbd', '#ff4f96', '#b3124f'].map((h) => new Color(h));
    this._gradGold = ['#fff6e0', '#ffd98a', '#ffb347', '#ff8a2a'].map((h) => new Color(h));
  }

  afterSpawn() {
    const dp = this._dummiesXZ[TARGET];
    this.tg.position.set(dp.x, 0, dp.z);
  }

  clearFx() {
    if (this.stage) this.stage.visible = false;
  }

  scheduleHits() {
    this.hitDummy(TARGET, T_LAND, 0.3, LOTUS.rim, 1.0, 0.2);
    this.hitDummy(TARGET, T_BLOOM, 1.0, '#fff3d6', 2.0, -0.5);
  }

  /** Seed position at time t, cast-local. */
  _seedAt(t, out) {
    const dp = this._dummiesXZ[TARGET];
    const u = saturate((t - T_THROW) / FLIGHT);
    const e = u * u * (3 - 2 * u) * 0.4 + u * 0.6;
    out.set(dp.x * e, SEED_Y + (0.15 - SEED_Y) * e + Math.sin(Math.PI * e) * 1.7, dp.z * e);
    return out;
  }

  _petal() {
    return this._tints[Math.floor(rng.random() * this._tints.length) % this._tints.length];
  }

  tick(t, dt, fade) {
    const cfg = settings.bloom;
    const g = settings.global.glow;
    const dp = this._dummiesXZ[TARGET];
    this.stage.visible = fade > 0.003;
    if (!this.stage.visible) return;
    const fs = cfg.flowerSize;
    this.tg.scale.setScalar(fs);

    /* ---- caster: rosette + seed ---- */
    this.sCast.time = t;
    this.sCast.grow = Easing.outCubic(saturate(t / 0.3));
    this.sCast.level = (1 - smoothstep(T_THROW + 0.1, T_LAND + 0.3, t)) * g;
    this.castRing.visible = this.sCast.level > 0.003;

    const flying = t >= T_THROW && t < T_LAND;
    this._seedAt(t, _p);
    this.seed.position.copy(_p);
    this.sSeed.time = t;
    this.sSeed.level = (t < T_LAND ? smoothstep(0.0, 0.3, t) * (flying ? 1.0 : 0.75) : 0) * g;
    this.seed.visible = this.sSeed.level > 0.003;
    this.seed.scale.setScalar(0.5 + 0.5 * smoothstep(0, T_THROW, t));
    if (flying) {
      const wp = _p.clone().add(this.centre);
      this.emitRate(this.petals, 'seedPetals', 70, t, dt, () => ({
        position: wp, radius: 0.12, direction: _d.set(rng.random() - 0.5, 0.3, rng.random() - 0.5).normalize(),
        speed: 0.9, spread: 1.0, size: 0.13, life: 0.9, spin: 6, tint: this._petal()
      }));
      this.emitRate(this.motes, 'seedMotes', 90, t, dt, () => ({
        position: wp, radius: 0.1, direction: _d.set(0, 1, 0), speed: 0.4, spread: 1.2, size: 0.05, life: 0.7, tint: this._gold
      }));
    }

    /* ---- target: rosette, vines ---- */
    const al = t - T_LAND;
    const landed = al >= 0 ? 1 : 0;
    const wither = saturate((t - T_WITHER) / WITHER);
    this.sMand.time = t;
    this.sMand.grow = Easing.outCubic(saturate(al / 0.45));
    this.sMand.level = landed * (1 - smoothstep(T_WITHER + 0.3, T_WITHER + WITHER + 0.3, t)) * (0.75 + 0.5 * Math.exp(-Math.max(0, t - T_BLOOM) * 3) * (t >= T_BLOOM ? 1 : 0)) * g;
    this.mand.visible = this.sMand.level > 0.003;
    this.mand.rotation.y = t * 0.12;

    this.vines.forEach((V, i) => {
      V.state.time = t + i;
      V.state.reveal = Easing.outCubic(saturate((al - 0.05 - i * 0.05) / 0.6)) * (1 - Easing.inCubic(wither) * 0.999);
      V.state.level = landed * cfg.petalGlow * g;
      V.mesh.visible = cfg.vines !== false && landed > 0 && V.state.reveal > 0.002;
    });

    /* ---- the lotus ---- */
    const ab = t - T_BLOOM;
    const grow = saturate((t - T_BUD) / BUD_TIME);
    const tremble = smoothstep(T_BUD + BUD_TIME, T_BLOOM, t) * (ab < 0 ? 1 : 0);
    this.sFlower.time = t;
    this.sFlower.level = cfg.petalGlow * g;
    this.sFlower.erode = Math.pow(wither, 1.5) * 1.05;
    this.sFlower.flash = tremble * 0.4 + (ab >= 0 ? Math.exp(-ab * 6) * 0.7 : 0);
    this.lotus.group.visible = t >= T_BUD && wither < 0.999;
    poseFlower(this.lotus, { grow, openAge: ab, droop: wither * Math.sqrt(wither), t });
    const squeeze = 1 - 0.06 * tremble * (0.5 + 0.5 * Math.sin(t * 40));
    // the closed bud is stretched so it swallows the dummy, then settles as it opens
    const stretch = 1 + 0.3 * (ab < 0 ? 1 : Math.exp(-ab * 9));
    this.lotus.group.scale.set(squeeze, stretch + 0.04 * tremble, squeeze);

    const open = ab >= 0 ? 1 : 0;
    const hold = open * (1 - wither);
    this.sHeart.time = t;
    this.sHeart.level = (tremble * 0.5 + open * (0.38 + 0.6 * Math.exp(-ab * 4)) * (1 - wither)) * g;
    this.heart.visible = this.sHeart.level > 0.003;
    this.sPollen.time = t;
    this.sPollen.level = g;
    this.sPollen.pollen = hold * smoothstep(0.0, 0.5, ab) * cfg.pollen;
    this.pollen.visible = hold > 0.003;

    /* ---- ring of blossoms ---- */
    this.blossoms.forEach((B, i) => {
      const t0 = T_BLOOM + 0.22 + i * 0.07;
      B.state.time = t + i;
      B.state.level = 0.8 * cfg.petalGlow * g;
      B.state.erode = Math.pow(saturate((t - T_WITHER - 0.1 - i * 0.03) / (WITHER * 0.8)), 1.5) * 1.05;
      B.state.flash = t >= t0 ? Math.exp(-(t - t0) * 6) * 0.5 : 0;
      B.F.group.visible = cfg.blossoms !== false && t >= t0 && B.state.erode < 1.0;
      poseFlower(B.F, { grow: saturate((t - t0) / 0.22), openAge: t - t0 - 0.12, droop: 0, t: t + i, speed: 1.6 });
    });

    /* ---- particles ---- */
    this.petals.setGradient(...this._grad);
    this.petals.uniforms.uGlow.value = 1.0 * cfg.petalGlow;
    this.motes.setGradient(...this._gradGold);
    this.motes.uniforms.uGlow.value = 1.5 * g * cfg.pollen;
    const at = (x, y, z) => _p.set(this.centre.x + dp.x + x * fs, y * fs, this.centre.z + dp.z + z * fs);
    if (hold > 0.01 && ab > 0.3) {
      // petals drifting down around the lotus
      this.emitRate(this.petals, 'drift', 16, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = 0.6 + rng.random() * 2.6;
        return { position: at(Math.cos(a) * r, 3.2 + rng.random() * 1.5, Math.sin(a) * r), radius: 0.2, direction: _d.set(0.2, -1, 0.1).normalize(), speed: 0.7, spread: 0.6, size: 0.14, life: 2.2, spin: 4, tint: this._petal() };
      });
    }
    if (wither > 0.05 && wither < 0.98) {
      // the lotus comes apart: petals carried up and away
      this.emitRate(this.petals, 'scatter', 120, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = 0.4 + rng.random() * 2.4;
        return { position: at(Math.cos(a) * r, 0.3 + rng.random() * 1.2, Math.sin(a) * r), radius: 0.2, direction: _d.set(Math.cos(a) * 0.4, 1, Math.sin(a) * 0.4).normalize(), speed: 2.4, spread: 0.7, size: 0.15, life: 1.6, spin: 7, tint: this._petal() };
      });
      this.emitRate(this.motes, 'embers', 60, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = rng.random() * 2.4;
        return { position: at(Math.cos(a) * r, 0.3 + rng.random(), Math.sin(a) * r), radius: 0.1, direction: _d.set(0, 1, 0), speed: 1.2, spread: 0.6, size: 0.05, life: 1.2, tint: this._gold };
      });
    }

    /* ---- one-shots ---- */
    this.once('land', T_LAND, t, () => {
      this.impact(dp.x, dp.z, { radius: 2.0, intensity: 0.5, shake: 0.04, colorA: LOTUS.rim, colorB: LOTUS.mid });
      this.motes.emit(40, { position: at(0, 0.2, 0), radius: 0.3, direction: _d.set(0, 1, 0), speed: 3.0, spread: 1.5, size: 0.06, life: 0.8, tint: this._gold });
    });
    this.once('bloom', T_BLOOM, t, () => {
      this.impact(dp.x, dp.z, { radius: 3.6, intensity: 0.8, shake: 0.12, colorA: '#fff3d6', colorB: LOTUS.mid });
      this.flash('#ffd9a0', 0.008, 0.22);
      for (let i = 0; i < 3; i++) {
        this.petals.emit(36, { position: at(0, 1.0 + i * 0.4, 0), radius: 0.6, direction: _d.set(0, 0.7, 0), speed: 5.5 - i, spread: 1.7, size: 0.17, life: 1.8, spin: 8, tint: this._tints[i] });
      }
      this.motes.emit(90, { position: at(0, 1.3, 0), radius: 0.5, direction: _d.set(0, 1, 0), speed: 5.0, spread: 1.6, size: 0.07, life: 1.3, tint: this._gold });
    });

    /* ---- dummy rim + lights ---- */
    this.ctx.dummies?.setRim?.(TARGET, LOTUS.rim, 1.0 + (tremble * 0.8 + hold * 1.6));
    const li = cfg.lightIntensity * fade * 4;
    const seedI = t < T_LAND ? 1.4 * smoothstep(0, 0.3, t) : 0;
    this._seedAt(Math.min(t, T_LAND), _p);
    const fI = landed * (0.5 + 0.8 * grow + tremble * 1.2 + (ab >= 0 ? 1.6 * Math.exp(-ab * 3) + 1.0 : 0)) * (1 - wither);
    this.lights(
      dt,
      { x: _p.x, y: _p.y, z: _p.z, color: cfg.colorLight, intensity: seedI * li, distance: 8 },
      { x: dp.x, y: 2.0 * fs, z: dp.z + 0.8, color: cfg.colorLight, intensity: fI * li, distance: 12 }
    );
  }
}
