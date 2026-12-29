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
  cameraViewMatrix,
  clamp,
  color,
  cos,
  dot,
  floor,
  float,
  fract,
  length,
  max,
  min,
  mix,
  mod,
  mx_noise_float,
  normalize,
  normalLocal,
  normalWorldGeometry,
  normalView,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  sin,
  smoothstep,
  time,
  transformNormalByViewMatrix,
  uv,
  vec2,
  vec3,
  vertexColor,
} from 'three/tsl';
import type { CarMaterials } from '../vehicle/huayra';
import { LANE_OFFSET, ROAD_WIDTH, SUN_DIRECTION, TARN } from '../route/slice';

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

/**
 * Analytic sky: zenith-horizon gradient, sun disc and glow, two height-haze layers and a
 * lightweight fbm cloud deck projected on a high plane, all driven by the view direction.
 */
export function createSkyMaterial(sunDirection: { x: number; y: number; z: number }): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
  const dir = normalize(positionLocal);
  const sunDir = normalize(vec3(sunDirection.x, sunDirection.y, sunDirection.z));
  const y = clamp(dir.y, 0.0, 1.0);
  const zenith = color(0x081d45);
  const midSky = color(0x2c5f9f);
  const horizon = color(0xd2a883);
  const sunWarm = color(0xfff0cf);
  const sky = mix(mix(horizon, midSky, pow(y, float(0.3))), zenith, pow(y, float(0.8)));
  const sd = max(dot(dir, sunDir), 0.0);
  // Two-layer height haze: dense warm layer hugging the horizon, thin cooler veil above.
  const hazeLow = pow(float(1).sub(y), float(16)).mul(0.34);
  const hazeHigh = pow(float(1).sub(y), float(4.5)).mul(0.12);
  let col = sky.add(color(0xf3b987).mul(hazeLow)).add(color(0xbdd2e2).mul(hazeHigh));
  // Warm forward scatter on the sun side of the horizon.
  col = col.add(color(0xffc58c).mul(pow(sd, float(5)).mul(float(1).sub(y)).mul(0.16)));

  // Cloud deck: three octaves of noise on the direction projected onto a high plane, with drift.
  const proj = vec2(dir.x, dir.z).div(max(dir.y, 0.055));
  const drift = vec2(time.mul(0.0055), time.mul(0.0022));
  const q = proj.mul(0.62);
  const c1 = mx_noise_float(vec3(q.x.add(drift.x), q.y.add(drift.y), 0.37));
  const c2 = mx_noise_float(vec3(q.x.mul(2.07).sub(drift.x.mul(1.7)), q.y.mul(2.07).add(drift.y), 2.31));
  const c3 = mx_noise_float(vec3(q.x.mul(4.45).add(drift.x.mul(2.3)), q.y.mul(4.45).add(drift.y.mul(1.4)), 5.17));
  const field = c1.mul(0.58).add(c2.mul(0.28)).add(c3.mul(0.14));
  const cloudMask = smoothstep(0.04, 0.46, field);
  // Fade clouds at the horizon to avoid stretching and thin them slightly at the zenith.
  const fade = smoothstep(0.015, 0.16, dir.y).mul(float(1).sub(smoothstep(0.9, 1.0, dir.y)).mul(0.65));
  const cover = cloudMask.mul(fade).mul(0.84);
  const lit = clamp(sd.mul(1.6).add(field.mul(0.45)).add(0.28), 0.0, 1.0);
  const cloudColor = mix(color(0x7d8ea3), color(0xffe4c4), lit).add(sunWarm.mul(pow(sd, float(6)).mul(0.4)));
  col = mix(col, cloudColor, cover);

  const disc = pow(sd, float(5200)).mul(9.0).add(pow(sd, float(900)).mul(1.4));
  const glow = pow(sd, float(110)).mul(0.55).add(pow(sd, float(9)).mul(0.17));
  col = col.add(sunWarm.mul(disc.add(glow)));
  const below = clamp(dir.y.negate().mul(14.0), 0.0, 1.0);
  col = mix(col, color(0xb9b5b0), below);
  mat.colorNode = col;
  mat.name = 'sky';
  return mat;
}

