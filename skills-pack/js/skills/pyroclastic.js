import * as THREE from 'three';
import { scene, GLSL, fxMat, pools, debris, pose, groundDecal, billboard, TEX, sstep, easeOut, easeIn, mulberry, makeEmitter, shake, pointLight } from '../core.js';

/* ==========================================================================
 * Pyroclastic Impact
 *   meteor               glowing rock falling with a fire + smoke trail
 *   core flash & glow    star flare, hemisphere flash, big light
 *   rolling fireball     lit, noise-displaced billow spheres that expand, roll,
 *   volumetrics          rise and cool from white-hot fire into smoke
 *   sparks & debris      stretched sparks + hot tumbling rocks
 *   radial shockwave     burning ring + dust wall rolling along the ground
 *   rising smoke         billow column + smoke puffs, lit orange from below
 * Timeline: meteor 0-0.6 · impact 0.6 · fireball 0.6-2.0 · smoke -> 6.0
 * ========================================================================== */

export function createPyroclastic() {
  const END = 6.0;
  const T_HIT = 0.6;
  const P = new THREE.Vector3(4.2, 0, 0);
  const SKY = new THREE.Vector3(12, 18, -5);
  const em = makeEmitter();
  let rng = mulberry(29);
  const _v = new THREE.Vector3();
  let boomed = false;

  /* ---- billow material: opaque, lit, cools from fire to smoke ---------------- */
  const billowGeo = new THREE.IcosahedronGeometry(1, 14);
  const billowMat = () =>
    new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uNoise: { value: TEX.noise }, uTemp: { value: 1 }, uDissolve: { value: -1 }, uSeed: { value: Math.random() * 10 }, uGlow: { value: 1 } },
      vertexShader: /* glsl */ `
        uniform float uTime, uSeed;
        uniform sampler2D uNoise;
        varying vec3 vNw; varying vec3 vObj; varying float vN;
        float tri(vec3 p, vec3 w, float o) {
          return texture2D(uNoise, p.yz + o).r * w.x + texture2D(uNoise, p.xz + o * 1.3).r * w.y + texture2D(uNoise, p.xy + o * 0.7).r * w.z;
        }
        void main() {
          vObj = position;
          vec3 w = pow(abs(normal), vec3(4.0)); w /= (w.x + w.y + w.z);
          float n = tri(position * 0.45 + uTime * 0.03, w, uSeed) * 0.65 + tri(position * 1.1 - uTime * 0.05, w, uSeed * 1.7) * 0.35;
          vN = n;
          vec3 p = position * (1.0 + (n - 0.5) * 0.7);
          vNw = normalize(mat3(modelMatrix) * normal);
          gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${GLSL}
        uniform float uTemp, uDissolve, uSeed, uGlow;
        varying vec3 vNw; varying vec3 vObj; varying float vN;
        void main() {
          vec3 n = normalize(vNw);
          vec3 w = pow(abs(normalize(vObj)), vec3(4.0)); w /= (w.x + w.y + w.z);
          vec3 q = vObj * 1.6 + uSeed;
          float fine = texture2D(uNoise, q.yz).g * w.x + texture2D(uNoise, q.xz).g * w.y + texture2D(uNoise, q.xy).g * w.z;
          if (vN * 0.75 + fine * 0.45 < uDissolve) discard;
          float lit = clamp(dot(n, normalize(vec3(-0.3, 1.0, 0.5))) * 0.5 + 0.5, 0.0, 1.0);
          float under = clamp(-n.y * 0.6 + 0.4, 0.0, 1.0);
          vec3 smoke = mix(vec3(0.012, 0.011, 0.011), vec3(0.11, 0.1, 0.095), lit * lit) * (0.55 + 0.8 * fine);
          smoke += vec3(1.0, 0.3, 0.05) * under * under * uGlow * 0.6;
          float temp = uTemp * (0.45 + 0.6 * vN + 0.35 * fine);
          vec3 fire = fireRamp(temp) * (0.35 + temp * 1.2);
          float f = smoothstep(0.22, 0.55, temp);
          gl_FragColor = vec4(mix(smoke, fire, f), 1.0);
        }
      `
    });

  const BILLOWS = [];
  for (let i = 0; i < 24; i++) {
    const m = new THREE.Mesh(billowGeo, billowMat());
    m.visible = false;
    scene.add(m);
    BILLOWS.push({ m, pos: new THREE.Vector3(), vel: new THREE.Vector3(), r0: 0, r1: 0, born: 0, cool: 1, life: 3, roll: new THREE.Vector3(), column: i >= 12 });
  }

  /* ---- meteor ---------------------------------------------------------------- */
  const meteor = new THREE.Mesh(
    new THREE.DodecahedronGeometry(0.8, 1),
    fxMat(
      /* glsl */ `
        ${GLSL}
        varying vec3 vObj; varying vec3 vNw; varying vec3 vW;
        void main() {
          float c = texture2D(uNoise, vObj.xy * 0.9 + vObj.z * 0.5).b;
          float crack = smoothstep(0.18, 0.05, c);
          float rim = pow(1.0 - abs(dot(normalize(vNw), normalize(cameraPosition - vW))), 2.0);
          vec3 rock = vec3(0.06, 0.04, 0.03);
          gl_FragColor = vec4(rock + fireRamp(0.7 + crack * 0.3) * (crack * 3.0 + rim * 1.5), 1.0);
        }
      `,
      {},
      { additive: false, depthWrite: true, side: THREE.FrontSide }
    )
  );
  meteor.material.transparent = false;
  scene.add(meteor);

  const flare = billboard(TEX.flare, { depthTest: false });
  const flash = new THREE.Mesh(
    new THREE.SphereGeometry(1, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2),
    fxMat(
      /* glsl */ `
        ${GLSL}
        uniform float uAlpha;
        varying vec3 vNw; varying vec3 vW;
        void main() {
          float f = abs(dot(normalize(vNw), normalize(cameraPosition - vW)));
          gl_FragColor = vec4(fireRamp(0.75 + 0.25 * f) * pow(f, 1.5) * uAlpha * 1.4, 1.0);
        }
      `,
      { uAlpha: { value: 0 } }
    )
  );
  flash.visible = false;
  scene.add(flash);
  const shock = groundDecal(TEX.fireRing, { y: 0.05 });
  shock.material.uniforms.uC0.value.setRGB(3.0, 1.8, 0.6);
  shock.material.uniforms.uC1.value.setRGB(1.0, 0.2, 0.02);
  const scorch = groundDecal(TEX.scorch, { y: 0.03 });
  scorch.material.uniforms.uC0.value.setRGB(2.6, 0.9, 0.15);
  scorch.material.uniforms.uC1.value.setRGB(0.04, 0.02, 0.015);
  const crater = groundDecal(TEX.scorch, { y: 0.028, additive: false });
  crater.material.uniforms.uC0.value.setRGB(0.02, 0.015, 0.012);
  crater.material.uniforms.uC1.value.setRGB(0.02, 0.015, 0.012);

  const meteorLight = pointLight('#ff7a20', 18, 1.5);
  const boomLight = pointLight('#ffa040', 45, 1.3);
  const fireLight = pointLight('#ff5a10', 22, 1.6);

  const FIRE_HOT = [1.5, 0.95, 0.38];
  const FIRE_COLD = [0.55, 0.08, 0.01];
  const EMBER = [2.6, 1.1, 0.25];
  const EMBER_C = [1.0, 0.18, 0.02];

  function reset() {
    rng = mulberry(29);
    em.reset();
    boomed = false;
    for (const b of BILLOWS) b.m.visible = false;
  }

  function launchBillows(t) {
    BILLOWS.forEach((b, i) => {
      if (!b.column) {
        const a = (i / 12) * Math.PI * 2 + rng() * 0.4;
        const el = 0.15 + rng() * 0.9;
        const d = _v.set(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el));
        b.pos.copy(P).addScaledVector(d, 0.4).setY(0.6);
        b.vel.copy(d).multiplyScalar(5 + rng() * 5);
        b.vel.y += 2;
        b.r0 = 0.4;
        b.r1 = 1.5 + rng() * 1.1;
        b.born = t;
        b.cool = 0.9 + rng() * 0.7;
        b.life = 3.6 + rng() * 1.2;
      } else {
        const j = i - 12;
        b.pos.copy(P).add(_v.set((rng() - 0.5) * 1.2, 0.8, (rng() - 0.5) * 1.2));
        b.vel.set((rng() - 0.5) * 0.8, 3 + rng() * 2.5, (rng() - 0.5) * 0.8);
        b.r0 = 0.6;
        b.r1 = 1.6 + rng() * 1.4 + j * 0.06;
        b.born = t + 0.15 + j * 0.09;
        b.cool = 0.55 + rng() * 0.5;
        b.life = 4.2 + rng() * 1.0 - j * 0.05;
      }
      b.roll.set(rng() - 0.5, rng() - 0.5, rng() - 0.5).multiplyScalar(2);
      b.m.material.uniforms.uSeed.value = rng() * 10;
    });
  }

  function burst() {
    for (let i = 0; i < 220; i++) {
      const d = new THREE.Vector3().randomDirection();
      d.y = Math.abs(d.y) * 0.9 + 0.08;
      pools.sparks.spawn({ pos: P.clone().setY(0.4), vel: d.multiplyScalar(9 + rng() * 20), drag: 0.9, gravity: 9, bounce: 0.3, w: 0.08, l: 0.22, stretch: 0.045, life: 0.8 + rng() * 1.4, c0: EMBER, c1: EMBER_C });
    }
    for (let i = 0; i < 48; i++) {
      const d = new THREE.Vector3().randomDirection();
      d.y = Math.abs(d.y) * 0.9 + 0.35;
      debris.spawn(P.clone().setY(0.5), d.multiplyScalar(6 + rng() * 11), 0.15 + rng() * 0.35, 3 + rng() * 1.5, 0.35 + rng() * 0.4);
    }
    // dust wall rolling outward
    for (let i = 0; i < 44; i++) {
      const a = (i / 44) * Math.PI * 2 + rng() * 0.1;
      pools.smoke.spawn({ pos: P.clone().add(_v.set(Math.cos(a) * 1.2, 0.5, Math.sin(a) * 1.2)), vel: _v.set(Math.cos(a) * (12 + rng() * 6), 0.6 + rng(), Math.sin(a) * (12 + rng() * 6)), drag: 2.6, size: 1.6 + rng() * 1.2, grow: 2.2, life: 1.6 + rng() * 1.0, c0: [0.26, 0.21, 0.17], c1: [0.07, 0.06, 0.05], spin: (rng() - 0.5) * 2 });
    }
    // fire burst puffs
    for (let i = 0; i < 30; i++) {
      const d = new THREE.Vector3().randomDirection();
      d.y = Math.abs(d.y) * 0.8 + 0.2;
      pools.glow.spawn({ pos: P.clone().setY(0.6), vel: d.multiplyScalar(5 + rng() * 9), drag: 3, gravity: -2, size: 1.8 + rng() * 1.6, grow: 1.0, life: 0.5 + rng() * 0.5, c0: FIRE_HOT, c1: FIRE_COLD });
    }
    shake.v = 1.4;
  }

  function update(t, dt) {
    pose({ up: easeOut(t / 0.3) * (1 - sstep(T_HIT, T_HIT + 0.3, t)), raise: sstep(T_HIT - 0.1, T_HIT + 0.1, t) * (1 - sstep(T_HIT + 0.8, T_HIT + 1.4, t)), crouch: 0.3 * sstep(T_HIT - 0.05, T_HIT + 0.05, t) * (1 - sstep(T_HIT + 0.3, T_HIT + 1.0, t)), t });
    for (const b of BILLOWS) b.m.material.uniforms.uTime.value = t;

    /* meteor */
    const mk = easeIn(t / T_HIT);
    meteor.visible = t < T_HIT;
    const mpos = meteor.position.lerpVectors(SKY, P.clone().setY(0.6), mk);
    meteor.rotation.set(t * 5, t * 3, 0);
    if (t < T_HIT) {
      em.emit('mtrail', 140, dt, () => {
        pools.glow.spawn({ pos: mpos.clone().add(_v.randomDirection().multiplyScalar(0.5)), vel: _v.randomDirection().multiplyScalar(0.8), drag: 2, size: 1.0 + rng() * 0.8, grow: 0.8, life: 0.3 + rng() * 0.25, c0: FIRE_HOT, c1: FIRE_COLD });
      });
      em.emit('msmoke', 40, dt, () => {
        pools.smoke.spawn({ pos: mpos.clone().add(_v.randomDirection().multiplyScalar(0.6)), vel: _v.set(0, 0.5, 0), drag: 1, size: 1.0 + rng() * 0.8, grow: 1.8, life: 1.0 + rng() * 0.6, c0: [0.3, 0.27, 0.25], c1: [0.08, 0.07, 0.07] });
      });
    }
    meteorLight.position.copy(mpos);
    meteorLight.intensity = t < T_HIT ? 16 : 0;

    /* impact */
    const k = t - T_HIT;
    if (k >= 0 && !boomed) {
      boomed = true;
      launchBillows(t);
      burst();
    }
    flare.visible = k >= 0 && k < 0.35;
    if (flare.visible) {
      flare.position.copy(P).setY(1);
      flare.scale.setScalar(11 * (1 - 0.4 * k));
      flare.material.uniforms.uC0.value.setRGB(1.5, 1.0, 0.5);
      flare.material.uniforms.uAlpha.value = 1 - sstep(0.03, 0.35, k);
    }
    flash.visible = k >= 0 && k < 0.3;
    if (flash.visible) {
      flash.position.copy(P);
      flash.scale.setScalar(1 + 4 * easeOut(k / 0.15));
      flash.material.uniforms.uAlpha.value = 1 - sstep(0.02, 0.3, k);
    }

    /* billows */
    for (const b of BILLOWS) {
      const age = t - b.born;
      b.m.visible = boomed && age >= 0 && age < b.life;
      if (!b.m.visible) continue;
      b.vel.multiplyScalar(Math.exp(-(b.column ? 0.35 : 2.4) * dt));
      b.vel.y += (b.column ? 0.6 : 1.4) * dt;
      b.pos.addScaledVector(b.vel, dt);
      if (b.pos.y < 0.4) b.pos.y = 0.4;
      const r = b.r0 + (b.r1 - b.r0) * easeOut(age / (b.column ? 1.6 : 0.7)) + age * 0.18;
      b.m.position.copy(b.pos);
      b.m.scale.setScalar(r * (1 - 0.35 * sstep(b.life * 0.6, b.life, age)));
      b.m.rotation.x += b.roll.x * dt;
      b.m.rotation.y += b.roll.y * dt;
      b.m.rotation.z += b.roll.z * dt;
      const u = b.m.material.uniforms;
      u.uTemp.value = Math.max(0, 1.15 - age / b.cool) * (b.column ? 0.75 : 1);
      u.uGlow.value = Math.max(0, 1 - age / 2.4);
      u.uDissolve.value = -0.2 + 1.3 * sstep(b.life * 0.55, b.life, age);
    }

    /* shockwave, dust, scorch */
    shock.visible = k >= 0 && k < 0.9;
    shock.position.set(P.x, 0.05, P.z);
    shock.scale.setScalar(2 + 22 * easeOut(k / 0.7));
    shock.material.uniforms.uAlpha.value = 1.1 * (1 - sstep(0.15, 0.85, k));
    scorch.visible = crater.visible = k >= 0;
    for (const d of [scorch, crater]) d.position.set(P.x, d.position.y, P.z);
    scorch.scale.setScalar(6);
    crater.scale.setScalar(6.4);
    crater.material.uniforms.uAlpha.value = 0.85 * sstep(0, 0.1, k) * (1 - sstep(END - T_HIT - 0.8, END - T_HIT, k));
    scorch.material.uniforms.uAlpha.value = sstep(0, 0.1, k) * (1 - sstep(0.8, 3.5, k));

    /* rising smoke + embers */
    if (k > 0.4 && k < 4.2) {
      em.emit('smoke', 14 * (1 - k / 4.2), dt, () => {
        pools.smoke.spawn({ pos: P.clone().add(_v.set((rng() - 0.5) * 2.5, 1 + rng() * 2, (rng() - 0.5) * 2.5)), vel: _v.set((rng() - 0.5) * 0.6, 2 + rng() * 1.5, (rng() - 0.5) * 0.6), drag: 0.3, size: 2 + rng() * 1.5, grow: 1.6, life: 2.2 + rng(), c0: [0.12, 0.11, 0.1], c1: [0.025, 0.022, 0.02], spin: (rng() - 0.5) * 0.4 });
      });
      em.emit('embers', 40 * (1 - k / 4.2), dt, () => {
        pools.sparks.spawn({ pos: P.clone().add(_v.set((rng() - 0.5) * 3, 0.5 + rng() * 2, (rng() - 0.5) * 3)), vel: _v.set((rng() - 0.5) * 1.5, 2 + rng() * 3, (rng() - 0.5) * 1.5), drag: 0.6, w: 0.05, l: 0.1, stretch: 0.06, life: 1.2 + rng(), c0: EMBER, c1: EMBER_C });
      });
    }

    boomLight.position.copy(P).setY(2);
    boomLight.intensity = k >= 0 ? 120 * Math.exp(-k * 6) : 0;
    fireLight.position.copy(P).setY(1.2);
    fireLight.intensity = k >= 0 ? 40 * Math.exp(-k * 0.9) : 0;
  }

  function hide() {
    meteor.visible = false;
    for (const b of BILLOWS) b.m.visible = false;
    for (const o of [flare, flash, shock, scorch, crater]) o.visible = false;
    for (const l of [meteorLight, boomLight, fireLight]) l.intensity = 0;
  }

  return { name: 'Pyroclastic Impact', duration: END, reset, update, hide };
}
