import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BackSide,
  DoubleSide,
  DataTexture,
  EquirectangularReflectionMapping,
  FloatType,
  LinearSRGBColorSpace,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
} from 'three/webgpu';
import {
  createCarMaterials,
  createConcreteMaterial,
  createLanePaintMaterial,
  createPineMaterials,
  createRoadMaterial,
  createRockMaterial,
  createSkyMaterial,
  createTerrainMaterial,
  createTussockMaterial,
  createWaterMaterial,
} from '../src/render/materials.ts';
import {
  ENVIRONMENT_HEIGHT,
  ENVIRONMENT_WIDTH,
  createEnvironmentTexture,
} from '../src/render/environment.ts';

const SUN = { x: -0.42, y: 0.62, z: 0.66 };

function sampleDirection(env, az, el) {
  const w = env.image.width;
  const h = env.image.height;
  const data = env.image.data;
  let i = Math.floor((az / (Math.PI * 2) + 0.5) * w);
  i = ((i % w) + w) % w;
  const j = Math.min(h - 1, Math.max(0, Math.floor((el / Math.PI + 0.5) * h)));
  const k = (j * w + i) * 4;
  return [data[k], data[k + 1], data[k + 2]];
}

const sum = (rgb) => rgb[0] + rgb[1] + rgb[2];

test('car materials keep the slot contract and add clearcoat, Fresnel and normal nodes', () => {
  const env = createEnvironmentTexture(SUN);
  const mats = createCarMaterials(env);
  const slots = ['paint', 'carbon', 'glass', 'chrome', 'rubber', 'rim', 'brake', 'interior', 'lens', 'lensRear', 'caliper', 'exhaust'];
  for (const slot of slots) assert.ok(mats[slot], `missing material slot ${slot}`);
  for (const slot of slots) assert.equal(mats[slot].envMap, env, `${slot} attaches the environment texture`);

  assert.ok(mats.paint instanceof MeshPhysicalNodeMaterial);
  assert.equal(mats.paint.name, 'paint');
  assert.equal(mats.paint.transparent, false);
  assert.ok(mats.paint.colorNode && mats.paint.roughnessNode, 'paint colour and roughness nodes');
  assert.ok(mats.paint.clearcoatNode && mats.paint.clearcoatRoughnessNode, 'paint clearcoat nodes');
  assert.ok(mats.paint.clearcoatNormalNode, 'paint orange-peel clearcoat normal node');
  assert.ok(mats.paint.normalNode, 'paint flake normal node');
  assert.ok(mats.paint.emissiveNode, 'paint Fresnel grazing sheen node');
  assert.ok(mats.paint.clearcoat >= 0.9, 'paint carries a full clearcoat');
  assert.ok(
    mats.paint.clearcoatRoughness >= 0.03 && mats.paint.clearcoatRoughness <= 0.08,
    'paint clearcoat roughness sits in the automotive gloss range',
  );
  assert.ok(mats.paint.metalness >= 0.7 && mats.paint.metalness <= 0.9, 'metallic base paint');
  assert.equal(mats.paint.envMap, env, 'environment texture is attached to the paint');
  assert.ok(mats.paint.envMapIntensity >= 1.5, 'paint leans strongly on clearcoat environment reflections');

  assert.ok(mats.carbon instanceof MeshPhysicalNodeMaterial);
  assert.ok(mats.carbon.colorNode && mats.carbon.roughnessNode && mats.carbon.clearcoatNode);
  assert.ok(mats.carbon.clearcoatRoughnessNode && mats.carbon.emissiveNode, 'carbon Fresnel node');
  assert.ok(mats.carbon.normalNode && mats.carbon.clearcoatNormalNode, 'carbon weave normal nodes');
  assert.ok(mats.carbon.clearcoat >= 0.9, 'carbon aero has a glossy clearcoat');
  assert.equal(mats.carbon.envMap, env);

  assert.ok(mats.glass instanceof MeshPhysicalNodeMaterial);
  assert.equal(mats.glass.transparent, true);
  assert.equal(mats.glass.depthWrite, false);
  assert.equal(mats.glass.side, DoubleSide);
  // Alpha-blended glass deliberately keeps transmission off to avoid a second WebGPU viewport pass.
  assert.equal(mats.glass.transmission, 0, 'glass stays alpha blended for WebGPU performance');
  assert.ok(mats.glass.opacityNode, 'glass Fresnel opacity node');
  assert.ok(mats.glass.colorNode && mats.glass.roughnessNode && mats.glass.emissiveNode);
  assert.ok((mats.glass.clearcoatNode || mats.glass.clearcoat > 0) && mats.glass.clearcoatRoughnessNode);
  assert.ok(mats.glass.clearcoatNormalNode, 'glass clearcoat ripple normal node');
  assert.ok(mats.glass.ior >= 1.45 && mats.glass.ior <= 1.6, 'glass uses an automotive glass IOR');
  assert.ok(mats.glass.roughness <= 0.06, 'glass is low roughness');
  assert.ok(mats.glass.envMapIntensity >= 1.4, 'glass reflects the environment');
  assert.equal(mats.glass.envMap, env);

  assert.ok(mats.chrome instanceof MeshStandardNodeMaterial);
  assert.ok(mats.chrome.colorNode && mats.chrome.roughnessNode && mats.chrome.metalnessNode, 'chrome Fresnel nodes');
  assert.ok(mats.chrome.metalness >= 0.98 && mats.chrome.roughness <= 0.08, 'chrome is a near-mirror metal');
  assert.ok(mats.chrome.envMapIntensity >= 1.5);

  assert.ok(mats.rim instanceof MeshStandardNodeMaterial);
  assert.ok(mats.rim.colorNode && mats.rim.roughnessNode && mats.rim.metalnessNode);
  assert.ok(mats.rim.metalness >= 0.9 && mats.rim.roughness <= 0.25, 'forged rim stays metallic');

  assert.ok(mats.rubber instanceof MeshStandardNodeMaterial);
  assert.ok(mats.rubber.colorNode && mats.rubber.roughnessNode, 'tyre sidewall and tread nodes');
  assert.ok(mats.rubber.roughness >= 0.75, 'rubber stays matte');

  assert.ok(mats.brake instanceof MeshStandardNodeMaterial);
  assert.ok(mats.brake.colorNode && mats.brake.roughnessNode, 'carbon-ceramic brake nodes');

  assert.ok(mats.interior instanceof MeshPhysicalNodeMaterial);
  assert.ok(mats.interior.colorNode && mats.interior.roughnessNode && mats.interior.normalNode);
  assert.ok(mats.interior.sheen > 0.1, 'leather carries a soft sheen');

  assert.ok(mats.caliper instanceof MeshPhysicalNodeMaterial);
  assert.ok(mats.caliper.clearcoat >= 0.8 && mats.caliper.clearcoatRoughness <= 0.12);
  assert.ok(mats.caliper.clearcoatNode && mats.caliper.clearcoatRoughnessNode);
  assert.ok(mats.caliper.roughnessNode && mats.caliper.clearcoatNormalNode);

  assert.ok(mats.exhaust instanceof MeshStandardNodeMaterial);
  assert.ok(mats.exhaust.colorNode && mats.exhaust.roughnessNode, 'titanium heat-tint nodes');
  assert.ok(mats.exhaust.metalness >= 0.95 && mats.exhaust.roughness <= 0.18);

  for (const slot of ['lens', 'lensRear']) {
    assert.ok(mats[slot] instanceof MeshPhysicalNodeMaterial, `${slot} is a physical lens material`);
    assert.ok(mats[slot].colorNode && mats[slot].roughnessNode && mats[slot].emissiveNode);
    assert.ok(mats[slot].clearcoatNode && mats[slot].clearcoatRoughnessNode, `${slot} clearcoat nodes`);
    assert.ok(mats[slot].clearcoat >= 0.9 && mats[slot].roughness <= 0.1, `${slot} stays glossy`);
  }
});