/**
 * Tarn water. Analytic directional wave derivatives perturb the view-space normal, the
 * scene environment supplies the Fresnel sky reflection, and foam follows the tarn ellipse.
 */
export function createWaterMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial({ roughness: 0.08, metalness: 0.0, ior: 1.333, envMapIntensity: 2.4 });
  mat.name = 'water';
  const p = positionWorld;
  const t = time;
  const viewVec = cameraPosition.sub(p);
  const dist = length(viewVec);
  const viewDir = normalize(viewVec);
  const nearFade = float(1.0).sub(smoothstep(22.0, 150.0, dist));

  // Wave height h = A sin(kx x + kz z + w t); its derivatives give the surface slope.
  const ph1 = p.x.mul(0.12).add(p.z.mul(0.08)).add(t.mul(0.75));
  const ph2 = p.x.mul(-0.22).add(p.z.mul(0.31)).add(t.mul(1.05));
  const ph3 = p.x.mul(0.85).sub(p.z.mul(0.62)).add(t.mul(2.0));
  const ph4 = p.x.mul(-1.7).add(p.z.mul(1.9)).add(t.mul(3.1));
  const dhdx = cos(ph1)
    .mul(0.0132)
    .add(cos(ph2).mul(-0.0154))
    .add(cos(ph3).mul(0.0383).mul(nearFade))
    .add(cos(ph4).mul(-0.0374).mul(nearFade));
  const dhdz = cos(ph1)
    .mul(0.0088)
    .add(cos(ph2).mul(0.0217))
    .add(cos(ph3).mul(-0.0279).mul(nearFade))
    .add(cos(ph4).mul(0.0418).mul(nearFade));

  // Shoreline foam on the water side of the tarn ellipse, broken up by noise and lapping.
  const qx = p.x.sub(TARN.x).div(TARN.rx);
  const qz = p.z.sub(TARN.z).div(TARN.rz);
  const q = length(vec2(qx, qz));
  const foamNoise = mx_noise_float(vec3(p.x.mul(0.42), 3.0, p.z.mul(0.42)));
  const foamFine = mx_noise_float(vec3(p.x.mul(1.8), 0.0, p.z.mul(1.8)));
  const lap = sin(p.x.mul(0.3).add(p.z.mul(0.27)).add(t.mul(1.15)));
  const shore = q.add(foamNoise.mul(0.009)).add(foamFine.mul(0.003)).add(lap.mul(0.0045));
  const foamBand = smoothstep(0.970, 0.995, shore).mul(float(1.0).sub(smoothstep(1.012, 1.05, shore)));
  const foamBreak = clamp(foamFine.mul(0.35).add(foamNoise.mul(0.25)).add(0.72), 0.0, 1.0);
  const foam = clamp(foamBand.mul(foamBreak).add(smoothstep(0.992, 1.0, shore).mul(0.25)), 0.0, 1.0);

  // Damp the ripples under foam, build the world normal, then convert it to view space.
  const damp = float(1.0).sub(foam.mul(0.55));
  const worldNormal = normalize(vec3(dhdx.mul(damp).negate(), 1.0, dhdz.mul(damp).negate()));
  mat.normalNode = transformNormalByViewMatrix(worldNormal, cameraViewMatrix);

  const ndv = clamp(dot(worldNormal, viewDir), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndv), float(3.2));
  const rippleTint = sin(p.x.mul(0.19).add(p.z.mul(0.13)).add(t.mul(0.6)));
  const body = mix(color(0x06202b), color(0x0e3d47), clamp(rippleTint.mul(0.18).add(0.45), 0.0, 1.0));
  // Grazing fresnel tint shifts from cool sky blue toward the warm horizon.
  const skyTint = mix(color(0x7fb1cf), color(0xd8b48f), fresnel.mul(0.55));
  const waterColor = mix(body, skyTint, clamp(fresnel.mul(0.72).add(0.04), 0.0, 0.85));
  mat.colorNode = mix(waterColor, color(0xd9e0dc), foam.mul(0.85));

  const roughSpread = abs(sin(ph3.add(ph1.mul(0.5)))).mul(0.035);
  const baseRough = mix(float(0.045), float(0.10), smoothstep(18.0, 140.0, dist));
  mat.roughnessNode = clamp(baseRough.add(roughSpread).add(foam.mul(0.62)), 0.035, 0.92);

  // Explicit sun glint on the reflected view vector so the specular path reads clearly.
  const sunDir = normalize(vec3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z));
  const refl = worldNormal.mul(dot(worldNormal, viewDir).mul(2.0)).sub(viewDir);
  const sunAlign = max(dot(refl, sunDir), 0.0);
  const glint = pow(sunAlign, float(320)).mul(2.6).add(pow(sunAlign, float(26)).mul(0.12));
  mat.emissiveNode = color(0xffe8c4).mul(glint.mul(float(1.0).sub(foam.mul(0.85))));
  return mat;
}

