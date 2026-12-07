import { Vector3 } from 'three';
import { NovaShot } from './NovaShot.js';
import { DUMMY_NAMES } from './ExtraShot.js';
import { boltSeed, stepRand } from './StormShot.js';
import { settings } from '../../config/settings.js';
import { Easing, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import { buildFloorStrip, createFissureMaterial } from '../../materials/shots/extra/NovaKit.js';

/* -------------------------------------------------------------------------- */
/* 21 — Crimson Fissure (`crimson`)                                            */
/*                                                                            */
/*   0.00-0.45s  the frame bleeds red: a spiked crimson vignette closes in,   */
/*               a red star ignites at the caster                             */
/*   0.45-1.25s  three fissures rip through the ground toward the dummies:    */
/*               burnt black scar, molten core, red lightning racing along    */
/*   1.30-2.10s  chain explosions erupt down each fissure                     */
/*   2.25s       the dummies detonate: red starbursts, black speed-lines      */
/*               impact frame, chromatic rings, blood-red geysers             */
/*   2.4-5.6s    the cracks cool, embers drift, fade                          */
/* -------------------------------------------------------------------------- */
const DURATION = 5.6;
const T_RIP = 0.45;
const RIP_TIME = 0.8;
const T_CHAIN = 1.3;
const CHAIN_GAP = 0.18;
const CHAIN_N = 4;
const T_DET = 2.25;
const START = 0.4; //   fissures start this far from the centre
const OVERSHOOT = 1.2;

const _p = new Vector3();
const _d = new Vector3();

export class CrimsonAbility extends NovaShot {
  constructor(context) {
    super('crimson', context, DURATION);
  }

  build() {
    const strip = buildFloorStrip();
    this.fissures = DUMMY_NAMES.map((_, k) => {
      const scorchMat = createFissureMaterial('scorch');
      const glowMat = createFissureMaterial('glow');
      scorchMat.uniforms.uSeed.value = k * 7.3;
      glowMat.uniforms.uSeed.value = k * 7.3;
      const scorch = this.add(strip, scorchMat, 3);
      const glow = this.add(strip, glowMat, 5);
      scorch.position.y = 0.025;
      glow.position.y = 0.035;
      return { scorch, glow, scorchMat, glowMat };
    });
    this.buildStorm();
    this.buildScreen();
    this.casterFlare = this.addFlare();
    this.chainFlares = [];
    for (let i = 0; i < DUMMY_NAMES.length * CHAIN_N; i++) this.chainFlares.push(this.addFlare());
    this.chainRings = [];
    for (let i = 0; i < DUMMY_NAMES.length * CHAIN_N; i++) this.chainRings.push(this.addRing(false));
    this.detFlares = DUMMY_NAMES.map(() => this.addFlare());
    this.detRings = DUMMY_NAMES.map(() => this.addRing(true));
  }

  buildParticles() {
    this.buildStormParticles('crimson');
  }

  clearFx() {
    if (!this.fissures) return;
    for (const f of this.fissures) {
      f.scorch.visible = false;
      f.glow.visible = false;
    }
    this.hideScreen();
    this.clearStorm();
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => {
      this.hitDummy(name, T_RIP + RIP_TIME * 0.8, 0.4, '#ff3b1f', 1.6, 0.2);
      this.hitDummy(name, T_DET + k * 0.04, 1.0, '#ffffff', 2.8, 0.5 * (k - 1));
    });
  }

  _colors(cfg) {
    return {
      core: cfg.colorCore,
      glow: cfg.colorRed,
      edge: cfg.colorBlood,
      streakA: cfg.colorRed,
      streakB: cfg.colorBlood,
      spark: cfg.colorEmber,
      ember: cfg.colorEmber,
      ink: cfg.colorInk
    };
  }

  tick(t, dt, fade) {
    const cfg = settings.crimson;
    const g = settings.global.glow;
    const col = this._colors(cfg);
    this.beginStorm(t, 12);
    const st = this.step;
    const fs = cfg.flareSize;

    const rage = smoothstep(0, T_RIP, t);
    const cool = 1 - smoothstep(T_DET + 0.6, DURATION - 0.6, t);
    const det = t >= T_DET ? Math.exp(-(t - T_DET) * 2.6) : 0;

    /* ---- caster star ---- */
    const casterI = rage * (1 - smoothstep(T_CHAIN, T_DET, t)) * (0.8 + 0.3 * stepRand(2, st));
    this.setFlare(this.casterFlare, 0, 1.3, 0, 9 * fs, 3 * fs, casterI * cfg.flareGlow * g * fade, t, col);

    /* ---- fissures ---- */
    DUMMY_NAMES.forEach((name, k) => {
      const dp = this._dummiesXZ[name];
      const f = this.fissures[k];
      const dist = Math.hypot(dp.x, dp.z);
      const nx = dp.x / dist;
      const nz = dp.z / dist;
      const len = dist - START + OVERSHOOT;
      const rip = Easing.outCubic(saturate((t - T_RIP - k * 0.06) / RIP_TIME));
      const on = rip > 0.001 && fade > 0.003;
      f.scorch.visible = on;
      f.glow.visible = on;
      if (!on) return;
      const rotY = Math.atan2(-nz, nx);
      for (const m of [f.scorch, f.glow]) {
        m.position.x = nx * START;
        m.position.z = nz * START;
        m.rotation.y = rotY;
        m.scale.set(len, 1, cfg.fissureWidth * (m === f.scorch ? 2.2 : 1));
      }
      const heat = (0.7 + det * 1.2) * cool + 0.15;
      for (const mat of [f.scorchMat, f.glowMat]) {
        const u = mat.uniforms;
        u.uShotTime.value = t;
        u.uStep.value = st;
        u.uReveal.value = rip;
        u.uLen.value = len;
      }
      f.scorchMat.uniforms.uIntensity.value = cfg.scorchOpacity * fade;
      const gu = f.glowMat.uniforms;
      gu.uHeat.value = heat;
      gu.uIntensity.value = cfg.crackGlow * g * fade;
      gu.uColorCore.value.copy(getColor(cfg.colorCore));
      gu.uColorHot.value.copy(getColor(cfg.colorRed));
      gu.uColorDeep.value.copy(getColor(cfg.colorBlood));
      f.scorchMat.uniforms.uColorDeep.value.copy(getColor(cfg.colorBlood));

      // lightning racing along the crack while it rips
      const headD = START + len * rip;
      if (rip < 1 || t < T_RIP + RIP_TIME + 0.3) {
        const e = rip < 1 ? 1 : 1 - (t - T_RIP - RIP_TIME) / 0.3;
        if (e > 0) {
          this.bolt(boltSeed(10 + k, st), this.pt(nx * START, 0.12, nz * START), this.pt(nx * headD, 0.15, nz * headD),
            0.09, 1.3 * e, { levels: 6, jag: 0.12, branches: 3, branchLen: 0.2 });
        }
      }
      // sparks spraying off the running head
      if (rip > 0 && rip < 1) {
        this.emitRate(this.embers, `head${k}`, 160, t, dt, () => ({
          position: _p.set(this.centre.x + nx * headD, 0.1, this.centre.z + nz * headD), radius: 0.15,
          direction: _d.set(nx * 0.4, 1, nz * 0.4), speed: 7, spread: 0.7, size: 0.08, life: 0.6, tint: getColor(cfg.colorEmber)
        }));
      }

      /* ---- chain explosions ---- */
      for (let i = 0; i < CHAIN_N; i++) {
        const tc = T_CHAIN + k * 0.07 + i * CHAIN_GAP;
        const tt = t - tc;
        const s = START + (dist - START) * ((i + 1) / (CHAIN_N + 0.4));
        const x = nx * s + (stepRand(i + k * 9, 1) - 0.5) * 0.4;
        const z = nz * s + (stepRand(i + k * 9, 2) - 0.5) * 0.4;
        const fl = tt >= 0 ? Math.exp(-tt * 6) : 0;
        const idx = k * CHAIN_N + i;
        this.setFlare(this.chainFlares[idx], x, 0.7, z, 4.5 * fs, 2.2 * fs, fl * 1.1 * cfg.explosionGlow * g * fade, t, col);
        const rk = saturate(tt / 0.5);
        this.setRing(this.chainRings[idx], x, 0.06, z, 3.4, lerp(0.1, 0.9, Easing.outCubic(rk)), tt >= 0 ? (1 - rk) * 1.1 * cfg.ringGlow * g * fade : 0, t, col, 0.02);
        this.geyser(100 + idx, x, z, tt / 0.7, { count: 8, height: 2.4, radius: 0.35, lean: 0.8, width: 0.06, intensity: 1.1 * cfg.explosionGlow });
        this.once(`c${idx}`, tc, t, () => {
          this.impactBurst(x, 0.3, z, 0.55, col);
          this.ctx.shake?.add?.(0.03 * settings.global.explosionIntensity, 4.2, 22);
        });
      }

      /* ---- detonation on the dummy ---- */
      const tt = t - T_DET - k * 0.04;
      const fl = tt >= 0 ? Math.exp(-tt * 3.6) : 0;
      this.setFlare(this.detFlares[k], dp.x, 1.4, dp.z, 13 * fs, 4 * fs, fl * 1.4 * cfg.flareGlow * g * fade, t, col);
      const rk = saturate(tt / 0.55);
      this.setRing(this.detRings[k], dp.x, 1.4, dp.z, lerp(1.5, 10, Easing.outCubic(rk)), 0.6, tt >= 0 ? (1 - rk) * 1.2 * cfg.ringGlow * g * fade : 0, t, col, 0.06);
      this.geyser(200 + k, dp.x, dp.z, tt / 1.1, { count: 18, height: 5.5, radius: 0.6, lean: 0.7, width: 0.09, intensity: 1.4 * cfg.explosionGlow });
      this.once(`det${k}`, T_DET + k * 0.04, t, () => {
        this.impact(dp.x, dp.z, { radius: 2.6, intensity: 1.0, shake: 0.09, colorA: cfg.colorRed, colorB: '#ffffff' });
        this.impactBurst(dp.x, 1.3, dp.z, 1.4, col);
      });
    });

    /* ---- the frame ---- */
    {
      const tt = t - T_DET;
      const frame = tt >= 0 && tt < 0.35 ? 1 - tt / 0.35 : 0;
      const vig = (rage * 0.75 + det * 0.4) * (1 - smoothstep(T_DET + 0.4, T_DET + 1.6, t));
      this.setScreen(t, {
        lines: (frame * 0.9 + rage * 0.12 * (t < T_DET ? 1 : 0)) * cfg.impactFrame,
        vignette: vig * cfg.vignetteStrength,
        flash: tt >= 0 && tt < 0.06 ? 0.35 * cfg.impactFrame : 0,
        inner: 0.3,
        lineColor: '#120006',
        vignetteColor: cfg.colorRed,
        flashColor: '#ffe2d6'
      });
      this.aberration((det * 2.6 + rage * 0.35 * (t < T_DET ? 1 : 0)) * cfg.aberrationStrength);
      this.once('det', T_DET, t, () => {
        this.flash('#ff6a4a', 0.02, 0.3);
        this.ctx.shake?.add?.(0.18 * settings.global.explosionIntensity, 4.2, 22);
      });
    }

    // drifting embers off the cooling cracks
    if (t > T_RIP + 0.4 && t < DURATION - 1) {
      this.emitRate(this.embers, 'drift', 50 * cool, t, dt, () => {
        const k = Math.floor(rng.random() * 3);
        const dp = this._dummiesXZ[DUMMY_NAMES[k]];
        const s = 0.1 + rng.random() * 0.9;
        return {
          position: _p.set(this.centre.x + dp.x * s, 0.1, this.centre.z + dp.z * s), radius: 0.3,
          direction: _d.set(0, 1, 0), speed: 1.6, spread: 0.6, size: 0.05, life: 1.4, tint: getColor(cfg.colorEmber)
        };
      });
    }

    this.endStorm(t, col);
    this.boltMat.uniforms.uIntensity.value = cfg.crackGlow * g * fade;
    this.streakMat.uniforms.uHeadPower.value = 1.4;
    this.paintParticles(col, g);

    /* ---- dummies ---- */
    DUMMY_NAMES.forEach((name, k) => {
      const burn = smoothstep(T_DET, T_DET + 0.15, t) * (1 - smoothstep(4.2, 5.3, t));
      const crack = smoothstep(T_DET, T_DET + 0.4, t) * (1 - smoothstep(4.4, 5.4, t));
      this.ctx.dummies?.setStatus?.(name, 'burn', burn, {});
      this.ctx.dummies?.setStatus?.(name, 'crack', crack * 0.8, {});
      this.ctx.dummies?.setRim?.(name, cfg.colorRed, 2.0 + rage * 0.8 + burn * 2.0);
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(cfg.colorRed, (0.2 + rage * 0.4 + det * 0.6) * fade);
    const li = cfg.lightIntensity;
    const flick = 0.6 + 0.4 * stepRand(7, st);
    this.lights(
      dt,
      { x: 0, y: 1.2, z: 0, color: cfg.colorRed, intensity: (rage * 2.2 * flick + det * 3) * li * fade * 4, distance: 16 },
      { x: 0, y: 0.5, z: 2, color: cfg.colorEmber, intensity: (smoothstep(T_CHAIN, T_CHAIN + 0.2, t) * cool * 2.5 * flick + det * 4) * li * fade * 4, distance: 16 }
    );
  }
}
