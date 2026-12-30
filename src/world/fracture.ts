// Voronoi fracture and rigid body physics for roadside basalt props.
// Obstacles are deterministic procedural rock columns/boulders placed along the
// route shoulders. An impact above the break speed fractures the intact mesh into
// Voronoi-cell prisms (shards) that integrate gravity, bounce, friction and settle.
import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshStandardNodeMaterial,
  Quaternion,
  Vector3,
  type Material,
} from 'three/webgpu';
import { clamp as tslClamp, float, mix, mx_noise_float, positionWorld, vec3 } from 'three/tsl';
import type { NearestRoute } from '../route/route';
import {
  CAUSEWAY_START,
  ROAD_WIDTH,
  START_STATION,
  causewayWaterMask,
  sliceRoute,
} from '../route/slice';
import { terrainHeight } from './terrain';

// ---------------------------------------------------------------- constants

export const FRACTURE_DEFAULT_SEED = 0x0f7ac7;
export const FRACTURE_CAR_HIT_RADIUS = 0.9;
export const FRACTURE_MIN_BREAK_SPEED = 7;
export const FRACTURE_GRAVITY = 9.81;

const LINEAR_DRAG = 0.04;
const ANGULAR_DRAG = 0.12;
const GROUND_LINEAR_FRICTION = 3.2;
const GROUND_ANGULAR_FRICTION = 3.4;
const RESTITUTION = 0.28;
const REST_VERTICAL_SPEED = 0.55;
const REST_HORIZONTAL_SPEED = 0.22;
const REST_ANGULAR_SPEED = 0.45;
const SLEEP_TIME = 0.45;
const MAX_STEP = 0.05;

const clampNum = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

// ---------------------------------------------------------------- deterministic PRNG

/** Small deterministic 32-bit PRNG used for placement, Voronoi sites and burst seeds. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- 2D geometry helpers

/** Planar point in world x/z coordinates (metres). */
export interface Vec2 {
  x: number;
  z: number;
}

/** Absolute area of a simple polygon (shoelace formula). */
export function polygonArea(poly: ReadonlyArray<Vec2>): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return Math.abs(sum) * 0.5;
}

/** Area centroid of a simple polygon. */
export function polygonCentroid(poly: ReadonlyArray<Vec2>): Vec2 {
  let area2 = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = a.x * b.z - b.x * a.z;
    area2 += cross;
    cx += (a.x + b.x) * cross;
    cz += (a.z + b.z) * cross;
  }
  if (Math.abs(area2) < 1e-12) {
    let sx = 0;
    let sz = 0;
    for (const p of poly) {
      sx += p.x;
      sz += p.z;
    }
    return { x: sx / poly.length, z: sz / poly.length };
  }
  return { x: cx / (3 * area2), z: cz / (3 * area2) };
}

/**
 * Clips a polygon against the half-plane nx*x + nz*z <= d (Sutherland-Hodgman).
 * Keeps winding order and removes near-duplicate vertices.
 */
export function clipPolygonHalfPlane(
  poly: ReadonlyArray<Vec2>,
  nx: number,
  nz: number,
  d: number,
): Vec2[] {
  const out: Vec2[] = [];
  if (poly.length === 0) return out;
  const eps = 1e-9;
  let prev = poly[poly.length - 1];
  let sPrev = nx * prev.x + nz * prev.z - d;
  let prevInside = sPrev <= eps;
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const sCur = nx * cur.x + nz * cur.z - d;
    const curInside = sCur <= eps;
    if (curInside !== prevInside) {
      const denom = sPrev - sCur;
      const t = Math.abs(denom) > 1e-12 ? sPrev / denom : 0;
      out.push({ x: prev.x + (cur.x - prev.x) * t, z: prev.z + (cur.z - prev.z) * t });
    }
    if (curInside) out.push({ x: cur.x, z: cur.z });
    prev = cur;
    sPrev = sCur;
    prevInside = curInside;
  }
  // Drop consecutive duplicates (including first/last wrap).
  const clean: Vec2[] = [];
  for (let i = 0; i < out.length; i++) {
    const p = out[i];
    const q = clean.length > 0 ? clean[clean.length - 1] : null;
    if (!q || Math.hypot(p.x - q.x, p.z - q.z) > 1e-8) clean.push(p);
  }
  if (clean.length > 1) {
    const first = clean[0];
    const last = clean[clean.length - 1];
    if (Math.hypot(first.x - last.x, first.z - last.z) <= 1e-8) clean.pop();
  }
  return clean.length >= 3 ? clean : [];
}

