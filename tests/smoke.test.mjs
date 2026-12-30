import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InstancedMesh,
  Mesh,
  MeshBasicNodeMaterial,
  PerspectiveCamera,
  Vector3,
} from 'three/webgpu';
import { TARN, WATER_LEVEL } from '../src/route/slice.ts';
import { buildVolumetricSmoke } from '../src/world/smoke.ts';
import { buildWater } from '../src/world/water.ts';

test('water geometry is tessellated for Gerstner vertex displacement', () => {
  const mesh = buildWater(new MeshBasicNodeMaterial());
  assert.ok(mesh instanceof Mesh);
  assert.equal(mesh.name, 'TarnWater');
  assert.equal(mesh.position.x, TARN.x);
  assert.equal(mesh.position.y, WATER_LEVEL);
  assert.equal(mesh.position.z, TARN.z);
  const geo = mesh.geometry;
  assert.equal(geo.getAttribute('position').count, 161 * 161, '161 x 161 vertex grid');
  assert.equal(geo.index.count, 160 * 160 * 6, '160 x 160 quad grid index');
  assert.equal(geo.index.count / 3, 51200, 'water triangle count stays under budget');
  assert.equal(mesh.userData.waveDisplacement, true);
  assert.equal(mesh.userData.waterSegments, 160);
});

test('volumetric smoke exposes the API, instancing and deterministic setup', () => {
  const a = buildVolumetricSmoke();
  const b = buildVolumetricSmoke();
  assert.equal(a.count, 25, 'default emitter count');
  assert.equal(a.cards, 25 * 5 + 48, 'default card capacity');
  assert.equal(a.group.name, 'VolumetricSmoke');
  const mesh = a.group.getObjectByName('SmokeCards');
  assert.ok(mesh instanceof InstancedMesh, 'single instanced draw mesh');
  assert.equal(mesh.geometry.getAttribute('aCard').count, a.cards);
  assert.ok(mesh.count > 0 && mesh.count <= a.cards, 'visible card count respects capacity');
  assert.ok(mesh.geometry.getAttribute('aCard'), 'per-instance animation attribute');
  assert.ok(mesh.geometry.getAttribute('aTint'), 'per-instance tint attribute');
  const smokeMat = mesh.material;
  assert.ok(smokeMat instanceof MeshBasicNodeMaterial);
  assert.equal(smokeMat.name, 'volumetricSmoke');
  assert.equal(smokeMat.transparent, true);
  assert.equal(smokeMat.depthWrite, false);
  assert.ok(smokeMat.colorNode && smokeMat.opacityNode, 'TSL colour and opacity nodes');

  const meshB = b.group.getObjectByName('SmokeCards');
  const aCard = mesh.geometry.getAttribute('aCard');
  const bCard = meshB.geometry.getAttribute('aCard');
  const aMat = mesh.instanceMatrix.array;
  const bMat = meshB.instanceMatrix.array;
  assert.deepEqual(Array.from(aCard.array), Array.from(bCard.array), 'same seed gives same puff phases');
  assert.deepEqual(Array.from(aMat), Array.from(bMat), 'same seed gives same instance matrices');
  assert.ok(mesh.geometry.getAttribute('aTint').array.length === a.cards * 2);
});

test('volumetric smoke updates with a camera and emits burst smoke', () => {
  const sys = buildVolumetricSmoke(undefined, { seed: 42, burstCards: 12 });
  const mesh = sys.group.getObjectByName('SmokeCards');
  const camera = new PerspectiveCamera(58, 16 / 9, 0.1, 4000);
  camera.position.set(12, 6, 30);
  camera.lookAt(0, 3, 0);
  camera.updateMatrixWorld(true);
  const focus = new Vector3(0, 2.6, 12);

  const matrixVersion = mesh.instanceMatrix.version;
  const cardVersion = mesh.geometry.getAttribute('aCard').version;
  const baseCount = mesh.count;
  assert.ok(baseCount > 0, 'continuous puffs visible before any update');
  sys.update(1 / 60, camera, focus);
  assert.ok(mesh.instanceMatrix.version > matrixVersion, 'instance matrices uploaded');
  assert.ok(mesh.geometry.getAttribute('aCard').version > cardVersion, 'card attributes uploaded');
  assert.ok(mesh.count > 0 && mesh.count <= sys.cards);

  const target = new Vector3(2, 0.4, 18);
  sys.burst(target, 1.4);
  sys.burst(target, 1.2);
  sys.update(0.3, camera, focus);
  assert.ok(mesh.count > baseCount, 'burst adds visible cards');

  // Advance past the longest burst lifetime so the pool goes quiet again.
  for (let i = 0; i < 36; i++) sys.update(0.25, camera, focus);
  assert.ok(mesh.count <= baseCount + 2, 'burst cards expire after their lifetime');

  // Invalid burst arguments are ignored safely.
  sys.burst(new Vector3(Number.NaN, 0, 0), 1);
  sys.burst(new Vector3(0, 0, 0), Number.NaN);
  sys.update(Number.NaN);
  assert.ok(mesh.count >= 0);
});

test('volumetric smoke accepts an external material unchanged', () => {
  const custom = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const sys = buildVolumetricSmoke(custom, { emitters: 4, puffsPerEmitter: 2, burstCards: 6 });
  const mesh = sys.group.getObjectByName('SmokeCards');
  assert.equal(mesh.material, custom, 'external material used as supplied');
  assert.equal(sys.count, 4);
  assert.equal(sys.cards, 4 * 2 + 6);
  assert.equal(mesh.geometry.getAttribute('aCard').count, 4 * 2 + 6);
  assert.ok(mesh.count > 0 && mesh.count <= 4 * 2 + 6);
});
