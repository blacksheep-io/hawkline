export const SKY_VERT = `#version 300 es
precision highp float;
out vec2 vNdc;
void main() {
  const vec2 corners[3] = vec2[3](vec2(-1,-1), vec2(3,-1), vec2(-1,3));
  vNdc = corners[gl_VertexID];
  gl_Position = vec4(vNdc, 0.9999, 1);
}
`;

export const SKY_FRAG = `#version 300 es
precision highp float;
in vec2 vNdc;
out vec4 fragColor;

uniform vec3 uCamPos, uCamForward, uCamRight, uCamUp, uSunDir, uHorizonColor;
uniform float uTanHalfFov, uAspect, uTime;
uniform int uWeather;
uniform sampler2D uCloudMap;

float threshold() {
  const float table[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
  ivec2 p = ivec2(gl_FragCoord.xy) & 3;
  return (table[p.x + 4*p.y] + 0.5) / 16.;
}

void main() {
  vec3 ray = normalize(uCamForward + uCamRight * vNdc.x * uAspect * uTanHalfFov + uCamUp * vNdc.y * uTanHalfFov);
  vec3 sunDir = normalize(uSunDir);
  float sunDot = dot(sunDir, ray);
  float bayer = threshold();
  bool dusk = uWeather == 1;
  bool storm = uWeather == 2;
  vec3 top = dusk ? vec3(.115,.16,.34) : storm ? vec3(.16,.22,.35) : vec3(.23,.53,.82);
  vec3 middle = dusk ? vec3(.57,.41,.55) : storm ? vec3(.41,.55,.67) : vec3(.48,.75,.92);
  vec3 rim = dusk ? vec3(1.,.92,.69) : storm ? vec3(.83,.87,.90) : vec3(1.,.98,.90);
  vec3 shade = dusk ? vec3(.24,.25,.42) : storm ? vec3(.27,.34,.48) : vec3(.50,.61,.77);
  vec3 body = dusk ? vec3(.78,.55,.57) : storm ? vec3(.55,.64,.74) : vec3(.81,.87,.91);

  float height = clamp(ray.y, 0., 1.);
  vec3 sky = mix(uHorizonColor, middle, smoothstep(0., .25, height));
  sky = mix(sky, top, smoothstep(.16, .94, height));
  vec3 sun = dusk ? vec3(1.,.72,.38) : vec3(1.,.96,.81);
  sky = mix(sky, sun, pow(max(0., sunDot), dusk ? 12. : 35.) * (dusk ? .71 : .32));
  if (sunDot > .9992) sky = rim;

  // Project the world ray onto a distant moving shell. This stays well-defined
  // during climbs, rolls and flying above the elevation of the launch islands.
  vec3 origin = uCamPos * .000035;
  float along = dot(origin, ray);
  float t = -along + sqrt(max(.001, 1. - dot(origin, origin) + along * along));
  vec3 dome = normalize(origin + t * ray);
  float az = atan(dome.x, -dome.z);
  vec2 uv = vec2(.5 + az / 6.283185 + uTime * .000065,
                 asin(clamp(dome.y,-1.,1.)) / 1.570796);
  if (uv.y > .001) {
    vec4 cloud = texture(uCloudMap, uv);
    if (cloud.a > bayer * .82 + .055) {
      vec2 normal = cloud.rg * 2. - 1.;
      float side = dot(vec2(cos(az), sin(az)), sunDir.xz);
      float lighting = clamp(cloud.b * .91 + normal.y * .36 + normal.x * side * .28, 0., 1.);
      float band = floor(lighting * 5. + (bayer - .5) * .65 + .5) / 5.;
      vec3 color = mix(shade, body, smoothstep(.04, .66, band));
      color = mix(color, rim, smoothstep(.59, .94, band));
      sky = mix(sky, color, mix(.5, 1., smoothstep(.012, .11, uv.y)));
    }
  }
  fragColor = vec4(sky, 1.);
}
`;
