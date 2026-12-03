import {
  BufferGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  PlaneGeometry,
  Vector3
} from 'three';

/** Flat floor quad lying on Y = 0, facing +Y. */
export function buildFloorQuad(size = 16) {
  return new PlaneGeometry(size, size).rotateX(-Math.PI * 0.5);
}

/**
 * Helper to append a faceted box / tapered prism segment into raw geometry arrays.
 * Each vertex receives:
 *   position (vec3), normal (vec3), uv (vec2),
 *   aPart (float: 0=blade, 1=gold hilt/collar, 2=cyan gem/grip),
 *   aBladeUV (vec2: x=0 center spine .. 1 razor edge, y=axial normalized height)
 */
function createMeshBuilder() {
  const pos = [];
  const norm = [];
  const uv = [];
  const part = [];
  const bladeUV = [];
  const _a = new Vector3();
  const _b = new Vector3();
  const _c = new Vector3();
  const _e1 = new Vector3();
  const _e2 = new Vector3();
  const _n = new Vector3();

  function addTri(p0, p1, p2, uv0, uv1, uv2, partId, b0, b1, b2) {
    _a.set(p0[0], p0[1], p0[2]);
    _b.set(p1[0], p1[1], p1[2]);
    _c.set(p2[0], p2[1], p2[2]);
    _e1.subVectors(_b, _a);
    _e2.subVectors(_c, _a);
    _n.crossVectors(_e1, _e2);
    const len = _n.length();
    if (len > 1e-6) _n.divideScalar(len);
    else _n.set(0, 0, 1);

    pos.push(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
    norm.push(_n.x, _n.y, _n.z, _n.x, _n.y, _n.z, _n.x, _n.y, _n.z);
    uv.push(uv0[0], uv0[1], uv1[0], uv1[1], uv2[0], uv2[1]);
    part.push(partId, partId, partId);
    bladeUV.push(b0[0], b0[1], b1[0], b1[1], b2[0], b2[1]);
  }

  function addQuad(p0, p1, p2, p3, uv0, uv1, uv2, uv3, partId, b0, b1, b2, b3) {
    addTri(p0, p1, p2, uv0, uv1, uv2, partId, b0, b1, b2);
    addTri(p0, p2, p3, uv0, uv2, uv3, partId, b0, b2, b3);
  }

  /**
   * Loft a closed cross-section profile along a list of rings.
   * Each ring is an array of { p: [x,y,z], u: float, v: float, bx: float, by: float }
   * wound counter-clockwise when viewed from +Y looking down.
   */
  function loftRings(rings, partId, capBottom = null, capTop = null) {
    const segs = rings[0].length;
    for (let r = 0; r < rings.length - 1; r++) {
      const r0 = rings[r];
      const r1 = rings[r + 1];
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        const a = r0[i];
        const b = r0[j];
        const c = r1[j];
        const d = r1[i];
        addQuad(
          a.p, b.p, c.p, d.p,
          [a.u, a.v], [b.u, b.v], [c.u, c.v], [d.u, d.v],
          partId,
          [a.bx, a.by], [b.bx, b.by], [c.bx, c.by], [d.bx, d.by]
        );
      }
    }
    if (capBottom) {
      const r0 = rings[0];
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        const a = r0[i];
        const b = r0[j];
        addTri(
          capBottom.p, b.p, a.p,
          [capBottom.u, capBottom.v], [b.u, b.v], [a.u, a.v],
          partId,
          [capBottom.bx, capBottom.by], [b.bx, b.by], [a.bx, a.by]
        );
      }
    }
    if (capTop) {
      const rN = rings[rings.length - 1];
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        const a = rN[i];
        const b = rN[j];
        addTri(
          capTop.p, a.p, b.p,
          [capTop.u, capTop.v], [a.u, a.v], [b.u, b.v],
          partId,
          [capTop.bx, capTop.by], [a.bx, a.by], [b.bx, b.by]
        );
      }
    }
  }

  function build() {
    const geo = new BufferGeometry();
    geo.setAttribute('position', new Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new Float32BufferAttribute(norm, 3));
    geo.setAttribute('uv', new Float32BufferAttribute(uv, 2));
    geo.setAttribute('aPart', new Float32BufferAttribute(part, 1));
    geo.setAttribute('aBladeUV', new Float32BufferAttribute(bladeUV, 2));
    return geo;
  }

  return { addTri, addQuad, loftRings, build };
}

