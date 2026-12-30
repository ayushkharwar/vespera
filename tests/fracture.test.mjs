import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three/webgpu';
import {
  FRACTURE_DEFAULT_SEED,
  buildVoronoiFractureSystem,
  createBasaltFractureMaterial,
  fractureGroundHeight,
  mulberry32,
  polygonArea,
  sampleVoronoiSites,
  voronoiCells,
} from '../src/world/fracture.ts';
import { START_STATION, sliceRoute } from '../src/route/slice.ts';
import { terrainHeight } from '../src/world/terrain.ts';

function makeConvexShape(sides, rx, rz, seed) {
  const rng = mulberry32(seed);
  const step = (Math.PI * 2) / sides;
  const shape = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i + (rng() - 0.5) * 0.3) * step;
    shape.push({ x: Math.cos(angle) * rx, z: Math.sin(angle) * rz });
  }
  return shape;
}

function crossEdge(a, b, p) {
  return (b.x - a.x) * (p.z - a.z) - (b.z - a.z) * (p.x - a.x);
}

function pointInPolygon(poly, p, eps = 1e-7) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const c = crossEdge(poly[i], poly[(i + 1) % poly.length], p);
    if (Math.abs(c) < eps) return true; // near an edge, treat as inside
    const s = c > 0 ? 1 : -1;
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

function distanceToPolygonEdge(poly, p) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const len2 = ex * ex + ez * ez;
    let t = len2 > 1e-12 ? ((p.x - a.x) * ex + (p.z - a.z) * ez) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    best = Math.min(best, Math.hypot(a.x + ex * t - p.x, a.z + ez * t - p.z));
  }
  return best;
}

test('voronoiCells partitions a convex shape with full coverage and no overlap', () => {
  const shape = makeConvexShape(8, 1.05, 0.88, 0x51a7);
  const shapeArea = polygonArea(shape);
  assert.ok(shapeArea > 2.0, 'shape has positive area');

  const sites = sampleVoronoiSites(9, shape, mulberry32(42), { minDistance: 0.24, margin: 0.08 });
  assert.equal(sites.length, 9, 'all requested sites sampled');

  const cells = voronoiCells(sites, shape);
  assert.equal(cells.length, 9, 'one cell per site');
  let total = 0;
  for (const cell of cells) {
    assert.ok(cell.length >= 3, 'cell is a polygon');
    const area = polygonArea(cell);
    assert.ok(area > 1e-4, `cell area positive (${area})`);
    total += area;
  }
  assert.ok(Math.abs(total - shapeArea) < 1e-6, `areas sum to shape area (${total} vs ${shapeArea})`);

  // Deterministic partition: same sites and shape give identical cells.
  assert.deepEqual(voronoiCells(sites, shape), cells);
  // Deterministic sampling: same seed gives identical sites.
  const sitesAgain = sampleVoronoiSites(9, shape, mulberry32(42), { minDistance: 0.24, margin: 0.08 });
  assert.deepEqual(sitesAgain, sites);

  // Coverage and ownership: every interior grid point lies in exactly one cell
  // and that cell is the one owned by its nearest site.
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of shape) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  let checked = 0;
  for (let gx = minX; gx <= maxX; gx += 0.085) {
    for (let gz = minZ; gz <= maxZ; gz += 0.085) {
      const p = { x: gx, z: gz };
      if (!pointInPolygon(shape, p)) continue;
      if (distanceToPolygonEdge(shape, p) < 0.002) continue;
      let owner = -1;
      let dist = Infinity;
      for (let s = 0; s < sites.length; s++) {
        const d = Math.hypot(sites[s].x - p.x, sites[s].z - p.z);
        if (d < dist) {
          dist = d;
          owner = s;
        }
      }
      let containing = 0;
      for (const cell of cells) {
        if (!pointInPolygon(cell, p)) continue;
        if (distanceToPolygonEdge(cell, p) < 0.002) {
          containing = -1; // near a shared cell boundary, skip strict count
          break;
        }
        containing++;
      }
      if (containing === -1) continue;
      assert.equal(containing, 1, `grid point (${gx.toFixed(2)}, ${gz.toFixed(2)}) in exactly one cell`);
      assert.ok(pointInPolygon(cells[owner], p, 0.002), 'nearest site cell owns the point');
      checked++;
    }
  }
  assert.ok(checked > 200, `enough interior grid samples checked (${checked})`);
});

