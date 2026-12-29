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
  Material,
  Mesh,
  MeshStandardMaterial,
  Object3D,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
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

  // Tyre: rounded shoulder cylinder + tread band.
  const tyre = mesh(spin, 'Tyre', new CylinderGeometry(radius, radius, width, 32, 1, false), mats.rubber);
  tyre.rotation.z = Math.PI / 2;
  // Sidewall shoulders (subtle rounded edge).
  const shoulder = new TorusGeometry(radius - 0.035, 0.035, 8, 32);
  shoulder.rotateY(Math.PI / 2);
  const s1 = mesh(spin, 'TyreShoulderOuter', shoulder, mats.rubber);
  s1.position.x = side * (width / 2 - 0.02);
  const s2 = mesh(spin, 'TyreShoulderInner', shoulder, mats.rubber);
  s2.position.x = -side * (width / 2 - 0.02);

  // Forged rim barrel, hub and five spokes.
  const rim = mesh(spin, 'Rim', new CylinderGeometry(rimRadius, rimRadius, width * 0.86, 28), mats.rim);
  rim.rotation.z = Math.PI / 2;
  const hub = mesh(spin, 'RimHub', new CylinderGeometry(rimRadius * 0.28, rimRadius * 0.28, width * 0.95, 16), mats.chrome);
  hub.rotation.z = Math.PI / 2;
  for (let s = 0; s < 5; s++) {
    const spoke = mesh(spin, 'RimSpoke', new BoxGeometry(width * 0.5, rimRadius * 1.86, 0.05), mats.rim);
    spoke.rotation.x = (s / 5) * Math.PI * 2;
  }
  // Brake disc spins with the wheel; the caliper is fixed to the upright.
  const disc = mesh(spin, 'BrakeDisc', new CylinderGeometry(radius * 0.54, radius * 0.54, 0.035, 28), mats.brake);
  disc.rotation.z = Math.PI / 2;
  const caliper = mesh(group, 'Caliper', new BoxGeometry(width * 0.36, 0.15, 0.19), mats.brake, false);
  caliper.position.set(side * width * 0.24, 0.06, 0.12 * side);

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
  // Central quad exhaust cluster, 2x2.
  for (const ex of [-0.058, 0.058]) {
    for (const ey of [0.565, 0.665]) {
      const tip = mesh(chromeTrim, 'ExhaustTip', new CylinderGeometry(0.045, 0.05, 0.18, 18, 1, true), mats.chrome);
      tip.rotation.x = Math.PI / 2;
      tip.position.set(ex, ey, 2.3);
      const inner = mesh(chromeTrim, 'ExhaustInner', new CylinderGeometry(0.036, 0.036, 0.02, 16), mats.carbon, false);
      inner.rotation.x = Math.PI / 2;
      inner.position.set(ex, ey, 2.33);
    }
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
  for (const s of [-1, 1]) {
    const lens = mesh(lightsFront, 'Headlight', new SphereGeometry(0.105, 18, 12), mats.lens, false);
    lens.scale.set(1.25, 0.5, 0.35);
    lens.position.set(s * 0.62, 0.555, -2.16);
    lens.rotation.set(0, s * -0.28, s * 0.12);
    const drl = mesh(lightsFront, 'Drl', new BoxGeometry(0.2, 0.022, 0.03), mats.lens, false);
    drl.position.set(s * 0.62, 0.455, -2.2);
    drl.rotation.y = s * -0.28;
  }
  const lightsRear = new Group();
  lightsRear.name = 'LightsRear';
  body.add(lightsRear);
  const rearLens = mats.lensRear ?? mats.lens;
  for (const s of [-1, 1]) {
    for (let i = 0; i < 2; i++) {
      const tail = mesh(lightsRear, 'Taillight', new CylinderGeometry(0.058, 0.058, 0.03, 20), rearLens, false);
      tail.rotation.x = Math.PI / 2;
      tail.position.set(s * (0.54 + i * 0.16), 0.64, 2.262);
    }
    box(lightsRear, 'RearReflector', [0.22, 0.035, 0.02], rearLens, [s * 0.62, 0.36, 2.245], [0, 0, 0]);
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
