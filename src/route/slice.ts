// Vespera slice: station 0..1000 m, caldera tarn shore to basalt causeway and back.
import { Route, type PolylinePoint, type StationPose } from './route';

export const SLICE_LENGTH = 1000;
export const CAUSEWAY_Y = 2.6;
export const WATER_LEVEL = 0;
export const ROAD_WIDTH = 7.3;
export const LANE_OFFSET = 1.1;

/** Tarn ellipse (normalised radius q = 1 at the waterline). */
export const TARN = { x: 0, z: 0, rx: 150, rz: 95, y: WATER_LEVEL };

/** Uniform sun direction (from the scene toward the sun), mid-afternoon over the tarn. */
export const SUN_DIRECTION = { x: -0.42, y: 0.62, z: 0.66 };

export function smoothstepRange(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/*
 * Slice centreline, built from analytic primitives (raw metres, scaled to 1000 m by Route):
 *   ellipse shore arc around the tarn -> 90 degree fillet -> straight causeway ->
 *   90 degree fillet -> cubic connector back to the shore arc start.
 * Every joint is tangent-continuous, so route curvature stays below 1/38 m.
 */
const GEO = {
  a: 206,
  b: 116,
  R1: 52,
  R2: 46,
  phi: (-143 * Math.PI) / 180,
  ZC: 12,
  WX: -184,
  d1: 42,
  d2: 42,
};

function buildCentreline(): { points: PolylinePoint[]; eastIdx: number; westIdx: number } {
  const { a, b, R1, R2, phi, ZC, WX, d1, d2 } = GEO;
  const cz = ZC - R1;
  const pts: PolylinePoint[] = [];
  const push = (x: number, z: number) => pts.push({ x, z });

  // 1. Ellipse shore arc from the start point to the east tangent point.
  const arcSpeed = (t: number) => Math.hypot(a * Math.sin(t), b * Math.cos(t));
  push(a * Math.cos(phi), cz + b * Math.sin(phi));
  for (let t = phi; t < 0; ) {
    t = Math.min(0, t + 1.5 / arcSpeed(t));
    push(a * Math.cos(t), cz + b * Math.sin(t));
  }

  // 2. East fillet onto the causeway (heading turns from +Z to -X).
  for (let i = 1; i <= 60; i++) {
    const al = (i / 60) * (Math.PI / 2);
    push(a - R1 + R1 * Math.cos(al), cz + R1 * Math.sin(al));
  }
  const eastIdx = pts.length - 1;

  // 3. Causeway straight.
  const ex = a - R1;
  const nStraight = Math.max(2, Math.round(Math.abs(ex - WX) / 1.5));
  for (let i = 1; i <= nStraight; i++) push(ex + ((WX - ex) * i) / nStraight, ZC);
  const westIdx = pts.length - 1;

  // 4. West fillet (heading turns from -X to -Z).
  const cz2 = ZC - R2;
  const fillet2 = (be: number): PolylinePoint => ({
    x: WX + R2 * Math.cos(be),
    z: cz2 + R2 * Math.sin(be),
  });
  const nFillet2 = Math.round((R2 * Math.PI) / 2 / 1.5);
  for (let i = 1; i <= nFillet2; i++) {
    const q = fillet2(Math.PI / 2 + (i / nFillet2) * (Math.PI / 2));
    push(q.x, q.z);
  }

  // 5. Cubic connector from the west fillet exit to the start point (matching tangents).
  const p0 = fillet2(Math.PI);
  const p1 = { x: p0.x, z: p0.z - d1 };
  const p3 = { x: a * Math.cos(phi), z: cz + b * Math.sin(phi) };
  const tx = -a * Math.sin(phi);
  const tz = b * Math.cos(phi);
  const tl = Math.hypot(tx, tz);
  const p2 = { x: p3.x - (tx / tl) * d2, z: p3.z - (tz / tl) * d2 };
  const nBez = Math.round(((Math.hypot(p3.x - p0.x, p3.z - p0.z) + d1 + d2) * 0.7) / 1.5);
  for (let i = 1; i < nBez; i++) {
    const t = i / nBez;
    const u = 1 - t;
    push(
      u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
      u * u * u * p0.z + 3 * u * u * t * p1.z + 3 * u * t * t * p2.z + t * t * t * p3.z,
    );
  }
  return { points: pts, eastIdx, westIdx };
}

const centreline = buildCentreline();

export const sliceRoute = Route.fromPolyline(centreline.points, SLICE_LENGTH, applyBiomeMasks, [
  centreline.eastIdx,
  centreline.westIdx,
]);

/** Causeway deck spans roughly s = 500 .. 850 m (measured on the finished route). */
export const CAUSEWAY_START = Math.round(sliceRoute.anchorS[0]);
export const CAUSEWAY_END = Math.round(sliceRoute.anchorS[1]);

sliceRoute.setElevation(roadElevation);

/**
 * Default spawn: the tarn shore at the east causeway head. Looking down the
 * causeway puts the water and the Huayra in the opening chase frame while the
 * full 1 km loop and the s=0 shore remains unchanged for tests and teleports.
 */
export const START_STATION = CAUSEWAY_START;

/** Road surface height above sea level at station s. */
export function roadElevation(s: number): number {
  const w = sliceRoute.wrap(s);
  // Long smooth embankment ramps keep road pitch gentle at both causeway ends.
  const onCauseway =
    smoothstepRange(CAUSEWAY_START - 100, CAUSEWAY_START - 10, w) *
    (1 - smoothstepRange(CAUSEWAY_END + 10, CAUSEWAY_END + 100, w));
  const shoreline = 1 - onCauseway;
  const phase = (w / SLICE_LENGTH) * Math.PI * 2;
  const hills = 1.6 + 0.95 * Math.sin(phase * 2 + 0.7) + 0.32 * Math.sin(phase * 3 + 2.1);
  return CAUSEWAY_Y + shoreline * hills;
}

/** 1 on the causeway deck, 0 on the shore road, smooth ramps at both ends. */
export function causewayMask(s: number): number {
  const w = sliceRoute.wrap(s);
  const CS = CAUSEWAY_START;
  const CE = CAUSEWAY_END;
  if (w >= CS - 30 && w <= CS) return smoothstepRange(CS - 30, CS - 6, w);
  if (w > CS && w < CE - 6) return 1;
  if (w >= CE - 6 && w <= CE + 30) return 1 - smoothstepRange(CE + 6, CE + 30, w);
  return 0;
}

/** Water span under the causeway deck (about 300 m across the tarn). */
export const CAUSEWAY_WATER_START = CAUSEWAY_START + 2;
export const CAUSEWAY_WATER_END = CAUSEWAY_START + 300;

/** 1 where the causeway deck is over the tarn, 0 elsewhere (short 6 m ramps at the abutments). */
export function causewayWaterMask(s: number): number {
  const w = sliceRoute.wrap(s);
  const CS = CAUSEWAY_WATER_START;
  const CE = CAUSEWAY_WATER_END;
  if (w <= CS || w >= CE) return 0;
  return smoothstepRange(CS, CS + 6, w) * (1 - smoothstepRange(CE - 6, CE, w));
}

/** Terrain road-bench weight: 1 on land road/abutments, 0 on the causeway over water. */
export function roadBenchWeight(s: number): number {
  return 1 - causewayWaterMask(s);
}


function bump(w: number, center: number, halfWidth: number): number {
  const d = sliceRoute.delta(center, w);
  if (Math.abs(d) >= halfWidth) return 0;
  const c = Math.cos((Math.PI * 0.5 * d) / halfWidth);
  return c * c;
}

/** Fills biome masks on a pose whose station is `s` (already wrapped). */
export function applyBiomeMasks(s: number, out: StationPose): void {
  out.coast = bump(s, 0, 170);
  out.water = causewayWaterMask(s);
  out.rock = causewayMask(s);
  out.forest = 0.35 * bump(s, CAUSEWAY_START - 95, 90);
  out.snow = 0;
}

/** Normalised radius of the tarn ellipse: < 1 inside the water basin. */
export function tarnQ(x: number, z: number): number {
  const dx = (x - TARN.x) / TARN.rx;
  const dz = (z - TARN.z) / TARN.rz;
  return Math.sqrt(dx * dx + dz * dz);
}
