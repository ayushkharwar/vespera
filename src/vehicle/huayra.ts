// Original procedural placeholder model of a Pagani Huayra Roadster (fan recreation).
// Fan-made, non-commercial. Not affiliated with Pagani. No official assets are used.
// Geometry only: materials come from the caller so the mesh can be swapped for a GLB later.
import {
  BoxGeometry,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LatheGeometry,
  Material,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
} from 'three';
import { HUAYRA } from './spec';

export interface CarMaterials {
  paint: Material;
  carbon: Material;
  glass: Material;
  chrome: Material;
  rubber: Material;
  rim: Material;
  brake: Material;
  interior: Material;
  lens: Material;
  lensRear?: Material;
  /** Optional forged caliper finish; the caliper falls back to `brake`. */
  caliper?: Material;
  /** Optional heat-tinted exhaust finish; the tips fall back to `chrome`. */
  exhaust?: Material;
}

export interface WheelRig {
  /** Steering pivot (rotation.y = steer angle). */
  steer: Object3D;
  /** Spin pivot (rotation.x = -wheel spin angle). */
  spin: Object3D;
  isFront: boolean;
  radius: number;
}

export interface HuayraModel {
  root: Group;
  /** Paint/carbon/glass/lights group; apply heave, dive and bank here so wheels stay on the road. */
  body: Group;
  /** Cabin group; follows the same body spring motion. */
  interior: Group;
  wheels: { FL: WheelRig; FR: WheelRig; RL: WheelRig; RR: WheelRig };
  materialSlots: CarMaterials;
  dimensions: typeof HUAYRA;
}

// ---------------------------------------------------------------- helpers

