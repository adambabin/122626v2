# VG18

A spaceflight game for iPhone, played in landscape straight from Safari (or from
the Home Screen as a full-screen app). Fly a customisable ship around the Helion
system: ten planets and seven moons, six stations, five asteroid fields, shuttle
traffic, pirates, three alien factions, race courses and a handful of stranger things to find.

Everything you see and hear is generated in code at load time — there are no
image, model or audio files — so the whole game is a download of a few hundred
kilobytes and works offline once opened.

## Play

Once deployed (see below): open `https://adambabin.github.io/122626v2/` in
Safari on the iPhone and tap **Launch**. Hold the phone either way: on its
side for two thumbs, upright for one.
For full screen, tap **Share → Add to Home Screen** and start it from the icon.

**Upright, with one thumb.** Turn the phone upright and the game follows: the
view opens out, the ship sits a little above the middle, and every control
moves into the lower half. Drag anywhere there to steer. The guns fire by
themselves while the nose is on a hostile (Settings → Auto-fire). Boost and
fire are taps that run for a few seconds, brake is tap on, tap off, and the
speed strip, ship, view, map and pause are all within the thumb's reach.
Turn the phone back and everything is where it was.

The table below is the layout on its side.

| Control | What it does |
| --- | --- |
| Left thumb (drag anywhere on the left) | Steer. Pull down to climb; "Invert pitch" in Settings flips it. |
| Strip on the far left | Set speed |
| Fire, boost, brake (bottom right) | Lasers; afterburner (uses power); retro-thrust |
| Missile, target (above them) | Only on screen while hostiles are near. Homing missile at the locked target; cycle targets. |
| Cruise (bottom centre) | Cruise drive for crossing the system. Set a course on the map and it steers itself and drops out on arrival. |
| Dock | Appears anywhere near a station (about 4 km). One tap and the autopilot flies the ship round to the port and in; brake cancels. Touching a station gently docks too. |
| Ship (top right) | Your ship: parts, upgrades and paint, without docking. Every part and upgrade shows what it would change before you pay. The Log tab keeps places found, factions met and how to fight them, and a medals wall for the race courses. Repairs, missiles and trading stay station services. |
| View | Chase, wide, or the cockpit, where the readouts move onto the dashboard |
| Map | System map. Close it with the cross, "Back to flight", or by setting a course. |
| Pause | Resume with the big button, the cross, or a tap outside the sheet |

The screen stays as empty as it can: gauges show while they are changing, the
scope while hostiles are near, the course while one is set. **Settings → Flight
display → Full** keeps everything up, and adds the flight-assist button.

Settings also offers **tilt steering** (hold the phone like a wheel), steering
sensitivity, optional roll buttons, a **left-handed layout** (steering and
speed under the right thumb, weapons under the left), **aim help** (off,
normal or strong), graphics quality, a **battery saver** that draws 30 frames
a second, volume and a sound test.
A **game controller** works alongside the touch controls (Xbox, PlayStation
or MFi, paired over Bluetooth): left stick steers, right stick rolls and sets
speed, right trigger fires, left trigger brakes, A boost, B missile, click a stick for a flare, X target,
Y view, left bumper cruise, right bumper dock, Back map, Start pause or close.
Menus are worked by touch.

A keyboard works too, for testing on a computer: WASD/arrows steer, R/F
throttle, Shift boost, X brake, Space fire, B missile, Z flare, J cruise, T target,
C view, M map, U ship, G dock, V flight assist, Esc pause — and Esc again
backs out of whatever is open.

What there is to do:

