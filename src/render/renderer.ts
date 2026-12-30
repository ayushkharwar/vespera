// WebGPU renderer setup: adapter pre-flight, reversed depth, tone mapping, shadow map.
import { ACESFilmicToneMapping, AgXToneMapping, PCFShadowMap, WebGPURenderer } from 'three/webgpu';
import { effectivePixelRatio, type QualityBudget } from '../core/quality';
import type { AdapterPreference } from './adapter';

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

async function acquireGpu(
  preference: AdapterPreference = 'high-performance',
): Promise<{ adapter: AdapterLike; device: DeviceLike; adapterInfo: string }> {
  const gpu = gpuOf();
  const preferenceLog = `preference=${preference}`;
  if (!gpu) {
    throw new BootError(
      'WebGPU is not available in this browser',
      'navigator.gpu is undefined. This slice needs WebGPU. Use a recent Chromium or Chrome build with WebGPU enabled.',
    );
  }
  let adapter: AdapterLike | null = null;
  let firstError = '';
  const attempts: Array<{ powerPreference?: AdapterPreference }> = [
    { powerPreference: preference },
    {},
  ];
  for (const options of attempts) {
    try {
      adapter = await gpu.requestAdapter(options);
    } catch (err) {
      if (!firstError) firstError = err instanceof Error ? err.message : String(err);
    }
    if (adapter) break;
  }
  if (!adapter) {
    throw new BootError(
      'No WebGPU adapter is available on this machine',
      firstError
        ? `requestAdapter(${preferenceLog}) failed: ${firstError}`
        : `requestAdapter(${preferenceLog}) returned null. The GPU may be blocklisted, disabled, or the browser was started without WebGPU flags.`,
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

/** Active tone mapping operator name exposed to debug and QA. */
export const TONE_MAPPING_NAME = 'AgX';
/** Base tone mapping exposure shared by live frames and film capture. */
export const BASE_EXPOSURE = 1.12;

export interface RendererBundle {
  renderer: WebGPURenderer;
  canvas: HTMLCanvasElement;
  backend: string;
  adapterInfo: string;
}

export async function createRenderer(
  canvas: HTMLCanvasElement,
  quality: QualityBudget,
  adapterPreference: AdapterPreference = 'high-performance',
): Promise<RendererBundle> {
  const { device, adapterInfo } = await acquireGpu(adapterPreference);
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
    renderer.toneMapping = TONE_MAPPING_NAME === 'AgX' ? AgXToneMapping : ACESFilmicToneMapping;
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
