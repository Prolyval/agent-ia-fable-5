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
  buffer,
  instanceIndex,
  uniform,
  varying,
  varyingProperty,
  uv,
  positionGeometry,
  normalGeometry,
  modelWorldMatrix,
  cameraViewMatrix,
  cameraWorldMatrix,
  cameraProjectionMatrix,
  cameraPosition,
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
  max,
  min,
  mix,
  select,
  sign,
  sin,
  smoothstep,
  sqrt
} from 'three/tsl';
import {
  createVfxNodeMaterial,
  safeNorm,
  softCapHDR
} from '../../../shaders/tsl/common.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';

/**
 * Retrieve the per-instance 4x4 transform matrix node on an `InstancedMesh`
 * for custom `vertexNode` shaders (39 swords = 2.5 KB <= uniform buffer limit
 * on both WebGPU and WebGL2).
 */
function getInstanceMatrix(builder) {
  const obj = builder.object;
  const instAttr = obj?.isInstancedMesh ? obj.instanceMatrix : null;
  if (!instAttr) return null;
  const matrixCount = Math.max(instAttr.count, 1);
  return buffer(instAttr.array, 'mat4', matrixCount).element(instanceIndex);
}

/** GLSL floored modulo `x - y * floor(x / y)` (unlike WGSL `%` which truncates toward zero). */
const glslMod = (x, y) => x.sub(y.mul(floor(x.div(y))));

const bHash21 = Fn(([p]) => {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031)).toVar();
  const d = dot(p3, p3.yzx.add(33.33)).toVar();
  p3.addAssign(d);
  return fract(p3.x.add(p3.y).mul(p3.z));
});

const bHash22 = Fn(([p]) => {
  const p3 = fract(vec3(p.x, p.y, p.x).mul(vec3(0.1031, 0.1030, 0.0973))).toVar();
  const d = dot(p3, p3.yzx.add(33.33)).toVar();
  p3.addAssign(d);
  return fract(p3.xx.add(p3.yz).mul(p3.zy));
});

/** Crisp angular Voronoi cell distance & ID for anime crystal shatter cracks. */
const voronoiCracks = Fn(([p]) => {
  const n = floor(p).toVar();
  const f = fract(p).toVar();
  const d1 = float(8.0).toVar();
  const d2 = float(8.0).toVar();
  const id = float(0.0).toVar();

  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const g = vec2(i, j);
      const cell = n.add(g).toVar();
      const o = bHash22(cell);
      const r = g.add(o).sub(f);
      const d = dot(r, r).toVar();
      If(d.lessThan(d1), () => {
        d2.assign(d1);
        d1.assign(d);
        id.assign(bHash21(cell));
      }).ElseIf(d.lessThan(d2), () => {
        d2.assign(d);
      });
    }
  }

  const s1 = sqrt(max(d1, 0.0)).toVar();
  const edge = sqrt(max(d2, 0.0)).sub(s1);
  return vec3(s1, edge, id);
});

/** Exact signed distance to equilateral triangle centered at origin of radius r (pointing +Y). */
const sdEqTri = Fn(([p_in, r_in]) => {
  const k = float(1.7320508);
  const r = float(r_in);
  const p0 = vec2(abs(p_in.x).sub(r), p_in.y.add(r.div(k))).toVar();
  If(p0.x.add(p0.y.mul(k)).greaterThan(0.0), () => {
    const px = p0.x.toVar();
    const py = p0.y.toVar();
    p0.assign(vec2(px.sub(py.mul(k)), px.mul(k.negate()).sub(py)).mul(0.5));
  });
  const cx = clamp(p0.x, r.mul(-2.0), float(0.0));
  const pFinal = vec2(p0.x.sub(cx), p0.y);
  return length(pFinal).negate().mul(sign(pFinal.y));
});

const sdSegment = Fn(([p, a, b]) => {
  const pa = p.sub(a);
  const ba = b.sub(a);
  const h = clamp(dot(pa, ba).div(max(dot(ba, ba), float(1e-6))), 0.0, 1.0);
  return length(pa.sub(ba.mul(h)));
});

