import { Vector3 } from 'three';
import type { Rng } from '../engine/rng';
import { navPointById } from '../world/data';
import type { WardShip } from '../world/wardship';
import type { Combat, Enemy } from './combat';
import type { EnemyKind } from './factions';
import {
  addHeat,
  advance,
  bossName,
  CALL,
  clock,
  COOL_AT_HOLD,
  COOL_AT_PORT,
  coolHeat,
  HEAT_PER_KILL,
  HOLD_COST,
  holdBuilt,
  holdPosition,
  hunterDown,
  hunterDue,
  hunterGap,
  inSector,
  MAREN,
  NAMED_HUNTERS,
  nextDefence,
  objective,
  OKAFOR,
  payOffPrice,
  quietAt,
  raidBroken,
  raidLine,
  raidSize,
  restartStage,
  scheduleRaid,
  sectorById,
  sectorCentre,
  sectorOfHold,
  SECTORS,
  stageOf,
  tendRaids,
  VALE,
  WELCOME,
  type Line,
  type SectorDef,
  type SectorRecord,
  type StoryRecord,
} from './story';

/**
 * The story out in space: puts the ships of the mission in hand where they
 * belong, watches what the pilot does about them, and moves the save's record
 * on. Everything here can be thrown away and found again from that record:
 * a pilot who docks, dies or reloads comes back to the part they were on.
 */

/** How near a listening point the pilot holds, and for how long. */
export const SCAN_RANGE = 900;
export const SCAN_SECONDS = 6;
/** How near a place the pilot comes before its ships are put out. */
const WAKE = 3400;
/** How far the pilot goes before someone left behind is taken to be abandoned. */
const LOST = 14_000;
const WARD_HULL = 900;
const WARD_SPEED = 150;
const TENDER_HULL = 260;

/** What the story needs of the game around it. */
export interface StoryHost {
  story(): StoryRecord;
  /** Seconds flown, as the save counts them. */
  playTime(): number;
  pilot(): Vector3;
  cruising(): boolean;
  /** Something else has the stage: a race, an escort, a set piece. */
  busy(): boolean;
  /** Inside a port's quiet water. */
  nearPort(): boolean;
  /** How hard the gang's ships are for this pilot. */
  tier(): number;
  credits(): number;
  ore(): number;
  spend(credits: number, ore: number): void;
  pay(credits: number): void;
  radio(who: string, text: string): void;
  news(text: string, kind: 'info' | 'good' | 'bad'): void;
  /** A point this far off the nose, and one this far behind. */
  ahead(distance: number, out: Vector3): Vector3;
  astern(distance: number, out: Vector3): Vector3;
  /** A ship jumps clear. */
  flash(at: Vector3): void;
  /** The record changed: write it down, and see to the hold. */
  changed(): void;
}

export interface StoryTarget {
  at: Vector3;
  label: string;
}

export interface StoryObjective {
  title: string;
  detail: string;
  urgent: boolean;
}

const SCOUT_LINES: readonly string[] = ['Good. That is one.', 'Two. Keep your eyes open: they have noticed something.'];
const TENDER_LINES: readonly string[] = ['One tender burning. Two to go.', 'Two. One more and they are dry.'];

export class StoryRun {
  /** Ships the part in hand has put out, what they are for, and how many of them the pilot has shot down. */
  private scene: Enemy[] = [];
  private sceneKind = '';
  private killed = 0;
  /** Seconds listened at the post in hand. */
  private scan = 0;
  /** The rescue: wings sent so far, seconds to the next, how much more the lost pilot's ship can take. */
  private wave = 0;
  private waveIn = 0;
  private wardHull = 0;
  private wardOut = false;
  private wayWave = false;
  /** Raiders of the raid under way still to be shot down. */
  private raidLeft = 0;
  private hunter: Enemy | null = null;
  private readonly pool: StoryTarget[] = [];
  private readonly list: StoryTarget[] = [];
  private readonly tmp = new Vector3();
  private readonly tmp2 = new Vector3();

  constructor(
    private readonly host: StoryHost,
    private readonly combat: Combat,
    private readonly ward: WardShip,
    private readonly rng: Rng,
  ) {}

  /** The pilot signs on with the League. */
  join(): boolean {
    const story = this.host.story();
    if (story.joined) return false;
    story.joined = true;
    story.hunterAt = this.host.playTime() + 120;
    this.say(WELCOME);
    const first = SECTORS[0]!;
    const stage = stageOf(first, story.sectors[first.id]!);
    if (stage) this.host.radio(stage.by, stage.call);
    this.host.changed();
    return true;
  }

