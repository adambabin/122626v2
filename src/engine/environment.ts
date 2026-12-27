import { BackSide, BufferAttribute, Mesh, MeshBasicMaterial, PMREMGenerator, Scene, SphereGeometry, type Texture, type WebGLRenderer } from 'three';

/**
 * What polished metal and glass reflect out here: black space, a hot patch
 * where the sun is with a wide warm halo round it, and the faint band of the
 * galaxy. Painted once at load and pre-blurred for every roughness, so a
 * reflection costs the same few texture reads however glossy the surface is.
 *
 * The sun is painted on +X. The game turns the map each frame so that side
 * faces the real sun.
 */
export function buildEnvironment(gl: WebGLRenderer): Texture {
  const dome = new SphereGeometry(50, 64, 32);
  const position = dome.getAttribute('position');
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i) / 50;
    const y = position.getY(i) / 50;
    const toward = Math.max(0, x);
    // Values above 1 are deliberate: this is light, not paint.
    const sun = Math.pow(toward, 48) * 26 + Math.pow(toward, 5) * 0.9;
    const band = Math.exp(-(y * y) / 0.03) * 0.045;
    const away = Math.max(0, -x) * 0.012;
    colors[i * 3] = 0.01 + band * 0.9 + sun + away * 0.6;
    colors[i * 3 + 1] = 0.011 + band + sun * 0.93 + away * 0.8;
    colors[i * 3 + 2] = 0.016 + band * 1.25 + sun * 0.8 + away * 1.4;
  }
  dome.setAttribute('color', new BufferAttribute(colors, 3));
  const material = new MeshBasicMaterial({ vertexColors: true, side: BackSide, toneMapped: false });
  const scene = new Scene();
  scene.add(new Mesh(dome, material));
  const generator = new PMREMGenerator(gl);
  const texture = generator.fromScene(scene, 0, 1, 100).texture;
  generator.dispose();
  dome.dispose();
  material.dispose();
  return texture;
}
