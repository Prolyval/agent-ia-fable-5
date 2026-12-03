import * as THREE from 'three';
import { params, renderer, scene, camera, controls, pipeline, frameCamera, resize, G, auraLight, backLight, uTime, grade } from './core.js';
import { createCrescent } from './auras/t01_crescent.js';
import { createIvoryCross } from './auras/t02_ivory_cross.js';
import { createRuinSeal } from './auras/t03_ruin_seal.js';
import { createSpectralRoots } from './auras/t04_spectral_roots.js';
import { createJadeFan } from './auras/t05_jade_fan.js';
import { createEmeraldCyclone } from './auras/t06_emerald_cyclone.js';
import { createSapphireStorm } from './auras/t07_sapphire_storm.js';
import { createNebulaWings } from './auras/t08_nebula_wings.js';
import { createColosseumEclipse } from './auras/t09_colosseum_eclipse.js';
import { createSupernovaCrown } from './auras/t10_supernova_crown.js';

/* Aura tiers: ten looping auras around a stone golem, T1 (commun) → T10 (rare).
 * URL: ?aura=1..10  ?t=3 (frozen, deterministic)  &clean  &spin  &cam=x,y,z&look=x,y,z  &backend=webgl */

const AURAS = [
  createCrescent(),
  createIvoryCross(),
  createRuinSeal(),
  createSpectralRoots(),
  createJadeFan(),
  createEmeraldCyclone(),
  createSapphireStorm(),
  createNebulaWings(),
  createColosseumEclipse(),
  createSupernovaCrown()
];
for (const a of AURAS) {
  a.group.visible = false;
  scene.add(a.group);
}

const FROZEN = params.has('t') ? parseFloat(params.get('t')) : null;
if (params.has('clean')) document.body.classList.add('clean');

const ui = { power: 1, speed: 1 };
let cur = Math.min(AURAS.length, Math.max(1, parseInt(params.get('aura') ?? '1', 10) || 1)) - 1;
let pending = cur;
let level = 0;
let target = 1;
let t = 0;
let auraT = 0;

const _c = new THREE.Color();
function applyLook(a, lv) {
  const L = a.look;
  G.level.value = lv * ui.power;
  G.rim.value.set(L.rim);
  G.floorGlow.value = L.floorGlow;
  G.floorR.value = L.floorR;
  G.crack.value = L.crack;
  G.crackCol.value.set(L.crackCol);
  auraLight.color.set(L.light);
  backLight.color.set(L.light2 ?? L.light);
  auraLight.intensity = L.lightI * 0.25 * lv * ui.power;
  backLight.intensity = L.lightI * 0.25 * 0.7 * lv * ui.power;
  scene.background.copy(_c.set(L.bg ?? '#05070f'));
  scene.fog.color.copy(scene.background);
}

function select(i) {
  if (i === cur && target === 1) return;
  pending = i;
  target = 0;
  document.querySelectorAll('[data-aura]').forEach((b) => b.classList.toggle('on', +b.dataset.aura === i));
}

function step(dt) {
  t += dt;
  const sdt = dt * ui.speed;
  uTime.value += sdt;
  // fade out the current aura, swap, fade in the next one
  if (target === 0 && level <= 0) {
    AURAS[cur].group.visible = false;
    cur = pending;
    auraT = 0;
    target = 1;
  }
  level = THREE.MathUtils.clamp(level + (target ? dt / 1.1 : -dt / 0.55), 0, 1);
  const lv = level * level * (3 - 2 * level);
  const a = AURAS[cur];
  a.group.visible = lv > 0.001;
  auraT += sdt;
  applyLook(a, lv);
  a.update(uTime.value, sdt, lv, auraT);
}

/* ---- UI --------------------------------------------------------------------- */

const $ = (id) => document.getElementById(id);
const bar = $('tiers');
AURAS.forEach((a, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.aura = i;
  b.className = `tier r-${a.rarity === 'Commun' ? 'c' : a.rarity === 'Peu commun' ? 'u' : 'r'}`;
  b.innerHTML = `<span>T${i + 1}</span>${a.name}`;
  b.addEventListener('click', () => select(i));
  bar.appendChild(b);
});
document.querySelectorAll('[data-aura]').forEach((b) => b.classList.toggle('on', +b.dataset.aura === cur));
$('power').addEventListener('input', (e) => {
  ui.power = parseFloat(e.target.value);
  $('powerOut').textContent = ui.power.toFixed(2);
});
$('speed').addEventListener('input', (e) => {
  ui.speed = parseFloat(e.target.value);
  $('speedOut').textContent = ui.speed.toFixed(2);
});
$('spin').addEventListener('change', (e) => (controls.autoRotate = e.target.checked));
$('spin').checked = params.has('spin');
controls.autoRotate = FROZEN === null && params.has('spin');

window.addEventListener('resize', () => {
  resize();
  if (!params.has('cam')) frameCamera();
});

/* ---- loop ---------------------------------------------------------------------- */

if (FROZEN !== null) {
  level = 0;
  while (t < FROZEN - 1e-6) step(Math.min(1 / 60, FROZEN - t));
}
const clock = new THREE.Clock();
let frames = 0;
renderer.setAnimationLoop(() => {
  const real = Math.min(clock.getDelta(), 0.05);
  if (FROZEN === null) {
    let dt = real;
    while (dt > 0) {
      const d = Math.min(dt, 1 / 60);
      step(d);
      dt -= d;
    }
  }
  controls.update();
  pipeline.render();
  if (++frames === 3) {
    window.__ready = true;
    document.getElementById('loader')?.classList.add('off');
  }
});
