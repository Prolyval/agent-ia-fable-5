import { Vector2 } from 'three';
import { EventEmitter } from '../utils/EventEmitter.js';

/**
 * Normalises pointer + keyboard input into a small event vocabulary.
 *
 * Events:
 *   `pointer:move` (ndc)          — every move, armed or not
 *   `pointer:confirm` (ndc)       — left click on the viewport
 *   `action` (name, slot)         — everything else, already named by intent.
 *                                   `ability` carries the 0-based slot index
 *                                   (Digit1..Digit9 → 0..8, Digit0 → 9), which
 *                                   App maps through `ELEMENTS`.
 *
 * Pointer events that begin on top of DOM UI (the editor, the HUD) are ignored
 * so dragging a slider never fires an ability.
 */
export class InputManager extends EventEmitter {
  constructor(domElement) {
    super();
    this.dom = domElement;
    this.pointer = new Vector2(); // NDC
    this.keys = new Set();
    this.enabled = true;

    this._bind();
  }

  _bind() {
    this.dom.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    this.dom.addEventListener('contextmenu', this._onContextMenu);
  }

  _onContextMenu = (event) => event.preventDefault();

  _updatePointer(event) {
    this.pointer.set(
      (event.clientX / window.innerWidth) * 2 - 1,
      -(event.clientY / window.innerHeight) * 2 + 1
    );
  }

  _onPointerDown = (event) => {
    if (!this.enabled) return;
    if (event.target !== this.dom) return; // started on UI

    this._updatePointer(event);

    if (event.button === 0) {
      this.emit('pointer:confirm', this.pointer);
    } else if (event.button === 2) {
      // Right button also orbits in MOBA mode; putting an armed cast away on
      // the same press is the convention players expect.
      this.emit('action', 'cancel');
    }
  };

  _onPointerMove = (event) => {
    this._updatePointer(event);
    this.emit('pointer:move', this.pointer);
  };

  _onKeyDown = (event) => {
    if (event.repeat) return;
    const target = event.target;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;

    this.keys.add(event.code);

    // Shift + an aura key: that aura's attack particles on a monster (test benches)
    if (event.shiftKey) {
      // Shift + the aura's letter (A S D F J), or Shift + its tier digit (1 … 9, 0 = T10)
      const strike = {
        KeyA: 28, KeyS: 29, KeyD: 30, KeyF: 31, KeyJ: 32,
        Digit1: 33, Digit2: 34, Digit3: 35, Digit4: 28, Digit5: 36,
        Digit6: 37, Digit7: 29, Digit8: 30, Digit9: 31, Digit0: 32
      }[event.code];
      if (strike !== undefined) {
        this.emit('action', 'ability', strike);
        return;
      }
    }

    switch (event.code) {
      // Shot slots 1..9, 0. Keep these in step with `ELEMENTS` / `ELEMENT_META`.
      case 'Digit1':
        this.emit('action', 'ability', 0);
        break;
      case 'Digit2':
        this.emit('action', 'ability', 1);
        break;
      case 'Digit3':
        this.emit('action', 'ability', 2);
        break;
      case 'Digit4':
        this.emit('action', 'ability', 3);
        break;
      case 'Digit5':
        this.emit('action', 'ability', 4);
        break;
      case 'Digit6':
        this.emit('action', 'ability', 5);
        break;
      case 'Digit7':
        this.emit('action', 'ability', 6);
        break;
      case 'Digit8':
        this.emit('action', 'ability', 7);
        break;
      case 'Digit9':
        this.emit('action', 'ability', 8);
        break;
      case 'Digit0':
        this.emit('action', 'ability', 9);
        break;
      case 'KeyQ':
        this.emit('action', 'ability', 10);
        break;
      case 'KeyW':
        this.emit('action', 'ability', 11);
        break;
      case 'KeyE':
        this.emit('action', 'ability', 12);
        break;
      case 'KeyT':
        this.emit('action', 'ability', 13);
        break;
      case 'KeyY':
        this.emit('action', 'ability', 14);
        break;
      case 'KeyU':
        this.emit('action', 'ability', 15);
        break;
      case 'KeyI':
        this.emit('action', 'ability', 16);
        break;
      case 'KeyO':
        this.emit('action', 'ability', 17);
        break;
      case 'KeyZ':
        this.emit('action', 'ability', 18);
        break;
      case 'KeyX':
        this.emit('action', 'ability', 19);
        break;
      case 'KeyV':
        this.emit('action', 'ability', 20);
        break;
      case 'KeyB':
        this.emit('action', 'ability', 21);
        break;
      case 'KeyN':
        this.emit('action', 'ability', 22);
        break;
      // Aura spells
      case 'KeyA':
        this.emit('action', 'ability', 23);
        break;
      case 'KeyS':
        this.emit('action', 'ability', 24);
        break;
      case 'KeyD':
        this.emit('action', 'ability', 25);
        break;
      case 'KeyF':
        this.emit('action', 'ability', 26);
        break;
      case 'KeyJ':
        this.emit('action', 'ability', 27);
        break;
      // Aura attack particles (monster tests)
      case 'KeyK':
        this.emit('action', 'ability', 28);
        break;
      case 'KeyL':
        this.emit('action', 'ability', 38);
        break;
      case 'Semicolon': // the key right of L (M on AZERTY)
        this.emit('action', 'ability', 39);
        break;
      case 'Quote': // two keys right of L (ù on AZERTY)
        this.emit('action', 'ability', 40);
        break;
      case 'KeyM':
        this.emit('action', 'toggleShowcase');
        break;
      case 'Escape':
        this.emit('action', 'cancel');
        break;
      case 'KeyH':
        this.emit('action', 'toggleHelp');
        break;
      case 'KeyG':
        this.emit('action', 'toggleEditor');
        break;
      case 'KeyC':
        this.emit('action', 'clear');
        break;
      case 'KeyP':
        this.emit('action', 'togglePause');
        break;
      case 'KeyR':
        this.emit('action', 'resetCamera');
        break;
      default:
        break;
    }
  };

  _onKeyUp = (event) => {
    this.keys.delete(event.code);
  };

  dispose() {
    this.dom.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    this.dom.removeEventListener('contextmenu', this._onContextMenu);
    this.clear();
  }
}
