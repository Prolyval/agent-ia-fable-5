import {
  BufferAttribute,
  BufferGeometry,
  Float32BufferAttribute,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PlaneGeometry,
  Vector3
} from 'three';

/** Flat floor quad lying on Y = 0, facing +Y. */
export function buildFloorQuad(size = 14) {
  return new PlaneGeometry(size, size).rotateX(-Math.PI * 0.5);
}

/**
 * Unit camera-aligned billboard quad `[-1, 1] x [-1, 1]` whose vertex shader
 * aligns its local axes to the view plane.
 */
export function buildCenteredUnitQuad() {
  const geo = new BufferGeometry();
  const positions = new Float32Array([
    -1, -1, 0,
     1, -1, 0,
     1,  1, 0,
    -1,  1, 0
  ]);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1
  ]);
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}

/**
 * Multi-layered equatorial accretion disk geometry in XZ plane.
 * Builds a primary dense mid-plane ring plus subtle slightly-pitched upper/lower
 * plasma shear sheets into one BufferGeometry so even near edge-on orbit angles
 * have rich 3D volumetric thickness.
 *
 * Attributes:
 *   uv.x = radial fraction (0 at innerR, 1 at outerR)
 *   uv.y = azimuthal fraction (0..1)
 *   aLayer = 0 (main mid-plane), +1 (upper shear veil), -1 (lower shear veil)
 */
