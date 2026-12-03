import * as THREE from 'three';
import { scene, GLSL, fxMat, pools, pose, groundDecal, billboard, TEX, sstep, easeOut, mulberry, makeEmitter, shake, pointLight } from '../core.js';

/* ==========================================================================
 * Photon Laser Beam
 *   targeting decal      rune_circle.png locks onto the ground (two layers)
 *   charging muzzle glow star flare high above, photons converge into it
 *   laser core beam      three nested cylinders: white core, cyan glow with
 *                        scrolling streaks, faint outer sheath
 *   orbiting helix       three helix ribbons spiralling down the beam
 *   impact sparks        radial sparks with bounce, rolling glow mist,
 *                        shockwave, ground flare
 * Timeline: lock-on 0-1.0 · fire 1.0-3.1 · collapse 3.1-3.5 · fade -> 4.4
 * ========================================================================== */

export function createLaser() {
  const END = 4.4;
  const T_FIRE = 1.0;
  const T_OFF = 3.1;
  const G = new THREE.Vector3(4.2, 0, 0);
  const TOP = 13;
  const MUZ = new THREE.Vector3(G.x, TOP, 0);
  const em = makeEmitter();
  let rng = mulberry(17);
  const _v = new THREE.Vector3();
  let fired = false;

  const CY = [0.9, 2.4, 3.0];
  const CY_C = [0.15, 0.6, 1.2];

  /* ---- beam ----------------------------------------------------------------- */
  const cyl = new THREE.CylinderGeometry(1, 1, 1, 40, 24, true);
  cyl.translate(0, 0.5, 0);
  const beamMat = (kind) =>
    fxMat(
      /* glsl */ `
        ${GLSL}
        uniform float uPower, uKind;
        varying vec3 vW; varying vec3 vNw; varying vec3 vObj;
        void main() {
          float f = abs(dot(normalize(vNw), normalize(cameraPosition - vW)));
          float a = atan(vObj.z, vObj.x) / 6.28318;
          float y = vW.y;
          float s1 = texture2D(uNoise, vec2(a * 3.0, y * 0.08 + uTime * 2.6)).a;
          float s2 = texture2D(uNoise, vec2(a * 5.0 + 0.3, y * 0.14 + uTime * 4.1)).a;
          float streak = pow(s1, 3.0) + pow(s2, 4.0) * 0.8;
          float ends = smoothstep(0.0, 0.3, y);
          vec3 col;
          if (uKind < 0.5) {
            col = vec3(1.0, 1.0, 1.0) * (pow(f, 0.6) * 2.6);
          } else if (uKind < 1.5) {
            float h = pow(f, 2.2);
            col = mix(vec3(0.1, 0.6, 1.0), vec3(0.6, 0.95, 1.0), h) * (h * 1.0 + streak * 0.7 * f);
          } else {
            float h = pow(f, 3.0);
            col = vec3(0.12, 0.55, 1.0) * (h * 0.18 + streak * 0.3 * h);
          }
          gl_FragColor = vec4(col * uPower * ends, 1.0);
        }
      `,
      { uPower: { value: 0 }, uKind: { value: kind } }
    );
  const beams = [
    { m: new THREE.Mesh(cyl, beamMat(0)), r: 0.13 },
    { m: new THREE.Mesh(cyl, beamMat(1)), r: 0.55 },
    { m: new THREE.Mesh(cyl, beamMat(2)), r: 1.25 }
  ];
  beams.forEach((b, i) => {
    b.m.position.copy(G);
    b.m.renderOrder = 16 - i;
    b.m.visible = false;
    scene.add(b.m);
  });

  /* ---- helix spirals (built in the vertex shader) --------------------------- */
  const grid = new THREE.PlaneGeometry(1, 1, 220, 1);
  grid.translate(0.5, 0, 0);
  const helices = [0, 1, 2].map((i) => {
    const m = new THREE.Mesh(
      grid,
      fxMat(
        /* glsl */ `
          ${GLSL}
          uniform float uPower, uReveal, uPhase;
          varying vec2 vUv; varying vec3 vW;
          void main() {
            float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
            float n = texture2D(uNoise, vec2(vUv.x * 6.0 + uTime * 2.4 + uPhase, 0.4)).g;
            float seg = smoothstep(0.25, 0.55, n);
            float i = (pow(across, 4.0) + pow(across, 1.3) * 0.35) * (0.35 + seg);
            float rev = smoothstep(uReveal - 0.6, uReveal, vW.y);
            float bottom = smoothstep(0.0, 0.8, vW.y);
            gl_FragColor = vec4(mix(vec3(0.1, 0.8, 0.85), vec3(0.7, 1.0, 1.0), pow(across, 4.0)) * i * uPower * rev * bottom * 1.8, 1.0);
          }
        `,
        { uPower: { value: 0 }, uReveal: { value: TOP }, uPhase: { value: (i / 3) * Math.PI * 2 }, uRad: { value: 1.1 }, uTurns: { value: 4.5 }, uSpin: { value: 4 } },
        {
          vertexShader: /* glsl */ `
            uniform float uTime, uPhase, uRad, uTurns, uSpin;
            varying vec2 vUv; varying vec3 vW;
            vec3 helix(float u) {
              float ang = uPhase + u * uTurns * 6.28318 - uTime * uSpin;
              float rad = uRad * (0.75 + 0.35 * u) + sin(u * 20.0 + uTime * 3.0 + uPhase) * 0.05;
              return vec3(cos(ang) * rad, u * ${TOP.toFixed(1)}, sin(ang) * rad);
            }
            void main() {
              float u = position.x;
              vec3 c = helix(u);
              vec3 T = normalize(helix(u + 0.004) - c);
              vec3 R = normalize(vec3(c.x, 0.0, c.z));
              vec3 B = normalize(cross(T, R));
              vec3 p = c + B * position.y * 0.22;
              vUv = vec2(u, position.y + 0.5);
              vec4 w = modelMatrix * vec4(p, 1.0);
              vW = w.xyz;
              gl_Position = projectionMatrix * viewMatrix * w;
            }
          `
        }
      )
    );
    m.position.copy(G);
    m.frustumCulled = false;
    m.renderOrder = 15;
    m.visible = false;
    scene.add(m);
    return m;
  });

  /* ---- flares, decals, lights ----------------------------------------------------- */
  const muzzle = billboard(TEX.flare);
  const groundFlare = billboard(TEX.flare);
  const runes = groundDecal(TEX.runes, { y: 0.035 });
  const runes2 = groundDecal(TEX.runes, { y: 0.04 });
  const shock = groundDecal(TEX.fireRing, { y: 0.045 });
  const scorch = groundDecal(TEX.scorch, { y: 0.03 });
  runes.material.uniforms.uC0.value.setRGB(0.5, 1.6, 2.1);
  runes2.material.uniforms.uC0.value.setRGB(0.4, 1.3, 1.8);
  shock.material.uniforms.uC0.value.setRGB(1.8, 2.6, 3.0);
  shock.material.uniforms.uC1.value.setRGB(0.2, 0.7, 1.4);
  scorch.material.uniforms.uC0.value.setRGB(1.2, 2.4, 3.0);
  scorch.material.uniforms.uC1.value.setRGB(0.0, 0.08, 0.18);
  const light = pointLight('#7fdcff', 30, 1.3);
  const muzLight = pointLight('#7fdcff', 18, 1.5);

  function reset() {
    rng = mulberry(17);
    em.reset();
    fired = false;
  }

  function update(t, dt) {
    const lock = sstep(0, 0.6, t);
    pose({ up: easeOut(t / 0.45) * (1 - sstep(T_OFF, T_OFF + 0.7, t)), other: 0.15, t });
    const k = t - T_FIRE;

    // targeting decal
    const decA = lock * (1 - sstep(T_OFF + 0.3, END, t));
    runes.visible = runes2.visible = decA > 0.001;
    runes.position.set(G.x, 0.035, G.z);
    runes2.position.set(G.x, 0.04, G.z);
    runes.scale.setScalar(6.8 * easeOut(t / 0.55) * (1 + 0.04 * Math.sin(t * 9) * (k > 0 ? 1 : 0)));
    runes2.scale.setScalar(3.4 * easeOut((t - 0.15) / 0.5));
    runes.rotation.z = t * 0.6;
    runes2.rotation.z = -t * 1.1;
    const pulse = 0.75 + 0.25 * Math.sin(t * 12);
    runes.material.uniforms.uAlpha.value = decA * (k > 0 ? 1.3 : 0.6 + 0.4 * pulse * lock);
    runes2.material.uniforms.uAlpha.value = decA * 0.8;

    // charging muzzle
    const chg = sstep(0.1, T_FIRE, t);
    const muzA = chg * (1 - sstep(T_OFF, T_OFF + 0.4, t));
    muzzle.visible = muzA > 0.001;
    muzzle.position.copy(MUZ);
    muzzle.scale.setScalar((2 + 6 * chg + (k > 0 ? 3 : 0)) * (0.9 + 0.1 * Math.sin(t * 37)));
    muzzle.material.uniforms.uC0.value.setRGB(0.8, 1.6, 2.2);
    muzzle.material.uniforms.uAlpha.value = muzA;
    if (t < T_FIRE) {
      em.emit('photons', 90 + 200 * chg, dt, () => {
        const d = new THREE.Vector3().randomDirection();
        const dist = 2 + rng() * 3.5;
        const life = 0.3 + rng() * 0.25;
        pools.sparks.spawn({ pos: MUZ.clone().addScaledVector(d, dist), vel: d.clone().multiplyScalar(-dist / life), w: 0.05, l: 0.2, stretch: 0.02, life, c0: CY, c1: [1.6, 2.8, 3.2] });
      });
      em.emit('motes', 60 * lock, dt, () => {
        const a = rng() * Math.PI * 2;
        const r = 3.1 * runes.scale.x / 6.8;
        pools.sparks.spawn({ pos: G.clone().add(_v.set(Math.cos(a) * r, 0.05, Math.sin(a) * r)), vel: _v.set(-Math.cos(a) * r * 0.9, 1.5 + rng() * 2.5, -Math.sin(a) * r * 0.9), w: 0.04, l: 0.1, stretch: 0.04, life: 0.9, c0: CY, c1: CY_C });
      });
    }

    // beam
    const width = k < 0 ? 0 : sstep(0, 0.07, k) * (1 + 0.6 * Math.exp(-k * 12)) * (1 - 0.85 * sstep(T_OFF - T_FIRE, T_OFF - T_FIRE + 0.25, k)) * (1 - sstep(T_OFF - T_FIRE + 0.2, T_OFF - T_FIRE + 0.4, k));
    const flick = 1 + 0.05 * Math.sin(t * 90) + 0.04 * Math.sin(t * 57);
    beams.forEach((b) => {
      b.m.visible = width > 0.002;
      b.m.scale.set(b.r * width * flick, TOP, b.r * width * flick);
      b.m.material.uniforms.uPower.value = Math.min(1, width * 1.5);
    });

    // helix
    const hx = k < 0 ? 0 : sstep(0, 0.25, k) * (1 - sstep(T_OFF - T_FIRE, T_OFF - T_FIRE + 0.4, k));
    helices.forEach((h) => {
      h.visible = hx > 0.002;
      h.material.uniforms.uPower.value = hx;
      h.material.uniforms.uReveal.value = TOP - (TOP + 1) * easeOut(k / 0.35);
    });

    // impact
    if (k >= 0 && !fired) {
      fired = true;
      for (let i = 0; i < 120; i++) {
        const d = new THREE.Vector3().randomDirection();
        d.y = Math.abs(d.y) * 0.8 + 0.1;
        pools.sparks.spawn({ pos: G.clone().setY(0.2), vel: d.multiplyScalar(10 + rng() * 14), drag: 1.2, gravity: 10, bounce: 0.3, w: 0.06, l: 0.18, stretch: 0.04, life: 0.6 + rng() * 0.8, c0: CY, c1: CY_C });
      }
      shake.v = 0.7;
    }
    const firing = k > 0 && k < T_OFF - T_FIRE + 0.1;
    if (firing) {
      em.emit('isparks', 300, dt, () => {
        const a = rng() * Math.PI * 2;
        const el = 0.15 + rng() * 0.9;
        const sp = 7 + rng() * 12;
        pools.sparks.spawn({ pos: G.clone().setY(0.15), vel: _v.set(Math.cos(a) * Math.cos(el) * sp, Math.sin(el) * sp, Math.sin(a) * Math.cos(el) * sp), drag: 1.0, gravity: 12, bounce: 0.3, w: 0.05, l: 0.14, stretch: 0.04, life: 0.4 + rng() * 0.6, c0: CY, c1: CY_C });
      });
      em.emit('mist', 26, dt, () => {
        const a = rng() * Math.PI * 2;
        pools.glow.spawn({ pos: G.clone().add(_v.set(Math.cos(a) * 0.6, 0.35, Math.sin(a) * 0.6)), vel: _v.set(Math.cos(a) * (3 + rng() * 3), 0.6 + rng() * 0.8, Math.sin(a) * (3 + rng() * 3)), drag: 1.6, size: 1.6 + rng() * 1.2, grow: 1.4, life: 0.9 + rng() * 0.6, c0: [0.2, 0.55, 0.8], c1: [0.02, 0.08, 0.2], spin: (rng() - 0.5) * 1.5 });
      });
      shake.v = Math.max(shake.v, 0.12);
    }
    groundFlare.visible = width > 0.01;
    groundFlare.position.copy(G).setY(0.5);
    groundFlare.scale.setScalar(5.5 * width * (0.85 + 0.15 * Math.sin(t * 43)));
    groundFlare.material.uniforms.uC0.value.setRGB(0.8, 1.7, 2.3);
    groundFlare.material.uniforms.uAlpha.value = Math.min(1, width);

    shock.visible = k >= 0 && k < 0.8;
    shock.position.set(G.x, 0.045, G.z);
    shock.scale.setScalar(1 + 13 * easeOut(k / 0.6));
    shock.material.uniforms.uAlpha.value = 1 - sstep(0.1, 0.7, k);
    scorch.visible = k >= 0 && t < END;
    scorch.position.set(G.x, 0.03, G.z);
    scorch.scale.setScalar(4.2);
    scorch.material.uniforms.uAlpha.value = sstep(0, 0.2, k) * (1 - sstep(T_OFF - T_FIRE, END - T_FIRE, k)) * 0.9;

    light.position.copy(G).setY(1.5);
    light.intensity = 6 * lock + 60 * width;
    muzLight.position.copy(MUZ).setY(TOP - 1.5);
    muzLight.intensity = 20 * muzA;
  }

  function hide() {
    for (const b of beams) b.m.visible = false;
    for (const h of helices) h.visible = false;
    for (const o of [muzzle, groundFlare, runes, runes2, shock, scorch]) o.visible = false;
    light.intensity = muzLight.intensity = 0;
  }

  return { name: 'Photon Laser', duration: END, reset, update, hide };
}
