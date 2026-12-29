// Deterministic scatter: basalt rocks, low tussock clumps and a few pines.
import {
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  type Material,
} from 'three/webgpu';
import {
  CAUSEWAY_START,
  CAUSEWAY_WATER_END,
  TARN,
  causewayWaterMask,
  sliceRoute,
  tarnQ,
} from '../route/slice';
import { distanceToRoute, fbm, terrainHeight } from './terrain';

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface ScatterMaterials {
  rock: Material;
  tussock: Material;
  pineTrunk: Material;
  pineFoliage: Material;
}

export interface ScatterResult {
  group: Group;
  rocks: number;
  tussocks: number;
  pines: number;
  seed: number;
}

interface Placement {
  x: number;
  y: number;
  z: number;
  scale: number;
  rx: number;
  ry: number;
  rz: number;
}

/** Candidate point: either beside the route or on the tarn shore band. */
function candidate(rng: () => number, band: number): { x: number; z: number } {
  if (rng() < band) {
    // Shore band around the tarn ellipse, weighted toward the initial view and causeway.
    const theta = rng() * Math.PI * 2;
    const q = 1.02 + rng() * 0.1;
    return { x: TARN.x + Math.cos(theta) * TARN.rx * q, z: TARN.z + Math.sin(theta) * TARN.rz * q };
  }
  // Roadside: random station, lateral offset 6..offsetMax metres on either side.
  const s = rng() * sliceRoute.length;
  const side = rng() < 0.5 ? -1 : 1;
  const lateral = 6.2 + Math.pow(rng(), 1.6) * 55;
  const p = sliceRoute.stationPose(s);
  return { x: p.x + Math.cos(p.yaw) * side * lateral, z: p.z - Math.sin(p.yaw) * side * lateral };
}

function landOk(x: number, z: number, minRouteDist: number, minQ = 1.018): number {
  if (tarnQ(x, z) < minQ) return -1;
  const d = distanceToRoute(x, z);
  if (d < minRouteDist) return -1;
  // Keep clear of the causeway deck over the water.
  const near = sliceRoute.nearest(x, z);
  if (causewayWaterMask(near.s) > 0.2 && near.d < 8) return -1;
  return terrainHeight(x, z);
}

function makeRockGeometry(rng: () => number): IcosahedronGeometry {
  const geo = new IcosahedronGeometry(1, 1);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const f = 0.78 + rng() * 0.42;
    pos.setXYZ(i, pos.getX(i) * f, pos.getY(i) * f * 0.82, pos.getZ(i) * f);
  }
  geo.computeVertexNormals();
  return geo;
}

