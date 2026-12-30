// Procedural heightfield: polar grid centred on the tarn, 2 m rings near the road, 16 m+ far.
import { BufferGeometry, Float32BufferAttribute, Mesh, Uint32BufferAttribute, type Material } from 'three/webgpu';
import type { NearestRoute } from '../route/route';
import {
  SLICE_LENGTH,
  TARN,
  roadBenchWeight,
  sliceRoute,
  smoothstepRange,
  tarnQ,
} from '../route/slice';

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

// ---------------------------------------------------------------- deterministic noise

function hash2(ix: number, iz: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ 0x5bd1e995;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function valueNoise(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return lerp(lerp(a, b, ux), lerp(c, d, ux), uz) * 2 - 1;
}

export function fbm(x: number, z: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoise(x * freq + o * 17.3, z * freq - o * 9.1) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

export function ridgedFbm(x: number, z: number, octaves = 5): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let weight = 1;
  let norm = 0;
  for (let o = 0; o < octaves; o++) {
    let n = 1 - Math.abs(valueNoise(x * freq + o * 23.7, z * freq + o * 13.1));
    n *= n;
    n *= weight;
    weight = clamp(n * 1.9, 0, 1);
    sum += n * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

// ---------------------------------------------------------------- height field

const scratchNear: NearestRoute = { d: 0, s: 0, y: 0, index: 0 };

/** Soft basalt stratus shelf: flat treads connected by smooth risers. */
function terraceHeight(h: number, step: number, treadLo: number, treadHi: number): number {
  const q = h / step;
  const i = Math.floor(q);
  const f = q - i;
  return (i + smoothstepRange(treadLo, treadHi, f)) * step;
}

function naturalHill(x: number, z: number, q: number): number {
  const outDist = Math.max(0, q - 1) * 125;
  // Layered ridged relief: macro caldera ridge, mid buttresses and fine crinkled rock.
  const macro = ridgedFbm(x * 0.0042 + 11.3, z * 0.0042 - 7.7, 5);
  const mid = ridgedFbm(x * 0.0115 - 4.7, z * 0.0115 + 8.9, 4);
  const fine = ridgedFbm(x * 0.031 + 2.4, z * 0.031 - 6.1, 3);
  const detail = fbm(x * 0.018 + 3.1, z * 0.018 + 9.2, 4);
  const crag = fbm(x * 0.061 - 5.3, z * 0.061 + 1.7, 3);

  // Low shore shelf and tussock flats between the waterline and the road.
  const shelfT = smoothstepRange(3, 46, outDist);
  const shelf = shelfT * (2.2 + (detail * 0.5 + 0.5) * 3.4 + macro * 2.0);

  // Inner caldera wall: steep ridged basalt ramps just beyond the shore road.
  const wallT = smoothstepRange(58, 245, outDist);
  const wallShape = 0.34 + 0.66 * (macro * 0.62 + mid * 0.38);
  const wall = wallT * (46 + 54 * wallShape);

  // Distant snow rim, displaced by the macro ridge so the skyline varies around the basin.
  const rimT = smoothstepRange(190, 590, outDist + (macro - 0.5) * 110);
  const rimShape = 0.22 + 0.78 * (macro * 0.42 + mid * 0.36 + fine * 0.22);
  const rim = rimT * (54 + 92 * rimShape);

  // Mid-frequency erosion and crags grow as the ground pulls away from the shore.
  const rugged = smoothstepRange(24, 120, outDist);
  const crags = rugged * (detail * 3.0 + crag * 2.2 + (fine - 0.5) * 3.0 * smoothstepRange(80, 300, outDist));

  let base = 1.2 + shelf + wall + rim + crags * (0.55 + 0.45 * wallT);

  // Basalt strata shelves: varied ledges cut across the caldera walls and rim.
  const shelfFade = smoothstepRange(30, 100, outDist);
  if (shelfFade > 0.001) {
    const warp1 = fbm(x * 0.0078 + 7.4, z * 0.0078 - 3.8, 2) * 2.9;
    const shelfStrength = (0.34 + 0.34 * smoothstepRange(-0.25, 0.35, mid)) * shelfFade;
    const stepped1 = terraceHeight(base + warp1, 7.0, 0.3, 0.72) - warp1;
    base = lerp(base, stepped1, shelfStrength);

    const warp2 = fbm(x * 0.017 - 9.6, z * 0.017 + 4.2, 2) * 1.15;
    const stepped2 = terraceHeight(base + warp2, 2.7, 0.32, 0.7) - warp2;
    const fineFade = shelfFade * (0.4 + 0.6 * (1 - smoothstepRange(450, 800, outDist)));
    base = lerp(base, stepped2, 0.22 * fineFade);
  }

  return Math.max(0.02, base) * smoothstepRange(1.0, 1.035, q);
}

/** Terrain height in metres (water level is y = 0). Allocation-free. */
export function terrainHeight(x: number, z: number): number {
  const q = tarnQ(x, z);
  let h: number;
  if (q < 1) {
    const depth = Math.pow(clamp(1 - q, 0, 1), 0.72);
    h = -0.35 - 5.2 * depth;
  } else {
    h = naturalHill(x, z, q);
  }
  // Bench only where the road is on land and not inside the tarn basin, so the
  // causeway abutments get a carved approach without filling the water side.
  const near = sliceRoute.nearest(x, z, scratchNear);
  const bw = roadBenchWeight(near.s) * smoothstepRange(0.965, 1.03, q);
  if (bw > 0.0001) {
    const w = bw * (1 - smoothstepRange(4.3, 12.5, near.d));
    if (w > 0) h += (near.y - 0.07 - h) * w;
  }
  return h;
}

/** Terrain normal (finite differences) written into `out`. */
export function terrainNormal(x: number, z: number, out: { x: number; y: number; z: number }, eps = 1.0): void {
  const hx = terrainHeight(x + eps, z) - terrainHeight(x - eps, z);
  const hz = terrainHeight(x, z + eps) - terrainHeight(x, z - eps);
  const nx = -hx;
  const ny = 2 * eps;
  const nz = -hz;
  const l = Math.hypot(nx, ny, nz);
  out.x = nx / l;
  out.y = ny / l;
  out.z = nz / l;
}

// ---------------------------------------------------------------- mesh

export interface TerrainResult {
  mesh: Mesh;
  vertexCount: number;
  triangleCount: number;
  radii: number[];
}

export function buildTerrain(material: Material): TerrainResult {
  const columns = 384;
  const radii: number[] = [];
  for (let r = 0; r <= 96; r += 16) radii.push(r);
  for (let r = 100; r <= 148; r += 6) radii.push(r);
  // 2 m rings over the shore road and causeway abutment band (r = 150 .. 234 m).
  for (let r = 150; r <= 234; r += 2) radii.push(r);
  for (let r = 240; r <= 280; r += 5) radii.push(r);
  for (let r = 290; r <= 400; r += 10) radii.push(r);
  for (let r = 416; r <= 608; r += 16) radii.push(r);
  for (let r = 636; r <= 948; r += 24) radii.push(r);
  const rows = radii.length;
  const positions = new Float32Array(rows * columns * 3);
  const colors = new Float32Array(rows * columns * 3);
  const cosT = new Float64Array(columns);
  const sinT = new Float64Array(columns);
  for (let c = 0; c < columns; c++) {
    const t = (c / columns) * Math.PI * 2;
    cosT[c] = Math.cos(t);
    sinT[c] = Math.sin(t);
  }
  const snowA: [number, number, number] = [0.72, 0.76, 0.84];
  const snowB: [number, number, number] = [0.9, 0.93, 0.97];
  let p = 0;
  for (let i = 0; i < rows; i++) {
    const rr = radii[i];
    for (let c = 0; c < columns; c++) {
      const x = TARN.x + rr * cosT[c];
      const z = TARN.z + rr * sinT[c];
      const h = terrainHeight(x, z);
      positions[p] = x;
      positions[p + 1] = h;
      positions[p + 2] = z;
      // Colour: dark basalt with strata bands, wet shore band, tussock tint, distant snow.
      const q = tarnQ(x, z);
      const n = fbm(x * 0.03 + 2.2, z * 0.03 - 5.4, 3);
      const n2 = valueNoise(x * 0.11, z * 0.11);
      const band = fbm(x * 0.14 + h * 0.18, z * 0.14 - h * 0.11, 2);
      const strata = Math.sin(h * 0.62 + n * 4.2);
      let cr = 0.062 + n * 0.021 + n2 * 0.008 + strata * 0.006;
      let cg = 0.065 + n * 0.02 + n2 * 0.008 + strata * 0.005;
      let cb = 0.073 + n * 0.022 + n2 * 0.01 + band * 0.01;
      // Oxidized basalt bands break up the caldera walls between rock shelves.
      const wallTone = smoothstepRange(5, 20, h) * (1 - smoothstepRange(46, 72, h));
      const oxidize = wallTone * smoothstepRange(-0.1, 0.4, band);
      cr = lerp(cr, 0.105, oxidize * 0.28);
      cg = lerp(cg, 0.082, oxidize * 0.22);
      cb = lerp(cb, 0.065, oxidize * 0.18);
      // Dark strata breaks read as recessed shadow lines on the shelves.
      const darkBand = smoothstepRange(0.55, 0.95, Math.abs(strata)) * smoothstepRange(6, 20, h) * 0.22;
      cr *= 1 - darkBand;
      cg *= 1 - darkBand;
      cb *= 1 - darkBand;
      // Olive tussock patches on low ground away from the water.
      const veg = smoothstepRange(0.02, 0.34, fbm(x * 0.022 - 8.1, z * 0.022 + 4.3, 3)) * (1 - smoothstepRange(10, 26, h)) * smoothstepRange(1.04, 1.12, q);
      cr = lerp(cr, 0.085, veg * 0.58);
      cg = lerp(cg, 0.084, veg * 0.58);
      cb = lerp(cb, 0.052, veg * 0.58);
      // Wet dark band at the waterline.
      const wet = (1 - smoothstepRange(1.0, 1.05, q)) + (1 - smoothstepRange(-0.2, 0.25, h));
      const wetClamped = clamp(wet, 0, 1);
      cr = lerp(cr, 0.024, wetClamped * 0.8);
      cg = lerp(cg, 0.027, wetClamped * 0.8);
      cb = lerp(cb, 0.032, wetClamped * 0.8);
      // Snow rim.
      const snow = smoothstepRange(50, 78, h + n * 8 + band * 2);
      const sa = snow * (0.72 + 0.28 * (n2 * 0.5 + 0.5));
      cr = lerp(cr, lerp(snowA[0], snowB[0], sa), snow);
      cg = lerp(cg, lerp(snowA[1], snowB[1], sa), snow);
      cb = lerp(cb, lerp(snowA[2], snowB[2], sa), snow);
      colors[p] = cr;
      colors[p + 1] = cg;
      colors[p + 2] = cb;
      p += 3;
    }
  }
  const indices = new Uint32Array((rows - 1) * columns * 6);
  let ii = 0;
  for (let i = 0; i < rows - 1; i++) {
    for (let c = 0; c < columns; c++) {
      const c1 = (c + 1) % columns;
      const a = i * columns + c;
      const b = (i + 1) * columns + c;
      const cc = i * columns + c1;
      const d = (i + 1) * columns + c1;
      indices[ii++] = a;
      indices[ii++] = cc;
      indices[ii++] = b;
      indices[ii++] = b;
      indices[ii++] = cc;
      indices[ii++] = d;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(new Uint32BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const mesh = new Mesh(geometry, material);
  mesh.name = 'Terrain';
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  return { mesh, vertexCount: rows * columns, triangleCount: (rows - 1) * columns * 2, radii };
}

/** Distance from a point to the nearest point of the route slice (metres). */
export function distanceToRoute(x: number, z: number): number {
  return sliceRoute.nearest(x, z, scratchNear).d;
}

export { SLICE_LENGTH };
