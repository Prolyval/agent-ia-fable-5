import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  ClampToEdgeWrapping,
  DynamicDrawUsage,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  PlaneGeometry,
  Vector3
} from 'three';
import { clamp, lerp, smoothstep } from '../../../utils/math.js';

/* Scratch vectors (zero per-frame heap allocations) */
const _refVec = new Vector3();
const _vA = new Vector3();
const _vB = new Vector3();
const _vC = new Vector3();
const _outward = new Vector3();

/** Flat floor quad lying on Y = 0, facing +Y. */
export function buildFloorQuad(size = 10) {
  return new PlaneGeometry(size, size).rotateX(-Math.PI * 0.5);
}

/**
 * Pre-allocated dynamic swept tube rig for the 8 kraken tentacles and the 12
 * flung liquid-ink splash whips. Rebuilt in place with zero heap allocations.
 */
export function createInkTubeRig(lengthSegs = 60, radialSegs = 16, ctrlCount = 7) {
  const vertCount = (lengthSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const normals = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = [];

  let vi = 0;
  for (let i = 0; i <= lengthSegs; i++) {
    const s = i / lengthSegs;
    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      uvs[vi * 2 + 0] = s;
      uvs[vi * 2 + 1] = u;
      vi++;
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < lengthSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = a + 1;
      const c = (i + 1) * stride + j;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(positions, 3);
  const normAttr = new BufferAttribute(normals, 3);
  posAttr.setUsage(DynamicDrawUsage);
  normAttr.setUsage(DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('normal', normAttr);
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);

  return {
    geo,
    positions,
    normals,
    posAttr,
    normAttr,
    lengthSegs,
    radialSegs,
    ctrl: Array.from({ length: ctrlCount }, () => new Vector3()),
    spinePos: Array.from({ length: lengthSegs + 1 }, () => new Vector3()),
    spineTan: Array.from({ length: lengthSegs + 1 }, () => new Vector3()),
    spineNorm: Array.from({ length: lengthSegs + 1 }, () => new Vector3()),
    spineBinorm: Array.from({ length: lengthSegs + 1 }, () => new Vector3()),
    cosRing: Float32Array.from({ length: radialSegs + 1 }, (_, j) => Math.cos((j / radialSegs) * Math.PI * 2)),
    sinRing: Float32Array.from({ length: radialSegs + 1 }, (_, j) => Math.sin((j / radialSegs) * Math.PI * 2))
  };
}

/** Allocation-free Catmull-Rom spline sampler. */
export function sampleCatmullRom(pts, u, out) {
  const n = pts.length;
  const maxSeg = n - 1;
  const scaled = clamp(u, 0, 1) * maxSeg;
  const i1 = Math.min(maxSeg - 1, Math.floor(scaled));
  const t = scaled - i1;

  const p0 = pts[Math.max(0, i1 - 1)];
  const p1 = pts[i1];
  const p2 = pts[Math.min(maxSeg, i1 + 1)];
  const p3 = pts[Math.min(maxSeg, i1 + 2)];

  const t2 = t * t;
  const t3 = t2 * t;

  out.set(
    0.5 * ((2 * p1.x) + (-p0.x + p2.x) * t + (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 + (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
    0.5 * ((2 * p1.y) + (-p0.y + p2.y) * t + (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 + (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    0.5 * ((2 * p1.z) + (-p0.z + p2.z) * t + (2 * p0.z - 5 * p1.z + 4 * p2.z - p3.z) * t2 + (-p0.z + 3 * p1.z - 3 * p2.z + p3.z) * t3)
  );
  return out;
}

/**
 * Rebuild a swept calligraphic ink tube in place using twist-free Bishop frames.
 * Supports muscular brush-stroke kraken tentacles and thin splash ink whips.
 */
export function updateInkTubeRig(rig, {
  baseRadius = 0.28,
  midRadius = 0.22,
  tipRadius = 0.015,
  visibleFrac = 1.0,
  flatten = 0.72,
  shotTime = 0.0,
  seed = 0.0,
  isWhip = false,
  swell = 0.0
}) {
  const L = rig.lengthSegs;
  const R = rig.radialSegs;
  const { ctrl, spinePos, spineTan, spineNorm, spineBinorm, positions, normals, cosRing, sinRing } = rig;

  const vFrac = clamp(visibleFrac, 0.02, 1.0);
  for (let i = 0; i <= L; i++) {
    const s = (i / L) * vFrac;
    sampleCatmullRom(ctrl, s, spinePos[i]);
  }

  for (let i = 0; i <= L; i++) {
    if (i === 0) spineTan[i].subVectors(spinePos[1], spinePos[0]);
    else if (i === L) spineTan[i].subVectors(spinePos[L], spinePos[L - 1]);
    else spineTan[i].subVectors(spinePos[i + 1], spinePos[i - 1]);
    if (spineTan[i].lengthSq() < 1e-8) spineTan[i].set(0, 1, 0);
    else spineTan[i].normalize();
  }

  // Twist-free Bishop parallel transport frame
  _refVec.set(0, 0, 1);
  if (Math.abs(spineTan[0].dot(_refVec)) > 0.92) _refVec.set(1, 0, 0);
  spineNorm[0].copy(_refVec).addScaledVector(spineTan[0], -spineTan[0].dot(_refVec)).normalize();
  spineBinorm[0].crossVectors(spineTan[0], spineNorm[0]).normalize();

  for (let i = 1; i <= L; i++) {
    const T = spineTan[i];
    const prevN = spineNorm[i - 1];
    spineNorm[i].copy(prevN).addScaledVector(T, -prevN.dot(T));
    if (spineNorm[i].lengthSq() < 1e-8) {
      _refVec.set(1, 0, 0);
      if (Math.abs(T.dot(_refVec)) > 0.9) _refVec.set(0, 0, 1);
      spineNorm[i].copy(_refVec).addScaledVector(T, -T.dot(_refVec));
    }
    spineNorm[i].normalize();
    spineBinorm[i].crossVectors(T, spineNorm[i]).normalize();
  }

  const stride = R + 1;

  for (let i = 0; i <= L; i++) {
    const s = i / L;
    const P = spinePos[i];
    const N = spineNorm[i];
    const B = spineBinorm[i];

    let r;
    if (isWhip) {
      // Sleek liquid-ink splash whip: wide root -> tapering sinuous stream -> droplet tip
      const baseFlare = Math.pow(1.0 - smoothstep(0.0, 0.25, s), 1.8) * 0.7;
      const bead = Math.sin(s * 16.0 - shotTime * 5.0 + seed * 3.0) * 0.14 * smoothstep(0.15, 0.85, s);
      const tipDrop = Math.exp(-Math.pow((s - 0.90) / 0.07, 2)) * 0.45;
      const taper = lerp(baseRadius, tipRadius, Math.pow(s, 0.72));
      const tipClose = s > 0.92 ? Math.pow(Math.max(0.0, 1.0 - (s - 0.92) / 0.08), 0.5) : 1.0;
      r = taper * (1.0 + baseFlare + bead + tipDrop) * (i === L ? 0.001 : Math.max(0.001, tipClose));
    } else {
      // Calligraphic Kraken Tentacle profile:
      // Smooth flared ink root -> thick sculptural sweeping body -> graceful calligraphic brush-tip taper!
      const rootFlare = Math.pow(1.0 - smoothstep(0.0, 0.16, s), 1.9) * 0.28;
      const belly = Math.sin(clamp(s * 1.12, 0, 1) * Math.PI) * 0.24 * (1.0 + swell * 0.45);
      const baseToMid = lerp(baseRadius, midRadius, smoothstep(0.0, 0.56, s));
      const tipTaper = lerp(baseToMid, tipRadius, Math.pow(smoothstep(0.58, 1.0, s), 1.32));
      const organicRipple =
        Math.sin(s * 11.0 - shotTime * 3.1 + seed * 4.3) * 0.068 * smoothstep(0.08, 0.28, s) * smoothstep(0.95, 0.65, s);
      const sharpTip = s > 0.91 ? Math.pow(Math.max(0.0, 1.0 - (s - 0.91) / 0.09), 0.62) : 1.0;
      r = (tipTaper * (1.0 + rootFlare + belly + organicRipple)) * (i === L ? 0.001 : Math.max(0.001, sharpTip));
    }

    // Subtle ribbon-blade cross section (full volumetric 3D but slightly calligraphic!)
    const flatN = isWhip ? 1.0 : lerp(0.92, flatten, smoothstep(0.18, 0.82, s));
    const flatB = isWhip ? 1.0 : lerp(1.04, 1.22, smoothstep(0.18, 0.82, s));

    for (let j = 0; j <= R; j++) {
      const ca = cosRing[j] * flatN;
      const sa = sinRing[j] * flatB;
      const ux = N.x * ca + B.x * sa;
      const uy = N.y * ca + B.y * sa;
      const uz = N.z * ca + B.z * sa;

      const idx = (i * stride + j) * 3;
      positions[idx + 0] = P.x + ux * r;
      positions[idx + 1] = P.y + uy * r;
      positions[idx + 2] = P.z + uz * r;
    }
  }

  // Smooth outward vertex normals
  for (let i = 0; i <= L; i++) {
    const iPrev = Math.max(0, i - 1);
    const iNext = Math.min(L, i + 1);
    const P = spinePos[i];
    for (let j = 0; j <= R; j++) {
      const jPrev = (j - 1 + R) % R;
      const jNext = (j + 1) % R;

      const curIdx = (i * stride + j) * 3;
      const idxP = (iPrev * stride + j) * 3;
      const idxN = (iNext * stride + j) * 3;
      const idxL = (i * stride + jPrev) * 3;
      const idxR = (i * stride + jNext) * 3;

      _vA.set(positions[idxN] - positions[idxP], positions[idxN + 1] - positions[idxP + 1], positions[idxN + 2] - positions[idxP + 2]);
      _vB.set(positions[idxR] - positions[idxL], positions[idxR + 1] - positions[idxL + 1], positions[idxR + 2] - positions[idxL + 2]);

      if (i === L) {
        _vC.copy(spineTan[L]);
      } else {
        _vC.crossVectors(_vB, _vA);
        _outward.set(positions[curIdx] - P.x, positions[curIdx + 1] - P.y, positions[curIdx + 2] - P.z);
        if (_vC.lengthSq() < 1e-10) {
          _vC.copy(_outward);
        } else if (_vC.dot(_outward) < 0) {
          _vC.negate();
        }
        if (_vC.lengthSq() < 1e-10) _vC.set(0, 1, 0);
        else _vC.normalize();
      }

      normals[curIdx + 0] = _vC.x;
      normals[curIdx + 1] = _vC.y;
      normals[curIdx + 2] = _vC.z;
    }
  }

  rig.posAttr.needsUpdate = true;
  rig.normAttr.needsUpdate = true;
}

/**
 * Polar open cylinder displaced in vertex shader into jagged 3D liquid-ink splash crowns.
 */
export function buildInkCrownGeometry(radialSegs = 128, heightSegs = 18) {
  const vertCount = (heightSegs + 1) * (radialSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = [];

  let vi = 0;
  for (let hi = 0; hi <= heightSegs; hi++) {
    const v = hi / heightSegs;
    for (let ri = 0; ri <= radialSegs; ri++) {
      const u = ri / radialSegs;
      const ang = u * Math.PI * 2;
      positions[vi * 3 + 0] = Math.cos(ang);
      positions[vi * 3 + 1] = v;
      positions[vi * 3 + 2] = Math.sin(ang);
      uvs[vi * 2 + 0] = u;
      uvs[vi * 2 + 1] = v;
      vi++;
    }
  }

  const stride = radialSegs + 1;
  for (let hi = 0; hi < heightSegs; hi++) {
    for (let ri = 0; ri < radialSegs; ri++) {
      const a = hi * stride + ri;
      const b = a + 1;
      const c = (hi + 1) * stride + ri;
      const d = c + 1;
      indices.push(a, c, d, a, d, b);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Analytic GPU-driven instanced billboard quad geometry for deterministic gold
 * embers/flakes/streaks and curling ink-smoke clouds.
 */
export function buildAnalyticBillboardGeometry(count) {
  const basePos = new Float32Array([
    -0.5, -0.5, 0,
     0.5, -0.5, 0,
     0.5,  0.5, 0,
    -0.5,  0.5, 0
  ]);
  const baseUv = new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]);
  const baseIdx = new Uint16Array([0, 1, 2, 0, 2, 3]);

  const start = new Float32Array(count * 3);
  const vel = new Float32Array(count * 3);
  const params = new Float32Array(count * 4);
  const extra = new Float32Array(count * 4);

  const geo = new InstancedBufferGeometry();
  geo.instanceCount = count;
  geo.setAttribute('position', new Float32BufferAttribute(basePos, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(baseUv, 2));
  geo.setIndex(new BufferAttribute(baseIdx, 1));
  geo.setAttribute('aStart', new InstancedBufferAttribute(start, 3));
  geo.setAttribute('aVel', new InstancedBufferAttribute(vel, 3));
  geo.setAttribute('aParams', new InstancedBufferAttribute(params, 4));
  geo.setAttribute('aExtra', new InstancedBufferAttribute(extra, 4));

  return { geo, start, vel, params, extra, count };
}

/** Draw a rounded rectangle path on Canvas2D. */
function traceRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Procedurally paint a 512x512 abstract geometric vermilion seal-stamp texture.
 *
 * STRICTLY abstract geometric labyrinthine/wave-coil seal motifs (NO readable
 * characters, NO kanji/hanzi, NO Latin letters) inside a bold rounded-square
 * cinnabar chop border.
 *
 * Channels packed into one RGBA CanvasTexture:
 *   R = crisp carved seal-ink strokes (0..1)
 *   G = soft blurred outer cinnabar glow halo (0..1)
 *   B = hot inner core ridges of strokes (0..1)
 */
export function buildSealStampTexture() {
  const S = 512;

  const paintPattern = (ctx, strokeScale = 1.0) => {
    ctx.clearRect(0, 0, S, S);
    ctx.strokeStyle = '#ffffff';
    ctx.fillStyle = '#ffffff';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Bold rounded-square outer seal frame
    ctx.lineWidth = 22 * strokeScale;
    traceRoundedRect(ctx, 42, 42, S - 84, S - 84, 34);
    ctx.stroke();

    // Inner subtle hairline corner-notched border frame
    ctx.lineWidth = 8 * strokeScale;
    traceRoundedRect(ctx, 72, 72, S - 144, S - 144, 18);
    ctx.stroke();

    // 2. Central vertical & horizontal architectural dividers (broken labyrinth style)
    ctx.lineWidth = 17 * strokeScale;
    ctx.beginPath();
    // Broken center cross framing 4 abstract geometric cells
    ctx.moveTo(256, 76);
    ctx.lineTo(256, 212);
    ctx.moveTo(256, 300);
    ctx.lineTo(256, 436);
    ctx.moveTo(76, 256);
    ctx.lineTo(212, 256);
    ctx.moveTo(300, 256);
    ctx.lineTo(436, 256);
    ctx.stroke();

    // Central Kraken-eye concentric abstract medallion (diamond + ring)
    ctx.lineWidth = 14 * strokeScale;
    ctx.beginPath();
    ctx.arc(256, 256, 42, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 10 * strokeScale;
    ctx.beginPath();
    ctx.moveTo(256, 232);
    ctx.lineTo(280, 256);
    ctx.lineTo(256, 280);
    ctx.lineTo(232, 256);
    ctx.closePath();
    ctx.stroke();

    // 3. Four abstract geometric labyrinth/wave-scroll quadrant sigils
    //    (purely non-linguistic symmetric meanders, spirals & parallel bars!)
    const drawQuadrantMotif = (flipX, flipY, variant) => {
      ctx.save();
      ctx.translate(256, 256);
      ctx.scale(flipX, flipY);
      ctx.lineWidth = 15 * strokeScale;

      if (variant === 0) {
        // Interlocking geometric Greek-key / wave-scroll coil
        ctx.beginPath();
        ctx.moveTo(24, 152);
        ctx.lineTo(148, 152);
        ctx.lineTo(148, 28);
        ctx.lineTo(64, 28);
        ctx.lineTo(64, 110);
        ctx.lineTo(112, 110);
        ctx.lineTo(112, 66);
        ctx.stroke();

        // Twin parallel accent bars
        ctx.beginPath();
        ctx.moveTo(26, 68);
        ctx.lineTo(26, 120);
        ctx.stroke();
      } else {
        // Abstract concentric wave-hooks + nested U-channels
        ctx.beginPath();
        ctx.moveTo(30, 152);
        ctx.lineTo(30, 44);
        ctx.quadraticCurveTo(30, 28, 48, 28);
        ctx.lineTo(148, 28);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(72, 152);
        ctx.lineTo(72, 74);
        ctx.lineTo(148, 74);
        ctx.lineTo(148, 152);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(110, 152);
        ctx.lineTo(110, 114);
        ctx.lineTo(148, 114);
        ctx.stroke();
      }

      // Corner rivet dot
      ctx.beginPath();
      ctx.arc(154, 154, 7 * strokeScale, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };

    // Rotational symmetry (2-fold alternating abstract geometric seal balance)
    drawQuadrantMotif(-1, -1, 0);
    drawQuadrantMotif(+1, -1, 1);
    drawQuadrantMotif(-1, +1, 1);
    drawQuadrantMotif(+1, +1, 0);
  };

  // Pass 1: crisp seal carving (R)
  const crispCanvas = document.createElement('canvas');
  crispCanvas.width = S;
  crispCanvas.height = S;
  const crispCtx = crispCanvas.getContext('2d');
  paintPattern(crispCtx, 1.0);

  // Pass 2: soft outer glow halo (G)
  const glowCanvas = document.createElement('canvas');
  glowCanvas.width = S;
  glowCanvas.height = S;
  const glowCtx = glowCanvas.getContext('2d');
  glowCtx.filter = 'blur(16px)';
  glowCtx.drawImage(crispCanvas, 0, 0);
  glowCtx.filter = 'none';

  // Pass 3: thinner inner hot core ridge (B)
  const coreCanvas = document.createElement('canvas');
  coreCanvas.width = S;
  coreCanvas.height = S;
  const coreCtx = coreCanvas.getContext('2d');
  paintPattern(coreCtx, 0.44);

  // Pack R, G, B into final CanvasTexture
  const outCanvas = document.createElement('canvas');
  outCanvas.width = S;
  outCanvas.height = S;
  const outCtx = outCanvas.getContext('2d');

  const dCrisp = crispCtx.getImageData(0, 0, S, S).data;
  const dGlow = glowCtx.getImageData(0, 0, S, S).data;
  const dCore = coreCtx.getImageData(0, 0, S, S).data;
  const packed = outCtx.createImageData(S, S);
  const dst = packed.data;

  for (let i = 0; i < S * S * 4; i += 4) {
    dst[i + 0] = dCrisp[i + 3]; // crisp alpha -> R
    dst[i + 1] = dGlow[i + 3];  // blurred halo -> G
    dst[i + 2] = dCore[i + 3];  // thin core ridge -> B
    dst[i + 3] = 255;
  }
  outCtx.putImageData(packed, 0, 0);

  const texture = new CanvasTexture(outCanvas);
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
