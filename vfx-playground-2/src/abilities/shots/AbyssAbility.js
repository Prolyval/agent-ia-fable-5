import { Vector3 } from 'three';
import { NovaShot } from './NovaShot.js';
import { DUMMY_NAMES } from './ExtraShot.js';
import { boltSeed, stepRand } from './StormShot.js';
import { ParticleShape } from '../../particles/ParticleSystem.js';
import { settings } from '../../config/settings.js';
import { Easing, lerp, saturate, smoothstep } from '../../utils/math.js';
import { getColor } from '../../utils/color.js';
import { rng } from '../../utils/rng.js';
import {
  buildFloorDisc,
  buildOrbSphere,
  createOrbMaterial,
  createPortalMaterial
} from '../../materials/shots/extra/NovaKit.js';

/* -------------------------------------------------------------------------- */
/* 20 — Abyss Gate (`abyss`)                                                   */
/*                                                                            */
/*   0.00-0.70s  the ground tears open: a jagged black rift with an electric  */
/*               violet rim                                                   */
/*   0.70-2.80s  a galaxy spins inside; light, sparks and shards are sucked   */
/*               in; the dummies are dragged toward it                        */
/*   2.00-2.85s  a void orb rises out of the rift, lightning tethers it       */
/*   2.85-3.05s  the orb collapses on itself                                  */
/*   3.05s       DETONATION: impact frame, violet starburst, bolts onto the   */
/*               dummies, chromatic rings                                     */
/*   3.30-5.80s  the rift seals, fade                                         */
/* -------------------------------------------------------------------------- */
const DURATION = 5.8;
const T_OPEN = 0.7;
const T_ORB = 2.0;
const T_CRUSH = 2.85;
const T_BOOM = 3.05;
const T_CLOSE = 3.4;
const T_PULL = [1.1, 1.5, 1.9];
const OPEN_MAX = 0.8; // rift radius in portal-quad units

const _p = new Vector3();
const _d = new Vector3();
const _a = new Vector3();

export class AbyssAbility extends NovaShot {
  constructor(context) {
    super('abyss', context, DURATION);
  }

  build() {
    this.portalMat = createPortalMaterial();
    this.portal = this.add(buildFloorDisc(), this.portalMat, 4);
    this.portal.position.y = 0.03;
    this.voidMat = createOrbMaterial({ isVoid: true });
    this.voidOrb = this.add(buildOrbSphere(), this.voidMat, 12);
    this.auraMat = createOrbMaterial();
    this.aura = this.add(buildOrbSphere(), this.auraMat, 13);
    this.buildStorm();
    this.buildScreen();
    this.boomFlare = this.addFlare();
    this.boomRing = this.addRing(true);
    this.floorRing = this.addRing(false);
    this.hitFlares = DUMMY_NAMES.map(() => this.addFlare());
  }

  buildParticles() {
    this.buildStormParticles('abyss');
    this.motes = this.ctx.particles.get('abyss.motes', { capacity: 1400, shape: ParticleShape.STREAK, additive: true, swirl: true, stretch: true });
    this.motes.uniforms.uSwirl.value = 5.0;
    this.motes.uniforms.uDrag.value = 0.3;
    this.shards = this.ctx.particles.get('abyss.shards', { capacity: 900, shape: ParticleShape.CHIP, additive: false, swirl: true });
    this.shards.uniforms.uSwirl.value = 3.5;
    this.shards.uniforms.uDrag.value = 0.4;
  }

