import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DynamicResolution,
  QUALITY_BUDGETS,
  QUALITY_TIERS,
  detectQualityTier,
  effectivePixelRatio,
  isQualityTier,
  nextQualityTier,
} from '../src/core/quality.ts';

const close = (a, b) => Math.abs(a - b) < 1e-9;

test('quality budgets keep exported fields and add dynamic resolution limits', () => {
  assert.deepEqual(QUALITY_TIERS, ['high', 'medium', 'low']);
  for (const tier of QUALITY_TIERS) {
    const b = QUALITY_BUDGETS[tier];
    assert.equal(b.tier, tier);
    assert.equal(typeof b.label, 'string');
    assert.ok(b.shadowMapSize === 2048 || b.shadowMapSize === 1024);
    assert.ok(b.maxPixelRatio > 0);
    assert.ok(b.resolutionScale > 0);
    assert.equal(typeof b.antialias, 'boolean');
    assert.ok(b.minScale > 0 && b.minScale <= b.maxScale);
    assert.ok(b.maxScale <= 1);
    assert.ok(b.targetFrameMs >= 14 && b.targetFrameMs <= 30);
  }
  assert.equal(QUALITY_BUDGETS.high.shadowMapSize, 2048);
  assert.equal(QUALITY_BUDGETS.high.resolutionScale, 1.0);
  assert.equal(QUALITY_BUDGETS.high.maxPixelRatio, 1.5);
  assert.equal(QUALITY_BUDGETS.high.minScale, 0.65);
  assert.equal(QUALITY_BUDGETS.medium.minScale, 0.6);
  assert.equal(QUALITY_BUDGETS.low.minScale, 0.5);
  assert.equal(QUALITY_BUDGETS.low.antialias, false);
});

test('detectQualityTier keeps default high and reads the quality query', () => {
  assert.equal(detectQualityTier(''), 'high');
  assert.equal(detectQualityTier('?quality=high'), 'high');
  assert.equal(detectQualityTier('?quality=medium'), 'medium');
  assert.equal(detectQualityTier('?quality=low'), 'low');
  assert.equal(detectQualityTier('?quality=ultra'), 'high');
  assert.equal(detectQualityTier('?quality=LOW'), 'high');
  assert.equal(detectQualityTier('?foo=bar&quality=low'), 'low');
  assert.equal(isQualityTier('high'), true);
  assert.equal(isQualityTier('medium'), true);
  assert.equal(isQualityTier('low'), true);
  assert.equal(isQualityTier('ultra'), false);
  assert.equal(isQualityTier(null), false);
  assert.equal(isQualityTier(undefined), false);
});

test('nextQualityTier cycles high, medium, low and back to high', () => {
  assert.equal(nextQualityTier('high'), 'medium');
  assert.equal(nextQualityTier('medium'), 'low');
  assert.equal(nextQualityTier('low'), 'high');
});

test('effectivePixelRatio obeys dpr, maxPixelRatio, base scale and dynamic scale', () => {
  const high = QUALITY_BUDGETS.high;
  const medium = QUALITY_BUDGETS.medium;
  const low = QUALITY_BUDGETS.low;
  assert.equal(effectivePixelRatio(high, 2), 1.5);
  assert.equal(effectivePixelRatio(high, 1), 1.0);
  assert.equal(effectivePixelRatio(high, 0.75), 0.75);
  assert.ok(close(effectivePixelRatio(medium, 2), 0.9));
  assert.ok(close(effectivePixelRatio(low, 1), 0.6375));
  assert.equal(effectivePixelRatio(high, 0), 1.0);
  assert.equal(effectivePixelRatio(high, Number.NaN), 1.0);
  // Dynamic scale multiplies the base ratio and clamps to the tier limits.
  assert.ok(close(effectivePixelRatio(high, 2, 0.65), 0.975));
  assert.ok(close(effectivePixelRatio(high, 2, 0.1), 0.975));
  assert.ok(close(effectivePixelRatio(high, 2, 2), 1.5));
  assert.ok(close(effectivePixelRatio(medium, 2, 0.6), 0.54));
  assert.equal(effectivePixelRatio(low, 1, 0.5), 0.5);
  assert.equal(effectivePixelRatio(high, 0.1, 1), 0.5);
});

test('DynamicResolution steps down on slow frames and steps up on fast frames', () => {
  const down = new DynamicResolution({
    minScale: 0.5,
    maxScale: 1,
    targetFrameMs: 16,
    warmupFrames: 0,
    downDwell: 4,
    cooldownFrames: 2,
    emaAlpha: 1,
    stepDown: 0.05,
  });
  assert.equal(down.scale, 1);
  for (let i = 0; i < 3; i++) down.sample(30);
  assert.equal(down.scale, 1, 'no change before the slow dwell expires');
  assert.ok(close(down.sample(30), 0.95), 'one step down after four slow frames');

  const up = new DynamicResolution({
    minScale: 0.5,
    maxScale: 1,
    targetFrameMs: 16,
    warmupFrames: 0,
    upDwell: 6,
    cooldownFrames: 0,
    emaAlpha: 1,
    stepUp: 0.025,
    initialScale: 0.5,
  });
  for (let i = 0; i < 5; i++) up.sample(8);
  assert.equal(up.scale, 0.5, 'no change before the fast dwell expires');
  assert.ok(close(up.sample(8), 0.525), 'one step up after six fast frames');
});

