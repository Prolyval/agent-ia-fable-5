import {
  AdditiveBlending,
  Color,
  DoubleSide,
  FrontSide,
  NormalBlending,
  Vector2,
  Vector3
} from 'three';
import {
  Fn,
  If,
  Discard,
  attribute,
  buffer,
  instanceIndex,
  uniform,
  texture,
  varying,
  varyingProperty,
  uv,
  positionGeometry,
  positionLocal,
  positionWorld,
  normalGeometry,
  normalLocal,
  modelWorldMatrix,
  cameraViewMatrix,
  cameraProjectionMatrix,
  cameraWorldMatrix,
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
  length,
  max,
  min,
  mix,
  select,
  sin,
  smoothstep,
  step
} from 'three/tsl';
import {
  fbm3,
  rot2,
  snoise,
  voronoi2
} from '../../../shaders/tsl/noise.js';
import {
  createVfxNodeMaterial,
  safeNorm,
  safePow,
  softDepthFade
} from '../../../shaders/tsl/common.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';

const TWO_PI = 6.2831853;

/**
 * Distance + closest parameter t in [0..1] to a 2D quadratic Bezier curve
 * approximated by 10 linear segments (exact 1:1 port of GLSL quadBezierDist).
 */
const quadBezierDist = Fn(([p, a, b, c]) => {
  const minD = float(1e6).toVar();
  const bestT = float(0.0).toVar();

  const bezPt = (t) => {
    const it = 1.0 - t;
    return a.mul(it * it).add(b.mul(2.0 * it * t)).add(c.mul(t * t));
  };

  for (let i = 1; i <= 10; i++) {
    const prev = i === 1 ? a : bezPt((i - 1) / 10.0);
    const cur = bezPt(i / 10.0);
    const pa = p.sub(prev);
    const ba = cur.sub(prev);
    const h = clamp(dot(pa, ba).div(max(dot(ba, ba), float(1e-5))), 0.0, 1.0);
    const d = length(pa.sub(ba.mul(h)));
    If(d.lessThan(minD), () => {
      minD.assign(d);
      bestT.assign(float(i - 1).add(h).div(10.0));
    });
  }

  return vec2(minD, bestT);
});

/**
 * Organic ink puddle blob + satellite droplets around a floor impact point
 * (exact 1:1 port of GLSL puddleBlob).
 */
const puddleBlob = Fn(([p, c, radius, seed]) => {
  const d = p.sub(c);
  const r = length(d);
  const dir = select(r.greaterThan(1e-4), d.div(max(r, float(1e-4))), vec2(1.0, 0.0));
  const lobe = fbm3(vec3(dir.mul(2.8), seed))
    .mul(0.34)
    .add(snoise(vec3(p.mul(1.9), seed.mul(2.0))).mul(0.16));
  const edge = radius.mul(float(0.85).add(lobe));
  const mainPool = smoothstep(edge.add(0.12), edge.sub(0.14), r);

  // Splatter satellite droplets around the puddle rim
  const cell = voronoi2(p.mul(3.4).add(seed.mul(11.0)));
  const dropR = smoothstep(radius.mul(1.65), radius.mul(0.72), r);
  const dots = smoothstep(0.24, 0.08, cell.x).mul(step(0.55, cell.y)).mul(dropR);
  return clamp(max(mainPool, dots), 0.0, 1.0);
});

