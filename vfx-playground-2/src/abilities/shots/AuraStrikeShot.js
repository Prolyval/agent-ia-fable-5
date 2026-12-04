import { Color, Group, Vector3 } from 'three';
import { ExtraShot } from './ExtraShot.js';
import { LAYER } from '../../core/Layers.js';
import { ParticleShape } from '../../particles/ParticleSystem.js';
import { settings } from '../../config/settings.js';
import { Easing, saturate, smoothstep } from '../../utils/math.js';
import { rng } from '../../utils/rng.js';
import { buildGolem, setAuraCamera } from '../../materials/shots/aura/AuraCore.js';
import { bindAuraState } from '../../materials/shots/aura/wraps/common.js';

/* -------------------------------------------------------------------------- */
/* Aura attack particles on a monster — shared test bench                     */
/*                                                                            */
/*   A golem carrying an aura throws three attacks; each is wrapped in that   */
/*   aura's particles (`kit.createWrap()`), leaves a world-space trail        */
/*   (`kit.trail`) and lands with the aura's impact (`kit.createImpact()`).   */
/*   Kits live in `materials/shots/aura/wraps/*.js` (see common.js).          */
/*                                                                            */
/*   0.00-0.80s  the golem rises out of the floor                             */
/*   0.75-1.05s  the first attack charges in its fist (the wrap ignites)      */
/*   1.05/1.60/2.15s  attacks fly to left, right, back (0.6s each)            */
/*   +0.00-0.35s the impact spreads on the dummy                              */
/*   +1.40-2.20s the impact dies; 4.6-5.6s the golem sinks back               */
/*                                                                            */
/*   Settings: wrapScale, arcHeight, impactScale, golem, wrapGlow,            */
/*   trailGlow, impactGlow, lightIntensity, colorLight.                       */
/* -------------------------------------------------------------------------- */
const DURATION = 5.6;
const T_RISE = 0.8;
const T_LAUNCH = [1.05, 1.6, 2.15];
const FLIGHT = 0.6;
const CHARGE = 0.3;
const HOLD = 1.4;
const GONE = 2.2;
const GOLEM_SCALE = 0.3;
const TARGET_Y = 1.05;
const TARGETS = ['left', 'right', 'back'];

const _from = new Vector3();
const _to = new Vector3();
const _p = new Vector3();
const _q = new Vector3();
const _d = new Vector3();

export class AuraStrikeShot extends ExtraShot {
  constructor(id, context) {
    super(id, context, DURATION);
  }

  /** Override: return the strike kit (see wraps/common.js). */
  kit() {
    throw new Error('AuraStrikeShot.kit() not implemented');
  }

  build() {
    if (this.ctx.camera) setAuraCamera(this.ctx.camera);
    this.K = this.kit();
    const pal = this.K.palette;
    this.colors = {
      light: new Color(pal.light),
      hot: new Color(pal.hot),
      mid: new Color(pal.mid),
      deep: new Color(pal.deep)
    };
    this.stage = new Group();
    this.root.add(this.stage);

    // the monster: stone golem with the aura's rim
    this.golemState = { time: 0, level: 0, rim: new Color(pal.rim ?? pal.light) };
    const golem = buildGolem();
    this.golem = golem.group;
    this.golem.traverse((o) => o.isMesh && !o.layers.isEnabled(LAYER.DISTORTION) && o.layers.set(LAYER.WORLD));
    this.golem.scale.setScalar(GOLEM_SCALE);
    bindAuraState(this.golem, this.golemState);
    this.stage.add(this.golem);

    // one wrapped attack + one impact per dummy
    this.attacks = TARGETS.map(() => {
      const state = { time: 0, level: 0 };
      const wrap = this.K.createWrap();
      this._own(wrap.group);
      bindAuraState(wrap.group, state);
      this.stage.add(wrap.group);
      return { wrap, state };
    });
    this.impacts = TARGETS.map(() => {
      const state = { time: 0, level: 0, grow: 0, flash: 0, age: 0 };
      const imp = this.K.createImpact();
      this._own(imp.group);
      bindAuraState(imp.group, state);
      this.stage.add(imp.group);
      return { imp, state };
    });
  }