  /** Seconds listened at the post in hand, as a share of what it takes. */
  get scanned(): number {
    return Math.min(1, this.scan / SCAN_SECONDS);
  }

  /** How much more the pilot being rescued can take, 0 to 1; 0 when no one is out. */
  get wardHealth(): number {
    return this.wardOut ? Math.max(0, this.wardHull / WARD_HULL) : 0;
  }

  /** A few times a second, in flight. */
  tend(dt: number): void {
    const story = this.host.story();
    if (!story.joined) return;
    coolHeat(story, dt);
    for (const sector of SECTORS) {
      const record = story.sectors[sector.id]!;
      if (record.free) this.tendFree(sector, record, dt);
      else this.tendStage(sector, record, dt);
    }
    this.tendHunters(story);
  }

  /** Every frame, in flight: the rescued pilot's ship is flown here. */
  frame(dt: number, time: number): void {
    if (!this.wardOut) return;
    const sector = this.rescuing();
    const under = sector ? this.host.story().sectors[sector.id]!.step === 2 : false;
    this.ward.update(dt, time, under ? WARD_SPEED : 0);
  }

  /** The sector whose rescue is in hand, if one is. */
  private rescuing(): SectorDef | null {
    const story = this.host.story();
    for (const sector of SECTORS) if (stageOf(sector, story.sectors[sector.id]!)?.kind === 'rescue') return sector;
    return null;
  }

  private say(line: Line): void {
    this.host.radio(line.who, line.text);
  }

  private put(kind: string, ships: Enemy[]): void {
    this.scene = ships;
    this.sceneKind = kind;
    this.killed = 0;
  }

  private clearScene(): void {
    this.scene = [];
    this.sceneKind = '';
    this.killed = 0;
  }

  /** Ships of the scene still out there. */
  private left(): number {
    let n = 0;
    for (const enemy of this.scene) if (enemy.alive && this.combat.enemies.includes(enemy)) n++;
    return n;
  }

  /**
   * A fight at a place: its ships come out when the pilot is near, and it is
   * won when the pilot has shot them all down. Ships that were only lost sight
   * of are there again next time.
   */
  private fight(kind: string, at: Vector3, range: number, spawn: () => Enemy[]): 'far' | 'begun' | 'on' | 'won' {
    if (this.sceneKind !== kind) {
      if (this.host.cruising() || this.host.busy() || this.host.pilot().distanceTo(at) > range) return 'far';
      this.put(kind, spawn());
      return 'begun';
    }
    if (this.left() > 0) return 'on';
    const won = this.scene.length > 0 && this.killed >= this.scene.length;
    this.clearScene();
    return won ? 'won' : 'far';
  }

  /** One part of the mission in hand is done. */
  private step(sector: SectorDef, record: SectorRecord, line?: string, who = OKAFOR): void {
    const story = this.host.story();
    const stage = stageOf(sector, record);
    if (!stage) return;
    const result = advance(sector, record);
    this.scan = 0;
    if (result === 'step') {
      if (line) this.host.radio(who, line);
      this.host.changed();
      return;
    }
    addHeat(story, stage.heat);
    if (stage.reward > 0) this.host.pay(stage.reward);
    this.host.news(stage.reward > 0 ? `${stage.title}: done · +${stage.reward.toLocaleString('en-US')} cr` : `${stage.title}: done`, 'good');
    for (const said of stage.done) this.say(said);
    if (stage.hunter && !story.hunters.includes(stage.hunter) && !story.huntersDown.includes(stage.hunter)) {
      story.hunters.push(stage.hunter);
      story.hunterAt = Math.max(story.hunterAt, this.host.playTime() + 45);
    }
    if (result === 'freed') {
      scheduleRaid(record, this.host.playTime(), this.rng);
      this.host.news(`The ${sector.name} are free`, 'good');
    } else {
      const next = stageOf(sector, record);
      if (next) this.host.radio(next.by, next.call);
    }
    this.host.changed();
  }

