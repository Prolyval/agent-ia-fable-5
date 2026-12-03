import { App } from './core/App.js';
import { LoadingScreen } from './ui/HUD.js';

/**
 * Entry point.
 *
 * Everything interesting lives in `core/App.js`; this file wires the app to
 * the page, hides UI immediately when `?hud=0` is set, and reports fatal boot
 * errors.
 */
const canvas = document.getElementById('viewport');

if (new URLSearchParams(window.location.search).get('hud') === '0') {
  document.getElementById('loader')?.classList.add('is-none');
  document.getElementById('hud')?.classList.add('is-hidden');
}

async function boot() {
  try {
    const app = new App(canvas);
    await app.load();

    // Handy for poking at the scene from the console and verification tools.
    window.app = app;
    window.__app = app;
  } catch (error) {
    console.error('[boot] failed to start', error);
    new LoadingScreen().fail(
      error?.message ? `Failed to start: ${error.message}` : 'Failed to start — see the console.'
    );
  }
}

boot();