/**
 * 2D Voronoi partition of a convex `shape` polygon from seeded `sites`.
 * Returns one convex cell polygon per site (same order); empty cells are omitted
 * from the result only when they have zero area, in which case an empty array is
 * returned at that site index. Cells cover the shape exactly.
 */
export function voronoiCells(
  sites: ReadonlyArray<Vec2>,
  shape: ReadonlyArray<Vec2>,
): Vec2[][] {
  const cells: Vec2[][] = [];
  for (let i = 0; i < sites.length; i++) {
    let cell: Vec2[] = shape.map((p) => ({ x: p.x, z: p.z }));
    const pi = sites[i];
    for (let j = 0; j < sites.length && cell.length > 0; j++) {
      if (i === j) continue;
      const pj = sites[j];
      const nx = pj.x - pi.x;
      const nz = pj.z - pi.z;
      const len = Math.hypot(nx, nz);
      if (len < 1e-9) continue;
      // Keep points closer to pi than pj: n . x <= n . midpoint.
      const mx = (pi.x + pj.x) * 0.5;
      const mz = (pi.z + pj.z) * 0.5;
      const d = nx * mx + nz * mz;
      cell = clipPolygonHalfPlane(cell, nx, nz, d);
    }
    if (cell.length < 3 || polygonArea(cell) < 1e-8) cell = [];
    cells.push(cell);
  }
  return cells;
}

export interface VoronoiSampleOptions {
  /** Minimum spacing between accepted sites (metres). */
  minDistance?: number;
  /** Keep-out distance from the shape boundary (metres). */
  margin?: number;
  /** Attempt budget before spacing relaxes; defaults to 4000. */
  maxAttempts?: number;
}

function shapeSignedArea(shape: ReadonlyArray<Vec2>): number {
  let sum = 0;
  for (let i = 0; i < shape.length; i++) {
    const a = shape[i];
    const b = shape[(i + 1) % shape.length];
    sum += a.x * b.z - b.x * a.z;
  }
  return sum * 0.5;
}

function insideConvex(shape: ReadonlyArray<Vec2>, sign: number, x: number, z: number, margin: number): boolean {
  for (let i = 0; i < shape.length; i++) {
    const a = shape[i];
    const b = shape[(i + 1) % shape.length];
    const ex = b.x - a.x;
    const ez = b.z - a.z;
    const len = Math.hypot(ex, ez);
    if (len < 1e-9) continue;
    const cross = ex * (z - a.z) - ez * (x - a.x);
    if ((sign * cross) / len < margin) return false;
  }
  return true;
}

/**
 * Deterministic rejection-samples `count` sites inside a convex polygon with
 * spacing and boundary margin. Used to seed the Voronoi break pattern.
 */
export function sampleVoronoiSites(
  count: number,
  shape: ReadonlyArray<Vec2>,
  rng: () => number,
  options: VoronoiSampleOptions = {},
): Vec2[] {
  if (count <= 0 || shape.length < 3) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of shape) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const sign = shapeSignedArea(shape) >= 0 ? 1 : -1;
  let minDistance = options.minDistance ?? 0;
  const margin = options.margin ?? 0;
  const maxAttempts = options.maxAttempts ?? 4000;
  const sites: Vec2[] = [];
  let guard = 0;
  while (sites.length < count && guard < maxAttempts * 3) {
    guard++;
    if (guard % maxAttempts === 0) minDistance *= 0.6;
    const x = minX + rng() * (maxX - minX);
    const z = minZ + rng() * (maxZ - minZ);
    if (!insideConvex(shape, sign, x, z, margin)) continue;
    let ok = true;
    for (let k = 0; k < sites.length; k++) {
      const s = sites[k];
      if (Math.hypot(s.x - x, s.z - z) < minDistance) {
        ok = false;
        break;
      }
    }
    if (ok) sites.push({ x, z });
  }
  return sites;
}