test('car environment intensity adapts between LDR procedural and linear HDR environments', () => {
  const ldr = createEnvironmentTexture(SUN);
  const ldrMats = createCarMaterials(ldr);

  const hdrData = new Float32Array(8 * 4 * 4);
  for (let i = 0; i < hdrData.length; i += 4) {
    hdrData[i] = 2.5;
    hdrData[i + 1] = 2.5;
    hdrData[i + 2] = 2.5;
    hdrData[i + 3] = 1;
  }
  const hdr = new DataTexture(hdrData, 8, 4, RGBAFormat, FloatType);
  hdr.mapping = EquirectangularReflectionMapping;
  hdr.colorSpace = LinearSRGBColorSpace;
  const hdrMats = createCarMaterials(hdr);

  for (const slot of ['paint', 'carbon', 'glass', 'chrome', 'rubber', 'rim', 'brake', 'interior', 'lens', 'lensRear', 'caliper', 'exhaust']) {
    assert.equal(hdrMats[slot].envMap, hdr, `${slot} attaches the HDR environment`);
    assert.ok(
      hdrMats[slot].envMapIntensity < ldrMats[slot].envMapIntensity,
      `${slot} avoids overdriving a linear HDR environment`,
    );
  }
  assert.ok(hdrMats.paint.envMapIntensity >= 0.9 && hdrMats.paint.envMapIntensity <= 1.2);
  assert.ok(hdrMats.glass.envMapIntensity >= 0.9 && hdrMats.glass.envMapIntensity <= 1.2);
  assert.ok(hdrMats.chrome.envMapIntensity >= 0.9 && hdrMats.chrome.envMapIntensity <= 1.2);
  assert.ok(hdrMats.chrome.envMapIntensity <= 1.1);

  const bare = createCarMaterials();
  assert.equal(bare.paint.envMap, null);
  assert.ok(bare.paint.envMapIntensity >= 0.9 && bare.paint.envMapIntensity <= 1.2);
});