/**
 * Helper to create an 8-vertex crisp straight broadsword cross-section at height y:
 *   parallel razor cutting edges (bx=1.0), bevelled blade flats (bx=0.42),
 *   and a recessed central fuller groove/spine (bx=0.0..0.18) on BOTH front (+Z) & back (-Z)!
 *   Wound CCW looking from +Y down so outward normals face away from center.
 */
function makeBladeRing(y, halfW, halfZ, fullerW, axialV) {
  const spineZ = halfZ * 0.92;
  const ridgeW = halfW * 0.44;
  return [
    { p: [ halfW,   y,  0.0    ], u: 1.00, v: axialV, bx: 1.00, by: axialV },
    { p: [ ridgeW,  y, -halfZ  ], u: 0.72, v: axialV, bx: 0.42, by: axialV },
    { p: [ 0.0,     y, -spineZ ], u: 0.50, v: axialV, bx: 0.00, by: axialV },
    { p: [-ridgeW,  y, -halfZ  ], u: 0.28, v: axialV, bx: 0.42, by: axialV },
    { p: [-halfW,   y,  0.0    ], u: 0.00, v: axialV, bx: 1.00, by: axialV },
    { p: [-ridgeW,  y,  halfZ  ], u: 0.28, v: axialV, bx: 0.42, by: axialV },
    { p: [ 0.0,     y,  spineZ ], u: 0.50, v: axialV, bx: 0.00, by: axialV },
    { p: [ ridgeW,  y,  halfZ  ], u: 0.72, v: axialV, bx: 0.42, by: axialV }
  ];
}

/** Helper to create an octagonal ring around Y axis for grip / pommel / guard bosses. */
function makeOctRing(y, rx, rz, axialV, bx = 0.4) {
  const pts = [];
  for (let i = 0; i < 8; i++) {
    // CCW from +Y means decreasing angle in XZ (since +X x +Z = -Y, so +X -> -Z -> -X -> +Z is CCW from +Y!)
    const ang = -(i / 8) * Math.PI * 2;
    pts.push({
      p: [Math.cos(ang) * rx, y, Math.sin(ang) * rz],
      u: i / 8,
      v: axialV,
      bx,
      by: axialV
    });
  }
  return pts;
}

/**
 * Helper to create a sculpted flared cross-guard wing along +/-X (CCW around X or lofted along X).
 * Built symmetrically on both left (-X) and right (+X) sides.
 */
function addCrossGuard(b, guardY, spanX, centerH, tipH, centerZ, tipZ, wingLift = 0.03) {
  // Loft from left tip (-spanX) -> left shoulder -> center boss -> right shoulder -> right tip (+spanX)
  const slices = [
    { x: -spanX,         hy: tipH * 0.55,    hz: tipZ * 0.65,    dy: wingLift },
    { x: -spanX * 0.72,  hy: tipH,           hz: tipZ,           dy: wingLift * 0.5 },
    { x: -spanX * 0.26,  hy: centerH * 0.72, hz: centerZ * 0.85, dy: 0.0 },
    { x:  0.0,           hy: centerH,        hz: centerZ,        dy: 0.0 },
    { x:  spanX * 0.26,  hy: centerH * 0.72, hz: centerZ * 0.85, dy: 0.0 },
    { x:  spanX * 0.72,  hy: tipH,           hz: tipZ,           dy: wingLift * 0.5 },
    { x:  spanX,         hy: tipH * 0.55,    hz: tipZ * 0.65,    dy: wingLift }
  ];

  // For lofting along +X, CCW looking from +X down (-X) is: (+Y) -> (+Z) -> (-Y) -> (-Z)
  const rings = slices.map((s, idx) => {
    const u = idx / (slices.length - 1);
    const cy = guardY + s.dy;
    const edgeFlag = Math.abs(s.x) / Math.max(spanX, 1e-4);
    return [
      { p: [s.x, cy + s.hy,  0.0 ], u, v: 0.00, bx: edgeFlag, by: 0.8 },
      { p: [s.x, cy,         s.hz], u, v: 0.25, bx: 0.2,      by: 0.8 },
      { p: [s.x, cy - s.hy,  0.0 ], u, v: 0.50, bx: edgeFlag, by: 0.8 },
      { p: [s.x, cy,        -s.hz], u, v: 0.75, bx: 0.2,      by: 0.8 }
    ];
  });

  b.loftRings(
    rings,
    1.0,
    { p: [-spanX * 1.07, guardY + wingLift * 1.15, 0], u: 0, v: 0.5, bx: 1.0, by: 0.8 },
    { p: [ spanX * 1.07, guardY + wingLift * 1.15, 0], u: 1, v: 0.5, bx: 1.0, by: 0.8 }
  );
}

