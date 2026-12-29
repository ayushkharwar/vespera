// Frame loop: fixed 240 Hz simulation accumulator plus a render callback.

export interface LoopCallbacks {
  /** Called once per fixed step. `firstInFrame` is true for the frame's first substep. */
  onFixedStep(dt: number, firstInFrame: boolean): void;
  /** Called once per animation frame after stepping. `frameDt` is clamped seconds. */
  onRender(frameDt: number, alpha: number): void;
}

export class GameLoop {
  private accumulator = 0;
  private lastTime = 0;
  private rafId = 0;
  private started = false;
  private maxSubSteps = 48;
  /** When true, simulation time is frozen but rendering continues. */
  paused = false;

  constructor(
    private readonly stepDt: number,
    private readonly callbacks: LoopCallbacks,
  ) {}

  start(): void {
    if (this.started) return;
    this.started = true;
    this.lastTime = performance.now();
    this.rafId = requestAnimationFrame(this.frame);
  }

  stop(): void {
    this.started = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = 0;
  }

  /** Exposed for deterministic headless screenshots / tests. */
  drainAccumulator(): number {
    this.accumulator = 0;
    return 0;
  }

  private readonly frame = (now: number): void => {
    if (!this.started) return;
    this.rafId = requestAnimationFrame(this.frame);
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const frameDt = Math.min(0.1, Math.max(0, rawDt));
    if (!this.paused) {
      this.accumulator += frameDt;
      let steps = 0;
      while (this.accumulator >= this.stepDt && steps < this.maxSubSteps) {
        this.callbacks.onFixedStep(this.stepDt, steps === 0);
        this.accumulator -= this.stepDt;
        steps++;
      }
      if (steps === this.maxSubSteps) this.accumulator = 0;
    }
    this.callbacks.onRender(frameDt, this.accumulator / this.stepDt);
  };
}