/** Asphalt ribbon: aggregate grain, macro patches, wheel tracks, edge wear and roughness variation. */
export function createRoadMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.84, metalness: 0.0 });
  mat.name = 'asphalt';
  const p = positionWorld;
  const uvs = uv();
  // u spans the road width (0..1); v is the station in metres.
  const across = uvs.x.sub(0.5).mul(ROAD_WIDTH);
  const latAbs = abs(across);
  const macro = mx_noise_float(vec3(p.x.mul(0.11), 2.3, p.z.mul(0.11)));
  const patch = mx_noise_float(vec3(uvs.y.mul(0.06), 5.7, uvs.x.mul(2.1)));
  const grain = mx_noise_float(vec3(p.x.mul(27.0), p.y.mul(4.0), p.z.mul(27.0)));
  const grainFine = mx_noise_float(vec3(uvs.y.mul(41.0), 7.7, across.mul(41.0)));
  const speck = grain.mul(0.6).add(grainFine.mul(0.4));
  // Four subtle darker wheel paths: two per lane at +-0.85 m from each lane centre.
  const innerTrack = laneOffsetTrack(LANE_OFFSET - 0.85, latAbs, 0.10, 0.30);
  const outerTrack = laneOffsetTrack(LANE_OFFSET + 0.85, latAbs, 0.12, 0.36);
  const trackVar = mx_noise_float(vec3(uvs.y.mul(0.17), 9.1, uvs.x.mul(3.0))).mul(0.22).add(0.78);
  const track = clamp(innerTrack.add(outerTrack).mul(trackVar).mul(0.85), 0.0, 1.0);
  const edgeDist = min(uvs.x, float(1.0).sub(uvs.x));
  const edgeWear = float(1.0).sub(smoothstep(0.012, 0.075, edgeDist));
  const base = mix(
    color(0x1f2227),
    color(0x363a41),
    clamp(macro.mul(0.32).add(patch.mul(0.18)).add(0.5), 0.0, 1.0),
  );
  const grained = base.mul(speck.mul(0.16).add(0.94));
  const tracked = mix(grained, grained.mul(0.78), track);
  const edgeDust = clamp(edgeWear.mul(0.55).add(edgeWear.mul(speck).mul(0.18)), 0.0, 0.8);
  mat.colorNode = mix(tracked, color(0x494641), edgeDust);
  mat.roughnessNode = clamp(
    float(0.84).add(macro.mul(0.045)).add(speck.mul(0.06)).sub(track.mul(0.10)).add(edgeWear.mul(0.10)),
    0.58,
    0.98,
  );
  return mat;
}

function laneOffsetTrack(target: number, latAbs: Node<'float'>, inner: number, outer: number): Node<'float'> {
  return float(1.0).sub(smoothstep(inner, outer, abs(latAbs.sub(target))));
}

