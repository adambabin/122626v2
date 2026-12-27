import { EQUIRECT_GLSL, NOISE_GLSL } from '../engine/glsl';

/**
 * One-off procedural surface generator. Runs once per body at load time and
 * writes an equirectangular map:
 *
 *   mode 0 → rgb = sqrt(albedo), a = height (0.5 is sea level / flat)
 *   mode 1 → r = emissive intensity (lava, city lights, crystal veins)
 *   mode 2 → r = cloud density
 *
 * Surface types match the `Surface` enum in world/data.ts.
 */
export const PLANET_BAKE = /* glsl */ `
uniform int uType;
uniform int uMode;
uniform vec3 uSeed;
uniform vec3 uC0;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
uniform vec4 uP;
uniform float uCover;
${NOISE_GLSL}
${EQUIRECT_GLSL}

void rock(vec3 d, vec3 p, out vec3 col, out float h, out float em) {
  float base = fbm(p * 1.8, 7);
  float cr = craters(p * 1.3, 0.3 + 0.45 * uP.x);
  h = 0.5 + base * 0.2 + cr * 0.3;
  float maria = smoothstep(0.0, 0.3, fbm(p * 1.1 + 9.0, 5) + (uP.y - 0.5) * 0.6);
  float mottled = fbm(p * 5.0 + 3.0, 6) * 0.5 + 0.5;
  col = mix(uC0, uC1, mottled);
  col = mix(col, uC2, maria * 0.7);
  col = mix(col, uC3, smoothstep(0.1, 0.28, cr) * 0.45);
  col *= 0.8 + 0.4 * smoothstep(-0.4, 0.4, cr + base);
  em = 0.0;
}

void lava(vec3 d, vec3 p, out vec3 col, out float h, out float em) {
  vec3 w = worley(p * 3.5 + fbm(p * 2.0, 4) * 0.6);
  float edge = w.y - w.x;
  vec3 w2 = worley(p * 9.0 + 4.0);
  float edge2 = w2.y - w2.x;
  float crack = smoothstep(0.09, 0.0, edge) + 0.5 * smoothstep(0.06, 0.0, edge2);
  float heat = smoothstep(-0.15, 0.45, fbm(p * 1.4 + 2.0, 5));
  float rough = fbm(p * 8.0, 6);
  float seas = smoothstep(0.6, 0.95, heat) * (fbm(p * 6.0, 4) * 0.5 + 0.5);
  float glow = clamp(crack * (0.3 + heat) + seas * 0.7, 0.0, 1.0);
  h = 0.5 + smoothstep(0.0, 0.25, edge) * 0.22 + rough * 0.12 - seas * 0.15;
  col = mix(uC0, uC1, rough * 0.5 + 0.5);
  col = mix(col, vec3(0.015), glow * 0.5);
  em = glow;
}

void desert(vec3 d, vec3 p, out vec3 col, out float h, out float em) {
  float base = fbm(p * 1.5, 8);
  float rid = ridged(p * 2.6 + 7.0, 6);
  float cr = craters(p * 1.2 + 3.0, 0.3);
  float canyon = smoothstep(0.035, 0.0, abs(fbm(p * 1.2 + 21.0, 5))) * smoothstep(-0.1, 0.2, base) * uP.x;
  h = 0.5 + base * 0.25 + rid * 0.16 + cr * 0.15 - canyon * 0.25;
  float t = clamp(base * 0.9 + 0.5 + fbm(p * 6.0, 5) * 0.25, 0.0, 1.0);
  col = mix(uC2, uC0, smoothstep(0.1, 0.5, t));
  col = mix(col, uC1, smoothstep(0.55, 0.9, t));
  col = mix(col, uC2 * 0.6, canyon * 0.8);
  col *= 0.85 + 0.3 * rid;
  float capEdge = 1.0 - uP.y * 0.22;
  float cap = smoothstep(capEdge - 0.02, capEdge + 0.03, abs(d.y) + fbm(p * 5.0, 5) * 0.05);
  col = mix(col, uC3, cap);
  h = mix(h, 0.62, cap * 0.7);
  em = 0.0;
}

void terra(vec3 d, vec3 p, out vec3 col, out float h, out float em) {
  vec3 q = p + 0.35 * vec3(fbm(p * 1.3 + 11.0, 4), fbm(p * 1.3 + 23.0, 4), fbm(p * 1.3 + 37.0, 4));
  float cont = fbm(q * 1.15, 8);
  float detail = fbm(q * 4.0 + 5.0, 6);
  float e = cont + detail * 0.22 - uP.x;
  float land = smoothstep(0.0, 0.012, e);
  float lat = abs(d.y);
  float mount = ridged(q * 3.0 + 9.0, 6) * smoothstep(0.02, 0.25, e);
  float elev = clamp(e * 2.2 + mount * 0.5, 0.0, 1.0);
  vec3 ocean = mix(uC1, uC0, smoothstep(0.0, -0.16, e));
  float moist = fbm(q * 2.2 + 50.0, 6) * 0.5 + 0.5;
  float arid = smoothstep(0.35, 0.75, (1.0 - moist) + uP.z * 0.8 - abs(lat - 0.3) * 0.9);
  vec3 veg = mix(uC2, uC2 * vec3(0.5, 0.75, 0.55), moist);
  vec3 landCol = mix(veg, uC3, arid);
  landCol = mix(landCol, vec3(0.3, 0.27, 0.24), smoothstep(0.35, 0.7, elev));
  landCol = mix(landCol, vec3(0.9, 0.93, 0.97), smoothstep(0.7, 0.9, elev + lat * 0.35));
  col = mix(ocean, landCol, land);
  float ice = smoothstep(uP.y, uP.y + 0.05, lat + fbm(p * 6.0, 5) * 0.06 + elev * 0.04 * land);
  col = mix(col, vec3(0.9, 0.94, 1.0), ice);
  h = mix(0.5, 0.53 + elev * 0.45, land);
  h = mix(h, 0.56, ice * (1.0 - land));
  float urban = smoothstep(0.5, 0.8, fbm(q * 9.0 + 70.0, 5) * 0.5 + 0.5) * smoothstep(0.6, 0.3, elev) * (1.0 - arid * 0.7);
  float speck = smoothstep(0.5, 0.9, fbm(q * 70.0, 3) * 0.5 + 0.5);
  float coast = smoothstep(0.12, 0.0, e);
  em = clamp(urban * speck * (0.45 + coast) * land * (1.0 - ice), 0.0, 1.0);
}

void gas(vec3 d, vec3 p, out vec3 col, out float h, out float em) {
  float lat = d.y;
  // Zonal flow: noise is stretched hard along longitude so structure
  // follows the bands, with a little large-scale meander on top.
  float meander = fbm(vec3(p.x * 1.2, p.y * 3.0, p.z * 1.2) + 3.0, 4);
  float shear = fbm(vec3(p.x * 2.5, p.y * 22.0, p.z * 2.5) + 7.0, 6);
  float eddies = fbm(vec3(p.x * 9.0, p.y * 30.0, p.z * 9.0) + 13.0, 5);
  float y = lat + meander * 0.035 * uP.y + shear * 0.02 * uP.y;
  float bands = sin(y * uP.x) * 0.6 + sin(y * uP.x * 2.3 + 1.7) * 0.28 + sin(y * uP.x * 5.1 + 0.4) * 0.12;
  float t = clamp(bands * 0.62 * uP.w + 0.5 + shear * 0.22 * uP.w + eddies * 0.1 * uP.w, 0.0, 1.0);
  col = mix(uC0, uC1, smoothstep(0.0, 0.5, t));
  col = mix(col, uC2, smoothstep(0.5, 1.0, t));
  vec3 sw = worley(vec3(p.x * 5.0, p.y * 11.0, p.z * 5.0) + 17.0);
  float storm = smoothstep(0.22, 0.05, sw.x) * step(0.72, sw.z) * min(uP.y, 2.0) * 0.5;
  col = mix(col, uC2 * 1.05, storm * 0.6);
  if (uP.z > 0.0) {
    vec3 c = normalize(vec3(0.62, -0.36, 0.7));
    vec3 rel = d - c;
    vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), c));
    float ex = dot(rel, east);
    float ey = rel.y;
    float e = length(vec2(ex / 1.7, ey)) / uP.z;
    float spot = smoothstep(1.0, 0.72, e);
    float swirl = sin(e * 12.0 + atan(ey, ex) * 2.0 + shear * 5.0) * 0.5 + 0.5;
    col *= 1.0 - 0.2 * smoothstep(1.6, 1.0, e) * (1.0 - spot);
    col = mix(col, mix(uC3, uC3 * 1.35 + 0.06, swirl * 0.5), spot * 0.9);
  }
  col *= 1.0 - 0.32 * smoothstep(0.55, 1.0, abs(lat));
  h = 0.5;
  em = 0.0;
}

void ice(vec3 d, vec3 p, out vec3 col, out float h, out float em) {
  float base = fbm(p * 2.0, 6);
  float l1 = 1.0 - abs(gnoise(p * 2.2 + 3.0));
  float l2 = 1.0 - abs(gnoise(p * 4.7 + 9.0 + base));
  float l3 = 1.0 - abs(gnoise(p * 9.5 + 17.0));
  float cracks = smoothstep(0.93, 0.99, l1) + 0.7 * smoothstep(0.94, 0.99, l2) + 0.4 * smoothstep(0.95, 0.99, l3);
  cracks = clamp(cracks * uP.x, 0.0, 1.0);
  float cr = craters(p * 1.4 + 5.0, 0.25 * uP.y);
  col = mix(uC0, uC1, smoothstep(-0.3, 0.4, base + fbm(p * 7.0, 4) * 0.3));
  col = mix(col, uC2, cracks * 0.75 * smoothstep(-0.4, 0.3, fbm(p * 1.5 + 30.0, 4) + 0.2));
  col = mix(col, uC3, smoothstep(0.1, 0.3, cr) * 0.4);
  h = 0.5 + base * 0.1 + cr * 0.2 - cracks * 0.08;
  em = 0.0;
}

void cloudy(vec3 d, vec3 p, out vec3 col, out float h, out float em) {
  float w1 = fbm(vec3(p.x * 1.5, p.y * 3.5, p.z * 1.5) + 2.0, 5);
  vec3 pw = p + (0.3 + uP.y * 0.5) * vec3(w1, fbm(p * 1.7 + 19.0, 4) * 0.5, fbm(p * 1.6 + 41.0, 4));
  float streaks = fbm(vec3(pw.x * 2.2, pw.y * (2.0 + 7.0 * uP.x), pw.z * 2.2), 7);
  float t = clamp(streaks * 1.1 + 0.5, 0.0, 1.0);
  col = mix(uC2, uC0, smoothstep(0.0, 0.45, t));
  col = mix(col, uC1, smoothstep(0.4, 0.8, t));
  col = mix(col, uC3, smoothstep(0.8, 1.0, t) * 0.6);
  h = 0.5;
  em = 0.0;
}

void exotic(vec3 d, vec3 p, out vec3 col, out float h, out float em) {
  vec3 w = worley(p * 4.0 + fbm(p * 2.0, 3) * 0.4);
  vec3 w2 = worley(p * 11.0 + 6.0);
  float edge = w.y - w.x;
  float edge2 = w2.y - w2.x;
  col = mix(uC0, uC1, w.z);
  col = mix(col, uC2, smoothstep(0.5, 1.0, w2.z) * 0.7);
  col *= 0.7 + 0.5 * (1.0 - w.x);
  float veins = smoothstep(0.06, 0.0, edge) * (0.5 + 0.5 * smoothstep(-0.2, 0.4, fbm(p * 1.5 + 8.0, 4)))
              + smoothstep(0.03, 0.0, edge2) * 0.35;
  h = 0.5 + (1.0 - w.x) * 0.3 + (1.0 - w2.x) * 0.1 - veins * 0.1;
  em = clamp(veins, 0.0, 1.0);
}

void sulfur(vec3 d, vec3 p, out vec3 col, out float h, out float em) {
  float base = fbm(p * 1.6, 7);
  float patchy = fbm(p * 3.5 + 12.0, 6);
  col = mix(uC0, uC1, smoothstep(-0.2, 0.3, base));
  col = mix(col, uC2, smoothstep(0.15, 0.45, patchy));
  vec3 w = worley(p * 3.2 + 2.0);
  float vents = step(0.55, w.z);
  float vent = smoothstep(0.16, 0.05, w.x) * vents;
  float ring = smoothstep(0.32, 0.22, w.x) * smoothstep(0.14, 0.2, w.x) * vents;
  col = mix(col, vec3(0.75, 0.25, 0.08), ring * 0.7);
  col = mix(col, uC3, vent);
  h = 0.5 + base * 0.15 - vent * 0.1;
  em = vent * smoothstep(0.1, 0.02, w.x) * step(0.8, w.z);
}

float clouds(vec3 d, vec3 p) {
  vec3 warp = vec3(fbm(p * 1.4 + 3.0, 4), fbm(p * 1.4 + 31.0, 4), fbm(p * 1.4 + 57.0, 4));
  vec3 q = p + warp * 0.55;
  float n = fbm(vec3(q.x * 2.2, q.y * 3.4, q.z * 2.2) + 9.0, 7) * 0.5 + 0.5;
  float fine = fbm(q * 9.0, 5) * 0.5 + 0.5;
  float belts = 0.85 + 0.25 * cos(abs(d.y) * 9.0);
  float c = n * belts + (fine - 0.5) * 0.25;
  return smoothstep(1.0 - uCover - 0.08, 1.0 - uCover + 0.3, c);
}

void main() {
  vec3 d = uvToDir(vUv);
  vec3 p = d + uSeed;
  if (uMode == 2) {
    float c = clouds(d, p + 40.0);
    outColor = vec4(c, c, c, 1.0);
    return;
  }
  vec3 col;
  float h;
  float em;
  if (uType == 0) rock(d, p, col, h, em);
  else if (uType == 1) lava(d, p, col, h, em);
  else if (uType == 2) desert(d, p, col, h, em);
  else if (uType == 3) terra(d, p, col, h, em);
  else if (uType == 4) gas(d, p, col, h, em);
  else if (uType == 5) ice(d, p, col, h, em);
  else if (uType == 6) cloudy(d, p, col, h, em);
  else if (uType == 7) exotic(d, p, col, h, em);
  else sulfur(d, p, col, h, em);
  if (uMode == 1) outColor = vec4(em, em, em, 1.0);
  else outColor = vec4(sqrt(clamp(col, 0.0, 1.0)), clamp(h, 0.0, 1.0));
}
`;

