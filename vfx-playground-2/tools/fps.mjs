/**
 * Live frame-rate test on the real GPU (ANGLE D3D11), production build.
 *
 *   npm run build && node tools/fps.mjs [--size 1920x1080] [--port 5601] [--headful] [--backend webgl] [--query msaa=0]
 *
 * Serves dist/ with `vite preview`, opens the app in showcase mode, casts each of
 * the 10 shots with its number key and records every requestAnimationFrame delta
 * over the shot's length. Prints average fps, the 1%-low fps and the worst frame.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, def) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : def;
};
const [W, H] = opt('size', '1920x1080').split('x').map(Number);
const PORT = Number(opt('port', '5601'));
const HEADFUL = args.includes('--headful');
const BACKEND = opt('backend', '');
const QUERY = [BACKEND && `backend=${BACKEND}`, opt('query', '')].filter(Boolean).join('&');
const SHOT_SECONDS = 6.5;
const SHOTS = [
  ['ink', 'Digit1'],
  ['horizon', 'Digit2'],
  ['tempest', 'Digit3'],
  ['paper', 'Digit4'],
  ['blades', 'Digit5'],
  ['eclipse', 'Digit6'],
  ['glitch', 'Digit7'],
  ['sakura', 'Digit8'],
  ['starfall', 'Digit9'],
  ['maelstrom', 'Digit0']
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const server = spawn(process.execPath, [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
    cwd: ROOT, stdio: 'ignore'
  });
  const base = `http://127.0.0.1:${PORT}/`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base)).ok) break; } catch { /* not up yet */ }
    await sleep(200);
  }

  const browser = await puppeteer.launch({
    headless: HEADFUL ? false : 'new',
    args: ['--enable-gpu', '--enable-unsafe-webgpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', `--window-size=${W},${H}`,
      '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--mute-audio'],
    defaultViewport: { width: W, height: H, deviceScaleFactor: 1 }
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(QUERY ? `${base}?${QUERY}` : base, { waitUntil: 'load' });
    await page.waitForFunction(() => window.__ready && window.app && window.app._raf, { timeout: 180000 });
    const gpu = await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : 'unknown';
    });
    console.log(`GPU: ${gpu}\nViewport ${W}x${H}, production build\n`);
    await sleep(1500);

    const rows = [];
    for (const [id, key] of [['(empty arena)', null], ...SHOTS]) {
      if (key) await page.keyboard.press(key);
      const deltas = await page.evaluate((seconds) => new Promise((resolve) => {
        const out = [];
        let last = performance.now();
        const end = last + seconds * 1000;
        const tick = (now) => {
          out.push(now - last);
          last = now;
          if (now < end) requestAnimationFrame(tick); else resolve(out);
        };
        requestAnimationFrame(tick);
      }), SHOT_SECONDS);
      const sorted = [...deltas].sort((a, b) => b - a);
      const avg = deltas.reduce((a, b) => a + b, 0) / deltas.length;
      const p99 = sorted[Math.max(0, Math.floor(sorted.length * 0.01))];
      rows.push({ id, avgFps: (1000 / avg).toFixed(1), low1Fps: (1000 / p99).toFixed(1), worstMs: sorted[0].toFixed(1) });
      await page.keyboard.press('KeyC');
      await sleep(600);
    }
    console.table(rows);
    if (errors.length) console.log('page errors:', errors);
  } finally {
    await browser.close();
    server.kill();
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