// ---------------------------------------------------------------- footprint and prism builder

type FractureKind = 'column' | 'boulder';

interface Footprint {
  poly: Vec2[];
  radius: number;
}

function buildFootprint(kind: FractureKind, baseRadius: number, rng: () => number): Footprint {
  const sides = kind === 'column' ? 8 : 7;
  const azScale = kind === 'column' ? 0.9 + rng() * 0.08 : 0.82 + rng() * 0.14;
  const rot = rng() * Math.PI * 2;
  const step = (Math.PI * 2) / sides;
  const poly: Vec2[] = [];
  let radius = 0;
  for (let i = 0; i < sides; i++) {
    const angle = rot + (i + (rng() - 0.5) * 0.34) * step;
    const x = Math.cos(angle) * baseRadius;
    const z = Math.sin(angle) * baseRadius * azScale;
    poly.push({ x, z });
    radius = Math.max(radius, Math.hypot(x, z));
  }
  return { poly, radius };
}

function pushTri(out: number[], ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number): void {
  out.push(ax, ay, az, bx, by, bz, cx, cy, cz);
}

/**
 * Appends a convex-ish prism (bottom polygon at y0, top polygon at y1, both in
 * ascending x/z order) as outward-wound non-indexed triangles.
 */
function pushPrism(
  out: number[],
  bottom: ReadonlyArray<Vec2>,
  top: ReadonlyArray<Vec2>,
  y0: number,
  y1: number,
): void {
  const n = bottom.length;
  if (n < 3 || top.length !== n) return;
  // Top cap (+Y) and bottom cap (-Y) as triangle fans.
  for (let i = 1; i < n - 1; i++) {
    const a = top[0];
    const b = top[i + 1];
    const c = top[i];
    pushTri(out, a.x, y1, a.z, b.x, y1, b.z, c.x, y1, c.z);
    const d = bottom[0];
    const e = bottom[i];
    const f = bottom[i + 1];
    pushTri(out, d.x, y0, d.z, e.x, y0, e.z, f.x, y0, f.z);
  }
  // Side quads as two triangles, wound outward.
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const bi = bottom[i];
    const bj = bottom[j];
    const ti = top[i];
    const tj = top[j];
    pushTri(out, bi.x, y0, bi.z, ti.x, y1, ti.z, bj.x, y0, bj.z);
    pushTri(out, bj.x, y0, bj.z, ti.x, y1, ti.z, tj.x, y1, tj.z);
  }
}

function makeGeometry(tris: number[]): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(tris, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

// ---------------------------------------------------------------- material

/**
 * Default basalt look for fracture props and shards (flat shaded TSL standard
 * material). Pass your own material to buildVoronoiFractureSystem to override.
 */
export function createBasaltFractureMaterial(): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0.04, flatShading: true });
  mat.name = 'fractureBasalt';
  const p = positionWorld;
  const macro = mx_noise_float(vec3(p.x.mul(0.85), p.y.mul(0.85), p.z.mul(0.85)));
  const grain = mx_noise_float(vec3(p.x.mul(4.2), p.y.mul(3.4), p.z.mul(4.2)));
  const tone = tslClamp(macro.mul(0.34).add(grain.mul(0.22)).add(0.5), 0.0, 1.0);
  const col = mix(vec3(0.058, 0.062, 0.072), vec3(0.16, 0.165, 0.19), tone);
  mat.colorNode = col;
  mat.roughnessNode = tslClamp(float(0.9).add(grain.mul(0.06)), 0.78, 0.99);
  return mat;
}

// ---------------------------------------------------------------- ground surface

const scratchNear: NearestRoute = { d: 0, s: 0, y: 0, index: 0 };

/**
 * Ground height used by placement and shard collision: terrainHeight on land
 * (and in the tarn), causeway deck height while above the water crossing.
 */
