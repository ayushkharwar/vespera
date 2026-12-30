import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BackSide,
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  Scene,
} from 'three/webgpu';
import {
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
import { TARN, WATER_LEVEL } from '../src/route/slice.ts';
import { buildRoad } from '../src/world/road.ts';
import { SCATTER_BUDGETS, buildScatter } from '../src/world/scatter.ts';
import { buildSky } from '../src/world/sky.ts';
import { buildTerrain } from '../src/world/terrain.ts';
import { buildWater } from '../src/world/water.ts';

test('road ribbons carry width/station UVs and keep the route contract', () => {
  const road = buildRoad({
    asphalt: createRoadMaterial(),
    lanePaint: createLanePaintMaterial(),
    concrete: createConcreteMaterial(),
  });
  assert.equal(road.dashes, 125, 'centre dash count unchanged');
  assert.equal(road.piers, 13, 'causeway pier count unchanged');
  const names = road.group.children.map((c) => c.name);
  for (const name of ['RoadRibbon', 'EdgeLineLeft', 'EdgeLineRight', 'CentreDashes', 'CausewayKerbLeft', 'CausewayKerbRight', 'CausewayPiers']) {
    assert.ok(names.includes(name), `missing road node ${name}`);
  }
  const geom = road.mesh.geometry;
  const pos = geom.getAttribute('position');
  const uv = geom.getAttribute('uv');
  assert.ok(uv, 'road ribbon has a uv attribute');
  assert.equal(uv.itemSize, 2);
  assert.equal(uv.count, pos.count, 'one uv per road vertex');
  for (let i = 0; i < pos.count; i += 2) {
    assert.equal(uv.getX(i), 0, `left vertex u at ${i}`);
    assert.equal(uv.getX(i + 1), 1, `right vertex u at ${i + 1}`);
    assert.ok(uv.getY(i) >= 0 && uv.getY(i) <= 1000, `station v in range at ${i}`);
    assert.equal(uv.getY(i), uv.getY(i + 1), 'paired vertices share the same station');
  }
  assert.equal(uv.getY(0), 0, 'v starts at the slice start');
  assert.equal(uv.getY(pos.count - 1), 1000, 'v ends at the slice length');
  const dashes = road.group.getObjectByName('CentreDashes');
  assert.ok(dashes.geometry.getAttribute('uv'), 'dash ribbon keeps uv');
});

test('road, lane paint and concrete expose TSL lookdev nodes', () => {
  const asphalt = createRoadMaterial();
  assert.ok(asphalt instanceof MeshStandardNodeMaterial);
  assert.equal(asphalt.name, 'asphalt');
  assert.ok(asphalt.colorNode && asphalt.roughnessNode, 'asphalt colour and roughness nodes');

  const paint = createLanePaintMaterial();
  assert.ok(paint instanceof MeshStandardNodeMaterial);
  assert.equal(paint.name, 'lanePaint');
  assert.ok(paint.colorNode && paint.roughnessNode, 'lane paint colour and roughness nodes');

  const concrete = createConcreteMaterial();
  assert.ok(concrete instanceof MeshStandardNodeMaterial);
  assert.equal(concrete.name, 'concrete');
  assert.ok(concrete.colorNode && concrete.roughnessNode, 'concrete colour and roughness nodes');
});

test('terrain, rock, tussock and pine materials keep counts and expose TSL detail', () => {
  const terrainMat = createTerrainMaterial();
  assert.ok(terrainMat instanceof MeshStandardNodeMaterial);
  assert.equal(terrainMat.name, 'terrain');
  assert.ok(terrainMat.colorNode && terrainMat.roughnessNode, 'terrain detail and roughness nodes');
  const terrain = buildTerrain(terrainMat);
  assert.equal(terrain.vertexCount, 41088, 'terrain vertex budget');
  assert.equal(terrain.triangleCount, 81408, 'terrain triangle budget');

  const rock = createRockMaterial();
  assert.ok(rock instanceof MeshStandardNodeMaterial);
  assert.equal(rock.name, 'rock');
  assert.equal(rock.flatShading, true, 'rock stays flat shaded');
  assert.ok(rock.colorNode && rock.roughnessNode, 'rock detail and roughness nodes');

  const tussock = createTussockMaterial();
  assert.ok(tussock instanceof MeshStandardNodeMaterial);
  assert.equal(tussock.name, 'tussock');
  assert.ok(tussock.colorNode && tussock.roughnessNode, 'tussock detail and roughness nodes');

  const pines = createPineMaterials();
  assert.ok(pines.trunk instanceof MeshStandardNodeMaterial);
  assert.ok(pines.foliage instanceof MeshStandardNodeMaterial);
  assert.equal(pines.trunk.name, 'pineTrunk');
  assert.equal(pines.foliage.name, 'pineFoliage');
  assert.ok(pines.trunk.colorNode && pines.trunk.roughnessNode, 'pine trunk nodes');
  assert.ok(pines.foliage.colorNode && pines.foliage.roughnessNode, 'pine foliage nodes');

  const scatter = buildScatter({
    rock,
    tussock,
    pineTrunk: pines.trunk,
    pineFoliage: pines.foliage,
  });
  assert.equal(scatter.rocks, 640, 'rock scatter count');
  assert.equal(scatter.tussocks, 4200, 'tussock scatter count');
  assert.equal(scatter.pines, 190, 'pine scatter count');
  assert.equal(scatter.shrubs, 360, 'shrub scatter count');
  assert.equal(scatter.ferns, 430, 'fern scatter count');
});

test('water material has an animated normal node, sky reflection and shoreline foam contract', () => {
  const water = createWaterMaterial();
  assert.ok(water instanceof MeshPhysicalNodeMaterial);
  assert.equal(water.name, 'water');
  assert.ok(water.colorNode, 'water body colour node');
  assert.ok(water.roughnessNode, 'water roughness variation node');
  assert.ok(water.normalNode, 'water view-space ripple normal node');
  assert.ok(water.emissiveNode, 'water sun glint node');
  assert.ok(water.envMapIntensity > 1, 'water leans on the scene environment reflection');

  const mesh = buildWater(water);
  assert.equal(mesh.name, 'TarnWater');
  assert.equal(mesh.position.x, TARN.x);
  assert.equal(mesh.position.y, WATER_LEVEL);
  assert.equal(mesh.position.z, TARN.z);
  const geo = mesh.geometry;
  assert.equal(geo.getAttribute('position').count, 25921, 'water plane is tessellated for Gerstner displacement');
  assert.equal(geo.index.count, 153600, 'water plane has 160x160 quads');
  assert.equal(mesh.userData.waveDisplacement, true, 'water exposes Gerstner displacement metadata');
  assert.equal(mesh.userData.waterSegments, 160);
});

test('sky material adds atmospheric scattering while keeping the dome and cascaded sun shadows', () => {
  const skyMat = createSkyMaterial({ x: -0.42, y: 0.62, z: 0.66 });
  assert.ok(skyMat instanceof MeshBasicNodeMaterial);
  assert.equal(skyMat.name, 'sky');
  assert.equal(skyMat.side, BackSide);
  assert.equal(skyMat.depthWrite, false);
  assert.equal(skyMat.fog, false);
  assert.ok(skyMat.colorNode, 'sky colour node carries gradient, haze, clouds and sun');

  const scene = new Scene();
  const sys = buildSky(scene, { shadowMapSize: 2048 });
  assert.equal(sys.sun.shadow.mapSize.x, 2048, 'sun shadow map size preserved');
  assert.equal(sys.sun.shadow.mapSize.y, 2048, 'sun shadow map size preserved');
  assert.ok(sys.sun.castShadow, 'sun casts the shadow cascades');
  assert.equal(sys.cascadeCount, 4, 'four cascaded sun shadows');
  assert.equal(sys.cascades.length, 4);
  assert.ok(sys.fog.density > 0.0005 && sys.fog.density < 0.0011, `fog density tuned (${sys.fog.density})`);
  assert.ok(sys.fog.color.r > sys.fog.color.b, 'fog matches the warm horizon haze');
});

test('sky shadow cascade resizes at runtime and rejects invalid sizes', () => {
  const scene = new Scene();
  const sys = buildSky(scene, { shadowMapSize: 2048 });
  assert.equal(sys.setShadowMapSize(1024), true, '2048 to 1024 resize applied');
  assert.equal(sys.sun.shadow.mapSize.x, 1024, 'shadow map x resized');
  assert.equal(sys.sun.shadow.mapSize.y, 1024, 'shadow map y resized');
  assert.equal(sys.setShadowMapSize(1024), false, 'unchanged size returns false');
  for (const bad of [0, -256, 1024.5, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(sys.setShadowMapSize(bad), false, `invalid size ${bad} rejected`);
  }
  assert.equal(sys.sun.shadow.mapSize.x, 1024, 'rejected sizes leave mapSize untouched');
  assert.equal(sys.sun.shadow.mapSize.y, 1024, 'rejected sizes leave mapSize untouched');
  assert.ok(sys.sun.castShadow, 'cascaded sun shadow contract preserved');
});

test('scatter draw budgets reduce visible instances and restore high tier', () => {
  const rock = createRockMaterial();
  const tussock = createTussockMaterial();
  const pines = createPineMaterials();
  const scatter = buildScatter({
    rock,
    tussock,
    pineTrunk: pines.trunk,
    pineFoliage: pines.foliage,
  });
  assert.equal(scatter.rocks, 640);
  assert.equal(scatter.tussocks, 4200);
  assert.equal(scatter.pines, 190);
  assert.deepEqual(SCATTER_BUDGETS, { high: 1, medium: 0.65, low: 0.4 });

  const rocks = scatter.group.getObjectByName('Rocks');
  const tussocks = scatter.group.getObjectByName('Tussock');
  const trunks = scatter.group.getObjectByName('PineTrunks');
  const low = scatter.group.getObjectByName('PineFoliageLow');
  const mid = scatter.group.getObjectByName('PineFoliageMid');
  const high = scatter.group.getObjectByName('PineFoliageHigh');
  const top = scatter.group.getObjectByName('PineFoliageTop');
  const shrubs = scatter.group.getObjectByName('Shrubs');
  const ferns = scatter.group.getObjectByName('Ferns');
  assert.ok(rocks && tussocks && trunks && low && mid && high && top && shrubs && ferns, 'all instanced scatter meshes exist');
  const expect = (tier) => {
    const f = SCATTER_BUDGETS[tier];
    const count = (placed) => Math.max(1, Math.min(placed, Math.floor(placed * f)));
    return { rocks: count(640), tussocks: count(4200), pines: count(190), shrubs: count(360), ferns: count(430) };
  };

  assert.equal(scatter.applyBudget('medium'), true);
  const medium = expect('medium');
  assert.equal(medium.rocks, 416);
  assert.equal(medium.tussocks, 2730);
  assert.equal(medium.pines, 123);
  assert.equal(medium.shrubs, 234);
  assert.equal(medium.ferns, 279);
  assert.equal(rocks.count, medium.rocks, 'medium rocks count');
  assert.equal(tussocks.count, medium.tussocks, 'medium tussocks count');
  assert.equal(trunks.count, medium.pines, 'medium pine trunks count');
  assert.equal(low.count, medium.pines, 'medium pine foliage low count');
  assert.equal(mid.count, medium.pines, 'medium pine foliage mid count');
  assert.equal(high.count, medium.pines, 'medium pine foliage high count');
  assert.equal(top.count, medium.pines, 'medium pine foliage top count');
  assert.equal(shrubs.count, medium.shrubs, 'medium shrubs count');
  assert.equal(ferns.count, medium.ferns, 'medium ferns count');
  assert.deepEqual(scatter.budget, { rocks: medium.rocks, tussocks: medium.tussocks, pines: medium.pines, shrubs: medium.shrubs, ferns: medium.ferns }, 'budget getter matches medium active counts');
  assert.equal(scatter.rocks, 640, 'full rock count preserved');
  assert.equal(scatter.tussocks, 4200, 'full tussock count preserved');
  assert.equal(scatter.pines, 190, 'full pine count preserved');

  assert.equal(scatter.applyBudget('low'), true);
  const lowTier = expect('low');
  assert.equal(rocks.count, lowTier.rocks, 'low rocks count');
  assert.equal(tussocks.count, lowTier.tussocks, 'low tussocks count');
  assert.equal(trunks.count, lowTier.pines, 'low pine trunks count');
  assert.equal(low.count, lowTier.pines, 'low pine foliage low count');
  assert.equal(mid.count, lowTier.pines, 'low pine foliage mid count');
  assert.equal(high.count, lowTier.pines, 'low pine foliage high count');
  assert.equal(top.count, lowTier.pines, 'low pine foliage top count');
  assert.equal(shrubs.count, lowTier.shrubs, 'low shrubs count');
  assert.equal(ferns.count, lowTier.ferns, 'low ferns count');
  assert.deepEqual(scatter.budget, { rocks: lowTier.rocks, tussocks: lowTier.tussocks, pines: lowTier.pines, shrubs: lowTier.shrubs, ferns: lowTier.ferns }, 'budget getter matches low active counts');
  assert.ok(rocks.count < medium.rocks && tussocks.count < medium.tussocks && trunks.count < medium.pines);

  assert.equal(scatter.applyBudget('high'), true);
  assert.equal(rocks.count, 640, 'high restores rocks');
  assert.equal(tussocks.count, 4200, 'high restores tussocks');
  assert.equal(trunks.count, 190, 'high restores pine trunks');
  assert.equal(low.count, 190, 'high restores pine foliage low');
  assert.equal(mid.count, 190, 'high restores pine foliage mid');
  assert.equal(high.count, 190, 'high restores pine foliage high');
  assert.equal(top.count, 190, 'high restores pine foliage top');
  assert.equal(shrubs.count, 360, 'high restores shrubs');
  assert.equal(ferns.count, 430, 'high restores ferns');
  assert.deepEqual(scatter.budget, { rocks: 640, tussocks: 4200, pines: 190, shrubs: 360, ferns: 430 }, 'budget getter matches high');

  assert.equal(scatter.applyBudget('unknown'), true, 'unknown tier falls back to high');
  assert.equal(rocks.count, 640, 'unknown tier uses high rocks budget');
  assert.equal(tussocks.count, 4200, 'unknown tier uses high tussocks budget');
  assert.equal(trunks.count, 190, 'unknown tier uses high pine budget');
});
