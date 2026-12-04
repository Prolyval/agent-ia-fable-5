import { Color, Group } from 'three';
import { ExtraShot, DUMMY_NAMES } from './ExtraShot.js';
import { LAYER } from '../../core/Layers.js';
import { settings } from '../../config/settings.js';
import { Easing, saturate, smoothstep } from '../../utils/math.js';
import { buildGolem, setAuraCamera } from '../../materials/shots/aura/AuraCore.js';

/* -------------------------------------------------------------------------- */
/* Aura spells — shared timeline                                              */
/*                                                                            */
/*   A stone golem is summoned at the cast centre and wears one of the tier   */
/*   auras of `aura-tiers/` (ported in `materials/shots/aura/`).              */
/*                                                                            */
/*   0.00-0.90s  the ground shakes, the golem rises out of the floor          */
/*   0.35-1.50s  the aura ignites (level 0 → 1), floor sigil spreads          */
/*   2.60s       the aura pulses: shockwave hits the three dummies            */
/*   2.60-5.00s  the aura burns at full presence                              */
/*   5.00-6.00s  the aura dies down and the golem sinks back                  */
/*                                                                            */
/*   The aura meshes read their clock and presence per draw from              */
/*   `userData.aura` (see AuraCore.G / tsl.uTime), so pooled casts of the     */
/*   same aura never share a clock.                                           */
/* -------------------------------------------------------------------------- */
const DURATION = 6.0;
const T_RISE = 0.9;
const T_IGNITE = 0.35;
const T_FULL = 1.5;
const T_PULSE = 2.6;
const SINK = 7.2; //  golem height in aura units, how far it hides below the floor

/**
 * Subclasses implement `createAura()` (returns `{ group, update(t), look }`
 * from one of the `materials/shots/aura/auras/*.js` factories). Their
 * settings block may hold: `scale`, `auraGlow`, `golem`, `pulseStrength`,
 * `lightIntensity`, `colorLight`, `colorPulse`.
 */
export class AuraShot extends ExtraShot {
  constructor(id, context) {
    super(id, context, DURATION);
  }

  /** Override: build and return the aura. */
  createAura() {
    throw new Error('AuraShot.createAura() not implemented');
  }

  build() {
    this.state = { time: 0, level: 0, rim: new Color('#7fb0ff') };
    if (this.ctx.camera) setAuraCamera(this.ctx.camera);

    this.aura = this.createAura();
    this.state.rim.set(this.aura.look?.rim ?? '#7fb0ff');

    // stage = authoring space of the aura (golem 6.8 units tall), scaled into the arena
    this.stage = new Group();
    this.root.add(this.stage);
    this.stage.add(this.aura.group);

    const golem = buildGolem();
    this.golem = golem.group;
    this.golemOccluders = golem.occluders;
    this.stage.add(this.golem);

    const owned = new Set();
    this.aura.group.traverse((o) => {
      if (!o.isMesh && !o.isInstancedMesh) return;
      // distortion proxies stay on their layer, everything else is VFX
      if (!o.layers.isEnabled(LAYER.DISTORTION)) o.layers.set(LAYER.VFX);
      for (const r of [o.geometry, ...(Array.isArray(o.material) ? o.material : [o.material])]) {
        if (r && !owned.has(r)) {
          owned.add(r);
          this._disposables.push(r);
        }
      }
    });
    this.golem.traverse((o) => {
      if (o.isMesh && !o.layers.isEnabled(LAYER.DISTORTION)) o.layers.set(LAYER.WORLD);
    });
    // every node reads the cast clock / presence from here, and none is culled
    // (GPU particles and billboards are positioned in the vertex shader)
    this.stage.traverse((o) => {
      o.userData.aura = this.state;
      if (o.isMesh) o.frustumCulled = false;
    });
  }

  clearFx() {
    if (!this.stage) return;
    this.stage.visible = false;
    this.state.level = 0;
  }

  scheduleHits() {
    const pulse = settings[this.element].pulseStrength ?? 1;
    if (pulse <= 0.01) return;
    DUMMY_NAMES.forEach((name, k) => this.hitDummy(name, T_PULSE + 0.12 + k * 0.05, 0.55 * pulse, this._pulseColor(), 1.6, 0.25 * (k - 1)));
  }

  _pulseColor() {
    const cfg = settings[this.element];
    return cfg.colorPulse ?? this.aura.look?.light ?? '#ffffff';
  }