/**
 * 1. Instanced Spectral Anime Broadsword (~1.98 m tall, tip at y = 0 pointing DOWN).
 *    Clean, straight, parallel-edged broadsword silhouette (NO icicle taper!):
 *    Blade y = 0.00..1.42 (parallel straight edges y = 0.24..1.42, crisp spear tip 0.00..0.24),
 *    bold golden cross-guard at y = 1.46, grip y = 1.50..1.82, faceted pommel y = 1.82..1.98.
 *    Substantial 3D thickness & cross-guard depth so every sword reads bold & sleek from 360°.
 */
export function buildSpectralSwordGeometry() {
  const b = createMeshBuilder();

  // ---- Straight Parallel-Edged Broadsword Blade (partId = 0.0) ----
  const bladeRings = [
    makeBladeRing(0.11, 0.054, 0.024, 0.015, 0.08),
    makeBladeRing(0.24, 0.096, 0.042, 0.026, 0.17), // crisp tip shoulder
    makeBladeRing(0.62, 0.100, 0.044, 0.028, 0.44), // parallel straight edge
    makeBladeRing(1.04, 0.104, 0.046, 0.029, 0.73), // parallel straight edge
    makeBladeRing(1.42, 0.108, 0.048, 0.030, 1.00)  // guard junction
  ];
  b.loftRings(
    bladeRings,
    0.0,
    { p: [0, 0.0, 0], u: 0.5, v: 0.0, bx: 1.0, by: 0.0 },
    { p: [0, 1.44, 0], u: 0.5, v: 1.0, bx: 0.2, by: 1.0 }
  );

  // ---- Bold Ornate Golden Cross-Guard (partId = 1.0) ----
  addCrossGuard(b, 1.46, 0.34, 0.088, 0.056, 0.092, 0.064, 0.026);

  // ---- Golden Grip (partId = 1.0) ----
  const gripRings = [
    makeOctRing(1.50, 0.040, 0.036, 1.05, 0.35),
    makeOctRing(1.66, 0.035, 0.032, 1.16, 0.35),
    makeOctRing(1.82, 0.038, 0.035, 1.26, 0.35)
  ];
  b.loftRings(gripRings, 1.0);

  // ---- Faceted Golden Pommel (partId = 1.0) ----
  const pommelRings = [
    makeOctRing(1.82, 0.040, 0.036, 1.26, 0.4),
    makeOctRing(1.89, 0.072, 0.064, 1.31, 0.88),
    makeOctRing(1.94, 0.046, 0.040, 1.35, 0.75)
  ];
  b.loftRings(
    pommelRings,
    1.0,
    { p: [0, 1.80, 0], u: 0.5, v: 1.25, bx: 0.3, by: 1.25 },
    { p: [0, 1.99, 0], u: 0.5, v: 1.38, bx: 1.0, by: 1.38 }
  );

  return b.build();
}

/**
 * 2. Giant Hero Ornate Broadsword (~4.95 m tall, tip at y = 0 pointing DOWN).
 *    - Massive broad cel-shaded cyan-white blade (y = 0.0..3.52, width ~1.06 m at shoulder)
 *    - Flared winged ornate golden cross-guard (y = 3.58, span ~2.40 m!)
 *    - Golden V-shaped collar emblem hugging upper blade (y = 2.48..3.66, front & back!)
 *    - Luminous cyan diamond gem embedded in center guard boss (front & back)
 *    - Long cyan-wrapped heroic grip (y = 3.74..4.68) with golden diamond pommel (y = 4.68..5.00)
 */
