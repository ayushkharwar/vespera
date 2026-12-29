// Quality budgets for the slice (full dynamic resolution and tiered lookdev arrive in M3).

export type QualityTier = 'high' | 'medium' | 'low';

export interface QualityBudget {
  tier: QualityTier;
  label: string;
  shadowMapSize: 2048 | 1024;
  maxPixelRatio: number;
  resolutionScale: number;
  antialias: boolean;
}

export const QUALITY_BUDGETS: Record<QualityTier, QualityBudget> = {
  high: { tier: 'high', label: 'High', shadowMapSize: 2048, maxPixelRatio: 1.5, resolutionScale: 1.0, antialias: true },
  medium: { tier: 'medium', label: 'Medium', shadowMapSize: 1024, maxPixelRatio: 1.0, resolutionScale: 0.9, antialias: true },
  low: { tier: 'low', label: 'Low', shadowMapSize: 1024, maxPixelRatio: 0.85, resolutionScale: 0.75, antialias: false },
};

export function isQualityTier(value: string | null | undefined): value is QualityTier {
  return value === 'high' || value === 'medium' || value === 'low';
}

/** Reads ?quality=high|medium|low; defaults to high (RTX 4060 target). */
export function detectQualityTier(search: string): QualityTier {
  const q = new URLSearchParams(search).get('quality');
  return isQualityTier(q) ? q : 'high';
}

/** Effective device pixel ratio for rendering. */
export function effectivePixelRatio(budget: QualityBudget, devicePixelRatio: number): number {
  return Math.max(0.5, Math.min(devicePixelRatio, budget.maxPixelRatio) * budget.resolutionScale);
}
