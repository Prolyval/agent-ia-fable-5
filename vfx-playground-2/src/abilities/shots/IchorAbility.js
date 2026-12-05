import { CatmullRomCurve3, Group, Vector3 } from 'three';
import { ExtraShot, DEFAULT_DUMMIES } from './ExtraShot.js';
import { LAYER } from '../../core/Layers.js';
import { settings } from '../../config/settings.js';
import { Easing, saturate, smoothstep } from '../../utils/math.js';
import { setAuraCamera } from '../../materials/shots/aura/AuraCore.js';
import { bindAuraState } from '../../materials/shots/aura/wraps/common.js';
import {
  ICHOR,
  ichorPool,
  ichorBurst,
  ichorOrb,
  ichorTendril,
  ichorDroplets,
  ichorEmbers,
  ichorInflow
} from '../../materials/shots/ichor/IchorKit.js';

/* -------------------------------------------------------------------------- */
/* Ichor Bloom (`ichor`)                                                       */
/*                                                                            */
/*   Black viscous liquid lit only by blood-red rims (materials/shots/ichor). */
/*                                                                            */
/*   0.00-0.95s  black ichor is drawn in from all around and gathers into a   */
/*               churning orb above the caster; a dark pool swirls below      */
/*   0.95-1.05s  the orb chokes                                               */
/*   1.05s       BLOOM: the orb bursts into a four-lobed flower of black      */
/*               liquid (facing the camera and spread on the floor), black    */
/*               droplets spray out                                           */
/*   1.05-1.55s  three ichor tendrils race along the ground and coil up the   */
/*               dummies; at 1.32s they bite: a small bloom on each           */
/*   2.40-3.30s  the tendrils pull back, the pools dry into broken strands,   */
/*               embers rise; 3.8-4.8s fade                                   */
/*                                                                            */
/*   Settings: scale, burstSize, poolSize, tendrils, glow, lightIntensity,    */
/*   colorLight.                                                              */
/* -------------------------------------------------------------------------- */
const DURATION = 4.8;
const T_BURST = 1.05;
const T_TENDRIL = 1.05;
const TENDRIL_GROW = 0.5;
const T_BITE = 1.32;
const T_RETRACT = 2.4;
const RETRACT = 0.9;
const ORB_Y = 1.45;
const TARGETS = ['left', 'right', 'back'];

const _p = new Vector3();

/** Tendril path in a canonical frame: from the caster along +X to a dummy at `dist`, then coiling up it. */
function tendrilCurve(dist, seed) {
  const pts = [];
  const nG = 9;
  for (let i = 0; i <= nG; i++) {
    const s = i / nG;
    const x = 0.45 + s * (dist - 0.45 - 0.55);
    const z = Math.sin(s * Math.PI * 2.0 + seed * 3.1) * 0.35 * Math.sin(Math.PI * s);
    pts.push(new Vector3(x, 0.14 + 0.08 * Math.sin(s * 9 + seed), z));
  }
  const nH = 12;
  for (let i = 1; i <= nH; i++) {
    const s = i / nH;
    const a = Math.PI + s * Math.PI * 2.6 * (seed > 0.5 ? 1 : -1);
    const r = 0.55 - 0.2 * s;
    pts.push(new Vector3(dist + Math.cos(a) * r, 0.14 + s * 1.75, Math.sin(a) * r));
  }
  return new CatmullRomCurve3(pts, false, 'centripetal');
}

export class IchorAbility extends ExtraShot {
  constructor(context) {
    super('ichor', context, DURATION);
  }

