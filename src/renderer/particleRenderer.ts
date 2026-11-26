import { PARTICLE_FRAG, PARTICLE_VERT, RIBBON_FRAG, RIBBON_VERT } from '../shaders';
import { ShaderProgram } from './shaderProgram';

/**
 * High-performance batched 3D particle & contrail-ribbon renderer.
 * Pre-allocates typed arrays on startup so zero allocations occur during combat frames.
 */
export class ParticleRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly particleShader: ShaderProgram;
  private readonly ribbonShader: ShaderProgram;

  private readonly maxParticles: number;
  private readonly pVao: WebGLVertexArrayObject;
  private readonly pQuadVbo: WebGLBuffer;
  private readonly pInstVbo: WebGLBuffer;
  private readonly pData: Float32Array; // 8 floats/particle: x, y, z, size, r, g, b, a
  private pCount = 0;

  private readonly maxRibbonVerts: number;
  private readonly rVao: WebGLVertexArrayObject;
  private readonly rVbo: WebGLBuffer;
  private readonly rData: Float32Array; // 7 floats/vert: x, y, z, r, g, b, a
  private rVertCount = 0;

  constructor(gl: WebGL2RenderingContext, maxParticles = 2400, maxRibbonVerts = 6000) {
    this.gl = gl;
    this.maxParticles = maxParticles;
    this.maxRibbonVerts = maxRibbonVerts;
    this.pData = new Float32Array(maxParticles * 8);
    this.rData = new Float32Array(maxRibbonVerts * 7);

    this.particleShader = new ShaderProgram(gl, PARTICLE_VERT, PARTICLE_FRAG, 'particle');
    this.ribbonShader = new ShaderProgram(gl, RIBBON_VERT, RIBBON_FRAG, 'ribbon');

    // Billboard quad (-0.5..0.5)
    const quad = new Float32Array([
      -0.5, -0.5, 0,
       0.5, -0.5, 0,
       0.5,  0.5, 0,
      -0.5, -0.5, 0,
       0.5,  0.5, 0,
      -0.5,  0.5, 0
    ]);

    const pVao = gl.createVertexArray();
    const pQuadVbo = gl.createBuffer();
    const pInstVbo = gl.createBuffer();
    const rVao = gl.createVertexArray();
    const rVbo = gl.createBuffer();
    if (!pVao || !pQuadVbo || !pInstVbo || !rVao || !rVbo) {
      throw new Error('Failed to create ParticleRenderer buffers');
    }
    this.pVao = pVao;
    this.pQuadVbo = pQuadVbo;
    this.pInstVbo = pInstVbo;
    this.rVao = rVao;
    this.rVbo = rVbo;

    gl.bindVertexArray(pVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, pQuadVbo);
    gl.bufferData(gl.ARRAY_BUFFER, quad, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, pInstVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.pData.byteLength, gl.DYNAMIC_DRAW);
    const pStride = 32;
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, pStride, 0);
    gl.vertexAttribDivisor(1, 1);

    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, pStride, 12);
    gl.vertexAttribDivisor(2, 1);

    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, pStride, 16);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);

    gl.bindVertexArray(rVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, rVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.rData.byteLength, gl.DYNAMIC_DRAW);
    const rStride = 28;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, rStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, rStride, 12);
    gl.bindVertexArray(null);
  }

  beginFrame(): void {
    this.pCount = 0;
    this.rVertCount = 0;
  }

  pushParticle(x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number): void {
    if (this.pCount >= this.maxParticles) return;
    const o = this.pCount * 8;
    this.pData[o] = x;
    this.pData[o + 1] = y;
    this.pData[o + 2] = z;
    this.pData[o + 3] = size;
    this.pData[o + 4] = r;
    this.pData[o + 5] = g;
    this.pData[o + 6] = b;
    this.pData[o + 7] = a;
    this.pCount++;
  }

  pushSegmentQuad(
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    halfWidth: number,
    camRightX: number,
    camRightY: number,
    camRightZ: number,
    r: number,
    g: number,
    b: number,
    a0: number,
    a1: number
  ): void {
    if (this.rVertCount + 6 > this.maxRibbonVerts) return;
    const ox = camRightX * halfWidth;
    const oy = camRightY * halfWidth;
    const oz = camRightZ * halfWidth;

    const pushV = (vx: number, vy: number, vz: number, alpha: number) => {
      const o = this.rVertCount * 7;
      this.rData[o] = vx;
      this.rData[o + 1] = vy;
      this.rData[o + 2] = vz;
      this.rData[o + 3] = r;
      this.rData[o + 4] = g;
      this.rData[o + 5] = b;
      this.rData[o + 6] = alpha;
      this.rVertCount++;
    };

    pushV(x0 - ox, y0 - oy, z0 - oz, a0);
    pushV(x0 + ox, y0 + oy, z0 + oz, a0);
    pushV(x1 + ox, y1 + oy, z1 + oz, a1);

    pushV(x0 - ox, y0 - oy, z0 - oz, a0);
    pushV(x1 + ox, y1 + oy, z1 + oz, a1);
    pushV(x1 - ox, y1 - oy, z1 - oz, a1);
  }

  render(
    viewProj: Float32Array,
    camRightX: number,
    camRightY: number,
    camRightZ: number,
    camUpX: number,
    camUpY: number,
    camUpZ: number
  ): { drawCalls: number; triangles: number; particles: number } {
    const { gl } = this;
    let drawCalls = 0;
    let triangles = 0;

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.disable(gl.CULL_FACE);

    if (this.rVertCount > 0) {
      this.ribbonShader.use();
      this.ribbonShader.setMat4('uViewProj', viewProj);
      gl.bindVertexArray(this.rVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.rVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.rData.subarray(0, this.rVertCount * 7));
      gl.drawArrays(gl.TRIANGLES, 0, this.rVertCount);
      drawCalls++;
      triangles += Math.floor(this.rVertCount / 3);
    }

    if (this.pCount > 0) {
      this.particleShader.use();
      this.particleShader.setMat4('uViewProj', viewProj);
      this.particleShader.setVec3('uCamRight', camRightX, camRightY, camRightZ);
      this.particleShader.setVec3('uCamUp', camUpX, camUpY, camUpZ);
      gl.bindVertexArray(this.pVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.pInstVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.pData.subarray(0, this.pCount * 8));
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.pCount);
      drawCalls++;
      triangles += this.pCount * 2;
    }

    gl.enable(gl.CULL_FACE);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.bindVertexArray(null);

    return { drawCalls, triangles, particles: this.pCount };
  }

  dispose(): void {
    const { gl } = this;
    this.particleShader.dispose();
    this.ribbonShader.dispose();
    gl.deleteVertexArray(this.pVao);
    gl.deleteBuffer(this.pQuadVbo);
    gl.deleteBuffer(this.pInstVbo);
    gl.deleteVertexArray(this.rVao);
    gl.deleteBuffer(this.rVbo);
  }
}
