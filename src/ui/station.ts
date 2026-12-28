import {
  computeStats,
  frameById,
  FRAMES,
  GLOWS,
  MAX_UPGRADE,
  PAINTS,
  partsForSlot,
  SLOT_LABEL,
  SLOTS,
  UPGRADES,
  upgradePrice,
  type FrameId,
  type ShipConfig,
  type ShipStats,
  type Slot,
} from '../ship/parts';
import { buyShip, factoryShip, ferryFee, ferryShip, frameTraits, HANGAR, holdNeeded, sellShip, shipTitle, shipValue, stationName, switchShip } from '../systems/hangar';
import { WEAPON_IDS, weaponById, weaponChanges, WEAPONS } from '../ship/weapons';
import { STAT_ROWS, statChanges } from '../ship/compare';
import { buyPrice, cargoUsed, COMMODITIES, marketBias, pressureAt, pressureFactor, sellPrice } from '../systems/economy';
import { bestSales } from '../systems/trade';
import { buildLogbook } from '../systems/logbook';
import { generateBoard, MAX_ACTIVE_MISSIONS, missionCargo, type Mission } from '../systems/missions';
import { nextRank, perks, rankFor, standingAt, tradeEdge, withStanding } from '../systems/standing';
import { wantedBoard } from '../systems/wanted';
import { carrierDue, wantedUntilCarrier } from '../systems/carrier';
import { BOSS_FACTIONS, bossDue, BOSSES, bossTitle, marksUntilBoss } from '../systems/bosses';
import { FACTIONS } from '../systems/factions';
import {
  abandonMission,
  acceptMission,
  buyCommodity,
  buyPart,
  buyUpgrade,
  buyWeapon,
  fitWeapon,
  equipPart,
  freeCargo,
  MISSILE_PRICE,
  repair,
  repairCost,
  restock,
  restockCost,
  sellCommodity,
} from '../systems/progress';
import { MAX_MISSILES, type SaveData } from '../systems/save';
import { navPointById, STATIONS, systemOf, type StationDef } from '../world/data';
import { cleanShipName, NAME_MAX, patternById, PATTERNS, randomShipName } from '../ship/livery';
import { Rng } from '../engine/rng';
import { add, button, clear, credits, duration, el, hex, iconButton } from './dom';
import { comfortText } from '../systems/passengers';
import type { SchoolView } from '../systems/school';
import type { StoryRun } from '../systems/storyrun';
import {
  bossName,
  clock as raidClock,
  defenceName,
  DEFENCES,
  HEAT_MAX,
  heatLevel,
  HOLD_COST,
  holdBuilt,
  holdName,
  holdOpen,
  HUNTED,
  NAMED_HUNTERS,
  nextDefence,
  objective,
  payOffPrice,
  sectorOfHold,
  SECTORS,
  stageOf,
  unwrittenSectors,
  type SectorDef,
} from '../systems/story';
import { iconText } from './icons';

/**
 * The ship and station screen. It sits on the left half of the screen so the
 * player's ship stays in view on the right and every change is visible at once.
 *
 * Docked, it offers everything a station does: contracts, the commodity
 * market, the modular shipyard, upgrades and services. In flight the same
 * screen opens straight from the ship button with the parts of it that travel
 * with the ship: an overview, the shipyard and upgrades. Repairs, missiles,
 * trading and new contracts stay at stations.
 */

export interface StationHost {
  save(): SaveData;
  stats(): ShipStats;
  day(): number;
  /** Parts or paint changed: rebuild the ship model and stats. */
  shipChanged(): void;
  /** Shows another ship in place of the pilot's own, to look at before buying; null puts theirs back. */
  previewShip(config: ShipConfig | null): void;
  /** Credits, cargo or contracts changed: refresh and autosave. */
  changed(): void;
  launch(): void;
  /** Leave the in-flight ship screen. */
  closeShip(): void;
  sound(kind: 'click' | 'buy' | 'deny'): void;
  /** The flight school lesson in hand, or null once the school is over. */
  school(): SchoolView | null;
  /** The League's desk: signing on, building a hold, paying for a sector's defence. */
  league(): StoryRun;
  /** Lays in a course for a place the League's work is at. */
  setCourse(id: string): void;
}

type Tab = 'overview' | 'contracts' | 'league' | 'market' | 'shipyard' | 'hangar' | 'upgrades' | 'log';
/** Tab, label, and whether it is offered docked / in flight. */
const TABS: readonly [Tab, string, boolean, boolean][] = [
  ['overview', 'Overview', false, true],
  ['contracts', 'Contracts', true, false],
  ['league', 'League', true, true],
  ['market', 'Market', true, false],
  ['shipyard', 'Shipyard', true, true],
  ['hangar', 'Hangar', true, false],
  ['upgrades', 'Upgrades', true, true],
  ['log', 'Log', true, true],
];

export class StationScreen {
  private readonly overlay = el('div', 'overlay clear');
  private readonly title = el('h2');
  private readonly creditsEl = el('span', 'credits');
  private readonly tabsEl = el('div', 'tabs');
  private readonly body = el('div', 'panel-body');
  /** The station docked at, or null when the screen was opened in flight. */
  private station: StationDef | null = null;
  private tab: Tab = 'contracts';
  private shipTab: Tab = 'shipyard';
  /** The shipyard's sub-tab: a part slot, or the guns. */
  private slot: Slot | 'weapon' = 'nose';
  private lot = 1;
  private notes: string[] = [];
  /** The hangar: the airframe on show in place of the pilot's ship, the stored ship about to be sold, and the last thing said. */
  private viewing: FrameId | null = null;
  private selling = -1;
  private hangarNote = '';
  /** For suggesting ship names: seeded from the clock, since nothing rides on it. */
  private readonly rng = new Rng(Date.now() & 0xffff);
  private readonly closeButton: HTMLButtonElement;
  private readonly launchButton: HTMLButtonElement;
  private readonly backButton: HTMLButtonElement;

