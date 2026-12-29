// TSL / node materials for the car and the Vespera slice.
import {
  BackSide,
  Color,
  DoubleSide,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
  type Texture,
} from 'three/webgpu';
import {
  abs,
  atan,
  cameraPosition,
  clamp,
  color,
  dot,
  floor,
  float,
  fract,
  length,
  max,
  mix,
  mod,
  mx_noise_float,
  normalize,
  normalLocal,
  normalView,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  sin,
  smoothstep,
  time,
  vec2,
  vec3,
} from 'three/tsl';
import type { CarMaterials } from '../vehicle/huayra';

type FloatNode = Node<'float'>;

interface WeaveSample {
  color: Node<'vec3'>;
  roughness: FloatNode;
  dome: FloatNode;
}

/**
 * One planar projection of an exposed 2x2 twill carbon weave.
 * Warp tows run over two weft tows then under two, shifted one cell per row and column.
 */
function carbonWeave(u: FloatNode, v: FloatNode, cellSize: number): WeaveSample {
  const a = u.div(cellSize);
  const b = v.div(cellSize);
  const ia = floor(a);
  const ib = floor(b);
  const fa = fract(a);
  const fb = fract(b);
  const phase = mod(ia.add(ib), 4.0);
  const warp = float(1.0).sub(smoothstep(1.85, 2.15, phase));
  // Warp tows have fibres running along v, weft tows along u.
  const across = mix(fb, fa, warp);
  const along = mix(fa, fb, warp);
  const dome = sin(across.mul(Math.PI));
  const fibre = sin(across.mul(31.0).add(along.mul(5.5)).add(ia.add(ib).mul(1.7)));
  const shade = mix(float(0.52), float(1.0), dome).mul(fibre.mul(0.07).add(0.93));
  const warpColor = color(0x36414f);
  const weftColor = color(0x13171e);
  const base = mix(weftColor, warpColor, warp).mul(shade);
  const rough = mix(float(0.45), float(0.29), warp).sub(dome.mul(0.05));
  return { color: base.mul(1.35), roughness: rough, dome };
}

function attachEnvironment<T extends MeshPhysicalNodeMaterial | MeshStandardNodeMaterial>(
  material: T,
  environment: Texture | null | undefined,
  intensity: number,
): T {
  material.envMapIntensity = intensity;
  if (environment) material.envMap = environment;
  return material;
}

