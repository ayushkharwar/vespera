// Deterministic scatter: basalt rocks, lush tussock clumps, shrubs, ferns and tiered pines.
import {
  BufferGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  Euler,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  Matrix4,
  Quaternion,
  Vector3,
  type Material,
} from 'three/webgpu';
import type { NearestRoute } from '../route/route';
import {
  CAUSEWAY_START,
  CAUSEWAY_WATER_END,
  TARN,
  causewayMask,
  causewayWaterMask,
  sliceRoute,
  tarnQ,
} from '../route/slice';
import { fbm, terrainHeight, terrainNormal } from './terrain';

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

export type ScatterQualityTier = 'high' | 'medium' | 'low';

/** Fraction of placed instances drawn per tier, keyed by quality tier. */
export const SCATTER_BUDGETS: Readonly<Record<ScatterQualityTier, number>> = Object.freeze({
  high: 1,
  medium: 0.65,
  low: 0.4,
});

export interface ScatterBudget {
  rocks: number;
  tussocks: number;
  pines: number;
  shrubs: number;
  ferns: number;
}

export interface ScatterResult {
  group: Group;
  rocks: number;
  tussocks: number;
  pines: number;
  /** Extra understory categories sharing the tussock material. */
  shrubs: number;
  ferns: number;
  seed: number;
  /** Active draw counts after the last applyBudget call. */
  readonly budget: ScatterBudget;
  /**
   * Sets deterministic per-tier draw budgets by reducing InstancedMesh.count.
   * Placement is unchanged and full placed counts stay in rocks/tussocks/pines.
   * Shrubs, ferns and every pine tier scale by the same per-tier fraction.
   * Unknown tiers fall back to 'high'. Counts are clamped to at least 1 and at
   * most the placed count. Returns true after applying the budget.
   */
  applyBudget(tier: string): boolean;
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

const scratchNear: NearestRoute = { d: 0, s: 0, y: 0, index: 0 };
const scratchNormal = { x: 0, y: 1, z: 0 };

// ---------------------------------------------------------------- placement candidates

/** Radial shoreline perturbed by an angular jitter, normalised tarn radius. */
function shoreCandidate(rng: () => number, qMin: number, qSpan: number, power = 1.35): { x: number; z: number } {
  const theta = rng() * Math.PI * 2;
  const q = qMin + Math.pow(rng(), power) * qSpan;
  return { x: TARN.x + Math.cos(theta) * TARN.rx * q, z: TARN.z + Math.sin(theta) * TARN.rz * q };
}

/** Station-relative candidate at a lateral offset from the route centreline. */
function roadsideCandidate(rng: () => number, minLat: number, maxLat: number, power = 1.6): { x: number; z: number } {
  const s = rng() * sliceRoute.length;
  const side = rng() < 0.5 ? -1 : 1;
  const lateral = minLat + Math.pow(rng(), power) * (maxLat - minLat);
  const p = sliceRoute.stationPose(s);
  return { x: p.x + Math.cos(p.yaw) * side * lateral, z: p.z - Math.sin(p.yaw) * side * lateral };
}

/** Inland ring around the caldera between the shore and the inner wall. */
function inlandCandidate(rng: () => number, qMin: number, qMax: number, power = 0.85): { x: number; z: number } {
  const theta = rng() * Math.PI * 2;
  const q = qMin + Math.pow(rng(), power) * (qMax - qMin);
  return { x: TARN.x + Math.cos(theta) * TARN.rx * q, z: TARN.z + Math.sin(theta) * TARN.rz * q };
}

/**
 * Validates a ground candidate: dry land, clear of the road ribbon, the causeway
 * deck and its approaches. Returns terrain height or -1 when rejected.
 */
function landOk(x: number, z: number, minRouteDist: number, minQ = 1.015, minH = 0.08): number {
  if (tarnQ(x, z) < minQ) return -1;
  const near = sliceRoute.nearest(x, z, scratchNear);
  if (near.d < minRouteDist) return -1;
  // Keep clear of the causeway deck over water and the raised deck ramps on land.
  if (causewayWaterMask(near.s) > 0.2 && near.d < 10) return -1;
  if (causewayMask(near.s) > 0.5 && near.d < 10.5) return -1;
  const h = terrainHeight(x, z);
  if (h < minH) return -1;
  return h;
}

function vegetationMask(x: number, z: number): number {
  return fbm(x * 0.022 - 8.1, z * 0.022 + 4.3, 3);
}

// ---------------------------------------------------------------- geometry builders

/** Deterministic scalar from already-quantised integer coordinates. */
function hash3(ix: number, iy: number, iz: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(iz, 1440662683) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

function makeRockGeometry(): IcosahedronGeometry {
  const geo = new IcosahedronGeometry(1, 1);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    // Quantise before hashing so accidentally duplicated vertices deform identically.
    const f = 0.76 + 0.48 * hash3(Math.round(px * 4096), Math.round(py * 4096), Math.round(pz * 4096));
    pos.setXYZ(i, px * f, py * f * 0.8, pz * f);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

interface BladeSpec {
  angle: number;
  halfWidth: number;
  baseOff: number;
  midOff: number;
  tipOff: number;
  midY: number;
  tipY: number;
  midHalfWidth: number;
}

/**
 * Adds one tapered leaf strip with both front and back faces so the shared
 * single-sided tussock material reads correctly from any camera angle.
 */
function addDoubleSidedBlade(positions: number[], indices: number[], spec: BladeSpec): void {
  const dx = Math.cos(spec.angle);
  const dz = Math.sin(spec.angle);
  const px = -dz;
  const pz = dx;
  const base = positions.length / 3;
  // Shared vertex layout per blade: 5 front vertices then 5 back vertices.
  const rows: Array<[number, number, number]> = [
    [dx * spec.baseOff + px * spec.halfWidth, 0, dz * spec.baseOff + pz * spec.halfWidth],
    [dx * spec.baseOff - px * spec.halfWidth, 0, dz * spec.baseOff - pz * spec.halfWidth],
    [dx * spec.midOff + px * spec.midHalfWidth, spec.midY, dz * spec.midOff + pz * spec.midHalfWidth],
    [dx * spec.midOff - px * spec.midHalfWidth, spec.midY, dz * spec.midOff - pz * spec.midHalfWidth],
    [dx * spec.tipOff, spec.tipY, dz * spec.tipOff],
  ];
  for (const [x, y, z] of rows) positions.push(x, y, z);
  for (const [x, y, z] of rows) positions.push(x, y, z);
  const front = [base, base + 1, base + 2, base + 3, base + 4];
  const back = [base + 5, base + 6, base + 7, base + 8, base + 9];
  const tri = (a: number, b: number, c: number) => {
    indices.push(a, b, c);
  };
  // Explicit front faces: baseL, baseR, midR | baseL, midR, midL | midL, midR, tip
  tri(front[0], front[1], front[2]);
  tri(front[0], front[2], front[3]);
  tri(front[3], front[2], front[4]);
  // Back faces reversed.
  tri(back[1], back[0], back[2]);
  tri(back[2], back[0], back[3]);
  tri(back[4], back[2], back[3]);
}

function makeBladeClumpGeometry(seed: number, kind: 'tussock' | 'shrub' | 'fern'): BufferGeometry {
  const rng = mulberry32(seed);
  const positions: number[] = [];
  const indices: number[] = [];
  if (kind === 'tussock') {
    const blades = 8;
    for (let b = 0; b < blades; b++) {
      const angle = (b / blades) * Math.PI * 2 + (rng() - 0.5) * 0.75;
      const tall = b === 0;
      const height = tall ? 0.56 + rng() * 0.08 : 0.27 + rng() * 0.3;
      const baseOff = 0.012 + rng() * 0.052;
      const lean = 0.09 + rng() * 0.24;
      const halfWidth = 0.026 + rng() * 0.03;
      const midY = height * (0.5 + rng() * 0.14);
      const midFrac = 0.36 + rng() * 0.16;
      addDoubleSidedBlade(positions, indices, {
        angle,
        halfWidth,
        baseOff,
        midOff: baseOff + lean * midFrac,
        tipOff: baseOff + lean,
        midY,
        tipY: height,
        midHalfWidth: halfWidth * (0.52 + rng() * 0.2),
      });
    }
  } else if (kind === 'shrub') {
    const blades = 12;
    for (let b = 0; b < blades; b++) {
      const angle = (b / blades) * Math.PI * 2 + (rng() - 0.5) * 0.5;
      const height = 0.3 + rng() * 0.28;
      const baseOff = 0.018 + rng() * 0.085;
      const lean = 0.11 + rng() * 0.22;
      const halfWidth = 0.045 + rng() * 0.04;
      const midY = height * (0.44 + rng() * 0.12);
      const midFrac = 0.44 + rng() * 0.16;
      addDoubleSidedBlade(positions, indices, {
        angle,
        halfWidth,
        baseOff,
        midOff: baseOff + lean * midFrac,
        tipOff: baseOff + lean,
        midY,
        tipY: height,
        midHalfWidth: halfWidth * (0.68 + rng() * 0.22),
      });
    }
  } else {
    const fronds = 7;
    for (let f = 0; f < fronds; f++) {
      const angle = (f / fronds) * Math.PI * 2 + (rng() - 0.5) * 0.55;
      const length = 0.4 + rng() * 0.28;
      const baseOff = 0.008 + rng() * 0.028;
      const midY = 0.27 + rng() * 0.13;
      const tipY = 0.09 + rng() * 0.12;
      const halfWidth = 0.02 + rng() * 0.012;
      addDoubleSidedBlade(positions, indices, {
        angle,
        halfWidth,
        baseOff,
        midOff: baseOff + length * (0.44 + rng() * 0.1),
        tipOff: baseOff + length,
        midY,
        tipY,
        midHalfWidth: 0.062 + rng() * 0.03,
      });
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

// ---------------------------------------------------------------- builder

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
  const ROCK_TARGET = 640;
  const SHORE_ROCK_TARGET = 175;
  const rockGeo = makeRockGeometry();
  const rockPlacements: Array<Placement & { tint: number }> = [];
  let rockGuard = 0;

  // A handful of larger boulders framing the causeway abutments on land.
  for (const anchorS of [CAUSEWAY_START - 18, CAUSEWAY_WATER_END + 40]) {
    for (const side of [-1, 1]) {
      const p = sliceRoute.stationPose(anchorS + side * 4);
      for (let k = 0; k < 5; k++) {
        const along = (k - 2) * 4.2 + (rng() - 0.5) * 1.6;
        const lat = side * (8.6 + k * 1.9 + rng() * 1.8);
        const x = p.x + Math.cos(p.yaw) * lat - Math.sin(p.yaw) * along;
        const z = p.z - Math.sin(p.yaw) * lat - Math.cos(p.yaw) * along;
        const h = landOk(x, z, 5.3, 1.004, 0.08);
        if (h < 0) continue;
        const sc = 1.05 + rng() * 1.35;
        rockPlacements.push({
          x,
          y: h + sc * 0.17,
          z,
          scale: sc,
          rx: (rng() - 0.5) * 0.4,
          ry: rng() * Math.PI * 2,
          rz: (rng() - 0.5) * 0.4,
          tint: 0.8 + rng() * 0.4,
        });
      }
    }
  }

  // Shoreline basalt rubble rounding the tarn edge.
  let shoreRocks = 0;
  while (shoreRocks < SHORE_ROCK_TARGET && rockGuard++ < 30000) {
    const c = shoreCandidate(rng, 1.006, 0.15, 1.25);
    const h = landOk(c.x, c.z, 4.9, 1.006, 0.1);
    if (h < 0 || h > 14) continue;
    const big = rng() < 0.3;
    const s = big ? 0.85 + rng() * 1.5 : 0.2 + rng() * 0.55;
    rockPlacements.push({
      x: c.x,
      y: h + s * 0.16,
      z: c.z,
      scale: s,
      rx: (rng() - 0.5) * 0.7,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 0.7,
      tint: 0.75 + rng() * 0.5,
    });
    shoreRocks++;
  }

  // Talus and outcrops on the roadside margins and the rising caldera slopes.
  rockGuard = 0;
  while (rockPlacements.length < ROCK_TARGET && rockGuard++ < 60000) {
    const inland = rng() < 0.45;
    const c = inland ? inlandCandidate(rng, 1.04, 1.52) : roadsideCandidate(rng, 6.2, 88, 1.5);
    const minDist = inland ? 5.2 : 6.2;
    const h = landOk(c.x, c.z, minDist, 1.04, 0.2);
    if (h < 0 || h > 96) continue;
    terrainNormal(c.x, c.z, scratchNormal, 1.5);
    const slope = 1 - scratchNormal.y;
    // Favour real slopes, with a little flat-ground scree near the road.
    if (slope < 0.08 && rng() > 0.25) continue;
    const big = rng() < 0.16;
    const s = big ? 0.85 + rng() * 1.45 : 0.25 + rng() * 0.55;
    rockPlacements.push({
      x: c.x,
      y: h + s * 0.15,
      z: c.z,
      scale: s,
      rx: (rng() - 0.5) * 0.75,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 0.75,
      tint: 0.72 + rng() * 0.5,
    });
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

  // ------------------------------------------------------------- tussock clumps
  const TUSSOCK_TARGET = 4200;
  const SHORE_TUSSOCK_TARGET = 1300;
  const ROAD_TUSSOCK_TARGET = 1850;
  const tussockGeo = makeBladeClumpGeometry(seed ^ 0x4f1bbcdc, 'tussock');
  const tussockPlacements: Array<Placement & { tint: number }> = [];
  let guard = 0;

  const pushTussock = (x: number, z: number, h: number, scaleBase: number): void => {
    tussockPlacements.push({
      x,
      y: h - 0.035,
      z,
      scale: scaleBase,
      rx: (rng() - 0.5) * 0.24,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 0.24,
      tint: 0.68 + rng() * 0.55,
    });
  };

  // Shoreline grass: wind-combed fringe hugging the wet bank, kept off the road.
  guard = 0;
  while (tussockPlacements.length < SHORE_TUSSOCK_TARGET && guard++ < 60000) {
    const c = shoreCandidate(rng, 1.007, 0.12, 1.45);
    const h = landOk(c.x, c.z, 4.9, 1.007, 0.07);
    if (h < 0 || h > 15) continue;
    if (vegetationMask(c.x, c.z) < -0.2 && rng() > 0.35) continue;
    pushTussock(c.x, c.z, h, 0.62 + rng() * 0.8);
  }

  // Roadside clumps: dense golden tussock along both shoulders and road cuts.
  while (tussockPlacements.length < SHORE_TUSSOCK_TARGET + ROAD_TUSSOCK_TARGET && guard++ < 90000) {
    const c = roadsideCandidate(rng, 5.2, 44, 1.55);
    const h = landOk(c.x, c.z, 5.2, 1.015, 0.1);
    if (h < 0 || h > 36) continue;
    if (vegetationMask(c.x, c.z) < -0.1 && rng() > 0.35) continue;
    pushTussock(c.x, c.z, h, 0.58 + rng() * 0.85);
  }

  // Meadow and slope clumps filling the bowl around the tarn and low terraces.
  let meadowGuard = 0;
  while (tussockPlacements.length < TUSSOCK_TARGET && meadowGuard++ < 90000) {
    const inland = rng() < 0.55;
    const c = inland ? inlandCandidate(rng, 1.04, 1.55) : roadsideCandidate(rng, 5.2, 82, 1.4);
    const h = landOk(c.x, c.z, 5.2, 1.04, 0.12);
    if (h < 0 || h > 42) continue;
    if (vegetationMask(c.x, c.z) < -0.14 && rng() > 0.4) continue;
    pushTussock(c.x, c.z, h, 0.6 + rng() * 0.85);
  }
  const tussocks = new InstancedMesh(tussockGeo, mats.tussock, tussockPlacements.length);
  tussocks.name = 'Tussock';
  tussocks.castShadow = false;
  tussocks.receiveShadow = true;
  tussockPlacements.forEach((t, i) => {
    pos.set(t.x, t.y, t.z);
    eul.set(t.rx, t.ry, t.rz);
    qtr.setFromEuler(eul);
    scl.set(t.scale * (0.82 + rng() * 0.42), t.scale * (0.74 + rng() * 0.52), t.scale * (0.82 + rng() * 0.42));
    m4.compose(pos, qtr, scl);
    tussocks.setMatrixAt(i, m4);
    col.setRGB(0.3 * t.tint, 0.25 * t.tint, 0.1 * t.tint);
    tussocks.setColorAt(i, col);
  });
  tussocks.instanceMatrix.needsUpdate = true;
  if (tussocks.instanceColor) tussocks.instanceColor.needsUpdate = true;
  tussocks.computeBoundingSphere();
  group.add(tussocks);

  // ------------------------------------------------------------- shrubs
  const SHRUB_TARGET = 360;
  const shrubGeo = makeBladeClumpGeometry(seed ^ 0x2c1b3c6d, 'shrub');
  const shrubPlacements: Array<Placement & { tint: number }> = [];
  guard = 0;
  while (shrubPlacements.length < SHRUB_TARGET && guard++ < 60000) {
    const roadside = rng() < 0.55;
    const c = roadside ? roadsideCandidate(rng, 5.6, 52, 1.5) : inlandCandidate(rng, 1.04, 1.5);
    const h = landOk(c.x, c.z, 5.4, 1.03, 0.18);
    if (h < 0 || h > 34) continue;
    if (vegetationMask(c.x, c.z) < -0.12 && rng() > 0.3) continue;
    shrubPlacements.push({
      x: c.x,
      y: h - 0.035,
      z: c.z,
      scale: 0.85 + rng() * 0.85,
      rx: (rng() - 0.5) * 0.2,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 0.2,
      tint: 0.72 + rng() * 0.48,
    });
  }
  const shrubs = new InstancedMesh(shrubGeo, mats.tussock, shrubPlacements.length);
  shrubs.name = 'Shrubs';
  shrubs.castShadow = false;
  shrubs.receiveShadow = true;
  shrubPlacements.forEach((s, i) => {
    pos.set(s.x, s.y, s.z);
    eul.set(s.rx, s.ry, s.rz);
    qtr.setFromEuler(eul);
    scl.set(s.scale * (0.9 + rng() * 0.3), s.scale * (0.78 + rng() * 0.36), s.scale * (0.9 + rng() * 0.3));
    m4.compose(pos, qtr, scl);
    shrubs.setMatrixAt(i, m4);
    col.setRGB(0.17 * s.tint, 0.24 * s.tint, 0.105 * s.tint);
    shrubs.setColorAt(i, col);
  });
  shrubs.instanceMatrix.needsUpdate = true;
  if (shrubs.instanceColor) shrubs.instanceColor.needsUpdate = true;
  shrubs.computeBoundingSphere();
  group.add(shrubs);

  // ------------------------------------------------------------- ferns
  const FERN_TARGET = 430;
  const fernGeo = makeBladeClumpGeometry(seed ^ 0x51ed270b, 'fern');
  const fernPlacements: Array<Placement & { tint: number }> = [];
  guard = 0;
  while (fernPlacements.length < FERN_TARGET && guard++ < 60000) {
    const roadside = rng() < 0.58;
    const c = roadside ? roadsideCandidate(rng, 5.4, 32, 1.4) : inlandCandidate(rng, 1.03, 1.38);
    const h = landOk(c.x, c.z, 5.3, 1.025, 0.12);
    if (h < 0 || h > 26) continue;
    // Damp shaded pockets favour ferns; keep some scattered outliers.
    if (vegetationMask(c.x, c.z) < -0.18 && rng() > 0.28) continue;
    fernPlacements.push({
      x: c.x,
      y: h - 0.03,
      z: c.z,
      scale: 0.78 + rng() * 0.8,
      rx: (rng() - 0.5) * 0.2,
      ry: rng() * Math.PI * 2,
      rz: (rng() - 0.5) * 0.2,
      tint: 0.7 + rng() * 0.5,
    });
  }
  const ferns = new InstancedMesh(fernGeo, mats.tussock, fernPlacements.length);
  ferns.name = 'Ferns';
  ferns.castShadow = false;
  ferns.receiveShadow = true;
  fernPlacements.forEach((f, i) => {
    pos.set(f.x, f.y, f.z);
    eul.set(f.rx, f.ry, f.rz);
    qtr.setFromEuler(eul);
    scl.set(f.scale * (0.85 + rng() * 0.4), f.scale * (0.72 + rng() * 0.42), f.scale * (0.85 + rng() * 0.4));
    m4.compose(pos, qtr, scl);
    ferns.setMatrixAt(i, m4);
    col.setRGB(0.16 * f.tint, 0.29 * f.tint, 0.12 * f.tint);
    ferns.setColorAt(i, col);
  });
  ferns.instanceMatrix.needsUpdate = true;
  if (ferns.instanceColor) ferns.instanceColor.needsUpdate = true;
  ferns.computeBoundingSphere();
  group.add(ferns);

  // ------------------------------------------------------------- pines
  const PINE_TARGET = 190;
  const trunkGeo = new CylinderGeometry(0.14, 0.28, 3.8, 7);
  trunkGeo.translate(0, 1.9, 0);
  const foliageLow = new ConeGeometry(1.98, 2.9, 8);
  foliageLow.translate(0, 3.35, 0);
  const foliageMid = new ConeGeometry(1.5, 2.6, 8);
  foliageMid.translate(0, 4.65, 0);
  const foliageHigh = new ConeGeometry(1.05, 2.4, 8);
  foliageHigh.translate(0, 5.85, 0);
  const foliageTop = new ConeGeometry(0.62, 1.9, 8);
  foliageTop.translate(0, 6.95, 0);

  const pinePlacements: Placement[] = [];
  const groveTries = { count: 0 };
  while (pinePlacements.length < PINE_TARGET && groveTries.count++ < 1800) {
    const s = rng() * sliceRoute.length;
    const side = rng() < 0.5 ? -1 : 1;
    const lat = 14.5 + Math.pow(rng(), 1.25) * 96;
    const p = sliceRoute.stationPose(s);
    const cx = p.x + Math.cos(p.yaw) * side * lat;
    const cz = p.z - Math.sin(p.yaw) * side * lat;
    const centerH = landOk(cx, cz, 12.5, 1.06, 1.3);
    if (centerH < 0 || centerH > 54) continue;
    // Clustered groves from a low-frequency mask.
    if (fbm(cx * 0.012 + 21.7, cz * 0.012 - 13.3, 3) < -0.08 && rng() > 0.22) continue;
    const groveSize = 3 + Math.floor(rng() * 6);
    const groveRadius = 5 + rng() * 11;
    for (let k = 0; k < groveSize && pinePlacements.length < PINE_TARGET; k++) {
      const a = rng() * Math.PI * 2;
      const rad = 1.6 + Math.pow(rng(), 0.62) * groveRadius;
      const x = cx + Math.cos(a) * rad;
      const z = cz + Math.sin(a) * rad;
      const h = landOk(x, z, 11.5, 1.06, 1.2);
      if (h < 0 || h > 58) continue;
      let crowded = false;
      for (const other of pinePlacements) {
        const dx = x - other.x;
        const dz = z - other.z;
        if (dx * dx + dz * dz < 1.44) {
          crowded = true;
          break;
        }
      }
      if (crowded) continue;
      const treeScale = 0.7 + rng() * 0.82;
      pinePlacements.push({
        x,
        y: h - 0.16 * treeScale,
        z,
        scale: treeScale,
        rx: (rng() - 0.5) * 0.07,
        ry: rng() * Math.PI * 2,
        rz: (rng() - 0.5) * 0.07,
      });
    }
  }
  const pineCount = pinePlacements.length;
  const trunkMesh = new InstancedMesh(trunkGeo, mats.pineTrunk, pineCount);
  const lowMesh = new InstancedMesh(foliageLow, mats.pineFoliage, pineCount);
  const midMesh = new InstancedMesh(foliageMid, mats.pineFoliage, pineCount);
  const highMesh = new InstancedMesh(foliageHigh, mats.pineFoliage, pineCount);
  const topMesh = new InstancedMesh(foliageTop, mats.pineFoliage, pineCount);
  trunkMesh.name = 'PineTrunks';
  lowMesh.name = 'PineFoliageLow';
  midMesh.name = 'PineFoliageMid';
  highMesh.name = 'PineFoliageHigh';
  topMesh.name = 'PineFoliageTop';
  const pineMeshes = [trunkMesh, lowMesh, midMesh, highMesh, topMesh];
  for (const m of pineMeshes) {
    m.castShadow = true;
    m.receiveShadow = true;
  }
  pinePlacements.forEach((t, i) => {
    pos.set(t.x, t.y, t.z);
    eul.set(t.rx, t.ry, t.rz);
    qtr.setFromEuler(eul);
    scl.set(t.scale, t.scale * (0.9 + rng() * 0.24), t.scale);
    m4.compose(pos, qtr, scl);
    for (const m of pineMeshes) m.setMatrixAt(i, m4);
  });
  for (const m of pineMeshes) {
    m.instanceMatrix.needsUpdate = true;
    m.computeBoundingSphere();
    group.add(m);
  }

  const rockCount = rockPlacements.length;
  const tussockCount = tussockPlacements.length;
  const shrubCount = shrubPlacements.length;
  const fernCount = fernPlacements.length;
  const budgetFor = (placed: number, fraction: number): number => {
    if (placed === 0) return 0;
    return Math.max(1, Math.min(placed, Math.floor(placed * fraction)));
  };
  const applyBudget = (tier: string): boolean => {
    const key: ScatterQualityTier =
      tier === 'high' || tier === 'medium' || tier === 'low' ? tier : 'high';
    const fraction = SCATTER_BUDGETS[key];
    rocks.count = budgetFor(rockCount, fraction);
    tussocks.count = budgetFor(tussockCount, fraction);
    shrubs.count = budgetFor(shrubCount, fraction);
    ferns.count = budgetFor(fernCount, fraction);
    const pineActive = budgetFor(pineCount, fraction);
    for (const m of pineMeshes) m.count = pineActive;
    return true;
  };
  const result: ScatterResult = {
    group,
    rocks: rockCount,
    tussocks: tussockCount,
    pines: pineCount,
    shrubs: shrubCount,
    ferns: fernCount,
    seed,
    get budget(): ScatterBudget {
      return {
        rocks: rocks.count,
        tussocks: tussocks.count,
        pines: trunkMesh.count,
        shrubs: shrubs.count,
        ferns: ferns.count,
      };
    },
    applyBudget,
  };
  return result;
}
