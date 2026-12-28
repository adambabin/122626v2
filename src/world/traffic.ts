import { Quaternion, Vector3, type Scene } from 'three';
import { Rng } from '../engine/rng';
import type { ShipConfig } from '../ship/parts';
import { ShipModel, type ShipAssets } from '../ship/shipmesh';
import type { Effects } from '../systems/fx';
import { segmentBlocked } from './bodies';
import { stationStar } from './data';
import type { Station, Stations } from './stations';

/**
 * Civilian traffic: shuttles, freighters and liners working the approach
 * lanes of whichever station the player is near. Ships drop out of cruise a
 * few kilometres out, fly the lane in, dock, and later depart and jump away.
 *
 * Only the nearest station is simulated, so a busy-looking system costs a
 * fixed handful of ships no matter how large the map is.
 */

const LANE_LENGTH = 15_000;
const ACTIVE_RANGE = 70_000;
const TOP_SPEED = 2200;
const FORWARD = new Vector3(0, 0, -1);

interface Livery {
  name: string;
  scale: number;
  config: ShipConfig;
}

// The white-and-black orbiter is the workhorse: half the fleet flies it.
const LIVERIES: readonly Livery[] = [
  { name: 'Shuttle', scale: 1.5, config: { nose: 'shuttle', body: 'lance', wings: 'delta', engines: 'twinjet', tail: 'fin', primary: 0xe6e8ea, secondary: 0x1c1e22, glow: 0xffb070 } },
  { name: 'Shuttle', scale: 1.5, config: { nose: 'shuttle', body: 'manta', wings: 'delta', engines: 'mono', tail: 'fin', primary: 0xe6e8ea, secondary: 0x2c58b0, glow: 0x9ad0ff } },
  { name: 'Freighter', scale: 3.2, config: { nose: 'shuttle', body: 'hauler', wings: 'stub', engines: 'quad', tail: 'clean', primary: 0x8a8f98, secondary: 0xe09a2c, glow: 0xffd28a } },
  { name: 'Freighter', scale: 3.6, config: { nose: 'bubble', body: 'hauler', wings: 'stub', engines: 'twinjet', tail: 'twinfin', primary: 0x5a6a5a, secondary: 0xd9dde2, glow: 0xff9a5a } },
  { name: 'Liner', scale: 2.6, config: { nose: 'bubble', body: 'twin', wings: 'swept', engines: 'ion', tail: 'vtail', primary: 0xd9dde2, secondary: 0x2a9a9a, glow: 0x7affe0 } },
  { name: 'Courier', scale: 1.1, config: { nose: 'dart', body: 'lance', wings: 'swept', engines: 'ion', tail: 'vtail', primary: 0xc8452c, secondary: 0xd9dde2, glow: 0x58c8ff } },
];

const enum Mode {
  Idle,
  Arrive,
  Depart,
}

export class Craft {
  readonly model: ShipModel;
  readonly position = new Vector3();
  readonly velocity = new Vector3();
  /** Unit vector of the lane, pointing away from the station. */
  readonly lane = new Vector3(1, 0, 0);
  readonly offset = new Vector3();
  mode: Mode = Mode.Idle;
  timer = 0;
  speed = 0;
  visible = false;

  constructor(
    assets: ShipAssets,
    readonly livery: Livery,
  ) {
    this.model = new ShipModel(assets, livery.config, { singleGlow: true });
    this.model.group.scale.setScalar(livery.scale);
    this.model.group.visible = false;
  }
}

const tmp = new Vector3();
const tmpQ = new Quaternion();

export class Traffic {
  readonly craft: Craft[] = [];
  private station: Station | null = null;
  private readonly rng = new Rng(2718);
  private readonly gate = new Vector3();

  constructor(
    scene: Scene,
    assets: ShipAssets,
    private readonly stations: Stations,
    private readonly fx: Effects,
    count: number,
  ) {
    for (let i = 0; i < count; i++) {
      // Even slots are always orbiters so every port has shuttles on approach.
      const livery = i % 2 === 0 ? LIVERIES[i % 4 === 0 ? 0 : 1]! : LIVERIES[2 + ((i >> 1) % 4)]!;
      const craft = new Craft(assets, livery);
      scene.add(craft.model.group);
      this.craft.push(craft);
    }
  }

