// Quality budgets and deterministic dynamic resolution for the slice.

export type QualityTier = 'high' | 'medium' | 'low';

export interface QualityBudget {
  tier: QualityTier;
  label: string;
  shadowMapSize: 2048 | 1024;
  maxPixelRatio: number;
  resolutionScale: number;
  antialias: boolean;
  /** Lowest dynamic resolution multiplier, clamped so screenshots stay readable. */
  minScale: number;
  /** Highest dynamic resolution multiplier. */
  maxScale: number;
  /** Frame time the dynamic controller aims for, in milliseconds. */
  targetFrameMs: number;
}

export const QUALITY_TIERS: readonly QualityTier[] = ['high', 'medium', 'low'];

export const QUALITY_BUDGETS: Record<QualityTier, QualityBudget> = {
  high: {
    tier: 'high',
    label: 'High',
    shadowMapSize: 2048,
    maxPixelRatio: 1.5,
    resolutionScale: 1.0,
    antialias: true,
    minScale: 0.65,
    maxScale: 1.0,
    targetFrameMs: 18.2,
  },
  medium: {
    tier: 'medium',
    label: 'Medium',
    shadowMapSize: 1024,
    maxPixelRatio: 1.0,
    resolutionScale: 0.9,
    antialias: true,
    minScale: 0.6,
    maxScale: 1.0,
    targetFrameMs: 19.5,
  },
  low: {
    tier: 'low',
    label: 'Low',
    shadowMapSize: 1024,
    maxPixelRatio: 0.85,
    resolutionScale: 0.75,
    antialias: false,
    minScale: 0.5,
    maxScale: 1.0,
    targetFrameMs: 21.0,
  },
};

export function isQualityTier(value: string | null | undefined): value is QualityTier {
  return value === 'high' || value === 'medium' || value === 'low';
}

/** Reads ?quality=high|medium|low; defaults to high (RTX 4060 target). */
export function detectQualityTier(search: string): QualityTier {
  const q = new URLSearchParams(search).get('quality');
  return isQualityTier(q) ? q : 'high';
}

/** Next tier in the HUD / V-key cycle order. */
export function nextQualityTier(tier: QualityTier): QualityTier {
  const index = QUALITY_TIERS.indexOf(tier);
  return QUALITY_TIERS[(index + 1) % QUALITY_TIERS.length];
}

/** Subtle depth of field strength for the Cinema camera. Driving cameras stay sharp. */
export const CINEMA_DOF_STRENGTHS: Record<QualityTier, number> = {
  high: 0.35,
  medium: 0.25,
  low: 0,
};

/** Depth of field multiplier for a camera preset; only Cinema gets depth of field. */
export function cameraDepthOfFieldStrength(cameraPreset: string, tier: QualityTier): number {
  if (cameraPreset !== 'Cinema') return 0;
  return CINEMA_DOF_STRENGTHS[tier] ?? 0;
}

/** Renderer pixel ratio floor shared with the original budget helper. */
export const MIN_PIXEL_RATIO = 0.5;

/** Effective device pixel ratio for rendering. Dynamic scale defaults to 1 so old callers are unchanged. */
export function effectivePixelRatio(
  budget: QualityBudget,
  devicePixelRatio: number,
  dynamicScale = 1,
): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const scaleValue = Number.isFinite(dynamicScale) ? dynamicScale : 1;
  const scale = Math.min(budget.maxScale, Math.max(budget.minScale, scaleValue));
  return Math.max(MIN_PIXEL_RATIO, Math.min(dpr, budget.maxPixelRatio) * budget.resolutionScale * scale);
}

export interface DynamicResolutionOptions {
  minScale: number;
  maxScale: number;
  targetFrameMs: number;
  /** Scale removed after the slow dwell expires. */
  stepDown?: number;
  /** Scale added after the fast dwell expires. */
  stepUp?: number;
  /** Consecutive slow samples required before lowering scale. */
  downDwell?: number;
  /** Consecutive fast samples required before raising scale. */
  upDwell?: number;
  /** Frames held after a change before any further step is allowed. */
  cooldownFrames?: number;
  /** Frames ignored for adjustment after boot or a quality switch. */
  warmupFrames?: number;
  /** Frame time EMA smoothing factor. */
  emaAlpha?: number;
  /** Slow threshold as a multiple of targetFrameMs. */
  slowFactor?: number;
  /** Fast threshold as a multiple of targetFrameMs. */
  fastFactor?: number;
  /** Starting scale, default maxScale. */
  initialScale?: number;
}

export const DYNAMIC_RESOLUTION_DEFAULTS = {
  stepDown: 0.05,
  stepUp: 0.025,
  downDwell: 8,
  upDwell: 40,
  cooldownFrames: 30,
  warmupFrames: 20,
  emaAlpha: 0.08,
  slowFactor: 1.12,
  fastFactor: 0.94,
} as const;

