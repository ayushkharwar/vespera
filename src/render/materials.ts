// TSL / node materials for the car and the Vespera slice.
import {
  BackSide,
  Color,
  DoubleSide,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  SRGBColorSpace,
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
  dFdx,
  dFdy,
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
  normalWorld,
  normalWorldGeometry,
  normalView,
  positionGeometry,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  sin,
  smoothstep,
  time,
  transformNormalByViewMatrix,
  uv,
  varying,
  vec2,
  vec3,
  vertexColor,
} from 'three/tsl';
import type { CarMaterials } from '../vehicle/huayra';
import { LANE_OFFSET, ROAD_WIDTH, SUN_DIRECTION, TARN } from '../route/slice';

type FloatNode = Node<'float'>;

function sunDirectionNode(): Node<'vec3'> {
  return normalize(vec3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z));
}

/** Schlick-style view fresnel used across paint, glass, carbon, chrome and wet surfaces. */
function viewFresnel(exponent: number): FloatNode {
  const ndv = clamp(abs(dot(normalView, positionViewDirection)), 0.0, 1.0);
  return pow(float(1.0).sub(ndv), float(exponent));
}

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
  // Rounded tow profile with dark inter-tow gaps and fine longitudinal fibre striations.
  const edge = smoothstep(0.0, 0.16, across).mul(float(1.0).sub(smoothstep(0.84, 1.0, across)));
  const fibre = sin(across.mul(46.0).add(along.mul(4.5)).add(ia.add(ib).mul(2.1)));
  const shade = mix(float(0.48), float(1.0), dome)
    .mul(edge.mul(0.4).add(0.6))
    .mul(fibre.mul(0.06).add(0.94));
  const warpColor = color(0x4b5868);
  const weftColor = color(0x0d1117);
  const base = mix(weftColor, warpColor, warp).mul(shade);
  const rough = mix(float(0.42), float(0.27), warp).sub(dome.mul(0.04));
  return { color: base.mul(1.45), roughness: rough, dome };
}

/**
 * Legacy procedural environment is an 8-bit sRGB texture with at most unit radiance.
 * Real HDRIs are linear half/float textures with much higher peak values. Car materials
 * keep unit PBR env intensities for HDR input and compensate only for the LDR capture.
 */
function environmentGain(environment?: Texture | null): number {
  if (!environment) return 1.0;
  const data = (environment as { image?: { data?: unknown } }).image?.data;
  const isByteSrgb =
    (data instanceof Uint8Array || data instanceof Uint8ClampedArray) &&
    environment.colorSpace === SRGBColorSpace;
  return isByteSrgb ? 1.5 : 1.0;
}

function attachEnvironment<T extends MeshPhysicalNodeMaterial | MeshStandardNodeMaterial>(
  material: T,
  environment: Texture | null | undefined,
  intensity: number,
): T {
  material.envMapIntensity = intensity * environmentGain(environment);
  if (environment) material.envMap = environment;
  return material;
}

