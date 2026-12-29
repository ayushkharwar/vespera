// Frame passes for the slice: one sun shadow cascade followed by the scene pass.
// Temporal accumulation and grading hooks land here in M3.
import { Vector3, type PerspectiveCamera, type Scene, type WebGPURenderer } from 'three/webgpu';
import type { SkySystem } from '../world/sky';

export interface PassTimings {
  /** Milliseconds spent inside renderer.render() on the last frame. */
  scenePassMs: number;
}

export class RenderPasses {
  readonly timings: PassTimings = { scenePassMs: 0 };
  private readonly focusScratch = new Vector3();

  constructor(
    private readonly renderer: WebGPURenderer,
    private readonly scene: Scene,
    private readonly camera: PerspectiveCamera,
    private readonly sky: SkySystem,
  ) {}

  /** Re-centres the single sun cascade on `focus` and renders the scene. */
  render(focus: Vector3): void {
    this.focusScratch.copy(focus);
    this.sky.follow(this.camera, this.focusScratch);
    const t0 = performance.now();
    this.renderer.render(this.scene, this.camera);
    this.timings.scenePassMs = performance.now() - t0;
  }
}