- **Learn by doing** — flight school is eleven short lessons that take a new pilot through the game in order: steer, boost, dock, buy, take a contract, cruise, sell somewhere else, refit, mine, fight, race. Each is passed by doing the thing once, never by waiting, and pays a little; finishing pays a purse. The lesson in hand shows for a few seconds in flight with the buttons drawn in, sits at the top of the station and ship screens, and is on the pause sheet, where it can be skipped. Settings can start it again.
- **Explore** — every planet, moon, station, field and landmark pays a discovery bonus the first time you reach it.
- **Fly for the League** — the outer lanes belong to gangs and worse, and the League of Free Stations is hiring pilots to take them back a sector at a time. Sign on at any station's **League** tab. The first sector is the Tempest Trojans, held by the Blackwake gang, and it is won in five written missions: scout the field, clear an old survey outpost and pay to build a **hold** in it (your own port in enemy ground: a berth, repairs, a workshop, and a place to wake up), burn the gang's fuel tenders, bring a downed League pilot home through the rocks, and break the gang's captain at his hideout. Named contacts brief you by radio as you fly. A freed sector is quiet to cross, and is drawn on the map in green; held ground is ringed in red. The gang raids what it has lost: answer the raid in time and it pays, ignore it and the sector falls, though only the last fight has to be won again. Defences bought at the hold (a patrol, a garrison, a fortress) give more time, then beat off ordinary raids without you, then end the worry for good. Hurting the gangs raises your **heat**, and at high heat bounty hunters come looking for you in open space, two of them by name; heat cools as you fly, faster in port, fastest at your own hold, and can be paid off.
- **Trade and take contracts** — each station has its own market and a contract board (freight, timed courier runs, bounties, surveys).
- **Fight** — four factions hold their own ground, each with its own ships and its own way of fighting:
  - **Pirates** in the rock fields: human raiders in patched-up ships that make slashing passes.
  - **Quillid** in the Graveyard and around Viridia: a hive. Needles are fast and fragile; a Broodmother keeps launching more until she is killed.
  - **Dreth** around Cryon and Amberon: armoured warships. Their bow plating turns fire from ahead, a Lancer's charged shot is announced by a glow, and a Bulwark throws slow heavy shells.
  - **Nacre** at Nyx, the Obelisk and the Lantern: living crystal. Shards jump when hit; a Prism drains weapon power and shields with a beam.

  Each faction's leaders are hunted through bounty contracts. Nobody attacks near a station, or a ship passing through at cruise.

  Damage shows. A hull below 60 % sparks, below 35 % it vents gas, and below 15 % it burns and its engines stutter. The same is true of every enemy, so a kill can be read before it happens.
