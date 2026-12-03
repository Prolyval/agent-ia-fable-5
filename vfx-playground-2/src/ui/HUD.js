import { ELEMENTS, ELEMENT_META } from '../config/settings.js';
import { ELEMENT_SIGILS } from './glyphs.js';
import { CONTACT_MARKUP, ContactCard } from './contact.js';

/**
 * Heads-up display: the 10-shot ability bar, controls, live stats and toasts.
 *
 * Plain DOM — no framework. The bar is built from `ELEMENTS`, so each shot card
 * mirrors keys 1..9, 0 and invokes `onAbility`.
 */
export class HUD {
  constructor(root) {
    this.root = root;
    this.onAbility = null;
    this._toastTimer = 0;
    this._statsAccumulator = 0;
    this._frames = 0;
    this._fps = 0;
    /** Last sweep ratio pushed to the DOM, per element. */
    this._cooldownShown = new Map();
    this._armedShown = null;

    root.innerHTML = `
      <div class="hud__top-left">
        <div class="hud__panel hud__title">
          VFX Shots
          <span data-blurb>Caster mode — press 1–0, aim, click to cast (M for Showcase).</span>
        </div>
        <div class="hud__panel hud__kills" data-kills-panel>
          Kills <b data-stat="kills">0</b>
        </div>
      </div>

      <div class="hud__panel hud__stats">
        <div>FPS <b data-stat="fps">—</b></div>
        <div>Particles <b data-stat="particles">0</b></div>
        <div>Instances <b data-stat="spikes">0</b></div>
        <div>Draw calls <b data-stat="calls">0</b></div>
      </div>

      <div class="hud__panel hud__help">
        <div><strong>1–9, 0, Q W E T Y, U I O, Z X V B N</strong> — arm spell (or cast at origin in Showcase)</div>
        <div><strong>Move / Left click</strong> — aim &amp; cast at enemies</div>
        <div><strong>Esc / right click</strong> — cancel armed cast</div>
        <div><strong>Right drag / Scroll</strong> — orbit &amp; zoom (Caster mode)</div>
        <div><strong>M</strong> — toggle Caster / Showcase mode</div>
        <div><strong>R</strong> — reset camera view</div>
        <div style="margin-top:6px">
          <kbd>G</kbd> editor &nbsp; <kbd>P</kbd> pause &nbsp; <kbd>C</kbd> clear
        </div>
        <div><kbd>H</kbd> hide this</div>
        <div class="hud__help-note">Editor: scrub the timeline, then tune the spell's
          shape, glow and colours — live, or on the frozen frame.</div>
      </div>

      <div class="hud__abilities">
        ${ELEMENTS.map((element) => {
          const meta = ELEMENT_META[element];
          return `
            <div class="ability-card" data-element="${element}" style="--accent:${meta.accent}">
              <div class="ability-card__sweep" data-sweep></div>
              <div class="ability-card__key">${meta.key}</div>
              <div class="ability-card__glyph">${ELEMENT_SIGILS[element] ?? ''}</div>
              <div class="ability-card__label">${meta.label}</div>
            </div>`;
        }).join('')}
      </div>

      ${CONTACT_MARKUP}

      <div class="hud__toast" data-toast></div>
      <div class="hud__paused" data-paused>Paused</div>
    `;

    this.cards = new Map();
    for (const card of root.querySelectorAll('.ability-card')) {
      this.cards.set(card.dataset.element, card);
      card.addEventListener('pointerdown', (event) => {
        event.stopPropagation();
        this.onAbility?.(card.dataset.element);
      });
    }

    this.stats = {
      fps: root.querySelector('[data-stat="fps"]'),
      particles: root.querySelector('[data-stat="particles"]'),
      spikes: root.querySelector('[data-stat="spikes"]'),
      calls: root.querySelector('[data-stat="calls"]'),
      kills: root.querySelector('[data-stat="kills"]')
    };
    this.killsPanel = root.querySelector('[data-kills-panel]');
    this._killsShown = 0;
    this.blurb = root.querySelector('[data-blurb]');
    this.help = root.querySelector('.hud__help');
    this.toast = root.querySelector('[data-toast]');
    this.pausedBadge = root.querySelector('[data-paused]');
    this.abilityBar = root.querySelector('.hud__abilities');
    this.contact = new ContactCard(root);
  }

  /** Show or hide the entire HUD overlay (used by `?hud=0`). */
  setVisible(visible) {
    this.root.classList.toggle('is-hidden', !visible);
  }

  /** Update the subtitle hint & kill counter visibility for Showcase vs Caster mode. */
  setShowcase(on) {
    if (this.blurb) {
      this.blurb.textContent = on
        ? 'Showcase mode — press 1–0 to cast at origin (M for Caster mode).'
        : 'Caster mode — press 1–0, aim, click to cast (M for Showcase).';
    }
    this.killsPanel?.classList.toggle('is-hidden', Boolean(on));
  }

