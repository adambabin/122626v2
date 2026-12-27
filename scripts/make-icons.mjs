// Renders the app icon (drawn as SVG below) to the PNG sizes iOS and the web
// manifest need. Run with `npm run icons`; the PNGs are committed, so this
// only needs re-running when the artwork changes.
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const out = fileURLToPath(new URL('../public/icons/', import.meta.url));
// The 1024px master is only needed for App Store Connect, so it stays out of the web build.
const store = fileURLToPath(new URL('../store-assets/', import.meta.url));

// Deterministic star field.
let seed = 18;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
let stars = '';
for (let i = 0; i < 90; i++) {
  const x = random() * 1024;
  const y = random() * 1024;
  const r = 0.8 + random() * random() * 3.2;
  stars += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(2)}" fill="#fff" opacity="${(0.25 + random() * 0.7).toFixed(2)}"/>`;
}

const svg = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
  <defs>
    <radialGradient id="bg" cx="72%" cy="18%" r="105%">
      <stop offset="0" stop-color="#1b2c52"/><stop offset="0.5" stop-color="#080d1c"/><stop offset="1" stop-color="#020308"/>
    </radialGradient>
    <radialGradient id="planet" cx="74%" cy="20%" r="70%">
      <stop offset="0" stop-color="#9fe0ff"/><stop offset="0.28" stop-color="#3a8fd6"/><stop offset="0.62" stop-color="#103a78"/><stop offset="1" stop-color="#020814"/>
    </radialGradient>
    <radialGradient id="halo" cx="50%" cy="50%" r="50%">
      <stop offset="0.8" stop-color="#6fd6ff" stop-opacity="0"/><stop offset="0.87" stop-color="#6fd6ff" stop-opacity="0.7"/><stop offset="1" stop-color="#6fd6ff" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="trail" x1="0" y1="1" x2="0" y2="0">
      <stop offset="0" stop-color="#58c8ff" stop-opacity="0"/><stop offset="1" stop-color="#d8f6ff" stop-opacity="0.95"/>
    </linearGradient>
    <linearGradient id="hull" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#8f99a8"/><stop offset="0.5" stop-color="#f4f7fa"/><stop offset="1" stop-color="#7c8696"/>
    </linearGradient>
    <radialGradient id="burn" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="#fff"/><stop offset="0.35" stop-color="#9fe6ff"/><stop offset="1" stop-color="#58c8ff" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="1024" height="1024" fill="url(#bg)"/>
  ${stars}
  <circle cx="250" cy="900" r="640" fill="url(#halo)"/>
  <circle cx="250" cy="900" r="540" fill="url(#planet)"/>
  <g transform="translate(668 356) rotate(45)">
    <polygon points="-30,96 30,96 0,640" fill="url(#trail)"/>
    <circle cx="0" cy="104" r="70" fill="url(#burn)"/>
    <polygon points="0,-190 34,-40 150,92 150,120 40,96 0,112 -40,96 -150,120 -150,92 -34,-40" fill="url(#hull)"/>
    <polygon points="150,92 150,120 96,108 96,44" fill="#c8452c"/>
    <polygon points="-150,92 -150,120 -96,108 -96,44" fill="#c8452c"/>
    <polygon points="0,-120 17,-52 0,-28 -17,-52" fill="#0d1a2c"/>
    <polygon points="-6,-20 6,-20 6,100 -6,100" fill="#aab3c0"/>
  </g>
</svg>`;

await mkdir(out, { recursive: true });
await mkdir(store, { recursive: true });
const browser = await chromium.launch();
for (const size of [180, 192, 512, 1024]) {
  const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
  await page.setContent(`<style>html,body{margin:0;background:#000}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: `${size === 1024 ? store : out}icon-${size}.png`, omitBackground: false });
  await page.close();
  console.log(`icon-${size}.png`);
}
await browser.close();
