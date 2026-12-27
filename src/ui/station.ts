import {
  computeStats,
  GLOWS,
  MAX_UPGRADE,
  PAINTS,
  partsForSlot,
  SLOT_LABEL,
  SLOTS,
  UPGRADES,
  upgradePrice,
  type ShipStats,
  type Slot,
} from '../ship/parts';
import { buyPrice, cargoUsed, COMMODITIES, marketBias, sellPrice } from '../systems/economy';
import { generateBoard, MAX_ACTIVE_MISSIONS, missionCargo, type Mission } from '../systems/missions';
import {
  abandonMission,
  acceptMission,
  buyCommodity,
  buyPart,
  buyUpgrade,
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
import { navPointById, type StationDef } from '../world/data';
import { add, button, clear, credits, duration, el, hex } from './dom';

/**
 * Docked UI: contracts, commodity market, the modular shipyard, upgrades and
 * services. It sits on the left half of the screen so the player's ship stays
 * in view on the right and every shipyard change is visible immediately.
 */

export interface StationHost {
  save(): SaveData;
  stats(): ShipStats;
  day(): number;
  /** Parts or paint changed: rebuild the ship model and stats. */
  shipChanged(): void;
  /** Credits, cargo or contracts changed: refresh and autosave. */
  changed(): void;
  launch(): void;
  sound(kind: 'click' | 'buy' | 'deny'): void;
}

type Tab = 'contracts' | 'market' | 'shipyard' | 'upgrades';
const TABS: readonly [Tab, string][] = [
  ['contracts', 'Contracts'],
  ['market', 'Market'],
  ['shipyard', 'Shipyard'],
  ['upgrades', 'Upgrades'],
];

export class StationScreen {
  private readonly overlay = el('div', 'overlay clear');
  private readonly title = el('h2');
  private readonly creditsEl = el('span', 'credits');
  private readonly tabsEl = el('div', 'tabs');
  private readonly body = el('div', 'panel-body');
  private station: StationDef | null = null;
  private tab: Tab = 'contracts';
  private slot: Slot = 'nose';
  private lot = 1;
  private notes: string[] = [];

  constructor(
    parent: HTMLElement,
    private readonly host: StationHost,
  ) {
    const panel = el('div', 'panel left');
    const head = el('div', 'panel-head');
    add(head, this.title, this.creditsEl, button('pill small primary', 'Launch', () => this.host.launch()));
    for (const [id, label] of TABS) {
      const tab = button('tab', label, () => {
        this.host.sound('click');
        this.tab = id;
        this.render();
      });
      tab.dataset.tab = id;
      this.tabsEl.appendChild(tab);
    }
    add(panel, head, this.tabsEl, this.body);
    this.overlay.appendChild(panel);
    this.overlay.hidden = true;
    parent.appendChild(this.overlay);
  }

  get open(): boolean {
    return !this.overlay.hidden;
  }

  /** @param notes lines to show once at the top (deliveries paid out on arrival, etc.) */
  show(station: StationDef, notes: string[]): void {
    this.station = station;
    this.notes = notes;
    this.tab = 'contracts';
    this.title.textContent = station.name;
    this.overlay.hidden = false;
    this.render();
  }

  hide(): void {
    this.overlay.hidden = true;
  }

  private render(): void {
    const station = this.station;
    if (!station) return;
    const scroll = this.body.scrollTop;
    this.creditsEl.textContent = credits(this.host.save().credits);
    for (const tab of Array.from(this.tabsEl.children)) tab.classList.toggle('on', (tab as HTMLElement).dataset.tab === this.tab);
    clear(this.body);
    if (this.tab === 'contracts') this.renderContracts(station);
    else if (this.tab === 'market') this.renderMarket(station);
    else if (this.tab === 'shipyard') this.renderShipyard();
    else this.renderUpgrades();
    this.body.scrollTop = scroll;
  }

  private act(ok: boolean, shipChanged = false): void {
    this.host.sound(ok ? 'buy' : 'deny');
    if (ok) {
      if (shipChanged) this.host.shipChanged();
      this.host.changed();
    }
    this.render();
  }

  // --- Contracts -------------------------------------------------------------

  private missionRow(mission: Mission, action: HTMLButtonElement): HTMLElement {
    const row = el('div', 'row');
    const text = el('div', 'grow');
    const target = navPointById(mission.target);
    const extra = [mission.timeLeft > 0 ? `Time limit ${duration(mission.timeLeft)}` : '', mission.cargo ? `${mission.cargo} cargo` : '', target ? `→ ${target.name}` : ''].filter(Boolean).join(' · ');
    add(text, el('div', 'name', mission.title), el('div', 'desc', mission.text), el('div', 'desc', extra));
    add(row, text, el('div', 'price', credits(mission.reward)), action);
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
    const offers = generateBoard(station, this.host.day(), new Set(save.taken));
    if (!offers.length) body.appendChild(el('p', 'muted', 'Nothing new right now. The board refreshes as time passes.'));
    for (const offer of offers) {
      const accept = button('pill small', 'Accept', () => {
        const result = acceptMission(save, offer, this.host.stats());
        if (result === 'full') this.notes = ['You can only hold three contracts at once.'];
        if (result === 'cargo') this.notes = ['Not enough free cargo space for that freight.'];
        this.act(result === 'ok');
      });
      body.appendChild(this.missionRow(offer, accept));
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

    for (const commodity of COMMODITIES) {
      const held = save.cargo[commodity.id] ?? 0;
      const buy = buyPrice(station, commodity.id, day);
      const sell = sellPrice(station, commodity.id, day);
      const bias = marketBias(station, commodity.id);
      const row = el('div', 'row');
      const text = el('div', 'grow');
      const name = el('div', 'name', commodity.name);
      if (bias !== 'fair') add(name, ' ', el('span', `tag ${bias}`, bias === 'cheap' ? 'Low price' : 'In demand'));
      add(text, name, el('div', 'desc', `Buy ${buy} · Sell ${sell} · In hold ${held}`));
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
    cell('Top speed', `${Math.round(stats.maxSpeed)}`);
    cell('Thrust', `${Math.round(stats.accel)}`);
    cell('Agility', `${Math.round(stats.pitchRate * 80)}`);
    cell('Firepower', `${Math.round(stats.laserDamage * 10) / 10}`);
    cell('Shield', `${Math.round(stats.shield)}`);
    cell('Hull', `${Math.round(stats.hull)}`);
    cell('Power', `${Math.round(stats.energy)}`);
    cell('Cargo', `${stats.cargo}`);
    return grid;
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
    body.appendChild(seg);

    for (const part of partsForSlot(this.slot)) {
      const owned = save.ownedParts.includes(part.id);
      const fitted = save.ship[this.slot] === part.id;
      const row = el('div', 'row');
      const text = el('div', 'grow');
      const name = el('div', 'name', part.name);
      if (fitted) add(name, ' ', el('span', 'tag on', 'Fitted'));
      add(text, name, el('div', 'desc', part.blurb));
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
    swatches('Engine glow', 'glow', GLOWS);
  }

  private equip(partId: string): 'ok' | 'unowned' | 'cargo' {
    const save = this.host.save();
    return equipPart(save, partId, (slot, id) => computeStats({ ...save.ship, [slot]: id }, save.upgrades));
  }

  // --- Upgrades & services -----------------------------------------------------

  private renderUpgrades(): void {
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

    body.appendChild(el('h3', '', 'Upgrades'));
    for (const upgrade of UPGRADES) {
      const level = save.upgrades[upgrade.id];
      const row = el('div', 'row');
      const text = el('div', 'grow');
      const name = el('div', 'name', upgrade.name);
      add(name, ' ', el('span', 'pips', '●'.repeat(level) + '○'.repeat(MAX_UPGRADE - level)));
      add(text, name, el('div', 'desc', upgrade.blurb));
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
}
