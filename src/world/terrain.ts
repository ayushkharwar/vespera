// Procedural heightfield: polar grid centred on the tarn, 4 m rings near the road, 16 m+ far.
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

function naturalHill(x: number, z: number, q: number): number {
  const outDist = Math.max(0, q - 1) * 125;
  const ridge = ridgedFbm(x * 0.0042 + 11.3, z * 0.0042 - 7.7);
  const detail = fbm(x * 0.018 + 3.1, z * 0.018 + 9.2, 4);
  const rise = smoothstepRange(6, 90, outDist) * 11 + smoothstepRange(70, 430, outDist) * 86 * (0.32 + 0.68 * ridge);
  const base = 1.05 + rise + smoothstepRange(4, 40, outDist) * (detail * 4.2 - 1.4);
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
  const columns = 288;
  const radii: number[] = [];
  for (let r = 0; r <= 112; r += 16) radii.push(r);
  for (let r = 116; r <= 268; r += 4) radii.push(r);
  let r = 268;
  while (r < 950) {
    r += 10 + 0.05 * (r - 268);
    radii.push(r);
  }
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
      // Colour: basalt ground, wet shore band, tussock tint, distant snow.
      const q = tarnQ(x, z);
      const n = fbm(x * 0.03 + 2.2, z * 0.03 - 5.4, 3);
      const n2 = valueNoise(x * 0.11, z * 0.11);
      let cr = 0.064 + n * 0.02 + n2 * 0.008;
      let cg = 0.066 + n * 0.019 + n2 * 0.008;
      let cb = 0.074 + n * 0.02 + n2 * 0.009;
      // Olive tussock patches on low ground away from the water.
      const veg = smoothstepRange(0.05, 0.35, fbm(x * 0.022 - 8.1, z * 0.022 + 4.3, 3)) * (1 - smoothstepRange(12, 26, h)) * smoothstepRange(1.04, 1.12, q);
      cr = lerp(cr, 0.085, veg * 0.55);
      cg = lerp(cg, 0.082, veg * 0.55);
      cb = lerp(cb, 0.052, veg * 0.55);
      // Wet dark band at the waterline.
      const wet = (1 - smoothstepRange(1.0, 1.05, q)) + (1 - smoothstepRange(-0.2, 0.25, h));
      const wetClamped = clamp(wet, 0, 1);
      cr = lerp(cr, 0.024, wetClamped * 0.8);
      cg = lerp(cg, 0.027, wetClamped * 0.8);
      cb = lerp(cb, 0.032, wetClamped * 0.8);
      // Snow rim.
      const snow = smoothstepRange(52, 78, h + n * 9);
      const sa = snow * (0.75 + 0.25 * (n2 * 0.5 + 0.5));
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
