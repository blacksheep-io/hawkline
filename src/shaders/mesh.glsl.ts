export const MESH_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;

uniform mat4 uModel;
uniform mat4 uViewProj;

out vec3 vWorldPos;
out vec3 vNormal;
out vec4 vColor;

void main() {
  vec4 worldPos = uModel * vec4(aPos, 1.0);
  vWorldPos = worldPos.xyz;
  vNormal = normalize(mat3(uModel) * aNormal);
  vColor = aColor;
  gl_Position = uViewProj * worldPos;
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

  float ao = clamp(vColor.a, 0.25, 1.0);
  vec3 lit = vColor.rgb * (ambient * 0.62 + uSunColor * steppedDiff * 0.85) * ao + uSunColor * spec;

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