  /** Update the top-left kill counter. */
  setKills(count) {
    const n = Math.max(0, Math.floor(count || 0));
    if (n === this._killsShown) return;
    this._killsShown = n;
    if (this.stats.kills) this.stats.kills.textContent = String(n);
    if (this.killsPanel && n > 0) {
      this.killsPanel.classList.remove('is-bump');
      // Force reflow so rapid consecutive kills re-trigger the pulse cleanly.
      void this.killsPanel.offsetWidth;
      this.killsPanel.classList.add('is-bump');
    }
  }

  /** @param {{silent?: boolean}} [options] */
  setElement(element, options = {}) {
    for (const [key, card] of this.cards) {
      card.classList.toggle('is-active', key === element);
    }
    const meta = ELEMENT_META[element];
    this.contact.setAccent(meta?.accent);
    if (meta && !options.silent) this.showToast(`${meta.hint} selected`);
  }

  /** Play the contact card's entrance once the loading veil is clearing. */
  reveal() {
    this.contact.reveal();
  }

  /** Highlight the slot while a cast is armed. */
  setArmed(armed) {
    if (armed === this._armedShown) return;
    this._armedShown = armed;
    this.abilityBar.classList.toggle('is-armed', armed);
  }

  /**
   * Drive one slot's cooldown sweep.
   *
   * @param {string} element
   * @param {number} remaining seconds left
   * @param {number} total     the full cooldown, for the sweep angle
   */
  setCooldown(element, remaining, total) {
    const card = this.cards.get(element);
    if (!card) return;

    const ratio = Math.max(0, Math.min(1, remaining / Math.max(total, 0.001)));
    if (Math.abs(ratio - (this._cooldownShown.get(element) ?? -1)) < 0.01) return;
    this._cooldownShown.set(element, ratio);
    card.style.setProperty('--cooldown', ratio);
    card.classList.toggle('is-cooling', ratio > 0.001);
  }

  setPaused(paused) {
    this.pausedBadge.classList.toggle('is-visible', paused);
  }

  toggleHelp() {
    this.help.classList.toggle('is-hidden');
  }

  /**
   * Composite the blurred toast and ability-card states once, behind the loading veil.
   *
   * The first composite of these blurred/filtered HUD states costs ~200 ms on
   * an integrated GPU, and without this it lands on the user's first cast. This
   * halves it; the rest is the active glyph's drop-shadow filter compiling on
   * its first visible draw (the veil hides it here).
   */
  async warmUp() {
    const toast = this.toast;
    toast.style.transition = 'none';
    toast.style.opacity = '0.01';
    toast.textContent = ' ';
    toast.classList.add('is-visible');
    // The ability cards' active glow and cooldown sweep composite the same
    // blurred bar, and each card rasterises on its own: drive all of them
    // through both states with a visible sweep.
    const saved = [...this.cards.values()].map((card) => ({
      card,
      active: card.classList.contains('is-active'),
      cooling: card.classList.contains('is-cooling'),
      cooldown: card.style.getPropertyValue('--cooldown')
    }));
    for (const { card } of saved) {
      card.classList.add('is-active', 'is-cooling');
      card.style.setProperty('--cooldown', '0.5');
    }
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    for (const { card, active, cooling, cooldown } of saved) {
      card.classList.toggle('is-active', active);
      card.classList.toggle('is-cooling', cooling);
      if (cooldown) card.style.setProperty('--cooldown', cooldown);
      else card.style.removeProperty('--cooldown');
    }
    toast.classList.remove('is-visible');
    toast.style.opacity = '';
    await new Promise((r) => requestAnimationFrame(r));
    toast.style.transition = '';
  }

  showToast(message, duration = 1600) {
    this.toast.textContent = message;
    this.toast.classList.add('is-visible');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => this.toast.classList.remove('is-visible'), duration);
  }

  /**
   * @param {number} dt
   * @param {() => {particles:number, spikes:number, calls:number}} collect
   */
  update(dt, collect) {
    this._frames++;
    this._statsAccumulator += dt;
    if (this._statsAccumulator < 0.4) return;

    this._fps = Math.round(this._frames / this._statsAccumulator);
    this._frames = 0;
    this._statsAccumulator = 0;

    const info = collect();
    this.stats.fps.textContent = this._fps;
    this.stats.particles.textContent = info.particles;
    this.stats.spikes.textContent = info.spikes;
    this.stats.calls.textContent = info.calls;
  }
}

/** Boot screen helper. */
export class LoadingScreen {
  constructor() {
    this.element = document.getElementById('loader');
    this.fill = document.getElementById('loader-fill');
    this.status = document.getElementById('loader-status');
  }

  setProgress(ratio, message) {
    this.fill.style.width = `${Math.round(Math.min(1, Math.max(0, ratio)) * 100)}%`;
    if (message) this.status.textContent = message;
  }

  hide() {
    this.setProgress(1);
    setTimeout(() => this.element.classList.add('is-hidden'), 220);
  }

  /** Hide immediately with no fade transition (used by `?hud=0`). */
  hideImmediate() {
    this.element.classList.add('is-none');
  }

  fail(message) {
    this.status.textContent = message;
    this.status.style.color = '#ff7a6a';
  }
}
