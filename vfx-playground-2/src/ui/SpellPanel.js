import { settings, DEFAULT_SETTINGS, ELEMENT_META } from '../config/settings.js';

/**
 * The two folders at the top of the editor that are about the spell on stage.
 *
 *  ▶ Playback — play / pause, a scrubbable timeline, frame steps, speed, loop
 *               and replay. Scrubbing is the same deterministic seek the capture
 *               harness uses (`App#seekTo`), so any instant of a cast can be
 *               frozen, inspected from any angle and tuned.
 *  ✦ <Spell>  — every tunable of the selected spell, built from
 *               `settings.<id>` and grouped into shape, glow and colour.
 *
 * Every control binds straight to `settings.<id>`, which the spells read each
 * frame, so a change shows on the next frame while the cast is running. While
 * paused the panel also re-simulates the cast up to the frozen instant, so
 * values that act over time (a speed, a spawn height) land where they would
 * have, not just where they are.
 */

/** Keys that are about aiming and cooldown, not the look — the editor leaves them out. */
const SKIP = new Set(['cooldown', 'castAnim', 'zoneRadius', 'range', 'minRange']);

/** Words that mark a key as a brightness/strength control. */
const GLOW_WORDS =
  /(Intensity|Glow|Opacity|Brightness|Heat|Reflection|Strength|Amount|Magenta|Edge|Saturation|Exposure|Contrast|Bloom)$/;

const FRAME = 1 / 60;

