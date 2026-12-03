import {
  BoxGeometry,
  BufferGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PlaneGeometry,
  Vector3
} from 'three';

/** Flat floor quad lying on Y = 0, facing +Y. */
export function buildFloorQuad(size = 30) {
  return new PlaneGeometry(size, size).rotateX(-Math.PI * 0.5);
}

/** Unit camera-aligned billboard quad `[-1, 1] x [-1, 1]`. */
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
 * 3D volumetric wireframe cube `[-0.5, 0.5]^3` made from 12 thick 6-sided
 * tubular beams + 8 bevelled corner hubs so the neon cube reads uniformly crisp
 * and volumetric from every 360° orbit angle.
 *
 * Extra attribute `aEdgePhase` carries `[0..1]` along each beam for travelling
 * neon data pulses.
 */
export function buildWireframeCubeGeometry(edgeRadius = 0.044) {
  const half = 0.5;
  const corners = [
    [-half, -half, -half],
    [ half, -half, -half],
    [ half,  half, -half],
    [-half,  half, -half],
    [-half, -half,  half],
    [ half, -half,  half],
    [ half,  half,  half],
    [-half,  half,  half]
  ];
  const edges = [
    [0, 1], [1, 2], [2, 3], [3, 0],
    [4, 5], [5, 6], [6, 7], [7, 4],
    [0, 4], [1, 5], [2, 6], [3, 7]
  ];

  const radialSegs = 6;
  const positions = [];
  const normals = [];
  const phases = [];
  const indices = [];
  let vertOffset = 0;

  const pA = new Vector3();
  const pB = new Vector3();
  const axis = new Vector3();
  const ref = new Vector3();
  const t1 = new Vector3();
  const t2 = new Vector3();
  const nrm = new Vector3();
  const pt = new Vector3();

  // 12 tubular edges (slightly extended into corners for clean mitred joins)
  for (let ei = 0; ei < edges.length; ei++) {
    const [ia, ib] = edges[ei];
    pA.set(corners[ia][0], corners[ia][1], corners[ia][2]);
    pB.set(corners[ib][0], corners[ib][1], corners[ib][2]);
    axis.subVectors(pB, pA);
    const len = axis.length();
    axis.divideScalar(Math.max(len, 1e-5));

    // Extend slightly beyond corner vertices so corners seal cleanly
    pA.addScaledVector(axis, -edgeRadius * 0.65);
    pB.addScaledVector(axis, edgeRadius * 0.65);

    if (Math.abs(axis.y) < 0.9) ref.set(0, 1, 0);
    else ref.set(1, 0, 0);
    t1.crossVectors(axis, ref).normalize();
    t2.crossVectors(axis, t1).normalize();

    const base = vertOffset;
    for (let ring = 0; ring < 2; ring++) {
      const origin = ring === 0 ? pA : pB;
      const phase = ring === 0 ? 0.0 : 1.0;
      for (let s = 0; s < radialSegs; s++) {
        const ang = (s / radialSegs) * Math.PI * 2;
        const c = Math.cos(ang);
        const sn = Math.sin(ang);
        nrm.set(0, 0, 0).addScaledVector(t1, c).addScaledVector(t2, sn).normalize();
        pt.copy(origin).addScaledVector(nrm, edgeRadius);
        positions.push(pt.x, pt.y, pt.z);
        normals.push(nrm.x, nrm.y, nrm.z);
        phases.push(phase + ei * 0.17);
        vertOffset++;
      }
    }

    for (let s = 0; s < radialSegs; s++) {
      const sNext = (s + 1) % radialSegs;
      const a0 = base + s;
      const a1 = base + sNext;
      const b0 = base + radialSegs + s;
      const b1 = base + radialSegs + sNext;
      indices.push(a0, b0, a1, a1, b0, b1);
    }
  }

  // 8 compact corner node boxes to cap vertices cleanly
  const nodeR = edgeRadius * 1.18;
  const nodeBox = new BoxGeometry(nodeR * 2, nodeR * 2, nodeR * 2);
  const nbPos = nodeBox.attributes.position;
  const nbNrm = nodeBox.attributes.normal;
  const nbIdx = nodeBox.index;
  for (let ci = 0; ci < corners.length; ci++) {
    const [cx, cy, cz] = corners[ci];
    const base = vertOffset;
    for (let i = 0; i < nbPos.count; i++) {
      positions.push(nbPos.getX(i) + cx, nbPos.getY(i) + cy, nbPos.getZ(i) + cz);
      normals.push(nbNrm.getX(i), nbNrm.getY(i), nbNrm.getZ(i));
      phases.push(ci * 0.31);
      vertOffset++;
    }
    for (let i = 0; i < nbIdx.count; i++) {
      indices.push(base + nbIdx.getX(i));
    }
  }
  nodeBox.dispose();

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geo.setAttribute('aEdgePhase', new Float32BufferAttribute(phases, 1));
  geo.setIndex(indices);
  return geo;
}

/** Unit cube for translucent holographic scanline faces of the wireframe cube. */
export function buildCubeFaceShellGeometry() {
  return new BoxGeometry(0.985, 0.985, 0.985);
}

