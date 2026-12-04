import { StormShot, boltSeed, stepRand } from './StormShot.js';
import { DUMMY_NAMES } from './ExtraShot.js';
import { settings } from '../../config/settings.js';
import { Easing, lerp, saturate, smoothstep } from '../../utils/math.js';
import {
  FloorMode,
  buildExtraFloorQuad,
  createExtraFloorMaterial
} from '../../materials/shots/extra/ExtraKit.js';

/* -------------------------------------------------------------------------- */
/* 16 — Raijin Descent (`raijin`)                                              */
/*                                                                            */
/*   0.00-1.40s  static crawls over the floor; arcs skitter around the rim    */
/*   0.60-1.60s  the sky answers: ten warning strikes rain around the arena   */
/*   1.70-2.30s  three god-bolts hit the dummies, one every 0.3s              */
/*               (starburst + floor shock ring + sparks / embers / ink)       */
/*   3.00s       JUDGMENT: six bolts converge on the centre, giant flare with */
/*               anamorphic streak, chromatic shock ring, RGB-split screen    */
/*   3.20-4.80s  electricity keeps crawling over the dummies and the floor    */
/*   4.80-5.60s  fade                                                         */
/* -------------------------------------------------------------------------- */
const DURATION = 5.6;
const T_SKY_START = 0.6;
const SKY_STRIKES = 10;
const T_HIT = [1.7, 2.0, 2.3];
const T_JUDGE = 3.0;
const T_CRAWL_END = 4.8;

const _strikes = Array.from({ length: SKY_STRIKES }, (_, i) => {
  const a = stepRand(i, 3) * Math.PI * 2;
  const r = 2.0 + stepRand(i, 7) * 3.6;
  return { t: T_SKY_START + i * 0.1 + stepRand(i, 11) * 0.05, x: Math.cos(a) * r, z: Math.sin(a) * r };
});

export class RaijinAbility extends StormShot {
  constructor(context) {
    super('raijin', context, DURATION);
  }

  build() {
    this.floorMesh = this.add(buildExtraFloorQuad(16), createExtraFloorMaterial(FloorMode.STORM), 3);
    this.floorMesh.position.y = 0.02;
    this.buildStorm();
    this.hitFlares = DUMMY_NAMES.map(() => this.addFlare());
    this.hitRings = DUMMY_NAMES.map(() => this.addRing(false));
    this.judgeFlare = this.addFlare();
    this.judgeRing = this.addRing(true);
    this.judgeFloorRing = this.addRing(false);
  }

  buildParticles() {
    this.buildStormParticles('raijin');
  }