/** Original livery: Blu Vespera paint, exposed carbon aero, tan leather. */
export function createCarMaterials(environment?: Texture | null): CarMaterials {
  // ---------------------------------------------------------------- Blu Vespera paint
  const paint = new MeshPhysicalNodeMaterial({
    color: new Color(0x0a2c7a),
    metalness: 0.8,
    roughness: 0.3,
    clearcoat: 1.0,
    clearcoatRoughness: 0.055,
    ior: 1.5,
    specularIntensity: 1.0,
    sheen: 0.12,
    sheenRoughness: 0.45,
    sheenColor: new Color(0x86b0e6),
  });
  paint.name = 'paint';
  {
    const p = positionLocal;
    // Broad depth mottling, dense metallic flake and a finer orange-peel field.
    const depth = mx_noise_float(vec3(p.x.mul(2.1), p.y.mul(2.3), p.z.mul(1.9)));
    const depthFine = mx_noise_float(vec3(p.x.mul(5.4), p.y.mul(4.8), p.z.mul(5.1)));
    const flake = mx_noise_float(p.mul(185.0));
    const flakeFine = mx_noise_float(p.mul(430.0));
    const peel = mx_noise_float(vec3(p.x.mul(118.0), p.y.mul(124.0), p.z.mul(92.0)));
    // Finite-difference taps give real surface slopes for orange peel and flake normals.
    const peelDx = mx_noise_float(vec3(p.x.mul(118.0).add(0.8), p.y.mul(124.0), p.z.mul(92.0))).sub(peel);
    const peelDy = mx_noise_float(vec3(p.x.mul(118.0), p.y.mul(124.0).add(0.8), p.z.mul(92.0))).sub(peel);
    const peelDz = mx_noise_float(vec3(p.x.mul(118.0), p.y.mul(124.0), p.z.mul(92.0).add(0.8))).sub(peel);
    const flakeDx = mx_noise_float(p.add(vec3(0.0045, 0.0, 0.0)).mul(185.0)).sub(flake);
    const flakeDy = mx_noise_float(p.add(vec3(0.0, 0.0045, 0.0)).mul(185.0)).sub(flake);
    const flakeDz = mx_noise_float(p.add(vec3(0.0, 0.0, 0.0045)).mul(185.0)).sub(flake);
    const deepBlue = color(0x03123c);
    const midBlue = color(0x0c3894);
    const brightBlue = color(0x1e5fc8);
    const flakeCool = color(0x9cc8ff);
    const flakeWhite = color(0xd9ebff);
    const warmSheen = color(0xffd8b0);
    const coolSheen = color(0x8fc2ff);
    const depthMix = clamp(depth.mul(0.45).add(depthFine.mul(0.2)).add(0.5), 0.0, 1.0);
    const flakeMix = clamp(flake.mul(0.5).add(0.5), 0.0, 1.0);
    const sparkle = smoothstep(0.62, 0.92, flakeFine.mul(0.5).add(0.5));
    const fresnel = viewFresnel(3.0);
    const fresnelSoft = viewFresnel(1.8);
    const nW = normalWorld;
    const viewW = normalize(cameraPosition.sub(positionWorld));
    const ndvW = clamp(dot(nW, viewW), 0.0, 1.0);
    const fresnelW = pow(float(1.0).sub(ndvW), float(3.0));
    const reflW = nW.mul(dot(nW, viewW).mul(2.0)).sub(viewW);
    const sunFace = pow(max(dot(reflW, sunDirectionNode()), 0.0), float(18.0));
    // Deep metallic flop with blue depth, sparse flake sparkle and a restrained grazing tint.
    const basePaint = mix(deepBlue, midBlue, depthMix)
      .add(brightBlue.mul(depthMix.mul(depthMix).mul(0.2)))
      .add(flakeCool.mul(flakeMix.mul(0.1)))
      .add(flakeWhite.mul(sparkle).mul(fresnelSoft.mul(0.38).add(0.1)));
    paint.colorNode = mix(basePaint, coolSheen, fresnel.mul(0.18));
    paint.roughnessNode = clamp(
      float(0.255).add(peel.abs().mul(0.045)).add(flakeMix.mul(0.04)).sub(fresnelW.mul(0.04)),
      0.19,
      0.38,
    );
    paint.clearcoatNode = clamp(float(0.98).add(peel.mul(0.02)).add(fresnel.mul(0.03)), 0.92, 1.0);
    paint.clearcoatRoughnessNode = clamp(
      float(0.05).add(peel.abs().mul(0.022)).add(flake.abs().mul(0.008)).sub(fresnel.mul(0.012)),
      0.03,
      0.078,
    );
    // Orange peel perturbs the clearcoat normal; metallic flake perturbs the base layer normal.
    const peelNormal = normalize(
      normalWorldGeometry.add(vec3(peelDx.mul(0.028), peelDy.mul(0.022), peelDz.mul(0.028))),
    );
    paint.clearcoatNormalNode = transformNormalByViewMatrix(peelNormal, cameraViewMatrix);
    const flakeNormal = normalize(
      normalWorldGeometry.add(vec3(flakeDx.mul(0.03), flakeDy.mul(0.025), flakeDz.mul(0.03))),
    );
    paint.normalNode = transformNormalByViewMatrix(flakeNormal, cameraViewMatrix);
    paint.emissiveNode = mix(coolSheen, warmSheen, sunFace.mul(0.7)).mul(
      fresnelSoft.mul(0.045).add(sunFace.mul(0.035)),
    );
    attachEnvironment(paint, environment, 1.05);
  }

  // ---------------------------------------------------------------- 2x2 twill carbon aero
  const carbon = new MeshPhysicalNodeMaterial({
    color: new Color(0x1a1f27),
    metalness: 0.18,
    roughness: 0.34,
    clearcoat: 0.96,
    clearcoatRoughness: 0.06,
    ior: 1.5,
    sheen: 0.2,
    sheenRoughness: 0.45,
    sheenColor: new Color(0x7c96b8),
  });
  carbon.name = 'carbon';
  {
    const p = positionLocal;
    // Triplanar weights from the object-space normal so box aero needs no UVs.
    const n = abs(normalLocal);
    const n2 = n.mul(n);
    const w = n2.mul(n2);
    const wSum = max(w.x.add(w.y).add(w.z), 1e-4);
    const weave = 0.016;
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
    const far = smoothstep(11.0, 26.0, dist);
    const near = float(1.0).sub(far);
    const fresnel = viewFresnel(3.0);
    const nW = normalWorld;
    const viewW = normalize(cameraPosition.sub(positionWorld));
    const reflW = nW.mul(dot(nW, viewW).mul(2.0)).sub(viewW);
    const sunSheen = pow(max(dot(reflW, sunDirectionNode()), 0.0), float(14.0));
    const carbonBase = mix(weaveColor, color(0x161b22), far);
    // Screen-space height gradient turns the tow domes into tiny clearcoat normal ripples.
    const bump = weaveDome.mul(near);
    const carbonNormal = normalize(
      normalView.add(vec3(dFdx(bump).mul(0.055), dFdy(bump).mul(0.055), 0.0)),
    );
    // Cool grazing rim on the clearcoated weave plus a restrained warm sun sheen.
    carbon.colorNode = mix(carbonBase, color(0x55708f), fresnel.mul(0.16)).add(
      color(0xffd8ae).mul(sunSheen.mul(fresnel.add(0.08)).mul(0.045)),
    );
    carbon.roughnessNode = clamp(
      mix(weaveRough, float(0.33), far).sub(fresnel.mul(0.04)),
      0.2,
      0.46,
    );
    carbon.clearcoatNode = clamp(float(0.94).add(weaveDome.mul(0.06)).add(fresnel.mul(0.06)), 0.9, 1.0);
    carbon.clearcoatRoughnessNode = clamp(
      float(0.055).add(float(1.0).sub(weaveDome).mul(0.035)).sub(fresnel.mul(0.02)),
      0.028,
      0.1,
    );
    carbon.normalNode = carbonNormal;
    carbon.clearcoatNormalNode = carbonNormal;
    carbon.emissiveNode = color(0x86a4c8).mul(fresnel.mul(fresnel).mul(0.04).add(sunSheen.mul(0.025)));
    attachEnvironment(carbon, environment, 1.0);
  }

  // ---------------------------------------------------------------- tinted dark blue glass
  const glass = new MeshPhysicalNodeMaterial({
    color: new Color(0x0d2233),
    metalness: 0.0,
    roughness: 0.035,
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
    // Alpha-blended automotive glass: transmission stays off so WebGPU avoids a second
    // opaque viewport pass and its mip chain. Fresnel tinting, opacity, clearcoat normal
    // ripple and environment reflections supply the glass response instead.
    const ndv = clamp(abs(dot(normalView, positionViewDirection)), 0.0, 1.0);
    const fresnel = pow(float(1.0).sub(ndv), float(2.4));
    const graze = pow(float(1.0).sub(ndv), float(5.5));
    const ripple = mx_noise_float(positionLocal.mul(7.0));
    // Fresnel gradient from dark tinted centre to sky-blue grazing rim.
    glass.colorNode = mix(
      mix(color(0x05131f), color(0x2c5a7c), fresnel.mul(0.72)),
      color(0xb8d9f5),
      graze.mul(0.22),
    );
    glass.opacityNode = clamp(mix(float(0.3), float(0.68), fresnel).add(graze.mul(0.16)), 0.28, 0.9);
    glass.roughnessNode = clamp(float(0.034).sub(fresnel.mul(0.012)), 0.02, 0.045);
    glass.clearcoatNode = float(1.0);
    glass.clearcoatRoughnessNode = clamp(float(0.018).add(ripple.abs().mul(0.006)), 0.012, 0.03);
    glass.clearcoatNormalNode = normalize(
      normalView.add(vec3(dFdx(ripple).mul(0.018), dFdy(ripple).mul(0.018), 0.0)),
    );
    glass.emissiveNode = color(0x9ec7f2).mul(graze.mul(0.05).add(fresnel.mul(fresnel).mul(0.025)));
    attachEnvironment(glass, environment, 1.0);
  }

  // ---------------------------------------------------------------- bright chrome
  const chrome = new MeshStandardNodeMaterial({
    color: new Color(0xe9edf2),
    metalness: 1.0,
    roughness: 0.05,
  });
  chrome.name = 'chrome';
  {
    const p = positionLocal;
    const polish = mx_noise_float(vec3(p.x.mul(58.0), p.y.mul(58.0), p.z.mul(58.0)));
    const fresnel = viewFresnel(3.4);
    const nW = normalWorld;
    const viewW = normalize(cameraPosition.sub(positionWorld));
    const reflW = nW.mul(dot(nW, viewW).mul(2.0)).sub(viewW);
    const sunKiss = pow(max(dot(reflW, sunDirectionNode()), 0.0), float(12.0));
    // Neutral mirror chrome with a faint cool grazing tint and warm sun kiss.
    chrome.colorNode = mix(
      mix(color(0xe8ecf1), color(0xd2e0f2), fresnel.mul(0.35)),
      color(0xf4e8d8),
      sunKiss.mul(0.12),
    );
    chrome.metalnessNode = clamp(float(0.98).add(fresnel.mul(0.02)), 0.96, 1.0);
    chrome.roughnessNode = clamp(
      float(0.042).add(polish.abs().mul(0.022)).sub(fresnel.mul(0.01)),
      0.028,
      0.078,
    );
    attachEnvironment(chrome, environment, 1.05);
  }

  // ---------------------------------------------------------------- tyre rubber with tread
  const rubber = new MeshStandardNodeMaterial({
    color: new Color(0x111214),
    metalness: 0.0,
    roughness: 0.82,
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
    const sidewallColor = color(0x101216)
      .mul(sideRib.mul(0.07).add(1.0))
      .add(color(0x060709).mul(grain.abs().mul(0.4)));
    const blockColor = color(0x1a1c20).mul(grain.mul(0.14).add(1.0));
    rubber.colorNode = mix(mix(sidewallColor, blockColor, tread), color(0x030304), groove);
    // Sidewalls carry a slight satin sheen; tread blocks stay matte and grooves absorb light.
    const sideRough = clamp(float(0.64).add(sideRib.mul(0.05)).add(grain.abs().mul(0.04)), 0.56, 0.74);
    const blockRough = clamp(float(0.78).add(grain.mul(0.06)), 0.7, 0.86);
    rubber.roughnessNode = mix(mix(sideRough, blockRough, tread), float(0.97), groove);
    attachEnvironment(rubber, environment, 0.35);
  }

  // ---------------------------------------------------------------- forged rim
  const rim = new MeshStandardNodeMaterial({
    color: new Color(0x7d858f),
    metalness: 0.96,
    roughness: 0.18,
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
    const fresnel = viewFresnel(3.0);
    rim.colorNode = mix(
      mix(color(0xa8b1bc), color(0x3c424b), recess.mul(0.65)),
      color(0xdde5f0),
      fresnel.mul(0.22),
    );
    rim.roughnessNode = clamp(
      float(0.15).add(recess.mul(0.16)).add(bands.mul(0.035)).add(forged.abs().mul(0.03)).sub(fresnel.mul(0.02)),
      0.11,
      0.38,
    );
    rim.metalnessNode = clamp(float(0.95).add(fresnel.mul(0.04)), 0.92, 1.0);
    attachEnvironment(rim, environment, 1.0);
  }

  // ---------------------------------------------------------------- brushed and drilled brake disc
  const brake = new MeshStandardNodeMaterial({
    color: new Color(0x4a4e54),
    metalness: 0.8,
    roughness: 0.36,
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
    // Carbon-ceramic disc face: dark graphite with brighter concentric machined rings.
    const steel = mix(color(0x3f444b), color(0x8f969d), brushed.mul(0.5).add(0.5));
    const withRings = steel.mul(rings.mul(0.14).add(0.9));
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
    brake.colorNode = mix(withRings, color(0x0d0f12), holes.mul(0.94));
    brake.roughnessNode = clamp(
      mix(float(0.32).add(brushed.abs().mul(0.12)), float(0.92), holes),
      0.24,
      0.95,
    );
    attachEnvironment(brake, environment, 0.85);
  }

  // ---------------------------------------------------------------- tan leather interior
  const interior = new MeshPhysicalNodeMaterial({
    color: new Color(0x9a6b42),
    metalness: 0.0,
    roughness: 0.58,
    ior: 1.45,
    specularIntensity: 0.7,
    sheen: 0.35,
    sheenRoughness: 0.55,
    sheenColor: new Color(0xd9ad7c),
  });
  interior.name = 'interior';
  {
    const p = positionLocal;
    const grain = mx_noise_float(vec3(p.x.mul(142.0), p.y.mul(142.0), p.z.mul(142.0)));
    const mottle = mx_noise_float(vec3(p.x.mul(14.0), p.y.mul(12.0), p.z.mul(12.0)));
    const pores = smoothstep(0.35, 0.85, grain.mul(0.5).add(0.5));
    const hide = mix(color(0x6b4325), color(0xb88352), mottle.mul(0.35).add(0.55));
    interior.colorNode = hide.mul(float(1.0).sub(pores.mul(0.18))).mul(grain.mul(0.04).add(0.97));
    interior.roughnessNode = clamp(
      float(0.56).add(pores.mul(0.16)).add(mottle.mul(0.07)).sub(grain.mul(0.04)),
      0.38,
      0.8,
    );
    interior.normalNode = normalize(
      normalView.add(vec3(dFdx(grain).mul(0.02), dFdy(grain).mul(0.02), 0.0)),
    );
    attachEnvironment(interior, environment, 0.45);
  }

  // ---------------------------------------------------------------- lamps
  const lens = new MeshPhysicalNodeMaterial({
    color: new Color(0xdbe6f4),
    metalness: 0.0,
    roughness: 0.055,
    clearcoat: 1.0,
    clearcoatRoughness: 0.028,
    ior: 1.5,
    specularIntensity: 1.0,
  });
  lens.name = 'lens';
  {
    const ndv = clamp(abs(dot(normalView, positionViewDirection)), 0.0, 1.0);
    const fresnel = pow(float(1.0).sub(ndv), float(2.3));
    const core = pow(ndv, float(1.4));
    const ledWarm = color(0xfff4dd);
    const lensCool = color(0xbfd8ff);
    // Clear-coated lens shell with a restrained LED hotspot and cool grazing reflection.
    lens.colorNode = mix(color(0x8fa4bf), lensCool, fresnel.mul(0.6));
    lens.roughnessNode = clamp(float(0.05).add(fresnel.mul(0.02)), 0.04, 0.09);
    lens.clearcoatNode = float(1.0);
    lens.clearcoatRoughnessNode = float(0.025);
    lens.emissiveNode = mix(ledWarm, lensCool, fresnel.mul(0.5)).mul(core.mul(1.7).add(0.35));
    attachEnvironment(lens, environment, 0.9);
  }
  const lensRear = new MeshPhysicalNodeMaterial({
    color: new Color(0x390806),
    metalness: 0.0,
    roughness: 0.075,
    clearcoat: 1.0,
    clearcoatRoughness: 0.035,
    ior: 1.5,
    specularIntensity: 1.0,
  });
  lensRear.name = 'lensRear';
  {
    const ndv = clamp(abs(dot(normalView, positionViewDirection)), 0.0, 1.0);
    const fresnel = pow(float(1.0).sub(ndv), float(2.2));
    const core = pow(ndv, float(1.1));
    const ledRed = color(0xff2414);
    const deepRed = color(0x6e0a08);
    // Ruby lens with a hot inner core and darker rim; clearcoat supplies environment glints.
    lensRear.colorNode = mix(color(0x5e0906), color(0xd83a2a), fresnel.mul(0.55));
    lensRear.roughnessNode = clamp(float(0.065).add(fresnel.mul(0.025)), 0.05, 0.1);
    lensRear.clearcoatNode = float(1.0);
    lensRear.clearcoatRoughnessNode = float(0.032);
    lensRear.emissiveNode = mix(deepRed, ledRed, core).mul(core.mul(1.45).add(0.25));
    attachEnvironment(lensRear, environment, 0.9);
  }

  // ---------------------------------------------------------------- optional caliper and exhaust
  const caliper = new MeshPhysicalNodeMaterial({
    color: new Color(0xb2481c),
    metalness: 0.18,
    roughness: 0.3,
    clearcoat: 0.92,
    clearcoatRoughness: 0.07,
    ior: 1.5,
  });
  caliper.name = 'caliper';
  {
    const p = positionLocal;
    const coat = mx_noise_float(vec3(p.x.mul(44.0), p.y.mul(44.0), p.z.mul(44.0)));
    const mot = mx_noise_float(p.mul(11.0));
    caliper.colorNode = mix(color(0x7c2f12), color(0xd06022), mot.mul(0.3).add(0.55));
    caliper.roughnessNode = clamp(
      float(0.3).add(coat.abs().mul(0.06)).add(mot.mul(0.03)),
      0.23,
      0.42,
    );
    caliper.clearcoatNode = clamp(float(0.92).add(coat.mul(0.04)), 0.86, 1.0);
    caliper.clearcoatRoughnessNode = clamp(float(0.07).add(coat.abs().mul(0.03)), 0.04, 0.12);
    caliper.clearcoatNormalNode = normalize(
      normalView.add(vec3(dFdx(coat).mul(0.04), dFdy(coat).mul(0.04), 0.0)),
    );
    attachEnvironment(caliper, environment, 1.0);
  }

  const exhaust = new MeshStandardNodeMaterial({
    color: new Color(0xa8aeb6),
    metalness: 1.0,
    roughness: 0.14,
  });
  exhaust.name = 'exhaust';
  {
    const p = positionLocal;
    // Heat tint runs along local Z from the inlet (0) to the tip of each exhaust shell.
    const heat = smoothstep(0.015, 0.19, p.z);
    const temp = smoothstep(0.15, 0.95, heat);
    const brushed = mx_noise_float(vec3(p.x.mul(160.0), p.y.mul(160.0), p.z.mul(28.0)));
    const titanium = mix(color(0x9da4ab), color(0xc2c8cf), brushed.mul(0.2).add(0.5));
    const straw = color(0xc29a64);
    const violet = color(0x6c4f9c);
    const blue = color(0x3e63b4);
    const tint = mix(mix(straw, violet, smoothstep(0.15, 0.6, temp)), blue, smoothstep(0.55, 0.95, temp));
    exhaust.colorNode = mix(titanium, tint, smoothstep(0.08, 0.85, temp).mul(0.78));
    exhaust.roughnessNode = clamp(
      float(0.115).add(heat.mul(0.08)).add(brushed.abs().mul(0.025)),
      0.09,
      0.28,
    );
    attachEnvironment(exhaust, environment, 1.0);
  }

  return { paint, carbon, glass, chrome, rubber, rim, brake, interior, lens, lensRear, caliper, exhaust };
}

/**
 * Atmospheric sky: Rayleigh-style multi-stop gradient, Mie forward scattering and aureole,
 * height haze, warped fbm cloud deck with cirrus streaks, sun disc with corona, and a
 * grounded below-horizon haze. Driven by the view direction and SUN_DIRECTION.
 */
export function createSkyMaterial(sunDirection: { x: number; y: number; z: number }): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false, fog: false });
  const dir = normalize(positionLocal);
  const sunDir = normalize(vec3(sunDirection.x, sunDirection.y, sunDirection.z));
  const y = clamp(dir.y, 0.0, 1.0);
  const oneMinusY = float(1.0).sub(y);
  const zenith = color(0x04143a);
  const highSky = color(0x0c2f6c);
  const midSky = color(0x2a66a6);
  const lowSky = color(0x7ea8c6);
  const horizon = color(0xe0b189);
  const sunWarm = color(0xfff0cf);
  const sunGold = color(0xffc485);
  const horizonHaze = color(0xf3b987);
  const highHaze = color(0xbdd2e2);
  const sd = max(dot(dir, sunDir), 0.0);

  // Rayleigh-like scattering gradient: warm horizon haze through cyan low sky to cobalt zenith.
  const sky = mix(
    mix(
      mix(mix(horizon, lowSky, pow(y, float(0.22))), midSky, pow(y, float(0.65))),
      highSky,
      pow(y, float(1.2)),
    ),
    zenith,
    pow(y, float(2.4)),
  );
  // Height haze: dense warm aerosol layer hugging the horizon and a thin cool veil above.
  const hazeLow = pow(oneMinusY, float(14)).mul(0.32);
  const hazeHigh = pow(oneMinusY, float(4.0)).mul(0.11);
  // Mie forward scattering: broad warm wash, mid aureole, tight glow and inner halo.
  const airMass = oneMinusY.mul(0.8).add(0.2);
  const mieBroad = pow(sd, float(4)).mul(0.16);
  const mieMid = pow(sd, float(22)).mul(0.24);
  const horizonGlow = pow(sd, float(6)).mul(oneMinusY).mul(0.22);
  const baseSky = sky
    .add(horizonHaze.mul(hazeLow))
    .add(highHaze.mul(hazeHigh))
    .add(sunGold.mul(mieBroad.mul(airMass)).add(sunWarm.mul(mieMid)))
    .add(sunWarm.mul(horizonGlow));

  // Cloud deck on a high-plane projection, domain-warped and drifting slowly in time.
  const proj = vec2(dir.x, dir.z).div(max(dir.y, 0.055));
  const drift = vec2(time.mul(0.0055), time.mul(0.0022));
  const drift2 = vec2(time.mul(0.0021), time.mul(0.0034));
  const warpX = mx_noise_float(vec3(proj.x.mul(0.24).add(drift2.x), proj.y.mul(0.24).add(drift2.y), 1.63));
  const warpZ = mx_noise_float(vec3(proj.x.mul(0.24).sub(drift2.y), proj.y.mul(0.24).add(drift2.x), 7.21));
  const qx = proj.x.mul(0.57).add(drift.x).add(warpX.mul(0.9));
  const qz = proj.y.mul(0.57).add(drift.y).add(warpZ.mul(0.9));
  const c1 = mx_noise_float(vec3(qx, qz, 0.37));
  const c2 = mx_noise_float(vec3(qx.mul(2.07).sub(drift.x.mul(1.7)), qz.mul(2.07).add(drift.y), 2.31));
  const c3 = mx_noise_float(vec3(qx.mul(4.45).add(drift.x.mul(2.3)), qz.mul(4.45).add(drift.y.mul(1.4)), 5.17));
  const c4 = mx_noise_float(vec3(qx.mul(8.6).sub(drift.y.mul(1.9)), qz.mul(8.6).add(drift.x.mul(1.3)), 9.43));
  const field = c1.mul(0.5).add(c2.mul(0.27)).add(c3.mul(0.15)).add(c4.mul(0.08));
  const cloudMask = smoothstep(0.02, 0.44, field);
  // High cirrus veil: strongly anisotropic noise visible at steeper elevations.
  const cirrusX = proj.x.mul(0.32).add(proj.y.mul(0.55)).add(drift.x.mul(0.6));
  const cirrusY = proj.y.mul(1.55).sub(proj.x.mul(0.22)).add(drift.y.mul(0.5));
  const cirrus = smoothstep(0.56, 0.86, mx_noise_float(vec3(cirrusX, cirrusY, 4.71)).mul(0.5).add(0.5));
  const cirrusMask = cirrus.mul(smoothstep(0.22, 0.55, y));
  // Fade clouds at the horizon to avoid stretching and thin them slightly at the zenith.
  const fade = smoothstep(0.015, 0.16, dir.y).mul(float(1.0).sub(smoothstep(0.9, 1.0, dir.y).mul(0.6)));
  const cover = clamp(cloudMask.mul(0.82).add(cirrusMask.mul(0.55)), 0.0, 0.92).mul(fade);
  // Lighting on the deck: warm sunlit tops and silver linings, cool grey undersides.
  const lit = clamp(sd.mul(1.45).add(field.mul(0.4)).add(0.24), 0.0, 1.0);
  const cloudColor = mix(color(0x5f7188), color(0xd8c8b8), smoothstep(0.35, 0.7, lit))
    .add(sunWarm.mul(pow(sd, float(5)).mul(0.45)))
    .add(color(0xfff2dc).mul(cirrusMask.mul(0.35)));
  const withClouds = mix(baseSky, cloudColor, cover);

  // Sun disc and corona added after the deck so the sun stays visible through thin cloud.
  const disc = pow(sd, float(5200)).mul(11.0).add(pow(sd, float(1400)).mul(2.6));
  const glow = pow(sd, float(110)).mul(0.55).add(pow(sd, float(9)).mul(0.17));
  const withSun = withClouds.add(sunWarm.mul(disc.add(glow)));

  // Below the horizon: warm ground bounce fading into a darker nadir.
  const below = clamp(dir.y.negate().mul(14.0), 0.0, 1.0);
  const ground = mix(color(0x8f8174), color(0x4a4340), smoothstep(0.18, 0.95, dir.y.negate()));
  const col = mix(withSun, ground, below);
  mat.colorNode = col;
  mat.name = 'sky';
  return mat;
}

/**
 * Tarn water. Five directional Gerstner waves displace the subdivided plane in the vertex
 * stage; their analytic slopes drive the view-space normal, Schlick fresnel, sky/body blend,
 * shoreline and crest foam, and sun glint. The scene environment supplies the reflection.
 */
export function createWaterMaterial(): MeshPhysicalNodeMaterial {
  const mat = new MeshPhysicalNodeMaterial({
    roughness: 0.08,
    metalness: 0.0,
    ior: 1.333,
    envMapIntensity: 2.8,
  });
  mat.name = 'water';
  const p = positionWorld;
  const t = time;
  const viewVec = cameraPosition.sub(p);
  const dist = length(viewVec);
  const viewDir = normalize(viewVec);
  const nearFade = float(1.0).sub(smoothstep(26.0, 160.0, dist));
  const sunDir = sunDirectionNode();

  // Gerstner wave set: direction in XZ, wavelength (m), amplitude (m), steepness, phase offset.
  const waves = [
    { dx: 0.86, dz: 0.51, wavelength: 27.0, amp: 0.16, steep: 0.33, phase: 0.0 },
    { dx: 0.42, dz: 0.91, wavelength: 15.5, amp: 0.095, steep: 0.3, phase: 1.3 },
    { dx: 0.97, dz: -0.24, wavelength: 8.8, amp: 0.052, steep: 0.26, phase: 2.4 },
    { dx: -0.55, dz: 0.83, wavelength: 5.2, amp: 0.026, steep: 0.22, phase: 3.7 },
    { dx: 0.74, dz: -0.67, wavelength: 3.1, amp: 0.013, steep: 0.18, phase: 5.1 },
  ];
  const waveCount = waves.length;
  const gravity = 9.81 * 0.7;
  let maxHeight = 0;
  const xz = vec2(positionGeometry.x.add(TARN.x), positionGeometry.z.add(TARN.z));
  const centreDist = length(xz);
  const dispFade = float(1.0).sub(smoothstep(640.0, 1020.0, centreDist));
  let dispX: FloatNode = float(0.0);
  let dispY: FloatNode = float(0.0);
  let dispZ: FloatNode = float(0.0);
  let slopeX: FloatNode = float(0.0);
  let slopeZ: FloatNode = float(0.0);
  for (let i = 0; i < waveCount; i++) {
    const w = waves[i];
    const len = Math.hypot(w.dx, w.dz) || 1;
    const dx = w.dx / len;
    const dz = w.dz / len;
    const k = (Math.PI * 2) / w.wavelength;
    const omega = Math.sqrt(gravity * k);
    const theta = xz.x.mul(k * dx).add(xz.y.mul(k * dz)).add(t.mul(omega)).add(w.phase);
    const s = sin(theta);
    const c = cos(theta);
    // Horizontal chop amplitude: Q * A = steepness / (k * N).
    const horiz = w.steep / (k * waveCount);
    dispX = dispX.add(c.mul(dx * horiz));
    dispZ = dispZ.add(c.mul(dz * horiz));
    dispY = dispY.add(s.mul(w.amp));
    slopeX = slopeX.add(c.mul(w.amp * k * dx));
    slopeZ = slopeZ.add(c.mul(w.amp * k * dz));
    maxHeight += w.amp;
  }
  const displacement = vec3(dispX.mul(dispFade), dispY.mul(dispFade), dispZ.mul(dispFade));
  mat.positionNode = positionLocal.add(displacement);

  // Fine ripples add glitter near the camera without aliasing into the distance.
  const r1 = p.x.mul(2.35).add(p.z.mul(1.7)).add(t.mul(3.6));
  const r2 = p.x.mul(-4.1).add(p.z.mul(3.3)).add(t.mul(5.2));
  const rippleSlopeX = cos(r1).mul(0.028).add(cos(r2).mul(0.015)).mul(nearFade);
  const rippleSlopeZ = cos(r1).mul(0.036).add(cos(r2).mul(-0.019)).mul(nearFade);
  const totalSlopeX = slopeX.add(rippleSlopeX);
  const totalSlopeZ = slopeZ.add(rippleSlopeZ);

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
  const shoreFoam = clamp(
    foamBand.mul(foamBreak).add(smoothstep(0.992, 1.0, shore).mul(0.25)),
    0.0,
    1.0,
  );
  // Whitecap foam breaks on Gerstner crests, streaked by noise.
  const crestNorm = dispY.div(maxHeight);
  const crestNoise = mx_noise_float(vec3(p.x.mul(0.55).add(t.mul(0.2)), 4.0, p.z.mul(0.55)));
  const crestField = crestNorm.add(crestNoise.mul(0.16)).add(foamFine.mul(0.05));
  const whitecap = smoothstep(0.52, 0.86, crestField).mul(foamBreak.mul(0.7).add(0.3));
  const crestFade = smoothstep(0.15, 0.45, crestNorm);
  const foam = clamp(max(shoreFoam, whitecap.mul(crestFade).mul(0.8)), 0.0, 1.0);

  // Damp the slopes under foam, build the world normal, then convert it to view space.
  const damp = float(1.0).sub(foam.mul(0.6));
  const worldNormal = normalize(
    vec3(totalSlopeX.mul(damp).negate(), 1.0, totalSlopeZ.mul(damp).negate()),
  );
  mat.normalNode = transformNormalByViewMatrix(worldNormal, cameraViewMatrix);

  const ndv = clamp(dot(worldNormal, viewDir), 0.0, 1.0);
  const fresnel = float(0.02).add(pow(float(1.0).sub(ndv), float(4.0)).mul(0.98));
  const sunUp = max(dot(worldNormal, sunDir), 0.0);
  const sss = smoothstep(0.25, 0.85, crestNorm.add(crestNoise.mul(0.25))).mul(sunUp.mul(0.65).add(0.35));
  const rippleTint = sin(p.x.mul(0.19).add(p.z.mul(0.13)).add(t.mul(0.6))).mul(0.5).add(0.5);
  const body = mix(color(0x041a24), color(0x0b3844), clamp(rippleTint.mul(0.25).add(0.38), 0.0, 1.0));
  const bodyLit = body.add(color(0x1c6a62).mul(sss.mul(0.45)));
  // Grazing fresnel shifts from cool sky blue toward the warm horizon.
  const skyTint = mix(color(0x86b8d8), color(0xe2bd93), fresnel.mul(0.85));
  const waterColor = mix(bodyLit, skyTint, clamp(fresnel.mul(0.92).add(0.02), 0.0, 0.94));
  const foamColor = mix(color(0xc9d7d6), color(0xf2f5ef), foamFine.mul(0.3).add(0.6));
  mat.colorNode = mix(waterColor, foamColor, foam.mul(0.9));

  const roughSpread = abs(sin(r1.add(r2.mul(0.5)))).mul(0.035);
  const baseRough = mix(float(0.035), float(0.09), smoothstep(16.0, 150.0, dist));
  mat.roughnessNode = clamp(baseRough.add(roughSpread).add(foam.mul(0.62)).add(sss.mul(0.02)), 0.03, 0.92);

  // Explicit sun glint on the reflected view vector, broken into sparkle by noise.
  const refl = worldNormal.mul(dot(worldNormal, viewDir).mul(2.0)).sub(viewDir);
  const sunAlign = max(dot(refl, sunDir), 0.0);
  const glitter = mx_noise_float(vec3(p.x.mul(2.7), 1.0, p.z.mul(2.7))).mul(0.35).add(0.85);
  const glint = pow(sunAlign, float(520)).mul(5.2).mul(glitter)
    .add(pow(sunAlign, float(70)).mul(0.5))
    .add(pow(sunAlign, float(12)).mul(0.08));
  mat.emissiveNode = color(0xffe9c6)
    .mul(glint.mul(float(1.0).sub(foam.mul(0.85))))
    .add(color(0x7fd0b8).mul(sss.mul(0.05)));
  return mat;
}

/**
 * Asphalt ribbon: aggregate grain and stone flecks, macro patches, wheel tracks, edge wear,
 * damp wheel-path patches with lower roughness and a Fresnel sky sheen, plus micro bump.
 */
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
  // Brighter stone flecks at two scales catch sunlight in the aggregate.
  const fleck = mx_noise_float(vec3(uvs.y.mul(13.0), 2.7, across.mul(13.0)));
  const fleckSpark = smoothstep(0.62, 0.9, fleck.mul(0.5).add(0.5));
  // Four subtle darker wheel paths: two per lane at +-0.85 m from each lane centre.
  const innerTrack = laneOffsetTrack(LANE_OFFSET - 0.85, latAbs, 0.10, 0.30);
  const outerTrack = laneOffsetTrack(LANE_OFFSET + 0.85, latAbs, 0.12, 0.36);
  const trackVar = mx_noise_float(vec3(uvs.y.mul(0.17), 9.1, uvs.x.mul(3.0))).mul(0.22).add(0.78);
  const track = clamp(innerTrack.add(outerTrack).mul(trackVar).mul(0.85), 0.0, 1.0);
  const edgeDist = min(uvs.x, float(1.0).sub(uvs.x));
  const edgeWear = float(1.0).sub(smoothstep(0.012, 0.075, edgeDist));
  // Damp wheel paths and low spots: darker, glossy patches that read as wet asphalt.
  const wetField = mx_noise_float(vec3(p.x.mul(0.13), 11.3, p.z.mul(0.13)))
    .mul(0.65)
    .add(mx_noise_float(vec3(uvs.y.mul(0.09), 4.9, uvs.x.mul(1.7))).mul(0.35));
  const wet = clamp(smoothstep(0.18, 0.58, wetField).add(track.mul(0.16)).mul(0.85), 0.0, 1.0);
  const base = mix(
    color(0x1f2227),
    color(0x363a41),
    clamp(macro.mul(0.32).add(patch.mul(0.18)).add(0.5), 0.0, 1.0),
  );
  const grained = base.mul(speck.mul(0.16).add(0.94)).add(color(0x6f7174).mul(fleckSpark.mul(0.06)));
  const tracked = mix(grained, grained.mul(0.78), track);
  const edgeDust = clamp(edgeWear.mul(0.55).add(edgeWear.mul(speck).mul(0.18)), 0.0, 0.8);
  const dryCol = mix(tracked, color(0x494641), edgeDust);
  const wetCol = dryCol.mul(0.64).add(color(0x0a0f14).mul(0.18));
  mat.colorNode = mix(dryCol, wetCol, wet);
  const baseRough = float(0.84)
    .add(macro.mul(0.045))
    .add(speck.mul(0.06))
    .sub(track.mul(0.10))
    .add(edgeWear.mul(0.10));
  mat.roughnessNode = clamp(
    mix(baseRough, float(0.36).add(speck.mul(0.05)), wet.mul(0.85)),
    0.28,
    0.98,
  );
  // Aggregate micro bump from finite-difference taps of the fine grain field.
  const gDx = mx_noise_float(vec3(uvs.y.mul(41.0).add(0.6), 7.7, across.mul(41.0))).sub(grainFine);
  const gDz = mx_noise_float(vec3(uvs.y.mul(41.0), 7.7, across.mul(41.0).add(0.6))).sub(grainFine);
  const nW = normalize(
    normalWorldGeometry.add(vec3(gDx.mul(0.22).add(fleck.mul(0.04)), 0.0, gDz.mul(0.22))),
  );
  mat.normalNode = transformNormalByViewMatrix(nW, cameraViewMatrix);
  // Fresnel sheen: cool grazing sky tint, warming toward the sun reflection, strongest when damp.
  const viewW = normalize(cameraPosition.sub(p));
  const ndvW = clamp(dot(normalWorldGeometry, viewW), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndvW), float(4.0));
  const reflW = normalWorldGeometry.mul(dot(normalWorldGeometry, viewW).mul(2.0)).sub(viewW);
  const sunFace = pow(max(dot(reflW, sunDirectionNode()), 0.0), float(8.0));
  const sheenColor = mix(color(0x8fb2d0), color(0xffd3a6), sunFace.mul(0.55).add(wet.mul(0.35)));
  mat.emissiveNode = sheenColor.mul(
    fresnel.mul(wet.mul(0.22).add(0.05)).add(wet.mul(sunFace).mul(0.05)),
  );
  return mat;
}

