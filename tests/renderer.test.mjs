import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ADAPTER_PREFERENCES,
  detectAdapterPreference,
  isAdapterPreference,
} from '../src/render/adapter.ts';

test('adapter preference defaults to high-performance and reads the query', () => {
  assert.deepEqual(ADAPTER_PREFERENCES, ['high-performance', 'low-power']);
  assert.equal(detectAdapterPreference(''), 'high-performance');
  assert.equal(detectAdapterPreference('?adapter=high-performance'), 'high-performance');
  assert.equal(detectAdapterPreference('?adapter=low-power'), 'low-power');
  assert.equal(detectAdapterPreference('?foo=bar&adapter=low-power'), 'low-power');
  assert.equal(detectAdapterPreference('?adapter=ultra'), 'high-performance');
  assert.equal(detectAdapterPreference('?adapter=LOW-POWER'), 'high-performance');
  assert.equal(isAdapterPreference('low-power'), true);
  assert.equal(isAdapterPreference('high-performance'), true);
  assert.equal(isAdapterPreference('ultra'), false);
  assert.equal(isAdapterPreference(null), false);
  assert.equal(isAdapterPreference(undefined), false);
});
