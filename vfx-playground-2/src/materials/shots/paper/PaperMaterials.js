import {
  AdditiveBlending,
  Color,
  DoubleSide,
  NormalBlending,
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
  varying,
  varyingProperty,
  uv,
  positionGeometry,
  normalGeometry,
  modelWorldMatrix,
  cameraViewMatrix,
  cameraProjectionMatrix,
  cameraWorldMatrix,
  cameraPosition,
  frontFacing,
  dFdx,
  dFdy,
  float,
  vec2,
  vec3,
  vec4,
  abs,
  clamp,
  cos,
  cross,
  dot,
  exp,
  fract,
  length,
  max,
  min,
  mix,
  normalize,
  select,
  sin,
  smoothstep,
  step
} from 'three/tsl';
import { fbm3, ridged, snoise } from '../../../shaders/tsl/noise.js';
import {
  createVfxNodeMaterial,
  safeNorm,
  safeNorm2,
  safePow
} from '../../../shaders/tsl/common.js';
import { sharedUniforms } from '../../../core/FrameUniforms.js';

/**
 * Retrieve the per-instance 4x4 transform matrix node on an `InstancedMesh`
 * for custom `vertexNode` shaders (all Paper instanced meshes have <= 176
 * instances = 11.2 KB <= uniform buffer limit on both WebGPU and WebGL2).
 */
function getInstanceMatrix(builder) {
  const obj = builder.object;
  const instAttr = obj?.isInstancedMesh ? obj.instanceMatrix : null;
  if (!instAttr) return null;
  const matrixCount = Math.max(instAttr.count, 1);
  return buffer(instAttr.array, 'mat4', matrixCount).element(instanceIndex);
}