function mesh(parent: Object3D, name: string, geometry: BufferGeometry, material: Material, castShadow = true): Mesh {
  const m = new Mesh(geometry, material);
  m.name = name;
  m.castShadow = castShadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function box(
  parent: Object3D,
  name: string,
  size: [number, number, number],
  material: Material,
  pos: [number, number, number],
  rot: [number, number, number] = [0, 0, 0],
): Mesh {
  const m = mesh(parent, name, new BoxGeometry(size[0], size[1], size[2]), material);
  m.position.set(pos[0], pos[1], pos[2]);
  m.rotation.set(rot[0], rot[1], rot[2]);
  return m;
}

/** Cubic Hermite sample of a (z, value) table with finite-difference tangents. */
function profile(tbl: ReadonlyArray<readonly [number, number]>, z: number): number {
  const n = tbl.length;
  if (z <= tbl[0][0]) return tbl[0][1];
  if (z >= tbl[n - 1][0]) return tbl[n - 1][1];
  let i = 0;
  while (i < n - 2 && z > tbl[i + 1][0]) i++;
  const z0 = tbl[i][0];
  const z1 = tbl[i + 1][0];
  const v0 = tbl[i][1];
  const v1 = tbl[i + 1][1];
  const h = z1 - z0;
  const t = (z - z0) / h;
  const slope = (k: number): number => {
    if (k <= 0) return (tbl[1][1] - tbl[0][1]) / (tbl[1][0] - tbl[0][0]);
    if (k >= n - 1) return (tbl[n - 1][1] - tbl[n - 2][1]) / (tbl[n - 1][0] - tbl[n - 2][0]);
    return (tbl[k + 1][1] - tbl[k - 1][1]) / (tbl[k + 1][0] - tbl[k - 1][0]);
  };
  const m0 = slope(i) * h;
  const m1 = slope(i + 1) * h;
  const t2 = t * t;
  const t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * v0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * v1 + (t3 - t2) * m1;
}

const HALF_WIDTH: ReadonlyArray<readonly [number, number]> = [
  [-2.3125, 0.44], [-2.2, 0.64], [-2.05, 0.79], [-1.85, 0.89], [-1.6, 0.955], [-1.4, 0.99],
  [-1.15, 0.96], [-0.85, 0.9], [-0.55, 0.88], [-0.15, 0.9], [0.2, 0.95], [0.55, 1.0],
  [0.9, 1.018], [1.35, 1.018], [1.75, 1.0], [2.0, 0.94], [2.18, 0.82], [2.3125, 0.62],
];

const TOP_LINE: ReadonlyArray<readonly [number, number]> = [
  [-2.3125, 0.47], [-2.2, 0.52], [-2.05, 0.585], [-1.85, 0.66], [-1.6, 0.725], [-1.4, 0.76],
  [-1.15, 0.78], [-0.85, 0.775], [-0.55, 0.75], [-0.15, 0.742], [0.2, 0.765], [0.55, 0.825],
  [0.9, 0.86], [1.35, 0.875], [1.75, 0.855], [2.0, 0.815], [2.18, 0.765], [2.3125, 0.71],
];

const ARCH_FRONT = { axleZ: -HUAYRA.wheelbase / 2, radius: 0.365, halfSpan: 0.46, base: 0.16 };
const ARCH_REAR = { axleZ: HUAYRA.wheelbase / 2, radius: 0.405, halfSpan: 0.5, base: 0.16 };

function archHeight(z: number): number {
  let y = 0.16;
  for (const a of [ARCH_FRONT, ARCH_REAR]) {
    const dz = z - a.axleZ;
    if (Math.abs(dz) < a.halfSpan) {
      const peak = HUAYRA.rollingRadius + a.radius + (a === ARCH_REAR ? 0.045 : 0.0);
      const top = a.base + (peak - a.base) * Math.sqrt(1 - (dz / a.halfSpan) * (dz / a.halfSpan));
      if (top > y) y = top;
    }
  }
  return y;
}

/** Low wide teardrop hull with raised wheel arches, lofted along Z. */
function buildHullGeometry(): BufferGeometry {
  const zs: number[] = [];
  const zMin = -2.3125;
  const zMax = 2.3125;
  const rings = 72;
  for (let i = 0; i <= rings; i++) zs.push(zMin + ((zMax - zMin) * i) / rings);
  const ringPts: Array<Array<[number, number]>> = [];
  for (const z of zs) {
    const w = profile(HALF_WIDTH, z);
    const yT = profile(TOP_LINE, z);
    const yA = Math.min(archHeight(z), yT - 0.03);
    const yF = 0.13;
    const half: Array<[number, number]> = [
      [0, yF],
      [0.52 * w, yF],
      [0.8 * w, Math.max(yF, yA - 0.045)],
      [0.962 * w, yA],
      [w, yA + 0.42 * (yT - yA)],
      [0.986 * w, yT - 0.105],
      [0.93 * w, yT - 0.03],
      [0.7 * w, yT],
      [0.37 * w, yT + 0.012],
      [0, yT + 0.016],
    ];
    const ring: Array<[number, number]> = [...half];
    for (let k = half.length - 2; k >= 1; k--) ring.push([-half[k][0], half[k][1]]);
    ringPts.push(ring);
  }
  const ringLen = ringPts[0].length;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= rings; i++) {
    for (let k = 0; k < ringLen; k++) positions.push(ringPts[i][k][0], ringPts[i][k][1], zs[i]);
  }
  for (let i = 0; i < rings; i++) {
    for (let k = 0; k < ringLen; k++) {
      const k1 = (k + 1) % ringLen;
      const a = i * ringLen + k;
      const b = i * ringLen + k1;
      const c = (i + 1) * ringLen + k1;
      const d = (i + 1) * ringLen + k;
      indices.push(a, b, d, b, c, d);
    }
  }
  // End caps (nose and tail).
  const addCap = (ringIndex: number, flip: boolean) => {
    let cx = 0;
    let cy = 0;
    for (let k = 0; k < ringLen; k++) {
      cy += ringPts[ringIndex][k][1];
    }
    cy /= ringLen;
    const cIdx = positions.length / 3;
    positions.push(cx, cy, zs[ringIndex]);
    for (let k = 0; k < ringLen; k++) {
      const k1 = (k + 1) % ringLen;
      const a = ringIndex * ringLen + k;
      const b = ringIndex * ringLen + k1;
      if (flip) indices.push(cIdx, a, b);
      else indices.push(cIdx, b, a);
    }
  };
  addCap(0, false);
  addCap(rings, true);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildWindscreenGeometry(): BufferGeometry {
  // Raked, slightly bowed windscreen from the cowl to the header rail.
  const cols = 10;
  const rows = 5;
  const halfW = 0.66;
  const zBase = -0.74;
  const zTop = -0.3;
  const yBase = 0.775;
  const yTop = 1.065;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r <= rows; r++) {
    const v = r / rows;
    for (let c = 0; c <= cols; c++) {
      const u = c / cols * 2 - 1;
      const bow = (1 - u * u) * 0.11;
      const taper = 1 - 0.1 * v;
      positions.push(u * halfW * taper, yBase + (yTop - yBase) * v + bow * (1 - 0.35 * v), zBase + (zTop - zBase) * v + bow * 0.55);
    }
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const a = r * (cols + 1) + c;
      const b = a + 1;
      const d = a + cols + 1;
      const e = d + 1;
      indices.push(a, b, d, b, e, d);
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Cylinder helper with its axis baked along local X so TSL can use polar wheel coordinates. */
function cylinderX(radiusTop: number, radiusBottom: number, height: number, segments = 24, openEnded = false): CylinderGeometry {
  const geo = new CylinderGeometry(radiusTop, radiusBottom, height, segments, 1, openEnded);
  geo.rotateZ(Math.PI / 2);
  return geo;
}

/**
 * Revolves a [radius, outboard] profile around the wheel X axis.
 * The profile is ordered so LatheGeometry produces outward-facing normals on the +side face.
 */
function latheWheel(profile: ReadonlyArray<readonly [number, number]>, side: 1 | -1, segments = 36): LatheGeometry {
  const pts = profile
    .slice()
    .sort((a, b) => (a[1] - b[1]) * side)
    .map(([r, outboard]) => new Vector2(r, outboard * side));
  const geo = new LatheGeometry(pts, segments);
  geo.rotateZ(-Math.PI / 2);
  return geo;
}

/** Rounded tyre carcass: bead, bulging sidewall, shoulder and a flat tread band, axis along X. */
function buildTyreGeometry(radius: number, width: number, rimRadius: number): LatheGeometry {
  const half = width / 2;
  const bead = rimRadius * 0.97;
  const profile: Array<[number, number]> = [
    [bead, -half * 0.84],
    [bead + 0.012, -half * 0.94],
    [radius - 0.05, -half * 1.0],
    [radius - 0.026, -half * 0.985],
    [radius - 0.008, -half * 0.9],
    [radius, -half * 0.78],
    [radius, -half * 0.4],
    [radius, 0.0],
    [radius, half * 0.4],
    [radius, half * 0.78],
    [radius - 0.008, half * 0.9],
    [radius - 0.026, half * 0.985],
    [radius - 0.05, half * 1.0],
    [bead + 0.012, half * 0.94],
    [bead, half * 0.84],
  ];
  const geo = new LatheGeometry(profile.map(([r, axial]) => new Vector2(r, axial)), 44);
  geo.rotateZ(Math.PI / 2);
  return geo;
}

/** Forged rim barrel with a drop centre and a flared outer lip, axis along X. */
function buildRimGeometry(rimRadius: number, width: number, side: 1 | -1): LatheGeometry {
  const profile: Array<[number, number]> = [
    [rimRadius * 0.9, -width * 0.42],
    [rimRadius * 0.93, -width * 0.26],
    [rimRadius * 0.96, -width * 0.04],
    [rimRadius * 0.975, width * 0.18],
    [rimRadius * 0.985, width * 0.3],
    [rimRadius - 0.012, width * 0.365],
    [rimRadius + 0.004, width * 0.402],
  ];
  return latheWheel(profile, side, 36);
}

/** Flat-shaded tapered spoke running from the hub radius (r0) to the rim radius (r1) along +Y. */
function buildSpokeGeometry(
  r0: number,
  r1: number,
  w0: number,
  w1: number,
  d0: number,
  d1: number,
  x0: number,
  x1: number,
): BufferGeometry {
  const a0 = [x0 + d0 / 2, r0, -w0 / 2];
  const b0 = [x0 + d0 / 2, r0, w0 / 2];
  const c0 = [x0 - d0 / 2, r0, -w0 / 2];
  const d0v = [x0 - d0 / 2, r0, w0 / 2];
  const a1 = [x1 + d1 / 2, r1, -w1 / 2];
  const b1 = [x1 + d1 / 2, r1, w1 / 2];
  const c1 = [x1 - d1 / 2, r1, -w1 / 2];
  const d1v = [x1 - d1 / 2, r1, w1 / 2];
  const quad = (p: number[], q: number[], r: number[], s: number[], out: number[]) => {
    out.push(...p, ...q, ...r, ...p, ...r, ...s);
  };
  const positions: number[] = [];
  quad(a0, a1, b1, b0, positions); // outboard face
  quad(c0, d0v, d1v, c1, positions); // inboard face
  quad(b0, b1, d1v, d0v, positions); // trailing edge
  quad(a0, c0, c1, a1, positions); // leading edge
  quad(a1, c1, d1v, b1, positions); // rim end
  quad(a0, b0, d0v, c0, positions); // hub end
  const geo = new BufferGeometry();
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Exhaust shell and rolled lip, axis along local +Z so the heat tint reads from inlet to tip. */
function buildExhaustTipGeometry(): { shell: LatheGeometry; lip: TorusGeometry } {
  const profile: Array<[number, number]> = [
    [0.036, 0.0],
    [0.038, 0.03],
    [0.04, 0.115],
    [0.043, 0.16],
    [0.046, 0.18],
    [0.048, 0.19],
  ];
  const shell = new LatheGeometry(profile.map(([r, axial]) => new Vector2(r, axial)), 24);
  shell.rotateX(Math.PI / 2);
  const lip = new TorusGeometry(0.0445, 0.0055, 8, 24);
  lip.translate(0, 0, 0.188);
  return { shell, lip };
}

function buildWheel(mats: CarMaterials, name: string, isFront: boolean, side: 1 | -1, axleZ: number, trackHalf: number): { rig: WheelRig; group: Group } {
  const radius = isFront ? HUAYRA.frontRadius : HUAYRA.rearRadius;
  const width = isFront ? 0.255 : 0.335;
  const rimRadius = radius * 0.68;
  const group = new Group();
  group.name = name;
  group.position.set(side * trackHalf, radius, axleZ);

  const spin = new Group();
  spin.name = 'Spin';
  group.add(spin);

  // Tyre: rounded sidewall carcass with a flat tread band. Tread pattern comes from the TSL rubber material.
  mesh(spin, 'Tyre', buildTyreGeometry(radius, width, rimRadius), mats.rubber);

  // Forged rim barrel, rolled lip, dark inner barrel and a forged hub with centre cap and lug bolts.
  mesh(spin, 'Rim', buildRimGeometry(rimRadius, width, side), mats.rim);
  const lipGeo = new TorusGeometry(rimRadius + 0.001, 0.0075, 8, 44);
  lipGeo.rotateY(Math.PI / 2);
  const lip = mesh(spin, 'RimLip', lipGeo, mats.rim);
  lip.position.x = side * width * 0.402;
  const barrelBack = mesh(spin, 'RimBarrelBack', cylinderX(rimRadius * 0.9, rimRadius * 0.9, 0.012, 32), mats.carbon, false);
  barrelBack.position.x = -side * width * 0.25;

  const hub = mesh(spin, 'RimHub', cylinderX(rimRadius * 0.22, rimRadius * 0.25, 0.055, 24), mats.rim);
  hub.position.x = side * width * 0.3;
  const centreCap = mesh(spin, 'RimCenterCap', cylinderX(rimRadius * 0.1, rimRadius * 0.12, 0.014, 20), mats.chrome);
  centreCap.position.x = side * (width * 0.3 + 0.0345);
  const lugGeo = cylinderX(0.0075, 0.0075, 0.012, 10);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + Math.PI / 10;
    const lug = mesh(spin, 'LugBolt', lugGeo, mats.chrome, false);
    lug.position.set(side * (width * 0.3 + 0.0315), Math.cos(a) * rimRadius * 0.175, Math.sin(a) * rimRadius * 0.175);
  }

  // Five split spokes: each pair fans apart from the hub and merges into the rim lip.
  const spokeGeo = buildSpokeGeometry(
    rimRadius * 0.17,
    rimRadius - 0.008,
    0.026,
    0.038,
    0.05,
    0.026,
    side * (width * 0.4 - 0.025),
    side * (width * 0.385 - 0.013),
  );
  for (let s = 0; s < 5; s++) {
    const base = (s / 5) * Math.PI * 2;
    for (const split of [-1, 1]) {
      const spoke = mesh(spin, 'RimSpoke', spokeGeo, mats.rim);
      spoke.rotation.x = base + split * 0.125;
    }
  }

  // Brake disc and hat spin with the wheel; the caliper is fixed to the upright.
  const disc = mesh(spin, 'BrakeDisc', cylinderX(radius * 0.55, radius * 0.55, 0.032, 36), mats.brake);
  disc.position.x = 0;
  const hat = mesh(spin, 'BrakeHat', cylinderX(radius * 0.2, radius * 0.23, 0.055, 24), mats.brake);
  hat.position.x = side * 0.038;
  const caliperGeo = new BoxGeometry(0.075, 0.09, 0.1);
  caliperGeo.translate(side * 0.008, radius * 0.5, 0);
  const caliper = mesh(group, 'Caliper', caliperGeo, mats.caliper ?? mats.brake, false);
  caliper.rotation.x = side * 0.62;

  return { rig: { steer: group, spin, isFront, radius }, group };
}

// ---------------------------------------------------------------- main builder

export function createHuayraRoadster(mats: CarMaterials): HuayraModel {
  const root = new Group();
  root.name = 'HuayraRoadster';

  const body = new Group();
  body.name = 'Body';
  root.add(body);

  // Paint shell: lofted hull, mirrors, door mirrors' pods and hoops fairings.
  const paintShell = new Group();
  paintShell.name = 'PaintShell';
  body.add(paintShell);
  const hull = mesh(paintShell, 'Hull', buildHullGeometry(), mats.paint);
  hull.name = 'Hull';

  // Rear deck engine cover hump (paint) and small headrest fairings.
  box(paintShell, 'EngineDeck', [0.86, 0.06, 0.85], mats.carbon, [0, 0.885, 1.2], [0.03, 0, 0]);
  box(paintShell, 'DeckVentLeft', [0.2, 0.025, 0.42], mats.carbon, [-0.28, 0.905, 1.1], [0.03, 0, 0]);
  box(paintShell, 'DeckVentRight', [0.2, 0.025, 0.42], mats.carbon, [0.28, 0.905, 1.1], [0.03, 0, 0]);

  // Carbon aero: splitter, side skirts, diffuser with fins, rear wing lip, cockpit surround.
  const carbonAero = new Group();
  carbonAero.name = 'CarbonAero';
  body.add(carbonAero);
  box(carbonAero, 'Splitter', [1.86, 0.035, 0.42], mats.carbon, [0, 0.105, -2.16], [-0.05, 0, 0]);
  box(carbonAero, 'SplitterLip', [1.5, 0.05, 0.06], mats.carbon, [0, 0.13, -2.34], [0.2, 0, 0]);
  for (const s of [-1, 1]) {
    box(carbonAero, 'SideSkirt', [0.1, 0.07, 1.72], mats.carbon, [s * 0.93, 0.135, 0.0]);
    box(carbonAero, 'SideIntake', [0.05, 0.2, 0.42], mats.carbon, [s * 0.93, 0.42, 0.62], [0, 0, 0]);
    box(carbonAero, 'FrontCanard', [0.3, 0.02, 0.16], mats.carbon, [s * 0.8, 0.24, -2.12], [0, s * 0.25, 0]);
    // Vertical diffuser fins.
    for (let f = 0; f < 4; f++) {
      box(carbonAero, 'DiffuserFin', [0.025, 0.2, 0.38], mats.carbon, [s * (0.16 + f * 0.16), 0.19, 2.12], [0.28, 0, 0]);
    }
  }
  box(carbonAero, 'DiffuserTray', [1.5, 0.035, 0.5], mats.carbon, [0, 0.2, 2.12], [0.42, 0, 0]);
  box(carbonAero, 'RearGrille', [1.36, 0.3, 0.08], mats.carbon, [0, 0.47, 2.275]);
  box(carbonAero, 'RearLipSpoiler', [1.5, 0.028, 0.16], mats.carbon, [0, 0.79, 2.24], [-0.12, 0, 0]);
  box(carbonAero, 'CockpitSurround', [1.34, 0.035, 1.32], mats.carbon, [0, 0.752, -0.06]);
  box(carbonAero, 'CockpitFloor', [1.1, 0.03, 1.18], mats.carbon, [0, 0.775, -0.04]);
  box(carbonAero, 'RearDeckSpine', [0.12, 0.06, 1.35], mats.paint, [0, 0.9, 1.42], [0.06, 0, 0]);

  // Twin roll hoops behind the seats (carbon arches).
  const hoopGeo = new TorusGeometry(0.2, 0.042, 10, 28, Math.PI);
  for (const s of [-1, 1]) {
    const hoop = mesh(carbonAero, 'RollHoop', hoopGeo, mats.carbon);
    hoop.position.set(s * 0.34, 0.93, 0.56);
    box(carbonAero, 'RollHoopBase', [0.1, 0.14, 0.16], mats.carbon, [s * 0.34, 0.84, 0.58]);
  }

  // Glasshouse: windscreen + side quarter glass.
  const glasshouse = new Group();
  glasshouse.name = 'Glasshouse';
  body.add(glasshouse);
  const windscreen = mesh(glasshouse, 'Windscreen', buildWindscreenGeometry(), mats.glass, false);
  windscreen.renderOrder = 2;
  for (const s of [-1, 1]) {
    const side = mesh(glasshouse, 'QuarterGlass', new BoxGeometry(0.015, 0.24, 0.44), mats.glass, false);
    side.position.set(s * 0.76, 0.9, 0.16);
    side.rotation.set(0, s * 0.12, s * 0.12);
    side.renderOrder = 2;
  }

  // Chrome trim: windscreen frame, mirrors, exhaust tips, door handles, hoops accents.
  const chromeTrim = new Group();
  chromeTrim.name = 'ChromeTrim';
  body.add(chromeTrim);
  for (const s of [-1, 1]) {
    const pillar = mesh(chromeTrim, 'WindscreenPillar', new BoxGeometry(0.035, 0.035, 0.49), mats.chrome);
    pillar.position.set(s * 0.64, 0.925, -0.52);
    pillar.rotation.set(-0.72, 0, s * -0.08);
    box(chromeTrim, 'MirrorStalk', [0.11, 0.025, 0.04], mats.chrome, [s * 0.95, 0.8, -0.62], [0, 0, s * 0.35]);
    box(chromeTrim, 'MirrorHousing', [0.17, 0.075, 0.1], mats.paint, [s * 1.02, 0.84, -0.61]);
    box(chromeTrim, 'DoorHandle', [0.02, 0.025, 0.16], mats.chrome, [s * 0.905, 0.66, 0.12]);
  }
  box(chromeTrim, 'WindscreenHeader', [1.22, 0.03, 0.035], mats.chrome, [0, 1.07, -0.31]);
  box(chromeTrim, 'SteeringColumn', [0.05, 0.05, 0.26], mats.chrome, [-0.36, 0.93, -0.5], [0.45, 0, 0]);
  // Central quad exhaust cluster, 2x2, with the upper pair staggered back and each tip angled up and out.
  const exhaustMat = mats.exhaust ?? mats.chrome;
  const exhaustTipGeo = buildExhaustTipGeometry();
  const exhaustBoreGeo = new CylinderGeometry(0.037, 0.031, 0.16, 20);
  exhaustBoreGeo.rotateX(Math.PI / 2);
  exhaustBoreGeo.translate(0, 0, 0.075);
  const exhaustTips: Array<{ x: number; y: number; z: number; side: 1 | -1 }> = [
    { x: -0.066, y: 0.552, z: 2.212, side: -1 },
    { x: 0.066, y: 0.552, z: 2.212, side: 1 },
    { x: -0.06, y: 0.668, z: 2.23, side: -1 },
    { x: 0.06, y: 0.668, z: 2.23, side: 1 },
  ];
  for (const t of exhaustTips) {
    const tilt: [number, number, number] = [-0.06, t.side * 0.05, 0];
    const tip = mesh(chromeTrim, 'ExhaustTip', exhaustTipGeo.shell, exhaustMat);
    tip.position.set(t.x, t.y, t.z);
    tip.rotation.set(tilt[0], tilt[1], tilt[2]);
    const lip = mesh(chromeTrim, 'ExhaustLip', exhaustTipGeo.lip, exhaustMat);
    lip.position.set(t.x, t.y, t.z);
    lip.rotation.set(tilt[0], tilt[1], tilt[2]);
    const inner = mesh(chromeTrim, 'ExhaustInner', exhaustBoreGeo, mats.carbon, false);
    inner.position.set(t.x, t.y, t.z);
    inner.rotation.set(tilt[0], tilt[1], tilt[2]);
  }
  // Fuel filler caps on the rear haunches.
  for (const s of [-1, 1]) {
    const cap = mesh(chromeTrim, 'FuelCap', new CylinderGeometry(0.055, 0.055, 0.02, 18), mats.chrome);
    cap.position.set(s * 0.72, 0.862, 1.42);
    cap.rotation.x = Math.PI / 2 - 0.15;
  }

  // Lights.
  const lightsFront = new Group();
  lightsFront.name = 'LightsFront';
  body.add(lightsFront);
  const projectorGeo = new SphereGeometry(0.032, 14, 10);
  const drlGeo = new TorusGeometry(0.08, 0.0065, 8, 24, Math.PI * 0.85);
  drlGeo.rotateZ(Math.PI * 1.05);
  const headlightBezelGeo = new TorusGeometry(0.1, 0.006, 8, 30);
  for (const s of [-1, 1]) {
    const housing = mesh(lightsFront, 'HeadlightHousing', new SphereGeometry(0.112, 20, 12), mats.carbon, false);
    housing.scale.set(1.32, 0.56, 0.42);
    housing.position.set(s * 0.62, 0.552, -2.145);
    housing.rotation.set(0, s * -0.28, s * 0.12);
    const lens = mesh(lightsFront, 'Headlight', new SphereGeometry(0.1, 20, 12), mats.lens, false);
    lens.scale.set(1.25, 0.5, 0.32);
    lens.position.set(s * 0.62, 0.555, -2.168);
    lens.rotation.set(0, s * -0.28, s * 0.12);
    const bezel = mesh(lightsFront, 'HeadlightBezel', headlightBezelGeo, mats.chrome, false);
    bezel.scale.set(1.29, 0.54, 1.0);
    bezel.position.set(s * 0.62, 0.553, -2.17);
    bezel.rotation.set(0, s * -0.28, s * 0.12);
    for (const off of [-0.043, 0.043]) {
      const projector = mesh(lightsFront, 'HeadlightProjector', projectorGeo, mats.lens, false);
      projector.scale.set(1.0, 1.0, 0.45);
      projector.position.set(s * 0.62 + off, 0.562, -2.186);
      projector.rotation.set(0, s * -0.28, s * 0.12);
    }
    const drl = mesh(lightsFront, 'Drl', drlGeo, mats.lens, false);
    drl.scale.set(1.32, 0.62, 1.0);
    drl.position.set(s * 0.62, 0.556, -2.202);
    drl.rotation.set(0, s * -0.28, s * 0.12);
  }
  const lightsRear = new Group();
  lightsRear.name = 'LightsRear';
  body.add(lightsRear);
  const rearLens = mats.lensRear ?? mats.lens;
  const tailHousingGeo = cylinderX(0.068, 0.068, 0.04, 24);
  const tailLensGeo = cylinderX(0.058, 0.058, 0.032, 24);
  const tailCoreGeo = cylinderX(0.016, 0.016, 0.012, 16);
  const tailRingGeo = new TorusGeometry(0.038, 0.007, 8, 24);
  for (const s of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      const cx = s * (0.54 + i * 0.16);
      const housing = mesh(lightsRear, 'TaillightHousing', tailHousingGeo, mats.carbon, false);
      housing.position.set(cx, 0.64, 2.305);
      const tail = mesh(lightsRear, 'Taillight', tailLensGeo, rearLens, false);
      tail.position.set(cx, 0.64, 2.326);
      const ring = mesh(lightsRear, 'TaillightRing', tailRingGeo, rearLens, false);
      ring.position.set(cx, 0.64, 2.343);
      const core = mesh(lightsRear, 'TaillightCore', tailCoreGeo, mats.chrome, false);
      core.position.set(cx, 0.64, 2.345);
    }
    box(lightsRear, 'RearReflector', [0.16, 0.022, 0.012], rearLens, [s * 0.55, 0.37, 2.322], [0, 0, 0]);
  }

  // Interior: tan leather seats, dash, console, steering wheel.
  const interior = new Group();
  interior.name = 'Interior';
  root.add(interior);
  box(interior, 'CockpitTub', [1.2, 0.06, 1.24], mats.interior, [0, 0.795, -0.04]);
  const dash = box(interior, 'Dash', [1.22, 0.19, 0.26], mats.interior, [0, 0.9, -0.58], [-0.1, 0, 0]);
  dash.name = 'Dash';
  box(interior, 'DashTop', [1.16, 0.035, 0.2], mats.carbon, [0, 0.995, -0.55], [-0.1, 0, 0]);
  box(interior, 'InstrumentBinnacle', [0.36, 0.08, 0.12], mats.carbon, [-0.36, 0.97, -0.47], [-0.1, 0, 0]);
  const consoleBox = box(interior, 'CentreConsole', [0.2, 0.16, 0.85], mats.carbon, [0, 0.885, 0.0], [0.06, 0, 0]);
  consoleBox.name = 'CentreConsole';
  box(interior, 'ConsoleTrim', [0.12, 0.03, 0.6], mats.chrome, [0, 0.972, -0.05], [0.06, 0, 0]);
  const seats = new Group();
  seats.name = 'Seats';
  interior.add(seats);
  for (const s of [-1, 1]) {
    box(seats, 'SeatBase', [0.44, 0.12, 0.52], mats.interior, [s * 0.35, 0.87, 0.02]);
    box(seats, 'SeatBack', [0.42, 0.56, 0.11], mats.interior, [s * 0.35, 1.08, 0.31], [0.22, 0, 0]);
    box(seats, 'Headrest', [0.24, 0.14, 0.1], mats.interior, [s * 0.35, 1.33, 0.37], [0.22, 0, 0]);
    box(seats, 'SeatBolsterLeft', [0.06, 0.1, 0.5], mats.interior, [s * 0.35 - 0.2, 0.93, 0.02]);
    box(seats, 'SeatBolsterRight', [0.06, 0.1, 0.5], mats.interior, [s * 0.35 + 0.2, 0.93, 0.02]);
    box(seats, 'SeatShell', [0.4, 0.5, 0.035], mats.carbon, [s * 0.35, 1.092, 0.228], [0.22, 0, 0]);
    box(interior, 'DoorCard', [0.03, 0.22, 0.8], mats.interior, [s * 0.79, 0.84, -0.04]);
  }
  // Driver rig (left-hand drive): steering wheel group.
  const steeringWheel = new Group();
  steeringWheel.name = 'SteeringWheel';
  steeringWheel.position.set(-0.36, 0.985, -0.415);
  steeringWheel.rotation.x = 0.42;
  interior.add(steeringWheel);
  const wheelRim = mesh(steeringWheel, 'WheelRim', new TorusGeometry(0.165, 0.021, 10, 30), mats.interior);
  wheelRim.rotation.x = 0;
  const hubCap = mesh(steeringWheel, 'WheelHub', new CylinderGeometry(0.045, 0.045, 0.05, 14), mats.chrome);
  hubCap.rotation.x = Math.PI / 2;
  for (const angle of [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3]) {
    const spoke = mesh(steeringWheel, 'WheelSpoke', new BoxGeometry(0.03, 0.15, 0.018), mats.chrome);
    spoke.position.set(Math.sin(angle) * 0.07, Math.cos(angle) * 0.07, 0);
    spoke.rotation.z = -angle;
  }
  const driverRig = new Group();
  driverRig.name = 'DriverRig';
  driverRig.position.set(-0.36, 0.78, 0.05);
  interior.add(driverRig);

  // Wheels.
  const halfWb = HUAYRA.wheelbase / 2;
  const frontHalfTrack = HUAYRA.frontTrack / 2;
  const rearHalfTrack = HUAYRA.rearTrack / 2;
  const fl = buildWheel(mats, 'WheelFL', true, -1, -halfWb, frontHalfTrack);
  const fr = buildWheel(mats, 'WheelFR', true, 1, -halfWb, frontHalfTrack);
  const rl = buildWheel(mats, 'WheelRL', false, -1, halfWb, rearHalfTrack);
  const rr = buildWheel(mats, 'WheelRR', false, 1, halfWb, rearHalfTrack);
  root.add(fl.group, fr.group, rl.group, rr.group);

  // Shadow proxy / undertray.
  const shadow = mesh(root, 'ShadowProxy', new BoxGeometry(1.5, 0.2, 3.95), mats.carbon);
  shadow.position.set(0, 0.26, 0.0);

  // Door shut lines (thin carbon strips) for a roadster door read.
  for (const s of [-1, 1]) {
    box(body, 'DoorShutLineFront', [0.012, 0.5, 0.02], mats.carbon, [s * 0.895, 0.47, -0.66], [0, 0, s * -0.06]);
    box(body, 'DoorShutLineRear', [0.012, 0.42, 0.02], mats.carbon, [s * 0.9, 0.5, 0.44], [0, 0, s * -0.03]);
    box(body, 'DoorShutLineTop', [0.014, 0.02, 1.1], mats.carbon, [s * 0.885, 0.742, -0.11]);
  }

  return {
    root,
    body,
    interior,
    wheels: { FL: fl.rig, FR: fr.rig, RL: rl.rig, RR: rr.rig },
    materialSlots: mats,
    dimensions: HUAYRA,
  };
}

/** Debug fallback materials if the caller does not supply a slot table. */
export function createFallbackMaterials(): CarMaterials {
  return {
    paint: new MeshStandardMaterial({ color: 0x0c2f78, metalness: 0.7, roughness: 0.3 }),
    carbon: new MeshStandardMaterial({ color: 0x131417, metalness: 0.3, roughness: 0.45 }),
    glass: new MeshStandardMaterial({ color: 0x99b8d8, transparent: true, opacity: 0.3, roughness: 0.05, side: DoubleSide, depthWrite: false }),
    chrome: new MeshStandardMaterial({ color: 0xdfe4ea, metalness: 1, roughness: 0.14 }),
    rubber: new MeshStandardMaterial({ color: 0x0c0c0d, roughness: 0.92 }),
    rim: new MeshStandardMaterial({ color: 0x9ca1a8, metalness: 0.9, roughness: 0.28 }),
    brake: new MeshStandardMaterial({ color: 0x8a8d91, metalness: 0.8, roughness: 0.35 }),
    interior: new MeshStandardMaterial({ color: 0xb58554, roughness: 0.72 }),
    lens: new MeshStandardMaterial({ color: 0xfff4d6, emissive: 0xfff0c0, emissiveIntensity: 1.2, roughness: 0.2 }),
    lensRear: new MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff1a10, emissiveIntensity: 1.4, roughness: 0.25 }),
    caliper: new MeshStandardMaterial({ color: 0xb85a26, metalness: 0.6, roughness: 0.36 }),
    exhaust: new MeshStandardMaterial({ color: 0x9aa0a8, metalness: 0.95, roughness: 0.18 }),
  };
}

/** Chase/inspect helper: set wheel transforms from sim state. */
export function applyWheelRig(wheels: HuayraModel['wheels'], steerAngle: number, spinFront: number, spinRear: number): void {
  wheels.FL.steer.rotation.y = steerAngle;
  wheels.FR.steer.rotation.y = steerAngle;
  wheels.FL.spin.rotation.x = -spinFront;
  wheels.FR.spin.rotation.x = -spinFront;
  wheels.RL.spin.rotation.x = -spinRear;
  wheels.RR.spin.rotation.x = -spinRear;
}

// Keep CatmullRomCurve3 referenced for future spline-based aero parts without pulling it out of the bundle API.
export const __curves = { CatmullRomCurve3, TubeGeometry, Vector3 };
