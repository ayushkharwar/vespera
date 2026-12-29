// TSL / node materials for the car and the Vespera slice.
import {
  BackSide,
  Color,
  DoubleSide,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
} from 'three/webgpu';
import {
  cameraPosition,
  clamp,
  color,
  dot,
  float,
  max,
  mix,
  mx_noise_float,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  sin,
  time,
  vec3,
} from 'three/tsl';
import type { CarMaterials } from '../vehicle/huayra';

/** Original livery: Blu Vespera paint, exposed carbon aero, tan leather. */
export function createCarMaterials(): CarMaterials {
  const paint = new MeshPhysicalNodeMaterial({
    color: new Color(0x0d3b94),
    metalness: 0.72,
    roughness: 0.3,
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
  });
  paint.name = 'paint';
  const carbon = new MeshPhysicalNodeMaterial({
    color: new Color(0x121316),
    metalness: 0.35,
    roughness: 0.42,
    clearcoat: 0.5,
    clearcoatRoughness: 0.25,
  });
  carbon.name = 'carbon';
  const glass = new MeshPhysicalNodeMaterial({
    color: new Color(0x8fb2cf),
    metalness: 0.0,
    roughness: 0.04,
    transparent: true,
    opacity: 0.3,
    side: DoubleSide,
    depthWrite: false,
  });
  glass.name = 'glass';
  const chrome = new MeshStandardNodeMaterial({ color: new Color(0xdfe4ea), metalness: 1.0, roughness: 0.14 });
  chrome.name = 'chrome';
  const rubber = new MeshStandardNodeMaterial({ color: new Color(0x0c0c0d), metalness: 0.0, roughness: 0.92 });
  rubber.name = 'rubber';
  const rim = new MeshStandardNodeMaterial({ color: new Color(0x9aa0a8), metalness: 0.92, roughness: 0.26 });
  rim.name = 'rim';
  const brake = new MeshStandardNodeMaterial({ color: new Color(0x7e8186), metalness: 0.85, roughness: 0.32 });
  brake.name = 'brake';
  const interior = new MeshStandardNodeMaterial({ color: new Color(0xb08152), metalness: 0.0, roughness: 0.72 });
  interior.name = 'interior';
  const lens = new MeshStandardNodeMaterial({
    color: new Color(0xfff4d8),
    emissive: new Color(0xfff0c6),
    emissiveIntensity: 1.4,
    roughness: 0.18,
    metalness: 0.1,
  });
  lens.name = 'lens';
  const lensRear = new MeshStandardNodeMaterial({
    color: new Color(0xff2a18),
    emissive: new Color(0xff1c12),
    emissiveIntensity: 1.5,
    roughness: 0.25,
    metalness: 0.1,
  });
  lensRear.name = 'lensRear';
  return { paint, carbon, glass, chrome, rubber, rim, brake, interior, lens, lensRear };
}

/** Analytic sky: zenith-horizon gradient, sun disc, glow and two height-haze layers. */
export function createSkyMaterial(sunDirection: { x: number; y: number; z: number }): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
  const dir = normalize(positionLocal);
  const sunDir = normalize(vec3(sunDirection.x, sunDirection.y, sunDirection.z));
  const y = clamp(dir.y, 0.0, 1.0);
  const zenith = color(0x0a2352);
  const midSky = color(0x2e5f9f);
  const horizon = color(0xc9a98c);
  const sky = mix(mix(horizon, midSky, pow(y, float(0.3))), zenith, pow(y, float(0.8)));
  // Two-layer height haze: dense warm layer hugging the horizon, thin cooler veil above.
  const hazeLow = pow(float(1).sub(y), float(18)).mul(0.42);
  const hazeHigh = pow(float(1).sub(y), float(4.5)).mul(0.11);
  let col = sky.add(color(0xf0b184).mul(hazeLow)).add(color(0xc3d2dd).mul(hazeHigh));
  const sd = max(dot(dir, sunDir), 0.0);
  const disc = pow(sd, float(5200)).mul(7.0);
  const glow = pow(sd, float(110)).mul(0.55).add(pow(sd, float(9)).mul(0.16));
  col = col.add(color(0xfff0cf).mul(disc.add(glow)));
  const below = clamp(dir.y.negate().mul(14.0), 0.0, 1.0);
  col = mix(col, color(0xa8b3bb), below);
  mat.colorNode = col;
  mat.name = 'sky';
  return mat;
}

/** Dark tarn water with animated ripple tint and grazing-angle sky reflection. */
export function createWaterMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial({ roughness: 0.07, metalness: 0.25 });
  const p = positionWorld;
  const waveA = sin(p.x.mul(0.42).add(time.mul(0.85))).mul(sin(p.z.mul(0.33).sub(time.mul(0.7))));
  const waveB = sin(p.x.mul(1.35).sub(p.z.mul(0.95)).add(time.mul(1.6)));
  const ripple = float(1.0).add(waveA.mul(0.06)).add(waveB.mul(0.025));
  const viewDir = normalize(cameraPosition.sub(p));
  const grazing = pow(float(1.0).sub(clamp(viewDir.y, 0.0, 1.0)), float(2.6));
  const deep = color(0x0c2a34);
  const skyTint = color(0x97bcd9);
  mat.colorNode = mix(deep.mul(ripple), skyTint, grazing.mul(0.68));
  mat.name = 'water';
  return mat;
}

export function createRoadMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.86, metalness: 0.0 });
  const macro = mx_noise_float(vec3(positionWorld.x.mul(0.11), 4.0, positionWorld.z.mul(0.11)));
  const grain = mx_noise_float(vec3(positionWorld.x.mul(1.9), 0.0, positionWorld.z.mul(1.9)));
  const base = mix(color(0x26292e), color(0x3b3f45), macro.mul(0.5).add(0.5));
  mat.colorNode = base.mul(grain.mul(0.1).add(0.95));
  mat.name = 'asphalt';
  return mat;
}

export function createLanePaintMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ color: new Color(0xd9d4c4), roughness: 0.62, metalness: 0.0 });
  mat.name = 'lanePaint';
  return mat;
}

export function createTerrainMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.96, metalness: 0.0 });
  mat.name = 'terrain';
  return mat;
}

export function createRockMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ color: new Color(0x24272c), roughness: 0.9, metalness: 0.05, flatShading: true });
  mat.name = 'rock';
  return mat;
}

export function createTussockMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ color: new Color(0x8a7a4a), roughness: 0.95, metalness: 0.0 });
  mat.name = 'tussock';
  return mat;
}

export function createPineMaterials(): { trunk: MeshStandardNodeMaterial; foliage: MeshStandardNodeMaterial } {
  const trunk = new MeshStandardNodeMaterial({ color: new Color(0x2b2119), roughness: 0.95 });
  trunk.name = 'pineTrunk';
  const foliage = new MeshStandardNodeMaterial({ color: new Color(0x1d3326), roughness: 0.92 });
  foliage.name = 'pineFoliage';
  return { trunk, foliage };
}

export function createConcreteMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ color: new Color(0x4a4c50), roughness: 0.9, metalness: 0.0 });
  mat.name = 'concrete';
  return mat;
}
