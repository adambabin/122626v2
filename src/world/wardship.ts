import { Vector3, type Scene } from 'three';
import { ShipState } from '../ship/flight';
import { computeStats, DEFAULT_SHIP, noUpgrades, type ShipConfig, type ShipStats } from '../ship/parts';
import { ShipModel, type ShipAssets } from '../ship/shipmesh';
import type { PlayerCombatant } from '../systems/combat';

/**
 * The shuttle of an escort contract: the same white orbiter that works the
 * station lanes, flown down one straight lane. It stands in the pilot's
 * place for the raiders sent after it, so it carries the same few fields
 * the fighting code reads from the pilot's ship.
 */

const LIVERY: ShipConfig = { nose: 'shuttle', body: 'lance', wings: 'delta', engines: 'twinjet', tail: 'fin', primary: 0xe6e8ea, secondary: 0x1c1e22, glow: 0xffb070 };
const SCALE = 1.5;
const FORWARD = new Vector3(0, 0, -1);

export class WardShip implements PlayerCombatant {
  readonly state = new ShipState();
  readonly stats: ShipStats = computeStats(DEFAULT_SHIP, noUpgrades());
  readonly model: ShipModel;
  readonly radius = 8.5 * SCALE;
  energy = 0;
  /** Out in space and able to be shot at. */
  alive = false;
  /** Unit vector of the lane it flies. */
  readonly lane = new Vector3(1, 0, 0);

  constructor(scene: Scene, assets: ShipAssets, livery: ShipConfig = LIVERY) {
    this.model = new ShipModel(assets, livery, { singleGlow: true });
    this.model.group.scale.setScalar(SCALE);
    this.model.group.visible = false;
    scene.add(this.model.group);
  }

  get showing(): boolean {
    return this.model.group.visible;
  }

  /** Holding at `at`, nose down the lane. */
  place(at: Vector3, lane: Vector3): void {
    const state = this.state;
    this.lane.copy(lane).normalize();
    state.position.copy(at);
    state.velocity.set(0, 0, 0);
    state.forward.copy(this.lane);
    state.quaternion.setFromUnitVectors(FORWARD, this.lane);
    this.alive = true;
    const group = this.model.group;
    group.visible = true;
    group.position.copy(at);
    group.quaternion.copy(state.quaternion);
  }

  /** Flies down the lane at `speed`; 0 holds station. */
  update(dt: number, time: number, speed: number): void {
    if (!this.showing) return;
    const state = this.state;
    state.velocity.copy(this.lane).multiplyScalar(speed);
    state.position.addScaledVector(state.velocity, dt);
    this.model.group.position.copy(state.position);
    this.model.setThrust(speed > 0 ? 1.1 : 0.2, time);
  }

  hide(): void {
    this.alive = false;
    this.model.group.visible = false;
  }

  dispose(): void {
    this.model.dispose();
  }
}
