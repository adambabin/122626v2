import { AdditiveBlending, BoxGeometry, Group, Mesh, MeshStandardMaterial, Sprite, SpriteMaterial, Vector3, type Scene, type Texture } from 'three';
import type { Rng } from '../engine/rng';
import type { ShipConfig } from '../ship/parts';
import { ShipModel, type ShipAssets } from '../ship/shipmesh';
import { PODS } from '../systems/events';

/**
 * What a random event looks like: a stricken freighter adrift, or a handful
 * of cargo pods with beacons. Built once and hidden until wanted, so an
 * event starting costs nothing.
 */

const FREIGHTER: ShipConfig = { nose: 'shuttle', body: 'hauler', wings: 'stub', engines: 'quad', tail: 'clean', primary: 0x8a8f98, secondary: 0xe09a2c, glow: 0xffd28a };
const FREIGHTER_SCALE = 3.2;
const POD_SPREAD = 130;

const tmp = new Vector3();

export class EventProps {
  /** Where the event is. Only meaningful while something is shown. */
  readonly position = new Vector3();
  readonly freighter: ShipModel;
  private readonly pods: Group[] = [];
  private readonly beacons: Sprite[] = [];
  private readonly podSpin: Vector3[] = [];
  private readonly podMaterial: MeshStandardMaterial;
  private readonly podGeometry: BoxGeometry;
  private readonly beaconMaterial: SpriteMaterial;
  /** Seconds since the rescued freighter got under way; 0 while it is adrift. */
  private leaving = 0;
  /** Radius of the freighter, for the venting effect. */
  readonly freighterRadius = 8.5 * FREIGHTER_SCALE;

  constructor(scene: Scene, assets: ShipAssets, glow: Texture) {
    this.freighter = new ShipModel(assets, FREIGHTER, { singleGlow: true });
    this.freighter.group.scale.setScalar(FREIGHTER_SCALE);
    this.freighter.group.visible = false;
    scene.add(this.freighter.group);

    this.podGeometry = new BoxGeometry(5, 5, 8);
    this.podMaterial = new MeshStandardMaterial({ color: 0xc9a227, roughness: 0.6, metalness: 0.5, emissive: 0x3a2c05 });
    this.beaconMaterial = new SpriteMaterial({ map: glow, color: 0xffc85a, blending: AdditiveBlending, depthWrite: false, transparent: true });
    for (let i = 0; i < PODS; i++) {
      const pod = new Group();
      pod.add(new Mesh(this.podGeometry, this.podMaterial));
      const beacon = new Sprite(this.beaconMaterial);
      beacon.scale.setScalar(22);
      pod.add(beacon);
      pod.visible = false;
      scene.add(pod);
      this.pods.push(pod);
      this.beacons.push(beacon);
      this.podSpin.push(new Vector3());
    }
  }

  /** A freighter dead in space at `at`, tumbling slowly. */
  showDistress(at: Vector3, rng: Rng): void {
    this.hide();
    this.position.copy(at);
    const group = this.freighter.group;
    group.position.copy(at);
    group.rotation.set(rng.range(-0.5, 0.5), rng.range(0, Math.PI * 2), rng.range(-0.6, 0.6));
    group.visible = true;
  }

  /** Cargo pods scattered round `at`. */
  showSalvage(at: Vector3, rng: Rng): void {
    this.hide();
    this.position.copy(at);
    for (let i = 0; i < this.pods.length; i++) {
      const pod = this.pods[i]!;
      pod.position.set(rng.range(-1, 1), rng.range(-0.5, 0.5), rng.range(-1, 1)).multiplyScalar(POD_SPREAD).add(at);
      pod.rotation.set(rng.range(0, 6), rng.range(0, 6), rng.range(0, 6));
      this.podSpin[i]!.set(rng.range(-0.5, 0.5), rng.range(-0.5, 0.5), rng.range(-0.5, 0.5));
      pod.visible = true;
    }
  }

  /** The freighter lights its drive and leaves. */
  depart(): void {
    if (this.freighter.group.visible) this.leaving = 0.001;
  }

  /** Adrift and in need of help (not yet under way). */
  get stricken(): boolean {
    return this.freighter.group.visible && this.leaving === 0;
  }

  hide(): void {
    this.leaving = 0;
    this.freighter.group.visible = false;
    for (const pod of this.pods) pod.visible = false;
  }

  get freighterShown(): boolean {
    return this.freighter.group.visible;
  }

  /** Index of a pod within `range` of `point`, or −1. */
  podNear(point: Vector3, range: number): number {
    for (let i = 0; i < this.pods.length; i++) {
      const pod = this.pods[i]!;
      if (pod.visible && pod.position.distanceToSquared(point) < range * range) return i;
    }
    return -1;
  }

  /** Where the nearest pod still adrift is, or null when none are left. */
  nearestPod(point: Vector3, out: Vector3): Vector3 | null {
    let best = Infinity;
    for (const pod of this.pods) {
      if (!pod.visible) continue;
      const d = pod.position.distanceToSquared(point);
      if (d < best) {
        best = d;
        out.copy(pod.position);
      }
    }
    return best < Infinity ? out : null;
  }

  takePod(index: number): Vector3 {
    const pod = this.pods[index]!;
    pod.visible = false;
    return tmp.copy(pod.position);
  }

  update(dt: number, time: number): void {
    const freighter = this.freighter.group;
    if (freighter.visible && this.leaving > 0) {
      // Saved: the drive lights and it pulls away, slowly at first.
      this.leaving += dt;
      this.freighter.setThrust(Math.min(1.4, this.leaving * 0.5), time);
      const speed = Math.min(700, this.leaving * this.leaving * 14);
      freighter.position.addScaledVector(tmp.set(0, 0, -1).applyQuaternion(freighter.quaternion), speed * dt);
      this.position.copy(freighter.position);
      if (this.leaving > 16) this.hide();
    } else if (freighter.visible) {
      // Dead in space: a slow tumble and a drive that will not light.
      freighter.rotation.y += dt * 0.05;
      freighter.rotation.x += dt * 0.02;
      this.freighter.setThrust(0, time);
    }
    for (let i = 0; i < this.pods.length; i++) {
      const pod = this.pods[i]!;
      if (!pod.visible) continue;
      const spin = this.podSpin[i]!;
      pod.rotation.x += spin.x * dt;
      pod.rotation.y += spin.y * dt;
      pod.rotation.z += spin.z * dt;
      // Each beacon blinks on its own beat so the group reads as several things.
      const blink = Math.sin(time * 4 + i * 2.1);
      this.beacons[i]!.scale.setScalar(blink > 0.3 ? 26 : 9);
    }
  }

  dispose(): void {
    this.podGeometry.dispose();
    this.podMaterial.dispose();
    this.beaconMaterial.dispose();
    this.freighter.dispose();
  }
}
