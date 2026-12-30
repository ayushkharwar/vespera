import test from 'node:test';
import assert from 'node:assert/strict';
import {
  captureAspect,
  DEFAULT_EXPOSURE_STOPS,
  MAX_EXPOSURE_STOP,
  MIN_EXPOSURE_STOP,
  exposureMultiplier,
  filmFileName,
  formatStopLabel,
  normalizeExposureStops,
  resolveCaptureSize,
} from '../src/capture/film.ts';

const close = (a, b) => Math.abs(a - b) < 1e-9;

test('exposureMultiplier maps stops to powers of two', () => {
  assert.equal(exposureMultiplier(0), 1);
  assert.equal(exposureMultiplier(1), 2);
  assert.equal(exposureMultiplier(2), 4);
  assert.equal(exposureMultiplier(-1), 0.5);
  assert.equal(exposureMultiplier(-2), 0.25);
  assert.ok(close(exposureMultiplier(0.5), Math.SQRT2));
  assert.ok(close(exposureMultiplier(-3), 0.125));
  assert.equal(exposureMultiplier(MAX_EXPOSURE_STOP), 4096);
  assert.ok(close(exposureMultiplier(MIN_EXPOSURE_STOP), 1 / 4096));
  assert.throws(() => exposureMultiplier(Number.NaN), RangeError);
  assert.throws(() => exposureMultiplier(Number.POSITIVE_INFINITY), RangeError);
  assert.throws(() => exposureMultiplier(Number.NEGATIVE_INFINITY), RangeError);
});

test('normalizeExposureStops defaults, filters invalid values and clamps the range', () => {
  assert.deepEqual(DEFAULT_EXPOSURE_STOPS, [-1, 0, 1]);
  assert.deepEqual(normalizeExposureStops(), [-1, 0, 1]);
  assert.deepEqual(normalizeExposureStops([]), [-1, 0, 1]);
  assert.deepEqual(normalizeExposureStops(undefined), [-1, 0, 1]);
  const custom = normalizeExposureStops([-2, 0, 2]);
  assert.deepEqual(custom, [-2, 0, 2]);
  custom.push(99);
  assert.deepEqual(DEFAULT_EXPOSURE_STOPS, [-1, 0, 1], 'defaults are not mutated');
  assert.deepEqual(normalizeExposureStops([-100, 0, 100]), [MIN_EXPOSURE_STOP, 0, MAX_EXPOSURE_STOP]);
  assert.deepEqual(normalizeExposureStops([Number.NaN, 1, Number.POSITIVE_INFINITY]), [1]);
  assert.deepEqual(normalizeExposureStops([Number.NaN, Number.NEGATIVE_INFINITY]), [-1, 0, 1]);
});

test('resolveCaptureSize falls back to the drawing buffer and accepts overrides', () => {
  assert.deepEqual(resolveCaptureSize(1600, 900), { width: 1600, height: 900 });
  assert.deepEqual(resolveCaptureSize(1600, 900, 1280, 720), { width: 1280, height: 720 });
  assert.deepEqual(resolveCaptureSize(1600, 900, 1280.4, 719.6), { width: 1280, height: 720 });
  assert.deepEqual(resolveCaptureSize(1600, 900, 0, -10), { width: 1600, height: 900 });
  assert.deepEqual(resolveCaptureSize(1600, 900, Number.NaN, Number.POSITIVE_INFINITY), { width: 1600, height: 900 });
  assert.deepEqual(resolveCaptureSize(0, Number.NaN), { width: 1, height: 1 });
  assert.deepEqual(resolveCaptureSize(1600, 900, 640), { width: 640, height: 900 });
});

test('captureAspect matches overridden dimensions and guards invalid sizes', () => {
  assert.equal(captureAspect(1600, 900), 1600 / 900);
  assert.equal(captureAspect(800, 800), 1);
  assert.equal(captureAspect(1000, 500), 2);
  assert.equal(captureAspect(0, 900), 1 / 900);
  assert.equal(captureAspect(1600, Number.NaN), 1600);
});

test('film file names label stops safely and keep the prefix and stamp', () => {
  assert.equal(formatStopLabel(0), '0');
  assert.equal(formatStopLabel(1), 'p1');
  assert.equal(formatStopLabel(2), 'p2');
  assert.equal(formatStopLabel(-1), 'm1');
  assert.equal(formatStopLabel(-2.5), 'm2_5');
  assert.equal(formatStopLabel(0.5), 'p0_5');
  assert.equal(filmFileName(-1, '20261229T223605'), 'vespera_film_20261229T223605_stop_m1.png');
  assert.equal(filmFileName(2, '20261229T223605', 'night'), 'night_20261229T223605_stop_p2.png');
  assert.equal(filmFileName(0, 'stamp'), 'vespera_film_stamp_stop_0.png');
});
