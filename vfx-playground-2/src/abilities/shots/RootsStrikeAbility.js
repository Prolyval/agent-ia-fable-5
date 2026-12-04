import { Color, Group, Vector3 } from 'three';
import { ExtraShot, DUMMY_NAMES } from './ExtraShot.js';
import { LAYER } from '../../core/Layers.js';
import { ParticleShape } from '../../particles/ParticleSystem.js';
import { settings } from '../../config/settings.js';
import { Easing, saturate, smoothstep } from '../../utils/math.js';
import { rng } from '../../utils/rng.js';
import { buildGolem, setAuraCamera } from '../../materials/shots/aura/AuraCore.js';
import { createRootsWrap, createRootsEruption, bindAuraState } from '../../materials/shots/aura/wraps/rootsWrap.js';

/* -------------------------------------------------------------------------- */
/* Spectral Roots — monster attack test (`rootsStrike`)                       */
/*                                                                            */
/*   Test bench for the Spectral Roots attack particles                       */
/*   (materials/shots/aura/wraps/rootsWrap.js): a golem carrying the aura     */
/*   throws three attacks, each wrapped in coiling thorned vines, leaves and  */
/*   spores; where they land, spectral roots erupt and close on the dummy.    */
/*                                                                            */
/*   0.00-0.80s  the golem rises out of the floor                             */
/*   0.75-1.05s  the first attack charges in its fist (the wrap ignites)      */
/*   1.05/1.60/2.15s  attacks fly to left, right, back (0.6s each)            */
/*   +0.00-0.35s roots erupt around the dummy, cracks spread                  */
/*   +1.40-2.20s roots wither; 4.6-5.6s the golem sinks back                  */
/* -------------------------------------------------------------------------- */
const DURATION = 5.6;
const T_RISE = 0.8;
const T_LAUNCH = [1.05, 1.6, 2.15];
const FLIGHT = 0.6;
const CHARGE = 0.3;
const GOLEM_SCALE = 0.3;
const TARGET_Y = 1.05;

const _from = new Vector3();
const _to = new Vector3();
const _p = new Vector3();
const _q = new Vector3();
const _d = new Vector3();
const _lime = new Color('#9cff4a');
const _pale = new Color('#e9ffb0');
const _deep = new Color('#2f9a0a');

export class RootsStrikeAbility extends ExtraShot {
  constructor(context) {
    super('rootsStrike', context, DURATION);
  }

  build() {
    if (this.ctx.camera) setAuraCamera(this.ctx.camera);
    this.stage = new Group();
    this.root.add(this.stage);

    // the monster: stone golem with a lime rim
    this.golemState = { time: 0, level: 0, rim: new Color('#8cff3a') };
    const golem = buildGolem();
    this.golem = golem.group;
    this.golem.traverse((o) => o.isMesh && !o.layers.isEnabled(LAYER.DISTORTION) && o.layers.set(LAYER.WORLD));
    this.golem.scale.setScalar(GOLEM_SCALE);
    bindAuraState(this.golem, this.golemState);
    this.stage.add(this.golem);

    // one wrapped attack + one eruption per dummy
    this.attacks = DUMMY_NAMES.map(() => {
      const state = { time: 0, level: 0 };
      const wrap = createRootsWrap();
      this._own(wrap.group);
      bindAuraState(wrap.group, state);
      this.stage.add(wrap.group);
      return { wrap, state };
    });
    this.eruptions = DUMMY_NAMES.map(() => {
      const state = { time: 0, level: 0, grow: 0 };
      const e = createRootsEruption();
      this._own(e.group);
      bindAuraState(e.group, state);
      this.stage.add(e.group);
      return { group: e.group, state };
    });
  }

  /** VFX layer + dispose list for an aura-kit group. */
  _own(group) {
    const seen = new Set();
    group.traverse((o) => {
      if (!o.isMesh) return;
      o.layers.set(LAYER.VFX);
      for (const r of [o.geometry, o.material]) {
        if (r && !seen.has(r)) {
          seen.add(r);
          this._disposables.push(r);
        }
      }
    });
  }