export function buildGiantSwordGeometry() {
  const b = createMeshBuilder();

  // ---- Massive Bevelled Anime Broadsword Blade (partId = 0.0) ----
  const bladeRings = [
    makeBladeRing(0.24, 0.16, 0.065, 0.045, 0.07),
    makeBladeRing(0.75, 0.35, 0.115, 0.095, 0.21),
    makeBladeRing(1.55, 0.41, 0.135, 0.115, 0.44),
    makeBladeRing(2.45, 0.46, 0.148, 0.130, 0.70),
    makeBladeRing(3.18, 0.53, 0.160, 0.145, 0.90),
    makeBladeRing(3.40, 0.59, 0.162, 0.150, 0.96), // dramatic anime shoulder flare right below guard!
    makeBladeRing(3.54, 0.44, 0.150, 0.135, 1.00)
  ];
  b.loftRings(
    bladeRings,
    0.0,
    { p: [0, 0.0, 0], u: 0.5, v: 0.0, bx: 1.0, by: 0.0 },
    { p: [0, 3.58, 0], u: 0.5, v: 1.0, bx: 0.2, by: 1.0 }
  );

  // ---- Ornate Winged Golden Cross-Guard (partId = 1.0) ----
  // Sculpted winged profile!
  const guardSlices = [
    { x: -1.16, cy: 3.66, hy: 0.055, hz: 0.065 },
    { x: -0.92, cy: 3.54, hy: 0.145, hz: 0.105 },
    { x: -0.60, cy: 3.60, hy: 0.105, hz: 0.125 },
    { x: -0.26, cy: 3.62, hy: 0.155, hz: 0.175 },
    { x:  0.00, cy: 3.66, hy: 0.285, hz: 0.210 }, // tall regal diamond boss!
    { x:  0.26, cy: 3.62, hy: 0.155, hz: 0.175 },
    { x:  0.60, cy: 3.60, hy: 0.105, hz: 0.125 },
    { x:  0.92, cy: 3.54, hy: 0.145, hz: 0.105 },
    { x:  1.16, cy: 3.66, hy: 0.055, hz: 0.065 }
  ];
  const guardRings = guardSlices.map((s, idx) => {
    const u = idx / (guardSlices.length - 1);
    const ef = Math.abs(s.x) / 1.16;
    return [
      { p: [s.x, s.cy + s.hy,  0.0 ], u, v: 0.00, bx: ef, by: 1.02 },
      { p: [s.x, s.cy,         s.hz], u, v: 0.25, bx: 0.2, by: 1.02 },
      { p: [s.x, s.cy - s.hy,  0.0 ], u, v: 0.50, bx: ef, by: 1.02 },
      { p: [s.x, cyDown(s),   -s.hz], u, v: 0.75, bx: 0.2, by: 1.02 }
    ];
  });
  function cyDown(s) { return s.cy; }
  b.loftRings(
    guardRings,
    1.0,
    { p: [-1.24, 3.70, 0], u: 0, v: 0.5, bx: 1.0, by: 1.02 },
    { p: [ 1.24, 3.70, 0], u: 1, v: 0.5, bx: 1.0, by: 1.02 }
  );

  // ---- Ornate Golden V-Collar Emblem hugging upper blade (partId = 1.0, front +Z & back -Z) ----
  for (const sgn of [1, -1]) {
    const zBase = sgn * 0.155;
    const zRidge = sgn * 0.215;
    // Left and right V-arms descending from guard shoulders down to sharp V-tip at y = 2.48!
    const topL = [-0.30, 3.52, zBase];
    const topR = [ 0.30, 3.52, zBase];
    const midL = [-0.21, 3.16, zRidge];
    const midR = [ 0.21, 3.16, zRidge];
    const tipV = [ 0.00, 2.46, zRidge * 0.92];
    const inTopL = [-0.15, 3.48, zRidge];
    const inTopR = [ 0.15, 3.48, zRidge];
    const inTip = [ 0.00, 2.74, zBase * 1.05];

    if (sgn > 0) {
      // Front (+Z) CCW
      b.addQuad(topL, midL, inTip, inTopL, [0, 1], [0, 0.5], [0.5, 0.2], [0.25, 1], 1.0, [0.8, 0.9], [0.9, 0.8], [0.2, 0.75], [0.3, 0.9]);
      b.addQuad(inTopR, inTip, midR, topR, [0.75, 1], [0.5, 0.2], [1, 0.5], [1, 1], 1.0, [0.3, 0.9], [0.2, 0.75], [0.9, 0.8], [0.8, 0.9]);
      b.addTri(midL, tipV, inTip, [0, 0.5], [0.5, 0], [0.5, 0.2], 1.0, [0.9, 0.8], [1.0, 0.7], [0.2, 0.75]);
      b.addTri(inTip, tipV, midR, [0.5, 0.2], [0.5, 0], [1, 0.5], 1.0, [0.2, 0.75], [1.0, 0.7], [0.9, 0.8]);
    } else {
      // Back (-Z) CCW looking from -Z
      b.addQuad(inTopL, inTip, midL, topL, [0.25, 1], [0.5, 0.2], [0, 0.5], [0, 1], 1.0, [0.3, 0.9], [0.2, 0.75], [0.9, 0.8], [0.8, 0.9]);
      b.addQuad(topR, midR, inTip, inTopR, [1, 1], [1, 0.5], [0.5, 0.2], [0.75, 1], 1.0, [0.8, 0.9], [0.9, 0.8], [0.2, 0.75], [0.3, 0.9]);
      b.addTri(inTip, tipV, midL, [0.5, 0.2], [0.5, 0], [0, 0.5], 1.0, [0.2, 0.75], [1.0, 0.7], [0.9, 0.8]);
      b.addTri(midR, tipV, inTip, [1, 0.5], [0.5, 0], [0.5, 0.2], 1.0, [0.9, 0.8], [1.0, 0.7], [0.2, 0.75]);
    }

    // ---- Luminous Cyan Diamond Gem in Guard Boss (partId = 2.0, front & back) ----
    const gz = sgn * 0.222;
    const gPeak = sgn * 0.260;
    const gTop = [0.0, 3.84, gz];
    const gBot = [0.0, 3.44, gz];
    const gL = [-0.14, 3.64, gz];
    const gR = [ 0.14, 3.64, gz];
    const gMid = [0.0, 3.64, gPeak];
    if (sgn > 0) {
      b.addTri(gTop, gL, gMid, [0.5, 1], [0, 0.5], [0.5, 0.5], 2.0, [0.9, 1.04], [0.9, 1.02], [0.0, 1.02]);
      b.addTri(gL, gBot, gMid, [0, 0.5], [0.5, 0], [0.5, 0.5], 2.0, [0.9, 1.02], [0.9, 1.00], [0.0, 1.02]);
      b.addTri(gBot, gR, gMid, [0.5, 0], [1, 0.5], [0.5, 0.5], 2.0, [0.9, 1.00], [0.9, 1.02], [0.0, 1.02]);
      b.addTri(gR, gTop, gMid, [1, 0.5], [0.5, 1], [0.5, 0.5], 2.0, [0.9, 1.02], [0.9, 1.04], [0.0, 1.02]);
    } else {
      b.addTri(gTop, gMid, gL, [0.5, 1], [0.5, 0.5], [0, 0.5], 2.0, [0.9, 1.04], [0.0, 1.02], [0.9, 1.02]);
      b.addTri(gL, gMid, gBot, [0, 0.5], [0.5, 0.5], [0.5, 0], 2.0, [0.9, 1.02], [0.0, 1.02], [0.9, 1.00]);
      b.addTri(gBot, gMid, gR, [0.5, 0], [0.5, 0.5], [1, 0.5], 2.0, [0.9, 1.00], [0.0, 1.02], [0.9, 1.02]);
      b.addTri(gR, gMid, gTop, [1, 0.5], [0.5, 0.5], [0.5, 1], 2.0, [0.9, 1.02], [0.0, 1.02], [0.9, 1.04]);
    }
  }

  // ---- Cyan-Wrapped Heroic Grip (partId = 2.0) ----
  const gripRings = [
    makeOctRing(3.84, 0.135, 0.115, 1.08, 0.55),
    makeOctRing(4.24, 0.120, 0.102, 1.19, 0.55),
    makeOctRing(4.66, 0.132, 0.112, 1.30, 0.55)
  ];
  b.loftRings(gripRings, 2.0);

  // ---- Golden Diamond Pommel (partId = 1.0) ----
  const pommelRings = [
    makeOctRing(4.66, 0.135, 0.115, 1.30, 0.5),
    makeOctRing(4.80, 0.215, 0.165, 1.35, 0.9),
    makeOctRing(4.92, 0.115, 0.095, 1.38, 0.8)
  ];
  b.loftRings(
    pommelRings,
    1.0,
    { p: [0, 4.62, 0], u: 0.5, v: 1.29, bx: 0.3, by: 1.29 },
    { p: [0, 5.04, 0], u: 0.5, v: 1.42, bx: 1.0, by: 1.42 }
  );

  return b.build();
}

