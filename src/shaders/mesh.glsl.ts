export const MESH_VERT = `#version 300 es
precision highp float;

in vec3 position;
in vec3 normal;
in vec4 color;

uniform mat4 modelMatrix;
uniform mat4 viewMatrix;
uniform mat4 projectionMatrix;

out vec3 vWorldPos;
out vec3 vNormal;
out vec4 vColor;

void main() {
  vec4 worldPos = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPos.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  vColor = color;
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

export const MESH_FRAG = `#version 300 es
precision highp float;

in vec3 vWorldPos;
in vec3 vNormal;
in vec4 vColor;

out vec4 fragColor;

uniform vec3 uCamPos;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbientSky;
uniform vec3 uAmbientGround;
uniform vec3 uHorizonColor;
uniform float uFogStart;
uniform float uFogEnd;
uniform float uHitFlash;
uniform vec3 uShieldTint;
uniform float uShieldAmount;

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

void main() {
  // Emissive marker encoded in aColor.a > 1.25 (engines, warning lights, beacons)
  if (vColor.a > 1.25) {
    vec3 em = vColor.rgb * (1.0 + uHitFlash * 0.6);
    float dist = length(uCamPos - vWorldPos);
    float fog = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 1.0);
    fragColor = vec4(mix(em, uHorizonColor, fog * fog * 0.8), 1.0);
    return;
  }

  vec3 N = normalize(vNormal);
  vec3 L = normalize(uSunDir);
  vec3 V = normalize(uCamPos - vWorldPos);

  float dither = bayer4x4(ivec2(gl_FragCoord.xy));

  // Stepped retro diffuse lighting with Bayer edge transition
  float ndotl = max(dot(N, L), 0.0);
  float steppedDiff = floor(ndotl * 4.0 + dither * 0.7) / 4.0;

  // Hemisphere ambient light (sky blue above, ocean bounce below)
  float hemi = N.y * 0.5 + 0.5;
  vec3 ambient = mix(uAmbientGround, uAmbientSky, hemi);

  // Subtle rim / metallic glint on aircraft edges
  vec3 H = normalize(L + V);
  float spec = pow(max(dot(N, H), 0.0), 18.0) * 0.22;

  bool terrain = vColor.a < 0.;
  float ao = terrain ? 1. : clamp(vColor.a, .35, 1.);
  vec3 base = vColor.rgb;
  if (terrain) {
    // Clumps of vegetation and warm basalt strata are locked to world-space.
    // Fade high frequencies past their screen-space sampling limit.
    vec2 p = vWorldPos.xz;
    float footprint = max(length(dFdx(p)), length(dFdy(p)));
    vec2 cell = floor(p / 8.);
    vec3 h = fract(vec3(cell.xyx) * .1031);
    h += dot(h, h.yzx + 33.33);
    float spot = fract((h.x + h.y) * h.z);
    float cover = sin(p.x * .033 + sin(p.y * .041)) + sin(p.y * .054 + p.x * .027);
    float grain = (step(.72, spot) * .13 - .04) * (1. - smoothstep(3., 11., footprint));
    float grove = step(.22, cover + grain) - .5;
    grain += grove * .13 * (1. - smoothstep(18.,52., footprint));
    base *= 1. + grain;
    if (N.y < .77) base *= .91 + .09 * step(.42, fract(vWorldPos.y * .12 + cover * .06));
    if (vWorldPos.y < 7. + cover * .7 && N.y > .6) base = vec3(.95,.85,.64) * (1. + grain * .6);
    spec = 0.;
  }
  vec3 lit = base * (ambient * .69 + uSunColor * steppedDiff * .79 + vec3(.08,.077,.085)) * ao + uSunColor * spec;
  if (vColor.a > 1.02 && vColor.a < 1.05) {
    // Warm apron lamps catch in the wet non-skid surface beside inspection bay 07.
    vec2 apron = vec2(abs(vWorldPos.x) - 12., vWorldPos.z + 334.);
    apron.y = min(abs(apron.y - 11.5), abs(apron.y + 12.5));
    float pool = exp(-dot(apron * vec2(.16,.09), apron * vec2(.16,.09)));
    float seams = smoothstep(.16, .65, fract(vWorldPos.z*.48 + sin(vWorldPos.x*1.9)*.19));
    float dusk = 1. - smoothstep(.32, .57, uSunDir.y);
    lit += vec3(.37,.19,.056) * pool * (.48+.52*seams) * dusk;
  }
  // Painted airframes keep readable wing and tail markings under the dusk sky.
  if (vColor.a > 1.05) {
    lit = max(lit, base * vec3(.66, .63, .62));
    // A cool skylight catches outward-facing chines; it also separates dark skins from the sea.
    float edge = pow(1. - abs(dot(N,V)), 3.) * smoothstep(-.35, .5, N.y);
    lit += vec3(.065, .085, .10) * edge;
  }

  // Shield & damage hit flash feedback
  if (uShieldAmount > 0.01) {
    float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.0);
    lit = mix(lit, uShieldTint, clamp(uShieldAmount * (0.28 + fresnel * 0.65), 0.0, 0.85));
  }
  lit = mix(lit, vec3(1.0, 0.35, 0.25), clamp(uHitFlash, 0.0, 0.85));

  // Distance fog
  float dist = length(uCamPos - vWorldPos);
  float fog = clamp((dist - uFogStart) / max(1.0, uFogEnd - uFogStart), 0.0, 1.0);
  fog = fog * fog;
  vec3 finalCol = mix(lit, uHorizonColor, fog);

  fragColor = vec4(finalCol, 1.0);
}
`;
