// Shared road/off-road drivability and ground-height queries for the vehicle sim.
import type { NearestRoute } from '../route/route';
import { ROAD_WIDTH, TARN, sliceRoute, tarnQ } from '../route/slice';
import { terrainHeight } from './terrain';

export const MAX_ROAM_RADIUS = 900;
export const ROAD_DRIVE_HALF_WIDTH = ROAD_WIDTH / 2 + 0.15;
export const MIN_LAND_HEIGHT = 0.015;
export const OFF_ROAD_TRACTION_SCALE = 0.62;
export const OFF_ROAD_DRAG_SCALE = 1.5;
export const OFF_ROAD_ROLLING_RESISTANCE = 620;
export const OFF_ROAD_BRAKE_SCALE = 0.72;

export interface DriveSurface {
  /** Nearest route station in metres. */
  s: number;
  /** Planar distance to the route centreline. */
  d: number;
  /** Route centreline height at s. */
  routeY: number;
  /** Surface height used by the car (road ribbon base or terrain). */
  height: number;
  onRoad: boolean;
  drivable: boolean;
}

const nearestScratch: NearestRoute = { d: 0, s: 0, y: 0, index: 0 };
const defaultOut: DriveSurface = { s: 0, d: 0, routeY: 0, height: 0, onRoad: true, drivable: true };

/** Allocation-free surface query. Uses module scratch when `out` is omitted. */
export function sampleDriveSurface(x: number, z: number, out: DriveSurface = defaultOut): DriveSurface {
  const near = sliceRoute.nearest(x, z, nearestScratch);
  const q = tarnQ(x, z);
  const radius = Math.hypot(x - TARN.x, z - TARN.z);
  const onRoad = near.d <= ROAD_DRIVE_HALF_WIDTH;
  const terrainH = terrainHeight(x, z);
  const drivable = onRoad || (q >= 1 && radius <= MAX_ROAM_RADIUS && terrainH > MIN_LAND_HEIGHT);
  out.s = near.s;
  out.d = near.d;
  out.routeY = near.y;
  out.height = onRoad ? near.y : terrainH;
  out.onRoad = onRoad;
  out.drivable = drivable;
  return out;
}

/** Ground height at any world x/z, using the route surface on the road corridor. */
export function surfaceHeightAt(x: number, z: number): number {
  return sampleDriveSurface(x, z, defaultOut).height;
}