function laneOffsetTrack(target: number, latAbs: Node<'float'>, inner: number, outer: number): Node<'float'> {
  return float(1.0).sub(smoothstep(inner, outer, abs(latAbs.sub(target))));
}

/**
 * Aged cream lane paint: scuffed bead-filled paint, sparse chips, dirt contamination,
 * a damp film with Fresnel sheen and micro bump from the chip field.
 */
export function createLanePaintMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0.0 });
  mat.name = 'lanePaint';
  const uvs = uv();
  // u runs across the paint stripe (0..1); v is the station in metres.
  const across = uvs.x;
  const along = uvs.y;
  const edge = abs(across.sub(0.5)).mul(2.0);
  const scuff = mx_noise_float(vec3(along.mul(2.6), 3.1, across.mul(8.0)));
  const chips = mx_noise_float(vec3(along.mul(8.4), 8.3, across.mul(19.0)));
  const dirt = mx_noise_float(vec3(along.mul(0.42), 1.7, across.mul(2.4)));
  const bead = mx_noise_float(vec3(along.mul(34.0), 9.3, across.mul(46.0)));
  const beadSpark = smoothstep(0.6, 0.9, bead.mul(0.5).add(0.5));
  const wearEdge = smoothstep(0.55, 1.0, edge).mul(0.7);
  const chip = smoothstep(0.42, 0.74, chips.add(scuff.mul(0.34)).add(dirt.mul(0.16)));
  const cream = mix(color(0xe8dcbc), color(0xcabb98), clamp(dirt.mul(0.28).add(0.45), 0.0, 1.0));
  const dirty = mix(cream, color(0x8f8168), clamp(dirt.mul(0.22).add(0.10), 0.0, 0.4));
  const scuffed = mix(dirty, color(0xb2a68c), wearEdge.mul(0.55));
  const paintBase = mix(scuffed, color(0x2b2c2e), chip.mul(0.9)).add(
    color(0xf4f0e2).mul(beadSpark.mul(0.07).mul(float(1.0).sub(chip))),
  );
  // Damp film on intact paint: chipped stone stays matte. Subtle darkening and gloss.
  const wetNoise = mx_noise_float(vec3(along.mul(0.16), 5.2, across.mul(1.8)));
  const wet = clamp(smoothstep(0.05, 0.55, wetNoise).mul(0.75).add(0.18), 0.0, 0.9).mul(
    float(1.0).sub(chip.mul(0.7)),
  );
  mat.colorNode = mix(paintBase, paintBase.mul(0.82).add(color(0x101418).mul(0.1)), wet.mul(0.5));
  mat.roughnessNode = clamp(
    mix(
      float(0.58).add(chip.mul(0.22)).add(wearEdge.mul(0.08)).add(dirt.mul(0.04)),
      float(0.26),
      wet.mul(0.8),
    ),
    0.22,
    0.95,
  );
  const bDx = mx_noise_float(vec3(along.mul(8.4).add(0.5), 8.3, across.mul(19.0))).sub(chips);
  const bDz = mx_noise_float(vec3(along.mul(8.4), 8.3, across.mul(19.0).add(0.5))).sub(chips);
  const nW = normalize(normalWorldGeometry.add(vec3(bDx.mul(0.07), 0.0, bDz.mul(0.07))));
  mat.normalNode = transformNormalByViewMatrix(nW, cameraViewMatrix);
  const p = positionWorld;
  const viewW = normalize(cameraPosition.sub(p));
  const ndv = clamp(dot(normalWorldGeometry, viewW), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndv), float(4.0));
  const reflW = normalWorldGeometry.mul(dot(normalWorldGeometry, viewW).mul(2.0)).sub(viewW);
  const sunFace = pow(max(dot(reflW, sunDirectionNode()), 0.0), float(10.0));
  const sheenColor = mix(color(0x9dbfd8), color(0xffd9b0), sunFace.mul(0.5));
  mat.emissiveNode = sheenColor.mul(
    fresnel.mul(wet.mul(0.24).add(0.04)).add(beadSpark.mul(wet).mul(0.03)),
  );
  return mat;
}