  buildParticles() {
    this.leaves = this.ctx.particles.get('roots.leaves', { capacity: 900, shape: ParticleShape.LEAF, additive: true });
    this.leaves.uniforms.uGravity.value.set(0, -1.2, 0);
    this.leaves.uniforms.uDrag.value = 1.6;
    this.leaves.uniforms.uTurbulence.value = 1.1;
    this.spores = this.ctx.particles.get('roots.spores', { capacity: 900, shape: ParticleShape.SOFT, additive: true });
    this.spores.uniforms.uGravity.value.set(0, 0.6, 0);
    this.spores.uniforms.uDrag.value = 1.2;
    this.spores.uniforms.uTurbulence.value = 0.8;
  }

  clearFx() {
    if (!this.stage) return;
    this.stage.visible = false;
    for (const a of this.attacks) a.wrap.group.visible = false;
    for (const e of this.eruptions) e.group.visible = false;
  }

  scheduleHits() {
    DUMMY_NAMES.forEach((name, k) => this.hitDummy(this._target(k), T_LAUNCH[k] + FLIGHT, 0.7, '#9cff4a', 1.8, 0.3 * (k - 1)));
  }

  /** Attack k → dummy: left, right, back. */
  _target(k) {
    return ['left', 'right', 'back'][k];
  }

  /** Where attack k leaves the golem (its fists / head), cast-local. */
  _launchPoint(k, out) {
    const S = GOLEM_SCALE * (settings.rootsStrike.golem === false ? 0 : 1);
    if (k === 0) return out.set(-2.38 * S, 2.78 * S + 0.25, 0.12 * S + 0.25);
    if (k === 1) return out.set(2.38 * S, 2.78 * S + 0.25, 0.12 * S + 0.25);
    return out.set(0, 6.25 * S + 0.55, 0);
  }

  /** Attack k position at time t along its arc, cast-local. */
  _path(k, t, out) {
    const dp = this._dummiesXZ[this._target(k)];
    this._launchPoint(k, _from);
    _to.set(dp.x, TARGET_Y, dp.z);
    const u = saturate((t - T_LAUNCH[k]) / FLIGHT);
    const e = u * u * (3 - 2 * u) * 0.35 + u * 0.65; // a touch of ease-in-out
    out.lerpVectors(_from, _to, e);
    out.y += Math.sin(Math.PI * e) * 1.1 * settings.rootsStrike.arcHeight;
    return out;
  }

