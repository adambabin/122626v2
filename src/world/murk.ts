import { AdditiveBlending, BackSide, Color, FogExp2, Mesh, MeshBasicMaterial, SphereGeometry, Sprite, SpriteMaterial, type Scene, type Texture, type Vector3 } from 'three';
import { cloudTexture } from '../engine/textures';
import { fogAt, hazeAt } from '../systems/nebula';
import type { CloudDef } from './data';

/**
 * What the inside of a nebula looks like.
 *
 * Two cheap layers do all of it. Distant things (the sun, planets, stars, the
 * cloud's own glow) are covered by one cloudy shell drawn round the camera at
 * the end of the far pass: a single full-screen layer, however thick the gas.
 * Nearby things fade into the same colour through ordinary distance fog. The
 * fog is attached all the time, at zero density outside a cloud, so entering
 * one never makes the renderer rebuild its shaders mid-flight.
 *
 * Lightning is a brightening of both, and a soft glow off in one direction.
 */
export class MurkView {
  private readonly fog = new FogExp2(0x000000, 0);
  private readonly shell: Mesh<SphereGeometry, MeshBasicMaterial>;
  private readonly bolt: Sprite;
  private readonly texture: Texture;
  private readonly haze = new Color();
  private readonly lit = new Color();
  private readonly flashColor = new Color();
  /** The cloud texture's average brightness, so the fog matches the shell it fades into. */
  private readonly mean: number;

  constructor(farScene: Scene, nearScene: Scene, glow: Texture) {
    const made = cloudTexture();
    this.texture = made.texture;
    this.mean = made.mean;
    this.texture.repeat.set(3, 2);
    this.shell = new Mesh(
      new SphereGeometry(3000, 24, 14),
      new MeshBasicMaterial({ map: this.texture, transparent: true, opacity: 0, side: BackSide, depthTest: false, depthWrite: false, fog: false }),
    );
    // After everything else in the far pass, so it lies over all of it.
    this.shell.renderOrder = 1000;
    this.shell.frustumCulled = false;
    this.shell.visible = false;
    farScene.add(this.shell);

    this.bolt = new Sprite(new SpriteMaterial({ map: glow, blending: AdditiveBlending, transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false }));
    this.bolt.renderOrder = 1001;
    this.bolt.scale.setScalar(5200);
    this.bolt.visible = false;
    farScene.add(this.bolt);

    nearScene.fog = this.fog;
  }

  /**
   * @param cloud the cloud the camera is in, or null
   * @param depth how deep, 0 to 1
   * @param flash how brightly lightning lights it right now, 0 to 1
   * @param bearing which way the strike was
   */
  update(dt: number, camera: Vector3, cloud: CloudDef | null, depth: number, flash: number, bearing: Vector3): void {
    if (!cloud || depth <= 0) {
      this.fog.density = 0;
      this.shell.visible = false;
      this.bolt.visible = false;
      return;
    }
    this.haze.setHex(cloud.haze);
    this.flashColor.setHex(cloud.flash);
    // Lightning lifts the whole cloud toward its flash colour for a moment.
    this.lit.copy(this.haze).lerp(this.flashColor, flash * 0.5);

    this.shell.visible = true;
    this.shell.position.copy(camera);
    this.shell.material.color.copy(this.lit);
    this.shell.material.opacity = hazeAt(depth);
    // The gas drifts, slowly.
    this.texture.offset.x = (this.texture.offset.x + dt * 0.0035) % 1;
    this.texture.offset.y = (this.texture.offset.y + dt * 0.0012) % 1;

    this.fog.color.copy(this.lit).multiplyScalar(this.mean);
    this.fog.density = fogAt(depth);

    this.bolt.visible = flash > 0.01;
    if (this.bolt.visible) {
      this.bolt.position.copy(camera).addScaledVector(bearing, 2600);
      this.bolt.material.color.copy(this.flashColor);
      this.bolt.material.opacity = Math.min(1, flash * depth);
    }
  }

  dispose(nearScene: Scene): void {
    if (nearScene.fog === this.fog) nearScene.fog = null;
    this.shell.geometry.dispose();
    this.shell.material.dispose();
    this.bolt.material.dispose();
    this.texture.dispose();
  }
}
