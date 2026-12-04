import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  ClampToEdgeWrapping,
  DynamicDrawUsage,
  LinearFilter,
  LinearMipmapLinearFilter,
  Vector3
} from 'three';

/* -------------------------------------------------------------------------- */
/* 1. Shared Centered Unit Quad & Floor Quad                                  */
/* -------------------------------------------------------------------------- */

/** Centered unit quad in XY spanning [-1, 1] x [-1, 1] for billboards. */
export function buildCenteredUnitQuad() {
  const geo = new BufferGeometry();
  const pos = new Float32Array([
    -1, -1, 0,
     1, -1, 0,
     1,  1, 0,
    -1,  1, 0
  ]);
  const uv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('uv', new BufferAttribute(uv, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  return geo;
}

/** Horizontal floor quad centred at origin, UV [0..1] across [-size/2, +size/2]. */
export function buildFloorQuad(size = 11.0) {
  const h = size * 0.5;
  const geo = new BufferGeometry();
  const pos = new Float32Array([
    -h, 0, -h,
     h, 0, -h,
     h, 0,  h,
    -h, 0,  h
  ]);
  const uv = new Float32Array([
    0, 1,
    1, 1,
    1, 0,
    0, 0
  ]);
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('uv', new BufferAttribute(uv, 2));
  geo.setIndex([0, 2, 1, 0, 3, 2]);
  return geo;
}

/* -------------------------------------------------------------------------- */
/* 2. 3D Curved Crimson Crescent Moon-Sliver Blade Mesh                       */
/* -------------------------------------------------------------------------- */

/**
 * Custom beveled 3D curved crescent moon-sliver blade (facing +Z lead, curved in XZ).
 *
 * Geometry profile:
 *   - Outer cutting arc sweeps from -arcHalf to +arcHalf at radius 1.0 (UV.y = 1.0 -> white-hot edge)
 *   - Inner concave arc tapers smoothly to razor points at both tips (UV.y = 0.0 -> deep ruby spine)
 *   - Lenticular diamond bevel along +/-Y so the blade catches light & reads from all 360° angles.
 *   - UV.x runs 0..1 from tail horn to leading horn.
 */
export function buildCrescentBladeGeometry(segments = 28) {
  const arcHalf = 1.42; // ~162 deg sleek dramatic crescent moon sickle curve
  const outerR = 1.0;
  const maxWidth = 0.36;
  const maxThick = 0.044;

  // 4 profile vertices per ring: inner edge (0), top ridge (1), outer cutting edge (2), bottom ridge (3)
  const vertsPerRing = 4;
  const ringCount = segments + 1;
  const vertCount = ringCount * vertsPerRing;

  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = [];

  for (let i = 0; i <= segments; i++) {
    const u = i / segments; // 0 = trailing horn, 1 = leading horn
    const s = u * 2.0 - 1.0; // -1..+1
    const ang = s * arcHalf;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    // Sleek glowing energy crescent profile with razor tips
    const sinEnv = Math.max(0.0, Math.sin(u * Math.PI));
    const width = maxWidth * Math.pow(sinEnv, 1.25) * (0.86 + 0.24 * u);
    const thick = maxThick * Math.pow(sinEnv, 1.45);

    const rOut = outerR;
    const rIn = outerR - width;
    const rMid = outerR - width * 0.40; // ridge biased toward outer cutting edge

    // Shift centre so belly sits near local origin (x ~ 0, z ~ 0) with horns sweeping back (-x)
    const cx = -0.60;
    const ox = ca * rOut + cx;
    const oz = sa * rOut;
    const ix = ca * rIn + cx;
    const iz = sa * rIn;
    const mx = ca * rMid + cx;
    const mz = sa * rMid;

    const baseV = i * vertsPerRing;

    // 0: Inner concave edge
    positions[(baseV + 0) * 3 + 0] = ix;
    positions[(baseV + 0) * 3 + 1] = 0;
    positions[(baseV + 0) * 3 + 2] = iz;
    normals[(baseV + 0) * 3 + 0] = -ca;
    normals[(baseV + 0) * 3 + 1] = 0;
    normals[(baseV + 0) * 3 + 2] = -sa;
    uvs[(baseV + 0) * 2 + 0] = u;
    uvs[(baseV + 0) * 2 + 1] = 0.0;

    // 1: Top ridge
    positions[(baseV + 1) * 3 + 0] = mx;
    positions[(baseV + 1) * 3 + 1] = thick;
    positions[(baseV + 1) * 3 + 2] = mz;
    normals[(baseV + 1) * 3 + 0] = ca * 0.25;
    normals[(baseV + 1) * 3 + 1] = 0.968;
    normals[(baseV + 1) * 3 + 2] = sa * 0.25;
    uvs[(baseV + 1) * 2 + 0] = u;
    uvs[(baseV + 1) * 2 + 1] = 0.58;

    // 2: Outer razor cutting edge
    positions[(baseV + 2) * 3 + 0] = ox;
    positions[(baseV + 2) * 3 + 1] = 0;
    positions[(baseV + 2) * 3 + 2] = oz;
    normals[(baseV + 2) * 3 + 0] = ca;
    normals[(baseV + 2) * 3 + 1] = 0;
    normals[(baseV + 2) * 3 + 2] = sa;
    uvs[(baseV + 2) * 2 + 0] = u;
    uvs[(baseV + 2) * 2 + 1] = 1.0;

    // 3: Bottom ridge
    positions[(baseV + 3) * 3 + 0] = mx;
    positions[(baseV + 3) * 3 + 1] = -thick;
    positions[(baseV + 3) * 3 + 2] = mz;
    normals[(baseV + 3) * 3 + 0] = ca * 0.25;
    normals[(baseV + 3) * 3 + 1] = -0.968;
    normals[(baseV + 3) * 3 + 2] = sa * 0.25;
    uvs[(baseV + 3) * 2 + 0] = u;
    uvs[(baseV + 3) * 2 + 1] = 0.58;

    if (i < segments) {
      const nextV = baseV + vertsPerRing;
      for (let f = 0; f < 4; f++) {
        const fn = (f + 1) % 4;
        indices.push(baseV + f, nextV + f, nextV + fn);
        indices.push(baseV + f, nextV + fn, baseV + fn);
      }
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('normal', new BufferAttribute(normals, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/* -------------------------------------------------------------------------- */
/* 3. Dynamic Camera-Aligned Multi-Ribbon Rig (Zero Per-Frame Allocations)    */
/* -------------------------------------------------------------------------- */

const _pPrev = new Vector3();
const _pCur = new Vector3();
const _pNext = new Vector3();
const _tan = new Vector3();

/**
 * Create a pooled dynamic multi-ribbon BufferGeometry whose vertices expand
 * perpendicularly to the camera view ray in the vertex shader (`aTangent` x `toCam`).
 * Used for:
 *   - Crescent blade glowing arc trails
 *   - Helical & sweeping orbital crimson pillar ribbons
 *   - Life-drain energy wisps from each dummy into the central pillar
 */
export function createRibbonRig(ribbonCount, segments) {
  const ptsPerRibbon = segments + 1;
  const vertsPerRibbon = ptsPerRibbon * 2;
  const totalVerts = ribbonCount * vertsPerRibbon;

  const positions = new Float32Array(totalVerts * 3);
  const tangents = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  // aRibbonMeta: x = side (-1/+1), y = halfWidth, z = alpha, w = seed/ribbonFrac
  const meta = new Float32Array(totalVerts * 4);
  const indices = [];

  for (let r = 0; r < ribbonCount; r++) {
    const baseV = r * vertsPerRibbon;
    const seed = (r + 0.5) / Math.max(1, ribbonCount);
    for (let s = 0; s <= segments; s++) {
      const u = s / segments;
      const v0 = baseV + s * 2;
      const v1 = v0 + 1;

      uvs[v0 * 2 + 0] = u;
      uvs[v0 * 2 + 1] = 0.0;
      uvs[v1 * 2 + 0] = u;
      uvs[v1 * 2 + 1] = 1.0;

      meta[v0 * 4 + 0] = -1.0;
      meta[v0 * 4 + 1] = 0.0;
      meta[v0 * 4 + 2] = 0.0;
      meta[v0 * 4 + 3] = seed;

      meta[v1 * 4 + 0] = 1.0;
      meta[v1 * 4 + 1] = 0.0;
      meta[v1 * 4 + 2] = 0.0;
      meta[v1 * 4 + 3] = seed;

      if (s < segments) {
        const n0 = v0 + 2;
        const n1 = v1 + 2;
        indices.push(v0, n0, n1);
        indices.push(v0, n1, v1);
      }
    }
  }

  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(positions, 3);
  posAttr.setUsage(DynamicDrawUsage);
  const tanAttr = new BufferAttribute(tangents, 3);
  tanAttr.setUsage(DynamicDrawUsage);
  const metaAttr = new BufferAttribute(meta, 4);
  metaAttr.setUsage(DynamicDrawUsage);

  geo.setAttribute('position', posAttr);
  geo.setAttribute('aTangent', tanAttr);
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setAttribute('aRibbonMeta', metaAttr);
  geo.setIndex(indices);

  // Scratch point buffer for a single ribbon
  const scratchPts = Array.from({ length: ptsPerRibbon }, () => new Vector3());
  const scratchWidth = new Float32Array(ptsPerRibbon);
  const scratchAlpha = new Float32Array(ptsPerRibbon);

  return {
    geo,
    ribbonCount,
    segments,
    ptsPerRibbon,
    vertsPerRibbon,
    positions,
    tangents,
    meta,
    posAttr,
    tanAttr,
    metaAttr,
    scratchPts,
    scratchWidth,
    scratchAlpha
  };
}

/**
 * Write one ribbon's spine points, half-widths, and per-sample alpha into a rig
 * without allocating. Computes smooth central-difference tangents automatically.
 */
export function writeRibbonSlice(rig, ribbonIndex, count) {
  const { ptsPerRibbon, vertsPerRibbon, positions, tangents, meta, scratchPts, scratchWidth, scratchAlpha } = rig;
  const baseV = ribbonIndex * vertsPerRibbon;
  const last = Math.max(1, count - 1);

  for (let s = 0; s < ptsPerRibbon; s++) {
    const idx = Math.min(s, last);
    const p = scratchPts[idx];
    const pPrev = scratchPts[Math.max(0, idx - 1)];
    const pNext = scratchPts[Math.min(last, idx + 1)];

    _tan.subVectors(pNext, pPrev);
    if (_tan.lengthSq() < 1e-8) _tan.set(1, 0, 0);
    else _tan.normalize();

    const hw = scratchWidth[idx];
    const al = scratchAlpha[idx];

    const v0 = baseV + s * 2;
    const v1 = v0 + 1;

    positions[v0 * 3 + 0] = p.x;
    positions[v0 * 3 + 1] = p.y;
    positions[v0 * 3 + 2] = p.z;
    positions[v1 * 3 + 0] = p.x;
    positions[v1 * 3 + 1] = p.y;
    positions[v1 * 3 + 2] = p.z;

    tangents[v0 * 3 + 0] = _tan.x;
    tangents[v0 * 3 + 1] = _tan.y;
    tangents[v0 * 3 + 2] = _tan.z;
    tangents[v1 * 3 + 0] = _tan.x;
    tangents[v1 * 3 + 1] = _tan.y;
    tangents[v1 * 3 + 2] = _tan.z;

    meta[v0 * 4 + 1] = hw;
    meta[v0 * 4 + 2] = al;
    meta[v1 * 4 + 1] = hw;
    meta[v1 * 4 + 2] = al;
  }
}

/** Collapse an inactive ribbon to zero width/alpha cleanly. */
export function clearRibbonSlice(rig, ribbonIndex) {
  const { ptsPerRibbon, vertsPerRibbon, meta } = rig;
  const baseV = ribbonIndex * vertsPerRibbon;
  for (let s = 0; s < ptsPerRibbon; s++) {
    const v0 = baseV + s * 2;
    const v1 = v0 + 1;
    meta[v0 * 4 + 1] = 0;
    meta[v0 * 4 + 2] = 0;
    meta[v1 * 4 + 1] = 0;
    meta[v1 * 4 + 2] = 0;
  }
}

export function commitRibbonRig(rig) {
  rig.posAttr.needsUpdate = true;
  rig.tanAttr.needsUpdate = true;
  rig.metaAttr.needsUpdate = true;
}

/* -------------------------------------------------------------------------- */
/* 4. Curved 3D Slash-Arc Impact Mesh (for Dummy Torso Slashes)               */
/* -------------------------------------------------------------------------- */

/**
 * Razor-thin curved slash-arc ribbon wrapping ~160° around a local radius,
 * tapered to needle tips at both ends. Positioned diagonally across each
 * slashed dummy torso for visceral crimson slash-cut VFX.
 */
export function buildSlashArcGeometry(segments = 24) {
  const arcHalf = 1.38;
  const outerR = 1.0;
  const maxW = 0.42;

  const vertCount = (segments + 1) * 2;
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = [];

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const ang = (u * 2.0 - 1.0) * arcHalf;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);

    const env = Math.pow(Math.max(0.0, Math.sin(u * Math.PI)), 1.15);
    const rOut = outerR;
    const rIn = outerR - maxW * env;

    const v0 = i * 2;
    const v1 = v0 + 1;

    // Slight vertical dish so slash arc reads richly from above and side
    const dish = (1.0 - env) * 0.08;
    positions[v0 * 3 + 0] = ca * rIn;
    positions[v0 * 3 + 1] = -dish;
    positions[v0 * 3 + 2] = sa * rIn;

    positions[v1 * 3 + 0] = ca * rOut;
    positions[v1 * 3 + 1] = dish;
    positions[v1 * 3 + 2] = sa * rOut;

    uvs[v0 * 2 + 0] = u;
    uvs[v0 * 2 + 1] = 0.0;
    uvs[v1 * 2 + 0] = u;
    uvs[v1 * 2 + 1] = 1.0;

    if (i < segments) {
      indices.push(v0, v0 + 2, v1 + 2);
      indices.push(v0, v1 + 2, v1);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/* -------------------------------------------------------------------------- */
/* 5. Cupped 3D Rose Petal Geometry (Instanced Release Petals)                */
/* -------------------------------------------------------------------------- */

/**
 * Curved, gently cupped teardrop rose petal with organic longitudinal camber
 * and soft transverse cup so tumbling petals catch crimson & silver light.
 */
export function buildPetalGeometry(segU = 6, segV = 4) {
  const verts = [];
  const uvs = [];
  const indices = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV; // 0 = stem base, 1 = broad rounded tip
    // Plump teardrop rose petal silhouette: narrow base -> rounded full lobe -> softly notched tip
    const baseExpand = Math.pow(Math.sin(Math.min(1, v * 0.94) * Math.PI), 0.66);
    const upperFullness = 0.70 + 0.52 * Math.sin(Math.pow(v, 0.72) * Math.PI * 0.86);
    const halfW = 0.58 * baseExpand * upperFullness;
    const lenY = (v - 0.5) * 1.14;
    // Gentle S-camber along petal length
    const archZ = Math.sin(v * Math.PI) * 0.16 - Math.pow(v, 2.2) * 0.09;

    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU; // 0..1 across width
      const s = u * 2.0 - 1.0; // -1..+1
      const x = s * halfW;
      // Soft rose-petal notch right at the outer tip
      const tipNotch = Math.pow(v, 5.0) * (1.0 - Math.min(1.0, Math.abs(s) * 2.2)) * 0.08;
      const y = lenY - tipNotch;
      // Cupping across width
      const cupZ = (1.0 - s * s) * 0.11 * Math.sin(v * Math.PI);
      const z = archZ + cupZ;

      verts.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const row = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * row + iu;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(verts), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uvs), 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/* -------------------------------------------------------------------------- */
/* 6. Slender 3D Eruption Light Needle Spike (Pillar Base Starburst)          */
/* -------------------------------------------------------------------------- */

/** Slender 4-sided tapered light needle pointing along +Y from 0 to 1. */
export function buildPillarSpikeGeometry() {
  const pos = [];
  const uv = [];
  const idx = [];
  const rings = [
    { y: 0.0, r: 0.008 },
    { y: 0.16, r: 0.068 },
    { y: 0.48, r: 0.042 },
    { y: 1.0, r: 0.002 }
  ];
  const sides = 4;

  for (let ri = 0; ri < rings.length; ri++) {
    const { y, r } = rings[ri];
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2 + Math.PI * 0.25;
      pos.push(Math.cos(a) * r, y, Math.sin(a) * r);
      uv.push(s / sides, y);
    }
  }
  for (let ri = 0; ri < rings.length - 1; ri++) {
    const base = ri * sides;
    const next = (ri + 1) * sides;
    for (let s = 0; s < sides; s++) {
      const sn = (s + 1) % sides;
      idx.push(base + s, base + sn, next + sn);
      idx.push(base + s, next + sn, next + s);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  geo.setIndex(idx);
  return geo;
}

/* -------------------------------------------------------------------------- */
/* 7. Analytic GPU Billboard Particle Buffer                                  */
/* -------------------------------------------------------------------------- */

/**
 * Pre-allocated analytic billboard quad array for deterministic GPU particles:
 *   - aCorner: [-1..1] quad corner
 *   - aStart:  vec3 initial world-local position
 *   - aVel:    vec3 velocity or target point (depends on mode)
 *   - aParams: vec4(tStart, life, size, seed)
 *   - aExtra:  vec4(mode, p1, p2, p3)
 */
export function buildAnalyticBillboardGeometry(count) {
  const vertCount = count * 4;
  const positions = new Float32Array(vertCount * 3);
  const corners = new Float32Array(vertCount * 2);
  const start = new Float32Array(vertCount * 3);
  const vel = new Float32Array(vertCount * 3);
  const params = new Float32Array(vertCount * 4);
  const extra = new Float32Array(vertCount * 4);
  const indices = new Uint32Array(count * 6);

  const cXY = [-1, -1, 1, -1, 1, 1, -1, 1];
  for (let i = 0; i < count; i++) {
    const vBase = i * 4;
    for (let c = 0; c < 4; c++) {
      const vi = vBase + c;
      corners[vi * 2 + 0] = cXY[c * 2 + 0];
      corners[vi * 2 + 1] = cXY[c * 2 + 1];
    }
    const iBase = i * 6;
    indices[iBase + 0] = vBase + 0;
    indices[iBase + 1] = vBase + 1;
    indices[iBase + 2] = vBase + 2;
    indices[iBase + 3] = vBase + 0;
    indices[iBase + 4] = vBase + 2;
    indices[iBase + 5] = vBase + 3;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('aCorner', new BufferAttribute(corners, 2));
  geo.setAttribute('aStart', new BufferAttribute(start, 3));
  geo.setAttribute('aVel', new BufferAttribute(vel, 3));
  geo.setAttribute('aParams', new BufferAttribute(params, 4));
  geo.setAttribute('aExtra', new BufferAttribute(extra, 4));
  geo.setIndex(new BufferAttribute(indices, 1));

  return { geo, count, start, vel, params, extra };
}

/** Write the same per-particle attributes to all 4 quad corners of particle `idx`. */
export function setParticleQuad(buf, idx, sx, sy, sz, vx, vy, vz, t0, life, size, seed, e0, e1, e2, e3) {
  const { start, vel, params, extra } = buf;
  const vBase = idx * 4;
  for (let c = 0; c < 4; c++) {
    const vi = vBase + c;
    start[vi * 3 + 0] = sx;
    start[vi * 3 + 1] = sy;
    start[vi * 3 + 2] = sz;

    vel[vi * 3 + 0] = vx;
    vel[vi * 3 + 1] = vy;
    vel[vi * 3 + 2] = vz;

    params[vi * 4 + 0] = t0;
    params[vi * 4 + 1] = life;
    params[vi * 4 + 2] = size;
    params[vi * 4 + 3] = seed;

    extra[vi * 4 + 0] = e0;
    extra[vi * 4 + 1] = e1;
    extra[vi * 4 + 2] = e2;
    extra[vi * 4 + 3] = e3;
  }
}

/* -------------------------------------------------------------------------- */
/* 8. Procedural Blood-Moon Ritual Floor Sigil Texture (ZERO readable text!)  */
/* -------------------------------------------------------------------------- */

const SIGIL_TEX_SIZE = 2048;
const SIGIL_GLOW_SIZE = 512;

/** Draw a purely geometric, non-linguistic lunar arcane mark inside [-1, 1]^2. */
function drawAbstractArcaneMark(ctx, x, y, angle, scale, variant) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle + Math.PI * 0.5);
  ctx.lineWidth = scale * 0.14;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const v = variant % 6;
  ctx.beginPath();
  if (v === 0) {
    // Crescent arc + central dot
    ctx.arc(0, 0, scale * 0.42, -Math.PI * 0.72, Math.PI * 0.72);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-scale * 0.12, 0, scale * 0.11, 0, Math.PI * 2);
    ctx.fill();
  } else if (v === 1) {
    // Vertical diamond + horizontal slash
    ctx.moveTo(0, -scale * 0.48);
    ctx.lineTo(scale * 0.30, 0);
    ctx.lineTo(0, scale * 0.48);
    ctx.lineTo(-scale * 0.30, 0);
    ctx.closePath();
    ctx.moveTo(-scale * 0.42, 0);
    ctx.lineTo(scale * 0.42, 0);
    ctx.stroke();
  } else if (v === 2) {
    // Double chevron + centre dot
    ctx.moveTo(-scale * 0.36, -scale * 0.28);
    ctx.lineTo(0, -scale * 0.48);
    ctx.lineTo(scale * 0.36, -scale * 0.28);
    ctx.moveTo(-scale * 0.36, scale * 0.28);
    ctx.lineTo(0, scale * 0.48);
    ctx.lineTo(scale * 0.36, scale * 0.28);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, scale * 0.11, 0, Math.PI * 2);
    ctx.fill();
  } else if (v === 3) {
    // Eclipse ring + bisecting vertical spire
    ctx.arc(0, 0, scale * 0.28, 0, Math.PI * 2);
    ctx.moveTo(0, -scale * 0.52);
    ctx.lineTo(0, scale * 0.52);
    ctx.stroke();
  } else if (v === 4) {
    // Inverted triangle + twin side pips
    ctx.moveTo(-scale * 0.38, -scale * 0.30);
    ctx.lineTo(scale * 0.38, -scale * 0.30);
    ctx.lineTo(0, scale * 0.44);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -scale * 0.04, scale * 0.10, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Twin opposing crescent brackets + vertical bar
    ctx.arc(-scale * 0.24, 0, scale * 0.26, -Math.PI * 0.48, Math.PI * 0.48);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(scale * 0.24, 0, scale * 0.26, Math.PI * 0.52, Math.PI * 1.48);
    ctx.moveTo(0, -scale * 0.46);
    ctx.lineTo(0, scale * 0.46);
    ctx.stroke();
  }
  ctx.restore();
}

/** Draw one of the 6 perimeter lunar-phase medallions. */
function drawMoonMedallion(ctx, mx, my, mr, angle, phaseIndex) {
  // Punch clean circle underneath medallion so outer rings terminate cleanly
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(mx, my, mr * 1.03, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Outer double circle rim of medallion
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineWidth = mr * 0.14;
  ctx.beginPath();
  ctx.arc(mx, my, mr, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = mr * 0.055;
  ctx.globalAlpha = 0.78;
  ctx.beginPath();
  ctx.arc(mx, my, mr * 0.84, 0, Math.PI * 2);
  ctx.stroke();
  ctx.globalAlpha = 1.0;

  // Inner luminous crescent moon symbol oriented radially
  ctx.save();
  ctx.translate(mx, my);
  // Front medallion (angle = +PI/2): upward-cradling crescent exactly!
  ctx.rotate(angle - Math.PI * 0.5);

  const cr = mr * 0.54;
  if (phaseIndex % 2 === 0) {
    // Bold bright lunar crescent cradling an eclipse dot
    ctx.beginPath();
    ctx.arc(0, 0, cr, 0.28, Math.PI - 0.28, false);
    ctx.quadraticCurveTo(0, cr * 0.42, Math.cos(0.28) * cr, Math.sin(0.28) * cr);
    ctx.closePath();
    ctx.fill();

    // Small companion eclipse orb nestled above the crescent horns
    ctx.beginPath();
    ctx.arc(0, -cr * 0.24, cr * 0.17, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Side/gibbous crescent with thin eclipsed inner arc
    ctx.beginPath();
    ctx.arc(0, 0, cr, -Math.PI * 0.65, Math.PI * 0.65, false);
    ctx.quadraticCurveTo(cr * 0.18, 0, Math.cos(-Math.PI * 0.65) * cr, Math.sin(-Math.PI * 0.65) * cr);
    ctx.closePath();
    ctx.fill();

    ctx.lineWidth = mr * 0.06;
    ctx.beginPath();
    ctx.arc(-cr * 0.16, 0, cr * 0.24, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Paint the 2048x2048 Blood-Moon Ritual Floor Sigil & 512x512 blurred glow map.
 * double-line interlaced 6-pointed hexagram, inner concentric portal rings,
 * outer cardinal pointer spikes, and abstract geometric lunar marks (NO readable text).
 */
export function buildSigilTextures() {
  const canvas = document.createElement('canvas');
  canvas.width = SIGIL_TEX_SIZE;
  canvas.height = SIGIL_TEX_SIZE;
  const ctx = canvas.getContext('2d');

  const cx = SIGIL_TEX_SIZE * 0.5;
  const cy = SIGIL_TEX_SIZE * 0.5;
  const R = SIGIL_TEX_SIZE * 0.455; // maps to world r ~ 4.45 m inside the 5 m gold rune circle!

  ctx.clearRect(0, 0, SIGIL_TEX_SIZE, SIGIL_TEX_SIZE);
  ctx.strokeStyle = '#ffffff';
  ctx.fillStyle = '#ffffff';
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const ring = (rad, lw, alpha = 1.0) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  };

  /* 1. Outer double ritual band */
  const rOuter = R * 0.92;
  const rBandIn = R * 0.785;
  const rMidRing = (rOuter + rBandIn) * 0.5;
  ring(rOuter, 15.0, 1.0);
  ring(rOuter - 19, 5.5, 0.72);
  ring(rBandIn + 17, 5.5, 0.72);
  ring(rBandIn, 13.0, 1.0);

  /* 2. Six outer cardinal/hexagram spear tips poking beyond outer ring */
  const hexAngles = [];
  for (let i = 0; i < 6; i++) {
    // Place index 0 directly at +PI/2 (+Z front, bottom of canvas!) matching front crescent medallion!
    const a = Math.PI * 0.5 + (i * Math.PI) / 3;
    hexAngles.push(a);

    const tx0 = cx + Math.cos(a) * (rOuter + 8);
    const ty0 = cy + Math.sin(a) * (rOuter + 8);
    const tx1 = cx + Math.cos(a) * (R * 1.075);
    const ty1 = cy + Math.sin(a) * (R * 1.075);
    const perpX = -Math.sin(a);
    const perpY = Math.cos(a);

    ctx.beginPath();
    ctx.moveTo(tx1, ty1);
    ctx.lineTo(tx0 + perpX * 26, ty0 + perpY * 26);
    ctx.lineTo(tx0 - perpX * 26, ty0 - perpY * 26);
    ctx.closePath();
    ctx.fill();
  }

  /* 3. Abstract geometric arcane ticks/notches inside the outer ring band (between medallions) */
  const tickCount = 60;
  for (let i = 0; i < tickCount; i++) {
    const a = (i / tickCount) * Math.PI * 2;
    let nearMed = false;
    for (let m = 0; m < 6; m++) {
      const diff = Math.abs(Math.atan2(Math.sin(a - hexAngles[m]), Math.cos(a - hexAngles[m])));
      if (diff < 0.24) {
        nearMed = true;
        break;
      }
    }
    if (nearMed) continue;
    drawAbstractArcaneMark(
      ctx,
      cx + Math.cos(a) * rMidRing,
      cy + Math.sin(a) * rMidRing,
      a,
      46,
      i
    );
  }

  /* 4. Interlaced 6-pointed star (Hexagram = two counter-rotated equilateral triangles) */
  const drawHexTriangle = (startIdx, rad, lw, alpha) => {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.lineWidth = lw;
    ctx.lineJoin = 'miter';
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      const a = hexAngles[(startIdx + k * 2) % 6];
      const x = cx + Math.cos(a) * rad;
      const y = cy + Math.sin(a) * rad;
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();
  };

  const rStar = rBandIn * 0.995;
  // Bold primary hexagram + delicate inner parallel double-line chords
  drawHexTriangle(0, rStar, 14.0, 1.0);
  drawHexTriangle(1, rStar, 14.0, 1.0);
  drawHexTriangle(0, rStar * 0.945, 5.2, 0.74);
  drawHexTriangle(1, rStar * 0.945, 5.2, 0.74);

  // Subtle connecting hexagon linking the 6 star vertices + radial energy spokes
  ctx.save();
  ctx.globalAlpha = 0.62;
  ctx.lineWidth = 6.0;
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = hexAngles[i];
    const x = cx + Math.cos(a) * (rStar * 0.99);
    const y = cy + Math.sin(a) * (rStar * 0.99);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.stroke();

  // Inner secondary rotated hexagram inside the core hexagon for intricate sacred-geometry depth
  ctx.lineWidth = 5.0;
  ctx.globalAlpha = 0.56;
  const rSub = rStar * 0.575;
  for (let tri = 0; tri < 2; tri++) {
    ctx.beginPath();
    for (let k = 0; k < 3; k++) {
      const a = hexAngles[(tri + k * 2) % 6] + Math.PI / 6;
      const x = cx + Math.cos(a) * rSub;
      const y = cy + Math.sin(a) * rSub;
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();

  /* 5. Abstract wedge geometric marks nestled between hexagram arms */
  for (let i = 0; i < 6; i++) {
    const a = hexAngles[i] + Math.PI / 6;
    const rw = rStar * 0.74;
    drawAbstractArcaneMark(ctx, cx + Math.cos(a) * rw, cy + Math.sin(a) * rw, a, 54, i + 2);
  }

  /* 6. Central Blood-Moon Portal Rings (framing the vertical crimson pillar base) */
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.beginPath();
  ctx.arc(cx, cy, rStar * 0.345, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ring(rStar * 0.355, 13.0, 1.0);
  ring(rStar * 0.320, 5.5, 0.76);
  ring(rStar * 0.255, 9.5, 0.92);
  ring(rStar * 0.228, 4.0, 0.66);

  // Delicate radial solar-eclipse degree ticks inside central portal collar
  ctx.save();
  ctx.lineWidth = 4.2;
  ctx.globalAlpha = 0.72;
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    const r0 = rStar * 0.262;
    const r1 = rStar * (i % 3 === 0 ? 0.312 : 0.292);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.restore();

  /* 7. Six Perimeter Moon-Phase Medallions (on top of the outer band at hex vertices) */
  const medR = R * 0.142;
  for (let i = 0; i < 6; i++) {
    const a = hexAngles[i];
    const mx = cx + Math.cos(a) * rMidRing;
    const my = cy + Math.sin(a) * rMidRing;
    drawMoonMedallion(ctx, mx, my, medR, a, i);
  }

  /* 8. Soft pre-blurred glow texture for creamy crimson bloom halo around sigil lines */
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = SIGIL_GLOW_SIZE;
  glowCanvas.height = SIGIL_GLOW_SIZE;
  const gctx = glowCanvas.getContext('2d');
  gctx.clearRect(0, 0, SIGIL_GLOW_SIZE, SIGIL_GLOW_SIZE);
  gctx.filter = 'blur(8px)';
  gctx.drawImage(canvas, 0, 0, SIGIL_GLOW_SIZE, SIGIL_GLOW_SIZE);
  gctx.filter = 'none';

  const sigilTex = new CanvasTexture(canvas);
  sigilTex.wrapS = ClampToEdgeWrapping;
  sigilTex.wrapT = ClampToEdgeWrapping;
  sigilTex.minFilter = LinearMipmapLinearFilter;
  sigilTex.magFilter = LinearFilter;
  sigilTex.generateMipmaps = true;
  sigilTex.needsUpdate = true;

  const glowTex = new CanvasTexture(glowCanvas);
  glowTex.wrapS = ClampToEdgeWrapping;
  glowTex.wrapT = ClampToEdgeWrapping;
  glowTex.minFilter = LinearFilter;
  glowTex.magFilter = LinearFilter;
  glowTex.generateMipmaps = false;
  glowTex.needsUpdate = true;

  return { sigilTex, glowTex };
}