  private tendStage(sector: SectorDef, record: SectorRecord, dt: number): void {
    const stage = stageOf(sector, record);
    if (!stage) return;
    const host = this.host;
    const pilot = host.pilot();
    const tier = host.tier();
    switch (stage.kind) {
      case 'scout': {
        const post = sector.posts[record.step];
        if (!post) break;
        if (!host.cruising() && pilot.distanceTo(post) <= SCAN_RANGE) {
          this.scan += dt;
          if (this.scan >= SCAN_SECONDS) this.step(sector, record, SCOUT_LINES[record.step]);
        } else {
          this.scan = Math.max(0, this.scan - dt * 2);
        }
        break;
      }
      case 'hold': {
        // Once the rock is cleared the rest is done at its berth.
        if (record.step !== 0) break;
        const rock = holdPosition(sector, this.tmp2);
        const state = this.fight('lookouts', rock, WAKE, () => {
          const off = this.tmp.subVectors(pilot, rock).normalize().multiplyScalar(900).add(rock);
          return this.combat.spawnWing('pirate', off, tier, pilot, { count: 3 });
        });
        if (state === 'begun') host.radio(MAREN, 'Three lookouts on the rock. Clear them off.');
        else if (state === 'won') this.step(sector, record, `The outpost is quiet. Dock there, and bring ${HOLD_COST.credits.toLocaleString('en-US')} credits and ${HOLD_COST.ore} ore.`, MAREN);
        break;
      }
      case 'sabotage': {
        const site = sector.tenders[record.step];
        if (!site) break;
        // What counts is the tender's end, which enemyDestroyed sees: her guards may be left alive.
        const state = this.fight(`tender${record.step}`, site, WAKE, () => this.moor(sector, site, tier));
        if (state === 'begun') host.news('Fuel tender ahead, moored, with a guard', 'info');
        break;
      }
      case 'rescue':
        this.tendRescue(sector, record, dt, tier);
        break;
      case 'assault': {
        const lair = navPointById(sector.lair)?.pos;
        if (!lair) break;
        const name = bossName(sector, record);
        if (record.step === 0) {
          const state = this.fight('screen', lair, 5200, () => this.combat.spawnWing('pirate', host.ahead(2400, this.tmp), Math.min(3, tier + 1), pilot, { count: 4 }));
          if (state === 'begun') host.radio(name, record.lost === 0 ? 'You burned my fuel, courier. Come and burn with it.' : 'This rock has a new master. Turn round.');
          else if (state === 'won') this.step(sector, record, `That was his screen. ${name} is coming out himself.`);
        } else if (this.sceneKind !== 'boss') {
          if (host.cruising() || host.busy() || pilot.distanceTo(lair) > 6500) break;
          const out = this.tmp.subVectors(pilot, lair).normalize().multiplyScalar(1800).add(lair);
          const boss = this.combat.spawnCarrier(out, Math.min(3, tier + 1), pilot, name, `story:${sector.id}:boss`, 2);
          this.put('boss', [boss]);
          host.news(`${name} is out`, 'bad');
        } else if (this.left() === 0) {
          // Lost sight of, not sunk: he will be out again.
          this.clearScene();
        }
        break;
      }
    }
  }

  /** A fuel tender at her mooring, with two raiders to mind her. She does not move, and she does shoot. */
  private moor(sector: SectorDef, site: Vector3, tier: number): Enemy[] {
    const wing = this.combat.spawnWing('pirate', site, tier, this.host.pilot(), { count: 3, mark: 'Fuel tender', bountyId: `story:${sector.id}:tender` });
    const tender = wing[0];
    if (tender) {
      tender.stats.maxSpeed = 0;
      tender.stats.boostSpeed = 0;
      tender.state.position.copy(site);
      tender.state.velocity.set(0, 0, 0);
      tender.hullMax = TENDER_HULL;
      tender.hull = TENDER_HULL;
    }
    return wing;
  }

