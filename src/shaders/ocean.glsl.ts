export const OCEAN_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 aGridPos;

uniform mat4 uViewProj;
uniform vec2 uCenterXZ;
uniform float uScale;

out vec3 vWorldPos;

void main() {
  vec3 world = vec3(
    uCenterXZ.x + aGridPos.x * uScale,
    0.0,
    uCenterXZ.y + aGridPos.y * uScale
  );
  vWorldPos = world;
  gl_Position = uViewProj * vec4(world, 1.0);
}
`;

export const OCEAN_FRAG = `#version 300 es
precision highp float;

in vec3 vWorldPos;
out vec4 fragColor;

uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uHorizonColor;
uniform float uTime;
uniform float uWorldHalfSize;
uniform sampler2D uTerrainMap;
uniform int uWeather;

// Carrier wake strip uniforms (location & heading)
uniform vec3 uCarrierPos;
uniform vec2 uCarrierFwdXZ;

float bayer4x4(ivec2 p) {
  int x = p.x & 3;
  int y = p.y & 3;
  const float M[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return M[x + y * 4] / 16.0;
}

float hash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

void main() {
  vec2 wp = vWorldPos.xz;
  vec3 viewVec = uCamPos - vWorldPos;
  float dist = length(viewVec);
  vec3 V = viewVec / max(dist, 0.001);

  float dither = bayer4x4(ivec2(gl_FragCoord.xy));

  // Terrain map UV in [0..1] across [-uWorldHalfSize .. +uWorldHalfSize]
  vec2 mapUv = (wp / (uWorldHalfSize * 2.0)) + 0.5;
  float shoreFactor = 0.0;
  if (mapUv.x >= 0.0 && mapUv.x <= 1.0 && mapUv.y >= 0.0 && mapUv.y <= 1.0) {
    // R channel encodes normalized terrain height near coast (0.5 = sea level)
    shoreFactor = texture(uTerrainMap, mapUv).r;
  }

  // Deep vs shallow coastal turquoise colors
  vec3 deepWater = uWeather == 1
    ? vec3(0.05, 0.16, 0.34)
    : (uWeather == 2 ? vec3(0.06, 0.17, 0.30) : vec3(0.06, 0.25, 0.56));
  vec3 shallowWater = uWeather == 1
    ? vec3(0.14, 0.42, 0.52)
    : vec3(0.14, 0.58, 0.72);

  // Coastal transition + Bayer dithering
  float coastalMix = smoothstep(0.28, 0.48, shoreFactor);
  vec3 waterCol = mix(deepWater, shallowWater, step(0.5, coastalMix + (dither - 0.5) * 0.45));

  // Animated wave normal perturbation for sunlight glitter
  float w1 = sin(wp.x * 0.065 + uTime * 1.9 + wp.y * 0.025);
  float w2 = cos(wp.y * 0.08 - uTime * 1.5 - wp.x * 0.03);
  vec3 N = normalize(vec3((w1 + w2) * 0.08, 1.0, (w2 - w1) * 0.08));

  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 42.0);
  if (spec + (dither - 0.5) * 0.35 > 0.46) {
    vec3 sunGlint = uWeather == 1 ? vec3(1.0, 0.76, 0.45) : vec3(0.84, 0.94, 1.0);
    waterCol = mix(waterCol, sunGlint, 0.72);
  }

  // Crisp retro pixel whitecaps & wave flecks quantized to world grid
  vec2 cell = floor(wp * vec2(0.11, 0.28) + vec2(uTime * 0.55, uTime * 0.15));
  float fleck = hash21(cell);
  float distFade = 1.0 - smoothstep(1400.0, 5600.0, dist);
  if (fleck > 0.976 && distFade > 0.15) {
    waterCol = mix(waterCol, vec3(0.82, 0.92, 0.99), 0.8 * distFade);
  }

  // Animated shoreline surf foam band
  if (shoreFactor > 0.455 && shoreFactor < 0.515) {
    float surfWave = sin(shoreFactor * 160.0 - uTime * 3.5);
    if (surfWave + (dither - 0.5) * 0.4 > 0.2) {
      waterCol = mix(waterCol, vec3(0.88, 0.96, 1.0), 0.85);
    }
  }

  // Aircraft carrier wake trail behind stern
  vec2 toCarrier = wp - uCarrierPos.xz;
  float along = dot(toCarrier, uCarrierFwdXZ);
  vec2 perp = vec2(-uCarrierFwdXZ.y, uCarrierFwdXZ.x);
  float across = abs(dot(toCarrier, perp));
  if (along < -95.0 && along > -580.0) {
    float wakeHalf = 18.0 + (-along - 95.0) * 0.055;
    if (across < wakeHalf) {
      float edge = 1.0 - across / wakeHalf;
      float fade = smoothstep(-580.0, -110.0, along);
      float streak = hash21(floor(vec2(along * 0.25 + uTime * 3.0, across * 0.4)));
      if (edge * fade + (streak - 0.5) * 0.35 > 0.38) {
        waterCol = mix(waterCol, vec3(0.76, 0.91, 0.98), 0.65 * fade);
      }
    }
  }

  // Distance fog blending smoothly into sky horizon
  float fog = smoothstep(1800.0, 9200.0, dist);
  fog = clamp(fog * fog * 1.15, 0.0, 1.0);
  waterCol = mix(waterCol, uHorizonColor, fog);

  fragColor = vec4(waterCol, 1.0);
}
`;
