import {
  AdditiveBlending,
  Color,
  DoubleSide,
  FrontSide,
  NormalBlending
} from 'three';
import {
  Fn,
  If,
  Discard,
  attribute,
  uniform,
  varyingProperty,
  positionGeometry,
  normalGeometry,
  modelWorldMatrix,
  modelNormalMatrix,
  cameraViewMatrix,
  cameraWorldMatrix,
  cameraProjectionMatrix,
  cameraPosition,
  frontFacing,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  atan,
  clamp,
  cos,
  cross,
  dot,
  exp,
  floor,
  fract,
  length,
  log,
  max,
  min,
  mix,
  reflect,
  select,
  sin,
  smoothstep,
  sqrt,
  step
} from 'three/tsl';
import {
  fbm3,
  ridged,
  rot2,
  snoise,
  snoise01
} from '../../../shaders/tsl/noise.js';
import {
  createVfxNodeMaterial,
  safeNorm,
  safeNorm2,
  safePow,
  softCapHDR
} from '../../../shaders/tsl/common.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';

/** WGSL-safe descending smoothstep: `1.0 - smoothstep(low, high, x)` with `low < high`. */
const smoothstepDesc = (high, low, x) => float(1.0).sub(smoothstep(low, high, x));

/**
 * True Voronoi cell-edge distance (F2 - F1) for razor-sharp glowing water caustics
 * AND lacy tearing ocean foam webs. 1:1 TSL port of `VORONOI_GLSL`.
 */
const vHash2 = Fn(([p]) => {
  const p3a = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  const p3 = p3a.add(dot(p3a, p3a.yzx.add(33.33))).toVar();
  return fract(p3.xx.add(p3.yz).mul(p3.zy));
});

const voronoiEdge = Fn(([p, phase]) => {
  const n = floor(p).toVar();
  const f = fract(p).toVar();
  const d1 = float(8.0).toVar();
  const d2 = float(8.0).toVar();

  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const g = vec2(i, j);
      const o0 = vHash2(n.add(g));
      const o = float(0.5).add(sin(phase.add(o0.mul(6.28318))).mul(0.42));
      const r = g.add(o).sub(f);
      const d = dot(r, r).toVar();
      If(d.lessThan(d1), () => {
        d2.assign(d1);
        d1.assign(d);
      }).ElseIf(d.lessThan(d2), () => {
        d2.assign(d);
      });
    }
  }

  const s1 = sqrt(max(d1, float(0.0)));
  const s2 = sqrt(max(d2, float(0.0)));
  return vec2(s1, max(float(0.0), s2.sub(s1)));
});

const evalWaveLobe = Fn(([ang]) => {
  return sin(ang.mul(5.0).add(0.4))
    .mul(0.36)
    .add(cos(ang.mul(8.0).sub(1.1)).mul(0.24))
    .add(sin(ang.mul(13.0).add(2.3)).mul(0.16))
    .add(cos(ang.mul(19.0).sub(0.7)).mul(0.12));
});

