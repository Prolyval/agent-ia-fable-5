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
  RepeatWrapping,
  Vector3
} from 'three';
import { createRng } from '../../../utils/rng.js';

/** World-space half-extent of the Lichtenberg scorch floor quad (metres). */
export const LICHTENBERG_EXTENT = 8.4;

/** Flat floor quad lying on Y = 0, facing +Y. */
export function buildFloorQuad(size = 16) {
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
 * Sculpted 3D multi-layered storm cloud vortex geometry (axisymmetric for 360° orbit).
 *
 * Stacks 5 volumetric annular cloud shells forming a thick, billowing dark storm
 * canopy with a dipping front belly and a deep recessed spiral eyewall funnel:
 *   - Layer 0: main lower storm belly (dips to y = -0.44 around r = 3.2m, flares up outside)
 *   - Layer 1: mid swirling cloud deck (parallax depth + illuminated inner spiral lips)
 *   - Layer 2: upper billowing storm anvil deck
 *   - Layer 3: steep recessed inner eyewall funnel curving upward around the eye
 *   - Layer 4: soft lower turbulent apron wisps hanging beneath the canopy
 *
 * Attributes:
 *   uv.x    = radial fraction 0..1 within layer
 *   uv.y    = azimuthal fraction 0..1
 *   aLayer  = layer index 0..4
 *   aRadius = local XZ radius in metres
 */
export function buildStormVortexGeometry(radialSegs = 32, thetaSegs = 112) {
  // Two tightly coupled 3D hurricane-funnel shells (no flat stacked pancake edges):
  //   - Layer 1 (upper anvil backing) is emitted FIRST in the index buffer so it
  //     renders cleanly behind Layer 0 when viewed from below/showcase.
  //   - Layer 0 (primary billowing hurricane underside) curves smoothly around a
  //     recessed spiral eye throat (rIn ~ 0.88 m) and lifts gently toward the
  //     outer rim (rOut ~ 5.55 m) so even when tilted toward low cameras the far
  //     rim stays well above the training dummies while reading naturally from
  //     all 360 deg orbit angles.
  const layers = [
    // Drawn FIRST: Wide upper storm anvil backing (sweeps full width of upper sky)
    { id: 1, rIn: 0.84, rOut: 8.65, yProfile: (u) => {
      return 0.36 + Math.pow(u, 1.36) * 2.15;
    }},
    // Drawn SECOND: Dense billowing primary hurricane cloud canopy
    { id: 0, rIn: 0.86, rOut: 7.85, yProfile: (u) => {
      const cup = Math.pow(u, 1.38) * 1.92;
      const belly = -0.18 * Math.sin(u * Math.PI);
      return 0.04 + cup + belly;
    }}
  ];

  const vertsPerLayer = (radialSegs + 1) * (thetaSegs + 1);
  const totalVerts = vertsPerLayer * layers.length;
  const positions = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const layerIds = new Float32Array(totalVerts);
  const radii = new Float32Array(totalVerts);
  const indices = [];

  let vOff = 0;
  for (let l = 0; l < layers.length; l++) {
    const cfg = layers[l];
    let vi = vOff;
    for (let ir = 0; ir <= radialSegs; ir++) {
      const u = ir / radialSegs;
      const uWarp = u * u * 0.38 + u * 0.62;
      const r = cfg.rIn + (cfg.rOut - cfg.rIn) * uWarp;
      const baseY = cfg.yProfile(u);

      for (let it = 0; it <= thetaSegs; it++) {
        const v = it / thetaSegs;
        const ang = v * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);

        // Smooth spiral cloud billow relief (subtle sculptural thickness, no jagged kinks)
        const logSpiral = Math.log(Math.max(0.6, r)) * 3.4 - ang * 3.0;
        const billow =
          Math.sin(logSpiral + cfg.id * 1.5) * 0.075 +
          Math.cos(ang * 6.0 - r * 1.35 + cfg.id * 2.1) * 0.036;
        const edgeDamp = Math.sin(u * Math.PI);
        const y = baseY + billow * edgeDamp;

        positions[vi * 3 + 0] = ca * r;
        positions[vi * 3 + 1] = y;
        positions[vi * 3 + 2] = sa * r;
        uvs[vi * 2 + 0] = u;
        uvs[vi * 2 + 1] = v;
        layerIds[vi] = cfg.id;
        radii[vi] = r;
        vi++;
      }
    }

    const stride = thetaSegs + 1;
    for (let ir = 0; ir < radialSegs; ir++) {
      for (let it = 0; it < thetaSegs; it++) {
        const a = vOff + ir * stride + it;
        const b = a + 1;
        const c = vOff + (ir + 1) * stride + it;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    vOff += vertsPerLayer;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aLayer', new Float32BufferAttribute(layerIds, 1));
  geo.setAttribute('aRadius', new Float32BufferAttribute(radii, 1));
  geo.setIndex(indices);
  return geo;
}

/**
 * Swirling recessed vortex eye bowl sitting squarely inside the cloud ring cavity.
 */
export function buildVortexEyeGeometry(radius = 1.62, radialSegs = 18, thetaSegs = 64) {
  const verts = (radialSegs + 1) * (thetaSegs + 1);
  const positions = new Float32Array(verts * 3);
  const uvs = new Float32Array(verts * 2);
  const indices = [];

  let vi = 0;
  for (let ir = 0; ir <= radialSegs; ir++) {
    const u = ir / radialSegs;
    const r = u * radius;
    // Recessed funnel dome opening cleanly downward toward viewer
    const y = 0.14 - 0.08 * u * u;
    for (let it = 0; it <= thetaSegs; it++) {
      const v = it / thetaSegs;
      const ang = v * Math.PI * 2;
      positions[vi * 3 + 0] = Math.cos(ang) * r;
      positions[vi * 3 + 1] = y;
      positions[vi * 3 + 2] = Math.sin(ang) * r;
      uvs[vi * 2 + 0] = u;
      uvs[vi * 2 + 1] = v;
      vi++;
    }
  }

  const stride = thetaSegs + 1;
  for (let ir = 0; ir < radialSegs; ir++) {
    for (let it = 0; it < thetaSegs; it++) {
      const a = ir * stride + it;
      const b = a + 1;
      const c = (ir + 1) * stride + it;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Vertical arcane rune-light rod geometry (y = 0..1 normalised height, scaled per rod).
 * Includes a narrow beveled stone base plinth, slender cylindrical/faceted runic shaft,
 * neck collar, and rounded metallic finial orb cap at the top.
 */
export function buildRuneRodGeometry(radialSegs = 16) {
  // Profile pairs: [radius, yNorm, uvV]
  const profile = [
    [0.105, 0.000, 0.00], // base bottom
    [0.105, 0.025, 0.02], // base plinth top
    [0.078, 0.045, 0.04], // shaft bottom taper
    [0.075, 0.100, 0.08],
    [0.074, 0.500, 0.50], // shaft middle
    [0.073, 0.900, 0.92], // shaft top
    [0.084, 0.925, 0.94], // upper collar lip
    [0.068, 0.942, 0.95], // finial neck
    [0.082, 0.968, 0.97], // rounded finial bulb
    [0.064, 0.990, 0.99],
    [0.004, 1.000, 1.00]  // finial apex
  ];

  const rings = profile.length;
  const verts = rings * (radialSegs + 1);
  const positions = new Float32Array(verts * 3);
  const normals = new Float32Array(verts * 3);
  const uvs = new Float32Array(verts * 2);
  const indices = [];

  let vi = 0;
  for (let ir = 0; ir < rings; ir++) {
    const [r, y, vCoord] = profile[ir];
    // Approximate profile slope for smooth normals
    const prev = profile[Math.max(0, ir - 1)];
    const next = profile[Math.min(rings - 1, ir + 1)];
    const dr = next[0] - prev[0];
    const dy = Math.max(1e-4, next[1] - prev[1]);
    const nLen = Math.hypot(dy, dr);
    const nr = dy / nLen;
    const ny = -dr / nLen;

    for (let it = 0; it <= radialSegs; it++) {
      const u = it / radialSegs;
      const ang = u * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      positions[vi * 3 + 0] = ca * r;
      positions[vi * 3 + 1] = y;
      positions[vi * 3 + 2] = sa * r;

      normals[vi * 3 + 0] = ca * nr;
      normals[vi * 3 + 1] = ny;
      normals[vi * 3 + 2] = sa * nr;

      uvs[vi * 2 + 0] = u;
      uvs[vi * 2 + 1] = vCoord;
      vi++;
    }
  }

  const stride = radialSegs + 1;
  for (let ir = 0; ir < rings - 1; ir++) {
    for (let it = 0; it < radialSegs; it++) {
      const a = ir * stride + it;
      const b = a + 1;
      const c = (ir + 1) * stride + it;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * Abstract angular runic stroke templates (zero readable letters; pure arcane geometry).
 * Coordinates in [-0.42, 0.42] x [-0.45, 0.45].
 */
const ROD_RUNES = [
  [[0, -0.42, 0, 0.42], [0, 0.42, 0.30, 0.14], [0, 0.04, -0.28, -0.22]],
  [[-0.24, -0.40, 0.24, 0.40], [0.24, -0.40, -0.24, 0.40], [0, -0.42, 0, 0.42]],
  [[-0.26, -0.42, -0.26, 0.42], [-0.26, 0.32, 0.28, 0.02], [0.28, 0.02, -0.26, -0.28]],
  [[0, -0.42, 0, 0.42], [-0.30, 0.18, 0, 0.42], [0.30, 0.18, 0, 0.42], [-0.24, -0.14, 0.24, -0.14]],
  [[0.22, 0.42, -0.26, 0.08], [-0.26, 0.08, 0.26, -0.08], [0.26, -0.08, -0.22, -0.42]],
  [[-0.26, -0.42, -0.26, 0.42], [0.26, -0.42, 0.26, 0.42], [-0.26, 0.22, 0.26, -0.18]],
  [[0, 0.42, 0.30, 0], [0.30, 0, 0, -0.42], [0, -0.42, -0.30, 0], [-0.30, 0, 0, 0.42]],
  [[-0.24, -0.42, -0.24, 0.42], [-0.24, 0.42, 0.26, 0.16], [-0.24, 0.08, 0.26, -0.18]],
  [[0, -0.42, 0, 0.42], [-0.28, 0.26, 0.28, -0.26], [-0.28, -0.22, 0.28, 0.16]],
  [[-0.26, 0.40, 0.26, 0.40], [0, 0.40, 0, -0.42], [-0.24, -0.06, 0.24, -0.28]],
  [[0, 0.42, 0.28, 0.06], [0.28, 0.06, -0.22, -0.42], [0, 0.42, -0.28, 0.06], [-0.28, 0.06, 0.22, -0.42]],
  [[-0.24, -0.42, 0.24, 0.06], [0.24, 0.06, -0.24, 0.42], [0.18, -0.42, 0.18, 0.42]]
];

/**
 * Deterministic 512x1024 procedural arcane glyph map for the 8 rune-light rods.
 * Packs 4 vertical rune columns around the circumference so every rod reads
 * vividly from all 360° camera angles:
 *   R = crisp carved glowing runes
 *   G = soft blurred arcane bloom halo around runes
 *   B = vertical energy vein along rod flanks
 */
export function buildRuneRodTexture() {
  const W = 512;
  const H = 1024;
  const localRng = createRng('tempest-rod-runes-v1');

  const sharpCanvas = document.createElement('canvas');
  sharpCanvas.width = W;
  sharpCanvas.height = H;
  const sctx = sharpCanvas.getContext('2d');
  sctx.clearRect(0, 0, W, H);

  sctx.strokeStyle = '#ffffff';
  sctx.lineCap = 'round';
  sctx.lineJoin = 'round';

  const cols = 4;
  const rows = 11;
  const yPadTop = H * 0.09;
  const yPadBot = H * 0.07;
  const cellH = (H - yPadTop - yPadBot) / rows;
  const colW = W / cols;

  for (let c = 0; c < cols; c++) {
    const cx = (c + 0.5) * colW;
    // Subtle vertical arcane channel hairline behind glyphs
    sctx.lineWidth = 3.5;
    sctx.globalAlpha = 0.22;
    sctx.beginPath();
    sctx.moveTo(cx, yPadTop * 0.85);
    sctx.lineTo(cx, H - yPadBot * 0.85);
    sctx.stroke();

    // Crisp glowing rune glyphs stacked vertically
    sctx.globalAlpha = 1.0;
    sctx.lineWidth = 10.5;
    for (let r = 0; r < rows; r++) {
      const cy = yPadTop + (r + 0.5) * cellH;
      const gIdx = Math.floor(localRng.random() * ROD_RUNES.length);
      const strokes = ROD_RUNES[gIdx];
      const sx = colW * 0.48;
      const sy = cellH * 0.72;
      const flipX = localRng.random() < 0.5 ? 1 : -1;

      sctx.beginPath();
      for (let k = 0; k < strokes.length; k++) {
        const [x0, y0, x1, y1] = strokes[k];
        sctx.moveTo(cx + x0 * sx * flipX, cy - y0 * sy);
        sctx.lineTo(cx + x1 * sx * flipX, cy - y1 * sy);
      }
      sctx.stroke();

      // Tiny horizontal rune dot / tick divider between glyphs
      if (r < rows - 1 && (r + c) % 2 === 0) {
        sctx.lineWidth = 5.0;
        sctx.beginPath();
        sctx.moveTo(cx - sx * 0.26, cy + cellH * 0.5);
        sctx.lineTo(cx + sx * 0.26, cy + cellH * 0.5);
        sctx.stroke();
        sctx.lineWidth = 10.5;
      }
    }
  }

  // Blur pass for G halo channel
  const blurCanvas = document.createElement('canvas');
  blurCanvas.width = W;
  blurCanvas.height = H;
  const bctx = blurCanvas.getContext('2d');
  bctx.clearRect(0, 0, W, H);
  bctx.filter = 'blur(12px)';
  bctx.drawImage(sharpCanvas, 0, 0);
  bctx.filter = 'blur(4px)';
  bctx.drawImage(sharpCanvas, 0, 0);
  bctx.filter = 'none';

  // Combine into packed RGBA canvas
  const outCanvas = document.createElement('canvas');
  outCanvas.width = W;
  outCanvas.height = H;
  const octx = outCanvas.getContext('2d');
  const sharpData = sctx.getImageData(0, 0, W, H).data;
  const blurData = bctx.getImageData(0, 0, W, H).data;
  const outImg = octx.createImageData(W, H);
  const dst = outImg.data;

  for (let i = 0; i < W * H; i++) {
    const i4 = i * 4;
    const sharpA = sharpData[i4 + 3];
    const blurA = blurData[i4 + 3];
    const x = i % W;
    const colDist = Math.abs(((x % colW) / colW) - 0.5) * 2.0;
    const vein = Math.max(0, 1.0 - colDist * 1.45);
    dst[i4 + 0] = sharpA;
    dst[i4 + 1] = blurA;
    dst[i4 + 2] = Math.round(vein * 255);
    dst[i4 + 3] = 255;
  }
  octx.putImageData(outImg, 0, 0);

  const tex = new CanvasTexture(outCanvas);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Deterministic 1024x1024 procedural Lichtenberg fractal scorch texture spanning
 * world XZ `[-LICHTENBERG_EXTENT, +LICHTENBERG_EXTENT]`.
 *
 * Explicitly routes primary dendritic lightning fractures from `(0, 0)` straight
 * up to and around all 3 training dummy bases (`left`, `right`, `back`), plus 9
 * additional 360° radiating fractal trunks with recursive 2nd- and 3rd-order forks.
 *
 * Packed RGBA channels:
 *   R = razor-sharp Lichtenberg core fracture veins
 *   G = wide molten glow halo around veins
 *   B = dark charred soot footprint (central crater + branch borders + dummy scorch)
 *   A = thermal thickness weight (thick primary trunks cool slower than fine twigs)
 */
export function buildLichtenbergTexture(dummyTargets = []) {
  const SIZE = 1024;
  const EXT = LICHTENBERG_EXTENT;
  const localRng = createRng('tempest-lichtenberg-tree-v2');

  const toPxX = (wx) => ((wx / EXT) * 0.5 + 0.5) * SIZE;
  // Note: PlaneGeometry rotated -PI/2 around X maps v = 0 at +Z (front) and v = 1 at -Z (back).
  // CanvasTexture has flipY = true, so canvas Y = 0 maps to v = 1 (-Z back), Y = SIZE maps to v = 0 (+Z front).
  const toPxY = (wz) => ((wz / EXT) * 0.5 + 0.5) * SIZE;

  // Build deterministic dendritic tree segments: { x0, z0, x1, z1, width, order }
  const segments = [];

  function growBranch(x, z, angle, maxLen, startWidth, order, guideTarget = null) {
    let cx = x;
    let cz = z;
    let curAng = angle;
    let walked = 0;
    const stepBase = order === 0 ? 0.22 : order === 1 ? 0.17 : 0.13;
    const maxSteps = Math.max(3, Math.ceil(maxLen / stepBase));

    for (let s = 0; s < maxSteps && walked < maxLen; s++) {
      const frac = walked / Math.max(0.1, maxLen);
      const stepLen = stepBase * (0.78 + localRng.random() * 0.48);

      // Keep hero dummy trunks homing smoothly toward the dummy's base until they reach it!
      if (guideTarget) {
        const dx = guideTarget.x - cx;
        const dz = guideTarget.z - cz;
        const dRem = Math.hypot(dx, dz);
        if (dRem > 0.35 && Math.hypot(cx, cz) < Math.hypot(guideTarget.x, guideTarget.z) + 0.25) {
          const desired = Math.atan2(dz, dx);
          const diff = Math.atan2(Math.sin(desired - curAng), Math.cos(desired - curAng));
          curAng += diff * 0.44 + (localRng.random() - 0.5) * 0.34;
        } else {
          curAng += (localRng.random() - 0.5) * 0.42;
        }
      } else {
        // Gentle homing back toward original radial bearing so branches fan cleanly like real Lichtenberg arcs
        const bearingDiff = Math.atan2(Math.sin(angle - curAng), Math.cos(angle - curAng));
        const jitter = order === 0 ? 0.42 : order === 1 ? 0.54 : 0.68;
        curAng += bearingDiff * 0.16 + (localRng.random() - 0.5) * jitter;
      }

      const nx = cx + Math.cos(curAng) * stepLen;
      const nz = cz + Math.sin(curAng) * stepLen;
      const w = startWidth * Math.pow(Math.max(0.08, 1.0 - frac * 0.82), 0.72);

      segments.push({ x0: cx, z0: cz, x1: nx, z1: nz, width: w, order });

      // Spawn recursive Lichtenberg forks
      const rNow = Math.hypot(nx, nz);
      if (order === 0 && rNow > 1.05 && frac < 0.90) {
        const forkChance = rNow > 2.2 ? 0.56 : 0.34;
        if (localRng.random() < forkChance) {
          const side = localRng.random() < 0.5 ? 1 : -1;
          const forkAng = curAng + side * (0.34 + localRng.random() * 0.46);
          const forkLen = (maxLen - walked) * (0.45 + localRng.random() * 0.42);
          if (forkLen > 0.55) {
            growBranch(nx, nz, forkAng, Math.min(forkLen, 3.6), w * 0.66, 1, null);
          }
        }
      } else if (order === 1 && frac > 0.18 && frac < 0.85 && localRng.random() < 0.48) {
        const side = localRng.random() < 0.5 ? 1 : -1;
        const twigAng = curAng + side * (0.36 + localRng.random() * 0.52);
        const twigLen = (maxLen - walked) * (0.42 + localRng.random() * 0.44);
        if (twigLen > 0.28) {
          growBranch(nx, nz, twigAng, Math.min(twigLen, 1.85), w * 0.62, 2, null);
        }
      } else if (order === 2 && frac > 0.25 && frac < 0.75 && localRng.random() < 0.30) {
        const side = localRng.random() < 0.5 ? 1 : -1;
        const microAng = curAng + side * (0.40 + localRng.random() * 0.55);
        growBranch(nx, nz, microAng, 0.45 + localRng.random() * 0.45, w * 0.58, 3, null);
      }

      cx = nx;
      cz = nz;
      walked += stepLen;
      if (Math.hypot(cx, cz) > EXT * 0.96) break;
    }
  }

  // 1. Hero trunks aimed straight at each training dummy base (reaching r ~ 6.8..7.6 m!)
  const usedAngles = [];
  for (let i = 0; i < dummyTargets.length; i++) {
    const tgt = dummyTargets[i];
    const ang = Math.atan2(tgt.z, tgt.x);
    usedAngles.push(ang);
    growBranch(Math.cos(ang) * 0.18, Math.sin(ang) * 0.18, ang, 7.25, 10.5, 0, tgt);
    // Add flanking secondary roots hugging right around the dummy base
    for (const side of [-1, 1]) {
      const fAng = ang + side * 0.34;
      growBranch(tgt.x * 0.92, tgt.z * 0.92, fAng, 1.55, 5.2, 1, null);
    }
  }

  // 2. Remaining 9 primary trunks distributed evenly around 360° (especially dramatic foreground fan!)
  const extraBearingsDeg = [
    68, 96, 124, // lush front foreground fan!
    176, 4,      // wide left & right flanks
    -24, -56, -124, -156 // rear wings flanking back dummy
  ];
  for (let i = 0; i < extraBearingsDeg.length; i++) {
    const ang = (extraBearingsDeg[i] * Math.PI) / 180 + (localRng.random() - 0.5) * 0.08;
    const isFront = Math.sin(ang) > 0.15;
    const maxLen = isFront ? (7.4 + localRng.random() * 0.7) : (6.3 + localRng.random() * 1.1);
    const baseW = isFront ? 10.5 : 8.6;
    growBranch(Math.cos(ang) * 0.18, Math.sin(ang) * 0.18, ang, maxLen, baseW, 0, null);
  }

  // 3. Paint crisp core canvas (R) & thermal thickness canvas (A)
  const coreCanvas = document.createElement('canvas');
  coreCanvas.width = SIZE;
  coreCanvas.height = SIZE;
  const cctx = coreCanvas.getContext('2d');
  cctx.clearRect(0, 0, SIZE, SIZE);
  cctx.lineCap = 'round';
  cctx.lineJoin = 'round';

  const weightCanvas = document.createElement('canvas');
  weightCanvas.width = SIZE;
  weightCanvas.height = SIZE;
  const wctx = weightCanvas.getContext('2d');
  wctx.clearRect(0, 0, SIZE, SIZE);
  wctx.lineCap = 'round';
  wctx.lineJoin = 'round';

  // Draw fine orders first, thick trunks on top
  for (let passOrder = 3; passOrder >= 0; passOrder--) {
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      if (seg.order !== passOrder) continue;
      const x0 = toPxX(seg.x0);
      const y0 = toPxY(seg.z0);
      const x1 = toPxX(seg.x1);
      const y1 = toPxY(seg.z1);

      const coreAlpha = passOrder === 0 ? 1.0 : passOrder === 1 ? 0.90 : passOrder === 2 ? 0.76 : 0.58;
      cctx.strokeStyle = `rgba(255,255,255,${coreAlpha})`;
      cctx.lineWidth = Math.max(1.25, seg.width * 0.62);
      cctx.beginPath();
      cctx.moveTo(x0, y0);
      cctx.lineTo(x1, y1);
      cctx.stroke();

      const thermVal = passOrder === 0 ? 255 : passOrder === 1 ? 195 : passOrder === 2 ? 135 : 90;
      wctx.strokeStyle = `rgb(${thermVal},${thermVal},${thermVal})`;
      wctx.lineWidth = Math.max(3.5, seg.width * 1.45);
      wctx.beginPath();
      wctx.moveTo(x0, y0);
      wctx.lineTo(x1, y1);
      wctx.stroke();
    }
  }

  // Central jagged scorched starburst core at (0, 0)!
  const cx0 = SIZE * 0.5;
  const cy0 = SIZE * 0.5;
  cctx.strokeStyle = '#ffffff';
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.25;
    const len = 34 + (i % 2) * 18;
    cctx.lineWidth = 5.5;
    cctx.beginPath();
    cctx.moveTo(cx0, cy0);
    cctx.lineTo(cx0 + Math.cos(a) * len * 0.55 + Math.sin(a) * 6, cy0 + Math.sin(a) * len * 0.55 - Math.cos(a) * 6);
    cctx.lineTo(cx0 + Math.cos(a) * len, cy0 + Math.sin(a) * len);
    cctx.stroke();
  }

  // 4. Molten halo canvas (G): multi-radius blur of core lines
  const haloCanvas = document.createElement('canvas');
  haloCanvas.width = SIZE;
  haloCanvas.height = SIZE;
  const hctx = haloCanvas.getContext('2d');
  hctx.clearRect(0, 0, SIZE, SIZE);
  hctx.filter = 'blur(4px)';
  hctx.drawImage(coreCanvas, 0, 0);
  hctx.filter = 'blur(12px)';
  hctx.drawImage(coreCanvas, 0, 0);
  hctx.filter = 'none';

  // 5. Charred soot footprint canvas (B): wide soft blast crater + scorched branch borders + dummy base scorch
  const sootCanvas = document.createElement('canvas');
  sootCanvas.width = SIZE;
  sootCanvas.height = SIZE;
  const sctx = sootCanvas.getContext('2d');
  sctx.clearRect(0, 0, SIZE, SIZE);
  sctx.filter = 'blur(22px)';
  sctx.drawImage(coreCanvas, 0, 0);
  sctx.filter = 'none';

  // Central dark blast crater
  const craterR = (2.15 / EXT) * (SIZE * 0.5);
  const cGrad = sctx.createRadialGradient(cx0, cy0, craterR * 0.12, cx0, cy0, craterR);
  cGrad.addColorStop(0.0, 'rgba(255,255,255,0.95)');
  cGrad.addColorStop(0.52, 'rgba(255,255,255,0.58)');
  cGrad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
  sctx.fillStyle = cGrad;
  sctx.beginPath();
  sctx.arc(cx0, cy0, craterR, 0, Math.PI * 2);
  sctx.fill();

  // Subtle scorch rings beneath each struck dummy base
  for (let i = 0; i < dummyTargets.length; i++) {
    const dx = toPxX(dummyTargets[i].x);
    const dy = toPxY(dummyTargets[i].z);
    const dr = (1.15 / EXT) * (SIZE * 0.5);
    const dGrad = sctx.createRadialGradient(dx, dy, dr * 0.1, dx, dy, dr);
    dGrad.addColorStop(0.0, 'rgba(255,255,255,0.72)');
    dGrad.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    sctx.fillStyle = dGrad;
    sctx.beginPath();
    sctx.arc(dx, dy, dr, 0, Math.PI * 2);
    sctx.fill();
  }

  // 6. Pack RGBA into final texture canvas
  const finalCanvas = document.createElement('canvas');
  finalCanvas.width = SIZE;
  finalCanvas.height = SIZE;
  const fctx = finalCanvas.getContext('2d');
  const coreD = cctx.getImageData(0, 0, SIZE, SIZE).data;
  const haloD = hctx.getImageData(0, 0, SIZE, SIZE).data;
  const sootD = sctx.getImageData(0, 0, SIZE, SIZE).data;
  const weightD = wctx.getImageData(0, 0, SIZE, SIZE).data;
  const outImg = fctx.createImageData(SIZE, SIZE);
  const dst = outImg.data;

  for (let i = 0; i < SIZE * SIZE; i++) {
    const i4 = i * 4;
    dst[i4 + 0] = coreD[i4 + 3];
    dst[i4 + 1] = haloD[i4 + 3];
    dst[i4 + 2] = sootD[i4 + 3];
    dst[i4 + 3] = Math.max(85, weightD[i4 + 0]);
  }
  fctx.putImageData(outImg, 0, 0);

  const tex = new CanvasTexture(finalCanvas);
  tex.wrapS = ClampToEdgeWrapping;
  tex.wrapT = ClampToEdgeWrapping;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 3D upward-flaring spiky cyan-white plasma crown shards erupting around the
 * center strike point during reads identically from all 360° angles.
 */
export function buildFloorBurstSpikesGeometry(shardCount = 20) {
  const localRng = createRng('tempest-floor-spikes-v2');
  const vertsPerShard = 8; // 2 crossed vertical blades (4 verts each) per shard
  const positions = new Float32Array(shardCount * vertsPerShard * 3);
  const uvs = new Float32Array(shardCount * vertsPerShard * 2);
  const meta = new Float32Array(shardCount * vertsPerShard * 4); // (ang, rBase, height, seed)
  const indices = [];

  let vi = 0;
  for (let i = 0; i < shardCount; i++) {
    const ang = (i / shardCount) * Math.PI * 2 + (localRng.random() - 0.5) * 0.16;
    const ringTier = i % 3; // 0: tight inner spikes, 1: mid jagged tongues, 2: outer flaring tips
    const rBase = ringTier === 0 ? (0.36 + localRng.random() * 0.34)
      : ringTier === 1 ? (0.82 + localRng.random() * 0.48)
      : (1.28 + localRng.random() * 0.52);
    const height = ringTier === 0 ? (0.85 + localRng.random() * 0.50)
      : ringTier === 1 ? (0.65 + localRng.random() * 0.42)
      : (0.42 + localRng.random() * 0.34);
    const halfW = (0.075 + localRng.random() * 0.065) * (ringTier === 2 ? 1.1 : 1.0);
    const leanOut = 0.28 + localRng.random() * 0.46;
    const seed = localRng.random();

    const rx = Math.cos(ang);
    const rz = Math.sin(ang);
    const tx = -rz;
    const tz = rx;

    const baseX = rx * rBase;
    const baseZ = rz * rBase;
    const tipX = rx * (rBase + leanOut);
    const tipZ = rz * (rBase + leanOut);

    // Blade 0 (tangential width) + Blade 1 (radial width) -> solid 3D X-shard from any orbit angle!
    for (let b = 0; b < 2; b++) {
      const wx = b === 0 ? tx * halfW : rx * halfW;
      const wz = b === 0 ? tz * halfW : rz * halfW;
      const baseV = vi;

      // 0: bottom-left, 1: bottom-right, 2: top-right (tapered), 3: top-left (tapered)
      const pts = [
        [baseX - wx, 0.02, baseZ - wz, 0, 0],
        [baseX + wx, 0.02, baseZ + wz, 1, 0],
        [tipX + wx * 0.16, height, tipZ + wz * 0.16, 1, 1],
        [tipX - wx * 0.16, height, tipZ - wz * 0.16, 0, 1]
      ];
      for (let k = 0; k < 4; k++) {
        positions[vi * 3 + 0] = pts[k][0];
        positions[vi * 3 + 1] = pts[k][1];
        positions[vi * 3 + 2] = pts[k][2];
        uvs[vi * 2 + 0] = pts[k][3];
        uvs[vi * 2 + 1] = pts[k][4];
        meta[vi * 4 + 0] = ang;
        meta[vi * 4 + 1] = rBase;
        meta[vi * 4 + 2] = height;
        meta[vi * 4 + 3] = seed;
        vi++;
      }
      indices.push(baseV, baseV + 1, baseV + 2, baseV, baseV + 2, baseV + 3);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aMeta', new Float32BufferAttribute(meta, 4));
  geo.setIndex(indices);
  return geo;
}

/* Scratch vectors for zero-allocation dynamic 3D lightning mesh updates */
const _dir = new Vector3();
const _sideA = new Vector3();
const _sideB = new Vector3();
const _refUp = new Vector3(0, 1, 0);
const _refAlt = new Vector3(1, 0, 0);

/**
 * Pre-allocated dynamic 3D crossed-quad lightning tube pool (ZERO per-frame heap allocations).
 *
 * Each segment writes 2 orthogonal quads (8 vertices, 4 triangles) around segment `(A -> B)`,
 * giving true 3D thickness and additive glow halos visible from all 360° orbit angles.
 *
 * Per-vertex `aBoltData = (intensity, colorMix, edgeFade, flickerSeed)`:
 *   colorMix: 0.0 = electric violet-indigo, 0.5 = hot white-lavender, 1.0 = cyan-white
 */
export function createLightningPool(maxSegments = 2000) {
  const maxVerts = maxSegments * 8;
  const maxIndices = maxSegments * 12;

  const positions = new Float32Array(maxVerts * 3);
  const uvs = new Float32Array(maxVerts * 2);
  const boltData = new Float32Array(maxVerts * 4);
  const indices = new Uint32Array(maxIndices);

  for (let s = 0; s < maxSegments; s++) {
    const vBase = s * 8;
    const iBase = s * 12;
    // Quad A (verts 0..3)
    indices[iBase + 0] = vBase + 0;
    indices[iBase + 1] = vBase + 1;
    indices[iBase + 2] = vBase + 2;
    indices[iBase + 3] = vBase + 0;
    indices[iBase + 4] = vBase + 2;
    indices[iBase + 5] = vBase + 3;
    // Quad B (verts 4..7)
    indices[iBase + 6] = vBase + 4;
    indices[iBase + 7] = vBase + 5;
    indices[iBase + 8] = vBase + 6;
    indices[iBase + 9] = vBase + 4;
    indices[iBase + 10] = vBase + 6;
    indices[iBase + 11] = vBase + 7;

    // Static UV layout across width (u = 0..1) and length (v = 0..1)
    for (let q = 0; q < 2; q++) {
      const qv = (vBase + q * 4) * 2;
      uvs[qv + 0] = 0; uvs[qv + 1] = 0;
      uvs[qv + 2] = 1; uvs[qv + 3] = 0;
      uvs[qv + 4] = 1; uvs[qv + 5] = 1;
      uvs[qv + 6] = 0; uvs[qv + 7] = 1;
    }
  }

  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(positions, 3);
  posAttr.setUsage(DynamicDrawUsage);
  const dataAttr = new BufferAttribute(boltData, 4);
  dataAttr.setUsage(DynamicDrawUsage);

  geo.setAttribute('position', posAttr);
  geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  geo.setAttribute('aBoltData', dataAttr);
  geo.setIndex(new BufferAttribute(indices, 1));
  geo.setDrawRange(0, 0);

  let segCount = 0;

  return {
    geo,
    maxSegments,
    begin() {
      segCount = 0;
    },
    /** Append one 3D crossed-quad bolt segment `(ax,ay,az) -> (bx,by,bz)`. */
    addSegment(ax, ay, az, bx, by, bz, wA, wB, intensity, colorMix, seed = 0) {
      if (segCount >= maxSegments) return;

      _dir.set(bx - ax, by - ay, bz - az);
      const len = _dir.length();
      if (len < 1e-4) return;
      _dir.multiplyScalar(1.0 / len);

      const ref = Math.abs(_dir.y) < 0.92 ? _refUp : _refAlt;
      _sideA.crossVectors(_dir, ref);
      const lA = _sideA.length();
      if (lA < 1e-4) _sideA.set(1, 0, 0);
      else _sideA.multiplyScalar(1.0 / lA);
      _sideB.crossVectors(_dir, _sideA).normalize();

      const vBase = segCount * 8;
      // Quad A along _sideA
      let p = vBase * 3;
      const axA = _sideA.x * wA, ayA = _sideA.y * wA, azA = _sideA.z * wA;
      const bxA = _sideA.x * wB, byA = _sideA.y * wB, bzA = _sideA.z * wB;
      positions[p + 0] = ax - axA; positions[p + 1] = ay - ayA; positions[p + 2] = az - azA;
      positions[p + 3] = ax + axA; positions[p + 4] = ay + ayA; positions[p + 5] = az + azA;
      positions[p + 6] = bx + bxA; positions[p + 7] = by + byA; positions[p + 8] = bz + bzA;
      positions[p + 9] = bx - bxA; positions[p + 10] = by - byA; positions[p + 11] = bz - bzA;

      // Quad B along _sideB
      p = (vBase + 4) * 3;
      const axB = _sideB.x * wA, ayB = _sideB.y * wA, azB = _sideB.z * wA;
      const bxB = _sideB.x * wB, byB = _sideB.y * wB, bzB = _sideB.z * wB;
      positions[p + 0] = ax - axB; positions[p + 1] = ay - ayB; positions[p + 2] = az - azB;
      positions[p + 3] = ax + axB; positions[p + 4] = ay + ayB; positions[p + 5] = az + azB;
      positions[p + 6] = bx + bxB; positions[p + 7] = by + byB; positions[p + 8] = bz + bzB;
      positions[p + 9] = bx - bxB; positions[p + 10] = by - byB; positions[p + 11] = bz - bzB;

      // Per-vertex payload
      for (let k = 0; k < 8; k++) {
        const d = (vBase + k) * 4;
        boltData[d + 0] = intensity;
        boltData[d + 1] = colorMix;
        boltData[d + 2] = (k % 4 < 2) ? 0.0 : 1.0;
        boltData[d + 3] = seed;
      }

      segCount++;
    },
    end() {
      geo.setDrawRange(0, segCount * 12);
      posAttr.needsUpdate = true;
      dataAttr.needsUpdate = true;
      return segCount;
    }
  };
}

/**
 * Shared instanced billboard geometry for zero-allocation analytic GPU particles
 * (smoke column puffs, rod spark fountains, central fire bursts, dummy impact sparks,
 * rising warm embers, and lingering cool electric motes).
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
