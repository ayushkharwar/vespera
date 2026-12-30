// Procedural equirectangular environment for paint, chrome, glass and water reflections.
// It mirrors the analytic sky palette and adds sun glow, key/fill softboxes, cloud banks,
// layered ridge silhouettes and a warm ground bounce below the horizon.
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

interface Softbox {
  az: number;
  el: number;
  halfWidth: number;
  halfHeight: number;
  color: Rgb;
  gain: number;
  halo: number;
}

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

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

const wrapAngle = (a: number): number => {
  let x = a;
  while (x > Math.PI) x -= Math.PI * 2;
  while (x < -Math.PI) x += Math.PI * 2;
  return x;
};

const hash2 = (x: number, y: number): number => {
  const s = Math.sin(x * 127.1 + y * 311.7 + 17.13) * 43758.5453123;
  return s - Math.floor(s);
};

const valueNoise = (x: number, y: number): number => {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
};

const fbm2 = (x: number, y: number, octaves: number): number => {
  let sum = 0;
  let amp = 0.5;
  let nx = x;
  let ny = y;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(nx, ny) * amp;
    norm += amp;
    nx = nx * 2.03 + 7.1;
    ny = ny * 2.03 + 3.7;
    amp *= 0.5;
  }
  return sum / norm;
};

const boxMask = (az: number, el: number, box: Softbox): number => {
  const daz = wrapAngle(az - box.az);
  // Correct longitude width by cos(el) so boxes keep a consistent angular aspect.
  const ax = Math.abs(daz * Math.cos(el)) / box.halfWidth;
  const ay = Math.abs(el - box.el) / box.halfHeight;
  const r = Math.sqrt(ax * ax + ay * ay);
  return 1 - smoothstep(0.62, 1.0, r);
};

