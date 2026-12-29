// Closed, arc-length parameterised route. Coordinates: Y up, metres, forward -Z.

export interface StationPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  altitude: number;
  coast: number;
  water: number;
  snow: number;
  forest: number;
  rock: number;
}

export interface NearestRoute {
  d: number;
  s: number;
  y: number;
  index: number;
}

export type MaskFn = (s: number, out: StationPose) => void;

export interface RouteControlPoint {
  x: number;
  z: number;
  y: number;
}

export interface PolylinePoint {
  x: number;
  z: number;
}

const DENSE_PER_SEGMENT = 240;
const TABLE_SIZE = 2000;
const COARSE_STEP = 4;

function wrapAngle(a: number): number {
  if (a > Math.PI) a -= Math.PI * 2;
  else if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function catmull(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

export class Route {
  length!: number;
  n!: number;
  xs!: Float64Array;
  ys!: Float64Array;
  zs!: Float64Array;
  /** Raw heading per table entry, in (-pi, pi]. */
  yaws!: Float64Array;
  /** Periodic heading residual: psi(s) = yaw(s) - winding * 2pi * s / L. */
  psis!: Float64Array;
  pitches!: Float64Array;
  curvatures!: Float64Array;
  /** Total heading change per lap in turns (normally -1 or +1). */
  winding!: number;
  /** Unscaled planar length of the source polyline/spline. */
  rawLength!: number;
  /** Station of each requested anchor point. */
  anchorS!: number[];

  private coarseIdx!: Int32Array;
  private maskFn: MaskFn | null = null;

  /**
   * Builds a closed route through control points using a periodic Catmull-Rom spline,
   * scaled so one lap is exactly `length` metres.
   */
  constructor(control: RouteControlPoint[], length: number, maskFn: MaskFn | null = null) {
    const count = control.length;
    const dx: number[] = [];
    const dz: number[] = [];
    const dy: number[] = [];
    const anchors: number[] = [];
    for (let i = 0; i < count; i++) {
      const p0 = control[(i - 1 + count) % count];
      const p1 = control[i];
      const p2 = control[(i + 1) % count];
      const p3 = control[(i + 2) % count];
      anchors.push(dx.length);
      for (let k = 0; k < DENSE_PER_SEGMENT; k++) {
        const t = k / DENSE_PER_SEGMENT;
        dx.push(catmull(p0.x, p1.x, p2.x, p3.x, t));
        dz.push(catmull(p0.z, p1.z, p2.z, p3.z, t));
        dy.push(catmull(p0.y, p1.y, p2.y, p3.y, t));
      }
    }
    this.build(dx, dz, dy, anchors, length, maskFn);
  }

  /** Builds a closed route through an already dense polyline (no spline smoothing). */
  static fromPolyline(
    points: PolylinePoint[],
    length: number,
    maskFn: MaskFn | null = null,
    anchorIndices: number[] = [],
  ): Route {
    const dx = points.map((p) => p.x);
    const dz = points.map((p) => p.z);
    const dy = new Array<number>(points.length).fill(0);
    const route = Object.create(Route.prototype) as Route;
    route.build(dx, dz, dy, anchorIndices, length, maskFn);
    return route;
  }

  private build(
    dx: number[],
    dz: number[],
    dy: number[],
    anchors: number[],
    length: number,
    maskFn: MaskFn | null,
  ): void {
    this.maskFn = maskFn;
    this.length = length;
    const denseCount = dx.length;
    const cum = new Float64Array(denseCount + 1);
    for (let i = 0; i < denseCount; i++) {
      const j = (i + 1) % denseCount;
      cum[i + 1] = cum[i] + Math.hypot(dx[j] - dx[i], dz[j] - dz[i]);
    }
    const rawLength = cum[denseCount];
    this.rawLength = rawLength;
    const scale = length / rawLength;
    for (let i = 0; i <= denseCount; i++) cum[i] *= scale;

    // Uniform arc-length resample into the lookup table.
    const n = TABLE_SIZE;
    this.n = n;
    this.xs = new Float64Array(n);
    this.ys = new Float64Array(n);
    this.zs = new Float64Array(n);
    let seg = 0;
    for (let i = 0; i < n; i++) {
      const s = (i / n) * length;
      while (seg < denseCount - 1 && cum[seg + 1] < s) seg++;
      const span = cum[seg + 1] - cum[seg];
      const f = span > 1e-9 ? (s - cum[seg]) / span : 0;
      const a = seg;
      const b = (seg + 1) % denseCount;
      this.xs[i] = dx[a] + (dx[b] - dx[a]) * f;
      this.zs[i] = dz[a] + (dz[b] - dz[a]) * f;
      this.ys[i] = dy[a] + (dy[b] - dy[a]) * f;
    }
    this.anchorS = anchors.map((a) => cum[a]);

    // Heading: psi = yaw - winding * 2pi * s/L is continuous around the lap.
    this.yaws = new Float64Array(n);
    this.psis = new Float64Array(n);
    this.pitches = new Float64Array(n);
    this.curvatures = new Float64Array(n);
    let windingSum = 0;
    for (let i = 0; i < n; i++) {
      const a = this.idx(i - 1);
      const b = this.idx(i + 1);
      this.yaws[i] = Math.atan2(-(this.xs[b] - this.xs[a]), -(this.zs[b] - this.zs[a]));
    }
    for (let i = 0; i < n; i++) windingSum += wrapAngle(this.yaws[(i + 1) % n] - this.yaws[i]);
    const winding = Math.round(windingSum / (Math.PI * 2));
    this.winding = winding;
    for (let i = 0; i < n; i++) {
      this.psis[i] = wrapAngle(this.yaws[i] - (winding * Math.PI * 2 * i) / n);
    }
    const step = length / n;
    for (let i = 0; i < n; i++) {
      const a = this.idx(i - 1);
      const b = this.idx(i + 1);
      const tx = this.xs[b] - this.xs[a];
      const tz = this.zs[b] - this.zs[a];
      this.pitches[i] = Math.atan2(this.ys[b] - this.ys[a], Math.hypot(tx, tz));
    }
    const span = Math.max(1, Math.round(1.5 / step));
    for (let i = 0; i < n; i++) {
      const dPsi = wrapAngle(this.psis[(i + span) % n] - this.psis[(i - span + n) % n]);
      const dTheta = dPsi + (winding * Math.PI * 2 * 2 * span) / n;
      this.curvatures[i] = dTheta / (2 * span * step);
    }

    this.coarseIdx = new Int32Array(Math.floor(n / COARSE_STEP));
    for (let c = 0; c < this.coarseIdx.length; c++) this.coarseIdx[c] = c * COARSE_STEP;
  }

  /** Replaces the y profile with an analytic function of station and rebuilds pitch. */
  setElevation(fn: (s: number) => number): void {
    const n = this.n;
    for (let i = 0; i < n; i++) this.ys[i] = fn((i / n) * this.length);
    for (let i = 0; i < n; i++) {
      const a = this.idx(i - 1);
      const b = this.idx(i + 1);
      const tx = this.xs[b] - this.xs[a];
      const tz = this.zs[b] - this.zs[a];
      this.pitches[i] = Math.atan2(this.ys[b] - this.ys[a], Math.hypot(tx, tz));
    }
  }

  idx(i: number): number {
    const n = this.n;
    return ((i % n) + n) % n;
  }

  wrap(s: number): number {
    const l = this.length;
    let w = s % l;
    if (w < 0) w += l;
    return w;
  }

  /** Shortest signed station delta from a to b on the wrapped loop. */
  delta(a: number, b: number): number {
    const l = this.length;
    let d = (b - a) % l;
    if (d > l / 2) d -= l;
    if (d < -l / 2) d += l;
    return d;
  }

  private interp(arr: Float64Array, s: number): number {
    const w = this.wrap(s);
    const f = (w / this.length) * this.n;
    const i0 = Math.floor(f) % this.n;
    const i1 = (i0 + 1) % this.n;
    const t = f - Math.floor(f);
    return arr[i0] + (arr[i1] - arr[i0]) * t;
  }

  curvatureAt(s: number): number {
    return this.interp(this.curvatures, s);
  }

  pitchAt(s: number): number {
    return this.interp(this.pitches, s);
  }

  /** Fills `out` (or allocates a new pose when omitted). */
  stationPose(s: number, out?: StationPose): StationPose {
    const w = this.wrap(s);
    const f = (w / this.length) * this.n;
    const i0 = Math.floor(f) % this.n;
    const i1 = (i0 + 1) % this.n;
    const t = f - Math.floor(f);
    const p = out ?? ({} as StationPose);
    p.x = this.xs[i0] + (this.xs[i1] - this.xs[i0]) * t;
    p.z = this.zs[i0] + (this.zs[i1] - this.zs[i0]) * t;
    p.y = this.ys[i0] + (this.ys[i1] - this.ys[i0]) * t;
    const psi = this.psis[i0] + wrapAngle(this.psis[i1] - this.psis[i0]) * t;
    p.yaw = psi + this.winding * Math.PI * 2 * (w / this.length);
    p.pitch = this.pitches[i0] + (this.pitches[i1] - this.pitches[i0]) * t;
    p.altitude = p.y;
    p.coast = 0;
    p.water = 0;
    p.snow = 0;
    p.forest = 0;
    p.rock = 0;
    if (this.maskFn) this.maskFn(w, p);
    return p;
  }

  /** Nearest point on the route centreline (planar distance). */
  nearest(x: number, z: number, out?: NearestRoute): NearestRoute {
    const res = out ?? ({ d: 0, s: 0, y: 0, index: 0 } as NearestRoute);
    const n = this.n;
    let best = 0;
    let bestD2 = Infinity;
    for (let c = 0; c < this.coarseIdx.length; c++) {
      const i = this.coarseIdx[c];
      const ddx = this.xs[i] - x;
      const ddz = this.zs[i] - z;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = i;
      }
    }
    let bestT = 0;
    let bestSeg = best;
    bestD2 = Infinity;
    for (let k = -COARSE_STEP; k <= COARSE_STEP; k++) {
      const i0 = this.idx(best + k);
      const i1 = this.idx(i0 + 1);
      const ax = this.xs[i0];
      const az = this.zs[i0];
      const bx = this.xs[i1] - ax;
      const bz = this.zs[i1] - az;
      const len2 = bx * bx + bz * bz;
      let t = len2 > 1e-12 ? ((x - ax) * bx + (z - az) * bz) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + bx * t - x;
      const pz = az + bz * t - z;
      const d2 = px * px + pz * pz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestSeg = i0;
        bestT = t;
      }
    }
    res.d = Math.sqrt(bestD2);
    res.index = bestSeg;
    res.s = this.wrap(((bestSeg + bestT) / n) * this.length);
    res.y = this.ys[bestSeg] + (this.ys[this.idx(bestSeg + 1)] - this.ys[bestSeg]) * bestT;
    return res;
  }
}