/** Aged cream lane paint with scuffing, sparse chips and dirt contamination from UV and noise. */
export function createLanePaintMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.62, metalness: 0.0 });
  mat.name = 'lanePaint';
  const uvs = uv();
  // u runs across the paint stripe (0..1); v is the station in metres.
  const across = uvs.x;
  const along = uvs.y;
  const edge = abs(across.sub(0.5)).mul(2.0);
  const scuff = mx_noise_float(vec3(along.mul(2.6), 3.1, across.mul(8.0)));
  const chips = mx_noise_float(vec3(along.mul(8.4), 8.3, across.mul(19.0)));
  const dirt = mx_noise_float(vec3(along.mul(0.42), 1.7, across.mul(2.4)));
  const wearEdge = smoothstep(0.55, 1.0, edge).mul(0.7);
  const chip = smoothstep(0.44, 0.74, chips.add(scuff.mul(0.32)).add(dirt.mul(0.16)));
  const cream = mix(color(0xe6dab8), color(0xcabb98), clamp(dirt.mul(0.28).add(0.45), 0.0, 1.0));
  const dirty = mix(cream, color(0x8f8168), clamp(dirt.mul(0.22).add(0.10), 0.0, 0.4));
  const scuffed = mix(dirty, color(0xb2a68c), wearEdge.mul(0.55));
  mat.colorNode = mix(scuffed, color(0x2b2c2e), chip.mul(0.9));
  mat.roughnessNode = clamp(
    float(0.58).add(chip.mul(0.22)).add(wearEdge.mul(0.08)).add(dirt.mul(0.04)),
    0.45,
    0.95,
  );
  return mat;
}

/**
 * Terrain detail over the vertex colour masks: world-space basalt grain, slope-aware rock
 * exposure, a wet dark shore band with low roughness and a bright slope-aware snow rim.
 */
export function createTerrainMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.96, metalness: 0.0 });
  mat.name = 'terrain';
  const p = positionWorld;
  const n = normalWorldGeometry;
  const h = p.y;
  const base = vertexColor().xyz;
  const macro = mx_noise_float(vec3(p.x.mul(0.085), 1.3, p.z.mul(0.085)));
  const strata = mx_noise_float(vec3(p.x.mul(0.42), p.y.mul(1.55), p.z.mul(0.42)));
  const grain = mx_noise_float(vec3(p.x.mul(2.4), p.y.mul(2.1), p.z.mul(2.4)));
  const fine = mx_noise_float(vec3(p.x.mul(9.0), p.y.mul(7.0), p.z.mul(9.0)));
  const steep = smoothstep(0.88, 0.52, n.y);
  const rockTone = mix(vec3(0.78, 0.8, 0.86), vec3(1.22, 1.2, 1.16), clamp(strata.mul(0.45).add(0.5), 0.0, 1.0));
  const flatTone = mix(
    vec3(0.86, 0.86, 0.82),
    vec3(1.12, 1.1, 1.04),
    clamp(macro.mul(0.4).add(grain.mul(0.22)).add(0.5), 0.0, 1.0),
  );
  const speckle = fine.mul(0.5).add(grain.mul(0.5));
  let col = base.mul(mix(flatTone, rockTone, steep)).mul(speckle.mul(0.10).add(0.95));
  // Exposed basalt on steep faces catches the light with cool grey streaks.
  const rockMix = steep.mul(clamp(strata.mul(0.35).add(0.55), 0.0, 1.0)).mul(0.55);
  col = mix(col, mix(vec3(0.025, 0.028, 0.034), vec3(0.07, 0.074, 0.085), clamp(speckle.mul(0.4).add(0.5), 0.0, 1.0)), rockMix);
  // Wet dark band at the waterline, low roughness so it picks up a damp sheen.
  const wet = float(1.0).sub(smoothstep(0.02, 0.5, h));
  col = mix(col, col.mul(vec3(0.52, 0.58, 0.66)).add(vec3(0.006, 0.009, 0.012)), wet.mul(0.85));
  // Snow rim: height and slope aware, slightly cool in shadow, bright on flatter ledges.
  const snowNoise = mx_noise_float(vec3(p.x.mul(0.075), 4.1, p.z.mul(0.075)));
  const snow = smoothstep(50.0, 76.0, h.add(snowNoise.mul(8.0))).mul(smoothstep(0.32, 0.72, n.y));
  const snowTone = mix(
    vec3(0.66, 0.72, 0.83),
    vec3(0.93, 0.95, 0.99),
    clamp(grain.mul(0.25).add(speckle.mul(0.25)).add(0.6), 0.0, 1.0),
  );
  col = mix(col, snowTone, snow);
  mat.colorNode = col;
  const rough = mix(float(0.93), float(0.85), steep).add(grain.mul(0.03));
  const roughWet = mix(rough, float(0.36), wet.mul(0.8));
  mat.roughnessNode = clamp(mix(roughWet, float(0.72), snow), 0.3, 0.98);
  return mat;
}