/**
 * Terrain detail over the vertex colour masks: layered basalt strata with ash partings,
 * moss and ash patches, slope-aware rock exposure, damp low-ground patches, a wet dark
 * shore band with low roughness, Fresnel wet sheen and a wind-drifted snow rim.
 */
export function createTerrainMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.94, metalness: 0.0 });
  mat.name = 'terrain';
  const p = positionWorld;
  const n = normalWorldGeometry;
  const h = p.y;
  const base = vertexColor().xyz;
  const macro = mx_noise_float(vec3(p.x.mul(0.085), 1.3, p.z.mul(0.085)));
  const strata = mx_noise_float(vec3(p.x.mul(0.42), p.y.mul(1.55), p.z.mul(0.42)));
  const grain = mx_noise_float(vec3(p.x.mul(2.4), p.y.mul(2.1), p.z.mul(2.4)));
  const fine = mx_noise_float(vec3(p.x.mul(9.0), p.y.mul(7.0), p.z.mul(9.0)));
  const steep = float(1.0).sub(smoothstep(0.52, 0.88, n.y));

  // Layered basalt strata: warped bands with thin dark seams and pale ash partings.
  const bandWarp = p.y.mul(1.28).add(macro.mul(1.4)).add(strata.mul(0.9));
  const bandFine = sin(bandWarp.mul(3.1)).mul(0.5).add(0.5);
  const bandBroad = sin(bandWarp.mul(0.83).add(1.7)).mul(0.5).add(0.5);
  const band = bandFine.mul(0.55).add(bandBroad.mul(0.45));
  const bandSeam = float(1.0).sub(smoothstep(0.0, 0.16, abs(bandFine.sub(0.5)).mul(2.0)));
  const basaltDark = vec3(0.022, 0.025, 0.031);
  const basaltMid = vec3(0.068, 0.074, 0.088);
  const ashTone = vec3(0.15, 0.145, 0.132);
  const rockTone = mix(basaltDark, basaltMid, band).add(
    ashTone.mul(clamp(strata.mul(0.35).add(0.15), 0.0, 0.4)),
  );
  const rockCol = mix(rockTone, basaltDark, bandSeam.mul(0.35));

  // Flat ground fades between vertex biome tint and its own macro and grain variation.
  const flatTone = mix(
    vec3(0.86, 0.86, 0.82),
    vec3(1.12, 1.1, 1.04),
    clamp(macro.mul(0.4).add(grain.mul(0.22)).add(0.5), 0.0, 1.0),
  );
  const speckle = fine.mul(0.5).add(grain.mul(0.5));
  let col = base.mul(mix(flatTone, vec3(1.0, 1.0, 1.0), steep)).mul(speckle.mul(0.1).add(0.95));

  // Moss and low vegetation patches on flatter, low, dry ground.
  const mossNoise = mx_noise_float(vec3(p.x.mul(0.21), 6.3, p.z.mul(0.21)));
  const mossFine = mx_noise_float(vec3(p.x.mul(1.1), 3.4, p.z.mul(1.1)));
  const mossMask = smoothstep(0.08, 0.58, mossNoise.add(macro.mul(0.35)).add(mossFine.mul(0.18)))
    .mul(smoothstep(0.58, 0.86, n.y))
    .mul(float(1.0).sub(smoothstep(16.0, 36.0, h)))
    .mul(smoothstep(0.3, 1.1, h));
  const mossCol = mix(
    vec3(0.045, 0.058, 0.028),
    vec3(0.10, 0.12, 0.048),
    clamp(mossFine.mul(0.5).add(0.5), 0.0, 1.0),
  );
  col = mix(col, mossCol, mossMask.mul(0.62));

  // Ash drifts and dusty rockfall on flatter shelves below the snow line.
  const ashNoise = mx_noise_float(vec3(p.x.mul(0.33), 2.2, p.y.mul(0.9).add(p.z.mul(0.33))));
  const ashMask = smoothstep(0.3, 0.72, ashNoise.add(macro.mul(0.25)))
    .mul(smoothstep(0.42, 0.75, n.y))
    .mul(float(1.0).sub(smoothstep(44.0, 64.0, h)))
    .mul(smoothstep(0.6, 2.5, h));
  col = mix(col, vec3(0.13, 0.125, 0.12).mul(speckle.mul(0.2).add(0.9)), ashMask.mul(0.36));

  // Exposed basalt on steep faces with cool grey banding and fine grain.
  const rockMix = steep.mul(clamp(strata.mul(0.35).add(0.55), 0.0, 1.0)).mul(0.62);
  col = mix(col, rockCol.mul(speckle.mul(0.25).add(0.85)), rockMix);

  // Wet dark band at the waterline plus scattered damp patches on low flat ground.
  const wetNoise = mx_noise_float(vec3(p.x.mul(0.9), 5.5, p.z.mul(0.9)));
  const wet = float(1.0).sub(smoothstep(0.02, 0.5, h));
  const dampPatch = smoothstep(0.43, 0.72, wetNoise)
    .mul(float(1.0).sub(steep))
    .mul(float(1.0).sub(smoothstep(18.0, 30.0, h)))
    .mul(0.35);
  col = mix(col, col.mul(vec3(0.48, 0.55, 0.64)).add(vec3(0.005, 0.008, 0.012)), wet.mul(0.88));
  col = mix(col, col.mul(vec3(0.72, 0.76, 0.8)), dampPatch);

  // Snow rim: height and slope aware with wind drift and bright flat ledges.
  const snowNoise = mx_noise_float(vec3(p.x.mul(0.075), 4.1, p.z.mul(0.075)));
  const snowDrift = mx_noise_float(vec3(p.x.mul(0.55), 7.7, p.z.mul(0.55)));
  const snowLine = h.add(snowNoise.mul(9.0)).add(n.y.mul(5.0));
  const snow = smoothstep(49.0, 76.0, snowLine).mul(
    smoothstep(0.3, 0.68, n.y.add(snowDrift.mul(0.08))),
  );
  const snowTone = mix(
    vec3(0.62, 0.69, 0.82),
    vec3(0.94, 0.96, 1.0),
    clamp(grain.mul(0.25).add(speckle.mul(0.25)).add(0.6), 0.0, 1.0),
  );
  const snowCol = snowTone.add(vec3(0.9, 0.93, 1.0).mul(snowDrift.abs().mul(0.08)));
  col = mix(col, snowCol, snow);
  mat.colorNode = col;

  const roughBase = mix(float(0.93), float(0.86), steep)
    .add(grain.mul(0.03))
    .add(strata.mul(0.015));
  const roughWet = mix(roughBase, float(0.32), wet.mul(0.85));
  const roughDamp = mix(roughWet, float(0.52), dampPatch);
  mat.roughnessNode = clamp(
    mix(roughDamp, float(0.72).add(snowDrift.abs().mul(0.05)), snow),
    0.26,
    0.98,
  );
  // Subtle terrain relief from the strata gradient.
  const eDx = mx_noise_float(vec3(p.x.mul(0.42).add(0.5), p.y.mul(1.55), p.z.mul(0.42))).sub(strata);
  const eDz = mx_noise_float(vec3(p.x.mul(0.42), p.y.mul(1.55), p.z.mul(0.42).add(0.5))).sub(strata);
  const nW = normalize(n.add(vec3(eDx.mul(0.22), 0.0, eDz.mul(0.22))));
  mat.normalNode = transformNormalByViewMatrix(nW, cameraViewMatrix);
  // Wet shore and damp ground pick up a grazing Fresnel sky sheen.
  const viewW = normalize(cameraPosition.sub(p));
  const ndv = clamp(dot(n, viewW), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndv), float(4.0));
  const reflW = n.mul(dot(n, viewW).mul(2.0)).sub(viewW);
  const sunFace = pow(max(dot(reflW, sunDirectionNode()), 0.0), float(8.0));
  mat.emissiveNode = mix(color(0x8fb6d2), color(0xffd6aa), sunFace.mul(0.5)).mul(
    fresnel.mul(wet.mul(0.28).add(dampPatch.mul(0.18))),
  );
  return mat;
}