/* ========================================================================== */
/* 1. Unified Polar Water Surface:                                            */
/*    Caustic Rune Film + Parallax 3D Whirlpool Funnel + Breaking Tidal Wave  */
/*    + Lacy Ocean Foam Surge + Receding Wet Glossy Floor & Ripple Rings      */
/* ========================================================================== */
export function createWaterSurfaceMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(1),
    uMaxRadius: uniform(13.5),
    uPoolRadius: uniform(0),
    uPoolStrength: uniform(0),
    uVortexRadius: uniform(2.2),
    uVortexStrength: uniform(0),
    uVortexSpin: uniform(3.4),
    uWaveRadius: uniform(0),
    uWaveHeight: uniform(0),
    uWaveActive: uniform(0),
    uFloodRadius: uniform(0),
    uFloodStrength: uniform(0),
    uFoamWebStrength: uniform(0),
    uWetFloorAmt: uniform(0),
    uChopAmt: uniform(0),
    uRippleAmt: uniform(0),
    uCausticGlow: uniform(1.08),
    uWhirlpoolGlow: uniform(1.12),
    uFoamBrightness: uniform(1.0),
    uColorAbyss: uniform(new Color('#041d30')),
    uColorOceanDeep: uniform(new Color('#094464')),
    uColorTealMid: uniform(new Color('#1298b8')),
    uColorAquaGlow: uniform(new Color('#2ef2f8')),
    uColorCoreCyan: uniform(new Color('#aafdff')),
    uColorFoam: uniform(new Color('#e4f8ff'))
  });

  const aPolar = attribute('aPolar', 'vec2'); // (rNorm, ang)

  const vWorldPos = varyingProperty('vec3', 'vWaterWorldPos');
  const vWorldNormal = varyingProperty('vec3', 'vWaterWorldNormal');
  const vLocalXZ = varyingProperty('vec2', 'vWaterLocalXZ');
  const vR = varyingProperty('float', 'vWaterR');
  const vAng = varyingProperty('float', 'vWaterAng');
  const vWaveCrest = varyingProperty('float', 'vWaterWaveCrest');

  const evalSurfaceY = Fn(([r, ang]) => {
    // Keep strictly above y = 0.015 m so arena floor never z-fights or clips the whirlpool
    const y = float(0.016).toVar();

    // 1. Sculpted 3D whirlpool rim collar (raised gently around throat lip, sloping into funnel center)
    If(u.uVortexStrength.greaterThan(0.002), () => {
      const vr = max(u.uVortexRadius, float(0.5));
      const uNorm = r.div(vr).toVar();
      const rimD = uNorm.sub(0.88);
      const rimBump = exp(rimD.mul(rimD).negate().div(0.34 * 0.34)).mul(0.18);
      const spiralRidge = sin(ang.mul(4.0).add(r.mul(2.4)).sub(u.uShotTime.mul(5.2)))
        .mul(0.032)
        .mul(smoothstep(0.18, 0.65, uNorm))
        .mul(smoothstepDesc(1.35, 0.70, uNorm));
      y.addAssign(rimBump.add(spiralRidge).mul(u.uVortexStrength));
    });

    // 2. Physical 3D breaking tidal wave crest sweeping outward over the dummies
    If(u.uWaveActive.greaterThan(0.002).and(u.uWaveHeight.greaterThan(0.002)), () => {
      const lobe = evalWaveLobe(ang)
        .mul(float(0.45).add(clamp(u.uWaveRadius.div(6.0), 0.0, 1.4).mul(0.25)))
        .toVar();
      const d = r.sub(u.uWaveRadius.add(lobe)).toVar();
      // Asymmetric breaking wave: steep forward face (d > 0), gentler trailing slope (d < 0)
      const wWidth = select(d.greaterThan(0.0), float(0.52), float(1.15));
      const crest = exp(d.mul(d).negate().div(wWidth.mul(wWidth)));
      // Secondary trailing swell behind main breaker
      const d2 = r.sub(max(float(1.0), u.uWaveRadius.sub(1.75).add(lobe.mul(0.65))));
      const swell2 = exp(d2.mul(d2).negate().div(0.95 * 0.95)).mul(0.32);
      y.addAssign(
        crest.add(swell2).mul(u.uWaveHeight).mul(u.uWaveActive).mul(smoothstep(0.9, 2.0, r))
      );
    });

    // 3. Choppy ocean surface undulation behind the tidal surge
    If(u.uChopAmt.greaterThan(0.002), () => {
      const xz = vec2(cos(ang), sin(ang)).mul(r);
      const chop = snoise(vec3(xz.mul(0.72), u.uShotTime.mul(1.85))).mul(0.055);
      const chopLow = max(float(1.0), u.uFloodRadius.sub(1.2));
      const chopHigh = max(chopLow.add(1e-4), u.uFloodRadius.add(0.6));
      const mask = smoothstep(1.2, 2.5, r).mul(smoothstepDesc(chopHigh, chopLow, r));
      y.addAssign(chop.mul(u.uChopAmt).mul(mask));
    });

    // 4. Gentle concentric receding ripple rings in release
    If(u.uRippleAmt.greaterThan(0.002), () => {
      const rip = sin(r.mul(4.2).sub(u.uShotTime.mul(4.6)))
        .mul(0.018)
        .mul(smoothstep(1.6, 3.0, r))
        .mul(smoothstepDesc(9.5, 4.0, r));
      y.addAssign(rip.mul(u.uRippleAmt));
    });

    return max(float(0.014), y);
  });

  const evalPos = (r, ang) => vec3(cos(ang).mul(r), evalSurfaceY(r, ang), sin(ang).mul(r));

  const vert = Fn(() => {
    const r = aPolar.x.mul(u.uMaxRadius).toVar();
    const ang = aPolar.y.toVar();
    const p = evalPos(r, ang).toVar();

    // Smooth analytic vertex normal via finite differences
    const N = vec3(0.0, 1.0, 0.0).toVar();
    If(r.greaterThanEqual(0.08), () => {
      const dr = float(0.07);
      const da = float(0.035);
      const dR = evalPos(r.add(dr), ang).sub(evalPos(max(float(0.01), r.sub(dr)), ang));
      const dA = evalPos(r, ang.add(da)).sub(evalPos(r, ang.sub(da)));
      const nCalc = safeNorm(cross(dA, dR)).toVar();
      If(nCalc.y.lessThan(0.0), () => {
        nCalc.assign(nCalc.negate());
      });
      N.assign(nCalc);
    });

    const lobe = evalWaveLobe(ang).mul(
      float(0.45).add(clamp(u.uWaveRadius.div(6.0), 0.0, 1.4).mul(0.25))
    );
    const wd = r.sub(u.uWaveRadius.add(lobe));
    vWaveCrest.assign(exp(wd.mul(wd).negate().div(0.85 * 0.85)).mul(u.uWaveActive));

    const wp = modelWorldMatrix.mul(vec4(p, 1.0));
    vWorldPos.assign(wp.xyz);
    vWorldNormal.assign(safeNorm(modelWorldMatrix.mul(vec4(N, 0.0)).xyz));
    vLocalXZ.assign(p.xz);
    vR.assign(r);
    vAng.assign(ang);

    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const maxVisR = max(u.uPoolRadius.add(1.2), u.uFloodRadius.add(1.8));
    If(vR.greaterThan(maxVisR), () => {
      Discard();
    });

    const N = safeNorm(vWorldNormal).toVar();
    const V = safeNorm(cameraPosition.sub(vWorldPos)).toVar();
    const ndv = clamp(dot(N, V), 0.0, 1.0);
    const fres = safePow(float(1.0).sub(ndv), float(3.0)).toVar();

    const col = vec3(0.0).toVar();
    const alpha = float(0.0).toVar();

    /* ====================================================================== */
    /* A. THIN GLOWING TEAL CAUSTIC WATER FILM                      */
    /* ====================================================================== */
    If(u.uPoolStrength.greaterThan(0.004), () => {
      const shoreNoise = sin(vAng.mul(11.0).add(u.uShotTime.mul(2.2)))
        .mul(0.14)
        .add(cos(vAng.mul(17.0).sub(u.uShotTime.mul(3.1))).mul(0.09))
        .add(snoise(vec3(vLocalXZ.mul(0.95), u.uShotTime.mul(1.15))).mul(0.24));
      const edgeR = u.uPoolRadius
        .add(shoreNoise.mul(smoothstep(1.2, 3.2, u.uPoolRadius)))
        .toVar();
      const poolInside = smoothstepDesc(edgeR.add(0.18), edgeR.sub(0.14), vR).toVar();

      If(poolInside.greaterThan(0.004), () => {
        // Slowly rotating warped dual-layer Voronoi caustic net (F2 - F1 cell walls!)
        const caRot = u.uShotTime.mul(0.18);
        const rotXZ = rot2(caRot).mul(vLocalXZ).toVar();
        const warp = vec2(
          snoise(vec3(rotXZ.mul(0.55), u.uShotTime.mul(0.72))),
          snoise(vec3(rotXZ.mul(0.55).add(vec2(7.3, -4.1)), u.uShotTime.mul(0.72)))
        )
          .mul(0.42)
          .toVar();

        const vorA = voronoiEdge(rotXZ.add(warp).mul(0.66), u.uShotTime.mul(1.55)).toVar();
        const vorB = voronoiEdge(
          rot2(float(-0.48)).mul(rotXZ).sub(warp.mul(0.65)).mul(1.08).add(vec2(3.1, -5.2)),
          u.uShotTime.mul(-1.25)
        ).toVar();

        // Razor-crisp bright cell filaments + luminous vertex junctions (saturated teal-cyan, never blown out white!)
        const vorAy2 = vorA.y.mul(vorA.y).toVar();
        const lineA = exp(vorAy2.negate().div(0.048 * 0.048)).toVar();
        const glowA = exp(vorAy2.negate().div(0.14 * 0.14)).mul(0.26);
        const lineB = exp(vorB.y.mul(vorB.y).negate().div(0.045 * 0.045)).mul(0.44).toVar();
        const caustics = clamp(lineA.add(glowA).add(lineB), 0.0, 1.35).toVar();
        const nodes = smoothstep(0.92, 1.35, lineA.add(lineB.mul(1.1)));

        // Crisp glowing scalloped shoreline meniscus rim
        const shoreD = vR.sub(edgeR.sub(0.08));
        const shoreD2 = shoreD.mul(shoreD).toVar();
        const shoreRim = exp(shoreD2.negate().div(0.12 * 0.12))
          .mul(smoothstepDesc(edgeR.add(0.18), edgeR.sub(0.04), vR))
          .toVar();
        const shoreInnerGlow = exp(shoreD2.negate().div(0.36 * 0.36)).mul(0.22).mul(poolInside);

        // Translucent deep marine-teal water film so gold inlaid runes shine cleanly through!
        const filmMask = poolInside.mul(u.uPoolStrength);
        const filmBase = mix(
          u.uColorAbyss.mul(0.42),
          u.uColorOceanDeep.mul(0.46),
          float(0.35).add(fres.mul(0.40))
        );
        const caCol0 = mix(u.uColorTealMid.mul(1.15), u.uColorAquaGlow, clamp(lineA.mul(0.85), 0.0, 1.0));
        const caCol = mix(caCol0, u.uColorCoreCyan, nodes.mul(0.35));
        const shoreCol = mix(u.uColorAquaGlow, u.uColorCoreCyan, clamp(shoreRim.mul(0.42), 0.0, 1.0));

        const poolColor = filmBase
          .mul(0.55)
          .add(caCol.mul(caustics).mul(0.58).mul(u.uCausticGlow).mul(u.uGlobalGlow))
          .add(
            shoreCol
              .mul(shoreRim.mul(0.82).add(shoreInnerGlow))
              .mul(u.uCausticGlow)
              .mul(u.uGlobalGlow)
          );

        // Keep cell interiors semi-transparent (~0.40) so runes stay readable; crisp lines & rim vivid
        const poolAlpha = filmMask.mul(
          clamp(float(0.42).add(caustics.mul(0.42)).add(shoreRim.mul(0.52)), 0.0, 0.94)
        );

        col.assign(poolColor);
        alpha.assign(poolAlpha);
      });
    });

    /* ====================================================================== */
    /* B. TIDAL WAVE FLOOD, LACY FOAM SURGE & WET GLOSSY RELEASE FLOOR        */
    /* ====================================================================== */
    If(u.uFloodStrength.greaterThan(0.004), () => {
      // Organic jagged shoreline lobes on expanding ocean wave
      const cosAng = cos(vAng).toVar();
      const sinAng = sin(vAng).toVar();
      const jagged = sin(vAng.mul(9.0).add(0.35))
        .mul(0.48)
        .add(cos(vAng.mul(15.0).sub(0.9)).mul(0.32))
        .add(sin(vAng.mul(23.0).add(1.8)).mul(0.18))
        .add(snoise(vec3(cosAng.mul(3.8), sinAng.mul(3.8), u.uShotTime.mul(0.55))).mul(0.55));
      const floodEdge = u.uFloodRadius
        .add(jagged.mul(smoothstep(1.5, 4.5, u.uFloodRadius)))
        .toVar();
      const floodMask = smoothstepDesc(floodEdge.add(0.42), floodEdge.sub(0.28), vR)
        .mul(u.uFloodStrength)
        .toVar();

      If(floodMask.greaterThan(0.004), () => {
        // Radially stretched ocean foam webbing
        const radStretch = vR.mul(0.58).sub(u.uShotTime.mul(1.85)).toVar();
        const polarWarp = vec2(
          snoise(vec3(vLocalXZ.mul(0.42), u.uShotTime.mul(0.65))),
          snoise(vec3(vLocalXZ.mul(0.42).add(vec2(5.1, -3.7)), u.uShotTime.mul(0.65)))
        )
          .mul(0.55)
          .toVar();

        // Radial web cells (voronoi edges stretched outward along radial surge!)
        const webCoord = vec2(cosAng.mul(3.2), sinAng.mul(3.2))
          .mul(float(0.65).add(vR.mul(0.12)))
          .add(polarWarp);
        const vWeb1 = voronoiEdge(
          webCoord.add(vec2(radStretch.mul(0.18), radStretch.mul(-0.14))),
          u.uShotTime.mul(0.85)
        );
        const vWeb2 = voronoiEdge(
          vLocalXZ
            .mul(0.62)
            .sub(safeNorm2(vLocalXZ).mul(u.uShotTime.mul(1.15)))
            .add(polarWarp.mul(0.6)),
          u.uShotTime.mul(1.1)
        );

        // Lacy white ocean foam filaments along cell edges (tight crisp marine veins!)
        const web1 = smoothstepDesc(0.16, 0.025, vWeb1.y);
        const web2 = smoothstepDesc(0.13, 0.020, vWeb2.y);
        const radialStreaks = smoothstep(
          0.32,
          0.88,
          ridged(vec3(cosAng.mul(5.2), sinAng.mul(5.2), vR.mul(0.52).sub(u.uShotTime.mul(1.6))), 4)
        );
        const lacyFoam = clamp(
          web1.mul(0.76).add(web2.mul(0.48)).mul(float(0.50).add(radialStreaks.mul(0.72))),
          0.0,
          1.0
        ).toVar();

        // Thick bright white breaking wave collar right at the advancing front
        const frontDist = floodEdge.sub(vR).toVar();
        const frontD = max(float(0.0), frontDist.sub(0.14));
        const frontBand = smoothstep(0.0, 0.18, frontDist).mul(
          exp(frontD.mul(frontD).negate().div(0.98 * 0.98))
        );
        const frontFrothy = frontBand.mul(
          float(0.68).add(snoise01(vec3(vLocalXZ.mul(1.45), u.uShotTime.mul(1.6))).mul(0.32))
        );

        // Outer rim foam band that lingers gently in release while inner rune circle clears dark & wet!
        const outerLinger = smoothstep(4.2, 6.8, vR)
          .mul(smoothstepDesc(floodEdge.add(0.2), floodEdge.sub(0.8), vR))
          .toVar();
        const innerDrainClear = smoothstep(2.6, 5.8, vR);

        const foamAmt = clamp(
          frontFrothy
            .mul(mix(float(0.92), float(0.28), u.uWetFloorAmt))
            .add(vWaveCrest.mul(0.72))
            .add(lacyFoam.mul(mix(float(0.86), innerDrainClear.mul(0.42), u.uWetFloorAmt)))
            .mul(u.uFoamWebStrength)
            .add(lacyFoam.mul(outerLinger).mul(0.44).mul(u.uWetFloorAmt)),
          0.0,
          1.0
        ).toVar();

        // Deep moody dark-ocean water color (linear-calibrated!) + specular sky/whirlpool reflection
        const ripN = safeNorm(
          N.add(
            vec3(
              snoise(vec3(vLocalXZ.mul(1.35), u.uShotTime.mul(1.6))).mul(0.14),
              0.0,
              snoise(vec3(vLocalXZ.mul(1.35).add(vec2(4.2, -2.9)), u.uShotTime.mul(1.6))).mul(0.14)
            )
          )
        ).toVar();
        const wFres = safePow(float(1.0).sub(clamp(dot(ripN, V), 0.0, 1.0)), float(3.6)).toVar();
        const R = reflect(V.negate(), ripN);
        const skySpec = safePow(
          clamp(dot(R, safeNorm(vec3(-0.35, 0.62, -0.70))), 0.0, 1.0),
          float(32.0)
        );
        const centerBounce = exp(vR.mul(vR).negate().mul(0.09)).mul(0.28).toVar();

        // Subtle concentric receding wet ripple glints in release
        const rippleRing = float(0.0).toVar();
        If(u.uRippleAmt.greaterThan(0.01), () => {
          const rw = sin(
            vR
              .mul(4.5)
              .sub(u.uShotTime.mul(4.4))
              .add(snoise(vec3(vLocalXZ.mul(0.6), u.uShotTime.mul(0.5))))
          );
          rippleRing.assign(
            smoothstep(0.82, 0.98, rw)
              .mul(smoothstep(2.1, 3.3, vR))
              .mul(smoothstepDesc(8.0, 4.4, vR))
              .mul(u.uRippleAmt)
          );
        });

        // Deep glossy midnight-ocean body -> crisp shaded seafoam white (linear 0.52..0.76 -> sRGB 0.74..0.88!)
        const oceanBody = mix(
          u.uColorAbyss.mul(0.22),
          u.uColorOceanDeep.mul(0.34),
          wFres.mul(0.60).add(centerBounce.mul(0.40))
        )
          .add(u.uColorTealMid.mul(wFres.mul(0.14).add(skySpec.mul(0.22)).add(rippleRing.mul(0.18))))
          .add(u.uColorAquaGlow.mul(centerBounce.mul(0.14).add(rippleRing.mul(0.14))));

        const foamLit = float(0.66).add(
          clamp(dot(ripN, safeNorm(vec3(-0.25, 0.92, 0.25))), 0.0, 1.0).mul(0.34)
        );
        const foamCol = mix(
          u.uColorOceanDeep.mul(0.65),
          u.uColorFoam.mul(0.68),
          smoothstep(0.18, 0.72, foamAmt)
        )
          .mul(foamLit)
          .mul(u.uFoamBrightness)
          .add(u.uColorAquaGlow.mul(vWaveCrest).mul(0.12));

        const floodCol = mix(oceanBody, foamCol, foamAmt);

        // In release, inner wet floor becomes sheer glossy dark water (~0.32 alpha) so golden runes stay crisp & moody!
        const wetTransparency = mix(
          float(0.86),
          mix(float(0.32), float(0.68), outerLinger),
          u.uWetFloorAmt
        );
        const floodAlpha = floodMask
          .mul(clamp(max(wetTransparency, foamAmt.mul(0.92)), 0.0, 0.95))
          .toVar();

        // Blend flood seamlessly OVER the earlier caustic film
        const blendT = smoothstep(0.0, 0.45, floodAlpha);
        col.assign(mix(col, floodCol, blendT));
        alpha.assign(max(alpha, floodAlpha));
      });
    });

    /* ====================================================================== */
    /* C. PARALLAX 3D WHIRLPOOL FUNNEL & TWISTING SPIRAL ARMS      */
    /* ====================================================================== */
    If(u.uVortexStrength.greaterThan(0.004), () => {
      const vr = max(u.uVortexRadius, float(0.5)).toVar();
      const vNorm = vR.div(vr).toVar();
      If(vNorm.lessThan(1.38), () => {
        const funnelMask = smoothstepDesc(1.36, 0.66, vNorm).mul(u.uVortexStrength).toVar();

        // Parallax inward ray offset creates genuine 3D deep ocean throat from ALL 360° orbit angles!
        const depthProfile = safePow(clamp(float(1.0).sub(vNorm), 0.0, 1.0), float(1.55));
        const viewRayXZ = V.xz.div(max(V.y, float(0.32)));
        const pXZ = vLocalXZ.sub(viewRayXZ.mul(depthProfile).mul(0.82)).toVar();
        const pr = length(pXZ);
        const pNorm = pr.div(vr).toVar();
        const pAng = atan(pXZ.y, pXZ.x);

        // Logarithmic twisting vortex spiral arms
        const logSpiral = pAng
          .add(log(max(pNorm, float(0.06))).mul(3.8))
          .sub(u.uShotTime.mul(u.uVortexSpin))
          .toVar();
        const sArm1 = sin(logSpiral.mul(4.0).add(snoise(vec3(pXZ.mul(1.4), u.uShotTime.mul(1.5))).mul(1.2)));
        const sArm2 = sin(
          logSpiral
            .mul(7.0)
            .sub(u.uShotTime.mul(1.4))
            .add(snoise(vec3(pXZ.mul(2.2), u.uShotTime.mul(-1.2))).mul(0.9))
        );
        const spiralFoam = smoothstep(0.50, 0.96, sArm1.mul(0.65).add(sArm2.mul(0.35)))
          .mul(smoothstep(0.20, 0.54, pNorm))
          .mul(smoothstepDesc(1.20, 0.66, pNorm));

        // Fine turbulent water swirl ribbons lining funnel wall
        const wallStreaks = ridged(
          vec3(cos(logSpiral).mul(2.6), sin(logSpiral).mul(2.6), pNorm.mul(3.8).add(u.uShotTime.mul(2.2))),
          4
        );
        const wallRibs = smoothstep(0.52, 0.94, wallStreaks)
          .mul(smoothstep(0.12, 0.36, pNorm))
          .mul(smoothstepDesc(1.20, 0.55, pNorm))
          .toVar();

        // Deep abyssal funnel wall darkening + luminous saturated turquoise throat core!
        const pNorm2 = pNorm.mul(pNorm).toVar();
        const throatGlow = exp(pNorm2.negate().div(0.32 * 0.32)).toVar();
        const midGlow = exp(pNorm2.negate().div(0.58 * 0.58));
        const darkWall = smoothstep(0.24, 0.62, pNorm).mul(smoothstepDesc(1.12, 0.62, pNorm));

        const vortexCol0 = mix(u.uColorOceanDeep.mul(0.36), u.uColorAbyss.mul(0.24), darkWall.mul(0.90))
          .add(u.uColorTealMid.mul(midGlow.mul(0.42).add(wallRibs.mul(0.22))))
          .add(
            u.uColorAquaGlow
              .mul(throatGlow.mul(0.82).add(wallRibs.mul(0.14)))
              .mul(u.uWhirlpoolGlow)
              .mul(u.uGlobalGlow)
          )
          .add(
            u.uColorCoreCyan
              .mul(safePow(throatGlow, float(2.8)))
              .mul(0.26)
              .mul(u.uWhirlpoolGlow)
              .mul(u.uGlobalGlow)
          );
        // Crisp spiral white-aqua foam streaks swirling down into the dark funnel
        const vortexCol1 = mix(
          vortexCol0,
          mix(u.uColorAquaGlow.mul(0.72), u.uColorFoam.mul(0.66), float(0.55)),
          spiralFoam.mul(0.68)
        );

        // Raised rim specular highlight around the vortex lip
        const lipD = vNorm.sub(0.88);
        const lipRim = exp(lipD.mul(lipD).negate().div(0.16 * 0.16));
        const vortexCol = vortexCol1.add(u.uColorAquaGlow.mul(lipRim).mul(float(0.14).add(fres.mul(0.18))));

        const vortexAlpha = funnelMask.mul(clamp(float(0.90).add(throatGlow.mul(0.10)), 0.0, 0.98));
        col.assign(mix(col, vortexCol, funnelMask));
        alpha.assign(max(alpha, vortexAlpha));
      });
    });

    const finalAlpha = clamp(alpha.mul(u.uOpacity), 0.0, 0.98).toVar();
    If(finalAlpha.lessThan(0.005), () => {
      Discard();
    });

    return vec4(softCapHDR(col, float(1.05), float(1.55)), finalAlpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'MaelstromWaterSurface';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2. Colossal Transparent Refractive Ocean-Water Sea Serpent                 */
/*    View-dependent Beer-Lambert ocean body, view-centered glowing aqua      */
/*    internal spine core, crisp wet glass speculars, flowing water ripples   */
/* ========================================================================== */
export function createSerpentWaterMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(1),
    uSerpentGlow: uniform(1.10),
    uHeadGlow: uniform(1.0),
    uCoreStrength: uniform(1.0),
    uColorAbyss: uniform(new Color('#041d30')),
    uColorOceanDeep: uniform(new Color('#094464')),
    uColorTealMid: uniform(new Color('#1298b8')),
    uColorAquaGlow: uniform(new Color('#2ef2f8')),
    uColorCoreCyan: uniform(new Color('#aafdff')),
    uColorFoam: uniform(new Color('#e4f8ff'))
  });

  const aUv = attribute('uv', 'vec2');
  const aDorsal = attribute('aDorsal', 'float');

  const vWorldPos = varyingProperty('vec3', 'vSerpWorldPos');
  const vWorldNormal = varyingProperty('vec3', 'vSerpWorldNormal');
  const vUv = varyingProperty('vec2', 'vSerpUv');
  const vDorsal = varyingProperty('float', 'vSerpDorsal');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vDorsal.assign(aDorsal);

    // Living flowing ocean-water surface ripples travelling up the serpent body
    const s = aUv.x;
    const edgeMask = smoothstep(0.02, 0.14, s).mul(smoothstepDesc(1.0, 0.88, s));
    const rip1 = snoise(
      positionGeometry.mul(1.45).sub(vec3(0.0, u.uShotTime.mul(2.8), 0.0))
    ).mul(0.032);
    const rip2 = snoise(
      positionGeometry.mul(2.90).sub(vec3(u.uShotTime.mul(1.2), u.uShotTime.mul(4.2), 0.0))
    ).mul(0.014);
    const displaced = positionGeometry.add(normalGeometry.mul(rip1.add(rip2)).mul(edgeMask));

    const wp = modelWorldMatrix.mul(vec4(displaced, 1.0));
    vWorldPos.assign(wp.xyz);
    vWorldNormal.assign(safeNorm(modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const N0 = safeNorm(vWorldNormal).toVar();
    const V = safeNorm(cameraPosition.sub(vWorldPos)).toVar();

    // Flowing water-surface micro-ripples perturbing normal for glossy liquid refraction feel
    const flowP = vec3(
      vWorldPos.x.mul(1.8),
      vWorldPos.y.mul(1.6).sub(u.uShotTime.mul(3.4)),
      vWorldPos.z.mul(1.8)
    ).toVar();
    const n1 = snoise(flowP).toVar();
    const n2 = snoise(flowP.mul(2.1).add(vec3(4.7, -2.3, 6.1))).toVar();
    const N = safeNorm(N0.add(vec3(n1, n2.mul(0.6), n1.mul(-0.7)).mul(0.12))).toVar();

    const ndv = clamp(dot(N, V), 0.0, 1.0).toVar();
    const ndvSmooth = clamp(dot(N0, V), 0.0, 1.0).toVar();
    const fres = safePow(float(1.0).sub(ndv), float(2.75));

    // 1. Transparent Refractive Ocean Water Volume (LINEAR-CALIBRATED deep jewel marine glass!)
    const s = vUv.x;
    const thickness = smoothstep(0.06, 0.85, ndvSmooth);
    const waterVol = mix(u.uColorOceanDeep.mul(0.32), u.uColorAbyss.mul(0.28), thickness.mul(0.82)).add(
      u.uColorTealMid.mul(float(1.0).sub(thickness)).mul(0.16)
    );

    // Subtle animated internal caustics dancing inside the dark refractive water body
    const caUV = vec2(vUv.y.mul(4.5).add(n1.mul(0.35)), vUv.x.mul(7.5).sub(u.uShotTime.mul(1.8)));
    const caV = voronoiEdge(caUV, u.uShotTime.mul(1.7));
    const internalCaustic = exp(caV.y.mul(caV.y).negate().div(0.09 * 0.09)).mul(0.12).toVar();

    // 2. Iconic Razor-Crisp Narrow Blazing Internal Aqua Core Spine!
    const corePulse = float(0.88).add(
      sin(s.mul(14.0).sub(u.uShotTime.mul(6.2)).add(n1.mul(1.5))).mul(0.12)
    );
    const endTaper = mix(smoothstepDesc(0.95, 0.82, s), float(1.0), clamp(u.uHeadGlow, 0.0, 1.0));
    const coreAlong = smoothstep(0.01, 0.09, s).mul(endTaper);
    const coreTight = safePow(ndvSmooth, float(9.5)).toVar();
    const coreHalo = safePow(ndvSmooth, float(3.6)).mul(0.28);
    const spineCore = coreTight
      .mul(1.55)
      .add(coreHalo)
      .mul(coreAlong)
      .mul(corePulse)
      .mul(u.uCoreStrength)
      .toVar();

    // 3. Crisp Wet Glass Specular Highlights
    const L1 = safeNorm(vec3(-0.42, 0.82, 0.48));
    const H1 = safeNorm(L1.add(V));
    const ndh1 = clamp(dot(N, H1), 0.0, 1.0).toVar();
    const specSharp = safePow(ndh1, float(110.0)).toVar();
    const specBroad = safePow(ndh1, float(26.0)).mul(0.09);

    const L2 = safeNorm(vec3(0.55, 0.60, -0.58));
    const H2 = safeNorm(L2.add(V));
    const specRim = safePow(clamp(dot(N, H2), 0.0, 1.0), float(64.0)).mul(0.22);

    // Frothy white foam blending smoothly into the dorsal ridge where the foam mane attaches
    const dorsalEdge = smoothstep(0.54, 0.94, vDorsal)
      .mul(smoothstep(0.08, 0.24, s))
      .mul(mix(smoothstepDesc(0.95, 0.78, s), float(1.0), clamp(u.uHeadGlow, 0.0, 1.0)));
    const dorsalFoam = dorsalEdge.mul(float(0.45).add(smoothstep(-0.1, 0.55, n2).mul(0.55))).toVar();

    // Compose rich deep refractive glass-water color (saturated ocean jewel, NEVER pastel milk!)
    const coreTint = mix(
      u.uColorAquaGlow.mul(0.85),
      vec3(0.22, 0.98, 1.0),
      clamp(coreTight.mul(0.85), 0.0, 1.0)
    );
    const col0 = waterVol
      .add(u.uColorTealMid.mul(internalCaustic).mul(0.35))
      .add(
        u.uColorAquaGlow.mul(
          safePow(float(1.0).sub(ndv), float(3.6)).mul(0.24).add(internalCaustic.mul(0.12))
        )
      )
      .add(coreTint.mul(spineCore).mul(0.82).mul(u.uSerpentGlow).mul(u.uGlobalGlow));
    const col1 = mix(col0, u.uColorFoam.mul(0.62), dorsalFoam.mul(0.42));
    // Crisp gleaming wet glass specular dot at top arch!
    const baseGlow = float(1.0).sub(smoothstep(0.0, 0.16, s)).mul(0.18);
    const col = col1
      .add(vec3(0.88, 0.98, 1.0).mul(specSharp.mul(1.15).add(specBroad).add(specRim)))
      .add(u.uColorAquaGlow.mul(baseGlow).mul(u.uSerpentGlow));

    // Glassy translucent body (0.68..0.95) so dark night sky & back-loop refract visibly through limbs!
    const alpha = clamp(
      float(0.70)
        .add(fres.mul(0.20))
        .add(spineCore.mul(0.22))
        .add(dorsalFoam.mul(0.14))
        .add(specSharp.mul(0.24))
        .mul(u.uOpacity),
      0.0,
      0.95
    ).toVar();
    If(alpha.lessThan(0.005), () => {
      Discard();
    });

    return vec4(softCapHDR(col, float(1.18), float(1.40)), alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'MaelstromSerpentWater';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2b. Serpent Water Refraction Proxy (LAYER.DISTORTION)                      */
/*     Shares the exact dynamic serpent geometry to refract background pixels */
/* ========================================================================== */
export function createSerpentDistortionMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uStrength: uniform(0.34)
  });

  const vViewNormal = varyingProperty('vec3', 'vSerpDistViewNormal');
  const vViewPos = varyingProperty('vec3', 'vSerpDistViewPos');
  const vWorldPos = varyingProperty('vec3', 'vSerpDistWorldPos');

  const vert = Fn(() => {
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1.0));
    vWorldPos.assign(wp.xyz);
    const mvPos = cameraViewMatrix.mul(wp);
    vViewPos.assign(mvPos.xyz);
    vViewNormal.assign(
      safeNorm(cameraViewMatrix.mul(vec4(modelNormalMatrix.mul(normalGeometry), 0.0)).xyz)
    );
    return cameraProjectionMatrix.mul(mvPos);
  });

  const frag = Fn(() => {
    If(u.uStrength.lessThanEqual(0.002), () => {
      Discard();
    });

    const N = safeNorm(vViewNormal);
    const V = safeNorm(vViewPos.negate());
    const ndv = clamp(dot(N, V), 0.0, 1.0).toVar();

    // Stronger refraction bend near water silhouette edges + flowing liquid ripples
    const rip = snoise(vWorldPos.mul(2.2).sub(vec3(0.0, u.uShotTime.mul(4.0), 0.0))).mul(0.25);
    const dir = safeNorm2(N.xy.add(vec2(rip, rip.mul(-0.7))));
    const mask = smoothstep(0.02, 0.28, ndv).mul(
      float(0.45).add(float(0.55).mul(float(1.0).sub(ndv)))
    );

    return vec4(dir.mul(0.5).add(0.5), u.uStrength, mask);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'MaelstromSerpentDistortion';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2c. Sculpted Ocean-Glass Dragon Head Material                              */
/*     Identical ocean-glass water shading as the body + crisp brow specular  */
/*     catch and deep-teal mouth-groove depth shading (NO painted eyes/face)  */
/* ========================================================================== */
export function createDragonHeadWaterMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(1),
    uSerpentGlow: uniform(1.10),
    uCoreStrength: uniform(1.0),
    uFoamBrightness: uniform(1.0),
    uColorAbyss: uniform(new Color('#041d30')),
    uColorOceanDeep: uniform(new Color('#094464')),
    uColorTealMid: uniform(new Color('#1298b8')),
    uColorAquaGlow: uniform(new Color('#2ef2f8')),
    uColorCoreCyan: uniform(new Color('#aafdff')),
    uColorFoam: uniform(new Color('#e4f8ff'))
  });

  const aUv = attribute('uv', 'vec2');
  const aDorsal = attribute('aDorsal', 'float');
  const aHeadFeature = attribute('aHeadFeature', 'vec2'); // (mouthGroove, browAndRidge)

  const vWorldPos = varyingProperty('vec3', 'vHeadWorldPos');
  const vWorldNormal = varyingProperty('vec3', 'vHeadWorldNormal');
  const vUv = varyingProperty('vec2', 'vHeadUv');
  const vDorsal = varyingProperty('float', 'vHeadDorsal');
  const vHeadFeature = varyingProperty('vec2', 'vHeadFeat');
  const vLocalZ = varyingProperty('float', 'vHeadLocalZ');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vDorsal.assign(aDorsal);
    vHeadFeature.assign(aHeadFeature);
    vLocalZ.assign(positionGeometry.z);

    // Gentle living water-surface ripples (zero displacement at collar z<=0.10 so neck joint is 100% seamless!)
    const uHead = clamp(positionGeometry.z.add(0.08).div(3.26), 0.0, 1.0);
    const sculptProtect = float(1.0).sub(
      clamp(aHeadFeature.x.mul(0.75).add(aHeadFeature.y.mul(0.45)), 0.0, 0.85)
    );
    const ripMask = smoothstep(0.06, 0.22, uHead)
      .mul(smoothstepDesc(1.0, 0.82, uHead))
      .mul(sculptProtect);
    const rip1 = snoise(
      positionGeometry.mul(1.15).sub(vec3(0.0, 0.0, u.uShotTime.mul(3.2)))
    ).mul(0.030);
    const rip2 = snoise(
      positionGeometry.mul(2.40).sub(vec3(0.0, u.uShotTime.mul(1.6), u.uShotTime.mul(4.8)))
    ).mul(0.014);
    const displaced = positionGeometry.add(normalGeometry.mul(rip1.add(rip2)).mul(ripMask));

    const wp = modelWorldMatrix.mul(vec4(displaced, 1.0));
    vWorldPos.assign(wp.xyz);
    vWorldNormal.assign(safeNorm(modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const N0 = safeNorm(vWorldNormal).toVar();
    const V = safeNorm(cameraPosition.sub(vWorldPos)).toVar();

    const uHead = clamp(vLocalZ.add(0.14).div(3.36), 0.0, 1.0).toVar();
    const mouthGroove = vHeadFeature.x;
    const ridgeFeature = vHeadFeature.y;

    // Flowing water-surface micro-ripples along snout direction
    const flowP = vec3(
      vWorldPos.x.mul(1.9),
      vWorldPos.y.mul(1.7),
      vWorldPos.z.mul(1.9)
    )
      .sub(vec3(0.0, u.uShotTime.mul(2.8), 0.0))
      .toVar();
    const n1 = snoise(flowP).toVar();
    const n2 = snoise(flowP.mul(2.2).add(vec3(4.7, -2.3, 6.1))).toVar();
    const rippleAmt = mix(
      float(0.11),
      float(0.045),
      clamp(mouthGroove.add(ridgeFeature.mul(0.6)), 0.0, 1.0)
    );
    const N = safeNorm(N0.add(vec3(n1, n2.mul(0.6), n1.mul(-0.7)).mul(rippleAmt))).toVar();

    const ndv = clamp(dot(N, V), 0.0, 1.0).toVar();
    const ndvSmooth = clamp(dot(N0, V), 0.0, 1.0).toVar();
    const fres = safePow(float(1.0).sub(ndv), float(2.55)).toVar();

    // 1. Luminous translucent ocean-glass volume matching the neck seamlessly (richer aqua glass down the snout!)
    const thickness = smoothstep(0.06, 0.85, ndvSmooth);
    const waterVol0 = mix(u.uColorOceanDeep.mul(0.36), u.uColorAbyss.mul(0.28), thickness.mul(0.78)).add(
      u.uColorTealMid.mul(
        float(1.0).sub(thickness).mul(0.22).add(smoothstep(0.15, 0.85, uHead).mul(0.14))
      )
    );
    // Subtle deep ocean shadow inside the sculpted mouth groove so the sleek dragon jawline pops in profile!
    const waterVol = waterVol0.mul(mix(float(1.0), float(0.26), mouthGroove.mul(0.90)));

    // Subtle animated internal water caustics flowing smoothly down into the snout
    const caUV = vec2(vUv.y.mul(4.5).add(n1.mul(0.30)), vUv.x.mul(9.0).sub(u.uShotTime.mul(2.0)));
    const caV = voronoiEdge(caUV, u.uShotTime.mul(1.7));
    const internalCaustic = exp(caV.y.mul(caV.y).negate().div(0.09 * 0.09))
      .mul(0.15)
      .mul(float(1.0).sub(mouthGroove.mul(0.65)))
      .toVar();

    // 2. Internal glowing aqua core flowing seamlessly from neck collar (uHead=0) into the skull & gently down snout!
    const corePulse = float(0.88).add(
      sin(vUv.x.mul(14.0).sub(u.uShotTime.mul(6.2)).add(n1.mul(1.5))).mul(0.12)
    );
    const coreTaper = float(1.0).sub(smoothstep(0.10, 0.88, uHead).mul(0.82));
    const coreTight = safePow(ndvSmooth, float(9.5)).toVar();
    const coreHalo = safePow(ndvSmooth, float(3.6)).mul(0.28);
    const spineCore = coreTight
      .mul(1.42)
      .add(coreHalo)
      .mul(coreTaper)
      .mul(corePulse)
      .mul(u.uCoreStrength)
      .mul(float(1.0).sub(mouthGroove.mul(0.88)))
      .toVar();

    // 3. Crisp wet-glass moonlight speculars & sculptural brow/jaw-edge light catch!
    const L1 = safeNorm(vec3(-0.42, 0.84, 0.46));
    const H1 = safeNorm(L1.add(V));
    const ndh1 = clamp(dot(N, H1), 0.0, 1.0).toVar();
    const specSharp = safePow(ndh1, float(86.0)).toVar();
    const specBroad = safePow(ndh1, float(18.0)).mul(0.14);

    const L2 = safeNorm(vec3(0.55, 0.62, -0.56));
    const H2 = safeNorm(L2.add(V));
    const specRim = safePow(clamp(dot(N, H2), 0.0, 1.0), float(48.0)).mul(0.28);

    // Subtle frothy water foam hugging the upper crown/brow crest where the swept-back fins anchor
    const crownFoamMask = smoothstep(0.48, 0.92, vDorsal).mul(smoothstepDesc(0.72, 0.12, uHead));
    const crownFoam = crownFoamMask.mul(float(0.42).add(smoothstep(-0.15, 0.55, n2).mul(0.58))).toVar();

    const coreTint = mix(
      u.uColorAquaGlow.mul(0.85),
      vec3(0.22, 0.98, 1.0),
      clamp(coreTight.mul(0.85), 0.0, 1.0)
    );
    const col0 = waterVol
      .add(u.uColorTealMid.mul(internalCaustic).mul(0.42))
      .add(
        u.uColorAquaGlow.mul(
          safePow(float(1.0).sub(ndv), float(3.0))
            .mul(0.34)
            .add(ridgeFeature.mul(float(0.18).add(fres.mul(0.28))))
            .add(internalCaustic.mul(0.14))
        )
      )
      .add(coreTint.mul(spineCore).mul(0.82).mul(u.uSerpentGlow).mul(u.uGlobalGlow));
    const col1 = mix(col0, u.uColorFoam.mul(0.66).mul(u.uFoamBrightness), crownFoam.mul(0.44));
    const col2 = col1.add(
      vec3(0.90, 0.99, 1.0).mul(
        specSharp.mul(float(1.18).add(ridgeFeature.mul(0.45))).add(specBroad).add(specRim)
      )
    );
    // Subtle dark-navy rim contrast along the mouth groove crease
    const col = col2.mul(mix(float(1.0), float(0.46), mouthGroove.mul(float(1.0).sub(fres.mul(0.35)))));

    // Seamless alpha feather across the 0.14 collar sleeve so the neck flows seamlessly into the skull!
    const collarBlend = smoothstep(-0.14, 0.08, vLocalZ);
    const alpha = clamp(
      float(0.74)
        .add(fres.mul(0.20))
        .add(spineCore.mul(0.20))
        .add(crownFoam.mul(0.14))
        .add(ridgeFeature.mul(0.10))
        .add(specSharp.mul(0.22))
        .mul(u.uOpacity)
        .mul(collarBlend),
      0.0,
      0.96
    ).toVar();
    If(alpha.lessThan(0.005), () => {
      Discard();
    });

    return vec4(softCapHDR(col, float(1.18), float(1.40)), alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'MaelstromDragonHeadWater';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2d. Swept-Back Water-Dragon Crown Crest Blades & Jaw Whisker Fins          */
/*     Refractive ocean-glass base flowing into ragged foamy seafoam tips     */
/* ========================================================================== */
export function createDragonHeadFinMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(1),
    uFoamBrightness: uniform(1.0),
    uColorAbyss: uniform(new Color('#041d30')),
    uColorOceanDeep: uniform(new Color('#094464')),
    uColorTealMid: uniform(new Color('#1298b8')),
    uColorAquaGlow: uniform(new Color('#2ef2f8')),
    uColorFoam: uniform(new Color('#e4f8ff'))
  });

  const aUv = attribute('uv', 'vec2');
  const aFinMeta = attribute('aFinMeta', 'vec3'); // (seed, isWhisker, swayAmp)

  const vWorldPos = varyingProperty('vec3', 'vFinWorldPos');
  const vWorldNormal = varyingProperty('vec3', 'vFinWorldNormal');
  const vUv = varyingProperty('vec2', 'vFinUv');
  const vFinMeta = varyingProperty('vec3', 'vFinMeta');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vFinMeta.assign(aFinMeta);

    const v = aUv.y; // 0 = attached skull root -> 1 = swept trailing tip
    const seed = aFinMeta.x;
    const isWhisker = aFinMeta.y;
    const swayAmp = aFinMeta.z;

    // Fluid trailing undulation along the swept-back fins & jaw water tendrils
    const phase = u.uShotTime
      .mul(float(6.8).add(isWhisker.mul(2.2)))
      .sub(v.mul(4.4))
      .add(seed.mul(6.2831))
      .toVar();
    const vvSway = v.mul(v).mul(swayAmp).toVar();
    const wave = sin(phase).mul(vvSway);
    const wave2 = cos(phase.mul(1.45).add(1.1)).mul(vvSway).mul(0.45);

    const p = vec3(
      positionGeometry.x.add(wave.mul(float(0.65).add(isWhisker.mul(0.55)))),
      positionGeometry.y.add(wave2.mul(float(0.85).sub(isWhisker.mul(0.25)))),
      positionGeometry.z
    );

    const wp = modelWorldMatrix.mul(vec4(p, 1.0));
    vWorldPos.assign(wp.xyz);
    vWorldNormal.assign(safeNorm(modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const uCoord = vUv.x; // 0 = leading fin spine -> 1 = trailing ragged edge
    const vCoord = vUv.y; // 0 = skull root -> 1 = swept tip
    const seed = vFinMeta.x;
    const isWhisker = vFinMeta.y;

    const N = safeNorm(select(frontFacing, vWorldNormal, vWorldNormal.negate())).toVar();
    const V = safeNorm(cameraPosition.sub(vWorldPos)).toVar();
    const ndv = clamp(dot(N, V), 0.0, 1.0);
    const fres = safePow(float(1.0).sub(ndv), float(2.2)).toVar();

    // Flowing water-streak & serrated foam-edge breakup along the swept fin blade
    const flow = vCoord.mul(5.2).sub(u.uShotTime.mul(3.8)).add(seed.mul(11.3)).toVar();
    const n1 = fbm3(vec3(uCoord.mul(3.6), flow, seed.mul(7.1))).mul(0.5).add(0.5).toVar();
    const n2 = snoise01(vec3(uCoord.mul(7.0), flow.mul(1.6), seed.mul(-5.3)));

    // Leading edge stays crisp & glassy; trailing edge & tip tear organically into feathery seafoam tongues!
    const leadMask = smoothstep(0.0, 0.08, uCoord);
    const trailLimit = mix(float(0.92), float(0.42), vCoord.mul(0.72)).add(n1.sub(0.5).mul(0.42)).toVar();
    const trailMask = smoothstepDesc(trailLimit.add(0.10), trailLimit.sub(0.14), uCoord);
    const tipLimit = float(0.78).add(n1.mul(0.24)).toVar();
    const tipMask = smoothstepDesc(tipLimit.add(0.10), tipLimit.sub(0.16), vCoord);
    const rootFade = smoothstep(0.0, 0.07, vCoord);

    // Jaw side fins narrow slightly more into sleek trailing water tendrils toward the tip
    const whiskerNarrow = mix(
      float(1.0),
      smoothstepDesc(float(0.95).sub(vCoord.mul(0.45)), float(0.25), uCoord).mul(0.45).add(0.55),
      isWhisker.mul(smoothstep(0.25, 0.85, vCoord))
    );

    const alpha = leadMask
      .mul(trailMask)
      .mul(tipMask)
      .mul(rootFade)
      .mul(whiskerNarrow)
      .mul(u.uOpacity)
      .mul(0.90)
      .toVar();
    If(alpha.lessThan(0.02), () => {
      Discard();
    });

    // Base of fin: deep refractive ocean-glass teal matching skull -> Tips & trailing edges: crisp white ocean foam!
    const foamMask = smoothstep(
      0.26,
      0.74,
      vCoord.mul(0.82).add(uCoord.mul(0.34)).add(n2.mul(0.22)).sub(0.14)
    );
    const waterCol = mix(
      u.uColorOceanDeep.mul(0.46),
      u.uColorTealMid.mul(0.68),
      smoothstep(0.0, 0.65, vCoord).add(fres.mul(0.35))
    ).add(
      u.uColorAquaGlow
        .mul(
          fres
            .mul(0.38)
            .add(float(1.0).sub(uCoord).mul(0.20).mul(float(1.0).sub(vCoord.mul(0.5))))
        )
        .mul(u.uGlobalGlow)
    );

    const L = safeNorm(vec3(-0.38, 0.86, 0.44));
    const H = safeNorm(L.add(V));
    const spec = safePow(clamp(dot(N, H), 0.0, 1.0), float(54.0));
    const ndl = clamp(dot(N, L).mul(0.5).add(0.5), 0.0, 1.0);

    const foamCol = mix(
      u.uColorTealMid.mul(0.65),
      u.uColorFoam.mul(0.78),
      float(0.42).add(ndl.mul(0.58))
    ).mul(u.uFoamBrightness);
    const col = mix(waterCol, foamCol, foamMask).add(vec3(0.90, 0.99, 1.0).mul(spec).mul(0.55));

    return vec4(softCapHDR(col, float(1.02), float(1.55)), clamp(alpha, 0.0, 0.92));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'MaelstromDragonHeadFin';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 3. Serpent White-Foam Dorsal Crest / Breaking Wave Mane                    */
/* ========================================================================== */
export function createSerpentCrestMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(1),
    uFoamBrightness: uniform(1.0),
    uColorTealMid: uniform(new Color('#1298b8')),
    uColorAquaGlow: uniform(new Color('#2ef2f8')),
    uColorFoam: uniform(new Color('#e4f8ff'))
  });

  const aUv = attribute('uv', 'vec2');
  const vUv = varyingProperty('vec2', 'vCrestUv');

  const vert = Fn(() => {
    vUv.assign(aUv);
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1.0));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const s = vUv.x;
    const v = vUv.y; // 0 = serpent spine root, 1 = outer ragged foam tips

    // Swept jagged wave-mane tongues streaming smoothly backward along the spine
    const sweepCoord = s.mul(16.0).sub(v.mul(2.4)).sub(u.uShotTime.mul(4.2)).toVar();
    const n1 = fbm3(vec3(sweepCoord, v.mul(3.8), u.uShotTime.mul(0.85))).mul(0.5).add(0.5).toVar();
    const n2 = snoise01(vec3(sweepCoord.mul(2.1), v.mul(5.2), u.uShotTime.mul(-1.4)));
    const spikes = float(0.5).add(sin(s.mul(38.0).sub(v.mul(5.5)).sub(u.uShotTime.mul(6.5))).mul(0.5));

    // Ragged outer edge threshold so tips break into feathery ocean spray tongues!
    const tipLimit = float(0.38)
      .add(n1.mul(0.42))
      .add(safePow(spikes, float(1.8)).mul(n2).mul(0.24))
      .toVar();
    const edgeAlpha = smoothstepDesc(tipLimit.add(0.08), tipLimit.sub(0.16), v);
    const rootFade = smoothstep(0.0, 0.14, v);
    const endFade = smoothstep(0.04, 0.16, s).mul(smoothstepDesc(0.98, 0.82, s));

    // Subtle lacy foam cutouts near upper half
    const vor = voronoiEdge(vec2(sweepCoord.mul(0.72), v.mul(3.2)), u.uShotTime.mul(1.4));
    const lacy = mix(
      float(1.0),
      smoothstep(0.06, 0.34, vor.y).mul(0.55).add(0.45),
      smoothstep(0.35, 0.88, v)
    );

    const alpha = edgeAlpha.mul(rootFade).mul(endFade).mul(lacy).mul(u.uOpacity).mul(0.90).toVar();
    If(alpha.lessThan(0.012), () => {
      Discard();
    });

    // Color transition: translucent aqua-teal at spine attachment -> frothy sunlit ocean foam white (linear-calibrated)
    const heightLit = float(0.72).add(smoothstep(0.0, 0.85, v).mul(0.28));
    const col0 = mix(
      u.uColorTealMid.mul(0.45),
      u.uColorFoam.mul(0.72),
      smoothstep(0.08, 0.52, v.add(n1.mul(0.22)))
    );
    const col = col0
      .add(u.uColorAquaGlow.mul(float(1.0).sub(smoothstep(0.0, 0.45, v))).mul(0.18))
      .mul(heightLit)
      .mul(u.uFoamBrightness);

    return vec4(softCapHDR(col, float(0.94), float(1.60)), clamp(alpha, 0.0, 0.90));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'MaelstromSerpentCrest';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 4. Layered Ragged Lacy-Foam Splash Crowns                                  */
/*    Used for: 3 nested central breaking splash crowns + 3 dummy hit crowns  */
/* ========================================================================== */
export function createSplashCrownMaterial(seed = 0.2) {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uBaseRadius: uniform(1.4),
    uFlareRadius: uniform(2.8),
    uHeight: uniform(2.8),
    uCurl: uniform(0.45),
    uProgress: uniform(0),
    uFingerCount: uniform(14.0),
    uSeed: uniform(seed),
    uLacyAmount: uniform(0.85),
    uFoamBrightness: uniform(1.0),
    uColorOceanDeep: uniform(new Color('#094464')),
    uColorTealMid: uniform(new Color('#1298b8')),
    uColorAquaGlow: uniform(new Color('#2ef2f8')),
    uColorFoam: uniform(new Color('#e4f8ff'))
  });

  const aUv = attribute('uv', 'vec2');

  const vWorldPos = varyingProperty('vec3', 'vCrownWorldPos');
  const vWorldNormal = varyingProperty('vec3', 'vCrownWorldNormal');
  const vUv = varyingProperty('vec2', 'vCrownUv');
  const vAng = varyingProperty('float', 'vCrownAng');

  const evalCrownRim = Fn(([ang]) => {
    // Broad sweeping curved ocean-wave plumes (organic crests, never jagged sawtooth spikes!)
    const a1 = ang.mul(u.uFingerCount).add(u.uSeed.mul(6.2831));
    const a2 = ang
      .mul(u.uFingerCount.mul(1.45).add(1.0))
      .sub(u.uSeed.mul(4.7))
      .add(1.3);
    const f1 = safePow(
      float(0.5).add(cos(a1.add(sin(ang.mul(3.0).add(u.uSeed)).mul(0.42))).mul(0.5)),
      float(1.55)
    );
    const f2 = safePow(
      float(0.5).add(cos(a2.add(cos(ang.mul(4.0).sub(u.uSeed)).mul(0.30))).mul(0.5)),
      float(1.85)
    ).mul(0.42);
    const macro = float(0.80)
      .add(cos(ang.mul(2.0).add(u.uSeed.mul(3.1))).mul(0.20))
      .add(sin(ang.mul(3.0).sub(u.uSeed.mul(1.9))).mul(0.14));
    return clamp(float(0.46).add(f1.mul(0.56)).add(f2.mul(0.28)).mul(macro), 0.42, 1.28);
  });

  const evalCrownPoint = Fn(([uCoord, vCoord]) => {
    const ang = uCoord.mul(6.2831853).toVar();
    const rimH = evalCrownRim(ang).toVar();

    const baseMod = float(1.0)
      .add(sin(ang.mul(4.0).add(u.uSeed.mul(4.0))).mul(0.10))
      .add(cos(ang.mul(7.0).sub(u.uSeed.mul(2.0))).mul(0.06));
    const rBase = u.uBaseRadius.mul(baseMod);

    // Dramatic sweeping concave splash curtain flaring outward as the wave breaks!
    const lowerFillet = safePow(
      max(float(0.0), float(1.0).sub(smoothstep(0.0, 0.24, vCoord))),
      float(2.0)
    )
      .mul(0.26)
      .mul(u.uBaseRadius);
    const flare = safePow(vCoord, float(1.52))
      .mul(u.uFlareRadius)
      .mul(float(0.48).add(u.uProgress.mul(0.72)));
    const fingerReach = safePow(max(float(0.0), vCoord.sub(0.35)).div(0.65), float(1.75))
      .mul(0.48)
      .mul(rimH)
      .mul(u.uFlareRadius)
      .mul(float(0.40).add(u.uProgress.mul(0.60)));
    const r = rBase.add(lowerFillet).add(flare).add(fingerReach).toVar();

    // Tall surging arch with graceful downward tip curl as gravity pulls the breaking sheet over!
    const yRise = sin(vCoord.mul(1.5707963).mul(float(1.0).add(u.uCurl.mul(u.uProgress).mul(0.32))))
      .mul(u.uHeight)
      .mul(rimH);
    const yDrop = safePow(max(float(0.0), vCoord.sub(0.62)).div(0.38), float(2.0))
      .mul(u.uCurl)
      .mul(u.uHeight)
      .mul(0.42)
      .mul(rimH)
      .mul(u.uProgress);
    const y = max(float(0.01), yRise.sub(yDrop));

    return vec3(cos(ang).mul(r), y, sin(ang).mul(r));
  });

  const vert = Fn(() => {
    vUv.assign(aUv);
    const uCoord = aUv.x;
    const vCoord = aUv.y;
    vAng.assign(uCoord.mul(6.2831853));

    const p = evalCrownPoint(uCoord, vCoord);

    // Analytic surface normal for sculptural ocean lighting
    const du = float(0.004);
    const dv = float(0.02);
    const pU = evalCrownPoint(uCoord.add(du), vCoord).sub(evalCrownPoint(uCoord.sub(du), vCoord));
    const pV = evalCrownPoint(uCoord, min(float(1.0), vCoord.add(dv))).sub(
      evalCrownPoint(uCoord, max(float(0.0), vCoord.sub(dv)))
    );
    const N = safeNorm(cross(pV, pU));

    const wp = modelWorldMatrix.mul(vec4(p, 1.0));
    vWorldPos.assign(wp.xyz);
    vWorldNormal.assign(safeNorm(modelWorldMatrix.mul(vec4(N, 0.0)).xyz));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const v = vUv.y;
    const N = safeNorm(select(frontFacing, vWorldNormal, vWorldNormal.negate())).toVar();
    const V = safeNorm(cameraPosition.sub(vWorldPos)).toVar();
    const ndv = clamp(dot(N, V), 0.0, 1.0);

    // Smooth organic radial splash coordinates curving gracefully up & outward
    const flowCoord = vec2(vAng.mul(2.4).add(u.uSeed.mul(3.1)), v.mul(2.6).sub(u.uShotTime.mul(2.1)));
    const cosAng = cos(vAng);
    const sinAng = sin(vAng);
    const fNoise = fbm3(
      vec3(cosAng.mul(2.8), sinAng.mul(2.8), v.mul(2.8).sub(u.uShotTime.mul(2.0)).add(u.uSeed.mul(5.0)))
    )
      .mul(0.5)
      .add(0.5)
      .toVar();

    // Sweeping lacy ocean-foam netting: curved branching white foam arcs with clean transparent ocean air holes!
    const vor1 = voronoiEdge(
      vec2(cosAng.mul(3.1), sinAng.mul(3.1)).add(
        vec2(v.mul(2.2).sub(u.uShotTime.mul(1.6)), u.uSeed.mul(2.3))
      ),
      u.uShotTime.mul(1.05)
    );
    const vor2 = voronoiEdge(flowCoord.mul(1.15), u.uShotTime.mul(-1.25));
    const webStrand = clamp(
      smoothstepDesc(0.18, 0.04, vor1.y).mul(0.88).add(smoothstepDesc(0.14, 0.03, vor2.y).mul(0.48)),
      0.0,
      1.0
    ).toVar();

    // Rich turquoise translucent ocean base (v < 0.32) tearing smoothly into lacy curved white foam arcs!
    const baseSolid = float(1.0).sub(smoothstep(0.18, 0.44, v));
    const tearProgress = clamp(u.uLacyAmount.mul(float(0.58).add(u.uProgress.mul(0.48))), 0.35, 1.0);
    const sheetCutout = mix(
      float(1.0),
      clamp(baseSolid.mul(1.12).add(webStrand.mul(1.02)), 0.0, 1.0),
      smoothstep(0.12, 0.38, v).mul(tearProgress)
    );

    // Soft organic feathered upper wave crest (zero sawtooth polygon spikes!)
    const rimCut = float(0.56)
      .add(fNoise.mul(0.34))
      .add(webStrand.mul(0.14))
      .sub(u.uProgress.mul(0.20))
      .toVar();
    const topMask = smoothstepDesc(rimCut.add(0.14), rimCut.sub(0.14), v);
    const bottomMask = smoothstep(0.0, 0.08, v);

    const alpha = smoothstep(0.18, 0.68, sheetCutout.mul(topMask))
      .mul(bottomMask)
      .mul(u.uOpacity)
      .toVar();
    If(alpha.lessThan(0.03), () => {
      Discard();
    });

    // Linear-calibrated rich turquoise base -> sculptural sunlit seafoam white (linear 0.50..0.76 -> sRGB 0.72..0.88!)
    const foamFactor = smoothstep(
      0.18,
      0.52,
      v.add(webStrand.mul(0.36)).add(fNoise.mul(0.14)).sub(0.10)
    ).toVar();
    const waterBase = mix(
      u.uColorOceanDeep.mul(0.45),
      u.uColorTealMid.mul(0.58),
      smoothstep(0.0, 0.42, v)
    ).add(u.uColorAquaGlow.mul(float(1.0).sub(smoothstep(0.0, 0.38, v))).mul(0.34).mul(u.uGlobalGlow));

    const L = safeNorm(vec3(-0.32, 0.86, 0.42));
    const ndl = clamp(dot(N, L).mul(0.5).add(0.5), 0.0, 1.0);
    const fres = safePow(float(1.0).sub(ndv), float(2.6));

    const foamShaded = mix(
      u.uColorOceanDeep.mul(0.62),
      u.uColorFoam.mul(0.70),
      float(0.42).add(ndl.mul(0.58))
    )
      .mul(u.uFoamBrightness)
      .add(u.uColorFoam.mul(fres).mul(0.08));

    const col = mix(waterBase, foamShaded, foamFactor);
    const finalAlpha = clamp(alpha.mul(mix(float(0.74), float(0.90), foamFactor)), 0.0, 0.92);

    return vec4(softCapHDR(col, float(0.96), float(1.70)), finalAlpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'MaelstromSplashCrown';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 5. Dynamic 3D Spiral Water Ribbons & Overhead Spray Arc Halo               */
/* ========================================================================== */
export function createWaterRibbonMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uFoamBrightness: uniform(1.0),
    uColorTealMid: uniform(new Color('#1298b8')),
    uColorAquaGlow: uniform(new Color('#2ef2f8')),
    uColorFoam: uniform(new Color('#e4f8ff'))
  });

  const aUv = attribute('uv', 'vec2');
  const aRibbonId = attribute('aRibbonId', 'float');

  const vUv = varyingProperty('vec2', 'vWaterRibbonUv');
  const vRibbonId = varyingProperty('float', 'vWaterRibbonId');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vRibbonId.assign(aRibbonId);
    const wp = modelWorldMatrix.mul(vec4(positionGeometry, 1.0));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const s = vUv.x;
    const across = abs(vUv.y.mul(2.0).sub(1.0)).toVar();
    const core = smoothstepDesc(1.0, 0.10, across);

    // Beaded streaming ocean droplets & frothy water filaments along the ribbon
    const n1 = snoise01(
      vec3(s.mul(11.0).sub(u.uShotTime.mul(5.0)), across.mul(2.4), vRibbonId.mul(5.7))
    ).toVar();
    const beads = smoothstep(0.28, 0.78, n1).mul(0.72).add(0.28);
    const ends = smoothstep(0.0, 0.14, s).mul(smoothstepDesc(1.0, 0.84, s));

    // Overhead spray halo ribbons (id >= 4) break into delicate sparkling lacy droplets!
    const isHalo = step(3.5, vRibbonId).toVar();
    const haloBreak = mix(
      float(1.0),
      smoothstep(
        0.36,
        0.76,
        snoise01(vec3(s.mul(24.0).sub(u.uShotTime.mul(3.5)), across.mul(3.0), vRibbonId.mul(9.1)))
      ),
      isHalo
    );

    const alpha = core
      .mul(beads)
      .mul(ends)
      .mul(haloBreak)
      .mul(u.uOpacity)
      .mul(mix(float(0.82), float(0.90), isHalo))
      .toVar();
    If(alpha.lessThan(0.015), () => {
      Discard();
    });

    const col0 = mix(u.uColorTealMid, u.uColorAquaGlow, smoothstepDesc(0.6, 0.0, across).mul(0.65));
    const col1 = mix(col0, u.uColorFoam.mul(u.uFoamBrightness), smoothstep(0.38, 0.85, n1).mul(0.85));
    const col = col1.add(
      u.uColorAquaGlow.mul(safePow(float(1.0).sub(across), float(2.2))).mul(0.35).mul(u.uGlobalGlow)
    );

    return vec4(softCapHDR(col, float(1.22), float(1.35)), clamp(alpha, 0.0, 0.92));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'MaelstromWaterRibbon';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 6. Analytic GPU Ballistic Water Droplets & Foam Spray Streaks (720 quads)  */
/*    Normal-blended shaded droplets so spray stays crisp and never blows out */
/* ========================================================================== */
export function createSprayParticleMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uSprayGlow: uniform(1.02),
    uFoamBrightness: uniform(1.0),
    uColorTealMid: uniform(new Color('#1298b8')),
    uColorAquaGlow: uniform(new Color('#2ef2f8')),
    uColorFoam: uniform(new Color('#e4f8ff'))
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // (t0, life, size, seed)
  const aExtra = attribute('aExtra', 'vec4'); // (gravity, drag, stretch, colorMix: 0=foam white, 1=aqua)

  const vUv = varyingProperty('vec2', 'vSprayUv');
  const vAlpha = varyingProperty('float', 'vSprayAlpha');
  const vColorMix = varyingProperty('float', 'vSprayColorMix');

  const vert = Fn(() => {
    const t0 = aParams.x;
    const life = max(aParams.y, float(0.05));
    const size = aParams.z;

    const age = u.uShotTime.sub(t0).toVar();
    const uLife = age.div(life).toVar();

    vUv.assign(aUv);
    vColorMix.assign(aExtra.w);
    vAlpha.assign(float(0.0));

    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(uLife.greaterThan(0.0).and(uLife.lessThan(1.0)), () => {
      const grav = aExtra.x;
      const drag = max(aExtra.y, float(0.05));
      const stretch = aExtra.z;

      const expD = exp(drag.negate().mul(age)).toVar();
      const disp = float(1.0).sub(expD).div(drag);
      const pos = aStart
        .add(aVel.mul(disp))
        .add(vec3(0.0, grav.mul(-0.5).mul(age).mul(age), 0.0))
        .toVar();

      If(pos.y.greaterThanEqual(0.04), () => {
        const vel = aVel.mul(expD).add(vec3(0.0, grav.negate().mul(age), 0.0));

        const wpCenter = modelWorldMatrix.mul(vec4(pos, 1.0));
        const toCam = safeNorm(cameraPosition.sub(wpCenter.xyz)).toVar();
        const worldVel = modelWorldMatrix.mul(vec4(vel, 0.0)).xyz;
        const projVel = worldVel.sub(toCam.mul(dot(worldVel, toCam))).toVar();
        const projSpd = length(projVel).toVar();

        const camRight = cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz;
        const axisLong = select(
          projSpd.greaterThan(0.06),
          projVel.div(max(projSpd, float(1e-5))),
          safeNorm(camRight.sub(toCam.mul(dot(camRight, toCam))))
        ).toVar();
        const axisShort = safeNorm(cross(toCam, axisLong));

        const lifeSize = mix(float(1.0), float(0.52), safePow(uLife, float(1.2)));
        const len = size
          .mul(lifeSize)
          .mul(float(1.0).add(clamp(projSpd.mul(stretch).mul(0.45), 0.0, 1.15)));
        const thick = size.mul(lifeSize).mul(0.92);

        const offset = axisLong
          .mul(positionGeometry.x.mul(len))
          .add(axisShort.mul(positionGeometry.y.mul(thick)));
        vAlpha.assign(
          smoothstep(0.0, 0.08, uLife).mul(float(1.0).sub(smoothstep(0.55, 1.0, uLife)))
        );

        outClip.assign(
          cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(wpCenter.xyz.add(offset), 1.0))
        );
      });
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.004), () => {
      Discard();
    });

    const c = vUv.sub(0.5).mul(2.0).toVar();
    const d2 = dot(c, c).toVar();
    If(d2.greaterThan(1.0), () => {
      Discard();
    });

    const d = sqrt(max(d2, float(0.0)));
    // Crisp glossy water droplet body with bright sunlit specular highlight dot
    const body = smoothstepDesc(1.0, 0.22, d).toVar();
    const cx = c.x.add(0.22);
    const cy = c.y.sub(0.22);
    const spec = exp(cx.mul(cx).add(cy.mul(cy)).negate().mul(9.0));

    const glowMul = max(u.uSprayGlow, float(0.0)).div(1.02).toVar();
    const baseCol = mix(
      u.uColorFoam.mul(0.72),
      mix(u.uColorTealMid.mul(0.72), u.uColorAquaGlow.mul(0.78), float(0.65)),
      vColorMix
    );
    const col = baseCol
      .mul(float(0.80).add(body.mul(0.20)))
      .mul(u.uFoamBrightness)
      .mul(glowMul)
      .add(vec3(0.85, 0.96, 1.0).mul(spec).mul(0.28).mul(u.uSprayGlow));

    const alpha = clamp(
      body.mul(vAlpha).mul(0.88).mul(mix(float(1.0), glowMul, float(0.25))),
      0.0,
      1.0
    ).toVar();
    If(alpha.lessThan(0.01), () => {
      Discard();
    });

    const capKnee = max(float(1.0), glowMul).mul(0.96);
    return vec4(softCapHDR(col, capKnee, float(1.55)), alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'MaelstromSprayParticle';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 7. Analytic GPU Drifting Low Ocean Spray Mist (84 soft alpha puffs)        */
/* ========================================================================== */
export function createMistParticleMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0.42),
    uColorMist: uniform(new Color('#7ab8cc')),
    uColorAquaGlow: uniform(new Color('#2ef2f8'))
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // (t0, life, baseSize, seed)
  const aExtra = attribute('aExtra', 'vec4'); // (rotSpeed, growMul, density, unused)

  const vUv = varyingProperty('vec2', 'vMistUv');
  const vAlpha = varyingProperty('float', 'vMistAlpha');
  const vSeed = varyingProperty('float', 'vMistSeed');
  const vAgeFrac = varyingProperty('float', 'vMistAgeFrac');

  const vert = Fn(() => {
    const t0 = aParams.x;
    const life = max(aParams.y, float(0.1));
    const age = u.uShotTime.sub(t0).toVar();
    const uLife = age.div(life).toVar();

    vUv.assign(aUv);
    vSeed.assign(aParams.w);
    vAgeFrac.assign(clamp(uLife, 0.0, 1.0));
    vAlpha.assign(float(0.0));

    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(uLife.greaterThan(0.0).and(uLife.lessThan(1.0)), () => {
      const drag = float(0.95);
      const disp = float(1.0).sub(exp(drag.negate().mul(age))).div(drag);
      const pos0 = aStart.add(aVel.mul(disp));
      const pos = vec3(pos0.x, max(float(0.24), pos0.y), pos0.z);

      const wpCenter = modelWorldMatrix.mul(vec4(pos, 1.0));
      const toCam = safeNorm(cameraPosition.sub(wpCenter.xyz)).toVar();
      const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
      const rightAxis = safeNorm(cross(camUp, toCam)).toVar();
      const upAxis = safeNorm(cross(toCam, rightAxis));

      const rot = aExtra.x.mul(age).add(aParams.w.mul(6.28318));
      const cs = cos(rot);
      const sn = sin(rot);
      const rPos = vec2(
        positionGeometry.x.mul(cs).sub(positionGeometry.y.mul(sn)),
        positionGeometry.x.mul(sn).add(positionGeometry.y.mul(cs))
      );

      const sz = aParams.z.mul(mix(float(0.62), aExtra.y, safePow(uLife, float(0.55))));
      const worldPos = wpCenter.xyz.add(rightAxis.mul(rPos.x).add(upAxis.mul(rPos.y)).mul(sz));

      const fadeIn = smoothstep(0.0, 0.22, uLife);
      const fadeOut = float(1.0).sub(smoothstep(0.46, 1.0, uLife));
      vAlpha.assign(fadeIn.mul(fadeOut).mul(aExtra.z));

      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.mul(u.uOpacity).lessThanEqual(0.004), () => {
      Discard();
    });

    const c = vUv.sub(0.5).mul(2.0).toVar();
    const d = length(c).toVar();
    If(d.greaterThan(1.0), () => {
      Discard();
    });

    const n = fbm3(vec3(c.mul(2.0), vSeed.mul(17.0).add(vAgeFrac.mul(0.7))))
      .mul(0.5)
      .add(0.5)
      .toVar();
    const puff = smoothstepDesc(1.0, 0.18, d.add(float(0.5).sub(n).mul(0.34)));
    const alpha = puff.mul(vAlpha).mul(u.uOpacity).mul(0.42).toVar();
    If(alpha.lessThan(0.005), () => {
      Discard();
    });

    const col = mix(u.uColorMist.mul(0.16), u.uColorMist.mul(0.34), n).add(
      u.uColorAquaGlow.mul(float(1.0).sub(vAgeFrac)).mul(0.04).mul(smoothstep(0.35, 0.85, n))
    );
    return vec4(col, clamp(alpha, 0.0, 0.18));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'MaelstromMistParticle';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 8. Analytic GPU Floating Glowing Aqua Droplets / Orbs           */
/* ========================================================================== */
export function createGlowOrbMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOrbGlow: uniform(1.18),
    uColorAquaGlow: uniform(new Color('#2ef2f8')),
    uColorCoreCyan: uniform(new Color('#aafdff'))
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // (t0, life, size, seed)
  const aExtra = attribute('aExtra', 'vec4'); // (swirlAmp, swirlFreq, twinkleFreq, brightness)

  const vUv = varyingProperty('vec2', 'vOrbUv');
  const vAlpha = varyingProperty('float', 'vOrbAlpha');
  const vBright = varyingProperty('float', 'vOrbBright');

  const vert = Fn(() => {
    const t0 = aParams.x;
    const life = max(aParams.y, float(0.1));
    const age = u.uShotTime.sub(t0).toVar();
    const uLife = age.div(life).toVar();

    vUv.assign(aUv);
    vBright.assign(aExtra.w);
    vAlpha.assign(float(0.0));

    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(uLife.greaterThan(0.0).and(uLife.lessThan(1.0)), () => {
      const swA = aExtra.x;
      const swF = aExtra.y;
      const phase = aParams.w.mul(6.28318).toVar();
      const swPhase = age.mul(swF).add(phase).toVar();
      const pos = aStart.add(aVel.mul(age)).add(
        vec3(
          sin(swPhase).mul(swA),
          sin(age.mul(swF).mul(0.7).add(phase.mul(1.3))).mul(swA).mul(0.25),
          cos(swPhase).mul(swA)
        )
      );

      const wpCenter = modelWorldMatrix.mul(vec4(pos, 1.0));
      const toCam = safeNorm(cameraPosition.sub(wpCenter.xyz)).toVar();
      const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;
      const rightAxis = safeNorm(cross(camUp, toCam)).toVar();
      const upAxis = safeNorm(cross(toCam, rightAxis));

      const twinkle = float(0.72)
        .add(sin(u.uShotTime.mul(aExtra.z).add(phase.mul(2.1))).mul(0.28))
        .toVar();
      const sz = aParams.z
        .mul(mix(float(0.65), float(1.15), sin(uLife.mul(3.14159))))
        .mul(float(0.85).add(twinkle.mul(0.15)));
      const worldPos = wpCenter.xyz.add(
        rightAxis.mul(positionGeometry.x).add(upAxis.mul(positionGeometry.y)).mul(sz)
      );

      vAlpha.assign(
        smoothstep(0.0, 0.14, uLife).mul(float(1.0).sub(smoothstep(0.68, 1.0, uLife))).mul(twinkle)
      );
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vAlpha.lessThanEqual(0.004), () => {
      Discard();
    });

    const c = vUv.sub(0.5).mul(2.0);
    const d2 = dot(c, c).toVar();
    If(d2.greaterThan(1.0), () => {
      Discard();
    });

    const core = exp(d2.mul(-14.0)).toVar();
    const halo = exp(d2.mul(-3.4)).mul(0.58);
    const col = mix(u.uColorAquaGlow, u.uColorCoreCyan, clamp(core.mul(1.1), 0.0, 1.0))
      .mul(core.mul(1.55).add(halo))
      .mul(vAlpha)
      .mul(vBright)
      .mul(u.uOrbGlow)
      .mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(1.45), float(1.15)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'MaelstromGlowOrb';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}