test('fracture system placement is deterministic, off-lane and within reach', () => {
  const a = buildVoronoiFractureSystem({ seed: FRACTURE_DEFAULT_SEED });
  const b = buildVoronoiFractureSystem({ seed: FRACTURE_DEFAULT_SEED });

  assert.equal(a.obstacleCount, 8, 'eight breakable obstacles');
  assert.equal(a.shardCount, 60, 'sixty Voronoi shards');
  assert.equal(a.group.name, 'VoronoiFracture');
  assert.equal(a.group.children.length, a.obstacleCount + a.shardCount, 'intact meshes plus shard meshes');
  assert.ok(a.group.children.some((c) => c.name === 'FractureIntact_0_boulder'));
  assert.ok(a.group.children.some((c) => c.name === 'FractureShard_0_0'));

  const stations = new Set();
  for (let i = 0; i < a.obstacleCount; i++) {
    const oa = a.obstacles[i];
    const ob = b.obstacles[i];
    assert.equal(oa.station, ob.station, `station deterministic for obstacle ${i}`);
    assert.equal(oa.lateral, ob.lateral, `lateral deterministic for obstacle ${i}`);
    assert.equal(oa.x, ob.x);
    assert.equal(oa.y, ob.y);
    assert.equal(oa.z, ob.z);
    assert.ok(Math.abs(oa.lateral) >= 2.3 && Math.abs(oa.lateral) <= 3.2, `lateral ${oa.lateral} in shoulder band`);
    assert.ok(Math.abs(sliceRoute.delta(START_STATION, oa.station)) >= 35, `station ${oa.station} clear of spawn`);
    assert.ok(oa.radius >= 0.45 && oa.radius <= 0.7, 'prop radius in expected range');
    assert.ok(oa.height >= 1.0 && oa.height <= 3.0, 'prop height in expected range');
    stations.add(Math.round(oa.station));
  }
  assert.equal(stations.size, a.obstacleCount, 'obstacles at varied stations');

  // Shard geometry and initial transforms match between same-seed builds.
  for (let i = 0; i < a.shardCount; i++) {
    const sa = a.shards[i];
    const sb = b.shards[i];
    assert.equal(sa.position.x, sb.position.x);
    assert.equal(sa.position.y, sb.position.y);
    assert.equal(sa.position.z, sb.position.z);
    assert.equal(sa.asleep, true);
  }
  const meshesA = a.group.children.filter((c) => c.name.startsWith('FractureShard_'));
  const meshesB = b.group.children.filter((c) => c.name.startsWith('FractureShard_'));
  assert.equal(meshesA.length, a.shardCount);
  for (let i = 0; i < meshesA.length; i++) {
    assert.equal(meshesA[i].name, meshesB[i].name);
    assert.deepEqual(
      Array.from(meshesA[i].geometry.getAttribute('position').array),
      Array.from(meshesB[i].geometry.getAttribute('position').array),
      `shard ${i} geometry deterministic`,
    );
    assert.equal(meshesA[i].visible, false, 'shard hidden before impact');
    assert.ok(meshesA[i].geometry.getAttribute('normal'), 'shard has flat normals');
  }
  const intact = a.group.children.filter((c) => c.name.startsWith('FractureIntact_'));
  assert.equal(intact.length, a.obstacleCount);
  for (const m of intact) assert.equal(m.visible, true, 'intact prop visible before impact');

  // Each prop sits on its ground surface (deck over water, terrain on land).
  for (const o of a.obstacles) {
    const ground = fractureGroundHeight(o.x, o.z);
    assert.ok(Math.abs(o.y - (ground - 0.04)) < 0.02, `obstacle ${o.index} sits on ground`);
    assert.ok(o.y > terrainHeight(o.x, o.z) - 0.1, `obstacle ${o.index} not sunk in terrain`);
  }

  // Default cruise lane passes the whole loop without breaking anything.
  const car = new Vector3();
  let impacts = 0;
  for (let s = 0; s <= sliceRoute.length; s += 0.5) {
    const pose = sliceRoute.stationPose(s);
    car.set(pose.x + Math.cos(pose.yaw) * 1.1, pose.y, pose.z - Math.sin(pose.yaw) * 1.1);
    const r = a.update(1 / 60, car, 30);
    impacts += r.impacts;
    assert.equal(r.speedFactor, 1);
  }
  assert.equal(impacts, 0, 'default +1.1 m lane hits no obstacle on a full lap');
  for (const o of a.obstacles) assert.equal(o.broken, false);
});