export function buildAccretionDiskGeometry(innerR = 1.0, outerR = 3.65, radialSegs = 28, thetaSegs = 96) {
  const layers = [
    { id: 0.0, yScale: 0.0, rIn: innerR, rOut: outerR, tiltX: 0.0, tiltZ: 0.0 },
    { id: 1.0, yScale: 0.085, rIn: innerR * 1.04, rOut: outerR * 0.92, tiltX: 0.045, tiltZ: -0.028 },
    { id: -1.0, yScale: -0.085, rIn: innerR * 1.04, rOut: outerR * 0.92, tiltX: -0.045, tiltZ: 0.028 }
  ];

  const vertsPerLayer = (radialSegs + 1) * (thetaSegs + 1);
  const totalVerts = vertsPerLayer * layers.length;
  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const layerAttr = new Float32Array(totalVerts);
  const indices = [];

  let vOffset = 0;
  for (let l = 0; l < layers.length; l++) {
    const cfg = layers[l];
    let vi = vOffset;
    for (let ir = 0; ir <= radialSegs; ir++) {
      const u = ir / radialSegs;
      // Denser ring resolution near the bright inner photon-ring edge
      const uWarp = u * u * 0.55 + u * 0.45;
      const r = cfg.rIn + (cfg.rOut - cfg.rIn) * uWarp;
      // Thin flare profile for upper/lower shear sheets
      const thicknessProfile = Math.sin(u * Math.PI) * (1.0 - u * 0.35);

      for (let it = 0; it <= thetaSegs; it++) {
        const v = it / thetaSegs;
        const ang = v * Math.PI * 2;
        const x = Math.cos(ang) * r;
        const z = Math.sin(ang) * r;
        const y = cfg.yScale * thicknessProfile + x * cfg.tiltZ + z * cfg.tiltX;

        positions[vi * 3 + 0] = x;
        positions[vi * 3 + 1] = y;
        positions[vi * 3 + 2] = z;
        uvs[vi * 2 + 0] = u;
        uvs[vi * 2 + 1] = v;
        layerAttr[vi] = cfg.id;
        vi++;
      }
    }

    const stride = thetaSegs + 1;
    for (let ir = 0; ir < radialSegs; ir++) {
      for (let it = 0; it < thetaSegs; it++) {
        const a = vOffset + ir * stride + it;
        const b = a + 1;
        const c = vOffset + (ir + 1) * stride + it;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    vOffset += vertsPerLayer;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aLayer', new Float32BufferAttribute(layerAttr, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * Instanced 3D curved infalling comet-streak ribbons (16 streaks in one draw call).
 * Each instance carries a crossed pair of tapered 2D strips (X-section) along
 * parametric `s in [0..1]` so every streak reads crisp from all 360° orbit angles.
 *
 * Per-instance attributes:
 *   aOrbA: (startAngle, elevAngle, startR, swirlTurns)
 *   aOrbB: (tStart, duration, width, colorMix)  // colorMix: 0 = violet, 1 = gold
 */
export function buildInfallStreaksGeometry(count = 16, segs = 28) {
  // Base mesh: two orthogonal strips (cross-section) running s = 0..1 (head=0, tail=1)
  const basePos = [];
  const baseUv = [];
  const baseSide = [];
  const indices = [];

  for (let strip = 0; strip < 2; strip++) {
    const baseVert = basePos.length / 3;
    for (let i = 0; i <= segs; i++) {
      const s = i / segs;
      for (let side = -1; side <= 1; side += 2) {
        // Encode strip index in position.z (0 or 1), parametric s in position.x, side in position.y
        basePos.push(s, side, strip);
        baseUv.push(s, side * 0.5 + 0.5);
        baseSide.push(side);
      }
    }
    for (let i = 0; i < segs; i++) {
      const a = baseVert + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new InstancedBufferGeometry();
  geo.instanceCount = count;
  geo.setAttribute('position', new Float32BufferAttribute(basePos, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(baseUv, 2));
  geo.setAttribute('aSide', new Float32BufferAttribute(baseSide, 1));
  geo.setIndex(indices);

  const orbA = new Float32Array(count * 4);
  const orbB = new Float32Array(count * 4);
  geo.setAttribute('aOrbA', new InstancedBufferAttribute(orbA, 4));
  geo.setAttribute('aOrbB', new InstancedBufferAttribute(orbB, 4));

  return { geo, orbA, orbB };
}

/**
 * Sharp 3D needle starburst spike geometry extending along +Y from y = 0.0 to y = 1.0.
 * Built as a 4-sided elongated diamond needle so it stays luminous & solid from every
 * 360° camera angle (no vanishing flat cards).
 */
export function buildLightSpikeGeometry() {
  const geo = new BufferGeometry();
  const baseW = 0.045;
  const midY = 0.14;
  const midW = 0.085;
  const positions = new Float32Array([
    // 0: base apex
    0, 0.0, 0,
    // 1..4: wide waist ring near inner end
     midW, midY,  0,
     0,    midY,  midW,
    -midW, midY,  0,
     0,    midY, -midW,
    // 5..8: mid taper
     baseW * 0.65, 0.48,  0,
     0,            0.48,  baseW * 0.65,
    -baseW * 0.65, 0.48,  0,
     0,            0.48, -baseW * 0.65,
    // 9: razor-sharp tip
    0, 1.0, 0
  ]);
  const uvs = new Float32Array([
    0.5, 0.0,
    0.0, midY,
    0.5, midY,
    1.0, midY,
    0.5, midY,
    0.0, 0.48,
    0.5, 0.48,
    1.0, 0.48,
    0.5, 0.48,
    0.5, 1.0
  ]);
  const indices = [
    // Base pyramid
    0, 2, 1,  0, 3, 2,  0, 4, 3,  0, 1, 4,
    // Waist to mid
    1, 2, 5,  2, 6, 5,
    2, 3, 6,  3, 7, 6,
    3, 4, 7,  4, 8, 7,
    4, 1, 8,  1, 5, 8,
    // Mid to sharp tip
    5, 6, 9,  6, 7, 9,  7, 8, 9,  8, 5, 9
  ];
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Multi-strand hovering horizontal violet energy rings.
 * Merges 3 concentric, gently undulating curved horizontal ribbon bands (plus an
 * orthogonal vertical-facing lip strip on the main strand so it reads brightly from
 * both top-down and low-angle orbits!) into ONE single BufferGeometry.
 */
export function buildFloatingEnergyRingsGeometry(thetaSegs = 112) {
  const strands = [
    // Main hero hovering ring (horizontal flat band + slight vertical bevel)
    { rMul: 1.00, yOff: 0.00, halfW: 0.16, tiltX: 0.025, tiltZ: -0.018, id: 0.0, vertical: false },
    // Vertical skirt on main ring so edge-on camera angles still catch a bright rim
    { rMul: 1.00, yOff: 0.00, halfW: 0.09, tiltX: 0.025, tiltZ: -0.018, id: 0.35, vertical: true },
    // Upper tighter secondary lavender strand
    { rMul: 0.90, yOff: 0.18, halfW: 0.11, tiltX: -0.04, tiltZ: 0.032, id: 1.0, vertical: false },
    // Lower slightly wider subtle halo strand
    { rMul: 1.09, yOff: -0.14, halfW: 0.13, tiltX: 0.035, tiltZ: 0.035, id: 2.0, vertical: false }
  ];

  const vertsPerStrand = (thetaSegs + 1) * 2;
  const positions = new Float32Array(strands.length * vertsPerStrand * 3);
  const uvs = new Float32Array(strands.length * vertsPerStrand * 2);
  const strandId = new Float32Array(strands.length * vertsPerStrand);
  const indices = [];

  let vOff = 0;
  for (let s = 0; s < strands.length; s++) {
    const st = strands[s];
    let vi = vOff;
    for (let i = 0; i <= thetaSegs; i++) {
      const u = i / thetaSegs;
      const ang = u * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const waveY = Math.sin(ang * 2.0 + st.id * 2.1) * 0.045;

      for (let side = 0; side < 2; side++) {
        const w = side === 0 ? -st.halfW : st.halfW;
        let r = st.rMul;
        let y = st.yOff + waveY;
        if (st.vertical) {
          y += w;
        } else {
          r += w;
        }
        const x = ca * r;
        const z = sa * r;
        y += x * st.tiltZ + z * st.tiltX;

        positions[vi * 3 + 0] = x;
        positions[vi * 3 + 1] = y;
        positions[vi * 3 + 2] = z;
        uvs[vi * 2 + 0] = u;
        uvs[vi * 2 + 1] = side;
        strandId[vi] = st.id;
        vi++;
      }
    }

    for (let i = 0; i < thetaSegs; i++) {
      const a = vOff + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
    vOff += vertsPerStrand;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aStrand', new Float32BufferAttribute(strandId, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * Faceted angular stone floor-tile slab chunk (deterministic irregular basalt slab).
 * Flattened along Y slightly so pieces read unmistakably as broken arena stone tiles!
 */
export function buildTileChunkGeometry() {
  const base = new IcosahedronGeometry(0.5, 1);
  const nonIdx = base.toNonIndexed();
  base.dispose();

  const pos = nonIdx.attributes.position;
  const v = new Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Deterministic faceted slab sculpting (no Math.random!)
    const h1 = Math.sin(v.x * 11.7 + v.y * 7.3 + v.z * 13.1);
    const h2 = Math.cos(v.x * 6.1 - v.y * 15.2 + v.z * 8.9);
    const jag = 0.82 + 0.24 * h1 + 0.14 * h2;
    v.multiplyScalar(jag);
    // Slightly slab-like proportion (wider X/Z, thinner chiseled Y)
    v.x *= 1.28;
    v.y *= 0.56;
    v.z *= 1.06;
    pos.setXYZ(i, v.x, v.y, v.z);
  }

  nonIdx.computeVertexNormals();
  return nonIdx;
}

/**
 * Shared instanced billboard geometry for zero-allocation GPU particle systems
 * (infalling sparkles, radial white-hole burst streaks, local dummy impact sparks,
 * and rising warm stone-dust shock plume clouds).
 */
export function buildAnalyticBillboardGeometry(count) {
  const geo = new InstancedBufferGeometry();
  geo.instanceCount = count;

  const corners = new Float32Array([
    -0.5, -0.5, 0,
     0.5, -0.5, 0,
     0.5,  0.5, 0,
    -0.5,  0.5, 0
  ]);
  const uvs = new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1
  ]);
  geo.setAttribute('position', new BufferAttribute(corners, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);

  const start = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const params = new Float32Array(count * 4); // (t0, life, size, seed)
  const extra = new Float32Array(count * 4);  // mode-specific payload

  geo.setAttribute('aStart', new InstancedBufferAttribute(start, 3));
  geo.setAttribute('aVel', new InstancedBufferAttribute(vel, 3));
  geo.setAttribute('aParams', new InstancedBufferAttribute(params, 4));
  geo.setAttribute('aExtra', new InstancedBufferAttribute(extra, 4));

  return { geo, start, vel, params, extra };
}
