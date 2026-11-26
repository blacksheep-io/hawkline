export const PARTICLE_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aQuadPos;     // [-0.5 .. 0.5] quad
layout(location = 1) in vec3 aInstPos;     // world position
layout(location = 2) in float aInstSize;   // world size
layout(location = 3) in vec4 aInstColor;   // rgba

uniform mat4 uViewProj;
uniform vec3 uCamRight;
uniform vec3 uCamUp;

out vec4 vColor;
out vec2 vUv;

void main() {
  vec3 worldPos = aInstPos + (uCamRight * aQuadPos.x + uCamUp * aQuadPos.y) * aInstSize;
  vColor = aInstColor;
  vUv = aQuadPos.xy + 0.5;
  gl_Position = uViewProj * vec4(worldPos, 1.0);
}
`;

export const PARTICLE_FRAG = `#version 300 es
precision highp float;

in vec4 vColor;
in vec2 vUv;
out vec4 fragColor;

void main() {
  // Crisp pixel-box / diamond falloff
  vec2 d = abs(vUv - 0.5) * 2.0;
  if (max(d.x, d.y) > 1.0) discard;
  fragColor = vColor;
}
`;

export const RIBBON_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec4 aColor;

uniform mat4 uViewProj;
out vec4 vColor;

void main() {
  vColor = aColor;
  gl_Position = uViewProj * vec4(aPos, 1.0);
}
`;

export const RIBBON_FRAG = `#version 300 es
precision highp float;

in vec4 vColor;
out vec4 fragColor;

void main() {
  fragColor = vColor;
}
`;