/* ========================================================================== */
/* 1. Floor Calligraphy Brush Strokes                               */
/*    Animated sumi-e ink strokes painting across the rune circle with frayed */
/*    dry-brush bristle edges and sparkling gold-leaf flecks inside wet ink.  */
/* ========================================================================== */
export function createBrushStrokeMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uPaintMain: uniform(0),
    uPaintHook: uniform(0),
    uPaintRing: uniform(0),
    uFade: uniform(0),
    uGoldShimmer: uniform(1),
    uColorInk: uniform(new Color('#050609')),
    uColorGold: uniform(new Color('#ffbe4a')),
    uColorIvory: uniform(new Color('#fff0d4'))
  });

  const vLocalXZ = varying(positionLocal.xz, 'vBrushLocalXZ');

  const brushFrag = Fn(() => {
    If(u.uFade.lessThanEqual(0.004), () => {
      Discard();
    });

    const p = vLocalXZ;

    // Stroke 1: Hero diagonal calligraphy sweep across the inner rune circle
    const b1 = quadBezierDist(p, vec2(-2.75, 2.05), vec2(-0.55, 0.35), vec2(1.05, -0.42));
    const reveal1 = smoothstep(u.uPaintMain.add(0.06), u.uPaintMain.sub(0.04), b1.y);
    const w1 = mix(0.11, 0.36, sin(clamp(b1.y, 0.0, 1.0).mul(3.14159))).mul(
      float(1.0).sub(smoothstep(0.72, 1.0, b1.y).mul(0.35))
    );
    const bristle1 = snoise(vec3(b1.y.mul(5.2), b1.x.mul(26.0), 1.7)).mul(0.5).add(0.5);
    const fray1 = mix(0.05, 0.16, smoothstep(0.55, 1.0, b1.y));
    const edge1 = b1.x.add(bristle1.sub(0.5).mul(fray1));
    const mask1 = smoothstep(w1.add(0.04), w1.sub(0.08), edge1)
      .mul(reveal1)
      .mul(step(0.01, u.uPaintMain));
    // Dry-brush trailing bristle streaks right behind tip
    const dryHairs1 = smoothstep(0.58, 0.90, bristle1)
      .mul(smoothstep(w1.mul(1.45), w1.mul(0.55), b1.x))
      .mul(reveal1)
      .mul(0.55);
    const stroke1 = clamp(mask1.add(dryHairs1), 0.0, 1.0);

    // Stroke 2: Sweeping calligraphic return hook & sharp tapered tail
    const b2 = quadBezierDist(p, vec2(0.95, -0.44), vec2(0.75, 0.25), vec2(-0.48, 1.25));
    const reveal2 = smoothstep(u.uPaintHook.add(0.06), u.uPaintHook.sub(0.04), b2.y);
    const w2 = mix(0.24, 0.03, safePow(b2.y, float(0.72)));
    const bristle2 = snoise(vec3(b2.y.mul(6.5), b2.x.mul(32.0), 4.3)).mul(0.5).add(0.5);
    const mask2 = smoothstep(w2.add(0.03), w2.sub(0.05), b2.x.add(bristle2.sub(0.5).mul(0.08)))
      .mul(reveal2)
      .mul(step(0.01, u.uPaintHook));

    // Stroke 3: Secondary ink-ring brush marks along inner rune circle (r ~ 2.25m)
    const r = length(p.sub(vec2(0.0, -0.10)));
    const ang = atan(p.y.add(0.10), p.x);
    const ringNoise = fbm3(vec3(cos(ang).mul(3.5), sin(ang).mul(3.5), 2.1));
    const ringW = float(0.22).add(ringNoise.mul(0.10));
    const ringBand = smoothstep(ringW, ringW.mul(0.35), abs(r.sub(2.22).add(ringNoise.mul(0.14))));
    const ringBristle = snoise(vec3(cos(ang).mul(9.0), sin(ang).mul(9.0), r.mul(14.0)))
      .mul(0.5)
      .add(0.5);
    const ringReveal = smoothstep(0.0, 0.45, u.uPaintRing).mul(
      smoothstep(0.28, 0.72, ringBristle.add(u.uPaintRing.mul(0.42)))
    );
    const backWeight = mix(0.32, 0.95, smoothstep(0.65, -0.35, sin(ang)));
    const stroke3 = ringBand.mul(ringReveal).mul(backWeight).mul(0.85);

    const inkMask = clamp(max(max(stroke1, mask2), stroke3), 0.0, 1.0);
    If(inkMask.mul(u.uFade).lessThan(0.01), () => {
      Discard();
    });

    // Glossy jet-black wet ink shading
    const wetGrain = fbm3(vec3(p.mul(3.4), u.uShotTime.mul(0.15))).mul(0.5).add(0.5);
    const col = u.uColorInk.mul(float(0.65).add(wetGrain.mul(0.55))).toVar();
    // Subtle cool moonlight glossy specular across wet brush ridges
    const spec = safePow(snoise(vec3(p.mul(6.5), 0.8)).mul(0.5).add(0.5), float(5.0)).mul(0.16);
    col.addAssign(vec3(0.45, 0.55, 0.75).mul(spec));

    // Shimmering gold-leaf flecks embedded along the painted wet calligraphy stroke
    const cell = voronoi2(p.mul(7.8).add(vec2(0.0, u.uShotTime.mul(-0.12))));
    const fleckMask = smoothstep(0.26, 0.04, cell.x).mul(step(0.54, cell.y));
    const twinkle = float(0.55).add(sin(u.uShotTime.mul(9.5).add(cell.y.mul(41.0))).mul(0.45));
    const heroFleckZone = clamp(
      stroke1.mul(1.15).add(mask2.mul(0.85)).add(stroke3.mul(0.25)),
      0.0,
      1.0
    );
    const fleckGlow = fleckMask.mul(twinkle).mul(heroFleckZone).mul(u.uGoldShimmer);
    const goldCol = mix(u.uColorGold, u.uColorIvory, smoothstep(0.55, 0.95, twinkle));
    col.addAssign(goldCol.mul(fleckGlow).mul(1.95));

    // Bright gold leading brush-tip spark while painting
    const tipSpark = smoothstep(0.16, 0.0, abs(b1.y.sub(u.uPaintMain)))
      .mul(stroke1)
      .mul(float(1.0).sub(smoothstep(0.82, 1.0, u.uPaintMain)));
    col.addAssign(u.uColorGold.mul(tipSpark).mul(1.15).mul(u.uGoldShimmer));

    const outCol = min(col.mul(float(0.9).add(u.uGlobalGlow.mul(0.1))), vec3(2.2));
    return vec4(outCol, clamp(inkMask.mul(u.uFade).mul(0.96), 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'InkBrushStroke';
  mat.fragmentNode = brushFrag();
  return mat;
}

/* ========================================================================== */
/* 2. Ink Kraken Tentacle Material                                  */
/*    Glossy black sumi-e ink body + frayed dry-brush edges/tips + signature  */
/*    glowing ivory/white-gold core streak + vertex-shader organic sway +     */
/*    vermilion bounce from the floor seal + spiral brushstroke dissolution!  */
/* ========================================================================== */
export function createInkTentacleMaterial(seed = 0) {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uSeed: uniform(seed),
    uSwayAmp: uniform(0.08),
    uStreakCenter: uniform(0.52),
    uStreakWidth: uniform(0.30),
    uStreakIntensity: uniform(1.45),
    uBaseCoreGlow: uniform(0.0),
    uSealGlow: uniform(0.0),
    uGoldFlecks: uniform(0.6),
    uDissolve: uniform(0.0),
    uOpacity: uniform(1.0),
    uCenter: uniform(new Vector3()),
    uColorInk: uniform(new Color('#06070b')),
    uColorIvory: uniform(new Color('#fff0d4')),
    uColorGold: uniform(new Color('#ffbe4a')),
    uColorVermilion: uniform(new Color('#ff2c14'))
  });

  const vTentUv = varyingProperty('vec2', 'vTentUv');
  const vWorldPos = varyingProperty('vec3', 'vTentWorldPos');
  const vWorldNormal = varyingProperty('vec3', 'vTentWorldNormal');

  const tentacleVert = Fn(() => {
    const geomUv = uv();
    vTentUv.assign(geomUv);
    const s = geomUv.x;
    const ang = geomUv.y.mul(TWO_PI);

    const pos = positionGeometry.toVar();
    // Living vertex-shader calligraphic sway along the tentacle spine
    const swayMask = smoothstep(0.06, 0.55, s);
    const waveA = sin(s.mul(6.4).sub(u.uShotTime.mul(4.2)).add(u.uSeed.mul(5.7)));
    const waveB = cos(s.mul(10.5).sub(u.uShotTime.mul(5.8)).add(u.uSeed.mul(9.1))).mul(0.45);
    const swayVec = vec3(
      waveA.add(waveB).mul(0.65),
      sin(s.mul(4.8).sub(u.uShotTime.mul(3.1)).add(u.uSeed.mul(3.2))).mul(0.35),
      cos(s.mul(6.0).sub(u.uShotTime.mul(3.9)).add(u.uSeed.mul(4.1))).sub(waveB).mul(0.65)
    );
    pos.addAssign(swayVec.mul(u.uSwayAmp).mul(swayMask));

    // Subtle dry-brush ink bristle ridge displacement along length
    const bristleDisp = snoise(
      vec3(
        s.mul(4.2).sub(u.uShotTime.mul(0.9)),
        cos(ang).mul(3.2),
        sin(ang).mul(3.2).add(u.uSeed.mul(6.0))
      )
    );
    pos.addAssign(normalGeometry.mul(bristleDisp).mul(0.022).mul(smoothstep(0.08, 0.72, s)));

    const worldPos = modelWorldMatrix.mul(vec4(pos, 1.0));
    vWorldPos.assign(worldPos.xyz);
    vWorldNormal.assign(safeNorm(modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(worldPos);
  });

  const tentacleFrag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const s = vTentUv.x;
    const ang = vTentUv.y.mul(TWO_PI);

    const nBase = safeNorm(vWorldNormal);
    const N = select(frontFacing, nBase, nBase.negate());
    const V = safeNorm(cameraPosition.sub(vWorldPos));
    const ndv = clamp(abs(dot(N, V)), 0.0, 1.0);

    // Longitudinal sumi-e calligraphy brush hair fibers (seamless around tube circumference)
    const cylXY = vec2(cos(ang), sin(ang));
    const coarseHair = fbm3(
      vec3(cylXY.mul(2.8), s.mul(3.6).sub(u.uShotTime.mul(0.35)).add(u.uSeed.mul(5.0)))
    )
      .mul(0.5)
      .add(0.5);
    const fineHair = snoise(
      vec3(cylXY.mul(7.8), s.mul(2.4).sub(u.uShotTime.mul(0.55)).add(u.uSeed.mul(11.0)))
    )
      .mul(0.5)
      .add(0.5);
    const hairMask = mix(coarseHair, fineHair, 0.58);

    // 1. Frayed brush-alpha edges & tapered tip (sumi-e bristle breakup)
    const tipFrayZone = smoothstep(0.76, 1.0, s);
    const edgeFrayZone = float(1.0).sub(smoothstep(0.04, 0.34, ndv));
    const brushAlpha = smoothstep(
      float(0.18).add(tipFrayZone.mul(0.62)),
      float(0.52).add(tipFrayZone.mul(0.40)),
      hairMask.add(float(1.0).sub(tipFrayZone).mul(0.45))
    ).mul(mix(1.0, smoothstep(0.24, 0.72, hairMask), edgeFrayZone.mul(0.78)));

    // 2. Signature Glowing Ivory / White-Gold Core Streak (readable from all 360°)
    const distAlong = abs(s.sub(u.uStreakCenter)).div(max(u.uStreakWidth, float(0.08)));
    const mainBand = exp(distAlong.mul(distAlong).mul(-1.95));
    const plungeBlaze = smoothstep(0.56, 0.90, s)
      .mul(smoothstep(1.0, 0.93, s))
      .mul(u.uBaseCoreGlow);
    const rootBlaze = smoothstep(0.28, 0.04, s).mul(u.uBaseCoreGlow).mul(0.45);
    const lengthStreak = clamp(mainBand.add(plungeBlaze).add(rootBlaze), 0.0, 1.22);

    const coreRidge = smoothstep(0.60, 0.94, ndv.add(hairMask.sub(0.50).mul(0.24)));
    const streakFibers = smoothstep(0.26, 0.86, fineHair.mul(0.65).add(coarseHair.mul(0.35)));
    const coreStreak = coreRidge
      .mul(lengthStreak)
      .mul(float(0.58).add(streakFibers.mul(0.52)))
      .mul(u.uStreakIntensity);

    // 3. Release dissolution
    const dissolveNoise = coarseHair.mul(0.72).add(fineHair.mul(0.28));
    const inkSurvive = float(1.0).toVar();
    const wispBoost = float(0.0).toVar();
    If(u.uDissolve.greaterThan(0.001), () => {
      const baseLead = float(1.0).sub(smoothstep(0.05, 0.52, s)).mul(0.24);
      const dProg = clamp(u.uDissolve.mul(1.15).add(baseLead), 0.0, 1.22);
      inkSurvive.assign(smoothstep(dProg.sub(0.16), dProg.add(0.24), dissolveNoise));
      const wispArc = smoothstep(0.10, 0.58, s).mul(smoothstep(0.98, 0.56, s));
      wispBoost.assign(
        wispArc
          .mul(smoothstep(0.56, 0.94, ndv.add(coarseHair.sub(0.5).mul(0.14))))
          .mul(float(1.0).sub(smoothstep(0.68, 1.0, u.uDissolve)))
          .mul(smoothstep(0.04, 0.22, u.uDissolve))
          .mul(1.12)
      );
    });

    const finalAlpha = clamp(
      brushAlpha.mul(max(inkSurvive, clamp(wispBoost.mul(0.92), 0.0, 1.0))).mul(u.uOpacity),
      0.0,
      1.0
    ).toVar();
    If(finalAlpha.lessThan(0.015), () => {
      Discard();
    });

    // 4. Glossy Jet-Black Wet Ink Lighting
    const L = safeNorm(vec3(-0.22, 0.86, 0.46));
    const H = safeNorm(L.add(V));
    const ndl = clamp(dot(N, L), 0.0, 1.0);
    const ndh = clamp(dot(N, H), 0.0, 1.0);
    const specWide = safePow(ndh, float(22.0)).mul(0.14);
    const specTight = safePow(ndh, float(72.0)).mul(0.34);
    const fres = safePow(float(1.0).sub(ndv), float(3.0));

    const inkCol = u.uColorInk
      .mul(float(0.30).add(ndl.mul(0.65)))
      .mul(float(0.68).add(coarseHair.mul(0.42)))
      .toVar();
    inkCol.addAssign(
      vec3(0.32, 0.36, 0.46).mul(specWide.add(specTight)).mul(float(0.50).add(fineHair.mul(0.50)))
    );
    inkCol.addAssign(vec3(0.22, 0.19, 0.16).mul(fres).mul(0.14));

    // 5. Vermilion under-bounce light from the glowing floor seal
    If(u.uSealGlow.greaterThan(0.005), () => {
      const localW = vWorldPos.sub(u.uCenter);
      const toSeal = vec3(0.0, 0.12, 0.20).sub(localW);
      const dSeal = max(length(toSeal), float(0.65));
      const sealDir = toSeal.div(dSeal);
      const sealFacing = clamp(
        dot(N, sealDir).mul(0.55).add(max(N.y.negate(), float(0.0)).mul(0.45)),
        0.0,
        1.0
      );
      const sealAtten = float(1.0).div(float(1.0).add(dSeal.mul(dSeal).mul(0.34)));
      const lowMask = smoothstep(3.2, 0.12, localW.y);
      inkCol.addAssign(
        u.uColorVermilion.mul(sealFacing).mul(sealAtten).mul(lowMask).mul(u.uSealGlow).mul(0.72)
      );
    });

    // 6. Blend Controlled Warm Ivory / White-Gold Core Streak over obsidian black ink body
    const totalStreak = clamp(coreStreak.add(wispBoost), 0.0, 1.35);
    const streakColor = mix(
      u.uColorGold.mul(0.92),
      u.uColorIvory.mul(1.08),
      smoothstep(0.25, 0.95, totalStreak)
    );
    const col = mix(inkCol, streakColor, smoothstep(0.18, 0.78, totalStreak)).toVar();
    col.addAssign(streakColor.mul(max(float(0.0), totalStreak.sub(0.72))).mul(0.32));

    // 7. Sparkling Gold-Leaf Flecks clinging along the outer tentacle edges
    If(u.uGoldFlecks.greaterThan(0.01), () => {
      const vCell = voronoi2(vec2(s.mul(16.0), vTentUv.y.mul(10.0)).add(u.uSeed.mul(7.3)));
      const fleck = smoothstep(0.20, 0.04, vCell.x).mul(step(0.65, vCell.y));
      const flicker = float(0.55).add(sin(u.uShotTime.mul(11.0).add(vCell.y.mul(37.0))).mul(0.45));
      const rimBias = float(0.25).add(fres.mul(0.75));
      col.addAssign(
        mix(u.uColorGold, u.uColorIvory, 0.25)
          .mul(fleck)
          .mul(flicker)
          .mul(rimBias)
          .mul(u.uGoldFlecks)
          .mul(1.25)
      );
    });

    // Smooth root blend into floor ink so bases never clip harshly
    const rootFade = smoothstep(-0.04, 0.09, vWorldPos.y.sub(u.uCenter.y));
    finalAlpha.mulAssign(rootFade);
    If(finalAlpha.lessThan(0.01), () => {
      Discard();
    });

    const outCol = min(col.mul(float(0.94).add(u.uGlobalGlow.mul(0.06))), vec3(1.24, 1.12, 0.94));
    return vec4(outCol, finalAlpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    blending: NormalBlending,
    side: DoubleSide,
    uniforms: u
  });
  mat.name = 'InkTentacle';
  mat.vertexNode = tentacleVert();
  mat.fragmentNode = tentacleFrag();
  return mat;
}

/* ========================================================================== */
/* 3. Glowing Vermilion Seal-Stamp Sigil + Floor Red Glow Bleed    */
/* ========================================================================== */
export function createVermilionSealMaterial(sealTexture) {
  const u = sharedUniforms({
    uSealMap: texture(sealTexture),
    uShotTime: uniform(0),
    uSealSize: uniform(2.85),
    uIntensity: uniform(0),
    uStampPunch: uniform(0),
    uHaloIntensity: uniform(1.0),
    uColorVermilion: uniform(new Color('#ff2c14')),
    uColorCore: uniform(new Color('#ff8a48'))
  });

  const vLocalXZ = varying(positionLocal.xz, 'vSealLocalXZ');

  const sealFrag = Fn(() => {
    // Map central square [-sealHalf .. +sealHalf] into [0..1] UV and sample BEFORE any Discard()
    // so mipmapped texture sampling stays strictly in WGSL-uniform control flow.
    const halfSz = max(u.uSealSize.mul(0.5), float(0.1));
    const sealUv = vLocalXZ.div(halfSz.mul(2.0)).add(0.5);
    const inBox = step(0.0, sealUv.x)
      .mul(step(sealUv.x, 1.0))
      .mul(step(0.0, sealUv.y))
      .mul(step(sealUv.y, 1.0));
    const sampledTex = u.uSealMap.sample(sealUv).rgb;

    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const tex = select(inBox.greaterThan(0.5), sampledTex, vec3(0.0));
    const strokeMask = tex.r;
    const softHalo = tex.g;
    const coreRidge = tex.b;

    // Porous carved stone-stamp texture grain so it looks genuinely stamped in cinnabar ink
    const stampGrain = fbm3(vec3(vLocalXZ.mul(5.2), 1.9)).mul(0.5).add(0.5);
    const finePore = snoise(vec3(vLocalXZ.mul(16.0), 3.1)).mul(0.5).add(0.5);
    const carved = strokeMask.mul(mix(0.76, 1.12, stampGrain.mul(0.65).add(finePore.mul(0.35))));

    // Subtle dark crimson-ink backing inside the seal square so strokes pop vividly off the floor
    const boxD = abs(vLocalXZ).sub(vec2(halfSz.mul(0.90)));
    const sqDist = length(max(boxD, vec2(0.0))).add(min(max(boxD.x, boxD.y), float(0.0)));
    const innerPad = smoothstep(0.16, -0.08, sqDist);

    // Soft radial vermilion floor light bleed radiating across the inner/outer rune circle
    const rFloor = length(vLocalXZ);
    const floorBounce = exp(rFloor.mul(rFloor).mul(-0.16)).mul(u.uHaloIntensity);
    const pulse = float(0.94).add(sin(u.uShotTime.mul(5.2)).mul(0.06));

    // Expanding impact stamp shock ring on initial slam
    const ringR = mix(halfSz.mul(0.85), halfSz.mul(2.45), float(1.0).sub(u.uStampPunch));
    const stampRing = smoothstep(0.28, 0.0, abs(rFloor.sub(ringR))).mul(u.uStampPunch).mul(0.95);

    // Combine seal colours: deep crimson glow -> blazing vermilion -> hot coral-red ridges
    const deepRed = u.uColorVermilion.mul(0.36);
    const hotRed = u.uColorVermilion.mul(1.38);
    const hotCore = u.uColorCore.mul(1.25);

    const col = deepRed
      .mul(floorBounce.mul(0.52).add(softHalo.mul(0.85)).add(innerPad.mul(0.24)))
      .toVar();
    col.addAssign(hotRed.mul(carved).mul(float(1.02).add(u.uStampPunch.mul(0.28))));
    col.addAssign(
      hotCore.mul(coreRidge).mul(carved).mul(float(0.48).add(u.uStampPunch.mul(0.30)))
    );
    col.addAssign(mix(u.uColorVermilion, u.uColorCore, 0.35).mul(stampRing).mul(1.05));

    const alpha = clamp(
      carved
        .mul(0.98)
        .add(softHalo.mul(0.52))
        .add(innerPad.mul(0.56))
        .add(floorBounce.mul(0.28))
        .add(stampRing.mul(0.55)),
      0.0,
      1.0
    ).mul(u.uIntensity);

    If(alpha.lessThan(0.008), () => {
      Discard();
    });

    col.mulAssign(u.uIntensity.mul(pulse).mul(float(0.92).add(u.uGlobalGlow.mul(0.08))));
    const outCol = min(col, vec3(1.95, 0.52, 0.20));
    return vec4(outCol, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'InkVermilionSeal';
  mat.fragmentNode = sealFrag();
  return mat;
}

/* ========================================================================== */
/* 4. Pale Ivory-Silver Sumi-e Radial Brush-Wash Shockwave          */
/*    High-contrast radial brush-wash streaks radiating around the rune       */
/*    circle behind the jet-black ink puddles.   */
/* ========================================================================== */
export function createInkWashMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uExpand: uniform(0),
    uOpacity: uniform(0),
    uSealGlow: uniform(0),
    uColorWash: uniform(new Color('#d8dce4')),
    uColorVermilion: uniform(new Color('#ff2c14'))
  });

  const vLocalXZ = varying(positionLocal.xz, 'vWashLocalXZ');

  const washFrag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004).or(u.uExpand.lessThanEqual(0.01)), () => {
      Discard();
    });

    const p = vLocalXZ;
    const r = length(p);
    const dir = select(r.greaterThan(1e-4), p.div(max(r, float(1e-4))), vec2(1.0, 0.0));

    // Seamless angular + radial sumi-e brushstroke rays (NO atan seam!)
    const rayCoarse = fbm3(vec3(dir.mul(5.4), r.mul(0.22).sub(u.uExpand.mul(0.4)).add(2.3)))
      .mul(0.5)
      .add(0.5);
    const rayFine = snoise(vec3(dir.mul(13.5), r.mul(0.16).add(7.1)))
      .mul(0.5)
      .add(0.5);
    const rays = rayCoarse.mul(0.62).add(rayFine.mul(0.38));

    const outerReach = mix(2.1, 6.75, u.uExpand).mul(float(0.70).add(rays.mul(0.54)));
    const innerHole = mix(1.45, 2.05, u.uExpand).mul(float(0.88).add(rayCoarse.mul(0.24)));

    const outerMask = smoothstep(outerReach, outerReach.sub(1.35), r);
    const innerMask = smoothstep(innerHole.sub(0.35), innerHole.add(0.65), r);
    const brushBreaks = smoothstep(0.24, 0.78, rays);

    const wash = outerMask.mul(innerMask).mul(float(0.35).add(brushBreaks.mul(0.85)));
    const alpha = clamp(wash.mul(u.uOpacity).mul(0.74), 0.0, 0.82);
    If(alpha.lessThan(0.008), () => {
      Discard();
    });

    // Pale ivory-silver sumi-e paper wash tinted slightly vermilion near the inner seal rim
    const innerWarmth = smoothstep(4.2, 1.8, r).mul(u.uSealGlow);
    const baseCol = mix(u.uColorWash.mul(0.78), u.uColorWash.mul(1.08), brushBreaks);
    const col = mix(baseCol, mix(u.uColorWash, u.uColorVermilion, 0.52), innerWarmth.mul(0.45));

    const outCol = min(col.mul(float(0.92).add(u.uGlobalGlow.mul(0.08))), vec3(1.18));
    return vec4(outCol, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'InkWash';
  mat.fragmentNode = washFrag();
  return mat;
}

/* ========================================================================== */
/* 5. Jet-Black Glossy Ink Splatter Decals & Puddles               */
/*    Thick black ink pools around the rim & under the 3 dummies + flung      */
/*    radial streaks & scattered ink droplets lingering through release!      */
/* ========================================================================== */
export function createInkSplatterMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uSpread: uniform(0),
    uSplatterRadius: uniform(6.2),
    uFade: uniform(0),
    uSealGlow: uniform(0),
    uDummyLeft: uniform(new Vector2(-4.29, 2.48)),
    uDummyRight: uniform(new Vector2(4.29, 2.48)),
    uDummyBack: uniform(new Vector2(0.0, -4.95)),
    uDummySplash: uniform(new Vector3(0, 0, 0)),
    uColorInk: uniform(new Color('#040508')),
    uColorVermilion: uniform(new Color('#ff2c14'))
  });

  const vLocalXZ = varying(positionLocal.xz, 'vSplatterLocalXZ');

  const splatterFrag = Fn(() => {
    If(u.uFade.lessThanEqual(0.004).or(u.uSpread.lessThanEqual(0.01)), () => {
      Discard();
    });

    const p = vLocalXZ;
    const r = length(p);
    const dir = select(r.greaterThan(1e-4), p.div(max(r, float(1e-4))), vec2(1.0, 0.0));

    // 1. Central ring ink splatter lobes + radial flung ink streaks
    const radScale = max(u.uSplatterRadius, float(0.5)).div(6.2);
    const angNoise = fbm3(vec3(dir.mul(6.5), 4.1)).mul(0.5).add(0.5);
    const streakNoise = snoise(vec3(dir.mul(18.0), r.mul(0.18).add(9.2))).mul(0.5).add(0.5);
    const ringCenter = mix(2.85, 4.15, u.uSpread).mul(radScale);
    const bandWidth = mix(0.60, 1.55, u.uSpread)
      .mul(float(0.65).add(angNoise.mul(0.72)))
      .mul(radScale);
    const mainRing = smoothstep(
      bandWidth,
      bandWidth.mul(0.35),
      abs(r.sub(ringCenter).add(angNoise.sub(0.5).mul(1.05).mul(radScale)))
    );
    // Keep inner sanctum around the vermilion seal clean & crisp
    const sealClear = smoothstep(2.05, 2.85, r);

    // Thin radial ink splash streaks shooting outward past the rune circle (r = 3.2..6.8m)
    const streakReach = mix(2.9, 6.8, u.uSpread)
      .mul(float(0.68).add(angNoise.mul(0.52)))
      .mul(radScale);
    const radialStreaks = smoothstep(0.62, 0.86, streakNoise)
      .mul(smoothstep(streakReach, streakReach.sub(radScale.mul(1.1)), r))
      .mul(smoothstep(2.5, 3.3, r));

    // Scattered flung satellite ink droplets across outer floor
    const vDrop = voronoi2(p.mul(2.6).add(vec2(3.1, 7.4)));
    const satDrops = smoothstep(0.18, 0.05, vDrop.x)
      .mul(step(0.64, vDrop.y))
      .mul(smoothstep(streakReach.add(radScale.mul(0.4)), 2.6, r))
      .mul(sealClear);

    // 2. Heavy glossy ink splatter puddles directly under all 3 struck dummies
    const pL = float(0.0).toVar();
    const pR = float(0.0).toVar();
    const pB = float(0.0).toVar();
    If(u.uDummySplash.x.greaterThan(0.01), () => {
      pL.assign(puddleBlob(p, u.uDummyLeft, radScale.mul(1.56).mul(u.uDummySplash.x), float(1.3)));
    });
    If(u.uDummySplash.y.greaterThan(0.01), () => {
      pR.assign(puddleBlob(p, u.uDummyRight, radScale.mul(1.56).mul(u.uDummySplash.y), float(2.7)));
    });
    If(u.uDummySplash.z.greaterThan(0.01), () => {
      pB.assign(puddleBlob(p, u.uDummyBack, radScale.mul(1.58).mul(u.uDummySplash.z), float(4.1)));
    });

    const mask = clamp(
      max(
        max(
          mainRing.mul(sealClear).mul(0.94),
          max(radialStreaks.mul(0.90), satDrops.mul(0.88))
        ),
        max(pL, max(pR, pB))
      ),
      0.0,
      1.0
    );

    // Evaporation dissolve during linger fade
    const evapNoise = fbm3(vec3(p.mul(1.4), 6.2)).mul(0.5).add(0.5);
    const invFade = float(1.0).sub(u.uFade);
    const fadeMask = smoothstep(
      invFade,
      invFade.add(0.25),
      evapNoise.mul(0.55).add(mask.mul(0.65))
    ).mul(smoothstep(0.0, 0.18, u.uFade));
    const alpha = clamp(mask.mul(fadeMask).mul(0.96), 0.0, 0.96);
    If(alpha.lessThan(0.01), () => {
      Discard();
    });

    // Deep glossy obsidian ink with clean smooth wet reflection
    const ripple = fbm3(vec3(p.mul(1.6), u.uShotTime.mul(0.18))).mul(0.5).add(0.5);
    const col = u.uColorInk.mul(float(0.45).add(ripple.mul(0.30))).toVar();
    const sealSpec = smoothstep(4.6, 2.2, r)
      .mul(smoothstep(0.55, 0.95, ripple))
      .mul(u.uSealGlow)
      .mul(0.14);
    col.addAssign(u.uColorVermilion.mul(sealSpec));
    col.addAssign(vec3(0.18, 0.22, 0.32).mul(safePow(ripple, float(5.0))).mul(0.16));

    return vec4(col, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'InkSplatter';
  mat.fragmentNode = splatterFrag();
  return mat;
}

/* ========================================================================== */
/* 6. 3D Sculpted Ink Splatter Crown (Central Vermilion-Lit + Dummy Bursts)   */
/* ========================================================================== */
export function createInkCrownMaterial(seed = 0) {
  const u = sharedUniforms({
    uAge: uniform(0),
    uBaseRadius: uniform(1.25),
    uMaxRadius: uniform(2.85),
    uHeight: uniform(1.75),
    uOpacity: uniform(0),
    uVermilionGlow: uniform(1.1),
    uSeed: uniform(seed),
    uColorInk: uniform(new Color('#05060a')),
    uColorVermilion: uniform(new Color('#ff2c14'))
  });

  const vCrownUv = varyingProperty('vec2', 'vCrownUv');
  const vWorldPos = varyingProperty('vec3', 'vCrownWorldPos');
  const vWorldNormal = varyingProperty('vec3', 'vCrownWorldNormal');
  const vSpike = varyingProperty('float', 'vCrownSpike');

  const crownVert = Fn(() => {
    const geomUv = uv();
    vCrownUv.assign(geomUv);
    const uCoord = geomUv.x;
    const vCoord = geomUv.y;
    const ang = uCoord.mul(TWO_PI);
    const ca = cos(ang);
    const sa = sin(ang);

    // Jagged liquid-ink splash spikes around circumference
    const spikeA = sin(ang.mul(9.0).add(u.uSeed.mul(5.0))).mul(0.5).add(0.5);
    const spikeB = sin(ang.mul(17.0).sub(u.uSeed.mul(8.3))).mul(0.5).add(0.5);
    const spikeN = snoise(vec3(ca.mul(3.5), sa.mul(3.5), u.uSeed.mul(4.0)))
      .mul(0.5)
      .add(0.5);
    const spike = clamp(
      spikeA.mul(0.45).add(spikeB.mul(0.35)).add(spikeN.mul(0.40)),
      0.15,
      1.25
    );
    vSpike.assign(spike);

    const ageU = clamp(u.uAge, 0.0, 1.0);
    const rise = sin(clamp(ageU.mul(1.15), 0.0, 1.0).mul(3.14159));
    const flareR = mix(u.uBaseRadius, u.uMaxRadius, ageU.mul(0.72).add(vCoord.mul(0.42))).mul(
      float(1.0).add(vCoord.mul(vCoord).mul(0.42))
    );
    const y = vCoord.mul(u.uHeight).mul(rise).mul(float(0.58).add(spike.mul(0.62)));

    const pos = vec3(ca.mul(flareR), y, sa.mul(flareR));
    // Approximate outward splash sheet normal
    const nLocal = safeNorm(vec3(ca, float(0.45).sub(vCoord.mul(0.35)), sa));

    const worldPos = modelWorldMatrix.mul(vec4(pos, 1.0));
    vWorldPos.assign(worldPos.xyz);
    vWorldNormal.assign(safeNorm(modelWorldMatrix.mul(vec4(nLocal, 0.0)).xyz));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(worldPos);
  });

  const crownFrag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const vCoord = vCrownUv.y;
    const ang = vCrownUv.x.mul(TWO_PI);

    // Tear upper rim into sharp ink splash spikes & spray holes
    const tearN = fbm3(vec3(cos(ang).mul(4.5), sin(ang).mul(4.5), vCoord.mul(4.2).add(u.uSeed.mul(7.0))))
      .mul(0.5)
      .add(0.5);
    const rimCut = vCoord
      .sub(float(0.38).add(vSpike.mul(0.52)))
      .add(tearN.sub(0.5).mul(0.35));
    const mask = smoothstep(0.14, -0.06, rimCut);
    const holes = smoothstep(
      u.uAge.mul(0.75).sub(0.15),
      u.uAge.mul(0.75).add(0.15),
      tearN.add(float(1.0).sub(vCoord).mul(0.45))
    );
    const baseFeather = smoothstep(0.0, 0.16, vCoord);
    const alpha = clamp(
      mask
        .mul(holes)
        .mul(baseFeather)
        .mul(u.uOpacity)
        .mul(float(1.0).sub(smoothstep(0.70, 1.0, u.uAge))),
      0.0,
      1.0
    );
    If(alpha.lessThan(0.02), () => {
      Discard();
    });

    const nBase = safeNorm(vWorldNormal);
    const N = select(frontFacing, nBase, nBase.negate());
    const V = safeNorm(cameraPosition.sub(vWorldPos));
    const L = safeNorm(vec3(-0.2, 0.85, 0.45));
    const H = safeNorm(L.add(V));
    const spec = safePow(clamp(dot(N, H), 0.0, 1.0), float(32.0)).mul(0.55);
    const fres = safePow(float(1.0).sub(clamp(abs(dot(N, V)), 0.0, 1.0)), float(2.2));

    const col = u.uColorInk.mul(0.45).add(vec3(0.32, 0.36, 0.46).mul(spec)).toVar();
    // Dramatic vermilion crimson backlight concentrated at the lower base touching the seal
    const lowLit = smoothstep(0.62, 0.0, vCoord);
    col.addAssign(
      u.uColorVermilion.mul(lowLit.mul(0.68).add(fres.mul(0.22))).mul(u.uVermilionGlow)
    );

    const outCol = min(col.mul(float(0.94).add(u.uGlobalGlow.mul(0.06))), vec3(1.45, 0.45, 0.22));
    return vec4(outCol, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: NormalBlending,
    side: DoubleSide,
    uniforms: u
  });
  mat.name = 'InkCrown';
  mat.vertexNode = crownVert();
  mat.fragmentNode = crownFrag();
  return mat;
}

/* ========================================================================== */
/* 7. Instanced Glossy Black Ink Droplets (320 flying droplets)               */
/* ========================================================================== */
export function createInkDropletMaterial() {
  const u = sharedUniforms({
    uSealGlow: uniform(0),
    uOpacity: uniform(1),
    uCenter: uniform(new Vector3()),
    uColorInk: uniform(new Color('#05060a')),
    uColorVermilion: uniform(new Color('#ff2c14'))
  });

  // Match GLSL `vWorldNormal = safeNorm(mat3(modelMatrix * instanceMatrix) * normal)` 1:1
  // (Three's default InstancedMesh `normalWorld` applies inverse-transpose, which alters
  // Fresnel rim brightness on velocity-stretched droplets).
  const vDropNormal = varyingProperty('vec3', 'vDropWorldNormal');

  const dropletPos = Fn((_, builder) => {
    const obj = builder.object;
    const instAttr = obj?.isInstancedMesh ? obj.instanceMatrix : null;
    const matrixCount = instAttr ? Math.max(instAttr.count, 1) : 0;
    if (instAttr && matrixCount * 64 <= builder.getUniformBufferLimit()) {
      const instMat = buffer(instAttr.array, 'mat4', matrixCount).element(instanceIndex);
      vDropNormal.assign(
        safeNorm(modelWorldMatrix.mul(instMat).mul(vec4(normalGeometry, 0.0)).xyz)
      );
    } else {
      vDropNormal.assign(safeNorm(modelWorldMatrix.mul(vec4(normalLocal, 0.0)).xyz));
    }
    return positionLocal;
  });

  const dropletFrag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.004), () => {
      Discard();
    });

    const N = safeNorm(vDropNormal);
    const V = safeNorm(cameraPosition.sub(positionWorld));
    const L = safeNorm(vec3(-0.22, 0.85, 0.45));
    const H = safeNorm(L.add(V));

    const spec = safePow(clamp(dot(N, H), 0.0, 1.0), float(54.0)).mul(0.42);
    const fres = safePow(float(1.0).sub(clamp(dot(N, V), 0.0, 1.0)), float(3.0));

    const col = u.uColorInk
      .mul(0.45)
      .add(vec3(0.36, 0.42, 0.54).mul(spec.add(fres.mul(0.14))))
      .toVar();

    // Subtle vermilion glow catch when near center seal
    const dSeal = length(positionWorld.sub(u.uCenter));
    const nearSeal = exp(dSeal.mul(dSeal).mul(-0.16)).mul(u.uSealGlow);
    col.addAssign(
      u.uColorVermilion.mul(max(N.y.negate().mul(0.5).add(0.5), float(0.0))).mul(nearSeal).mul(0.45)
    );

    return vec4(col, u.uOpacity);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    blending: NormalBlending,
    side: FrontSide,
    uniforms: u
  });
  mat.name = 'InkDroplet';
  mat.positionNode = dropletPos();
  mat.fragmentNode = dropletFrag();
  return mat;
}

