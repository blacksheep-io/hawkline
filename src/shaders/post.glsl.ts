export const POST_VERT = `#version 300 es
precision highp float;

const vec2 QUAD[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);

out vec2 vUv;

void main() {
  vec2 p = QUAD[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

export const POST_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uSceneTex;
uniform vec2 uLowRes;
uniform highp sampler3D uPaletteMap;
uniform sampler2D uSwatches;
uniform float uDamageVignette;
uniform float uCounterPulse;

float bayer4x4(ivec2 p) {
  int x = p.x & 3;
  int y = p.y & 3;
  const float M[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return (M[x + y * 4] + 0.5) / 16.0;
}

void main() {
  // Sample exact low-res texel center for crisp nearest-neighbor retro pixelation
  ivec2 pixelCoord = ivec2(clamp(floor(vUv * uLowRes), vec2(0.0), uLowRes - 1.0));
  vec3 col = texelFetch(uSceneTex, pixelCoord, 0).rgb;

  // Vignette for damage hit or counterattack overdrive
  vec2 centered = ((vec2(pixelCoord) + .5) / uLowRes) * 2.0 - 1.0;
  float edge = dot(centered, centered);
  if (uDamageVignette > 0.01) {
    col = mix(col, vec3(0.95, 0.14, 0.10), clamp(edge * 0.55 * uDamageVignette, 0.0, 0.7));
  }
  if (uCounterPulse > 0.01) {
    col = mix(col, vec3(0.22, 0.85, 1.0), clamp(edge * 0.35 * uCounterPulse, 0.0, 0.45));
  }

  ivec3 cell = ivec3(clamp(col, 0., 1.) * vec3(textureSize(uPaletteMap, 0) - 1) + .5);
  vec3 pair = texelFetch(uPaletteMap, cell, 0).rgb;
  float ink = bayer4x4(pixelCoord) < pair.b ? pair.g : pair.r;
  fragColor = texelFetch(uSwatches, ivec2(int(ink * 255. + .5), 0), 0);
}
`;
