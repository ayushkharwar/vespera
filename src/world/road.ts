// Road ribbon with lane markings, causeway kerbs and piers.
import { BoxGeometry, BufferGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, type Material } from 'three/webgpu';
import type { StationPose } from '../route/route';
import {
  CAUSEWAY_WATER_END,
  CAUSEWAY_WATER_START,
  ROAD_WIDTH,
  SLICE_LENGTH,
  sliceRoute,
} from '../route/slice';

export interface RoadMaterials {
  asphalt: Material;
  lanePaint: Material;
  concrete: Material;
}

const poseA: StationPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, altitude: 0, coast: 0, water: 0, snow: 0, forest: 0, rock: 0 };

interface RibbonOptions {
  /** Centre offset from the route centreline (metres, + = right). */
  offset: number;
  halfWidth: number;
  yLift: number;
  /** Station ranges, each sampled every `step` metres. */
  ranges: Array<[number, number]>;
  step?: number;
}

function buildRibbon(opts: RibbonOptions): BufferGeometry {
  const step = opts.step ?? 2;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  let base = 0;
  for (const [from, to] of opts.ranges) {
    const segs = Math.max(1, Math.ceil((to - from) / step));
    for (let i = 0; i <= segs; i++) {
      const s = from + ((to - from) * i) / segs;
      const p = sliceRoute.stationPose(s, poseA);
      const rx = Math.cos(p.yaw);
      const rz = -Math.sin(p.yaw);
      const offL = opts.offset - opts.halfWidth;
      const offR = opts.offset + opts.halfWidth;
      positions.push(p.x + rx * offL, p.y + opts.yLift, p.z + rz * offL);
      positions.push(p.x + rx * offR, p.y + opts.yLift, p.z + rz * offR);
      // u across the ribbon width (0 = left, 1 = right), v along the route station in metres.
      uvs.push(0, s, 1, s);
    }
    for (let i = 0; i < segs; i++) {
      const l0 = base + i * 2;
      const r0 = l0 + 1;
      const l1 = l0 + 2;
      const r1 = l0 + 3;
      indices.push(l0, r0, l1, r0, r1, l1);
    }
    base += (segs + 1) * 2;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function makeRibbon(name: string, opts: RibbonOptions, material: Material, shadows = false): Mesh {
  const mesh = new Mesh(buildRibbon(opts), material);
  mesh.name = name;
  mesh.receiveShadow = shadows;
  mesh.castShadow = false;
  return mesh;
}

function buildKerb(side: -1 | 1, material: Material): Mesh {
  const s0 = CAUSEWAY_WATER_START;
  const s1 = CAUSEWAY_WATER_END;
  const segs = Math.ceil((s1 - s0) / 2);
  const inner = 3.65;
  const outer = 3.98;
  const top = 0.4;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= segs; i++) {
    const s = s0 + ((s1 - s0) * i) / segs;
    const p = sliceRoute.stationPose(s, poseA);
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    const y0 = p.y + 0.015;
    const y1 = p.y + top;
    const oIn = side * inner;
    const oOut = side * outer;
    // 4 vertices: inner-bottom, inner-top, outer-top, outer-bottom
    positions.push(p.x + rx * oIn, y0, p.z + rz * oIn);
    positions.push(p.x + rx * oIn, y1, p.z + rz * oIn);
    positions.push(p.x + rx * oOut, y1, p.z + rz * oOut);
    positions.push(p.x + rx * oOut, y0, p.z + rz * oOut);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 4;
    const b = a + 4;
    const quad = (p0: number, p1: number, p2: number, p3: number) => indices.push(p0, p1, p2, p0, p2, p3);
    quad(a, b, b + 1, a + 1); // inner face
    quad(a + 1, b + 1, b + 2, a + 2); // top face
    quad(a + 2, b + 2, b + 3, a + 3); // outer face
    quad(a + 3, b + 3, b, a); // bottom face
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  const mesh = new Mesh(geo, material);
  mesh.name = side < 0 ? 'CausewayKerbLeft' : 'CausewayKerbRight';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function buildPiers(material: Material): Group {
  const group = new Group();
  group.name = 'CausewayPiers';
  const start = CAUSEWAY_WATER_START + 14;
  const end = CAUSEWAY_WATER_END - 14;
  const bays = 12;
  for (let i = 0; i <= bays; i++) {
    const s = start + ((end - start) * i) / bays;
    const p = sliceRoute.stationPose(s, poseA);
    const col = new Mesh(new BoxGeometry(2.6, 7.0, 1.0), material);
    col.name = 'PierColumn';
    col.position.set(p.x, p.y - 0.22 - 3.5, p.z);
    col.rotation.y = p.yaw;
    col.receiveShadow = true;
    group.add(col);
    const head = new Mesh(new BoxGeometry(6.6, 0.34, 1.5), material);
    head.name = 'PierCrossHead';
    head.position.set(p.x, p.y - 0.36, p.z);
    head.rotation.y = p.yaw;
    head.receiveShadow = true;
    group.add(head);
  }
  return group;
}

export interface RoadResult {
  group: Group;
  mesh: Mesh;
  dashes: number;
  piers: number;
}

export function buildRoad(mats: RoadMaterials): RoadResult {
  const group = new Group();
  group.name = 'Road';
  const half = ROAD_WIDTH / 2;

  const road = makeRibbon('RoadRibbon', { offset: 0, halfWidth: half, yLift: 0.022, ranges: [[0, SLICE_LENGTH]], step: 2 }, mats.asphalt, true);
  group.add(road);

  // Solid edge lines.
  const edgeL = makeRibbon('EdgeLineLeft', { offset: -3.3, halfWidth: 0.06, yLift: 0.04, ranges: [[0, SLICE_LENGTH]], step: 2 }, mats.lanePaint);
  const edgeR = makeRibbon('EdgeLineRight', { offset: 3.3, halfWidth: 0.06, yLift: 0.04, ranges: [[0, SLICE_LENGTH]], step: 2 }, mats.lanePaint);
  group.add(edgeL, edgeR);

  // Centre dashed lane divider: 3 m paint, 5 m gap.
  const dashRanges: Array<[number, number]> = [];
  for (let s = 2; s < SLICE_LENGTH - 3; s += 8) dashRanges.push([s, s + 3]);
  const dashes = makeRibbon('CentreDashes', { offset: 0, halfWidth: 0.065, yLift: 0.042, ranges: dashRanges, step: 1 }, mats.lanePaint);
  group.add(dashes);

  const concrete = mats.concrete as Material & { side?: number };
  concrete.side = DoubleSide;
  group.add(buildKerb(-1, concrete), buildKerb(1, concrete));
  const piers = buildPiers(concrete);
  group.add(piers);

  return { group, mesh: road, dashes: dashRanges.length, piers: piers.children.length / 2 };
}
