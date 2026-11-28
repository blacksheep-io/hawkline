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

  // Wind lanes run across the swell. Filter subpixel detail toward the
  // horizon so a turn does not turn the entire ocean into flickering noise.
  float footprint = max(length(dFdx(wp)), length(dFdy(wp)));
  float fine = 1.0 - smoothstep(2., 15., footprint);
  float broad = 1.0 - smoothstep(18., 96., footprint);
  float swell = .68 * sin(wp.x * .014 + wp.y * .023 + 2.6 * sin(wp.x * .008 - uTime * .22))
              + .32 * sin(wp.x * .021 - wp.y * .016 + uTime * .18);
  float ripple = sin(wp.y * .28 + wp.x * .041 + 2.5 * sin(wp.x * .071 - uTime * .37) - uTime * 1.6);
  float wave = floor((.5 + .32 * swell * broad + .15 * ripple * fine) * 4. + dither * .55) / 4.;

  vec3 deepWater = uWeather == 1
    ? vec3(.09,.18,.34)
    : (uWeather == 2 ? vec3(.11,.24,.36) : vec3(.075,.27,.52));
  vec3 shallowWater = uWeather == 1
    ? vec3(0.14, 0.42, 0.52)
    : vec3(0.14, 0.58, 0.72);

  float coastalMix = smoothstep(.37, .49, shoreFactor);
  coastalMix = floor(coastalMix * 3. + dither) / 3.;
  vec3 waterCol = mix(deepWater, shallowWater, coastalMix) + vec3(.055,.105,.135) * wave;

  // Animated wave normal perturbation for sunlight glitter
  float w1 = sin(wp.x * 0.065 + uTime * 1.9 + wp.y * 0.025);
  float w2 = cos(wp.y * 0.08 - uTime * 1.5 - wp.x * 0.03);
  vec3 N = normalize(vec3((w1 + w2) * 0.08, 1.0, (w2 - w1) * 0.08));

  vec3 L = normalize(uSunDir);
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 42.0);
  vec3 sunGlint = uWeather == 1 ? vec3(1., .73, .42) : vec3(.86, .94, .98);
  float skyReflect = pow(1. - max(0., V.y), 3.);
  waterCol = mix(waterCol, uHorizonColor, skyReflect * .11);
  float glint = smoothstep(.11, .88, spec) * smoothstep(-.25,.95, ripple);
  waterCol = mix(waterCol, sunGlint, floor(glint * 4. + dither * .7) * .2 * fine);

  // Crisp retro pixel whitecaps & wave flecks quantized to world grid
  vec2 cell = floor(vec2(wp.x * .066, wp.y * .10 + wp.x * .015));
  float fleck = hash21(cell);
  float crest = smoothstep(.91, .99, ripple) * smoothstep(.47, .92, fleck);
  waterCol = mix(waterCol, vec3(.73,.89,.94), crest * fine * .79);

  // Broader broken crests survive the flight camera's middle distance. Give
  // each a different length and curvature so the water does not form stripes.
  vec2 swellCell = vec2(wp.x + wp.y * .21, wp.y) / vec2(41., 26.);
  float phase = hash21(floor(swellCell));
  vec2 crestPos = fract(swellCell) - .5;
  float curve = crestPos.y - .07 * sin(crestPos.x * 5. + phase * 3.) - .12 * sin(uTime * .63 + phase * 39.);
  float line = 1. - smoothstep(.035, .09, abs(curve));
  float taper = 1. - smoothstep(.15, .33, abs(crestPos.x));
  float midCrest = line * taper * smoothstep(.84, .98, phase) * (1. - smoothstep(4., 24., footprint));
  waterCol = mix(waterCol, vec3(.69,.84,.90), midCrest * .74);

  // Animated shoreline surf foam band
  float shore = smoothstep(.423, .492, shoreFactor);
  float breakers = sin(shoreFactor * 190. - uTime * 1.6 + swell * 1.4);
  float foam = shore * smoothstep(.23,.76, breakers + .28 * ripple * fine);
  waterCol = mix(waterCol, vec3(.83,.95,.89), foam * .93);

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
