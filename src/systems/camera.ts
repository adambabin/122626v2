import { Color, DirectionalLight, Group, HemisphereLight, Mesh, MeshBasicMaterial, MeshStandardMaterial, Quaternion, Vector3 } from 'three';
import type { Renderer } from '../engine/renderer';
import { damp } from '../engine/rng';
import type { ShipState } from '../ship/flight';
import { box, loft, plain, ring } from '../ship/shipgeo';
import type { ShipModel } from '../ship/shipmesh';
import { mergeGeometries, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * Camera rig with three views the player can cycle through:
 *   0 – chase:   close behind the ship, the default
 *   1 – wide:    pulled back and up, good for dogfights and racing
 *   2 – cockpit: first-person, with the canopy frame and dashboard around you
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

/** Canopy frame + dashboard, modelled around a camera sitting at the origin. */
function buildCockpit(): { frame: Mesh; glow: Mesh; group: Group } {
  const parts = [
    // Dashboard cowl: a wide wedge filling the bottom of the view.
    loft([ring(-1.9, 1.5, 0.16, 12, 3, -0.62), ring(-1.2, 1.35, 0.3, 12, 3, -0.74), ring(-0.4, 1.1, 0.36, 12, 3, -0.95)]),
    // Canopy bows.
    box(0.05, 1.5, 0.05, 0, 0.12, -1.75).rotateX(0.5),
    box(0.045, 1.3, 0.045, -0.98, 0.0, -1.35).rotateZ(-0.5),
    box(0.045, 1.3, 0.045, 0.98, 0.0, -1.35).rotateZ(0.5),
    box(2.3, 0.04, 0.05, 0, 0.74, -1.1),
    // Side consoles.
    box(0.3, 0.2, 1.2, -1.0, -0.72, -0.7),
    box(0.3, 0.2, 1.2, 1.0, -0.72, -0.7),
  ].map((g) => toCreasedNormals(g.index ? g.toNonIndexed() : g, 0.6));
  const frameGeometry = mergeGeometries(parts)!;
  const frame = new Mesh(frameGeometry, new MeshStandardMaterial({ color: 0x2b3038, roughness: 0.7, metalness: 0.3 }));

  // Instrument glow strips on the dash.
  const lights = mergeGeometries([
    plain(box(0.5, 0.012, 0.045, -0.55, -0.436, -1.25)),
    plain(box(0.5, 0.012, 0.045, 0.55, -0.436, -1.25)),
    plain(box(0.34, 0.012, 0.05, 0, -0.43, -1.45)),
  ])!;
  const glow = new Mesh(lights, new MeshBasicMaterial({ color: 0x58c8ff, toneMapped: false }));
  const group = new Group();
  group.add(frame, glow);
  return { frame, glow, group };
}

export class CameraRig {
  mode = 0;
  /** Extra shake requested by hits and collisions; decays on its own. */
  private trauma = 0;
  private readonly lagged = new Quaternion();
  private readonly cockpit = buildCockpit();
  private readonly cockpitSun = new DirectionalLight(0xfff4e0, 2.2);
  private fov = BASE_FOV;
  private initialised = false;
  private time = 0;
  /** Free-look offset for the docked/title orbit camera. */
  orbitYaw = 0.6;
  orbitPitch = 0.22;

  constructor(private readonly renderer: Renderer) {
    renderer.cockpitScene.add(this.cockpit.group, this.cockpitSun, new HemisphereLight(0x8fa6c8, 0x14161a, 0.9));
  }

  setGlow(color: number): void {
    (this.cockpit.glow.material as MeshBasicMaterial).color.setHex(color).multiplyScalar(0.55);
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
  update(dt: number, state: ShipState, model: ShipModel, cruise: number, sunlight: number): void {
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
      this.cockpitSun.position.copy(tmp.copy(state.position).multiplyScalar(-1).normalize().applyQuaternion(tmpQ.copy(state.quaternion).invert()));
      this.cockpitSun.intensity = 2.2 * sunlight;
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

  /** Tints the cockpit instrument light when planetshine changes (cheap nicety). */
  setAmbient(color: Color): void {
    ((this.cockpit.frame.material as MeshStandardMaterial).emissive as Color).copy(color).multiplyScalar(0.04);
  }
}
