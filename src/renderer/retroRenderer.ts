import {
  extractFrustumPlanes,
  type FrustumPlane,
  isSphereInFrustum,
  type Vec3
} from '../math';
import {
  MESH_FRAG,
  MESH_INSTANCED_VERT,
  MESH_VERT,
  OCEAN_FRAG,
  OCEAN_VERT,
  POST_FRAG,
  POST_VERT,
  SKY_FRAG,
  SKY_VERT
} from '../shaders';
import { FramebufferTarget } from './framebuffer';
import { InstancedMeshBatch, MeshBuffer, type MeshGeometryData } from './meshBuffer';
import { ParticleRenderer } from './particleRenderer';
import { ShaderProgram } from './shaderProgram';

export type QualityPreset = 'auto' | 'high' | 'low';
export type WeatherPreset = 0 | 1 | 2; // 0 = Daylight Harbor, 1 = Amber Dusk, 2 = Storm Front

export interface RenderStats {
  fps: number;
  cpuFrameMs: number;
  gpuFrameMs: number | null;
  drawCalls: number;
  triangles: number;
  particles: number;
  culledMeshes: number;
  lowResW: number;
  lowResH: number;
  effectiveScale: number;
}

export interface CameraFrameParams {
  pos: Vec3;
  forward: Vec3;
  right: Vec3;
  up: Vec3;
  tanHalfFov: number;
  aspect: number;
  viewProj: Float32Array;
}

export interface WeatherLighting {
  sunDir: [number, number, number];
  sunColor: [number, number, number];
  ambientSky: [number, number, number];
  ambientGround: [number, number, number];
  horizonColor: [number, number, number];
  fogStart: number;
  fogEnd: number;
}

const WEATHER_PROFILES: Record<WeatherPreset, WeatherLighting> = {
  0: {
    // Daylight Harbor
    sunDir: [0.58, 0.62, -0.53],
    sunColor: [1.0, 0.96, 0.88],
    ambientSky: [0.58, 0.74, 0.96],
    ambientGround: [0.16, 0.30, 0.44],
    horizonColor: [0.76, 0.87, 0.98],
    fogStart: 1650,
    fogEnd: 8200
  },
  1: {
    // Amber Dusk
    sunDir: [-0.62, 0.28, -0.73],
    sunColor: [1.0, 0.72, 0.44],
    ambientSky: [0.46, 0.43, 0.64],
    ambientGround: [0.18, 0.16, 0.26],
    horizonColor: [0.76, 0.56, 0.48],
    fogStart: 1450,
    fogEnd: 7600
  },
  2: {
    // Storm Front
    sunDir: [0.32, 0.72, -0.61],
    sunColor: [0.80, 0.86, 0.94],
    ambientSky: [0.44, 0.52, 0.64],
    ambientGround: [0.12, 0.18, 0.28],
    horizonColor: [0.48, 0.56, 0.68],
    fogStart: 1150,
    fogEnd: 6200
  }
};

/**
 * Purpose-built WebGL 2 retro graphics engine for HAWKLINE.
 * Renders sky, GPU-shaded coastal ocean, terrain, voxel aircraft/structures,
 * instanced batches, and particle/contrail ribbons into an offscreen low-res FBO,
 * then applies nearest-neighbor upscaling + Bayer ordered dithering + quantization.
 */
export class RetroRenderer {
  readonly gl: WebGL2RenderingContext;
  readonly canvas: HTMLCanvasElement;
  readonly particles: ParticleRenderer;

  private readonly skyShader: ShaderProgram;
  private readonly oceanShader: ShaderProgram;
  private readonly meshShader: ShaderProgram;
  private readonly instancedShader: ShaderProgram;
  private readonly postShader: ShaderProgram;

  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly oceanVao: WebGLVertexArrayObject;
  private readonly oceanVbo: WebGLBuffer;
  private readonly oceanIbo: WebGLBuffer;
  private readonly oceanIndexCount: number;

  private terrainMapTex: WebGLTexture;
  private worldHalfSize = 4800;

  private fbo: FramebufferTarget;
  private quality: QualityPreset = 'auto';
  private adaptiveTargetH = 270;
  private rollingFrameMs = 16.0;

  private weather: WeatherPreset = 0;
  private readonly frustumPlanes: FrustumPlane[] = [];