  private tendRescue(sector: SectorDef, record: SectorRecord, dt: number, tier: number): void {
    const host = this.host;
    const ward = this.ward;
    const pilot = host.pilot();
    if (record.step === 0) {
      if (host.busy() && !this.wardOut) return;
      const gap = pilot.distanceTo(sector.beacon);
      if (!this.wardOut && gap < 6000) {
        ward.place(sector.beacon, this.tmp.subVectors(holdPosition(sector, this.tmp2), sector.beacon));
        this.wardOut = true;
        this.wardHull = WARD_HULL;
      } else if (this.wardOut && gap > LOST) {
        // Nobody came: she is still there, but no longer anyone's business until they come back.
        this.putWardAway();
      }
      if (this.wardOut && gap < 1400 && !host.cruising()) {
        this.combat.ward = ward;
        this.wave = 0;
        this.waveIn = 4;
        this.wayWave = false;
        this.step(sector, record, 'Engine is cold. Give me a minute, and keep them off me.', VALE);
      }
      return;
    }
    // Come back to after a reload, a death or a berth: she is waiting where she was.
    if (!this.wardOut) {
      restartStage(record);
      return;
    }
    if (pilot.distanceTo(ward.state.position) > LOST) {
      this.loseWard(record, 'You have left Vale behind. She has gone to ground: her beacon is where it was.');
      return;
    }
    if (record.step === 1) {
      if (this.left() > 0) return;
      if (this.wave >= 2) {
        this.clearScene();
        this.step(sector, record, 'She is lit. Lead on: I am right behind you.', VALE);
        return;
      }
      this.waveIn -= dt;
      if (this.waveIn > 0) return;
      const from = this.tmp.set(this.rng.gauss(), this.rng.gauss() * 0.3, this.rng.gauss()).normalize().multiplyScalar(2400).add(ward.state.position);
      this.put('rescue', this.combat.spawnHunters(from, 2 + this.wave, tier));
      this.wave++;
      this.waveIn = 5;
      host.news(this.wave === 1 ? 'Raiders are going for Vale. Hit them and they turn on you' : 'More raiders, going for Vale', 'bad');
      return;
    }
    const hold = holdPosition(sector, this.tmp2);
    const togo = ward.state.position.distanceTo(hold);
    if (!this.wayWave && togo < sector.beacon.distanceTo(hold) * 0.55) {
      this.wayWave = true;
      const from = this.tmp.copy(ward.state.position).addScaledVector(ward.lane, 2600);
      this.put('rescue', this.combat.spawnHunters(from, 2, tier));
      host.news('Raiders ahead of Vale', 'bad');
    }
    if (togo < 700) {
      this.putWardAway();
      this.clearScene();
      this.step(sector, record);
    }
  }

  private putWardAway(): void {
    if (!this.wardOut) return;
    this.wardOut = false;
    this.ward.hide();
    if (this.combat.ward === this.ward) this.combat.ward = null;
  }

  private loseWard(record: SectorRecord, why: string): void {
    this.host.flash(this.ward.state.position);
    this.putWardAway();
    this.clearScene();
    restartStage(record);
    this.host.radio(OKAFOR, why);
    this.host.changed();
  }

  private tendFree(sector: SectorDef, record: SectorRecord, dt: number): void {
    const host = this.host;
    const news = tendRaids(sector, record, host.playTime(), dt, this.rng);
    if (news) {
      this.say(raidLine(sector, record, news));
      if (news === 'begun') {
        this.raidLeft = raidSize(record.raidStrength, record.defence);
        host.news(`Raid on the ${sector.name}`, 'bad');
      } else if (news === 'fallen') {
        if (this.sceneKind === 'raid') this.clearScene();
        this.raidLeft = 0;
        host.news(`The ${sector.name} have fallen`, 'bad');
      }
      host.changed();
    }
    if (record.raid <= 0) return;
    // After a reload the count is not known: the whole raid is still to be fought.
    if (this.raidLeft <= 0) this.raidLeft = raidSize(record.raidStrength, record.defence);
    if (host.cruising() || host.busy() || !inSector(sector, host.pilot())) return;
    if (this.sceneKind === 'raid' && this.left() > 0) return;
    const first = this.sceneKind !== 'raid';
    this.put('raid', this.combat.spawnWing('pirate', host.ahead(2800, this.tmp), host.tier(), host.pilot(), { count: this.raidLeft }));
    if (first) host.news(record.defence >= 1 ? 'The raiders are here. The patrol has thinned them' : 'The raiders are here', 'bad');
  }

  private tendHunters(story: StoryRecord): void {
    const host = this.host;
    if (this.hunter) {
      // Shot down, or shaken off: either way the next comes when its time does.
      if (this.hunter.alive && this.combat.enemies.includes(this.hunter)) return;
      this.hunter = null;
    }
    if (this.sceneKind !== '' || this.wardOut || this.combat.hostileCount > 0 || host.cruising() || host.nearPort() || host.busy()) return;
    const due = hunterDue(story, host.playTime(), this.rng);
    if (!due) return;
    const wing: EnemyKind[] = [];
    for (let i = 0; i < due.wing; i++) wing.push('raider');
    this.hunter = this.combat.spawnBoss('raider', host.astern(3000, this.tmp), due.tier, host.pilot(), due.name, `hunter:${due.id}`, wing);
    story.hunterAt = host.playTime() + hunterGap(story.heat);
    if (due.hello) host.radio(due.name, due.hello);
    host.news(`${due.name} is on your tail`, 'bad');
  }