test('environment texture carries sun, softbox, ridge and ground cues and follows the sun', () => {
  const env = createEnvironmentTexture(SUN);
  assert.ok(env instanceof DataTexture);
  assert.equal(env.image.width, ENVIRONMENT_WIDTH);
  assert.equal(env.image.height, ENVIRONMENT_HEIGHT);
  assert.equal(env.mapping, EquirectangularReflectionMapping);
  assert.equal(env.colorSpace, SRGBColorSpace);
  assert.equal(env.wrapS, RepeatWrapping);
  assert.equal(env.image.data.length, ENVIRONMENT_WIDTH * ENVIRONMENT_HEIGHT * 4);
  assert.ok(env.version > 0);

  const w = env.image.width;
  const h = env.image.height;
  const rowMean = (row) => {
    const data = env.image.data;
    const acc = [0, 0, 0];
    for (let x = 0; x < w; x++) {
      const i = (row * w + x) * 4;
      acc[0] += data[i];
      acc[1] += data[i + 1];
      acc[2] += data[i + 2];
    }
    return acc.map((v) => v / w);
  };
  const zenith = rowMean(h - 1);
  const nadir = rowMean(0);
  assert.ok(zenith[2] > zenith[0] + 25, `zenith is deep blue (${zenith.map((v) => v.toFixed(0))})`);
  assert.ok(sum(nadir) < 90, `nadir stays dark ground (${nadir.map((v) => v.toFixed(0))})`);

  const len = Math.hypot(SUN.x, SUN.y, SUN.z);
  const sunAz = Math.atan2(SUN.z / len, SUN.x / len);
  const sunEl = Math.asin(SUN.y / len);
  const sunPixel = sampleDirection(env, sunAz, sunEl);
  const oppositeSky = sampleDirection(env, sunAz + Math.PI, sunEl);
  assert.ok(sum(sunPixel) > 650, `sun direction is a bright disc (${sum(sunPixel)})`);
  assert.ok(sum(sunPixel) > sum(oppositeSky) + 200, 'sun side is much brighter than the opposite sky');

  // Warm horizon haze and Mie glow on the sun side.
  const sunHorizon = sampleDirection(env, sunAz, 0.1);
  const oppositeHorizon = sampleDirection(env, sunAz + Math.PI, 0.1);
  assert.ok(sum(sunHorizon) > sum(oppositeHorizon) + 80, 'forward scattering warms the sun side horizon');
  assert.ok(sunHorizon[0] >= sunHorizon[2], 'sun side horizon is warmer than it is blue');

  // Key and fill softboxes show as bright rectangular highlights at fixed sun-relative azimuths.
  const keyBox = sampleDirection(env, sunAz + 0.92, 0.72);
  const keyBoxRear = sampleDirection(env, sunAz + 0.92 + Math.PI, 0.72);
  assert.ok(sum(keyBox) > 650, `key softbox is a strong highlight (${sum(keyBox)})`);
  assert.ok(keyBoxRear[2] > keyBoxRear[0], 'opposite sky stays cooler blue');
  assert.ok(sum(keyBox) > sum(keyBoxRear) + 200, 'key softbox stands out from the sky behind it');
  const fillBox = sampleDirection(env, sunAz - 1.55, 0.5);
  const fillBoxRear = sampleDirection(env, sunAz - 1.55 + Math.PI, 0.5);
  assert.ok(sum(fillBox) > sum(fillBoxRear) + 150, 'fill softbox stands out from surrounding sky');

  // Ridge silhouette and ground darken quickly below the horizon.
  const skyAbove = sampleDirection(env, 0, 0.03);
  const ridge = sampleDirection(env, 0, -0.14);
  const ground = sampleDirection(env, 0, -1.2);
  assert.ok(sum(skyAbove) > 420, `warm horizon sky stays bright (${sum(skyAbove)})`);
  assert.ok(sum(ridge) < sum(skyAbove) * 0.5, `ridge silhouette is darker than the sky (${sum(ridge)} vs ${sum(skyAbove)})`);
  assert.ok(sum(ground) < 70, `ground falls to dark asphalt and earth (${sum(ground)})`);
  assert.ok(ground[2] >= ground[0], 'ground keeps a cool shadow bias');

  // Flipping the sun direction moves the sun disc and softbox pattern with it.
  const flippedSun = { x: 0.42, y: 0.62, z: -0.66 };
  const envFlip = createEnvironmentTexture(flippedSun, 64, 32);
  assert.equal(envFlip.image.width, 64);
  assert.equal(envFlip.image.height, 32);
  const flipAz = Math.atan2(-0.66 / len, 0.42 / len);
  const flipSun = sampleDirection(envFlip, flipAz, sunEl);
  const oldSun = sampleDirection(envFlip, sunAz, sunEl);
  assert.ok(sum(flipSun) > 650, `flipped sun disc is bright (${sum(flipSun)})`);
  assert.ok(sum(flipSun) > sum(oldSun) + 120, 'old sun azimuth is no longer the bright peak');
});

