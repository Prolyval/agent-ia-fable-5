import {
  Mesh,
  PlaneGeometry,
  AdditiveBlending,
  Color,
  DoubleSide
} from 'three';
import {
  Fn,
  If,
  Discard,
  uniform,
  uv,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  atan,
  clamp,
  cos,
  dot,
  fwidth,
  length,
  max,
  min,
  mix,
  sign,
  sin,
  smoothstep,
  sqrt,
  step
} from 'three/tsl';
import { fbm3, voronoi2 } from '../shaders/tsl/noise.js';
import { safePow, createVfxNodeMaterial } from '../shaders/tsl/common.js';
import { sharedUniforms } from '../core/FrameUniforms.js';
import { LAYER } from '../core/Layers.js';
import { settings } from '../config/settings.js';
import { getColor } from '../utils/color.js';

const TAU = 6.28318530718;

const sdBox = Fn(([p, b]) => {
  const d = abs(p).sub(b);
  return length(max(d, vec2(0.0))).add(min(max(d.x, d.y), float(0.0)));
});

const sdTriangle = Fn(([p, p0, p1, p2]) => {
  const e0 = p1.sub(p0);
  const e1 = p2.sub(p1);
  const e2 = p0.sub(p2);
  const v0 = p.sub(p0);
  const v1 = p.sub(p1);
  const v2 = p.sub(p2);

  const pq0 = v0.sub(e0.mul(clamp(dot(v0, e0).div(dot(e0, e0)), 0.0, 1.0)));
  const pq1 = v1.sub(e1.mul(clamp(dot(v1, e1).div(dot(e1, e1)), 0.0, 1.0)));
  const pq2 = v2.sub(e2.mul(clamp(dot(v2, e2).div(dot(e2, e2)), 0.0, 1.0)));

  const s = sign(e0.x.mul(e2.y).sub(e0.y.mul(e2.x)));
  const d0 = vec2(dot(pq0, pq0), s.mul(v0.x.mul(e0.y).sub(v0.y.mul(e0.x))));
  const d1 = vec2(dot(pq1, pq1), s.mul(v1.x.mul(e1.y).sub(v1.y.mul(e1.x))));
  const d2 = vec2(dot(pq2, pq2), s.mul(v2.x.mul(e2.y).sub(v2.y.mul(e2.x))));
  const d = min(min(d0, d1), d2);
  return sqrt(d.x).negate().mul(sign(d.y));
});

/**
 * The ground arrow drawn while a cast is armed.
 */