  /**
   * A hostile ship has been shot down.
   * @returns true when it was one the story had named, and nothing else need be made of it
   */
  enemyDestroyed(enemy: Enemy): boolean {
    const host = this.host;
    const story = host.story();
    if (!story.joined) return false;
    const mine = this.scene.includes(enemy);
    if (mine) this.killed++;
    for (const sector of SECTORS) {
      if (!story.sectors[sector.id]!.free && enemy.faction === sector.faction && inSector(sector, host.pilot())) addHeat(story, HEAT_PER_KILL);
    }
    const tag = enemy.bounty;
    if (tag.startsWith('hunter:')) {
      const id = tag.slice('hunter:'.length);
      const pay = hunterDown(story, id);
      host.pay(pay);
      host.news(`${enemy.name} is down · +${pay.toLocaleString('en-US')} cr`, 'good');
      if (NAMED_HUNTERS[id]) host.radio(OKAFOR, `${enemy.name} is down. That will make the next one think twice.`);
      if (enemy === this.hunter) this.hunter = null;
      host.changed();
      return true;
    }
    if (tag.startsWith('story:')) {
      const [, sectorId, what] = tag.split(':');
      const sector = sectorId ? sectorById(sectorId) : undefined;
      if (!sector) return true;
      const record = story.sectors[sector.id]!;
      const stage = stageOf(sector, record);
      if (what === 'tender' && stage?.kind === 'sabotage') {
        this.clearScene();
        this.step(sector, record, TENDER_LINES[record.step]);
      } else if (what === 'boss' && stage?.kind === 'assault') {
        this.clearScene();
        this.step(sector, record);
      }
      return true;
    }
    if (mine && this.sceneKind === 'raid') {
      this.raidLeft--;
      if (this.raidLeft <= 0) {
        for (const sector of SECTORS) {
          const record = story.sectors[sector.id]!;
          if (!record.free || record.raid <= 0) continue;
          const pay = raidBroken(record, host.playTime(), this.rng);
          host.pay(pay);
          host.radio(OKAFOR, `Raid broken. The ${sector.name} hold.`);
          host.news(`Raid broken · +${pay.toLocaleString('en-US')} cr`, 'good');
        }
        this.clearScene();
        host.changed();
      }
    }
    return false;
  }

  /**
   * A shot has landed on the ship being escorted.
   * @returns true when she was the story's to look after
   */
  wardHit(damage: number): boolean {
    if (!this.wardOut) return false;
    const sector = this.rescuing();
    if (!sector) return true;
    this.wardHull -= damage;
    if (this.wardHull <= 0) this.loseWard(this.host.story().sectors[sector.id]!, 'Vale is hit and has jumped clear. She will set her beacon again: go back for her.');
    return true;
  }

  /** The pilot docked or died: whatever was out in space is gone, and will be found again from the record. */
  reset(): void {
    const story = this.host.story();
    this.clearScene();
    this.scan = 0;
    this.wave = 0;
    this.hunter = null;
    if (this.wardOut) {
      this.putWardAway();
      const sector = this.rescuing();
      if (sector) restartStage(story.sectors[sector.id]!);
    }
  }

  /**
   * The pilot has docked.
   * @returns lines for the port's notice board
   */
  docked(stationId: string): string[] {
    const story = this.host.story();
    this.reset();
    if (!story.joined) return [CALL];
    const own = sectorOfHold(stationId);
    addHeat(story, own && holdBuilt(story.sectors[own.id]!) ? -COOL_AT_HOLD : -COOL_AT_PORT);
    return [];
  }

  /** Pays for the hold and has it built, at its berth. */
  buildHold(sectorId: string): 'ok' | 'credits' | 'ore' | 'no' {
    const sector = sectorById(sectorId);
    if (!sector) return 'no';
    const record = this.host.story().sectors[sector.id]!;
    if (stageOf(sector, record)?.kind !== 'hold' || record.step !== 1) return 'no';
    if (this.host.credits() < HOLD_COST.credits) return 'credits';
    if (this.host.ore() < HOLD_COST.ore) return 'ore';
    this.host.spend(HOLD_COST.credits, HOLD_COST.ore);
    this.step(sector, record);
    return 'ok';
  }

