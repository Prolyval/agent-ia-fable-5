import { Vector3 } from 'three';
import { NovaShot } from './NovaShot.js';
import { DUMMY_NAMES } from './ExtraShot.js';
import { stepRand } from './StormShot.js';
import { ParticleShape } from '../../particles/ParticleSystem.js';
import { settings } from '../../config/settings.js';
import { Easing, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import { buildExtraTube, createExtraShellMaterial } from '../../materials/shots/extra/ExtraKit.js';
import { buildStormQuad } from '../../materials/shots/extra/StormKit.js';
import { buildFloorDisc, createClockMaterial, createWaterVortexMaterial } from '../../materials/shots/extra/NovaKit.js';

/* -------------------------------------------------------------------------- */
/* 22 — Chrono Tide (`chrono`)                                                 */
/*                                                                            */
/*   0.00-0.80s  a clock sigil draws itself in the sky, hands racing          */
/*   0.70-1.00s  a pillar of light drops from the clock to the ground         */
/*   0.90-2.00s  a whirlpool opens and swells under the dummies              */
/*   1.60-3.20s  TIME STOP: the dummies freeze, the hands tick in hard steps, */
/*               droplets hang and spiral                                     */
/*   3.20s       the clock shatters; the tide crashes outward, water geysers  */
/*               burst under each dummy, time resumes                         */
/*   3.4-5.8s    spray settles, fade                                          */
/* -------------------------------------------------------------------------- */
const DURATION = 5.8;
const T_PILLAR = 0.7;
const T_POOL = 0.9;
const T_STOP = 1.6;
const T_BREAK = 3.2;

const _p = new Vector3();
const _d = new Vector3();
const _a = new Vector3();

export class ChronoAbility extends NovaShot {
  constructor(context) {
    super('chrono', context, DURATION);
  }

  build() {
    this.whirlMat = createWaterVortexMaterial();
    this.whirl = this.add(buildFloorDisc(), this.whirlMat, 4);
    this.whirl.position.y = 0.03;
    this.clockMat = createClockMaterial();
    this.clock = this.add(buildStormQuad(), this.clockMat, 16);
    this.pillarMat = createExtraShellMaterial();
    this.pillarMat.uniforms.uStreaks.value = 14;
    this.pillarMat.uniforms.uScroll.value = -3.0;
    this.pillarMat.uniforms.uNoise.value = 0.6;
    this.pillarMat.uniforms.uFadeBase.value = 0.05;
    this.pillarMat.uniforms.uFadeTop.value = 0.25;
    this.pillar = this.add(buildExtraTube({ radiusTop: 1, radiusBottom: 1, height: 1, radial: 40, heightSegs: 12 }), this.pillarMat, 10);
    this.buildStorm();
    this.buildScreen();
    this.clockFlare = this.addFlare();
    this.crashRing = this.addRing(false);
    this.crashRingB = this.addRing(false);
    this.hitFlares = DUMMY_NAMES.map(() => this.addFlare());
  }

  buildParticles() {
    this.buildStormParticles('chrono');
    this.drops = this.ctx.particles.get('chrono.drops', { capacity: 1600, shape: ParticleShape.STREAK, additive: true, swirl: true, stretch: true });
    this.drops.uniforms.uSwirl.value = 3.0;
    this.drops.uniforms.uDrag.value = 0.5;
    this.glass = this.ctx.particles.get('chrono.glass', { capacity: 600, shape: ParticleShape.CHIP, additive: true });
    this.glass.uniforms.uGravity.value.set(0, -6, 0);
    this.glass.uniforms.uDrag.value = 0.6;
  }

  clearFx() {
    if (!this.whirl) return;
    this.whirl.visible = false;
    this.clock.visible = false;
    this.pillar.visible = false;
    this.hideScreen();
    this.clearStorm();
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => {
      this.hitDummy(name, T_BREAK + 0.06 + k * 0.04, 1.0, '#e9fbff', 2.6, 0.5 * (k - 1));
    });
  }

  _colors(cfg) {
    return {
      core: cfg.colorFoam,
      glow: cfg.colorWater,
      edge: cfg.colorDeep,
      streakA: cfg.colorWater,
      streakB: cfg.colorDeep,
      spark: cfg.colorFoam,
      ember: cfg.colorWater,
      ink: cfg.colorDeep
    };
  }

  tick(t, dt, fade) {
    const cfg = settings.chrono;
    const g = settings.global.glow;
    const col = this._colors(cfg);
    this.beginStorm(t, 12);
    const st = this.step;
    const H = cfg.clockHeight;
    const R = cfg.tideRadius;
    const fs = cfg.flareSize;

    const draw = Easing.outCubic(saturate(t / 0.8));
    const stopped = t >= T_STOP && t < T_BREAK;
    const broken = t >= T_BREAK;
    const brk = broken ? Math.exp(-(t - T_BREAK) * 2.6) : 0;
    const pillarK = saturate((t - T_PILLAR) / 0.3);
    const pillarOff = smoothstep(T_BREAK, T_BREAK + 0.5, t);

    /* ---- the clock ---- */
    this.clock.visible = !broken && fade > 0.003;
    if (this.clock.visible) {
      const cam = this.ctx.camera;
      this.clock.position.set(0, H, 0);
      if (cam) this.clock.quaternion.copy(cam.quaternion);
      const s = cfg.clockSize * (0.6 + 0.4 * draw) * (1 + 0.04 * (stopped ? stepRand(1, Math.floor(t * 2)) : 0));
      this.clock.scale.set(s, s, 1);
      // hands race, then tick in hard half-second steps during the time stop
      let tm;
      if (t < T_STOP) tm = t * t * 6;
      else tm = T_STOP * T_STOP * 6 + Math.floor((t - T_STOP) * 2) * 0.6;
      const u = this.clockMat.uniforms;
      u.uShotTime.value = t;
      u.uStep.value = st;
      u.uReveal.value = draw;
      u.uMinute.value = tm * 2.0;
      u.uHour.value = tm * 0.25;
      u.uRunes.value = -t * 0.8;
      const tick = stopped ? Math.exp(-((t - T_STOP) % 0.5) * 10) : 0;
      u.uIntensity.value = (0.9 + tick * 0.6 + smoothstep(T_BREAK - 0.4, T_BREAK, t) * 0.8) * cfg.clockGlow * g * fade;
      u.uColorA.value.copy(getColor(cfg.colorFoam));
      u.uColorB.value.copy(getColor(cfg.colorWater));
    }
    const cf = broken ? brk * 1.2 : draw * 0.35 + (stopped ? Math.exp(-((t - T_STOP) % 0.5) * 8) * 0.5 : 0);
    this.setFlare(this.clockFlare, 0, H, 0, 14 * fs, 4.5 * fs, cf * cfg.flareGlow * g * fade, t, col);

    /* ---- the pillar ---- */
    this.pillar.visible = pillarK > 0 && pillarOff < 1 && fade > 0.003;
    if (this.pillar.visible) {
      const len = H * Easing.outCubic(pillarK);
      this.pillar.position.set(0, H - len, 0);
      const w = 0.55 * (1 + 0.6 * Math.exp(-(t - T_PILLAR) * 6)) * (1 - pillarOff);
      this.pillar.scale.set(w, len, w);
      const u = this.pillarMat.uniforms;
      u.uShotTime.value = t;
      u.uReveal.value = 1;
      u.uIntensity.value = 0.8 * cfg.pillarGlow * g * fade;
      u.uColorA.value.copy(getColor(cfg.colorFoam));
      u.uColorB.value.copy(getColor(cfg.colorDeep));
      u.uColorC.value.copy(getColor(cfg.colorWater));
    }

    /* ---- the whirlpool ---- */
    const grow = Easing.outCubic(saturate((t - T_POOL) / 1.1));
    const ebb = smoothstep(T_BREAK + 0.8, DURATION - 0.4, t);
    this.whirl.visible = grow > 0.001 && fade > 0.003;
    if (this.whirl.visible) {
      const size = 2 * R * 1.5;
      this.whirl.scale.set(size, 1, size);
      const u = this.whirlMat.uniforms;
      u.uShotTime.value = t;
      u.uStep.value = st;
      u.uRadius.value = (0.08 + 0.58 * grow) * (1 - ebb * 0.6);
      u.uSpin.value = stopped ? 0.15 : 2.0 * cfg.spinSpeed;
      u.uCrest.value = broken ? saturate((t - T_BREAK) / 0.9) : 0;
      u.uIntensity.value = (0.4 + brk * 0.15) * cfg.waterGlow * g * fade * (1 - ebb * 0.7);
      u.uColorDeep.value.copy(getColor(cfg.colorDeep));
      u.uColorWater.value.copy(getColor(cfg.colorWater));
      u.uColorFoam.value.copy(getColor(cfg.colorFoam));
    }
    // spiral of rising water around the pillar
    if (grow > 0.1 && !broken) {
      for (let i = 0; i < 3; i++) {
        const pts = [];
        for (let j = 0; j <= 16; j++) {
          const s = j / 16;
          const a = i * 2.094 + s * 5.5 + (stopped ? T_STOP : t) * 4 * cfg.spinSpeed;
          const r = lerp(R * 0.35 * grow, 0.7, s);
          pts.push(this.pt(Math.cos(a) * r, s * H * 0.8, Math.sin(a) * r));
        }
        this.streak(pts, pts.length, 0.13, 0.9 * grow, i * 2.3);
      }
    }

    /* ---- droplets: spiral in, then hang still ---- */
    if (grow > 0.1 && !broken) {
      this.emitRate(this.drops, 'drops', (stopped ? 20 : 120) * grow, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = R * (0.3 + rng.random() * 0.6) * grow;
        return {
          position: _p.set(this.centre.x + Math.cos(a) * r, 0.1, this.centre.z + Math.sin(a) * r),
          anchor: _a.set(this.centre.x, 0, this.centre.z),
          direction: _d.set(0, 1, 0), speed: 2.5 + rng.random() * 2, spread: 0.3, size: 0.06, life: 1.4,
          tint: getColor(cfg.colorFoam)
        };
      });
    }
    this.drops.uniforms.uDrag.value = stopped ? 6.0 : 0.5;
    this.drops.uniforms.uSwirl.value = stopped ? 0.2 : 3.0;
    this.drops.setGradient(getColor(cfg.colorFoam), getColor(cfg.colorWater), getColor(cfg.colorWater), getColor(cfg.colorDeep));
    this.drops.uniforms.uGlow.value = 1.3 * g;
    this.glass.setGradient(getColor(cfg.colorFoam), getColor(cfg.colorFoam), getColor(cfg.colorWater), getColor(cfg.colorDeep));
    this.glass.uniforms.uGlow.value = 1.4 * g;

    /* ---- the break + the tide ---- */
    {
      const tt = t - T_BREAK;
      const rk = saturate(tt / 0.9);
      this.setRing(this.crashRing, 0, 0.08, 0, 2 * R * 1.6, lerp(0.1, 0.95, Easing.outCubic(rk)), tt >= 0 ? (1 - rk) * 0.9 * cfg.ringGlow * g * fade : 0, t, col, 0.03);
      const rk2 = saturate((tt - 0.15) / 1.0);
      this.setRing(this.crashRingB, 0, 0.06, 0, 2 * R * 1.3, lerp(0.05, 0.9, Easing.outCubic(rk2)), tt >= 0.15 ? (1 - rk2) * 1.0 * cfg.ringGlow * g * fade : 0, t, col, 0.02);
      this.geyser(10, 0, 0, tt / 1.2, { count: 26, height: 5, radius: 1.2, lean: 1.0, width: 0.08, intensity: 0.9 * cfg.waterGlow });
      const frame = tt >= 0 && tt < 0.3 ? 1 - tt / 0.3 : 0;
      this.setScreen(t, {
        lines: frame * 0.8 * cfg.impactFrame,
        vignette: (stopped ? 0.45 : 0) * cfg.impactFrame,
        flash: tt >= 0 && tt < 0.06 ? 0.4 * cfg.impactFrame : 0,
        inner: 0.3,
        focus: _p.set(0, H, 0),
        lineColor: '#eafcff',
        vignetteColor: '#06203f',
        flashColor: '#effcff'
      });
      this.aberration((brk * 2.4 + (stopped ? 0.4 : 0)) * cfg.aberrationStrength);
      this.once('break', T_BREAK, t, () => {
        this.flash('#e9fbff', 0.02, 0.28);
        this.impact(0, 0, { radius: 6.5, intensity: 1.0, shake: 0.18, colorA: cfg.colorWater, colorB: '#ffffff' });
        this.glass.emit(Math.round(140 * settings.global.particleCount), {
          position: _p.set(this.centre.x, H, this.centre.z), radius: cfg.clockSize * 0.4,
          direction: _d.set(0, 0.3, 0), speed: 7, spread: 1.8, size: 0.2, life: 1.6, spin: 9, tint: getColor(cfg.colorFoam)
        });
      });
      DUMMY_NAMES.forEach((name, k) => {
        const dp = this._dummiesXZ[name];
        const bt = tt - 0.06 - k * 0.04;
        this.geyser(30 + k, dp.x, dp.z, bt / 1.0, { count: 16, height: 4.5, radius: 0.6, lean: 0.6, width: 0.09, intensity: 1.3 * cfg.waterGlow });
        const fl = bt >= 0 ? Math.exp(-bt * 4.5) : 0;
        this.setFlare(this.hitFlares[k], dp.x, 1.4, dp.z, 8 * fs, 2.6 * fs, fl * 1.1 * cfg.flareGlow * g * fade, t, col);
        this.once(`hit${k}`, T_BREAK + 0.06 + k * 0.04, t, () => {
          this.impact(dp.x, dp.z, { radius: 2.4, intensity: 0.9, shake: 0.06, colorA: cfg.colorWater, colorB: '#ffffff' });
          this.impactBurst(dp.x, 0.6, dp.z, 1.0, col);
        });
      });
    }

    this.endStorm(t, col);
    this.streakMat.uniforms.uHeadPower.value = 1.0;
    this.paintParticles(col, g);

    /* ---- dummies: frozen in time ---- */
    DUMMY_NAMES.forEach((name) => {
      this.ctx.dummies?.setFreeze?.(name, stopped ? 1 : 0);
      const holo = smoothstep(T_STOP, T_STOP + 0.3, t) * (1 - smoothstep(T_BREAK, T_BREAK + 0.2, t));
      const wet = smoothstep(T_BREAK, T_BREAK + 0.2, t) * (1 - smoothstep(4.3, 5.3, t));
      this.ctx.dummies?.setStatus?.(name, 'holo', holo * 0.8, {});
      this.ctx.dummies?.setStatus?.(name, 'frost', wet * 0.5, {});
      this.ctx.dummies?.setRim?.(name, cfg.colorWater, 2.0 + holo * 2.0 + wet);
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(cfg.colorWater, (0.2 + draw * 0.3 + grow * 0.2 + brk * 0.6) * fade);
    const li = cfg.lightIntensity;
    this.lights(
      dt,
      { x: 0, y: H, z: 0, color: cfg.colorFoam, intensity: (broken ? brk * 6 : draw * 2) * li * fade * 4, distance: 18 },
      { x: 0, y: 0.6, z: 0, color: cfg.colorWater, intensity: (grow * 2.5 * (1 - ebb) + brk * 3) * li * fade * 4, distance: 16 }
    );
  }
}