  constructor(
    parent: HTMLElement,
    private readonly host: StationHost,
  ) {
    const panel = el('div', 'panel left');
    const head = el('div', 'panel-head');
    const closeShip = () => {
      this.host.sound('click');
      this.host.closeShip();
    };
    this.closeButton = iconButton('close', 'close', 'Close', closeShip, { instant: true });
    add(head, this.title, this.creditsEl, this.closeButton);
    for (const [id, label] of TABS) {
      const tab = button('tab', label, () => {
        this.host.sound('click');
        this.tab = id;
        if (!this.station) this.shipTab = id;
        this.render();
      });
      tab.dataset.tab = id;
      this.tabsEl.appendChild(tab);
    }
    add(panel, head, this.tabsEl, this.body);
    // The way back to flying is always the large button under the right thumb.
    this.launchButton = iconButton('pill primary float-action', 'play', 'Launch', () => this.host.launch(), { text: true });
    this.backButton = iconButton('pill primary float-action', 'play', 'Back to flight', closeShip, { instant: true, text: true });
    add(this.overlay, panel, this.launchButton, this.backButton);
    this.overlay.hidden = true;
    parent.appendChild(this.overlay);
  }

  get open(): boolean {
    return !this.overlay.hidden;
  }

  /** True when the screen is open in flight rather than at a station. */
  get inFlight(): boolean {
    return this.open && this.station === null;
  }

  /** @param notes lines to show once at the top (deliveries paid out on arrival, etc.) */
  show(station: StationDef, notes: string[]): void {
    this.station = station;
    this.notes = notes;
    // A hold has no board and no market: what it is for is on the League's page.
    this.tab = sectorOfHold(station.id) ? 'league' : 'contracts';
    this.present();
  }

  /** The hold docked at, if it is one, and whether it has been built yet. */
  private hold(): { sector: SectorDef; built: boolean } | null {
    const sector = this.station ? sectorOfHold(this.station.id) : undefined;
    return sector ? { sector, built: holdBuilt(this.host.save().story.sectors[sector.id]!) } : null;
  }

  /** Which tabs are offered here, and what the place is called. A rock just cleared has a berth and nothing else. */
  private offer(): void {
    const docked = this.station !== null;
    const hold = this.hold();
    for (const tab of Array.from(this.tabsEl.children) as HTMLElement[]) {
      const def = TABS.find((t) => t[0] === tab.dataset.tab)!;
      tab.hidden = hold ? !(def[0] === 'league' || def[0] === 'log' || (def[0] === 'upgrades' && hold.built)) : !(docked ? def[2] : def[3]);
    }
    if (this.station) this.title.textContent = hold ? holdName(hold.sector, this.host.save().story.sectors[hold.sector.id]!) : this.station.name;
  }

  /** Opens the parts of the screen that travel with the ship. */
  showShip(): void {
    this.station = null;
    this.notes = [];
    this.tab = this.shipTab;
    this.title.textContent = this.host.save().shipName || 'Your ship';
    this.present();
  }

  private present(): void {
    const docked = this.station !== null;
    this.offer();
    this.closeButton.hidden = docked;
    this.launchButton.hidden = !docked;
    this.backButton.hidden = docked;
    this.overlay.hidden = false;
    this.body.scrollTop = 0;
    this.render();
  }

  hide(): void {
    this.view(null);
    this.selling = -1;
    this.hangarNote = '';
    this.overlay.hidden = true;
  }

  /** Puts an airframe on show in place of the pilot's own ship, or theirs back. */
  private view(frame: FrameId | null): void {
    if (frame === this.viewing) return;
    this.viewing = frame;
    this.host.previewShip(frame ? factoryShip(frame) : null);
  }

  private render(): void {
    if (!this.open) return;
    const station = this.station;
    const scroll = this.body.scrollTop;
    this.creditsEl.textContent = credits(this.host.save().credits);
    for (const tab of Array.from(this.tabsEl.children)) tab.classList.toggle('on', (tab as HTMLElement).dataset.tab === this.tab);
    clear(this.body);
    this.renderSchool();
    // Anything on show in the hangar goes back when the pilot looks elsewhere.
    if (this.tab !== 'hangar') {
      this.view(null);
      this.selling = -1;
      this.hangarNote = '';
    }
    if (this.tab === 'overview') this.renderOverview();
    else if (this.tab === 'hangar' && station) this.renderHangar(station);
    else if (this.tab === 'contracts' && station) this.renderContracts(station);
    else if (this.tab === 'league') this.renderLeague();
    else if (this.tab === 'market' && station) this.renderMarket(station);
    else if (this.tab === 'shipyard') this.renderShipyard();
    else if (this.tab === 'log') this.renderLog();
    else this.renderUpgrades();
    this.body.scrollTop = scroll;
  }

  /** The lesson in hand, across the top of every tab until the school is done. */
  private renderSchool(): void {
    const school = this.host.school();
    if (!school) return;
    const card = el('div', 'school');
    if (school.passed) card.appendChild(el('div', 'school-passed', school.passed));
    const brief = el('div', 'school-brief');
    brief.append(...iconText(school.brief));
    add(card, el('div', 'school-title', `Flight school ${school.progress} \u00b7 ${school.title}`), brief);
    this.body.appendChild(card);
  }

  private act(ok: boolean, shipChanged = false): void {
    this.host.sound(ok ? 'buy' : 'deny');
    if (ok) {
      // Rebuilding the pilot's ship takes anything on show off the stand.
      if (shipChanged) this.viewing = null;
      if (shipChanged) this.host.shipChanged();
      this.host.changed();
    }
    this.render();
  }

  // --- The League ---------------------------------------------------------------