  // Optional WebGL2 GPU timer extension
  private readonly timerExt: { TIME_ELAPSED_EXT: number } | null;
  private activeTimerQuery: WebGLQuery | null = null;
  private pendingTimerQuery: WebGLQuery | null = null;
  private lastGpuMs: number | null = null;

  private fpsAccum = 0;
  private fpsFrames = 0;
  private currentFps = 60;

  readonly stats: RenderStats = {
    fps: 60,
    cpuFrameMs: 0,
    gpuFrameMs: null,
    drawCalls: 0,
    triangles: 0,
    particles: 0,
    culledMeshes: 0,
    lowResW: 480,
    lowResH: 270,
    effectiveScale: 1
  };

  private contextLost = false;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: true,
      powerPreference: 'high-performance'
    });
    if (!gl) {
      throw new Error('WebGL 2 is required but unavailable in this browser.');
    }
    this.gl = gl;

    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.contextLost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
    });

    this.timerExt = gl.getExtension('EXT_disjoint_timer_query_webgl2') as { TIME_ELAPSED_EXT: number } | null;

    this.skyShader = new ShaderProgram(gl, SKY_VERT, SKY_FRAG, 'sky');
    this.oceanShader = new ShaderProgram(gl, OCEAN_VERT, OCEAN_FRAG, 'ocean');
    this.meshShader = new ShaderProgram(gl, MESH_VERT, MESH_FRAG, 'mesh');
    this.instancedShader = new ShaderProgram(gl, MESH_INSTANCED_VERT, MESH_FRAG, 'meshInstanced');
    this.postShader = new ShaderProgram(gl, POST_VERT, POST_FRAG, 'post');

    const emptyVao = gl.createVertexArray();
    if (!emptyVao) throw new Error('Failed to create fullscreen VAO');
    this.emptyVao = emptyVao;

    // Create adaptive ocean grid around camera [-1 .. 1] scaled out to 10 km
    const gridN = 64;
    const verts: number[] = [];
    const idx: number[] = [];
    for (let z = 0; z <= gridN; z++) {
      for (let x = 0; x <= gridN; x++) {
        // Non-linear radial distribution: dense near camera, wide toward horizon
        const ux = (x / gridN) * 2 - 1;
        const uz = (z / gridN) * 2 - 1;
        const sx = Math.sign(ux) * Math.pow(Math.abs(ux), 1.75);
        const sz = Math.sign(uz) * Math.pow(Math.abs(uz), 1.75);
        verts.push(sx, sz);
      }
    }
    for (let z = 0; z < gridN; z++) {
      for (let x = 0; x < gridN; x++) {
        const a = z * (gridN + 1) + x;
        const b = a + 1;
        const c = a + (gridN + 1);
        const d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    this.oceanIndexCount = idx.length;

    const oceanVao = gl.createVertexArray();
    const oceanVbo = gl.createBuffer();
    const oceanIbo = gl.createBuffer();
    if (!oceanVao || !oceanVbo || !oceanIbo) throw new Error('Failed to create ocean mesh');
    this.oceanVao = oceanVao;
    this.oceanVbo = oceanVbo;
    this.oceanIbo = oceanIbo;

    gl.bindVertexArray(oceanVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, oceanVbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, oceanIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    // Default 1x1 terrain map texture until world uploads real 512x512 map
    const tex = gl.createTexture();
    if (!tex) throw new Error('Failed to create terrain map texture');
    this.terrainMapTex = tex;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array([0]));

    this.fbo = new FramebufferTarget(gl, 480, 270);
    this.particles = new ParticleRenderer(gl);

    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
  }

  uploadTerrainCoastalMap(size: number, worldHalfSize: number, bytes: Uint8Array): void {
    const { gl } = this;
    this.worldHalfSize = worldHalfSize;
    gl.bindTexture(gl.TEXTURE_2D, this.terrainMapTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, bytes);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  createMesh(data: MeshGeometryData): MeshBuffer {
    return new MeshBuffer(this.gl, data);
  }

  createInstancedBatch(data: MeshGeometryData, maxInstances: number): InstancedMeshBatch {
    return new InstancedMeshBatch(this.gl, data, maxInstances);
  }

  setQuality(q: QualityPreset): void {
    this.quality = q;
  }

  setWeather(w: WeatherPreset): void {
    this.weather = w;
  }

  getWeatherLighting(): WeatherLighting {
    return WEATHER_PROFILES[this.weather];
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const displayW = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const displayH = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== displayW || this.canvas.height !== displayH) {
      this.canvas.width = displayW;
      this.canvas.height = displayH;
    }

    const cssW = Math.max(1, this.canvas.clientWidth || window.innerWidth);
    const cssH = Math.max(1, this.canvas.clientHeight || window.innerHeight);
    const aspect = cssW / cssH;

    let targetShortOrH = 260;
    if (this.quality === 'low') {
      targetShortOrH = 195;
    } else if (this.quality === 'high') {
      targetShortOrH = 315;
    } else {
      targetShortOrH = Math.round(this.adaptiveTargetH);
    }

    // Keep portrait mobile crisp without starving horizontal FOV
    const lowH = aspect < 1 ? Math.round(targetShortOrH * 1.15) : targetShortOrH;
    const lowW = Math.max(96, Math.round(lowH * aspect));
    this.fbo.resize(lowW, lowH);
    this.stats.lowResW = this.fbo.width;
    this.stats.lowResH = this.fbo.height;
    this.stats.effectiveScale = Number((this.fbo.height / cssH).toFixed(2));
  }

  beginScene(
    cam: CameraFrameParams,
    timeSec: number,
    carrierPos: Vec3,
    carrierYaw: number
  ): boolean {
    if (this.contextLost) return false;
    this.resize();
    const { gl } = this;

    // Read previous frame's GPU timer query if ready
    if (this.timerExt && this.pendingTimerQuery) {
      const available = gl.getQueryParameter(this.pendingTimerQuery, gl.QUERY_RESULT_AVAILABLE);
      const disjoint = gl.getParameter((this.timerExt as unknown as { GPU_DISJOINT_EXT: number }).GPU_DISJOINT_EXT ?? 0x8fbb);
      if (available) {
        if (!disjoint) {
          const ns = gl.getQueryParameter(this.pendingTimerQuery, gl.QUERY_RESULT) as number;
          this.lastGpuMs = ns / 1e6;
        }
        gl.deleteQuery(this.pendingTimerQuery);
        this.pendingTimerQuery = null;
      }
    }
    if (this.timerExt && !this.pendingTimerQuery) {
      this.activeTimerQuery = gl.createQuery();
      if (this.activeTimerQuery) {
        gl.beginQuery(this.timerExt.TIME_ELAPSED_EXT, this.activeTimerQuery);
      }
    }

    this.stats.drawCalls = 0;
    this.stats.triangles = 0;
    this.stats.culledMeshes = 0;
    this.particles.beginFrame();

    extractFrustumPlanes(cam.viewProj, this.frustumPlanes);

    this.fbo.bind();
    gl.clearColor(0, 0, 0, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    const light = WEATHER_PROFILES[this.weather];

    // 1. Sky pass (no depth write)
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    this.skyShader.use();
    this.skyShader.setVec3('uCamPos', cam.pos.x, cam.pos.y, cam.pos.z);
    this.skyShader.setVec3('uCamForward', cam.forward.x, cam.forward.y, cam.forward.z);
    this.skyShader.setVec3('uCamRight', cam.right.x, cam.right.y, cam.right.z);
    this.skyShader.setVec3('uCamUp', cam.up.x, cam.up.y, cam.up.z);
    this.skyShader.setFloat('uTanHalfFov', cam.tanHalfFov);
    this.skyShader.setFloat('uAspect', cam.aspect);
    this.skyShader.setFloat('uTime', timeSec);
    this.skyShader.setInt('uWeather', this.weather);
    this.skyShader.setVec3('uSunDir', light.sunDir[0], light.sunDir[1], light.sunDir[2]);
    this.skyShader.setVec3('uHorizonColor', light.horizonColor[0], light.horizonColor[1], light.horizonColor[2]);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.stats.drawCalls++;
    this.stats.triangles += 1;

    // 2. Ocean surface pass
    gl.enable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    this.oceanShader.use();
    this.oceanShader.setMat4('uViewProj', cam.viewProj);
    const snap = 40;
    const cx = Math.floor(cam.pos.x / snap) * snap;
    const cz = Math.floor(cam.pos.z / snap) * snap;
    this.oceanShader.setVec2('uCenterXZ', cx, cz);
    this.oceanShader.setFloat('uScale', 10500);
    this.oceanShader.setVec3('uCamPos', cam.pos.x, cam.pos.y, cam.pos.z);
    this.oceanShader.setVec3('uSunDir', light.sunDir[0], light.sunDir[1], light.sunDir[2]);
    this.oceanShader.setVec3('uHorizonColor', light.horizonColor[0], light.horizonColor[1], light.horizonColor[2]);
    this.oceanShader.setFloat('uTime', timeSec);
    this.oceanShader.setFloat('uWorldHalfSize', this.worldHalfSize);
    this.oceanShader.setInt('uWeather', this.weather);
    this.oceanShader.setVec3('uCarrierPos', carrierPos.x, carrierPos.y, carrierPos.z);
    this.oceanShader.setVec2('uCarrierFwdXZ', Math.sin(carrierYaw), -Math.cos(carrierYaw));

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.terrainMapTex);
    this.oceanShader.setInt('uTerrainMap', 0);

    gl.bindVertexArray(this.oceanVao);
    gl.drawElements(gl.TRIANGLES, this.oceanIndexCount, gl.UNSIGNED_SHORT, 0);
    this.stats.drawCalls++;
    this.stats.triangles += Math.floor(this.oceanIndexCount / 3);
    gl.enable(gl.CULL_FACE);

    // Prepare standard mesh shader uniforms once for the frame
    this.meshShader.use();
    this.meshShader.setMat4('uViewProj', cam.viewProj);
    this.meshShader.setVec3('uCamPos', cam.pos.x, cam.pos.y, cam.pos.z);
    this.meshShader.setVec3('uSunDir', light.sunDir[0], light.sunDir[1], light.sunDir[2]);
    this.meshShader.setVec3('uSunColor', light.sunColor[0], light.sunColor[1], light.sunColor[2]);
    this.meshShader.setVec3('uAmbientSky', light.ambientSky[0], light.ambientSky[1], light.ambientSky[2]);
    this.meshShader.setVec3('uAmbientGround', light.ambientGround[0], light.ambientGround[1], light.ambientGround[2]);
    this.meshShader.setVec3('uHorizonColor', light.horizonColor[0], light.horizonColor[1], light.horizonColor[2]);
    this.meshShader.setFloat('uFogStart', light.fogStart);
    this.meshShader.setFloat('uFogEnd', light.fogEnd);
    this.meshShader.setFloat('uHitFlash', 0);
    this.meshShader.setVec3('uShieldTint', 0.2, 0.85, 1.0);
    this.meshShader.setFloat('uShieldAmount', 0);

    return true;
  }

  isSphereVisible(x: number, y: number, z: number, radius: number): boolean {
    return isSphereInFrustum(this.frustumPlanes, x, y, z, radius);
  }

  drawMesh(
    mesh: MeshBuffer,
    modelMatrix: Float32Array,
    center?: Vec3,
    radiusOverride?: number,
    hitFlash = 0,
    shieldAmount = 0,
    disableCull = false
  ): void {
    if (center) {
      const r = radiusOverride ?? mesh.boundingRadius;
      if (!isSphereInFrustum(this.frustumPlanes, center.x, center.y, center.z, r)) {
        this.stats.culledMeshes++;
        return;
      }
    }
    const { gl } = this;
    if (disableCull) gl.disable(gl.CULL_FACE);
    this.meshShader.setMat4('uModel', modelMatrix);
    this.meshShader.setFloat('uHitFlash', hitFlash);
    this.meshShader.setFloat('uShieldAmount', shieldAmount);
    mesh.draw();
    if (disableCull) gl.enable(gl.CULL_FACE);
    this.stats.drawCalls++;
    this.stats.triangles += mesh.triangleCount;
  }

  prepareInstancedPass(viewProj: Float32Array): void {
    const light = WEATHER_PROFILES[this.weather];
    this.instancedShader.use();
    this.instancedShader.setMat4('uViewProj', viewProj);
    this.instancedShader.setVec3('uCamPos', 0, 0, 0);
    this.instancedShader.setVec3('uSunDir', light.sunDir[0], light.sunDir[1], light.sunDir[2]);
    this.instancedShader.setVec3('uSunColor', light.sunColor[0], light.sunColor[1], light.sunColor[2]);
    this.instancedShader.setVec3('uAmbientSky', light.ambientSky[0], light.ambientSky[1], light.ambientSky[2]);
    this.instancedShader.setVec3('uAmbientGround', light.ambientGround[0], light.ambientGround[1], light.ambientGround[2]);
    this.instancedShader.setVec3('uHorizonColor', light.horizonColor[0], light.horizonColor[1], light.horizonColor[2]);
    this.instancedShader.setFloat('uFogStart', light.fogStart);
    this.instancedShader.setFloat('uFogEnd', light.fogEnd);
    this.instancedShader.setFloat('uHitFlash', 0);
    this.instancedShader.setVec3('uShieldTint', 0.2, 0.85, 1.0);
    this.instancedShader.setFloat('uShieldAmount', 0);
  }

  drawInstancedBatch(batch: InstancedMeshBatch, camPos: Vec3): void {
    if (batch.instanceCount === 0) return;
    this.instancedShader.setVec3('uCamPos', camPos.x, camPos.y, camPos.z);
    const tris = batch.draw();
    if (tris > 0) {
      this.stats.drawCalls++;
      this.stats.triangles += tris;
    }
  }

  endScene(
    cam: CameraFrameParams,
    damageVignette: number,
    counterPulse: number,
    frameCpuMs: number,
    deltaSec: number
  ): void {
    if (this.contextLost) return;
    const { gl } = this;

    // 3. Particle & contrail ribbon pass into low-res FBO
    const pStats = this.particles.render(
      cam.viewProj,
      cam.right.x,
      cam.right.y,
      cam.right.z,
      cam.up.x,
      cam.up.y,
      cam.up.z
    );
    this.stats.drawCalls += pStats.drawCalls;
    this.stats.triangles += pStats.triangles;
    this.stats.particles = pStats.particles;

    // 4. Retro post-processing pass onto default screen framebuffer
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);

    this.postShader.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fbo.colorTex);
    this.postShader.setInt('uSceneTex', 0);
    this.postShader.setVec2('uLowRes', this.fbo.width, this.fbo.height);
    this.postShader.setFloat('uQuantSteps', this.quality === 'low' ? 18.0 : 28.0);
    this.postShader.setFloat('uDitherStrength', 0.85);
    this.postShader.setFloat('uDamageVignette', damageVignette);
    this.postShader.setFloat('uCounterPulse', counterPulse);

    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.stats.drawCalls++;
    this.stats.triangles += 1;

    gl.enable(gl.CULL_FACE);
    gl.enable(gl.DEPTH_TEST);
    gl.bindVertexArray(null);

    if (this.timerExt && this.activeTimerQuery) {
      gl.endQuery(this.timerExt.TIME_ELAPSED_EXT);
      this.pendingTimerQuery = this.activeTimerQuery;
      this.activeTimerQuery = null;
    }

    // Performance & adaptive resolution telemetry
    this.stats.cpuFrameMs = Number(frameCpuMs.toFixed(2));
    this.stats.gpuFrameMs = this.lastGpuMs !== null ? Number(this.lastGpuMs.toFixed(2)) : null;

    this.fpsAccum += deltaSec;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.5) {
      this.currentFps = Math.round(this.fpsFrames / this.fpsAccum);
      this.stats.fps = this.currentFps;
      this.fpsAccum = 0;
      this.fpsFrames = 0;
    }

    this.rollingFrameMs = this.rollingFrameMs * 0.9 + (deltaSec * 1000) * 0.1;
    if (this.quality === 'auto') {
      if (this.rollingFrameMs > 20.5 && this.adaptiveTargetH > 180) {
        this.adaptiveTargetH = Math.max(180, this.adaptiveTargetH - 4);
      } else if (this.rollingFrameMs < 14.0 && this.adaptiveTargetH < 310) {
        this.adaptiveTargetH = Math.min(310, this.adaptiveTargetH + 1);
      }
    }
  }

  dispose(): void {
    const { gl } = this;
    this.skyShader.dispose();
    this.oceanShader.dispose();
    this.meshShader.dispose();
    this.instancedShader.dispose();
    this.postShader.dispose();
    this.particles.dispose();
    this.fbo.dispose();
    gl.deleteVertexArray(this.emptyVao);
    gl.deleteVertexArray(this.oceanVao);
    gl.deleteBuffer(this.oceanVbo);
    gl.deleteBuffer(this.oceanIbo);
    gl.deleteTexture(this.terrainMapTex);
  }
}
