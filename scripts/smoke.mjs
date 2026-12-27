// End-to-end smoke test. Serves the production build, boots the game in
// headless Chromium at an iPhone-landscape viewport and plays through the core
// loop: launch, steer, dock, station screens, map, cruise drive, pause, save,
// and finally an offline reload from the service worker cache.
//
//   npm run build && npm run test:e2e
//
// Screenshots land in shots/ (git-ignored). Exits non-zero on any failure.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = fileURLToPath(new URL('..', import.meta.url));
const shots = `${root}shots/`;
const port = Number(process.env.PORT ?? 4173);
const origin = `http://127.0.0.1:${port}`;
const url = `${origin}/?debug`;
const LOAD_TIMEOUT = 240_000; // software WebGL on CI runners is slow

if (!existsSync(`${root}dist/index.html`)) {
  console.error('No build found. Run `npm run build` first.');
  process.exit(1);
}
mkdirSync(shots, { recursive: true });

const server = spawn(process.execPath, [`${root}node_modules/vite/bin/vite.js`, 'preview', '--port', String(port), '--strictPort', '--host', '127.0.0.1'], {
  cwd: root,
  stdio: 'ignore',
});

async function waitForServer() {
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(origin)).ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error('Preview server did not start');
}

let browser;
let failed = false;
const errors = [];

try {
  await waitForServer();
  browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });
  page.on('pageerror', (error) => errors.push(`uncaught: ${error.message}`));

  const state = () => page.evaluate(() => window.vg18.debugState());
  const wait = (ms) => page.waitForTimeout(ms);
  const ready = () => page.waitForFunction(() => window.vg18Ready === true, null, { timeout: LOAD_TIMEOUT });
  const expect = (condition, message) => {
    if (!condition) throw new Error(message);
  };
  const until = async (predicate, message, timeout = 30_000) => {
    const start = Date.now();
    for (;;) {
      if (await predicate(await state())) return;
      if (Date.now() - start > timeout) throw new Error(message);
      await wait(250);
    }
  };

  const step = async (name, run) => {
    const start = Date.now();
    try {
      await run();
      console.log(`ok    ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
    } catch (error) {
      await page.screenshot({ path: `${shots}smoke-failure.png` }).catch(() => undefined);
      throw new Error(`${name}: ${error.message}`);
    }
  };

  await step('boots to the title screen', async () => {
    await page.goto(url);
    await ready();
    expect((await state()).mode === 'title', 'expected title mode');
    await page.screenshot({ path: `${shots}smoke-title.png` });
  });

  await step('launches into flight', async () => {
    await page.locator('.title .pill.primary').click();
    await until((s) => s.mode === 'flight' && s.speed > 50, 'ship never got under way');
    await page.screenshot({ path: `${shots}smoke-flight.png` });
  });

  await step('steers with the touch stick', async () => {
    const before = (await state()).forward;
    await page.mouse.move(130, 250);
    await page.mouse.down();
    await page.mouse.move(190, 250, { steps: 4 });
    await wait(1000);
    await page.mouse.up();
    const after = (await state()).forward;
    const dot = before[0] * after[0] + before[1] * after[1] + before[2] * after[2];
    expect(dot < 0.98, `heading did not change (dot ${dot.toFixed(3)})`);
  });

  await step('docks and browses the station', async () => {
    await page.evaluate(() => window.vg18.debugTeleport('meridia-orbital', -200));
    await until((s) => s.dockable === 'meridia-orbital', 'docking was never offered');
    await page.keyboard.press('KeyG');
    await until((s) => s.mode === 'docked', 'did not dock');
    for (const tab of ['market', 'shipyard', 'upgrades', 'contracts']) {
      await page.locator(`.tab[data-tab="${tab}"]`).click();
      await wait(150);
    }
    await page.locator('.panel-body .pill', { hasText: 'Accept' }).first().click();
    await page.screenshot({ path: `${shots}smoke-station.png` });
    await page.locator('.panel-head .pill', { hasText: 'Launch' }).click();
    await until((s) => s.mode === 'flight', 'did not launch from the station');
  });

  await step('opens the map and sets a course', async () => {
    await page.keyboard.press('KeyM');
    await page.locator('.map-item').first().waitFor();
    await page.screenshot({ path: `${shots}smoke-map.png` });
    await page.locator('.map-item', { hasText: 'Tempest' }).first().click();
    await page.locator('.map-info .pill', { hasText: 'Set course' }).click();
    await until((s) => s.nav !== null, 'course was not set');
  });

  await step('crosses space on the cruise drive', async () => {
    await page.keyboard.press('KeyJ');
    await until((s) => s.cruising && s.speed > 5000, 'cruise drive never engaged', 45_000);
    await page.screenshot({ path: `${shots}smoke-cruise.png` });
    await page.keyboard.press('KeyJ');
    await until((s) => !s.cruising, 'cruise drive never disengaged');
  });

  await step('cycles cameras, pauses and resumes', async () => {
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('KeyC');
      await wait(200);
    }
    await page.keyboard.press('Escape');
    await until((s) => s.paused, 'did not pause');
    await page.locator('.overlay .pill', { hasText: 'Resume' }).click();
    await until((s) => !s.paused, 'did not resume');
  });

  await step('saves progress', async () => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const save = await page.evaluate(() => JSON.parse(localStorage.getItem('vg18.save') ?? 'null'));
    expect(save && typeof save.credits === 'number' && Array.isArray(save.missions), 'no valid save in localStorage');
    expect(save.missions.length === 1, `expected 1 active contract, found ${save.missions.length}`);
  });

  const onlineErrors = errors.length;

  await step('reloads offline from the service worker cache', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.waitForFunction(() => caches.match('./index.html').then((hit) => !!hit), null, { timeout: 30_000 });
    server.kill();
    await wait(500);
    await page.reload();
    await ready();
    expect((await state()).mode === 'title', 'expected title mode after offline reload');
    expect((await page.locator('.title .pill.primary').textContent()) === 'Continue', 'save was not offered after reload');
  });

  const fatal = errors.filter((text, index) => index < onlineErrors || text.startsWith('uncaught'));
  if (fatal.length) throw new Error(`browser reported errors:\n  ${fatal.join('\n  ')}`);
  console.log('\nSmoke test passed.');
} catch (error) {
  failed = true;
  console.error(`\nFAILED  ${error.message}`);
} finally {
  await browser?.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