  private renderLeague(): void {
    const host = this.host;
    const save = host.save();
    const story = save.story;
    const league = host.league();
    const body = this.body;
    const docked = this.station !== null;
    const hold = this.hold();
    if (this.notes.length) {
      for (const note of this.notes) body.appendChild(el('p', '', note));
      this.notes = [];
    }
    const row = (name: string, desc: string, ...right: (HTMLElement | null)[]): HTMLElement => {
      const line = el('div', 'row');
      const text = el('div', 'grow');
      add(text, el('div', 'name', name));
      if (desc) text.appendChild(el('div', 'desc', desc));
      line.appendChild(text);
      for (const item of right) if (item) line.appendChild(item);
      body.appendChild(line);
      return line;
    };
    const course = (id: string): HTMLButtonElement =>
      button('pill small', 'Set course', () => {
        host.sound('click');
        host.setCourse(id);
        this.notes = ['Course laid in. It is on your display when you launch.'];
        this.render();
      });

    if (!story.joined) {
      body.appendChild(el('h3', '', 'The League of Free Stations'));
      body.appendChild(el('p', '', 'Pirate gangs and three alien powers hold the outer lanes, and every hauler that flies them pays or burns. The free stations have had enough, and they are hiring.'));
      body.appendChild(el('p', 'muted', 'Fly for the League and win the lanes back, one sector at a time: scout it, take a rock for a hold, starve the gang, and break it. A freed sector is safe to cross. Keeping it is another matter.'));
      const join = button('pill small', 'Sign on', () => this.act(league.join()));
      join.dataset.act = 'join';
      join.disabled = !docked;
      row('Cmdr Ines Okafor', docked ? 'First work: the Tempest Trojans, held by the Blackwake gang.' : 'Dock at any station to sign on.', join);
      return;
    }

    // How badly they want the pilot.
    const level = heatLevel(story.heat);
    const meter = el('div', 'meter');
    const fill = el('div', `meter-fill${story.heat >= HUNTED ? ' hot' : ''}`);
    fill.style.width = `${Math.round((story.heat / HEAT_MAX) * 100)}%`;
    meter.appendChild(fill);
    const price = payOffPrice(story.heat);
    let pay: HTMLButtonElement | null = null;
    if (docked && !hold && story.heat >= 1) {
      pay = button('pill small', `Pay off ${credits(price)}`, () => this.act(league.payOff()));
      pay.dataset.act = 'payoff';
      pay.disabled = save.credits < price;
    }
    const heat = row(`Heat: ${level}`, story.heat >= HUNTED ? 'The gangs are paying hunters to find you. It cools as you fly, and faster in port.' : 'Hurt the gangs and they pay hunters to find you. It cools as you fly, and faster in port.', meter, pay);
    heat.classList.add('standing');
    for (const id of story.hunters) {
      const hunter = NAMED_HUNTERS[id];
      if (hunter) row(hunter.name, `Hunting you. ${credits(hunter.bounty)} from the League when brought down.`, el('span', 'tag pricey', 'Hunting'));
    }
    for (const id of story.huntersDown) {
      const hunter = NAMED_HUNTERS[id];
      if (hunter) row(hunter.name, 'Brought down.', el('span', 'tag on', 'Down'));
    }

    for (const sector of SECTORS) {
      const record = story.sectors[sector.id]!;
      const stage = stageOf(sector, record);
      const state = record.free ? (record.raid > 0 ? `Raid: ${raidClock(record.raid)} of flying left` : 'Free') : `Held by ${record.lost > 0 ? bossName(sector, record) : sector.holder}`;
      body.appendChild(el('h3', '', `${sector.name} \u00b7 ${state}`));

      if (record.free && record.raid > 0) {
        row('Raiders are in the sector', 'Go there and break them before the time runs out, or the gang has it back.', course(holdOpen(record) ? sector.hold.id : sector.anchor));
      }

      // The missions, in order: done, in hand, and still to come.
      sector.chain.forEach((entry, index) => {
        if (index < record.stage || record.free) {
          row(entry.title, '', el('span', 'tag on', 'Done'));
        } else if (stage && index === record.stage) {
          const line = row(entry.title, `${entry.by}: ${entry.brief}`, el('span', 'tag cheap', 'Now'));
          line.classList.add('league-now');
          const building = entry.kind === 'hold' && record.step === 1;
          if (building && hold?.sector === sector) {
            const ore = save.cargo.ore ?? 0;
            const build = button('pill small', 'Build', () => {
              const result = league.buildHold(sector.id);
              if (result === 'ok') this.notes = [`${sector.hold.name} is yours. Repairs and missiles are under Upgrades, and this is where you wake if you are shot down.`];
              this.offer();
              this.act(result === 'ok');
            });
            build.dataset.act = 'build';
            build.disabled = save.credits < HOLD_COST.credits || ore < HOLD_COST.ore;
            row('Build the hold', `${credits(HOLD_COST.credits)} and ${HOLD_COST.ore} ore. You have ${credits(save.credits)} and ${ore} ore.${ore < HOLD_COST.ore ? ' The rocks round here are full of it: break a few.' : ''}`, build);
          } else {
            const where = entry.kind === 'assault' ? sector.lair : holdOpen(record) ? sector.hold.id : sector.anchor;
            row('Next', `${objective(sector, record)}.`, course(where));
          }
        } else {
          const line = row(entry.title, '');
          line.classList.add('unknown');
        }
      });

      // What has been paid for to keep it. Bought once, and kept even if the sector is lost and won again.
      if (record.free || record.defence > 0) {
        row('Defence', record.defence > 0 ? `${defenceName(record.defence)}${record.free ? '' : ': stands again when the sector is won back'}` : 'None. A raid nobody answers takes the sector back.', el('span', record.defence > 0 ? 'tag on' : 'tag pricey', record.defence > 0 ? defenceName(record.defence) : 'Open'));
      }
      const next = nextDefence(record);
      if (next) {
        const buy = button('pill small', 'Buy', () => this.act(league.buyDefence(sector.id)));
        buy.dataset.act = 'defence';
        buy.disabled = !docked || save.credits < next.price;
        row(next.name, docked ? next.text : `${next.text} Bought at any port.`, el('div', 'price', credits(next.price)), buy);
        for (const later of DEFENCES.filter((d) => d.level > next.level)) row(later.name, later.text, el('div', 'price', credits(later.price))).classList.add('unknown');
      }
    }

    const rest = unwrittenSectors();
    if (rest.length) {
      body.appendChild(el('h3', '', 'Still held'));
      body.appendChild(el('p', 'muted', `${rest.map((ground) => `${ground.name} (${ground.holder})`).join(', ')}. The League has no plan for these yet.`));
    }
  }

  // --- Overview (in flight) ----------------------------------------------------

  private renderOverview(): void {
    const save = this.host.save();
    const stats = this.host.stats();
    const body = this.body;
    const used = cargoUsed(save.cargo) + missionCargo(save.missions);

    const grid = el('div', 'stats');
    const cell = (label: string, value: string) => {
      const c = el('div');
      add(c, el('b', '', value), label);
      grid.appendChild(c);
    };
    cell('Hull', `${Math.round(save.hull * 100)}%`);
    cell('Missiles', `${save.missiles}/${MAX_MISSILES}`);
    cell('Hold', `${used}/${stats.cargo}`);
    cell('Kills', `${save.kills}`);
    body.appendChild(grid);

    body.appendChild(el('h3', '', `Contracts ${save.missions.length}/${MAX_ACTIVE_MISSIONS}`));
    if (!save.missions.length) body.appendChild(el('p', 'muted', 'None. Stations post work on their contract boards.'));
    for (const mission of save.missions) body.appendChild(this.missionRow(mission, null));

    body.appendChild(el('h3', '', 'In the hold'));
    const held = COMMODITIES.filter((c) => (save.cargo[c.id] ?? 0) > 0);
    if (!held.length) body.appendChild(el('p', 'muted', stats.cargo === 0 ? 'This ship has no cargo space.' : 'Empty.'));
    for (const commodity of held) {
      const row = el('div', 'row');
      add(row, el('div', 'grow name', commodity.name), el('div', 'price', `×${save.cargo[commodity.id]}`));
      body.appendChild(row);
    }
    body.appendChild(el('p', 'muted', 'Repairs, missiles, trading and new contracts are at stations.'));
  }

