import * as THREE from 'three';
import { params, renderer, camera, controls, composer, frameCamera, pools, debris, uTime, shake, pose } from './core.js';
import { createFireball } from './skills/fireball.js';
import { createTorrent } from './skills/torrent.js';
import { createLaser } from './skills/laser.js';
import { createPyroclastic } from './skills/pyroclastic.js';

/* Skills Pack: four layered skills cast by the same character.
 * URL: ?skill=0..3  ?t=1.5 (freeze, deterministic)  &clean  &cam=x,y,z  &look=x,y,z */

const SKILLS = [createFireball(), createTorrent(), createLaser(), createPyroclastic()];
const FROZEN = params.has('t') ? parseFloat(params.get('t')) : null;
if (params.has('clean')) document.body.classList.add('clean');

const ui = { skill: Math.min(3, Math.max(0, parseInt(params.get('skill') ?? '0', 10) || 0)), speed: 1, loop: true };
let t = 0;
let wait = 0;

function cast(i) {
  ui.skill = i;
  for (const s of SKILLS) s.hide();
  pools.sparks.clear();
  pools.glow.clear();
  pools.smoke.clear();
  debris.clear();
  t = 0;
  wait = 0;
  shake.v = 0;
  SKILLS[i].reset();
  document.querySelectorAll('[data-skill]').forEach((b) => b.classList.toggle('on', +b.dataset.skill === i));
}

function step(dt) {
  t += dt;
  uTime.value = t;
  SKILLS[ui.skill].update(t, dt);
  pools.sparks.update(dt);
  pools.glow.update(dt);
  pools.smoke.update(dt);
  debris.update(dt);
  shake.v *= Math.exp(-dt * 7);
}

const clock = new THREE.Clock();
const _off = new THREE.Vector3();
function frame() {
  const real = Math.min(clock.getDelta(), 0.05);
  const skill = SKILLS[ui.skill];
  if (FROZEN === null) {
    if (t < skill.duration) {
      let dt = real * ui.speed;
      while (dt > 0) {
        const d = Math.min(dt, 1 / 60);
        step(d);
        dt -= d;
      }
    } else {
      pose({ t: (uTime.value += real) });
      if (ui.loop && (wait += real) > 0.7) cast(ui.skill);
    }
  }
  controls.update();
  camera.position.sub(_off);
  _off.set(Math.random() - 0.5, Math.random() - 0.5, 0).multiplyScalar(shake.v * 0.3);
  camera.position.add(_off);
  document.getElementById('progress').style.width = `${Math.min(100, (t / skill.duration) * 100)}%`;
  composer.render();
  requestAnimationFrame(frame);
}

const $ = (id) => document.getElementById(id);
document.querySelectorAll('[data-skill]').forEach((b) => b.addEventListener('click', () => cast(+b.dataset.skill)));
$('replay').addEventListener('click', () => cast(ui.skill));
$('speed').addEventListener('input', (e) => {
  ui.speed = parseFloat(e.target.value);
  $('speedOut').textContent = ui.speed.toFixed(2);
});
$('loop').addEventListener('change', (e) => (ui.loop = e.target.checked));

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  if (!params.has('cam')) frameCamera();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
});

cast(ui.skill);
THREE.DefaultLoadingManager.onLoad = () => {
  if (FROZEN !== null) {
    cast(ui.skill);
    while (t < FROZEN - 1e-6) step(Math.min(1 / 60, FROZEN - t));
    shake.v = 0;
  }
  requestAnimationFrame(() => requestAnimationFrame(() => { window.__ready = true; }));
};
frame();