/* ========================================================================== */
/* 1. Spectral Anime Sword Material (Instanced 39 Swords + Giant Hero Sword)  */
/*    Crisp hard-edged cel bands, white blade outline, icy-blue fuller,       */
/*    metallic cel gold guard/pommel, angular Voronoi fracture shatter!       */
/* ========================================================================== */
function buildSwordMaterial({ isInstanced, isGiant, defaultColors, defaultBladeGlow }) {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uMaterialize: uniform(1),
    uShatter: uniform(0),
    uHitGlow: uniform(0),
    uBladeGlow: uniform(defaultBladeGlow),
    uOpacity: uniform(1),
    uColorBladeDeep: uniform(new Color(defaultColors.bladeDeep)),
    uColorBladeMid: uniform(new Color(defaultColors.bladeMid)),
    uColorBladeLight: uniform(new Color(defaultColors.bladeLight)),
    uColorEdgeWhite: uniform(new Color(defaultColors.edgeWhite)),
    uColorGoldDeep: uniform(new Color(defaultColors.goldDeep)),
    uColorGoldMid: uniform(new Color(defaultColors.goldMid)),
    uColorGoldHot: uniform(new Color(defaultColors.goldHot))
  });

  const aPart = attribute('aPart', 'float');
  const aBladeUV = attribute('aBladeUV', 'vec2');
  const aSwordData = isInstanced ? attribute('aSwordData', 'vec4') : null;

  const pfx = isGiant ? 'vGiantSword' : 'vSpecSword';
  const vWorldPos = varyingProperty('vec3', `${pfx}WorldPos`);
  const vWorldNormal = varyingProperty('vec3', `${pfx}WorldNormal`);
  const vLocalPos = varyingProperty('vec3', `${pfx}LocalPos`);
  const vPart = varyingProperty('float', `${pfx}Part`);
  const vBladeUV = varyingProperty('vec2', `${pfx}BladeUV`);
  const vSwordData = varyingProperty('vec4', `${pfx}Data`);

  const vert = Fn((_, builder) => {
    const swordData = isInstanced
      ? aSwordData
      : vec4(u.uMaterialize, u.uShatter, u.uHitGlow, float(0.37));

    vPart.assign(aPart);
    vBladeUV.assign(aBladeUV);
    vLocalPos.assign(positionGeometry);
    vSwordData.assign(swordData);

    const pos = positionGeometry.toVar();
    // Subtle crystal burst expansion right as shards split apart in shatter
    const sh = swordData.y;
    If(sh.greaterThan(0.01).and(aPart.lessThan(0.5)), () => {
      pos.addAssign(normalGeometry.mul(sh.mul(sh).mul(0.08)));
    });

    const instMat = isInstanced ? getInstanceMatrix(builder) : null;
    const worldMat = instMat ? modelWorldMatrix.mul(instMat) : modelWorldMatrix;
    const wp = worldMat.mul(vec4(pos, 1.0));
    vWorldNormal.assign(worldMat.mul(vec4(normalGeometry, 0.0)).xyz);
    vWorldPos.assign(wp.xyz);

    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    const matProg = vSwordData.x;
    const shatter = vSwordData.y;
    const hitGlow = vSwordData.z;
    const seed = vSwordData.w;

    If(matProg.lessThanEqual(0.005).or(u.uOpacity.lessThanEqual(0.005)), () => {
      Discard();
    });

    // ---- 1. Materialize sweep from hilt (by=1.36) down to blade tip (by=0.0) ----
    const normH = clamp(vBladeUV.y.div(1.42), 0.0, 1.0);
    const wipeFront = float(1.05).sub(matProg.mul(1.18));
    If(normH.lessThan(wipeFront), () => {
      Discard();
    });
    const matFlash = float(1.0)
      .sub(smoothstep(wipeFront, wipeFront.add(0.14), normH))
      .mul(float(1.0).sub(smoothstep(0.88, 1.0, matProg)));

    // ---- 2. Angular Voronoi crystal shatter & fracture cracks ----
    const crackGlow = float(0.0).toVar();
    If(shatter.greaterThan(0.004), () => {
      const shCoord = isGiant
        ? vec2(vLocalPos.x.mul(2.4).add(vLocalPos.z.mul(1.4)), vLocalPos.y.mul(1.55))
        : vec2(vLocalPos.x.mul(5.2).add(vLocalPos.z.mul(3.0)), vLocalPos.y.mul(2.8));
      const vor = voronoiCracks(shCoord.add(vec2(seed.mul(13.7), seed.mul(7.3))));

      // Shatter climbs from lower blade up to hilt/pommel!
      const heightBias = clamp(vLocalPos.y.div(isGiant ? 4.8 : 2.3), 0.0, 1.0);
      const localSh = shatter.mul(1.48).sub(heightBias.mul(0.45));

      // First: jagged dark & glowing fracture fissures open across the blade
      const crackMask = float(1.0).sub(smoothstep(0.03, 0.11, vor.y));
      const openCrack = smoothstep(0.08, 0.36, localSh).mul(crackMask);

      // Second: crystal cells dissolve away cleanly in angular chunks
      const cellThresh = vor.z.mul(0.72).add(heightBias.mul(0.28));
      If(localSh.greaterThan(cellThresh.add(0.12)), () => {
        Discard();
      });
      // Dark split fissure right along fracture lines before full breakup
      If(openCrack.greaterThan(0.65).and(localSh.greaterThan(0.24)).and(vPart.lessThan(0.5)), () => {
        Discard();
      });

      // Blazing cyan-white energy lip along shattering chunk borders
      const rimBreak = smoothstep(cellThresh.sub(0.16), cellThresh.add(0.10), localSh);
      crackGlow.assign(max(openCrack.mul(0.75), rimBreak.mul(0.92)));
    });

    // ---- 3. Crisp Anime / Cel Shading ----
    const N = safeNorm(vWorldNormal);
    const V = safeNorm(cameraPosition.sub(vWorldPos));
    const L = safeNorm(vec3(0.42, 0.78, 0.58));
    const ndl = dot(N, L).mul(0.5).add(0.5);
    const ndv = clamp(abs(dot(N, V)), 0.0, 1.0);
    const fres = float(1.0).sub(ndv);

    const col = vec3(0.0).toVar();
    const bx = clamp(vBladeUV.x, 0.0, 1.0);
    const by = clamp(vBladeUV.y, 0.0, 1.5);

    If(vPart.lessThan(0.5), () => {
      // === SPECTRAL CYAN-WHITE ANIME ENERGY BLADE ===
      const band1 = smoothstep(0.36, 0.44, ndl);
      const band2 = smoothstep(0.70, 0.78, ndl);
      const baseBlade0 = mix(u.uColorBladeDeep, u.uColorBladeMid, band1);
      const baseBlade1 = mix(baseBlade0, u.uColorBladeLight, band2.mul(0.48));

      // Clear central fuller groove (bx = 0.0..0.30) + crisp thin white-cyan central spine line!
      const inBladeBody = smoothstep(0.13, 0.20, by).mul(float(1.0).sub(smoothstep(0.93, 0.99, by)));
      const fullerGroove = float(1.0).sub(smoothstep(0.18, 0.34, bx)).mul(inBladeBody);
      const fullerSpine = float(1.0).sub(smoothstep(0.04, 0.13, bx)).mul(inBladeBody);
      const baseBlade2 = mix(baseBlade1, u.uColorBladeDeep.mul(0.72), fullerGroove.mul(0.55));
      let baseBlade = mix(baseBlade2, u.uColorEdgeWhite.mul(1.06), fullerSpine.mul(0.72));

      if (isGiant) {
        const vWave = sin(
          vLocalPos.y.mul(4.2).sub(u.uShotTime.mul(5.0)).add(sin(vLocalPos.x.mul(8.0)).mul(1.4))
        );
        const vein = smoothstep(0.88, 0.97, abs(vWave)).mul(float(1.0).sub(fullerGroove.mul(0.5)));
        baseBlade = mix(baseBlade, u.uColorBladeLight, vein.mul(0.30));
      }

      // CRISP THIN WHITE ANIME OUTLINE along cutting edges + blade tip + grazing rim!
      const edgeLine = smoothstep(0.76, 0.88, bx);
      const tipLine = float(1.0).sub(smoothstep(0.02, 0.11, by));
      const rimLine = smoothstep(0.74, 0.88, fres);
      const outline = clamp(max(max(edgeLine, tipLine), rimLine.mul(0.68)), 0.0, 1.0);

      const bladeCol = mix(baseBlade.mul(0.84), u.uColorEdgeWhite.mul(1.16), outline)
        .add(u.uColorBladeLight.mul(hitGlow.mul(0.24).add(matFlash.mul(0.30)).add(crackGlow.mul(0.50))))
        .mul(u.uBladeGlow)
        .mul(u.uGlobalGlow);
      col.assign(bladeCol);
    })
      .ElseIf(vPart.lessThan(1.5), () => {
        // === METALLIC CEL-SHADED GOLD CROSS-GUARD, V-COLLAR & POMMEL ===
        const gBand1 = smoothstep(0.32, 0.40, ndl);
        const gBand2 = smoothstep(0.68, 0.75, ndl);
        const gold0 = mix(u.uColorGoldDeep, u.uColorGoldMid, gBand1);
        const gold1 = mix(gold0, u.uColorGoldHot, gBand2.mul(0.86));

        const H = safeNorm(L.add(V));
        const spec = smoothstep(0.84, 0.90, clamp(dot(N, H), 0.0, 1.0));
        const gRim = smoothstep(0.66, 0.82, fres);
        const edgeBevel = smoothstep(0.80, 0.93, bx);
        const gold2 = mix(
          gold1,
          u.uColorGoldHot.mul(1.20),
          clamp(spec.mul(0.80).add(gRim.mul(0.52)).add(edgeBevel.mul(0.44)), 0.0, 1.0)
        );
        const gold3 = gold2.add(
          u.uColorGoldHot.mul(matFlash.mul(0.42).add(hitGlow.mul(0.18)).add(crackGlow.mul(0.32)))
        );
        col.assign(gold3.mul(float(0.98).add(u.uBladeGlow.mul(0.14))).mul(u.uGlobalGlow));
      })
      .Else(() => {
        // === GIANT SWORD CYAN GUARD DIAMOND GEM & SLEEK CEL CYAN GRIP ===
        If(by.lessThan(1.055), () => {
          const gemCore = float(1.0).sub(smoothstep(0.25, 0.88, bx));
          col.assign(
            mix(u.uColorBladeMid, u.uColorEdgeWhite.mul(1.15), float(0.30).add(gemCore.mul(0.62)))
              .mul(u.uBladeGlow)
              .mul(u.uGlobalGlow)
          );
        }).Else(() => {
          const ringGroove = smoothstep(0.80, 0.93, abs(sin(vLocalPos.y.mul(16.0))));
          const gripCol = mix(u.uColorBladeMid.mul(0.84), u.uColorBladeDeep.mul(0.86), ringGroove.mul(0.45));
          const gRim = smoothstep(0.64, 0.82, fres);
          col.assign(
            mix(gripCol, u.uColorEdgeWhite.mul(1.06), gRim.mul(0.72))
              .mul(u.uBladeGlow)
              .mul(u.uGlobalGlow)
          );
        });
        col.addAssign(u.uColorBladeLight.mul(crackGlow.mul(0.38)));
      });

    // Crisp anime HDR cap: body stays rich cyan below bloom, thin white edge + gold catch sparkle!
    return vec4(softCapHDR(col, float(isGiant ? 1.08 : 1.04), float(2.0)), u.uOpacity);
  });

  const mat = createVfxNodeMaterial({
    transparent: false,
    depthWrite: true,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = isGiant ? 'BladesGiantSword' : 'BladesSpectralSword';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

export function createSpectralSwordMaterial() {
  return buildSwordMaterial({
    isInstanced: true,
    isGiant: false,
    defaultBladeGlow: 1.08,
    defaultColors: {
      bladeDeep: '#0b4f9e',
      bladeMid: '#2ce2ff',
      bladeLight: '#9ef8ff',
      edgeWhite: '#ecffff',
      goldDeep: '#6e4412',
      goldMid: '#dfa22c',
      goldHot: '#fff0a6'
    }
  });
}

export function createGiantSwordMaterial() {
  return buildSwordMaterial({
    isInstanced: false,
    isGiant: true,
    defaultBladeGlow: 1.12,
    defaultColors: {
      bladeDeep: '#0d58ac',
      bladeMid: '#36ecff',
      bladeLight: '#aefbff',
      edgeWhite: '#f2ffff',
      goldDeep: '#6e4412',
      goldMid: '#e5aa32',
      goldHot: '#fff3b4'
    }
  });
}

/* ========================================================================== */
/* 2. Golden 6-Point Hexagram / Star Sigil Flash in Rune Circle     */
/* ========================================================================== */
export function createHexagramSigilMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(0),
    uColorGoldHot: uniform(new Color('#fff3b0')),
    uColorGoldMid: uniform(new Color('#f2ae30'))
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const p = uv().sub(0.5).mul(2.0); // [-1..1]
    const r = length(p);
    If(r.greaterThan(0.98), () => {
      Discard();
    });

    // Two interlocking sharp triangles
    const dTriA = abs(sdEqTri(p, float(0.54)));
    const dTriB = abs(sdEqTri(vec2(p.x, p.y.negate()), float(0.54)));

    // Inner smaller inverted star accent + central vertical diamond spear
    const dInnerA = abs(sdEqTri(p, float(0.34)));
    const dSpine = sdSegment(p, vec2(0.0, -0.58), vec2(0.0, 0.58));
    const dCross = sdSegment(p, vec2(-0.50, 0.0), vec2(0.50, 0.0));

    // Framing crisp golden ring right at star tips
    const dRing = abs(r.sub(0.64));
    const dOuter = abs(r.sub(0.74));

    const dStar = min(dTriA, dTriB);
    const dMin = min(dStar, min(dInnerA.mul(1.15), min(dSpine.mul(1.1), dCross.mul(1.35))));

    // Crisp hard-edged anime line + tight Gaussian glow using d*d
    const coreLine = float(1.0)
      .sub(smoothstep(0.009, 0.028, dStar))
      .mul(1.15)
      .add(float(1.0).sub(smoothstep(0.007, 0.022, dInnerA)).mul(0.72))
      .add(float(1.0).sub(smoothstep(0.007, 0.022, dSpine)).mul(0.95))
      .add(float(1.0).sub(smoothstep(0.006, 0.018, dCross)).mul(0.55))
      .add(float(1.0).sub(smoothstep(0.006, 0.020, dRing)).mul(0.65))
      .add(float(1.0).sub(smoothstep(0.004, 0.014, dOuter)).mul(0.42));

    const glowHalo = exp(dStar.mul(dStar).negate().mul(150.0))
      .mul(0.55)
      .add(exp(dMin.mul(dMin).negate().mul(90.0)).mul(0.25))
      .add(exp(r.mul(r).negate().mul(9.5)).mul(0.22));

    const pulse = float(0.92).add(sin(u.uShotTime.mul(7.5)).mul(0.08));
    const col = u.uColorGoldMid
      .mul(glowHalo)
      .add(u.uColorGoldHot.mul(coreLine))
      .mul(pulse)
      .mul(u.uIntensity)
      .mul(u.uGlobalGlow);

    If(max(col.r, max(col.g, col.b)).lessThan(0.004), () => {
      Discard();
    });
    return vec4(softCapHDR(col, float(0.96), float(2.2)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'BladesHexagramSigil';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 3. Cyan Lock-On Target Marks under the 3 Dummies                 */
/*    Crisp flat-cel anime segmented ring + 4 outward diamond arrowheads      */
/* ========================================================================== */
export function createLockOnReticleMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uFlash: uniform(0),
    uColorCyan: uniform(new Color('#36eeff')),
    uColorWhite: uniform(new Color('#e8ffff'))
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.005), () => {
      Discard();
    });

    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    If(r.greaterThan(0.98), () => {
      Discard();
    });

    // Slow crisp anime reticle rotation
    const rot = u.uShotTime.mul(0.72);
    const cs = cos(rot);
    const sn = sin(rot);
    const q = vec2(p.x.mul(cs).sub(p.y.mul(sn)), p.x.mul(sn).add(p.y.mul(cs)));
    const ang = atan(q.y, q.x);

    // 4-fold symmetric angular coordinate around cardinal directions (0, pi/2, pi, -pi/2)
    const sector = glslMod(ang.add(0.785398), float(1.570796)).sub(0.785398);
    const aAbs = abs(sector);

    // 1. Crisp segmented anime ring (gaps around the 4 cardinal arrowheads)
    const dRing = abs(r.sub(0.52));
    const ringBand = float(1.0).sub(smoothstep(0.034, 0.056, dRing));
    const ringGap = smoothstep(0.14, 0.20, aAbs);
    const ringMask = ringBand.mul(ringGap);

    // 2. Four sharp outward diamond/chevron arrowheads at 0, 90, 180, 270 deg
    const rp = vec2(r.mul(cos(aAbs)), r.mul(sin(aAbs)));
    const dDia = abs(rp.x.sub(0.68)).div(0.24).add(abs(rp.y).div(0.095));
    const arrowMask = float(1.0).sub(smoothstep(0.90, 1.06, dDia));

    // 3. Subtle thin inner target ring
    const innerRing = float(1.0).sub(smoothstep(0.010, 0.022, abs(r.sub(0.34)))).mul(0.55);

    const shape = clamp(max(max(ringMask, arrowMask), innerRing), 0.0, 1.0);
    If(shape.lessThan(0.02), () => {
      Discard();
    });

    // Crisp cel outline: white-cyan inner spine, vivid cyan body!
    const innerCore = max(
      float(1.0).sub(smoothstep(0.012, 0.026, dRing)).mul(ringGap),
      float(1.0).sub(smoothstep(0.45, 0.68, dDia))
    );
    const col = mix(u.uColorCyan, u.uColorWhite, clamp(innerCore.mul(0.58).add(u.uFlash.mul(0.55)), 0.0, 1.0))
      .mul(float(1.02).add(u.uFlash.mul(0.42)))
      .mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(1.12), float(1.8)), shape.mul(u.uOpacity));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'BladesLockOnReticle';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 4. Swirling Cyan Halo Ring Ribbons wrapping the Sword Halo       */