/**
 * Flat-shaded basalt boulders: banded strata, dark fractures, lichen, dusty top faces,
 * a wet lower band near the waterline and a Fresnel damp sheen. Instance colour tints each rock.
 */
export function createRockMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0.05, flatShading: true });
  mat.name = 'rock';
  const p = positionWorld;
  const n = normalWorldGeometry;
  const macro = mx_noise_float(vec3(p.x.mul(0.7), p.y.mul(0.55), p.z.mul(0.7)));
  const grain = mx_noise_float(vec3(p.x.mul(3.6), p.y.mul(2.8), p.z.mul(3.6)));
  const strata = mx_noise_float(vec3(p.x.mul(1.15), p.y.mul(4.4), p.z.mul(1.15)));
  const topness = clamp(n.y.mul(0.5).add(0.5), 0.0, 1.0);
  const band = sin(p.y.mul(2.7).add(strata.mul(1.8)).add(macro.mul(0.9))).mul(0.5).add(0.5);
  const crackNoise = mx_noise_float(vec3(p.x.mul(1.9), p.y.mul(1.7), p.z.mul(1.9)));
  const crack = float(1.0).sub(smoothstep(0.0, 0.13, abs(crackNoise)));
  const tone = clamp(macro.mul(0.3).add(grain.mul(0.25)).add(strata.mul(0.2)).add(0.5), 0.0, 1.0);
  let col = mix(vec3(0.30, 0.32, 0.38), vec3(0.8, 0.82, 0.88), tone);
  // Pale ash-ochre strata bands and dark fracture veins break up the basalt.
  col = mix(col, vec3(0.62, 0.58, 0.48), smoothstep(0.56, 0.88, band).mul(0.16));
  col = col.mul(float(1.0).sub(crack.mul(0.26)));
  col = mix(col, vec3(0.52, 0.49, 0.44), topness.mul(0.22).mul(clamp(macro.mul(0.4).add(0.5), 0.0, 1.0)));
  const lichenNoise = mx_noise_float(vec3(p.x.mul(1.7), p.y.mul(1.5), p.z.mul(1.7)));
  const lichen = smoothstep(0.32, 0.58, lichenNoise).mul(topness);
  col = mix(col, vec3(0.58, 0.62, 0.46), lichen.mul(0.2));
  // Wet band at the waterline and in low stone: darker and much glossier.
  const wet = float(1.0).sub(smoothstep(0.04, 0.48, p.y.add(macro.mul(0.1))));
  col = mix(col, col.mul(vec3(0.56, 0.62, 0.68)).add(vec3(0.02, 0.024, 0.03)), wet.mul(0.8));
  mat.colorNode = col;
  mat.roughnessNode = clamp(
    mix(
      float(0.86).add(grain.mul(0.07)).add(strata.mul(0.04)).sub(topness.mul(0.05)),
      float(0.34),
      wet.mul(0.82),
    ),
    0.3,
    0.98,
  );
  const viewW = normalize(cameraPosition.sub(p));
  const ndv = clamp(dot(n, viewW), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndv), float(4.0));
  const reflW = n.mul(dot(n, viewW).mul(2.0)).sub(viewW);
  const sunFace = pow(max(dot(reflW, sunDirectionNode()), 0.0), float(8.0));
  mat.emissiveNode = mix(color(0x8fb6d2), color(0xffd6aa), sunFace.mul(0.5))
    .mul(fresnel.mul(wet.mul(0.26)))
    .mul(float(1.0).sub(crack.mul(0.4)));
  return mat;
}