  /** VFX layer (distortion proxies keep theirs) + dispose list. */
  _own(group) {
    const seen = new Set();
    group.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.layers.isEnabled(LAYER.DISTORTION)) o.layers.set(LAYER.VFX);
      for (const r of [o.geometry, o.material]) {
        if (r && !seen.has(r)) {
          seen.add(r);
          this._disposables.push(r);
        }
      }
    });
  }

  buildParticles() {
    this.trails = this.K.trail.map((T) => {
      const sys = this.ctx.particles.get(T.name, { capacity: 900, shape: ParticleShape[T.shape] ?? ParticleShape.SOFT, additive: true });
      sys.uniforms.uGravity.value.set(...T.gravity);
      sys.uniforms.uDrag.value = T.drag;
      sys.uniforms.uTurbulence.value = T.turbulence;
      return { T, sys, tints: T.tint.map((h) => new Color(h)) };
    });
  }

  clearFx() {
    if (!this.stage) return;
    this.stage.visible = false;
    for (const a of this.attacks) a.wrap.group.visible = false;
    for (const e of this.impacts) e.imp.group.visible = false;
  }

  scheduleHits() {
    TARGETS.forEach((name, k) => this.hitDummy(name, T_LAUNCH[k] + FLIGHT, 0.7, this.K.palette.flash, 1.8, 0.3 * (k - 1)));
  }

  _cfg() {
    return settings[this.element];
  }

  /** Where attack k leaves the golem (its fists / head), cast-local. */
  _launchPoint(k, out) {
    const S = GOLEM_SCALE * (this._cfg().golem === false ? 0 : 1);
    if (k === 0) return out.set(-2.38 * S, 2.78 * S + 0.25, 0.12 * S + 0.25);
    if (k === 1) return out.set(2.38 * S, 2.78 * S + 0.25, 0.12 * S + 0.25);
    return out.set(0, 6.25 * S + 0.55, 0);
  }

  /** Attack k position at time t along its arc, cast-local. */
  _path(k, t, out) {
    const dp = this._dummiesXZ[TARGETS[k]];
    this._launchPoint(k, _from);
    _to.set(dp.x, TARGET_Y, dp.z);
    const u = saturate((t - T_LAUNCH[k]) / FLIGHT);
    const e = u * u * (3 - 2 * u) * 0.35 + u * 0.65;
    out.lerpVectors(_from, _to, e);
    out.y += Math.sin(Math.PI * e) * 1.1 * this._cfg().arcHeight;
    return out;
  }

  _pick(tints) {
    return tints[Math.floor(rng.random() * tints.length) % tints.length];
  }

  tick(t, dt, fade) {
    const cfg = this._cfg();
    const g = settings.global.glow;
    const C = this.colors;
    this.stage.visible = fade > 0.003;
    if (!this.stage.visible) return;

    /* ---- golem ---- */
    this.golem.visible = cfg.golem !== false;
    const rise = Easing.outBack(saturate(t / T_RISE));
    const sink = 1 - fade;
    this.golem.position.y = -7.2 * GOLEM_SCALE * (1 - Math.min(rise, 1.02)) - 7.2 * GOLEM_SCALE * sink * sink * sink;
    this.golemState.time = t;
    this.golemState.level = smoothstep(0.2, 1.0, t) * fade * 0.8 * g;
    let lean = 0;
    T_LAUNCH.forEach((tl, k) => {
      lean += Math.exp(-Math.pow((t - tl) / 0.18, 2)) * (k === 0 ? 1 : k === 1 ? -1 : 0);
    });
    this.golem.rotation.z = lean * 0.12;
    this.golem.rotation.x = 0.06 * Math.exp(-Math.pow((t - T_LAUNCH[2]) / 0.2, 2));

    /* ---- wrapped attacks ---- */
    const ws = cfg.wrapScale;
    this.attacks.forEach((a, k) => {
      const tl = T_LAUNCH[k];
      const hit = tl + FLIGHT;
      const charge = smoothstep(tl - CHARGE, tl, t);
      const out = 1 - smoothstep(hit, hit + 0.12, t);
      a.state.time = t * 0.9 + k * 1.7;
      a.state.level = charge * out * cfg.wrapGlow * g * fade;
      const grp = a.wrap.group;
      grp.visible = a.state.level > 0.003;
      if (!grp.visible) return;
      this._path(k, Math.max(t, tl), _p);
      grp.position.copy(_p);
      if (t < tl + 0.005) {
        const dp = this._dummiesXZ[TARGETS[k]];
        _q.set(dp.x, TARGET_Y, dp.z);
      } else {
        this._path(k, Math.max(t, tl) + 0.02, _q);
      }
      grp.lookAt(_q.add(this.root.position));
      // charging: small in the fist, stretches out in flight
      const flying = smoothstep(tl, tl + 0.12, t);
      grp.scale.set(ws * (0.55 + 0.45 * charge), ws * (0.55 + 0.45 * charge), ws * (0.35 + 0.65 * flying));
      if (a.wrap.seed) a.wrap.seed.rotation.z = t * 9;
      a.wrap.update?.(a.state.time, a.state);

      // world-space trail left behind in flight
      if (t > tl && t < hit) {
        const wp = _p.clone().add(this.centre);
        this.trails.forEach(({ T, sys, tints }, i) =>
          this.emitRate(sys, `trail${k}.${i}`, T.rate * cfg.trailGlow, t, dt, () => ({
            position: wp,
            radius: 0.22 * ws,
            direction: _d.set(rng.random() - 0.5, 0.4, rng.random() - 0.5).normalize(),
            speed: T.speed,
            spread: T.spread,
            size: T.size * ws,
            life: T.life,
            spin: T.spin,
            tint: this._pick(tints)
          }))
        );
      }
    });

    /* ---- impacts ---- */
    this.impacts.forEach((e, k) => {
      const hit = T_LAUNCH[k] + FLIGHT;
      const dp = this._dummiesXZ[TARGETS[k]];
      const age = t - hit;
      e.imp.group.position.set(dp.x, 0, dp.z);
      e.imp.group.scale.setScalar(cfg.impactScale);
      e.state.time = t;
      e.state.age = age;
      e.state.grow = Easing.outCubic(saturate(age / 0.35)) * (1 - 0.25 * smoothstep(HOLD, GONE, age));
      e.state.flash = age >= 0 ? Math.exp(-age * 6) : 0;
      e.state.level = (age >= 0 ? 1 : 0) * (1 - smoothstep(HOLD, GONE, age)) * cfg.impactGlow * g * fade * (1 + 0.6 * e.state.flash);
      e.imp.group.visible = e.state.level > 0.003;
      if (e.imp.group.visible) e.imp.update?.(t, e.state);
    });

    /* ---- one-shots ---- */
    this.once('rise', 0.02, t, () => {
      this.impact(0, 0, { radius: 1.8, intensity: 0.45, shake: 0.06, colorA: '#bfb6a6', colorB: this.K.palette.light });
    });
    T_LAUNCH.forEach((tl, k) => {
      this.once(`launch${k}`, tl, t, () => {
        this._launchPoint(k, _p).add(this.centre);
        const { T, sys, tints } = this.trails[0];
        sys.emit(10, { position: _p, radius: 0.1, direction: _d.set(0, 1, 0), speed: 1.6, spread: 1.0, size: T.size * 0.9, life: 0.7, spin: T.spin, tint: tints[0] });
      });
      this.once(`hit${k}`, tl + FLIGHT, t, () => {
        const dp = this._dummiesXZ[TARGETS[k]];
        this.impact(dp.x, dp.z, { radius: 1.9, intensity: 0.75, shake: 0.08, colorA: this.K.palette.mid, colorB: this.K.palette.hot });
        _p.set(this.centre.x + dp.x, TARGET_Y, this.centre.z + dp.z);
        for (const { T, sys, tints } of this.trails) {
          sys.emit(Math.round(T.burst * cfg.trailGlow), { position: _p, radius: 0.25, direction: _d.set(0, 1, 0), speed: T.burstSpeed, spread: 1.7, size: T.size * 1.1, life: T.life * 1.2, spin: T.spin * 1.4, tint: this._pick(tints) });
        }
        this.flash(this.K.palette.flash, 0.008, 0.2);
      });
    });

    for (const { sys } of this.trails) {
      sys.setGradient(C.hot, C.mid, C.deep, C.deep);
      sys.uniforms.uGlow.value = 1.3 * cfg.trailGlow * g;
    }

    /* ---- dummies ---- */
    T_LAUNCH.forEach((tl, k) => {
      const hit = tl + FLIGHT;
      const k2 = smoothstep(hit, hit + 0.3, t) * (1 - smoothstep(hit + HOLD, hit + GONE, t));
      this.ctx.dummies?.setRim?.(TARGETS[k], this.K.palette.mid, 1.0 + k2 * 2.0);
    });

    /* ---- lights: A follows the attack in flight, B sits on the latest impact ---- */
    const li = cfg.lightIntensity * fade;
    let ax = 0;
    let ay = 1.5;
    let az = 0.6;
    let aI = smoothstep(0.3, 1.0, t) * 1.2;
    T_LAUNCH.forEach((tl, k) => {
      if (t > tl - CHARGE && t < tl + FLIGHT) {
        this._path(k, Math.max(t, tl), _p);
        ax = _p.x;
        ay = _p.y;
        az = _p.z;
        aI = 3.2;
      }
    });
    let bk = -1;
    T_LAUNCH.forEach((tl, k) => {
      if (t >= tl + FLIGHT) bk = k;
    });
    const bdp = bk >= 0 ? this._dummiesXZ[TARGETS[bk]] : { x: 0, z: 0 };
    const bI = bk >= 0 ? (1 - smoothstep(T_LAUNCH[bk] + FLIGHT + 1.2, T_LAUNCH[bk] + FLIGHT + 2.2, t)) * 3.0 : 0;
    this.lights(
      dt,
      { x: ax, y: ay, z: az, color: cfg.colorLight, intensity: aI * li * 4, distance: 9 },
      { x: bdp.x, y: 0.8, z: bdp.z, color: cfg.colorLight, intensity: bI * li * 4, distance: 8 }
    );
  }
}