test('impact fractures the prop, returns speed loss and reset restores it', () => {
  const sys = buildVoronoiFractureSystem();
  const ob = sys.obstacles[5];
  const car = new Vector3(ob.x, ob.y + 0.4, ob.z);

  // Below the break speed nothing fractures.
  let r = sys.update(1 / 60, car, 3);
  assert.equal(r.impacts, 0);
  assert.equal(r.speedFactor, 1);
  assert.equal(ob.broken, false);
  assert.equal(sys.group.getObjectByName('FractureIntact_5_column').visible, true);
  const shardStart = sys.shards.findIndex((s) => s.obstacleIndex === 5);
  assert.ok(shardStart >= 0);
  assert.equal(sys.shards[shardStart].active, false);

  // Fast impact fractures obstacle 5 only.
  r = sys.update(1 / 60, car, 25);
  assert.equal(r.impacts, 1, 'one obstacle fractured');
  assert.ok(r.speedFactor > 0.5 && r.speedFactor < 0.99, `slow factor in range (${r.speedFactor})`);
  assert.equal(ob.broken, true);
  assert.equal(sys.group.getObjectByName('FractureIntact_5_column').visible, false);
  let active = 0;
  for (const s of sys.shards) {
    if (s.obstacleIndex === 5) {
      assert.equal(s.active, true, 'shard released');
      assert.equal(s.asleep, false, 'shard awake');
      assert.ok(s.velocity.length() > 1.0, 'shard gets burst velocity');
      assert.ok(s.angularVelocity.length() > 0.5, 'shard gets angular velocity');
      const mesh = sys.group.children.find((c) => c.name.startsWith(`FractureShard_5_`));
      assert.ok(mesh);
      active++;
    } else {
      assert.equal(s.active, false, 'other obstacles stay intact');
    }
  }
  assert.equal(active, 8, 'column breaks into 8 Voronoi shards');
  for (let i = 0; i < sys.obstacleCount; i++) {
    if (i !== 5) assert.equal(sys.obstacles[i].broken, false);
  }

  // Same obstacle cannot fracture twice.
  r = sys.update(1 / 60, car, 25);
  assert.equal(r.impacts, 0);
  assert.equal(r.speedFactor, 1);

  // Reset restores intact props, hides shards and clears motion.
  sys.reset();
  assert.equal(ob.broken, false);
  assert.equal(sys.group.getObjectByName('FractureIntact_5_column').visible, true);
  for (const s of sys.shards) {
    assert.equal(s.active, false);
    assert.equal(s.asleep, true);
    assert.equal(s.velocity.length(), 0);
    assert.equal(s.angularVelocity.length(), 0);
  }
  const hidden = sys.group.children.filter((c) => c.name.startsWith('FractureShard_')).every((m) => !m.visible);
  assert.equal(hidden, true, 'all shard meshes hidden after reset');

  // First call inside the prop still triggers via point collision (no previous position).
  r = sys.update(1 / 60, car, 22);
  assert.equal(r.impacts, 1, 'first-call point impact detected');
  assert.ok(r.speedFactor < 0.99);
});