- **More than one ship** — every station's new Hangar tab sells four hull classes. The **Courier** is the all-rounder every pilot starts in; the **Freighter** has 26 more cargo and 45% more hull but turns and accelerates like one; the **Racer** is 20% faster with 35% more thrust, thin-skinned and nearly holdless; the **Interceptor** turns tighter, hits 22% harder and carries bigger shields and capacitors. Each looks its part (the airframe stretches whatever parts are fitted, and adds its own cargo pods, strakes or gun pylons), and "View" puts one outside the window before any money moves. A pilot can own six. Each ship keeps its own parts, paint, name, upgrades, guns and hull damage; parts and guns once bought fit any of them. Cargo, missiles and contracts go across with the pilot, so a ship whose hold is too small for what is aboard is refused. A stored ship waits at the station it was left at: fly it from there, have it brought over for a fee by distance, or sell it (two taps) for 60% of the airframe and half of what was spent upgrading it.
- **The pirates' carrier** — bring down three wanted pirates and the pirates send their carrier out after you: a capital ship the size of a small station, turrets on every side, a deck full of raiders, plated everywhere but the engines. Get astern of her to hurt her. At 60% hull she launches everything; at 25% she runs for the jump and you have seventy seconds to finish her. If she gets away she pays nothing and comes back whole. Each one destroyed brings a bigger prize and a tougher successor.
- **Glow, if the phone can afford it** — with Quality set to High, anything bright enough spills a soft halo over what is next to it: the sun, engine flames, weapons fire, explosions, running lights. It is worked out from the finished frame at a quarter of the screen's size and smaller, and favours real light sources over white surfaces, so a sunlit hull or cloud barely changes. It costs a copy of the screen and one more full-screen draw each frame, which has not been measured on an iPhone, so it is off on Auto, Low and Medium.
- **A second system through the jump gate** — out past Cryon, on the chart from the start, hangs the Helion Gate: a lit ring a third of a kilometre across. Fly through it (or set a course to anywhere on the far side and the cruise drive takes you to it) and the screen goes white, and you come out under another sun. Carrow is an orange star with six worlds of its own (a lava world, a copper-sea homeworld, a banded giant, a ringed violet one and two moons), three stations, two asteroid fields and three things to find. Everything there is lit by its light. It is a harder place and a richer one: its pirates fly heavy ships from the first, its contract boards stay inside the system and pay half as much again, what it has to bring in through the gate is dear and what it smelts is cheap, and emberglass, which is made nowhere else, is the best cargo in the game to carry home. The map shows one system at a time, with a button to turn to the other once you have found something there; the logbook, the hangar's ferry fee and the trade tips all know about the gate. The first jump makes Carrow's worlds behind the white, so it takes a moment longer than the ones after it.
- **Put the controls where your thumbs are** — Settings → Controls → Touch controls → Arrange shows every button at once, including the ones that normally only appear when needed. Drag one to move it; tap one and use − and + to make it bigger or smaller (70% to 160%, never smaller than a thumb can find). Nothing can be dragged off the screen or under the notch, and two controls left on top of each other are called out. The arrangement is saved with the pilot's settings as a share of the screen, so it survives turning the phone, and switching to the left-handed layout takes it across. "Put back" sends one control home; "Reset all" sends them all.
- **Planets worth a low pass** — clouds throw shadows on the ground below and a second, higher deck drifts across them the other way; the last light before the terminator turns amber; Meridia's night side breaks up into separate towns as you come down. Every gas giant and the homeworld wear polar lights on the night side, each in its own colours, in arcs that wander round the pole and stand up off the limb when seen edge-on. Lightning flickers in the cloud tops of the stormy worlds, always somewhere in the part of the globe you can see. All of it is drawn in the planet's own pass: no extra layers, and the dearer touches are left off at the lowest quality setting.
- **Leave in style** — launching shows the ship leaving: for three seconds it flies itself out of the bay, watched from beside its path with the station behind it, then the view cuts to yours and the controls come up. Any touch or key skips it.
- **Fly into the clouds** — two nebulae can be flown into: the Lantern Cloud out past Cryon, which the Nacre keep, and the red Emberveil off the lane to Tempest, where pirates wait. Inside, the view closes in to gas, sensors reach about a kilometre in the thick of it, and that cuts both ways: nothing further off can be seen, marked, locked or shot at, by you or at you, and a missile that loses sight of you flies on straight. Slip away from a pursuit in there and after a quarter of a minute it gives up. Lightning lights the cloud and whites out the scope for a moment. Cargo adrift turns up sooner inside, and it is the dear kind. Both clouds are drawn on the map once found.
- **Choose your guns** — the shipyard has a Weapon tab beside the part slots. The stock **Pulse Lasers** are good against anything. The **Cutting Beam** is a continuous beam that lands the instant it is on target, so nothing dodges it, but it reaches less than half as far and drinks more power. The **Heavy Cannon** fires one slow, heavy shell at a time that has to be led, and half of it gets through armour that turns everything else. One is fitted at a time, the others are kept, and swapping back is free. None is simply better: each does within a fifth of the same damage when every shot lands.
- **Carry passengers** — every board has someone wanting a quiet ride to another station. They take up hold space, and they pay by how the trip went: every hit and every second on boost wears down their comfort, and the fare follows it down to about a third. Cruise is smooth and costs nothing. Arrive with them still content and they tip.
- **See a shuttle out** — every board also has a shuttle leaving that station. It waits at the edge of the approach lanes, just past the range in which nobody attacks, and gets under way when you come alongside. Raiders come for it twice before it reaches its jump point, and they go for the shuttle, not for you: hit one and it turns on you instead. It pays if the shuttle gets away, a quarter more if she is barely scratched, and nothing if she is lost or you dock and leave her to it. One escort at a time.
- **Answer what turns up** — out in open space a freighter may call for help (fight off its attackers for a reward), or cargo pods may be found adrift (fly through them to scoop them into the hold). One thing at a time, never during a fight or a race, and never on a station's doorstep.
- **Make it yours** — besides parts and two paint colours, the shipyard offers a hull pattern (plain, nose, tail or bands: where the accent colour goes on the fuselage) and a name for the ship, typed or suggested. The name heads the ship screen and is saved with everything else.
- **Flares** — seasoned pirate crews and every wanted pilot carry homing missiles. A missile is faster than the ship and is marked in red as it comes; the warning beeps quicken as it closes. A Flare button appears while one is in the air and lights up once a flare would work: let one go too early and it burns out before the missile arrives. One flare draws off every missile close enough, and the next takes five seconds to ready. A new pilot's first raiders carry none.
- **Listen** — the ship's computer says a few words at the moments that matter (shields down, hull critical, hostiles inbound, area clear, cruise engaged, docking, a new place charted, a contract complete), using the voice built into the phone. It never repeats itself within a few seconds or talks over a warning, it goes quiet with the rest of the sound, and Settings can switch it off.
- **Mine** — shoot an asteroid apart and what it held goes into the hold: Raw Ore from rock, Water from ice, and from about one rock in seven a vein of Platinum Ore worth several times as much. Which rocks hold a vein is fixed, so a good patch stays good. The Mining Cutters upgrade breaks rock 50% faster per level and frees more from each one.
- **Trade with care** — your own trading moves a station's prices: each unit you sell there makes the next worth a little less (down to −30%), each unit you buy makes the next dearer, and the price drifts back over a few minutes of flying. The market shows what you have moved, and names a station you have found that pays more for what is in your hold; the map says the same when you pick a destination.
- **Earn a name** — each station keeps its own opinion of you. Finishing its contracts, delivering to it, saving a freighter nearby and bringing down wanted pirates raise your standing there (Stranger, Known, Trusted, Honoured); it never falls. Higher standing pays 5 to 15% more on that station's contracts and gives 1 to 3% better prices on its market.
- **Hunt the wanted** — every contract board posts three named pirates with rising bounties. No contract is needed: go where they were last seen, bring them down, and the bounty is paid on the spot. A worse one takes their place.
- **Race** — five gate courses with bronze, silver and gold times: around Meridia Orbital, through the Shard Fields, inside Halo's rings, a long dash across the Tempest Trojans, and a run that stitches up and down through Cryon's rings. Your best run on each course is kept and flies it with you next time as a pale ghost of your own ship, and the clock shows the gap to it at every gate. The Log tab has a medals wall.
- **Take pictures** — Photo, on the pause sheet, freezes everything and clears the screen. Drag to swing the camera round the ship, pinch (or − and +) to move in and out, hide the ship for a clean view of a planet, then press the shutter. On an iPhone the picture goes to the share sheet (Save Image puts it in Photos); elsewhere it downloads.
- **Build your ship** — five slots (cockpit, fuselage, wings, engines, tail) with 21 parts between them, hull paint, accent and engine-glow colours, and six upgrade tracks.