test('sky material keeps the dome contract with atmospheric scattering nodes', () => {
  const sky = createSkyMaterial(SUN);
  assert.ok(sky instanceof MeshBasicNodeMaterial);
  assert.equal(sky.name, 'sky');
  assert.equal(sky.side, BackSide);
  assert.equal(sky.depthWrite, false);
  assert.equal(sky.fog, false);
  assert.ok(sky.colorNode, 'sky colour node carries gradient, Mie scatter, clouds and sun disc');
});

test('water material adds Gerstner vertex displacement while keeping Fresnel reflection and foam', () => {
  const water = createWaterMaterial();
  assert.ok(water instanceof MeshPhysicalNodeMaterial);
  assert.equal(water.name, 'water');
  assert.ok(water.positionNode, 'water exposes Gerstner vertex displacement');
  assert.ok(water.normalNode, 'water exposes analytic wave normal');
  assert.ok(water.colorNode && water.roughnessNode, 'water body colour and roughness');
  assert.ok(water.emissiveNode, 'water sun glint node');
  assert.ok(water.envMapIntensity >= 2.4, `water reflection intensity is high (${water.envMapIntensity})`);
  assert.equal(water.ior, 1.333);
});

test('road, lane paint and concrete add detail, micro normals and Fresnel sheen', () => {
  const road = createRoadMaterial();
  assert.ok(road instanceof MeshStandardNodeMaterial);
  assert.equal(road.name, 'asphalt');
  assert.ok(road.colorNode && road.roughnessNode && road.normalNode && road.emissiveNode);

  const paint = createLanePaintMaterial();
  assert.ok(paint instanceof MeshStandardNodeMaterial);
  assert.equal(paint.name, 'lanePaint');
  assert.ok(paint.colorNode && paint.roughnessNode && paint.normalNode && paint.emissiveNode);

  const concrete = createConcreteMaterial();
  assert.ok(concrete instanceof MeshStandardNodeMaterial);
  assert.equal(concrete.name, 'concrete');
  assert.ok(concrete.colorNode && concrete.roughnessNode && concrete.normalNode && concrete.emissiveNode);
});

test('terrain and rock materials add strata, vegetation, wet Fresnel and snow variation', () => {
  const terrain = createTerrainMaterial();
  assert.ok(terrain instanceof MeshStandardNodeMaterial);
  assert.equal(terrain.name, 'terrain');
  assert.ok(terrain.colorNode && terrain.roughnessNode, 'terrain colour and roughness');
  assert.ok(terrain.normalNode, 'terrain micro relief normal');
  assert.ok(terrain.emissiveNode, 'terrain wet Fresnel sheen');

  const rock = createRockMaterial();
  assert.ok(rock instanceof MeshStandardNodeMaterial);
  assert.equal(rock.name, 'rock');
  assert.equal(rock.flatShading, true, 'rock stays flat shaded');
  assert.ok(rock.colorNode && rock.roughnessNode && rock.emissiveNode);
});

test('tussock and pine materials add wind sway position nodes and richer foliage detail', () => {
  const tussock = createTussockMaterial();
  assert.ok(tussock instanceof MeshStandardNodeMaterial);
  assert.equal(tussock.name, 'tussock');
  assert.ok(tussock.colorNode && tussock.roughnessNode && tussock.emissiveNode);
  assert.ok(tussock.positionNode, 'tussock exposes wind sway in the vertex stage');

  const pines = createPineMaterials();
  assert.ok(pines.trunk instanceof MeshStandardNodeMaterial);
  assert.ok(pines.foliage instanceof MeshStandardNodeMaterial);
  assert.equal(pines.trunk.name, 'pineTrunk');
  assert.equal(pines.foliage.name, 'pineFoliage');
  assert.ok(pines.trunk.colorNode && pines.trunk.roughnessNode && pines.trunk.emissiveNode);
  assert.ok(pines.foliage.colorNode && pines.foliage.roughnessNode && pines.foliage.emissiveNode);
  assert.ok(pines.trunk.positionNode, 'pine trunk exposes subtle wind sway');
  assert.ok(pines.foliage.positionNode, 'pine foliage exposes wind sway');
});
