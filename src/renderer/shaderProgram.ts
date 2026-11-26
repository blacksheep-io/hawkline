/**
 * WebGL 2 shader compilation, program linking, and uniform location cache.
 */
export class ShaderProgram {
  readonly program: WebGLProgram;
  private readonly gl: WebGL2RenderingContext;
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>();

  constructor(gl: WebGL2RenderingContext, vertSource: string, fragSource: string, label = 'shader') {
    this.gl = gl;
    const vs = this.compile(gl.VERTEX_SHADER, vertSource, `${label}:vert`);
    const fs = this.compile(gl.FRAGMENT_SHADER, fragSource, `${label}:frag`);

    const prog = gl.createProgram();
    if (!prog) {
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      throw new Error(`Failed to create WebGLProgram for ${label}`);
    }
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog) || 'Unknown link error';
      gl.deleteProgram(prog);
      throw new Error(`Shader link failed (${label}): ${log}`);
    }
    this.program = prog;
  }

  private compile(type: number, source: string, label: string): WebGLShader {
    const { gl } = this;
    const shader = gl.createShader(type);
    if (!shader) throw new Error(`Failed to create shader object (${label})`);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) || 'Unknown compile error';
      gl.deleteShader(shader);
      throw new Error(`Shader compile failed (${label}): ${log}`);
    }
    return shader;
  }

  use(): void {
    this.gl.useProgram(this.program);
  }

  loc(name: string): WebGLUniformLocation | null {
    let l = this.uniforms.get(name);
    if (l === undefined) {
      l = this.gl.getUniformLocation(this.program, name);
      this.uniforms.set(name, l);
    }
    return l;
  }

  setInt(name: string, v: number): void {
    const l = this.loc(name);
    if (l !== null) this.gl.uniform1i(l, v);
  }

  setFloat(name: string, v: number): void {
    const l = this.loc(name);
    if (l !== null) this.gl.uniform1f(l, v);
  }

  setVec2(name: string, x: number, y: number): void {
    const l = this.loc(name);
    if (l !== null) this.gl.uniform2f(l, x, y);
  }

  setVec3(name: string, x: number, y: number, z: number): void {
    const l = this.loc(name);
    if (l !== null) this.gl.uniform3f(l, x, y, z);
  }

  setMat4(name: string, m: Float32Array): void {
    const l = this.loc(name);
    if (l !== null) this.gl.uniformMatrix4fv(l, false, m);
  }

  dispose(): void {
    this.gl.deleteProgram(this.program);
    this.uniforms.clear();
  }
}