export const PLANET_VERT = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vViewPos;
void main() {
  vUv = uv;
  vNormal = normalMatrix * normal;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewPos = mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

/** Per-frame planet shading: a few texture reads, all lighting in view space. */
export const PLANET_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAtmoColor;
uniform float uAtmo;
uniform float uBump;
uniform vec2 uTexel;
uniform vec3 uAxis;
uniform sampler2D uNoise;
uniform vec2 uNoiseScale;
uniform float uDetail;
uniform float uDetailWarp;
uniform float uDetailGrain;
#ifdef USE_CLOUDS
uniform sampler2D uClouds;
uniform float uCloudShift;
uniform vec3 uCloudColor;
#endif
#ifdef USE_AURORA
uniform vec3 uAuroraColor;
uniform vec3 uAuroraFringe;
// x = where the oval sits (sine of its latitude), y = its half-width in the same units, z = strength
uniform vec3 uAurora;
uniform float uTime;
#endif
#ifdef USE_STORM
// One per flash: xy = place on the map, z = brightness, w = size.
uniform vec4 uFlash[3];
uniform vec3 uFlashColor;
#endif
#ifdef USE_EMIS
uniform sampler2D uEmis;
uniform vec3 uEmisColor;
uniform float uEmisNight;
uniform float uEmisStrength;
#endif
#ifdef USE_SPEC
uniform float uSpec;
#endif
#ifdef RING_SHADOW
uniform sampler2D uRingTex;
uniform vec3 uRingNormal;
uniform vec3 uCenter;
uniform vec2 uRingRange;
#endif
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vViewPos;

// Four-tap cubic B-spline lookup. Plain bilinear magnification shows the
// texel grid as stair-steps along every coastline and cloud edge; this gives
// rounded contours for three extra reads, and only runs up close.
vec4 smoothTex(sampler2D map, vec2 uv, vec2 texel) {
  vec2 st = uv / texel - 0.5;
  vec2 i = floor(st);
  vec2 f = st - i;
  vec2 f2 = f * f;
  vec2 f3 = f2 * f;
  vec2 w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  vec2 w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  vec2 w3 = f3 / 6.0;
  vec2 g0 = w0 + w1;
  vec2 g1 = 1.0 - g0;
  vec2 p0 = (i - 0.5 + w1 / g0) * texel;
  vec2 p1 = (i + 1.5 + w3 / g1) * texel;
  return g0.y * (g0.x * texture2D(map, p0) + g1.x * texture2D(map, vec2(p1.x, p0.y)))
       + g1.y * (g0.x * texture2D(map, vec2(p0.x, p1.y)) + g1.x * texture2D(map, p1));
}

void main() {
  // Up close one texel covers many pixels. A tiling noise nudges the lookups
  // so edges wander like coastlines and cloud wisps, and adds grain and fine
  // relief below what the baked map can hold.
  vec2 uvMap = vUv;
  vec2 uvCloud = vUv;
  float grain = 0.5;
  float speck = 0.5;
  vec2 micro = vec2(0.0);
  vec4 tex;
  if (uDetail > 0.0) {
    vec4 n1 = texture2D(uNoise, vUv * uNoiseScale);
    vec4 n2 = texture2D(uNoise, vUv * uNoiseScale * 6.3 + n1.rg * 0.3);
    speck = n2.a;
    vec2 push = (n1.rg - 0.5) * 2.0 + (n2.rg - 0.5);
    uvMap += push * uTexel * uDetail * uDetailWarp;
    uvCloud += push * uTexel * uDetail * (uDetailWarp + 0.8);
    grain = n1.b * 0.4 + n2.b * 0.35 + n2.a * 0.25;
    micro = (n2.rg - 0.5) * uDetail;
    tex = mix(texture2D(uMap, uvMap), smoothTex(uMap, uvMap, uTexel), min(1.0, uDetail * 3.0));
  } else {
    tex = texture2D(uMap, uvMap);
  }
  vec3 albedo = tex.rgb * tex.rgb;
  float h = tex.a;
  // Open water stays glassy; everything else takes the grain.
  #ifdef USE_SPEC
    float rough = 0.2 + 0.8 * smoothstep(0.505, 0.53, h);
  #else
    float rough = 1.0;
  #endif
  albedo *= 1.0 + (grain - 0.5) * uDetailGrain * uDetail * rough * 2.0;
  vec3 Ng = normalize(vNormal);
  vec3 V = normalize(-vViewPos);
  vec3 N = Ng;
  // The sphere gives the surface's own frame for free: east = axis × N,
  // north = N × east. Relief, cloud shadows, storms and polar lights all use it.
  vec3 east = cross(uAxis, Ng);
  float cosLat = max(length(east), 0.08);
  east /= cosLat;
  vec3 north = cross(Ng, east);
  #ifdef USE_BUMP
    // Relief from the height channel. Central differences across two texels
    // stay smooth under magnification (screen-space derivatives of a
    // bilinear texture are blocky).
    float hE = texture2D(uMap, uvMap + vec2(uTexel.x, 0.0)).a;
    float hW = texture2D(uMap, uvMap - vec2(uTexel.x, 0.0)).a;
    float hN = texture2D(uMap, uvMap + vec2(0.0, uTexel.y)).a;
    float hS = texture2D(uMap, uvMap - vec2(0.0, uTexel.y)).a;
    float dU = (hE - hW) / (2.0 * uTexel.x * 6.2832 * cosLat);
    float dV = (hN - hS) / (2.0 * uTexel.y * 3.1416);
    N = normalize(Ng - uBump * (dU * east + dV * north) - (micro.x * east + micro.y * north) * uDetailGrain * rough * 1.6);
  #endif
  float ndlG = dot(Ng, uSunDir);
  float wrap = uAtmo * 0.14;
  float lit = clamp((dot(N, uSunDir) + wrap) / (1.0 + wrap), 0.0, 1.0) * smoothstep(-0.12 - wrap, 0.1, ndlG);
  float shadow = 1.0;
  #ifdef RING_SHADOW
    float denom = dot(uSunDir, uRingNormal);
    if (abs(denom) > 0.0001) {
      vec3 P = vViewPos - uCenter;
      float t = -dot(P, uRingNormal) / denom;
      if (t > 0.0) {
        float rt = (length(P + uSunDir * t) - uRingRange.x) / (uRingRange.y - uRingRange.x);
        if (rt > 0.0 && rt < 1.0) shadow = 1.0 - texture2D(uRingTex, vec2(rt, 0.5)).a * 0.8;
      }
    }
  #endif
  vec3 col = albedo * lit;
  #ifdef USE_SPEC
    float water = smoothstep(0.515, 0.5, h);
    vec3 H = normalize(uSunDir + V);
    col += vec3(1.0, 0.95, 0.85) * pow(max(dot(Ng, H), 0.0), 80.0) * water * uSpec * step(0.0, ndlG);
  #endif
  #ifdef USE_CLOUDS
    vec2 cuv = vec2(uvCloud.x + uCloudShift, uvCloud.y);
    float c = texture2D(uClouds, cuv).r;
    if (uDetail > 0.0) {
      c = mix(c, smoothTex(uClouds, cuv, uTexel).r, min(1.0, uDetail * 3.0));
      // Re-cut the soft edge against the grain so banks end in wisps.
      c = mix(c, smoothstep(0.28, 0.72, c + (grain - 0.5) * 0.9), uDetail * 0.85);
    }
    #ifdef PLANET_EXTRAS
      // A second, higher deck: the same weather turned over and drifting the
      // other way, thin, so the two shear past each other and the sky is
      // never the same twice.
      float high = texture2D(uClouds, vec2(1.0 - uvCloud.x + uCloudShift * 0.7, 1.0 - uvCloud.y)).r;
      c = max(c, high * 0.34);
      // Clouds throw their shadows down-sun onto whatever is below, longer
      // toward evening.
      vec2 sunT = vec2(dot(uSunDir, east), dot(uSunDir, north));
      vec2 fall = vec2(sunT.x / (6.2832 * cosLat), sunT.y / 3.1416) * (0.016 / max(ndlG, 0.2));
      float shade = texture2D(uClouds, cuv + fall).r;
      col *= 1.0 - 0.66 * shade;
    #endif
    float cloudLit = clamp((ndlG + wrap) / (1.0 + wrap), 0.0, 1.0);
    col = mix(col, uCloudColor * (0.78 * cloudLit), c * 0.94);
  #endif
  // Low sun comes through a lot of air: the last light before the terminator
  // is amber, on land, sea and cloud alike.
  float dusk = smoothstep(0.34, -0.04, ndlG) * min(uAtmo, 1.0);
  col *= uSunColor * mix(vec3(1.0), vec3(1.0, 0.5, 0.24), dusk * 0.9) * shadow;
  // Atmospheric in-scatter brightens the sunlit limb.
  float fres = pow(1.0 - max(dot(Ng, V), 0.0), 3.0);
  col += uAtmoColor * (fres * 0.85 + 0.04) * uAtmo * smoothstep(-0.25, 0.35, ndlG) * shadow;
  #ifdef USE_EMIS
    float e = texture2D(uEmis, uvMap).r;
    float night = mix(1.0, smoothstep(0.08, -0.14, ndlG), uEmisNight);
    #ifdef USE_CLOUDS
      e *= 1.0 - c * 0.85;
    #endif
    #ifdef PLANET_EXTRAS
      // Up close a lit region breaks up into towns and the dark between them.
      e *= mix(1.0, 0.2 + 2.6 * smoothstep(0.4, 0.68, speck), uDetail * uEmisNight);
    #endif
    col += (uEmisColor * e + vec3(e * e * e) * 0.5) * uEmisStrength * night;
  #endif
  #ifdef USE_STORM
    // Lightning under the cloud tops: a soft bloom where each stroke lands.
    float bolt = 0.0;
    for (int i = 0; i < 3; i++) {
      vec4 f = uFlash[i];
      float du = vUv.x - f.x;
      du -= floor(du + 0.5);
      vec2 dl = vec2(du * 2.0 * cosLat, vUv.y - f.y);
      float d2 = dot(dl, dl) / (f.w * f.w);
      // A hot point where the stroke is, and the cloud round it lit more faintly.
      bolt += f.z * (exp(-d2 * 10.0) + 0.3 * exp(-d2));
    }
    // The light is caught by cloud: bright tops show it, clear air does not.
    #ifdef USE_CLOUDS
      bolt *= 0.06 + 0.94 * c;
    #else
      bolt *= 0.3 + 1.6 * dot(albedo, vec3(0.333));
    #endif
    col += uFlashColor * bolt * (0.5 + grain) * mix(0.08, 1.0, smoothstep(0.2, -0.1, ndlG));
  #endif
  #ifdef USE_AURORA
    float alat = abs(dot(Ng, uAxis));
    if (alat > uAurora.x - uAurora.y * 5.0) {
      // The oval wanders in latitude as it goes round, and slowly with time;
      // along it the light comes and goes in arcs.
      vec4 slow = texture2D(uNoise, vec2(vUv.x * 3.0 + uTime * 0.004, uTime * 0.003));
      float across = (alat - uAurora.x - (slow.r - 0.5) * uAurora.y * 5.0) / uAurora.y;
      float band = exp(-across * across);
      float arcs = smoothstep(0.3, 0.62, texture2D(uNoise, vec2(vUv.x * 4.0 - uTime * 0.006, 0.37 + uTime * 0.002)).b);
      // Curtains: fine rays side by side, drifting along the oval.
      float rays = texture2D(uNoise, vec2(vUv.x * 36.0 + uTime * 0.011, alat * 5.0 - uTime * 0.007)).a;
      float glow = band * (0.12 + 0.88 * arcs) * (0.25 + 1.3 * rays * rays);
      vec3 tint = mix(uAuroraColor, uAuroraFringe, smoothstep(-0.4, 1.4, across));
      col += tint * glow * uAurora.z * smoothstep(0.22, -0.12, ndlG);
    }
  #endif
  col += albedo * 0.003;
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const ATMO_FRAG = /* glsl */ `
uniform vec3 uSunDir;
uniform vec3 uColor;
uniform float uStrength;
uniform float uCosLimb;
#ifdef USE_AURORA
uniform vec3 uAuroraColor;
uniform vec3 uAuroraFringe;
uniform vec3 uAurora;
uniform vec3 uAxis;
uniform sampler2D uNoise;
uniform float uTime;
#endif
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vViewPos;
void main() {
  vec3 N = normalize(vNormal);
  vec3 V = normalize(-vViewPos);
  // 0 at the shell's outer silhouette, 1 where the shell meets the planet's limb.
  float t = clamp(-dot(N, V) / uCosLimb, 0.0, 1.0);
  float glow = t * t * sqrt(t);
  float ndl = dot(N, uSunDir);
  // A trace of airglow keeps the night limb from vanishing against the stars.
  float day = max(smoothstep(-0.35, 0.5, ndl), 0.03);
  // The air at the terminator is lit by a low sun, and shows it.
  vec3 tint = mix(uColor, uColor * vec3(1.25, 0.7, 0.45) + vec3(0.12, 0.03, 0.0), smoothstep(0.3, -0.1, ndl) * smoothstep(-0.4, -0.1, ndl));
  vec3 col = tint * glow * day * uStrength;
  #ifdef USE_AURORA
    // Seen edge-on over the limb, the curtains stand up off the planet.
    float alat = abs(dot(N, uAxis));
    if (alat > uAurora.x - uAurora.y * 5.0) {
      vec4 slow = texture2D(uNoise, vec2(vUv.x * 3.0 + uTime * 0.004, uTime * 0.003));
      float across = (alat - uAurora.x - (slow.r - 0.5) * uAurora.y * 5.0) / uAurora.y;
      float arcs = smoothstep(0.3, 0.62, texture2D(uNoise, vec2(vUv.x * 4.0 - uTime * 0.006, 0.37 + uTime * 0.002)).b);
      float rays = texture2D(uNoise, vec2(vUv.x * 36.0 + uTime * 0.011, alat * 5.0 - uTime * 0.007)).a;
      float veil = exp(-across * across) * (0.12 + 0.88 * arcs) * (0.25 + 1.3 * rays * rays) * t * (1.0 - t * t) * 2.6;
      col += mix(uAuroraColor, uAuroraFringe, 1.0 - t) * veil * uAurora.z * smoothstep(0.22, -0.12, ndl);
    }
  #endif
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export const RING_VERT = /* glsl */ `
varying vec3 vViewPos;
varying float vR;
void main() {
  vR = length(position.xy);
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vViewPos = mv.xyz;
  gl_Position = projectionMatrix * mv;
}
`;

export const RING_FRAG = /* glsl */ `
uniform sampler2D uTex;
uniform vec2 uRange;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uCenter;
uniform vec3 uNormal;
uniform float uPlanetR;
varying vec3 vViewPos;
varying float vR;
void main() {
  float t = (vR - uRange.x) / (uRange.y - uRange.x);
  vec4 tex = texture2D(uTex, vec2(t, 0.5));
  if (tex.a < 0.004) discard;
  // The planet's shadow falls across the rings.
  vec3 P = vViewPos - uCenter;
  float along = dot(P, uSunDir);
  float perp = length(P - uSunDir * along);
  float shadow = along < 0.0 ? smoothstep(uPlanetR * 0.97, uPlanetR * 1.04, perp) : 1.0;
  vec3 V = normalize(-vViewPos);
  float sunSide = dot(uNormal, uSunDir);
  float sameSide = step(0.0, sunSide * dot(uNormal, V));
  // Lit face reflects; the far face only shows light filtering through thin parts.
  float lit = mix(0.16 + 0.55 * (1.0 - tex.a), 1.0, sameSide) * (0.6 + 0.4 * abs(sunSide));
  gl_FragColor = vec4(tex.rgb * uSunColor * lit * (0.04 + 0.96 * shadow), tex.a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;