export function fractureGroundHeight(x: number, z: number): number {
  const near = sliceRoute.nearest(x, z, scratchNear);
  const terrain = terrainHeight(x, z);
  if (causewayWaterMask(near.s) > 0.02 && near.d <= ROAD_WIDTH * 0.5 + 0.9) {
    return Math.max(terrain, near.y);
  }
  return terrain;
}

// ---------------------------------------------------------------- public types

export interface FractureImpactResult {
  /** Obstacles fractured on this update call. */
  impacts: number;
  /** Product of per-obstacle slow factors, 1 when nothing was hit. */
  speedFactor: number;
}

// Note: update() returns one reused result object per system; read its fields immediately.

export interface FractureObstacleState {
  readonly index: number;
  readonly station: number;
  readonly lateral: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly radius: number;
  readonly height: number;
  readonly kind: FractureKind;
  broken: boolean;
}

export interface FractureShardState {
  readonly obstacleIndex: number;
  /** Released by a fracture (mesh visible). */
  active: boolean;
  asleep: boolean;
  grounded: boolean;
  position: Vector3;
  quaternion: Quaternion;
  velocity: Vector3;
  angularVelocity: Vector3;
  readonly radius: number;
}

export interface FractureSystem {
  readonly group: Group;
  readonly obstacleCount: number;
  readonly shardCount: number;
  readonly obstacles: ReadonlyArray<FractureObstacleState>;
  readonly shards: ReadonlyArray<FractureShardState>;
  update(dt: number, carPosition: Vector3, speed: number): FractureImpactResult;
  reset(): void;
}

export interface VoronoiFractureOptions {
  /** Material for intact props and shards; defaults to basalt TSL material here. */
  material?: Material;
  /** Deterministic seed for placement, footprint, Voronoi sites and burst spins. */
  seed?: number;
  /** Station used to keep obstacles clear of the immediate spawn. */
  startStation?: number;
  /** Minimum car speed (m/s) that breaks a prop. */
  minBreakSpeed?: number;
  /** Car collision radius (m) added to the prop radius. */
  carHitRadius?: number;
}

interface ObstaclePlan {
  stationOffset: number;
  absoluteStation: boolean;
  kind: FractureKind;
  side: -1 | 1;
  lateral: number;
  cells: number;
  baseRadius: number;
  height: number;
}

// Eight props: four on the shore loop, four on the causeway deck over the tarn.
// Lateral offsets stay outside the default +1.1 m cruise lane and within +-2.3..3.2 m.
const OBSTACLE_PLAN: ReadonlyArray<ObstaclePlan> = [
  { absoluteStation: true, stationOffset: 76, kind: 'boulder', side: -1, lateral: 2.55, cells: 7, baseRadius: 0.6, height: 1.25 },
  { absoluteStation: true, stationOffset: 192, kind: 'column', side: 1, lateral: 3.0, cells: 8, baseRadius: 0.56, height: 2.5 },
  { absoluteStation: true, stationOffset: 318, kind: 'column', side: -1, lateral: 2.88, cells: 8, baseRadius: 0.54, height: 2.25 },
  { absoluteStation: true, stationOffset: 424, kind: 'boulder', side: 1, lateral: 3.0, cells: 7, baseRadius: 0.58, height: 1.35 },
  { absoluteStation: false, stationOffset: 68, kind: 'boulder', side: -1, lateral: 2.45, cells: 7, baseRadius: 0.62, height: 1.3 },
  { absoluteStation: false, stationOffset: 136, kind: 'column', side: 1, lateral: 3.0, cells: 8, baseRadius: 0.55, height: 2.6 },
  { absoluteStation: false, stationOffset: 204, kind: 'column', side: -1, lateral: 2.75, cells: 8, baseRadius: 0.52, height: 2.2 },
  { absoluteStation: false, stationOffset: 270, kind: 'boulder', side: 1, lateral: 3.0, cells: 7, baseRadius: 0.6, height: 1.4 },
];

interface InternalShard {
  state: FractureShardState;
  mesh: Mesh;
  verts: Float32Array;
  homeX: number;
  homeY: number;
  homeZ: number;
  burstOut: number;
  burstCar: number;
  burstUp: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  sleepTimer: number;
}