export function buildScatter(mats: ScatterMaterials, seed = 0x5e51a): ScatterResult {
  const rng = mulberry32(seed);
  const group = new Group();
  group.name = 'Scatter';

  const m4 = new Matrix4();
  const qtr = new Quaternion();
  const eul = new Euler();
  const pos = new Vector3();
  const scl = new Vector3();
  const col = new Color();

  // ------------------------------------------------------------- rocks
  const rockGeo = makeRockGeometry(mulberry32(seed ^ 0x9e3779b9));
  const rockPlacements: Array<Placement & { tint: number }> = [];
  let guard = 0;
  while (rockPlacements.length < 430 && guard++ < 12000) {
    const shoreBand = rockPlacements.length < 110;
    const c = candidate(rng, shoreBand ? 0.85 : 0.35);
    const h = landOk(c.x, c.z, shoreBand ? 4.6 : 6.4);
    if (h < 0.12) continue;
    const big = rng() < (shoreBand ? 0.35 : 0.12);
    const s = big ? 0.9 + rng() * 1.5 : 0.22 + rng() * 0.55;
    rockPlacements.push({
      x: c.x,
      y: h + s * 0.18,
      z: c.z,
      scale: s,
      rx: (rng() - 0.5) * 0.7,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 0.7,
      tint: 0.75 + rng() * 0.5,
    });
  }
  // A handful of larger boulders framing the causeway abutments on land.
  for (const anchorS of [CAUSEWAY_START - 18, CAUSEWAY_WATER_END + 40]) {
    for (const side of [-1, 1]) {
      const p = sliceRoute.stationPose(anchorS + side * 4);
      for (let k = 0; k < 3; k++) {
        const along = k * 4.5 - 4.5;
        const lat = side * (8.6 + k * 2.4 + rng() * 1.4);
        const x = p.x + Math.cos(p.yaw) * lat - Math.sin(p.yaw) * along;
        const z = p.z - Math.sin(p.yaw) * lat - Math.cos(p.yaw) * along;
        const h = terrainHeight(x, z);
        if (h < 0.05 || distanceToRoute(x, z) < 5.2) continue;
        const sc = 1.1 + rng() * 1.05;
        rockPlacements.push({ x, y: h + sc * 0.22, z, scale: sc, rx: (rng() - 0.5) * 0.4, ry: rng() * 6.28, rz: (rng() - 0.5) * 0.4, tint: 0.8 + rng() * 0.35 });
      }
    }
  }
  const rocks = new InstancedMesh(rockGeo, mats.rock, rockPlacements.length);
  rocks.name = 'Rocks';
  rocks.castShadow = true;
  rocks.receiveShadow = true;
  rockPlacements.forEach((r, i) => {
    pos.set(r.x, r.y, r.z);
    eul.set(r.rx, r.ry, r.rz);
    qtr.setFromEuler(eul);
    scl.set(r.scale * (0.85 + rng() * 0.3), r.scale * (0.62 + rng() * 0.3), r.scale * (0.85 + rng() * 0.3));
    m4.compose(pos, qtr, scl);
    rocks.setMatrixAt(i, m4);
    col.setRGB(0.07 * r.tint, 0.075 * r.tint, 0.085 * r.tint);
    rocks.setColorAt(i, col);
  });
  rocks.instanceMatrix.needsUpdate = true;
  if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
  rocks.computeBoundingSphere();
  group.add(rocks);

  // ------------------------------------------------------------- tussock
  const tussockGeo = new ConeGeometry(0.36, 0.58, 6);
  tussockGeo.translate(0, 0.29, 0);
  const tussockPlacements: Array<Placement & { tint: number }> = [];
  guard = 0;
  while (tussockPlacements.length < 1150 && guard++ < 9000) {
    const c = candidate(rng, 0.3);
    const h = landOk(c.x, c.z, 6.4);
    if (h < 0.35 || h > 26) continue;
    if (fbm(c.x * 0.022 - 8.1, c.z * 0.022 + 4.3, 3) < -0.1 && rng() < 0.75) continue;
    const s = 0.55 + rng() * 0.9;
    tussockPlacements.push({
      x: c.x,
      y: h - 0.04,
      z: c.z,
      scale: s,
      rx: (rng() - 0.5) * 0.3,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 0.3,
      tint: 0.7 + rng() * 0.55,
    });
  }
  const tussocks = new InstancedMesh(tussockGeo, mats.tussock, tussockPlacements.length);
  tussocks.name = 'Tussock';
  tussocks.castShadow = false;
  tussocks.receiveShadow = true;
  tussockPlacements.forEach((t, i) => {
    pos.set(t.x, t.y, t.z);
    eul.set(t.rx, t.ry, t.rz);
    qtr.setFromEuler(eul);
    scl.set(t.scale * (0.8 + rng() * 0.5), t.scale, t.scale * (0.8 + rng() * 0.5));
    m4.compose(pos, qtr, scl);
    tussocks.setMatrixAt(i, m4);
    col.setRGB(0.3 * t.tint, 0.25 * t.tint, 0.1 * t.tint);
    tussocks.setColorAt(i, col);
  });
  tussocks.instanceMatrix.needsUpdate = true;
  if (tussocks.instanceColor) tussocks.instanceColor.needsUpdate = true;
  tussocks.computeBoundingSphere();
  group.add(tussocks);

  // ------------------------------------------------------------- pines
  const trunkGeo = new CylinderGeometry(0.13, 0.22, 2.6, 6);
  trunkGeo.translate(0, 1.3, 0);
  const foliageLow = new ConeGeometry(1.55, 3.3, 7);
  foliageLow.translate(0, 3.5, 0);
  const foliageHigh = new ConeGeometry(1.05, 2.5, 7);
  foliageHigh.translate(0, 5.35, 0);
  const pinePlacements: Placement[] = [];
  guard = 0;
  while (pinePlacements.length < 58 && guard++ < 14000) {
    const s = rng() * sliceRoute.length;
    const side = rng() < 0.5 ? -1 : 1;
    const lat = 14 + Math.pow(rng(), 1.3) * 115;
    const p = sliceRoute.stationPose(s);
    const x = p.x + Math.cos(p.yaw) * side * lat;
    const z = p.z - Math.sin(p.yaw) * side * lat;
    const h = landOk(x, z, 12.5, 1.08);
    if (h < 1.6 || h > 30) continue;
    // Clustered groves from a low-frequency mask.
    if (fbm(x * 0.012 + 21.7, z * 0.012 - 13.3, 3) < 0.02) continue;
    pinePlacements.push({
      x,
      y: h - 0.12,
      z,
      scale: 0.72 + rng() * 0.8,
      rx: (rng() - 0.5) * 0.08,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 0.08,
    });
  }
  const pineCount = pinePlacements.length;
  const trunkMesh = new InstancedMesh(trunkGeo, mats.pineTrunk, pineCount);
  const lowMesh = new InstancedMesh(foliageLow, mats.pineFoliage, pineCount);
  const highMesh = new InstancedMesh(foliageHigh, mats.pineFoliage, pineCount);
  trunkMesh.name = 'PineTrunks';
  lowMesh.name = 'PineFoliageLow';
  highMesh.name = 'PineFoliageHigh';
  for (const m of [trunkMesh, lowMesh, highMesh]) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  pinePlacements.forEach((t, i) => {
    pos.set(t.x, t.y, t.z);
    eul.set(t.rx, t.ry, t.rz);
    qtr.setFromEuler(eul);
    scl.set(t.scale, t.scale * (0.9 + rng() * 0.25), t.scale);
    m4.compose(pos, qtr, scl);
    trunkMesh.setMatrixAt(i, m4);
    lowMesh.setMatrixAt(i, m4);
    highMesh.setMatrixAt(i, m4);
  });
  for (const m of [trunkMesh, lowMesh, highMesh]) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    group.add(m);
  }

  return { group, rocks: rockPlacements.length, tussocks: tussockPlacements.length, pines: pineCount, seed };
}
