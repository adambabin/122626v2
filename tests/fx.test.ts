import { DataTexture, PerspectiveCamera, Scene, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { Effects } from '../src/systems/fx';

/** Effects with a stand-in glow texture; nothing here needs a GPU. */
function make(): { fx: Effects; scene: Scene; camera: PerspectiveCamera } {
  const scene = new Scene();
  const fx = new Effects(scene, new DataTexture(new Uint8Array(4), 1, 1), 16, 1);
  return { fx, scene, camera: new PerspectiveCamera() };
}

function run(fx: Effects, camera: PerspectiveCamera, seconds: number, dt = 1 / 60): void {
  const still = new Vector3();
  for (let t = 0; t < seconds; t += dt) fx.update(dt, camera, still, 0);
}

/** Reaches into the wreckage pool, which the game itself never needs to. */
function shardVelocities(fx: Effects): Vector3[] {
  const inner = fx as unknown as { shardVel: Float32Array; shardCount: number };
  return Array.from({ length: inner.shardCount }, (_, i) => new Vector3().fromArray(inner.shardVel, i * 3));
}

describe('ship destruction effects', () => {
  it('throws wreckage, fire and a flash when a ship goes up', () => {
    const { fx } = make();
    expect(fx.counts).toEqual({ particles: 0, shards: 0, flares: 0 });
    fx.detonate(new Vector3(1000, 0, 0), 6, new Vector3(50, 0, 0), 30, 0xc8452c);
    const c = fx.counts;
    expect(c.shards).toBe(30);
    expect(c.particles).toBeGreaterThanOrEqual(100);
    expect(c.flares).toBe(4);
  });

  it('carries the wreck onward at the speed the ship was doing', () => {
    const { fx } = make();
    const inherit = new Vector3(400, 0, 0);
    fx.detonate(new Vector3(), 6, inherit, 40);
    const mean = shardVelocities(fx).reduce((sum, v) => sum.add(v), new Vector3()).multiplyScalar(1 / 40);
    // Thrown in all directions, so the average is close to the ship's own velocity.
    expect(mean.distanceTo(inherit)).toBeLessThan(12);
  });

  it('throws nothing into the ground when the ship went down on a surface', () => {
    const { fx } = make();
    const normal = new Vector3(0.3, 0.9, -0.2).normalize();
    fx.detonate(new Vector3(), 6, undefined, 60, 0x808080, normal);
    for (const v of shardVelocities(fx)) expect(v.dot(normal)).toBeGreaterThan(0);
    expect(fx.counts.flares).toBe(4);
  });

  it('burns out completely and leaves nothing behind', () => {
    const { fx, scene, camera } = make();
    fx.detonate(new Vector3(), 6, undefined, 30, 0x808080, new Vector3(0, 1, 0));
    fx.pop(new Vector3(5, 0, 0), 4);
    fx.impact(new Vector3(), new Vector3(0, 1, 0), 5);
    run(fx, camera, 1);
    expect(fx.counts.shards).toBeGreaterThan(20);
    run(fx, camera, 6);
    expect(fx.counts).toEqual({ particles: 0, shards: 0, flares: 0 });
    // With nothing playing, nothing but the dust is left to draw.
    const drawn = scene.children.filter((child) => child.visible && (child as { count?: number }).count !== 0);
    expect(drawn.map((child) => child.type).sort()).toEqual(['LineSegments', 'Points']);
  });

  it('never outgrows its pools, however many ships go up at once', () => {
    const { fx, camera } = make();
    for (let i = 0; i < 12; i++) {
      fx.detonate(new Vector3(i * 40, 0, 0), 7, undefined, 30);
      fx.pop(new Vector3(i * 40, 10, 0), 5);
      run(fx, camera, 0.05);
    }
    const c = fx.counts;
    expect(c.particles).toBeLessThanOrEqual(960);
    expect(c.shards).toBeLessThanOrEqual(72);
    expect(c.flares).toBeLessThanOrEqual(12);
    run(fx, camera, 7);
    expect(fx.counts).toEqual({ particles: 0, shards: 0, flares: 0 });
  });

  it('keeps wreckage where it happened when the camera moves on', () => {
    const { fx, camera } = make();
    const at = new Vector3(250_000, 30, -90_000);
    camera.position.copy(at).add(new Vector3(0, 5, 40));
    run(fx, camera, 0.1);
    fx.detonate(at, 6, undefined, 20);
    const inner = fx as unknown as { shards: { position: Vector3 }; shardPos: Float32Array };
    camera.position.x += 5000;
    run(fx, camera, 0.5);
    // Pieces are stored relative to an origin that stays put while any are in flight.
    const first = new Vector3().fromArray(inner.shardPos, 0).add(inner.shards.position);
    expect(first.distanceTo(at)).toBeLessThan(40);
  });
});