/** Unit cube for instanced floor/sphere/exploding/dummy-shatter voxels. */
export function buildVoxelCubeGeometry() {
  return new BoxGeometry(1.0, 1.0, 1.0);
}

/**
 * Instanced Y-axis cylindrical billboard vertical strips for:
 *  - Sky laser data beams 
 *  - Falling columns of neon pixel glyphs 
 *  - Horizontal 3D RGB-split / datamosh glitch tear slabs 
 *
 * Each instance has unit quad coordinates `x in [-0.5, 0.5]`, `y in [0, 1]`
 * (or centered `[-0.5, 0.5]` when `centerY = true`).
 */
export function buildInstancedStripGeometry(count, centerY = false) {
  const geo = new InstancedBufferGeometry();
  const y0 = centerY ? -0.5 : 0.0;
  const y1 = centerY ?  0.5 : 1.0;

  const positions = new Float32Array([
    -0.5, y0, 0,
     0.5, y0, 0,
     0.5, y1, 0,
    -0.5, y1, 0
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

  const dataA = new Float32Array(count * 4);
  const dataB = new Float32Array(count * 4);
  const dataC = new Float32Array(count * 4);

  geo.setAttribute('aDataA', new InstancedBufferAttribute(dataA, 4));
  geo.setAttribute('aDataB', new InstancedBufferAttribute(dataB, 4));
  geo.setAttribute('aDataC', new InstancedBufferAttribute(dataC, 4));
  geo.instanceCount = count;

  return { geo, dataA, dataB, dataC };
}

/**
 * Crossed-pair tapered 3D spike geometry extending along `+Y` from `0` to `1`
 * for radial neon starburst rays . Two perpendicular quads in one
 * mesh so every ray reads cleanly from all 360° camera angles.
 */
export function buildStarburstSpikeGeometry() {
  const wBase = 0.032;
  const wMid = 0.056;
  const positions = new Float32Array([
    // Plane XY
    -wBase, 0.00, 0,   wBase, 0.00, 0,
    -wMid,  0.22, 0,   wMid,  0.22, 0,
     0.0,   1.00, 0,
    // Plane ZY
    0, 0.00, -wBase,   0, 0.00, wBase,
    0, 0.22, -wMid,    0, 0.22, wMid,
    0, 1.00,  0.0
  ]);
  const uvs = new Float32Array([
    0, 0.0,   1, 0.0,
    0, 0.22,  1, 0.22,
    0.5, 1.0,
    0, 0.0,   1, 0.0,
    0, 0.22,  1, 0.22,
    0.5, 1.0
  ]);
  const indices = [
    0, 1, 3,  0, 3, 2,  2, 3, 4,
    5, 6, 8,  5, 8, 7,  7, 8, 9
  ];
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Instanced 3D curved orbital glitch arc ribbons  evaluated
 * parametrically in the vertex shader so each neon magenta/cyan crescent arc
 * wraps smoothly around the central voxel sphere and faces the camera from all 360°.
 */
export function buildOrbitalArcsGeometry(arcCount = 8, segs = 36) {
  const geo = new InstancedBufferGeometry();
  const vertCount = (segs + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = [];

  for (let i = 0; i <= segs; i++) {
    const s = i / segs;
    const i0 = i * 2;
    const i1 = i0 + 1;
    // position.x = parametric s along arc [0..1], position.y = side (-1 or +1)
    positions[i0 * 3 + 0] = s;
    positions[i0 * 3 + 1] = -1.0;
    positions[i0 * 3 + 2] = 0.0;
    positions[i1 * 3 + 0] = s;
    positions[i1 * 3 + 1] =  1.0;
    positions[i1 * 3 + 2] = 0.0;

    uvs[i0 * 2 + 0] = s;
    uvs[i0 * 2 + 1] = 0.0;
    uvs[i1 * 2 + 0] = s;
    uvs[i1 * 2 + 1] = 1.0;
  }

  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  // aArcA: (tiltX, tiltZ, radius, arcSpanRad)
  // aArcB: (phase0, angSpeed, halfWidth, colorMix)
  const arcA = new Float32Array(arcCount * 4);
  const arcB = new Float32Array(arcCount * 4);
  geo.setAttribute('aArcA', new InstancedBufferAttribute(arcA, 4));
  geo.setAttribute('aArcB', new InstancedBufferAttribute(arcB, 4));
  geo.instanceCount = arcCount;

  return { geo, arcA, arcB };
}

/**
 * Instanced analytic GPU billboard quads (`aStart`, `aVel`, `aParams`, `aExtra`)
 * for zero-allocation exploding pixel comets, residual motes, and dummy pixel-block flickers.
 */
export function buildAnalyticBillboardGeometry(count) {
  const geo = new InstancedBufferGeometry();
  const positions = new Float32Array([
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
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);

  const start = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const params = new Float32Array(count * 4);
  const extra = new Float32Array(count * 4);

  geo.setAttribute('aStart', new InstancedBufferAttribute(start, 3));
  geo.setAttribute('aVel', new InstancedBufferAttribute(vel, 3));
  geo.setAttribute('aParams', new InstancedBufferAttribute(params, 4));
  geo.setAttribute('aExtra', new InstancedBufferAttribute(extra, 4));
  geo.instanceCount = count;

  return { geo, start, vel, params, extra };
}