  clearFx() {
    if (!this.portal) return;
    this.portal.visible = false;
    this.voidOrb.visible = false;
    this.aura.visible = false;
    this.hideScreen();
    this.clearStorm();
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => {
      const dp = this._dummiesXZ[name];
      const dist = Math.max(0.001, Math.hypot(dp.x, dp.z));
      this.ctx.dummies?.hit?.(name, {
        time: T_PULL[k], strength: 0.45, dir: { x: -dp.x / dist, z: -dp.z / dist },
        stiffness: 55, damping: 0.32, twist: 0.7, flashColor: '#b88cff', flashIntensity: 1.2
      });
      this.hitDummy(name, T_BOOM + 0.1 + k * 0.05, 1.0, '#ffffff', 2.6, 0.5 * (k - 1));
    });
  }

  _colors(cfg) {
    return {
      core: cfg.colorHot,
      glow: cfg.colorVoid,
      edge: cfg.colorDeep,
      streakA: cfg.colorRim,
      streakB: cfg.colorVoid,
      spark: cfg.colorRim,
      ember: cfg.colorRim,
      ink: cfg.colorInk
    };
  }

  tick(t, dt, fade) {
    const cfg = settings.abyss;
    const g = settings.global.glow;
    const col = this._colors(cfg);
    this.beginStorm(t, 12);
    const st = this.step;
    const R = cfg.portalRadius;

    const opening = Easing.outBack ? Easing.outBack(saturate(t / T_OPEN)) : Easing.outCubic(saturate(t / T_OPEN));
    const closing = Easing.inCubic(saturate((t - T_CLOSE) / 1.6));
    const open = OPEN_MAX * Math.max(0, opening) * (1 - closing);
    const live = smoothstep(0.2, T_OPEN, t) * (1 - closing);
    const rise = Easing.outCubic(saturate((t - T_ORB) / 0.7));
    const crush = Easing.inCubic(saturate((t - T_CRUSH) / (T_BOOM - T_CRUSH)));
    const boom = t >= T_BOOM ? Math.exp(-(t - T_BOOM) * 2.5) : 0;
    const orbY = lerp(0.2, cfg.orbHeight, rise);

    /* ---- the rift ---- */
    this.portal.visible = open > 0.004 && fade > 0.003;
    if (this.portal.visible) {
      const size = (2 * R) / OPEN_MAX;
      this.portal.scale.set(size, 1, size);
      const u = this.portalMat.uniforms;
      u.uShotTime.value = t;
      u.uStep.value = st;
      u.uOpen.value = open;
      u.uSpin.value = 1.4 * cfg.spinSpeed * (1 + crush * 2);
      u.uIntensity.value = Math.min(1, cfg.portalGlow * fade * (1 + boom * 0.5));
      u.uColorDeep.value.copy(getColor(cfg.colorDeep));
      u.uColorMid.value.copy(getColor(cfg.colorVoid));
      u.uColorHot.value.copy(getColor(cfg.colorHot));
      u.uColorRim.value.copy(getColor(cfg.colorRim));
    }

    // rim arcs crawling around the tear
    if (live > 0.1) {
      for (let j = 0; j < 4; j++) {
        if (stepRand(j, st) < 0.35) continue;
        const a0 = stepRand(j + 10, st) * Math.PI * 2;
        const a1 = a0 + 0.6 + stepRand(j + 20, st) * 0.9;
        const rr = R * (open / OPEN_MAX);
        this.bolt(boltSeed(j, st), this.pt(Math.cos(a0) * rr, 0.08, Math.sin(a0) * rr), this.pt(Math.cos(a1) * rr, 0.08, Math.sin(a1) * rr),
          0.07, 1.1 * live, { levels: 4, jag: 0.35, branches: 1 });
      }
    }

    /* ---- the orb ---- */
    const orbOn = t >= T_ORB && t < T_BOOM;
    const orbS = cfg.orbSize * rise * (1 - crush * 0.8) * (1 + 0.05 * stepRand(5, st));
    this.voidOrb.visible = orbOn && orbS > 0.01 && fade > 0.003;
    this.aura.visible = this.voidOrb.visible;
    if (this.voidOrb.visible) {
      this.voidOrb.position.set(0, orbY, 0);
      this.voidOrb.scale.setScalar(orbS);
      this.aura.position.set(0, orbY, 0);
      this.aura.scale.setScalar(orbS * 1.12);
      const v = this.voidMat.uniforms;
      v.uShotTime.value = t;
      v.uStep.value = st;
      v.uIntensity.value = cfg.orbGlow;
      v.uColorA.value.copy(getColor(cfg.colorRim));
      v.uColorB.value.copy(getColor(cfg.colorVoid));
      const a = this.auraMat.uniforms;
      a.uShotTime.value = t;
      a.uStep.value = st;
      a.uCore.value = crush * 1.8;
      a.uIntensity.value = (0.22 + crush * 1.3) * cfg.orbGlow * g;
      a.uColorCore.value.copy(getColor(cfg.colorHot));
      a.uColorA.value.copy(getColor(cfg.colorRim));
      a.uColorB.value.copy(getColor(cfg.colorVoid));
      // tethers from the rim to the orb
      for (let j = 0; j < 3; j++) {
        if (stepRand(j + 40, st) < 0.3) continue;
        const ang = (j / 3) * Math.PI * 2 + st * 0.3;
        const rr = R * 0.85;
        this.bolt(boltSeed(40 + j, st), this.pt(Math.cos(ang) * rr, 0.1, Math.sin(ang) * rr), this.pt(0, orbY, 0),
          0.08, 1.2 * rise, { levels: 5, jag: 0.25, branches: 2 });
      }
    }

    /* ---- suction ---- */
    if (live > 0.2 && t < T_BOOM) {
      this.emitRate(this.motes, 'motes', 130 * live, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = R * (1.2 + rng.random() * 1.2);
        return {
          position: _p.set(this.centre.x + Math.cos(a) * r, 0.2 + rng.random() * 2.5, this.centre.z + Math.sin(a) * r),
          anchor: _a.set(this.centre.x, orbOn ? orbY : 0, this.centre.z),
          direction: _d.set(-Math.cos(a), -0.2, -Math.sin(a)),
          speed: 5.5, spread: 0.2, size: 0.07, life: 1.0, tint: getColor(cfg.colorRim)
        };
      });
      this.emitRate(this.shards, 'shards', 45 * live, t, dt, () => {
        const a = rng.random() * Math.PI * 2;
        const r = R * (1.1 + rng.random());
        return {
          position: _p.set(this.centre.x + Math.cos(a) * r, 0.1, this.centre.z + Math.sin(a) * r),
          anchor: _a.set(this.centre.x, 0, this.centre.z),
          direction: _d.set(-Math.cos(a), 0.5, -Math.sin(a)),
          speed: 3.5, spread: 0.3, size: 0.24, life: 1.3, spin: 7, tint: getColor(cfg.colorInk)
        };
      });
    }
    this.motes.setGradient(getColor(cfg.colorHot), getColor(cfg.colorRim), getColor(cfg.colorVoid), getColor(cfg.colorDeep));
    this.motes.uniforms.uGlow.value = 1.5 * g;
    const ink = getColor(cfg.colorInk);
    this.shards.setGradient(ink, ink, ink, ink);

    /* ---- detonation ---- */
    {
      const tt = t - T_BOOM;
      const fs = cfg.flareSize;
      this.setFlare(this.boomFlare, 0, orbY, 0, 24 * fs, 7 * fs, boom * 1.8 * cfg.flareGlow * g * fade, t, col);
      const rk = saturate(tt / 0.55);
      this.setRing(this.boomRing, 0, orbY, 0, lerp(2, 22, Easing.outCubic(rk)), 0.6, tt >= 0 ? (1 - rk) * 1.3 * cfg.ringGlow * g * fade : 0, t, col, 0.06);
      const fk = saturate(tt / 0.85);
      this.setRing(this.floorRing, 0, 0.09, 0, 17, lerp(0.05, 0.95, Easing.outCubic(fk)), tt >= 0 ? (1 - fk) * 1.3 * cfg.ringGlow * g * fade : 0, t, col, 0.035);
      // the build-up darkens the frame with converging lines, the hit inverts to white
      const build = smoothstep(T_CRUSH - 0.3, T_BOOM, t) * (t < T_BOOM ? 1 : 0);
      const frame = tt >= 0 && tt < 0.3 ? 1 - tt / 0.3 : 0;
      const white = tt >= 0 && tt < 0.06;
      this.setScreen(t, {
        lines: (build * 0.45 + frame * 0.9) * cfg.impactFrame,
        vignette: build * 0.55 * cfg.impactFrame,
        flash: white ? 0.35 * cfg.impactFrame : 0,
        inner: lerp(0.5, 0.2, build),
        focus: _p.set(0, orbY, 0),
        lineColor: t < T_BOOM ? '#c79bff' : '#f1e6ff',
        vignetteColor: '#05020c',
        flashColor: '#f6efff'
      });
      this.aberration((boom * 2.8 + build * 0.8) * cfg.aberrationStrength);
      this.radialStreaks(60, 0, 0, saturate(tt / 0.8), { count: 30, reach: 8, length: 2.6, width: 0.1, intensity: 1.3 });

      DUMMY_NAMES.forEach((name, k) => {
        const dp = this._dummiesXZ[name];
        const bt = tt - 0.08 - k * 0.05;
        if (bt >= 0 && bt < 0.45) {
          const e = bt < 0.05 ? 1.5 : Math.exp(-(bt - 0.05) * 6);
          this.bolt(boltSeed(70 + k, st), this.pt(0, orbY, 0), this.pt(dp.x, 1.3, dp.z), 0.2, e * 1.5, { levels: 6, jag: 0.25, branches: 3 });
        }
        const fl = bt >= 0 ? Math.exp(-bt * 5) : 0;
        this.setFlare(this.hitFlares[k], dp.x, 1.4, dp.z, 7 * fs, 2.4 * fs, fl * 1.1 * cfg.flareGlow * g * fade, t, col);
        this.once(`hit${k}`, T_BOOM + 0.08 + k * 0.05, t, () => {
          this.impact(dp.x, dp.z, { radius: 2.2, intensity: 0.85, shake: 0.06, colorA: cfg.colorVoid, colorB: '#ffffff' });
          this.impactBurst(dp.x, 1.3, dp.z, 1.0, col);
        });
      });
      this.once('boom', T_BOOM, t, () => {
        this.flash('#f1e6ff', 0.02, 0.28);
        this.impact(0, 0, { radius: 6, intensity: 1.1, shake: 0.22, colorA: cfg.colorVoid, colorB: '#ffffff' });
        this.impactBurst(0, orbY, 0, 2.4, col);
      });
    }

    this.endStorm(t, col);
    this.boltMat.uniforms.uIntensity.value = cfg.boltGlow * g * fade;
    this.paintParticles(col, g);

    /* ---- dummies ---- */
    DUMMY_NAMES.forEach((name, k) => {
      const drain = smoothstep(T_PULL[k], T_PULL[k] + 0.5, t) * (1 - smoothstep(T_BOOM, T_BOOM + 0.3, t));
      const shock = smoothstep(T_BOOM, T_BOOM + 0.1, t) * (1 - smoothstep(4.3, 5.3, t));
      this.ctx.dummies?.setStatus?.(name, 'drain', drain * 0.8, {});
      this.ctx.dummies?.setStatus?.(name, 'electric', shock, {});
      this.ctx.dummies?.setRim?.(name, cfg.colorRim, 2.0 + drain * 1.5 + shock * 2.0);
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(cfg.colorVoid, (0.15 + live * 0.35 + boom * 0.7) * fade);
    const li = cfg.lightIntensity;
    const flick = 0.6 + 0.4 * stepRand(3, st);
    this.lights(
      dt,
      { x: 0, y: 0.6, z: 0, color: cfg.colorVoid, intensity: live * 2.5 * flick * li * fade * 4, distance: 14 },
      { x: 0, y: orbY, z: 0, color: cfg.colorHot, intensity: (crush * 3 + boom * 7) * li * fade * 4, distance: 20 }
    );
  }
}