  build() {
    if (this.ctx.camera) setAuraCamera(this.ctx.camera);
    this.stage = new Group();
    this.root.add(this.stage);
    const S = (o, state) => {
      bindAuraState(o, state);
      this._own(o);
      this.stage.add(o);
      return o;
    };

    // charge: inflow + orb + swirling pool
    this.sInflow = { time: 0, level: 0 };
    this.inflow = S(ichorInflow(70, 3.2, 1.6), this.sInflow);
    this.inflow.position.y = ORB_Y;
    this.sOrb = { time: 0, level: 0, k: 0.2, seed: 3.7 };
    this.orb = S(ichorOrb(0.8), this.sOrb);
    this.orb.position.y = ORB_Y;
    this.sChargePool = { time: 0, level: 0, k: 0.15, seed: 6.1 };
    this.chargePool = S(ichorPool(1.8, { lobes: 5, twist: 2.2 }), this.sChargePool);

    // bloom
    this.sBurst = { time: 0, level: 0, k: 0, seed: 1.3 };
    this.burst = S(ichorBurst(6.2, [0, ORB_Y, 0]), this.sBurst);
    this.sPool = { time: 0, level: 0, k: 0, seed: 2.9 };
    this.pool = S(ichorPool(5.4), this.sPool);
    this.sDrops = { time: 0, level: 0, k: 0 };
    this.drops = S(ichorDroplets(80, { speed: 5.5, up: 4.5, gravity: 10, span: 1.3, size: 0.13, origin: [0, ORB_Y, 0] }), this.sDrops);
    this.sEmbers = { time: 0, level: 0, embers: 0 };
    this.embers = S(ichorEmbers(70, 4.0, 3.0), this.sEmbers);

    // tendrils + bites, one per dummy (canonical frame along +X, turned in afterSpawn)
    this.tendrils = TARGETS.map((name, i) => {
      const d0 = DEFAULT_DUMMIES[name];
      const dist = Math.hypot(d0.x, d0.z);
      const pivot = new Group();
      this.stage.add(pivot);
      const state = { time: 0, level: 0, reveal: 0, retract: 0 };
      const mesh = ichorTendril(tendrilCurve(dist, i * 0.41 + 0.2), { radius: 0.16, seed: i * 1.9 });
      bindAuraState(mesh, state);
      this._own(mesh);
      pivot.add(mesh);
      const sBite = { time: 0, level: 0, k: 0, seed: 4.2 + i * 1.7 };
      const bite = S(ichorBurst(2.8, [0, 1.05, 0], { lobes: 4, twist: 1.8 }), sBite);
      const sSplat = { time: 0, level: 0, k: 0, seed: 8.3 + i };
      const splat = S(ichorPool(1.7), sSplat);
      return { name, dist, pivot, mesh, state, bite, sBite, splat, sSplat };
    });
  }

  /** VFX layer + dispose list. */
  _own(group) {
    group.traverse((o) => {
      if (!o.isMesh) return;
      o.layers.set(LAYER.VFX);
      this._disposables.push(o.geometry, o.material);
    });
  }

  afterSpawn() {
    for (const T of this.tendrils) {
      const dp = this._dummiesXZ[T.name];
      const dist = Math.max(0.5, Math.hypot(dp.x, dp.z));
      T.pivot.rotation.y = -Math.atan2(dp.z, dp.x);
      T.pivot.scale.setScalar(dist / T.dist);
      T.bite.position.set(dp.x, 0, dp.z);
      T.splat.position.set(dp.x, 0, dp.z);
    }
  }

  clearFx() {
    if (this.stage) this.stage.visible = false;
  }

  scheduleHits() {
    TARGETS.forEach((name, k) => this.hitDummy(name, T_BITE + k * 0.04, 0.75, ICHOR.red, 0.9, 0.35 * (k - 1)));
  }

