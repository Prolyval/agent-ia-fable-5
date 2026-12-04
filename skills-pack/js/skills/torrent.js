import * as THREE from 'three';
import { scene, GLSL, fxMat, pools, handPos, pose, groundDecal, TEX, sstep, easeOut, mulberry, makeEmitter, shake, pointLight } from '../core.js';

/* ==========================================================================
 * Cascading Torrent
 *   cascade water mesh   two bowed sheets that fall from a summoning ring,
 *                        water_streaks.png scrolling, foam at lip and base,
 *                        falling front and stopping tail
 *   splashing foam       droplets (ballistic, bounce), foam puffs, crown bursts
 *   rising water mist    alpha billows that rise and spread
 *   ripple & foam decal  a pool that spreads, foam swirl, expanding ripples
 * Timeline: summon 0-0.6 · pour 0.55-3.4 · stop 3.4-4.0 · settle -> 5.4
 * ========================================================================== */

export function createTorrent() {
  const END = 5.4;
  const T_POUR = 0.55;
  const T_STOP = 3.4;
  const LIP = new THREE.Vector3(2.3, 8.2, 0);
  const BASE = new THREE.Vector3(4.6, 0, 0);
  const em = makeEmitter();
  let rng = mulberry(9);
  const _v = new THREE.Vector3();
  const H = new THREE.Vector3();

  /* ---- sheet geometry: profile in XY, width along Z, bowed --------------- */
  function sheetGeo(offset, width) {
    const prof = [];
    const N = 70;
    const P0 = new THREE.Vector2(LIP.x, LIP.y);
    const C = new THREE.Vector2(LIP.x + 2.0, LIP.y + 0.35);
    const P1 = new THREE.Vector2(BASE.x - 0.1, LIP.y - 1.7);
    // quadratic lip curve then near-vertical fall
    for (let i = 0; i <= 20; i++) {
      const s = i / 20;
      prof.push(new THREE.Vector2((1 - s) * (1 - s) * P0.x + 2 * (1 - s) * s * C.x + s * s * P1.x, (1 - s) * (1 - s) * P0.y + 2 * (1 - s) * s * C.y + s * s * P1.y));
    }
    for (let i = 1; i <= N - 20; i++) {
      const s = i / (N - 20);
      prof.push(new THREE.Vector2(P1.x + s * 0.25 + Math.sin(s * 3) * 0.05, P1.y * (1 - s) - 0.05 * s));
    }
    let L = 0;
    const acc = [0];
    for (let i = 1; i < prof.length; i++) acc.push((L += prof[i].distanceTo(prof[i - 1])));
    const W = 14;
    const pos = [];
    const uv = [];
    const idx = [];
    for (let i = 0; i < prof.length; i++) {
      const v = acc[i] / L;
      const spread = 1 + v * 0.35;
      for (let j = 0; j <= W; j++) {
        const u = j / W;
        const z = (u - 0.5) * width * spread;
        const bow = -Math.pow((u - 0.5) * 2, 2) * 0.45 * (0.4 + v);
        pos.push(prof[i].x + offset + bow, prof[i].y, z);
        uv.push(u, v);
      }
    }
    for (let i = 0; i < prof.length - 1; i++) {
      for (let j = 0; j < W; j++) {
        const a = i * (W + 1) + j;
        const b = a + W + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    return { g, length: L };
  }

  const sheetMat = (gain, speed, alpha) =>
    fxMat(
      /* glsl */ `
        ${GLSL}
        uniform sampler2D uWater;
        uniform float uFront, uTail, uGain, uSpeed, uAlphaK;
        varying vec2 vUv; varying vec3 vW; varying vec3 vNw;
        void main() {
          vec2 st = vec2(vUv.x * 1.4, vUv.y * 2.6 - uTime * uSpeed);
          vec4 w = texture2D(uWater, st);
          vec4 w2 = texture2D(uWater, st * vec2(2.1, 1.3) + vec2(0.37, -uTime * uSpeed * 0.4));
          float n = texture2D(uNoise, vec2(vUv.x * 2.0, vUv.y * 1.5 - uTime * 1.2)).r;
          float edges = smoothstep(0.0, 0.16 + n * 0.08, vUv.x) * smoothstep(1.0, 0.84 - n * 0.08, vUv.x);
          float jag = (n - 0.5) * 0.06;
          float front = smoothstep(uFront + 0.02, uFront - 0.05, vUv.y + jag);
          float tail = smoothstep(uTail - 0.05, uTail + 0.02, vUv.y + jag);
          float foamLip = smoothstep(0.14, 0.0, vUv.y);
          float foamBase = smoothstep(0.8, 1.0, vUv.y);
          float foam = clamp(w.g * 0.5 + w2.g * 0.3 + foamLip * 0.6 + foamBase * 0.9, 0.0, 1.0);
          float streak = max(w.r, w2.r * 0.8);
          float fres = 1.0 - abs(dot(normalize(vNw), normalize(cameraPosition - vW)));
          float h = 0.32 + streak * 0.45 + foam * 0.45 + fres * 0.15;
          vec3 col = waterRamp(h) * (0.65 + streak * 1.3 + foam * 0.9) * uGain;
          float a = clamp((w.a * 0.7 + w2.a * 0.3) * (0.55 + streak * 0.5 + foam * 0.6), 0.0, 1.0) * edges * front * tail * uAlphaK;
          gl_FragColor = vec4(col, a);
        }
      `,
      { uWater: { value: TEX.water }, uFront: { value: 0 }, uTail: { value: 0 }, uGain: { value: gain }, uSpeed: { value: speed }, uAlphaK: { value: alpha } },
      { additive: false }
    );

  const back = sheetGeo(-0.25, 2.6);
  const front = sheetGeo(0.15, 3.1);
  const sheetBack = new THREE.Mesh(back.g, sheetMat(0.75, 1.9, 0.75));
  const sheetFront = new THREE.Mesh(front.g, sheetMat(1.0, 2.6, 0.9));
  sheetBack.renderOrder = 6;
  sheetFront.renderOrder = 7;
  scene.add(sheetBack, sheetFront);

  /* ---- summoning ring at the lip -------------------------------------------- */
  const portal = new THREE.Mesh(
    new THREE.CircleGeometry(1, 64),
    fxMat(
      /* glsl */ `
        ${GLSL}
        uniform sampler2D uFoam; uniform float uAlpha;
        varying vec2 vUv;
        void main() {
          vec2 p = vUv - 0.5;
          float r = length(p) * 2.0;
          float a = atan(p.y, p.x);
          vec2 sw = vec2(cos(a + uTime * 2.5), sin(a + uTime * 2.5)) * r * 0.5 + 0.5;
          float foam = texture2D(uFoam, sw).a;
          float deep = smoothstep(1.0, 0.75, r);
          vec3 col = mix(waterRamp(0.2) * 0.6, waterRamp(0.95) * 1.6, foam);
          gl_FragColor = vec4(col, uAlpha * max(deep * 0.75, foam));
        }
      `,
      { uFoam: { value: TEX.foam }, uAlpha: { value: 0 } },
      { additive: false }
    )
  );
  portal.rotation.x = -Math.PI / 2;
  portal.position.set(LIP.x + 0.4, LIP.y + 0.25, 0);
  portal.renderOrder = 5;
  scene.add(portal);

  /* ---- ground: pool + foam swirl + ripples ------------------------------------ */
  const pool = new THREE.Mesh(
    new THREE.CircleGeometry(1, 96),
    fxMat(
      /* glsl */ `
        ${GLSL}
        uniform float uAlpha, uRad;
        varying vec2 vUv; varying vec3 vW;
        void main() {
          vec2 p = (vUv - 0.5) * 2.0;
          float r = length(p);
          float n = texture2D(uNoise, vW.xz * 0.12 + uTime * 0.03).r;
          float edge = smoothstep(1.0, 0.82 + n * 0.1, r);
          float rip = pow(0.5 + 0.5 * sin(r * uRad * 5.0 - uTime * 7.0 + n * 3.0), 6.0) * (1.0 - r);
          float spec = pow(texture2D(uNoise, vW.xz * 0.35 + vec2(uTime * 0.05, 0.0)).g, 6.0) * 2.0;
          vec3 col = waterRamp(0.15 + rip * 0.5) * (0.5 + rip * 1.5 + spec);
          gl_FragColor = vec4(col, uAlpha * edge * (0.72 + rip * 0.25));
        }
      `,
      { uAlpha: { value: 0 }, uRad: { value: 1 } },
      { additive: false }
    )
  );
  pool.rotation.x = -Math.PI / 2;
  pool.position.set(BASE.x, 0.025, 0);
  pool.renderOrder = 2;
  scene.add(pool);
  const foamDecal = groundDecal(TEX.foam, { y: 0.04 });
  foamDecal.material.uniforms.uC0.value.setRGB(1.6, 1.9, 2.1);
  const ripples = [0, 1, 2, 3].map(() => {
    const d = groundDecal(TEX.foam, { y: 0.045 });
    d.material.uniforms.uC0.value.setRGB(0.8, 1.1, 1.3);
    return d;
  });

  const light = pointLight('#6fd0ff', 18, 1.5);
  const topLight = pointLight('#6fd0ff', 10, 1.6);

  const DROP = [2.2, 2.6, 3.0];
  const DROP_C = [0.5, 0.8, 1.1];
  const FOAM = [0.8, 0.98, 1.15];
  const FOAM_C = [0.15, 0.35, 0.55];
  const MIST = [0.3, 0.4, 0.5];
  const MIST_C = [0.08, 0.14, 0.22];

  function reset() {
    rng = mulberry(9);
    em.reset();
  }

  function update(t, dt) {
    handPos(H);
    const summon = sstep(0, 0.55, t);
    pose({ up: easeOut(t / 0.4) * (1 - sstep(T_STOP, T_STOP + 0.8, t)) * 0.75, other: 0.2 * summon * (1 - sstep(T_STOP, T_STOP + 0.8, t)), t });

    // falling front (0 -> 1) and tail (0 -> 1) along the sheet
    const fall = Math.min(1, Math.max(0, (t - T_POUR) / 0.5) ** 1.5);
    const stop = Math.min(1, Math.max(0, (t - T_STOP) / 0.6) ** 1.5);
    const on = t > T_POUR && stop < 1;
    for (const m of [sheetBack, sheetFront]) {
      m.visible = on;
      m.material.uniforms.uFront.value = fall * 1.06;
      m.material.uniforms.uTail.value = stop * 1.06 - 0.03;
    }

    const portalA = sstep(0.0, 0.4, t) * (1 - sstep(T_STOP + 0.1, T_STOP + 0.8, t));
    portal.visible = portalA > 0.001;
    portal.material.uniforms.uAlpha.value = portalA;
    portal.scale.setScalar(2.2 * easeOut(t / 0.5) * (1 - 0.6 * sstep(T_STOP, T_STOP + 0.8, t)) + 0.01);

    // the water reaches the ground ~0.45 s after it starts pouring
    const hitting = t > T_POUR + 0.45 && t < T_STOP + 0.55;
    const flow = sstep(T_POUR + 0.4, T_POUR + 0.7, t) * (1 - sstep(T_STOP + 0.2, T_STOP + 0.6, t));

    if (t > 0.1 && t < T_STOP + 0.3) {
      em.emit('lipdrops', 40 * summon, dt, () => {
        pools.sparks.spawn({ pos: portal.position.clone().add(_v.set((rng() - 0.5) * 3, 0, (rng() - 0.5) * 3)), vel: _v.set((rng() - 0.5) * 1.5, -1 - rng() * 2, (rng() - 0.5) * 1.5), gravity: 12, w: 0.04, l: 0.12, stretch: 0.03, life: 0.6 + rng() * 0.4, c0: DROP, c1: DROP_C });
      });
    }

    if (hitting) {
      const B = BASE;
      // splashing droplets
      em.emit('drops', 260 * flow, dt, () => {
        const a = rng() * Math.PI * 2;
        const out = 2 + rng() * 6;
        pools.sparks.spawn({ pos: B.clone().add(_v.set((rng() - 0.5) * 1.2, 0.2, (rng() - 0.5) * 2.6)), vel: _v.set(Math.cos(a) * out, 4 + rng() * 7, Math.sin(a) * out), drag: 0.4, gravity: 15, bounce: 0.15, w: 0.05 + rng() * 0.04, l: 0.12, stretch: 0.05, life: 0.6 + rng() * 0.6, c0: DROP, c1: DROP_C });
      });
      // foam chunks
      em.emit('foam', 55 * flow, dt, () => {
        const a = rng() * Math.PI * 2;
        pools.glow.spawn({ pos: B.clone().add(_v.set((rng() - 0.5) * 1.6, 0.3 + rng() * 0.6, (rng() - 0.5) * 2.8)), vel: _v.set(Math.cos(a) * (1 + rng() * 3), 2 + rng() * 3, Math.sin(a) * (1 + rng() * 3)), drag: 2.2, gravity: 2.5, size: 0.7 + rng() * 0.9, grow: 0.9, life: 0.5 + rng() * 0.4, c0: FOAM, c1: FOAM_C, spin: (rng() - 0.5) * 2 });
      });
      // crown bursts
      em.emit('crown', 3.2, dt, () => {
        for (let i = 0; i < 26; i++) {
          const a = (i / 26) * Math.PI * 2 + rng() * 0.2;
          pools.sparks.spawn({ pos: B.clone().setY(0.2), vel: _v.set(Math.cos(a) * (5 + rng() * 3), 6 + rng() * 4, Math.sin(a) * (5 + rng() * 3)), drag: 0.6, gravity: 16, bounce: 0.1, w: 0.07, l: 0.18, stretch: 0.05, life: 0.9, c0: DROP, c1: DROP_C });
        }
      });
      // rising mist
      em.emit('mist', 9 * flow, dt, () => {
        const a = rng() * Math.PI * 2;
        pools.smoke.spawn({ pos: B.clone().add(_v.set((rng() - 0.5) * 2, 0.6 + rng(), (rng() - 0.5) * 3)), vel: _v.set(Math.cos(a) * (0.8 + rng() * 1.4), 1.0 + rng() * 1.2, Math.sin(a) * (0.8 + rng() * 1.4)), drag: 0.5, size: 2.2 + rng() * 1.6, grow: 1.6, life: 2.4 + rng() * 1.4, c0: MIST, c1: MIST_C, spin: (rng() - 0.5) * 0.6 });
      });
      shake.v = Math.max(shake.v, 0.08 * flow);
    }

    // ground
    const poolA = sstep(T_POUR + 0.4, T_POUR + 1.2, t) * (1 - sstep(T_STOP + 0.6, END, t));
    pool.visible = poolA > 0.001;
    pool.material.uniforms.uAlpha.value = poolA;
    const prad = 1.0 + 3.6 * easeOut((t - T_POUR - 0.4) / 1.8);
    pool.scale.setScalar(prad);
    pool.material.uniforms.uRad.value = prad;
    foamDecal.visible = pool.visible;
    foamDecal.position.set(BASE.x, 0.04, 0);
    foamDecal.scale.setScalar(prad * 1.6);
    foamDecal.rotation.z = -t * 0.7;
    foamDecal.material.uniforms.uAlpha.value = poolA * (0.5 + 0.5 * flow);
    ripples.forEach((r, i) => {
      const ph = (((t - T_POUR) / 0.9 + i / 4) % 1 + 1) % 1;
      r.visible = pool.visible;
      r.position.set(BASE.x, 0.045, 0);
      r.scale.setScalar(1 + ph * prad * 2.2);
      r.rotation.z = t * 0.5 + i;
      r.material.uniforms.uAlpha.value = (1 - ph) * sstep(0, 0.1, ph) * 0.6 * poolA * (0.3 + 0.7 * flow);
    });

    light.position.set(BASE.x - 0.5, 1.4, 1.5);
    light.intensity = 26 * flow + 4 * poolA;
    topLight.position.copy(portal.position).add(_v.set(0, -0.5, 0.8));
    topLight.intensity = 14 * portalA;
  }

  function hide() {
    for (const o of [sheetBack, sheetFront, portal, pool, foamDecal, ...ripples]) o.visible = false;
    light.intensity = topLight.intensity = 0;
  }

  return { name: 'Cascading Torrent', duration: END, reset, update, hide };
}