/* ========================================================================== */
export function createHaloRibbonsMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(0),
    uSpinPhase: uniform(0),
    uColorDeep: uniform(new Color('#0e78c8')),
    uColorMid: uniform(new Color('#36eaff')),
    uColorCore: uniform(new Color('#e6ffff'))
  });

  const vBandData = varying(attribute('aBandData', 'vec4'), 'vHaloBandData');

  const frag = Fn(() => {
    If(u.uIntensity.lessThanEqual(0.004), () => {
      Discard();
    });

    const id = vBandData.x;
    const spd = vBandData.y;
    const fUv = uv();

    // Flowing cel-shaded anime slash ribbons racing around the ring
    const uCoord = fract(fUv.x.sub(u.uSpinPhase.mul(spd).mul(0.24)).add(id.mul(0.29)));
    const vy = abs(fUv.y.sub(0.5)).mul(2.0); // 0 center -> 1 ribbon edge

    // Tapered sharp anime speed-arcs along the circumference
    const arc1 = smoothstep(0.05, 0.20, uCoord).mul(float(1.0).sub(smoothstep(0.55, 0.94, uCoord)));
    const u2 = fract(uCoord.add(0.52));
    const arc2 = smoothstep(0.02, 0.14, u2).mul(float(1.0).sub(smoothstep(0.32, 0.72, u2)));
    const streak = select(
      id.lessThan(0.5),
      float(0.45).add(max(arc1, arc2).mul(0.55)),
      max(arc1, arc2.mul(0.78))
    );

    // Crisp anime ribbon cross-section (hard-edged cel cyan body + thin white center line)
    const widthMod = float(0.35).add(streak.mul(0.65));
    const edgeMask = float(1.0).sub(smoothstep(widthMod.mul(0.72), widthMod, vy));
    const coreLine = float(1.0).sub(smoothstep(widthMod.mul(0.18), widthMod.mul(0.42), vy));

    const alpha = edgeMask.mul(streak).mul(u.uIntensity);
    If(alpha.lessThan(0.02), () => {
      Discard();
    });

    const col0 = mix(u.uColorDeep, u.uColorMid, smoothstep(0.22, 0.62, edgeMask));
    const col = mix(col0, u.uColorCore.mul(1.12), coreLine.mul(0.78))
      .mul(select(id.lessThan(0.5), float(1.02), float(0.90)))
      .mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(1.04), float(2.0)), clamp(alpha.mul(0.72), 0.0, 0.76));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'BladesHaloRibbons';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 5. Instanced Volley Motion Streak Trails behind Diving Blades    */
