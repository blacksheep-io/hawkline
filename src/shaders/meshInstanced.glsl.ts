export const MESH_INSTANCED_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec4 aColor;

// Per-instance transform columns + optional color override (a > 0 blends override)
layout(location = 3) in vec4 aInst0;
layout(location = 4) in vec4 aInst1;
layout(location = 5) in vec4 aInst2;
layout(location = 6) in vec4 aInst3;
layout(location = 7) in vec4 aInstTint;

uniform mat4 uViewProj;

out vec3 vWorldPos;
out vec3 vNormal;
out vec4 vColor;

void main() {
  mat4 model = mat4(aInst0, aInst1, aInst2, aInst3);
  vec4 worldPos = model * vec4(aPos, 1.0);
  vWorldPos = worldPos.xyz;
  vNormal = normalize(mat3(model) * aNormal);
  vec3 col = mix(aColor.rgb, aInstTint.rgb, clamp(aInstTint.a, 0.0, 1.0));
  vColor = vec4(col, aColor.a);
  gl_Position = uViewProj * worldPos;
}
`;
