// Procedural equirectangular environment for paint, chrome and glass reflections.
// It mirrors the analytic sky palette and adds a dark ridge and ground band below the horizon.
import {
  ClampToEdgeWrapping,
  DataTexture,
  EquirectangularReflectionMapping,
  LinearFilter,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  UnsignedByteType,
} from 'three/webgpu';

type Rgb = [number, number, number];

const srgbChannelToLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

const linearToSrgbByte = (v: number): number => {
  const c = v <= 0 ? 0 : v >= 1 ? 1 : v;
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(s * 255);
};

const rgb = (hex: number): Rgb => [
  srgbChannelToLinear(((hex >> 16) & 0xff) / 255),
  srgbChannelToLinear(((hex >> 8) & 0xff) / 255),
  srgbChannelToLinear((hex & 0xff) / 255),
];

const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

const addScaled = (a: Rgb, b: Rgb, k: number): Rgb => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export const ENVIRONMENT_WIDTH = 256;
export const ENVIRONMENT_HEIGHT = 128;

/** Builds a small sRGB equirectangular DataTexture that matches the Vespera analytic sky. */
export function createEnvironmentTexture(
  sunDirection: { x: number; y: number; z: number },
  width = ENVIRONMENT_WIDTH,
  height = ENVIRONMENT_HEIGHT,
): DataTexture {
  const sunLen = Math.hypot(sunDirection.x, sunDirection.y, sunDirection.z) || 1;
  const sunX = sunDirection.x / sunLen;
  const sunY = sunDirection.y / sunLen;
  const sunZ = sunDirection.z / sunLen;

  const zenith = rgb(0x081d45);
  const midSky = rgb(0x2c5f9f);
  const horizon = rgb(0xd2a883);
  const hazeLowColor = rgb(0xf3b987);
  const hazeHighColor = rgb(0xbdd2e2);
  const sunColor = rgb(0xfff0cf);
  const sunScatter = rgb(0xffc58c);
  const mountainDark = rgb(0x1a222c);
  const mountainLight = rgb(0x3a4652);
  const groundMid = rgb(0x151a21);
  const groundDark = rgb(0x090c11);
  const horizonBase = addScaled(addScaled(horizon, hazeLowColor, 0.34), hazeHighColor, 0.12);

  const data = new Uint8Array(width * height * 4);
  let offset = 0;
  for (let j = 0; j < height; j++) {
    // Row 0 is the nadir so texture v matches the equirect v convention of the analytic sky.
    const v = (j + 0.5) / height;
    const el = (v - 0.5) * Math.PI;
    const cosEl = Math.cos(el);
    const dy = Math.sin(el);
    for (let i = 0; i < width; i++) {
      const u = (i + 0.5) / width;
      const az = (u - 0.5) * Math.PI * 2;
      const dx = cosEl * Math.cos(az);
      const dz = cosEl * Math.sin(az);
      let col: Rgb;

      if (dy > 0) {
        const y = dy;
        const sky = mixRgb(mixRgb(horizon, midSky, Math.pow(y, 0.3)), zenith, Math.pow(y, 0.8));
        let lit = addScaled(sky, hazeLowColor, Math.pow(1 - y, 16) * 0.34);
        lit = addScaled(lit, hazeHighColor, Math.pow(1 - y, 4.5) * 0.12);
        const sd = Math.max(0, dx * sunX + dy * sunY + dz * sunZ);
        lit = addScaled(lit, sunScatter, Math.pow(sd, 5) * (1 - y) * 0.16);
        // Slightly wider than the dome disc so the sun still reads after PMREM filtering.
        const glow = Math.pow(sd, 110) * 0.55 + Math.pow(sd, 9) * 0.16;
        const disc = Math.pow(sd, 1400) * 3.2 + Math.pow(sd, 320) * 0.9;
        col = addScaled(lit, sunColor, glow + disc);
      } else {
        const ridge = Math.max(
          0.014,
          0.038 +
            0.02 * Math.sin(az * 2.0 + 0.55) +
            0.013 * Math.sin(az * 5.0 - 1.1) +
            0.006 * Math.sin(az * 11.0 + 0.9) +
            0.003 * Math.sin(az * 23.0 + 2.0),
        );
        if (dy > -ridge) {
          // Ridge silhouette warming into the horizon haze at its crest.
          const lift = smoothstep(-ridge, 0.0, dy);
          const body = mixRgb(mountainDark, mountainLight, 0.35 + 0.3 * Math.sin(az * 4.0 + 1.3));
          col = mixRgb(body, horizonBase, Math.pow(lift, 3.0) * 0.7);
        } else {
          const toGround = smoothstep(-ridge, -0.2, dy);
          const toDark = smoothstep(0.15, 0.95, -dy);
          col = mixRgb(mixRgb(mountainDark, groundMid, toGround), groundDark, toDark);
        }
      }

      data[offset++] = linearToSrgbByte(col[0]);
      data[offset++] = linearToSrgbByte(col[1]);
      data[offset++] = linearToSrgbByte(col[2]);
      data[offset++] = 255;
    }
  }

  const texture = new DataTexture(data, width, height, RGBAFormat, UnsignedByteType);
  texture.name = 'vesperaEnvironment';
  texture.mapping = EquirectangularReflectionMapping;
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.wrapS = RepeatWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}