/* ========================================================================== */
export function createVolleyStreakMaterial() {
  const u = sharedUniforms({
    uColorCyan: uniform(new Color('#26dcff')),
    uColorWhite: uniform(new Color('#e8ffff'))
  });

  const vData = varying(attribute('aStreakData', 'vec4'), 'vVolleyStreakData');

  const frag = Fn(() => {
    const alpha = vData.x;
    If(alpha.lessThanEqual(0.005), () => {
      Discard();
    });

    const fUv = uv();
    const xDist = abs(fUv.x.sub(0.5)).mul(2.0); // 0 center -> 1 edge
    const yFade = smoothstep(0.0, 0.14, fUv.y).mul(float(1.0).sub(smoothstep(0.22, 1.0, fUv.y)));
    const width = mix(float(0.85), float(0.18), fUv.y);

    const body = float(1.0).sub(smoothstep(width.mul(0.55), width, xDist));
    const core = float(1.0).sub(smoothstep(width.mul(0.12), width.mul(0.38), xDist));

    const m = body.mul(yFade).mul(alpha);
    If(m.lessThan(0.015), () => {
      Discard();
    });

    const col = mix(u.uColorCyan, u.uColorWhite, core.mul(0.36))
      .mul(m)
      .mul(vData.y)
      .mul(0.24)
      .mul(u.uGlobalGlow);
    return vec4(softCapHDR(col, float(0.64), float(2.2)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'BladesVolleyStreak';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 6. Crisp Anime 4/8-Point Star Impact Flashes    */
/* ========================================================================== */
export function createImpactStarMaterial() {
  const u = sharedUniforms({
    uColorDeep: uniform(new Color('#1488e6')),
    uColorCyan: uniform(new Color('#4af2ff')),
    uColorWhite: uniform(new Color('#f2ffff'))
  });

  const vData = varying(attribute('aStarData', 'vec4'), 'vImpactStarData');

  const frag = Fn(() => {
    const alpha = vData.x;
    If(alpha.lessThanEqual(0.006), () => {
      Discard();
    });

    const fx = uv().x; // 0 center -> 0.22 shoulder -> 1.0 needle tip
    const tipFade = float(1.0).sub(smoothstep(0.76, 1.0, fx));
    const coreStep = float(1.0).sub(smoothstep(0.22, 0.42, fx));
    const col0 = mix(u.uColorCyan.mul(0.95), u.uColorWhite.mul(1.18), coreStep);
    const col = mix(col0, u.uColorDeep, smoothstep(0.68, 0.96, fx).mul(0.34))
      .mul(vData.y)
      .mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(1.12), float(2.0)), clamp(tipFade.mul(alpha), 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'BladesImpactStar';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 7. Graphic Cyan Volley Floor Shockwave Rings                     */
/* ========================================================================== */
export function createImpactFloorRingMaterial() {
  const u = sharedUniforms({
    uColorCyan: uniform(new Color('#36e8ff')),
    uColorWhite: uniform(new Color('#ebffff'))
  });

  const vData = varying(attribute('aRingData', 'vec4'), 'vImpactRingData');

  const frag = Fn(() => {
    const prog = vData.x;
    const alpha = vData.y;
    If(alpha.lessThanEqual(0.006), () => {
      Discard();
    });

    const p = uv().sub(0.5).mul(2.0);
    const r = length(p);
    If(r.greaterThan(0.99), () => {
      Discard();
    });

    const ang = atan(p.y, p.x);
    const jagged = sin(ang.mul(8.0).add(vData.z.mul(6.28))).mul(0.04);

    const rLead = mix(float(0.18), float(0.88), prog).add(jagged);
    const d1 = abs(r.sub(rLead));
    const w1 = mix(float(0.11), float(0.045), prog);

    const rEcho = rLead.mul(0.68);
    const d2 = abs(r.sub(rEcho));

    const ring1 = float(1.0).sub(smoothstep(w1.mul(0.45), w1, d1));
    const ring2 = float(1.0)
      .sub(smoothstep(0.014, 0.032, d2))
      .mul(0.65)
      .mul(float(1.0).sub(prog));
    const shape = clamp(max(ring1, ring2), 0.0, 1.0);
    If(shape.lessThan(0.02), () => {
      Discard();
    });

    const core = float(1.0).sub(smoothstep(w1.mul(0.14), w1.mul(0.42), d1));
    const col = mix(u.uColorCyan, u.uColorWhite.mul(1.12), core.mul(0.72)).mul(u.uGlobalGlow);
    return vec4(softCapHDR(col, float(1.10), float(1.8)), shape.mul(alpha));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'BladesImpactFloorRing';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 8. Vertical Anime Speed-Lines flanking the Giant Sword Drop      */
/* ========================================================================== */
export function createVerticalSpeedLinesMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uColorCyan: uniform(new Color('#36e8ff')),
    uColorWhite: uniform(new Color('#f0ffff'))
  });

  const aUv = attribute('uv', 'vec2');
  const aLineA = attribute('aLineA', 'vec4'); // (x, z, width, height)
  const aLineB = attribute('aLineB', 'vec4'); // (yBottom, phase, speed, intensity)

  const vUv = varyingProperty('vec2', 'vSpeedLineUv');
  const vPhase = varyingProperty('float', 'vSpeedLinePhase');
  const vSpeed = varyingProperty('float', 'vSpeedLineSpeed');
  const vInten = varyingProperty('float', 'vSpeedLineInten');

  const vert = Fn(() => {
    vUv.assign(aUv);
    vPhase.assign(aLineB.y);
    vSpeed.assign(aLineB.z);
    vInten.assign(aLineB.w);

    const yPos = aLineB.x.add(positionGeometry.y.mul(aLineA.w));
    const baseW = modelWorldMatrix.mul(vec4(aLineA.x, yPos, aLineA.y, 1.0)).xyz;
    const toCamRaw = cameraPosition.sub(baseW);
    const fwd = safeNorm(vec3(toCamRaw.x, 0.0, toCamRaw.z));
    const right = safeNorm(cross(vec3(0.0, 1.0, 0.0), fwd));

    const worldPos = baseW.add(right.mul(positionGeometry.x.mul(aLineA.z)));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1.0));
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.005), () => {
      Discard();
    });

    const xDist = abs(vUv.x.sub(0.5)).mul(2.0);
    const core = float(1.0).sub(smoothstep(0.18, 0.55, xDist));
    const edge = float(1.0).sub(smoothstep(0.45, 0.95, xDist));

    // Fast downward anime drop dashes
    const vFade = smoothstep(0.0, 0.14, vUv.y).mul(float(1.0).sub(smoothstep(0.84, 1.0, vUv.y)));
    const dash = float(0.55).add(
      smoothstep(0.25, 0.45, fract(vUv.y.mul(2.2).add(u.uShotTime.mul(vSpeed)).add(vPhase))).mul(0.45)
    );

    const m = edge.mul(vFade).mul(dash).mul(u.uOpacity).mul(vInten);
    If(m.lessThan(0.02), () => {
      Discard();
    });

    const col = mix(u.uColorCyan, u.uColorWhite.mul(1.15), core.mul(0.78))
      .mul(m)
      .mul(u.uGlobalGlow);
    return vec4(softCapHDR(col, float(1.08), float(1.8)), 1.0);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'BladesVerticalSpeedLines';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 9. Giant Sword Impact Hemispherical Light Dome  */
/*    Crisp anime cel Fresnel rim arch -> fractures into sleek curved arcs    */
/* ========================================================================== */
export function createLightDomeMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0),
    uFracture: uniform(0),
    uColorDeep: uniform(new Color('#148ee8')),
    uColorCyan: uniform(new Color('#58f4ff')),
    uColorWhite: uniform(new Color('#efffff'))
  });

  // Match legacy GLSL `vWorldNormal = mat3(modelMatrix) * normal` 1:1 (dome uses non-uniform Y scale)
  const vWorldPos = varying(modelWorldMatrix.mul(vec4(positionGeometry, 1.0)).xyz, 'vDomeWorldPos');
  const vWorldNormal = varying(
    modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz,
    'vDomeWorldNormal'
  );

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.005), () => {
      Discard();
    });

    const fUv = uv();
    const N = safeNorm(vWorldNormal);
    const V = safeNorm(cameraPosition.sub(vWorldPos));
    const ndv = clamp(dot(N, V), 0.0, 1.0);
    const fres = float(1.0).sub(ndv);

    // Hard-edged anime Fresnel cel rim arch
    const rimOuter = smoothstep(0.56, 0.70, fres).toVar();
    const rimCore = smoothstep(0.74, 0.86, fres);
    const baseRim = float(1.0).sub(smoothstep(0.02, 0.14, fUv.y)).mul(0.55);
    const innerWash = smoothstep(0.28, 0.62, fres)
      .mul(0.12)
      .mul(float(1.0).sub(u.uFracture.mul(0.85)));

    // Fracture dissolve into crisp curved anime slash-arcs!
    const fracMask = float(1.0).toVar();
    If(u.uFracture.greaterThan(0.01), () => {
      const slashWave = sin(fUv.x.mul(18.8495).add(fUv.y.mul(5.2)).sub(u.uShotTime.mul(2.5)))
        .mul(0.5)
        .add(0.5);
      const heightCut = sin(fUv.y.mul(12.0).add(fUv.x.mul(6.283))).mul(0.5).add(0.5);
      const pattern = mix(slashWave, heightCut, 0.42);
      const cutThresh = u.uFracture.mul(0.86);
      fracMask.assign(smoothstep(cutThresh, cutThresh.add(0.08), pattern));
      rimOuter.assign(
        smoothstep(
          float(0.62).add(u.uFracture.mul(0.14)),
          float(0.74).add(u.uFracture.mul(0.12)),
          fres
        )
      );
    });

    const alpha = clamp(max(rimOuter.mul(0.94), max(baseRim.mul(0.65), innerWash)), 0.0, 1.0)
      .mul(fracMask)
      .mul(u.uOpacity);
    If(alpha.lessThan(0.018), () => {
      Discard();
    });

    const col0 = mix(u.uColorDeep, u.uColorCyan.mul(0.98), smoothstep(0.32, 0.66, fres));
    const col = mix(
      col0,
      u.uColorWhite.mul(1.16),
      clamp(rimCore.mul(0.84).add(baseRim.mul(0.35)), 0.0, 1.0)
    ).mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(1.10), float(2.0)), alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'BladesLightDome';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 10. 3D Jagged Anime Radial Slash Spikes   */
/*     Closed 3D diamond blades -> FrontSide ONLY!                            */
/* ========================================================================== */
export function createRadialSlashSpikesMaterial() {
  const u = sharedUniforms({
    uExtend: uniform(0),
    uOpacity: uniform(0),
    uDissolve: uniform(0),
    uColorDeep: uniform(new Color('#148ee8')),
    uColorCyan: uniform(new Color('#58f4ff')),
    uColorWhite: uniform(new Color('#f2ffff'))
  });

  const posFn = Fn(() => {
    const seed = uv().y;
    const s = clamp(u.uExtend.mul(float(0.85).add(seed.mul(0.30))), 0.0, 1.15);
    return positionGeometry.mul(s);
  });

  const frag = Fn(() => {
    If(u.uOpacity.lessThanEqual(0.005), () => {
      Discard();
    });

    const fUv = uv();
    const axial = fUv.x; // 0 base -> 1 razor tip
    const seed = fUv.y;

    // Base-to-tip anime slash dissolve so spikes fly outward cleanly as floating needle shards
    const cut = u.uDissolve.mul(float(0.88).add(seed.mul(0.24)));
    If(axial.lessThan(cut), () => {
      Discard();
    });

    const alpha = smoothstep(cut, cut.add(0.08), axial)
      .mul(float(1.0).sub(smoothstep(0.86, 1.0, axial)))
      .mul(u.uOpacity);
    If(alpha.lessThan(0.02), () => {
      Discard();
    });

    // Hard-edged anime 2-band cel spike: crisp cyan-white base -> deep saturated cyan razor tips!
    const coreStep = float(1.0).sub(smoothstep(0.24, 0.48, axial));
    const col0 = mix(u.uColorCyan.mul(0.96), u.uColorWhite.mul(1.18), coreStep);
    const col = mix(col0, u.uColorDeep, smoothstep(0.72, 0.98, axial).mul(0.34)).mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(1.12), float(2.0)), alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'BladesRadialSlashSpikes';
  mat.positionNode = posFn();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 11. Scalloped Anime Floor Shockwave, Slash-Wave Crescents & Ground Ring    */
/*     Graphic turquoise/cyan scalloped petal wave!           */
/* ========================================================================== */
export function createScallopedShockwaveMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uWaveR: uniform(0),
    uQuadHalf: uniform(9.0),
    uWaveAlpha: uniform(0),
    uInnerAlpha: uniform(0),
    uShatterFlash: uniform(0),
    uColorDark: uniform(new Color('#051428')),
    uColorMid: uniform(new Color('#14a8e8')),
    uColorBright: uniform(new Color('#5ef4ff')),
    uColorWhite: uniform(new Color('#ebffff'))
  });

  const frag = Fn(() => {
    If(
      u.uWaveAlpha
        .lessThanEqual(0.004)
        .and(u.uInnerAlpha.lessThanEqual(0.004))
        .and(u.uShatterFlash.lessThanEqual(0.004)),
      () => {
        Discard();
      }
    );

    const p = uv().sub(0.5).mul(2.0).mul(u.uQuadHalf); // world-local XZ in metres!
    const r = length(p);
    If(r.greaterThan(u.uQuadHalf.mul(0.99)), () => {
      Discard();
    });

    const ang = atan(p.y, p.x);

    const finalCol = vec3(0.0).toVar();
    const finalAlpha = float(0.0).toVar();

    // ---- LAYER A: 12-Lobe Scalloped Anime Slash-Wave Crescent Ring ----
    If(u.uWaveAlpha.greaterThan(0.005).and(u.uWaveR.greaterThan(0.4)), () => {
      const rOut = u.uWaveR;
      const sLobe = abs(sin(ang.mul(5.0).add(0.30)));
      const oneMinusS = float(1.0).sub(sLobe);
      const lobeSmooth = float(1.0).sub(oneMinusS.mul(oneMinusS));

      const sLobeMid = abs(sin(ang.mul(5.0).add(0.50)));
      const oneMinusM = float(1.0).sub(sLobeMid);
      const lobeMid = float(1.0).sub(oneMinusM.mul(oneMinusM));

      const thickFrac = mix(float(0.36), float(0.25), clamp(rOut.sub(2.5).div(6.0), 0.0, 1.0));
      const rInBright = rOut.mul(float(1.0).sub(thickFrac.mul(float(0.24).add(lobeSmooth.mul(0.76)))));
      const rInMid = rOut.mul(float(1.0).sub(thickFrac.mul(float(0.56).add(lobeMid.mul(0.62)))));
      const rInDark = rOut.mul(float(1.0).sub(thickFrac.mul(float(0.86).add(lobeSmooth.mul(0.48)))));

      // Hard-edged anime cel step masks!
      const outerClip = float(1.0).sub(smoothstep(rOut.sub(0.10), rOut.add(0.05), r));
      const brightBand = smoothstep(rInBright.sub(0.06), rInBright.add(0.06), r).mul(outerClip);
      const midBand = smoothstep(rInMid.sub(0.07), rInMid.add(0.07), r).mul(outerClip);
      const darkNotch = smoothstep(rInDark.sub(0.08), rInDark.add(0.08), r)
        .mul(float(1.0).sub(brightBand))
        .mul(outerClip);

      const dLead = abs(r.sub(rOut.sub(0.06)));
      const leadRim = float(1.0).sub(smoothstep(0.03, 0.10, dLead)).mul(outerClip);

      // Secondary bold turquoise ground ring right on the rune circle perimeter
      const runeRingR = min(rOut.mul(0.78), float(4.92));
      const dRuneRing = abs(r.sub(runeRingR));
      const runeRing = float(1.0)
        .sub(smoothstep(0.10, 0.34, dRuneRing))
        .mul(smoothstep(2.2, 3.6, rOut))
        .mul(float(1.0).sub(smoothstep(6.2, 8.2, rOut)));

      const waveCol = u.uColorDark.toVar();
      const waveA = darkNotch.mul(0.84).toVar();

      If(midBand.greaterThan(0.01), () => {
        waveCol.assign(mix(waveCol, u.uColorMid.mul(0.95), midBand));
        waveA.assign(max(waveA, midBand.mul(0.92)));
      });
      If(brightBand.greaterThan(0.01), () => {
        waveCol.assign(mix(waveCol, u.uColorBright.mul(0.98), brightBand));
        waveA.assign(max(waveA, brightBand.mul(0.95)));
      });
      If(leadRim.greaterThan(0.01), () => {
        waveCol.assign(mix(waveCol, u.uColorWhite.mul(1.12), leadRim.mul(0.78)));
        waveA.assign(max(waveA, leadRim.mul(0.98)));
      });
      If(runeRing.greaterThan(0.01), () => {
        waveCol.assign(mix(waveCol, u.uColorBright.mul(1.08), runeRing.mul(0.90)));
        waveA.assign(max(waveA, runeRing.mul(0.94)));
      });

      finalCol.assign(waveCol);
      finalAlpha.assign(waveA.mul(u.uWaveAlpha));
    });

    // ---- LAYER B: Inner Cyan Ground Ring, Impact Core & Radial Floor Slash Beams ----
    If(u.uInnerAlpha.greaterThan(0.005).or(u.uShatterFlash.greaterThan(0.005)), () => {
      const ray1 = smoothstep(0.68, 0.86, sin(ang.mul(14.0).add(0.4)).mul(0.5).add(0.5));
      const ray2 = smoothstep(0.76, 0.92, sin(ang.mul(22.0).sub(1.1)).mul(0.5).add(0.5));
      const rayReach = float(1.0).sub(smoothstep(1.2, 4.9, r));
      const rays = max(ray1, ray2.mul(0.75)).mul(rayReach).mul(smoothstep(0.30, 0.70, r));

      const centerCore = exp(r.mul(r).negate().mul(0.44)).mul(0.92);
      const innerRing = float(1.0).sub(smoothstep(0.07, 0.28, abs(r.sub(1.75)))).mul(0.68);

      const innerMask = clamp(rays.mul(0.74).add(centerCore).add(innerRing), 0.0, 1.0).mul(
        max(u.uInnerAlpha, u.uShatterFlash.mul(1.10))
      );
      If(innerMask.greaterThan(0.01), () => {
        const hot = clamp(
          centerCore.mul(0.78).add(rays.mul(0.34)).add(u.uShatterFlash.mul(0.40)),
          0.0,
          1.0
        );
        const inCol = mix(u.uColorBright.mul(0.96), u.uColorWhite.mul(1.14), hot.mul(0.68));
        finalCol.assign(mix(finalCol, inCol, clamp(innerMask, 0.0, 1.0)));
        finalAlpha.assign(clamp(max(finalAlpha, innerMask.mul(0.92)), 0.0, 1.0));
      });
    });

    If(finalAlpha.lessThan(0.018), () => {
      Discard();
    });
    finalCol.mulAssign(u.uGlobalGlow);
    return vec4(softCapHDR(finalCol, float(1.06), float(2.0)), finalAlpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'BladesScallopedShockwave';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 12. Analytic GPU Anime Particles (Gold/Cyan Flecks, Shards, Light Petals)  */
/*     aExtra = (gravityOrSwirl, dragOrStretch, colorMix [0=cyan, 1=gold],    */
/*               mode [0=mote/fleck, 1=impact shard, 2=release light petal])  */
/* ========================================================================== */
export function createAnimeParticlesMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uSizeScale: uniform(1),
    uOpacity: uniform(1),
    uIntensity: uniform(1.08),
    uColorCyan: uniform(new Color('#36ebff')),
    uColorWhite: uniform(new Color('#f2ffff')),
    uColorGold: uniform(new Color('#f5ae32')),
    uColorGoldHot: uniform(new Color('#fff3b0'))
  });

  const aUv = attribute('uv', 'vec2');
  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4'); // (tStart, life, size, seed)
  const aExtra = attribute('aExtra', 'vec4');   // (grav/swirl, stretch, colorMix, mode)

  const vUv = varyingProperty('vec2', 'vAnimePartUv');
  const vLifeU = varyingProperty('float', 'vAnimePartLifeU');
  const vColorMix = varyingProperty('float', 'vAnimePartColorMix');
  const vMode = varyingProperty('float', 'vAnimePartMode');
  const vSeed = varyingProperty('float', 'vAnimePartSeed');

  const vert = Fn(() => {
    const mode = aExtra.w;
    const seed = aParams.w;

    vUv.assign(aUv);
    vLifeU.assign(float(-1.0));
    vColorMix.assign(aExtra.z);
    vMode.assign(mode);
    vSeed.assign(seed);
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    const age = u.uShotTime.sub(aParams.x);
    const life = max(aParams.y, float(0.05));

    If(age.greaterThanEqual(0.0).and(age.lessThanEqual(life)), () => {
      const uLife = age.div(life);
      vLifeU.assign(uLife);

      const pos = aStart.toVar();
      const velNow = aVel.toVar();
      const stretch = max(aExtra.y, float(1.0));

      If(mode.lessThan(0.5), () => {
        // Mode 0: Rising gold summon flecks & twinkling halo/release gold-cyan motes
        const drag = float(0.45);
        const moveT = float(1.0).sub(exp(drag.negate().mul(age))).div(drag);
        const base = aStart.add(aVel.mul(moveT));
        pos.assign(
          vec3(
            base.x.add(sin(age.mul(2.8).add(seed.mul(19.0))).mul(aExtra.x)),
            base.y,
            base.z.add(cos(age.mul(2.4).add(seed.mul(13.0))).mul(aExtra.x))
          )
        );
      })
        .ElseIf(mode.lessThan(1.5), () => {
          // Mode 1: Sharp ballistic angular impact shards
          const g = aExtra.x;
          const raw = aStart.add(aVel.mul(age));
          pos.assign(
            vec3(
              raw.x,
              max(raw.y.sub(float(0.5).mul(g).mul(age).mul(age)), float(0.04)),
              raw.z
            )
          );
          velNow.assign(vec3(aVel.x, aVel.y.sub(g.mul(age)), aVel.z));
        })
        .Else(() => {
          // Mode 2: Swirling cel-shaded cyan-white glowing oval light petals drifting UP!
          const drag = float(0.85);
          const moveT = float(1.0).sub(exp(drag.negate().mul(age))).div(drag);
          const swirlSign = select(seed.greaterThan(0.5), float(1.0), float(-1.0));
          const swirlAng = age.mul(float(0.9).add(seed.mul(0.85))).mul(swirlSign);
          const disp = aVel.mul(moveT);
          const cs = cos(swirlAng);
          const sn = sin(swirlAng);
          pos.assign(
            vec3(
              aStart.x
                .add(disp.x.mul(cs).sub(disp.z.mul(sn)))
                .add(sin(age.mul(4.2).add(seed.mul(25.0))).mul(0.16)),
              aStart.y.add(disp.y).add(age.mul(float(0.55).add(seed.mul(0.55)))),
              aStart.z
                .add(disp.x.mul(sn).add(disp.z.mul(cs)))
                .add(cos(age.mul(3.7).add(seed.mul(17.0))).mul(0.16))
            )
          );
        });

      const wp = modelWorldMatrix.mul(vec4(pos, 1.0)).xyz;
      const camRight = cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz;
      const camUp = cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz;

      const grow = smoothstep(0.0, 0.10, uLife).mul(float(1.0).sub(smoothstep(0.74, 1.0, uLife)));
      const sz = aParams.z.mul(u.uSizeScale).mul(float(0.45).add(grow.mul(0.55)));

      const axisA = camRight.toVar();
      const axisB = camUp.toVar();
      const w = sz.toVar();
      const h = sz.toVar();

      If(mode.lessThan(0.5).and(stretch.greaterThan(1.2)), () => {
        // Vertical gold summon streaks
        const upAxis = vec3(0.0, 1.0, 0.0);
        axisB.assign(upAxis);
        axisA.assign(safeNorm(cross(upAxis, cameraPosition.sub(wp))));
        h.assign(sz.mul(stretch));
      })
        .ElseIf(mode.greaterThanEqual(0.5).and(mode.lessThan(1.5)), () => {
          // Velocity-aligned sharp shards
          const vDir = safeNorm(velNow);
          const toCam = safeNorm(cameraPosition.sub(wp));
          const perp = cross(vDir, toCam);
          const pLen = length(perp);
          If(pLen.greaterThan(1e-4), () => {
            axisB.assign(vDir);
            axisA.assign(perp.div(max(pLen, float(1e-4))));
          });
          h.assign(sz.mul(stretch));
        })
        .ElseIf(mode.greaterThanEqual(1.5), () => {
          // Tumbling anime oval light petals
          const spinSign = select(seed.greaterThan(0.5), float(1.0), float(-1.0));
          const spin = seed
            .mul(6.283)
            .add(age.mul(float(2.6).add(seed.mul(2.4))).mul(spinSign));
          const c = cos(spin);
          const s = sin(spin);
          axisA.assign(camRight.mul(c).add(camUp.mul(s)));
          axisB.assign(camRight.mul(s.negate()).add(camUp.mul(c)));
          const tumble = float(0.42).add(abs(cos(age.mul(3.2).add(seed.mul(11.0)))).mul(0.58));
          w.assign(sz.mul(0.58).mul(tumble));
          h.assign(sz.mul(1.48));
        });

      const finalPos = wp
        .add(axisA.mul(positionGeometry.x.mul(w)))
        .add(axisB.mul(positionGeometry.y.mul(h)));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(finalPos, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vLifeU.lessThan(0.0).or(u.uOpacity.lessThanEqual(0.005)), () => {
      Discard();
    });

    const p = vUv.sub(0.5).mul(2.0); // [-1..1]
    const fade = smoothstep(0.0, 0.10, vLifeU).mul(float(1.0).sub(smoothstep(0.68, 1.0, vLifeU)));
    const alpha = float(0.0).toVar();
    const core = float(0.0).toVar();

    If(vMode.lessThan(0.5), () => {
      // Mode 0: Crisp sparkling diamond star mote / gold summon fleck
      const d = length(p);
      const star = max(
        float(1.0).sub(smoothstep(0.18, 0.52, abs(p.x).add(abs(p.y).mul(0.55)))),
        float(1.0).sub(smoothstep(0.28, 0.92, d))
      );
      alpha.assign(star.mul(fade));
      core.assign(float(1.0).sub(smoothstep(0.08, 0.42, d)));
    })
      .ElseIf(vMode.lessThan(1.5), () => {
        // Mode 1: Hard-edged angular anime diamond shard splinter!
        const dia = abs(p.x).mul(1.15).add(abs(p.y).mul(0.85));
        alpha.assign(float(1.0).sub(smoothstep(0.72, 1.0, dia)).mul(fade));
        core.assign(float(1.0).sub(smoothstep(0.25, 0.65, dia)));
      })
      .Else(() => {
        // Mode 2: Crisp cel-shaded anime glowing oval light petal
        const taper = max(float(0.35), float(1.0).sub(p.y.mul(p.y).mul(0.48)));
        const petalD = sqrt(p.x.mul(p.x).div(taper.mul(taper)).add(p.y.mul(p.y)));
        alpha.assign(float(1.0).sub(smoothstep(0.76, 0.98, petalD)).mul(fade));
        core.assign(float(1.0).sub(smoothstep(0.32, 0.72, petalD)));
      });

    If(alpha.lessThan(0.02), () => {
      Discard();
    });

    const baseCyan = mix(u.uColorCyan.mul(0.96), u.uColorWhite.mul(1.16), core.mul(0.76));
    const baseGold = mix(u.uColorGold, u.uColorGoldHot.mul(1.18), core.mul(0.76));
    const col = mix(baseCyan, baseGold, vColorMix).mul(u.uIntensity).mul(u.uGlobalGlow);

    return vec4(softCapHDR(col, float(1.10), float(2.0)), alpha.mul(u.uOpacity));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: FrontSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'BladesAnimeParticles';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}
