import { AdditiveBlending, Mesh, MeshBasicMaterial, Quaternion, Vector3, type BufferGeometry, type Scene } from 'three';
import { ghostAt, type GhostRun } from '../systems/ghost';

const NOSE = new Vector3(0, 0, -1);
const SOLID = 0.3;
const LINES = 0.35;
const tmpAhead = new Vector3();
const tmpDir = new Vector3();
const tmpTurn = new Quaternion();

/**
 * The pilot's best run on a course, flown again as a pale outline of their
 * own ship. It has no substance: it cannot be hit and blocks nothing.
 */
export class GhostShip {
  private readonly mesh: Mesh<BufferGeometry, MeshBasicMaterial>;
  private readonly material = new MeshBasicMaterial({ color: 0x7fe0ff, transparent: true, opacity: SOLID, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
  /** The same hull drawn again as lines, so the outline reads against a bright planet as well as dark space. */
  private readonly lines: Mesh<BufferGeometry, MeshBasicMaterial>;
  private readonly lineMaterial = new MeshBasicMaterial({ color: 0xbff2ff, wireframe: true, transparent: true, opacity: LINES, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
  private run: GhostRun | null = null;
  private readonly origin = new Vector3();

  constructor(scene: Scene, hull: BufferGeometry) {
    this.mesh = new Mesh(hull, this.material);
    this.mesh.visible = false;
    this.mesh.frustumCulled = false;
    this.lines = new Mesh(hull, this.lineMaterial);
    this.lines.frustumCulled = false;
    this.mesh.add(this.lines);
    scene.add(this.mesh);
  }

  /** The ghost takes the shape of the ship being flown now. The geometry stays the ship's own. */
  setHull(hull: BufferGeometry): void {
    this.mesh.geometry = hull;
    this.lines.geometry = hull;
  }

  /** Sets the run to fly against, from the course's start gate. */
  start(run: GhostRun | undefined, origin: Vector3): void {
    this.run = run ?? null;
    this.origin.copy(origin);
    this.mesh.visible = false;
  }

  stop(): void {
    this.run = null;
    this.mesh.visible = false;
  }

  get showing(): boolean {
    return this.mesh.visible;
  }

  get position(): Vector3 {
    return this.mesh.position;
  }

  /**
   * @param elapsed the race clock
   * @param viewer the camera, so the ghost thins out rather than filling the screen when close
   */
  update(elapsed: number, viewer: Vector3, dt: number): void {
    const run = this.run;
    if (!run || !ghostAt(run, elapsed, this.origin, this.mesh.position)) {
      this.mesh.visible = false;
      return;
    }
    // It points where it is going: there is no record of how it was rolled.
    if (ghostAt(run, Math.min(run.time, elapsed + 0.3), this.origin, tmpAhead) && tmpDir.subVectors(tmpAhead, this.mesh.position).lengthSq() > 1) {
      tmpTurn.setFromUnitVectors(NOSE, tmpDir.normalize());
      if (this.mesh.visible) this.mesh.quaternion.slerp(tmpTurn, Math.min(1, dt * 8));
      else this.mesh.quaternion.copy(tmpTurn);
    }
    const distance = this.mesh.position.distanceTo(viewer);
    const fade = Math.max(0, Math.min(1, (distance - 12) / 50));
    this.material.opacity = SOLID * fade;
    this.lineMaterial.opacity = LINES * fade;
    this.mesh.visible = true;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.material.dispose();
    this.lineMaterial.dispose();
  }
}