  tick(t, dt, fade) {
    const cfg = settings[this.element];
    const g = settings.global.glow;
    const look = this.aura.look ?? {};
    const S = cfg.scale ?? 0.34;

    /* ---- presence ---- */
    const ignite = smoothstep(T_IGNITE, T_FULL, t);
    const pulseK = t > T_PULSE ? Math.exp(-(t - T_PULSE) * 3.2) : 0;
    const level = ignite * fade * (cfg.auraGlow ?? 1) * g + pulseK * 0.35 * (cfg.pulseStrength ?? 1) * fade;
    this.state.level = level;
    // the aura keeps living on its own clock; start it mid-flight so particles
    // are already spread out when it ignites
    this.state.time = t + 3.0;
    this.state.rim.set(look.rim ?? '#7fb0ff');

    this.stage.visible = fade > 0.003;
    if (!this.stage.visible) return;
    this.stage.scale.setScalar(S * (1 + pulseK * 0.04));

    /* ---- golem ---- */
    const showGolem = cfg.golem !== false;
    this.golem.visible = showGolem;
    for (const o of this.golemOccluders) o.visible = showGolem;
    const rise = Easing.outBack(saturate(t / T_RISE));
    const sink = 1 - fade;
    this.golem.position.y = -SINK * (1 - Math.min(rise, 1.02)) - SINK * sink * sink * sink;
    this.golem.rotation.z = Math.sin(t * 9.0) * 0.012 * (1 - saturate(t / T_RISE));

    /* ---- aura animation ---- */
    // opaque parts (crystals, gold, slabs) do not fade with `level`: the aura
    // grows out of the golem on ignite and shrinks back into it on fade
    const grow = Easing.outBack(saturate((t - T_IGNITE) / (T_FULL - T_IGNITE)));
    const k = Math.max(0, grow) * (0.35 + 0.65 * fade);
    this.aura.group.visible = k > 0.02;
    this.aura.group.scale.setScalar(Math.max(k, 1e-3));
    this.aura.update(this.state.time);

    /* ---- one-shots ---- */
    this.once('rise', 0.02, t, () => {
      this.impact(0, 0, { radius: 2.2 * S / 0.34, intensity: 0.5, shake: 0.07, colorA: '#bfb6a6', colorB: look.light ?? '#ffffff' });
      this.ctx.shake?.add?.(0.05 * settings.global.explosionIntensity, 1.0, 20);
    });
    this.once('ignite', T_IGNITE + 0.2, t, () => {
      this.impact(0, 0, { radius: 3.4 * S / 0.34, intensity: 0.6, shake: 0.03, colorA: look.light ?? '#ffffff', colorB: '#ffffff' });
    });
    this.once('pulse', T_PULSE, t, () => {
      const p = cfg.pulseStrength ?? 1;
      if (p <= 0.01) return;
      const col = this._pulseColor();
      this.impact(0, 0, { radius: 5.2, intensity: 0.85 * p, shake: 0.1 * p, colorA: col, colorB: '#ffffff' });
      DUMMY_NAMES.forEach((name) => {
        const dp = this._dummiesXZ[name];
        this.impact(dp.x, dp.z, { radius: 1.5, intensity: 0.6 * p, shake: 0.0, colorA: col, colorB: '#ffffff' });
      });
      this.flash(col, 0.012 * p, 0.28);
    });

    /* ---- dummies: rim glow from the aura ---- */
    DUMMY_NAMES.forEach((name) => {
      const k = smoothstep(T_PULSE, T_PULSE + 0.3, t) * fade;
      this.ctx.dummies?.setRim?.(name, look.light ?? '#ffffff', 1.0 + k * 1.6);
    });

    /* ---- runes + lights ---- */
    this.ctx.runes?.setGlow?.(look.light ?? '#ffffff', ignite * fade * 0.6);
    const li = (cfg.lightIntensity ?? 0.36) * fade;
    const col = cfg.colorLight ?? look.light ?? '#ffffff';
    const col2 = look.light2 ?? col;
    const flick = 1 + 0.08 * Math.sin(t * 7.1) + 0.05 * Math.sin(t * 13.7);
    this.lights(
      dt,
      { x: 0, y: 1.2 * S / 0.34, z: 1.4 * S / 0.34, color: col, intensity: (ignite * 2.2 + pulseK * 5) * flick * li * 4, distance: 14 },
      { x: 0, y: 3.2 * S / 0.34, z: -2.2 * S / 0.34, color: col2, intensity: ignite * 2.4 * li * 4, distance: 16 }
    );
  }
}