/** 'colorFireCore' → 'Fire core', 'domeRadius' → 'Dome radius'. */
function humanize(key) {
  const words = key
    .replace(/^color/, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z])([A-Z][a-z])/g, '$1 $2')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function isColour(value) {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

function groupOf(key, value) {
  if (isColour(value)) return 'colour';
  if (typeof value === 'boolean') return 'shape';
  return GLOW_WORDS.test(key) ? 'glow' : 'shape';
}

/**
 * A slider range around the shipped value. Brightness goes to 0 (off) and well
 * past the default; sizes and speeds never reach 0, so no spell has to divide
 * by a zero radius or normalise a zero vector.
 */
function rangeOf(key, value) {
  if (Number.isInteger(value) && /(Count|Segments|Rings|Arms|Petals|Blades|Layers)$/.test(key)) {
    return [1, Math.max(value * 2, value + 4), 1];
  }
  if (/ResScale$/.test(key)) return [0.25, 1, 0.05];
  if (groupOf(key, value) === 'glow') {
    const max = Math.max(2.5, value * 2.5);
    return [0, max, max > 5 ? 0.05 : 0.01];
  }
  const base = Math.abs(value) || 1;
  const max = base * 2.5;
  const step = max > 20 ? 0.1 : max > 4 ? 0.01 : 0.005;
  return [Number((base * 0.15).toFixed(4)), Number(max.toFixed(3)), step];
}

export class SpellPanel {
  /**
   * @param {import('lil-gui').GUI} gui the editor's root
   * @param {object} app the running `App` (timeline + pause API)
   */
  constructor(gui, app) {
    this.app = app;
    this.element = null;
    this._pendingSeek = null;
    this._reseek = false;

    /* ---- playback ---- */
    const playback = gui.addFolder('▶  Playback');
    this.playbackFolder = playback;
    const state = {
      toggle: () => this._togglePlay(),
      back: () => this._step(-1),
      forward: () => this._step(1),
      replay: () => app.replay(this.element),
      loop: false
    };
    this.state = state;
    const panel = this;
    this.clock = {
      get time() {
        return panel._displayTime();
      },
      set time(t) {
        panel._requestSeek(t);
      }
    };

    this.playButton = playback.add(state, 'toggle').name('⏸  Pause');
    this.timeSlider = playback.add(this.clock, 'time', 0, 6, 0.01).name('Timeline (s)').listen();
    playback.add(state, 'back').name('◀  Back one frame');
    playback.add(state, 'forward').name('Forward one frame  ▶');
    playback.add(settings.global, 'timeScale', 0, 2, 0.01).name('Speed').listen();
    playback.add(state, 'loop').name('Loop the cast');
    playback.add(state, 'replay').name('↺  Replay from the start');

    /* ---- the selected spell ---- */
    this.spellFolder = gui.addFolder('✦  Spell');

    this._tick = this._tick.bind(this);
    this._raf = requestAnimationFrame(this._tick);
  }

  /* ------------------------------------------------------------------ */

  /** Rebuild the spell folder for `element`. */
  setSpell(element) {
    if (element === this.element || !settings[element]) return;
    this.element = element;
    const folder = this.spellFolder;
    for (const child of [...folder.children]) child.destroy();

    const meta = ELEMENT_META[element];
    folder.title(`✦  ${meta?.label ?? element}`);
    folder.domElement.style.setProperty('--spell-accent', meta?.accent ?? '#ffffff');
    folder.domElement.classList.add('spell-folder');

    const cfg = settings[element];
    const groups = {
      shape: folder.addFolder('Shape, size & motion'),
      glow: folder.addFolder('Glow & intensity'),
      colour: folder.addFolder('Colours')
    };

    for (const key of Object.keys(cfg)) {
      if (SKIP.has(key)) continue;
      const value = cfg[key];
      const kind = groupOf(key, value);
      let controller;
      if (kind === 'colour') {
        controller = groups.colour.addColor(cfg, key);
      } else if (typeof value === 'boolean') {
        controller = groups.shape.add(cfg, key);
      } else if (typeof value === 'number') {
        const [min, max, step] = rangeOf(key, value);
        controller = groups[kind].add(cfg, key, min, max, step);
      } else {
        continue;
      }
      controller.name(humanize(key)).onChange(() => this._onSpellChange());
    }

    for (const group of Object.values(groups)) {
      if (!group.children.length) group.destroy();
    }

    folder.add({ reset: () => this.resetSpell() }, 'reset').name('↺  Reset this spell');
    folder.open();
    this.timeSlider.max(this._duration() ?? 6);
  }

  /** Put the selected spell's values back to the shipped ones. */
  resetSpell() {
    const id = this.element;
    if (!id) return;
    const defaults = structuredClone(DEFAULT_SETTINGS[id]);
    for (const key of Object.keys(defaults)) settings[id][key] = defaults[key];
    this.spellFolder.controllersRecursive().forEach((c) => c.updateDisplay());
    this._onSpellChange();
  }

  /* ------------------------------------------------------------------ */

  _duration() {
    return this.app.shotDuration?.(this.element) ?? null;
  }

  /** Where the playhead is, or the last spot it was left at. */
  _displayTime() {
    if (this._pendingSeek !== null) return Math.round(this._pendingSeek * 100) / 100;
    const head = this.app.playhead;
    if (head && head.element === this.element) {
      this._lastTime = Math.min(head.t, head.duration);
    }
    return Math.round((this._lastTime ?? 0) * 100) / 100;
  }

  _requestSeek(t) {
    const d = this._duration() ?? 6;
    this._pendingSeek = Math.min(Math.max(0, t), d);
  }

  _step(frames) {
    if (!this.app.paused) this.app.setPaused(true, { silent: true });
    this._displayTime(); // refresh _lastTime from the playhead
    this._requestSeek((this._lastTime ?? 0) + frames * FRAME);
  }

  _togglePlay() {
    const app = this.app;
    if (app.paused) {
      // Nothing on stage (or the cast has run out): play it from the top.
      const head = app.playhead;
      if (!head || head.element !== this.element || head.t >= head.duration) {
        app.replay(this.element);
        return;
      }
    }
    app.setPaused(!app.paused, { silent: true });
  }

  _onSpellChange() {
    // Live while playing; while paused, re-simulate to the frozen instant.
    if (this.app.paused && this.app.playhead) this._reseek = true;
  }

  _tick() {
    this._raf = requestAnimationFrame(this._tick);
    const app = this.app;
    if (app.element && app.element !== this.element) this.setSpell(app.element);

    if (this._pendingSeek !== null) {
      const t = this._pendingSeek;
      this._pendingSeek = null;
      this._reseek = false;
      app.seekTo(this.element, t);
      this._lastTime = t;
    } else if (this._reseek) {
      this._reseek = false;
      // Only re-simulate a frame that is still frozen; if play was pressed in
      // the meantime the live update already carries the change.
      if (app.paused) app.seekTo(this.element, this._lastTime ?? 0);
    }

    const d = this._duration();
    if (d && this.timeSlider._max !== d) this.timeSlider.max(d);

    const label = app.paused ? '▶  Play' : '⏸  Pause';
    if (this.playButton._name !== label) this.playButton.name(label);

    // Loop: once the cast has run out on its own, start it over.
    if (this.state.loop && !app.paused && !app.playhead && app._lastCast?.element === this.element) {
      app.replay(this.element);
    }
  }

  dispose() {
    cancelAnimationFrame(this._raf);
  }
}
