export const SKY_VERT = `#version 300 es
precision highp float;

const vec2 QUAD[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);

out vec2 vNdc;

void main() {
  vNdc = QUAD[gl_VertexID];
  gl_Position = vec4(vNdc, 0.9999, 1.0);
}
`;

export const SKY_FRAG = `#version 300 es
precision highp float;

in vec2 vNdc;
out vec4 fragColor;

uniform vec3 uCamPos;
uniform vec3 uCamForward;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform float uTanHalfFov;
uniform float uAspect;
uniform float uTime;
uniform int uWeather; // 0 = Daylight Harbor, 1 = Amber Dusk, 2 = Storm Front
uniform vec3 uSunDir;
uniform vec3 uHorizonColor;

float bayer4x4(ivec2 p) {
  int x = p.x & 3;
  int y = p.y & 3;
  int idx = x + y * 4;
  const float M[16] = float[16](
     0.0,  8.0,  2.0, 10.0,
    12.0,  4.0, 14.0,  6.0,
     3.0, 11.0,  1.0,  9.0,
    15.0,  7.0, 13.0,  5.0
  );
  return M[idx] / 16.0;
}

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float cloudFbm(vec2 p) {
  float s = 0.0;
  float a = 0.52;
  for (int i = 0; i < 4; i++) {
    s += vnoise(p) * a;
    p = p * 2.06 + vec2(17.3, 9.7);
    a *= 0.5;
  }
  return s;
}

void main() {
  vec3 ray = normalize(
    uCamForward +
    uCamRight * (vNdc.x * uAspect * uTanHalfFov) +
    uCamUp    * (vNdc.y * uTanHalfFov)
  );

  float dither = bayer4x4(ivec2(gl_FragCoord.xy));
  float elev = clamp(ray.y, -0.25, 1.0);

  // Palette per weather preset
  vec3 zenith;
  vec3 midSky;
  vec3 horizon = uHorizonColor;
  vec3 cloudLight;
  vec3 cloudMid;
  vec3 cloudShadow;
  vec3 sunColor;
  float cloudCover;

  if (uWeather == 1) {
    // Amber Dusk
    zenith = vec3(0.08, 0.13, 0.30);
    midSky = vec3(0.24, 0.25, 0.44);
    cloudLight = vec3(0.98, 0.72, 0.46);
    cloudMid = vec3(0.55, 0.44, 0.56);
    cloudShadow = vec3(0.22, 0.21, 0.35);
    sunColor = vec3(1.0, 0.74, 0.34);
    cloudCover = 0.52;
  } else if (uWeather == 2) {
    // Storm Front
    zenith = vec3(0.09, 0.14, 0.23);
    midSky = vec3(0.21, 0.28, 0.39);
    cloudLight = vec3(0.68, 0.74, 0.83);
    cloudMid = vec3(0.42, 0.48, 0.58);
    cloudShadow = vec3(0.20, 0.24, 0.33);
    sunColor = vec3(0.88, 0.90, 0.94);
    cloudCover = 0.44;
  } else {
    // Daylight Harbor
    zenith = vec3(0.14, 0.37, 0.74);
    midSky = vec3(0.36, 0.62, 0.90);
    cloudLight = vec3(0.96, 0.98, 1.00);
    cloudMid = vec3(0.75, 0.82, 0.91);
    cloudShadow = vec3(0.51, 0.59, 0.73);
    sunColor = vec3(1.0, 0.94, 0.76);
    cloudCover = 0.54;
  }

  // Banded sky gradient with Bayer ordered dithering
  float grad = pow(clamp(max(elev, 0.0), 0.0, 1.0), 0.72);
  float bandPos = grad * 5.0 + (dither - 0.5) * 0.85;
  float band = floor(clamp(bandPos, 0.0, 4.99)) / 4.0;
  vec3 skyCol = band < 0.5
    ? mix(horizon, midSky, band * 2.0)
    : mix(midSky, zenith, (band - 0.5) * 2.0);

  // Distant atmospheric mountain silhouettes near horizon (ray.y in [0.002 .. 0.07])
  if (ray.y > -0.02 && ray.y < 0.085) {
    float az = atan(ray.x, -ray.z);
    float ridge = 0.022 + 0.028 * vnoise(vec2(az * 7.0 + 3.1, 1.2)) + 0.015 * vnoise(vec2(az * 19.0, 4.7));
    if (ray.y < ridge) {
      float mShade = smoothstep(0.0, ridge, ray.y);
      vec3 mCol = mix(horizon * 0.86, horizon * 1.06, mShade);
      skyCol = mix(skyCol, mCol, 0.75);
    }
  }

  // Sun disc + atmospheric halo
  float sunDot = max(dot(ray, normalize(uSunDir)), 0.0);
  if (sunDot > 0.9965) {
    skyCol = sunColor;
  } else if (sunDot > 0.92) {
    float halo = pow((sunDot - 0.92) / 0.0765, 2.0);
    if (halo + (dither - 0.5) * 0.35 > 0.45) {
      skyCol = mix(skyCol, sunColor, 0.45);
    }
  }

  // Procedural layered cloud deck above horizon
  if (ray.y > 0.018) {
    float cloudAlt = 880.0;
    float t = max(0.0, (cloudAlt - uCamPos.y) / max(0.025, ray.y));
    vec2 uv = (uCamPos.xz + ray.xz * min(t, 18000.0)) * 0.00055 + vec2(uTime * 0.008, uTime * 0.003);
    float n = cloudFbm(uv);
    float nDetail = cloudFbm(uv * 2.4 + vec2(4.1, -2.9));
    float density = n * 0.75 + nDetail * 0.25;

    // Fade cloud strength near horizon haze
    float horizonFade = smoothstep(0.02, 0.14, ray.y);
    float dThresh = cloudCover + (dither - 0.5) * 0.11;

    if (density > dThresh && horizonFade > 0.05) {
      // Sunlit directional cloud shading
      float sunOffset = cloudFbm(uv - normalize(uSunDir.xz) * 0.08);
      float lightFactor = (density - sunOffset) * 3.5 + (dither - 0.5) * 0.22;
      vec3 cCol = cloudMid;
      if (lightFactor > 0.14) cCol = cloudLight;
      else if (lightFactor < -0.10) cCol = cloudShadow;

      float blend = smoothstep(0.02, 0.22, ray.y);
      skyCol = mix(skyCol, cCol, blend);
    }
  }

  fragColor = vec4(skyCol, 1.0);
}
`;
