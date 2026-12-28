import { Color, DirectionalLight, FogExp2, HemisphereLight, Matrix4, Quaternion, Vector3 } from 'three';
import { Baker } from './engine/bake';
import { buildEnvironment } from './engine/environment';
import { qualityProfile, type QualityProfile } from './engine/quality';
import { Renderer } from './engine/renderer';
import { damp, Rng } from './engine/rng';
import { flareTexture, glowTexture } from './engine/textures';
import { bounce, ShipState, steerToward, stepFlight, type FlightEnv } from './ship/flight';
import { computeStats, type ShipStats } from './ship/parts';
import { ShipAssets, ShipModel } from './ship/shipmesh';
import { Audio } from './systems/audio';
import { CAMERA_MODES, CameraRig } from './systems/camera';
import type { DashData } from './systems/cockpit';
import { Combat, type Enemy, type PlayerCombatant } from './systems/combat';
import { APPROACH_TIMEOUT, DOCK_CONTACT_SPEED, dockRefusal, hangarPoint, stepApproach } from './systems/docking';
import { DamageEmitter, engineFlicker, SPARK_BELOW } from './systems/damage';
import { dragOrbit, photoName, pinchDistance, stepDistance } from './systems/photo';
import { beepGap, flareState, wouldFool } from './systems/flares';
import { formatDelta, splitDelta } from './systems/ghost';
import { GhostShip } from './world/ghostship';
import { lode, rockBite } from './systems/mining';
import { moodFor } from './systems/score';
import { briefFor, School, type Facts, type SchoolView } from './systems/school';
import { pointerFor } from './systems/tour';
import { Tour } from './ui/tour';
import { GAINS, gainStanding, perks, promotions } from './systems/standing';
import { Voice } from './systems/voice';
import { collectWanted, wantedBoard, wantedIndex, wantedTag } from './systems/wanted';
import { CARRIER, carrierAt, carrierDue, CarrierFight, carrierIndex, carrierTag } from './systems/carrier';
import { displayFloor, viewCentre } from './engine/framing';
import { arrivalRadius, lairRange } from './systems/arrival';
import { AUTO_CONE, AUTO_REACH } from './systems/onethumb';
import { bossAt, bossCall, bossDue, bossesDue, BOSSES, BossFight, bossFromTag, bossName, bossTag, bossTitle, marksUntilBoss, type BossDef, type BossFaction } from './systems/bosses';
import { EventProps } from './world/eventprops';
import { WardShip } from './world/wardship';
import { StoryRun } from './systems/storyrun';
import { cleanStory, clock as storyClock, holdBuilt, homeLane, holdName, holdOpen, holdPosition, sectorCentre, SECTORS, standingOf, unwrittenSectors, type Line, type SectorDef } from './systems/story';
import { weaponById } from './ship/weapons';
import { Departure, DEPARTURE } from './systems/departure';
import { Lightning, murkAt, RICH_GOODS, sightAt, type Murk } from './systems/nebula';
import { MurkView } from './world/murk';
import { PhotoScreen } from './ui/photo';
import { ArrangeScreen } from './ui/arrange';
import { adriftIn, COMMODITIES, decayPressure, marketDay } from './systems/economy';
import { bestSales } from './systems/trade';
import { ESCORT, escortLane, escortMeet, escortPay, EscortRun } from './systems/escort';
import { EventDirector, EVENTS, POD_SCRAP, rescueReward, SCOOP_RANGE, type EventKind } from './systems/events';
import { factionAt, FACTIONS, nearStation, territoryAt, type FactionId } from './systems/factions';
import { crossedGate, exitPoint, exitSpeed, framePoint, JUMP, JumpRun } from './systems/jump';
import { Effects } from './systems/fx';
import { Input } from './systems/input';
import type { Mission } from './systems/missions';
import { burn, comfortText, jolt, mood, MOOD_ARRIVAL, MOOD_WARNING, type Mood } from './systems/passengers';
import { abandonMission, addCargo, applyDeath, completeDeliveries, completeMission, discover, discoveryReward, tickMissions } from './systems/progress';
import { buildGates, Racing } from './systems/racing';
import { frameDue, frameGap, SAVER_FPS } from './engine/pacing';
import { AIM_CONE, clearSave, defaultSave, deviceStore, loadSave, writeSave, type KeyValueStore, type SaveData } from './systems/save';
import { Hud, type RadarBlip } from './ui/hud';
import { clock, credits, distance, duration, el } from './ui/dom';
import { MapScreen, type MapSector } from './ui/map';
import { Menus } from './ui/menus';
import { StationScreen } from './ui/station';
import { Asteroids } from './world/asteroids';
import { nearestSphere, routeAround, segmentBlocked, SPHERES, sunlightAt, type Sphere } from './world/bodies';
import { BODIES, gateIn, GATES, navPointById, navPoints, POIS, RACES, setExtraNavPoint, starAt, starOf, starPosition, STARS, stationPosition, stationStar, STATIONS, SUN, systemOf, type NavPoint, type StarDef } from './world/data';
import { Planets } from './world/planets';
import { Pois } from './world/pois';
import { Sky } from './world/sky';
import { Station, Stations } from './world/stations';
import { Gates } from './world/gates';
import { bakeSunMap, Sun } from './world/sun';
import { Traffic } from './world/traffic';
import { typing } from './ui/dom';

/**
 * The game: owns every system, runs the frame loop and holds the small state
 * machine that moves between the title screen, flight, and being docked.
 */

type Mode = 'title' | 'flight' | 'docked' | 'dead';

const FORWARD = new Vector3(0, 0, -1);
/** How long a flight school brief stays on screen before getting out of the way. */
const BRIEF_SECONDS = 14;
const BOOST_DRAIN = 24;
const SHIELD_DELAY = 4;
const AUTOSAVE_SECONDS = 15;
/** Where the player's hull damage shows: aft and off to one side of the centre line. */
const PLAYER_WOUND = new Vector3(1.5, 0.8, 1.8);
/** The way out of the breach, in the ship's own frame: up and to the side. */
const WOUND_JET = new Vector3(0.74, 0.62, 0.26).normalize();
/** After a launch, how long before the station just left offers docking again. */
const LAUNCH_QUIET_SECONDS = 7;
const VIEW_SHIFT = 0.26;
/** From the hull failing to the ship going up: long enough to see it tumble, short enough not to drag. */
const DEATH_FUSE = 0.7;
/** Smaller blasts along the hull before the big one. */
const DEATH_POPS = 3;
/** From the hull failing to the "ship lost" screen. */
const DEATH_SECONDS = 4.2;

class Player implements PlayerCombatant {
  readonly state = new ShipState();
  stats!: ShipStats;
  model!: ShipModel;
  radius = 8;
  energy = 100;
  shield = 100;
  hull = 100;
  alive = true;
  sinceHit = 99;
}

const tmpA = new Vector3();
const tmpB = new Vector3();
const tmpColor = new Color();
const tmpC = new Vector3();
const tmpD = new Vector3();
/** At rest: what a drifting wreck's smoke inherits. */
const ZERO = new Vector3();
const tmpQ = new Quaternion();
const tmpM = new Matrix4();
const ORIGIN = new Vector3();
const WORLD_UP = new Vector3(0, 1, 0);

/** Orients a ship to fly along `direction` with its wings level to the system plane. */
function faceAlong(quaternion: Quaternion, direction: Vector3): Quaternion {
  if (Math.abs(direction.y) > 0.999) return quaternion.setFromUnitVectors(FORWARD, direction);
  return quaternion.setFromRotationMatrix(tmpM.lookAt(ORIGIN, direction, WORLD_UP));
}
const steer = { pitch: 0, yaw: 0 };

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

export class Game {
  private readonly store: KeyValueStore | null;
  private save: SaveData;
  private hadSave: boolean;
  private profile: QualityProfile;
  readonly renderer: Renderer;
  private readonly audio = new Audio();

  // World (created in load()).
  private sky!: Sky;
  private suns: Sun[] = [];
  private gates!: Gates;
  private baker!: Baker;
  /** The star whose system the ship is in, and whose light everything is in. */
  private star: StarDef = SUN;
  /** A jump under way, from the ring to clear sight on the far side. */
  private jump: JumpRun | null = null;
  private jumpReady = true;
  /** Seconds before a ring will take the ship again. */
  private gateRest = 0;
  private readonly lastPosition = new Vector3();
  private jumpWhite!: HTMLElement;
  private jumpNote!: HTMLElement;
  /** Where the far gate let the ship out, and when (by the clock on the wall) it began to be held there while the system is made. */
  private readonly jumpExit = new Vector3();
  private jumpHeldSince = 0;
  /** Systems whose worlds are being made right now. */
  private readonly raising = new Map<string, Promise<void>>();
  private planets!: Planets;
  private asteroids!: Asteroids;
  private stations!: Stations;
  private pois!: Pois;
  private murkView!: MurkView;
  /** The nebula the ship is in, and how deep. */
  private readonly murk: Murk = { cloud: null, depth: 0 };
  private lightning!: Lightning;
  /** The cloud the pilot has been told they are in, so each is announced once. */
  private inCloud: string | null = null;
  /** Seconds of white-out left on the scope after a lightning strike. */
  private scopeStatic = 0;
  private traffic!: Traffic;
  private events!: EventDirector;
  private eventProps!: EventProps;
  /** Tier of the raiders in the current rescue: sets what it pays. */
  private eventTier = 0;
  private readonly eventWound = new DamageEmitter();
  private fx!: Effects;
  private combat!: Combat;
  private racing!: Racing;
  private cameraRig!: CameraRig;
  private assets!: ShipAssets;

  // UI.
  private hud!: Hud;
  private input!: Input;
  private menus!: Menus;
  private map!: MapScreen;
  private stationUi!: StationScreen;
  private readonly fade = el('div', 'fade');

  // Lights for the near scene.
  private readonly sunLight = new DirectionalLight(0xfff4e0, 3);
  private readonly shine = new DirectionalLight(0xffffff, 0);
  private readonly fill = new DirectionalLight(0xbfd4ff, 0.25);
  private readonly hemi = new HemisphereLight(0x9db4d6, 0x2a2e36, 0.85);