  // --- Logbook ---------------------------------------------------------------

  private renderLog(): void {
    const log = buildLogbook(this.host.save());
    const body = this.body;

    const grid = el('div', 'stats');
    const cell = (label: string, value: string) => {
      const c = el('div');
      add(c, el('b', '', value), label);
      grid.appendChild(c);
    };
    cell('Places found', `${log.found}/${log.total}`);
    cell('Contracts', `${log.contracts}`);
    cell('Kills', `${log.kills}`);
    cell('Wanted caught', `${log.wanted}`);
    cell('Flight time', log.flown < 3600 ? duration(log.flown) : `${Math.floor(log.flown / 3600)}h ${Math.floor((log.flown % 3600) / 60)}m`);
    body.appendChild(grid);

    body.appendChild(el('h3', '', 'Who is out there'));
    for (const faction of log.factions) {
      if (!faction.met) continue;
      const row = el('div', 'row');
      const text = el('div', 'grow');
      add(text, el('div', 'name', faction.name), el('div', 'desc', faction.blurb), el('div', 'desc tip', faction.tip));
      const facts = [`Ships: ${faction.ships.join(', ')}`];
      if (faction.haunts.length) facts.push(`Seen around ${faction.haunts.join(', ')}`);
      add(text, el('div', 'desc', facts.join(' · ')));
      add(row, text, el('div', 'price', `${faction.kills} ${faction.kills === 1 ? 'kill' : 'kills'}`));
      body.appendChild(row);
    }
    // The ones not yet met stay a single line: no names, no spoilers.
    const unmet = log.factions.filter((faction) => !faction.met).length;
    if (unmet === log.factions.length) body.appendChild(el('p', 'muted', 'Nobody yet. Leave the station lanes and you will not be alone for long.'));
    else if (unmet > 0) body.appendChild(el('p', 'muted', `${unmet} more ${unmet === 1 ? 'contact' : 'contacts'} not yet met. Other pilots tell stories.`));

    // The medals wall: three discs a course, lit as they are won.
    const won = log.races.reduce((sum, race) => sum + medalCount(race.medal), 0);
    body.appendChild(el('h3', '', `Medals ${won}/${log.races.length * 3}`));
    body.appendChild(el('p', 'medal-wall', won === log.races.length * 3 ? 'Every medal on every course. Now beat your own ghost.' : 'Bronze, silver and gold on every course. Your best run flies each course with you as a ghost.'));
    for (const race of log.races) {
      const row = el('div', `row race ${race.known ? '' : 'unknown'}`);
      const discs = el('span', 'medal-discs');
      const earned = medalCount(race.medal);
      (['bronze', 'silver', 'gold'] as const).forEach((medal, i) => discs.appendChild(el('i', i < earned ? `won ${medal}` : medal)));
      discs.setAttribute('aria-label', race.medal === 'none' ? 'No medal yet' : `${race.medal} medal`);
      row.appendChild(discs);
      const text = el('div', 'grow');
      if (!race.known) {
        add(text, el('div', 'name', 'Undiscovered course'), el('div', 'desc', 'Find its start gate to race it.'));
        row.appendChild(text);
      } else {
        const name = el('div', 'name', race.name);
        if (race.medal !== 'none') add(name, ' ', el('span', `tag medal ${race.medal}`, race.medal));
        const goal = race.next ? `${race.next.medal[0]!.toUpperCase()}${race.next.medal.slice(1)} needs ${duration(race.next.time)}` : 'Nothing left to beat but yourself.';
        add(text, name, el('div', 'desc', race.best === null ? `Not flown yet. ${goal}` : goal));
        add(row, text, el('div', 'price', race.best === null ? '—' : `${race.best.toFixed(1)}s`));
      }
      body.appendChild(row);
    }

    for (const group of log.groups) {
      body.appendChild(el('h3', '', `${group.title} ${group.found.length}/${group.total}`));
      for (const place of group.found) {
        const row = el('div', 'row');
        const text = el('div', 'grow');
        add(text, el('div', 'name', place.name), el('div', 'desc', place.blurb));
        row.appendChild(text);
        body.appendChild(row);
      }
      const missing = group.total - group.found.length;
      if (missing > 0) body.appendChild(el('p', 'muted', `${missing} still to find.`));
    }
  }

  // --- Contracts -------------------------------------------------------------

  private missionRow(mission: Mission, action: HTMLButtonElement | null): HTMLElement {
    const row = el('div', 'row');
    const text = el('div', 'grow');
    const target = navPointById(mission.target);
    // An escort is met off the station it was taken at, not where the shuttle is bound.
    const where = mission.kind === 'escort' ? navPointById(mission.from) : target;
    const extra = [
      mission.timeLeft > 0 ? `Time limit ${duration(mission.timeLeft)}` : '',
      mission.cargo ? `${mission.cargo} cargo` : '',
      mission.kind === 'passenger' && mission.comfort < 1 ? `Comfort ${comfortText(mission.comfort)}` : '',
      where ? (mission.kind === 'escort' ? `off ${where.name}` : `→ ${where.name}`) : '',
    ]
      .filter(Boolean)
      .join(' · ');
    add(text, el('div', 'name', mission.title), el('div', 'desc', mission.text), el('div', 'desc', extra));
    add(row, text, el('div', 'price', credits(mission.reward)));
    if (action) row.appendChild(action);
    return row;
  }

