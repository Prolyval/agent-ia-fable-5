import {Group, Vector3} from 'three';
import {AuraStrikeShot as SoloShot} from './src/abilities/shots/ThreeLiveSoloTimeline.js';

// Evaluate the source light callback in a single-cast scene. The other targets
// still exist for setup, but their launch clocks lie outside the recording.
export function captureLights(ability, timing) {
  const shot = Object.create(ability);
  shot.attacks = [{state:{}, wrap:{group:new Group()}}];
  shot.impacts = [{state:{}, imp:{group:new Group()}}];
  shot.stage = new Group();
  shot.golem = new Group();
  shot.golemState = {};
  shot.trails = [];
  shot.once = () => {};
  const anchor = new Vector3();
  const tracks = {};
  for (const phase of ['wrap', 'impact']) {
    const wrap = phase === 'wrap';
    const duration = wrap ? timing.CHARGE + timing.FLIGHT : timing.GONE;
    const launch = timing.T_LAUNCH[0];
    const impact = launch + timing.FLIGHT;
    const start = wrap ? launch - timing.CHARGE : impact;
    const intervals = Math.ceil(duration * 240);
    const keys = [];
    let value;
    shot.lights = (_dt, flying, ground) => { value = wrap ? flying : ground; };
    for (let i = 0; i <= intervals; i++) {
      const age = duration * i / intervals;
      const t = wrap ? Math.min(start + age, impact - 1e-9) : start + age;
      value = null;
      SoloShot.prototype.tick.call(shot, t, duration / intervals, 1);
      if (!value) throw Error('Aucun échantillon de lumière à ' + t);
      if (wrap) shot._path(0, Math.max(t, launch), anchor);
      else anchor.copy(shot.impacts[0].imp.group.position);
      const {x,y,z,intensity,distance,color} = value;
      const row = [i, intensity, distance, color, x-anchor.x, y-anchor.y, z-anchor.z];
      if (!row.filter((_, n) => n !== 3).every(Number.isFinite) || typeof color !== 'string')
        throw Error('Lumière non convertible à ' + t);
      // Collapse only runs of exactly equal values, retaining both boundaries.
      const same = other => other && row.slice(1).every((v,k) => v === other[k+1]);
      if (same(keys.at(-1)) && same(keys.at(-2))) keys[keys.length-1] = row;
      else keys.push(row);
    }
    tracks[phase] = {duration, intervals, keys};
  }
  return tracks;
}
