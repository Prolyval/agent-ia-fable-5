import * as THREE from 'three';
import { scene, camera, GLSL, fxMat, pools, debris, handPos, pose, groundDecal, billboard, TEX, sstep, easeOut, easeIn, clamp01, mulberry, makeEmitter, shake, pointLight } from '../core.js';

/* ==========================================================================
 * Boule de feu — IMPACT+
 *   01 charge        embers converge to the palm, three orbiting fire arcs
 *   02 core          white-yellow incandescent core + inner flicker
 *   03 outer flames  displaced flame shell streaming backwards + flame puffs
 *   04 trail         ribbon trail following the ball + delayed embers
 *   06 flash         star + horizontal streak + micro-bolts
 *   07 explosion     flame crown, sparks, debris, two lights
 *   08 residue       two ground rings, scorch, low flames, rising embers, smoke
 * Timeline: charge 0-0.7 · flight 0.7-1.45 · flash 1.45 · explosion 1.45-1.9 · residue -> 4.2
 * ========================================================================== */

export function createFireball() {
  const T_FLY = 0.7;
  const T_HIT = 1.45;
  const END = 4.4;
  const IMPACT = new THREE.Vector3(6.2, 0.75, 0);
  const em = makeEmitter();
  let rng = mulberry(3);
  const H = new THREE.Vector3();
  const H0 = new THREE.Vector3();
  const ball = new THREE.Vector3();
  const prev = new THREE.Vector3();
  const vel = new THREE.Vector3();
  const _v = new THREE.Vector3();
  let boomed = false;

  /* core */
  const sphere = new THREE.SphereGeometry(1, 48, 32);
  const core = new THREE.Mesh(
    sphere,
    fxMat(
      /* glsl */ `
        ${GLSL}
        uniform float uPower;
        varying vec3 vW; varying vec3 vNw; varying vec3 vObj;
        void main() {
          float f = abs(dot(normalize(vNw), normalize(cameraPosition - vW)));
          float n = texture2D(uNoise, vObj.xy * 0.8 + vec2(uTime * 1.7, -uTime * 2.1)).r;
          float h = pow(f, 1.4) * (0.75 + 0.35 * n);
          gl_FragColor = vec4(fireRamp(0.55 + h * 0.45) * h * uPower * 1.5, 1.0);
        }
      `,
      { uPower: { value: 1 } }
    )
  );
  core.renderOrder = 14;
  scene.add(core);

  /* outer flame shell, streams opposite to the motion */
  const shell = new THREE.Mesh(
    new THREE.IcosahedronGeometry(1, 24),
    fxMat(
      /* glsl */ `
        ${GLSL}
        uniform float uPower;
        uniform vec3 uBack;
        varying vec3 vW; varying vec3 vNw; varying vec3 vObj; varying float vBack;
        void main() {
          vec3 n = normalize(vNw);
          float rim = 1.0 - abs(dot(n, normalize(cameraPosition - vW)));
          vec2 q = vec2(atan(vObj.z, vObj.x) / 6.28318 * 4.0, vObj.y * 0.6 + vBack * 0.8) + vec2(0.0, -uTime * 1.8);
          float f = texture2D(uNoise, q).r * 0.65 + texture2D(uNoise, q * 2.3 + 0.4).g * 0.45;
          float thr = 0.42 + vBack * 0.25 + rim * 0.1;
          float m = smoothstep(thr, thr + 0.1, f);
          float heat = clamp(m * (1.0 - vBack * 0.7) * (0.55 + f * 0.6), 0.0, 1.0);
          gl_FragColor = vec4(fireRamp(heat) * m * (0.3 + heat * 1.1) * uPower, 1.0);
        }
      `,
      { uPower: { value: 1 }, uBack: { value: new THREE.Vector3(-1, 0, 0) }, uStretch: { value: 1 } },
      {
        vertexShader: /* glsl */ `
          uniform float uTime, uStretch;
          uniform vec3 uBack;
          uniform sampler2D uNoise;
          varying vec3 vW; varying vec3 vNw; varying vec3 vObj; varying float vBack;
          void main() {
            vObj = position;
            float back = max(dot(normal, uBack), 0.0);
            vBack = back;
            float n = texture2D(uNoise, vec2(atan(position.z, position.x) / 6.28318 * 3.0, position.y * 0.5) + vec2(0.3, -0.9) * uTime).r;
            vec3 p = position * (1.0 + (n - 0.5) * 0.4) + uBack * back * back * uStretch * (0.4 + n * 1.2);
            vNw = normalize(mat3(modelMatrix) * normal);
            vec4 w = modelMatrix * vec4(p, 1.0);
            vW = w.xyz;
            gl_Position = projectionMatrix * viewMatrix * w;
          }
        `
      }
    )
  );
  shell.renderOrder = 13;
  scene.add(shell);

  /* charge arcs around the hand */
  const arcGeo = (() => {
    const g = new THREE.PlaneGeometry(1, 1, 64, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const a = (p.getX(i) + 0.5) * Math.PI * 1.3;
      p.setXYZ(i, Math.cos(a), p.getY(i), Math.sin(a));
    }
    return g;
  })();
  const arcMat = fxMat(
    /* glsl */ `
      ${GLSL}
      uniform float uAlpha;
      varying vec2 vUv;
      void main() {
        float head = pow(vUv.x, 1.6) * smoothstep(1.0, 0.92, vUv.x);
        float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
        float n = texture2D(uNoise, vec2(vUv.x * 3.0 - uTime * 2.0, 0.3)).r;
        float i = (pow(across, 4.0) + pow(across, 1.4) * 0.3) * head * (0.6 + n);
        gl_FragColor = vec4(fireRamp(0.5 + 0.5 * pow(across, 4.0) * head) * i * uAlpha * 2.2, 1.0);
      }
    `,
    { uAlpha: { value: 0 } }
  );
  const arcs = [0, 1, 2].map((i) => {
    const pivot = new THREE.Group();
    pivot.rotation.set(i * 1.1 + 0.3, i * 2.1, i * 0.7);
    const spin = new THREE.Group();
    const m = new THREE.Mesh(arcGeo, arcMat);
    m.scale.set(1, 0.12, 1);
    spin.add(m);
    pivot.add(spin);
    pivot.visible = false;
    scene.add(pivot);
    return { pivot, spin, speed: 9 + i * 3 };
  });

  /* trail ribbon */
  const TRAIL_N = 40;
  const trailHist = [];
  const trailGeo = new THREE.BufferGeometry();
  const tPos = new Float32Array(TRAIL_N * 2 * 3);
  const tUv = new Float32Array(TRAIL_N * 2 * 2);
  const tIdx = [];
  for (let i = 0; i < TRAIL_N; i++) {
    tUv.set([i / (TRAIL_N - 1), 0, i / (TRAIL_N - 1), 1], i * 4);
    if (i < TRAIL_N - 1) tIdx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  trailGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3).setUsage(THREE.DynamicDrawUsage));
  trailGeo.setAttribute('uv', new THREE.BufferAttribute(tUv, 2));
  trailGeo.setIndex(tIdx);
  const trail = new THREE.Mesh(
    trailGeo,
    fxMat(
      /* glsl */ `
        ${GLSL}
        uniform float uAlpha;
        varying vec2 vUv;
        void main() {
          float along = vUv.x;
          float across = 1.0 - abs(vUv.y * 2.0 - 1.0);
          float n = texture2D(uNoise, vec2(along * 3.0 + uTime * 2.5, vUv.y * 0.7)).r;
          float n2 = texture2D(uNoise, vec2(along * 6.0 + uTime * 4.0, vUv.y * 1.3 + 0.5)).g;
          float shape = across * (1.0 - along) + (n - 0.5) * 0.6;
          float m = smoothstep(0.12, 0.35, shape);
          float heat = clamp(shape * 1.3 + n2 * 0.2, 0.0, 1.0);
          gl_FragColor = vec4(fireRamp(heat) * m * (0.25 + heat * 1.1) * uAlpha, 1.0);
        }
      `,
      { uAlpha: { value: 0 } }
    )
  );
  trail.frustumCulled = false;
  trail.renderOrder = 12;
  trail.visible = false;
  scene.add(trail);

  /* impact visuals */
  const star = billboard(TEX.flare, { depthTest: false });
  const streak = billboard(TEX.flare, { depthTest: false });
  const ring1 = groundDecal(TEX.fireRing, { y: 0.04 });
  const ring2 = groundDecal(TEX.fireRing, { y: 0.045 });
  const scorch = groundDecal(TEX.scorch, { y: 0.03 });
  for (const r of [ring1, ring2]) {
    r.material.uniforms.uC0.value.setRGB(3.0, 2.0, 0.9);
    r.material.uniforms.uC1.value.setRGB(1.2, 0.25, 0.03);
  }
  scorch.material.uniforms.uC0.value.setRGB(2.4, 0.9, 0.2);
  scorch.material.uniforms.uC1.value.setRGB(0.25, 0.04, 0.0);

  const handLight = pointLight('#ff8a2a', 14, 1.6);
  const ballLight = pointLight('#ff7a20', 18, 1.5);
  const boomLight = pointLight('#ffb050', 34, 1.4);
  const boomLight2 = pointLight('#ff4a10', 20, 1.6);

  const FIRE_HOT = [1.5, 0.95, 0.38];
  const FIRE_COLD = [0.55, 0.08, 0.01];
  const EMBER = [2.6, 1.1, 0.25];
  const EMBER_COLD = [1.2, 0.2, 0.02];

  function reset() {
    rng = mulberry(3);
    em.reset();
    boomed = false;
    trailHist.length = 0;
  }

  function burst() {
    const P = IMPACT;
    // crown of flames: outward + upward
    for (let i = 0; i < 24; i++) {
      const a = rng() * Math.PI * 2;
      const el = 0.15 + rng() * 1.1;
      const d = _v.set(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el));
      pools.glow.spawn({ pos: P.clone().addScaledVector(d, 0.9), vel: d.clone().multiplyScalar(6 + rng() * 9), drag: 3.2, gravity: -2.5, size: 1.2 + rng() * 1.4, grow: 1.3, life: 0.55 + rng() * 0.6, c0: [0.95, 0.5, 0.14], c1: [0.4, 0.05, 0.0], spin: (rng() - 0.5) * 3 });
    }
    // tall central tongues
    for (let i = 0; i < 10; i++) {
      pools.glow.spawn({ pos: P.clone().add(_v.set((rng() - 0.5) * 1.2, 0.2, (rng() - 0.5) * 1.2)), vel: _v.set((rng() - 0.5) * 2, 7 + rng() * 6, (rng() - 0.5) * 2), drag: 2.5, size: 1.3 + rng(), grow: 0.8, life: 0.7 + rng() * 0.4, c0: [1.0, 0.58, 0.18], c1: [0.4, 0.05, 0.0] });
    }
    for (let i = 0; i < 170; i++) {
      const d = new THREE.Vector3().randomDirection();
      d.y = Math.abs(d.y) * 0.9 + 0.1;
      pools.sparks.spawn({ pos: P, vel: d.multiplyScalar(8 + rng() * 16), drag: 1.2, gravity: 9, bounce: 0.3, w: 0.07, l: 0.2, stretch: 0.045, life: 0.6 + rng() * 1.1, c0: EMBER, c1: EMBER_COLD });
    }
    // micro-bolts: very short, very long thin streaks
    for (let i = 0; i < 14; i++) {
      const d = new THREE.Vector3().randomDirection();
      d.y = Math.abs(d.y) * 0.6;
      pools.sparks.spawn({ pos: P, vel: d.multiplyScalar(40), drag: 10, w: 0.06, l: 1.2, stretch: 0.06, life: 0.12, c0: [2.2, 1.8, 1.1], c1: [1.6, 0.8, 0.25] });
    }
    for (let i = 0; i < 22; i++) {
      const d = new THREE.Vector3().randomDirection();
      d.y = Math.abs(d.y) * 0.8 + 0.3;
      debris.spawn(P.clone().setY(0.4), d.multiplyScalar(6 + rng() * 8), 0.25 + rng() * 0.4, 2.2 + rng(), 1);
    }
    shake.v = 0.9;
  }

  function update(t, dt) {
    handPos(H);
    const charge = sstep(0, T_FLY, t);
    pose({ raise: easeOut(t / 0.35) * (1 - sstep(T_FLY + 0.4, T_FLY + 1.0, t)), other: 0.3 * charge * (1 - sstep(T_FLY, T_FLY + 0.6, t)), crouch: 0.15 * sstep(T_FLY - 0.1, T_FLY + 0.1, t) * (1 - sstep(T_FLY + 0.2, T_FLY + 0.7, t)), t });

    /* ---- ball position / size --------------------------------------------- */
    let R = 0;
    let flying = false;
    if (t < T_FLY) {
      ball.copy(H).add(_v.set(0.35, 0, 0));
      H0.copy(ball);
      R = 0.12 + 0.43 * easeOut(t / T_FLY) + Math.sin(t * 40) * 0.025 * charge;
    } else if (t < T_HIT) {
      flying = true;
      const k = easeIn((t - T_FLY) / (T_HIT - T_FLY));
      prev.copy(ball);
      ball.lerpVectors(H0, IMPACT, k);
      ball.y += Math.sin(k * Math.PI) * 0.7;
      R = 0.58;
      vel.subVectors(ball, prev).divideScalar(Math.max(dt, 1e-4));
    }
    const alive = t < T_HIT;
    core.visible = shell.visible = alive && t > 0.02;
    core.position.copy(ball);
    shell.position.copy(ball);
    core.scale.setScalar(R * 0.62);
    shell.scale.setScalar(R);
    core.material.uniforms.uPower.value = 0.6 + 0.6 * charge;
    shell.material.uniforms.uPower.value = 0.5 + 0.6 * charge;
    if (flying && vel.lengthSq() > 1e-4) {
      shell.material.uniforms.uBack.value.copy(vel).normalize().negate();
      shell.material.uniforms.uStretch.value = Math.min(2.6, 0.6 + vel.length() * 0.09);
    } else {
      shell.material.uniforms.uBack.value.set(0, 1, 0);
      shell.material.uniforms.uStretch.value = 0.35;
    }

    /* ---- 01 charge ------------------------------------------------------------ */
    const arcA = sstep(0.05, 0.3, t) * (1 - sstep(T_FLY - 0.08, T_FLY + 0.05, t));
    arcMat.uniforms.uAlpha.value = arcA;
    arcs.forEach((a, i) => {
      a.pivot.visible = arcA > 0.001;
      a.pivot.position.copy(ball);
      a.spin.rotation.y = t * a.speed;
      a.pivot.scale.setScalar(1.6 - 0.8 * charge + i * 0.12);
    });
    if (t < T_FLY - 0.05) {
      em.emit('converge', 120 + 160 * charge, dt, () => {
        const d = new THREE.Vector3().randomDirection();
        const dist = 1.6 + rng() * 2.2;
        const life = 0.28 + rng() * 0.2;
        pools.sparks.spawn({ pos: ball.clone().addScaledVector(d, dist), vel: d.clone().multiplyScalar(-dist / life), w: 0.05, l: 0.18, stretch: 0.02, life, c0: EMBER, c1: [3, 2, 0.8] });
      });
    }

    /* ---- 02/03 core flicker + outer flame puffs --------------------------------- */
    if (alive && t > 0.15) {
      em.emit('flick', 50, dt, () => {
        pools.glow.spawn({ pos: ball.clone().add(_v.randomDirection().multiplyScalar(R * 0.3)), vel: _v.randomDirection().multiplyScalar(0.5), size: R * (0.9 + rng() * 0.6), life: 0.18 + rng() * 0.1, c0: [1.3, 1.1, 0.7], c1: [1.0, 0.45, 0.1] });
      });
      em.emit('flame', flying ? 80 : 30, dt, () => {
        const d = new THREE.Vector3().randomDirection();
        const v = flying ? vel.clone().multiplyScalar(0.12).add(d.clone().multiplyScalar(1.2)) : d.clone().multiplyScalar(0.8).add(_v.set(0, 1.2, 0));
        pools.glow.spawn({ pos: ball.clone().addScaledVector(d, R * 0.8), vel: v, drag: 2.5, gravity: -1.5, size: R * (1.0 + rng() * 0.9), grow: 0.6, life: 0.3 + rng() * 0.3, c0: FIRE_HOT, c1: FIRE_COLD, spin: (rng() - 0.5) * 4 });
      });
    }

    /* ---- 04 trail + delayed embers ------------------------------------------------ */
    if (flying) {
      trailHist.unshift(ball.clone());
      if (trailHist.length > TRAIL_N) trailHist.pop();
      em.emit('embers', 140, dt, () => {
        pools.sparks.spawn({ pos: ball.clone().add(_v.randomDirection().multiplyScalar(R * 0.7)), vel: _v.randomDirection().multiplyScalar(1.5).add(new THREE.Vector3(0, 0.8, 0)), drag: 1.5, gravity: 1.2, w: 0.05, l: 0.12, stretch: 0.08, life: 0.5 + rng() * 0.7, c0: EMBER, c1: EMBER_COLD });
      });
    } else if (t >= T_HIT && trailHist.length) {
      trailHist.pop(); // tail catches up after impact
      if (trailHist.length) trailHist.pop();
    }
    trail.visible = trailHist.length > 2;
    if (trail.visible) {
      const n = trailHist.length;
      const view = new THREE.Vector3();
      for (let i = 0; i < TRAIL_N; i++) {
        const p = trailHist[Math.min(i, n - 1)];
        const q = trailHist[Math.min(i + 1, n - 1)];
        const tan = _v.subVectors(i + 1 < n ? p : trailHist[Math.max(n - 2, 0)], i + 1 < n ? q : p);
        if (tan.lengthSq() < 1e-6) tan.set(1, 0, 0);
        view.subVectors(camera.position, p);
        const side = new THREE.Vector3().crossVectors(tan, view).normalize();
        const w = R * 1.05 * (1 - i / TRAIL_N) ** 0.6;
        tPos.set([p.x + side.x * w, p.y + side.y * w, p.z + side.z * w, p.x - side.x * w, p.y - side.y * w, p.z - side.z * w], i * 6);
      }
      trailGeo.attributes.position.needsUpdate = true;
      trail.material.uniforms.uAlpha.value = 1;
    }

    /* ---- 06/07 flash + explosion ------------------------------------------------------ */
    if (t >= T_HIT && !boomed) {
      boomed = true;
      burst();
    }
    const k = t - T_HIT;
    star.visible = streak.visible = k >= 0 && k < 0.32;
    if (star.visible) {
      const a = sstep(0, 0.02, k) * (1 - sstep(0.03, 0.2, k));
      star.position.copy(IMPACT);
      streak.position.copy(IMPACT);
      star.scale.setScalar(6);
      streak.scale.set(18, 0.8, 1);
      star.material.uniforms.uC0.value.setRGB(1.5, 1.0, 0.5);
      streak.material.uniforms.uC0.value.setRGB(1.3, 0.7, 0.2);
      star.material.uniforms.uAlpha.value = a;
      streak.material.uniforms.uAlpha.value = a;
    }

    /* ---- 08 rings + residue -------------------------------------------------------------- */
    const ringOn = k >= 0;
    ring1.visible = ring2.visible = scorch.visible = ringOn && k < END - T_HIT;
    if (ringOn) {
      for (const r of [ring1, ring2, scorch]) {
        r.position.x = IMPACT.x;
        r.position.z = IMPACT.z;
      }
      ring1.scale.setScalar(1 + 9 * easeOut(k / 0.45));
      ring1.material.uniforms.uAlpha.value = 1.1 * (1 - sstep(0.15, 0.6, k));
      ring2.scale.setScalar(1 + 5.2 * easeOut(k / 1.1));
      ring2.material.uniforms.uAlpha.value = sstep(0, 0.1, k) * (1 - sstep(0.9, 2.4, k)) * 0.8;
      scorch.scale.setScalar(4.6);
      scorch.material.uniforms.uAlpha.value = sstep(0, 0.1, k) * (1 - sstep(1.4, 2.95, k));
      if (k > 0.25 && k < 2.2) {
        em.emit('low', 30 * (1 - k / 2.2), dt, () => {
          const a = rng() * Math.PI * 2;
          const r = Math.sqrt(rng()) * 2.4;
          pools.glow.spawn({ pos: IMPACT.clone().setY(0.15).add(_v.set(Math.cos(a) * r, 0, Math.sin(a) * r)), vel: _v.set(0, 1.6 + rng() * 1.5, 0), drag: 1.0, size: 0.6 + rng() * 0.7, grow: 0.5, life: 0.5 + rng() * 0.4, c0: FIRE_HOT, c1: FIRE_COLD, rot: (rng() - 0.5) * 0.4 });
        });
        em.emit('rise', 26, dt, () => {
          pools.sparks.spawn({ pos: IMPACT.clone().setY(0.3).add(_v.set((rng() - 0.5) * 3, 0, (rng() - 0.5) * 3)), vel: _v.set((rng() - 0.5) * 0.8, 2 + rng() * 2, (rng() - 0.5) * 0.8), drag: 0.6, w: 0.05, l: 0.1, stretch: 0.05, life: 1 + rng(), c0: EMBER, c1: EMBER_COLD });
        });
        em.emit('smoke', 9, dt, () => {
          pools.smoke.spawn({ pos: IMPACT.clone().setY(0.8).add(_v.set((rng() - 0.5) * 2, 0, (rng() - 0.5) * 2)), vel: _v.set(0, 1.4 + rng(), 0), drag: 0.4, size: 1.4 + rng(), grow: 1.4, life: 1.6 + rng(), c0: [0.32, 0.28, 0.26], c1: [0.1, 0.09, 0.09] });
        });
      }
    }

    /* ---- lights --------------------------------------------------------------------------- */
    handLight.position.copy(H);
    handLight.intensity = t < T_FLY ? 10 * charge : 0;
    ballLight.position.copy(ball);
    ballLight.intensity = alive && t > T_FLY ? 14 : 0;
    boomLight.position.copy(IMPACT).setY(1.2);
    boomLight2.position.copy(IMPACT).setY(0.5);
    boomLight.intensity = k >= 0 ? 70 * Math.exp(-k * 7) + 8 * (1 - sstep(0.4, 2.5, k)) : 0;
    boomLight2.intensity = k >= 0 ? 30 * Math.exp(-k * 2.2) : 0;
  }

  function hide() {
    core.visible = shell.visible = trail.visible = false;
    for (const a of arcs) a.pivot.visible = false;
    for (const o of [star, streak, ring1, ring2, scorch]) o.visible = false;
    for (const l of [handLight, ballLight, boomLight, boomLight2]) l.intensity = 0;
  }

  return { name: 'Boule de feu', duration: END, reset, update, hide };
}
