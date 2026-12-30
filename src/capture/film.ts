// Multi-exposure PNG film capture from the final post pipeline, without the DOM HUD.
import {
  NoColorSpace,
  RGBAFormat,
  RenderTarget,
  UnsignedByteType,
  Vector2,
  type WebGPURenderer,
} from 'three/webgpu';

export interface FilmCaptureOptions {
  /** Exposure offsets in stops, e.g. [-2, 0, +2]. Defaults to [-1, 0, 1]. */
  exposureStops?: number[];
  /** Trigger one PNG download per frame. Defaults to true. */
  download?: boolean;
  /** Optional output width in pixels. Defaults to the renderer drawing buffer width. */
  width?: number;
  /** Optional output height in pixels. Defaults to the renderer drawing buffer height. */
  height?: number;
}

export interface FilmFrame {
  stop: number;
  multiplier: number;
  dataUrl: string;
  width: number;
  height: number;
}

export interface FilmCaptureResult {
  width: number;
  height: number;
  baseExposure: number;
  frames: FilmFrame[];
}

/** What FilmCapture needs from the running app. */
export interface FilmCaptureHost {
  renderer: WebGPURenderer;
  /** Exposure in EV used by the live frame. */
  baseExposure: number;
  /** Renders the current frame through the final post pipeline into `target` at the requested size. */
  renderToTarget: (target: RenderTarget, width: number, height: number) => void;
  /** Prefix for downloaded file names. */
  filePrefix?: string;
}

export const DEFAULT_EXPOSURE_STOPS: readonly number[] = [-1, 0, 1];
export const MIN_EXPOSURE_STOP = -12;
export const MAX_EXPOSURE_STOP = 12;

/** Converts an exposure offset in stops to a linear multiplier: 2^stop. */
export function exposureMultiplier(stop: number): number {
  if (!Number.isFinite(stop)) {
    throw new RangeError(`Exposure stop must be finite: ${stop}`);
  }
  return 2 ** stop;
}

/** Drops invalid stops, clamps the rest to a safe range, and falls back to the defaults. */
export function normalizeExposureStops(stops?: readonly number[]): number[] {
  if (!stops || stops.length === 0) return [...DEFAULT_EXPOSURE_STOPS];
  const valid: number[] = [];
  for (const stop of stops) {
    if (!Number.isFinite(stop)) continue;
    valid.push(Math.max(MIN_EXPOSURE_STOP, Math.min(MAX_EXPOSURE_STOP, stop)));
  }
  return valid.length > 0 ? valid : [...DEFAULT_EXPOSURE_STOPS];
}

/** Resolves capture dimensions from the drawing buffer plus optional integer overrides. */
export function resolveCaptureSize(
  bufferWidth: number,
  bufferHeight: number,
  width?: number,
  height?: number,
): { width: number; height: number } {
  const fallback = (value: number): number => (Number.isFinite(value) && value > 0 ? Math.round(value) : 1);
  const pick = (requested: number | undefined, buffer: number): number => {
    if (requested === undefined || !Number.isFinite(requested) || requested <= 0) return fallback(buffer);
    return Math.max(1, Math.round(requested));
  };
  return {
    width: pick(width, bufferWidth),
    height: pick(height, bufferHeight),
  };
}

/** Aspect ratio for a capture target, falling back to square for invalid dimensions. */
export function captureAspect(width: number, height: number): number {
  const w = Number.isFinite(width) && width > 0 ? width : 1;
  const h = Number.isFinite(height) && height > 0 ? height : 1;
  return w / h;
}

/** Safe file name fragment for an exposure stop, e.g. -1 becomes "m1", +2 becomes "p2". */
export function formatStopLabel(stop: number): string {
  if (stop === 0) return '0';
  const sign = stop > 0 ? 'p' : 'm';
  return `${sign}${String(Math.abs(stop)).replace('.', '_')}`;
}

/** Builds the PNG download name for one exposure stop. */
export function filmFileName(stop: number, stamp: string, prefix = 'vespera_film'): string {
  return `${prefix}_${stamp}_stop_${formatStopLabel(stop)}.png`;
}

function captureStamp(): string {
  return new Date().toISOString().replace(/[-:.]/g, '').slice(0, 15);
}

export class FilmCapture {
  readonly available = true;

  /**
   * Captures the current rendered frame at each exposure stop into an offscreen RGBA8 target,
   * reads it back through WebGPU, and encodes each frame as a PNG data URL.
   * The HUD is DOM-only and never appears in these frames.
   */
  async capture(host: FilmCaptureHost, options: FilmCaptureOptions = {}): Promise<FilmCaptureResult> {
    const renderer = host.renderer;
    const buffer = renderer.getDrawingBufferSize(new Vector2());
    const { width, height } = resolveCaptureSize(buffer.x, buffer.y, options.width, options.height);
    const stops = normalizeExposureStops(options.exposureStops);
    const download = options.download ?? true;
    const baseExposure = Number.isFinite(host.baseExposure) ? host.baseExposure : 1;
    const prefix = host.filePrefix ?? 'vespera_film';
    const stamp = captureStamp();

    const target = new RenderTarget(width, height, {
      format: RGBAFormat,
      type: UnsignedByteType,
      depthBuffer: false,
      stencilBuffer: false,
      samples: 0,
    });
    target.texture.name = 'FilmCapture';
    target.texture.colorSpace = NoColorSpace;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      target.dispose();
      throw new Error('FilmCapture: 2D canvas context is unavailable');
    }

    const previousTarget = renderer.getRenderTarget();
    const previousExposure = renderer.toneMappingExposure;
    const frames: FilmFrame[] = [];
    try {
      for (const stop of stops) {
        const multiplier = exposureMultiplier(stop);
        renderer.toneMappingExposure = baseExposure * multiplier;
        host.renderToTarget(target, width, height);
        const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
        // WebGPU readback rows are already top-to-bottom, which matches ImageData and PNG.
        const rgba = new Uint8ClampedArray(width * height * 4);
        rgba.set(pixels as Uint8Array);
        for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
        const image = new ImageData(rgba, width, height);
        ctx.putImageData(image, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        frames.push({ stop, multiplier, dataUrl, width, height });
        if (download) downloadPng(dataUrl, filmFileName(stop, stamp, prefix));
      }
    } finally {
      renderer.setRenderTarget(previousTarget);
      renderer.toneMappingExposure = previousExposure;
      target.dispose();
    }

    return { width, height, baseExposure, frames };
  }
}

/** Triggers a browser download for a PNG data URL. */
export function downloadPng(dataUrl: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