## Develop

Requires Node 22 or newer.

```sh
npm install
npm run dev        # dev server; open the printed URL (add ?debug for the test hooks)
npm run typecheck  # strict TypeScript
npm test           # unit tests (Vitest)
npm run build      # production build into dist/
npm run test:e2e   # boots the built game in headless Chromium and plays through it
npm run icons      # re-render the app icons from scripts/make-icons.mjs
```

`npm run test:e2e` needs a Chromium for Playwright: `npx playwright install chromium`.

## Deploy (GitHub Pages)

1. In the repository on GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**. This is a one-time switch.
2. Merge to `main`. The **Deploy to GitHub Pages** workflow typechecks, tests, builds and publishes `dist/`.
3. The game is then live at `https://adambabin.github.io/122626v2/`.

Pull requests run the **CI** workflow: typecheck, unit tests, build, and the end-to-end smoke test.

## How it is put together

```
src/
  main.ts            entry: loading screen, page behaviour, service worker
  game.ts            the game loop and state machine (title, flight, docked, dead)
  engine/            renderer (three depth-separated passes), GPU texture baking,
                     reflection environment, quality profiles + dynamic
                     resolution, seeded RNG
  world/             data.ts (the whole star system as plain data), planets, sun,
                     sky, asteroid fields, stations, traffic, landmarks
  ship/              parts and stats, flight model, procedural ship geometry
  systems/           input, camera, cockpit (modelled, with live instruments),
                     combat, racing, audio, effects, economy, missions,
                     progress (all buying/selling/reward rules), save,
                     story (the League's sectors, missions, heat, hunters and
                     raids as plain rules) and storyrun (the same, flown)
  ui/                HUD, menus, system map, station and ship screens, icons
                     (plain DOM + CSS)
tests/               unit tests for the rule and simulation modules
scripts/smoke.mjs    end-to-end test
public/              manifest, icons, service worker
```

Design choices worth knowing:

- **Rules are separate from rendering.** The flight model, economy, missions,
  progress rules, racing and save handling are plain functions with no DOM or
  WebGL, which is what the unit tests exercise. This is also the seam where a
  network layer would attach for multiplayer: `ShipState` is small and
  serialisable, and the flight step is deterministic for a given input.
- **Scale without jitter.** World positions are JavaScript doubles; anything
  sent to the GPU is rebased near the camera. Distant bodies, near objects and
  the cockpit render in three passes with their own depth ranges.
- **Performance.** Planet, sky and rock textures are baked once on the GPU at
  load. Asteroids, bolts and gates are instanced. A typical frame is 20–60 draw
  calls. Resolution scales down automatically if frames run long and back up
  when there is headroom; Low Power Mode (30 Hz) is detected and respected.
- **Saves** live in `localStorage` behind a small `KeyValueStore` interface and
  are validated field by field on load, so a damaged or old save can never
  crash the game.
- **Offline.** `public/sw.js` caches the page and its build assets after the
  first visit.

Loading the page with `?debug` exposes the game as `window.vg18` with a few
`debug…` helpers (teleport, spawn hostiles of any faction, set a course) used by the smoke test.

## Taking it to the App Store

The build uses only relative paths and no server, so it can be wrapped in a
native shell without changes. The usual route is [Capacitor](https://capacitorjs.com):

```sh
npm install @capacitor/core @capacitor/cli @capacitor/ios
npx cap init VG18 <your.bundle.id> --web-dir dist
npx cap add ios
npm run build && npx cap sync ios
npx cap open ios      # continue in Xcode
```

Then, in Xcode: restrict orientations to Landscape Left/Right, hide the status
bar, set "Defer system gestures" on the bottom edge, and use
`store-assets/icon-1024.png` for the app icon. Before submitting:

- Add `NSMotionUsageDescription` to `Info.plist` (tilt steering reads the motion sensors).
- Consider swapping the save store for Capacitor Preferences so progress is
  included in device backups — it is a one-file change behind `KeyValueStore`.
- The service worker is skipped automatically inside the app (not needed there).
- The game collects no data and makes no network requests, which keeps the
  privacy questionnaire short.
- An Apple Developer Program membership and a Mac with Xcode are required.
