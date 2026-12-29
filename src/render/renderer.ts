// WebGPU renderer setup: adapter pre-flight, reversed depth, tone mapping, shadow map.
import { ACESFilmicToneMapping, PCFShadowMap, WebGPURenderer } from 'three/webgpu';
import { effectivePixelRatio, type QualityBudget } from '../core/quality';

/** User-facing boot failure with a readable title and technical detail. */
export class BootError extends Error {
  constructor(
    readonly title: string,
    readonly detail: string,
  ) {
    super(title);
    this.name = 'BootError';
  }
}

interface AdapterInfoLike {
  vendor?: string;
  architecture?: string;
  device?: string;
  description?: string;
}

interface AdapterLike {
  info?: AdapterInfoLike;
  requestDevice(descriptor?: Record<string, unknown>): Promise<DeviceLike>;
}

interface DeviceLike {
  lost?: Promise<unknown>;
}

interface GpuLike {
  requestAdapter(options?: { powerPreference?: 'low-power' | 'high-performance' }): Promise<AdapterLike | null>;
}

function gpuOf(): GpuLike | undefined {
  return (navigator as unknown as { gpu?: GpuLike }).gpu;
}

async function acquireGpu(): Promise<{ adapter: AdapterLike; device: DeviceLike; adapterInfo: string }> {
  const gpu = gpuOf();
  if (!gpu) {
    throw new BootError(
      'WebGPU is not available in this browser',
      'navigator.gpu is undefined. This slice needs WebGPU. Use a recent Chromium or Chrome build with WebGPU enabled.',
    );
  }
  let adapter: AdapterLike | null = null;
  let firstError = '';
  try {
    adapter = await gpu.requestAdapter({ powerPreference: 'high-performance' });
  } catch (err) {
    firstError = err instanceof Error ? err.message : String(err);
  }
  if (!adapter) {
    try {
      adapter = await gpu.requestAdapter();
    } catch (err) {
      if (!firstError) firstError = err instanceof Error ? err.message : String(err);
    }
  }
  if (!adapter) {
    throw new BootError(
      'No WebGPU adapter is available on this machine',
      firstError
        ? `requestAdapter() failed: ${firstError}`
        : 'requestAdapter() returned null. The GPU may be blocklisted, disabled, or the browser was started without WebGPU flags.',
    );
  }
  const info = adapter.info ?? {};
  const parts = [info.vendor, info.architecture, info.description || info.device].filter((v): v is string => Boolean(v));
  let device: DeviceLike;
  try {
    device = await adapter.requestDevice();
  } catch (err) {
    throw new BootError(
      'WebGPU device initialization failed',
      err instanceof Error ? `${err.name}: ${err.message}` : String(err),
    );
  }
  return { adapter, device, adapterInfo: parts.length > 0 ? parts.join(' · ') : 'WebGPU adapter' };
}

/** Checks navigator.gpu and a real adapter; returns a readable adapter description. */
export async function checkWebGPUAdapter(): Promise<string> {
  const gpu = gpuOf();
  if (!gpu) {
    throw new BootError(
      'WebGPU is not available in this browser',
      'navigator.gpu is undefined. This slice needs WebGPU. Use a recent Chromium or Chrome build with WebGPU enabled.',
    );
  }
  const adapter = (await gpu.requestAdapter({ powerPreference: 'high-performance' })) ?? (await gpu.requestAdapter());
  if (!adapter) {
    throw new BootError(
      'No WebGPU adapter is available on this machine',
      'requestAdapter() returned null. The GPU may be blocklisted, disabled, or the browser was started without WebGPU flags.',
    );
  }
  const info = adapter.info ?? {};
  const parts = [info.vendor, info.architecture, info.description || info.device].filter((v): v is string => Boolean(v));
  return parts.length > 0 ? parts.join(' · ') : 'WebGPU adapter';
}

/** Base tone mapping exposure shared by live frames and film capture. */
export const BASE_EXPOSURE = 1.02;

export interface RendererBundle {
  renderer: WebGPURenderer;
  canvas: HTMLCanvasElement;
  backend: string;
  adapterInfo: string;
}

export async function createRenderer(canvas: HTMLCanvasElement, quality: QualityBudget): Promise<RendererBundle> {
  const { device, adapterInfo } = await acquireGpu();
  const context = canvas.getContext('webgpu');
  if (!context) {
    throw new BootError('WebGPU canvas context unavailable', 'The browser could not create a WebGPU canvas context.');
  }

  let renderer: WebGPURenderer;
  try {
    renderer = new WebGPURenderer({
      canvas,
      context,
      device: device as GPUDevice,
      antialias: quality.antialias,
      alpha: false,
      powerPreference: 'high-performance',
      forceWebGL: false,
      reversedDepthBuffer: true,
    });
    renderer.setPixelRatio(effectivePixelRatio(quality, window.devicePixelRatio || 1));
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = BASE_EXPOSURE;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFShadowMap;
    await renderer.init();
  } catch (err) {
    const detail = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    throw new BootError('WebGPU device initialization failed', detail);
  }

  const backend = renderer.backend as unknown as { isWebGPUBackend?: boolean };
  if (backend?.isWebGPUBackend !== true) {
    renderer.dispose();
    throw new BootError(
      'WebGPU backend did not initialize',
      'The renderer fell back to WebGL 2. This slice requires a working WebGPU backend (WebGPU adapter and device).',
    );
  }

  return { renderer, canvas, backend: 'WebGPU', adapterInfo };
}