/* ========================================================================== */
/* 1. Origami Cranes & Fluttering Paper Talismans (`PaperOrigamiMaterial`)    */
/*    - Strictly non-blooming crisp matte-white paper with deep slate creases */
/*    - Vertex morph (flat talisman -> origami crane) + hinged wing flapping  */
/* ========================================================================== */
export function createOrigamiCraneMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(1),
    uRuneGoldGlow: uniform(1.0),
    uBlueGlow: uniform(0.0),
    uColorPaper: uniform(new Color('#cfd8e8')),
    uColorShadow: uniform(new Color('#586c88')),
    uColorGold: uniform(new Color('#ffca5c')),
    uColorBlue: uniform(new Color('#1f88ff'))
  });

  const aFlatPos = attribute('aFlatPos', 'vec3');
  const aWingData = attribute('aWingData', 'vec3'); // x: side (-1/0/+1), y: flapWeight (0..1), z: creaseEdge
  const aCraneAnim = attribute('aCraneAnim', 'vec4'); // x: fold (0..1), y: flapPhase, z: flapAmp, w: alpha

  const vWorldPos = varyingProperty('vec3', 'vCraneWorldPos');
  const vLocalPos = varyingProperty('vec3', 'vCraneLocalPos');
  const vNormal = varyingProperty('vec3', 'vCraneNormal');
  const vCrease = varyingProperty('float', 'vCraneCrease');
  const vAlpha = varyingProperty('float', 'vCraneAlpha');

  const vert = Fn((_, builder) => {
    const fold = clamp(aCraneAnim.x, 0.0, 1.0);
    const flapPhase = aCraneAnim.y;
    const flapAmp = aCraneAnim.z;
    vAlpha.assign(aCraneAnim.w);
    vCrease.assign(aWingData.z);

    const p = mix(aFlatPos, positionGeometry, fold).toVar();

    const side = aWingData.x;
    const wWeight = aWingData.y;
    If(abs(side).greaterThan(0.5).and(wWeight.greaterThan(0.001)), () => {
      const hingeX = side.mul(0.11);
      // Capture dx, dy as concrete locals BEFORE mutating p.x / p.y (Gotcha #25)
      const dx = p.x.sub(hingeX).toVar();
      const dy = p.y.sub(0.05).toVar();
      const beat = sin(flapPhase).add(sin(flapPhase.mul(2.0)).mul(0.18));
      const ang = beat.mul(flapAmp).mul(fold).mul(side.negate());
      const c = cos(ang);
      const s = sin(ang);
      p.x.assign(hingeX.add(dx.mul(c)).sub(dy.mul(s)));
      p.y.assign(
        float(0.05)
          .add(dx.mul(s))
          .add(dy.mul(c))
          .add(sin(flapPhase.sub(0.6)).mul(0.06).mul(wWeight).mul(wWeight).mul(fold))
      );
    });

    const flatAmt = float(1.0).sub(fold);
    If(flatAmt.greaterThan(0.01), () => {
      p.y.addAssign(sin(p.x.mul(7.0).add(flapPhase.mul(1.4))).mul(0.045).mul(flatAmt));
      p.y.addAssign(cos(p.z.mul(6.5).sub(flapPhase.mul(1.1))).mul(0.035).mul(flatAmt));
    });

    vLocalPos.assign(p);

    const instMat = getInstanceMatrix(builder);
    const worldMat = instMat ? modelWorldMatrix.mul(instMat) : modelWorldMatrix;
    const worldPos = worldMat.mul(vec4(p, 1.0));
    vWorldPos.assign(worldPos.xyz);
    vNormal.assign(safeNorm(worldMat.mul(vec4(normalGeometry, 0.0)).xyz));

    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(worldPos);
  });

  const frag = Fn(() => {
    // Evaluate screen-space derivatives BEFORE any Discard() for WGSL uniformity (Gotcha #17)
    const fn = cross(dFdx(vWorldPos), dFdy(vWorldPos)).toVar();
    const fnLen = length(fn).toVar();

    const alpha = clamp(vAlpha.mul(u.uOpacity), 0.0, 1.0);
    If(alpha.lessThan(0.01), () => {
      Discard();
    });

    const nRaw = select(
      fnLen.greaterThan(1e-5),
      fn.div(max(fnLen, float(1e-5))),
      safeNorm(vNormal)
    );
    const N = select(frontFacing, nRaw, nRaw.negate());
    const V = safeNorm(cameraPosition.sub(vWorldPos).add(vec3(1e-5)));

    const Lkey = normalize(vec3(-0.38, 0.80, 0.46));
    const Lback = normalize(vec3(0.50, 0.45, -0.74));
    const ndl = max(dot(N, Lkey), float(0.0));
    const wrap = clamp(dot(N, Lkey).add(0.35).div(1.35), 0.0, 1.0);
    const backTrans = safePow(
      clamp(dot(Lkey.negate(), V).mul(0.5).add(0.5), 0.0, 1.0),
      float(2.2)
    )
      .mul(0.14)
      .add(max(dot(N.negate(), Lback), float(0.0)).mul(0.12));

    const grain = snoise(vLocalPos.mul(28.0)).mul(0.04);

    // Crisp high-contrast folded origami paper (capped below 0.86 bloom threshold!)
    const shade = clamp(float(0.14).add(ndl.mul(0.68)).add(wrap.mul(0.14)).add(grain), 0.0, 1.0);
    const col = mix(u.uColorShadow, u.uColorPaper, shade).toVar();

    // Warm gold bounce from glowing floor runes onto lower facets
    const floorNear = exp(max(vWorldPos.y, float(0.0)).negate().mul(0.68));
    const downFace = clamp(N.y.negate().mul(0.70).add(0.35), 0.0, 1.0);
    col.addAssign(u.uColorGold.mul(float(0.18).mul(floorNear).mul(downFace).mul(u.uRuneGoldGlow)));

    // Subtle cool azure rim as dragon flames awaken
    const rim = safePow(float(1.0).sub(abs(dot(N, V))), float(2.4));
    col.addAssign(u.uColorBlue.mul(float(0.16).mul(rim).mul(u.uBlueGlow)));
    col.addAssign(u.uColorPaper.mul(backTrans.mul(0.14).add(vCrease.mul(0.07)).add(rim.mul(0.06))));

    // Strictly stay below bloomThreshold (0.92) at default opacity so white origami stays razor-crisp!
    const over = max(u.uOpacity.sub(1.0), float(0.0));
    col.mulAssign(float(1.0).add(over.mul(0.55)));
    const outCol = min(col, vec3(0.84).add(vec3(over.mul(0.55))));
    return vec4(outCol, alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'PaperOrigamiCrane';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 2. Faceted Origami Dragon (`PaperDragonMaterial`)                          */
/*    - Crisp non-blooming white-grey origami facets with sharp fold contrast */
/*    - Saturated sapphire edge-glow along dorsal fins & fold edges           */
/*    - Ember-orange burn dissolve                                 */
/* ========================================================================== */
export function createPaperDragonMaterial(isInstanced = true) {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(1),
    uEdgeFlame: uniform(0),
    uIgnite: uniform(0),
    uShatterBurn: uniform(0),
    uRuneGoldGlow: uniform(0.6),
    uCenter: uniform(new Vector3(0, 1.95, 0)),
    uColorPaper: uniform(new Color('#cfd8e8')),
    uColorShadow: uniform(new Color('#526682')),
    uColorGold: uniform(new Color('#ffca5c')),
    uColorFlameDeep: uniform(new Color('#083ce8')),
    uColorFlameMid: uniform(new Color('#1f88ff')),
    uColorFlameCore: uniform(new Color('#9ce6ff')),
    uColorEmberHot: uniform(new Color('#ffec8a')),
    uColorEmberMid: uniform(new Color('#ff7a12'))
  });

  const aPaperPart = attribute('aPaperPart', 'vec3'); // x: edgeFlameWeight, y: creaseWeight, z: dorsalMask
  const aSegData = isInstanced ? attribute('aSegData', 'vec4') : null;

  const pfx = isInstanced ? 'vDragSeg' : 'vDragHead';
  const vWorldPos = varyingProperty('vec3', `${pfx}WorldPos`);
  const vNormal = varyingProperty('vec3', `${pfx}Normal`);
  const vPart = varyingProperty('vec3', `${pfx}Part`);
  const vSpineU = varyingProperty('float', `${pfx}SpineU`);
  const vBurnSeed = varyingProperty('float', `${pfx}BurnSeed`);
  const vSegAlpha = varyingProperty('float', `${pfx}SegAlpha`);
  const vFlameLocal = varyingProperty('float', `${pfx}FlameLocal`);

  const vert = Fn((_, builder) => {
    vPart.assign(aPaperPart);

    let worldPos;
    if (isInstanced) {
      const spineU = aSegData.x;
      vSpineU.assign(spineU);
      vBurnSeed.assign(aSegData.y);
      vSegAlpha.assign(aSegData.z);
      vFlameLocal.assign(aSegData.w);

      const tremble = u.uIgnite
        .mul(0.018)
        .add(u.uShatterBurn.mul(0.05))
        .mul(sin(u.uShotTime.mul(28.0).add(spineU.mul(35.0))));
      const p = positionGeometry.add(normalGeometry.mul(tremble));

      const instMat = getInstanceMatrix(builder);
      const worldMat = instMat ? modelWorldMatrix.mul(instMat) : modelWorldMatrix;
      worldPos = worldMat.mul(vec4(p, 1.0));
      vNormal.assign(safeNorm(worldMat.mul(vec4(normalGeometry, 0.0)).xyz));
    } else {
      vSpineU.assign(float(0.04));
      vBurnSeed.assign(float(0.37));
      vSegAlpha.assign(float(1.0));
      vFlameLocal.assign(float(1.0));

      const tremble = u.uIgnite
        .mul(0.016)
        .add(u.uShatterBurn.mul(0.04))
        .mul(sin(u.uShotTime.mul(26.0).add(positionGeometry.z.mul(5.0))));
      const p = positionGeometry.add(normalGeometry.mul(tremble));

      worldPos = modelWorldMatrix.mul(vec4(p, 1.0));
      vNormal.assign(safeNorm(modelWorldMatrix.mul(vec4(normalGeometry, 0.0)).xyz));
    }

    vWorldPos.assign(worldPos.xyz);
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(worldPos);
  });

  const frag = Fn(() => {
    // Evaluate screen-space derivatives BEFORE any Discard() for WGSL uniformity (Gotcha #17)
    const fn = cross(dFdx(vWorldPos), dFdy(vWorldPos)).toVar();
    const fnLen = length(fn).toVar();

    const alpha = clamp(vSegAlpha.mul(u.uOpacity), 0.0, 1.0);
    If(alpha.lessThan(0.01), () => {
      Discard();
    });

    const nRaw = select(
      fnLen.greaterThan(1e-5),
      fn.div(max(fnLen, float(1e-5))),
      safeNorm(vNormal)
    );
    const N = select(frontFacing, nRaw, nRaw.negate());
    const V = safeNorm(cameraPosition.sub(vWorldPos).add(vec3(1e-5)));

    // High-contrast sculptural origami studio lighting (reads razor-sharp on every facet!)
    const Lkey = normalize(vec3(-0.42, 0.78, 0.46));
    const Lfill = normalize(vec3(0.62, 0.22, 0.75));
    const ndl = max(dot(N, Lkey), float(0.0));
    const fill = max(dot(N, Lfill), float(0.0));
    const grain = snoise(vWorldPos.mul(8.5).add(vec3(0.0, vSpineU.mul(4.0), 0.0))).mul(0.045);

    // Distinct dark slate folds vs clean matte-white paper planes (below bloom threshold!)
    const shade = clamp(float(0.12).add(ndl.mul(0.68)).add(fill.mul(0.16)).add(grain), 0.0, 1.0);
    const col = mix(u.uColorShadow, u.uColorPaper, shade)
      .add(u.uColorPaper.mul(vPart.y.mul(0.06)))
      .toVar();

    // Subtle warm gold bounce from runes onto belly during emergence
    const floorNear = exp(max(vWorldPos.y, float(0.0)).negate().mul(0.55));
    const downFace = clamp(N.y.negate().mul(0.72).add(0.30), 0.0, 1.0);
    col.addAssign(u.uColorGold.mul(float(0.14).mul(floorNear).mul(downFace).mul(u.uRuneGoldGlow)));

    // Cool cyan-blue core light bouncing off the INNER surfaces of the ring during ignition
    const toCore = u.uCenter.sub(vWorldPos);
    const coreDist = length(toCore);
    const coreDir = select(
      coreDist.greaterThan(1e-4),
      toCore.div(max(coreDist, float(1e-4))),
      vec3(0.0, 1.0, 0.0)
    );
    const faceCore = clamp(dot(N, coreDir).mul(0.85).add(0.18), 0.0, 1.0);
    const coreAtten = float(1.0).div(float(1.0).add(coreDist.mul(coreDist).mul(0.22)));
    const coreTint = mix(u.uColorFlameDeep, u.uColorFlameMid, 0.65);
    col.addAssign(coreTint.mul(u.uIgnite.mul(faceCore).mul(coreAtten).mul(0.58)));

    // Saturated sapphire spirit flame licking ONLY along dorsal tips & silhouette edges!
    const rim = safePow(float(1.0).sub(abs(dot(N, V))), float(2.8));
    const nFlame = fbm3(vWorldPos.mul(2.6).sub(vec3(0.0, u.uShotTime.mul(4.2), 0.0)))
      .mul(0.5)
      .add(0.5);
    const edgeMask = clamp(vPart.z.mul(0.88).mul(vPart.x).add(rim.mul(0.75)), 0.0, 1.2);
    const flameBand = smoothstep(0.46, 0.98, edgeMask.mul(float(0.65).add(nFlame.mul(0.65))));
    const flameAmt = u.uEdgeFlame.mul(vFlameLocal).mul(flameBand);
    const flameCol = mix(u.uColorFlameDeep, u.uColorFlameMid, smoothstep(0.25, 0.82, nFlame));
    col.addAssign(flameCol.mul(flameAmt.mul(0.92)));

    col.assign(min(col, vec3(0.84, 0.88, 1.12)));

    // Shatter edge-burn dissolve: fiery orange ember cracks eat through the dragon!
    If(u.uShatterBurn.greaterThan(0.005), () => {
      const nDiss = fbm3(vWorldPos.mul(3.1).add(vec3(vBurnSeed.mul(11.0), vSpineU.mul(6.0), 0.0)))
        .mul(0.5)
        .add(0.5);
      const thresh = u.uShatterBurn.mul(1.16).sub(0.06);
      If(nDiss.lessThan(thresh), () => {
        Discard();
      });
      const burnRim = float(1.0).sub(smoothstep(thresh, thresh.add(0.14), nDiss));
      const charBand = float(1.0).sub(smoothstep(thresh, thresh.add(0.30), nDiss));
      col.assign(mix(col, vec3(0.14, 0.10, 0.12), charBand.mul(0.88)));
      const emberCol = mix(u.uColorEmberMid, u.uColorEmberHot, burnRim);
      col.addAssign(emberCol.mul(burnRim.mul(2.1)));
    });

    return vec4(min(col, vec3(2.1)), alpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = isInstanced ? 'PaperDragonSeg' : 'PaperDragonHead';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 3. Sapphire Spirit Flame Ribbon (`SpiritFlameRibbonMaterial`)              */
/*    - Rich saturated electric cobalt/sapphire flames along dorsal ridge     */
/* ========================================================================== */
export function createSpiritFlameRibbonMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(0),
    uIgnite: uniform(0),
    uColorDeep: uniform(new Color('#083ce8')),
    uColorMid: uniform(new Color('#1f88ff')),
    uColorCore: uniform(new Color('#9ce6ff'))
  });

  const aBlade = attribute('aBlade', 'float');
  const vUv = varyingProperty('vec2', 'vFlameRibbonUv');
  const vBlade = varyingProperty('float', 'vFlameRibbonBlade');

  const vert = Fn(() => {
    const geomUv = uv();
    vUv.assign(geomUv);
    vBlade.assign(aBlade);

    const tip = geomUv.y.mul(geomUv.y);
    const waveX = sin(geomUv.x.mul(24.0).sub(u.uShotTime.mul(11.5)).add(aBlade.mul(6.28)))
      .mul(0.16)
      .mul(tip);
    const waveZ = cos(geomUv.x.mul(19.0).sub(u.uShotTime.mul(9.2)).add(aBlade.mul(3.14)))
      .mul(0.14)
      .mul(tip);
    const p = vec3(positionGeometry.x.add(waveX), positionGeometry.y, positionGeometry.z.add(waveZ));
    const wp = modelWorldMatrix.mul(vec4(p, 1.0));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThan(0.005), () => {
      Discard();
    });

    const np = vec3(
      vUv.x.mul(11.0).add(vBlade.mul(4.3)),
      vUv.y.mul(3.1).sub(u.uShotTime.mul(4.4)),
      u.uShotTime.mul(0.8)
    );
    const f1 = fbm3(np).mul(0.5).add(0.5);
    const f2 = ridged(np.mul(1.55).add(vec3(3.1, u.uShotTime.mul(-2.4), 0.0)), 4);

    // Bold licking sapphire flame tongues!
    const heightCut = float(1.0).sub(smoothstep(0.12, 0.96, vUv.y.add(float(0.48).sub(f1).mul(0.78))));
    const rootSoft = smoothstep(0.0, 0.10, vUv.y);
    const endFade = smoothstep(0.0, 0.06, vUv.x).mul(float(1.0).sub(smoothstep(0.90, 1.0, vUv.x)));

    const flame0 = clamp(
      heightCut.mul(rootSoft).mul(endFade).mul(float(0.45).add(f2.mul(0.95))),
      0.0,
      1.0
    );
    const flame = safePow(flame0, float(1.18));
    If(flame.lessThan(0.02), () => {
      Discard();
    });

    // Keep deep cobalt/sapphire dominant with bright azure core (never foggy white!)
    const col0 = mix(u.uColorDeep.mul(1.15), u.uColorMid.mul(1.05), smoothstep(0.28, 0.76, flame));
    const col = mix(
      col0,
      u.uColorCore,
      smoothstep(0.84, 0.995, flame.mul(float(0.68).add(u.uIgnite.mul(0.25))))
    );

    const outAlpha = flame.mul(u.uIntensity).mul(0.88);
    const finalCol = min(col.mul(outAlpha).mul(1.08), vec3(0.55, 1.05, 1.85));
    return vec4(finalCol, clamp(outAlpha, 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'PaperSpiritFlameRibbon';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 4. Peak Blue Ignition Starburst Core (`IgnitionCoreMaterial`)              */
/*    - Crisp spiky cyan-white core bursting strictly INSIDE the dragon ring  */
/* ========================================================================== */
export function createIgnitionCoreMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(0),
    uColorDeep: uniform(new Color('#083ce8')),
    uColorMid: uniform(new Color('#249eff')),
    uColorCore: uniform(new Color('#d8f8ff'))
  });

  // Guard optional aSeed so coreOrbMesh (SphereGeometry) precompiles cleanly with zero warnings
  const safeSeed = Fn((_, builder) =>
    builder.hasGeometryAttribute('aSeed') ? attribute('aSeed', 'float') : float(0.0)
  );
  const vSeed = varying(safeSeed(), 'vCoreSeed');

  const frag = Fn(() => {
    If(u.uIntensity.lessThan(0.005), () => {
      Discard();
    });

    const vUv = uv();
    const dx = abs(vUv.x.sub(0.5)).mul(2.0);
    const spikeWidth = mix(float(0.72), float(0.06), safePow(vUv.y, float(0.65)));
    const n = fbm3(
      vec3(
        vUv.x.mul(5.2).add(vSeed.mul(9.0)),
        vUv.y.mul(4.2).sub(u.uShotTime.mul(8.0)),
        vSeed.mul(5.0)
      )
    )
      .mul(0.5)
      .add(0.5);
    const coreMask = float(1.0).sub(
      smoothstep(spikeWidth.mul(0.20), spikeWidth.add(0.14), dx.add(float(0.45).sub(n).mul(0.34)))
    );
    const lenMask = float(1.0)
      .sub(smoothstep(0.28, 0.98, vUv.y.add(float(0.42).sub(n).mul(0.42))))
      .mul(smoothstep(0.0, 0.06, vUv.y.add(0.04)));

    const e = clamp(coreMask.mul(lenMask).mul(float(0.60).add(n.mul(0.65))), 0.0, 1.0);
    If(e.lessThan(0.02), () => {
      Discard();
    });

    const hot = clamp(float(1.0).sub(vUv.y.mul(0.92)).mul(e), 0.0, 1.0);
    const col0 = mix(u.uColorDeep, u.uColorMid, smoothstep(0.12, 0.58, e));
    const col = mix(col0, u.uColorCore, smoothstep(0.55, 0.92, hot));

    // Vibrant electric cyan-white starburst filling the inside of the dragon ring
    const finalCol = min(col.mul(e).mul(u.uIntensity).mul(1.06), vec3(1.55, 1.95, 2.35));
    return vec4(finalCol, clamp(e.mul(u.uIntensity).mul(0.78), 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'PaperIgnitionCore';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 5. 3D Volumetric Blue God-Rays (`VolumetricRaysMaterial`)                  */
/*    - Distinct saturated royal-sapphire diagonal shafts (never white haze!) */
/* ========================================================================== */
export function createVolumetricRaysMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(0),
    uColorDeep: uniform(new Color('#083ce8')),
    uColorMid: uniform(new Color('#1f88ff')),
    uColorCore: uniform(new Color('#84dcff'))
  });

  const vSeed = varying(attribute('aSeed', 'float'), 'vRaySeed');

  const frag = Fn(() => {
    If(u.uIntensity.lessThan(0.005), () => {
      Discard();
    });

    const vUv = uv();
    const across0 = float(1.0).sub(abs(vUv.x.sub(0.5)).mul(2.0));
    const across = safePow(clamp(across0, 0.0, 1.0), float(3.0));

    const along = smoothstep(0.06, 0.22, vUv.y).mul(
      safePow(float(1.0).sub(clamp(vUv.y, 0.0, 1.0)), float(1.65))
    );
    const shimmer = float(0.80).add(
      sin(u.uShotTime.mul(9.0).add(vSeed.mul(19.0)).add(vUv.y.mul(4.0))).mul(0.20)
    );
    const rays = across.mul(along).mul(shimmer);
    If(rays.lessThan(0.01), () => {
      Discard();
    });

    const col0 = mix(u.uColorDeep, u.uColorMid, smoothstep(0.20, 0.72, across));
    const col = mix(
      col0,
      u.uColorCore,
      smoothstep(0.65, 0.98, across.mul(float(1.0).sub(vUv.y.mul(0.80))))
    );

    // Bold crisp royal-blue diagonal god-ray shafts shooting into the night sky
    const finalCol = min(col.mul(rays).mul(u.uIntensity).mul(0.58), vec3(0.55, 0.96, 1.48));
    return vec4(finalCol, clamp(rays.mul(u.uIntensity).mul(0.54), 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'PaperVolumetricRays';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 6. Optical Horizon Anamorphic Blue Flare (`HorizonFlareMaterial`)          */
/*    - Razor-sleek horizontal electric blue streak across the floor horizon  */
/* ========================================================================== */
export function createHorizonFlareMaterial() {
  const u = sharedUniforms({
    uIntensity: uniform(0),
    uColorMid: uniform(new Color('#1a7eff')),
    uColorCore: uniform(new Color('#9ce8ff'))
  });

  const vUv = varyingProperty('vec2', 'vFlareUv');

  const vert = Fn(() => {
    vUv.assign(uv());
    const center = modelWorldMatrix.mul(vec4(0.0, 0.0, 0.0, 1.0)).xyz;
    const toCamRaw = cameraPosition.sub(center);
    const toCam = vec3(toCamRaw.x, 0.0, toCamRaw.z);
    const l = length(toCam);
    const fwd = select(l.greaterThan(1e-4), toCam.div(max(l, float(1e-4))), vec3(0.0, 0.0, 1.0));
    const right = safeNorm(cross(vec3(0.0, 1.0, 0.0), fwd));
    const worldPos = center
      .add(right.mul(positionGeometry.x))
      .add(vec3(0.0, positionGeometry.y, 0.0));
    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(worldPos, 1.0));
  });

  const frag = Fn(() => {
    If(u.uIntensity.lessThan(0.005), () => {
      Discard();
    });

    const x = abs(vUv.x.sub(0.5)).mul(2.0);
    const y = abs(vUv.y.sub(0.5)).mul(2.0);
    const horiz = exp(x.mul(x).mul(-2.8)).mul(float(1.0).sub(smoothstep(0.78, 1.0, x)));
    const vertFade = exp(y.mul(y).mul(-44.0)).add(exp(y.mul(y).mul(-9.0)).mul(0.16));
    const a = horiz.mul(vertFade).mul(u.uIntensity);
    If(a.lessThan(0.008), () => {
      Discard();
    });

    const col = mix(
      u.uColorMid,
      u.uColorCore,
      exp(x.mul(x).mul(-9.0)).mul(exp(y.mul(y).mul(-48.0)))
    );
    return vec4(min(col.mul(a).mul(0.92), vec3(0.85, 1.25, 1.65)), clamp(a, 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'PaperHorizonFlare';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 7. Floor Blue Ignition Flash & Radial Spirit-Flame Web                     */
/*    - High-contrast jagged electric sapphire tendrils on dark stone floor   */
/* ========================================================================== */
export function createFloorBlueBurstMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uCoreFlash: uniform(0),
    uWebIntensity: uniform(0),
    uWebExpand: uniform(0),
    uLingerGlow: uniform(0),
    uColorDeep: uniform(new Color('#0838d8')),
    uColorMid: uniform(new Color('#1e8eff')),
    uColorCore: uniform(new Color('#c4f4ff'))
  });

  const vLocalXZ = varying(positionGeometry.xz, 'vFloorBurstLocalXZ');

  const frag = Fn(() => {
    const r = length(vLocalXZ);
    const maxR = float(8.1);
    If(r.greaterThan(maxR), () => {
      Discard();
    });

    const dir = select(
      r.greaterThan(1e-4),
      vLocalXZ.div(max(r, float(1e-4))),
      vec2(1.0, 0.0)
    );
    const accum = vec3(0.0).toVar();

    // --- Stage A: Peak Core Hotspot + Spiky Rays + Deep Sapphire Wash ---
    If(u.uCoreFlash.greaterThan(0.004), () => {
      const nSpike = fbm3(vec3(dir.mul(4.5), r.mul(0.55).sub(u.uShotTime.mul(3.6))))
        .mul(0.5)
        .add(0.5);
      const coreSpot = exp(r.mul(r).mul(-0.72)).mul(float(0.72).add(nSpike.mul(0.50)));
      const rays = safePow(
        clamp(ridged(vec3(dir.mul(6.5), r.mul(0.40).sub(u.uShotTime.mul(2.8))), 4), 0.0, 1.0),
        float(2.4)
      );
      const rayEnv = exp(r.mul(-0.68)).mul(smoothstep(0.0, 0.5, r));
      // Deep royal sapphire illumination on floor (stays well below bloom!)
      const wash = exp(r.mul(r).mul(-0.055)).mul(float(1.0).sub(smoothstep(5.4, maxR, r)));

      const spotCol = mix(u.uColorMid, u.uColorCore, smoothstep(0.24, 0.82, coreSpot));
      accum.addAssign(spotCol.mul(coreSpot.mul(1.18).mul(u.uCoreFlash)));
      accum.addAssign(
        mix(u.uColorMid, u.uColorCore, 0.45).mul(rays.mul(rayEnv).mul(1.02).mul(u.uCoreFlash))
      );
      accum.addAssign(u.uColorDeep.mul(wash.mul(0.48).mul(u.uCoreFlash)));
    });

    // --- Stage B: High-Contrast Jagged Sapphire Flame-Tendril Web ---
    // Crisp dark gaps between bright branching blue spirit tendrils
    If(u.uWebIntensity.greaterThan(0.004), () => {
      const warp = vec2(
        snoise(vec3(vLocalXZ.mul(0.72), u.uShotTime.mul(1.5))),
        snoise(vec3(vLocalXZ.mul(0.72).add(7.3), u.uShotTime.mul(1.5)))
      );
      const pW = vLocalXZ.add(warp.mul(0.62));
      const rW = length(pW);
      const dW = select(rW.greaterThan(1e-4), pW.div(max(rW, float(1e-4))), vec2(1.0, 0.0));

      const radialFil = ridged(vec3(dW.mul(6.2), rW.mul(0.36).sub(u.uShotTime.mul(2.8))), 4);
      const branchFil = ridged(vec3(pW.mul(1.05), u.uShotTime.mul(-3.4)), 4);
      const raw = clamp(radialFil.mul(0.76).add(branchFil.mul(0.32)), 0.0, 1.1);
      // Sharpen ridges strongly so distinct tendrils glow over DARK stone gaps!
      const tendrils = smoothstep(0.46, 0.92, raw);
      const hotVeins = smoothstep(0.68, 0.96, raw);

      const innerClearR = mix(float(0.0), float(4.1), smoothstep(0.25, 0.92, u.uWebExpand));
      const outerFrontR = mix(float(3.6), float(7.8), smoothstep(0.0, 0.82, u.uWebExpand));
      const innerMask = smoothstep(innerClearR.sub(0.75), innerClearR.add(0.95), r);
      const outerMask = float(1.0).sub(smoothstep(outerFrontR.sub(1.35), outerFrontR.add(0.45), r));
      const ringEnv = innerMask.mul(outerMask).mul(float(1.0).sub(smoothstep(6.6, maxR, r)));

      const centerHub = exp(r.mul(r).mul(-0.55)).mul(
        float(1.0).sub(smoothstep(0.05, 0.45, u.uWebExpand))
      );
      const webCol = u.uColorDeep
        .mul(tendrils.mul(0.62))
        .add(u.uColorMid.mul(tendrils.mul(tendrils).mul(0.95)))
        .add(u.uColorCore.mul(hotVeins.mul(0.78).mul(float(1.0).sub(u.uWebExpand.mul(0.68)))))
        .add(mix(u.uColorMid, u.uColorCore, 0.55).mul(centerHub.mul(0.58)));

      accum.addAssign(webCol.mul(ringEnv.mul(u.uWebIntensity)));
    });

    // --- Stage C: Faint Ethereal Inner Floor Blue Wisps during Release ---
    If(u.uLingerGlow.greaterThan(0.004), () => {
      const nL = fbm3(vec3(vLocalXZ.mul(0.82), u.uShotTime.mul(1.2))).mul(0.5).add(0.5);
      const innerPool = exp(r.mul(r).mul(-0.26)).mul(smoothstep(0.42, 0.86, nL));
      accum.addAssign(
        mix(u.uColorDeep, u.uColorMid, 0.55).mul(innerPool.mul(0.36).mul(u.uLingerGlow))
      );
    });

    const lum = max(accum.r, max(accum.g, accum.b));
    If(lum.lessThan(0.006), () => {
      Discard();
    });

    const edgeFade = float(1.0).sub(smoothstep(maxR.sub(0.8), maxR, r));
    // Capped HDR favoring blue/cyan channel so floor stays electric blue, never washed-out white!
    const finalCol = min(accum.mul(edgeFade), vec3(1.18, 1.48, 1.95));
    return vec4(finalCol, clamp(lum.mul(edgeFade), 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'PaperFloorBlueBurst';
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 8. Burning Curling Paper Scraps (`BurningScrapMaterial`)                   */
/*    - Crisp matte-white paper (non-blooming) -> smoky dark translucent char */
/*      -> BOLD blazing ember-orange/gold curled rim -> dissolved ash         */
/* ========================================================================== */
export function createBurningScrapMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(1),
    uEmberGlow: uniform(1.55),
    uBlueBounce: uniform(0.35),
    uColorPaper: uniform(new Color('#cfd8e8')),
    uColorShadow: uniform(new Color('#586c88')),
    uColorChar: uniform(new Color('#241a1d')),
    uColorEmberDeep: uniform(new Color('#d92e04')),
    uColorEmberMid: uniform(new Color('#ff7a12')),
    uColorEmberHot: uniform(new Color('#ffec8a')),
    uColorBlue: uniform(new Color('#1f88ff'))
  });

  const aScrapData = attribute('aScrapData', 'vec4'); // x: burn (0..1), y: seed, z: curl, w: alpha

  const vUv = varyingProperty('vec2', 'vScrapUv');
  const vWorldPos = varyingProperty('vec3', 'vScrapWorldPos');
  const vNormal = varyingProperty('vec3', 'vScrapNormal');
  const vBurn = varyingProperty('float', 'vScrapBurn');
  const vSeed = varyingProperty('float', 'vScrapSeed');
  const vAlpha = varyingProperty('float', 'vScrapAlpha');

  const vert = Fn((_, builder) => {
    const geomUv = uv();
    const burn = aScrapData.x;
    const seed = aScrapData.y;
    const curlAmt = aScrapData.z;
    vUv.assign(geomUv);
    vBurn.assign(burn);
    vSeed.assign(seed);
    vAlpha.assign(aScrapData.w);

    const c = geomUv.sub(0.5);
    const r2 = dot(c, c);

    const curlSign = select(seed.lessThan(0.5), float(1.0), float(-1.0));
    const bend = float(0.34).add(curlAmt.mul(0.78)).mul(float(0.55).add(burn.mul(0.95)));
    const diag = c.x.mul(0.80).add(c.y.mul(0.60));
    const dz = r2
      .mul(0.58)
      .add(diag.mul(diag).mul(0.52))
      .mul(bend)
      .mul(curlSign)
      .add(sin(c.x.mul(5.2).add(u.uShotTime.mul(7.0)).add(seed.mul(24.0))).mul(0.042));
    const dy = cos(c.y.mul(4.5).sub(u.uShotTime.mul(5.5)).add(seed.mul(17.0))).mul(0.024);

    const shrink = float(1.0).sub(smoothstep(0.60, 1.0, burn).mul(0.25));
    const p = vec3(positionGeometry.x, positionGeometry.y.add(dy), positionGeometry.z.add(dz)).mul(
      shrink
    );

    const instMat = getInstanceMatrix(builder);
    const worldMat = instMat ? modelWorldMatrix.mul(instMat) : modelWorldMatrix;
    const wp = worldMat.mul(vec4(p, 1.0));
    vWorldPos.assign(wp.xyz);
    vNormal.assign(safeNorm(worldMat.mul(vec4(normalGeometry, 0.0)).xyz));

    return cameraProjectionMatrix.mul(cameraViewMatrix).mul(wp);
  });

  const frag = Fn(() => {
    // Evaluate screen-space derivatives BEFORE any Discard() for WGSL uniformity (Gotcha #17)
    const fn = cross(dFdx(vWorldPos), dFdy(vWorldPos)).toVar();
    const fnLen = length(fn).toVar();

    const alpha = clamp(vAlpha.mul(u.uOpacity), 0.0, 1.0);
    If(alpha.lessThan(0.01).or(vBurn.greaterThanEqual(0.992)), () => {
      Discard();
    });

    // Distance from perimeter (0 at edges -> 1 at center)
    const edgeDist = min(
      min(vUv.x, float(1.0).sub(vUv.x)),
      min(vUv.y, float(1.0).sub(vUv.y))
    ).mul(2.0);

    const n1 = fbm3(vec3(vUv.mul(4.0).add(vSeed.mul(19.3)), vSeed.mul(7.1)))
      .mul(0.5)
      .add(0.5);
    const n2 = snoise(vec3(vUv.mul(11.0).add(vSeed.mul(31.7)), u.uShotTime.mul(0.55)))
      .mul(0.5)
      .add(0.5);

    // ~68% full-perimeter fiery ember-ring burn, ~32% corner-burn crisp white!
    const cornerDir = safeNorm2(
      vec2(cos(vSeed.mul(43.0)), sin(vSeed.mul(43.0))).add(vec2(1e-4))
    );
    const cornerGrad = dot(vUv.sub(0.5), cornerDir).mul(0.5).add(0.5);
    const isRingBurn = step(0.32, fract(vSeed.mul(13.7)));
    const burnField = mix(
      edgeDist.mul(0.42).add(cornerGrad.mul(0.42)).add(n1.mul(0.30)),
      edgeDist.mul(0.78).add(n1.mul(0.36)),
      isRingBurn
    );

    const thresh = vBurn.mul(1.12).sub(0.06);
    If(burnField.lessThan(thresh), () => {
      Discard();
    });

    const distPast = burnField.sub(thresh);

    const nRaw = select(
      fnLen.greaterThan(1e-5),
      fn.div(max(fnLen, float(1e-5))),
      safeNorm(vNormal)
    );
    const N = select(frontFacing, nRaw, nRaw.negate());
    const V = safeNorm(cameraPosition.sub(vWorldPos).add(vec3(1e-5)));

    const Lkey = normalize(vec3(-0.35, 0.82, 0.45));
    const ndl = max(dot(N, Lkey), float(0.0));
    const shade = clamp(float(0.24).add(ndl.mul(0.62)).add(n2.sub(0.5).mul(0.08)), 0.0, 0.96);
    const paperCol0 = mix(u.uColorShadow, u.uColorPaper, shade);

    // Abstract faint talisman frame lines (no characters/letters)
    const frameMask = smoothstep(0.11, 0.14, edgeDist).mul(
      float(1.0).sub(smoothstep(0.16, 0.19, edgeDist))
    );
    const paperCol1 = mix(paperCol0, paperCol0.mul(vec3(0.92, 0.78, 0.62)), frameMask.mul(0.28));

    const rim = safePow(float(1.0).sub(abs(dot(N, V))), float(2.2));
    // Keep clean white paper below bloom threshold so orange embers pop dramatically!
    const paperCol = min(
      paperCol1.add(u.uColorBlue.mul(u.uBlueBounce.mul(float(0.10).add(rim.mul(0.18))))),
      vec3(0.76)
    );

    // Transition: white paper -> deep smoky dark char -> BOLD blazing ember-orange glowing edge!
    const burnActive = smoothstep(0.02, 0.10, vBurn);
    const charWidth = mix(float(0.24), float(0.68), smoothstep(0.12, 0.72, vBurn));
    const charMask = float(1.0).sub(smoothstep(0.04, charWidth, distPast)).mul(burnActive);
    const overallChar = smoothstep(0.16, 0.58, vBurn).mul(isRingBurn).mul(0.90);
    const charAmt = clamp(max(charMask, overallChar), 0.0, 0.96);

    const colBase = mix(paperCol, u.uColorChar, charAmt);

    // Rich fiery ember-orange rim (crisp orange-red glow, zero yellow haze!)
    const flicker = float(0.85).add(n2.mul(0.30));
    const emberHalo = float(1.0).sub(smoothstep(0.0, 0.19, distPast)).mul(burnActive);
    const emberMid = float(1.0).sub(smoothstep(0.0, 0.115, distPast)).mul(burnActive);
    const emberHot = float(1.0).sub(smoothstep(0.0, 0.052, distPast)).mul(burnActive);

    const emberCol = u.uColorEmberDeep
      .mul(emberHalo.mul(1.15))
      .add(u.uColorEmberMid.mul(emberMid.mul(1.65)))
      .add(u.uColorEmberHot.mul(emberHot.mul(1.15)));
    const col = min(colBase.add(emberCol.mul(u.uEmberGlow.mul(flicker))), vec3(2.15, 1.18, 0.55));

    // Translucent smoky-ash interior on heavily burned scraps
    const smokeAlpha = mix(float(1.0), float(0.38), overallChar.mul(float(1.0).sub(emberMid)));
    const outAlpha = clamp(alpha.mul(smokeAlpha).add(emberMid.mul(0.78).mul(alpha)), 0.0, 1.0);

    return vec4(col, outAlpha);
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    uniforms: u
  });
  mat.name = 'PaperBurningScrap';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 9. Analytic Sapphire Spirit-Flame Wisps (`BlueFlameWispMaterial`)          */
/* ========================================================================== */
export function createBlueFlameWispMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(0.68),
    uSizeScale: uniform(1.0),
    uColorDeep: uniform(new Color('#083ce8')),
    uColorMid: uniform(new Color('#1f88ff')),
    uColorCore: uniform(new Color('#8ee4ff'))
  });

  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4');
  const aExtra = attribute('aExtra', 'vec4');

  const vUv = varyingProperty('vec2', 'vWispUv');
  const vLife = varyingProperty('float', 'vWispLife');
  const vSeed = varyingProperty('float', 'vWispSeed');
  const vInt = varyingProperty('float', 'vWispInt');

  const vert = Fn(() => {
    vUv.assign(uv());
    vLife.assign(float(-1.0));
    vSeed.assign(float(0.0));
    vInt.assign(float(0.0));
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    const t0 = aParams.x;
    const life = max(aParams.y, float(0.01));
    const age = u.uShotTime.sub(t0);

    If(age.greaterThanEqual(0.0).and(age.lessThanEqual(life)), () => {
      const uLife = clamp(age.div(life), 0.0, 1.0);
      const seed = aParams.w;
      vLife.assign(uLife);
      vSeed.assign(seed);
      vInt.assign(aExtra.w);

      const drag = float(1.0).sub(exp(age.mul(-1.45)));
      const swirlA = age.mul(2.4).add(seed.mul(18.0));
      const wp = aStart
        .add(aVel.mul(drag.mul(0.75).add(age.mul(0.25))))
        .add(
          vec3(
            cos(swirlA).mul(aExtra.x).mul(uLife),
            float(0.5).mul(aExtra.y).mul(age).mul(age),
            sin(swirlA).mul(aExtra.x).mul(uLife)
          )
        );

      const grow = mix(float(0.55), float(1.38), smoothstep(0.0, 0.65, uLife));
      const sz = aParams.z.mul(grow).mul(u.uSizeScale);
      const stretchY = max(aExtra.z, float(0.5));

      const camRight = safeNorm(cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
      const camUp = safeNorm(cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz);

      const rot = seed.sub(0.5).mul(1.1).add(sin(age.mul(1.8).add(seed.mul(9.0))).mul(0.28));
      const cr = cos(rot);
      const sr = sin(rot);
      const lp = positionGeometry.xy.mul(vec2(sz, sz.mul(stretchY)));
      const rp = vec2(lp.x.mul(cr).sub(lp.y.mul(sr)), lp.x.mul(sr).add(lp.y.mul(cr)));

      const finalPos = wp.add(camRight.mul(rp.x)).add(camUp.mul(rp.y));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(finalPos, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vLife.lessThan(0.0).or(vLife.greaterThan(1.0)), () => {
      Discard();
    });

    const p0 = vUv.mul(2.0).sub(1.0);
    const p = vec2(
      p0.x.mul(mix(float(0.85), float(1.50), smoothstep(-0.4, 0.85, p0.y))),
      p0.y
    );
    const r2 = dot(p, p);
    If(r2.greaterThan(1.0), () => {
      Discard();
    });

    const n = fbm3(
      vec3(vUv.mul(3.1).add(vSeed.mul(13.0)), vLife.mul(1.9).sub(u.uShotTime.mul(1.5)))
    )
      .mul(0.5)
      .add(0.5);
    const shape = safePow(float(1.0).sub(r2), float(1.65)).mul(smoothstep(0.28, 0.84, n));
    const env = smoothstep(0.0, 0.16, vLife).mul(float(1.0).sub(smoothstep(0.42, 1.0, vLife)));
    const a = shape.mul(env).mul(u.uOpacity).mul(vInt);
    If(a.lessThan(0.008), () => {
      Discard();
    });

    const col0 = mix(u.uColorDeep, u.uColorMid, smoothstep(0.18, 0.72, shape));
    const col = mix(
      col0,
      u.uColorCore,
      smoothstep(0.72, 0.98, shape.mul(float(1.0).sub(vLife.mul(0.70))))
    );

    return vec4(min(col.mul(a).mul(1.05), vec3(0.65, 1.05, 1.55)), clamp(a, 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'PaperBlueFlameWisp';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 10. Velocity-Stretched Blue Spark Needles (`BlueSparkStreakMaterial`)      */
/* ========================================================================== */
export function createBlueSparkStreakMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uIntensity: uniform(1.15),
    uSizeScale: uniform(1.0),
    uColorMid: uniform(new Color('#1a82ff')),
    uColorCore: uniform(new Color('#b4f0ff'))
  });

  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4');
  const aExtra = attribute('aExtra', 'vec4');

  const vUv = varyingProperty('vec2', 'vSparkUv');
  const vLife = varyingProperty('float', 'vSparkLife');
  const vBright = varyingProperty('float', 'vSparkBright');

  const vert = Fn(() => {
    vUv.assign(uv());
    vLife.assign(float(-1.0));
    vBright.assign(float(0.0));
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    const t0 = aParams.x;
    const life = max(aParams.y, float(0.01));
    const age = u.uShotTime.sub(t0);

    If(age.greaterThanEqual(0.0).and(age.lessThanEqual(life)), () => {
      const uLife = clamp(age.div(life), 0.0, 1.0);
      vLife.assign(uLife);
      vBright.assign(aExtra.w);

      const g = aExtra.x;
      const k = max(aExtra.y, float(0.001));
      const expK = exp(k.negate().mul(age));
      const dispFactor = float(1.0).sub(expK).div(k);

      const wp = aStart
        .add(aVel.mul(dispFactor))
        .add(vec3(0.0, float(-0.5).mul(g).mul(age).mul(age), 0.0));
      const instVel = aVel.mul(expK).add(vec3(0.0, g.negate().mul(age), 0.0));

      const spd = length(instVel);
      const dir = select(
        spd.greaterThan(1e-4),
        instVel.div(max(spd, float(1e-4))),
        vec3(0.0, 1.0, 0.0)
      );

      const toCam = safeNorm(cameraPosition.sub(wp).add(vec3(1e-5)));
      const sideRaw = cross(dir, toCam);
      const sl = length(sideRaw);
      const side = select(
        sl.lessThan(1e-4),
        vec3(1.0, 0.0, 0.0),
        sideRaw.div(max(sl, float(1e-4)))
      );

      const taper = float(1.0).sub(smoothstep(0.65, 1.0, uLife).mul(0.55));
      const w = aParams.z.mul(u.uSizeScale).mul(taper);
      const len = w.mul(aExtra.z).mul(clamp(float(0.45).add(spd.mul(0.24)), 0.65, 2.5));

      const finalPos = wp
        .add(side.mul(positionGeometry.x.mul(w)))
        .add(dir.mul(positionGeometry.y.mul(len)));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(finalPos, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vLife.lessThan(0.0).or(vLife.greaterThan(1.0)), () => {
      Discard();
    });

    const p = vUv.mul(2.0).sub(1.0);
    const r2 = p.x.mul(p.x).mul(1.45).add(p.y.mul(p.y));
    If(r2.greaterThan(1.0), () => {
      Discard();
    });

    const core = exp(r2.mul(-5.8));
    const halo = safePow(float(1.0).sub(r2), float(1.9));
    const env = smoothstep(0.0, 0.06, vLife).mul(float(1.0).sub(smoothstep(0.55, 1.0, vLife)));
    const e = core.mul(1.05).add(halo.mul(0.50)).mul(env).mul(u.uIntensity).mul(vBright);
    If(e.lessThan(0.01), () => {
      Discard();
    });

    const col = mix(u.uColorMid, u.uColorCore, smoothstep(0.35, 0.90, core));
    return vec4(min(col.mul(e).mul(1.25), vec3(1.15, 1.55, 2.15)), clamp(e, 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'PaperBlueSparkStreak';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}

/* ========================================================================== */
/* 11. Drifting Glowing Ash & Warm Ember Motes (`AshEmberMaterial`)           */
/* ========================================================================== */
export function createAshEmberMaterial() {
  const u = sharedUniforms({
    uShotTime: uniform(0),
    uOpacity: uniform(1.0),
    uSizeScale: uniform(1.0),
    uColorHot: uniform(new Color('#ffec8a')),
    uColorMid: uniform(new Color('#ff7210')),
    uColorAsh: uniform(new Color('#6e82a0'))
  });

  const aStart = attribute('aStart', 'vec3');
  const aVel = attribute('aVel', 'vec3');
  const aParams = attribute('aParams', 'vec4');
  const aExtra = attribute('aExtra', 'vec4');

  const vUv = varyingProperty('vec2', 'vAshUv');
  const vLife = varyingProperty('float', 'vAshLife');
  const vIsAsh = varyingProperty('float', 'vAshIsAsh');
  const vTwinkle = varyingProperty('float', 'vAshTwinkle');

  const vert = Fn(() => {
    vUv.assign(uv());
    vLife.assign(float(-1.0));
    vIsAsh.assign(float(0.0));
    vTwinkle.assign(float(0.0));
    const outClip = vec4(2.0, 2.0, 2.0, 1.0).toVar();

    const t0 = aParams.x;
    const life = max(aParams.y, float(0.01));
    const age = u.uShotTime.sub(t0);

    If(age.greaterThanEqual(0.0).and(age.lessThanEqual(life)), () => {
      const uLife = clamp(age.div(life), 0.0, 1.0);
      const seed = aParams.w;
      vLife.assign(uLife);
      vIsAsh.assign(aExtra.z);
      vTwinkle.assign(float(0.65).add(sin(u.uShotTime.mul(aExtra.w).add(seed.mul(31.0))).mul(0.35)));

      const sw = age.mul(1.9).add(seed.mul(25.0));
      const wp = vec3(
        aStart.x
          .add(aVel.x.mul(float(1.0).sub(exp(age.mul(-1.1)))))
          .add(cos(sw).mul(aExtra.x).mul(uLife)),
        max(
          aStart.y
            .add(aVel.y.mul(float(1.0).sub(exp(age.mul(-1.5)))))
            .sub(aExtra.y.mul(age)),
          float(0.08)
        ),
        aStart.z
          .add(aVel.z.mul(float(1.0).sub(exp(age.mul(-1.1)))))
          .add(sin(sw).mul(aExtra.x).mul(uLife))
      );

      const sz = aParams.z
        .mul(u.uSizeScale)
        .mul(float(1.0).sub(smoothstep(0.75, 1.0, uLife).mul(0.5)));
      const camRight = safeNorm(cameraWorldMatrix.mul(vec4(1.0, 0.0, 0.0, 0.0)).xyz);
      const camUp = safeNorm(cameraWorldMatrix.mul(vec4(0.0, 1.0, 0.0, 0.0)).xyz);
      const finalPos = wp
        .add(camRight.mul(positionGeometry.x.mul(sz)))
        .add(camUp.mul(positionGeometry.y.mul(sz)));
      outClip.assign(cameraProjectionMatrix.mul(cameraViewMatrix).mul(vec4(finalPos, 1.0)));
    });

    return outClip;
  });

  const frag = Fn(() => {
    If(vLife.lessThan(0.0).or(vLife.greaterThan(1.0)), () => {
      Discard();
    });

    const p = vUv.mul(2.0).sub(1.0);
    const r2 = dot(p, p);
    If(r2.greaterThan(1.0), () => {
      Discard();
    });

    const dotMask = safePow(float(1.0).sub(r2), float(1.85));
    const env = smoothstep(0.0, 0.12, vLife).mul(float(1.0).sub(smoothstep(0.68, 1.0, vLife)));
    const e = dotMask.mul(env).mul(u.uOpacity).mul(vTwinkle);
    If(e.lessThan(0.008), () => {
      Discard();
    });

    const ember = mix(u.uColorMid, u.uColorHot, exp(r2.mul(-5.0)));
    const col = mix(ember.mul(1.35), u.uColorAsh.mul(0.65), vIsAsh);
    return vec4(min(col.mul(e), vec3(1.85, 1.45, 0.95)), clamp(e, 0.0, 1.0));
  });

  const mat = createVfxNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: AdditiveBlending,
    uniforms: u
  });
  mat.name = 'PaperAshEmber';
  mat.vertexNode = vert();
  mat.fragmentNode = frag();
  return mat;
}