/**
 * Dry tussock clumps: dark olive core, golden dry tips, blade and patch variation, a soft
 * backlit Fresnel rim and vertex-stage wind sway driven by world position, height and time.
 */
export function createTussockMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0.0 });
  mat.name = 'tussock';
  const p = positionWorld;
  const l = positionLocal;
  // Raw geometry height (0..0.58 before instance scale) gives a stable blade gradient.
  const bladeHeight = clamp(varying(positionGeometry.y).div(0.58), 0.0, 1.0);
  const blades = mx_noise_float(vec3(l.x.mul(13.0), l.y.mul(4.0), l.z.mul(13.0)));
  const bladeFine = mx_noise_float(vec3(l.x.mul(31.0), l.y.mul(14.0), l.z.mul(31.0)));
  const patch = mx_noise_float(vec3(p.x.mul(0.9), 2.1, p.z.mul(0.9)));
  const dry = mx_noise_float(vec3(p.x.mul(2.3), 7.3, p.z.mul(2.3)));
  const tip = smoothstep(0.32, 1.0, bladeHeight.add(blades.mul(0.18)));
  const core = float(1.0).sub(smoothstep(0.18, 0.72, bladeHeight));
  let col = mix(vec3(0.24, 0.25, 0.12), vec3(0.38, 0.38, 0.16), bladeHeight);
  col = mix(col, vec3(0.46, 0.52, 0.24), core.mul(0.4));
  col = mix(
    col,
    mix(vec3(0.78, 0.7, 0.34), vec3(1.0, 0.9, 0.5), clamp(dry.mul(0.5).add(0.5), 0.0, 1.0)),
    tip,
  );
  col = col
    .mul(patch.mul(0.16).add(0.92))
    .mul(blades.mul(0.08).add(1.0))
    .mul(float(1.0).sub(bladeFine.mul(0.05)));
  col = mix(col, vec3(0.52, 0.58, 0.27), smoothstep(0.1, 0.5, patch).mul(0.22));
  mat.colorNode = col;
  mat.roughnessNode = clamp(
    float(0.92).add(blades.mul(0.05)).add(tip.mul(0.02)).sub(core.mul(0.04)),
    0.8,
    0.99,
  );
  const viewW = normalize(cameraPosition.sub(p));
  const fresnel = pow(float(1.0).sub(clamp(abs(dot(normalWorldGeometry, viewW)), 0.0, 1.0)), float(3.0));
  mat.emissiveNode = color(0xc8dc96).mul(fresnel.mul(tip.mul(0.08).add(0.03)));
  // Wind: gusts travel across the world XZ plane and bend the upper blades most.
  const windPhase = l.x.mul(0.42).add(l.z.mul(0.31));
  const sway = sin(time.mul(1.7).add(windPhase)).mul(0.65)
    .add(sin(time.mul(3.1).add(windPhase.mul(2.3)).add(positionGeometry.y.mul(6.0))).mul(0.35));
  const heightFactor = smoothstep(0.03, 0.58, positionGeometry.y);
  const bend = heightFactor.mul(sway).mul(0.06);
  const side = cos(time.mul(1.3).add(windPhase.mul(0.7))).mul(0.02).mul(heightFactor);
  mat.positionNode = positionLocal.add(
    vec3(bend.mul(0.74), bend.mul(-0.16), bend.mul(0.67).add(side)),
  );
  return mat;
}

