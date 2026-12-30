// Frame passes: cascaded sun shadows, the scene pass and a single post-process pass with depth of field.
// Depth of field blurs linear HDR scene colour, then the pass grades in linear HDR and applies the renderer tone mapping,
// sRGB conversion, vignette, grain and dither.
import {
  RenderPipeline,
  Vector3,
  type Node,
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
import { dof } from 'three/addons/tsl/display/DepthOfFieldNode.js';
import type { SkySystem } from '../world/sky';

export interface PassTimings {
  /** Milliseconds spent inside the pipeline render on the last frame. */
  scenePassMs: number;
}

/** Default depth of field bokeh radius in pixels at full circle of confusion. */
export const DEFAULT_DOF_BOKEH_SCALE = 7;
/** Distance from the focal plane where a point reaches full circle of confusion, in metres. */
export const DEFAULT_DOF_FOCAL_LENGTH = 36;
/** Focus distance used when the camera sits inside the car and the car focus point is behind it. */
const INTERIOR_FOCUS_DISTANCE = 18;
/** Slower circle of confusion falloff for interior and bonnet views so the road stays readable. */
const INTERIOR_FOCAL_LENGTH = 80;
/** View-space focus depth below this value means the camera is inside the car. */
const INTERIOR_FOCUS_VIEW_DEPTH = 1.5;
/** Default depth of field strength multiplier. */
export const DEFAULT_DOF_STRENGTH = 1;
const MAX_DOF_STRENGTH = 4;

export interface RenderPassesOptions {
  /**
   * Depth of field strength. true enables at 1, false or 0 disables, positive numbers scale the bokeh.
   * Defaults to 1.
   */
  depthOfField?: boolean | number;
}

/** Returns a valid strength in [0, 4], or null for an invalid explicit value. */
export function parseDepthOfFieldStrength(value: boolean | number): number | null {
  if (typeof value === 'boolean') return value ? DEFAULT_DOF_STRENGTH : 0;
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.min(MAX_DOF_STRENGTH, value);
}

/** Normalizes an optional constructor option, falling back to the default strength. */
export function normalizeDepthOfFieldStrength(value: boolean | number | undefined): number {
  if (value === undefined) return DEFAULT_DOF_STRENGTH;
  const parsed = parseDepthOfFieldStrength(value);
  return parsed === null ? DEFAULT_DOF_STRENGTH : parsed;
}

// Prime stride so the grain hash moves to a new pattern each frame.
const GRAIN_SEED_STRIDE = 131071;
const GRAIN_FRAME_WRAP = 2048;

export class RenderPasses {
  readonly timings: PassTimings = { scenePassMs: 0 };
  private readonly focusScratch = new Vector3();
  private readonly forwardScratch = new Vector3();
  private readonly pipeline: RenderPipeline;
  private readonly grainSeed = uniform(0);
  private readonly focusDistanceNode = uniform(7);
  private readonly focalLengthNode = uniform(DEFAULT_DOF_FOCAL_LENGTH);
  private readonly bokehScaleNode = uniform(DEFAULT_DOF_BOKEH_SCALE);
  private readonly standardOutput: Node<'vec4'>;
  private readonly dofOutput: Node<'vec4'>;
  private dofStrength: number;
  private grainFrame = 0;

  constructor(
    private readonly renderer: WebGPURenderer,
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    private readonly sky: SkySystem,
    options: RenderPassesOptions = {},
  ) {
    this.pipeline = new RenderPipeline(renderer);
    // We place renderOutput ourselves so vignette and grain can run in display space.
    this.pipeline.outputColorTransform = false;
    const scenePass = pass(scene, camera);
    this.dofStrength = normalizeDepthOfFieldStrength(options.depthOfField);

    // ---------------------------------------------------------------- grade and finish
    const buildFinish = (hdr: Node<'vec3'>): Node<'vec4'> => {
      // Linear HDR grade: gentle contrast around a low linear pivot so darks stay open, mild
      // saturation, cool shadows and warm highlights.
      const gradedContrast = hdr.sub(0.06).mul(1.03).add(0.06).max(0.0);
      const gradedSaturation = saturation(gradedContrast, 1.05);
      const lum = dot(gradedSaturation, vec3(0.2126, 0.7152, 0.0722));
      const toneLum = lum.div(lum.add(0.22));
      const splitTint = mix(vec3(0.965, 1.0, 1.07), vec3(1.04, 1.01, 0.96), toneLum);
      const graded = gradedSaturation.mul(splitTint);

      // renderOutput picks up the renderer's ACES tone mapping, exposure and sRGB output color space.
      const display = renderOutput(vec4(graded, 1.0));
      const displayRgb = display.rgb;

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
      return dither(vec4(finalRgb, 1.0));
    };

    // No-DOF path shares the scene pass and grade, used when depth of field is disabled for low quality.
    this.standardOutput = buildFinish(scenePass.rgb);

    // ---------------------------------------------------------------- depth of field
    // The DOF node samples the scene colour and pass depth texture in linear HDR space.
    // Focus distance and focal length are updated per frame from the car focus point.
    const scenePassViewZ = scenePass.getViewZNode();
    const dofPass = dof(
      scenePass.getTextureNode('output'),
      scenePassViewZ,
      this.focusDistanceNode,
      this.focalLengthNode,
      this.bokehScaleNode,
    );
    // DepthOfFieldNode outputs a vec4 node at runtime but its type declaration is not generic.
    // The cast keeps the node in the graph (so its pass chain runs) while exposing the TSL rgb swizzle.
    const dofRgb = (dofPass as unknown as Node<'vec4'>).rgb;
    this.dofOutput = buildFinish(dofRgb);

    this.bokehScaleNode.value = DEFAULT_DOF_BOKEH_SCALE * this.dofStrength;
    this.pipeline.outputNode = this.dofStrength > 0 ? this.dofOutput : this.standardOutput;
    this.pipeline.needsUpdate = true;
  }

  /** Current depth of field strength multiplier. Zero means disabled. */
  get depthOfFieldScale(): number {
    return this.dofStrength;
  }

  /** Whether the depth of field path is active. */
  get depthOfFieldEnabled(): boolean {
    return this.dofStrength > 0;
  }

  /**
   * Enables, disables or scales depth of field at runtime.
   * false or 0 selects the cheaper no-DOF pipeline output; positive numbers scale the bokeh up to 4.
   * Returns false for invalid numbers without changing the current state.
   */
  setDepthOfField(enabled: boolean | number): boolean {
    const strength = parseDepthOfFieldStrength(enabled);
    if (strength === null) return false;
    this.dofStrength = strength;
    this.bokehScaleNode.value = DEFAULT_DOF_BOKEH_SCALE * strength;
    const nextOutput = strength > 0 ? this.dofOutput : this.standardOutput;
    if (this.pipeline.outputNode !== nextOutput) {
      this.pipeline.outputNode = nextOutput;
      this.pipeline.needsUpdate = true;
    }
    return true;
  }

  /** Re-focuses the lens on the car focus point and updates the focus uniforms. */
  private updateFocus(focus: Vector3): void {
    this.camera.updateMatrixWorld();
    this.camera.getWorldDirection(this.forwardScratch);
    this.focusScratch.copy(focus).sub(this.camera.position);
    const viewDepth = this.focusScratch.dot(this.forwardScratch);
    let focusDistance: number;
    let focalLength: number;
    if (viewDepth > INTERIOR_FOCUS_VIEW_DEPTH) {
      // External cameras focus on the car. Distance matches camera to focus in world units.
      focusDistance = this.focusScratch.length();
      focalLength = DEFAULT_DOF_FOCAL_LENGTH;
    } else {
      // Driver and bonnet cameras sit inside the car, so the focus point is behind the lens.
      // Focus down the road with a slower falloff to keep the driving view readable.
      focusDistance = INTERIOR_FOCUS_DISTANCE;
      focalLength = INTERIOR_FOCAL_LENGTH;
    }
    this.focusDistanceNode.value = focusDistance;
    this.focalLengthNode.value = focalLength;
    this.bokehScaleNode.value = DEFAULT_DOF_BOKEH_SCALE * this.dofStrength;
  }

  /** Re-centres all shadow cascades on `focus`, advances grain and renders to screen. */
  render(focus: Vector3): void {
    this.focusScratch.copy(focus);
    this.sky.follow(this.camera, this.focusScratch);
    this.updateFocus(focus);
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
    this.updateFocus(focus);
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