  tick(t, dt, fade) {
    const cfg = settings.rootsStrike;
    const g = settings.global.glow;
    this.stage.visible = fade > 0.003;
    if (!this.stage.visible) return;

    /* ---- golem ---- */
    const showGolem = cfg.golem !== false;
    this.golem.visible = showGolem;
    const rise = Easing.outBack(saturate(t / T_RISE));
    const sink = 1 - fade;
    this.golem.position.y = -7.2 * GOLEM_SCALE * (1 - Math.min(rise, 1.02)) - 7.2 * GOLEM_SCALE * sink * sink * sink;
    this.golemState.time = t;
    this.golemState.level = smoothstep(0.2, 1.0, t) * fade * 0.8 * g;
    // throwing lean toward the current target
    let lean = 0;
    T_LAUNCH.forEach((tl, k) => {
      const w = Math.exp(-Math.pow((t - tl) / 0.18, 2));
      lean += w * (k === 0 ? 1 : k === 1 ? -1 : 0);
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
      // face the direction of travel (+Z forward); while charging, face the target
      this._path(k, Math.max(t, tl) + 0.02, _q);
      if (t < tl + 0.005) {
        const dp = this._dummiesXZ[this._target(k)];
        _q.set(dp.x, TARGET_Y, dp.z);
      }
      grp.lookAt(_q.add(this.root.position));
      grp.position.copy(_p);
      // charging: small and spinning in the fist, stretches out in flight
      const flying = smoothstep(tl, tl + 0.12, t);
      grp.scale.set(ws * (0.55 + 0.45 * charge), ws * (0.55 + 0.45 * charge), ws * (0.35 + 0.65 * flying));
      a.wrap.seed.rotation.z = t * 9;

      // world-space trail left behind in flight
      if (t > tl && t < hit) {
        const wp = _p.clone().add(this.centre);
        this.emitRate(this.leaves, `leaf${k}`, 70 * cfg.leafGlow, t, dt, () => ({
          position: wp,
          radius: 0.25 * ws,
          direction: _d.set(rng.random() - 0.5, 0.4, rng.random() - 0.5).normalize(),
          speed: 0.9,
          spread: 0.8,
          size: 0.16 * ws,
          life: 1.1,
          spin: 6,
          tint: rng.random() < 0.6 ? _lime : _pale
        }));
        this.emitRate(this.spores, `spore${k}`, 90 * cfg.leafGlow, t, dt, () => ({
          position: wp,
          radius: 0.2 * ws,
          direction: _d.set(0, 1, 0),
          speed: 0.35,
          spread: 1.0,
          size: 0.05 * ws,
          life: 0.9,
          tint: _pale
        }));
      }
    });

    /* ---- eruptions ---- */
    this.eruptions.forEach((e, k) => {
      const hit = T_LAUNCH[k] + FLIGHT;
      const dp = this._dummiesXZ[this._target(k)];
      e.group.position.set(dp.x, 0, dp.z);
      e.group.scale.setScalar(cfg.eruptionScale);
      e.state.time = t;
      e.state.grow = Easing.outCubic(saturate((t - hit) / 0.35)) * (1 - 0.25 * smoothstep(hit + 1.4, hit + 2.2, t));
      e.state.level = (t >= hit ? 1 : 0) * (1 - smoothstep(hit + 1.4, hit + 2.2, t)) * cfg.eruptionGlow * g * fade * (1 + 0.6 * Math.exp(-(t - hit) * 6));
      e.group.visible = e.state.level > 0.003;
    });

    /* ---- one-shots ---- */
    this.once('rise', 0.02, t, () => {
      this.impact(0, 0, { radius: 1.8, intensity: 0.45, shake: 0.06, colorA: '#bfb6a6', colorB: '#9cff4a' });
    });
    T_LAUNCH.forEach((tl, k) => {
      this.once(`launch${k}`, tl, t, () => {
        this._launchPoint(k, _p).add(this.centre);
        this.leaves.emit(10, { position: _p, radius: 0.1, direction: _d.set(0, 1, 0), speed: 1.6, spread: 1.0, size: 0.14, life: 0.7, spin: 8, tint: _lime });
      });
      this.once(`hit${k}`, tl + FLIGHT, t, () => {
        const dp = this._dummiesXZ[this._target(k)];
        this.impact(dp.x, dp.z, { radius: 1.9, intensity: 0.75, shake: 0.08, colorA: '#9cff4a', colorB: '#e9ffb0' });
        _p.set(this.centre.x + dp.x, TARGET_Y, this.centre.z + dp.z);
        this.leaves.emit(Math.round(46 * cfg.leafGlow), { position: _p, radius: 0.25, direction: _d.set(0, 1, 0), speed: 3.2, spread: 1.6, size: 0.18, life: 1.3, spin: 9, tint: _lime });
        this.spores.emit(Math.round(60 * cfg.leafGlow), { position: _p, radius: 0.3, direction: _d.set(0, 1, 0), speed: 1.6, spread: 1.8, size: 0.06, life: 1.4, tint: _pale });
        this.flash('#9cff4a', 0.008, 0.2);
      });
    });

    this.leaves.setGradient(_pale, _lime, _deep, _deep);
    this.leaves.uniforms.uGlow.value = 1.3 * cfg.leafGlow * g;
    this.spores.setGradient(_pale, _lime, _lime, _deep);
    this.spores.uniforms.uGlow.value = 1.2 * cfg.leafGlow * g;

    /* ---- dummies: rooted ---- */
    T_LAUNCH.forEach((tl, k) => {
      const hit = tl + FLIGHT;
      const k2 = smoothstep(hit, hit + 0.3, t) * (1 - smoothstep(hit + 1.4, hit + 2.2, t));
      this.ctx.dummies?.setRim?.(this._target(k), '#9cff4a', 1.0 + k2 * 2.0);
    });

    /* ---- lights ---- */
    const li = cfg.lightIntensity * fade;
    // light A follows the attack in flight, light B sits on the latest eruption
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
    const bdp = bk >= 0 ? this._dummiesXZ[this._target(bk)] : { x: 0, z: 0 };
    const bI = bk >= 0 ? (1 - smoothstep(T_LAUNCH[bk] + FLIGHT + 1.2, T_LAUNCH[bk] + FLIGHT + 2.2, t)) * 3.0 : 0;
    this.lights(
      dt,
      { x: ax, y: ay, z: az, color: cfg.colorLight, intensity: aI * li * 4, distance: 9 },
      { x: bdp.x, y: 0.8, z: bdp.z, color: cfg.colorLight, intensity: bI * li * 4, distance: 8 }
    );
  }
}
