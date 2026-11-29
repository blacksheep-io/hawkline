import {
  BufferAttribute, BufferGeometry, GLSL3, LessDepth, Mesh, NearestFilter,
  PerspectiveCamera, RawShaderMaterial, Scene, Vector2, Vector3, WebGLRenderer, WebGLRenderTarget
} from 'three';
import { MESH_FRAG, MESH_VERT, POST_FRAG, POST_VERT } from '../shaders';
import { createFlightPalette } from './flightPalette';
import type { MeshBuffer } from './meshBuffer';
import type { CameraFrameParams, WeatherLighting } from './retroRenderer';

// Three supplies the GLSL3 version line when compiling a RawShaderMaterial.
const shaderBody = (source: string) => source.replace(/^#version 300 es\s*/, '');

/** The world, native water/sky and particles all draw into the same color and depth buffers. */
export class PixelScene {
  readonly target = new WebGLRenderTarget(480, 270, {
    minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false, samples: 0
  });
  private readonly inkTarget = new WebGLRenderTarget(480, 270, {
    minFilter: NearestFilter, magFilter: NearestFilter, depthBuffer: false, generateMipmaps: false, samples: 0
  });
  private readonly renderer: WebGLRenderer;
  private readonly world = new Scene();
  private readonly camera = new PerspectiveCamera();
  private readonly aircraftLight = {
    uCamPos: { value: new Vector3() },
    uSunDir: { value: new Vector3() },
    uSunColor: { value: new Vector3() },
    uAmbientSky: { value: new Vector3() },
    uAmbientGround: { value: new Vector3() },
    uHorizonColor: { value: new Vector3() },
    uFogStart: { value: 0 }, uFogEnd: { value: 0 },
    uHitFlash: { value: 0 }, uShieldAmount: { value: 0 },
    uShieldTint: { value: new Vector3(0.2, 0.85, 1) }
  };
  private readonly material = new RawShaderMaterial({
    name: 'Painted aircraft and islands',
    glslVersion: GLSL3, uniforms: this.aircraftLight,
    vertexShader: shaderBody(MESH_VERT), fragmentShader: shaderBody(MESH_FRAG)
  });
  private readonly screen = new Scene();
  private readonly palette = createFlightPalette();
  private readonly post = new RawShaderMaterial({
    name: 'Pixel palette',
    glslVersion: GLSL3, depthTest: false, depthWrite: false,
    vertexShader: shaderBody(POST_VERT), fragmentShader: shaderBody(POST_FRAG),
    uniforms: {
      uSceneTex: { value: this.target.texture }, uLowRes: { value: new Vector2() },
      uPaletteMap: { value: this.palette.lookup }, uSwatches: { value: this.palette.swatches },
      uDamageVignette: { value: 0 }, uCounterPulse: { value: 0 }
    }
  });
  private readonly triangle = new BufferGeometry();
  private readonly shadowMaterial = new RawShaderMaterial({
    name: 'Flight deck contact shadow', glslVersion: GLSL3,
    transparent: true, depthFunc: LessDepth, depthWrite: true,
    uniforms: { deckY: {value: 0}, sun: this.aircraftLight.uSunDir },
    vertexShader: `precision highp float;
      in vec3 position;
      uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
      uniform vec3 sun;
      uniform float deckY;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.);
        world.xz -= sun.xz * max(0., world.y - deckY) / max(.35, sun.y);
        world.y = deckY + .045;
        gl_Position = projectionMatrix * viewMatrix * world;
      }`,
    fragmentShader: `precision highp float;
      out vec4 fragColor;
      void main() { fragColor = vec4(.035, .048, .12, .52); }`
  });
  private shadow?: Mesh<MeshBuffer, RawShaderMaterial>;
  private readonly nodes: Mesh<MeshBuffer, RawShaderMaterial>[] = [];
  private visibleCount = 0;

  constructor(canvas: HTMLCanvasElement, context: WebGL2RenderingContext) {
    this.renderer = new WebGLRenderer({ canvas, context, antialias: false, alpha: false });
    this.renderer.autoClear = false;
    this.renderer.sortObjects = false;
    this.camera.matrixAutoUpdate = false;
    this.triangle.setAttribute('position', new BufferAttribute(new Float32Array([-1,-1,0, 3,-1,0, -1,3,0]), 3));
    const screenTriangle = new Mesh(this.triangle, this.post);
    screenTriangle.frustumCulled = false;
    this.screen.add(screenTriangle);
  }

  begin(cam: CameraFrameParams, lighting: WeatherLighting): void {
    this.visibleCount = 0;
    if (this.shadow) this.shadow.visible = false;
    const { right: r, up: u, forward: f, pos: p } = cam;
    this.camera.matrix.set(r.x,u.x,-f.x,p.x, r.y,u.y,-f.y,p.y, r.z,u.z,-f.z,p.z, 0,0,0,1);
    this.camera.updateMatrixWorld(true);
    // Factor the game's exact projection out of its existing view-projection matrix.
    this.camera.projectionMatrix.fromArray(cam.viewProj).multiply(this.camera.matrixWorld);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    const light = this.aircraftLight;
    light.uCamPos.value.set(p.x, p.y, p.z);
    light.uSunDir.value.fromArray(lighting.sunDir);
    light.uSunColor.value.fromArray(lighting.sunColor);
    light.uAmbientSky.value.fromArray(lighting.ambientSky);
    light.uAmbientGround.value.fromArray(lighting.ambientGround);
    light.uHorizonColor.value.fromArray(lighting.horizonColor);
    light.uFogStart.value = lighting.fogStart;
    light.uFogEnd.value = lighting.fogEnd;
    this.renderer.resetState();
    this.renderer.setRenderTarget(this.target);
  }

  submit(geometry: MeshBuffer, transform: Float32Array, flash: number, shield: number): void {
    let node = this.nodes[this.visibleCount++];
    if (!node) {
      node = new Mesh(geometry, this.material);
      node.matrixAutoUpdate = false;
      node.frustumCulled = false; // RetroRenderer has already culled the LOD's world-space sphere.
      node.onBeforeRender = () => {
        this.aircraftLight.uHitFlash.value = node.userData.flash;
        this.aircraftLight.uShieldAmount.value = node.userData.shield;
        this.material.uniformsNeedUpdate = true;
      };
      this.world.add(node);
      this.nodes.push(node);
    }
    node.visible = true;
    node.geometry = geometry;
    node.matrix.fromArray(transform);
    node.matrixWorldNeedsUpdate = true;
    node.userData.flash = flash;
    node.userData.shield = shield;
  }

  renderWorld(): void {
    for (let i = this.visibleCount; i < this.nodes.length; i++) this.nodes[i].visible = false;
    // The native sky/ocean pass changed the context since Three last used it.
    this.renderer.resetState();
    this.renderer.setRenderTarget(this.target);
    this.renderer.render(this.world, this.camera);
  }

  deckShadow(geometry: MeshBuffer, transform: Float32Array, deckY: number): void {
    if (!this.shadow) {
      this.shadow = new Mesh(geometry, this.shadowMaterial);
      this.shadow.matrixAutoUpdate = this.shadow.frustumCulled = false;
      this.world.add(this.shadow);
    }
    this.shadow.geometry = geometry;
    this.shadow.matrix.fromArray(transform);
    this.shadow.matrixWorldNeedsUpdate = this.shadow.visible = true;
    this.shadowMaterial.uniforms.deckY.value = deckY;
  }

  present(width: number, height: number, damage: number, counter: number): void {
    const uniforms = this.post.uniforms;
    uniforms.uLowRes.value.set(this.target.width, this.target.height);
    uniforms.uDamageVignette.value = damage;
    uniforms.uCounterPulse.value = counter;
    this.renderer.resetState();
    // Resolve the inks once per world pixel. The hardware blit covers high-DPI
    // phones without paying for a palette lookup at every physical display pixel.
    this.inkTarget.setSize(this.target.width, this.target.height);
    this.renderer.setRenderTarget(this.inkTarget);
    this.renderer.render(this.screen, this.camera);
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
    gl.blitFramebuffer(0, 0, this.target.width, this.target.height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  }

  dispose(): void {
    this.material.dispose();
    this.shadowMaterial.dispose();
    this.post.dispose();
    this.palette.lookup.dispose();
    this.palette.swatches.dispose();
    this.triangle.dispose();
    this.target.dispose();
    this.inkTarget.dispose();
    this.renderer.dispose();
  }
}
