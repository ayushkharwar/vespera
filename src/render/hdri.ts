// HDR image-based environment for Vespera.
// Loads the CC0 Poly Haven pure-sky HDRI with three HDRLoader, measures the sun from the
// brightest pixel and derives the yaw that aligns the visible HDRI sun with the world sun.
import {
  ClampToEdgeWrapping,
  DataUtils,
  EquirectangularReflectionMapping,
  FloatType,
  HalfFloatType,
  RepeatWrapping,
  type DataTexture,
  type Texture,
} from 'three/webgpu';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

/** Poly Haven asset id of the daylight pure-sky HDRI. */
export const HDRI_ASSET_ID = 'kloofendal_48d_partly_cloudy_puresky';
/** File name stored under public/assets/sky. */
export const HDRI_FILE_NAME = `${HDRI_ASSET_ID}_2k.hdr`;
/** Public URL of the HDRI in development and production builds. */
export const HDRI_URL = `/assets/sky/${HDRI_FILE_NAME}`;

export interface HdriSunPosition {
  /** Sun azimuth in radians using atan2(z, x), matching equirectangular u. */
  azimuth: number;
  /** Sun elevation above the horizon in radians. */
  elevation: number;
  /** Peak linear luminance of the sun disc. */
  peakLuminance: number;
}

export interface HdriEnvironment {
  texture: DataTexture;
  source: string;
  sun: HdriSunPosition;
}

const luminanceOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * Locates the sun in an equirectangular HDR texture by scanning for its brightest pixel.
 * File row 0 is the zenith row: HDRLoader sets flipY so texture v runs bottom to top.
 */
export function measureHdriSun(texture: Texture): HdriSunPosition {
  const image = texture.image as { data?: ArrayLike<number>; width?: number; height?: number } | null;
  const data = image?.data;
  const width = image?.width ?? 0;
  const height = image?.height ?? 0;
  if (!data || width <= 0 || height <= 0) {
    throw new Error('HDR texture has no pixel data to measure the sun');
  }
  const half = texture.type === HalfFloatType;
  const float = texture.type === FloatType;
  if (!half && !float) {
    throw new Error('HDR texture is not floating point');
  }
  const pixelCount = width * height;
  let bestIndex = 0;
  if (half) {
    // Positive half-float bit patterns sort in the same order as their numeric values.
    let bestValue = -1;
    for (let i = 0; i < pixelCount; i++) {
      const o = i * 4;
      const value = Math.max(data[o] as number, data[o + 1] as number, data[o + 2] as number);
      if (value > bestValue) {
        bestValue = value;
        bestIndex = i;
      }
    }
  } else {
    let bestValue = -Infinity;
    for (let i = 0; i < pixelCount; i++) {
      const o = i * 4;
      const value = luminanceOf(data[o] as number, data[o + 1] as number, data[o + 2] as number);
      if (value > bestValue) {
        bestValue = value;
        bestIndex = i;
      }
    }
  }
  const o = bestIndex * 4;
  const r = half ? DataUtils.fromHalfFloat(data[o] as number) : (data[o] as number);
  const g = half ? DataUtils.fromHalfFloat(data[o + 1] as number) : (data[o + 1] as number);
  const b = half ? DataUtils.fromHalfFloat(data[o + 2] as number) : (data[o + 2] as number);
  const x = bestIndex % width;
  const y = (bestIndex - x) / width;
  // Pixel centres match the equirectangular sampling convention: u = atan2(z, x) / 2pi + 0.5,
  // v = asin(y) / pi + 0.5, with file row 0 at v = 1.
  const u = (x + 0.5) / width;
  const v = (y + 0.5) / height;
  return {
    azimuth: (u - 0.5) * Math.PI * 2,
    elevation: (0.5 - v) * Math.PI,
    peakLuminance: luminanceOf(r, g, b),
  };
}

/** Yaw that rotates the HDRI sun azimuth onto the world sun azimuth. */
export function sunAlignmentYaw(
  sun: Pick<HdriSunPosition, 'azimuth'>,
  targetDirection: { x: number; y: number; z: number },
): number {
  const targetAzimuth = Math.atan2(targetDirection.z, targetDirection.x);
  let yaw = targetAzimuth - sun.azimuth;
  while (yaw > Math.PI) yaw -= Math.PI * 2;
  while (yaw < -Math.PI) yaw += Math.PI * 2;
  return yaw;
}

/** Loads an equirectangular HDR texture and measures its sun position. */
export async function loadHdriEnvironment(url: string = HDRI_URL): Promise<HdriEnvironment> {
  const loader = new HDRLoader();
  const texture = await loader.loadAsync(url);
  texture.name = 'vesperaHdriEnvironment';
  texture.mapping = EquirectangularReflectionMapping;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  const sun = measureHdriSun(texture);
  const source = url === HDRI_URL ? HDRI_FILE_NAME : decodeURIComponent(url.split('/').pop() || url);
  return { texture, source, sun };
}