/**
 * Pine trunk bark and needle clumps: furrowed bark, moss at the base, sunlit needle pads,
 * Fresnel rim, micro normal relief and vertex-stage wind sway on both trunk and foliage.
 */
export function createPineMaterials(): { trunk: MeshStandardNodeMaterial; foliage: MeshStandardNodeMaterial } {
  const trunk = new MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0.0 });
  trunk.name = 'pineTrunk';
  {
    const p = positionWorld;
    const l = positionLocal;
    const rawHeight = varying(positionGeometry.y);
    const bark = mx_noise_float(vec3(l.x.mul(14.0), l.y.mul(3.2), l.z.mul(14.0)));
    const furrow = mx_noise_float(vec3(l.x.mul(28.0), l.y.mul(5.5).add(bark.mul(0.8)), l.z.mul(28.0)));
    const knot = mx_noise_float(vec3(p.x.mul(2.1), p.y.mul(1.4), p.z.mul(2.1)));
    const moss = float(1.0).sub(smoothstep(0.15, 0.9, rawHeight)).mul(smoothstep(0.1, 0.55, knot));
    const barkTone = clamp(knot.mul(0.28).add(bark.mul(0.22)).add(furrow.mul(0.16)).add(0.52), 0.0, 1.0);
    let col = mix(color(0x241a12), color(0x584330), barkTone);
    col = mix(col, color(0x3b4a2b), moss.mul(0.38));
    col = col.mul(furrow.mul(0.08).add(0.94));
    trunk.colorNode = col;
    trunk.roughnessNode = clamp(
      float(0.92).add(bark.mul(0.05)).add(furrow.mul(0.03)).sub(moss.mul(0.08)),
      0.82,
      0.99,
    );
    const nW = normalWorldGeometry;
    const viewW = normalize(cameraPosition.sub(p));
    const fresnel = pow(float(1.0).sub(clamp(abs(dot(nW, viewW)), 0.0, 1.0)), float(3.0));
    trunk.emissiveNode = color(0x8fa4b8).mul(fresnel.mul(0.05).add(moss.mul(0.03)));
    // Subtle trunk sway near the crown.
    const phase = l.x.mul(0.24).add(l.z.mul(0.2));
    const trunkSway = smoothstep(0.15, 2.6, positionGeometry.y)
      .mul(sin(time.mul(1.15).add(phase)).mul(0.018));
    trunk.positionNode = positionLocal.add(vec3(trunkSway.mul(0.74), 0.0, trunkSway.mul(0.67)));
  }
  const foliage = new MeshStandardNodeMaterial({ roughness: 0.92, metalness: 0.0 });
  foliage.name = 'pineFoliage';
  {
    const p = positionWorld;
    const l = positionLocal;
    const rawHeight = varying(positionGeometry.y);
    const clump = mx_noise_float(vec3(l.x.mul(4.2), l.y.mul(1.6), l.z.mul(4.2)));
    const needle = mx_noise_float(vec3(p.x.mul(2.7), p.y.mul(3.4), p.z.mul(2.7)));
    const needleFine = mx_noise_float(vec3(p.x.mul(8.5), p.y.mul(9.5), p.z.mul(8.5)));
    const high = smoothstep(2.0, 6.2, rawHeight);
    const shade = clamp(clump.mul(0.3).add(needle.mul(0.24)).add(high.mul(0.18)).add(0.5), 0.0, 1.0);
    const nW = normalWorldGeometry;
    const viewW = normalize(cameraPosition.sub(p));
    const sunFace = max(dot(nW, sunDirectionNode()), 0.0);
    const fresnel = pow(float(1.0).sub(clamp(abs(dot(nW, viewW)), 0.0, 1.0)), float(3.2));
    let col = mix(color(0x10241a), color(0x294433), shade.add(sunFace.mul(0.14)));
    col = mix(col, color(0x3d5135), clamp(high.mul(0.38).add(clump.mul(0.18)).add(sunFace.mul(0.14)), 0.0, 0.7));
    col = col.mul(float(1.0).sub(needleFine.mul(0.07))).add(color(0x7d9a62).mul(sunFace.mul(high).mul(0.16)));
    col = mix(col, color(0x86a5a0), fresnel.mul(0.2));
    foliage.colorNode = col;
    foliage.roughnessNode = clamp(
      float(0.9).add(needle.mul(0.05)).sub(sunFace.mul(0.03)),
      0.82,
      0.98,
    );
    foliage.emissiveNode = mix(color(0x9db9a0), color(0xd6e3b0), sunFace).mul(
      fresnel.mul(0.08).add(sunFace.mul(high).mul(0.03)),
    );
    // Foliage sway: upper cones bend with traveling gusts and flutter at finer frequencies.
    const phase = l.x.mul(0.33).add(l.z.mul(0.27));
    const heightFactor = smoothstep(1.7, 6.6, positionGeometry.y);
    const bendFactor = heightFactor.mul(heightFactor);
    const sway = sin(time.mul(1.15).add(phase)).mul(0.7)
      .add(sin(time.mul(2.35).add(phase.mul(2.1))).mul(0.3));
    const flutter = sin(time.mul(4.4).add(positionGeometry.y.mul(2.2)).add(l.x.mul(1.9))).mul(0.045);
    const amp = bendFactor.mul(sway.mul(0.15).add(flutter));
    foliage.positionNode = positionLocal.add(vec3(amp.mul(0.78), amp.mul(-0.04), amp.mul(0.62)));
  }
  return { trunk, foliage };
}

