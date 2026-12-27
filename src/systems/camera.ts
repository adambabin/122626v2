import { Quaternion, Vector3, type Texture } from 'three';
import type { Renderer } from '../engine/renderer';
import { damp } from '../engine/rng';
import type { FlightInput, ShipState } from '../ship/flight';
import type { ShipModel } from '../ship/shipmesh';
import { toStar } from '../world/data';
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
  /** Where the camera sits relative to a wreck it is watching. */
  private readonly wreckOffset = new Vector3();
  private readonly wreckUp = new Vector3();
  private wrecking = false;

  constructor(
    private readonly renderer: Renderer,
    glow: Texture,
  ) {
    this.cockpit = new Cockpit(glow);
    this.cockpit.addTo(renderer.cockpitScene);
  }

  /** The colour of the light through the canopy: the star outside, against Helion's. */
  setSunTint(r: number, g: number, b: number): void {
    this.cockpit.setSunTint(r, g, b);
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
  /** @param cut also snap the lens to the flight view's, for a hard cut from another shot */
  reset(state: ShipState, cut = false): void {
    this.lagged.copy(state.quaternion);
    this.initialised = true;
    this.wrecking = false;
    if (cut) {
      this.fov = BASE_FOV;
      this.renderer.setFov(this.fov);
    }
  }

  /**
   * After the ship is lost: an outside view that backs away from where it
   * happened and drifts slowly round it, whichever view the pilot was in.
   * @param floor a planet or moon the camera must stay above, if the ship went down on one
   */
  wreck(dt: number, state: ShipState, radius: number, floor: { center: Vector3; radius: number } | null): void {
    const { camera } = this.renderer;
    this.time += dt;
    this.renderer.cockpitVisible = false;
    const center = state.position;
    if (!this.wrecking) {
      this.wrecking = true;
      this.wreckUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
      this.wreckOffset.copy(camera.position).sub(center);
      // From the cockpit there is no outside position to start from: take the chase one.
      if (this.mode === 2 || this.wreckOffset.length() < radius * 1.5) {
        this.wreckOffset.set(0, 0.34 * radius + 1.2, 1.75 * radius + 5).applyQuaternion(state.quaternion);
      }
    }
    this.fov += (60 - this.fov) * damp(2, dt);
    this.renderer.setFov(this.fov);
    const length = this.wreckOffset.length();
    const target = radius * 5 + 20;
    this.wreckOffset.applyAxisAngle(this.wreckUp, dt * 0.16).setLength(length + (target - length) * damp(0.75, dt));
    camera.position.copy(center).add(this.wreckOffset);
    if (floor) {
      const clearance = floor.radius + radius * 1.5 + 4;
      const fromCore = tmp.subVectors(camera.position, floor.center);
      if (fromCore.length() < clearance) camera.position.copy(floor.center).addScaledVector(fromCore.normalize(), clearance);
    }
    camera.up.copy(this.wreckUp);
    camera.lookAt(center);
    camera.up.copy(UP);
    this.trauma = Math.max(0, this.trauma - dt * 1.1);
    const shake = this.trauma * this.trauma;
    const t = this.time * 38;
    camera.rotateX((Math.sin(t * 1.7 + 1) + Math.sin(t * 3.1)) * 0.012 * shake);
    camera.rotateY((Math.sin(t * 1.3) + Math.sin(t * 2.7)) * 0.012 * shake);
  }

  /** In-flight camera. */
  update(dt: number, state: ShipState, model: ShipModel, cruise: number, sunlight: number, input: FlightInput): void {
    const { camera } = this.renderer;
    this.time += dt;
    this.wrecking = false;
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
      toStar(state.position, tmp).normalize().applyQuaternion(tmpQ.copy(state.quaternion).invert());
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

  /** A fixed outside view that follows the ship with its eye: the shot of it leaving a station. */
  watch(dt: number, eye: Vector3, target: Vector3): void {
    const { camera } = this.renderer;
    this.renderer.cockpitVisible = false;
    this.wrecking = false;
    // A slightly long lens: the ship is the subject, with the station behind it.
    this.fov += (30 - this.fov) * damp(9, dt);
    this.renderer.setFov(this.fov);
    camera.position.copy(eye);
    camera.up.copy(UP);
    camera.lookAt(target);
    this.initialised = false;
  }

  /** Slow orbit around a parked ship (title screen, hangar, shipyard). */
  /** @param scale distance as a multiple of the usual one (photo mode moves in and out) */
  orbit(dt: number, center: Vector3, radius: number, auto: boolean, scale = 1): void {
    const { camera } = this.renderer;
    this.renderer.cockpitVisible = false;
    this.wrecking = false;
    this.fov += (50 - this.fov) * damp(4, dt);
    this.renderer.setFov(this.fov);
    if (auto) this.orbitYaw += dt * 0.12;
    const distance = (radius * 3.1 + 8) * scale;
    const cp = Math.cos(this.orbitPitch);
    camera.position.set(Math.sin(this.orbitYaw) * cp, Math.sin(this.orbitPitch), Math.cos(this.orbitYaw) * cp).multiplyScalar(distance).add(center);
    camera.up.copy(UP);
    camera.lookAt(center);
    this.initialised = false;
  }
}