  clearFx() {
    if (!this.floorMesh) return;
    this.floorMesh.visible = false;
    this.clearStorm();
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => this.hitDummy(name, T_HIT[k] + 0.03, 0.8, '#bfe4ff', 2.2, 0.35 * (k - 1)));
    DUMMY_NAMES.forEach((name, k) => this.hitDummy(name, T_JUDGE + 0.05, 1.0, '#ffffff', 2.6, -0.3 * (k - 1)));
  }

  _colors(cfg) {
    return {
      core: cfg.colorBoltCore,
      glow: cfg.colorBoltGlow,
      edge: cfg.colorBoltEdge,
      spark: cfg.colorSpark,
      ember: cfg.colorEmber,
      ink: cfg.colorInk
    };
  }

  tick(t, dt, fade) {
    const cfg = settings.raijin;
    const g = settings.global.glow;
    const col = this._colors(cfg);
    const fps = cfg.flickerRate;
    const bw = 0.16 * cfg.boltWidth;
    this.beginStorm(t, fps);
    const st = this.step;

    /* ---- floor: electric crawl, peaks on every strike ---- */
    const strikePulse = Math.max(
      ...T_HIT.map((h) => (t >= h ? Math.exp(-(t - h) * 5) : 0)),
      t >= T_JUDGE ? Math.exp(-(t - T_JUDGE) * 2.5) * 1.6 : 0
    );
    const fu = this.floorMesh.material.uniforms;
    this.floorMesh.visible = fade > 0.003;
    fu.uShotTime.value = t;
    fu.uReveal.value = Easing.outCubic(saturate(t / 1.2));
    fu.uRadius.value = cfg.stormRadius;
    fu.uIntensity.value = (0.55 + strikePulse * 0.9) * cfg.floorGlow * g * fade;
    fu.uColorA.value.set(col.core).lerp(this.floorMesh.material.uniforms.uColorB.value.set(col.glow), 0.4);
    fu.uColorB.value.set(col.glow);
    fu.uColorC.value.set(col.edge);

    /* ---- rim arcs crawling over the floor ---- */
    const rimOn = smoothstep(0.05, 0.4, t) * (1 - smoothstep(T_JUDGE - 0.3, T_JUDGE, t));
    if (rimOn > 0.01) {
      for (let i = 0; i < 4; i++) {
        if (stepRand(i + 40, st) < 0.35) continue; // arcs blink in and out
        const a0 = stepRand(i, st) * Math.PI * 2;
        const a1 = a0 + 0.5 + stepRand(i + 9, st) * 0.9;
        const r = cfg.stormRadius * (0.75 + 0.2 * stepRand(i + 5, st));
        this.bolt(
          boltSeed(i + 100, st),
          this.pt(Math.cos(a0) * r, 0.06, Math.sin(a0) * r),
          this.pt(Math.cos(a1) * r, 0.06, Math.sin(a1) * r),
          bw * 0.45, 0.9 * rimOn, { levels: 4, jag: 0.22, branches: 1 }
        );
      }
    }

    /* ---- warning strikes ---- */
    for (let i = 0; i < SKY_STRIKES; i++) {
      const s = _strikes[i];
      const tt = t - s.t;
      if (tt < 0 || tt > 0.16) continue;
      const k = (1 - tt / 0.16) * (0.6 + 0.4 * stepRand(i, st));
      this.bolt(
        boltSeed(i + 200, st),
        this.pt(s.x * 0.4 + 1.5, 13 * cfg.strikeHeight, s.z * 0.4 - 1),
        this.pt(s.x, 0, s.z),
        bw * 0.8, 1.2 * k, { levels: 6, jag: 0.28, branches: 2 }
      );
      this.once(`warn${i}`, s.t, t, () => {
        this.impact(s.x, s.z, { radius: 0.9, intensity: 0.45, shake: 0.02, colorA: cfg.colorBoltGlow, colorB: '#ffffff' });
        this.crackle(s.x, 0.2, s.z, 18, col);
      });
    }

    /* ---- god-bolts on the dummies ---- */
    DUMMY_NAMES.forEach((name, k) => {
      const dp = this._dummiesXZ[name];
      const tt = t - T_HIT[k];
      const live = tt >= 0 && tt < 0.42;
      if (live) {
        const env = tt < 0.06 ? 1.4 : Math.exp(-(tt - 0.06) * 6);
        for (let j = 0; j < 3; j++) {
          if (j > 0 && stepRand(j + k * 5, st) < 0.4) continue;
          this.bolt(
            boltSeed(300 + k * 10 + j, st),
            this.pt(dp.x * 0.3 + (j - 1) * 1.6, 15 * cfg.strikeHeight, dp.z * 0.3 + (j - 1) * 0.8),
            this.pt(dp.x + (j - 1) * 0.25, j === 0 ? 0 : 1.4, dp.z),
            bw * (j === 0 ? 1.4 : 0.8), env * (j === 0 ? 1.6 : 1.0), { levels: 6, jag: 0.26, branches: 3 }
          );
        }
      }
      // flare + floor ring per hit
      const fl = tt >= 0 ? Math.exp(-tt * 5.5) : 0;
      this.setFlare(this.hitFlares[k], dp.x, 1.5, dp.z, 7.5 * cfg.flareSize, 3.0 * cfg.flareSize, fl * 1.3 * cfg.flareGlow * g * fade, t, col);
      const ringK = saturate(tt / 0.45);
      this.setRing(this.hitRings[k], dp.x, 0.05, dp.z, 6, lerp(0.08, 0.85, Easing.outCubic(ringK)),
        tt >= 0 ? (1 - ringK) * 1.2 * cfg.ringGlow * g * fade : 0, t, col, 0.02);
      this.once(`hit${k}`, T_HIT[k], t, () => {
        this.impact(dp.x, dp.z, { radius: 2.2, intensity: 0.9, shake: 0.09, colorA: cfg.colorBoltGlow, colorB: '#ffffff' });
        this.impactBurst(dp.x, 1.3, dp.z, 1.0, col);
        this.flash(cfg.colorBoltGlow, 0.012, 0.16);
      });
    });

    /* ---- judgment ---- */
    {
      const tt = t - T_JUDGE;
      if (tt >= 0 && tt < 0.55) {
        const env = tt < 0.08 ? 1.6 : Math.exp(-(tt - 0.08) * 4.5);
        for (let j = 0; j < 6; j++) {
          const a = (j / 6) * Math.PI * 2 + 0.3;
          this.bolt(
            boltSeed(500 + j, st),
            this.pt(Math.cos(a) * 5.5, 14 * cfg.strikeHeight, Math.sin(a) * 5.5),
            this.pt(Math.cos(a) * 0.25, 0, Math.sin(a) * 0.25),
            bw * 1.5, env * 1.5, { levels: 6, jag: 0.24, branches: 3 }
          );
        }
        // a white-hot spine straight down the middle
        this.bolt(boltSeed(560, st), this.pt(0, 16, 0), this.pt(0, 0, 0), bw * 2.4, env * 2.0, { levels: 5, jag: 0.12, branches: 4 });
      }
      const fl = tt >= 0 ? Math.exp(-tt * 3.2) : 0;
      this.setFlare(this.judgeFlare, 0, 1.4, 0, 18 * cfg.flareSize, 6 * cfg.flareSize, fl * 1.8 * cfg.flareGlow * g * fade, t, col);
      const rk = saturate(tt / 0.6);
      this.setRing(this.judgeRing, 0, 1.6, 0, lerp(3, 22, Easing.outCubic(rk)), 0.6,
        tt >= 0 ? (1 - rk) * 1.3 * cfg.ringGlow * g * fade : 0, t, col, 0.05);
      this.setRing(this.judgeFloorRing, 0, 0.06, 0, 14, lerp(0.05, 0.9, Easing.outCubic(saturate(tt / 0.7))),
        tt >= 0 ? (1 - saturate(tt / 0.7)) * 1.3 * cfg.ringGlow * g * fade : 0, t, col, 0.025);
      this.aberration(fl * 2.6 * cfg.aberrationStrength);
      this.once('judge', T_JUDGE, t, () => {
        this.impact(0, 0, { radius: 5.2, intensity: 1.0, shake: 0.2, colorA: cfg.colorBoltGlow, colorB: '#ffffff' });
        this.flash('#e8f4ff', 0.02, 0.32);
        this.impactBurst(0, 0.6, 0, 2.6, col);
        DUMMY_NAMES.forEach((name) => {
          const dp = this._dummiesXZ[name];
          this.impactBurst(dp.x, 1.2, dp.z, 0.7, col);
        });
      });
    }

    /* ---- electricity crawling over the dummies afterwards ---- */
    const crawl = smoothstep(T_HIT[0], T_HIT[0] + 0.2, t) * (1 - smoothstep(T_CRAWL_END - 0.6, T_CRAWL_END, t));
    DUMMY_NAMES.forEach((name, k) => {
      if (t < T_HIT[k] + 0.3 || crawl < 0.01) return;
      const dp = this._dummiesXZ[name];
      for (let j = 0; j < 2; j++) {
        if (stepRand(k * 7 + j, st) < 0.45) continue;
        const a0 = stepRand(k + j * 3, st + 1) * Math.PI * 2;
        const a1 = a0 + 1.5 + stepRand(k + 2, st) * 2;
        const y0 = 0.3 + stepRand(k + 8, st) * 2.2;
        const y1 = 0.3 + stepRand(k + 13, st) * 2.2;
        this.bolt(
          boltSeed(700 + k * 4 + j, st),
          this.pt(dp.x + Math.cos(a0) * 0.55, y0, dp.z + Math.sin(a0) * 0.55),
          this.pt(dp.x + Math.cos(a1) * 0.55, y1, dp.z + Math.sin(a1) * 0.55),
          bw * 0.35, 0.9 * crawl, { levels: 4, jag: 0.35, branches: 1 }
        );
      }
      if (stepRand(k + 50, st) < 0.3 * crawl) this.crackle(dp.x, 1.2, dp.z, 2, col);
    });

    this.endStorm(t, col);
    this.boltMat.uniforms.uIntensity.value = cfg.boltGlow * g * fade;
    this.paintParticles(col, cfg.sparkGlow * g);

    /* ---- dummies ---- */
    DUMMY_NAMES.forEach((name, k) => {
      const e = smoothstep(T_HIT[k], T_HIT[k] + 0.1, t) * (1 - smoothstep(T_CRAWL_END - 0.4, T_CRAWL_END + 0.4, t));
      this.ctx.dummies?.setStatus?.(name, 'electric', e, {});
      this.ctx.dummies?.setRim?.(name, cfg.colorBoltGlow, 2.0 + e * 2.0 * (0.6 + 0.4 * stepRand(k, st)));
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(cfg.colorBoltGlow, (0.3 + strikePulse * 0.6) * smoothstep(0.1, 0.6, t) * fade);
    const li = cfg.lightIntensity;
    const flick = 0.55 + 0.45 * stepRand(1, st);
    this.lights(
      dt,
      { x: 0, y: 2.2, z: 0, color: cfg.colorBoltGlow, intensity: (smoothstep(0.1, 1.0, t) * 1.4 * flick + strikePulse * 6) * li * fade * 4, distance: 16 },
      { x: 0, y: 6, z: 0, color: cfg.colorBoltCore, intensity: strikePulse * 4 * li * fade * 4, distance: 20 }
    );
  }
}
