import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CAUSEWAY_END,
  CAUSEWAY_START,
  CAUSEWAY_WATER_END,
  CAUSEWAY_WATER_START,
  CAUSEWAY_Y,
  SLICE_LENGTH,
  START_STATION,
  TARN,
  WATER_LEVEL,
  causewayMask,
  causewayWaterMask,
  roadBenchWeight,
  sliceRoute,
  tarnQ,
} from '../src/route/slice.ts';
import { terrainHeight } from '../src/world/terrain.ts';

const wrapAngle = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

test('route is a closed 1000 m slice that wraps cleanly', () => {
  assert.equal(SLICE_LENGTH, 1000);
  assert.equal(sliceRoute.length, 1000);
  assert.equal(sliceRoute.wrap(1000), 0);
  assert.equal(sliceRoute.wrap(-5), 995);
  assert.equal(sliceRoute.wrap(2345.5), 345.5);
  assert.equal(sliceRoute.winding, -1);
  const a = sliceRoute.stationPose(999.9);
  const b = sliceRoute.stationPose(0.1);
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) < 0.5, 'position continuous across wrap');
  assert.ok(Math.abs(wrapAngle(a.yaw - b.yaw)) < 0.05, 'yaw continuous across wrap');
  assert.ok(Math.abs(a.y - b.y) < 0.02, 'elevation continuous across wrap');
  assert.ok(Math.abs(sliceRoute.curvatureAt(999.6) - sliceRoute.curvatureAt(0.4)) < 0.01, 'curvature continuous across wrap');
});

test('stationPose returns all contract fields with valid biome masks', () => {
  const keys = ['x', 'y', 'z', 'yaw', 'pitch', 'altitude', 'coast', 'water', 'snow', 'forest', 'rock'];
  for (let s = 0; s < 1000; s += 5) {
    const p = sliceRoute.stationPose(s);
    for (const k of keys) {
      assert.equal(typeof p[k], 'number', `${k} at s=${s}`);
      assert.ok(Number.isFinite(p[k]), `${k} finite at s=${s}`);
    }
    for (const k of ['coast', 'water', 'snow', 'forest', 'rock']) {
      assert.ok(p[k] >= 0 && p[k] <= 1, `${k} in [0,1] at s=${s}`);
    }
    assert.ok(Math.abs(p.pitch) < 0.08, `gentle road pitch at s=${s}`);
    assert.equal(p.altitude, p.y);
  }
});

test('causeway sits around station 500..850 and crosses water at fixed level', () => {
  assert.ok(CAUSEWAY_START >= 470 && CAUSEWAY_START <= 530, `causeway start ${CAUSEWAY_START}`);
  assert.ok(CAUSEWAY_END >= 820 && CAUSEWAY_END <= 880, `causeway end ${CAUSEWAY_END}`);
  assert.ok(CAUSEWAY_WATER_START > CAUSEWAY_START && CAUSEWAY_WATER_END < CAUSEWAY_END);
  assert.equal(causewayMask(650), 1);
  assert.equal(causewayWaterMask(650), 1);
  assert.equal(roadBenchWeight(650), 0);
  assert.equal(roadBenchWeight(515), 0, 'no road bench on the causeway over water');
  assert.equal(roadBenchWeight(812), 1, 'bench returns on the west abutment');
  assert.equal(roadBenchWeight(200), 1, 'bench on the shore road');
  const mid = sliceRoute.stationPose(650);
  assert.ok(Math.abs(mid.y - CAUSEWAY_Y) < 1e-9, 'causeway deck at CAUSEWAY_Y');
  assert.ok(Math.abs(mid.pitch) < 1e-6, 'causeway is flat');
  assert.ok(mid.water > 0.99 && mid.rock > 0.99, 'water and rock masks active on causeway');
  for (const s of [CAUSEWAY_START + 100, 650, CAUSEWAY_END - 100]) {
    const p = sliceRoute.stationPose(s);
    const q = tarnQ(p.x, p.z);
    assert.ok(q < 1, `causeway point at s=${s} is over the tarn basin (q=${q.toFixed(2)})`);
  }
});

test('start is on the tarn shore and coast mask peaks there', () => {
  const p0 = sliceRoute.stationPose(0);
  assert.ok(p0.coast > 0.9, 'coast mask at start');
  assert.ok(tarnQ(p0.x, p0.z) < 2.0, 'start is near the tarn');
  assert.ok(Math.abs(p0.y - sliceRoute.stationPose(1000).y) < 1e-6);
  assert.ok(p0.y > WATER_LEVEL);
});