/**
 * 3. Multi-Band Swirling 3D Cyan Halo Ring Ribbons wrapping the rotating sword halo.
 *    5 coaxial tilted ribbon bands (bold main halo band + 4 faster thin accent slash-rings).
 *    Rendered with DoubleSide intentionally since these are thin OPEN energy ribbons (not closed volumes).
 */
export function buildHaloRibbonsGeometry(radialSegs = 72) {
  const bands = [
    // Tight cohesive celestial cyan crown wrapping cleanly OUTSIDE Ring 1 (R=3.55), zero stray low hoop!
    { r: 3.86, yOff:  0.08, halfH: 0.14, tiltX:  0.025, tiltZ:  0.020, speed:  1.0,  id: 0.0 },
    { r: 3.68, yOff: -0.05, halfH: 0.075, tiltX: -0.035, tiltZ:  0.030, speed:  1.45, id: 1.0 },
    { r: 4.02, yOff: -0.14, halfH: 0.055, tiltX:  0.040, tiltZ: -0.030, speed:  1.85, id: 2.0 },
    { r: 3.04, yOff:  0.14, halfH: 0.055, tiltX: -0.030, tiltZ: -0.035, speed: -1.30, id: 3.0 }
  ];

  const positions = [];
  const uvs = [];
  const bandData = []; // (bandId, speed, yOff, r)
  const indices = [];
  let vOff = 0;

  for (const band of bands) {
    const base = vOff;
    for (let i = 0; i <= radialSegs; i++) {
      const u = i / radialSegs;
      const theta = u * Math.PI * 2;
      const cx = Math.cos(theta);
      const cz = Math.sin(theta);

      // Gentle radial wave & vertical tilt for dynamic anime swirl!
      const rWave = band.r * (1.0 + 0.035 * Math.sin(theta * 3.0 + band.id * 1.7));
      const yTilt = band.yOff + cx * band.r * band.tiltX + cz * band.r * band.tiltZ;

      const x = cx * rWave;
      const z = cz * rWave;

      // Bottom edge (v = 0) & top edge (v = 1) with slight conical flare
      positions.push(
        x * 0.99, yTilt - band.halfH, z * 0.99,
        x * 1.02, yTilt + band.halfH, z * 1.02
      );
      uvs.push(u, 0, u, 1);
      bandData.push(
        band.id, band.speed, band.yOff, band.r,
        band.id, band.speed, band.yOff, band.r
      );
      vOff += 2;
    }

    for (let i = 0; i < radialSegs; i++) {
      const a = base + i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aBandData', new Float32BufferAttribute(bandData, 4));
  geo.setIndex(indices);
  return geo;
}

/**
 * 4. 3D Crossed-Quad Motion Streak Trail behind diving volley swords.
 *    Local origin y = 0 at sword tip/body; streak extends UP along +Y to y = 3.6.
 *    Two orthogonal planes (XY and ZY) so every diving sword streak reads crisp from all 360°.
 */
export function buildVolleyStreakGeometry() {
  const positions = [];
  const uvs = [];
  const indices = [];

  const planes = [
    { ax: 1, az: 0 },
    { ax: 0, az: 1 }
  ];
  let vOff = 0;
  for (const p of planes) {
    const hwBot = 0.045;
    const hwTop = 0.145;
    const y0 = 0.25;
    const y1 = 4.20;
    positions.push(
      -hwBot * p.ax, y0, -hwBot * p.az,
       hwBot * p.ax, y0,  hwBot * p.az,
       hwTop * p.ax, y1,  hwTop * p.az,
      -hwTop * p.ax, y1, -hwTop * p.az
    );
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    indices.push(vOff, vOff + 1, vOff + 2, vOff, vOff + 2, vOff + 3);
    vOff += 4;
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * 5. 3D Crisp Anime 8-Point Impact Starburst.
 *    Three intersecting angled 8-point razor-sharp star-blade fans so from ANY 360° camera
 *    angle it pops as a dramatic anime needle-star flash.
 */
export function buildImpactStarGeometry() {
  const positions = [];
  const uvs = []; // uv.x = distance from center (0..1), uv.y = needle index/side
  const indices = [];
  let vOff = 0;

  // Build 12 razor-slender anime star needles
  const rays = [
    // Cardinal 6 long sleek anime star needles (X, Y, Z)
    { dir: [ 1,  0,  0], len: 1.15, w: 0.085 },
    { dir: [-1,  0,  0], len: 1.15, w: 0.085 },
    { dir: [ 0,  1,  0], len: 1.25, w: 0.092 },
    { dir: [ 0, -0.45, 0], len: 0.55, w: 0.070 },
    { dir: [ 0,  0,  1], len: 1.15, w: 0.085 },
    { dir: [ 0,  0, -1], len: 1.15, w: 0.085 },
    // Diagonal 6 crisp secondary anime needles
    { dir: [ 0.72,  0.65,  0.22], len: 0.92, w: 0.062 },
    { dir: [-0.72,  0.65,  0.22], len: 0.92, w: 0.062 },
    { dir: [ 0.72,  0.65, -0.22], len: 0.88, w: 0.058 },
    { dir: [-0.72,  0.65, -0.22], len: 0.88, w: 0.058 },
    { dir: [ 0.25,  0.65,  0.70], len: 0.90, w: 0.062 },
    { dir: [-0.25,  0.65, -0.70], len: 0.90, w: 0.062 }
  ];

  const dVec = new Vector3();
  const upRef = new Vector3();
  const sideA = new Vector3();
  const sideB = new Vector3();

  for (const r of rays) {
    dVec.set(r.dir[0], r.dir[1], r.dir[2]).normalize();
    upRef.set(Math.abs(dVec.y) > 0.85 ? 1 : 0, Math.abs(dVec.y) > 0.85 ? 0 : 1, 0);
    sideA.crossVectors(dVec, upRef).normalize();
    sideB.crossVectors(dVec, sideA).normalize();

    // Closed 4-sided slender needle pyramid from origin -> widest at 18% length -> razor tip at len!
    const midD = r.len * 0.18;
    const midP = dVec.clone().multiplyScalar(midD);
    const tipP = dVec.clone().multiplyScalar(r.len);

    const p0 = [0, 0, 0];
    const ring = [
      [midP.x + sideA.x * r.w, midP.y + sideA.y * r.w, midP.z + sideA.z * r.w],
      [midP.x + sideB.x * r.w, midP.y + sideB.y * r.w, midP.z + sideB.z * r.w],
      [midP.x - sideA.x * r.w, midP.y - sideA.y * r.w, midP.z - sideA.z * r.w],
      [midP.x - sideB.x * r.w, midP.y - sideB.y * r.w, midP.z - sideB.z * r.w]
    ];
    const tip = [tipP.x, tipP.y, tipP.z];

    const baseIdx = vOff;
    positions.push(p0[0], p0[1], p0[2]);
    uvs.push(0.0, 0.5);
    for (let k = 0; k < 4; k++) {
      positions.push(ring[k][0], ring[k][1], ring[k][2]);
      uvs.push(0.22, k / 4);
    }
    positions.push(tip[0], tip[1], tip[2]);
    uvs.push(1.0, 0.5);
    vOff += 6;

    for (let k = 0; k < 4; k++) {
      const kn = (k + 1) % 4;
      // Front-facing outward winding (closed 3D diamond spike -> FrontSide safe!)
      indices.push(baseIdx, baseIdx + 1 + kn, baseIdx + 1 + k);
      indices.push(baseIdx + 1 + k, baseIdx + 1 + kn, baseIdx + 5);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * 6. Hemispherical Light Dome (radius 1.0, y >= 0, FrontSide outward normals ONLY).
 *    Closed-rim dome shell with crisp cel-shaded Fresnel silhouette!
 */
export function buildLightDomeGeometry(radialSegs = 44, heightSegs = 20) {
  const positions = [];
  const normals = [];
  const uvs = [];
  const indices = [];

  for (let iy = 0; iy <= heightSegs; iy++) {
    const v = iy / heightSegs; // 0 = base rim on floor, 1 = north pole
    const phi = v * Math.PI * 0.5;
    const y = Math.sin(phi);
    const r = Math.cos(phi);
    for (let ix = 0; ix <= radialSegs; ix++) {
      const u = ix / radialSegs;
      const theta = u * Math.PI * 2;
      const x = Math.cos(theta) * r;
      const z = -Math.sin(theta) * r; // CCW around +Y so normals point outward!
      positions.push(x, y, z);
      normals.push(x, y, z);
      uvs.push(u, v);
    }
  }

  const stride = radialSegs + 1;
  for (let iy = 0; iy < heightSegs; iy++) {
    for (let ix = 0; ix < radialSegs; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, d, a, d, c);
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
 * 7. 3D Crown of Jagged Anime Radial Slash Spikes.
 *    28 closed 3D tapered diamond blades fanning out 360° in varied upward pitch angles
 *    so the burst has razor-sharp anime spike silhouettes from every orbit angle.
 */
export function buildRadialSlashSpikesGeometry(spikeCount = 28) {
  const positions = [];
  const uvs = []; // uv.x = axial 0 (base) .. 1 (tip), uv.y = per-spike seed
  const indices = [];
  let vOff = 0;

  const dVec = new Vector3();
  const upRef = new Vector3(0, 1, 0);
  const side = new Vector3();
  const upPerp = new Vector3();

  for (let i = 0; i < spikeCount; i++) {
    const seed = ((i * 0.6180339887) % 1.0);
    const az = (i / spikeCount) * Math.PI * 2 + (seed - 0.5) * 0.16;
    const isHero = (i % 2 === 0);
    // Fan pitches from 12° above floor up to 68° high!
    const pitch = isHero
      ? (0.24 + ((i * 7) % 11) / 10 * 0.88)
      : (0.16 + ((i * 5) % 9) / 8 * 0.72);
    const len = isHero ? (3.3 + seed * 1.85) : (2.1 + seed * 1.25);
    const width = isHero ? (0.17 + seed * 0.08) : (0.11 + seed * 0.06);
    const thick = width * 0.30;
    const baseR = 0.45 + seed * 0.42;

    const cp = Math.cos(pitch);
    dVec.set(Math.cos(az) * cp, Math.sin(pitch), Math.sin(az) * cp).normalize();
    side.crossVectors(dVec, upRef);
    if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
    else side.normalize();
    upPerp.crossVectors(dVec, side).normalize();

    const ox = Math.cos(az) * baseR;
    const oy = 0.06;
    const oz = Math.sin(az) * baseR;

    const midDist = len * 0.22;
    const mx = ox + dVec.x * midDist;
    const my = oy + dVec.y * midDist;
    const mz = oz + dVec.z * midDist;

    const tx = ox + dVec.x * len;
    const ty = oy + dVec.y * len;
    const tz = oz + dVec.z * len;

    // 4-sided sharp blade prism (closed -> FrontSide safe, zero double-brightening!)
    const ring = [
      [mx + side.x * width,   my + side.y * width,   mz + side.z * width],
      [mx + upPerp.x * thick, my + upPerp.y * thick, mz + upPerp.z * thick],
      [mx - side.x * width,   my - side.y * width,   mz - side.z * width],
      [mx - upPerp.x * thick, my - upPerp.y * thick, mz - upPerp.z * thick]
    ];

    const baseIdx = vOff;
    positions.push(ox, oy, oz);
    uvs.push(0.0, seed);
    for (let k = 0; k < 4; k++) {
      positions.push(ring[k][0], ring[k][1], ring[k][2]);
      uvs.push(0.24, seed);
    }
    positions.push(tx, ty, tz);
    uvs.push(1.0, seed);
    vOff += 6;

    for (let k = 0; k < 4; k++) {
      const kn = (k + 1) % 4;
      indices.push(baseIdx, baseIdx + 1 + kn, baseIdx + 1 + k);
      indices.push(baseIdx + 1 + k, baseIdx + 1 + kn, baseIdx + 5);
    }
  }

  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

/**
 * 8. Vertical Anime Speed-Lines flanking the Giant Hero Sword.
 *    Instanced Y-axis cylindrical billboard strips so lines stay crisp & razor-thin from any angle.
 */
export function buildVerticalSpeedLinesGeometry(count = 14) {
  const base = new PlaneGeometry(1, 1);
  // Shift Y from [-0.5..0.5] to [0..1]
  base.translate(0, 0.5, 0);

  const geo = new InstancedBufferGeometry();
  geo.index = base.index;
  geo.attributes.position = base.attributes.position;
  geo.attributes.uv = base.attributes.uv;
  geo.instanceCount = count;

  const lineA = new Float32Array(count * 4); // (x, z, width, height)
  const lineB = new Float32Array(count * 4); // (yBottom, phase, speed, intensity)

  geo.setAttribute('aLineA', new InstancedBufferAttribute(lineA, 4));
  geo.setAttribute('aLineB', new InstancedBufferAttribute(lineB, 4));
  return { geo, lineA, lineB };
}

/**
 * 9. Analytic GPU Billboard Particle Pool (ZERO per-frame JS allocations!).
 *    Shared for rising summon flecks, halo motes, impact shard sprays, and release petals/sparks.
 */
export function buildAnalyticBillboardGeometry(count) {
  const base = new PlaneGeometry(1, 1);
  const geo = new InstancedBufferGeometry();
  geo.index = base.index;
  geo.attributes.position = base.attributes.position;
  geo.attributes.uv = base.attributes.uv;
  geo.instanceCount = count;

  const start = new Float32Array(count * 3);  // (sx, sy, sz)
  const vel = new Float32Array(count * 3);    // (vx, vy, vz)
  const params = new Float32Array(count * 4); // (tStart, life, size, seed)
  const extra = new Float32Array(count * 4);  // shader-specific params

  geo.setAttribute('aStart', new InstancedBufferAttribute(start, 3));
  geo.setAttribute('aVel', new InstancedBufferAttribute(vel, 3));
  geo.setAttribute('aParams', new InstancedBufferAttribute(params, 4));
  geo.setAttribute('aExtra', new InstancedBufferAttribute(extra, 4));

  return { geo, start, vel, params, extra };
}
