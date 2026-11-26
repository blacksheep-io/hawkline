/**
 * Geometry upload & VAO management for static meshes and GPU-instanced batches.
 * Interleaved vertex format (10 floats / 40 bytes per vertex):
 *   [px, py, pz, nx, ny, nz, r, g, b, aoOrEmissive]
 */
export interface MeshGeometryData {
  vertices: Float32Array;
  indices: Uint16Array | Uint32Array;
  boundingRadius: number;
}

export class MeshBuffer {
  readonly vao: WebGLVertexArrayObject;
  readonly vbo: WebGLBuffer;
  readonly ibo: WebGLBuffer;
  readonly indexCount: number;
  readonly indexType: number;
  readonly triangleCount: number;
  readonly boundingRadius: number;
  private readonly gl: WebGL2RenderingContext;

  constructor(gl: WebGL2RenderingContext, data: MeshGeometryData) {
    this.gl = gl;
    this.indexCount = data.indices.length;
    this.triangleCount = Math.floor(this.indexCount / 3);
    this.boundingRadius = data.boundingRadius;
    this.indexType = data.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    if (!vao || !vbo || !ibo) throw new Error('Failed to create MeshBuffer GPU objects');
    this.vao = vao;
    this.vbo = vbo;
    this.ibo = ibo;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.vertices, gl.STATIC_DRAW);

    const stride = 40;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, stride, 24);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
  }

  draw(): void {
    const { gl } = this;
    gl.bindVertexArray(this.vao);
    gl.drawElements(gl.TRIANGLES, this.indexCount, this.indexType, 0);
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.vbo);
    gl.deleteBuffer(this.ibo);
  }
}

/**
 * GPU-instanced wrapper around a base MeshGeometryData.
 * Per-instance data: 20 floats (mat4 = 16 floats + rgba tint = 4 floats).
 */
export class InstancedMeshBatch {
  readonly vao: WebGLVertexArrayObject;
  readonly vbo: WebGLBuffer;
  readonly ibo: WebGLBuffer;
  readonly instanceVbo: WebGLBuffer;
  readonly indexCount: number;
  readonly indexType: number;
  readonly triangleCount: number;
  readonly maxInstances: number;
  readonly instanceData: Float32Array;
  instanceCount = 0;
  private readonly gl: WebGL2RenderingContext;

  constructor(gl: WebGL2RenderingContext, data: MeshGeometryData, maxInstances: number) {
    this.gl = gl;
    this.maxInstances = maxInstances;
    this.instanceData = new Float32Array(maxInstances * 20);
    this.indexCount = data.indices.length;
    this.triangleCount = Math.floor(this.indexCount / 3);
    this.indexType = data.indices instanceof Uint32Array ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT;

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    const ibo = gl.createBuffer();
    const instanceVbo = gl.createBuffer();
    if (!vao || !vbo || !ibo || !instanceVbo) throw new Error('Failed to create InstancedMeshBatch');
    this.vao = vao;
    this.vbo = vbo;
    this.ibo = ibo;
    this.instanceVbo = instanceVbo;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, data.vertices, gl.STATIC_DRAW);
    const vStride = 40;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, vStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, vStride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, vStride, 24);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, data.indices, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, instanceVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.instanceData.byteLength, gl.DYNAMIC_DRAW);
    const iStride = 80; // 20 floats * 4 bytes
    for (let col = 0; col < 4; col++) {
      const loc = 3 + col;
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 4, gl.FLOAT, false, iStride, col * 16);
      gl.vertexAttribDivisor(loc, 1);
    }
    gl.enableVertexAttribArray(7);
    gl.vertexAttribPointer(7, 4, gl.FLOAT, false, iStride, 64);
    gl.vertexAttribDivisor(7, 1);

    gl.bindVertexArray(null);
  }

  clear(): void {
    this.instanceCount = 0;
  }

  pushMatrix(mat: Float32Array, r = 0, g = 0, b = 0, tintBlend = 0): void {
    if (this.instanceCount >= this.maxInstances) return;
    const base = this.instanceCount * 20;
    this.instanceData.set(mat, base);
    this.instanceData[base + 16] = r;
    this.instanceData[base + 17] = g;
    this.instanceData[base + 18] = b;
    this.instanceData[base + 19] = tintBlend;
    this.instanceCount++;
  }

  draw(): number {
    if (this.instanceCount === 0) return 0;
    const { gl } = this;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.instanceData.subarray(0, this.instanceCount * 20));
    gl.drawElementsInstanced(gl.TRIANGLES, this.indexCount, this.indexType, 0, this.instanceCount);
    return this.triangleCount * this.instanceCount;
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteVertexArray(this.vao);
    gl.deleteBuffer(this.vbo);
    gl.deleteBuffer(this.ibo);
    gl.deleteBuffer(this.instanceVbo);
  }
}
