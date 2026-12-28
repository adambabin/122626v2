// End-to-end smoke test. Serves the production build, boots the game in
// headless Chromium at an iPhone-landscape viewport and plays through the core
// loop: launch, steer, sound, dock, station screens, map, cruise drive, the
// in-flight ship screen, cockpit view, pause, save, and finally an offline
// reload from the service worker cache.
//
// Screens are opened and closed by touch, every way the game offers, because
// "I could not get out of that screen" is the bug this most needs to catch.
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
// A hosted build machine draws the game several times slower than a desk does. Waits are stretched
// there, never shortened: a step still passes the moment the game gets to where it should be.
const PATIENCE = Number(process.env.SMOKE_PATIENCE ?? (process.env.CI ? 4 : 1));
const KEEP_GOING = (process.env.SMOKE_KEEP_GOING ?? (process.env.CI ? '1' : '0')) === '1';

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
  // SMOKE_SLOW=3 makes this machine about as slow as a hosted one, to find a wait that is too short before a hosted run does.
  const slow = Number(process.env.SMOKE_SLOW ?? 1);
  if (slow > 1) await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: slow });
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
      if (Date.now() - start > timeout * PATIENCE) throw new Error(message);
      await wait(250);
    }
  };

  /**
   * For what the screen shows. The screen follows the game's state a frame or several behind, and on a
   * slow machine that is long enough to read the old text: so it is waited for, never read on the instant.
   */
  const eventually = async (check, message, timeout = 5_000) => {
    const start = Date.now();
    for (;;) {
      if (await check()) return;
      if (Date.now() - start > timeout * PATIENCE) throw new Error(message);
      await wait(100);
    }
  };

  /** A finger tap, which is how the game is played. Fails if the control is hidden or covered. */
  const tap = (selector) => page.locator(selector).first().tap({ timeout: 10_000 * PATIENCE });

  // On a hosted machine a run is slow to get, so one run reports every step that fails, not only the first.
  // A step that fails can leave the game somewhere the next does not expect: read the first failure first.
  const failures = [];
  const step = async (name, run) => {
    const start = Date.now();
    try {
      await run();
      console.log(`ok    ${name} (${((Date.now() - start) / 1000).toFixed(1)}s)`);
    } catch (error) {
      await page.screenshot({ path: `${shots}smoke-failure${failures.length ? `-${failures.length + 1}` : ''}.png` }).catch(() => undefined);
      if (!KEEP_GOING || failures.length >= 4) throw new Error([...failures, `${name}: ${error.message}`].join('\n        '));
      failures.push(`${name}: ${error.message}`);
      console.log(`FAILED ${name}: ${error.message}`);
    }
  };

  await step('boots to the title screen', async () => {
    await page.goto(url);
    await ready();
    expect((await state()).mode === 'title', 'expected title mode');
    await page.screenshot({ path: `${shots}smoke-title.png` });
  });

  await step('launches into flight', async () => {
    await page.locator('.title .pill.primary').tap();
    // First the ship flies itself out of the bay, watched from outside, with the controls put away.
    await until((s) => s.mode === 'flight' && s.departing, 'the departure never began');
    const leaving = await page.evaluate(() => {
      const game = window.vg18;
      const station = game.stations.byId(game.save.station);
      return { from: game.player.state.position.distanceTo(station.position) - station.radius, eye: game.renderer.camera.position.distanceTo(game.player.state.position) };
    });
    expect(leaving.from < 420, `the ship should start at the port, not ${Math.round(leaving.from)} m off`);
    expect(leaving.eye > 25 && leaving.eye < 400, `the camera should be watching from beside the bay, not ${Math.round(leaving.eye)} m away`);
    await eventually(async () => await page.locator('.hud').isHidden(), 'the flight controls should be put away while the ship leaves');
    await page.screenshot({ path: `${shots}smoke-departure.png` });
    await until((s) => !s.departing, 'the departure never ended', 8_000);
    await eventually(async () => await page.locator('.hud').isVisible(), 'the flight controls should come up when the ship is clear');
  });

  await step('is shown round the controls before being asked to use them', async () => {
    const tour = async () => (await state()).tour;
    await until((s) => s.tour === '1 / 6' && s.paused, 'a new pilot should be shown the controls first');
    expect((await state()).pointing === '', 'the lessons\' arrow should wait until the tour is over');
    // Every stop lights up something that is really on the screen, and its card stays clear of it.
    const seen = [];
    for (let stop = 1; stop <= 6; stop++) {
      await until((s) => s.tour === `${stop} / 6`, `the tour should be at stop ${stop}`);
      const shown = await page.evaluate(() => {
        const box = (node) => {
          const r = node.getBoundingClientRect();
          return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        };
        const rings = [...document.querySelectorAll('.tour-ring')].map(box);
        const controls = [...document.querySelectorAll('.controls .btn, .controls .throttle, .controls .stick-base')].filter((n) => n.getClientRects().length > 0).map(box);
        return {
          title: document.querySelector('.tour-title').textContent,
          card: box(document.querySelector('.tour-card')),
          rings,
          arrows: document.querySelectorAll('.tour-marks .tour-arrow').length,
          labels: [...document.querySelectorAll('.tour-label')].map((n) => n.textContent),
          // Each ring is drawn round one control: same middle, a little bigger.
          onControls: rings.every((ring) => controls.some((c) => Math.abs((c.left + c.right) / 2 - (ring.left + ring.right) / 2) < 3 && Math.abs((c.top + c.bottom) / 2 - (ring.top + ring.bottom) / 2) < 3)),
          width: window.innerWidth,
          height: window.innerHeight,
        };
      });
      seen.push(shown.title);
      expect(shown.rings.length >= 1 && shown.arrows === shown.rings.length, `stop ${stop} (${shown.title}) should point at something with an arrow (${shown.rings.length} rings, ${shown.arrows} arrows)`);
      expect(shown.onControls, `stop ${stop} (${shown.title}) should ring real controls`);
      expect(shown.rings.length === 1 || shown.labels.length === shown.rings.length, `stop ${stop} points at several things and should name each (${shown.labels})`);
      const card = shown.card;
      expect(card.left >= 0 && card.top >= 0 && card.right <= shown.width && card.bottom <= shown.height, `the card for stop ${stop} should be on the screen (${JSON.stringify(card)})`);
      for (const ring of shown.rings) {
        const apart = card.left >= ring.right || ring.left >= card.right || card.top >= ring.bottom || ring.top >= card.bottom;
        expect(apart, `the card for stop ${stop} (${shown.title}) should not cover what it is about`);
      }
      if (stop === 2) {
        await page.screenshot({ path: `${shots}smoke-tour.png` });
        // Back works, and the first stop has nowhere to go back to.
        await tap('.tour-buttons .pill:has-text("Back")');
        await until((s) => s.tour === '1 / 6', 'Back should return to the first stop');
        await eventually(async () => await page.locator('.tour-buttons .pill:has-text("Back")').isDisabled(), 'there is nothing before the first stop');
        await tap('.tour-buttons .pill.primary');
        await until((s) => s.tour === '2 / 6', 'Next should come forward again');
      }
      if (stop === 3) {
        // The controls under the tour do nothing: a tap on the pause button just moves the tour on.
        await wait(500);
        const pause = await page.locator('.btn-pause').boundingBox();
        await page.touchscreen.tap(pause.x + pause.width / 2, pause.y + pause.height / 2);
        await until((s) => s.tour === '4 / 6', 'a tap off the card should move the tour on');
        expect(!(await state()).menu, 'the pause button should not work through the tour');
        continue;
      }
      if (stop === 6) expect(/start flying/i.test(await page.locator('.tour-buttons .pill.primary').innerText()), 'the last stop should hand over the ship');
      await tap('.tour-buttons .pill.primary');
    }
    expect(new Set(seen).size === 6, `each stop should be about something different (${seen.join(', ')})`);
    await until((s) => s.tour === '' && !s.paused, 'the tour should end and hand over the ship');
    expect(await page.evaluate(() => window.vg18.save.school.toured), 'the tour should be marked as seen');
    await eventually(async () => await page.locator('.btn-dock').isHidden(), 'the dock button was only on show for the tour');
    await until((s) => s.mode === 'flight' && s.speed > 50, 'ship never got under way');
    await page.screenshot({ path: `${shots}smoke-flight.png` });

    // It can be asked for again from the settings, and Escape or Skip ends it at once.
    await tap('.btn-pause');
    await tap('.tile:has-text("Settings")');
    await tap('.setting:has-text("Controls tour") .pill');
    await until((s) => s.tour === '1 / 6' && s.paused && !s.menu, 'the tour should open from the settings');
    await page.keyboard.press('Escape');
    await until((s) => s.tour === '' && !s.paused, 'Escape should end the tour');
    expect((await tour()) === '', 'the tour should be gone');
  });

  await step('plays sound from the first tap, and mutes', async () => {
    const audio = () => page.evaluate(() => window.vg18.debugAudio());
    const start = Date.now();
    while (!(await audio()).ready && Date.now() - start < 10_000) await wait(250);
    await wait(1500);
    let level = await audio();
    expect(level.ready && level.rms > 0.005, `no sound after the first tap (${JSON.stringify(level)})`);
    await tap('.btn-pause');
    await tap('.chip:has-text("Sound on")');
    await wait(700);
    level = await audio();
    expect(level.muted && level.rms < 0.002, `mute did not silence the game (${JSON.stringify(level)})`);
    await tap('.chip:has-text("Sound off")');
    await tap('.overlay .pill:has-text("Resume")');
    await until((s) => !s.paused, 'did not resume after the sound check');
    expect(!(await audio()).muted, 'sound stayed muted');
  });

  await step('steers with the touch stick', async () => {
    const before = (await state()).forward;
    await page.mouse.move(130, 250);
    await page.mouse.down();
    await page.mouse.move(190, 250, { steps: 4 });
    // However slowly the machine draws, the nose comes round while the stick is held over.
    const turn = (s) => before[0] * s.forward[0] + before[1] * s.forward[1] + before[2] * s.forward[2];
    await until((s) => turn(s) < 0.98, 'heading did not change with the stick held over', 15_000);
    await page.mouse.up();
  });

  await step('is taught to fly by doing it: the first lessons of flight school', async () => {
    const brief = async () => ((await page.locator('.hint').isVisible()) ? (await page.locator('.hint').innerText()).replace(/\s+/g, ' ') : '');
    const start = await state();
    expect(start.school === '0:steer', `a new pilot should start at the first lesson, not ${start.school}`);
    await eventually(async () => /Drag the left side of the screen to steer/.test(await brief()), 'the first lesson should be on screen');
    await until((s) => s.pointing === 'stick', 'the first lesson should keep an arrow on the stick');
    await eventually(async () => await page.locator('.hud .tour-pointer .tour-arrow').isVisible(), 'the arrow should be on screen');
    // Nothing is passed by waiting: only by doing.
    await page.mouse.move(130, 250);
    await page.mouse.down();
    await page.mouse.move(190, 250, { steps: 4 });
    await until((s) => s.school === '1:boost', 'swinging the nose round did not pass the steering lesson', 20_000);
    await page.mouse.up();
    const steered = await state();
    expect(steered.credits === start.credits + 50, 'the lesson should pay');
    await eventually(async () => /Slide the strip on the left edge/.test(await brief()), 'the next lesson should take its place');
    await eventually(async () => (await page.locator('.hint svg').count()) === 1, 'the lesson should draw the boost button, not name it');
    // The arrow goes where the lesson is: the speed strip until it is at full, then the boost button.
    await page.evaluate(() => window.vg18.input.setThrottle(0.5));
    await until((s) => s.pointing === 'throttle', 'the speed lesson should point at the strip first');
    const pointed = await page.evaluate(() => {
      const tip = document.querySelector('.hud .tour-pointer .tour-arrow').getBoundingClientRect();
      const strip = document.querySelector('.controls .throttle').getBoundingClientRect();
      return { gap: Math.min(Math.abs(tip.left - strip.right), Math.abs(tip.right - strip.left), Math.abs(tip.top - strip.bottom), Math.abs(tip.bottom - strip.top)) };
    });
    expect(pointed.gap < 40, `the arrow should sit beside the strip, not ${Math.round(pointed.gap)} px from it`);
    await page.keyboard.down('KeyR');
    await until((s) => s.pointing === 'boost' || s.school !== '1:boost', 'at full speed the arrow should move to the boost button');
    await page.keyboard.down('ShiftLeft');
    await until((s) => s.school === '2:dock', 'boosting did not pass the speed lesson', 20_000);
    await page.keyboard.up('ShiftLeft');
    await page.keyboard.up('KeyR');
    // No station is in reach yet, so there is no dock button to point at.
    await until((s) => s.pointing === (s.dockable ? 'dock' : ''), 'the docking lesson should point at the dock button only while there is one');
    await page.screenshot({ path: `${shots}smoke-school.png` });
    // The brief gets out of the way after a while. Pausing brings it back.
    await page.evaluate(() => (window.vg18.briefShown = 60));
    await wait(400);
    await eventually(async () => (await brief()) === '', 'the lesson should not sit on the screen for good');
  });

  await step('docks from a long way off on one tap, and can call it off', async () => {
    // Well outside the old docking distance, and moving: the offer is still there.
    await page.evaluate(() => window.vg18.debugTeleport('meridia-orbital', 2400));
    await until((s) => s.dockable === 'meridia-orbital', 'docking was never offered');
    // The control follows the offer within a moment; wait for it rather than race it.
    await page.locator('.btn-dock').waitFor({ state: 'visible', timeout: 5_000 }).catch(() => expect(false, 'the Dock control is not on screen'));
    await tap('.btn-dock');
    await until((s) => s.docking === 'meridia-orbital', 'the autopilot did not take the ship');
    // Brake hands the ship back.
    await page.keyboard.down('KeyX');
    await until((s) => s.docking === null, 'brake did not cancel docking');
    await page.keyboard.up('KeyX');
    expect((await state()).mode === 'flight', 'cancelling docking left flight');
    // Ask again and let it finish: the ship flies itself in.
    await tap('.btn-dock');
    await until((s) => s.docking === 'meridia-orbital', 'the autopilot did not take the ship the second time');
    await page.screenshot({ path: `${shots}smoke-autodock.png` });
    await until((s) => s.mode === 'docked', 'did not dock', 60_000);
    // Docking was the lesson in hand: the station says so, and what comes next.
    await until((s) => s.school === '3:buy', 'docking did not pass the docking lesson', 10_000);
    const card = (await page.locator('.overlay:not([hidden]) .school').innerText()).replace(/\s+/g, ' ');
    expect(/Lesson passed: Come alongside/i.test(card) && /Flight school 4\/11/i.test(card) && /On the Market tab/i.test(card), `the station should show the lesson, not "${card}"`);
  });

  await step('browses the station', async () => {
    for (const tab of ['market', 'shipyard', 'upgrades', 'contracts']) {
      await page.locator(`.tab[data-tab="${tab}"]`).click();
      await wait(150);
    }
    // Buy a hold-full of something: each lot costs more than the last, and the row says why.
    await page.locator('.tab[data-tab="market"]').click();
    const waterRow = page.locator('.panel-body .row', { hasText: 'Water' });
    const priceOf = async () => Number((await waterRow.locator('.desc').first().innerText()).match(/Buy (\d+)/)[1]);
    const firstPrice = await priceOf();
    await page.locator('.seg button', { hasText: '×5' }).click();
    await waterRow.locator('.pill', { hasText: 'Buy' }).click();
    const secondPrice = await priceOf();
    expect(secondPrice > firstPrice, `buying should push the price up (${firstPrice} -> ${secondPrice})`);
    expect(/Scarce \+\d+%/i.test(await waterRow.innerText()), 'the row should say the price has been moved');
    await waterRow.locator('.pill', { hasText: 'Sell' }).click();
    expect((await priceOf()) === firstPrice, 'selling it back should bring the price back');
    await page.locator('.seg button', { hasText: '×1' }).click();
    await page.locator('.tab[data-tab="contracts"]').click();
    const board = await page.locator('.panel-body').innerText();
    expect(/Standing here: Stranger/i.test(board), 'the station should say how it regards the pilot');
    await eventually(async () => (await page.locator('.panel-body .row.wanted').count()) === 3, 'the wanted board should post three pirates');
    await page.locator('.panel-body .pill', { hasText: 'Accept' }).first().click();
    // Buying water and taking a contract were the next two lessons.
    expect((await state()).school === '5:cruise', `buying and taking a contract should pass their lessons, not leave ${(await state()).school}`);
    await eventually(async () => /Launch, then open the map/i.test(await page.locator('.overlay:not([hidden]) .school').innerText()), 'a flight lesson read at a station should start with launching');
    await page.screenshot({ path: `${shots}smoke-station.png` });
    await page.locator('.panel-body .row.wanted').first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}smoke-wanted.png` });
    await tap('.float-action:has-text("Launch")');
    await until((s) => s.mode === 'flight' && s.departing, 'did not launch from the station');
    // A touch anywhere ends the shot and hands over the ship there and then.
    await wait(700);
    await page.touchscreen.tap(420, 200);
    await until((s) => !s.departing, 'a touch should end the departure', 1_500);
    expect((await state()).speed > 100, 'a ship handed over early should already be under way');
  });

  await step('opens the map and closes it four different ways', async () => {
    const openMap = async () => {
      await tap('.btn-small[aria-label="System map"]');
      await until((s) => s.map && s.paused, 'map did not open');
    };
    const closed = (how) => until((s) => !s.map && !s.paused && s.mode === 'flight', `map did not close with ${how}`, 5_000);
    await openMap();
    await page.screenshot({ path: `${shots}smoke-map.png` });
    await tap('.close[aria-label="Close map"]');
    await closed('the close button');
    await openMap();
    await tap('.map-foot .pill');
    await closed('"Back to flight"');
    await openMap();
    await page.keyboard.press('Escape');
    await closed('Escape');
    await page.keyboard.press('KeyM');
    await until((s) => s.map, 'map did not open with M');
    await page.keyboard.press('KeyM');
    await closed('M');
  });

  await step('finds its way round a crowded chart: knots open on a tap, and the chart turns, leans and comes back', async () => {
    const chart = () => page.evaluate(() => window.vg18.map.debugChart());
    const settled = async (message) => {
      const start = Date.now();
      for (;;) {
        const c = await chart();
        if (!c.flying) return c;
        if (Date.now() - start > 8000 * PATIENCE) throw new Error(message);
        await wait(150);
      }
    };
    await tap('.btn-small[aria-label="System map"]');
    await until((s) => s.map && s.paused, 'map did not open');
    await tap('.map-tools [aria-label="Whole system"]');
    const whole = await settled('the chart never settled on the whole system');
    const crowded = whole.knots.filter((k) => k.rest.length > 0);
    expect(whole.depth && whole.view.tilt > 0.5, 'the chart should open leaned back, so heights show');
    expect(crowded.length >= 4, `at this scale most places share a mark with others (${crowded.length} knots)`);
    const canvas = await page.locator('.map-canvas').boundingBox();
    // One tap on a knot flies in until its members stand apart, and picks its chief.
    const knot = whole.knots.find((k) => k.lead === 'meridia');
    expect(knot && knot.rest.length >= 2, `Meridia should be drawn with its moon and port (${JSON.stringify(knot)})`);
    await page.touchscreen.tap(canvas.x + knot.x, canvas.y + knot.y);
    const opened = await settled('the chart never settled after opening a knot');
    expect(opened.view.scale < whole.view.scale / 10, `opening a knot should fly well in (${whole.view.scale} -> ${opened.view.scale})`);
    expect(opened.selected === 'meridia', `the knot's chief should be picked, not ${opened.selected}`);
    expect(opened.knots.some((k) => k.lead === 'luneth' && k.rest.length === 0), 'the moon should now stand on its own');
    await eventually(async () => /MERIDIA/i.test(await page.locator('.map-info').innerText()), 'the panel should describe what was picked');
    await eventually(async () => (await page.locator('.map-near .near').count()) >= 2, 'what lies close by should be offered');
    await page.screenshot({ path: `${shots}smoke-map-knot.png` });
    // The port and the race course beside it are still one mark: a second tap parts them.
    const port = opened.knots.find((k) => k.lead === 'meridia-orbital');
    expect(port && port.rest.length >= 1, `the port and its race course should still share a mark (${JSON.stringify(port)})`);
    await page.touchscreen.tap(canvas.x + port.x, canvas.y + port.y);
    const parted = await settled('the chart never settled after the second tap');
    expect(parted.knots.some((k) => k.lead === 'meridia-orbital' && k.rest.length === 0) && parted.knots.some((k) => k.lead === 'meridia-circuit' && k.rest.length === 0), 'two taps should bring any place out on its own');
    // A place close by is one tap from the panel.
    await page.locator('.map-near .near', { hasText: 'Luneth' }).tap();
    expect((await settled('the chart never settled on the moon')).selected === 'luneth', 'a "close by" place should be picked when tapped');
    // The buttons on the chart: closer, further, flat and in depth, and back to everything.
    const before = (await settled('')).view.scale;
    await tap('.map-tools [aria-label="Zoom out"]');
    const out = (await settled('zooming out never settled')).view.scale;
    expect(out > before * 1.5, `zoom out should show more (${before} -> ${out})`);
    await tap('.map-tools [aria-label="Zoom in"]');
    expect(Math.abs((await settled('zooming in never settled')).view.scale - before) < before * 0.05, 'zoom in should undo zoom out');
    await tap('.map-tools [aria-label="Flat chart"]');
    const flat = await settled('the chart never lay flat');
    expect(!flat.depth && flat.view.tilt < 0.01, 'the chart should lie flat when asked');
    await tap('.map-tools [aria-label="Chart in depth"]');
    expect((await settled('the chart never leaned back')).view.tilt > 0.5, 'and lean back again');
    // Two fingers turn it; "Whole system" squares it up again.
    const cdp = await context.newCDPSession(page);
    const cx = canvas.x + canvas.width / 2;
    const cy = canvas.y + canvas.height / 2;
    const fingers = (angle, type) =>
      cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: [
          { x: cx + Math.cos(angle) * 70, y: cy + Math.sin(angle) * 70, id: 1 },
          { x: cx - Math.cos(angle) * 70, y: cy - Math.sin(angle) * 70, id: 2 },
        ],
      });
    await fingers(0, 'touchStart');
    for (let i = 1; i <= 8; i++) await fingers(i * 0.1, 'touchMove');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const turned = await settled('the chart never settled after turning');
    expect(Math.abs(turned.view.yaw) > 0.3, `two fingers should turn the chart (yaw ${turned.view.yaw})`);
    await tap('.map-tools [aria-label="Whole system"]');
    const again = await settled('the chart never came back to the whole system');
    expect(Math.abs(again.view.yaw) < 0.01 && Math.abs(again.view.scale - whole.view.scale) < whole.view.scale * 0.02, 'Whole system should put everything back');
    await tap('.close[aria-label="Close map"]');
    await until((s) => !s.map && !s.paused, 'map did not close after looking round');
  });

  await step('sets a course from the map', async () => {
    await tap('.btn-small[aria-label="System map"]');
    await page.locator('.map-item').first().waitFor();
    await page.locator('.map-item', { hasText: 'Tempest' }).first().tap();
    await tap('.map-info .pill:has-text("Set course")');
    await until((s) => s.nav !== null && !s.map && !s.paused, 'course was not set, or the map stayed open');
  });

  await step('races a course, then races its own ghost', async () => {
    const before = await state();
    // Hops the ship through the gates in order, a few frames apart: a race flown by the book.
    const fly = (frames, stopAt = 99) =>
      page.evaluate(
        async ({ frames, stopAt }) => {
          const game = window.vg18;
          const course = game.racing.courses.find((c) => c.def.id === 'meridia-circuit');
          const frame = () => new Promise((done) => requestAnimationFrame(done));
          const hop = async (to) => {
            game.player.state.position.copy(to);
            game.player.state.velocity.set(0, 0, 0);
            for (let i = 0; i < frames; i++) await frame();
          };
          let gates = 0;
          for (const gate of course.gates) {
            if (gates++ >= stopAt) break;
            await hop(gate.position.clone().addScaledVector(gate.normal, -30));
            await hop(gate.position.clone().addScaledVector(gate.normal, 30));
          }
        },
        { frames, stopAt },
      );
    await fly(3);
    await until((s) => s.raceBest['meridia-circuit'] > 0, 'the race never finished');
    const first = await state();
    expect(first.ghosts.includes('meridia-circuit'), 'the first finish should leave a ghost to race');
    expect(first.credits > before.credits, 'the race should pay');
    expect(!first.ghost && first.racing === null, 'no ghost should fly once the race is over');
    // Again, slower, and only part of the way round: the ghost is out on the course ahead.
    await fly(5, 5);
    const mid = await state();
    expect(mid.racing === 'meridia-circuit' && mid.ghost, 'the ghost should fly the second run');
    await eventually(async () => (await page.locator('.race').getAttribute('data-split')) === 'behind', 'a slower run should show as behind at the gate');
    await eventually(async () => /\+\d+\.\d\d/.test(await page.locator('.race').innerText()), 'the gap to the best run should be shown in seconds');
    // Finish it: slower than the best, so the record and its ghost stand.
    await fly(5);
    await until((s) => s.racing === null, 'the second run never finished');
    const second = await state();
    expect(second.raceBest['meridia-circuit'] === first.raceBest['meridia-circuit'], 'a slower run should not replace the best');
    expect(second.credits > first.credits && second.credits - first.credits < first.credits - before.credits, 'a repeat run should pay a small fee, not the purse again');
    expect(!second.ghost, 'the ghost should be gone after the finish');
  });

  await step('opens the ship screen in flight and changes the ship', async () => {
    await tap('.btn-small[aria-label="Ship and upgrades"]');
    await until((s) => s.shipView && s.paused, 'ship screen did not open');
    for (const tab of ['shipyard', 'upgrades', 'overview']) {
      await tap(`.tab[data-tab="${tab}"]`);
      await wait(150);
      // Every part and upgrade on offer says what it would change, before any money moves.
      if (tab !== 'overview') {
        const shown = await page.locator('.panel-body .delta').count();
        expect(shown >= 4, `the ${tab} tab should show what each choice changes (found ${shown})`);
      }
    }
    await tap('.tab[data-tab="log"]');
    await wait(150);
    const logText = await page.locator('.panel-body').innerText();
    expect(/Places found/i.test(logText) && /Who is out there/i.test(logText) && /Medals 3\/15/i.test(logText), 'the logbook should list places, factions and the medals won');
    await eventually(async () => (await page.locator('.medal-discs i').count()) === 15 && (await page.locator('.medal-discs i.won').count()) === 3, 'the medals wall should show three discs a course, with the gold run lighting all three of its own');
    await page.screenshot({ path: `${shots}smoke-log.png` });
    await tap('.tab[data-tab="overview"]');
    await eventually(async () => await page.locator('.tab[data-tab="market"]').isHidden(), 'the market should only be offered when docked');
    await page.screenshot({ path: `${shots}smoke-ship.png` });
    await tap('.float-action:has-text("Back to flight")');
    await until((s) => !s.shipView && !s.paused && s.mode === 'flight', 'ship screen did not close');
    await page.keyboard.press('KeyU');
    await until((s) => s.shipView, 'ship screen did not open with U');
    await page.keyboard.press('Escape');
    await until((s) => !s.shipView && !s.paused, 'ship screen did not close with Escape');
  });

  await step('crosses space on the cruise drive', async () => {
    await page.keyboard.press('KeyJ');
    await until((s) => s.cruising && s.speed > 5000, 'cruise drive never engaged', 45_000);
    await until((s) => s.music === 'cruise', 'the music did not pick up the cruise drive', 5_000);
    await page.screenshot({ path: `${shots}smoke-cruise.png` });
    await page.keyboard.press('KeyJ');
    await until((s) => !s.cruising, 'cruise drive never disengaged');
    await until((s) => s.music === 'calm', 'the music did not settle after the cruise', 5_000);
  });

  await step('flies from the cockpit', async () => {
    await until((s) => s.camera === 0, 'expected to start in the chase view', 2_000);
    await tap('.btn-small[aria-label="Change view"]');
    await tap('.btn-small[aria-label="Change view"]');
    await until((s) => s.camera === 2, 'cockpit view was not reached');
    await wait(600);
    await eventually(async () => await page.locator('.hud-speed').isHidden(), 'in the cockpit the speed belongs on the dashboard, not on screen');
    await page.screenshot({ path: `${shots}smoke-cockpit.png` });
    await tap('.btn-small[aria-label="Change view"]');
    await until((s) => s.camera === 0, 'did not return to the chase view');
  });

  await step('pauses and resumes every way on offer', async () => {
    const paused = () => until((s) => s.paused && s.menu, 'did not pause', 5_000);
    const resumed = (how) => until((s) => !s.paused && !s.menu, `did not resume with ${how}`, 5_000);
    await tap('.btn-pause');
    await paused();
    await page.screenshot({ path: `${shots}smoke-pause.png` });
    // The pause sheet says what the lesson in hand is, and lets a pilot who knows it all leave.
    const lesson = await state();
    expect(lesson.school !== 'done', 'the school should still be running');
    await eventually(async () => /Flight school \d+\/11/i.test(await page.locator('.overlay:not([hidden]) .school').innerText()), 'the pause sheet should show the lesson');
    await tap('.school.with-skip .pill');
    await until((s) => s.school === 'done', 'skipping did not end the school');
    await eventually(async () => (await page.locator('.overlay:not([hidden]) .school').count()) === 0, 'the lesson card should go once the school is skipped');
    expect((await state()).credits === lesson.credits, 'skipping should pay nothing');
    await tap('.overlay .pill:has-text("Resume")');
    await resumed('Resume');
    await tap('.btn-pause');
    await paused();
    await page.touchscreen.tap(30, 30); // anywhere outside the sheet
    await resumed('a tap outside the sheet');
    await tap('.btn-pause');
    await paused();
    await tap('.panel-head .close');
    await resumed('the close button');
    await page.keyboard.press('Escape');
    await paused();
    await page.keyboard.press('Escape');
    await resumed('Escape');
    // Settings and help are one step in: the arrow goes back a step, the cross straight to flight.
    await tap('.btn-pause');
    await tap('.tile:has-text("Settings")');
    await page.locator('.panel h2', { hasText: 'Settings' }).waitFor();
    // Left-handed moves the weapons under the left thumb and steering under the right, at once.
    // The controls are put away while a menu is up, so read which edge each one is pinned to.
    const side = (selector) => page.evaluate((selector) => (getComputedStyle(document.querySelector(selector)).left === 'auto' ? 'right' : 'left'), selector);
    expect((await side('.btn-fire')) === 'right' && (await side('.throttle')) === 'left', 'the default layout should be right-handed');
    await tap('.setting:has-text("Layout") button:has-text("Left-handed")');
    await until((s) => s.settings.leftHanded, 'the left-handed setting did not take');
    expect((await side('.btn-fire')) === 'left' && (await side('.throttle')) === 'right' && (await side('.stick-zone')) === 'right', 'left-handed should mirror the controls');
    await tap('.setting:has-text("Layout") button:has-text("Right-handed")');
    expect((await side('.btn-fire')) === 'right', 'right-handed should put the controls back');
    await tap('.setting:has-text("Aim help") button:has-text("Strong")');
    await tap('.setting:has-text("Frame rate") button:has-text("Battery saver")');
    await until((s) => s.settings.aimHelp === 'strong' && s.settings.frameRate === 'saver' && s.aimCone > 0.2 && s.frameGap > 25, 'aim help and battery saver did not take');
    await tap('.setting:has-text("Aim help") button:has-text("Normal")');
    await tap('.setting:has-text("Frame rate") button:has-text("Smooth")');
    await until((s) => s.settings.aimHelp === 'normal' && s.frameGap === 0, 'the settings did not go back');
    // Flight school can be started again from here, and picks up on the pause sheet.
    await tap('.setting:has-text("Flight school") button');
    await until((s) => s.school === '0:steer', 'flight school did not start again');
    await tap('.panel-head .tool[aria-label="Back"]');
    await page.locator('.overlay .pill', { hasText: 'Resume' }).waitFor();
    await eventually(async () => /Flight school 1\/11/i.test(await page.locator('.overlay:not([hidden]) .school').innerText()), 'the pause sheet should show the first lesson again');
    await tap('.school.with-skip .pill');
    await until((s) => s.school === 'done', 'skipping did not end the school the second time');
    await tap('.tile:has-text("Help")');
    await page.locator('.panel h2', { hasText: 'How to Fly' }).waitFor();
    await tap('.panel-head .close');
    await resumed('the close button in How to fly');
  });

  await step('moves and resizes the touch controls, and they stay where they were put', async () => {
    const box = (selector) => page.locator(selector).first().boundingBox();
    const layout = async () => (await state()).layout;
    const cdp = await page.context().newCDPSession(page);
    const finger = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 0 }] });
    const dragBy = async (selector, dx, dy) => {
      const from = await box(selector);
      const x = from.x + from.width / 2;
      const y = from.y + from.height / 2;
      await finger('touchStart', x, y);
      for (let i = 1; i <= 8; i++) {
        await finger('touchMove', x + (dx * i) / 8, y + (dy * i) / 8);
        await wait(20);
      }
      await finger('touchEnd', 0, 0);
      await wait(150);
      return from;
    };
    const view = page.viewportSize();
    expect(Object.keys(await layout()).length === 0, 'a new pilot should have the controls as designed');

    await tap('.btn-pause');
    await tap('.tile:has-text("Settings")');
    await tap('.setting:has-text("Touch controls") button');
    await until((s) => s.arranging, 'the arranging screen did not open');
    // Everything is on show, even what the game would have put away.
    for (const name of ['fire', 'boost', 'brake', 'missile', 'flare', 'target', 'cruise', 'dock']) expect(await page.locator(`.controls .btn-${name}`).isVisible(), `the ${name} control should be on show while arranging`);
    await eventually(async () => await page.locator('.controls .throttle').isVisible(), 'the speed strip should be on show while arranging');
    await page.screenshot({ path: `${shots}smoke-arrange.png` });

    // Drag the fire button up and toward the middle.
    const before = await dragBy('.controls .btn-fire', -96, -80);
    const moved = await box('.controls .btn-fire');
    expect(Math.abs(moved.x - before.x + 96) < 4 && Math.abs(moved.y - before.y + 80) < 4, `the fire button should follow the finger (${JSON.stringify(before)} -> ${JSON.stringify(moved)})`);
    let saved = await layout();
    expect(Math.abs(saved.fire.x + 96 / view.width) < 0.01 && Math.abs(saved.fire.y + 80 / view.height) < 0.01, `the move should be kept as a share of the screen: ${JSON.stringify(saved.fire)}`);
    // Nothing fires while a control is being moved about.
    expect(!(await page.evaluate(() => window.vg18.input.held.fire)), 'the fire button should do nothing while arranging');
    await eventually(async () => (await page.locator('.arrange-name').innerText()) === 'Fire', 'the bar should name the control picked');

    // Bigger, twice.
    await tap('.arrange-bar button[aria-label="Make it bigger"]');
    await tap('.arrange-bar button[aria-label="Make it bigger"]');
    const bigger = await box('.controls .btn-fire');
    expect(Math.abs(bigger.width / moved.width - 1.2) < 0.03, `two steps bigger should be 120%, not ${Math.round((bigger.width / moved.width) * 100)}%`);
    await eventually(async () => (await page.locator('.arrange-size').innerText()) === '120%', 'the bar should show the size');
    // Its middle stays where it was put.
    expect(Math.abs(bigger.x + bigger.width / 2 - (moved.x + moved.width / 2)) < 2, 'a control should grow about its own middle');

    // Put one on top of another and the screen says so.
    const fireNow = await box('.controls .btn-fire');
    const boost = await box('.controls .btn-boost');
    await dragBy('.controls .btn-boost', fireNow.x + fireNow.width / 2 - (boost.x + boost.width / 2), fireNow.y + fireNow.height / 2 - (boost.y + boost.height / 2));
    await eventually(async () => /Fire and Boost/.test(await page.locator('.arrange-note').innerText()), 'overlapping controls should be called out');
    await tap('.arrange-bar button:has-text("Put back")');
    expect(!('boost' in (await layout())), 'Put back should send a control home');

    // Nothing can be dragged off the screen.
    await dragBy('.controls .throttle', -300, -300);
    const strip = await box('.controls .throttle');
    expect(strip.x >= 0 && strip.y >= 0 && strip.x + strip.width <= view.width && strip.y + strip.height <= view.height, `the speed strip should stay on the screen: ${JSON.stringify(strip)}`);

    // Done: back in settings, and it is in the save.
    await tap('.arrange-bar button:has-text("Done")');
    await until((s) => !s.arranging, 'Done did not close the arranging screen');
    await eventually(async () => /changed/i.test(await page.locator('.setting:has-text("Touch controls") button').innerText()), 'settings should say the controls have been changed');
    saved = await layout();
    const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('vg18.save')).settings.layout);
    expect(stored.fire && Math.abs(stored.fire.scale - 1.2) < 0.001 && Math.abs(stored.fire.x - saved.fire.x) < 1e-6 && stored.throttle, `the arrangement should be in the save: ${JSON.stringify(stored)}`);

    // Left-handed takes the arrangement across with it.
    await tap('.setting:has-text("Layout") button:has-text("Left-handed")');
    await until((s) => s.settings.leftHanded, 'the left-handed setting did not take');
    const mirrored = await layout();
    expect(Math.abs(mirrored.fire.x + saved.fire.x) < 1e-6 && mirrored.fire.y === saved.fire.y && mirrored.fire.scale === saved.fire.scale, `the moved fire button should mirror: ${JSON.stringify(mirrored.fire)}`);
    await tap('.setting:has-text("Layout") button:has-text("Right-handed")');
    expect(Math.abs((await layout()).fire.x - saved.fire.x) < 1e-6, 'right-handed should bring it back');

    // In flight the button is where it was put, at the size chosen, and works.
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await until((s) => !s.paused && s.mode === 'flight', 'did not get back to flying');
    const flying = await box('.controls .btn-fire');
    expect(Math.abs(flying.x - bigger.x) < 3 && Math.abs(flying.y - bigger.y) < 3 && Math.abs(flying.width - bigger.width) < 2, `the fire button should be where it was put (${JSON.stringify(bigger)} vs ${JSON.stringify(flying)})`);
    await eventually(async () => await page.locator('.controls .btn-flare').isHidden(), 'the flare button should be put away again');
    await finger('touchStart', flying.x + flying.width / 2, flying.y + flying.height / 2);
    await until(() => page.evaluate(() => window.vg18.input.held.fire), 'the moved fire button should still fire', 3_000);
    await finger('touchEnd', 0, 0);

    // Reset all puts everything back.
    await tap('.btn-pause');
    await tap('.tile:has-text("Settings")');
    await tap('.setting:has-text("Touch controls") button');
    await until((s) => s.arranging, 'the arranging screen did not open again');
    await tap('.arrange-bar button:has-text("Reset all")');
    expect(Object.keys(await layout()).length === 0, 'Reset all should clear the arrangement');
    // Escape leaves the screen too.
    await page.keyboard.press('Escape');
    await until((s) => !s.arranging, 'Escape did not close the arranging screen');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await until((s) => !s.paused && s.mode === 'flight', 'did not get back to flying after the reset');
    const home = await box('.controls .btn-fire');
    expect(Math.abs(home.x - before.x) < 2 && Math.abs(home.y - before.y) < 2 && Math.abs(home.width - before.width) < 2, 'the fire button should be back where it started');
  });

  await step('saves progress', async () => {
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const save = await page.evaluate(() => JSON.parse(localStorage.getItem('vg18.save') ?? 'null'));
    expect(save && typeof save.credits === 'number' && Array.isArray(save.missions), 'no valid save in localStorage');
    expect(save.missions.length === 1, `expected 1 active contract, found ${save.missions.length}`);
  });

  await step('flies with a game controller', async () => {
    // A stand-in for a real pad: the page sees whatever this says the controller is doing.
    await page.evaluate(() => {
      const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
      window.__pad = pad;
      window.__press = (index, down) => { pad.buttons[index] = { pressed: down, value: down ? 1 : 0 }; };
      Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [pad] });
    });
    const press = async (index) => {
      await page.evaluate((i) => window.__press(i, true), index);
      await wait(250);
      await page.evaluate((i) => window.__press(i, false), index);
      await wait(150);
    };
    await wait(300);
    const before = (await state()).forward;
    await page.evaluate(() => { window.__pad.axes[0] = 1; });
    await until((s) => Math.hypot(s.forward[0] - before[0], s.forward[1] - before[1], s.forward[2] - before[2]) > 0.3, 'the left stick did not steer the ship', 10_000);
    await page.evaluate(() => { window.__pad.axes[0] = 0; });
    // Right stick up for speed, down to slow.
    await page.evaluate(() => { window.__pad.axes[3] = 1; });
    await until((s) => s.throttle < 0.05, 'the right stick did not bring the speed down', 10_000);
    await page.evaluate(() => { window.__pad.axes[3] = -1; });
    await until((s) => s.throttle > 0.95, 'the right stick did not bring the speed up', 10_000);
    await page.evaluate(() => { window.__pad.axes[3] = 0; });
    // Y changes the view; Start pauses and Start again resumes; Back opens the map and Start closes it.
    const view = (await state()).camera;
    await press(3);
    await until((s) => s.camera !== view, 'Y did not change the view');
    await press(9);
    await until((s) => s.paused && s.menu, 'Start did not pause');
    await press(9);
    await until((s) => !s.paused && !s.menu, 'Start did not resume');
    await press(8);
    await until((s) => s.map, 'Back did not open the map');
    await press(9);
    await until((s) => !s.map && !s.paused, 'Start did not close the map');
    while ((await state()).camera !== 0) await press(3);
    await page.evaluate(() => { delete navigator.getGamepads; });
  });

  await step('paints a pattern on the hull and names the ship', async () => {
    await page.keyboard.press('u');
    await until((s) => s.shipView, 'the ship screen did not open');
    await page.locator('.tab[data-tab="shipyard"]').click();
    const hull = () => page.evaluate(() => window.vg18.player.model.geo.hull.getAttribute('position').count);
    const plain = await hull();
    await page.locator('.seg.patterns button', { hasText: 'Bands' }).click();
    await until((s) => s.pattern === 'bands', 'the pattern was not applied');
    expect((await hull()) > plain, 'the banded hull should have been rebuilt with its paint lines cut in');

    // Typing a name must not fly the ship: "m" would otherwise open the map and "p" pause.
    const field = page.locator('.name-field');
    await field.click();
    await page.keyboard.type('  camp <Mop>  ');
    await page.keyboard.press('Enter');
    await until((s) => s.shipName === 'camp Mop', 'the name was not kept, or not cleaned');
    const typed = await state();
    expect(!typed.map && typed.shipView, 'typing a name should not trigger flight keys');
    await eventually(async () => (await page.locator('.overlay.clear:not([hidden]) .panel-head h2').first().innerText()).toLowerCase() === 'camp mop', 'the ship screen should carry the name');
    await page.locator('.naming .pill', { hasText: 'Suggest' }).click();
    await until((s) => s.shipName !== 'camp Mop' && s.shipName.length > 5, 'no name was suggested');

    // It all survives a save.
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem(Object.keys(localStorage).find((key) => key.includes('vg18')))));
    expect(saved.ship.pattern === 'bands' && saved.shipName.length > 5, `pattern and name should be saved: ${saved.ship.pattern} / ${saved.shipName}`);
    await page.locator('.seg.patterns button', { hasText: 'Plain' }).click();
    await page.keyboard.press('Escape');
    await until((s) => !s.shipView && !s.paused, 'the ship screen did not close');
  });

  await step('takes a photo: free camera, pinch to zoom, a real picture', async () => {
    await page.locator('.btn-pause').tap();
    await page.locator('.tile', { hasText: 'Photo' }).tap();
    await until((s) => s.photo === 'camera' && s.paused, 'photo mode did not open');
    await eventually(async () => !(await page.locator('.hud').isVisible()) && !(await page.locator('.btn-fire').isVisible()), 'photo mode should clear the screen of controls');
    const hint = await page.locator('.photo-hint').boundingBox();
    expect(hint && hint.height < 60 && hint.width < 500, `the hint should be a small label, not ${hint?.width}x${hint?.height}`);

    // One finger swings the camera round.
    const yaw = await page.evaluate(() => window.vg18.cameraRig.orbitYaw);
    const touch = await page.context().newCDPSession(page);
    const fingers = (type, points) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
    await fingers('touchStart', [[300, 150]]);
    for (let i = 1; i <= 6; i++) await fingers('touchMove', [[300 + i * 30, 150]]);
    await fingers('touchEnd', []);
    await wait(200);
    expect(Math.abs((await page.evaluate(() => window.vg18.cameraRig.orbitYaw)) - yaw) > 0.5, 'dragging should swing the camera');

    // Two fingers moving apart bring it in; together, out.
    const start = (await state()).photoDistance;
    await fingers('touchStart', [[380, 180]]);
    await fingers('touchStart', [[380, 180], [460, 180]]);
    for (let i = 1; i <= 6; i++) await fingers('touchMove', [[380 - i * 12, 180], [460 + i * 12, 180]]);
    await fingers('touchEnd', []);
    await wait(200);
    const pinched = (await state()).photoDistance;
    expect(pinched < start * 0.6, `spreading two fingers should move the camera in (${start} -> ${pinched})`);
    await page.locator('.photo-button[aria-label="Move the camera out"]').tap();
    expect((await state()).photoDistance > pinched, 'the minus button should move the camera out');

    await page.locator('.photo-button[aria-label="Hide the ship"]').tap();
    expect((await state()).shipShown === false, 'the ship should be hidden on request');
    await page.locator('.photo-button[aria-label="Show the ship"]').tap();
    expect((await state()).shipShown === true, 'the ship should come back');

    await page.locator('.photo-button.shutter').tap();
    await until((s) => s.photo === 'review', 'no picture came back from the shutter');
    const picture = await page.evaluate(async () => {
      const img = document.querySelector('.photo-picture');
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 64;
      canvas.height = 32;
      const pen = canvas.getContext('2d');
      pen.drawImage(img, 0, 0, 64, 32);
      const pixels = pen.getImageData(0, 0, 64, 32).data;
      let brightest = 0;
      for (let i = 0; i < pixels.length; i += 4) brightest = Math.max(brightest, pixels[i] + pixels[i + 1] + pixels[i + 2]);
      return { width: img.naturalWidth, height: img.naturalHeight, brightest };
    });
    expect(picture.width >= 800 && picture.height >= 380, `the picture should be full size, not ${picture.width}x${picture.height}`);
    expect(picture.brightest > 200, 'the picture should show the scene, not an empty frame');
    await page.screenshot({ path: `${shots}smoke-photo.png` });

    // Escape steps back once at a time: picture, camera, flight.
    await page.keyboard.press('Escape');
    await until((s) => s.photo === 'camera', 'Escape should go from the picture back to the camera');
    await page.keyboard.press('Escape');
    await until((s) => s.photo === null && !s.paused && s.shipShown, 'Escape should go from the camera back to flying');
    await eventually(async () => await page.locator('.btn-fire').isVisible(), 'the controls should be back after photo mode');
  });

  await step('scoops cargo adrift and answers a distress call', async () => {
    // Out in open space: nothing of the kind happens on a station's doorstep.
    await page.evaluate(() => window.vg18.debugTeleport('meridia', 30000));
    await wait(500);
    const cargo = (await state()).cargo;
    await page.evaluate(() => window.vg18.debugEvent('salvage', 900));
    await until((s) => s.event === 'salvage:call:3', 'the cargo pods never appeared');
    await eventually(async () => (await page.locator('.marker:visible').allInnerTexts()).some((text) => /Cargo adrift/i.test(text)), 'the pods should be marked');
    // Fly at each pod in turn, as a pilot following the marker would.
    await page.evaluate(() => {
      const game = window.vg18;
      window.__seek = setInterval(() => {
        const ship = game.player.state;
        const Vec = ship.position.constructor;
        const at = game.eventProps.nearestPod(ship.position, new Vec());
        if (!at) return;
        const way = at.clone().sub(ship.position).normalize();
        ship.quaternion.setFromUnitVectors(new Vec(0, 0, -1), way);
        ship.forward.copy(way);
        ship.velocity.copy(way).multiplyScalar(220);
        ship.speed = 220;
      }, 30);
    });
    await until((s) => s.event === null, 'the pods were never all scooped', 40_000);
    await page.evaluate(() => clearInterval(window.__seek));
    const after = await state();
    expect(after.cargo > cargo || after.credits > 0, 'scooping pods should fill the hold or pay scrap');

    const credits = after.credits;
    await page.evaluate(() => window.vg18.debugEvent('distress', 3400));
    await until((s) => s.event === 'distress:call:0', 'the distress call never came');
    expect((await state()).hostiles === 0, 'the raiders should wait for the pilot to arrive');
    await page.evaluate(() => {
      const game = window.vg18;
      const ship = game.player.state;
      const way = game.eventProps.position.clone().sub(ship.position).normalize();
      ship.position.copy(game.eventProps.position).addScaledVector(way, -500);
      ship.velocity.set(0, 0, 0);
    });
    await until((s) => s.event === 'distress:fight:0' && s.hostiles === 2, 'arriving did not start the fight', 10_000);
    await page.screenshot({ path: `${shots}smoke-distress.png` });
    await page.evaluate(() => {
      const game = window.vg18;
      // As a killing shot does it: the damage, then the kill it reports.
      for (const enemy of [...game.combat.enemies]) if (game.combat.damageEnemy(enemy, 99999, null, enemy.position)) game.combat.destroyEnemy(enemy);
    });
    await until((s) => s.event === null && s.hostiles === 0 && s.credits >= credits + 500, 'the rescue was not paid', 10_000);
  });

  await step('hears from the ship\'s computer, unless it is switched off', async () => {
    const voice = (await state()).voice;
    expect(voice.available && voice.enabled, 'the voice should be on by default where the browser can speak');
    // The earlier steps cruised and docked: the computer should have said so.
    expect(voice.said.includes('cruise-on') && voice.said.includes('docking'), `the computer should have spoken by now: ${voice.said}`);
    expect(new Set(voice.said).size >= 3, `more than a couple of different lines should have come up: ${voice.said}`);
    // Switched off, it says nothing more.
    const count = voice.said.length;
    await page.evaluate(() => {
      const game = window.vg18;
      game.save.settings.voice = false;
      game.applySettings(true);
      game.voice.say('discovery');
      game.voice.say('hull-critical');
    });
    expect((await state()).voice.said.length === count, 'a switched-off voice should stay quiet');
    await page.evaluate(() => {
      const game = window.vg18;
      game.save.settings.voice = true;
      game.applySettings(true);
    });
  });

  await step('mines a rock for what it holds', async () => {
    // Break the nearest rocks of a field directly, as a few seconds of laser fire would.
    const mined = await page.evaluate(() => {
      const game = window.vg18;
      game.save.cargo = {};
      const field = game.asteroids.fields.find((f) => !f.def.ice);
      const got = [];
      for (let index = 0; index < 40 && got.length < 12; index++) {
        const radius = field.radii[index];
        if (!(radius > 0)) continue;
        const before = JSON.stringify(game.save.cargo);
        const center = field.rockCenter(index, new game.player.state.position.constructor());
        if (field.damage(index, 1e9)) game.combat.events.onRockDestroyed({ field, index, center, radius });
        if (JSON.stringify(game.save.cargo) !== before) got.push(index);
      }
      return { cargo: { ...game.save.cargo }, rocks: got.length, capacity: game.player.stats.cargo };
    });
    const total = Object.values(mined.cargo).reduce((sum, n) => sum + n, 0);
    expect(mined.rocks > 0 && total > 0, `breaking rocks should fill the hold: ${JSON.stringify(mined)}`);
    expect(Object.keys(mined.cargo).every((id) => id === 'ore' || id === 'platinum'), `a rock field should give ore or platinum: ${JSON.stringify(mined.cargo)}`);
    expect(total <= mined.capacity, 'mining should never overfill the hold');
  });

  await step('buys a different weapon, fights with it, and fits the old guns back', async () => {
    await page.evaluate(() => {
      const game = window.vg18;
      game.combat.clear();
      game.debugCredits(6000);
      // Open space, well clear of any rock the beam might stop on.
      game.debugTeleport('meridia', 60000);
    });
    const before = await state();
    expect(before.weapon === 'pulse' && before.beam === false, `a pilot starts on the pulse lasers: ${before.weapon}`);
    await page.keyboard.press('KeyU');
    await until((s) => s.shipView, 'ship screen did not open');
    await tap('.tab[data-tab="shipyard"]');
    await page.locator('.overlay:not([hidden]) .panel-body .tab', { hasText: /^Weapon$/ }).tap();
    await wait(200);
    const rows = page.locator('.overlay:not([hidden]) .row.weapon');
    expect((await rows.count()) === 3, 'the shipyard should offer three weapons');
    expect(/Fitted/i.test(await rows.nth(0).innerText()), 'the pulse lasers should be the ones fitted');
    const beamRow = rows.filter({ hasText: 'Cutting Beam' });
    expect(/Range .\d+%/.test(await beamRow.innerText()) && /Shot instant/.test(await beamRow.innerText()), 'the beam should say what it changes before any money moves');
    await page.screenshot({ path: `${shots}smoke-weapons.png` });
    await beamRow.locator('button').tap();
    await until((s) => s.weapon === 'beam', 'buying the beam should fit it');
    const bought = await state();
    expect(before.credits - bought.credits === 3800, `the beam costs 3,800, not ${before.credits - bought.credits}`);
    expect(/Fitted/i.test(await rows.filter({ hasText: 'Cutting Beam' }).innerText()), 'the shipyard should show the beam as fitted');
    await page.keyboard.press('Escape');
    await until((s) => !s.shipView && !s.paused, 'ship screen did not close');

    // A raider close ahead: hold the trigger and the beam is on it at once.
    const health = () => page.evaluate(() => window.vg18.combat.enemies.reduce((sum, e) => sum + e.hull + e.shield, 0));
    await page.evaluate(() => window.vg18.debugSpawn(1, 'pirate', 0, 600));
    await until((s) => s.hostiles === 1, 'no raider turned up');
    const fresh = await health();
    await page.keyboard.press('KeyT');
    await page.keyboard.down('Space');
    let lit = false;
    for (let i = 0; i < 40 && (await health()) >= fresh; i++) {
      await page.evaluate(() => window.vg18.debugAim());
      await wait(100);
      lit ||= (await state()).beam;
    }
    await page.screenshot({ path: `${shots}smoke-beam.png` });
    expect(lit, 'the beam should light while the trigger is held');
    expect((await health()) < fresh, 'the beam should hurt what it is pointed at');
    await page.keyboard.up('Space');
    await until((s) => s.beam === false, 'the beam should go out when the trigger is let go');
    await page.evaluate(() => window.vg18.combat.clear());

    // The old guns were kept, and going back to them costs nothing.
    await page.keyboard.press('KeyU');
    await until((s) => s.shipView, 'ship screen did not open again');
    await tap('.tab[data-tab="shipyard"]');
    await page.locator('.overlay:not([hidden]) .panel-body .tab', { hasText: /^Weapon$/ }).tap();
    await wait(200);
    await page.locator('.overlay:not([hidden]) .row.weapon', { hasText: 'Pulse Lasers' }).locator('button:has-text("Fit")').tap();
    await until((s) => s.weapon === 'pulse', 'the pulse lasers should fit back');
    expect((await state()).credits === bought.credits, 'fitting guns already owned should be free');
    await page.keyboard.press('Escape');
    await until((s) => !s.shipView && !s.paused, 'ship screen did not close the second time');
  });

  await step('looks down on the planets at night: a pole glows, storms flicker and towns show', async () => {
    // What changes on screen when one thing is switched off: the biggest difference in any cell of a grid.
    const grid = () => page.evaluate(() => window.vg18.debugSample(12, 6));
    const change = (a, b) => {
      let best = { size: 0, colour: [0, 0, 0] };
      for (let i = 0; i < a.length; i++) {
        const colour = [a[i][0] - b[i][0], a[i][1] - b[i][1], a[i][2] - b[i][2]];
        const size = Math.abs(colour[0]) + Math.abs(colour[1]) + Math.abs(colour[2]);
        if (size > best.size) best = { size, colour };
      }
      return best;
    };
    const over = (id, phase, latitude, altitude, pitch) =>
      page.evaluate(([id, phase, latitude, altitude, pitch]) => {
        const game = window.vg18;
        game.combat.clear();
        return game.debugOver(id, phase, latitude, altitude, pitch);
      }, [id, phase, latitude, altitude, pitch]);
    const hush = (id, quiet) =>
      page.evaluate(([id, quiet]) => {
        const planet = window.vg18.planets.planets.find((item) => item.def.id === id);
        if (quiet) {
          window.__storm = planet.storm.update;
          planet.storm.update = () => 0;
          for (const flash of planet.storm.flashes) flash.z = 0;
        } else {
          planet.storm.update = window.__storm;
        }
      }, [id, quiet]);

    // Every world with weather or polar lights was built with them.
    const built = await page.evaluate(() =>
      window.vg18.planets.planets.map((planet) => ({
        id: planet.def.id,
        aurora: 'USE_AURORA' in planet.material.defines,
        storm: 'USE_STORM' in planet.material.defines,
        extras: 'PLANET_EXTRAS' in planet.material.defines,
        wantsAurora: Boolean(planet.def.aurora),
        wantsStorm: Boolean(planet.def.storms),
      })),
    );
    for (const planet of built) {
      expect(planet.aurora === planet.wantsAurora && planet.storm === planet.wantsStorm, `${planet.id} was built without its weather (${JSON.stringify(planet)})`);
      expect(planet.extras, `${planet.id} should have cloud shadows and the rest at this quality`);
    }

    // Tempest's night pole: the oval is there, and it is pink.
    expect(await over('tempest', 150, 65, 14_000, 25), 'could not get over Tempest');
    await hush('tempest', true);
    await wait(700);
    const lit = await grid();
    await page.screenshot({ path: `${shots}smoke-aurora.png` });
    await page.evaluate(() => {
      const aurora = window.vg18.planets.planets.find((item) => item.def.id === 'tempest').material.uniforms.uAurora.value;
      window.__aurora = aurora.z;
      aurora.z = 0;
    });
    await wait(300);
    const dark = await grid();
    await page.evaluate(() => {
      window.vg18.planets.planets.find((item) => item.def.id === 'tempest').material.uniforms.uAurora.value.z = window.__aurora;
    });
    const glow = change(lit, dark);
    expect(glow.size > 25, `no polar lights over Tempest's night pole (${JSON.stringify(glow)})`);
    expect(glow.colour[0] > glow.colour[1] && glow.colour[2] > glow.colour[1], `Tempest's polar lights should be pink, not ${JSON.stringify(glow.colour)}`);

    // Lightning: strikes come by themselves, and land where they can be seen.
    await hush('tempest', false);
    await over('tempest', 165, 20, 9000, 20);
    const strike = await page.waitForFunction(
      () => {
        const planet = window.vg18.planets.planets.find((item) => item.def.id === 'tempest');
        const flash = planet.storm.flashes.find((item) => item.z > 0.05);
        return flash ? { u: flash.x, v: flash.y, below: planet.spot } : null;
      },
      null,
      { timeout: 20_000, polling: 30 },
    );
    const where = await strike.jsonValue();
    const du = Math.abs(where.u - where.below.u);
    expect(Math.min(du, 1 - du) < 0.2 && Math.abs(where.v - where.below.v) < 0.3, `lightning should land in view, not at ${JSON.stringify(where)}`);
    // And a stroke shows: hold one alight just ahead of the ship and look for it.
    await hush('tempest', true);
    await wait(300);
    const before = await grid();
    await page.evaluate(() => {
      const planet = window.vg18.planets.planets.find((item) => item.def.id === 'tempest');
      planet.storm.flashes[0].set(planet.spot.u + 0.012, planet.spot.v + 0.03, 1, 0.0055);
    });
    await wait(300);
    const flashed = await grid();
    await page.screenshot({ path: `${shots}smoke-lightning.png` });
    const bolt = change(flashed, before);
    expect(bolt.size > 12 && Math.min(...bolt.colour) > 2, `a lightning stroke on the night side should show as light (${JSON.stringify(bolt)})`);
    await hush('tempest', false);

    // Meridia's night side: the towns are lit, and warm.
    await over('meridia', 165, 5, 4000, 20);
    await hush('meridia', true);
    await wait(700);
    const towns = await grid();
    await page.screenshot({ path: `${shots}smoke-nightside.png` });
    await page.evaluate(() => {
      const strength = window.vg18.planets.planets.find((item) => item.def.id === 'meridia').material.uniforms.uEmisStrength;
      window.__towns = strength.value;
      strength.value = 0;
    });
    await wait(300);
    const unlit = await grid();
    await page.evaluate(() => {
      window.vg18.planets.planets.find((item) => item.def.id === 'meridia').material.uniforms.uEmisStrength.value = window.__towns;
    });
    await hush('meridia', false);
    const lights = change(towns, unlit);
    expect(lights.size > 6 && lights.colour[0] > lights.colour[2], `Meridia's night side should show warm town lights (${JSON.stringify(lights)})`);

    // Far from any planet the storms hold their fire. (Out by the relay: nobody's haunt, so nothing is stirred up for later steps.)
    await page.evaluate(() => window.vg18.debugTeleport('relay-7', 3000));
    await wait(1500);
    const quiet = await page.evaluate(() => window.vg18.planets.planets.filter((planet) => planet.storm?.lit).map((planet) => planet.def.id));
    expect(quiet.length === 0, `storms should be dark with nobody near: ${quiet.join(', ')}`);
  });

  await step('flies into a nebula: the view closes in, pursuers lose the ship, and there is rich cargo adrift', async () => {
    await page.evaluate(() => {
      const game = window.vg18;
      game.combat.clear();
      game.save.cargo = {};
      game.debugTeleport('emberveil', 60000);
    });
    await until((s) => s.murk === null && s.sight === null && s.fog === 0, 'open space should be clear, with no limit on sight');

    // Into the heart of it.
    await page.evaluate(() => window.vg18.debugTeleport('emberveil', 0));
    await until((s) => s.murk?.cloud === 'emberveil' && s.murk.depth === 1, 'the ship should be deep in the Emberveil');
    const inside = await state();
    expect(inside.sight === 1000, `sensors should reach one kilometre in the thick of it, not ${inside.sight}`);
    expect(inside.fog > 0, 'nearby things should fade into the gas');
    await until(async () => (await page.locator('.toast').allInnerTexts()).some((text) => /Entering The Emberveil/i.test(text)), 'the pilot should be told on the way in');
    expect(await page.evaluate(() => window.vg18.save.discovered.includes('emberveil')), 'flying into it should chart it');
    await page.screenshot({ path: `${shots}smoke-nebula.png` });

    // Lightning lights the cloud and whites out the scope.
    await page.evaluate(() => {
      window.vg18.lightning.timer = 0;
    });
    await until((s) => s.flash > 0.05, 'lightning never struck');
    await until((s) => s.flash === 0, 'the flash should die away', 10_000);

    // Raiders three kilometres off cannot be seen, marked or locked, and cannot see the ship.
    await page.evaluate(() => window.vg18.debugSpawn(2, 'pirate', 1, 3000));
    await until((s) => s.hostiles === 2, 'no raiders turned up');
    await wait(600);
    await eventually(async () => (await page.locator('.marker.hostile:visible, .marker.locked:visible').count()) === 0, 'ships out of sight in the gas should not be marked');
    await page.keyboard.press('KeyT');
    await wait(200);
    expect(await page.evaluate(() => window.vg18.combat.target === null), 'ships out of sight should not be lockable');
    const kills = await page.evaluate(() => window.vg18.save.kills);
    // Slip away to one side, and they give up looking.
    await page.evaluate(() => {
      const game = window.vg18;
      game.player.state.position.x += 4500;
      for (const enemy of game.combat.enemies) enemy.blind = 13;
    });
    await until((s) => s.hostiles === 0, 'the raiders should lose the ship and give up', 20_000);
    expect((await page.evaluate(() => window.vg18.save.kills)) === kills, 'shaking off a pursuit is not a kill');
    await until(async () => (await page.locator('.toast').allInnerTexts()).some((text) => /lost you in the cloud/i.test(text)), 'the pilot should be told the pursuit is off');

    // What is adrift in here is worth having. Contract cargo is set aside so there is room for it.
    await page.evaluate(() => {
      const game = window.vg18;
      window.__kept = game.save.missions;
      game.save.missions = [];
      game.save.cargo = {};
      game.debugEvent('salvage', 700, true);
    });
    await until((s) => s.event === 'salvage:call:3', 'the cargo pods never appeared');
    await page.evaluate(() => {
      const game = window.vg18;
      window.__seek = setInterval(() => {
        const ship = game.player.state;
        const Vec = ship.position.constructor;
        const at = game.eventProps.nearestPod(ship.position, new Vec());
        if (!at) return;
        const way = at.clone().sub(ship.position).normalize();
        ship.quaternion.setFromUnitVectors(new Vec(0, 0, -1), way);
        ship.forward.copy(way);
        ship.velocity.copy(way).multiplyScalar(220);
        ship.speed = 220;
      }, 30);
    });
    await until((s) => s.event === null, 'the pods were never all scooped', 40_000);
    await page.evaluate(() => clearInterval(window.__seek));
    const hold = await page.evaluate(() => ({ ...window.vg18.save.cargo }));
    const rich = ['medicine', 'platinum', 'electronics', 'luxuries'];
    expect(Object.keys(hold).length > 0 && Object.keys(hold).every((id) => rich.includes(id)), `pods from a nebula should hold dear things: ${JSON.stringify(hold)}`);
    // Each pod holds two or three units; how much of it fits depends on the hold.
    expect(Object.values(hold).reduce((sum, n) => sum + n, 0) >= 2, `a rich pod should hold at least two units: ${JSON.stringify(hold)}`);

    // And out again.
    await page.evaluate(() => {
      const game = window.vg18;
      game.save.missions = window.__kept;
      game.save.cargo = {};
      game.debugTeleport('emberveil', 60000);
    });
    await until((s) => s.murk === null && s.sight === null && s.fog === 0, 'leaving the cloud should clear the view');
    await until(async () => (await page.locator('.toast').allInnerTexts()).some((text) => /Clear of the cloud/i.test(text)), 'the pilot should be told on the way out');
  });

  await step('takes a missile, then fools the next one with a flare', async () => {
    await page.evaluate(() => window.vg18.debugTeleport('meridia', 30000));
    await wait(300);
    await eventually(async () => await page.locator('.btn-flare').isHidden(), 'the flare button should stay off screen until a missile is in the air');
    const health = () => page.evaluate(() => window.vg18.player.shield + window.vg18.player.hull);
    const before = await health();
    await page.evaluate(() => window.vg18.debugSeeker(1800));
    await until((s) => s.inbound === 1, 'the missile never launched');
    await eventually(async () => await page.locator('.btn-flare').isVisible(), 'the flare button should appear with a missile inbound');
    await eventually(async () => (await page.locator('.marker.missile:visible').count()) === 1, 'the missile should be marked on screen');
    await until((s) => s.inbound === 0, 'the missile never arrived', 15_000);
    const hurt = await health();
    expect(hurt < before - 20, `a missile left alone should hurt (${before} -> ${hurt})`);
    // The button is put away with the missile it was lit for. Waiting for that also keeps the next wait honest:
    // a light left over from the first missile would be taken for the second, and the flare let go far too soon.
    await eventually(async () => await page.locator('.btn-flare').isHidden(), 'the flare button should be put away once the missile has gone');
    const fooled = (await state()).fooled;
    // The next one: wait for the button to light, then let a flare go.
    await page.evaluate(() => window.vg18.debugSeeker(3200));
    await page.waitForSelector('.btn-flare.flare-ready', { timeout: 10_000 * PATIENCE });
    // By position, as a thumb would: the lit button pulses, which a scripted tap waits out for ever.
    const box = await page.locator('.btn-flare').boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    try {
      await until((s) => s.fooled === fooled + 1, 'the flare did not draw the missile off', 10_000);
    } catch (error) {
      const s = await state();
      throw new Error(`${error.message} (fooled ${s.fooled}, inbound ${s.inbound}, button "${await page.locator('.btn-flare').getAttribute('class')}")`);
    }
    await until((s) => s.inbound === 0, 'the fooled missile should stop hunting the ship');
    expect((await health()) >= hurt, 'a fooled missile should do no harm');
    await eventually(async () => await page.locator('.btn-flare').isHidden(), 'the flare button should go away with the missile');
    expect((await state()).voice.said.includes('missile'), 'the computer should have called the missile');
  });

  await step('hunts a wanted pirate, and the stations think better of the pilot', async () => {
    const before = await state();
    expect(before.wanted.length === 3 && before.wantedTaken === 0, `three pirates should be posted to start with, not ${before.wanted}`);
    const [index, name, haunt] = before.wanted[0].split(':');
    // Come out of cruise near their haunt and they come to you.
    await page.evaluate((id) => window.vg18.debugTeleport(id, 2500), haunt);
    await until((s) => s.enemies.some((enemy) => enemy.startsWith('raider')) && s.hostiles >= 2, `${name} never showed at ${haunt}`, 15_000);
    const lead = await page.evaluate(() => window.vg18.combat.enemies.find((enemy) => enemy.boss)?.name);
    expect(lead === name, `the wing should be led by ${name}, not ${lead}`);
    await page.evaluate(() => {
      const game = window.vg18;
      for (const enemy of [...game.combat.enemies]) if (game.combat.damageEnemy(enemy, 99999, null, enemy.position)) game.combat.destroyEnemy(enemy);
    });
    await until((s) => s.wantedTaken === 1, 'the wanted pirate was not recorded as caught');
    const after = await state();
    expect(after.credits >= before.credits + 1500, `the bounty should be paid on the spot (${before.credits} -> ${after.credits})`);
    expect(!after.wanted.some((entry) => entry.startsWith(`${index}:`)) && after.wanted.length === 3, 'the board should post the next pirate in their place');
    // Each station in Helion gains 3; the one nearest the earlier rescue already had some. News does not cross the gate.
    expect(Object.keys(after.standing).length === 6 && Object.entries(after.standing).every(([id, value]) => value === (before.standing[id] ?? 0) + 3), `every station in the system should hear of it, and none beyond: ${JSON.stringify(after.standing)}`);
    expect(!['gatewatch', 'highmarket', 'stokehold'].some((id) => id in after.standing), `Carrow should not have heard: ${JSON.stringify(after.standing)}`);
    // Leave the rocks so the next one does not come looking.
    await page.evaluate(() => window.vg18.debugTeleport('meridia', 30000));
    await wait(300);
  });

  await step('meets each alien faction in its own ships, and they use their abilities', async () => {
    const wings = { quillid: ['broodmother', 'needle'], dreth: ['bulwark', 'lancer'], nacre: ['prism', 'shard'] };
    for (const [faction, kinds] of Object.entries(wings)) {
      const count = await page.evaluate((f) => {
        const game = window.vg18;
        game.combat.clear();
        // Keep the ship alive through all three fights; the next step is the one that loses it.
        game.player.hull = game.player.stats.hull;
        game.player.shield = game.player.stats.shield;
        return game.debugSpawn(1, f, 2, 1200);
      }, faction);
      expect(count >= 2, `${faction}: only ${count} ship(s) arrived`);
      await until((s) => s.music === 'combat', 'the music did not turn to the fight', 5_000);
      const seen = new Set((await state()).enemies.map((entry) => entry.split(':')[0]));
      for (const kind of kinds) expect(seen.has(kind), `${faction}: no ${kind} in the wing (${[...seen].join(', ')})`);
      // Left alone, they close in and open up: a still pilot loses shields or power.
      await until((s) => s.shield < 100 || s.energy < 100 || s.hull < 100, `${faction} never attacked`, 60_000);
      if (faction === 'quillid') await until((s) => s.enemies.length > count, 'the Broodmother launched nothing', 60_000);
      await page.screenshot({ path: `${shots}smoke-${faction}.png` });
    }
    await page.evaluate(() => {
      const game = window.vg18;
      game.combat.clear();
      game.player.hull = game.player.stats.hull;
    });
    expect((await state()).hostiles === 0, 'hostiles were left behind');
  });

  await step('is hunted by the pirates\' carrier: three stages, an escape, and then her end', async () => {
    const carrierNow = () =>
      page.evaluate(() => {
        const game = window.vg18;
        const c = game.combat.enemies.find((enemy) => enemy.def.kind === 'carrier');
        if (!c) return null;
        return { name: c.name, boss: c.boss, hull: c.hull, hullMax: c.hullMax, shield: c.shield, fleeing: c.fleeing, children: c.children, locked: game.combat.target === c, length: c.def.keel.half * 2, others: game.combat.enemies.length - 1 };
      });
    const before = await state();
    expect(before.carriersDown === 0 && before.carrier === '', `no carrier should be out yet: ${before.carrier}`);
    // Three wanted pirates down, and she lies off her haunt waiting.
    await page.evaluate(() => {
      const game = window.vg18;
      game.combat.clear();
      game.save.wantedTaken = [0, 1, 2];
      game.player.hull = game.player.stats.hull;
      game.player.shield = game.player.stats.shield;
      game.debugTeleport('blackwake', 2500);
    });
    await until((s) => s.carrier.startsWith('guns') && s.enemies.some((entry) => entry.startsWith('carrier')), 'the carrier never showed at her haunt', 15_000);
    const met = await carrierNow();
    expect(met.name === 'Long Debt' && met.boss && met.locked, `she should arrive as the locked mark: ${JSON.stringify(met)}`);
    expect(met.others === 2 && met.children === 2, `two raiders should fly with her, not ${met.others}`);
    expect(met.length >= 180 && met.hullMax > 2000, `she should be a capital ship: ${JSON.stringify(met)}`);
    await page.locator('.target-name', { hasText: /long debt/i }).waitFor({ timeout: 5_000 }).catch(() => expect(false, 'the target readout should name her'));
    // Left alone, her turrets open up without her turning to face.
    let fired = 0;
    for (let i = 0; i < 60 && fired === 0; i++) {
      await wait(500);
      fired = await page.evaluate(() => window.vg18.combat.enemies.find((enemy) => enemy.def.kind === 'carrier')?.muzzle ?? 0);
    }
    expect(fired > 0, 'the carrier never opened fire');
    // From here on the pilot is kept alive: it is her stages that are being looked at.
    await page.evaluate(() => {
      window.__heal = setInterval(() => {
        const game = window.vg18;
        game.player.hull = game.player.stats.hull;
        game.player.shield = game.player.stats.shield;
      }, 150);
    });

    // Plated everywhere but the stern.
    const armour = await page.evaluate(() => {
      const game = window.vg18;
      const c = game.combat.enemies.find((enemy) => enemy.def.kind === 'carrier');
      const total = () => c.hull + c.shield;
      const forward = c.state.forward.clone();
      let at = total();
      game.combat.damageEnemy(c, 100, forward.clone().negate(), c.position);
      const fromAhead = at - total();
      at = total();
      game.combat.damageEnemy(c, 100, forward, c.position);
      return { fromAhead, fromAstern: at - total() };
    });
    expect(armour.fromAstern === 100 && armour.fromAhead > 0 && armour.fromAhead < 50, `fire from ahead should be turned, fire from astern should bite: ${JSON.stringify(armour)}`);
    await page.locator('.toast', { hasText: /hit the engines/i }).waitFor({ timeout: 5_000 }).catch(() => expect(false, 'the first shot turned should bring the hint'));

    // Hurt enough, she launches everything.
    await page.evaluate(() => {
      const c = window.vg18.combat.enemies.find((enemy) => enemy.def.kind === 'carrier');
      c.hull = c.hullMax * 0.55;
    });
    await until((s) => s.carrier.startsWith('scramble'), 'she did not scramble her fighters');
    await until((s) => s.enemies.filter((entry) => entry.startsWith('raider')).length >= 4, 'no more raiders came off her deck', 10_000);
    await page.screenshot({ path: `${shots}smoke-carrier.png` });

    // Hurt badly, she runs, and the count is kept in view.
    await page.evaluate(() => {
      const c = window.vg18.combat.enemies.find((enemy) => enemy.def.kind === 'carrier');
      c.hull = c.hullMax * 0.2;
    });
    await until((s) => s.carrier.startsWith('run'), 'she did not run');
    expect((await carrierNow()).fleeing, 'she should be making off');
    await page.locator('.target-name', { hasText: /jumps in \d+s/i }).waitFor({ timeout: 5_000 }).catch(() => expect(false, 'the count to her jump should be shown'));
    const count = Number((await state()).carrier.split(':')[1]);
    expect(count > 60 && count <= 70, `the count should start at seventy seconds, not ${count}`);

    // Out of time: she is gone, and nothing is paid.
    const creditsBefore = (await state()).credits;
    await page.evaluate(() => {
      window.vg18.carrierFight.jumpIn = 0.4;
    });
    await until((s) => s.carrier === '' && !s.enemies.some((entry) => entry.startsWith('carrier')), 'she never jumped');
    await page.locator('.toast', { hasText: /got away/i }).waitFor({ timeout: 5_000 }).catch(() => expect(false, 'her escape should be reported'));
    const escaped = await state();
    expect(escaped.carriersDown === 0 && escaped.credits === creditsBefore, 'an escaped carrier pays nothing');
    expect(escaped.enemies.some((entry) => entry.startsWith('raider')), 'her fighters should be left behind to fight');

    // She comes back whole. This time she is finished.
    await page.evaluate(() => window.vg18.debugCarrier(2200));
    await until((s) => s.carrier.startsWith('guns'), 'she did not come back');
    const back = await carrierNow();
    expect(back.hull === back.hullMax && !back.fleeing, `she should be back at full strength: ${JSON.stringify(back)}`);
    const standingBefore = (await state()).standing;
    await page.evaluate(() => {
      const game = window.vg18;
      const c = game.combat.enemies.find((enemy) => enemy.def.kind === 'carrier');
      c.hull = 1;
      c.shield = 0;
      if (game.combat.damageEnemy(c, 50, c.state.forward.clone(), c.position)) game.combat.destroyEnemy(c);
    });
    await until((s) => s.carriersDown === 1, 'her destruction was not recorded');
    await wait(400);
    await page.screenshot({ path: `${shots}smoke-carrier-end.png` });
    const after = await state();
    expect(after.credits === creditsBefore + 12000, `her prize should be paid on the spot (${creditsBefore} -> ${after.credits})`);
    expect(after.carrier === '', 'the fight should be over');
    expect(Object.entries(after.standing).every(([id, value]) => value === Math.min(100, (standingBefore[id] ?? 0) + 8)), `every station should hear of it: ${JSON.stringify(after.standing)}`);

    // The board: how many more it takes for the next, and, when one is out, where she lies.
    await page.evaluate(() => {
      clearInterval(window.__heal);
      const game = window.vg18;
      game.combat.clear();
      game.debugTeleport('meridia-orbital', 1500);
    });
    await until((s) => s.dockable === 'meridia-orbital', 'docking was not offered');
    await page.keyboard.press('KeyG');
    await until((s) => s.mode === 'docked', 'did not dock to read the board', 60_000);
    const panel = page.locator('.overlay:not([hidden]) .panel-body');
    await tap('.tab[data-tab="contracts"]');
    await panel.locator('.row.wanted').first().waitFor();
    expect(/bring down 3 more/i.test(await panel.innerText()), 'the board should say how many more pirates bring the next carrier out');
    expect((await panel.locator('.row.wanted.carrier').count()) === 0, 'no carrier should be posted once she is destroyed');
    await page.evaluate(() => {
      window.vg18.save.wantedTaken = [0, 1, 2, 3, 4, 5];
    });
    await tap('.tab[data-tab="market"]');
    await tap('.tab[data-tab="contracts"]');
    const posted = panel.locator('.row.wanted.carrier');
    await posted.waitFor();
    const text = await posted.innerText();
    expect(/widow's share/i.test(text) && /16,000/.test(text) && /engines/i.test(text), `the next carrier should be posted with her prize and her weakness: ${text}`);
    await posted.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}smoke-carrier-board.png` });
    await tap('.float-action:has-text("Launch")');
    await until((s) => s.mode === 'flight' && s.departing, 'did not launch');
    await page.touchscreen.tap(420, 200);
    await until((s) => s.mode === 'flight' && !s.departing, 'the departure did not end');
    // Well clear of pirate ground, so she does not come looking during what follows.
    await page.evaluate(() => {
      window.vg18.save.wantedTaken = [0, 1, 2];
    });
  });

  await step('brings out an alien great ship after two bounties on its leaders, fights her and is paid', async () => {
    const bossNow = () =>
      page.evaluate(() => {
        const game = window.vg18;
        const b = game.combat.enemies.find((enemy) => enemy.def.great);
        if (!b) return null;
        return { name: b.name, kind: b.def.kind, hull: b.hull, hullMax: b.hullMax, locked: game.combat.target === b, radius: b.radius, escorts: game.combat.enemies.filter((enemy) => enemy !== b && !enemy.mother).length, extra: b.extraYoung, gap: b.position.distanceTo(game.player.state.position) };
      });
    const killAll = () =>
      page.evaluate(() => {
        const game = window.vg18;
        for (const enemy of [...game.combat.enemies]) if (game.combat.damageEnemy(enemy, 99999, null, enemy.position)) game.combat.destroyEnemy(enemy);
      });
    const before = await state();
    expect(before.boss === '' && before.bossesDown.quillid === 0 && before.marksDown.quillid === 0, `no great ship should be out yet: ${JSON.stringify([before.boss, before.bossesDown, before.marksDown])}`);
    // One Quillid leader already collected on, and a contract out on a second, in the Graveyard.
    await page.evaluate(() => {
      const game = window.vg18;
      game.combat.clear();
      game.bountyCooldown.clear();
      game.save.marksDown.quillid = 1;
      game.save.missions = [{ id: 'smoke-mark', kind: 'bounty', title: 'Bounty: Broodmother Skrix', text: '', from: 'meridia-orbital', target: 'graveyard', reward: 2000, cargo: 0, timeLeft: 0, mark: 'Broodmother Skrix', comfort: 1 }];
      window.__heal = setInterval(() => {
        game.player.hull = game.player.stats.hull;
        game.player.shield = game.player.stats.shield;
      }, 150);
      game.debugTeleport('graveyard', 0);
    });
    await until((s) => s.enemies.some((entry) => entry.startsWith('broodmother')), 'the mark never showed in the Graveyard', 15_000);
    expect((await state()).boss === '', 'her leader is a contract kill, not the great ship herself');
    const creditsBefore = (await state()).credits;
    await killAll();
    await until((s) => s.marksDown.quillid === 2, 'the bounty on the second leader was not counted');
    await page.locator('.toast', { hasText: /sent out the hive queen ixxa/i }).waitFor({ timeout: 5_000 }).catch(() => expect(false, 'the pilot should be told the Hive Queen has come out'));
    const paid = await state();
    expect(paid.credits >= creditsBefore + 2000, `the contract should be paid (${creditsBefore} -> ${paid.credits})`);
    // Her ground is this very place, and she does not arrive on top of the fight just won.
    await wait(1500);
    expect((await state()).boss === '', 'she should not turn up the moment she is sent out');

    // After the breather, she is there with her escort, and she is the locked mark.
    await page.evaluate(() => {
      const game = window.vg18;
      game.combat.clear();
      game.bountyCooldown.clear();
    });
    await until((s) => s.boss === 'quillid:fight', 'the Hive Queen never showed in the Graveyard', 15_000);
    const met = await bossNow();
    expect(met.name === 'Hive Queen Ixxa' && met.kind === 'queen' && met.locked, `she should arrive as the locked mark: ${JSON.stringify(met)}`);
    expect(met.escorts === 3 && met.radius > 60, `three needles should fly with a ship far bigger than they are: ${JSON.stringify(met)}`);
    expect(met.gap > 2500, `she should arrive well out, not on top of the pilot: ${met.gap}`);
    await page.screenshot({ path: `${shots}smoke-boss.png` });

    // She cannot be flown through.
    const through = await page.evaluate(async () => {
      const game = window.vg18;
      const b = game.combat.enemies.find((enemy) => enemy.def.great);
      game.player.state.velocity.set(0, 0, 0);
      game.player.state.position.copy(b.position);
      await new Promise((resolve) => setTimeout(resolve, 400));
      return { gap: b.position.distanceTo(game.player.state.position), core: b.def.core };
    });
    expect(through.gap >= through.core, `the pilot should be put back outside her: ${JSON.stringify(through)}`);

    // Half done for, and the whole brood wakes.
    await page.evaluate(() => {
      const b = window.vg18.combat.enemies.find((enemy) => enemy.def.great);
      b.hull = b.hullMax * 0.45;
    });
    await until((s) => s.boss === 'quillid:fury', 'the fight did not turn at half her hull');
    await page.locator('.toast', { hasText: /whole brood is waking/i }).waitFor({ timeout: 5_000 }).catch(() => expect(false, 'the pilot should be told the fight has turned'));
    await page
      .waitForFunction(() => {
        const b = window.vg18.combat.enemies.find((enemy) => enemy.def.great);
        return b && b.children > b.def.abilities.spawn.max;
      }, null, { timeout: 15_000 * PATIENCE })
      .catch(() => expect(false, 'she never had more young out than her usual few'));
    expect((await bossNow()).extra === 3, 'she should be allowed more young once the fight turns');
    expect((await state()).enemies.length <= 12, 'never more ships than the scene allows');

    // Her end: paid on the spot, and every station in the system hears of it.
    const standingBefore = (await state()).standing;
    const purse = (await state()).credits;
    await page.evaluate(() => {
      const game = window.vg18;
      const b = game.combat.enemies.find((enemy) => enemy.def.great);
      b.hull = 1;
      b.shield = 0;
      if (game.combat.damageEnemy(b, 50, null, b.position)) game.combat.destroyEnemy(b);
    });
    await until((s) => s.bossesDown.quillid === 1, 'her destruction was not recorded');
    await wait(400);
    await page.screenshot({ path: `${shots}smoke-boss-end.png` });
    const after = await state();
    expect(after.credits === purse + 9000, `her bounty should be paid on the spot (${purse} -> ${after.credits})`);
    expect(after.boss === '', 'the fight should be over');
    expect(Object.entries(after.standing).every(([id, value]) => value === Math.min(100, (standingBefore[id] ?? 0) + 8)), `every station should hear of it: ${JSON.stringify(after.standing)}`);

    // The Dreth's turn. Their ground is a gas giant: arriving where the nav computer lets go is near enough.
    await page.evaluate(() => {
      const game = window.vg18;
      game.combat.clear();
      game.bountyCooldown.clear();
      game.save.marksDown.dreth = 2;
      game.debugTeleport('cryon', 0);
    });
    await until((s) => s.boss === 'dreth:fight', 'the Dreadnought never showed off Cryon', 15_000);
    const dreadnought = await bossNow();
    expect(dreadnought.name === "Dreadnought Korvath's Anvil" && dreadnought.escorts === 2, `she should come with two lancers: ${JSON.stringify(dreadnought)}`);
    const armour = await page.evaluate(() => {
      const game = window.vg18;
      const b = game.combat.enemies.find((enemy) => enemy.def.great);
      const total = () => b.hull + b.shield;
      const forward = b.state.forward.clone();
      let at = total();
      game.combat.damageEnemy(b, 100, forward.clone().negate(), b.position);
      const fromAhead = at - total();
      at = total();
      game.combat.damageEnemy(b, 100, forward, b.position);
      return { fromAhead, fromAstern: at - total() };
    });
    expect(armour.fromAstern === 100 && armour.fromAhead > 0 && armour.fromAhead <= 25, `her bow should turn nearly everything: ${JSON.stringify(armour)}`);

    // The board says who is out and where, and how far off the others are.
    await page.evaluate(() => {
      clearInterval(window.__heal);
      const game = window.vg18;
      game.combat.clear();
      game.debugTeleport('meridia-orbital', 1500);
    });
    await until((s) => s.dockable === 'meridia-orbital', 'docking was not offered');
    await page.keyboard.press('KeyG');
    await until((s) => s.mode === 'docked', 'did not dock to read the board', 60_000);
    const panel = page.locator('.overlay:not([hidden]) .panel-body');
    await tap('.tab[data-tab="contracts"]');
    await panel.locator('h3', { hasText: 'Great ships' }).waitFor();
    const board = await panel.innerText();
    expect(/quillid: 2 more bounties on their leaders \(1 great ship destroyed so far\)/i.test(board), `the board should count towards the next Hive Queen: ${board.slice(-600)}`);
    expect(/nacre: 2 more bounties on their leaders\./i.test(board), 'the board should say how far off the Nacre are');
    const posted = panel.locator('.row.wanted.carrier', { hasText: 'Dreadnought' });
    await posted.waitFor();
    const text = await posted.innerText();
    expect(/korvath's anvil/i.test(text) && /11,000/.test(text) && /off cryon/i.test(text) && /behind her/i.test(text), `the Dreadnought should be posted with her bounty, her ground and how to fight her: ${text}`);
    await posted.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${shots}smoke-boss-board.png` });
    await tap('.float-action:has-text("Launch")');
    await until((s) => s.mode === 'flight' && s.departing, 'did not launch');
    await page.touchscreen.tap(420, 200);
    await until((s) => s.mode === 'flight' && !s.departing, 'the departure did not end');
    // Nobody out, for what follows.
    await page.evaluate(() => {
      const game = window.vg18;
      game.save.marksDown = { pirate: 0, quillid: 0, dreth: 0, nacre: 0 };
      game.save.missions = [];
    });
  });

  await step('buys a second ship, flies it, has one brought over and sells one', async () => {
    await page.evaluate(() => {
      const game = window.vg18;
      game.combat.clear();
      game.save.cargo = {};
      game.save.missions = [];
      game.debugCredits(60000);
      game.debugTeleport('meridia-orbital', 1500);
    });
    await until((s) => s.dockable === 'meridia-orbital', 'docking was not offered at the yard');
    await page.keyboard.press('KeyG');
    await until((s) => s.mode === 'docked', 'did not dock at the yard', 60_000);
    const before = await state();
    expect(before.frame === 'courier' && before.hangar.length === 0, `a pilot starts with one courier: ${before.frame} ${before.hangar}`);
    const radius = () => page.evaluate(() => window.vg18.player.model.geo.radius);
    const ownRadius = await radius();

    await tap('.tab[data-tab="hangar"]');
    const panel = page.locator('.overlay:not([hidden]) .panel-body');
    const forSale = (name) => panel.locator('.hangar-ship', { has: page.locator('button', { hasText: /^Buy$/ }) }).filter({ has: page.locator('.name', { hasText: new RegExp(`^${name}`) }) });
    // A stored ship that has been given a name carries its class as a tag beside it.
    const stored = (name) => panel.locator('.hangar-ship', { has: page.locator('button', { hasText: /^Sell/ }) }).filter({ has: page.locator('.name', { hasText: new RegExp(name, 'i') }) });
    expect((await panel.locator('.hangar-ship button', { hasText: /^Buy$/ }).count()) === 4, 'the yard should have four ships for sale');
    const pitch = await forSale('Freighter').innerText();
    expect(/Cargo \+26/.test(pitch) && /Agility .28%/.test(pitch) && /14,000/.test(pitch), `the freighter should say what it is before any money moves: ${pitch}`);

    // A look at it first: the ship outside the window changes, the pilot's own does not.
    await forSale('Freighter').locator('button', { hasText: 'View' }).tap();
    expect((await radius()) > ownRadius * 1.08, 'the freighter should be on show, and bigger');
    expect((await state()).frame === 'courier', 'looking is not buying');
    await page.screenshot({ path: `${shots}smoke-hangar.png` });
    await forSale('Freighter').locator('button', { hasText: 'Mine' }).tap();
    expect(Math.abs((await radius()) - ownRadius) < 0.01, 'the pilot\'s own ship should be back outside the window');

    // Bought: it waits in the hangar here. The courier is still the ship being flown.
    await forSale('Freighter').locator('button', { hasText: /^Buy$/ }).tap();
    await until((s) => s.hangar.length === 1, 'the freighter was not bought');
    let now = await state();
    expect(now.credits === before.credits - 14000 && now.hangar[0] === 'freighter@meridia-orbital' && now.frame === 'courier', `buying should put it in the hangar: ${JSON.stringify(now.hangar)} ${now.credits}`);

    // Out in the freighter: a deeper hold, a slower ship, and missiles came across.
    await stored('Freighter').locator('button', { hasText: /^Fly$/ }).tap();
    await until((s) => s.frame === 'freighter', 'the freighter was not taken out');
    now = await state();
    expect(now.hold === before.hold + 26 && now.topSpeed < before.topSpeed && now.missiles === before.missiles, `the freighter should carry more and fly slower: hold ${now.hold}, speed ${now.topSpeed}`);
    expect(now.hangar[0] === 'courier@meridia-orbital' && now.credits === before.credits - 14000, 'the courier should be left in its place, and changing ships should be free');
    expect((await radius()) > ownRadius * 1.08, 'the ship outside the window should be the freighter now');
    await tap('.float-action:has-text("Launch")');
    await until((s) => s.departing, 'the freighter did not leave the pad');
    await page.touchscreen.tap(420, 200);
    await until((s) => s.mode === 'flight' && !s.departing && s.frame === 'freighter', 'the freighter did not get away');

    // Back in with a full hold: the courier will not take it.
    await page.evaluate(() => {
      const game = window.vg18;
      game.save.cargo = { ore: 20 };
      game.debugTeleport('meridia-orbital', 1500);
    });
    await until((s) => s.dockable === 'meridia-orbital', 'docking was not offered the second time');
    await page.keyboard.press('KeyG');
    await until((s) => s.mode === 'docked', 'did not dock the second time', 60_000);
    await tap('.tab[data-tab="hangar"]');
    await stored('Courier').locator('button', { hasText: /^Fly$/ }).tap();
    await panel.locator('.hangar-note', { hasText: /hold takes \d+ and you are carrying 20/ }).waitFor({ timeout: 5_000 });
    expect((await state()).frame === 'freighter', 'a ship whose hold is too small should be refused');

    // A ship left somewhere else can be flown over, for a fee.
    const other = await page.evaluate(() => {
      const game = window.vg18;
      const id = game.stations.list.find((station) => station.def.id !== 'meridia-orbital').def.id;
      game.save.hangar[0].station = id;
      return id;
    });
    await tap('.tab[data-tab="log"]');
    await tap('.tab[data-tab="hangar"]');
    const away = await stored('Courier').innerText();
    expect(/\bAt /i.test(away) && !/^Fly$/im.test(away), `a ship kept elsewhere should say where, and not offer Fly: ${away}`);
    const fee = Number(/Bring here · ([\d,]+)/i.exec(away)?.[1].replace(/,/g, ''));
    expect(fee >= 150 && fee % 50 === 0, `the fee should be shown: ${away}`);
    const paying = await state();
    await stored('Courier').locator('button', { hasText: /^Bring here/ }).tap();
    await until((s) => s.hangar[0] === 'courier@meridia-orbital', `the courier was not brought over from ${other}`);
    expect((await state()).credits === paying.credits - fee, 'bringing a ship over should cost what it said');

    // With the hold emptied the courier goes out again, and the save has both.
    await page.evaluate(() => (window.vg18.save.cargo = {}));
    await stored('Courier').locator('button', { hasText: /^Fly$/ }).tap();
    await until((s) => s.frame === 'courier', 'the courier was not taken back out');
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('vg18.save')));
    expect(saved.ship.frame === 'courier' && saved.hangar.length === 1 && saved.hangar[0].ship.frame === 'freighter', `both ships should be in the save: ${JSON.stringify(saved.hangar.map((h) => h.ship.frame))}`);

    // Selling takes two taps, and pays what the second one says.
    const selling = await state();
    await stored('Freighter').locator('button', { hasText: /^Sell$/ }).tap();
    expect((await state()).hangar.length === 1, 'one tap should not sell a ship');
    const asking = await stored('Freighter').locator('button', { hasText: /^Sell for/ }).innerText();
    const value = Number(/([\d,]+)/.exec(asking)?.[1].replace(/,/g, ''));
    expect(value === 8400, `a freighter with no upgrades should fetch 60% of its price: ${asking}`);
    await stored('Freighter').locator('button', { hasText: /^Sell for/ }).tap();
    await until((s) => s.hangar.length === 0, 'the freighter was not sold');
    expect((await state()).credits === selling.credits + value, 'selling should pay what it said');

    await tap('.float-action:has-text("Launch")');
    await until((s) => s.departing, 'did not launch after the hangar');
    await page.touchscreen.tap(420, 200);
    await until((s) => s.mode === 'flight' && !s.departing, 'did not get away after the hangar');
    const after = await state();
    expect(after.frame === 'courier' && after.hold === before.hold && after.topSpeed === before.topSpeed, 'back in the courier, everything should be as it was');
  });

  await step('sees a shuttle out past the raiders, and carries a passenger who minds the bumps', async () => {
    // An empty hold and a clear contract list, so there is room for both.
    await page.evaluate(() => {
      const game = window.vg18;
      game.save.cargo = {};
      game.save.missions = [];
      game.debugTeleport('meridia-orbital', 1500);
    });
    await until((s) => s.dockable === 'meridia-orbital', 'docking was not offered');
    await page.keyboard.press('KeyG');
    await until((s) => s.mode === 'docked', 'did not dock to take the contracts', 60_000);
    const board = page.locator('.overlay:not([hidden]) .panel-body');
    await board.locator('.row', { hasText: 'Escort the' }).waitFor();
    expect(/Meet her at the lane's edge/.test(await board.locator('.row', { hasText: 'Escort the' }).innerText()), 'the escort should say where to meet the shuttle');
    await board.locator('.row', { hasText: 'Escort the' }).locator('.pill', { hasText: 'Accept' }).click();
    await board.locator('.row', { hasText: 'Passage to' }).locator('.pill', { hasText: 'Accept' }).click();
    const taken = await page.evaluate(() => window.vg18.save.missions.map((m) => ({ kind: m.kind, reward: m.reward, target: m.target, name: m.mark })));
    const escort = taken.find((m) => m.kind === 'escort');
    const passage = taken.find((m) => m.kind === 'passenger');
    expect(escort && passage, `both contracts should be held, not ${JSON.stringify(taken)}`);
    await tap('.float-action:has-text("Launch")');
    await until((s) => s.mode === 'flight' && !s.departing, 'did not launch');

    // The shuttle waits at the edge of the lanes until the pilot comes alongside.
    await until((s) => s.escort && s.escort.stage === 'waiting' && s.escort.name === escort.name, 'the shuttle is not waiting');
    await page.locator('.marker', { hasText: `${escort.name} · waiting` }).waitFor({ timeout: 5_000 }).catch(() => expect(false, 'the waiting shuttle should be marked'));
    expect((await state()).hostiles === 0, 'nothing should come for a shuttle that has not set off');
    const doneBefore = await page.evaluate(() => window.vg18.save.missionsDone);
    await page.evaluate(() => window.vg18.debugEscort(900));
    await until((s) => s.escort && s.escort.stage === 'under-way', 'the shuttle did not get under way');
    // Raiders come for the shuttle, not for the pilot.
    await until((s) => s.escort && s.escort.hunters >= 2, 'no raiders came for the shuttle', 30_000);
    await until((s) => s.escort && s.escort.hull < 1, 'the raiders never touched the shuttle', 40_000);
    await page.screenshot({ path: `${shots}smoke-escort.png` });
    await eventually(async () => /hull \d+%/.test(await page.locator('.missions').innerText()), 'the contract tracker should show the shuttle\'s hull');

    // The passenger feels a hit.
    expect((await state()).comfort[0] === 1, 'the passenger should start out content');
    await page.evaluate(() => window.vg18.debugDamage(60));
    await until((s) => s.comfort[0] < 0.9, 'the passenger did not mind being shot at');

    // See the raiders off, both waves, and the shuttle jumps.
    const creditsBefore = (await state()).credits;
    for (let i = 0; i < 90 && (await state()).escort; i++) {
      await page.evaluate(() => {
        const game = window.vg18;
        for (const enemy of [...game.combat.enemies]) if (game.combat.damageEnemy(enemy, 99_999, null, enemy.position)) game.combat.destroyEnemy(enemy);
      });
      await wait(1000);
    }
    const after = await state();
    expect(after.escort === null, 'the escort never ended');
    expect((await page.evaluate(() => window.vg18.save.missionsDone)) === doneBefore + 1, 'the shuttle should have got away and the contract been paid');
    expect(after.credits >= creditsBefore + escort.reward, `the escort should pay at least ${escort.reward}, not ${after.credits - creditsBefore}`);
    expect(!(await page.evaluate(() => window.vg18.save.missions.some((m) => m.kind === 'escort'))), 'the escort contract should be closed');

    // The passenger gets off where they were bound, and pays for the ride they had.
    await page.evaluate((id) => window.vg18.debugTeleport(id, 1500), passage.target);
    await until((s) => s.dockable === passage.target, 'docking was not offered where the passenger is bound');
    await page.keyboard.press('KeyG');
    await until((s) => s.mode === 'docked' && s.comfort.length === 0, 'the passenger did not get off', 60_000);
    // Read the fare from the station's own word: docking somewhere new pays for the discovery as well.
    const notes = await page.locator('.overlay:not([hidden]) .panel-body').innerText();
    const fare = notes.match(/Passage to .+, comfort (\d+)%\. Paid ([\d,]+) cr/);
    expect(fare, 'the station should say how the ride went and what it paid');
    const paid = Number(fare[2].replace(/,/g, ''));
    expect(Number(fare[1]) < 90 && paid < passage.reward && paid > passage.reward * 0.35, `a shaken passenger should pay less than the full ${passage.reward}, not ${paid} at comfort ${fare[1]}%`);
    await page.screenshot({ path: `${shots}smoke-passenger.png` });
    await tap('.float-action:has-text("Launch")');
    await until((s) => s.mode === 'flight' && !s.departing, 'did not launch again');
  });

  await step('turns on High quality: bright things glow, and nothing else changes', async () => {
    const mean = async () => {
      const [cell] = await page.evaluate(() => window.vg18.debugSample(1, 1));
      return (cell[0] + cell[1] + cell[2]) / 3;
    };
    const glError = () => page.evaluate(() => window.vg18.renderer.gl.getContext().getError());
    const setQuality = async (label) => {
      await tap('.btn-pause');
      await tap('.tile:has-text("Settings")');
      await tap(`.setting:has-text("Quality") button:has-text("${label}")`);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await until((s) => !s.paused && s.mode === 'flight', 'did not get back to flying');
      await wait(600);
    };
    // Out in the open, standing still with the engine idle, looking at the sun.
    const throttleWas = await page.evaluate(() => {
      const game = window.vg18;
      game.combat.clear();
      game.debugTeleport('meridia', 60000);
      const p = game.player.state;
      const to = p.position.clone().negate().normalize();
      p.quaternion.setFromUnitVectors(to.clone().set(0, 0, -1), to);
      p.forward.copy(to);
      p.velocity.set(0, 0, 0);
      game.cameraRig.reset(p);
      const was = game.input.flight.throttle;
      game.input.flight.throttle = 0;
      return was;
    });
    // The picture takes a moment to come to rest: the eye stops down with the sun in view, and the view
    // narrows as the ship slows. How long that takes depends on the machine, so wait for it, not for a clock.
    const atRest = async () => {
      let last = await mean();
      let calm = 0;
      for (let tries = 0; tries < 60 * PATIENCE; tries += 1) {
        await wait(400);
        const now = await mean();
        calm = Math.abs(now - last) < 0.04 ? calm + 1 : 0;
        last = now;
        if (calm >= 3) return now;
      }
      throw new Error(`the view never came to rest, so there is nothing steady to compare (${last.toFixed(2)})`);
    };
    expect((await state()).glow === false, 'glow should be off until High is chosen');
    await glError();
    const off = await atRest();
    const offAgain = await mean();
    expect(Math.abs(off - offAgain) < 0.3, `the view should be steady enough to compare (${off} then ${offAgain})`);

    await setQuality('High');
    expect((await state()).glow === true, 'High should switch the glow on');
    const on = await atRest();
    expect(on > off + 0.4, `the sun and the engine should glow: the frame should be a little brighter (${off.toFixed(2)} -> ${on.toFixed(2)})`);
    expect(on < off + 12, `the glow should be gentle, not a wash over everything (${off.toFixed(2)} -> ${on.toFixed(2)})`);
    expect((await glError()) === 0, 'drawing the glow raised a graphics error');
    await page.screenshot({ path: `${shots}smoke-glow.png` });
    // Still right after the picture changes size, and in the cockpit.
    await page.setViewportSize({ width: 740, height: 360 });
    await wait(500);
    expect((await glError()) === 0, 'the glow raised a graphics error after the screen changed size');
    await page.setViewportSize({ width: 844, height: 390 });
    await wait(500);
    const resized = await atRest();
    expect(Math.abs(resized - on) < 1.5, `the glow should look the same after the screen changed size and back (${on.toFixed(2)} -> ${resized.toFixed(2)})`);
    expect((await glError()) === 0, 'the glow raised a graphics error after the screen changed back');

    await setQuality('Auto');
    expect((await state()).glow === false, 'leaving High should switch the glow off');
    const back = await atRest();
    // (Nothing in view moves now, so the two pictures can be held to much less than the glow adds.)
    expect(Math.abs(back - off) < 0.5, `with the glow off the picture should be as it was (${off.toFixed(2)} -> ${back.toFixed(2)})`);
    expect(on > back + 0.4, `switching the glow off should take the glow away (${on.toFixed(2)} -> ${back.toFixed(2)})`);
    expect((await glError()) === 0, 'switching the glow off raised a graphics error');
    console.log(`      glow: off ${off.toFixed(2)}, on ${on.toFixed(2)}, resized ${resized.toFixed(2)}, off again ${back.toFixed(2)}`);
    await page.evaluate((was) => (window.vg18.input.flight.throttle = was), throttleWas);
  });

  await step('flies through the jump gate to Carrow, does business there, and comes home', async () => {
    const glError = () => page.evaluate(() => window.vg18.renderer.gl.getContext().getError());
    const chart = async () => {
      await page.keyboard.press('KeyM');
      await page.locator('.overlay:not([hidden]) .map-canvas').waitFor({ timeout: 10_000 });
      return {
        title: await page.locator('.overlay:not([hidden]) h2').innerText(),
        other: await page.locator('.overlay:not([hidden]) [aria-label^="Chart of"]').isVisible(),
        list: await page.locator('.overlay:not([hidden]) .map-list').innerText(),
      };
    };
    const closeChart = async () => {
      await tap('.overlay:not([hidden]) .map-foot .pill');
      await until((s) => s.mode === 'flight' && !s.paused, 'the map did not close');
    };
    const through = async (to, message) => {
      await page.evaluate(() => {
        const game = window.vg18;
        game.combat.clear();
        game.debugGate(500);
        game.input.setThrottle(1);
      });
      await until((s) => s.jump !== '', 'flying through the ring did not start a jump', 30_000);
      await until((s) => s.system === to && s.jump === '', message, 120_000);
      await page.evaluate(() => window.vg18.input.setThrottle(0));
    };
    await glError();
    await page.evaluate(() => {
      const game = window.vg18;
      game.combat.clear();
      game.debugTeleport('meridia', 60000);
    });
    const home = await state();
    expect(home.system === 'helion' && home.jump === '', `the game should start in Helion (${home.system})`);

    // Until something across the gate is known, there is one chart, and the gate is on it.
    let map = await chart();
    expect(/helion system/i.test(map.title), `the chart should be Helion's (${map.title})`);
    expect(!map.other, 'the other chart should not be offered before anything there is known');
    expect(/helion gate/i.test(map.list) && !/highmarket|carrow gate|sorrel/i.test(map.list), `Helion's chart should list its gate and nothing of Carrow: ${map.list}`);
    await closeChart();

    // Through the ring: white, then another sun.
    await through('carrow', 'the jump did not end in Carrow');
    const there = await state();
    expect(there.worlds > home.worlds, `Carrow's worlds should have been made on arrival (${home.worlds} -> ${there.worlds})`);
    expect(there.speed > 20 && there.speed <= 700, `the ship should come out still moving, and not too fast (${there.speed})`);
    expect(there.voice.said.includes('jump'), `the computer should call the jump: ${there.voice.said}`);
    const toasts = await page.locator('.toast').allInnerTexts();
    expect(toasts.some((text) => /carrow system/i.test(text)), `arriving should say where: ${toasts}`);
    await eventually(async () => (await page.locator('#ui > .jumpwhite').evaluate((node) => getComputedStyle(node).opacity)) === '0', 'the white of the jump should be gone');
    expect((await glError()) === 0, 'the jump raised a graphics error');
    await page.screenshot({ path: `${shots}smoke-carrow.png` });

    // Its own chart, and now a way back to Helion's.
    map = await chart();
    expect(/carrow system/i.test(map.title), `in Carrow the chart should be Carrow's (${map.title})`);
    expect(map.other, 'Helion\'s chart should be a tap away');
    expect(/gatewatch/i.test(map.list) && /highmarket/i.test(map.list) && !/meridia|dustport/i.test(map.list), `Carrow's chart should list Carrow's places only: ${map.list}`);
    await tap('.overlay:not([hidden]) [aria-label^="Chart of"]');
    await page.waitForFunction(() => /helion system/i.test(document.querySelector('.overlay:not([hidden]) h2')?.textContent ?? ''), null, { timeout: 5_000 });
    await closeChart();

    // A course home is flown by way of the gate.
    await page.evaluate(() => window.vg18.debugSetCourse('meridia-orbital'));
    await wait(400);
    const leg = await page.locator('#ui').innerText();
    expect(/carrow gate/i.test(leg), `a course to Helion should lead to the gate first: ${leg.replace(/\s+/g, ' ').slice(0, 200)}`);
    await page.evaluate(() => window.vg18.debugSetCourse(null));

    // Dock at Carrow's city: its own work, its own prices.
    await page.evaluate(() => window.vg18.debugTeleport('highmarket', 200));
    await page.locator('.btn-dock:not([hidden])').waitFor({ timeout: 20_000 });
    await tap('.btn-dock');
    await until((s) => s.mode === 'docked' && s.station === 'highmarket', 'did not dock at Highmarket', 60_000);
    await tap('.tab[data-tab="contracts"]');
    const board = await page.locator('.overlay:not([hidden]) .panel-body').innerText();
    expect(/stokehold|gatewatch/i.test(board), `Highmarket's board should offer work in Carrow: ${board.slice(0, 300)}`);
    expect(!/meridia orbital|dustport|skydock|ringside|coldharbor|anvil/i.test(board), `Highmarket's board should not send a pilot through the gate: ${board.slice(0, 600)}`);
    await tap('.tab[data-tab="market"]');
    const market = await page.locator('.overlay:not([hidden]) .panel-body').innerText();
    expect(/emberglass/i.test(market), `Carrow's market should sell emberglass: ${market.slice(0, 300)}`);
    await page.screenshot({ path: `${shots}smoke-carrow-market.png` });
    await tap('.float-action:has-text("Launch")');
    await until((s) => s.mode === 'flight' && s.departing, 'did not launch from Highmarket');
    await page.touchscreen.tap(420, 200);
    await until((s) => s.mode === 'flight' && !s.departing, 'the departure from Highmarket did not end');
    expect((await state()).system === 'carrow', 'launching from Highmarket should leave the ship in Carrow');

    // And home again: nothing is made twice.
    await through('helion', 'the jump home did not end in Helion');
    const back = await state();
    expect(back.worlds === there.worlds, `coming home should not make the worlds again (${there.worlds} -> ${back.worlds})`);
    expect((await glError()) === 0, 'the jump home raised a graphics error');
    map = await chart();
    expect(/helion system/i.test(map.title) && map.other, 'back home the chart should be Helion\'s, with Carrow\'s a tap away');
    await closeChart();
  });

  await step('held upright, is flown and fought with one thumb, and the menus still work', async () => {
    const UP = { width: 390, height: 844 };
    const glError = () => page.evaluate(() => window.vg18.renderer.gl.getContext().getError());
    await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugSetCourse(null); window.vg18.debugTeleport('meridia-orbital', 2600); });
    await page.setViewportSize(UP);
    await until((s) => s.oneThumb === true, 'turning the phone upright did not switch to one-thumb flying');
    await eventually(async () => await page.evaluate(() => document.documentElement.classList.contains('tall')), 'the page did not take its upright layout');
    expect((await page.locator('.rotate').count()) === 0, 'nothing should ask for the phone to be turned any more');
    await until((s) => s.mode === 'flight' && !s.paused && !s.departing, 'not flying after turning upright');
    await wait(400);

    // Everything the thumb needs is on screen, in the lower half, and nothing sits on anything else.
    const boxes = await page.evaluate(() => {
      const pick = (selector) => {
        const el = document.querySelector(selector);
        if (!el || el.hidden) return null;
        const r = el.getBoundingClientRect();
        return r.width > 0 && getComputedStyle(el).display !== 'none' ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
      };
      const named = { speed: '.throttle', fire: '.btn-fire', boost: '.btn-boost', brake: '.btn-brake', cruise: '.btn-cruise', pause: '.btn-pause', map: '.top-buttons [aria-label="System map"]', view: '.top-buttons [aria-label="Change view"]', ship: '.top-buttons [aria-label="Ship and upgrades"]' };
      const out = {};
      for (const [name, selector] of Object.entries(named)) out[name] = pick(selector);
      out.rollShown = [...document.querySelectorAll('.btn-roll')].some((el) => getComputedStyle(el).display !== 'none');
      return out;
    });
    expect(boxes.rollShown === false, 'the roll buttons need a second thumb: they should be away upright');
    const names = ['speed', 'fire', 'boost', 'brake', 'cruise', 'pause', 'map', 'view', 'ship'];
    for (const name of names) {
      const b = boxes[name];
      expect(b, `upright, the ${name} control is not on screen`);
      expect(b.x >= 0 && b.y >= 0 && b.x + b.w <= UP.width + 0.5 && b.y + b.h <= UP.height + 0.5, `upright, the ${name} control runs off the screen (${JSON.stringify(b)})`);
      expect(b.y >= UP.height * 0.5, `upright, the ${name} control is out of a thumb's reach (${JSON.stringify(b)})`);
      expect(name === 'speed' || Math.min(b.w, b.h) >= 34, `upright, the ${name} control is too small to hit (${JSON.stringify(b)})`);
    }
    for (let i = 0; i < names.length; i++) {
      for (let j = i + 1; j < names.length; j++) {
        const a = boxes[names[i]];
        const b = boxes[names[j]];
        const overlap = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1;
        expect(!overlap, `upright, ${names[i]} and ${names[j]} sit on each other`);
      }
    }
    // The ship flies in the upper part, clear of the thumb.
    const framing = await page.evaluate(() => ({ lift: window.vg18.renderer.lift, fov: window.vg18.renderer.camera.fov }));
    expect(framing.lift > 0.1 && framing.fov > 85, `upright, the view should be lifted and opened up (${JSON.stringify(framing)})`);

    // Steering: one thumb dragged in the lower half.
    const cdp = await context.newCDPSession(page);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    const before = (await state()).forward;
    await touch('touchStart', 230, 640);
    for (let i = 1; i <= 8; i++) {
      await touch('touchMove', 230 + i * 6, 640);
      await wait(20);
    }
    const turn = (a, b) => Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])));
    let turned = 0;
    for (const start = Date.now(); turned < 0.5 && Date.now() - start < 12_000 * PATIENCE; ) {
      await wait(200);
      turned = turn(before, (await state()).forward);
    }
    await touch('touchEnd', 278, 640);
    expect(turned >= 0.5, `a thumb dragged in the lower half should steer the ship (turned ${turned.toFixed(2)} rad)`);

    // Speed is set on the strip and left; one tap on Boost burns by itself and then stops.
    const strip = boxes.speed;
    const sx = strip.x + strip.w / 2;
    await touch('touchStart', sx, strip.y + strip.h - 8);
    for (let i = 1; i <= 10; i++) {
      await touch('touchMove', sx, strip.y + strip.h - 8 - ((strip.h - 12) * i) / 10);
      await wait(20);
    }
    await touch('touchEnd', sx, strip.y + 4);
    await eventually(async () => (await page.evaluate(() => window.vg18.input.flight.throttle)) > 0.95, 'sliding the strip to the top did not set full speed');
    const cruiseSpeed = await page.evaluate(() => window.vg18.player.stats.maxSpeed);
    await until((s) => s.speed > cruiseSpeed * 0.9, 'the ship did not come up to speed');
    await tap('.btn-boost');
    await until((s) => s.taps.burn > 0, 'a tap on Boost did not start a burn');
    await until((s) => s.speed > cruiseSpeed * 1.25, 'one tap on Boost should take the ship well past its top speed');
    await until((s) => s.taps.burn === 0, 'the burn never ended by itself', 15_000);

    // Brake stays on until it is tapped again.
    await tap('.btn-brake');
    await until((s) => s.taps.braking === true, 'a tap on Brake did not put it on');
    await until((s) => s.speed < 40, 'the brake, left on, should stop the ship');
    expect((await state()).taps.braking === true, 'the brake should stay on until it is tapped again');
    await page.screenshot({ path: `${shots}smoke-upright.png` });
    await tap('.btn-brake');
    await until((s) => s.taps.braking === false, 'a second tap on Brake did not let it go');

    // The guns look after themselves: a raider ahead is shot down with no finger on Fire.
    await page.evaluate(() => { window.vg18.debugTeleport('shards-a', 0); window.vg18.combat.clear(); });
    await wait(500);
    await page.evaluate(() => window.vg18.debugSpawn(1, 'pirate', 0, 500));
    let lit = false;
    let left = 1;
    for (const start = Date.now(); left > 0 && Date.now() - start < 60_000 * PATIENCE; ) {
      await page.evaluate(() => { const game = window.vg18; if (game.player.hull < 60) game.player.hull = 100; game.debugAim(); });
      await wait(120);
      const now = await page.evaluate(() => ({ left: window.vg18.combat.hostileCount, lit: document.querySelector('.auto-chip')?.classList.contains('firing') === true, shown: document.querySelector('.auto-chip')?.hidden === false }));
      lit ||= now.lit && now.shown;
      left = now.left;
    }
    expect(lit, 'with a hostile under the nose the auto-fire note should light');
    expect(left === 0, 'the guns should have shot the raider down by themselves');
    await page.screenshot({ path: `${shots}smoke-upright-fight.png` });
    await page.evaluate(() => window.vg18.combat.clear());

    // Pause sits under the thumb, and the tap that opens it must not fall through to what comes up beneath.
    await tap('.btn-pause');
    await until((s) => s.paused === true, 'Pause did not pause upright');
    await wait(700);
    expect((await state()).mode === 'flight', 'the tap on Pause went through to Save and quit');
    const sheet = await page.locator('.overlay:not([hidden]) .panel').first().boundingBox();
    expect(sheet && sheet.x >= 0 && sheet.x + sheet.width <= UP.width + 0.5 && sheet.y + sheet.height <= UP.height + 0.5, `the pause sheet does not fit an upright screen (${JSON.stringify(sheet)})`);
    await page.screenshot({ path: `${shots}smoke-upright-pause.png` });
    await tap('.overlay:not([hidden]) .pill.primary');
    await until((s) => s.paused === false, 'Resume did not resume upright');

    // The map: the chart above, the list of places below, and the way back at the bottom.
    await tap('.top-buttons [aria-label="System map"]');
    await eventually(async () => await page.locator('.map-list').isVisible(), 'the map did not open upright');
    const chartBox = await page.locator('.map-chart').boundingBox();
    const listBox = await page.locator('.map-side').boundingBox();
    expect(chartBox && listBox && chartBox.height > 250 && listBox.y >= chartBox.y + chartBox.height - 1 && listBox.width > 300, `upright, the list of places should run under the chart (${JSON.stringify({ chartBox, listBox })})`);
    await page.screenshot({ path: `${shots}smoke-upright-map.png` });
    await tap('.map-foot .pill.primary');
    await until((s) => s.mode === 'flight' && !s.paused, 'the map did not close upright');

    // And on its side again it is the two-thumb game it was.
    await page.setViewportSize({ width: 844, height: 390 });
    await until((s) => s.oneThumb === false, 'turning the phone back did not restore two-thumb flying');
    await eventually(async () => await page.evaluate(() => !document.documentElement.classList.contains('tall')), 'the page kept its upright layout');
    const wide = await page.evaluate(() => {
      const r = document.querySelector('.btn-fire').getBoundingClientRect();
      return { fire: r.left + r.width / 2, lift: window.vg18.renderer.lift, fov: window.vg18.renderer.camera.fov, taps: window.vg18.debugState().taps };
    });
    expect(wide.fire > 844 * 0.7 && wide.lift === 0 && wide.fov < 85, `on its side the game should be as it was (${JSON.stringify(wide)})`);
    expect(wide.taps.burn === 0 && wide.taps.braking === false, 'nothing a tap left running should outlast turning the phone');
    expect((await glError()) === 0, 'turning the phone raised a graphics error');
  });

  await step('flies for the League: scouts a sector, builds a hold in it, breaks the gang, and then has to keep it', async () => {
    const story = () => page.evaluate(() => window.vg18.debugStory());
    const untilStory = async (predicate, message, timeout = 30_000) => {
      const start = Date.now();
      for (;;) {
        const s = await story();
        if (predicate(s)) return s;
        if (Date.now() - start > timeout * PATIENCE) throw new Error(`${message} (${JSON.stringify({ sector: s.sectors.trojans, run: s.run, objective: s.objective, radio: s.radio })})`);
        await wait(150);
      }
    };
    const dock = async (where) => {
      await page.locator('.btn-dock').waitFor({ state: 'visible', timeout: 10_000 * PATIENCE }).catch(() => expect(false, `no berth was offered at ${where}`));
      await tap('.btn-dock');
      await until((s) => s.mode === 'docked', `did not dock at ${where}`, 60_000);
    };
    const launch = async () => {
      await tap('.float-action:has-text("Launch")');
      await until((s) => s.mode === 'flight' && s.departing, 'did not launch');
      await page.touchscreen.tap(420, 150);
      await until((s) => s.mode === 'flight' && !s.departing, 'the departure did not end');
    };
    const text = (selector) => page.evaluate((sel) => document.querySelector(sel)?.textContent ?? '', selector);

    // Nothing of it until the pilot signs on, which is done at a station.
    const fresh = await story();
    expect(fresh.joined === false && fresh.objective === null && fresh.targets.length === 0, `the League should ask nothing of a pilot who has not signed on: ${JSON.stringify(fresh)}`);
    expect(fresh.holds.length === 1 && fresh.holds[0].shut === true && fresh.holds[0].name === 'Old survey outpost', `the rock should be nobody's yet: ${JSON.stringify(fresh.holds)}`);
    await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugSetCourse(null); window.vg18.debugTeleport('meridia-orbital', 400); });
    await dock('Meridia Orbital');
    await eventually(async () => (await text('.overlay.clear .panel.left .panel-body')).includes('League of Free Stations is asking for pilots'), 'the notice board should say the League is hiring');
    await tap('.tab[data-tab="league"]');
    await eventually(async () => (await page.locator('button[data-act="join"]').count()) === 1, 'the League tab should offer to sign the pilot on');
    await tap('button[data-act="join"]');
    const joined = await untilStory((s) => s.joined, 'signing on did nothing');
    expect(joined.objective?.title === 'Eyes on the Trojans' && joined.targets[0]?.label === 'Listening point 1', `the first job should be the scouting: ${JSON.stringify(joined.objective)}`);
    await eventually(async () => (await text('.overlay.clear .panel.left .panel-body')).includes('Held by the Blackwake gang') && (await text('.overlay.clear .panel.left .panel-body')).includes('Break the Tallyman'), 'the League tab should lay out the sector and its five missions');
    await page.screenshot({ path: `${shots}smoke-league.png` });
    await launch();
    // What was said in port is heard on the way out.
    await untilStory((s) => s.radio.startsWith('Cmdr Okafor: '), 'nobody came on the radio after launch', 10_000);
    await eventually(async () => await page.locator('.radio').isVisible(), 'the radio card is not on screen');

    // Scout: hold at each listening point until it is scanned.
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugStoryGo(500); });
      await untilStory((s) => s.sectors.trojans.stage > 0 || s.sectors.trojans.step > i, `listening point ${i + 1} was not scanned`, 20_000);
    }
    const scouted = await story();
    expect(scouted.sectors.trojans.stage === 1 && scouted.heat > 0, `scouting should lead to the hold, and be noticed: ${JSON.stringify(scouted.sectors.trojans)}`);
    const paid = await state();

    // The hold: shut until its lookouts are driven off, then a berth and nothing more until it is paid for.
    await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugStoryGo(900); });
    await wait(600);
    expect(await page.locator('.btn-dock').isHidden(), 'a rock still in the gang\'s hands should not offer a berth');
    await untilStory((s) => s.run.scene === 'lookouts' && s.run.left === 3, 'the lookouts never came out');
    expect((await story()).quiet === true, 'no chance meetings should be laid on top of the story\'s own fight');
    expect((await page.evaluate(() => window.vg18.debugStoryKill(3))) === 3, 'three lookouts should have been there to shoot down');
    const cleared = await untilStory((s) => s.sectors.trojans.step === 1, 'the rock was not counted as cleared');
    expect(cleared.holds[0].shut === false && cleared.holds[0].lively === false, `a cleared rock should open, and still be a ruin: ${JSON.stringify(cleared.holds)}`);
    await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugStoryGo(900); });
    await dock('the old outpost');
    await eventually(async () => (await text('.overlay.clear .panel.left .panel-head h2')) === 'Old survey outpost', 'the ruin should go by its own name');
    expect(await page.locator('.tab[data-tab="market"]').isHidden() && await page.locator('.tab[data-tab="upgrades"]').isHidden() && await page.locator('.tab[data-tab="league"]').isVisible(), 'a ruin has no market and no workshop');
    // Not without the ore.
    await page.evaluate(() => { window.vg18.debugCredits(5000); window.vg18.debugStorySet({ ore: 0 }); });
    await tap('.tab[data-tab="log"]');
    await tap('.tab[data-tab="league"]');
    await eventually(async () => await page.locator('button[data-act="build"]').isDisabled(), 'the hold should not be built without ore');
    await page.evaluate(() => window.vg18.debugStorySet({ ore: 5 }));
    await tap('.tab[data-tab="log"]');
    await tap('.tab[data-tab="league"]');
    const before = await state();
    await tap('button[data-act="build"]');
    const built = await untilStory((s) => s.sectors.trojans.hold === 2, 'paying for the hold did not build it');
    const after = await state();
    expect(after.credits === before.credits - 2000 && built.ore === 1, `the hold should cost 2,000 credits and 4 ore (${before.credits} -> ${after.credits}, ore ${built.ore})`);
    expect(built.holds[0].name === 'Trojan Hold' && built.holds[0].lively === true && built.station === 'trojan-hold', `the rock should be the pilot's own port now: ${JSON.stringify(built.holds)}`);
    await eventually(async () => (await text('.overlay.clear .panel.left .panel-head h2')) === 'Trojan Hold' && await page.locator('.tab[data-tab="upgrades"]').isVisible(), 'the built hold should take its name and open its workshop');
    await page.screenshot({ path: `${shots}smoke-hold.png` });
    // The game is kept: a pilot who closes it here wakes here.
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('vg18.save') ?? '{}'));
    expect(kept.station === 'trojan-hold' && kept.story?.sectors?.trojans?.hold === 2, 'the hold should be written into the saved game');
    await launch();

    // Sabotage: each tender is moored with two guards; it is the tender that counts.
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugStoryGo(1500); });
      const out = await untilStory((s) => s.run.scene === `tender${i}` && s.run.left === 3, `tender ${i + 1} and her guards never showed`);
      expect(out.targets[0].label === 'Fuel tender', 'the tender should be marked');
      if (i === 0) {
        const moored = await page.evaluate(() => { const tender = window.vg18.combat.enemies.find((enemy) => enemy.name === 'Fuel tender'); return tender ? { speed: tender.stats.maxSpeed, moving: tender.state.velocity.length() } : null; });
        expect(moored && moored.speed === 0 && moored.moving < 1, `a moored tender should stay moored: ${JSON.stringify(moored)}`);
      }
      expect((await page.evaluate(() => window.vg18.debugStoryKill(1))) === 1, 'the tender was not there to burn');
      await untilStory((s) => s.sectors.trojans.stage === 3 || s.sectors.trojans.step === i + 1, `tender ${i + 1} burning was not counted`);
    }
    const starved = await story();
    expect(starved.sectors.trojans.stage === 3 && starved.hunters.includes('harrow'), `burning the fuel should bring on the rescue and a hunter: ${JSON.stringify(starved.hunters)}`);

    // The hunter the Tallyman pays finds the pilot in open space, a long way from the field.
    await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugStorySet({ hunterAt: 0 }); window.vg18.debugTeleport('ringside', 30000); });
    const tailed = await untilStory((s) => s.run.hunter === 'Cass Harrow', 'the named hunter never came', 20_000);
    expect(tailed.sectors.trojans.stage === 3, 'being hunted should not disturb the mission in hand');
    const purse = (await state()).credits;
    expect((await page.evaluate(() => window.vg18.debugStoryKill(1))) === 1, 'the hunter was not there to shoot down');
    const rid = await untilStory((s) => s.huntersDown.includes('harrow'), 'the hunter was not recorded as brought down');
    expect((await state()).credits === purse + 1800 && rid.hunters.length === 0, 'the League should pay 1,800 for Cass Harrow');

    // Rescue: reach her, hold off two wings, and see her home down the cleared lane.
    await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugStorySet({ hunterAt: 1e9 }); window.vg18.debugStoryGo(900); });
    const found = await untilStory((s) => s.sectors.trojans.stage === 3 && s.sectors.trojans.step === 1, 'reaching Vale did not start the rescue');
    // The Trojans are pirate ground, and a wing that met the pilot on the way in is still about. This pilot does not shoot back,
    // so whatever is not the story's own is waved off: the gang's ordinary wings have steps of their own.
    const sweep = () => page.evaluate(() => {
      const game = window.vg18;
      const cast = new Set(game.storyRun.debugShips());
      for (const enemy of [...game.combat.enemies]) if (!cast.has(enemy)) game.combat.removeEnemy(enemy);
    });
    await sweep();
    expect((await story()).quiet === true, 'no new wing should arrive by chance while Vale is out');
    expect(found.run.ward > 0.9 && found.targets[0].label.startsWith('Suri Vale'), `Vale's ship should be out and marked: ${JSON.stringify(found.targets)}`);
    for (const wave of [2, 3]) {
      await untilStory((s) => s.run.scene === 'rescue' && s.run.left === wave, `a wing of ${wave} never came for Vale`, 20_000);
      const hunting = await page.evaluate(() => window.vg18.combat.enemies.filter((enemy) => enemy.huntsWard).length);
      expect(hunting === wave, `the wing should be after Vale, not the pilot (${hunting} of ${wave})`);
      await page.evaluate(() => window.vg18.debugStoryKill(9));
    }
    await untilStory((s) => s.sectors.trojans.step === 2, 'Vale never got under way', 20_000);
    // The pilot keeps station on her, inside the lane the survey crews cut through the rock, and shoots down the wing that meets her.
    let met = false;
    const home = await (async () => {
      const start = Date.now();
      for (;;) {
        const s = await story();
        if (s.sectors.trojans.stage !== 3) return s;
        if (s.sectors.trojans.step !== 2) throw new Error(`Vale was lost on the way home: ${JSON.stringify({ sector: s.sectors.trojans, mode: (await state()).mode })}`);
        if (Date.now() - start > 120_000 * PATIENCE) throw new Error(`Vale never reached the hold: ${JSON.stringify(s.run)}`);
        if (s.run.scene === 'rescue' && s.run.ships === 2) met = true;
        await sweep();
        await page.evaluate(() => { window.vg18.debugStoryGo(60); window.vg18.debugStoryKill(9); });
        await wait(300);
      }
    })();
    expect(met, 'no wing met Vale on her way home');
    expect((await state()).mode === 'flight', 'the lane home should be clear of rock for a pilot who stays beside her');
    expect(home.sectors.trojans.stage === 4 && home.run.ward === 0 && home.hunters.includes('nine'), `bringing her home should lead to the assault: ${JSON.stringify(home.sectors.trojans)}`);

    // The assault: his screen, then the man himself, and the sector is free.
    await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugStoryGo(3500); });
    await untilStory((s) => s.run.scene === 'screen' && s.run.left === 4, 'the Tallyman\'s screen never came out');
    await page.evaluate(() => window.vg18.debugStoryKill(9));
    await untilStory((s) => s.run.scene === 'boss' && s.run.left === 1, 'the Tallyman never came out himself');
    const flagship = await page.evaluate(() => { const boss = window.vg18.combat.enemies.find((enemy) => enemy.name === 'The Tallyman'); return boss ? boss.def.kind : null; });
    expect(flagship === 'carrier', `the Tallyman should fly a carrier, not ${flagship}`);
    const rich = (await state()).credits;
    await page.evaluate(() => window.vg18.debugStoryKill(1));
    const free = await untilStory((s) => s.sectors.trojans.free === true, 'destroying the Tallyman did not free the sector');
    expect((await state()).credits >= rich + 6000 && free.objective === null && free.sectors.trojans.raidAt > free.playTime, `freeing the sector should pay, and set a raid for later: ${JSON.stringify(free.sectors.trojans)}`);
    await page.evaluate(() => window.vg18.combat.clear());
    expect((await story()).quiet === true, 'a freed sector should be quiet to fly in');

    // The chart shows whose ground it is.
    await page.keyboard.press('KeyM');
    await eventually(async () => await page.locator('.map-wrap').isVisible(), 'the map did not open');
    const drawn = await page.evaluate(() => window.vg18.map.state.sectors.filter((sector) => sector.note).map((sector) => `${sector.name}:${sector.standing}:${sector.note}`));
    expect(drawn.length === 1 && drawn[0] === 'Tempest Trojans:free:Free', `the chart should show the Trojans as free: ${drawn}`);
    await page.keyboard.press('KeyM');
    await until((s) => s.mode === 'flight' && !s.paused, 'the map did not close');

    // Keeping it: a raid falls due, the pilot is told, and breaking it pays. A patrol bought first thins the raid.
    await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugTeleport('trojan-hold', 500); });
    await dock('Trojan Hold');
    await eventually(async () => (await text('.overlay.clear .panel.left .panel-body')).includes('Garrison') && (await text('.overlay.clear .panel.left .panel-body')).includes('Fortress'), 'a freed sector should be offered its defences');
    await page.evaluate(() => window.vg18.debugCredits(8000));
    await tap('.tab[data-tab="log"]');
    await tap('.tab[data-tab="league"]');
    const wealth = (await state()).credits;
    await tap('button[data-act="defence"]');
    const guarded = await untilStory((s) => s.sectors.trojans.defence === 1, 'the patrol was not bought');
    expect((await state()).credits === wealth - 8000, 'a patrol should cost 8,000');
    expect(guarded.heat < free.heat, 'a berth at the pilot\'s own hold should cool the heat');
    await page.screenshot({ path: `${shots}smoke-defence.png` });
    await launch();
    await page.evaluate(() => { const s = window.vg18.debugStory(); window.vg18.debugStorySet({ raidAt: s.playTime + 0.5 }); });
    const raided = await untilStory((s) => s.sectors.trojans.raid > 0, 'the raid never began', 15_000);
    expect(raided.objective?.urgent === true && raided.targets[0]?.label.startsWith('Raid'), `a raid should be put in front of the pilot: ${JSON.stringify(raided.objective)}`);
    // The garrison is not bought, so it is the pilot's to answer; the patrol has taken one ship off it.
    const size = Math.max(2, 2 + raided.sectors.trojans.raidStrength - 1);
    await untilStory((s) => s.run.scene === 'raid' && s.run.left === size, `the raiders (${size} of them) never showed`);
    const bank = (await state()).credits;
    await page.evaluate(() => window.vg18.debugStoryKill(9));
    const held = await untilStory((s) => s.sectors.trojans.raid === 0, 'the raid was not broken');
    expect(held.sectors.trojans.free === true && (await state()).credits >= bank + 800 && held.sectors.trojans.raidAt > held.playTime, `breaking the raid should keep the sector, pay, and set the next: ${JSON.stringify(held.sectors.trojans)}`);

    // One nobody answers takes the sector back; only the last fight need be won again, and the patrol is kept.
    await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugStorySet({ raid: 0.4 }); window.vg18.debugTeleport('ringside', 30000); });
    const fallen = await untilStory((s) => s.sectors.trojans.free === false, 'the sector never fell', 15_000);
    expect(fallen.sectors.trojans.lost === 1 && fallen.sectors.trojans.stage === 4 && fallen.sectors.trojans.defence === 1 && fallen.sectors.trojans.hold === 2, `a fallen sector should want only its last fight again: ${JSON.stringify(fallen.sectors.trojans)}`);
    expect(fallen.objective?.title === 'Break the Tallyman', 'the pilot should be sent back to Blackwake');
    await page.evaluate(() => { window.vg18.combat.clear(); window.vg18.debugStorySet({ hunters: [], heat: 0, hunterAt: 1e9 }); window.vg18.debugSetCourse(null); window.vg18.debugTeleport('meridia', 30000); });
    expect(paid.credits > 0 && (await page.evaluate(() => window.vg18.renderer.gl.getContext().getError())) === 0, 'the story raised a graphics error');
  });

  await step('loses the ship in a proper explosion and is issued a replacement', async () => {
    await page.evaluate(() => window.vg18.debugDamage(99_999));
    await until((s) => s.mode === 'dead', 'the ship survived');
    // First it tumbles and burns; then it goes up and throws wreckage.
    const start = Date.now();
    let fx = await page.evaluate(() => window.vg18.debugFx());
    while (fx.shards < 20 && Date.now() - start < 15_000) {
      await wait(100);
      fx = await page.evaluate(() => window.vg18.debugFx());
    }
    expect(fx.shards >= 20 && fx.particles > 40, `no wreckage after the ship went up (${JSON.stringify(fx)})`);
    await page.screenshot({ path: `${shots}smoke-explosion.png` });
    await page.locator('.overlay .pill.primary').first().waitFor({ timeout: 30_000 });
    await tap('.overlay .pill.primary');
    await until((s) => s.mode === 'docked' && s.hull === 100, 'no replacement ship was issued');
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
    await eventually(async () => (await page.locator('.title .pill.primary').textContent()) === 'Continue', 'save was not offered after reload');
  });

  const fatal = errors.filter((text, index) => index < onlineErrors || text.startsWith('uncaught'));
  if (fatal.length) throw new Error(`browser reported errors:\n  ${fatal.join('\n  ')}`);
  if (failures.length) throw new Error(failures.join('\n        '));
  console.log('\nSmoke test passed.');
} catch (error) {
  failed = true;
  console.error(`\nFAILED  ${error.message}`);
} finally {
  await browser?.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