test('hero spawn sits on the tarn shore at the causeway head facing the water', () => {
  const p = sliceRoute.stationPose(START_STATION);
  assert.equal(START_STATION, CAUSEWAY_START);
  assert.ok(tarnQ(p.x, p.z) > 1.0 && tarnQ(p.x, p.z) < 1.06, 'spawn is at the waterline shore');
  assert.ok(p.y > WATER_LEVEL);
  // Forward vector must point toward the tarn centre so the opening chase view shows water.
  const dx = TARN.x - p.x;
  const dz = TARN.z - p.z;
  const dist = Math.hypot(dx, dz);
  const fx = -Math.sin(p.yaw);
  const fz = -Math.cos(p.yaw);
  assert.ok((dx * fx + dz * fz) / dist > 0.9, 'spawn faces the tarn');
});

test('route curvature stays within a drivable bound', () => {
  let maxK = 0;
  let maxAt = 0;
  for (let s = 0; s < 1000; s += 0.5) {
    const k = Math.abs(sliceRoute.curvatureAt(s));
    if (k > maxK) {
      maxK = k;
      maxAt = s;
    }
  }
  assert.ok(maxK < 0.025, `max curvature ${maxK.toFixed(4)} at s=${maxAt} (min radius ${(1 / maxK).toFixed(1)} m)`);
  // Causeway straight has zero curvature.
  for (const s of [530, 650, 780]) assert.ok(Math.abs(sliceRoute.curvatureAt(s)) < 1e-6, `straight causeway at s=${s}`);
});

test('nearest() finds the centreline and measures lateral distance', () => {
  for (const s of [0, 123.4, 500, 700, 940]) {
    const p = sliceRoute.stationPose(s);
    const n = sliceRoute.nearest(p.x, p.z);
    assert.ok(n.d < 0.05, `centreline distance at s=${s}: ${n.d}`);
    assert.ok(Math.abs(sliceRoute.delta(n.s, s)) < 0.25, `nearest station at s=${s}`);
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    const off = sliceRoute.nearest(p.x + rx * 2.4, p.z + rz * 2.4);
    assert.ok(Math.abs(off.d - 2.4) < 0.1, `lateral 2.4 m reads ${off.d.toFixed(3)} at s=${s}`);
  }
});

test('terrain is continuous, carved under the road and below water at the causeway', () => {
  for (let s = 0; s < 1000; s += 10) {
    const p = sliceRoute.stationPose(s);
    const h = terrainHeight(p.x, p.z);
    assert.ok(Number.isFinite(h), `terrain finite at s=${s}`);
    if (causewayWaterMask(s) > 0.999) {
      assert.ok(h < WATER_LEVEL - 0.2, `causeway basin under water at s=${s}: h=${h.toFixed(2)}`);
    } else if (causewayWaterMask(s) === 0 && tarnQ(p.x, p.z) > 1.06) {
      assert.ok(h <= p.y - 0.05, `bench below road at s=${s}: h=${h.toFixed(3)} road=${p.y.toFixed(3)}`);
      assert.ok(h > p.y - 0.09, `bench close to road at s=${s}: h=${h.toFixed(3)} road=${p.y.toFixed(3)}`);
    }
    // Terrain must exist on both sides of the road (no missing skirt).
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    for (const lat of [-12, -6, 6, 12]) {
      const side = terrainHeight(p.x + rx * lat, p.z + rz * lat);
      assert.ok(Number.isFinite(side), `terrain finite beside road s=${s} lat=${lat}`);
    }
  }
  // The tarn basin is carved below water in the middle of the ellipse.
  assert.ok(terrainHeight(0, 0) < -4, 'deep tarn basin at centre');
  // A distant rim rises above the snow line.
  let maxFar = 0;
  for (let a = 0; a < Math.PI * 2; a += 0.2) {
    for (const r of [420, 560, 700]) {
      const h = terrainHeight(Math.cos(a) * r, Math.sin(a) * r);
      if (h > maxFar) maxFar = h;
    }
  }
  assert.ok(maxFar > 60, `distant snow rim rises to ${maxFar.toFixed(1)} m`);
});

test('route bench keeps terrain below the car at every station', () => {
  let worst = -Infinity;
  for (let s = 0; s < 1000; s += 7.3) {
    if (s > CAUSEWAY_START - 30 && s < CAUSEWAY_END + 30) continue;
    const p = sliceRoute.stationPose(s);
    worst = Math.max(worst, terrainHeight(p.x, p.z) - p.y);
  }
  assert.ok(worst <= -0.05, `terrain never pokes through the shore road (worst delta ${worst.toFixed(3)} m)`);
});