  private renderContracts(station: StationDef): void {
    const save = this.host.save();
    const body = this.body;
    if (this.notes.length) {
      for (const note of this.notes) body.appendChild(el('p', '', note));
      this.notes = [];
    }
    body.appendChild(el('p', 'muted', station.blurb));

    // How this station regards the pilot, and what that is worth here.
    const standing = standingAt(save.standing, station.id);
    const rank = rankFor(standing);
    const next = nextRank(standing);
    const regard = el('div', 'row standing');
    const regardText = el('div', 'grow');
    add(regardText, el('div', 'name', `Standing here: ${rank.name}`), el('div', 'desc', `${perks(rank)}.${next ? ` ${next.rank.name} after about ${Math.ceil(next.need / 6)} more contract${Math.ceil(next.need / 6) === 1 ? '' : 's'}.` : ''}`));
    const meter = el('div', 'meter');
    const fill = el('div', 'meter-fill');
    fill.style.width = `${standing}%`;
    meter.appendChild(fill);
    add(regard, regardText, meter);
    body.appendChild(regard);

    body.appendChild(el('h3', '', `Active contracts ${save.missions.length}/${MAX_ACTIVE_MISSIONS}`));
    if (!save.missions.length) body.appendChild(el('p', 'muted', 'None. Pick up work from the board below.'));
    for (const mission of save.missions) {
      body.appendChild(
        this.missionRow(
          mission,
          button('pill small danger', 'Abandon', () => this.act(abandonMission(save, mission.id))),
        ),
      );
    }

    body.appendChild(el('h3', '', 'Contract board'));
    const offers = generateBoard(station, this.host.day(), new Set(save.taken)).map((offer) => withStanding(offer, standing));
    if (!offers.length) body.appendChild(el('p', 'muted', 'Nothing new right now. The board refreshes as time passes.'));
    for (const offer of offers) {
      const accept = button('pill small', 'Accept', () => {
        const result = acceptMission(save, offer, this.host.stats());
        if (result === 'full') this.notes = ['You can only hold three contracts at once.'];
        if (result === 'cargo') this.notes = [offer.kind === 'passenger' ? 'Not enough free cargo space for a cabin.' : 'Not enough free cargo space for that freight.'];
        if (result === 'busy') this.notes = ['You already have a shuttle waiting on you. One escort at a time.'];
        this.act(result === 'ok');
      });
      body.appendChild(this.missionRow(offer, accept));
    }

    // Open to anyone: no contract to accept, the bounty is paid where they fall.
    body.appendChild(el('h3', '', 'Wanted'));
    body.appendChild(el('p', 'muted', 'No contract needed. Find them where they were last seen and the bounty is yours.'));
    // The carrier heads the board whenever she is out.
    const carrier = carrierDue(save.wantedTaken.length, save.carriersDown);
    if (carrier) {
      const row = el('div', 'row wanted carrier');
      const text = el('div', 'grow');
      const haunt = navPointById(carrier.haunt);
      const name = el('div', 'name', `The carrier ${carrier.name}`);
      add(name, ' ', el('span', 'tag on', 'Capital ship'));
      add(
        text,
        name,
        el('div', 'desc', `Turrets on every side and a deck full of raiders · lying off ${haunt ? haunt.name : 'the rock fields'}`),
        el('div', 'desc', 'Plated everywhere but the engines: attack from astern. Hurt badly enough, she runs for the jump.'),
      );
      add(row, text, el('div', 'price', credits(carrier.prize)));
      body.appendChild(row);
    }
    for (const wanted of wantedBoard(save.wantedTaken)) {
      const row = el('div', 'row wanted');
      const text = el('div', 'grow');
      const haunt = navPointById(wanted.haunt);
      add(text, el('div', 'name', wanted.name), el('div', 'desc', `${wanted.crime} · last seen ${haunt ? `near ${haunt.name}` : 'in the rock fields'}`));
      add(row, text, el('div', 'price', credits(wanted.bounty)));
      body.appendChild(row);
    }
    if (!carrier) {
      const left = wantedUntilCarrier(save.wantedTaken.length, save.carriersDown);
      body.appendChild(el('p', 'muted', `Bring down ${left} more and the pirates will send their carrier out after you.`));
    }

    // The alien factions' great ships: each comes out once enough of its leaders have been collected on.
    body.appendChild(el('h3', '', 'Great ships'));
    body.appendChild(el('p', 'muted', `Each alien faction answers to one great ship. Collect ${BOSSES.every} bounty contracts on a faction's leaders and theirs comes out, with a bounty on her that needs no contract.`));
    for (const faction of BOSS_FACTIONS) {
      const boss = bossDue(faction, save.marksDown[faction], save.bossesDown[faction]);
      const name = FACTIONS[faction].name;
      if (!boss) {
        const left = marksUntilBoss(save.marksDown[faction], save.bossesDown[faction]);
        const beaten = save.bossesDown[faction];
        body.appendChild(el('p', 'muted', `${name}: ${left} more ${left === 1 ? 'bounty' : 'bounties'} on their leaders${beaten > 0 ? ` (${beaten} great ${beaten === 1 ? 'ship' : 'ships'} destroyed so far)` : ''}.`));
        continue;
      }
      const row = el('div', 'row wanted carrier');
      const text = el('div', 'grow');
      const haunt = navPointById(boss.haunt);
      const title = el('div', 'name', bossTitle(boss));
      add(title, ' ', el('span', 'tag on', name));
      add(text, title, el('div', 'desc', `${boss.brief} · ${haunt ? `off ${haunt.name}` : 'in their own ground'}`), el('div', 'desc', boss.advice));
      add(row, text, el('div', 'price', credits(boss.prize)));
      body.appendChild(row);
    }
  }

  // --- Market ----------------------------------------------------------------