  /** Picks a lane leading roughly toward another port without crossing a planet. */
  private pickLane(craft: Craft, station: Station): void {
    const rng = this.rng;
    // Shuttles keep to their own system: a lane to the far side of the gate leads nowhere a shuttle can go.
    const here = stationStar(station.def);
    const others = this.stations.list.filter((other) => other !== station && other.lively && stationStar(other.def) === here);
    for (let attempt = 0; attempt < 8 && others.length > 0; attempt++) {
      const other = rng.pick(others);
      craft.lane.subVectors(other.position, station.position).normalize();
      craft.lane.x += rng.gauss() * 0.35;
      craft.lane.y += rng.gauss() * 0.2;
      craft.lane.z += rng.gauss() * 0.35;
      craft.lane.normalize();
      this.laneGate(craft, station, tmp);
      const far = craft.offset.copy(tmp).addScaledVector(craft.lane, LANE_LENGTH);
      if (!segmentBlocked(tmp, far)) break;
    }
    // Sideways spread so ships on the same lane don't fly nose to tail.
    craft.offset.set(rng.gauss(), rng.gauss(), rng.gauss()).multiplyScalar(90);
  }

  private laneGate(craft: Craft, station: Station, out: Vector3): Vector3 {
    return out.copy(station.position).addScaledVector(craft.lane, station.radius + 120);
  }

  private beginArrival(craft: Craft, station: Station, progress: number): void {
    this.pickLane(craft, station);
    craft.mode = Mode.Arrive;
    this.laneGate(craft, station, craft.position).addScaledVector(craft.lane, LANE_LENGTH * (1 - progress)).add(craft.offset);
    craft.visible = true;
    if (progress === 0) this.fx.puff(craft.position, 60, 0.5, 0x9ad0ff);
  }

  private beginDeparture(craft: Craft, station: Station, progress: number): void {
    this.pickLane(craft, station);
    craft.mode = Mode.Depart;
    craft.speed = 80 + progress * (TOP_SPEED - 80);
    this.laneGate(craft, station, craft.position).addScaledVector(craft.lane, LANE_LENGTH * progress * progress).add(craft.offset);
    craft.visible = true;
  }

  private park(craft: Craft, min: number, max: number): void {
    craft.mode = Mode.Idle;
    craft.visible = false;
    craft.timer = this.rng.range(min, max);
    craft.velocity.set(0, 0, 0);
  }

  update(dt: number, time: number, viewer: Vector3): void {
    const nearest = this.stations.nearest(viewer);
    const station = nearest.distance < ACTIVE_RANGE && nearest.station.lively ? nearest.station : null;
    if (station !== this.station) {
      this.station = station;
      // Populate the new port at once: some ships mid-approach, some leaving.
      this.craft.forEach((craft, i) => {
        if (!station) return this.park(craft, 0, 0);
        const phase = this.rng.next();
        if (i % 3 === 0) this.park(craft, 1, 9);
        else if (i % 3 === 1) this.beginArrival(craft, station, phase);
        else this.beginDeparture(craft, station, phase);
      });
    }

    for (const craft of this.craft) {
      const group = craft.model.group;
      if (!station) {
        group.visible = false;
        continue;
      }
      if (craft.mode === Mode.Idle) {
        craft.timer -= dt;
        if (craft.timer <= 0) {
          if (this.rng.chance(0.5)) this.beginArrival(craft, station, 0);
          else this.beginDeparture(craft, station, 0);
        }
      } else if (craft.mode === Mode.Arrive) {
        const gate = this.laneGate(craft, station, this.gate);
        const distance = craft.position.distanceTo(gate);
        craft.speed = Math.min(TOP_SPEED, Math.max(70, distance * 0.45));
        craft.velocity.subVectors(gate, craft.position).multiplyScalar(craft.speed / Math.max(distance, 1));
        craft.position.addScaledVector(craft.velocity, dt);
        if (distance < 80) this.park(craft, 3, 12);
      } else {
        craft.speed = Math.min(TOP_SPEED, craft.speed + 150 * dt);
        craft.velocity.copy(craft.lane).multiplyScalar(craft.speed);
        craft.position.addScaledVector(craft.velocity, dt);
        if (craft.position.distanceTo(station.position) > LANE_LENGTH) {
          // Jump to cruise: a flash, and the ship is gone.
          this.fx.puff(craft.position, 70, 0.45, 0x9ad0ff, craft.velocity);
          this.park(craft, 2, 10);
        }
      }

      group.visible = craft.visible;
      if (!craft.visible) continue;
      group.position.copy(craft.position);
      if (craft.speed > 1) {
        tmp.copy(craft.velocity).normalize();
        group.quaternion.slerp(tmpQ.setFromUnitVectors(FORWARD, tmp), Math.min(1, dt * 3));
      }
      craft.model.setThrust(craft.mode === Mode.Depart ? 1.3 : 0.35, time);
    }
  }

  dispose(): void {
    for (const craft of this.craft) craft.model.dispose();
  }
}