test('rigid body shards settle deterministically and stay asleep in steady state', () => {
  const a = buildVoronoiFractureSystem({ seed: 0x1234abcd });
  const b = buildVoronoiFractureSystem({ seed: 0x1234abcd });
  const far = new Vector3(0, 400, 0);

  for (const sys of [a, b]) {
    for (const ob of sys.obstacles) {
      const car = new Vector3(ob.x, ob.y + 0.4, ob.z);
      const r = sys.update(1 / 60, car, 26);
      assert.equal(r.impacts, 1, `obstacle ${ob.index} fractured in test setup`);
      assert.ok(r.speedFactor < 0.99 && r.speedFactor > 0.5);
    }
    assert.equal(sys.obstacles.every((o) => o.broken), true, 'all obstacles broken');
  }

  const steps = 720; // 12 s
  for (let i = 0; i < steps; i++) {
    const ra = a.update(1 / 60, far, 0);
    const rb = b.update(1 / 60, far, 0);
    assert.equal(ra.impacts, 0);
    assert.equal(rb.impacts, 0);
    assert.equal(ra.speedFactor, 1);
  }

  for (let i = 0; i < a.shardCount; i++) {
    const sa = a.shards[i];
    const sb = b.shards[i];
    assert.equal(sa.active, true);
    assert.equal(sa.asleep, true, `shard ${i} asleep`);
    assert.equal(sa.grounded, true, `shard ${i} grounded`);
    assert.equal(sa.velocity.length(), 0, `shard ${i} velocity zero`);
    assert.equal(sa.angularVelocity.length(), 0, `shard ${i} angular velocity zero`);
    const ground = fractureGroundHeight(sa.position.x, sa.position.z);
    assert.ok(sa.position.y >= ground - 1e-4, `shard ${i} not below ground`);
    assert.ok(sa.position.y <= ground + sa.radius + 0.02, `shard ${i} resting near ground`);
    // Deterministic between two independent systems.
    assert.ok(Math.abs(sa.position.x - sb.position.x) < 1e-9, `shard ${i} x deterministic`);
    assert.ok(Math.abs(sa.position.y - sb.position.y) < 1e-9, `shard ${i} y deterministic`);
    assert.ok(Math.abs(sa.position.z - sb.position.z) < 1e-9, `shard ${i} z deterministic`);
    assert.ok(Math.abs(sa.quaternion.x - sb.quaternion.x) < 1e-9);
    assert.ok(Math.abs(sa.quaternion.y - sb.quaternion.y) < 1e-9);
    assert.ok(Math.abs(sa.quaternion.z - sb.quaternion.z) < 1e-9);
    assert.ok(Math.abs(sa.quaternion.w - sb.quaternion.w) < 1e-9);
  }

  // Sleeping shards are skipped: further updates leave state untouched.
  const before = a.shards.map((s) => [s.position.x, s.position.y, s.position.z, s.quaternion.w]);
  for (let i = 0; i < 120; i++) {
    const r = a.update(1 / 60, far, 0);
    assert.equal(r.impacts, 0);
    assert.equal(r.speedFactor, 1);
  }
  for (let i = 0; i < a.shardCount; i++) {
    const s = a.shards[i];
    assert.equal(s.position.x, before[i][0]);
    assert.equal(s.position.y, before[i][1]);
    assert.equal(s.position.z, before[i][2]);
    assert.equal(s.quaternion.w, before[i][3]);
  }
});

test('impact detection catches a fast car crossing an obstacle in one step', () => {
  const sys = buildVoronoiFractureSystem();
  const ob = sys.obstacles[4];
  const before = new Vector3(ob.x, ob.y + 0.4, ob.z);
  // Establish a prior position on the route, then jump straight across the prop.
  const pose = sliceRoute.stationPose(ob.station);
  const alongX = Math.sin(pose.yaw);
  const alongZ = Math.cos(pose.yaw);
  before.set(ob.x - alongX * 2.2, ob.y + 0.4, ob.z - alongZ * 2.2);
  sys.update(1 / 60, before, 20);
  const after = new Vector3(ob.x + alongX * 2.2, ob.y + 0.4, ob.z + alongZ * 2.2);
  const r = sys.update(0.1, after, 20);
  assert.equal(r.impacts, 1, 'segment collision crosses the prop');
  assert.ok(r.speedFactor < 0.99);
  assert.equal(ob.broken, true);
});

test('default basalt material is a flat shaded node material', () => {
  const mat = createBasaltFractureMaterial();
  assert.equal(mat.name, 'fractureBasalt');
  assert.equal(mat.flatShading, true);
  assert.ok(mat.colorNode, 'has TSL color node');
  assert.ok(mat.roughnessNode, 'has TSL roughness node');
  const custom = createBasaltFractureMaterial();
  const sys = buildVoronoiFractureSystem({ material: custom, seed: 7 });
  for (const child of sys.group.children) {
    assert.equal(child.material, custom, 'supplied material used for intact props and shards');
  }
});
