// Frame passes: one sun shadow cascade, the scene pass and a single post-process pass.
// The post pass grades in linear HDR, then applies ACES, sRGB conversion, vignette, grain and dither.
import {
  RenderPipeline,
  Vector3,
  type PerspectiveCamera,
  type RenderTarget,
  type Scene,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  clamp,
  dither,
  dot,
  float,
  hash,
  length,
  mix,
  pass,
  renderOutput,
  saturation,
  screenCoordinate,
  screenSize,
  screenUV,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { SkySystem } from '../world/sky';

export interface PassTimings {
  /** Milliseconds spent inside the pipeline render on the last frame. */
  scenePassMs: number;
}

// Prime stride so the grain hash moves to a new pattern each frame.
const GRAIN_SEED_STRIDE = 131071;
const GRAIN_FRAME_WRAP = 2048;

export class RenderPasses {
  readonly timings: PassTimings = { scenePassMs: 0 };
  private readonly focusScratch = new Vector3();
  private readonly pipeline: RenderPipeline;
  private readonly grainSeed = uniform(0);
  private grainFrame = 0;

  constructor(
    private readonly renderer: WebGPURenderer,
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    private readonly sky: SkySystem,
  ) {
    this.pipeline = new RenderPipeline(renderer);
    // We place renderOutput ourselves so vignette and grain can run in display space.
    this.pipeline.outputColorTransform = false;
    const scenePass = pass(scene, camera);

    // ---------------------------------------------------------------- linear HDR grade
    // Gentle contrast around a low linear pivot so darks stay open, mild saturation, cool shadows and warm highlights.
    const hdr = scenePass.rgb;
    const gradedContrast = hdr.sub(0.06).mul(1.03).add(0.06).max(0.0);
    const gradedSaturation = saturation(gradedContrast, 1.05);
    const lum = dot(gradedSaturation, vec3(0.2126, 0.7152, 0.0722));
    const toneLum = lum.div(lum.add(0.22));
    const splitTint = mix(vec3(0.965, 1.0, 1.07), vec3(1.04, 1.01, 0.96), toneLum);
    const graded = gradedSaturation.mul(splitTint);

    // ---------------------------------------------------------------- tone map to display space
    // renderOutput picks up the renderer's ACES tone mapping, exposure and sRGB output color space.
    const display = renderOutput(vec4(graded, 1.0));
    const displayRgb = display.rgb;

    // ---------------------------------------------------------------- display-space finish
    // Natural falloff: centre stays clean, edges darken about 11 percent, corners 14 percent.
    const aspect = screenSize.x.div(screenSize.y);
    const radial = screenUV.sub(0.5).mul(vec2(aspect, 1.0));
    const radius = length(radial);
    const vignette = float(1.0).sub(smoothstep(0.45, 1.05, radius).mul(0.14));

    // Animated triangular hash grain, weighted toward midtones so blacks stay clean and highlights stay bright.
    const px = screenCoordinate.floor();
    const pixelIndex = px.x.add(px.y.mul(screenSize.x));
    const seed = pixelIndex.toUint().add(this.grainSeed.mul(GRAIN_SEED_STRIDE).toUint());
    const noise = hash(seed).add(hash(seed.add(7919))).sub(1.0);
    const displayLuma = dot(displayRgb, vec3(0.2126, 0.7152, 0.0722));
    const shadowFade = smoothstep(0.015, 0.14, displayLuma);
    const highlightFade = float(1.0).sub(smoothstep(0.78, 1.0, displayLuma).mul(0.55));
    const grainWeight = shadowFade.mul(highlightFade);
    const finished = displayRgb.mul(vignette).add(noise.mul(0.02).mul(grainWeight));
    const finalRgb = clamp(finished, 0.0, 1.0);

    // Static sub-LSB dither hides 8-bit banding in smooth sky gradients.
    this.pipeline.outputNode = dither(vec4(finalRgb, 1.0));
    this.pipeline.needsUpdate = true;
  }

  /** Re-centres the single sun cascade on `focus`, advances grain and renders to screen. */
  render(focus: Vector3): void {
    this.focusScratch.copy(focus);
    this.sky.follow(this.camera, this.focusScratch);
    this.grainSeed.value = this.grainFrame;
    this.grainFrame = (this.grainFrame + 1) % GRAIN_FRAME_WRAP;
    const t0 = performance.now();
    try {
      this.pipeline.render();
    } finally {
      this.timings.scenePassMs = performance.now() - t0;
    }
  }

  /** Renders the current frame into `target` with the current grain seed held fixed. */
  renderToTarget(target: RenderTarget, focus: Vector3): void {
    this.focusScratch.copy(focus);
    this.sky.follow(this.camera, this.focusScratch);
    const previous = this.renderer.getRenderTarget();
    this.renderer.setRenderTarget(target);
    const t0 = performance.now();
    try {
      this.pipeline.render();
    } finally {
      this.renderer.setRenderTarget(previous);
      this.timings.scenePassMs = performance.now() - t0;
    }
  }
}