/* ========================================================================== */
/* 8. Analytic GPU Gold Ember Sparks, Drifting Gold-Leaf Flakes & Streaks     */
/* ========================================================================== */
export function createGoldEmberMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uSizeScale: uniform(1.0),
    uIntensity: uniform(1.45),
    uColorGold: uniform(new Color('#ffbe4a')),
    uColorIvory: uniform(new Color('#fff4d8'))
  });

  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // x=t0, y=life, z=size, w=seed
  const aExtra = attribute('aExtra', 'vec4');   // x=mode (0=flake, 1=swirl ember, 2=fast streak), y=gravity, z=drag, w=phase

  const vEmberUv = varying(uv(), 'vEmberUv');
  const vLifeU = varyingProperty('float', 'vEmberLifeU');
  const vSeed = varyingProperty('float', 'vEmberSeed');
  const vMode = varyingProperty('float', 'vEmberMode');
  const vSpin = varyingProperty('float', 'vEmberSpin');

  const emberVert = Fn(() => {
    const t0 = aParams.x;
    const life = max(aParams.y, float(0.05));
    const age = u.uShotTime.sub(t0);

    vLifeU.assign(float(-1.0));
    vSeed.assign(aParams.w);
    vMode.assign(aExtra.x);
    vSpin.assign(float(0.0));
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(age.greaterThanEqual(0.0).and(age.lessThanEqual(life)), () => {
      const lifeU = clamp(age.div(life), 0.0, 1.0);
      vLifeU.assign(lifeU);
      const spinVal = age.mul(float(3.2).add(aExtra.w.mul(4.5))).add(aParams.w.mul(12.0));
      vSpin.assign(spinVal);

      const grav = aExtra.y;
      const drag = max(aExtra.z, float(0.05));
      const decay = float(1.0).sub(exp(drag.negate().mul(age))).div(drag);

      const pos = aStart.add(aVel.mul(decay)).toVar();
      pos.y.addAssign(float(0.5).mul(grav).mul(age).mul(age));

      // Gentle fluttering curl drift for gold-leaf flakes
      If(aExtra.x.lessThan(1.5), () => {
        const flutter = sin(age.mul(3.8).add(aParams.w.mul(17.0)));
        const drift = cos(age.mul(2.7).add(aExtra.w.mul(13.0)));
        pos.x.addAssign(flutter.mul(0.22).mul(lifeU));
        pos.z.addAssign(drift.mul(0.22).mul(lifeU));
        // Gentle tangential swirl for smoke-release flakes
        If(aExtra.x.greaterThan(0.5), () => {
          const ang = age.mul(0.42).mul(select(aExtra.w.greaterThan(0.5), float(1.0), float(-1.0)));
          const c = cos(ang);
          const s = sin(ang);
          const px = pos.x.toVar();
          const pz = pos.z.toVar();
          pos.x.assign(px.mul(c).add(pz.mul(s)));
          pos.z.assign(px.negate().mul(s).add(pz.mul(c)));
        });
      });

      pos.y.assign(max(pos.y, float(0.04)));

      // Instantaneous velocity for streak alignment
      const instVel = aVel.mul(exp(drag.negate().mul(age))).add(vec3(0.0, grav.mul(age), 0.0));

      const worldCenter = modelWorldMatrix.mul(vec4(pos, 1.0));
      const camRight = safeNorm(cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
      const camUp = safeNorm(cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz);

      const popIn = smoothstep(0.0, 0.09, lifeU);
      const fadeOut = float(1.0).sub(smoothstep(0.72, 1.0, lifeU));
      const sz = aParams.z.mul(u.uSizeScale).mul(popIn).mul(fadeOut);

      const offset = vec3(0.0).toVar();
      If(aExtra.x.greaterThan(1.5), () => {
        // Shooting gold comet streak aligned to velocity
        const vDir = safeNorm(instVel);
        const toCam = safeNorm(cameraPosition.sub(worldCenter.xyz));
        const perp = safeNorm(cross(vDir, toCam));
        const speed = length(instVel);
        const len = sz.mul(float(3.6).add(clamp(speed.mul(0.55), 0.0, 5.5)));
        offset.assign(
          perp.mul(positionGeometry.x).mul(sz).mul(0.34).add(vDir.mul(positionGeometry.y).mul(len))
        );
      }).Else(() => {
        // Tumbling gold-leaf flake (rotates & foreshortens like real gold foil)
        const ca = cos(spinVal);
        const sa = sin(spinVal);
        const tumble = float(0.45).add(abs(sin(age.mul(4.5).add(aParams.w.mul(23.0)))).mul(0.55));
        const rotP = vec2(
          positionGeometry.x.mul(ca).sub(positionGeometry.y.mul(sa)),
          positionGeometry.x.mul(sa).add(positionGeometry.y.mul(ca))
        );
        offset.assign(
          camRight.mul(rotP.x.mul(sz).mul(1.15)).add(camUp.mul(rotP.y.mul(sz).mul(tumble)))
        );
      });

      const finalWorld = vec4(worldCenter.xyz.add(offset), 1.0);
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(finalWorld));
    });

    return outClip;
  });

  const emberFrag = Fn(() => {
    If(vLifeU.lessThan(0.0).or(u.uIntensity.lessThanEqual(0.004)), () => {
      Discard();
    });

    const p = vEmberUv.mul(2.0).sub(1.0);
    const mask = float(0.0).toVar();
    const core = float(0.0).toVar();

    If(vMode.greaterThan(1.5), () => {
      // Elongated golden streak needle
      const w = smoothstep(1.0, 0.05, abs(p.x));
      const l = smoothstep(1.0, 0.10, abs(p.y));
      mask.assign(w.mul(l));
      core.assign(safePow(w, float(2.2)).mul(smoothstep(0.85, 0.0, abs(p.y))));
    }).Else(() => {
      // Faceted organic gold-leaf flake / ember spark
      const d = length(p.mul(vec2(1.0, 1.25)));
      const facet = abs(p.x).mul(0.72).add(abs(p.y).mul(0.88));
      const shape = mix(d, facet, 0.45);
      mask.assign(smoothstep(0.95, 0.18, shape));
      core.assign(smoothstep(0.55, 0.0, shape));
    });

    If(mask.lessThan(0.02), () => {
      Discard();
    });

    const shimmer = float(0.72).add(sin(vSpin.mul(1.6).add(vSeed.mul(29.0))).mul(0.38));
    const env = smoothstep(0.0, 0.12, vLifeU).mul(float(1.0).sub(smoothstep(0.65, 1.0, vLifeU)));
    const col = mix(u.uColorGold, u.uColorIvory, core.mul(0.78)).mul(shimmer).mul(u.uIntensity);
    const outCol = min(col.mul(float(0.9).add(u.uGlobalGlow.mul(0.1))), vec3(2.4));

    return vec4(outCol, clamp(mask.mul(env), 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'InkGoldEmber';
  mat.vertexNode = emberVert();
  mat.fragmentNode = emberFrag();
  return mat;
}

/* ========================================================================== */
/* 9. Analytic GPU Curling Ink-Smoke Clouds              */
/* ========================================================================== */
export function createInkSmokeMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0.88),
    uSealGlow: uniform(0),
    uCenter: uniform(new Vector3()),
    uColorVermilion: uniform(new Color('#ff2c14'))
  });

  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // x=t0, y=life, z=size, w=seed
  const aExtra = attribute('aExtra', 'vec4');   // x=swirlRate, y=curlRadius, z=expandScale, w=phase

  const vSmokeUv = varying(uv(), 'vSmokeUv');
  const vLifeU = varyingProperty('float', 'vSmokeLifeU');
  const vSeed = varyingProperty('float', 'vSmokeSeed');
  const vFragDist = varyingProperty('float', 'vSmokeFragDist');
  const vWorldPos = varyingProperty('vec3', 'vSmokeWorldPos');

  const smokeVert = Fn(() => {
    const t0 = aParams.x;
    const life = max(aParams.y, float(0.1));
    const age = u.uShotTime.sub(t0);

    vLifeU.assign(float(-1.0));
    vSeed.assign(aParams.w);
    vFragDist.assign(float(0.0));
    vWorldPos.assign(vec3(0.0));
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    If(age.greaterThanEqual(0.0).and(age.lessThanEqual(life)), () => {
      const lifeU = clamp(age.div(life), 0.0, 1.0);
      vLifeU.assign(lifeU);

      // Decelerating billowing curl drift
      const drag = float(0.65);
      const travel = float(1.0).sub(exp(drag.negate().mul(age))).div(drag);
      const pos = aStart.add(aVel.mul(travel)).toVar();

      // Gentle curling vortex swirl in XZ + soft buoyancy
      const curlAng = age.mul(aExtra.x).add(aExtra.w.mul(6.28318));
      pos.x.addAssign(cos(curlAng).mul(aExtra.y).mul(lifeU));
      pos.z.addAssign(sin(curlAng).mul(aExtra.y).mul(lifeU));
      pos.y.addAssign(lifeU.mul(lifeU).mul(0.35));
      pos.y.assign(max(pos.y, float(0.32)));

      const worldCenter = modelWorldMatrix.mul(vec4(pos, 1.0));
      const camRight = safeNorm(cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
      const camUp = safeNorm(cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz);

      const grow = mix(0.45, aExtra.z, safePow(lifeU, float(0.55)));
      const sz = aParams.z.mul(grow);
      const rot = aExtra.w.mul(6.28318).add(age.mul(aExtra.x.mul(0.55)));
      const ca = cos(rot);
      const sa = sin(rot);
      const rp = vec2(
        positionGeometry.x.mul(ca).sub(positionGeometry.y.mul(sa)),
        positionGeometry.x.mul(sa).add(positionGeometry.y.mul(ca))
      );

      const worldPos = vec4(
        worldCenter.xyz.add(camRight.mul(rp.x.mul(sz))).add(camUp.mul(rp.y.mul(sz))),
        1.0
      );
      vWorldPos.assign(worldPos.xyz);
      const mvPos = cameraViewMatrix.mul(worldPos);
      // Positive eye-space distance for softDepthFade (Gotcha #23)
      vFragDist.assign(mvPos.z.negate());
      outClip.assign(cameraProjectionMatrix.mul(mvPos));
    });

    return outClip;
  });

  const smokeFrag = Fn(() => {
    // Sample linear depth prepass BEFORE any Discard() for WGSL uniformity (Gotcha #17)
    const soft = softDepthFade(float(0.55), vFragDist);

    If(vLifeU.lessThan(0.0).or(u.uOpacity.lessThanEqual(0.004)), () => {
      Discard();
    });

    const p = vSmokeUv.mul(2.0).sub(1.0);
    const r = length(p);
    If(r.greaterThan(1.0), () => {
      Discard();
    });

    // Swirling billowy sumi-e ink-cloud FBM
    const sw = rot2(
      vLifeU.mul(1.15).mul(select(vSeed.greaterThan(0.5), float(1.0), float(-1.0)))
    ).mul(p);
    const n1 = fbm3(vec3(sw.mul(2.15), vSeed.mul(13.0).add(u.uShotTime.mul(0.24))))
      .mul(0.5)
      .add(0.5);
    const n2 = snoise(vec3(sw.mul(4.4), vSeed.mul(27.0).sub(u.uShotTime.mul(0.32))))
      .mul(0.5)
      .add(0.5);
    const cloud = n1.mul(0.68).add(n2.mul(0.32));

    const radial = smoothstep(1.0, 0.20, r.add(float(0.5).sub(cloud).mul(0.44)));
    const fadeIn = smoothstep(0.0, 0.20, vLifeU);
    const fadeOut = float(1.0).sub(smoothstep(0.58, 1.0, vLifeU));
    // Wispy erosion as smoke dissipates
    const wisp = smoothstep(vLifeU.mul(0.52).sub(0.10), vLifeU.mul(0.52).add(0.32), cloud);

    const alpha = radial.mul(wisp).mul(fadeIn).mul(fadeOut).mul(u.uOpacity).mul(0.92).mul(soft);
    If(alpha.lessThan(0.008), () => {
      Discard();
    });

    // Deep dark sumi-e ink cloud shading: rich charcoal-black curling smoke
    const topLit = smoothstep(-0.6, 0.85, p.y.add(n2.sub(0.5).mul(0.45)));
    const coreInk = vec3(0.018, 0.022, 0.030);
    const wispInk = vec3(0.115, 0.125, 0.148);
    const col = mix(coreInk, wispInk, topLit.mul(0.52).add(float(1.0).sub(radial).mul(0.32))).toVar();

    // Subtle dark vermilion underglow reflected up from the floor seal
    const localW = vWorldPos.sub(u.uCenter);
    const dSeal = length(localW);
    const underBounce = smoothstep(0.35, -0.80, p.y)
      .mul(exp(dSeal.mul(dSeal).mul(-0.12)))
      .mul(u.uSealGlow);
    col.addAssign(u.uColorVermilion.mul(underBounce).mul(0.24));

    return vec4(col, clamp(alpha, 0.0, 0.92));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'InkSmoke';
  mat.vertexNode = smokeVert();
  mat.fragmentNode = smokeFrag();
  return mat;
}
