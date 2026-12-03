// Screenshot the armed aim circle + floor reflection in caster mode (needs vite on --url).
import puppeteer from 'puppeteer';
const url = process.argv[2] ?? 'http://localhost:5670/';
const out = process.argv[3] ?? 'shots/glow';
import fs from 'node:fs'; fs.mkdirSync(out, { recursive: true });
const b = await puppeteer.launch({ headless: 'new', args: ['--enable-gpu', '--enable-unsafe-webgpu', '--use-angle=d3d11', '--ignore-gpu-blocklist'] });
const p = await b.newPage(); await p.setViewport({ width: 1280, height: 720 });
await p.goto(url); await p.waitForFunction(() => window.__ready && window.__app, { timeout: 180000 });
await new Promise((r) => setTimeout(r, 1500));
await p.screenshot({ path: `${out}/idle.png` });
await p.keyboard.press('h'); await p.keyboard.press('1'); await p.mouse.move(640, 300); await new Promise((r) => setTimeout(r, 600));
await p.screenshot({ path: `${out}/armed.png` });
await b.close();
