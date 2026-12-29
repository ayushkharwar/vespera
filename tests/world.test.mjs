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
import { buildScatter } from '../src/world/scatter.ts';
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
  assert.equal(terrain.vertexCount, 22464, 'terrain vertex budget unchanged');
  assert.equal(terrain.triangleCount, 44352, 'terrain triangle budget unchanged');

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
  assert.equal(scatter.rocks, 442, 'rock scatter count unchanged');
  assert.equal(scatter.tussocks, 1150, 'tussock scatter count unchanged');
  assert.equal(scatter.pines, 58, 'pine scatter count unchanged');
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
  assert.equal(geo.getAttribute('position').count, 4, 'water plane stays flat and unsubdivided');
  assert.equal(geo.index.count, 6, 'water plane stays a single quad');
});

test('sky material adds the cloud deck while keeping the dome and single sun cascade', () => {
  const skyMat = createSkyMaterial({ x: -0.42, y: 0.62, z: 0.66 });
  assert.ok(skyMat instanceof MeshBasicNodeMaterial);
  assert.equal(skyMat.name, 'sky');
  assert.equal(skyMat.side, BackSide);
  assert.equal(skyMat.depthWrite, false);
  assert.equal(skyMat.fog, false);
  assert.ok(skyMat.colorNode, 'sky colour node carries gradient, haze, clouds and sun');

  const scene = new Scene();
  const sys = buildSky(scene, { shadowMapSize: 2048 });
  assert.equal(sys.sun.shadow.mapSize.x, 2048, 'single 2048 sun cascade preserved');
  assert.equal(sys.sun.shadow.mapSize.y, 2048, 'single 2048 sun cascade preserved');
  assert.ok(sys.sun.castShadow, 'sun casts the single shadow cascade');
  assert.ok(sys.fog.density > 0.0005 && sys.fog.density < 0.0011, `fog density tuned (${sys.fog.density})`);
  assert.ok(sys.fog.color.r > sys.fog.color.b, 'fog matches the warm horizon haze');
});