  tick(t, dt, fade) {
    const cfg = settings.ichor;
    const g = settings.global.glow * cfg.glow;
    this.stage.visible = fade > 0.003;
    if (!this.stage.visible) return;
    this.stage.scale.setScalar(cfg.scale);

    /* ---- charge ---- */
    const gather = smoothstep(0.0, 0.8, t);
    const choke = smoothstep(0.92, T_BURST, t);
    const pre = t < T_BURST ? 1 : 0;
    this.sInflow.time = t;
    this.sInflow.level = gather * (1 - choke) * pre * g;
    this.inflow.visible = this.sInflow.level > 0.003;

    this.sOrb.time = t;
    this.sOrb.k = 0.12 + 0.18 * gather + 0.04 * Math.sin(t * 13);
    this.sOrb.level = smoothstep(0.05, 0.5, t) * pre * g;
    this.orb.scale.setScalar((0.35 + 0.75 * Easing.outCubic(gather)) * (1 - 0.55 * choke));
    this.orb.visible = this.sOrb.level > 0.003;

    this.sChargePool.time = t;
    this.sChargePool.k = 0.08 + 0.25 * gather;
    this.sChargePool.level = smoothstep(0.1, 0.6, t) * (1 - smoothstep(T_BURST, T_BURST + 0.3, t)) * g;
    this.chargePool.rotation.y = t * 1.6;
    this.chargePool.visible = this.sChargePool.level > 0.003;

    /* ---- bloom ---- */
    const ab = t - T_BURST;
    const on = ab >= 0 ? 1 : 0;
    this.sBurst.time = t;
    this.sBurst.k = saturate(ab / 1.5);
    this.sBurst.level = on * (1 - smoothstep(1.2, 1.6, ab)) * cfg.burstSize * g;
    this.burst.scale.setScalar(cfg.burstSize > 0 ? 1 : 0);
    this.burst.visible = this.sBurst.level > 0.003;

    this.sPool.time = t;
    this.sPool.k = saturate(ab / 3.4);
    this.sPool.level = on * fade * g;
    this.pool.scale.setScalar(cfg.poolSize);
    this.pool.rotation.y = 0.2 + ab * 0.08;
    this.pool.visible = this.sPool.level > 0.003;

    this.sDrops.time = t;
    this.sDrops.k = saturate(ab / 1.6);
    this.sDrops.level = on * (1 - smoothstep(1.4, 1.6, ab)) * g;
    this.drops.visible = this.sDrops.level > 0.003;

    this.sEmbers.time = t;
    this.sEmbers.level = g * fade;
    this.sEmbers.embers = on * smoothstep(0.0, 0.6, ab);
    this.embers.visible = on > 0;

    /* ---- tendrils + bites ---- */
    const showT = cfg.tendrils !== false;
    this.tendrils.forEach((T, k) => {
      T.state.time = t + k * 1.3;
      T.state.reveal = Easing.outCubic(saturate((t - T_TENDRIL - k * 0.04) / TENDRIL_GROW));
      T.state.retract = Easing.inCubic(saturate((t - T_RETRACT - k * 0.08) / RETRACT));
      T.state.level = (t >= T_TENDRIL ? 1 : 0) * g * fade;
      T.mesh.visible = showT && T.state.level > 0.003 && T.state.retract < 0.999;

      const ag = t - T_BITE - k * 0.04;
      const bon = showT && ag >= 0 ? 1 : 0;
      T.sBite.time = t;
      T.sBite.k = saturate(ag / 1.0);
      T.sBite.level = bon * (1 - smoothstep(0.75, 1.0, ag)) * g;
      T.bite.visible = T.sBite.level > 0.003;
      T.sSplat.time = t;
      T.sSplat.k = saturate(ag / 2.4);
      T.sSplat.level = bon * fade * g;
      T.splat.visible = T.sSplat.level > 0.003;
      const bite = smoothstep(0, 0.2, ag) * (1 - smoothstep(1.2, 2.2, ag));
      this.ctx.dummies?.setRim?.(T.name, ICHOR.red, 1.0 + bite * 2.0);
    });

    /* ---- one-shots ---- */
    this.once('bloom', T_BURST, t, () => {
      this.impact(0, 0, { radius: 3.2, intensity: 0.7, shake: 0.12, colorA: '#ff2a1a', colorB: '#300000' });
      this.flash('#ff1a12', 0.012, 0.22);
    });
    TARGETS.forEach((name, k) => {
      this.once(`bite${k}`, T_BITE + k * 0.04, t, () => {
        const dp = this._dummiesXZ[name];
        this.impact(dp.x, dp.z, { radius: 1.7, intensity: 0.6, shake: 0.05, colorA: '#ff2a1a', colorB: '#200000' });
      });
    });

    /* ---- lights: A on the orb / bloom, B on the bites ---- */
    const li = cfg.lightIntensity * fade;
    const aI = (t < T_BURST ? 0.6 + 1.6 * gather : 3.5 * Math.exp(-(t - T_BURST) * 2.2) + 0.5) * li * 4;
    const bI = (t > T_BITE ? 2.6 * Math.exp(-(t - T_BITE) * 1.4) : 0) * li * 4;
    const dp = this._dummiesXZ.back;
    _p.set(dp.x * 0.5, 1.0, dp.z * 0.5);
    this.lights(
      dt,
      { x: 0, y: ORB_Y, z: 0, color: cfg.colorLight, intensity: aI, distance: 10 },
      { x: _p.x, y: _p.y, z: _p.z, color: cfg.colorLight, intensity: bI, distance: 12 }
    );
  }
}