/**
 * Deterministic frame-time driven resolution scale controller.
 * Steady state sampling updates only numbers and returns the current scale.
 */
export class DynamicResolution {
  readonly minScale: number;
  readonly maxScale: number;
  readonly targetFrameMs: number;
  private readonly stepDown: number;
  private readonly stepUp: number;
  private readonly downDwell: number;
  private readonly upDwell: number;
  private readonly cooldownFrames: number;
  private readonly warmupFrames: number;
  private readonly emaAlpha: number;
  private readonly slowMs: number;
  private readonly fastMs: number;

  private currentScale: number;
  private emaValueMs = 0;
  private emaReady = false;
  private warmupRemaining = 0;
  private cooldownRemaining = 0;
  private slowFrames = 0;
  private fastFrames = 0;

  constructor(options: DynamicResolutionOptions) {
    this.minScale = Math.max(0.05, options.minScale);
    this.maxScale = Math.max(this.minScale, options.maxScale);
    this.targetFrameMs = Math.max(1, options.targetFrameMs);
    this.stepDown = Math.max(0.001, options.stepDown ?? DYNAMIC_RESOLUTION_DEFAULTS.stepDown);
    this.stepUp = Math.max(0.001, options.stepUp ?? DYNAMIC_RESOLUTION_DEFAULTS.stepUp);
    this.downDwell = Math.max(1, Math.round(options.downDwell ?? DYNAMIC_RESOLUTION_DEFAULTS.downDwell));
    this.upDwell = Math.max(1, Math.round(options.upDwell ?? DYNAMIC_RESOLUTION_DEFAULTS.upDwell));
    this.cooldownFrames = Math.max(0, Math.round(options.cooldownFrames ?? DYNAMIC_RESOLUTION_DEFAULTS.cooldownFrames));
    this.warmupFrames = Math.max(0, Math.round(options.warmupFrames ?? DYNAMIC_RESOLUTION_DEFAULTS.warmupFrames));
    this.emaAlpha = Math.min(1, Math.max(0.001, options.emaAlpha ?? DYNAMIC_RESOLUTION_DEFAULTS.emaAlpha));
    const slowFactor = options.slowFactor ?? DYNAMIC_RESOLUTION_DEFAULTS.slowFactor;
    const fastFactor = options.fastFactor ?? DYNAMIC_RESOLUTION_DEFAULTS.fastFactor;
    this.slowMs = this.targetFrameMs * slowFactor;
    this.fastMs = this.targetFrameMs * fastFactor;
    this.currentScale = this.clampScale(options.initialScale ?? this.maxScale);
    this.reset(this.currentScale);
  }

  get scale(): number {
    return this.currentScale;
  }

  get emaMs(): number {
    return this.emaValueMs;
  }

  get warmupLeft(): number {
    return this.warmupRemaining;
  }

  /** Restores scale and clears warmup, dwell and EMA history. */
  reset(scale = this.maxScale): void {
    this.currentScale = this.clampScale(scale);
    this.emaValueMs = 0;
    this.emaReady = false;
    this.warmupRemaining = this.warmupFrames;
    this.cooldownRemaining = 0;
    this.slowFrames = 0;
    this.fastFrames = 0;
  }

  /**
   * Feeds one frame time sample in milliseconds and returns the scale to use.
   * Non-positive or non-finite samples are ignored.
   */
  sample(frameMs: number): number {
    if (!(frameMs > 0) || !Number.isFinite(frameMs)) return this.currentScale;

    if (!this.emaReady) {
      this.emaValueMs = frameMs;
      this.emaReady = true;
    } else {
      this.emaValueMs += (frameMs - this.emaValueMs) * this.emaAlpha;
    }

    if (this.warmupRemaining > 0) {
      this.warmupRemaining--;
      return this.currentScale;
    }

    if (this.cooldownRemaining > 0) {
      this.cooldownRemaining--;
      this.slowFrames = 0;
      this.fastFrames = 0;
      return this.currentScale;
    }

    if (this.emaValueMs > this.slowMs) {
      this.fastFrames = 0;
      this.slowFrames++;
      if (this.slowFrames >= this.downDwell) {
        this.slowFrames = 0;
        this.applyStep(-this.stepDown);
      }
    } else if (this.emaValueMs < this.fastMs) {
      this.slowFrames = 0;
      this.fastFrames++;
      if (this.fastFrames >= this.upDwell) {
        this.fastFrames = 0;
        this.applyStep(this.stepUp);
      }
    } else {
      this.slowFrames = 0;
      this.fastFrames = 0;
    }

    return this.currentScale;
  }

  private applyStep(delta: number): void {
    const next = this.clampScale(this.currentScale + delta);
    if (next !== this.currentScale) {
      this.currentScale = next;
      this.cooldownRemaining = this.cooldownFrames;
    }
  }

  private clampScale(value: number): number {
    const quantized = Math.round(value * 1000) / 1000;
    return Math.min(this.maxScale, Math.max(this.minScale, quantized));
  }
}
