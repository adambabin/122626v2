/**
 * Shared GLSL (ES 3.0) noise library. Used only by one-off texture bakes, so
 * it favours quality and cross-GPU determinism (integer hashing) over speed.
 */
export const NOISE_GLSL = /* glsl */ `
uvec3 pcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash33(vec3 cell) {
  uvec3 u = pcg3d(uvec3(ivec3(cell) + 65536));
  return vec3(u) * (1.0 / 4294967295.0);
}
// Gradient noise, range roughly [-1, 1].
float gnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = p - i;
  vec3 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  #define G(o) dot(hash33(i + o) * 2.0 - 1.0, f - o)
  float a = mix(mix(G(vec3(0,0,0)), G(vec3(1,0,0)), u.x), mix(G(vec3(0,1,0)), G(vec3(1,1,0)), u.x), u.y);
  float b = mix(mix(G(vec3(0,0,1)), G(vec3(1,0,1)), u.x), mix(G(vec3(0,1,1)), G(vec3(1,1,1)), u.x), u.y);
  #undef G
  return mix(a, b, u.z) * 1.6;
}
float fbm(vec3 p, int octaves) {
  float sum = 0.0, amp = 0.5;
  for (int i = 0; i < octaves; i++) {
    sum += amp * gnoise(p);
    p = p * 2.03 + vec3(17.1, 3.7, 9.2);
    amp *= 0.5;
  }
  return sum;
}
// Ridged multifractal, range [0, 1]. Sharp mountain chains / cracks.
float ridged(vec3 p, int octaves) {
  float sum = 0.0, amp = 0.5, prev = 1.0;
  for (int i = 0; i < octaves; i++) {
    float n = 1.0 - abs(gnoise(p));
    n *= n;
    sum += n * amp * prev;
    prev = n;
    p = p * 2.07 + vec3(5.3, 11.9, 2.4);
    amp *= 0.5;
  }
  return sum;
}
// Cellular noise: x = distance to nearest feature point, y = second nearest,
// z = per-cell random id.
vec3 worley(vec3 p) {
  vec3 i = floor(p);
  vec3 f = p - i;
  float d1 = 9.0, d2 = 9.0, id = 0.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(float(x), float(y), float(z));
    vec3 h = hash33(i + o);
    vec3 r = o + h - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = h.x * 0.7 + h.z * 0.3; }
    else if (d < d2) { d2 = d; }
  }
  return vec3(sqrt(d1), sqrt(d2), id);
}
// Impact craters: returns height offset (bowl below zero, raised rim).
float craterLayer(vec3 p, float density) {
  vec3 i = floor(p);
  vec3 f = p - i;
  float h = 0.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    vec3 o = vec3(float(x), float(y), float(z));
    vec3 rnd = hash33(i + o);
    if (rnd.z > density) continue;
    float radius = 0.16 + 0.3 * rnd.y * rnd.y;
    float d = length(o + rnd * 0.8 + 0.1 - f) / radius;
    if (d < 1.5) {
      float bowl = smoothstep(0.0, 1.0, d);
      float rim = exp(-pow((d - 1.0) * 5.0, 2.0));
      h += (bowl * bowl - 1.0) * 0.55 * smoothstep(1.05, 0.9, d) + rim * 0.32;
    }
  }
  return h;
}
float craters(vec3 p, float density) {
  return craterLayer(p * 3.0, density)
       + craterLayer(p * 7.0 + 31.0, density) * 0.5
       + craterLayer(p * 17.0 + 67.0, density) * 0.25
       + craterLayer(p * 41.0 + 91.0, density) * 0.12;
}
`;

/** Equirect UV → unit direction, matching THREE.SphereGeometry's UV layout. */
export const EQUIRECT_GLSL = /* glsl */ `
vec3 uvToDir(vec2 uv) {
  float phi = uv.x * 6.28318530718;
  float theta = (1.0 - uv.y) * 3.14159265359;
  float st = sin(theta);
  return vec3(-cos(phi) * st, cos(theta), sin(phi) * st);
}
`;