/** Flat-shaded basalt boulders: strata, lichen and dusty top faces; instance colour tints each rock. */
export function createRockMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0.05, flatShading: true });
  mat.name = 'rock';
  const p = positionWorld;
  const n = normalWorldGeometry;
  const macro = mx_noise_float(vec3(p.x.mul(0.7), p.y.mul(0.55), p.z.mul(0.7)));
  const grain = mx_noise_float(vec3(p.x.mul(3.6), p.y.mul(2.8), p.z.mul(3.6)));
  const strata = mx_noise_float(vec3(p.x.mul(1.15), p.y.mul(4.4), p.z.mul(1.15)));
  const topness = clamp(n.y.mul(0.5).add(0.5), 0.0, 1.0);
  const tone = clamp(macro.mul(0.3).add(grain.mul(0.25)).add(strata.mul(0.2)).add(0.5), 0.0, 1.0);
  let col = mix(vec3(0.34, 0.36, 0.42), vec3(0.78, 0.8, 0.86), tone);
  col = mix(col, vec3(0.52, 0.49, 0.44), topness.mul(0.22).mul(clamp(macro.mul(0.4).add(0.5), 0.0, 1.0)));
  const lichenNoise = mx_noise_float(vec3(p.x.mul(1.7), p.y.mul(1.5), p.z.mul(1.7)));
  const lichen = smoothstep(0.32, 0.58, lichenNoise).mul(topness);
  col = mix(col, vec3(0.58, 0.62, 0.46), lichen.mul(0.16));
  mat.colorNode = col;
  mat.roughnessNode = clamp(
    float(0.86).add(grain.mul(0.07)).add(strata.mul(0.04)).sub(topness.mul(0.05)),
    0.68,
    0.98,
  );
  return mat;
}

/** Dry tussock clumps: darker at the base, lighter golden tips, noise streak variation. */
export function createTussockMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0.0 });
  mat.name = 'tussock';
  const p = positionWorld;
  const l = positionLocal;
  const height = clamp(l.y.div(0.58), 0.0, 1.0);
  const blades = mx_noise_float(vec3(l.x.mul(13.0), l.y.mul(4.0), l.z.mul(13.0)));
  const patch = mx_noise_float(vec3(p.x.mul(0.9), 2.1, p.z.mul(0.9)));
  const tip = smoothstep(0.35, 1.0, height.add(blades.mul(0.18)));
  let col = mix(vec3(0.38, 0.38, 0.16), vec3(0.94, 0.86, 0.42), tip).mul(patch.mul(0.16).add(0.92));
  col = mix(col, vec3(0.52, 0.58, 0.27), smoothstep(0.1, 0.5, patch).mul(0.25));
  mat.colorNode = col;
  mat.roughnessNode = clamp(float(0.92).add(blades.mul(0.05)).add(tip.mul(0.02)), 0.82, 0.99);
  return mat;
}

/** Pine trunk bark and needle clumps: noise grain plus a height gradient on each tree. */
export function createPineMaterials(): { trunk: MeshStandardNodeMaterial; foliage: MeshStandardNodeMaterial } {
  const trunk = new MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0.0 });
  trunk.name = 'pineTrunk';
  {
    const p = positionWorld;
    const l = positionLocal;
    const bark = mx_noise_float(vec3(l.x.mul(14.0), l.y.mul(3.2), l.z.mul(14.0)));
    const knot = mx_noise_float(vec3(p.x.mul(2.1), p.y.mul(1.4), p.z.mul(2.1)));
    trunk.colorNode = mix(
      color(0x2a1f17),
      color(0x4a3a2a),
      clamp(knot.mul(0.3).add(bark.mul(0.22)).add(0.5), 0.0, 1.0),
    );
    trunk.roughnessNode = clamp(float(0.93).add(bark.mul(0.05)), 0.85, 0.99);
  }
  const foliage = new MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0.0 });
  foliage.name = 'pineFoliage';
  {
    const p = positionWorld;
    const l = positionLocal;
    const clump = mx_noise_float(vec3(l.x.mul(4.2), l.y.mul(1.6), l.z.mul(4.2)));
    const needle = mx_noise_float(vec3(p.x.mul(2.7), p.y.mul(3.4), p.z.mul(2.7)));
    const high = smoothstep(2.0, 6.2, l.y);
    const shade = clamp(clump.mul(0.3).add(needle.mul(0.24)).add(high.mul(0.18)).add(0.5), 0.0, 1.0);
    let col = mix(color(0x14271c), color(0x294433), shade);
    col = mix(col, color(0x3d5135), clamp(high.mul(0.35).add(clump.mul(0.15)), 0.0, 0.6));
    foliage.colorNode = col;
    foliage.roughnessNode = clamp(float(0.9).add(needle.mul(0.05)), 0.82, 0.98);
  }
  return { trunk, foliage };
}

