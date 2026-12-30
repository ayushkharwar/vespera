// WebGPU adapter preference selection from the page query string.

export type AdapterPreference = 'high-performance' | 'low-power';

export const ADAPTER_PREFERENCES: readonly AdapterPreference[] = ['high-performance', 'low-power'];

export function isAdapterPreference(value: string | null | undefined): value is AdapterPreference {
  return value === 'high-performance' || value === 'low-power';
}

/**
 * Reads ?adapter=high-performance|low-power; defaults to high-performance.
 * low-power selects the integrated GPU on hybrid systems, which avoids the
 * Chromium 151 NVIDIA Vulkan swapchain import failure on this machine.
 */
export function detectAdapterPreference(search: string): AdapterPreference {
  const value = new URLSearchParams(search).get('adapter');
  return isAdapterPreference(value) ? value : 'high-performance';
}
