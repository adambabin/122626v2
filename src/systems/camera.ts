import { Quaternion, Vector3, type Texture } from 'three';
import type { Renderer } from '../engine/renderer';
import { damp } from '../engine/rng';
import type { FlightInput, ShipState } from '../ship/flight';
import type { ShipModel } from '../ship/shipmesh';
import { Cockpit, type DashData } from './cockpit';

/**
 * Camera rig with three views the player can cycle through:
 *   0 – chase:   close behind the ship, the default
 *   1 – wide:    pulled back and up, good for dogfights and racing
 *   2 – cockpit: first-person, from the pilot's seat (see Cockpit)
 *
 * The chase views trail the ship's orientation slightly, so the ship visibly
 * leads into a turn — that lag is most of what makes third-person flight feel
 * responsive rather than glued-on.
 */

export const CAMERA_MODES = ['Chase', 'Wide', 'Cockpit'] as const;
const BASE_FOV = 62;
const UP = new Vector3(0, 1, 0);

const tmp = new Vector3();
const tmpQ = new Quaternion();
const shakeVec = new Vector3();

export class CameraRig {
  mode = 0;
  /** Extra shake requested by hits and collisions; decays on its own. */
  private trauma = 0;
  private readonly lagged = new Quaternion();
  private readonly cockpit: Cockpit;
  private fov = BASE_FOV;
  private initialised = false;
  private time = 0;
  /** Free-look offset for the docked/title orbit camera. */
  orbitYaw = 0.6;
  orbitPitch = 0.22;

  constructor(
    private readonly renderer: Renderer,
    glow: Texture,
  ) {
    this.cockpit = new Cockpit(glow);
    this.cockpit.addTo(renderer.cockpitScene);
  }

  setGlow(color: number): void {
    this.cockpit.setGlow(color);
  }

  /** Repaints the dashboard displays (call a few times a second while in the cockpit). */
  drawDash(data: DashData): void {
    this.cockpit.draw(data);
  }

  cycle(): number {
    this.mode = (this.mode + 1) % CAMERA_MODES.length;
    return this.mode;
  }

  shake(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  /** Snap the lag so a teleport (undock, respawn) doesn't swing the view. */
  reset(state: ShipState): void {
    this.lagged.copy(state.quaternion);
    this.initialised = true;
  }

  /** In-flight camera. */
  update(dt: number, state: ShipState, model: ShipModel, cruise: number, sunlight: number, input: FlightInput): void {
    const { camera } = this.renderer;
    this.time += dt;
    if (!this.initialised) this.reset(state);
    const cockpit = this.mode === 2;
    this.renderer.cockpitVisible = cockpit;
    model.setExteriorVisible(!cockpit);

    // Speed opens the field of view: the cheapest and strongest speed cue there is.
    const speedFactor = Math.min(1, state.speed / 700);
    const targetFov = BASE_FOV + speedFactor * 10 + (state.boosting ? 5 : 0) + cruise * 16;
    this.fov += (targetFov - this.fov) * damp(3, dt);
    this.renderer.setFov(this.fov);

    this.trauma = Math.max(0, this.trauma - dt * 1.6);
    const rumble = (state.boosting ? 0.05 : 0) + cruise * 0.07;
    const shake = this.trauma * this.trauma + rumble;
    const t = this.time * 38;
    shakeVec.set(Math.sin(t * 1.3) + Math.sin(t * 2.7), Math.sin(t * 1.7 + 1) + Math.sin(t * 3.1), 0).multiplyScalar(0.5 * shake);

    if (cockpit) {
      camera.position.copy(model.geo.eye).applyQuaternion(state.quaternion).add(state.position);
      camera.quaternion.copy(state.quaternion);
      camera.rotateX(shakeVec.y * 0.012);
      camera.rotateY(shakeVec.x * 0.012);
      // The frame sways against the turn, selling the mass of the ship.
      const group = this.cockpit.group;
      group.rotation.set(state.angular.x * 0.018, state.angular.y * 0.018, state.angular.z * 0.012);
      group.position.set(shakeVec.x * 0.01, shakeVec.y * 0.01, 0);
      // Sun direction in cockpit space.
      tmp.copy(state.position).multiplyScalar(-1).normalize().applyQuaternion(tmpQ.copy(state.quaternion).invert());
      this.cockpit.update(tmp, sunlight, input.pitch, input.yaw, input.brake ? 0 : input.throttle);
    } else {
      const wide = this.mode === 1;
      // Orientation lag: tighter in cruise so the horizon doesn't swim.
      this.lagged.slerp(state.quaternion, damp(wide ? 4.5 : 6.5, dt));
      const radius = model.geo.radius;
      const back = (wide ? 3.6 : 1.75) * radius + (wide ? 14 : 5) + speedFactor * 2.5 + cruise * 6;
      const up = (wide ? 0.85 : 0.34) * radius + (wide ? 4 : 1.2);
      camera.position.set(0, up, back).applyQuaternion(this.lagged).add(state.position);
      camera.quaternion.copy(this.lagged);
      camera.rotateX(-(wide ? 0.13 : 0.06));
      camera.position.addScaledVector(tmp.set(1, 0, 0).applyQuaternion(camera.quaternion), shakeVec.x * 0.6);
      camera.position.addScaledVector(tmp.set(0, 1, 0).applyQuaternion(camera.quaternion), shakeVec.y * 0.6);
    }
  }

  /** Slow orbit around a parked ship (title screen, hangar, shipyard). */
  orbit(dt: number, center: Vector3, radius: number, auto: boolean): void {
    const { camera } = this.renderer;
    this.renderer.cockpitVisible = false;
    this.fov += (50 - this.fov) * damp(4, dt);
    this.renderer.setFov(this.fov);
    if (auto) this.orbitYaw += dt * 0.12;
    const distance = radius * 3.1 + 8;
    const cp = Math.cos(this.orbitPitch);
    camera.position.set(Math.sin(this.orbitYaw) * cp, Math.sin(this.orbitPitch), Math.cos(this.orbitYaw) * cp).multiplyScalar(distance).add(center);
    camera.up.copy(UP);
    camera.lookAt(center);
    this.initialised = false;
  }
}
