import { Vector3 } from 'three';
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
/* 17 — Flash Step (`flashstep`)                                               */
/*                                                                            */
/*   0.00-0.45s  charge: speed lines rush inward, sparks crackle at centre    */
/*   0.45-1.40s  four light-speed dashes: centre → back → left → right →      */
/*               centre. Each arrival carves an X of two slashes in a dummy   */
/*   1.40-T_REL  time stops: dummies freeze, the slashes hang in the air,     */
/*               flickering (length set by `freezeTime`)                      */
/*   T_REL       release: every slash detonates at once — starburst flares,   */
/*               chromatic rings, ink shards, RGB-split screen                */
/*   then        sparks rain down, floor cracks fade                          */
/* -------------------------------------------------------------------------- */
const DURATION = 5.4;
const T_DASH0 = 0.45;
const DASH_GAP = 0.24;
const DASH_TRAVEL = 0.085;
const CHEST = 1.35;

const _route = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
const _a = new Vector3();
const _b = new Vector3();
const _t = new Vector3();
const _n = new Vector3();
const _up = new Vector3(0, 1, 0);

export class FlashStepAbility extends StormShot {
  constructor(context) {
    super('flashstep', context, DURATION);
    this._pts = Array.from({ length: 40 }, () => new Vector3());
    this._tRel = 2.3;
  }

  build() {
    this.floorMesh = this.add(buildExtraFloorQuad(16), createExtraFloorMaterial(FloorMode.STORM), 3);
    this.floorMesh.position.y = 0.02;
    this.buildStorm();
    this.chargeRing = this.addRing(true);
    this.relFlares = DUMMY_NAMES.map(() => this.addFlare());
    this.relRings = DUMMY_NAMES.map(() => this.addRing(true));
    this.relFloorRings = DUMMY_NAMES.map(() => this.addRing(false));
    this.arriveFlare = this.addFlare();
  }

  buildParticles() {
    this.buildStormParticles('flashstep');
  }

  clearFx() {
    if (!this.floorMesh) return;
    this.floorMesh.visible = false;
    this.clearStorm();
  }

  _release() {
    return 1.5 + Math.min(1.8, Math.max(0.2, settings.flashstep.freezeTime));
  }

  scheduleHits() {
    this._tRel = this._release();
    DUMMY_NAMES.forEach((name, k) => {
      this.hitDummy(name, T_DASH0 + k * DASH_GAP + DASH_TRAVEL, 0.35, '#cfeaff', 1.5, 0.2);
      this.hitDummy(name, this._tRel + 0.03, 1.0, '#ffffff', 2.6, 0.45 * (k - 1));
    });
  }

  afterSpawn() {
    _route[0].set(0, CHEST, 0);
    DUMMY_NAMES.forEach((name, k) => {
      const dp = this._dummiesXZ[name];
      _route[k + 1].set(dp.x, CHEST, dp.z);
    });
    _route[4].set(0, CHEST, 0);
  }

  _colors(cfg) {
    return {
      core: cfg.colorCore,
      glow: cfg.colorDash,
      edge: cfg.colorDashDeep,
      streakA: cfg.colorDash,
      streakB: cfg.colorDashDeep,
      spark: cfg.colorSpark,
      ember: cfg.colorEmber,
      ink: cfg.colorInk
    };
  }

  /** Fill `this._pts` with an arched path from a to b, between fractions s0..s1. */
  _dashPath(a, b, s0, s1, bow, n) {
    for (let i = 0; i < n; i++) {
      const s = lerp(s0, s1, i / (n - 1));
      this._pts[i].lerpVectors(a, b, s);
      this._pts[i].y += Math.sin(Math.PI * s) * bow;
    }
    return n;
  }

  /** Fill `this._pts` with a slash arc across a dummy, between fractions s0..s1. */
  _slashPath(centre, tangent, tilt, radius, s0, s1, n) {
    // the arc lives in the plane spanned by `tangent` and up, rotated by `tilt`
    const c = Math.cos(tilt);
    const s = Math.sin(tilt);
    _n.copy(tangent).multiplyScalar(c).addScaledVector(_up, s); // long axis
    _t.copy(_up).multiplyScalar(c).addScaledVector(tangent, -s); // bow axis
    for (let i = 0; i < n; i++) {
      const u = lerp(s0, s1, i / (n - 1)) * 2 - 1; // -1..1 along the cut
      this._pts[i].copy(centre).addScaledVector(_n, u * radius).addScaledVector(_t, (1 - u * u) * radius * 0.28);
    }
    return n;
  }