  private renderMarket(station: StationDef): void {
    const save = this.host.save();
    const stats = this.host.stats();
    const day = this.host.day();
    const body = this.body;
    const used = cargoUsed(save.cargo) + missionCargo(save.missions);

    const top = el('div', 'setting');
    top.appendChild(el('span', '', `Hold ${used}/${stats.cargo}${missionCargo(save.missions) ? ` (${missionCargo(save.missions)} contract freight)` : ''}`));
    const seg = el('div', 'seg');
    for (const lot of [1, 5, 20]) {
      const b = button(this.lot === lot ? 'on' : '', `×${lot}`, () => {
        this.host.sound('click');
        this.lot = lot;
        this.render();
      });
      seg.appendChild(b);
    }
    top.appendChild(seg);
    body.appendChild(top);
    if (stats.cargo === 0) body.appendChild(el('p', 'muted', 'This ship has no cargo space. Fit a bigger fuselage or cargo racks.'));
    const edge = tradeEdge(save.standing, station.id);
    // Where else the pilot knows of that pays more for what is in the hold.
    const elsewhere = new Map(bestSales(save, day, STATIONS, new Set(save.discovered)).filter((hint) => hint.stationId !== station.id).map((hint) => [hint.commodityId, hint]));
    if (Object.keys(save.pressure).some((key) => key.startsWith(`${station.id}:`))) body.appendChild(el('p', 'muted', 'Your own buying and selling has moved some prices here. They drift back as you fly.'));
    if (edge > 0) body.appendChild(el('p', 'muted', `${rankFor(standingAt(save.standing, station.id)).name} here: prices are ${Math.round(edge * 100)}% in your favour.`));

    for (const commodity of COMMODITIES) {
      const held = save.cargo[commodity.id] ?? 0;
      // What the next unit costs or fetches: the pilot's own trading here has moved it.
      const pressure = pressureAt(save.pressure, station.id, commodity.id);
      const buy = buyPrice(station, commodity.id, day, edge, pressure - 1);
      const sell = sellPrice(station, commodity.id, day, edge, pressure + 1);
      const bias = marketBias(station, commodity.id);
      const row = el('div', 'row');
      const text = el('div', 'grow');
      const name = el('div', 'name', commodity.name);
      if (bias !== 'fair') add(name, ' ', el('span', `tag ${bias}`, bias === 'cheap' ? 'Low price' : 'In demand'));
      const moved = Math.round((pressureFactor(pressure) - 1) * 100);
      if (moved !== 0) add(name, ' ', el('span', `tag ${moved < 0 ? 'flooded' : 'scarce'}`, `${moved < 0 ? 'Flooded' : 'Scarce'} ${moved > 0 ? '+' : '−'}${Math.abs(moved)}%`));
      add(text, name, el('div', 'desc', `Buy ${buy} · Sell ${sell} · In hold ${held}`));
      const better = elsewhere.get(commodity.id);
      if (better && better.price > sell) {
        // Say so when the better price is a jump away: that is a long haul, not a hop.
        const far = systemOf(better.stationId) !== systemOf(station.id);
        text.appendChild(el('div', 'desc tip', `Sells for ${better.price} at ${better.stationName}${far ? ', through the gate' : ''}`));
      }
      const sellButton = button('pill small', 'Sell', () => this.act(sellCommodity(save, station, commodity.id, this.lot, day) > 0));
      sellButton.disabled = held === 0;
      const buyButton = button('pill small', 'Buy', () => this.act(buyCommodity(save, station, commodity.id, this.lot, stats, day) > 0));
      buyButton.disabled = freeCargo(save, stats) === 0 || save.credits < buy;
      add(row, text, sellButton, buyButton);
      body.appendChild(row);
    }
  }

  // --- Shipyard --------------------------------------------------------------

  private statBlock(stats: ShipStats): HTMLElement {
    const grid = el('div', 'stats');
    const cell = (label: string, value: string) => {
      const c = el('div');
      add(c, el('b', '', value), label);
      grid.appendChild(c);
    };
    for (const row of STAT_ROWS) if (!row.hidden) cell(row.label, `${row.value(stats)}`);
    return grid;
  }

  /** What fitting or buying something would do to the ship, as green and red figures. */
  private changeLine(to: ShipStats): HTMLElement | null {
    const changes = statChanges(this.host.stats(), to);
    if (changes.length === 0) return null;
    const line = el('div', 'deltas');
    for (const change of changes) add(line, el('span', `delta ${change.better ? 'up' : 'down'}`, `${change.label} ${change.text}`));
    return line;
  }