  // State.
  readonly player = new Player();
  private mode: Mode = 'title';
  private paused = false;
  /** Paused with the camera circling the ship (the in-flight ship screen). */
  private shipView = false;
  private readonly voice = new Voice();
  /** The closest missile hunting the ship, refreshed each frame. */
  private readonly seeker = { distance: 0, closing: 0 };
  private beepTimer = 0;
  private ghost!: GhostShip;
  /** The gap to the best run at the last gate, and the moment it stops being shown. */
  private split = { text: '', ahead: true, until: 0 };
  /** The flare hint is given once a session, the first time a missile comes. */
  private flareHinted = false;
  private readonly markSeeker = (at: Vector3): void => {
    this.hud.marker(this.renderer.camera, at, 'missile', '', this.player.state.position.distanceTo(at), true);
  };
  /** Whether the hull-critical and shields-down warnings have been given since things were last well. */
  private warnedHull = false;
  private warnedShield = false;
  private hadHostiles = false;
  /** Photo mode: the game holds, the controls go, and the camera is the player's to place. */
  private photoView = false;
  /** Camera distance in photo mode, as a multiple of the usual orbit. */
  private photoDistance = 1;
  /** Set by the shutter; the next frame drawn is the picture. */
  private photoShot = false;
  /** A test's request for the colour of part of the next picture drawn. */
  private sampleAsked: { cols: number; rows: number; resolve: (cells: number[][]) => void } | null = null;
  private photo!: PhotoScreen;
  private arrange!: ArrangeScreen;
  /** Where to go when the pilot has finished arranging the controls, and whether the flight display was up before. */
  private arrangeBack: (() => void) | null = null;
  private arrangeHud = false;
  private loaded = false;
  private last = 0;
  private time = 0;
  private readonly env: FlightEnv = { cruiseLimit: 0, massLocked: false };
  private cruiseOn = false;
  private wasCruising = false;
  private nav: NavPoint | null = null;
  private dockable: Station | null = null;
  /** Station the approach computer is flying the ship into, if it has the ship. */
  private autoDock: Station | null = null;
  private autoDockTime = 0;
  /** Least time between drawn frames, in ms. 0 draws every one. */
  private frameGap = 0;
  private readonly wound = new DamageEmitter();
  /** Seconds since leaving a station: the Dock control stays out of the way just after a launch. */
  private sinceLaunch = 99;
  /** The few seconds after launch in which the ship flies itself out of the bay. */
  private departure: Departure | null = null;
  private dockedAt: Station | null = null;
  private readonly hangar = new Vector3();
  private sunlight = 1;
  private bank = 0;
  private slowTimer = 0;
  private hudTimer = 0;
  private saveTimer = 0;
  private encounterTimer = 20;
  /** Seconds since a drain beam last touched the ship. */
  private sinceDrain = 99;
  private deathTimer = 0;
  /** Seconds since the hull failed; drives the break-up sequence. */
  private deathClock = 0;
  private deathStage = 0;
  private readonly deathSpin = new Vector3();
  /** The surface the ship went down on, if it crashed rather than being shot. */
  private readonly crashNormal = new Vector3();
  private crashed = false;
  private crashFloor: Sphere | null = null;
  /** Whether the ship that is now blowing up was lost to a crash. */
  private crashDeath = false;
  private whiteout!: HTMLElement;
  private heat = 0;
  private warnTimer = 0;
  private orbitDragged = 0;
  /** The shuttle of an escort contract, and how its run is going. */
  private ward!: WardShip;
  private escort: EscortRun | null = null;
  /** The League's war for the lanes as it is flown, the ship of the pilot it has the player bring home, and the rocks that are (or may become) holds. */
  private storyRun!: StoryRun;
  private storyWard!: WardShip;
  private readonly holds = new Map<Station, SectorDef>();
  /** Radio calls made while docked, kept for the moment the ship is clear of the bay. */
  private readonly radioHeld: Line[] = [];
  /** How each passenger was last seen to feel, so a change for the worse is said once. */
  private readonly moods = new Map<string, Mood>();
  /** Flight school: the lessons, what the pilot has done this session, and how long the brief has been up. */
  private school!: School;
  /** The controls tour, and the arrow lessons keep on the control they ask for. */
  private tour!: Tour;
  private readonly facts: Facts = { turned: 0, speed: 0, maxSpeed: 1, docked: null, cruising: false, bought: 0, contracts: 0, refits: 0, mined: 0, kills: 0, races: 0 };
  private readonly lastHeading = new Vector3(0, 0, -1);
  private briefShown = 0;
  /** The lesson just passed, shown once on the station screen. */
  private schoolPassed = '';
  /** Hold, contracts and kit as last seen, to tell a purchase from any other change. */
  private readonly seen = { cargo: 0, missions: 0, kit: 0 };
  private contextLost = false;
  private readonly surveyProgress = new Map<string, number>();
  private readonly bountyCooldown = new Map<string, number>();
  /** The meeting with the pirates' carrier, while she is in the fight. */
  private carrierFight: CarrierFight | null = null;
  /** Whether the pilot has been told, this meeting, where the carrier is weak. */
  private carrierHinted = false;
  /** The meeting with one of the alien factions' great ships, while she is in the fight. */
  private bossFight: BossFight | null = null;
  /** News that a great ship has been sent out, kept until the fight that brought her is over: said in the middle of one it would be lost. */
  private bossNews = '';
  private readonly rng = new Rng(Date.now() & 0xffff);
  private readonly blips: RadarBlip[] = Array.from({ length: 32 }, () => ({ x: 0, y: 0, z: 0, kind: 0 as const }));
  /** What the cockpit instruments show; refilled in place, never reallocated. */
  private readonly dash: DashData = {
    speed: 0,
    speedFraction: 0,
    throttle: 0,
    status: '',
    navName: null,
    navSub: '',
    shield: 1,
    hull: 1,
    energy: 1,
    missiles: 0,
    targetName: null,
    targetShield: 0,
    targetHull: 0,
    warning: null,
    blips: this.blips,
    blipCount: 0,
    noise: 0,
  };
  private readonly discoveredSet = new Set<string>();
  private nearSphere: Sphere | null = null;
  private altitude = Infinity;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly ui: HTMLElement,
  ) {
    this.store = deviceStore();
    const loaded = loadSave(this.store);
    this.save = loaded.save;
    this.hadSave = loaded.existed;
    this.school = new School(this.save.school, this.facts);
    this.profile = qualityProfile(this.save.settings.quality, window.devicePixelRatio || 1);
    this.renderer = new Renderer(canvas, this.profile);
  }

  // ===========================================================================
  // Loading
  // ===========================================================================

  async load(progress: (fraction: number, note: string) => void): Promise<void> {
    const r = this.renderer;
    const profile = this.profile;
    const baker = new Baker(r.gl);
    const glow = glowTexture();
    const flare = flareTexture();

    progress(0.03, 'Charting the stars');
    await nextFrame();
    this.sky = new Sky(baker, flare, profile.starCount, r.pixelRatio);
    r.farScene.add(this.sky.group);
    this.baker = baker;
    const sunMap = bakeSunMap(baker);
    this.suns = STARS.map((star) => new Sun(sunMap, glow, flare, star));
    for (const sun of this.suns) r.farScene.add(sun.group);

    this.planets = new Planets(r.farScene, profile.planetExtras);
    // Helion's worlds always, and Carrow's as well for a pilot who is berthed there. Otherwise
    // Carrow is made in the moment of the first jump, and never for a pilot who does not go.
    const home = systemOf(this.save.station);
    const first = BODIES.filter((body) => starOf(body) === SUN || starOf(body) === home);
    await this.planets.build(baker, profile.planetTexture, r.pixelRatio, (done, total) => {
      progress(0.06 + 0.66 * (done / total), `Surveying ${first[done - 1]?.name ?? 'planets'}`);
    }, first);

    progress(0.74, 'Seeding asteroid fields');
    await nextFrame();
    // Keep rocks clear of stations, landmarks and every race gate.
    const keepouts = [
      ...STATIONS.map((s) => ({ pos: stationPosition(s), radius: 800 })),
      ...POIS.map((p) => ({ pos: new Vector3().fromArray(p.pos), radius: 700 })),
      // The story's places: the rock a hold is built on, the fuel moorings, the lost pilot's beacon.
      ...SECTORS.flatMap((sector) => [{ pos: holdPosition(sector), radius: 800 }, { pos: sector.beacon, radius: 260 }, ...sector.tenders.map((pos) => ({ pos, radius: 260 })), ...homeLane(sector)]),
      ...RACES.flatMap((race) => buildGates(race).map((gate) => ({ pos: gate.position, radius: race.gateRadius + 40 }))),
    ];
    this.asteroids = new Asteroids(baker, r.nearScene, r.farScene, profile.asteroidDensity, keepouts, r.pixelRatio);

    progress(0.82, 'Raising stations');
    await nextFrame();
    this.assets = new ShipAssets(glow, buildEnvironment(r.gl));
    this.stations = new Stations(r.nearScene, this.assets);
    // The rocks the story makes holds of stand with the stations from the start: empty, and shut, until they are won.
    for (const sector of SECTORS) {
      const hold = new Station(sector.hold, this.assets);
      r.nearScene.add(hold.group);
      this.stations.list.push(hold);
      this.holds.set(hold, sector);
    }
    this.gates = new Gates(r.nearScene, this.assets);
    this.pois = new Pois(r.nearScene, r.farScene, this.assets, glow);
    this.murkView = new MurkView(r.farScene, r.nearScene, glow);
    this.lightning = new Lightning(new Rng(907));
    this.fx = new Effects(r.nearScene, glow, profile.dustCount, r.pixelRatio);
    this.traffic = new Traffic(r.nearScene, this.assets, this.stations, this.fx, 8);
    this.eventProps = new EventProps(r.nearScene, this.assets, glow);
    this.ward = new WardShip(r.nearScene, this.assets);
    this.storyWard = new WardShip(r.nearScene, this.assets, { nose: 'dart', body: 'lance', wings: 'swept', engines: 'twinjet', tail: 'fin', primary: 0x2b4c7e, secondary: 0xe0a030, glow: 0x7fd0ff });
    this.events = new EventDirector(this.rng);

    progress(0.9, 'Fuelling your ship');
    await nextFrame();
    this.combat = new Combat(r.nearScene, this.assets, this.fx, this.asteroids, this.stations.list, {
      onPlayerHit: (damage, from) => this.damagePlayer(damage, from),
      onPlayerDrain: (energy, shield) => this.drainPlayer(energy, shield),
      onEnemyDestroyed: (enemy) => this.enemyDestroyed(enemy),
      onAbility: (cue, at, enemy) => {
        this.audio.ability(cue, at.distanceTo(this.player.state.position));
        // The first shot her plating turns is the moment to say where she is weak.
        if (cue === 'deflect' && enemy.def.kind === 'carrier' && !this.carrierHinted) {
          this.carrierHinted = true;
          this.hud.toast('Her plating turns your fire. Get astern and hit the engines.', 'info', 8000);
        }
      },
      onMissileInbound: () => this.missileInbound(),
      onWardHit: (damage) => this.wardHit(damage),
      onMissileFooled: () => {
        this.hud.toast('Missile fooled', 'good');
        this.audio.chime();
      },
      onRockDestroyed: (hit) => {
        // What the rock held depends on the rock, not on luck at the moment it broke.
        const found = lode(hit.field.def.id, hit.index, hit.radius, hit.field.def.ice, this.player.stats.cutters);
        const name = COMMODITIES.find((c) => c.id === found.commodityId)!.name;
        const got = addCargo(this.save, found.commodityId, found.units, this.player.stats);
        if (got === 0) {
          this.hud.toast(found.rich ? `Hold full: a ${name} vein left behind` : 'Hold full');
          this.voice.say('hold-full');
        }
        else if (found.rich) {
          this.hud.toast(`Struck a vein: +${got} ${name}`, 'good', 3500);
          this.audio.chime();
        } else this.hud.toast(`+${got} ${name}`, 'good');
        if (got > 0) this.facts.mined++;
      },
      onShot: (byPlayer, at, sound) => this.audio.laser(byPlayer, at.distanceTo(this.player.state.position), sound),
      onExplosion: (at, big) => {
        const d = at.distanceTo(this.player.state.position);
        this.audio.explosion(big, d);
        if (d < 600) this.cameraRig.shake(0.5 * (1 - d / 600));
      },
    });
    this.buildStory();
    this.racing = new Racing(r.nearScene, {
      onStart: (race) => {
        this.cruiseOn = false;
        this.audio.gate(false);
        const best = this.save.raceGhost[race.id];
        this.hud.toast(best ? `${race.name}: GO! Your best: ${clock(best.time)}` : `${race.name}: GO!`, 'good');
        this.ghost.start(best, this.racing.active!.gates[0]!.position);
        this.split.until = 0;
      },
      onGate: (index, _total, elapsed) => {
        this.audio.gate(false);
        const course = this.racing.active;
        const delta = course ? splitDelta(this.save.raceGhost[course.def.id], index - 1, elapsed) : null;
        if (delta === null) return;
        this.split.text = formatDelta(delta);
        this.split.ahead = delta <= 0;
        this.split.until = this.time + 2.5;
      },
      onFinish: (result) => {
        this.audio.gate(true);
        this.ghost.stop();
        this.facts.races++;
        this.save.credits += result.prize;
        const previous = this.save.raceBest[result.race.id];
        if (result.best) {
          this.save.raceBest[result.race.id] = result.time;
          this.save.raceGhost[result.race.id] = result.run;
        }
        const medal = result.medal === 'none' ? 'Finished' : `${result.medal.toUpperCase()} medal`;
        this.hud.toast(`${medal} · ${clock(result.time)} · +${credits(result.prize)}`, 'good');
        if (result.best) this.hud.toast(previous === undefined ? 'First time on the board. Your ghost flies it with you next time.' : `New personal best, by ${(previous - result.time).toFixed(2)}s`, 'good', 4000);
        else if (previous !== undefined) this.hud.toast(`${(result.time - previous).toFixed(2)}s off your best`);
        this.writeSave();
      },
      onAbort: (reason) => {
        this.ghost.stop();
        this.hud.toast(`Race abandoned: ${reason}`, 'bad');
      },
    });

    // Player ship + lights.
    const p = this.player;
    p.model = new ShipModel(this.assets, this.save.ship);
    r.nearScene.add(p.model.group);
    r.nearScene.add(this.sunLight, this.shine, this.fill, this.hemi);
    this.ghost = new GhostShip(r.nearScene, p.model.geo.hull);
    this.cameraRig = new CameraRig(r, glow);
    this.enterSystem(SUN);
    this.cameraRig.mode = this.save.settings.camera;
    this.shipChanged();

    // UI.
    this.ui.appendChild(el('div', 'vignette'));
    this.whiteout = el('div', 'whiteout');
    this.ui.appendChild(this.whiteout);
    this.jumpWhite = el('div', 'jumpwhite');
    this.jumpNote = el('span', '', '');
    this.jumpWhite.appendChild(this.jumpNote);
    this.ui.appendChild(this.jumpWhite);
    this.hud = new Hud(this.ui);
    this.input = new Input(this.ui, this.save.settings);
    this.buildMenus();
    this.ui.appendChild(this.fade);
    this.hud.setVisible(false);
    this.input.setVisible(false);

    r.onPixelRatioChange = (ratio) => {
      this.sky.setPixelRatio(ratio);
      this.planets.setPixelRatio(ratio);
      this.asteroids.setPixelRatio(ratio);
      this.fx.setPixelRatio(ratio);
    };
    r.onContextLost = () => this.handleContextLost();
    this.bindWindow();
    for (const id of this.save.discovered) this.discoveredSet.add(id);
    this.applySettings(false);

    // Park at the home port and compile shaders before the first visible frame.
    this.parkAt(this.stations.byId(this.save.station) ?? this.stations.list[0]!);
    this.updateCameraAndWorld(1 / 60);
    r.gl.compile(r.nearScene, r.camera);
    r.gl.compile(r.farScene, r.farCamera);
    r.gl.compile(r.cockpitScene, r.cockpitCamera);
    r.render();
    progress(1, 'Ready');
    await nextFrame();
    this.loaded = true;
    this.enterTitle();
    this.last = performance.now();
    requestAnimationFrame(this.frame);
  }

  private buildMenus(): void {
    const sound = (kind: 'click' | 'buy' | 'deny' | 'test') => {
      this.audio.unlock();
      if (kind === 'click') this.audio.click();
      else if (kind === 'buy') this.audio.buy();
      else if (kind === 'test') {
        // The first tap may still be waking the phone's audio; play once it is up.
        if (this.audio.ready) this.audio.chime();
        else window.setTimeout(() => this.audio.chime(), 250);
      } else this.audio.deny();
    };
    this.audio.onChange = () => this.menus.soundChanged();
    this.menus = new Menus(this.ui, {
      settings: () => this.save.settings,
      settingsChanged: () => {
        this.applySettings(true);
        this.writeSave();
      },
      start: (newGame) => this.start(newGame),
      resume: () => this.resume(),
      quitToTitle: () => {
        this.syncSave();
        this.writeSave();
        this.paused = false;
        this.menus.close();
        this.transition(() => this.enterTitle());
      },
      openMap: () => this.openMap(),
      openShip: () => this.openShip(),
      openPhoto: () => this.openPhoto(),
      soundReady: () => this.audio.ready,
      school: () => this.schoolView(),
      skipSchool: () => {
        this.school.skip();
        this.schoolPassed = '';
        this.hud.setHint(null);
        this.writeSave();
      },
      restartSchool: () => {
        this.school.restart(this.facts);
        this.schoolPassed = '';
        this.briefShown = 0;
        this.writeSave();
      },
      canTour: () => this.mode === 'flight' && !this.departure,
      showTour: () => this.openTour(),
      respawn: () => {
        this.menus.close();
        this.transition(() => {
          // The insurer hands over a factory-fresh copy of the lost ship.
          this.player.hull = this.player.stats.hull;
          this.dock(this.stations.byId(this.save.station) ?? this.stations.list[0]!, ['A replacement ship has been issued. Fly safe.']);
        });
      },
      enableTilt: () => this.input.enableTilt(),
      calibrateTilt: () => this.input.calibrateTilt(),
      arrangeControls: (back) => this.openArrange(back),
      eraseSave: () => {
        clearSave(this.store);
        window.location.reload();
      },
      sound,
    });
    this.map = new MapScreen(this.ui, {
      setCourse: (id) => this.setCourse(id),
      closeMap: () => this.closeMap(),
      sound,
    });
    this.tour = new Tour(this.ui, this.hud.root, {
      element: (target) => this.input.tourElement(target),
      leftHanded: () => this.save.settings.leftHanded,
      sound: () => this.audio.click(),
      finished: () => this.closeTour(),
    });
    this.arrange = new ArrangeScreen(this.ui, {
      layout: () => this.save.settings.layout,
      changed: (layout) => {
        this.save.settings.layout = layout;
        this.input.applyLayout(layout);
      },
      element: (id) => this.input.controlElement(id),
      done: () => this.closeArrange(),
      sound,
    });
    this.photo = new PhotoScreen(this.ui, {
      zoom: (direction) => {
        this.photoDistance = stepDistance(this.photoDistance, direction);
      },
      toggleShip: () => {
        const group = this.player.model.group;
        group.visible = !group.visible;
        return group.visible;
      },
      shoot: () => {
        this.photoShot = true;
        this.audio.shutter();
        this.photo.blink();
      },
      close: () => this.resume(),
      sound: (kind) => (kind === 'click' ? this.audio.click() : kind === 'deny' ? this.audio.deny() : this.audio.shutter()),
    });
    this.stationUi = new StationScreen(this.ui, {
      save: () => this.save,
      stats: () => this.player.stats,
      day: () => marketDay(this.save.playTime),
      shipChanged: () => this.shipChanged(),
      previewShip: (config) => {
        this.player.model.setConfig(config ?? this.save.ship);
        // The ghost borrows the hull, and the old one went when the model was rebuilt.
        this.ghost?.setHull(this.player.model.geo.hull);
      },
      changed: () => {
        this.notePurchases();
        this.writeSave();
      },
      school: () => this.schoolView(),
      league: () => this.storyRun,
      setCourse: (id) => {
        this.nav = navPointById(id) ?? null;
      },
      launch: () => {
        sound('click');
        this.transition(() => this.launch());
      },
      closeShip: () => this.closeShip(),
      sound,
    });
  }

  /** The story's hands on the game: what it may ask, spend, say and put in space. */
  private buildStory(): void {
    const state = this.player.state;
    this.storyRun = new StoryRun(
      {
        story: () => this.save.story,
        playTime: () => this.save.playTime,
        pilot: () => state.position,
        cruising: () => state.cruising,
        busy: () => this.racing.active !== null || this.escort?.stage === 'under-way' || this.carrierFight !== null || this.bossFight !== null || this.events.active !== null || this.autoDock !== null || this.jump !== null,
        nearPort: () => nearStation(state.position),
        tier: () => Math.min(2, Math.floor(this.save.kills / 8)),
        credits: () => this.save.credits,
        ore: () => this.save.cargo.ore ?? 0,
        spend: (price, ore) => {
          const save = this.save;
          save.credits = Math.max(0, save.credits - price);
          const left = (save.cargo.ore ?? 0) - ore;
          if (ore > 0) {
            if (left > 0) save.cargo.ore = left;
            else delete save.cargo.ore;
          }
          this.hud.setCredits(save.credits);
        },
        pay: (reward) => {
          this.save.credits += reward;
          this.hud.setCredits(this.save.credits);
          if (this.mode === 'flight') this.audio.chime();
        },
        radio: (who, text) => this.radio({ who, text }),
        news: (text, kind) => {
          if (this.mode === 'flight') this.hud.toast(text, kind, 5000);
        },
        ahead: (distance, out) => this.arrivalPoint(distance, out),
        astern: (distance, out) => out.copy(state.position).addScaledVector(state.forward, -distance),
        flash: (at) => this.fx.puff(at, 70, 0.45, 0x9ad0ff, ZERO),
        changed: () => {
          this.syncHolds();
          this.writeSave();
        },
      },
      this.combat,
      this.storyWard,
      this.rng,
    );
    this.syncHolds();
  }

  /** A voice on the radio. Docked, nobody is at the set: it is said once the ship is out. */
  private radio(line: Line): void {
    if (this.mode !== 'flight' || this.departure) {
      if (this.radioHeld.length >= 4) this.radioHeld.shift();
      this.radioHeld.push(line);
    } else if (this.hud.radio(line.who, line.text)) {
      this.audio.radio();
    }
  }

  /** Makes each hold what the save says it is: shut, a cleared rock to build on, or a port of the pilot's own. */
  private syncHolds(): void {
    for (const [station, sector] of this.holds) {
      const record = this.save.story.sectors[sector.id]!;
      station.lively = holdBuilt(record);
      // On the chart once the pilot may go there; off it again if a new game takes it away.
      setExtraNavPoint({ id: sector.hold.id, name: holdName(sector, record), type: 'station', pos: station.position, radius: station.radius, blurb: sector.hold.blurb }, holdOpen(record));
    }
  }

  /** What a port is called: a hold is only a ruin until it is built. */
  private portName(station: Station): string {
    const sector = this.holds.get(station);
    return sector ? holdName(sector, this.save.story.sectors[sector.id]!) : station.def.name;
  }

  /** True for a hold the pilot has not yet won: there is nobody there to open the bay. */
  private shut(station: Station): boolean {
    const sector = this.holds.get(station);
    return sector !== undefined && !holdOpen(this.save.story.sectors[sector.id]!);
  }

  private bindWindow(): void {
    // iOS only starts (or restarts) audio from a gesture, and which events
    // count has changed between versions: a finger lifting always does.
    const unlock = () => {
      this.audio.unlock();
      this.voice.unlock();
    };
    for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
      window.addEventListener(type, unlock, { capture: true, passive: true });
    }

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.syncSave();
        this.writeSave();
        this.audio.suspend();
        if (this.mode === 'flight' && !this.paused) this.pause();
      } else {
        this.audio.resume();
        this.last = performance.now();
      }
    });
    window.addEventListener('pageshow', () => this.audio.resume());
    // Any touch or key ends the departure shot and hands over the ship.
    const skipDeparture = (): void => {
      if (this.departure?.skippable && !this.paused) this.departure.skip();
    };
    window.addEventListener('pointerdown', skipDeparture, { passive: true });
    window.addEventListener('keydown', skipDeparture);

    // Keys that close things. Flight keys are handled by Input, but that only
    // runs while flying, and a menu must never need the mouse to get out of.
    window.addEventListener('keydown', (event) => {
      // Typing the ship's name: Escape leaves the text box, and nothing else is a command.
      if (typing(event)) {
        if (event.code === 'Escape') (event.target as HTMLElement).blur();
        return;
      }
      if (event.repeat || event.metaKey || event.ctrlKey) return;
      const code = event.code;
      if (code === 'Escape') {
        if (this.closeTop()) event.preventDefault();
      } else if (code === 'KeyM' && this.map.open) {
        this.closeMap();
      } else if (code === 'KeyU' && this.stationUi.inFlight) {
        this.closeShip();
      } else if (code === 'KeyP' && this.paused && this.menus.open) {
        this.resume();
      }
    });
    window.addEventListener('pagehide', () => {
      this.syncSave();
      this.writeSave();
    });
    window.addEventListener('gamepadconnected', () => {
      if (this.mode === 'flight') this.hud.toast('Controller connected. Left stick steers, right trigger fires, Start pauses.', 'info', 5000);
    });

    // Drag on the 3D view to look around the ship while docked.
    // In photo mode the same drag places the camera, and two fingers move it in and out.
    const fingers = new Map<number, { x: number; y: number }>();
    const orbit = { yaw: 0, pitch: 0 };
    this.canvas.addEventListener('pointerdown', (event) => {
      if (this.mode !== 'docked' && !this.shipView && !this.photoView) return;
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      this.canvas.setPointerCapture?.(event.pointerId);
    });
    this.canvas.addEventListener('pointermove', (event) => {
      const finger = fingers.get(event.pointerId);
      if (!finger) return;
      const rig = this.cameraRig;
      if (this.photoView && fingers.size >= 2) {
        // Pinch: how the gap to the other finger changed with this move.
        for (const [id, other] of fingers) {
          if (id === event.pointerId) continue;
          const before = Math.hypot(finger.x - other.x, finger.y - other.y);
          const after = Math.hypot(event.clientX - other.x, event.clientY - other.y);
          this.photoDistance = pinchDistance(this.photoDistance, before, after);
          break;
        }
      } else if (this.photoView) {
        orbit.yaw = rig.orbitYaw;
        orbit.pitch = rig.orbitPitch;
        dragOrbit(orbit, event.clientX - finger.x, event.clientY - finger.y);
        rig.orbitYaw = orbit.yaw;
        rig.orbitPitch = orbit.pitch;
      } else {
        rig.orbitYaw -= (event.clientX - finger.x) * 0.008;
        rig.orbitPitch = Math.min(1.2, Math.max(-0.9, rig.orbitPitch + (event.clientY - finger.y) * 0.006));
        this.orbitDragged = 6;
      }
      finger.x = event.clientX;
      finger.y = event.clientY;
    });
    const end = (event: PointerEvent) => {
      fingers.delete(event.pointerId);
    };
    this.canvas.addEventListener('pointerup', end);
    this.canvas.addEventListener('pointercancel', end);
  }

  private handleContextLost(): void {
    // iOS reclaims GPU memory from backgrounded pages. Progress is already
    // saved; the simplest robust recovery is a clean reload.
    if (this.contextLost) return;
    this.contextLost = true;
    this.syncSave();
    this.writeSave();
    const screen = el('div', 'screen loading');
    screen.style.zIndex = '200';
    screen.append(el('p', '', 'The graphics system was reset by the device.'));
    const reload = el('button', 'pill primary', 'Reload');
    reload.addEventListener('click', () => window.location.reload());
    screen.append(reload);
    this.ui.appendChild(screen);
  }

  // ===========================================================================
  // Settings & save
  // ===========================================================================

  private applySettings(live: boolean): void {
    const s = this.save.settings;
    this.input.applySettings(s);
    this.input.flight.assist = s.assist;
    this.hud.setMode(s.hud);
    this.audio.setVolumes(s.sfx, s.music);
    this.audio.setMuted(s.muted);
    this.voice.enabled = s.voice;
    this.voice.muted = s.muted;
    this.voice.volume = s.sfx;
    if (!s.voice || s.muted) this.voice.hush();
    this.combat.aimCone = AIM_CONE[s.aimHelp];
    this.frameGap = s.frameRate === 'saver' ? frameGap(SAVER_FPS) : 0;
    if (live) {
      const profile = qualityProfile(s.quality, window.devicePixelRatio || 1);
      if (profile.maxPixelRatio !== this.profile.maxPixelRatio || profile.minPixelRatio !== this.profile.minPixelRatio || profile.glow !== this.profile.glow) {
        this.renderer.applyProfile(profile);
      }
      this.profile = profile;
    }
  }

  /** Copies live ship state into the save record. */
  private syncSave(): void {
    if (!this.loaded) return;
    const p = this.player;
    if (p.alive) this.save.hull = Math.min(1, Math.max(0.05, p.hull / p.stats.hull));
    this.save.settings.camera = this.cameraRig.mode;
  }

  private writeSave(): void {
    writeSave(this.store, this.save);
  }

  private shipChanged(): void {
    const p = this.player;
    const fraction = p.stats ? p.hull / p.stats.hull : this.save.hull;
    // Refitting in flight keeps shield and power where they were: a new part
    // must not be a free recharge in the middle of a fight.
    const shield = p.stats ? p.shield / p.stats.shield : 1;
    const energy = p.stats ? p.energy / p.stats.energy : 1;
    p.model.setConfig(this.save.ship);
    p.stats = computeStats(this.save.ship, this.save.upgrades);
    this.combat.rockBite = rockBite(p.stats.cutters);
    this.combat.weapon = weaponById(this.save.weapon);
    // The ghost wears whatever ship is flown now; the old hull is gone once the model is rebuilt.
    this.ghost?.setHull(p.model.geo.hull);
    p.radius = Math.max(5, p.model.geo.radius * 0.7);
    p.hull = fraction * p.stats.hull;
    p.shield = shield * p.stats.shield;
    p.energy = energy * p.stats.energy;
    this.cameraRig.setGlow(this.save.ship.glow);
  }

  // ===========================================================================
  // Mode transitions
  // ===========================================================================

  private transition(change: () => void): void {
    this.fade.classList.add('on');
    window.setTimeout(() => {
      change();
      window.setTimeout(() => this.fade.classList.remove('on'), 80);
    }, 330);
  }

  /** Puts the ship just outside a station's docking port, nose out. */
  private parkAt(station: Station): void {
    const p = this.player;
    const out = tmpA.subVectors(station.port, station.position).normalize();
    hangarPoint(station.position, out, station.radius, this.hangar);
    this.autoDock = null;
    this.departure = null;
    p.state.position.copy(this.hangar);
    p.state.velocity.set(0, 0, 0);
    p.state.angular.set(0, 0, 0);
    faceAlong(p.state.quaternion, out);
    p.state.forward.copy(out);
    p.state.speed = 0;
    p.state.dropCruise();
    p.alive = true;
    p.model.group.visible = true;
    p.model.setExteriorVisible(true);
    this.dockedAt = station;
    // Start the orbit camera on the sunward-outward quarter, looking back at the port.
    this.cameraRig.orbitYaw = Math.atan2(out.x, out.z) + 0.7;
    this.cameraRig.orbitPitch = 0.2;
    this.cruiseOn = false;
    this.wasCruising = false;
    this.bank = 0;
  }

  private enterTitle(): void {
    this.endJump(false);
    this.mode = 'title';
    this.paused = false;
    this.shipView = false;
    this.audio.setInterior(false);
    this.combat.clear();
    this.endEvent();
    this.racing.abort('');
    this.map.hide();
    this.stationUi.hide();
    this.menus.close();
    this.hud.setVisible(false);
    this.input.setVisible(false);
    this.renderer.setViewShift(0);
    this.parkAt(this.stations.byId(this.save.station) ?? this.stations.list[0]!);
    this.menus.showTitle(this.hadSave);
  }

  private start(newGame: boolean): void {
    this.audio.unlock();
    if (newGame) {
      const settings = this.save.settings;
      this.save = defaultSave();
      this.save.settings = settings;
      this.school = new School(this.save.school, this.facts);
      this.storyRun.reset();
      this.radioHeld.length = 0;
      this.hud.hushRadio();
      this.syncHolds();
      this.discoveredSet.clear();
      for (const id of this.save.discovered) this.discoveredSet.add(id);
      this.surveyProgress.clear();
      this.player.hull = this.player.stats.hull;
      this.shipChanged();
      this.player.hull = this.player.stats.hull;
      this.nav = null;
    }
    this.hadSave = true;
    if (this.save.settings.control === 'tilt') void this.input.enableTilt();
    this.menus.hideTitle();
    this.transition(() => {
      this.parkAt(this.stations.byId(this.save.station) ?? this.stations.list[0]!);
      this.launch();
      this.writeSave();
    });
  }

  private launch(): void {
    const p = this.player;
    const station = this.dockedAt ?? this.stations.byId(this.save.station) ?? this.stations.list[0]!;
    this.parkAt(station);
    p.state.velocity.copy(p.state.forward).multiplyScalar(90);
    p.hull = this.save.hull * p.stats.hull;
    p.shield = p.stats.shield;
    p.energy = p.stats.energy;
    p.sinceHit = 99;
    this.mode = 'flight';
    this.paused = false;
    this.stationUi.hide();
    this.renderer.setViewShift(0);
    // The ship flies itself out of the bay first, watched from outside; the controls come up when it is clear.
    this.departure = new Departure(p.state.position, p.state.forward, p.stats.maxSpeed * DEPARTURE.exit);
    p.state.velocity.set(0, 0, 0);
    this.hud.setVisible(false);
    this.input.setVisible(false);
    this.input.clearActions();
    this.input.setThrottle(DEPARTURE.exit);
    this.audio.clamps();
    this.sinceLaunch = 0;
    this.encounterTimer = 25;
    this.hud.setCredits(this.save.credits);
    this.facts.docked = null;
    this.briefShown = 0;
    this.schoolPassed = '';
    this.last = performance.now();
  }

  private dock(station: Station, extraNotes: string[] = []): void {
    const save = this.save;
    this.combat.clear();
    this.endEvent();
    this.racing.abort('Docked');
    const notes = [...extraNotes];
    const standingBefore = { ...save.standing };
    // Docking with a shuttle still out there is walking away from it.
    const left = this.abandonEscort();
    if (left) notes.push(left);
    const league = this.storyRun.docked(station.def.id);
    this.hud.hushRadio();
    for (const mission of completeDeliveries(save, station.def.id)) {
      if (mission.kind === 'passenger') notes.push(`${MOOD_ARRIVAL[mood(mission.comfort)]}: ${mission.title}, comfort ${comfortText(mission.comfort)}. Paid ${credits(mission.reward)}.`);
      else notes.push(`Delivered: ${mission.title}. Paid ${credits(mission.reward)}.`);
      this.moods.delete(mission.id);
    }
    notes.push(...this.promotionLines(standingBefore));
    if (notes.length > extraNotes.length + (left ? 1 : 0)) this.voice.say('contract');
    // The League's notice is news, not pay: it goes on the board after the voice has had its say.
    notes.push(...league);
    save.station = station.def.id;
    this.facts.docked = station.def.id;
    this.snapshotKit();
    this.schoolCheck();
    if (!this.holds.has(station)) this.discover(station.def.id);
    this.parkAt(station);
    this.syncSave();
    this.mode = 'docked';
    this.paused = false;
    this.shipView = false;
    this.audio.setInterior(false);
    this.hud.setVisible(false);
    this.hud.setHint(null);
    this.input.setVisible(false);
    this.menus.close();
    this.renderer.setViewShift(VIEW_SHIFT);
    this.stationUi.show(station.def, notes);
    this.audio.dock();
    this.audio.engine(0, 0, 0, false);
    this.writeSave();
  }

  private pause(): void {
    if (this.mode !== 'flight' || this.paused) return;
    this.paused = true;
    this.input.setVisible(false);
    this.audio.engine(0, 0, 0, false);
    this.menus.showPause();
  }

  /** Back to flying, from the pause sheet, the map or the ship screen. */
  private resume(): void {
    const wasShipView = this.shipView || this.photoView;
    if (this.photoView) this.player.model.group.visible = true;
    this.paused = false;
    this.shipView = false;
    this.photoView = false;
    this.photoShot = false;
    this.photo.hide();
    this.menus.close();
    this.map.hide();
    if (this.mode !== 'flight') return;
    // Back in the seat: say again what the lesson in hand is.
    this.briefShown = 0;
    this.stationUi.hide();
    if (wasShipView) {
      this.renderer.setViewShift(0);
      this.cameraRig.reset(this.player.state);
    }
    this.hud.setVisible(true);
    this.input.setVisible(true);
    this.input.clearActions();
    this.last = performance.now();
  }

  /**
   * Closes whatever is on top (Escape). Returns false when there was nothing
   * to close, so the key can go on to mean "pause".
   */
  private closeTop(): boolean {
    if (this.tour.open) {
      this.tour.finish();
      return true;
    }
    if (this.arrange.open) {
      this.closeArrange();
      return true;
    }
    if (this.map.open) {
      this.closeMap();
      return true;
    }
    if (this.stationUi.inFlight) {
      this.closeShip();
      return true;
    }
    if (this.photoView) {
      // From the picture back to the camera, then from the camera back to flying.
      if (!this.photo.back()) this.resume();
      return true;
    }
    return this.menus.back();
  }

  private openMap(): void {
    if (this.mode !== 'flight') return;
    const p = this.player;
    this.menus.close();
    this.paused = true;
    this.input.setVisible(false);
    this.audio.engine(0, 0, 0, false);
    this.map.show({
      player: p.state.position,
      heading: p.state.forward,
      discovered: this.discoveredSet,
      // Contract targets and the haunts on the wanted board can be steered for before they are found.
      revealed: new Set([
        ...this.save.missions.map((m) => m.target),
        ...wantedBoard(this.save.wantedTaken).map((w) => w.haunt),
        ...[carrierDue(this.save.wantedTaken.length, this.save.carriersDown)].flatMap((carrier) => (carrier ? [carrier.haunt] : [])),
        ...bossesDue(this.save.marksDown, this.save.bossesDown).map((boss) => boss.haunt),
      ]),
      navTarget: this.nav?.id ?? null,
      raceBest: this.save.raceBest,
      sales: this.saleLines(),
      sectors: this.mapSectors(),
    });
  }

  /** Whose ground is whose, for the chart: the sectors the story has reached, and the rest of what is held. */
  private mapSectors(): MapSector[] {
    const story = this.save.story;
    const out: MapSector[] = [];
    for (const sector of SECTORS) {
      const record = story.sectors[sector.id]!;
      const standing = standingOf(record);
      const note = standing === 'free' ? 'Free' : standing === 'raid' ? `Raid · ${storyClock(record.raid)} left` : `Held by ${sector.holder}`;
      out.push({ name: sector.name, centre: sectorCentre(sector), radius: sector.radius, standing, note });
    }
    for (const ground of unwrittenSectors()) out.push({ name: ground.name, centre: ground.centre, radius: ground.radius, standing: 'held', note: '' });
    return out;
  }

  private closeMap(): void {
    this.map.hide();
    this.resume();
  }

  /** The ship screen, straight from flight: the game holds while the camera circles the ship. */
  private openShip(): void {
    if (this.mode !== 'flight') return;
    const p = this.player;
    this.syncSave();
    this.snapshotKit();
    this.schoolPassed = '';
    this.menus.close();
    this.paused = true;
    this.shipView = true;
    this.input.setVisible(false);
    this.hud.setVisible(false);
    this.audio.engine(0, 0, 0, false);
    p.model.setExteriorVisible(true);
    this.renderer.setViewShift(VIEW_SHIFT);
    // Start on the rear quarter, the side of the ship the chase camera shows.
    this.cameraRig.orbitYaw = Math.atan2(-p.state.forward.x, -p.state.forward.z) + 0.7;
    this.cameraRig.orbitPitch = 0.24;
    this.orbitDragged = 0;
    this.stationUi.showShip();
  }

  /** Photo mode, from the pause sheet: everything holds still and the camera is free. */
  /** The controls, all on show over whatever is behind, for the pilot to move about. Nothing flies meanwhile. */
  /**
   * Stops the game and points at each control in turn. It comes by itself before the first
   * lesson, and can be asked for again from the settings.
   */
  private openTour(): void {
    if (this.mode !== 'flight' || this.departure || this.tour.open) return;
    this.menus.close();
    this.map.hide();
    this.stationUi.hide();
    this.shipView = false;
    this.renderer.setViewShift(0);
    this.paused = true;
    this.hud.setVisible(true);
    this.hud.setHint(null);
    this.input.setVisible(true);
    this.input.setTouring(true);
    this.audio.engine(0, 0, 0, false);
    // Nothing to point at (no touch controls on this screen): count it as seen.
    if (!this.tour.show()) this.closeTour();
  }

  private closeTour(): void {
    this.tour.hide();
    this.input.setTouring(false);
    this.save.school.toured = true;
    this.writeSave();
    this.resume();
  }

  private openArrange(back: () => void): void {
    this.menus.close();
    this.arrangeBack = back;
    this.arrangeHud = !this.hud.root.hidden;
    this.hud.setVisible(false);
    this.input.setVisible(true);
    this.input.setArranging(true);
    this.arrange.show();
  }

  private closeArrange(): void {
    if (!this.arrange.open) return;
    this.arrange.hide();
    this.input.setArranging(false);
    // Back to the settings sheet it was opened from: the controls stay put away until the pilot is flying again.
    this.input.setVisible(false);
    this.input.clearActions();
    this.hud.setVisible(this.arrangeHud);
    this.writeSave();
    const back = this.arrangeBack;
    this.arrangeBack = null;
    back?.();
  }

  private openPhoto(): void {
    if (this.mode !== 'flight') return;
    const p = this.player;
    this.menus.close();
    this.paused = true;
    this.photoView = true;
    this.photoDistance = 1;
    this.photoShot = false;
    this.input.setVisible(false);
    this.hud.setVisible(false);
    this.audio.engine(0, 0, 0, false);
    p.model.setExteriorVisible(true);
    // Nothing is moving, so there is frame time to spare: draw as sharp as the phone allows.
    this.renderer.sharpest();
    // Start on the rear quarter, near where the chase camera was.
    this.cameraRig.orbitYaw = Math.atan2(-p.state.forward.x, -p.state.forward.z) + 0.5;
    this.cameraRig.orbitPitch = 0.22;
    this.photo.show();
  }

  private closeShip(): void {
    this.writeSave();
    this.resume();
  }

  private setCourse(id: string | null): void {
    this.nav = id ? (navPointById(id) ?? null) : null;
    if (this.nav) this.hud.toast(`Course set: ${this.nav.name}`);
  }

  // ===========================================================================
  // Frame loop
  // ===========================================================================

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    if (this.contextLost || document.hidden) {
      this.last = now;
      return;
    }
    // Battery saver: let every other screen refresh go by.
    if (!frameDue(now, this.last, this.frameGap)) return;
    const frameMs = now - this.last;
    this.last = now;
    const dt = Math.min(0.05, Math.max(0.001, frameMs / 1000));
    const r = this.renderer;
    r.resize();
    this.hud.resize(r.width, r.height, viewCentre(r.lift) * r.height, displayFloor(r.width, r.height));

    if (!this.paused) {
      this.time += dt;
      if (this.mode === 'flight') {
        // Only let resolution adapt during real gameplay frames.
        // Measured against the frame budget in force, so the saver's slower pace is not read as a struggling phone.
        r.adapt(this.frameGap > 0 ? frameMs * 0.5 : frameMs);
        this.updateFlight(dt);
      } else if (this.mode === 'dead') {
        this.updateDead(dt);
      } else {
        this.orbitDragged = Math.max(0, this.orbitDragged - dt);
        this.player.model.setThrust(0, this.time);
      }
      this.updateCameraAndWorld(dt);
      if (this.mode === 'flight') this.updateHud(dt);
      // The score follows the flying: a pulse in a fight, quicker as the hull fails; a shimmer at cruise.
      const flying = this.mode === 'flight';
      const mood = moodFor({ flying, hostiles: this.combat.hostileCount, cruising: this.player.state.cruising, racing: this.racing.active !== null });
      this.audio.music(dt, mood, mood === 'combat' ? 1 - this.player.hull / this.player.stats.hull : 0);
    } else {
      // Paused. Start on a controller backs out one step, as Escape does on a keyboard.
      if (this.input.padStart()) this.closeTop();
      if (this.shipView || this.photoView) {
        // The world holds still; only the camera moves.
        this.orbitDragged = Math.max(0, this.orbitDragged - dt);
        this.updateCameraAndWorld(dt, true);
      }
    }
    r.render();
    if (this.sampleAsked) {
      const { cols, rows, resolve } = this.sampleAsked;
      this.sampleAsked = null;
      resolve(r.sample(cols, rows));
    }
    if (this.photoShot) {
      // Read the picture back in the same turn it was drawn, while it is still in the buffer.
      this.photoShot = false;
      const name = photoName(new Date());
      this.canvas.toBlob((blob) => (blob ? this.photo.present(blob, name) : this.photo.failed()), 'image/jpeg', 0.92);
    }
  };

  /** Everything that follows the star overhead: the colour of its light, and the sky it hangs in. */
  private enterSystem(star: StarDef): void {
    this.star = star;
    const [r, g, b] = star.tint;
    this.sunLight.color.setHex(0xfff4e0).multiply(tmpColor.setRGB(r, g, b));
    this.cameraRig.setSunTint(r, g, b);
    this.sky.setSystem(STARS.indexOf(star));
    // The other sun is far beyond sight: do not ask the graphics card about it at all.
    this.suns.forEach((sun, index) => {
      sun.group.visible = STARS[index] === star;
    });
  }

  /** @param frozen move the camera only: the world's clocks stand still */
  private updateCameraAndWorld(cameraDt: number, frozen = false): void {
    const dt = frozen ? 0 : cameraDt;
    const p = this.player;
    const r = this.renderer;
    const state = p.state;
    const cruise = state.cruiseCharge;
    this.sunlight = sunlightAt(state.position);

    p.model.group.position.copy(state.position);
    p.model.group.quaternion.copy(state.quaternion);

    if (this.mode === 'dead') {
      this.cameraRig.wreck(cameraDt, state, p.model.geo.radius, this.crashFloor);
    } else if (this.photoView) {
      this.cameraRig.orbit(cameraDt, state.position, p.model.geo.radius, false, this.photoDistance);
    } else if (this.departure) {
      this.cameraRig.watch(cameraDt, this.departure.eye, state.position);
    } else if (this.mode === 'flight' && !this.shipView) {
      this.cameraRig.update(dt, state, p.model, cruise, this.sunlight, this.input.flight);
    } else {
      this.cameraRig.orbit(cameraDt, state.position, p.model.geo.radius, this.orbitDragged <= 0);
    }
    const camera = r.camera;

    // Lighting: sun, planetshine from the nearest body, and a weak camera fill
    // so a ship in shadow is still readable on a small screen.
    const star = starAt(state.position);
    if (star !== this.star) this.enterSystem(star);
    const toSun = tmpA.subVectors(starPosition(star), state.position);
    const sunDistance = Math.max(1, toSun.length());
    toSun.multiplyScalar(1 / sunDistance);
    this.sunLight.position.copy(toSun);
    this.sunLight.intensity = 3 * this.sunlight;
    this.assets.setSun(toSun, this.sunlight);

    // Exposure, as an eye or a camera would set it: stopped down with the sun
    // in view, opened up in a planet's shadow. Eased, so it reads as adapting.
    const facing = Math.max(0, tmpB.set(0, 0, -1).applyQuaternion(camera.quaternion).dot(toSun));
    const apparent = Math.min(1, (star.radius * 16) / sunDistance);
    const glare = Math.pow(facing, 8) * this.sunlight * (0.4 + 0.6 * apparent);
    const exposure = 1 - 0.3 * glare + 0.2 * (1 - this.sunlight);
    r.gl.toneMappingExposure += (exposure - r.gl.toneMappingExposure) * damp(1.6, cameraDt);
    const near = nearestSphere(state.position);
    this.nearSphere = near.sphere;
    this.altitude = near.altitude;
    if (!near.sphere.isStar && near.altitude < near.sphere.radius * 3) {
      const planet = this.planets.planets.find((pl) => pl.def.id === near.sphere.id);
      const toBody = tmpB.subVectors(near.sphere.center, state.position).normalize();
      // Only the sunlit side of a planet shines back at you.
      const lit = Math.max(0, 0.5 - 0.5 * toBody.dot(toSun));
      this.shine.position.copy(toBody);
      if (planet) this.shine.color.copy(planet.tint);
      this.shine.intensity = 1.1 * lit * (1 - near.altitude / (near.sphere.radius * 3));
    } else {
      this.shine.intensity = 0;
    }
    this.fill.position.copy(tmpB.subVectors(camera.position, state.position).normalize());
    this.fill.intensity = this.mode === 'flight' && !this.shipView ? 0.6 : 1.1;

    camera.updateMatrixWorld();
    this.sky.update(camera);
    for (const sun of this.suns) sun.update(this.time);
    this.gates.update(dt, this.time, camera.position);
    this.planets.update(dt, camera, r.height);
    this.asteroids.update(this.time, camera, this.sunlight);
    this.stations.update(dt, this.time, camera.position);
    this.traffic.update(dt, this.time, camera.position);
    this.eventProps.update(dt, this.time);
    this.pois.update(dt, this.time, camera.position);
    this.fx.update(dt, camera, state.velocity, cruise);

    // Nebula: how deep in the gas the ship is, and the weather in there.
    murkAt(state.position, this.murk);
    if (this.lightning.update(dt, this.murk.depth)) {
      this.audio.thunder();
      this.scopeStatic = 0.6;
    }
    if (this.murk.depth <= 0) this.lightning.calm();
    this.scopeStatic = Math.max(0, this.scopeStatic - dt);
    this.murkView.update(dt, camera.position, this.murk.cloud, this.murk.depth, this.lightning.flash, this.lightning.bearing);
  }

  // ===========================================================================
  // Flight
  // ===========================================================================

  private handleActions(): void {
    const input = this.input;
    const p = this.player;
    if (input.consume('pause')) return this.pause();
    if (input.consume('map')) return this.openMap();
    if (input.consume('ship')) return this.openShip();
    if (input.consume('camera')) {
      const mode = this.cameraRig.cycle();
      this.save.settings.camera = mode;
      this.hud.toast(`${CAMERA_MODES[mode]} view`);
    }
    if (input.consume('assist')) {
      const s = this.save.settings;
      s.assist = !s.assist;
      input.flight.assist = s.assist;
      this.hud.toast(s.assist ? 'Flight assist on' : 'Flight assist off: Newtonian drift');
    }
    if (input.consume('target')) {
      const target = this.combat.cycleTarget(p.state.position);
      if (target) this.audio.click();
      else {
        this.audio.deny();
        this.hud.toast('No hostiles on scope');
      }
    }
    if (input.consume('flare')) {
      if (this.combat.dropFlare(p)) this.audio.flare();
      else this.audio.deny();
    }
    if (input.consume('missile')) {
      if (this.save.missiles <= 0) {
        this.audio.deny();
        this.hud.toast('Missile rack empty', 'bad');
      } else if (this.combat.fireMissile(p)) {
        this.save.missiles--;
        this.audio.missile();
      } else {
        this.audio.deny();
        this.hud.toast('No target for missile');
      }
    }
    if (input.consume('cruise')) {
      if (this.cruiseOn) {
        this.cruiseOn = false;
      } else {
        this.cruiseOn = true;
        this.audio.click();
        // Inside a mass lock the drive arms and engages by itself once clear.
        if (this.env.massLocked) this.hud.toast(`Cruise armed. ${this.massLockReason()}`);
        else if (!this.nav) this.hud.toast('Cruise drive spooling. Set a course on the map for auto-steer.');
      }
    }
    if (input.consume('dock')) {
      if (this.autoDock) this.cancelAutoDock();
      else if (this.dockable) {
        // The pilot only has to ask: the approach computer flies the ship in.
        this.autoDock = this.dockable;
        this.autoDockTime = 0;
        this.cruiseOn = false;
        this.audio.click();
        this.hud.toast(`Docking at ${this.portName(this.autoDock)}. Autopilot has the ship; brake to cancel.`, 'info', 2600);
        this.voice.say('docking');
      }
    }
  }

  private cancelAutoDock(): void {
    if (!this.autoDock) return;
    this.autoDock = null;
    this.hud.toast('Docking cancelled');
  }

  /** The ship is at the port: fade, then the station screen. */
  private finishDocking(station: Station): void {
    this.autoDock = null;
    this.mode = 'docked'; // freeze flight during the fade
    this.input.setVisible(false);
    this.transition(() => this.dock(station));
  }

  /** The stations of the system the ship is in: news travels between them, not through the gate. */
  private localStations(): Station[] {
    return this.stations.list.filter((station) => !this.holds.has(station) && stationStar(station.def) === this.star);
  }

  /** Where the nav computer steers for a destination: the place itself, or this system's gate on the way to it. */
  private navLeg(nav: NavPoint): NavPoint {
    if (starAt(nav.pos) === this.star) return nav;
    return navPointById(gateIn(this.star).id) ?? nav;
  }

  /** The ring: flown through, it takes the ship; a jump under way is seen through to the far side. */
  private tendGate(dt: number): void {
    this.gateRest = Math.max(0, this.gateRest - dt);
    const run = this.jump;
    if (run) {
      const cue = run.update(dt, this.jumpReady);
      if (cue === 'cross') this.crossGate(run);
      else if (cue === 'done') this.endJump(true);
      if (run.stage === 'through' && !this.jumpReady) {
        // The far system is still being made: the ship waits at the gate rather than flying on blind,
        // and a wait long enough to notice says what it is for.
        const state = this.player.state;
        state.position.copy(this.jumpExit);
        this.lastPosition.copy(this.jumpExit);
        // By the wall clock: making worlds leaves few frames, so game time hardly moves while it happens.
        this.jumpWhite.classList.toggle('long', performance.now() - this.jumpHeldSince > 900);
      } else {
        this.jumpWhite.classList.remove('long');
      }
      if (this.jump) this.jumpWhite.style.opacity = run.white.toFixed(3);
      return;
    }
    if (this.gateRest > 0 || this.autoDock || this.racing.active || !this.player.alive) return;
    const gate = gateIn(this.star);
    if (!crossedGate(gate, this.lastPosition, this.player.state.position)) return;
    const twin = GATES.find((g) => g.id === gate.twin);
    if (!twin) return;
    this.jump = new JumpRun(gate, twin);
    this.jumpReady = false;
    this.audio.jump();
    this.cameraRig.shake(0.5);
  }

  /** The instant nothing can be seen: the ship is moved to the far gate, and what was round it is left behind. */
  private crossGate(run: JumpRun): void {
    const p = this.player;
    const state = p.state;
    const left = this.abandonEscort();
    this.combat.clear();
    this.endEvent();
    exitPoint(run.from, run.to, state.position, state.velocity, tmpA);
    state.position.copy(tmpA);
    this.jumpExit.copy(tmpA);
    this.jumpHeldSince = performance.now();
    state.dropCruise();
    this.cruiseOn = false;
    const speed = state.velocity.length();
    const out = exitSpeed(speed);
    if (speed > out) state.velocity.multiplyScalar(out / speed);
    this.lastPosition.copy(state.position);
    this.cameraRig.reset(state);
    this.encounterTimer = Math.max(this.encounterTimer, 25);
    if (left) this.hud.toast(left, 'bad', 5000);
    const star = STARS.find((s) => s.id === run.to.star) ?? SUN;
    this.jumpNote.textContent = `Charting the ${star.name} system`;
    if (this.planets.built.has(star.id)) this.jumpReady = true;
    else void this.raiseSystem(star);
  }

  /**
   * Makes a system's worlds the first time a ship arrives, behind the white of the jump.
   * Asked twice for the same system, it makes them once; if making them fails, the jump
   * still lets go, and the next arrival tries again.
   */
  private raiseSystem(star: StarDef): Promise<void> {
    let run = this.raising.get(star.id);
    if (!run) {
      const r = this.renderer;
      const defs = BODIES.filter((body) => starOf(body) === star);
      const made: Promise<void> = this.planets
        .build(this.baker, this.profile.planetTexture, r.pixelRatio, () => undefined, defs)
        .then(() => {
          r.gl.compile(r.farScene, r.farCamera);
        })
        .catch((error: unknown) => console.warn(`Could not chart the ${star.name} system`, error))
        .finally(() => this.raising.delete(star.id));
      this.raising.set(star.id, made);
      run = made;
    }
    return run.finally(() => {
      this.jumpReady = true;
    });
  }

  /** Clears a jump away. @param arrived the ship came out the far side, rather than the jump being cut short */
  private endJump(arrived: boolean): void {
    const run = this.jump;
    this.jump = null;
    this.jumpWhite.style.opacity = '0';
    this.jumpWhite.classList.remove('long');
    if (!run || !arrived) return;
    this.gateRest = JUMP.rest;
    const star = STARS.find((s) => s.id === run.to.star) ?? SUN;
    const first = !this.discoveredSet.has(star.id);
    this.hud.toast(first ? `${star.name} system. Nobody here knows your name yet.` : `${star.name} system`, 'info', first ? 6000 : 3500);
    this.voice.say('jump');
    this.writeSave();
  }

  private massLockReason(): string {
    if (this.racing.active) return 'Drive is disabled during a race.';
    if (this.nearestHostile() < 5000) return 'Jammed: hostiles nearby.';
    if (this.asteroids.fieldAt(this.player.state.position, 500)) return 'Mass lock: asteroid field.';
    return 'Mass lock: too close to a station or planet.';
  }

  private nearestHostile(): number {
    let best = Infinity;
    const pos = this.player.state.position;
    for (const enemy of this.combat.enemies) best = Math.min(best, enemy.position.distanceTo(pos));
    return best;
  }

  /** Leaving the bay: the ship flies itself out along the port's axis, then the pilot has it. */
  private updateDeparture(dt: number): void {
    const departure = this.departure!;
    const p = this.player;
    const done = departure.update(dt);
    departure.place(p.state.position, p.state.velocity);
    p.state.speed = departure.speed;
    p.state.angular.set(0, 0, 0);
    p.model.setThrust(departure.thrust, this.time);
    this.audio.engine(departure.thrust, 0, 0, true);
    if (!done) return;
    this.departure = null;
    this.hud.setVisible(true);
    this.input.setVisible(true);
    this.input.clearActions();
    this.cameraRig.reset(p.state, true);
  }

  private updateFlight(dt: number): void {
    const p = this.player;
    const state = p.state;
    const input = this.input;
    const save = this.save;
    save.playTime += dt;

    if (this.departure) return this.updateDeparture(dt);
    // A new pilot is shown round the controls before being asked to use them.
    if (this.school.tourDue) return this.openTour();
    input.update(dt);
    this.handleActions();
    if (this.mode !== 'flight' || this.paused) return;
    const flight = input.flight;

    // --- Environment: what limits the cruise drive here ----------------------
    const body = this.nearSphere ?? nearestSphere(state.position).sphere;
    const altitude = state.position.distanceTo(body.center) - body.radius;
    const lockAltitude = body.isStar ? body.radius * 0.9 : body.radius * 0.3 + 400;
    const nearStation = this.stations.nearest(state.position);
    const stationGap = nearStation.distance - nearStation.station.radius - 500;
    const inField = this.asteroids.fieldAt(state.position, 500) !== null;
    const hostileRange = this.nearestHostile();
    const env = this.env;
    env.massLocked = altitude < lockAltitude || stationGap < 0 || inField || hostileRange < 5000 || this.racing.active !== null;
    let limit = p.stats.cruiseSpeed;
    limit = Math.min(limit, Math.max(0, altitude - lockAltitude) * 1.2, Math.max(0, stationGap) * 1.2);
    for (const field of this.asteroids.fields) {
      const gap = state.position.distanceTo(field.center) - field.def.radius - 500;
      limit = Math.min(limit, Math.max(0, gap) * 0.8);
    }
    // A course to the other system is flown to this one's gate first.
    const nav = this.nav ? this.navLeg(this.nav) : null;
    const far = this.nav !== nav ? this.nav : null;
    let navGap = Infinity;
    if (nav) {
      navGap = state.position.distanceTo(nav.pos) - arrivalRadius(nav);
      limit = Math.min(limit, Math.max(0, navGap) * 0.8);
    }
    env.cruiseLimit = limit;

    // --- Cruise drive ---------------------------------------------------------
    if (this.cruiseOn) {
      if (flight.brake) {
        this.cruiseOn = false;
      } else if (env.massLocked && state.cruiseCharge > 0) {
        // Forced out of cruise (armed-but-waiting drives stay armed).
        this.cruiseOn = false;
        this.hud.toast(`Cruise disengaged. ${this.massLockReason()}`, 'bad');
      } else if (nav && navGap < 260 && state.cruiseCharge > 0) {
        this.cruiseOn = false;
        if (nav.type === 'gate') this.hud.toast(far ? `${nav.name}. Fly through the ring: ${far.name} is on the far side.` : `Arrived: ${nav.name}. Fly through the ring to jump.`, 'good', 5000);
        else this.hud.toast(nav.type === 'station' ? `Arrived: ${nav.name}. Tap Dock and the autopilot takes you in.` : `Arrived: ${nav.name}`, 'good', nav.type === 'station' ? 4500 : 3200);
        this.audio.chime();
      }
    }
    flight.cruise = this.cruiseOn;
    // Nav assist: with a course set, the cruise drive steers itself (and
    // routes around planets) unless the pilot is steering.
    if (this.cruiseOn && nav && !input.steering) {
      routeAround(state.position, nav.pos, tmpC);
      steerToward(state, tmpC, steer, 2.6);
      flight.pitch = steer.pitch;
      flight.yaw = steer.yaw;
    }

    // --- Fly ------------------------------------------------------------------
    this.lastPosition.copy(state.position);
    if (flight.boost && p.energy <= 1) flight.boost = false;
    const docking = this.autoDock;
    if (docking && (flight.brake || this.racing.active)) this.cancelAutoDock();
    if (this.autoDock && docking) {
      this.autoDockTime += dt;
      const out = tmpC.subVectors(docking.port, docking.position).normalize();
      if (stepApproach(state, docking.position, out, docking.radius, dt) || this.autoDockTime > APPROACH_TIMEOUT) {
        this.finishDocking(docking);
        return;
      }
    } else {
      stepFlight(state, flight, p.stats, env, dt);
    }
    this.tendGate(dt);
    if (state.boosting) p.energy = Math.max(0, p.energy - BOOST_DRAIN * dt);
    p.energy = Math.min(p.stats.energy, p.energy + p.stats.energyRegen * dt);
    // What the school needs to know of this frame, and its brief: up for a while at the start of
    // each lesson and after each launch or pause, then out of the way.
    const facts = this.facts;
    if (input.steering) facts.turned += this.lastHeading.angleTo(state.forward);
    this.lastHeading.copy(state.forward);
    facts.speed = state.velocity.length();
    facts.maxSpeed = p.stats.maxSpeed;
    facts.cruising = state.cruising;
    const lesson = this.school.lesson;
    this.briefShown += dt;
    this.hud.setHint(lesson && this.briefShown < BRIEF_SECONDS ? briefFor(lesson, this.save.settings.leftHanded, false, this.input.oneThumb) : null);

    p.sinceHit += dt;
    this.sinceDrain += dt;
    if (p.sinceHit > SHIELD_DELAY) p.shield = Math.min(p.stats.shield, p.shield + p.stats.shield * 0.12 * dt);
    if (state.cruising !== this.wasCruising) {
      this.wasCruising = state.cruising;
      this.audio.cruise(state.cruising);
      this.voice.say(state.cruising ? 'cruise-on' : 'cruise-off');
      if (state.cruising) this.fx.puff(state.position, 30, 0.4, 0x9ad0ff, state.velocity);
    }

    this.collide(dt, body);
    if (!p.alive) return;

    // --- Combat, racing ------------------------------------------------------
    // In a nebula nobody sees far, the pilot's sensors included.
    this.combat.sight = sightAt(this.murk.depth);
    // Upright, one thumb is busy steering: the guns open up by themselves when the nose is on a hostile.
    const auto = input.oneThumb && this.save.settings.autoFire;
    const onTarget = auto && this.combat.hostileCount > 0 && this.combat.onTarget(state, AUTO_CONE, AUTO_REACH);
    input.setAuto(auto, onTarget && !state.cruising && !this.autoDock);
    this.combat.firePlayer(p, dt, (input.fire || onTarget) && !state.cruising && !this.autoDock);
    this.combat.update(dt, p);
    // The missile warning quickens as one closes, and rises in pitch once a flare would work. Read after the
    // missiles have moved, so the light never outlives the missile it was lit for, even by a frame.
    const near = this.combat.nearestInbound(p, this.seeker);
    if (near) {
      this.beepTimer -= dt;
      if (this.beepTimer <= 0) {
        this.beepTimer = beepGap(near.distance);
        this.audio.lockBeep(wouldFool(near.distance, near.closing));
      }
    } else this.beepTimer = 0;
    this.input.setFlare(flareState(near !== null, this.combat.flareCooldown, near?.distance ?? 0, near?.closing ?? 0));
    this.updateEscort(dt);
    this.storyRun.frame(dt, this.time);
    if (state.boosting) this.ride((comfort) => burn(comfort, dt));
    this.racing.update(dt, state.position, save.raceBest);
    if (this.racing.active) this.ghost.update(this.racing.elapsed, this.renderer.camera.position, dt);

    // --- Ship visuals ---------------------------------------------------------
    // Bank into turns: purely cosmetic, the physics never sees it.
    this.bank += (-flight.yaw * 0.55 - this.bank) * Math.min(1, dt * 5);
    p.model.visual.rotation.set(flight.pitch * 0.06, 0, this.bank);
    const thrust = state.cruising ? 1.8 : state.boosting ? 1.5 : flight.brake ? 0 : flight.throttle;
    const health = p.hull / p.stats.hull;
    p.model.setThrust(thrust * engineFlicker(health, this.time), this.time);
    // A hurt ship shows it. Not from the cockpit: the pilot cannot see their own tail.
    if (health < SPARK_BELOW) {
      const wound = this.wound.step(health, dt);
      if (this.cameraRig.mode !== 2 && !state.cruising) {
        if (wound.worsened) this.fx.spark(state.position, 0xffc890, 2.6);
        if (wound.vent || wound.fire || wound.sparks) {
          tmpA.copy(PLAYER_WOUND).applyQuaternion(state.quaternion).add(state.position);
          tmpB.copy(WOUND_JET).applyQuaternion(state.quaternion);
          this.fx.wound(tmpA, state.velocity, tmpB, 1, wound.vent, wound.fire, wound.sparks);
        }
      }
    } else {
      this.wound.reset();
    }
    this.audio.engine(flight.brake ? 0 : flight.throttle, state.boosting ? 1 : 0, state.cruiseCharge, true);

    // --- Random events: pods are scooped by flying through them -----------------
    const event = this.events.active;
    if (event?.kind === 'salvage') {
      // Reach a little further at speed, so a fast pass between two frames still counts.
      const pod = this.eventProps.podNear(state.position, SCOOP_RANGE + state.speed * dt * 0.5);
      if (pod >= 0) this.scoopPod(pod);
    } else if (this.eventProps.stricken && state.position.distanceToSquared(this.eventProps.position) < 4000 * 4000) {
      const wound = this.eventWound.step(0.25, dt, 0.8);
      if (wound.vent || wound.sparks) {
        const hull = this.eventProps.freighter.group;
        tmpA.set(4, 6, 10).applyQuaternion(hull.quaternion).add(hull.position);
        tmpB.set(0.5, 0.8, 0.2).normalize().applyQuaternion(hull.quaternion);
        this.fx.wound(tmpA, ZERO, tmpB, 2.2, wound.vent, 0, wound.sparks);
      }
    }

    // --- Docking --------------------------------------------------------------
    const refusal = dockRefusal(nearStation.distance, nearStation.station.radius, state.cruising, hostileRange, this.racing.active !== null);
    this.sinceLaunch += dt;
    const offered = refusal === null && !this.shut(nearStation.station) && (this.sinceLaunch > LAUNCH_QUIET_SECONDS || nearStation.station !== this.dockedAt);
    this.dockable = offered || this.autoDock === nearStation.station ? nearStation.station : null;

    // --- Slow systems (4 Hz) ---------------------------------------------------
    this.slowTimer -= dt;
    if (this.slowTimer <= 0) {
      this.slowTimer += 0.25;
      this.updateSlow(0.25);
    }
    this.saveTimer += dt;
    if (this.saveTimer > AUTOSAVE_SECONDS) {
      this.saveTimer = 0;
      this.syncSave();
      this.writeSave();
    }
  }

  private collide(dt: number, body: Sphere): void {
    const p = this.player;
    const state = p.state;
    const pos = state.position;

    // Planets, moons and the sun.
    const toShip = tmpA.subVectors(pos, body.center);
    const distanceToCenter = toShip.length();
    const altitude = distanceToCenter - body.radius;
    if (altitude < p.radius) {
      const normal = toShip.multiplyScalar(1 / Math.max(distanceToCenter, 1));
      const impact = bounce(state, normal, 0.3);
      pos.copy(body.center).addScaledVector(normal, body.radius + p.radius);
      state.dropCruise();
      this.cruiseOn = false;
      if (impact > 25) {
        this.audio.bump(Math.min(1, impact / 300));
        this.fx.impact(tmpB.copy(pos).addScaledVector(normal, -p.radius * 0.7), normal, Math.min(9, 2 + impact / 40), state.velocity);
        this.crash(normal, body);
        this.damagePlayer((impact - 25) * 0.4, null);
        this.crashed = false;
      }
    }
    // Stellar heat.
    this.heat = 0;
    if (body.isStar && altitude < body.radius * 0.55) {
      this.heat = 1 - Math.max(0, altitude) / (body.radius * 0.55);
      this.damagePlayer(this.heat * 45 * dt, null, true);
    }

    // Asteroids.
    const rock = this.asteroids.overlap(pos, p.radius * 0.85);
    if (rock) {
      const normal = tmpA.subVectors(pos, rock.center).normalize();
      const impact = bounce(state, normal, 0.4);
      pos.copy(rock.center).addScaledVector(normal, rock.radius + p.radius * 0.85 + 0.5);
      state.dropCruise();
      this.cruiseOn = false;
      if (impact > 15) {
        this.audio.bump(Math.min(1, impact / 300));
        this.fx.impact(tmpB.copy(pos).addScaledVector(normal, -p.radius * 0.7), normal, Math.min(8, 2 + impact / 40), state.velocity);
        this.crash(normal, null);
        this.damagePlayer((impact - 15) * 0.3, null);
        this.crashed = false;
      }
    }

    // Stations and landmarks: simple bounding spheres.
    for (const station of this.stations.list) {
      if (!station.group.visible) continue;
      // Arriving gently is arriving: a slow touch docks instead of denting the hull.
      const reach = station.radius * 0.42 + p.radius;
      if (station === this.dockable && state.speed < DOCK_CONTACT_SPEED && pos.distanceToSquared(station.position) <= reach * reach) {
        this.finishDocking(station);
        return;
      }
      this.bounceOff(station.position, station.radius * 0.42);
    }
    for (const poi of this.pois.list) {
      if (poi.radius > 0 && poi.group.visible) this.bounceOff(poi.position, poi.radius);
    }
    // A gate's frame is metal: the nearest stretch of it is treated as a ball the width of the ring.
    const gate = this.gates.in(this.star);
    if (gate.group.visible && !this.jump && framePoint(gate.def, pos, tmpC)) this.bounceOff(tmpC, JUMP.tube);
  }

  private bounceOff(center: Vector3, radius: number): void {
    const p = this.player;
    const pos = p.state.position;
    const reach = radius + p.radius;
    if (pos.distanceToSquared(center) > reach * reach) return;
    const normal = tmpA.subVectors(pos, center).normalize();
    const impact = bounce(p.state, normal, 0.35);
    pos.copy(center).addScaledVector(normal, reach + 0.5);
    p.state.dropCruise();
    this.cruiseOn = false;
    if (impact > 30) {
      this.audio.bump(Math.min(1, impact / 300));
      this.fx.impact(tmpB.copy(pos).addScaledVector(normal, -p.radius * 0.7), normal, Math.min(8, 2 + impact / 40), p.state.velocity);
      this.crash(normal, null);
      this.damagePlayer((impact - 30) * 0.3, null);
      this.crashed = false;
    }
  }

  /** Notes what the ship has just hit, in case the damage that follows is the end of it. */
  private crash(normal: Vector3, floor: Sphere | null): void {
    this.crashNormal.copy(normal);
    this.crashFloor = floor;
    this.crashed = true;
  }

  private damagePlayer(amount: number, _from: Vector3 | null, silent = false): void {
    const p = this.player;
    if (!p.alive || amount <= 0 || this.mode !== 'flight') return;
    const absorbed = Math.min(p.shield, amount);
    p.shield -= absorbed;
    p.hull -= amount - absorbed;
    p.sinceHit = 0;
    // Passengers feel every knock. (Not the slow cooking of flying too near the sun, which is warned of.)
    if (!silent) this.ride((comfort) => jolt(comfort, amount));
    if (!silent) {
      this.cameraRig.shake(Math.min(0.7, 0.15 + amount / 60));
      this.hud.flashDamage();
      this.audio.hit(absorbed >= amount);
      if (amount > 4 && this.cruiseOn) {
        this.cruiseOn = false;
        p.state.dropCruise();
      }
    }
    if (p.hull <= 0) return this.die();
    // Said once each time things turn bad, not on every hit.
    if (p.hull < p.stats.hull * 0.25) {
      if (!this.warnedHull) this.voice.say('hull-critical');
      this.warnedHull = true;
    } else if (p.shield <= 0 && absorbed > 0) {
      if (!this.warnedShield) this.voice.say('shields-down');
      this.warnedShield = true;
    }
  }

  /**
   * The hull has failed. The ship does not simply vanish: it tumbles and
   * breaks up for a moment (updateDead), then goes up.
   */
  private die(): void {
    const p = this.player;
    this.endJump(false);
    p.alive = false;
    p.hull = 0;
    this.autoDock = null;
    this.mode = 'dead';
    this.deathTimer = DEATH_SECONDS;
    this.deathClock = 0;
    this.deathStage = 0;
    this.crashDeath = this.crashed;
    if (!this.crashed) this.crashFloor = null;
    const rng = this.rng;
    this.deathSpin.set(rng.range(-1, 1), rng.range(-1, 1), rng.range(-1, 1)).normalize().multiplyScalar(rng.range(2.2, 3.6));
    this.fx.pop(p.state.position, p.radius * 0.8, p.state.velocity);
    this.audio.shipLost(DEATH_FUSE);
    this.audio.engine(0, 0, 0, false);
    this.audio.setInterior(false);
    this.cameraRig.shake(1);
    p.model.setExteriorVisible(true);
    p.model.setThrust(0, this.time);
    p.state.velocity.multiplyScalar(this.crashed ? 0.5 : 0.35);
    p.state.dropCruise();
    this.cruiseOn = false;
    this.hud.setVisible(false);
    this.input.setVisible(false);
    this.racing.abort('Ship lost');
  }

  private updateDead(dt: number): void {
    const p = this.player;
    const state = p.state;
    state.position.addScaledVector(state.velocity, dt);
    this.deathClock += dt;
    if (this.deathStage < DEATH_POPS) {
      // Still in one piece, just: out of control, with fires breaking out along the hull.
      const spin = this.deathSpin.length() * dt;
      state.quaternion.multiply(tmpQ.setFromAxisAngle(tmpA.copy(this.deathSpin).normalize(), spin)).normalize();
      if (this.deathClock >= ((this.deathStage + 1) * DEATH_FUSE) / (DEATH_POPS + 1)) {
        this.deathStage++;
        const rng = this.rng;
        const at = tmpA.set(rng.range(-0.5, 0.5), rng.range(-0.2, 0.3), rng.range(-0.8, 0.8)).multiplyScalar(p.radius).applyQuaternion(state.quaternion).add(state.position);
        this.fx.pop(at, p.radius * 0.6, state.velocity);
        this.cameraRig.shake(0.5);
      }
    } else if (this.deathStage === DEATH_POPS && this.deathClock >= DEATH_FUSE) {
      this.deathStage++;
      this.fx.detonate(state.position, p.radius, state.velocity, 30, this.save.ship.primary, this.crashDeath ? this.crashNormal : undefined);
      p.model.group.visible = false;
      this.cameraRig.shake(1);
      // Restart the CSS animation: the screen whites out and clears.
      this.whiteout.classList.remove('on');
      void this.whiteout.offsetWidth;
      this.whiteout.classList.add('on');
    }
    this.combat.update(dt, p);
    if (this.deathTimer <= 0) return;
    this.deathTimer -= dt;
    if (this.deathTimer > 0) return;
    const result = applyDeath(this.save);
    const lines = [`Insurance excess: ${credits(result.fee)}.`];
    if (result.lostCargo > 0) lines.push(`${result.lostCargo} units of cargo lost.`);
    for (const mission of result.failed) lines.push(`Contract failed: ${mission.title}.`);
    const left = this.abandonEscort();
    if (left) lines.push(left);
    this.moods.clear();
    this.storyRun.reset();
    this.hud.hushRadio();
    this.writeSave();
    this.combat.clear();
    this.endEvent();
    this.menus.showDeath(lines);
  }

  /** A drain beam takes weapon power and shields, but never touches the hull. */
  private drainPlayer(energy: number, shield: number): void {
    const p = this.player;
    if (!p.alive || this.mode !== 'flight') return;
    p.energy = Math.max(0, p.energy - energy);
    p.shield = Math.max(0, p.shield - shield);
    // Shields don't start recharging while the beam is on.
    p.sinceHit = Math.min(p.sinceHit, 1.5);
    this.sinceDrain = 0;
  }

  private enemyDestroyed(enemy: Enemy): void {
    const save = this.save;
    save.kills++;
    this.facts.kills++;
    save.killsBy[enemy.faction]++;
    // A bounty mark pays through its contract; a mother's young pay nothing, or she would be a mint.
    const bounty = enemy.boss || enemy.mother ? 0 : enemy.reward;
    if (bounty > 0) {
      save.credits += bounty;
      this.hud.toast(`${enemy.name} destroyed · +${credits(bounty)}`, 'good');
    }
    // A ship the League's work had named: the story pays for it, and says what it meant.
    if (this.storyRun.enemyDestroyed(enemy)) {
      if (enemy.boss) this.cameraRig.shake(0.5);
      return;
    }
    const wanted = wantedIndex(enemy.bounty);
    const carrier = carrierIndex(enemy.bounty);
    const great = bossFromTag(enemy.bounty);
    if (great) {
      // One of the factions' great ships: paid on the spot, and every station in the system hears of it.
      const def = bossAt(great.faction, great.index);
      if (great.index === save.bossesDown[great.faction]) {
        save.bossesDown[great.faction]++;
        save.credits += def.prize;
        const before = { ...save.standing };
        for (const station of this.localStations()) gainStanding(save.standing, station.def.id, GAINS.carrier);
        this.hud.toast(`${bossTitle(def)} is destroyed · +${credits(def.prize)}`, 'good', 7000);
        this.toastPromotions(before);
        this.audio.chime();
        this.voice.say('contract');
        this.cameraRig.shake(0.7);
      }
      this.bossFight = null;
    } else if (carrier >= 0) {
      // The carrier: the biggest prize going, paid on the spot, and every station in the system hears of it.
      const def = carrierAt(carrier);
      if (carrier === save.carriersDown) {
        save.carriersDown++;
        save.credits += def.prize;
        const before = { ...save.standing };
        for (const station of this.localStations()) gainStanding(save.standing, station.def.id, GAINS.carrier);
        this.hud.toast(`The carrier ${def.name} is destroyed · +${credits(def.prize)}`, 'good', 7000);
        this.toastPromotions(before);
        this.audio.chime();
        this.voice.say('contract');
        this.cameraRig.shake(0.7);
      }
      this.carrierFight = null;
    } else if (wanted >= 0) {
      // A wanted pirate: paid on the spot, and every station in the system hears of it.
      const paid = collectWanted(save.wantedTaken, wanted);
      if (paid > 0) {
        save.credits += paid;
        const before = { ...save.standing };
        for (const station of this.localStations()) gainStanding(save.standing, station.def.id, GAINS.wanted);
        this.hud.toast(`Wanted: ${enemy.name} brought down · +${credits(paid)}`, 'good', 5000);
        this.toastPromotions(before);
        this.audio.chime();
      }
    } else if (enemy.bounty) {
      const before = { ...save.standing };
      const mission = completeMission(save, enemy.bounty);
      if (mission) {
        this.hud.toast(`Bounty collected: ${enemy.name} · +${credits(mission.reward)}`, 'good');
        this.voice.say('contract');
        this.toastPromotions(before);
        this.audio.chime();
        // Enough of one faction's leaders brought down, and the ship they answer to comes out.
        save.marksDown[enemy.faction]++;
        if (enemy.faction !== 'pirate') {
          const boss = bossDue(enemy.faction, save.marksDown[enemy.faction], save.bossesDown[enemy.faction]);
          const haunt = boss ? navPointById(boss.haunt) : undefined;
          // Only said the once: when this bounty is the one that brings her out.
          if (boss && marksUntilBoss(save.marksDown[enemy.faction] - 1, save.bossesDown[enemy.faction]) > 0) {
            // Not on top of the fight just won, should her ground be this very place.
            this.bountyCooldown.set(bossTag(boss.faction, boss.index), BOSSES.breather);
            this.bossNews = `The ${FACTIONS[enemy.faction].name} have sent out ${bossName(boss)}${haunt ? `, off ${haunt.name}` : ''}. ${credits(boss.prize)} bounty.`;
          }
        }
      }
    }
    // Occasional salvage.
    if (this.rng.chance(enemy.def.kind === 'needle' ? 0.06 : 0.35)) {
      const item = this.rng.pick(['alloys', 'electronics', 'fuel'] as const);
      if (addCargo(save, item, 1, this.player.stats) > 0) this.hud.toast(`Salvaged 1 ${item}`);
    }
  }

  /** For the map: at each station, what in the hold sells best there. */
  private saleLines(): Record<string, string[]> {
    const lines: Record<string, string[]> = {};
    for (const hint of bestSales(this.save, marketDay(this.save.playTime), STATIONS, this.discoveredSet)) {
      const far = systemOf(hint.stationId) !== this.star;
      (lines[hint.stationId] ??= []).push(`Best known price for your ${hint.name}: ${hint.price} each at ${hint.stationName}${far ? ', through the gate' : ''}`);
    }
    return lines;
  }

  /** One line per station where the pilot has just risen a rank. */
  private promotionLines(before: Readonly<Record<string, number>>): string[] {
    return promotions(before, this.save.standing).map(({ stationId, rank }) => `${this.stations.byId(stationId)?.def.name ?? 'A station'} now counts you as ${rank.name}: ${perks(rank)}.`);
  }

  /** One of the alien factions' great ships arrives, escort and all. */
  private meetBoss(def: BossDef, distance: number): boolean {
    const tag = bossTag(def.faction, def.index);
    const boss = this.combat.spawnBoss(def.kind, this.arrivalPoint(distance, tmpA), def.tier, this.player.state.position, bossCall(def), tag, def.escorts);
    this.bossFight = new BossFight(def);
    this.bountyCooldown.set(tag, 60);
    this.combat.target = boss;
    this.voice.say('wanted');
    this.announce(def.faction, `${bossTitle(def)} is here · ${credits(def.prize)} bounty`);
    return true;
  }

  /** Runs a boss fight: it turns once, when she is half done for. */
  private tendBoss(): void {
    const fight = this.bossFight;
    if (!fight) return;
    const tag = bossTag(fight.def.faction, fight.def.index);
    const boss = this.combat.enemies.find((enemy) => enemy.bounty === tag);
    if (!boss) {
      // Lost her: docked, died, or left her far behind. She will be back where she was.
      this.bossFight = null;
      this.bountyCooldown.set(tag, BOSSES.back);
      return;
    }
    if (!fight.update(boss.hull / boss.hullMax)) return;
    boss.extraYoung = fight.def.furyYoung;
    boss.spawnTimer = 0;
    // The Heart does not wait to be hit again before it moves.
    if (boss.def.abilities.blink) boss.wantBlink = true;
    this.hud.toast(`${bossTitle(fight.def)}: ${fight.def.fury.toLowerCase()}`, 'bad', 5000);
    this.audio.warning();
  }

  /** The carrier arrives. @param anyway even if the pirates have not been stung enough yet (tests) */
  private meetCarrier(distance: number, anyway = false): boolean {
    const save = this.save;
    const def = carrierDue(save.wantedTaken.length, save.carriersDown) ?? (anyway ? carrierAt(save.carriersDown) : null);
    if (!def) return false;
    const tag = carrierTag(def.index);
    const carrier = this.combat.spawnCarrier(this.arrivalPoint(distance, tmpA), def.tier, this.player.state.position, def.name, tag, CARRIER.escorts);
    this.carrierFight = new CarrierFight(def);
    this.bountyCooldown.set(tag, 60);
    this.combat.target = carrier;
    this.voice.say('wanted');
    this.carrierHinted = false;
    this.announce('pirate', `The carrier ${def.name} is here · ${credits(def.prize)} for her`);
    return true;
  }

  /** Runs the carrier fight: launches everything at one stage, runs for the jump at the next. */
  private tendCarrier(dt: number): void {
    const fight = this.carrierFight;
    if (!fight) return;
    const carrier = this.combat.enemies.find((enemy) => enemy.def.kind === 'carrier');
    if (!carrier) {
      // Lost her: docked, died, or left her far behind. She will be back where she was.
      this.carrierFight = null;
      return;
    }
    for (const cue of fight.update(dt, carrier.hull / carrier.hullMax)) {
      if (cue.kind === 'scramble') {
        carrier.extraYoung = CARRIER.scrambleExtra;
        carrier.spawnTimer = 0;
        this.hud.toast(`${fight.def.name} is launching everything she has`, 'bad', 5000);
        this.audio.warning();
      } else if (cue.kind === 'run') {
        carrier.fleeing = true;
        this.hud.toast(`${fight.def.name} is running for the jump: ${cue.seconds} seconds`, 'bad', 6000);
        this.audio.warning();
      } else if (cue.kind === 'count') {
        this.hud.toast(`${fight.def.name} jumps in ${cue.seconds} seconds`, 'bad', 3000);
      } else {
        this.combat.jumpAway(carrier);
        this.carrierFight = null;
        this.bountyCooldown.set(carrierTag(fight.def.index), CARRIER.back);
        const haunt = navPointById(fight.def.haunt);
        this.hud.toast(`${fight.def.name} got away. She will be back${haunt ? ` off ${haunt.name}` : ''}.`, 'info', 7000);
      }
    }
  }

  private toastPromotions(before: Readonly<Record<string, number>>): void {
    const lines = this.promotionLines(before);
    // When every station moves at once, one line says it.
    if (lines.length > 2) this.hud.toast(`Word has spread: your standing has risen at every station in ${this.star.name}.`, 'good', 5000);
    else for (const line of lines) this.hud.toast(line, 'good', 5000);
  }

  /** Tells the pilot who has turned up, and the first time, how to fight them. */
  /** A missile is on its way: say so, and the first time, say what to do about it. */
  private missileInbound(): void {
    this.hud.toast('Missile inbound', 'bad');
    this.audio.warning();
    this.voice.say('missile');
    if (this.flareHinted) return;
    this.flareHinted = true;
    this.hud.toast('A flare only fools a missile that is close. Tap Flare when the button lights up.', 'info', 7000);
  }

  private missionDetail(m: Mission): string {
    if (m.kind === 'courier') return duration(m.timeLeft);
    if (m.kind === 'survey') return this.surveyProgress.has(m.id) ? `scanning ${Math.round(((this.surveyProgress.get(m.id) ?? 0) / 6) * 100)}%` : '';
    if (m.kind === 'passenger') return `comfort ${comfortText(m.comfort)}`;
    if (m.kind === 'escort') {
      const run = this.escort;
      if (!run || run.missionId !== m.id) return '';
      return run.stage === 'waiting' ? 'waiting' : `hull ${Math.round(run.hullLeft * 100)}%`;
    }
    return '';
  }

  /** Changes every passenger's comfort, and says so once when one's mood turns for the worse. */
  private ride(change: (comfort: number) => number): void {
    for (const mission of this.save.missions) {
      if (mission.kind !== 'passenger') continue;
      const before = this.moods.get(mission.id) ?? mood(mission.comfort);
      mission.comfort = change(mission.comfort);
      const now = mood(mission.comfort);
      this.moods.set(mission.id, now);
      if (now !== before && MOOD_WARNING[now]) this.hud.toast(MOOD_WARNING[now], 'bad', 4000);
    }
  }

  /** Puts the shuttle of an escort contract out at the edge of the lanes, to wait for the pilot. */
  private tendEscort(): void {
    const mission = this.save.missions.find((m) => m.kind === 'escort');
    if (this.escort && (!mission || mission.id !== this.escort.missionId)) this.endEscort();
    if (!mission || this.escort) return;
    const from = this.stations.byId(mission.from);
    if (!from) return;
    const bound = this.stations.byId(mission.target);
    const lane = escortLane(from.position, bound ? bound.position : tmpA.copy(from.position).multiplyScalar(2), segmentBlocked, tmpB);
    this.escort = new EscortRun(mission.id, mission.mark || 'shuttle');
    this.ward.place(escortMeet(from.position, lane, tmpC), lane);
  }

  private updateEscort(dt: number): void {
    const run = this.escort;
    if (!run) return;
    const ward = this.ward;
    const save = this.save;
    const state = this.player.state;
    const out = run.update(dt, state.position.distanceTo(ward.state.position), state.cruising, save.kills);
    ward.update(dt, this.time, run.stage === 'under-way' ? ESCORT.speed : 0);
    if (out.type === 'started') {
      this.combat.ward = ward;
      this.hud.toast(`The ${run.name} is under way. Stay with her to the jump point.`, 'info', 5000);
      this.audio.chime();
    } else if (out.type === 'ambush') {
      // They come in from ahead and to one side, so there is a moment to meet them.
      const rng = this.rng;
      const at = tmpA.copy(ward.state.position).addScaledVector(ward.lane, ESCORT.ahead);
      at.add(tmpB.set(rng.gauss(), rng.gauss() * 0.4, rng.gauss()).normalize().multiplyScalar(800));
      this.combat.spawnHunters(at, out.ships, Math.min(3, Math.floor(save.kills / 8)));
      this.announce('pirate', out.wave === 0 ? `Raiders are going for the ${run.name}. Hit them and they turn on you` : `More raiders, going for the ${run.name}`);
    } else if (out.type === 'away') {
      const mission = save.missions.find((m) => m.id === run.missionId);
      if (mission) {
        const unmarked = out.hull >= ESCORT.bonusAbove;
        mission.reward = escortPay(mission.reward, out.hull);
        const done = completeMission(save, mission.id);
        if (done) {
          this.hud.toast(`The ${run.name} is away${unmarked ? ', barely scratched' : ''} · +${credits(done.reward)}`, 'good', 6000);
          this.hud.setCredits(save.credits);
          this.voice.say('contract');
          this.audio.chime();
        }
      }
      // Jump to cruise: a flash, and she is gone.
      this.fx.puff(ward.state.position, 70, 0.45, 0x9ad0ff, ward.state.velocity);
      this.endEscort();
      this.writeSave();
    }
  }

  /** A raider's shot has landed on the shuttle. */
  private wardHit(damage: number): void {
    if (this.storyRun.wardHit(damage)) return;
    const run = this.escort;
    if (!run) return;
    const quiet = !run.underFire;
    if (run.hit(damage)) {
      const ward = this.ward;
      const d = ward.state.position.distanceTo(this.player.state.position);
      this.fx.detonate(ward.state.position, ward.radius, ward.state.velocity, 14, 0xe6e8ea);
      this.audio.explosion(true, d);
      abandonMission(this.save, run.missionId);
      this.hud.toast(`The ${run.name} is lost. Contract failed.`, 'bad', 6000);
      this.endEscort();
      this.writeSave();
    } else if (quiet) {
      this.hud.toast(`The ${run.name} is taking fire`, 'bad');
    }
  }

  /** Puts the shuttle away. The contract, if still held, is untouched: she will be waiting again. */
  private endEscort(): void {
    this.escort = null;
    this.combat.ward = null;
    this.ward.hide();
  }

  /**
   * The pilot has docked or been lost. A shuttle still waiting will wait; one already under way
   * has been left to the raiders, and the contract goes with it. Returns the line to say so.
   */
  private abandonEscort(): string {
    const run = this.escort;
    const left = run !== null && run.stage === 'under-way';
    if (left) abandonMission(this.save, run.missionId);
    this.endEscort();
    return left ? `Contract failed: the ${run.name} was left to the raiders.` : '';
  }

  /** Passes the lesson in hand if the pilot has just done it. */
  private schoolCheck(): void {
    const passed = this.school.check(this.facts);
    if (!passed) return;
    this.save.credits += passed.reward;
    this.hud.setCredits(this.save.credits);
    this.audio.chime();
    this.schoolPassed = `Lesson passed: ${passed.lesson.title} \u00b7 +${credits(passed.reward)}`;
    this.hud.toast(this.schoolPassed, 'good', 4000);
    if (passed.graduated) this.hud.toast('Flight school complete. The rest is yours to find.', 'good', 8000);
    this.briefShown = 0;
    this.writeSave();
  }

  private schoolView(): SchoolView | null {
    const lesson = this.school.lesson;
    if (!lesson) return this.schoolPassed ? { progress: 'complete', title: 'The rest is yours to find', brief: '', passed: this.schoolPassed } : null;
    return { progress: this.school.progress, title: lesson.title, brief: briefFor(lesson, this.save.settings.leftHanded, this.mode === 'docked', this.input.oneThumb), passed: this.schoolPassed };
  }

  /** Hold, contracts and kit as they stand, so the next change can be told apart. */
  private snapshotKit(): void {
    const save = this.save;
    this.seen.cargo = Object.values(save.cargo).reduce((sum, units) => sum + units, 0);
    this.seen.missions = save.missions.length;
    this.seen.kit = save.ownedParts.length + save.ownedWeapons.length + Object.values(save.upgrades).reduce((sum, level) => sum + level, 0);
  }

  /** Called after any deal at a station or on the ship screen: what was it? */
  private notePurchases(): void {
    const before = { ...this.seen };
    this.snapshotKit();
    if (this.mode === 'docked' && this.seen.cargo > before.cargo) this.facts.bought++;
    if (this.seen.missions > before.missions) this.facts.contracts++;
    if (this.seen.kit > before.kit) this.facts.refits++;
    this.schoolPassed = '';
    this.schoolCheck();
  }

  private announce(faction: FactionId, text: string): void {
    const def = FACTIONS[faction];
    this.hud.toast(text, 'bad');
    this.audio.warning();
    this.voice.say('hostiles');
    if (this.save.met.includes(faction)) return;
    this.save.met.push(faction);
    this.hud.toast(faction === 'pirate' ? def.tip : `First contact: ${def.name}. ${def.tip}`, 'info', 9000);
  }

  /** A point ahead of the ship that is clear of any planet, for hostiles to arrive at. */
  private arrivalPoint(distance: number, out: Vector3): Vector3 {
    const state = this.player.state;
    out.copy(state.position).addScaledVector(state.forward, distance);
    const near = nearestSphere(out);
    if (near.altitude < 900) {
      const body = near.sphere;
      const up = tmpB.subVectors(out, body.center);
      if (up.lengthSq() < 1) up.subVectors(state.position, body.center);
      out.copy(body.center).addScaledVector(up.normalize(), body.radius + 900);
    }
    return out;
  }

  /** Puts a new event's props out ahead of the ship, a little off to one side, and announces it. */
  private placeEvent(kind: EventKind, distance: number): void {
    const state = this.player.state;
    const at = this.arrivalPoint(distance, tmpA);
    // Off the nose, so it is something to turn toward rather than fly straight into.
    tmpB.set(1, 0, 0).applyQuaternion(state.quaternion);
    at.addScaledVector(tmpB, this.rng.range(-0.3, 0.3) * distance);
    if (kind === 'distress') this.eventProps.showDistress(at, this.rng);
    else this.eventProps.showSalvage(at, this.rng);
    this.eventWound.reset();
    this.hud.toast(EVENTS[kind].call, 'info', 5500);
    if (kind === 'distress') this.voice.say('distress');
    this.audio.chime();
  }

  private scoopPod(index: number): void {
    const save = this.save;
    const at = this.eventProps.takePod(index);
    const left = this.events.scoop();
    // Pods left in a nebula hold what was worth going in there for.
    const rich = this.events.lastRich;
    const wanted = rich ? this.rng.pick(RICH_GOODS) : '';
    const commodity = COMMODITIES.find((c) => c.id === wanted) ?? this.rng.pick(adriftIn(this.star.id));
    const got = addCargo(save, commodity.id, rich ? this.rng.int(2, 3) : this.rng.int(1, 2), this.player.stats);
    const more = left > 0 ? ` · ${left} to go` : '';
    if (got > 0) {
      this.hud.toast(`Scooped ${got} ${commodity.name}${more}`, 'good');
    } else {
      save.credits += POD_SCRAP;
      this.hud.toast(`Hold full: pod sold for scrap · +${credits(POD_SCRAP)}${more}`, 'good');
    }
    this.fx.spark(at, 0xffc85a, 2.2);
    this.audio.chime();
  }

  /** Clears any event in progress without comment (docking, death, back to the title). */
  private endEvent(): void {
    this.events.active = null;
    this.eventProps.hide();
  }

  private discover(id: string): void {
    if (this.discoveredSet.has(id)) return;
    const point = navPointById(id);
    if (!point) return;
    const poi = POIS.find((p) => p.id === id);
    const reward = discoveryReward(point, poi?.reward ?? 0);
    if (!discover(this.save, id, reward)) return;
    this.discoveredSet.add(id);
    if (this.mode === 'flight') {
      this.hud.toast(`Discovered: ${point.name}${reward ? ` · +${credits(reward)}` : ''}`, 'good');
      this.voice.say('discovery');
      this.audio.chime();
    }
  }

  /** Discovery, contracts and encounters: checked four times a second. */
  private updateSlow(dt: number): void {
    const p = this.player;
    const pos = p.state.position;
    const save = this.save;
    const scan = p.stats.scan;

    // Nebulae: say so on the way in and out, and when a pursuit has been shaken off.
    const cloud = this.murk.depth > 0.05 ? this.murk.cloud : this.murk.depth > 0 ? (this.murk.cloud?.id === this.inCloud ? this.murk.cloud : null) : null;
    if ((cloud?.id ?? null) !== this.inCloud) {
      this.inCloud = cloud?.id ?? null;
      if (cloud) {
        this.hud.toast(`Entering ${navPointById(cloud.id)?.name ?? 'a nebula'}. Nobody sees far in here, you included.`, 'info', 6000);
        this.voice.say('murk');
      } else {
        this.hud.toast('Clear of the cloud. Sensors restored.', 'info');
      }
    }
    const shaken = this.combat.takeShaken();
    if (shaken > 0) {
      const all = this.combat.hostileCount === 0;
      this.hud.toast(all ? 'They have lost you in the cloud.' : `${shaken === 1 ? 'One of them has' : `${shaken} of them have`} lost you in the cloud.`, 'good');
      if (all) this.voice.say('clear');
    }

    // Discovery.
    for (const point of navPoints()) {
      if (this.discoveredSet.has(point.id)) continue;
      const d = pos.distanceTo(point.pos);
      let range: number;
      switch (point.type) {
        case 'star':
          range = point.radius * 5;
          break;
        case 'planet':
        case 'moon':
          range = point.radius * 4 + 4000 * scan;
          break;
        case 'station':
          range = 9000 * scan;
          break;
        case 'field':
          range = point.radius + 1500;
          break;
        case 'race':
          range = 2500;
          break;
        case 'gate':
          range = JUMP.notice;
          break;
        default:
          range = (POIS.find((poi) => poi.id === point.id)?.scanRange ?? 2500) * scan;
      }
      if (d < range) this.discover(point.id);
    }

    // Prices the pilot has moved drift back while they are away.
    decayPressure(save.pressure, dt);

    // Contracts.
    for (const mission of tickMissions(save, dt)) this.hud.toast(`Contract failed: ${mission.title}`, 'bad');
    for (const [id, left] of this.bountyCooldown) {
      if (left <= dt) this.bountyCooldown.delete(id);
      else this.bountyCooldown.set(id, left - dt);
    }
    // The carrier lies off her haunt once the pirates have been stung often enough.
    this.tendCarrier(dt);
    if (this.combat.hostileCount === 0 && !p.state.cruising && this.racing.active === null) {
      const carrier = carrierDue(save.wantedTaken.length, save.carriersDown);
      const haunt = carrier ? navPointById(carrier.haunt) : undefined;
      if (carrier && haunt && !this.bountyCooldown.has(carrierTag(carrier.index)) && pos.distanceTo(haunt.pos) <= lairRange(haunt, CARRIER.range)) this.meetCarrier(3200);
    }
    // So do the alien factions' great ships, each in its own ground.
    this.tendBoss();
    if (this.bossNews && this.combat.hostileCount === 0) {
      this.hud.toast(this.bossNews, 'info', 9000);
      this.audio.warning();
      this.bossNews = '';
    }
    if (this.combat.hostileCount === 0 && !p.state.cruising && this.racing.active === null) {
      for (const boss of bossesDue(save.marksDown, save.bossesDown)) {
        const haunt = navPointById(boss.haunt);
        if (!haunt || this.bountyCooldown.has(bossTag(boss.faction, boss.index)) || pos.distanceTo(haunt.pos) > lairRange(haunt, BOSSES.range)) continue;
        this.meetBoss(boss, 3400);
        break;
      }
    }
    // Wanted pirates keep to their haunts; come near one and they come out.
    if (this.combat.hostileCount === 0 && !p.state.cruising && this.racing.active === null) {
      for (const wanted of wantedBoard(save.wantedTaken)) {
        const tag = wantedTag(wanted.index);
        const haunt = navPointById(wanted.haunt);
        if (!haunt || this.bountyCooldown.has(tag) || pos.distanceTo(haunt.pos) > lairRange(haunt, 5000)) continue;
        this.combat.spawnWing('pirate', this.arrivalPoint(3500, tmpA), wanted.tier, pos, { count: 2 + Math.min(2, wanted.tier), mark: wanted.name, bountyId: tag });
        this.bountyCooldown.set(tag, 60);
        this.voice.say('wanted');
        this.announce('pirate', `Wanted: ${wanted.name} is here. ${credits(wanted.bounty)} on their head`);
        break;
      }
    }
    this.tendEscort();
    this.storyRun.tend(dt);
    // What was said on the radio in port is heard once the ship is clear of it.
    if (this.radioHeld.length && !this.departure) this.radio(this.radioHeld.shift()!);
    for (const mission of [...save.missions]) {
      const target = navPointById(mission.target);
      if (!target) continue;
      const d = pos.distanceTo(target.pos);
      if (mission.kind === 'bounty') {
        const present = this.combat.enemies.some((enemy) => enemy.bounty === mission.id);
        if (!present && d < lairRange(target, 6000) && !this.bountyCooldown.has(mission.id) && this.combat.hostileCount === 0 && !p.state.cruising) {
          const tier = Math.min(3, 1 + Math.floor(save.kills / 8));
          const faction = factionAt(mission.target) ?? 'pirate';
          this.combat.spawnWing(faction, this.arrivalPoint(3500, tmpA), tier, pos, { count: 2 + Math.min(2, tier), mark: mission.mark, bountyId: mission.id });
          this.bountyCooldown.set(mission.id, 45);
          this.announce(faction, `${mission.mark} has found you`);
        }
      } else if (mission.kind === 'survey') {
        const range = target.type === 'planet' || target.type === 'moon' ? target.radius * 3.2 : Math.max(target.radius * 2, 2000);
        if (d < range) {
          const progress = (this.surveyProgress.get(mission.id) ?? 0) + dt;
          this.surveyProgress.set(mission.id, progress);
          if (progress >= 6) {
            this.surveyProgress.delete(mission.id);
            const done = completeMission(save, mission.id);
            if (done) {
              this.hud.toast(`Survey complete: ${target.name} · +${credits(done.reward)}`, 'good');
              this.voice.say('contract');
              this.audio.chime();
            }
          }
        }
      }
    }

    // Encounters: each faction holds its own ground, and none of them come
    // close to a station or catch a ship that is only passing through at cruise.
    if (this.combat.hostileCount === 0 && !this.racing.active && !p.state.cruising) {
      const territory = territoryAt(pos);
      if (territory && !nearStation(pos) && !this.storyRun.quiet(pos)) {
        this.encounterTimer -= dt;
        if (this.encounterTimer <= 0) {
          this.encounterTimer = this.rng.range(55, 100);
          const tier = Math.min(3, Math.floor(save.kills / 8) + territory.tier);
          // In the murk they are on top of the pilot before either side sees the other.
          const wing = this.combat.spawnWing(territory.faction, this.arrivalPoint(Math.min(3200, this.combat.sight * 1.8), tmpA), tier, pos);
          const def = FACTIONS[territory.faction];
          this.announce(territory.faction, territory.faction === 'pirate' && wing.length === 1 ? 'Pirate inbound' : def.inbound);
        }
      }
    }
    // Random events: a call for help, or cargo adrift. One at a time, and never on top of a station.
    {
      const conditions = { flying: p.alive, cruising: p.state.cruising, racing: this.racing.active !== null, docking: this.autoDock !== null, hostiles: this.combat.hostileCount, clear: !nearStation(pos) && !this.storyRun.quiet(pos), cloud: this.murk.depth > 0.3 };
      const distance = this.events.active ? pos.distanceTo(this.eventProps.position) : Infinity;
      const outcome = this.events.update(dt, conditions, distance, this.combat.hostileCount);
      if (outcome.type === 'start') {
        // Finds in a nebula are close by: nothing further off would have been noticed.
        this.placeEvent(outcome.kind, this.rng.range(EVENTS[outcome.kind].distance[0], EVENTS[outcome.kind].distance[1]) * (this.events.active?.rich ? 0.5 : 1));
      } else if (outcome.type === 'arrived') {
        // Whoever holds this ground did it; in open space, pirates.
        const faction = territoryAt(pos)?.faction ?? 'pirate';
        this.eventTier = Math.min(2, Math.floor(save.kills / 8));
        this.combat.spawnWing(faction, this.eventProps.position, this.eventTier, pos, { count: 2 });
        this.announce(faction, 'They break off the freighter and turn on you');
      } else if (outcome.type === 'won') {
        const reward = rescueReward(this.eventTier);
        save.credits += reward;
        this.eventProps.depart();
        this.hud.toast(`The freighter is safe and under way${save.shipName ? `. Its captain thanks the ${save.shipName}` : ''} · +${credits(reward)}`, 'good', 4500);
        // The nearest station hears who saved its freighter.
        let nearest = this.stations.list[0]!;
        for (const station of this.stations.list) if (!this.holds.has(station) && station.position.distanceToSquared(pos) < nearest.position.distanceToSquared(pos)) nearest = station;
        const before = { ...save.standing };
        gainStanding(save.standing, nearest.def.id, GAINS.rescue);
        this.toastPromotions(before);
        this.audio.chime();
      } else if (outcome.type === 'lapsed') {
        this.eventProps.hide();
        this.hud.toast(EVENTS[outcome.kind].gone);
      } else if (outcome.type === 'dropped') {
        this.eventProps.hide();
      }
    }
    if (this.combat.target && !this.combat.target.alive) this.combat.target = null;
    // Auto-lock the first hostile so new players always have a target.
    if (!this.combat.target && this.combat.hostileCount > 0) this.combat.cycleTarget(pos);

    // Flight school: has the lesson in hand just been done?
    this.schoolCheck();
  }

  // ===========================================================================
  // HUD
  // ===========================================================================

  private updateHud(dt: number): void {
    const p = this.player;
    const state = p.state;
    const hud = this.hud;
    const camera = this.renderer.camera;
    const pos = state.position;
    const combat = this.combat;

    hud.setBars(p.shield / p.stats.shield, p.hull / p.stats.hull, p.energy / p.stats.energy);
    hud.setReticle(camera, tmpA.copy(pos).addScaledVector(state.forward, 4000));
    const target = combat.target;
    hud.setLead(camera, target ? combat.aimPoint(state, target, tmpB) : null);

    // World markers.
    hud.beginMarkers();
    const gate = this.racing.nextGate();
    if (gate) hud.marker(camera, gate.position, 'gate', '', pos.distanceTo(gate.position), true);
    for (const enemy of combat.enemies) {
      const range = pos.distanceTo(enemy.position);
      // What the sensors cannot make out is not marked.
      if (range > combat.sight) continue;
      hud.marker(camera, enemy.position, enemy === target ? 'locked' : 'hostile', enemy === target ? enemy.name : '', range, true);
    }
    combat.forEachInbound(this.markSeeker);
    // The ghost is marked only while it is on screen: it is something to chase, not to navigate by.
    if (this.ghost.showing) hud.marker(camera, this.ghost.position, 'ghost', '', pos.distanceTo(this.ghost.position), false);
    const nav = this.nav;
    const leg = nav ? this.navLeg(nav) : null;
    if (nav && leg && !gate) hud.marker(camera, leg.pos, 'nav', leg === nav ? nav.name : `${nav.name} · by the gate`, Math.max(0, pos.distanceTo(leg.pos) - leg.radius), true);
    const run = this.escort;
    if (run && this.ward.showing) {
      const at = this.ward.state.position;
      hud.marker(camera, at, 'mission', run.stage === 'waiting' ? `${run.name} · waiting` : `${run.name} ${Math.round(run.hullLeft * 100)}%`, pos.distanceTo(at), true);
    }
    const wanted = this.storyRun.targets();
    for (const target of wanted) hud.marker(camera, target.at, 'mission', target.label, pos.distanceTo(target.at), true);
    for (const mission of this.save.missions) {
      // An escort is flown beside the shuttle, not to where the shuttle is bound.
      if (mission.kind === 'escort' || (nav && mission.target === nav.id)) continue;
      const point = navPointById(mission.target);
      // A job in the other system is not pointed at: there is nothing out that way but the dark.
      if (point && starAt(point.pos) === this.star) hud.marker(camera, point.pos, 'mission', point.name, pos.distanceTo(point.pos), false);
    }
    for (const station of this.stations.list) {
      if (!station.group.visible || (nav && nav.id === station.def.id)) continue;
      // A hold the story is pointing at already has its marker.
      if (this.holds.has(station) && wanted.some((target) => target.at.distanceToSquared(station.position) < 2500)) continue;
      hud.marker(camera, station.position, 'station', this.portName(station), pos.distanceTo(station.position), false);
    }
    for (const ring of this.gates.list) {
      if (!ring.group.visible || (leg && leg.id === ring.def.id)) continue;
      hud.marker(camera, ring.position, 'station', ring.def.name, pos.distanceTo(ring.position), false);
    }
    for (const poi of this.pois.list) {
      if (this.discoveredSet.has(poi.def.id)) continue;
      const d = pos.distanceTo(poi.position);
      if (d < poi.def.scanRange * 8) hud.marker(camera, poi.position, 'unknown', 'Unknown signal', d, false);
    }
    const happening = this.events.active;
    if (happening) {
      // Pods are marked one at a time, nearest first, so the marker leads through all of them.
      const at = happening.kind === 'salvage' ? (this.eventProps.nearestPod(pos, tmpC) ?? this.eventProps.position) : this.eventProps.position;
      hud.marker(camera, at, 'mission', EVENTS[happening.kind].label, pos.distanceTo(at), true);
    }
    const course = !this.racing.active ? this.racing.nearbyCourse(pos, 12_000) : null;
    if (course && !(nav && nav.id === course.def.id)) hud.marker(camera, course.gates[0]!.position, 'gate', course.def.name, pos.distanceTo(course.gates[0]!.position), false);
    hud.endMarkers();

    // Text and radar: ten times a second is plenty.
    this.hudTimer -= dt;
    if (this.hudTimer > 0) return;
    this.hudTimer = 0.1;

    const settings = this.save.settings;
    const inCockpit = this.cameraRig.mode === 2;
    const threat = combat.hostileCount > 0;
    if (!threat && this.hadHostiles && this.player.alive) this.voice.say('clear');
    this.hadHostiles = threat;
    // Warnings may be given again once the ship has recovered.
    if (this.player.hull > this.player.stats.hull * 0.4) this.warnedHull = false;
    if (this.player.shield > this.player.stats.shield * 0.5) this.warnedShield = false;
    const cruiseState = state.cruising ? 'on' : this.cruiseOn ? 'charging' : this.env.massLocked ? 'locked' : 'off';
    this.input.setContext(this.dockable !== null, cruiseState, settings.assist, this.save.missiles, threat, inCockpit);
    // The lesson in hand keeps an arrow on the control it is asking for.
    const lesson = this.school.lesson;
    const asked = lesson
      ? pointerFor(lesson.id, { throttle: this.input.flight.throttle, canDock: this.dockable !== null, course: this.nav !== null, cruise: cruiseState, combat: threat, brief: this.briefShown < BRIEF_SECONDS, steering: this.input.steering })
      : null;
    this.tour.point(asked, 0.1);
    this.audio.setInterior(inCockpit);
    hud.setCockpit(inCockpit);
    // The scope comes up in a nebula too, if only to show how little it can see.
    hud.setThreat(threat || this.murk.depth > 0.05);
    hud.setCredits(this.save.credits);
    // Only call out a flight state when it is not the everyday one.
    const everyday = settings.assist ? (settings.hud === 'full' ? 'FLIGHT ASSIST' : '') : 'NEWTONIAN';
    const status = state.cruising ? 'CRUISE' : this.cruiseOn ? (this.env.massLocked ? 'CRUISE ARMED' : 'SPOOLING') : state.boosting ? 'BOOST' : everyday;
    hud.setSpeed(state.speed, status);
    hud.tick();
    const dash = this.dash;
    dash.speed = state.speed;
    dash.speedFraction = state.speed / p.stats.maxSpeed;
    dash.throttle = this.input.flight.throttle;
    dash.status = status;
    dash.shield = p.shield / p.stats.shield;
    dash.hull = p.hull / p.stats.hull;
    dash.energy = p.energy / p.stats.energy;
    dash.missiles = this.save.missiles;

    dash.navName = null;
    dash.navSub = '';
    if (this.racing.active) {
      dash.navName = this.racing.active.def.name;
      dash.navSub = `Gate ${this.racing.next} / ${this.racing.active.gates.length}`;
      const showSplit = this.time < this.split.until;
      hud.setRace(clock(this.racing.elapsed), showSplit ? this.split.text : '', this.split.ahead);
    } else {
      hud.setRace(null);
      if (nav && leg) {
        // To the other system, the figures are for the gate: past it there is no distance to speak of.
        const gap = Math.max(0, pos.distanceTo(leg.pos) - leg.radius);
        const closing = state.velocity.dot(tmpA.subVectors(leg.pos, pos).normalize());
        const figures = closing > 40 ? `${distance(gap)} · ${duration(gap / closing)}` : distance(gap);
        dash.navName = nav.name;
        dash.navSub = leg === nav ? figures : `${leg.name} ${figures}`;
      }
    }
    hud.setNav(dash.navName, dash.navSub);

    // Warnings, most urgent first.
    let warning: string | null = null;
    const body = this.nearSphere;
    if (p.hull < p.stats.hull * 0.25) warning = 'HULL CRITICAL';
    else if (this.heat > 0.05) warning = 'HEAT DAMAGE';
    else if (body && this.altitude < Math.max(400, state.speed * 2.5) && state.velocity.dot(tmpA.subVectors(body.center, pos).normalize()) > 60) warning = 'PULL UP';
    else if (this.sinceDrain < 0.4) warning = 'POWER DRAIN';
    else if (p.sinceHit < 2 && combat.hostileCount > 0) warning = 'UNDER FIRE';
    hud.setWarning(warning);
    dash.warning = warning;
    if (warning && warning !== 'UNDER FIRE' && warning !== 'POWER DRAIN') {
      this.warnTimer -= 0.1;
      if (this.warnTimer <= 0) {
        this.warnTimer = 1.2;
        this.audio.warning();
      }
    } else {
      this.warnTimer = 0;
    }

    if (target && target.alive) {
      dash.targetName = `${target.name} · ${distance(pos.distanceTo(target.position))}`;
      // While the carrier is running, the count to her jump stays in view beside her name.
      const fight = this.carrierFight;
      if (fight && fight.stage === 'run' && target.name === fight.def.name) dash.targetName += ` · jumps in ${Math.ceil(fight.jumpIn)}s`;
      dash.targetShield = target.shieldMax ? target.shield / target.shieldMax : 0;
      dash.targetHull = target.hull / target.hullMax;
      hud.setTarget(dash.targetName, dash.targetShield, dash.targetHull);
    } else {
      dash.targetName = null;
      hud.setTarget(null);
    }

    const lines = this.save.missions.map((m) => ({
        title: m.title,
        detail: this.missionDetail(m),
        // Worth screen space only while it needs attention: a deadline closing in, a scan or an escort
        // under way, a passenger who is not enjoying the trip.
        urgent:
          (m.kind === 'courier' && m.timeLeft < 120) ||
          (m.kind === 'survey' && this.surveyProgress.has(m.id)) ||
          (m.kind === 'escort' && this.escort?.stage === 'under-way') ||
          (m.kind === 'passenger' && m.comfort < 0.7),
    }));
    // The League's work stands first: it is the reason for being out here.
    const objective = this.storyRun.objective();
    if (objective) lines.unshift(objective);
    hud.setMissions(lines);

    // Radar: on screen when there is a threat, on the dashboard from the pilot's seat.
    if (!hud.radarShown && !inCockpit) return;
    let count = 0;
    const inverse = tmpQ.copy(state.quaternion).invert();
    const push = (world: Vector3, kind: RadarBlip['kind']) => {
      if (count >= this.blips.length) return;
      const blip = this.blips[count++]!;
      tmpA.subVectors(world, pos).applyQuaternion(inverse);
      blip.x = tmpA.x;
      blip.y = tmpA.y;
      blip.z = tmpA.z;
      blip.kind = kind;
    };
    if (nav) push(nav.pos, 3);
    const sight = combat.sight * combat.sight;
    for (const station of this.stations.list) if (station.group.visible) push(station.position, 2);
    for (const craft of this.traffic.craft) if (craft.visible && craft.position.distanceToSquared(pos) <= sight) push(craft.position, 1);
    for (const enemy of combat.enemies) if (enemy.position.distanceToSquared(pos) <= sight) push(enemy.position, 0);
    // Static in a nebula, and a white-out for a moment after each lightning strike.
    const noise = this.scopeStatic > 0 ? 1 : this.murk.depth * 0.7;
    hud.drawRadar(this.blips, count, noise);
    if (inCockpit) {
      dash.noise = noise;
      dash.blipCount = count;
      this.cameraRig.drawDash(dash);
    }
  }

  // ===========================================================================
  // Debug / test hooks (used by the automated smoke test; harmless in play)
  // ===========================================================================

  /** Brings a faction's great ship out ahead of the ship, as if enough of its leaders had been brought down. */
  debugBoss(faction: BossFaction, distance = 3400): boolean {
    this.combat.clear();
    this.bossFight = null;
    return this.meetBoss(bossAt(faction, this.save.bossesDown[faction]), distance);
  }

  /** Brings the carrier out ahead of the ship, as if the pirates had been stung often enough. */
  debugCarrier(distance = 3200): boolean {
    this.combat.clear();
    this.carrierFight = null;
    return this.meetCarrier(distance, true);
  }

  /** Moves the ship alongside the waiting shuttle of an escort contract. */
  debugEscort(gap = 900, above = 60): boolean {
    this.tendEscort();
    if (!this.escort) return false;
    const p = this.player;
    const ward = this.ward;
    p.state.position.copy(ward.state.position).addScaledVector(ward.lane, -gap).add(tmpA.set(0, above, 0));
    p.state.quaternion.copy(ward.state.quaternion);
    p.state.forward.copy(ward.lane);
    p.state.velocity.copy(ward.lane).multiplyScalar(ESCORT.speed);
    p.state.angular.set(0, 0, 0);
    p.state.dropCruise();
    this.cruiseOn = false;
    this.cameraRig.reset(p.state);
    return true;
  }

  /** Moves the ship next to a nav point, facing it. */
  debugTeleport(id: string, gap = 0): boolean {
    const point = navPointById(id);
    if (!point) return false;
    const p = this.player;
    const out = tmpA.subVectors(point.pos, starPosition(starAt(point.pos)));
    if (out.lengthSq() < 0.5) out.set(0, 0, 1);
    out.normalize();
    // Arrive on the sunward side so the target is lit.
    p.state.position.copy(point.pos).addScaledVector(out, -(arrivalRadius(point) + gap));
    faceAlong(p.state.quaternion, out);
    p.state.velocity.set(0, 0, 0);
    p.state.dropCruise();
    this.cruiseOn = false;
    this.cameraRig.reset(p.state);
    // A system nobody has jumped to yet has no worlds: make them, as the jump would.
    const star = starAt(point.pos);
    if (!this.planets.built.has(star.id)) void this.raiseSystem(star);
    return true;
  }

  /**
   * Puts the ship over a planet or moon for a look at it.
   * @param phase degrees round from the point under the sun (0 = noon, 180 = midnight)
   * @param latitude degrees north of the body's equator plane (world up)
   * @param altitude height above the surface
   * @param pitch degrees the nose is raised from straight down (90 = level with the horizon)
   */
  debugOver(id: string, phase = 0, latitude = 0, altitude = 4000, pitch = 0): boolean {
    const sphere = SPHERES.find((item) => item.id === id);
    if (!sphere) return false;
    const p = this.player;
    const sunward = tmpA.subVectors(starPosition(starAt(sphere.center)), sphere.center).normalize();
    const east = tmpB.crossVectors(WORLD_UP, sunward).normalize();
    const a = (phase * Math.PI) / 180;
    const b = (latitude * Math.PI) / 180;
    const up = tmpC.copy(sunward).multiplyScalar(Math.cos(a) * Math.cos(b)).addScaledVector(east, Math.sin(a) * Math.cos(b)).addScaledVector(WORLD_UP, Math.sin(b)).normalize();
    p.state.position.copy(sphere.center).addScaledVector(up, sphere.radius + altitude);
    // Nose down at the ground, then raised toward the horizon ahead (along the direction of travel round the planet).
    const ahead = tmpD.crossVectors(up, tmpB.crossVectors(up, WORLD_UP).lengthSq() < 1e-6 ? east : tmpB.crossVectors(WORLD_UP, up)).normalize();
    const c = (pitch * Math.PI) / 180;
    const nose = ahead.multiplyScalar(Math.sin(c)).addScaledVector(up, -Math.cos(c)).normalize();
    faceAlong(p.state.quaternion, nose);
    p.state.forward.copy(nose);
    p.state.velocity.set(0, 0, 0);
    p.state.angular.set(0, 0, 0);
    p.state.dropCruise();
    this.cruiseOn = false;
    this.input.setThrottle(0);
    this.cameraRig.reset(p.state);
    return true;
  }

  debugState(): Record<string, unknown> {
    const p = this.player;
    return {
      mode: this.mode,
      paused: this.paused,
      speed: p.state.speed,
      cruising: p.state.cruising,
      hull: p.hull,
      shield: p.shield,
      credits: this.save.credits,
      position: p.state.position.toArray(),
      forward: p.state.forward.toArray(),
      camera: this.cameraRig?.mode ?? 0,
      settings: { ...this.save.settings },
      aimCone: this.combat?.aimCone ?? 0,
      music: this.audio.musicMood,
      murk: this.murk.cloud ? { cloud: this.murk.cloud.id, depth: Math.round(this.murk.depth * 1000) / 1000 } : null,
      sight: Number.isFinite(this.combat.sight) ? Math.round(this.combat.sight) : null,
      flash: this.lightning.flash,
      fog: this.renderer.nearScene.fog instanceof FogExp2 ? this.renderer.nearScene.fog.density : null,
      departing: this.departure !== null,
      arranging: this.arrange?.open ?? false,
      layout: this.save.settings.layout,
      weapon: this.save.weapon,
      beam: this.combat.beamOn,
      school: this.school.finished ? 'done' : `${this.school.record.step}:${this.school.lesson!.id}`,
      oneThumb: this.input.oneThumb,
      taps: { burn: this.input.taps.burn, burst: this.input.taps.burst, braking: this.input.taps.braking },
      tour: this.tour.progress,
      pointing: this.tour.pointing,
      escort: this.escort ? { stage: this.escort.stage, hull: this.escort.hullLeft, progress: this.escort.progress, name: this.escort.name, hunters: this.combat.enemies.filter((enemy) => enemy.huntsWard).length } : null,
      comfort: this.save.missions.filter((m) => m.kind === 'passenger').map((m) => m.comfort),
      ghost: this.ghost.showing,
      ghosts: Object.keys(this.save.raceGhost),
      raceBest: { ...this.save.raceBest },
      inbound: this.combat.inbound,
      fooled: this.combat.fooledCount,
      flareCooldown: this.combat.flareCooldown,
      voice: { available: this.voice.available, enabled: this.voice.enabled, said: [...this.voice.log] },
      shipName: this.save.shipName,
      frame: this.save.ship.frame ?? 'courier',
      hangar: this.save.hangar.map((stored) => `${stored.ship.frame}@${stored.station}`),
      hold: this.player.stats.cargo,
      missiles: this.save.missiles,
      topSpeed: Math.round(this.player.stats.maxSpeed),
      pattern: this.save.ship.pattern ?? 'plain',
      pressure: { ...this.save.pressure },
      wanted: wantedBoard(this.save.wantedTaken).map((w) => `${w.index}:${w.name}:${w.haunt}`),
      wantedTaken: this.save.wantedTaken.length,
      carriersDown: this.save.carriersDown,
      bossesDown: { ...this.save.bossesDown },
      marksDown: { ...this.save.marksDown },
      boss: this.bossFight ? `${this.bossFight.def.faction}:${this.bossFight.furious ? 'fury' : 'fight'}` : '',
      glow: this.renderer.glow.enabled,
      station: this.save.station,
      carrier: this.carrierFight ? `${this.carrierFight.stage}:${Math.ceil(this.carrierFight.jumpIn)}` : '',
      standing: { ...this.save.standing },
      event: this.events?.active ? `${this.events.active.kind}:${this.events.active.stage}:${this.events.active.pods}` : null,
      cargo: Object.values(this.save.cargo).reduce((sum, n) => sum + n, 0),
      frameGap: this.frameGap,
      hostiles: this.combat?.hostileCount ?? 0,
      nav: this.nav?.id ?? null,
      discovered: this.save.discovered.length,
      pixelRatio: this.renderer.pixelRatio,
      frameMs: this.renderer.drs.frameMs,
      calls: this.renderer.gl.info.render.calls,
      triangles: this.renderer.gl.info.render.triangles,
      dockable: this.dockable?.def.id ?? null,
      docking: this.autoDock?.def.id ?? null,
      racing: this.racing?.active?.def.id ?? null,
      shipRadius: p.model?.geo.radius ?? 0,
      shipView: this.shipView,
      photo: this.photoView ? (this.photo.reviewing ? 'review' : 'camera') : null,
      photoDistance: this.photoDistance,
      shipShown: this.player.model.group.visible,
      map: this.map?.open ?? false,
      throttle: this.input?.flight.throttle ?? 0,
      menu: this.menus?.open ?? false,
      enemies: this.combat?.enemies.map((x) => `${x.def.kind}:${x.mode}:${Math.round(x.position.distanceTo(p.state.position))}:${Math.round(x.hull)}:${Math.round(x.shield)}`) ?? [],
      territory: territoryAt(p.state.position)?.id ?? null,
      system: this.star.id,
      jump: this.jump?.stage ?? '',
      worlds: this.planets.planets.length,
      energy: p.energy,
      sunlight: this.sunlight,
    };
  }

  /** Starts a random event `distance` ahead, whatever the timer says. */
  debugEvent(kind: EventKind, distance = 1500, rich = false): void {
    this.events.begin(kind, rich);
    this.placeEvent(kind, distance);
  }

  /** Spawns hostiles ahead: `count` raiders for pirates, or that faction's wing for the tier. */
  /** Sends a missile at the ship from `distance` ahead, already up to speed. */
  debugSeeker(distance = 2500): boolean {
    const state = this.player.state;
    const from = tmpA.copy(state.position).addScaledVector(state.forward, distance);
    const velocity = tmpB.copy(state.forward).multiplyScalar(-700).add(state.velocity);
    return this.combat.launchSeeker(from, velocity, null);
  }

  /** Puts the ship on the axis of this system's gate, facing the ring from `distance` away on the side nearer its star. */
  debugGate(distance = 1200): boolean {
    const gate = this.gates.in(this.star);
    const p = this.player;
    const side = tmpA.subVectors(starPosition(this.star), gate.position).dot(gate.axis) < 0 ? -1 : 1;
    const toward = tmpB.copy(gate.axis).multiplyScalar(-side);
    p.state.position.copy(gate.position).addScaledVector(toward, -distance);
    faceAlong(p.state.quaternion, toward);
    p.state.forward.copy(toward);
    p.state.velocity.set(0, 0, 0);
    p.state.dropCruise();
    this.cruiseOn = false;
    this.gateRest = 0;
    this.lastPosition.copy(p.state.position);
    this.cameraRig.reset(p.state);
    return true;
  }

  debugSpawn(count: number, faction: FactionId = 'pirate', tier = 1, distance = 1500): number {
    const p = this.player;
    return this.combat.spawnWing(faction, this.arrivalPoint(distance, tmpA), tier, p.state.position, faction === 'pirate' ? { count } : {}).length;
  }

  /** Points the nose at the locked target's lead point (lets tests exercise gunnery). */
  debugAim(): boolean {
    const target = this.combat.target;
    if (!target) return false;
    const p = this.player;
    this.combat.aimPoint(p.state, target, tmpA);
    p.state.quaternion.setFromUnitVectors(FORWARD, tmpA.sub(p.state.position).normalize());
    return true;
  }

  /** Places the ship on a race's start line, or (place = false) turns it toward the next gate. */
  debugFaceGate(raceId: string, place = false): boolean {
    const course = this.racing.courses.find((c) => c.def.id === raceId);
    if (!course) return false;
    const p = this.player;
    const start = course.gates[0]!;
    if (place) {
      p.state.position.copy(start.position).addScaledVector(start.normal, -400);
      p.state.quaternion.setFromUnitVectors(FORWARD, start.normal);
      p.state.velocity.copy(start.normal).multiplyScalar(200);
      this.cameraRig.reset(p.state);
      return true;
    }
    const gate = this.racing.nextGate() ?? start;
    p.state.quaternion.setFromUnitVectors(FORWARD, tmpA.subVectors(gate.position, p.state.position).normalize());
    return true;
  }

  /** Parks the ship beside the nearest visible traffic craft, framed just above the reticle. */
  debugChaseTraffic(gap = 70): boolean {
    const p = this.player;
    let best: (typeof this.traffic.craft)[number] | null = null;
    let bestGap = Infinity;
    for (const craft of this.traffic.craft) {
      if (!craft.visible) continue;
      const d = craft.position.distanceToSquared(p.state.position);
      if (d < bestGap) {
        bestGap = d;
        best = craft;
      }
    }
    if (!best) return false;
    // Stand on the sunward side so the craft is lit.
    const side = tmpA.copy(best.position).normalize().negate();
    side.y += 0.25;
    side.normalize();
    p.state.position.copy(best.position).addScaledVector(side, gap);
    faceAlong(p.state.quaternion, tmpB.copy(side).negate().add(tmpC.set(0, -0.3, 0)).normalize());
    p.state.velocity.set(0, 0, 0);
    this.cameraRig.reset(p.state);
    return true;
  }

  /** The League's war as it stands. */
  debugStory(): Record<string, unknown> {
    const story = this.save.story;
    const pos = this.player.state.position;
    return {
      joined: story.joined,
      heat: story.heat,
      hunters: [...story.hunters],
      huntersDown: [...story.huntersDown],
      hunterAt: story.hunterAt,
      playTime: this.save.playTime,
      sectors: Object.fromEntries(SECTORS.map((sector) => [sector.id, { ...story.sectors[sector.id]! }])),
      objective: this.storyRun.objective(),
      targets: this.storyRun.targets().map((target) => ({ label: target.label, distance: Math.round(pos.distanceTo(target.at)) })),
      run: this.storyRun.debug(),
      radio: this.hud.radioLine,
      quiet: this.storyRun.quiet(pos),
      holds: [...this.holds].map(([station, sector]) => ({ id: sector.hold.id, name: this.portName(station), shut: this.shut(station), lively: station.lively, distance: Math.round(pos.distanceTo(station.position)) })),
      station: this.save.station,
      ore: this.save.cargo.ore ?? 0,
    };
  }

  /** Moves the ship to the first place the story has marked, `gap` metres short of it and facing it. */
  debugStoryGo(gap = 600, index = 0): boolean {
    const target = this.storyRun.targets()[index];
    if (!target) return false;
    const p = this.player;
    const out = tmpA.subVectors(target.at, starPosition(starAt(target.at))).normalize();
    p.state.position.copy(target.at).addScaledVector(out, -gap);
    faceAlong(p.state.quaternion, out);
    p.state.forward.copy(out);
    p.state.velocity.set(0, 0, 0);
    p.state.dropCruise();
    this.cruiseOn = false;
    this.cameraRig.reset(p.state);
    return true;
  }

  /** Shoots down up to `count` of the ships the story has out, the named one first, as the pilot would have. */
  debugStoryKill(count = 1): number {
    let done = 0;
    for (const enemy of this.storyRun.debugShips()) {
      if (done >= count) break;
      if (this.combat.debugDestroy(enemy)) done++;
    }
    return done;
  }

  /** Changes the story's record: a mission to stand at, heat, a raid falling due. */
  debugStorySet(change: { stage?: number; step?: number; heat?: number; free?: boolean; raidAt?: number; raid?: number; defence?: number; hunterAt?: number; ore?: number; hunters?: string[] }, sectorId = SECTORS[0]!.id): void {
    const story = this.save.story;
    const record = story.sectors[sectorId];
    if (!record) return;
    if (change.stage !== undefined || change.step !== undefined || change.free !== undefined) {
      // Through the save's own check, so the hold and the rest follow from the mission as they would in play.
      const raw = structuredClone(story);
      Object.assign(raw.sectors[sectorId]!, { stage: change.stage ?? record.stage, step: change.step ?? record.step, free: change.free ?? record.free });
      raw.joined = true;
      this.save.story = cleanStory(raw);
      this.storyRun.reset();
    }
    const now = this.save.story;
    const sector = now.sectors[sectorId]!;
    if (change.heat !== undefined) now.heat = change.heat;
    if (change.raidAt !== undefined) sector.raidAt = change.raidAt;
    if (change.raid !== undefined) sector.raid = change.raid;
    if (change.defence !== undefined) sector.defence = change.defence;
    if (change.hunterAt !== undefined) now.hunterAt = change.hunterAt;
    if (change.hunters !== undefined) now.hunters = change.hunters;
    if (change.ore !== undefined) this.save.cargo.ore = change.ore;
    this.syncHolds();
  }

  /** Applies raw damage to the player (exercises the shield, hull and respawn flow). */
  debugDamage(amount: number): void {
    this.damagePlayer(amount, null);
  }

  debugSetCourse(id: string | null): void {
    this.setCourse(id);
  }

  debugCredits(amount: number): void {
    this.save.credits += amount;
  }

  /** What the sound mixer is putting out right now. */
  /** The next picture drawn, as a grid of average colours (0 to 255 a channel), row by row from the top left. */
  debugSample(cols = 1, rows = 1): Promise<number[][]> {
    return new Promise((resolve) => {
      this.sampleAsked = { cols, rows, resolve };
    });
  }

  /** How many particles, pieces of wreckage and flashes are in flight. */
  debugFx(): { particles: number; shards: number; flares: number } {
    return this.fx.counts;
  }

  debugAudio(): { state: string; rms: number; above250: number; ready: boolean; muted: boolean; mood: string } {
    return { ...this.audio.debugLevel(), ready: this.audio.ready, muted: this.audio.isMuted, mood: this.audio.musicMood };
  }

  /** Tint used by debug screenshots to verify colour management. */
  debugTint(): Color {
    return this.shine.color;
  }
}