const boxHalo = (az: number, el: number, box: Softbox): number => {
  const daz = wrapAngle(az - box.az);
  const ax = (daz * Math.cos(el)) / box.halfWidth;
  const ay = (el - box.el) / box.halfHeight;
  const r2 = ax * ax + ay * ay;
  return Math.exp(-r2 * 0.55) * box.halo;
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
  const sunAz = Math.atan2(sunZ, sunX);
  const sunEl = Math.asin(Math.max(-1, Math.min(1, sunY)));

  const zenith = rgb(0x05163c);
  const highSky = rgb(0x0d3270);
  const midSky = rgb(0x2c6aa8);
  const lowSky = rgb(0x7ba6c4);
  const horizon = rgb(0xe4b68c);
  const hazeLowColor = rgb(0xf3b987);
  const hazeHighColor = rgb(0xbdd2e2);
  const sunColor = rgb(0xfff3da);
  const sunScatter = rgb(0xffc58c);
  const sunCorona = rgb(0xffd9a8);
  const cloudDark = rgb(0x5f728c);
  const cloudMid = rgb(0xb8a9a0);
  const cloudLight = rgb(0xffe6c8);
  const ridgeFarDark = rgb(0x2b3646);
  const ridgeFarLight = rgb(0x5c6a7c);
  const ridgeNearDark = rgb(0x0e141c);
  const ridgeNearLight = rgb(0x2c3644);
  const ridgeRimColor = rgb(0xf0b583);
  const groundNear = rgb(0x1b1c1e);
  const groundMid = rgb(0x101216);
  const groundDark = rgb(0x040609);
  const horizonBase = addScaled(addScaled(horizon, hazeLowColor, 0.34), hazeHighColor, 0.12);

  // Key and fill softbox shapes plus two warm horizon cloud banks. Their angular placement
  // rotates with the sun azimuth so reflections stay coherent with SUN_DIRECTION.
  const softboxes: Softbox[] = [
    {
      az: sunAz + 0.92,
      el: 0.72,
      halfWidth: 0.26,
      halfHeight: 0.105,
      color: [1.0, 0.94, 0.82],
      gain: 1.25,
      halo: 0.16,
    },
    {
      az: sunAz - 1.55,
      el: 0.5,
      halfWidth: 0.19,
      halfHeight: 0.075,
      color: [0.76, 0.88, 1.0],
      gain: 0.82,
      halo: 0.1,
    },
    {
      az: sunAz + 0.22,
      el: 0.15,
      halfWidth: 0.62,
      halfHeight: 0.05,
      color: [1.0, 0.82, 0.6],
      gain: 0.72,
      halo: 0.12,
    },
    {
      az: sunAz + Math.PI * 0.78,
      el: 0.3,
      halfWidth: 0.34,
      halfHeight: 0.05,
      color: [0.72, 0.84, 0.98],
      gain: 0.42,
      halo: 0.06,
    },
  ];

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
      const sd = Math.max(0, dx * sunX + dy * sunY + dz * sunZ);
      let col: Rgb;

      if (dy > 0) {
        const y = dy;
        // Three-stop Rayleigh-style gradient: warm haze to cyan low sky, deep cobalt zenith.
        let sky = mixRgb(horizon, lowSky, Math.pow(y, 0.22));
        sky = mixRgb(sky, midSky, Math.pow(y, 0.65));
        sky = mixRgb(sky, highSky, Math.pow(y, 1.2));
        sky = mixRgb(sky, zenith, Math.pow(y, 2.4));
        let lit = addScaled(sky, hazeLowColor, Math.pow(1 - y, 14) * 0.34);
        lit = addScaled(lit, hazeHighColor, Math.pow(1 - y, 4.2) * 0.12);
        // Warm Mie forward scatter on the sun side and low above the horizon.
        lit = addScaled(lit, sunScatter, Math.pow(sd, 5) * (1 - y) * 0.2);
        lit = addScaled(lit, sunCorona, Math.pow(sd, 18) * 0.22);
        lit = addScaled(lit, sunScatter, Math.pow(sd, 90) * (0.18 + 0.32 * (1 - y)));

        // Cloud deck on the high plane projection: broad bank plus a thin high cirrus veil.
        const horizonLift = Math.max(y, 0.055);
        const px = dx / horizonLift;
        const pz = dz / horizonLift;
        const bankField =
          fbm2(px * 0.72 + 4.2, pz * 0.72 + 1.7, 4) * 0.82 +
          fbm2(px * 1.9 - 2.6, pz * 1.9 + 8.1, 3) * 0.18;
        const bankMask = smoothstep(0.46, 0.72, bankField);
        const cirrusField = fbm2(px * 0.32 + pz * 0.9 + 9.3, pz * 1.7 - px * 0.35 + 2.2, 3);
        const cirrusMask = smoothstep(0.58, 0.82, cirrusField) * smoothstep(0.18, 0.5, y);
        const fade = smoothstep(0.012, 0.16, y) * (1 - smoothstep(0.9, 1.0, y) * 0.6);
        const cloudShape = Math.max(bankMask, cirrusMask * 0.65) * fade;
        const edgeLight = clamp(sd * 1.5 + bankField * 0.4 + 0.2, 0, 1);
        let cloudCol = mixRgb(cloudDark, cloudMid, smoothstep(0.35, 0.72, edgeLight));
        cloudCol = mixRgb(cloudCol, cloudLight, smoothstep(0.62, 1.0, edgeLight));
        cloudCol = addScaled(cloudCol, sunColor, Math.pow(sd, 6) * 0.55);
        lit = mixRgb(lit, cloudCol, cloudShape * 0.78);

        // Softbox reflections: visible rectangular bright shapes for chrome and clearcoat.
        for (let b = 0; b < softboxes.length; b++) {
          const box = softboxes[b];
          const mask = boxMask(az, el, box);
          if (mask > 0) lit = addScaled(lit, box.color, mask * box.gain);
          const halo = boxHalo(az, el, box);
          if (halo > 0.001) lit = addScaled(lit, box.color, halo);
        }

        // Sun glow, corona and disc. Slightly wide so the highlight survives PMREM filtering.
        const glow = Math.pow(sd, 110) * 0.6 + Math.pow(sd, 9) * 0.16;
        const disc = Math.pow(sd, 1600) * 6.0 + Math.pow(sd, 420) * 1.8 + Math.pow(sd, 120) * 0.5;
        col = addScaled(lit, sunColor, glow + disc);
      } else {
        // Layered ridge silhouettes: a tall dark near ridge in front of a hazy far ridge.
        const ridgeFar = Math.max(
          0.045,
          0.06 +
            0.028 * Math.sin(az * 1.8 + 0.45) +
            0.018 * Math.sin(az * 4.3 - 1.1) +
            0.008 * Math.sin(az * 9.5 + 0.9) +
            0.004 * Math.sin(az * 19.0 + 2.1),
        );
        const ridgeNear = Math.max(
          ridgeFar + 0.025,
          ridgeFar +
            0.07 +
            0.034 * Math.sin(az * 2.3 - 0.7) +
            0.022 * Math.sin(az * 5.1 + 1.6) +
            0.012 * Math.sin(az * 11.0 - 0.4) +
            0.006 * Math.sin(az * 27.0 + 1.3),
        );
        const sunSide = Math.max(0, (dx * sunX + dz * sunZ) / Math.max(0.001, Math.hypot(sunX, sunZ)));
        if (dy > -ridgeFar) {
          // Far ridge: blue haze body with a warm sun-facing crest line.
          const lift = smoothstep(-ridgeFar, 0.0, dy);
          const body = mixRgb(ridgeFarDark, ridgeFarLight, 0.32 + 0.24 * Math.sin(az * 4.3 + 1.3) + 0.2 * sunSide);
          const hazed = mixRgb(body, horizonBase, 0.25 + 0.25 * (1 - lift));
          col = mixRgb(hazed, ridgeRimColor, Math.pow(lift, 3.0) * (0.22 + 0.5 * sunSide));
        } else if (dy > -ridgeNear) {
          // Near ridge: basalt dark with subtle facet shading and a thin warm rim.
          const lift = smoothstep(-ridgeNear, -ridgeFar, dy);
          const facet = 0.5 + 0.5 * Math.sin(az * 13.0 + dy * 47.0);
          const body = mixRgb(ridgeNearDark, ridgeNearLight, 0.18 + facet * 0.3 + sunSide * 0.22);
          col = mixRgb(body, ridgeRimColor, Math.pow(lift, 5.0) * (0.14 + 0.5 * sunSide));
        } else {
          const toGround = smoothstep(-ridgeNear, -0.24, dy);
          const toDark = smoothstep(0.12, 0.98, -dy);
          const bounce = mixRgb(groundNear, groundMid, toGround);
          col = mixRgb(bounce, groundDark, toDark);
        }
        // A soft warm horizon seam just under the ridge base ties ground to sky.
        const seam = smoothstep(-0.35, -ridgeNear, dy) * (1 - smoothstep(-ridgeNear, -ridgeNear + 0.01, dy));
        if (seam > 0) col = addScaled(col, horizonBase, seam * 0.12);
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