/**
 * Poured causeway concrete: mottled base, aggregate flecks, pitting, vertical stains,
 * efflorescence, formwork seams on vertical faces, an algae and wet band at the waterline
 * on the piers, a damp base band on the causeway kerbs, micro bump and Fresnel wet sheen.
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
  const aggregate = mx_noise_float(vec3(p.x.mul(6.2), p.y.mul(6.2), p.z.mul(6.2)));
  const crackNoise = mx_noise_float(vec3(p.x.mul(0.62), p.y.mul(0.44), p.z.mul(0.62)));
  const crack = float(1.0).sub(smoothstep(0.0, 0.1, abs(crackNoise)));
  const base = mix(
    color(0x6c6a63),
    color(0x8f8c82),
    clamp(macro.mul(0.34).add(mottle.mul(0.16)).add(0.5), 0.0, 1.0),
  );
  const pitMask = smoothstep(0.34, 0.7, pitFine.add(pit.mul(0.45)));
  const stainMask = smoothstep(0.08, 0.62, streak.add(mottle.mul(0.28)));
  let col = base.mul(aggregate.mul(0.07).add(0.96));
  col = mix(col, color(0x3d3d39), pitMask.mul(0.5));
  col = mix(col, color(0x5a574f), stainMask.mul(0.42));
  // Efflorescence: pale chalky salt blooms in roughly vertical streaks.
  const bloom = smoothstep(0.5, 0.82, streak.add(mottle.mul(0.35)).sub(pitFine.mul(0.22)));
  col = mix(col, color(0xb9b3a4), bloom.mul(0.26));
  col = col.mul(float(1.0).sub(crack.mul(0.3)));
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
  const damp = clamp(wet.mul(0.85).add(kerbDamp.mul(0.7)).add(bloom.mul(0.12)), 0.0, 1.0);
  mat.colorNode = col;
  mat.roughnessNode = clamp(
    float(0.88)
      .add(macro.mul(0.05))
      .add(pitMask.mul(0.06))
      .add(aggregate.mul(0.03))
      .sub(wet.mul(0.38))
      .sub(kerbDamp.mul(0.22)),
    0.34,
    0.98,
  );
  // Concrete micro bump from the pit field.
  const pDx = mx_noise_float(vec3(p.x.mul(19.0).add(0.5), p.y.mul(19.0), p.z.mul(19.0))).sub(pitFine);
  const pDz = mx_noise_float(vec3(p.x.mul(19.0), p.y.mul(19.0), p.z.mul(19.0).add(0.5))).sub(pitFine);
  const nW = normalize(n.add(vec3(pDx.mul(0.16), 0.0, pDz.mul(0.16))));
  mat.normalNode = transformNormalByViewMatrix(nW, cameraViewMatrix);
  // Fresnel sheen on wet and damp concrete, cooling on the normal and warming toward sun.
  const viewW = normalize(cameraPosition.sub(p));
  const ndv = clamp(dot(n, viewW), 0.0, 1.0);
  const fresnel = pow(float(1.0).sub(ndv), float(4.0));
  const reflW = n.mul(dot(n, viewW).mul(2.0)).sub(viewW);
  const sunFace = pow(max(dot(reflW, sunDirectionNode()), 0.0), float(8.0));
  mat.emissiveNode = mix(color(0x8fb6d2), color(0xffd6aa), sunFace.mul(0.5)).mul(
    fresnel.mul(damp.mul(0.24)),
  );
  return mat;
}
