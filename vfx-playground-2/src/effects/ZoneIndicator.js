import {
  Group,
  Mesh,
  PlaneGeometry,
  AdditiveBlending,
  Color,
  DoubleSide,
  Vector3
} from 'three';
import {
  Fn,
  If,
  Discard,
  uniform,
  varying,
  positionLocal,
  cameraViewMatrix,
  cameraProjectionMatrix,
  uv,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  atan,
  clamp,
  cos,
  fract,
  fwidth,
  length,
  max,
  mix,
  sin,
  smoothstep,
  step
} from 'three/tsl';
import { fbm3, ridged } from '../shaders/tsl/noise.js';
import { safePow, createVfxNodeMaterial } from '../shaders/tsl/common.js';
import { sharedUniforms } from '../core/FrameUniforms.js';
import { createBoltRibbonGeometry } from '../assets/ProceduralGeometry.js';
import { LAYER } from '../core/Layers.js';
import { settings } from '../config/settings.js';
import { getColor } from '../utils/color.js';
import { saturate, Easing } from '../utils/math.js';

const TAU = 6.283185307179586;

/**
 * The ground circle drawn while a **far cast** is armed.
 */
export class ZoneIndicator {
  constructor() {
    this.group = new Group();
    this.group.name = 'ZoneIndicator';
    this.group.matrixAutoUpdate = false;

    /* ---- the footprint ---- */
    this.discGeometry = new PlaneGeometry(1, 1, 1, 1).rotateX(-Math.PI / 2);

    const du = sharedUniforms({
      uQuadSize: uniform(12),
      uRadius: uniform(4.4),
      uBoundary: uniform(0.34),
      uBias: uniform(0.35),
      uBoundaryGlow: uniform(2.4),
      uBrightness: uniform(0.4),
      uLiner: uniform(0.05),
      uSoftness: uniform(0.05),
      uFill: uniform(0.18),
      uFillFalloff: uniform(1.5),
      uRings: uniform(2),
      uRingWidth: uniform(0.05),
      uRingSpeed: uniform(0.35),
      uCrawl: uniform(0.6),
      uCrawlScale: uniform(1.3),
      uCrawlSpeed: uniform(0.45),
      uNoise: uniform(0.4),
      uNoiseScale: uniform(1.2),
      uTicks: uniform(24),
      uTickLength: uniform(0.42),
      uTickWidth: uniform(0.2),
      uTickSpin: uniform(0.06),
      uSweep: uniform(0.55),
      uSweepSpeed: uniform(0.4),
      uCore: uniform(0.85),
      uCoreSize: uniform(0.4),
      uCrosshair: uniform(0.5),
      uCrosshairLength: uniform(1.1),
      uPulse: uniform(0.22),
      uPulseSpeed: uniform(2),
      uReveal: uniform(0),
      uInvalid: uniform(0),
      uOpacity: uniform(1),
      uColorCore: uniform(new Color(0.92, 0.97, 1)),
      uColorEdge: uniform(new Color(0.49, 0.42, 1)),
      uColorInvalid: uniform(new Color(1, 0.41, 0.36))
    });

    const discFrag = Fn(() => {
      const fUv = uv();
      const p = vec2(fUv.x.sub(0.5), float(0.5).sub(fUv.y)).mul(du.uQuadSize);
      const d = length(p);

      const outer = du.uRadius.add(du.uBoundary.mul(du.uBias));
      const inner = max(float(0.01), du.uRadius.sub(du.uBoundary.mul(float(1.0).sub(du.uBias))));

      // Derivative computed before Discard() for WGSL uniformity.
      const aa = fwidth(d).add(du.uSoftness);
      If(d.greaterThan(outer.add(aa.mul(3.0))), () => {
        Discard();
      });

      const band = float(1.0)
        .sub(smoothstep(outer.sub(aa), outer.add(aa), d))
        .mul(smoothstep(inner.sub(aa), inner.add(aa), d));
      const liner = float(1.0).sub(smoothstep(du.uLiner, du.uLiner.add(aa), abs(d.sub(inner))));

      const interior = float(1.0).sub(smoothstep(inner.sub(aa), inner.add(aa), d));
      const radial = clamp(d.div(inner), 0.0, 1.0);

      const wash = safePow(radial, du.uFillFalloff).toVar();
      const n = fbm3(vec3(p.mul(du.uNoiseScale), du.uTime.mul(0.2))).mul(0.5).add(0.5);
      wash.mulAssign(mix(1.0, n, du.uNoise));

      const ringPhase = radial.mul(du.uRings).sub(du.uTime.mul(du.uRingSpeed));
      const ring = smoothstep(
        float(1.0).sub(du.uRingWidth),
        1.0,
        float(0.5).add(cos(ringPhase.mul(TAU)).mul(0.5))
      );

      const warp = fbm3(vec3(p.mul(0.4), du.uTime.mul(0.15).add(3.1))).mul(0.6);
      const fil = ridged(vec3(p.mul(du.uCrawlScale).add(warp), du.uTime.mul(du.uCrawlSpeed)), 4);
      const veins = smoothstep(0.68, 0.95, fil);

      wash.addAssign(ring.mul(0.4));
      wash.addAssign(veins.mul(du.uCrawl).mul(float(0.3).add(radial.mul(0.7))));

      const ang = atan(p.y, p.x).div(TAU).add(0.5);

      const tickPhase = fract(ang.mul(du.uTicks).add(du.uTime.mul(du.uTickSpin).mul(du.uTicks)));
      const tick = float(1.0)
        .sub(smoothstep(du.uTickWidth, du.uTickWidth.add(0.06), tickPhase))
        .mul(smoothstep(inner.sub(du.uTickLength), inner, d))
        .mul(float(1.0).sub(smoothstep(inner, max(outer, inner.add(1e-4)), d)));

      const sweepPhase = fract(ang.sub(du.uTime.mul(du.uSweepSpeed)));
      const sweep = safePow(float(1.0).sub(sweepPhase), float(6.0))
        .mul(smoothstep(0.0, 0.05, sweepPhase))
        .mul(du.uSweep)
        .mul(interior);

      const core = float(1.0)
        .sub(smoothstep(0.0, max(du.uCoreSize, float(1e-4)), d))
        .mul(du.uCore);
      const coreRing = float(1.0)
        .sub(smoothstep(0.02, 0.045, abs(d.sub(du.uCoreSize.mul(0.8)))))
        .mul(du.uCore)
        .mul(0.8);

      const armLength = du.uCrosshairLength.mul(
        mix(1.0, 1.8, step(0.0, p.y).mul(step(abs(p.x), abs(p.y))))
      );
      const safeArmLen = max(armLength, float(1e-4));
      const arms = max(
        float(1.0).sub(smoothstep(0.02, 0.05, abs(p.x))),
        float(1.0).sub(smoothstep(0.02, 0.05, abs(p.y)))
      )
        .mul(float(1.0).sub(smoothstep(safeArmLen.mul(0.25), safeArmLen, d)))
        .mul(smoothstep(du.uCoreSize.mul(0.5), du.uCoreSize, d))
        .mul(du.uCrosshair);

      const breathe = float(1.0).add(du.uPulse.mul(sin(du.uTime.mul(du.uPulseSpeed).mul(TAU))));
      const fill = interior.mul(wash).mul(du.uFill).mul(breathe);
      const lines = liner.mul(1.3).add(tick).add(core).add(coreRing).add(arms).add(sweep).mul(breathe);
      const edge = band.mul(du.uBoundaryGlow).mul(breathe);

      const alpha = clamp(fill.add(lines).add(edge), 0.0, 1.0).mul(du.uOpacity).mul(du.uReveal);
      If(alpha.lessThan(0.004), () => {
        Discard();
      });

      const baseCol = du.uColorEdge
        .mul(fill)
        .add(du.uColorCore.mul(lines))
        .add(mix(du.uColorEdge, du.uColorCore, 0.5).mul(edge));
      const color = mix(baseCol, du.uColorInvalid.mul(fill.add(lines).add(edge)), du.uInvalid);
      return vec4(color.mul(du.uGlobalGlow).mul(du.uBrightness), alpha);
    });

    this.discMaterial = createVfxNodeMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      side: DoubleSide,
      uniforms: du
    });
    this.discMaterial.name = 'ZoneFootprint';
    this.discMaterial.fragmentNode = discFrag();

    this.disc = new Mesh(this.discGeometry, this.discMaterial);
    this.disc.name = 'ZoneFootprint';
    this.disc.layers.set(LAYER.VFX);
    this.disc.renderOrder = 5;
    this.disc.frustumCulled = false;

    /* ---- the reach ring ---- */
    this.reachGeometry = createBoltRibbonGeometry(settings.zone.reachSegments + 1, 1);

    const ru = sharedUniforms({
      uCentre: uniform(new Vector3()),
      uRadius: uniform(20),
      uWidth: uniform(0.05),
      uSpin: uniform(0.03),
      uDashes: uniform(64),
      uDashGap: uniform(0.42),
      uLead: uniform(0),
      uLeadStrength: uniform(0.9),
      uIntensity: uniform(0.7),
      uReveal: uniform(0),
      uInvalid: uniform(0),
      uOpacity: uniform(1),
      uColorCore: uniform(new Color(0.92, 0.97, 1)),
      uColorEdge: uniform(new Color(0.49, 0.42, 1)),
      uColorInvalid: uniform(new Color(1, 0.41, 0.36))
    });

    const vAngle = varying(positionLocal.x, 'vReachAngle');
    const vSide = varying(positionLocal.y, 'vReachSide');

    const reachVert = Fn(() => {
      const t = positionLocal.x;
      const side = positionLocal.y;
      const a = t.add(ru.uTime.mul(ru.uSpin)).mul(TAU);
      const dir = vec3(sin(a), 0.0, cos(a));
      const world = ru.uCentre.add(dir.mul(ru.uRadius.add(side.mul(ru.uWidth))));
      return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(world, 1.0));
    });

    const reachFrag = Fn(() => {
      const profile = safePow(float(1.0).sub(clamp(abs(vSide), 0.0, 1.0)), float(1.6));

      const dash = float(1.0).toVar();
      If(ru.uDashes.greaterThan(0.5), () => {
        const phase = fract(vAngle.mul(ru.uDashes));
        const cut = float(1.0).sub(ru.uDashGap);
        dash.assign(float(1.0).sub(smoothstep(cut, cut.add(0.12), phase)));
      });

      const world = fract(vAngle.add(ru.uTime.mul(ru.uSpin)));
      const delta = abs(fract(world.sub(ru.uLead).add(0.5)).sub(0.5));
      const lead = float(1.0).sub(smoothstep(0.0, 0.12, delta)).mul(ru.uLeadStrength);

      const alpha = profile
        .mul(dash.mul(ru.uIntensity).add(lead))
        .mul(ru.uReveal)
        .mul(ru.uOpacity);
      If(alpha.lessThan(0.004), () => {
        Discard();
      });

      const baseCol = mix(ru.uColorEdge, ru.uColorCore, clamp(lead.add(profile.mul(0.4)), 0.0, 1.0));
      const color = mix(baseCol, ru.uColorInvalid, ru.uInvalid);
      return vec4(color.mul(ru.uGlobalGlow), clamp(alpha, 0.0, 1.0));
    });

    this.reachMaterial = createVfxNodeMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      side: DoubleSide,
      uniforms: ru
    });
    this.reachMaterial.name = 'ZoneReachRing';
    this.reachMaterial.vertexNode = reachVert();
    this.reachMaterial.fragmentNode = reachFrag();

    this.reach = new Mesh(this.reachGeometry, this.reachMaterial);
    this.reach.name = 'ZoneReachRing';
    this.reach.layers.set(LAYER.VFX);
    this.reach.renderOrder = 5;
    this.reach.frustumCulled = false;

    this.group.add(this.disc, this.reach);
    this.group.visible = false;
  }

  get object3D() {
    return this.group;
  }

  update(origin, yaw, distance, radius, range, reveal, valid) {
    const z = settings.zone;
    const opacity = z.opacity * settings.global.opacity;
    const invalid = valid ? 0 : 1;

    const t = saturate(reveal);
    const bump = Math.sin(Math.PI * Math.pow(t, 1.7));
    const snapped = radius * Easing.outCubic(t) * (1 + (z.snap - 1) * bump);

    const quadSize = (radius * Math.max(1, z.snap) + z.boundary + 0.6) * 2;
    const u = this.discMaterial.uniforms;

    u.uQuadSize.value = quadSize;
    u.uRadius.value = Math.max(0.05, snapped);
    u.uBoundary.value = z.boundary;
    u.uBias.value = z.boundaryBias;
    u.uBoundaryGlow.value = z.boundaryGlow;
    u.uBrightness.value = z.brightness ?? 0.4;
    u.uLiner.value = z.liner;
    u.uSoftness.value = z.softness;
    u.uFill.value = z.fill;
    u.uFillFalloff.value = z.fillFalloff;
    u.uRings.value = z.rings;
    u.uRingWidth.value = z.ringWidth;
    u.uRingSpeed.value = z.ringSpeed;
    u.uCrawl.value = z.crawl;
    u.uCrawlScale.value = z.crawlScale;
    u.uCrawlSpeed.value = z.crawlSpeed;
    u.uNoise.value = z.noise;
    u.uNoiseScale.value = z.noiseScale;
    u.uTicks.value = Math.max(0, Math.round(z.ticks));
    u.uTickLength.value = z.tickLength;
    u.uTickWidth.value = z.tickWidth;
    u.uTickSpin.value = z.tickSpin;
    u.uSweep.value = z.sweep;
    u.uSweepSpeed.value = z.sweepSpeed;
    u.uCore.value = z.core;
    u.uCoreSize.value = z.coreSize;
    u.uCrosshair.value = z.crosshair;
    u.uCrosshairLength.value = z.crosshairLength;
    u.uPulse.value = z.pulse;
    u.uPulseSpeed.value = z.pulseSpeed;
    u.uReveal.value = t;
    u.uInvalid.value = invalid;
    u.uOpacity.value = opacity;
    u.uColorCore.value.copy(getColor(z.colorCore));
    u.uColorEdge.value.copy(getColor(z.colorEdge));
    u.uColorInvalid.value.copy(getColor(z.colorInvalid));

    this.disc.position.set(
      origin.x + Math.sin(yaw) * distance,
      z.height,
      origin.z + Math.cos(yaw) * distance
    );
    this.disc.rotation.set(0, yaw, 0);
    this.disc.scale.set(quadSize, 1, quadSize);

    const r = this.reachMaterial.uniforms;
    r.uCentre.value.set(origin.x, z.height, origin.z);
    r.uRadius.value = Math.max(0.2, range);
    r.uWidth.value = z.reachWidth;
    r.uSpin.value = z.reachSpin;
    r.uDashes.value = Math.max(0, Math.round(z.reachDashes));
    r.uDashGap.value = z.reachDashGap;
    r.uLead.value = (((yaw / (Math.PI * 2)) % 1) + 1) % 1;
    r.uLeadStrength.value = z.reachLead;
    r.uIntensity.value = z.reach;
    r.uReveal.value = t;
    r.uInvalid.value = invalid;
    r.uOpacity.value = opacity;
    r.uColorCore.value.copy(getColor(z.colorCore));
    r.uColorEdge.value.copy(getColor(z.colorEdge));
    r.uColorInvalid.value.copy(getColor(z.colorInvalid));

    this.reach.visible = z.reach > 0.001;
  }

  setVisible(visible) {
    this.group.visible = visible;
  }

  dispose() {
    this.discGeometry.dispose();
    this.discMaterial.dispose();
    this.reachGeometry.dispose();
    this.reachMaterial.dispose();
  }
}
