/**
 * Low-resolution offscreen WebGL 2 Framebuffer Object (FBO) with nearest-neighbor color
 * texture and 24-bit hardware depth buffer for authentic retro 3D rasterization.
 */
export class FramebufferTarget {
  readonly fbo: WebGLFramebuffer;
  readonly colorTex: WebGLTexture;
  readonly depthRb: WebGLRenderbuffer;
  width = 1;
  height = 1;
  private readonly gl: WebGL2RenderingContext;

  constructor(gl: WebGL2RenderingContext, width: number, height: number) {
    this.gl = gl;
    const fbo = gl.createFramebuffer();
    const colorTex = gl.createTexture();
    const depthRb = gl.createRenderbuffer();
    if (!fbo || !colorTex || !depthRb) {
      throw new Error('Failed to allocate WebGL2 FBO resources');
    }
    this.fbo = fbo;
    this.colorTex = colorTex;
    this.depthRb = depthRb;

    this.resize(width, height);
  }

  resize(width: number, height: number): void {
    const w = Math.max(64, Math.floor(width));
    const h = Math.max(64, Math.floor(height));
    if (w === this.width && h === this.height && this.width > 1) return;
    this.width = w;
    this.height = h;

    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.colorTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    gl.bindRenderbuffer(gl.RENDERBUFFER, this.depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h);

    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.colorTex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depthRb);

    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (status !== gl.FRAMEBUFFER_COMPLETE) {
      throw new Error(`Incomplete low-res FBO: 0x${status.toString(16)}`);
    }
  }

  bind(): void {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.fbo);
    this.gl.viewport(0, 0, this.width, this.height);
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteFramebuffer(this.fbo);
    gl.deleteTexture(this.colorTex);
    gl.deleteRenderbuffer(this.depthRb);
  }
}