export class AimIndicator {
  constructor() {
    this.geometry = new PlaneGeometry(1, 1, 1, 1)
      .rotateX(-Math.PI / 2)
      .translate(0, 0, 0.5);

    const u = sharedUniforms({
      uQuadLength: uniform(10),
      uQuadWidth: uniform(6),
      uQuadBack: uniform(1),
      uLength: uniform(8),
      uStart: uniform(0.9),
      uShaftWidth: uniform(0.42),
      uHeadLength: uniform(2.6),
      uHeadWidth: uniform(1.35),
      uRound: uniform(0.12),
      uEdge: uniform(0.09),
      uEdgeGlow: uniform(2.6),
      uSoftness: uniform(0.06),
      uFill: uniform(0.3),
      uFillFalloff: uniform(1.1),
      uStripes: uniform(0.55),
      uStripeSharp: uniform(0.62),
      uStripeDepth: uniform(0.55),
      uScrollSpeed: uniform(2.4),
      uPulse: uniform(0.28),
      uPulseSpeed: uniform(2.2),
      uNoise: uniform(0.45),
      uNoiseScale: uniform(1.6),
      uNoiseSpeed: uniform(0.35),
      uCrystals: uniform(0.55),
      uCrystalScale: uniform(2.4),
      uBaseRing: uniform(0.62),
      uBaseRingWidth: uniform(0.06),
      uTipGlyph: uniform(0.9),
      uTipGlyphSize: uniform(1.15),
      uTipSpin: uniform(0.45),
      uRangeArc: uniform(0.55),
      uReveal: uniform(0),
      uInvalid: uniform(0),
      uOpacity: uniform(1),
      uColorCore: uniform(new Color(0.92, 0.98, 1)),
      uColorEdge: uniform(new Color(0.24, 0.7, 1)),
      uColorInvalid: uniform(new Color(1, 0.41, 0.36))
    });

    const aimFrag = Fn(() => {
      const fUv = uv();
      const p = vec2(
        fUv.x.sub(0.5).mul(u.uQuadWidth),
        float(1.0).sub(fUv.y).mul(u.uQuadLength).sub(u.uQuadBack)
      );

      const length_ = max(u.uLength, u.uStart.add(0.05));
      const headLen = min(u.uHeadLength, length_.sub(u.uStart));
      const headBase = length_.sub(headLen);

      const shaft = sdBox(
        p.sub(vec2(0.0, u.uStart.add(headBase).mul(0.5))),
        vec2(u.uShaftWidth, max(float(0.001), headBase.sub(u.uStart).mul(0.5)))
      );
      const head = sdTriangle(
        p,
        vec2(u.uHeadWidth.negate(), headBase),
        vec2(u.uHeadWidth, headBase),
        vec2(0.0, length_)
      );
      const d = min(shaft, head).sub(u.uRound);

      // Compute derivative before any Discard() for WGSL uniformity.
      const aa = fwidth(d).add(u.uSoftness);
      const body = float(1.0).sub(smoothstep(aa.negate(), aa, d));
      const outline = float(1.0).sub(smoothstep(u.uEdge, u.uEdge.add(aa), abs(d)));

      const depth = clamp(d.negate().div(max(u.uShaftWidth, float(0.05))), 0.0, 1.0);
      const interior = safePow(float(1.0).sub(depth), u.uFillFalloff);

      const phase = p.y
        .sub(abs(p.x).mul(0.55))
        .sub(u.uTime.mul(u.uScrollSpeed))
        .mul(u.uStripes);
      const bandRaw = float(0.5).add(cos(phase.mul(TAU)).mul(0.5));
      const band = safePow(bandRaw, mix(1.0, 9.0, u.uStripeSharp));

      const frost = fbm3(vec3(p.mul(u.uNoiseScale), u.uTime.mul(u.uNoiseSpeed))).mul(0.5).add(0.5);
      const cell = voronoi2(p.mul(u.uCrystalScale).add(13.7));
      const plates = float(1.0).sub(smoothstep(0.0, 0.32, cell.x));

      const wash = interior
        .mul(mix(1.0, band, u.uStripeDepth))
        .mul(mix(1.0, frost, u.uNoise))
        .add(plates.mul(u.uCrystals).mul(0.35).mul(interior))
        .mul(float(1.0).add(u.uPulse.mul(sin(u.uTime.mul(u.uPulseSpeed).mul(TAU)))));

      const radius = length(p);
      const ring = float(1.0).sub(
        smoothstep(0.0, max(u.uBaseRingWidth, float(1e-4)), abs(radius.sub(u.uBaseRing)))
      );
      const headInner = u.uHeadWidth.mul(1.1);
      const headOuter = max(u.uHeadWidth.mul(2.2), headInner.add(1e-4));
      const arc = float(1.0)
        .sub(smoothstep(0.0, 0.05, abs(radius.sub(length_))))
        .mul(float(1.0).sub(smoothstep(headInner, headOuter, abs(p.x))))
        .mul(u.uRangeArc);

      const q = p.sub(vec2(0.0, length_));
      const qr = length(q);
      const qa = atan(q.y, q.x).add(u.uTime.mul(u.uTipSpin).mul(TAU));
      const spokes = smoothstep(0.86, 1.0, abs(cos(qa.mul(3.0)))).mul(
        float(1.0).sub(smoothstep(0.0, max(u.uTipGlyphSize, float(1e-4)), qr))
      );
      const glyphRing = float(1.0).sub(smoothstep(0.0, 0.045, abs(qr.sub(u.uTipGlyphSize.mul(0.5)))));
      const glyph = max(spokes, glyphRing).mul(u.uTipGlyph);

      const front = u.uReveal.mul(length_.add(u.uTipGlyphSize));
      const sweep = float(1.0).sub(smoothstep(front.sub(0.15), front.add(0.25), p.y));
      const sweepEdge = float(1.0)
        .sub(smoothstep(0.0, 0.35, abs(p.y.sub(front))))
        .mul(step(u.uReveal, 0.999));

      const fill = body.mul(wash).mul(u.uFill);
      const lines = outline.mul(u.uEdgeGlow).add(ring).add(arc).add(glyph);

      const alpha = clamp(fill.add(lines).add(sweepEdge.mul(0.6)), 0.0, 1.0)
        .mul(sweep)
        .mul(u.uOpacity);
      If(alpha.lessThan(0.004), () => {
        Discard();
      });

      const baseCol = u.uColorEdge.mul(fill).add(u.uColorCore.mul(lines.add(sweepEdge)));
      const color = mix(baseCol, u.uColorInvalid.mul(fill.add(lines).add(sweepEdge)), u.uInvalid);
      return vec4(color.mul(u.uGlobalGlow), alpha);
    });

    this.material = createVfxNodeMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: AdditiveBlending,
      side: DoubleSide,
      uniforms: u
    });
    this.material.name = 'AimIndicator';
    this.material.fragmentNode = aimFrag();

    this.mesh = new Mesh(this.geometry, this.material);
    this.mesh.name = 'AimIndicator';
    this.mesh.layers.set(LAYER.VFX);
    this.mesh.renderOrder = 5;
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  get object3D() {
    return this.mesh;
  }

  update(origin, yaw, distance, reveal, valid) {
    const a = settings.aim;
    const u = this.material.uniforms;

    const back = Math.max(a.baseRing, 0.2) + 0.4;
    const forward = distance + Math.max(a.tipGlyphSize, 0.3) + 0.5;
    const halfWidth =
      Math.max(a.headWidth, a.shaftWidth, a.baseRing, a.tipGlyphSize) + a.edge + a.round + 0.5;

    const quadLength = back + forward;
    const quadWidth = halfWidth * 2;

    u.uQuadLength.value = quadLength;
    u.uQuadWidth.value = quadWidth;
    u.uQuadBack.value = back;
    u.uLength.value = distance;
    u.uStart.value = a.startOffset;
    u.uShaftWidth.value = a.shaftWidth;
    u.uHeadLength.value = a.headLength;
    u.uHeadWidth.value = a.headWidth;
    u.uRound.value = a.round;
    u.uEdge.value = a.edge;
    u.uEdgeGlow.value = a.edgeGlow;
    u.uSoftness.value = a.softness;
    u.uFill.value = a.fill;
    u.uFillFalloff.value = a.fillFalloff;
    u.uStripes.value = a.stripes;
    u.uStripeSharp.value = a.stripeSharp;
    u.uStripeDepth.value = a.stripeDepth;
    u.uScrollSpeed.value = a.scrollSpeed;
    u.uPulse.value = a.pulse;
    u.uPulseSpeed.value = a.pulseSpeed;
    u.uNoise.value = a.noise;
    u.uNoiseScale.value = a.noiseScale;
    u.uNoiseSpeed.value = a.noiseSpeed;
    u.uCrystals.value = a.crystals;
    u.uCrystalScale.value = a.crystalScale;
    u.uBaseRing.value = a.baseRing;
    u.uBaseRingWidth.value = a.baseRingWidth;
    u.uTipGlyph.value = a.tipGlyph;
    u.uTipGlyphSize.value = a.tipGlyphSize;
    u.uTipSpin.value = a.tipSpin;
    u.uRangeArc.value = a.rangeArc;
    u.uReveal.value = reveal;
    u.uInvalid.value = valid ? 0 : 1;
    u.uOpacity.value = a.opacity * settings.global.opacity;
    u.uColorCore.value.copy(getColor(a.colorCore));
    u.uColorEdge.value.copy(getColor(a.colorEdge));
    u.uColorInvalid.value.copy(getColor(a.colorInvalid));

    this.mesh.position.set(
      origin.x - Math.sin(yaw) * back,
      a.height,
      origin.z - Math.cos(yaw) * back
    );
    this.mesh.rotation.set(0, yaw, 0);
    this.mesh.scale.set(quadWidth, 1, quadLength);
  }

  setVisible(visible) {
    this.mesh.visible = visible;
  }

  dispose() {
    this.geometry.dispose();
    this.material.dispose();
  }
}