interface InternalObstacle {
  info: FractureObstacleState;
  intactMesh: Mesh;
  shardIndices: number[];
  slowFactor: number;
}

// ---------------------------------------------------------------- system builder

export function buildVoronoiFractureSystem(options: VoronoiFractureOptions = {}): FractureSystem {
  const seed = options.seed ?? FRACTURE_DEFAULT_SEED;
  const startStation = options.startStation ?? START_STATION;
  const minBreakSpeed = options.minBreakSpeed ?? FRACTURE_MIN_BREAK_SPEED;
  const carHitRadius = options.carHitRadius ?? FRACTURE_CAR_HIT_RADIUS;
  const material = options.material ?? createBasaltFractureMaterial();

  const rng = mulberry32(seed);
  const group = new Group();
  group.name = 'VoronoiFracture';

  const obstacles: InternalObstacle[] = [];
  const bodies: InternalShard[] = [];
  const shardStates: FractureShardState[] = [];
  const obstacleInfos: FractureObstacleState[] = [];

  const poseScratch = {
    x: 0, y: 0, z: 0, yaw: 0, pitch: 0, altitude: 0, coast: 0, water: 0, snow: 0, forest: 0, rock: 0,
  };

  for (let oi = 0; oi < OBSTACLE_PLAN.length; oi++) {
    const plan = OBSTACLE_PLAN[oi];
    const baseStation = plan.absoluteStation ? plan.stationOffset : CAUSEWAY_START + plan.stationOffset;
    const station = baseStation + (rng() - 0.5) * 8;
    // Keep the lateral offset outside the default lane and inside the shoulder band.
    let lateral: number;
    if (plan.side > 0) {
      lateral = Math.min(3.06, plan.lateral + rng() * 0.06);
    } else {
      lateral = -Math.min(3.15, plan.lateral + rng() * 0.12);
    }
    const pose = sliceRoute.stationPose(station, poseScratch);
    const x = pose.x + Math.cos(pose.yaw) * lateral;
    const z = pose.z - Math.sin(pose.yaw) * lateral;
    const y = fractureGroundHeight(x, z) - 0.04;

    const footprint = buildFootprint(plan.kind, plan.baseRadius, rng);
    const height = plan.height + (rng() - 0.5) * 0.18;
    const taper = plan.kind === 'column' ? 0.88 + rng() * 0.05 : 0.78 + rng() * 0.08;
    const capShiftX = (rng() - 0.5) * 0.08;
    const capShiftZ = (rng() - 0.5) * 0.08;

    // Intact prop: tapered prism over the full footprint.
    const intactTop: Vec2[] = footprint.poly.map((p) => ({
      x: p.x * taper + capShiftX,
      z: p.z * taper + capShiftZ,
    }));
    const intactTris: number[] = [];
    pushPrism(intactTris, footprint.poly, intactTop, 0, height);
    const intactGeometry = makeGeometry(intactTris);
    const intactMesh = new Mesh(intactGeometry, material);
    intactMesh.name = `FractureIntact_${oi}_${plan.kind}`;
    intactMesh.position.set(x, y, z);
    intactMesh.castShadow = true;
    intactMesh.receiveShadow = true;
    group.add(intactMesh);

    // Voronoi break pattern: seeded sites clipped to the footprint.
    const margin = footprint.radius * 0.13;
    const sites = sampleVoronoiSites(plan.cells, footprint.poly, rng, {
      minDistance: footprint.radius * 0.28,
      margin,
    });
    const cells = voronoiCells(sites, footprint.poly);

    const info: FractureObstacleState = {
      index: oi,
      station,
      lateral,
      x,
      y,
      z,
      radius: footprint.radius,
      height,
      kind: plan.kind,
      broken: false,
    };
    const shardIndices: number[] = [];

    for (let ci = 0; ci < cells.length; ci++) {
      const cell = cells[ci];
      if (cell.length < 3) continue;
      const area = polygonArea(cell);
      if (area < 1e-6) continue;
      const c = polygonCentroid(cell);
      const shardHeight = height * (0.9 + rng() * 0.14);
      const shardTaper = 0.8 + rng() * 0.12;
      const y0 = -shardHeight * 0.5;
      const y1 = shardHeight * 0.5;
      const bottom: Vec2[] = cell.map((p) => ({ x: p.x - c.x, z: p.z - c.z }));
      const top: Vec2[] = bottom.map((p) => ({ x: p.x * shardTaper, z: p.z * shardTaper }));
      const tris: number[] = [];
      pushPrism(tris, bottom, top, y0, y1);
      const geometry = makeGeometry(tris);
      const mesh = new Mesh(geometry, material);
      mesh.name = `FractureShard_${oi}_${ci}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      const homeX = x + c.x;
      const homeY = y + shardHeight * 0.5;
      const homeZ = z + c.z;
      mesh.position.set(homeX, homeY, homeZ);
      mesh.visible = false;
      group.add(mesh);

      // Local support vertices for exact ground contact while tumbling.
      const verts = new Float32Array(cell.length * 6);
      for (let k = 0; k < cell.length; k++) {
        const b = bottom[k];
        const t = top[k];
        verts[k * 6] = b.x;
        verts[k * 6 + 1] = y0;
        verts[k * 6 + 2] = b.z;
        verts[k * 6 + 3] = t.x;
        verts[k * 6 + 4] = y1;
        verts[k * 6 + 5] = t.z;
      }

      let shardRadius = 0;
      for (let k = 0; k < verts.length; k += 3) {
        shardRadius = Math.max(shardRadius, Math.hypot(verts[k], verts[k + 1], verts[k + 2]));
      }

      const state: FractureShardState = {
        obstacleIndex: oi,
        active: false,
        asleep: true,
        grounded: false,
        position: mesh.position,
        quaternion: mesh.quaternion,
        velocity: new Vector3(),
        angularVelocity: new Vector3(),
        radius: shardRadius,
      };
      const body: InternalShard = {
        state,
        mesh,
        verts,
        homeX,
        homeY,
        homeZ,
        burstOut: 1.5 + rng() * 1.9,
        burstCar: 0.8 + rng() * 1.8,
        burstUp: 2.2 + rng() * 2.6,
        spinX: (rng() - 0.5) * 9,
        spinY: (rng() - 0.5) * 7,
        spinZ: (rng() - 0.5) * 9,
        sleepTimer: 0,
      };
      const idx = bodies.length;
      bodies.push(body);
      shardStates.push(state);
      shardIndices.push(idx);
    }

    const slowFactor = (plan.kind === 'column' ? 0.86 : 0.82) + rng() * 0.05;
    obstacles.push({ info, intactMesh, shardIndices, slowFactor });
    obstacleInfos.push(info);
  }

  // ---------------------------------------------------------------- simulation state

  let hasPrevCar = false;
  let prevCarX = 0;
  let prevCarZ = 0;
  const result: FractureImpactResult = { impacts: 0, speedFactor: 1 };

  const reset = (): void => {
    for (const ob of obstacles) {
      ob.info.broken = false;
      ob.intactMesh.visible = true;
      for (const si of ob.shardIndices) {
        const b = bodies[si];
        const s = b.state;
        s.active = false;
        s.asleep = true;
        s.grounded = false;
        s.velocity.set(0, 0, 0);
        s.angularVelocity.set(0, 0, 0);
        s.position.set(b.homeX, b.homeY, b.homeZ);
        s.quaternion.identity();
        b.mesh.visible = false;
        b.sleepTimer = 0;
      }
    }
    hasPrevCar = false;
    prevCarX = 0;
    prevCarZ = 0;
  };

  reset();

  const breakObstacle = (ob: InternalObstacle, dirX: number, dirZ: number, speed: number): void => {
    ob.info.broken = true;
    ob.intactMesh.visible = false;
    const speedScale = clampNum(speed / 22, 0.55, 1.55);
    for (const si of ob.shardIndices) {
      const b = bodies[si];
      const s = b.state;
      s.active = true;
      s.asleep = false;
      s.grounded = false;
      b.sleepTimer = 0;
      b.mesh.visible = true;
      s.position.set(b.homeX, b.homeY, b.homeZ);
      s.quaternion.identity();
      let ox = b.homeX - ob.info.x;
      let oz = b.homeZ - ob.info.z;
      const len = Math.hypot(ox, oz);
      if (len > 1e-6) {
        ox /= len;
        oz /= len;
      } else {
        ox = 0;
        oz = 0;
      }
      const push = 0.72 + 0.28 * speedScale;
      s.velocity.set(
        ox * b.burstOut * push + dirX * (b.burstCar + speed * 0.12) * push,
        b.burstUp * (0.7 + 0.3 * speedScale),
        oz * b.burstOut * push + dirZ * (b.burstCar + speed * 0.12) * push,
      );
      s.angularVelocity.set(b.spinX * push, b.spinY * push, b.spinZ * push);
    }
  };

  const integrateQuaternion = (q: Quaternion, wx: number, wy: number, wz: number, dt: number): void => {
    const h = 0.5 * dt;
    const qx = q.x;
    const qy = q.y;
    const qz = q.z;
    const qw = q.w;
    let nx = qx + h * (wx * qw + wy * qz - wz * qy);
    let ny = qy + h * (-wx * qz + wy * qw + wz * qx);
    let nz = qz + h * (wx * qy - wy * qx + wz * qw);
    let nw = qw + h * (-wx * qx - wy * qy - wz * qz);
    const inv = 1 / Math.sqrt(nx * nx + ny * ny + nz * nz + nw * nw);
    q.x = nx * inv;
    q.y = ny * inv;
    q.z = nz * inv;
    q.w = nw * inv;
  };

  const lowestVertexY = (b: InternalShard, qx: number, qy: number, qz: number, qw: number, py: number): number => {
    const verts = b.verts;
    let minY = Infinity;
    for (let k = 0; k < verts.length; k += 3) {
      const vx = verts[k];
      const vy = verts[k + 1];
      const vz = verts[k + 2];
      // Rotate local vertex by quaternion, only the Y component is needed.
      const tx = 2 * (qy * vz - qz * vy);
      const ty = 2 * (qz * vx - qx * vz);
      const tz = 2 * (qx * vy - qy * vx);
      const ry = vy + qw * ty + (qz * tx - qx * tz);
      const worldY = py + ry;
      if (worldY < minY) minY = worldY;
    }
    return minY;
  };

  const update = (dt: number, carPosition: Vector3, speed: number): FractureImpactResult => {
    const step = Number.isFinite(dt) ? clampNum(dt, 0, MAX_STEP) : 0;
    let impacts = 0;
    let speedFactor = 1;

    // ------------------------------------------------ impact detection
    const cx = carPosition.x;
    const cz = carPosition.z;
    const cy = carPosition.y;
    let dirX = 0;
    let dirZ = 0;
    let haveDir = false;
    if (hasPrevCar) {
      const mx = cx - prevCarX;
      const mz = cz - prevCarZ;
      const len = Math.hypot(mx, mz);
      if (len > 1e-6 && len < 25) {
        dirX = mx / len;
        dirZ = mz / len;
        haveDir = true;
      }
    }
    if (speed >= minBreakSpeed) {
      for (const ob of obstacles) {
        if (ob.info.broken) continue;
        if (Math.abs(cy - ob.info.y) > ob.info.height + 1.4) continue;
        const reach = ob.info.radius + carHitRadius;
        const ox = ob.info.x;
        const oz = ob.info.z;
        let hit = false;
        let hitDirX = dirX;
        let hitDirZ = dirZ;
        if (hasPrevCar) {
          const sx = prevCarX;
          const sz = prevCarZ;
          const dx = cx - sx;
          const dz = cz - sz;
          const len2 = dx * dx + dz * dz;
          if (len2 > 1e-9 && len2 < 625) {
            const t = clampNum(((ox - sx) * dx + (oz - sz) * dz) / len2, 0, 1);
            const px = sx + dx * t;
            const pz = sz + dz * t;
            if (Math.hypot(px - ox, pz - oz) <= reach) {
              hit = true;
              if (!haveDir) {
                const l = Math.sqrt(len2);
                hitDirX = dx / l;
                hitDirZ = dz / l;
              }
            }
          } else if (Math.hypot(cx - ox, cz - oz) <= reach) {
            hit = true;
          }
        } else if (Math.hypot(cx - ox, cz - oz) <= reach) {
          hit = true;
        }
        if (!hit) continue;
        if (!haveDir) {
          const rx = ox - cx;
          const rz = oz - cz;
          const l = Math.hypot(rx, rz);
          if (l > 1e-6) {
            hitDirX = rx / l;
            hitDirZ = rz / l;
          } else {
            hitDirX = 0;
            hitDirZ = 0;
          }
        }
        breakObstacle(ob, hitDirX, hitDirZ, speed);
        impacts++;
        speedFactor *= ob.slowFactor;
      }
    }
    prevCarX = cx;
    prevCarZ = cz;
    hasPrevCar = true;

    // ------------------------------------------------ rigid body integration
    if (step > 0) {
      const airLinear = Math.exp(-LINEAR_DRAG * step);
      const airAngular = Math.exp(-ANGULAR_DRAG * step);
      const groundLinear = Math.exp(-GROUND_LINEAR_FRICTION * step);
      const groundAngular = Math.exp(-GROUND_ANGULAR_FRICTION * step);
      for (let i = 0; i < bodies.length; i++) {
        const b = bodies[i];
        const s = b.state;
        if (!s.active || s.asleep) continue;

        // Gravity and drag.
        s.velocity.y -= FRACTURE_GRAVITY * step;
        s.velocity.x *= airLinear;
        s.velocity.z *= airLinear;
        s.angularVelocity.x *= airAngular;
        s.angularVelocity.y *= airAngular;
        s.angularVelocity.z *= airAngular;

        // Linear integration.
        s.position.x += s.velocity.x * step;
        s.position.y += s.velocity.y * step;
        s.position.z += s.velocity.z * step;

        // Orientation integration.
        const av = s.angularVelocity;
        integrateQuaternion(s.quaternion, av.x, av.y, av.z, step);

        // Ground contact using the lowest rotated local vertex.
        const q = s.quaternion;
        const minY = lowestVertexY(b, q.x, q.y, q.z, q.w, s.position.y);
        const ground = fractureGroundHeight(s.position.x, s.position.z);
        let grounded = false;
        if (minY <= ground + 0.0005) {
          grounded = true;
          s.position.y += ground - minY;
          const vy = s.velocity.y;
          if (vy < 0) {
            if (vy < -REST_VERTICAL_SPEED) {
              s.velocity.y = -vy * RESTITUTION;
              // Impact scrub eats some spin on hard landings.
              if (vy < -2.5) {
                s.angularVelocity.multiplyScalar(0.72);
              }
            } else {
              s.velocity.y = 0;
            }
          }
          s.velocity.x *= groundLinear;
          s.velocity.z *= groundLinear;
          s.angularVelocity.x *= groundAngular;
          s.angularVelocity.y *= groundAngular;
          s.angularVelocity.z *= groundAngular;
        }
        s.grounded = grounded;

        // Settle: after a short quiet window on the ground the shard sleeps.
        if (grounded) {
          const hSpeed = Math.hypot(s.velocity.x, s.velocity.z);
          const angSpeed = s.angularVelocity.length();
          if (
            Math.abs(s.velocity.y) < REST_VERTICAL_SPEED &&
            hSpeed < REST_HORIZONTAL_SPEED &&
            angSpeed < REST_ANGULAR_SPEED
          ) {
            b.sleepTimer += step;
          } else {
            b.sleepTimer = 0;
          }
          if (b.sleepTimer >= SLEEP_TIME) {
            s.asleep = true;
            s.grounded = true;
            s.velocity.set(0, 0, 0);
            s.angularVelocity.set(0, 0, 0);
            b.sleepTimer = 0;
          }
        } else {
          b.sleepTimer = 0;
        }
      }
    }

    result.impacts = impacts;
    result.speedFactor = impacts > 0 ? speedFactor : 1;
    return result;
  };

  return {
    group,
    obstacleCount: obstacles.length,
    shardCount: bodies.length,
    obstacles: obstacleInfos,
    shards: shardStates,
    update,
    reset,
  };
}