  private renderShipyard(): void {
    const save = this.host.save();
    const body = this.body;
    body.appendChild(this.statBlock(this.host.stats()));

    const seg = el('div', 'tabs');
    for (const slot of SLOTS) {
      const b = button(`tab ${this.slot === slot ? 'on' : ''}`, SLOT_LABEL[slot], () => {
        this.host.sound('click');
        this.slot = slot;
        this.render();
      });
      seg.appendChild(b);
    }
    seg.appendChild(
      button(`tab ${this.slot === 'weapon' ? 'on' : ''}`, 'Weapon', () => {
        this.host.sound('click');
        this.slot = 'weapon';
        this.render();
      }),
    );
    body.appendChild(seg);

    // Guns: one fitted at a time, the rest kept. They change how the ship fights, not how it looks.
    const fittedWeapon = weaponById(save.weapon);
    for (const id of this.slot === 'weapon' ? WEAPON_IDS : []) {
      const weapon = WEAPONS[id];
      const owned = save.ownedWeapons.includes(id);
      const fitted = save.weapon === id;
      const row = el('div', 'row weapon');
      const text = el('div', 'grow');
      const name = el('div', 'name', weapon.name);
      if (fitted) add(name, ' ', el('span', 'tag on', 'Fitted'));
      add(text, name, el('div', 'desc', weapon.blurb), el('div', 'desc', weapon.best));
      const changes = weaponChanges(fittedWeapon, weapon);
      if (changes.length) {
        const line = el('div', 'deltas');
        for (const change of changes) add(line, el('span', `delta ${change.better === null ? '' : change.better ? 'up' : 'down'}`, `${change.label} ${change.text}`));
        text.appendChild(line);
      }
      row.appendChild(text);
      if (!owned) {
        row.appendChild(el('div', 'price', credits(weapon.price)));
        const buy = button('pill small', 'Buy', () => {
          if (!buyWeapon(save, id)) return this.act(false);
          // Buying fits it too; the old guns are kept.
          fitWeapon(save, id);
          this.act(true, true);
        });
        buy.disabled = save.credits < weapon.price;
        row.appendChild(buy);
      } else if (!fitted) {
        row.appendChild(button('pill small', 'Fit', () => this.act(fitWeapon(save, id), true)));
      }
      body.appendChild(row);
    }

    for (const part of this.slot === 'weapon' ? [] : partsForSlot(this.slot)) {
      const slot = this.slot as Slot;
      const owned = save.ownedParts.includes(part.id);
      const fitted = save.ship[slot] === part.id;
      const row = el('div', 'row');
      const text = el('div', 'grow');
      const name = el('div', 'name', part.name);
      if (fitted) add(name, ' ', el('span', 'tag on', 'Fitted'));
      add(text, name, el('div', 'desc', part.blurb));
      // Compared with what is fitted now, so the choice is made on numbers and not on a blurb.
      const changes = fitted ? null : this.changeLine(computeStats({ ...save.ship, [slot]: part.id }, save.upgrades));
      if (changes) text.appendChild(changes);
      else if (!fitted) text.appendChild(el('div', 'deltas', 'Handles the same as the part fitted now.'));
      row.appendChild(text);
      if (!owned) {
        row.appendChild(el('div', 'price', credits(part.price)));
        const buy = button('pill small', 'Buy', () => {
          if (!buyPart(save, part.id)) return this.act(false);
          // Buying fits the part too, when the hold allows it.
          const result = this.equip(part.id);
          if (result === 'cargo') this.notes = [];
          this.act(true, result === 'ok');
        });
        buy.disabled = save.credits < part.price;
        row.appendChild(buy);
      } else if (!fitted) {
        row.appendChild(
          button('pill small', 'Fit', () => {
            const result = this.equip(part.id);
            this.act(result === 'ok', true);
          }),
        );
      }
      body.appendChild(row);
    }

    const swatches = (title: string, key: 'primary' | 'secondary' | 'glow', options: readonly { name: string; color: number }[]) => {
      body.appendChild(el('h3', '', title));
      const wrap = el('div', 'swatches');
      for (const option of options) {
        const b = button(`swatch ${save.ship[key] === option.color ? 'on' : ''}`, '', () => {
          save.ship[key] = option.color;
          this.host.sound('click');
          this.host.shipChanged();
          this.host.changed();
          this.render();
        });
        b.style.background = hex(option.color);
        b.setAttribute('aria-label', `${title}: ${option.name}`);
        wrap.appendChild(b);
      }
      body.appendChild(wrap);
    };
    swatches('Hull paint', 'primary', PAINTS);
    swatches('Accent paint', 'secondary', PAINTS);

    // Where the accent colour goes on the fuselage.
    body.appendChild(el('h3', '', 'Pattern'));
    const patterns = el('div', 'seg patterns');
    for (const pattern of PATTERNS) {
      const b = button(patternById(save.ship.pattern).id === pattern.id ? 'on' : '', pattern.name, () => {
        save.ship.pattern = pattern.id;
        this.host.sound('click');
        this.host.shipChanged();
        this.host.changed();
        this.render();
      });
      b.setAttribute('aria-label', `Pattern: ${pattern.name}`);
      patterns.appendChild(b);
    }
    body.appendChild(patterns);

    swatches('Engine glow', 'glow', GLOWS);

    // A name, typed or drawn from a hat.
    body.appendChild(el('h3', '', 'Name'));
    const naming = el('div', 'naming');
    const field = el('input', 'name-field');
    field.type = 'text';
    field.maxLength = NAME_MAX;
    field.placeholder = 'Name your ship';
    field.value = save.shipName;
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.enterKeyHint = 'done';
    field.setAttribute('aria-label', 'Ship name');
    const keep = () => {
      const name = cleanShipName(field.value);
      field.value = name;
      if (name === save.shipName) return;
      save.shipName = name;
      if (!this.station) this.title.textContent = name || 'Your ship';
      this.host.changed();
    };
    field.addEventListener('change', keep);
    field.addEventListener('blur', () => {
      keep();
      // iOS can leave the page scrolled up after the keyboard goes away.
      window.scrollTo(0, 0);
    });
    field.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') field.blur();
    });
    const roll = button('pill small', 'Suggest', () => {
      this.host.sound('click');
      field.value = randomShipName(this.rng);
      keep();
    });
    add(naming, field, roll);
    body.appendChild(naming);
  }

  // --- Hangar -------------------------------------------------------------------

  private renderHangar(station: StationDef): void {
    const save = this.host.save();
    const body = this.body;
    const say = (note: string) => {
      this.hangarNote = note;
    };
    if (this.hangarNote) body.appendChild(el('p', 'hangar-note', this.hangarNote));

    body.appendChild(el('h3', '', 'Flying now'));
    {
      const frame = frameById(save.ship.frame);
      const row = el('div', 'row');
      const text = el('div', 'grow');
      const name = el('div', 'name', shipTitle(save.ship, save.shipName));
      if (save.shipName) add(name, ' ', el('span', 'tag', frame.name));
      add(text, name, el('div', 'desc', `${frame.best} · Hull ${Math.round(save.hull * 100)}% · Carrying ${holdNeeded(save)} of ${this.host.stats().cargo}`));
      row.appendChild(text);
      body.appendChild(row);
    }

    body.appendChild(el('h3', '', `Your other ships ${save.hangar.length}/${HANGAR.max - 1}`));
    if (!save.hangar.length) body.appendChild(el('p', 'muted', 'None yet. A second ship keeps its own parts, paint, name, upgrades and guns, and waits at the station you leave it at.'));
    save.hangar.forEach((stored, index) => {
      const frame = frameById(stored.ship.frame);
      const here = stored.station === station.id;
      const row = el('div', 'row hangar-ship');
      const text = el('div', 'grow');
      const name = el('div', 'name', shipTitle(stored.ship, stored.name));
      if (stored.name) add(name, ' ', el('span', 'tag', frame.name));
      add(name, ' ', el('span', `tag ${here ? 'on' : ''}`, here ? 'Here' : `At ${stationName(stored.station)}`));
      add(text, name, el('div', 'desc', `${frame.best} · Hull ${Math.round(stored.hull * 100)}%`));
      // Against the ship being flown, as built and upgraded.
      const changes = this.changeLine(computeStats(stored.ship, stored.upgrades));
      if (changes) text.appendChild(changes);
      row.appendChild(text);
      const actions = el('div', 'hangar-actions');
      if (here) {
        actions.appendChild(
          button('pill small primary', 'Fly', () => {
            const need = holdNeeded(save);
            const result = switchShip(save, index, station.id);
            this.selling = -1;
            if (result === 'cargo') say(`Its hold takes ${computeStats(stored.ship, stored.upgrades).cargo} and you are carrying ${need}. Sell or deliver some first.`);
            else if (result === 'ok') say(`${shipTitle(save.ship, save.shipName)} is fuelled and on the pad. Cargo, missiles and contracts came across with you.`);
            this.act(result === 'ok', true);
          }),
        );
      } else {
        const fee = ferryFee(stored.station, station.id);
        const bring = button('pill small', `Bring here · ${credits(fee)}`, () => {
          const from = stationName(stored.station);
          const paid = ferryShip(save, index, station.id);
          this.selling = -1;
          if (paid >= 0) say(`${shipTitle(stored.ship, stored.name)} has been flown over from ${from}.`);
          this.act(paid >= 0);
        });
        bring.disabled = save.credits < fee;
        actions.appendChild(bring);
      }
      // Selling is for good, so it takes two taps.
      const value = shipValue(stored.ship, stored.upgrades);
      const asking = this.selling === index;
      actions.appendChild(
        button(`pill small ${asking ? 'danger' : ''}`, asking ? `Sell for ${credits(value)}?` : 'Sell', () => {
          if (!asking) {
            this.host.sound('click');
            this.selling = index;
            this.render();
            return;
          }
          const title = shipTitle(stored.ship, stored.name);
          const paid = sellShip(save, index);
          this.selling = -1;
          if (paid >= 0) say(`${title} sold for ${credits(paid)}.`);
          this.act(paid >= 0);
        }),
      );
      row.appendChild(actions);
      body.appendChild(row);
    });

    body.appendChild(el('h3', '', 'For sale'));
    const full = save.hangar.length + 1 >= HANGAR.max;
    if (full) body.appendChild(el('p', 'muted', `The hangar holds ${HANGAR.max} ships, the one you fly included. Sell one to make room.`));
    for (const frame of FRAMES) {
      const row = el('div', 'row hangar-ship');
      const text = el('div', 'grow');
      const name = el('div', 'name', frame.name);
      if (this.viewing === frame.id) add(name, ' ', el('span', 'tag on', 'On show'));
      add(text, name, el('div', 'desc', frame.blurb), el('div', 'desc', `Best for: ${frame.best.toLowerCase()}.`));
      const traits = frameTraits(frame);
      if (traits.length) {
        const line = el('div', 'deltas');
        for (const trait of traits) add(line, el('span', `delta ${trait.better ? 'up' : 'down'}`, `${trait.label} ${trait.text}`));
        text.appendChild(line);
      }
      row.appendChild(text);
      row.appendChild(el('div', 'price', credits(frame.price)));
      const actions = el('div', 'hangar-actions');
      actions.appendChild(
        button(`pill small ${this.viewing === frame.id ? 'on' : ''}`, this.viewing === frame.id ? 'Mine' : 'View', () => {
          this.host.sound('click');
          this.view(this.viewing === frame.id ? null : frame.id);
          this.render();
        }),
      );
      const buy = button('pill small', 'Buy', () => {
        const result = buyShip(save, frame.id, station.id);
        this.selling = -1;
        if (result === 'ok') say(`A new ${frame.name.toLowerCase()} is in the hangar here. Fly takes it out; the Shipyard and Upgrades work on whichever ship you are flying.`);
        this.act(result === 'ok');
      });
      buy.disabled = full || save.credits < frame.price;
      actions.appendChild(buy);
      row.appendChild(actions);
      body.appendChild(row);
    }
    body.appendChild(el('p', 'muted', 'Parts and guns you have bought fit any of your ships. Upgrades are work done on one hull and stay with it.'));
  }

  private equip(partId: string): 'ok' | 'unowned' | 'cargo' {
    const save = this.host.save();
    return equipPart(save, partId, (slot, id) => computeStats({ ...save.ship, [slot]: id }, save.upgrades));
  }

  // --- Upgrades & services -----------------------------------------------------

  private renderUpgrades(): void {
    const save = this.host.save();
    const body = this.body;

    if (!this.station) body.appendChild(el('p', 'muted', `Hull ${Math.round(save.hull * 100)}% · Missiles ${save.missiles}/${MAX_MISSILES}. Dock at a station for repairs and missiles.`));
    else this.renderServices();

    body.appendChild(el('h3', '', 'Upgrades'));
    for (const upgrade of UPGRADES) {
      const level = save.upgrades[upgrade.id];
      const row = el('div', 'row');
      const text = el('div', 'grow');
      const name = el('div', 'name', upgrade.name);
      add(name, ' ', el('span', 'pips', '●'.repeat(level) + '○'.repeat(MAX_UPGRADE - level)));
      add(text, name, el('div', 'desc', upgrade.blurb));
      if (level < MAX_UPGRADE) {
        const next = this.changeLine(computeStats(save.ship, { ...save.upgrades, [upgrade.id]: level + 1 }));
        if (next) text.appendChild(next);
      }
      row.appendChild(text);
      if (level < MAX_UPGRADE) {
        const price = upgradePrice(upgrade.id, level);
        row.appendChild(el('div', 'price', credits(price)));
        const b = button('pill small', 'Buy', () => this.act(buyUpgrade(save, upgrade.id), true));
        b.disabled = save.credits < price;
        row.appendChild(b);
      } else {
        row.appendChild(el('span', 'tag on', 'Max'));
      }
      body.appendChild(row);
    }
  }

  private renderServices(): void {
    const save = this.host.save();
    const stats = this.host.stats();
    const body = this.body;

    body.appendChild(el('h3', '', 'Services'));
    {
      const cost = repairCost(save, stats);
      const row = el('div', 'row');
      const text = el('div', 'grow');
      add(text, el('div', 'name', 'Hull repair'), el('div', 'desc', cost > 0 ? `Hull at ${Math.round(save.hull * 100)}%.` : 'Hull is in perfect condition.'));
      row.appendChild(text);
      if (cost > 0) {
        row.appendChild(el('div', 'price', credits(cost)));
        const b = button('pill small', 'Repair', () => this.act(repair(save, stats) > 0));
        b.disabled = save.credits <= 0;
        row.appendChild(b);
      }
      body.appendChild(row);
    }
    {
      const cost = restockCost(save);
      const row = el('div', 'row');
      const text = el('div', 'grow');
      add(text, el('div', 'name', 'Missiles'), el('div', 'desc', `${save.missiles}/${MAX_MISSILES} loaded · ${MISSILE_PRICE} cr each`));
      row.appendChild(text);
      if (cost > 0) {
        row.appendChild(el('div', 'price', credits(cost)));
        const b = button('pill small', 'Restock', () => this.act(restock(save) > 0));
        b.disabled = save.credits < MISSILE_PRICE;
        row.appendChild(b);
      }
      body.appendChild(row);
    }
  }
}

/** How many of a course's three medals a result has won: gold means all three. */
function medalCount(medal: 'gold' | 'silver' | 'bronze' | 'none'): number {
  return medal === 'gold' ? 3 : medal === 'silver' ? 2 : medal === 'bronze' ? 1 : 0;
}