/** Original livery: Blu Vespera paint, exposed carbon aero, tan leather. */
export function createCarMaterials(environment?: Texture | null): CarMaterials {
  // ---------------------------------------------------------------- Blu Vespera paint
  const paint = new MeshPhysicalNodeMaterial({
    color: new Color(0x1447b0),
    metalness: 0.72,
    roughness: 0.28,
    clearcoat: 0.95,
    clearcoatRoughness: 0.05,
  });
  paint.name = 'paint';
  {
    const p = positionLocal;
    // Broad depth mottling, dense metallic flake and a finer orange-peel field.
    const depth = mx_noise_float(vec3(p.x.mul(2.3), p.y.mul(2.1), p.z.mul(1.7)));
    const flake = mx_noise_float(vec3(p.x.mul(190.0), p.y.mul(190.0), p.z.mul(190.0)));
    const peel = mx_noise_float(vec3(p.x.mul(126.0), p.y.mul(126.0), p.z.mul(96.0)));
    const deepBlue = color(0x0a2b86);
    const midBlue = color(0x1550c8);
    const flakeBlue = color(0x8ab4ff);
    const depthMix = depth.mul(0.5).add(0.5);
    const flakeMix = flake.mul(0.5).add(0.5);
    paint.colorNode = mix(deepBlue, midBlue, depthMix).add(flakeBlue.mul(flakeMix).mul(0.15));
    paint.roughnessNode = float(0.235).add(peel.abs().mul(0.04)).add(flakeMix.mul(0.035));
    paint.clearcoatNode = float(0.94).add(peel.mul(0.025));
    paint.clearcoatRoughnessNode = float(0.032).add(peel.abs().mul(0.026)).add(flake.abs().mul(0.008));
    attachEnvironment(paint, environment, 1.25);
  }

  // ---------------------------------------------------------------- 2x2 twill carbon aero
  const carbon = new MeshPhysicalNodeMaterial({
    color: new Color(0x14181f),
    metalness: 0.22,
    roughness: 0.38,
    clearcoat: 0.85,
    clearcoatRoughness: 0.1,
    sheen: 0.42,
    sheenRoughness: 0.38,
    sheenColor: new Color(0x7f97b8),
  });
  carbon.name = 'carbon';
  {
    const p = positionLocal;
    // Triplanar weights from the object-space normal so box aero needs no UVs.
    const n = abs(normalLocal);
    const n2 = n.mul(n);
    const w = n2.mul(n2);
    const wSum = max(w.x.add(w.y).add(w.z), 1e-4);
    const weave = 0.014;
    const projX = carbonWeave(p.z, p.y, weave);
    const projY = carbonWeave(p.x, p.z, weave);
    const projZ = carbonWeave(p.x, p.y, weave);
    const wx = w.x.div(wSum);
    const wy = w.y.div(wSum);
    const wz = w.z.div(wSum);
    const weaveColor = projX.color.mul(wx).add(projY.color.mul(wy)).add(projZ.color.mul(wz));
    const weaveDome = projX.dome.mul(wx).add(projY.dome.mul(wy)).add(projZ.dome.mul(wz));
    const weaveRough = projX.roughness.mul(wx).add(projY.roughness.mul(wy)).add(projZ.roughness.mul(wz));
    // Fade the fine weave at distance so wide camera shots stay stable.
    const dist = length(cameraPosition.sub(positionWorld));
    const far = smoothstep(12.0, 28.0, dist);
    carbon.colorNode = mix(weaveColor, color(0x151a21), far);
    carbon.roughnessNode = mix(weaveRough, float(0.36), far);
    carbon.clearcoatNode = float(0.82).add(weaveDome.mul(0.08));
    carbon.clearcoatRoughnessNode = float(0.08).add(float(1.0).sub(weaveDome).mul(0.06));
    attachEnvironment(carbon, environment, 1.0);
  }

  // ---------------------------------------------------------------- tinted dark blue glass
  const glass = new MeshPhysicalNodeMaterial({
    color: new Color(0x16324f),
    metalness: 0.0,
    roughness: 0.04,
    transparent: true,
    opacity: 0.3,
    side: DoubleSide,
    depthWrite: false,
    clearcoat: 1.0,
    clearcoatRoughness: 0.02,
    ior: 1.52,
  });
  glass.name = 'glass';
  {
    const ndv = clamp(abs(dot(normalView, positionViewDirection)), 0.0, 1.0);
    const fresnel = pow(float(1.0).sub(ndv), float(2.6));
    glass.colorNode = mix(color(0x0b1c2e), color(0x4f7da8), fresnel.mul(0.7));
    glass.opacityNode = mix(float(0.2), float(0.6), fresnel);
    glass.roughnessNode = float(0.035);
    attachEnvironment(glass, environment, 1.4);
  }

  // ---------------------------------------------------------------- bright chrome
  const chrome = new MeshStandardNodeMaterial({
    color: new Color(0xe7ebf0),
    metalness: 1.0,
    roughness: 0.09,
  });
  chrome.name = 'chrome';
  {
    const p = positionLocal;
    const polish = mx_noise_float(vec3(p.x.mul(58.0), p.y.mul(58.0), p.z.mul(58.0)));
    chrome.roughnessNode = float(0.075).add(polish.abs().mul(0.035));
    attachEnvironment(chrome, environment, 1.45);
  }

  // ---------------------------------------------------------------- tyre rubber with tread
  const rubber = new MeshStandardNodeMaterial({
    color: new Color(0x121315),
    metalness: 0.0,
    roughness: 0.86,
  });
  rubber.name = 'rubber';
  {
    const p = positionLocal;
    // Wheel geometry is built with its axle along local X, tread across Y/Z.
    const axial = p.x;
    const angle = atan(p.z, p.y);
    const radial = length(vec2(p.y, p.z));
    const tread = float(1.0).sub(smoothstep(0.35, 0.65, abs(normalLocal.x)));
    const chevron = abs(sin(angle.mul(18.0).add(abs(axial).mul(52.0))));
    const chevronGroove = float(1.0).sub(smoothstep(0.02, 0.3, chevron));
    // Three circumferential grooves: centre plus one on each side of the tread band.
    const centreGroove = float(1.0).sub(smoothstep(0.006, 0.02, abs(axial)));
    const sideGroove = float(1.0).sub(smoothstep(0.006, 0.02, abs(abs(axial).sub(0.072))));
    const groove = clamp(chevronGroove.add(centreGroove).add(sideGroove), 0.0, 1.0).mul(tread);
    const grain = mx_noise_float(vec3(axial.mul(64.0), p.y.mul(64.0), p.z.mul(64.0)));
    const sideRib = sin(radial.mul(420.0));
    const sidewallColor = color(0x0c0d10).mul(sideRib.mul(0.06).add(1.0));
    const blockColor = color(0x17181b).mul(grain.mul(0.12).add(1.0));
    rubber.colorNode = mix(mix(sidewallColor, blockColor, tread), color(0x040405), groove);
    const sideRough = float(0.86).add(sideRib.mul(0.04));
    const blockRough = float(0.8).add(grain.mul(0.05));
    rubber.roughnessNode = mix(mix(sideRough, blockRough, tread), float(0.97), groove);
    attachEnvironment(rubber, environment, 0.55);
  }

  // ---------------------------------------------------------------- forged rim
  const rim = new MeshStandardNodeMaterial({
    color: new Color(0x8d949d),
    metalness: 0.95,
    roughness: 0.24,
  });
  rim.name = 'rim';
  {
    const p = positionLocal;
    const radial = length(vec2(p.y, p.z));
    const angle = atan(p.z, p.y);
    const forged = mx_noise_float(vec3(radial.mul(72.0), angle.mul(2.2), p.x.mul(26.0)));
    const bands = sin(radial.mul(260.0)).mul(0.5).add(0.5);
    // Low forged-noise pockets read as darker recessed metal.
    const recess = float(1.0).sub(smoothstep(0.38, 0.62, forged.mul(0.5).add(0.5)));
    rim.colorNode = mix(color(0xa7aeb6), color(0x434952), recess.mul(0.6));
    rim.roughnessNode = float(0.21).add(recess.mul(0.15)).add(bands.mul(0.025));
    attachEnvironment(rim, environment, 1.2);
  }

  // ---------------------------------------------------------------- brushed and drilled brake disc
  const brake = new MeshStandardNodeMaterial({
    color: new Color(0x8e9298),
    metalness: 0.9,
    roughness: 0.3,
  });
  brake.name = 'brake';
  {
    const p = positionLocal;
    const radial = length(vec2(p.y, p.z));
    const angle = atan(p.z, p.y);
    const face = smoothstep(0.5, 0.85, abs(normalLocal.x));
    // Noise stretched along the radius gives brushed, anisotropic streaks.
    const brushed = mx_noise_float(vec3(radial.mul(520.0), angle.mul(2.0), 0.0));
    const rings = sin(radial.mul(900.0)).mul(0.5).add(0.5);
    const steel = mix(color(0x6f747b), color(0xa9aeb4), brushed.mul(0.5).add(0.5));
    const withRings = steel.mul(rings.mul(0.08).add(0.94));
    // Cross-drilled holes on a staggered polar grid between the hat and the disc edge.
    const rr = radial.sub(0.098);
    const spacing = 0.028;
    const row = floor(rr.div(spacing));
    const fr = fract(rr.div(spacing)).sub(0.5);
    const cells = 22.0;
    const angCell = angle.mul(cells / (Math.PI * 2)).add(row.mul(0.5));
    const fa = fract(angCell).sub(0.5);
    const dr = fr.mul(spacing);
    const da = fa.mul(radial.mul((Math.PI * 2) / cells));
    const holeDist = dr.mul(dr).add(da.mul(da)).sqrt();
    const hole = float(1.0).sub(smoothstep(0.002, 0.0042, holeDist));
    const band = smoothstep(0.092, 0.104, radial).mul(float(1.0).sub(smoothstep(0.165, 0.18, radial)));
    const holes = hole.mul(band).mul(face);
    brake.colorNode = mix(withRings, color(0x121418), holes.mul(0.92));
    brake.roughnessNode = mix(float(0.28).add(brushed.mul(0.08)), float(0.9), holes);
    attachEnvironment(brake, environment, 1.0);
  }

  // ---------------------------------------------------------------- tan leather interior
  const interior = new MeshStandardNodeMaterial({
    color: new Color(0xb08152),
    metalness: 0.0,
    roughness: 0.7,
  });
  interior.name = 'interior';
  {
    const p = positionLocal;
    const grain = mx_noise_float(vec3(p.x.mul(142.0), p.y.mul(142.0), p.z.mul(142.0)));
    const mottle = mx_noise_float(vec3(p.x.mul(14.0), p.y.mul(12.0), p.z.mul(12.0)));
    const hide = mix(color(0x8f5f36), color(0xc4935f), mottle.mul(0.35).add(0.5));
    interior.colorNode = hide.mul(grain.mul(0.07).add(1.0));
    interior.roughnessNode = float(0.62).add(grain.mul(0.1)).add(mottle.mul(0.05));
    attachEnvironment(interior, environment, 0.55);
  }

  // ---------------------------------------------------------------- lamps
  const lens = new MeshStandardNodeMaterial({
    color: new Color(0xf6f7ff),
    emissive: new Color(0xfff0cc),
    emissiveIntensity: 2.3,
    roughness: 0.12,
    metalness: 0.0,
  });
  lens.name = 'lens';
  attachEnvironment(lens, environment, 0.8);
  const lensRear = new MeshStandardNodeMaterial({
    color: new Color(0xff2a18),
    emissive: new Color(0xff1408),
    emissiveIntensity: 2.6,
    roughness: 0.16,
    metalness: 0.0,
  });
  lensRear.name = 'lensRear';
  attachEnvironment(lensRear, environment, 0.8);

  // ---------------------------------------------------------------- optional caliper and exhaust
  const caliper = new MeshPhysicalNodeMaterial({
    color: new Color(0xb85a26),
    metalness: 0.6,
    roughness: 0.36,
    clearcoat: 0.7,
    clearcoatRoughness: 0.16,
  });
  caliper.name = 'caliper';
  {
    const p = positionLocal;
    const coat = mx_noise_float(vec3(p.x.mul(44.0), p.y.mul(44.0), p.z.mul(44.0)));
    caliper.roughnessNode = float(0.34).add(coat.abs().mul(0.06));
    attachEnvironment(caliper, environment, 1.05);
  }

  const exhaust = new MeshStandardNodeMaterial({
    color: new Color(0x9aa0a8),
    metalness: 0.95,
    roughness: 0.18,
  });
  exhaust.name = 'exhaust';
  {
    const p = positionLocal;
    // Heat tint runs along local Z from the inlet (0) to the tip of each exhaust shell.
    const heat = smoothstep(0.015, 0.19, p.z);
    const titanium = color(0x9da2a8);
    const straw = color(0xb08d5e);
    const violet = color(0x6a4c8c);
    const blue = color(0x3f5fa8);
    const tint = mix(mix(straw, violet, smoothstep(0.15, 0.6, heat)), blue, smoothstep(0.55, 0.95, heat));
    exhaust.colorNode = mix(titanium, tint, smoothstep(0.08, 0.85, heat).mul(0.78));
    exhaust.roughnessNode = float(0.16).add(heat.mul(0.06));
    attachEnvironment(exhaust, environment, 1.3);
  }

  return { paint, carbon, glass, chrome, rubber, rim, brake, interior, lens, lensRear, caliper, exhaust };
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