test('DynamicResolution respects minScale and maxScale', () => {
  const slow = new DynamicResolution({
    minScale: 0.65,
    maxScale: 1,
    targetFrameMs: 16,
    warmupFrames: 0,
    downDwell: 2,
    cooldownFrames: 0,
    emaAlpha: 1,
    stepDown: 0.05,
  });
  for (let i = 0; i < 200; i++) slow.sample(40);
  assert.equal(slow.scale, 0.65, 'clamps at minScale');

  const fast = new DynamicResolution({
    minScale: 0.5,
    maxScale: 0.9,
    targetFrameMs: 16,
    warmupFrames: 0,
    upDwell: 2,
    cooldownFrames: 0,
    emaAlpha: 1,
    stepUp: 0.05,
    initialScale: 0.5,
  });
  for (let i = 0; i < 200; i++) fast.sample(6);
  assert.equal(fast.scale, 0.9, 'clamps at maxScale');
});

test('DynamicResolution warmup, deadband, dwell and cooldown prevent thrash', () => {
  const deadband = new DynamicResolution({
    minScale: 0.5,
    maxScale: 1,
    targetFrameMs: 16,
    warmupFrames: 0,
    downDwell: 2,
    upDwell: 2,
    cooldownFrames: 0,
    emaAlpha: 1,
  });
  for (let i = 0; i < 60; i++) deadband.sample(16);
  assert.equal(deadband.scale, 1, 'frame time at target stays in the deadband');

  const warmup = new DynamicResolution({
    minScale: 0.5,
    maxScale: 1,
    targetFrameMs: 16,
    warmupFrames: 5,
    downDwell: 1,
    cooldownFrames: 0,
    emaAlpha: 1,
  });
  for (let i = 0; i < 5; i++) warmup.sample(60);
  assert.equal(warmup.scale, 1, 'warmup frames do not resize');
  assert.equal(warmup.warmupLeft, 0);
  assert.ok(close(warmup.sample(60), 0.95), 'adjusts after warmup');

  const hold = new DynamicResolution({
    minScale: 0.5,
    maxScale: 1,
    targetFrameMs: 16,
    warmupFrames: 0,
    downDwell: 2,
    upDwell: 2,
    cooldownFrames: 10,
    emaAlpha: 1,
    stepDown: 0.05,
    stepUp: 0.05,
  });
  hold.sample(40);
  assert.ok(close(hold.sample(40), 0.95));
  // Fast frames during cooldown cannot immediately undo the step.
  for (let i = 0; i < 10; i++) hold.sample(5);
  assert.ok(close(hold.scale, 0.95), 'cooldown holds the new scale while it drains');
  hold.sample(5);
  assert.ok(close(hold.scale, 0.95), 'first fast frame after cooldown only counts toward dwell');
  hold.sample(5);
  assert.ok(close(hold.scale, 1), 'scale recovers after fast dwell');

  // A single slow spike does not move a settled controller.
  const spike = new DynamicResolution({
    minScale: 0.5,
    maxScale: 1,
    targetFrameMs: 16,
    warmupFrames: 0,
    downDwell: 4,
    cooldownFrames: 0,
    emaAlpha: 1,
  });
  spike.sample(100);
  for (let i = 0; i < 20; i++) spike.sample(12);
  assert.equal(spike.scale, 1, 'isolated spike is filtered by dwell and EMA');
});

test('DynamicResolution ignores invalid samples and is deterministic', () => {
  const options = { minScale: 0.65, maxScale: 1, targetFrameMs: 16.7, warmupFrames: 3 };
  const a = new DynamicResolution(options);
  const b = new DynamicResolution(options);
  const traceA = [];
  const traceB = [];
  let seed = 123456789;
  for (let i = 0; i < 600; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const ms = 6 + (seed / 0xffffffff) * 28;
    traceA.push(a.sample(ms));
    traceB.push(b.sample(ms));
  }
  assert.deepEqual(traceA, traceB, 'identical inputs give identical scale traces');
  assert.ok(traceA.some((s) => s < 1), 'trace includes a down step');
  assert.ok(traceA.every((s) => s >= 0.65 && s <= 1), 'trace stays within tier limits');
  const c = new DynamicResolution({ ...options, warmupFrames: 0, downDwell: 1 });
  const before = c.sample(30);
  assert.equal(c.sample(0), before);
  assert.equal(c.sample(Number.NaN), before);
  assert.equal(c.sample(-5), before);
});

test('high tier treats a 60 Hz vsync frame as fast enough to recover scale', () => {
  const budget = QUALITY_BUDGETS.high;
  const settled = new DynamicResolution({
    minScale: budget.minScale,
    maxScale: budget.maxScale,
    targetFrameMs: budget.targetFrameMs,
    warmupFrames: 0,
  });
  for (let i = 0; i < 120; i++) settled.sample(16.667);
  assert.equal(settled.scale, 1, '60 Hz at full scale does not trigger a down step');

  const recovered = new DynamicResolution({
    minScale: budget.minScale,
    maxScale: budget.maxScale,
    targetFrameMs: budget.targetFrameMs,
    warmupFrames: 0,
    initialScale: budget.minScale,
  });
  for (let i = 0; i < 400; i++) recovered.sample(16.667);
  assert.ok(recovered.scale > budget.minScale, '60 Hz cadence climbs back toward max scale');
  assert.ok(recovered.scale <= budget.maxScale);
});