  tick(t, dt, fade) {
    const cfg = settings.flashstep;
    const g = settings.global.glow;
    const col = this._colors(cfg);
    const tRel = this._tRel;
    this.beginStorm(t, 12);
    const st = this.step;
    const dw = 0.32 * cfg.dashWidth;

    /* ---- floor ---- */
    const relPulse = t >= tRel ? Math.exp(-(t - tRel) * 2.2) : 0;
    const fu = this.floorMesh.material.uniforms;
    this.floorMesh.visible = fade > 0.003;
    fu.uShotTime.value = t;
    fu.uReveal.value = t < tRel ? Easing.outCubic(saturate(t / 0.6)) * 0.35 : lerp(0.35, 1, Easing.outCubic(saturate((t - tRel) / 0.5)));
    fu.uRadius.value = 6.2;
    fu.uIntensity.value = (0.45 + relPulse * 1.2) * cfg.floorGlow * g * fade;
    fu.uColorA.value.set(col.core);
    fu.uColorB.value.set(col.glow);
    fu.uColorC.value.set(col.edge);

    /* ---- charge: inward ring + crackle ---- */
    {
      const k = saturate(t / T_DASH0);
      const on = t < T_DASH0 + 0.05 ? 1 : 0;
      this.setRing(this.chargeRing, 0, CHEST, 0, lerp(14, 1.5, Easing.inCubic(k)), 0.6, on * smoothstep(0, 0.15, t) * 1.1 * cfg.ringGlow * g, t, col, 0.04);
      if (t < T_DASH0) {
        for (let j = 0; j < 3; j++) {
          if (stepRand(j, st) < 0.4) continue;
          const a = stepRand(j + 3, st) * Math.PI * 2;
          this.bolt(boltSeed(10 + j, st), this.pt(0, CHEST, 0),
            this.pt(Math.cos(a) * 1.1 * k, CHEST + (stepRand(j + 6, st) - 0.5) * 1.4, Math.sin(a) * 1.1 * k),
            0.07, 1.0 * k, { levels: 4, jag: 0.35, branches: 1 });
        }
      }
    }

    /* ---- dashes ---- */
    for (let k = 0; k < 4; k++) {
      const ts = T_DASH0 + k * DASH_GAP;
      const tt = t - ts;
      if (tt < 0) continue;
      const head = Easing.outQuad(saturate(tt / DASH_TRAVEL));
      const tail = Easing.inQuad(saturate((tt - 0.05) / 0.32));
      const a = _route[k];
      const b = _route[k + 1];
      if (tail < head - 0.002) {
        const n = this._dashPath(a, b, tail, head, 0.35 + 0.15 * k, 24);
        this.streak(this._pts, n, dw * (1.2 - 0.4 * tail), 1.6, k * 1.7);
      }
      // a faint after-image of the path hangs until the release
      if (t < tRel + 0.15 && head >= 1) {
        const ghost = (t < tRel ? 0.18 + 0.1 * stepRand(k, st) : 1.8 * (1 - (t - tRel) / 0.15));
        const n = this._dashPath(a, b, 0, 1, 0.35 + 0.15 * k, 24);
        this.streak(this._pts, n, dw * 0.35, ghost, k * 1.7 + 0.5);
      }
    }
    // flash at each arrival
    {
      let best = 0;
      let at = 0;
      for (let k = 0; k < 4; k++) {
        const tt = t - (T_DASH0 + k * DASH_GAP + DASH_TRAVEL);
        if (tt >= 0) {
          const e = Math.exp(-tt * 14);
          if (e > best) {
            best = e;
            at = k + 1;
          }
        }
      }
      const p = _route[at];
      this.setFlare(this.arriveFlare, p.x, p.y, p.z, 6 * cfg.flareSize, 2.2 * cfg.flareSize, best * 1.1 * cfg.flareGlow * g * fade, t, col);
    }

    /* ---- slashes on the dummies: carve, hang, detonate ---- */
    DUMMY_NAMES.forEach((name, k) => {
      const dp = this._dummiesXZ[name];
      const tArrive = T_DASH0 + k * DASH_GAP + DASH_TRAVEL;
      const dist = Math.max(0.001, Math.hypot(dp.x, dp.z));
      _a.set(-dp.z / dist, 0, dp.x / dist); // tangent around the arena
      _b.set(dp.x, CHEST, dp.z);
      for (let j = 0; j < 2; j++) {
        const tc = tArrive + j * 0.06;
        const tt = t - tc;
        if (tt < 0 || t > tRel + 0.3) continue;
        const draw = Easing.outCubic(saturate(tt / 0.07));
        let inten;
        if (t < tRel) inten = 1.2 * (0.7 + 0.3 * stepRand(k * 2 + j, st));
        else inten = 3.0 * (1 - saturate((t - tRel) / 0.3));
        const width = 0.22 * cfg.slashSize * (t < tRel ? 1 : 1 + 2.5 * saturate((t - tRel) / 0.12));
        const n = this._slashPath(_b, _a, j === 0 ? 0.75 : -0.75, 1.15 * cfg.slashSize, 0, draw, 20);
        this.streak(this._pts, n, width, inten, 7 + k * 2 + j);
      }
    });

    /* ---- release ---- */
    DUMMY_NAMES.forEach((name, k) => {
      const dp = this._dummiesXZ[name];
      const tt = t - tRel;
      const fl = tt >= 0 ? Math.exp(-tt * 3.8) : 0;
      this.setFlare(this.relFlares[k], dp.x, CHEST, dp.z, 11 * cfg.flareSize, 4 * cfg.flareSize, fl * 1.5 * cfg.flareGlow * g * fade, t, col);
      const rk = saturate(tt / 0.5);
      this.setRing(this.relRings[k], dp.x, CHEST, dp.z, lerp(1.5, 10, Easing.outCubic(rk)), 0.6,
        tt >= 0 ? (1 - rk) * 1.3 * cfg.ringGlow * g * fade : 0, t, col, 0.05);
      const fk = saturate(tt / 0.6);
      this.setRing(this.relFloorRings[k], dp.x, 0.05, dp.z, 7, lerp(0.05, 0.9, Easing.outCubic(fk)),
        tt >= 0 ? (1 - fk) * 1.2 * cfg.ringGlow * g * fade : 0, t, col, 0.03);
      // residual sparks along the cuts
      if (tt > 0 && tt < 0.25) {
        for (let j = 0; j < 2; j++) {
          this.bolt(boltSeed(90 + k * 3 + j, st), this.pt(dp.x, CHEST, dp.z),
            this.pt(dp.x + (stepRand(k + j, st) - 0.5) * 3, CHEST + (stepRand(k + j + 4, st) - 0.5) * 2.4, dp.z + (stepRand(k + j + 8, st) - 0.5) * 3),
            0.08, 1.4 * (1 - tt / 0.25), { levels: 4, jag: 0.35, branches: 1 });
        }
      }
    });
    this.aberration(relPulse * 2.4 * cfg.aberrationStrength);
    this.once('release', tRel, t, () => {
      this.flash('#ffffff', 0.02, 0.3);
      this.ctx.shake?.add?.(0.18 * settings.global.explosionIntensity, 3.0, 24);
      DUMMY_NAMES.forEach((name) => {
        const dp = this._dummiesXZ[name];
        this.impact(dp.x, dp.z, { radius: 2.4, intensity: 0.95, shake: 0.0, colorA: cfg.colorDash, colorB: '#ffffff' });
        this.impactBurst(dp.x, CHEST, dp.z, 1.3, col);
      });
    });
    for (let k = 0; k < 4; k++) {
      this.once(`arrive${k}`, T_DASH0 + k * DASH_GAP + DASH_TRAVEL, t, () => {
        const p = _route[k + 1];
        this.ctx.shake?.add?.(0.05 * settings.global.explosionIntensity, 5, 26);
        this.crackle(p.x, p.y, p.z, 24, col);
      });
    }

    this.endStorm(t, col);
    this.boltMat.uniforms.uIntensity.value = cfg.slashGlow * g * fade;
    this.streakMat.uniforms.uIntensity.value = cfg.dashGlow * g * fade;
    this.streakMat.uniforms.uScroll.value = 5.0;
    this.paintParticles(col, cfg.slashGlow * g);

    /* ---- dummies: frozen in time, then blown back ---- */
    DUMMY_NAMES.forEach((name, k) => {
      const tArrive = T_DASH0 + k * DASH_GAP + DASH_TRAVEL;
      const frozen = t >= tArrive && t < tRel;
      this.ctx.dummies?.setFreeze?.(name, frozen ? 1 : 0);
      const e = smoothstep(tArrive, tArrive + 0.05, t) * (1 - smoothstep(tRel + 0.8, tRel + 1.8, t));
      this.ctx.dummies?.setStatus?.(name, 'electric', t >= tRel ? e : e * 0.3, {});
      this.ctx.dummies?.setRim?.(name, cfg.colorDash, 2.0 + e * 1.8);
    });

    /* ---- lights ---- */
    const li = cfg.lightIntensity;
    const arrive = Math.max(...[0, 1, 2, 3].map((k) => {
      const tt = t - (T_DASH0 + k * DASH_GAP + DASH_TRAVEL);
      return tt >= 0 ? Math.exp(-tt * 10) : 0;
    }));
    this.lights(
      dt,
      { x: 0, y: CHEST, z: 0, color: cfg.colorDash, intensity: (smoothstep(0, 0.4, t) * 1.2 + arrive * 4) * li * fade * 4, distance: 15 },
      { x: 0, y: 3, z: 0, color: cfg.colorCore, intensity: relPulse * 7 * li * fade * 4, distance: 18 }
    );
  }
}