/**
 * Poured causeway concrete: mottled base, pitting, vertical stains, formwork seams on
 * vertical faces, an algae and wet band at the waterline on the piers and a damp base
 * band on the causeway kerbs.
 */
export function createConcreteMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0.0 });
  mat.name = 'concrete';
  const p = positionWorld;
  const n = normalWorldGeometry;
  const macro = mx_noise_float(vec3(p.x.mul(0.34), p.y.mul(0.28), p.z.mul(0.34)));
  const mottle = mx_noise_float(vec3(p.x.mul(1.45), p.y.mul(0.95), p.z.mul(1.45)));
  const pit = mx_noise_float(vec3(p.x.mul(8.0), p.y.mul(8.0), p.z.mul(8.0)));
  const pitFine = mx_noise_float(vec3(p.x.mul(19.0), p.y.mul(19.0), p.z.mul(19.0)));
  const streak = mx_noise_float(vec3(p.x.mul(0.85), p.y.mul(0.11), p.z.mul(0.85)));
  const base = mix(
    color(0x6c6a63),
    color(0x8f8c82),
    clamp(macro.mul(0.34).add(mottle.mul(0.16)).add(0.5), 0.0, 1.0),
  );
  const pitMask = smoothstep(0.34, 0.7, pitFine.add(pit.mul(0.45)));
  const stainMask = smoothstep(0.08, 0.62, streak.add(mottle.mul(0.28)));
  let col = mix(base, color(0x3d3d39), pitMask.mul(0.5));
  col = mix(col, color(0x5a574f), stainMask.mul(0.42));
  // Formwork seams on vertical faces only, so horizontal tops do not get a solid tint.
  const vertical = float(1.0).sub(smoothstep(0.55, 0.85, abs(n.y)));
  const seamY = smoothstep(0.482, 0.496, abs(fract(p.y.mul(0.72)).sub(0.5)));
  const useZ = clamp(abs(n.x).sub(abs(n.z)).mul(6.0), 0.0, 1.0);
  const seamCoord = mix(p.x, p.z, useZ);
  const seamV = smoothstep(0.486, 0.497, abs(fract(seamCoord.mul(0.36)).sub(0.5)));
  const seam = max(seamY, seamV).mul(vertical);
  col = mix(col, color(0x4c4a45), seam.mul(0.38));
  // Tide band at the waterline (pier columns and crossheads) with algae above the wet edge.
  const yWobble = p.y.add(mottle.mul(0.06));
  const algae = smoothstep(-0.02, 0.09, yWobble).mul(float(1.0).sub(smoothstep(0.18, 0.40, yWobble)));
  const wet = smoothstep(-0.12, 0.05, yWobble).mul(float(1.0).sub(smoothstep(0.5, 0.88, yWobble)));
  col = mix(col, color(0x394530), algae.mul(0.6));
  col = mix(col, color(0x303634), wet.mul(0.5));
  // Kerbs sit above the waterline on the deck, so give their base a damp, slightly mossy band.
  const kerbDamp = smoothstep(2.52, 2.63, p.y).mul(float(1.0).sub(smoothstep(2.65, 2.9, p.y)));
  col = mix(col, color(0x39423a), kerbDamp.mul(0.5));
  mat.colorNode = col;
  mat.roughnessNode = clamp(
    float(0.88).add(macro.mul(0.05)).add(pitMask.mul(0.06)).sub(wet.mul(0.36)).sub(kerbDamp.mul(0.2)),
    0.38,
    0.98,
  );
  return mat;
}