  /** Buys a freed sector its next level of defence. */
  buyDefence(sectorId: string): boolean {
    const sector = sectorById(sectorId);
    if (!sector) return false;
    const record = this.host.story().sectors[sector.id]!;
    const next = nextDefence(record);
    if (!next || this.host.credits() < next.price) return false;
    this.host.spend(next.price, 0);
    record.defence = next.level;
    if (!nextDefence(record)) {
      // A fortress is not raided, and ends a raid that is under way.
      record.raidAt = 0;
      record.raid = 0;
      record.raidStrength = 0;
      this.raidLeft = 0;
    }
    this.host.radio(MAREN, `${next.name} bought for the ${sector.name}. ${nextDefence(record) ? 'They will hold longer now.' : 'Nothing takes that from you now.'}`);
    this.host.changed();
    return true;
  }

  /** Pays the gangs' go-betweens to forget the pilot for a while. Named hunters are not bought off. */
  payOff(): boolean {
    const story = this.host.story();
    const price = payOffPrice(story.heat);
    if (story.heat < 1 || this.host.credits() < price) return false;
    this.host.spend(price, 0);
    story.heat = 0;
    this.host.changed();
    return true;
  }

  private mark(at: Vector3, label: string): void {
    let target = this.pool[this.list.length];
    if (!target) {
      target = { at: new Vector3(), label: '' };
      this.pool.push(target);
    }
    target.at.copy(at);
    target.label = label;
    this.list.push(target);
  }

  /** Where the mission in hand wants the pilot: for the display. The list is reused from call to call. */
  targets(): readonly StoryTarget[] {
    const list = this.list;
    list.length = 0;
    const story = this.host.story();
    if (!story.joined) return list;
    for (const sector of SECTORS) {
      const record = story.sectors[sector.id]!;
      const stage = stageOf(sector, record);
      if (!stage) {
        if (record.raid > 0) this.mark(sectorCentre(sector), `Raid · ${clock(record.raid)}`);
        continue;
      }
      switch (stage.kind) {
        case 'scout': {
          const post = sector.posts[record.step];
          if (post) this.mark(post, this.scan > 0 ? `Scanning ${Math.round(this.scanned * 100)}%` : `Listening point ${record.step + 1}`);
          break;
        }
        case 'hold':
          this.mark(holdPosition(sector, this.tmp2), record.step === 0 ? 'Old outpost' : 'Dock to build');
          break;
        case 'sabotage': {
          const site = sector.tenders[record.step];
          if (site) this.mark(site, 'Fuel tender');
          break;
        }
        case 'rescue':
          if (record.step === 0 || !this.wardOut) this.mark(sector.beacon, 'Vale\'s beacon');
          else this.mark(this.ward.state.position, `Suri Vale · ${Math.round(this.wardHealth * 100)}%`);
          break;
        case 'assault': {
          const lair = navPointById(sector.lair);
          if (lair && this.sceneKind !== 'boss') this.mark(lair.pos, record.step === 0 ? lair.name : bossName(sector, record));
          break;
        }
      }
    }
    return list;
  }

  /** The mission in hand in a line, for the display; null when the story asks nothing just now. */
  objective(): StoryObjective | null {
    const story = this.host.story();
    if (!story.joined) return null;
    for (const sector of SECTORS) {
      const record = story.sectors[sector.id]!;
      const stage = stageOf(sector, record);
      const detail = objective(sector, record);
      if (!detail) continue;
      // Worth the screen while it is the business in hand: a raid, or the pilot is on the ground it is about.
      return { title: stage ? stage.title : 'The League', detail, urgent: !stage || inSector(sector, this.host.pilot()) };
    }
    return null;
  }

  /** What is out in space for the part in hand: for tests. */
  debug(): { scene: string; ships: number; left: number; killed: number; wave: number; raidLeft: number; ward: number; hunter: string } {
    return { scene: this.sceneKind, ships: this.scene.length, left: this.left(), killed: this.killed, wave: this.wave, raidLeft: this.raidLeft, ward: this.wardHealth, hunter: this.hunter?.name ?? '' };
  }

  /** The ships of the scene still flying, the one the mission names first: for tests. */
  debugShips(): Enemy[] {
    const ships = this.scene.filter((enemy) => enemy.alive && this.combat.enemies.includes(enemy));
    if (this.hunter && this.hunter.alive) ships.push(this.hunter);
    return ships.sort((a, b) => Number(b.bounty !== '') - Number(a.bounty !== ''));
  }

  /** True where the story wants no chance meetings: a lane it has made quiet, or a scene of its own under way. */
  quiet(position: Vector3): boolean {
    return this.sceneKind !== '' || this.wardOut || quietAt(this.host.story(), position);
  }
}
