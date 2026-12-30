// Procedural volumetric smoke: instanced camera-facing billboards with animated
// TSL noise, sun-lit colour variation, view-depth soft fade and deterministic vents.
import {
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicNodeMaterial,
  NormalBlending,
  PlaneGeometry,
  type Material,
  type PerspectiveCamera,
  type Vector3,
} from 'three/webgpu';
import {
  attribute,
  cameraPosition,
  clamp,
  color,
  float,
  length,
  mix,
  mx_noise_float,
  positionWorld,
  pow,
  smoothstep,
  time,
  uv,
  varying,
  vec2,
  vec3,
} from 'three/tsl';
import { TARN, WATER_LEVEL } from '../route/slice';
import { terrainHeight } from './terrain';

export interface VolumetricSmokeOptions {
  /** PRNG seed for vent jitter and puff parameters. Default 0x5eedf00d. */
  seed?: number;
  /** Number of continuous fumarole emitters, clamped to 1..25. Default 25. */
  emitters?: number;
  /** Billboard puffs per emitter, clamped to 1..8. Default 5. */
  puffsPerEmitter?: number;
  /** Burst card pool size, rounded down to a multiple of 6. Default 48. */
  burstCards?: number;
  /** Wind drift along X in metres per second. Default 0.55. */
  windX?: number;
  /** Wind drift along Z in metres per second. Default 0.18. */
  windZ?: number;
}

export interface SmokeSystem {
  /** Scene group holding the single instanced smoke mesh. */
  group: Group;
  /** Number of continuous fumarole emitters. */
  count: number;
  /** Total billboard card capacity, continuous puffs plus burst pool. */
  cards: number;
  /** Advances the simulation; the camera drives billboard orientation. */
  update(dt: number, camera?: PerspectiveCamera, focus?: Vector3): void;
  /** Emits a short-lived burst of exhaust or tire smoke at a world position. */
  burst(position: Vector3, strength?: number): void;
}

interface EmitterSpec {
  /** Ellipse angle in radians when the vent is placed on the tarn rim. */
  angle?: number;
  /** Normalised tarn radius q, 1 at the waterline. */
  q?: number;
  /** Direct world X for shallow-water vents beside the causeway. */
  x?: number;
  /** Direct world Z for shallow-water vents beside the causeway. */
  z?: number;
  /** True for vents sitting at the water surface inside the tarn. */
  water?: boolean;
  /** Plume rise in metres. */
  rise: number;
  /** Base card size multiplier. */
  scale: number;
  /** Peak opacity multiplier. */
  density: number;
  /** Warm mineral tone in 0..1. */
  warmth: number;
  /** Heavy grey smoke mix in 0..1. */
  dark: number;
}

// Scenic vents: shore shelves and basalt slopes around the tarn rim plus three
// shallow geothermal vents visible from the causeway deck over the water.
const EMITTER_SPECS: ReadonlyArray<EmitterSpec> = [
  { angle: 0.0, q: 1.06, rise: 10, scale: 1.0, density: 1.0, warmth: 0.36, dark: 0.06 },
  { angle: 0.0, q: 1.34, rise: 14, scale: 1.25, density: 1.05, warmth: 0.24, dark: 0.1 },
  { angle: 0.28, q: 1.09, rise: 11, scale: 1.05, density: 1.0, warmth: 0.42, dark: 0.05 },
  { angle: 0.32, q: 1.27, rise: 14, scale: 1.2, density: 1.02, warmth: 0.3, dark: 0.12 },
  { angle: 0.62, q: 1.07, rise: 10, scale: 0.95, density: 1.0, warmth: 0.5, dark: 0.05 },
  { angle: 0.66, q: 1.23, rise: 13, scale: 1.15, density: 1.0, warmth: 0.34, dark: 0.1 },
  { angle: 0.95, q: 1.08, rise: 10, scale: 1.0, density: 1.0, warmth: 0.28, dark: 0.07 },
  { angle: 0.99, q: 1.22, rise: 13, scale: 1.15, density: 1.0, warmth: 0.4, dark: 0.08 },
  { angle: 1.3, q: 1.06, rise: 10, scale: 0.95, density: 1.0, warmth: 0.3, dark: 0.06 },
  { angle: 1.34, q: 1.2, rise: 13, scale: 1.1, density: 1.0, warmth: 0.26, dark: 0.1 },
  { angle: 1.62, q: 1.07, rise: 10, scale: 1.0, density: 1.0, warmth: 0.38, dark: 0.05 },
  { angle: 1.66, q: 1.24, rise: 14, scale: 1.2, density: 1.05, warmth: 0.3, dark: 0.12 },
  { angle: 1.95, q: 1.06, rise: 10, scale: 1.0, density: 1.0, warmth: 0.45, dark: 0.05 },
  { angle: 1.99, q: 1.21, rise: 13, scale: 1.15, density: 1.0, warmth: 0.32, dark: 0.09 },
  { angle: -0.25, q: 1.07, rise: 10, scale: 1.0, density: 1.0, warmth: 0.4, dark: 0.06 },
  { angle: -0.29, q: 1.22, rise: 13, scale: 1.15, density: 1.0, warmth: 0.28, dark: 0.1 },
  { angle: -0.55, q: 1.06, rise: 10, scale: 0.95, density: 1.0, warmth: 0.34, dark: 0.05 },
  { angle: -0.59, q: 1.21, rise: 13, scale: 1.15, density: 1.0, warmth: 0.42, dark: 0.08 },
  { angle: -0.9, q: 1.07, rise: 10, scale: 1.0, density: 1.0, warmth: 0.26, dark: 0.06 },
  { angle: -0.94, q: 1.23, rise: 13, scale: 1.2, density: 1.0, warmth: 0.36, dark: 0.1 },
  { angle: -1.25, q: 1.06, rise: 10, scale: 1.0, density: 1.0, warmth: 0.3, dark: 0.05 },
  { angle: -1.3, q: 1.2, rise: 13, scale: 1.15, density: 1.0, warmth: 0.28, dark: 0.09 },
  { x: 122, z: 32, water: true, rise: 9, scale: 0.8, density: 0.85, warmth: 0.05, dark: 0.0 },
  { x: 78, z: -22, water: true, rise: 9, scale: 0.75, density: 0.8, warmth: 0.04, dark: 0.0 },
  { x: -105, z: 38, water: true, rise: 10, scale: 0.85, density: 0.85, warmth: 0.06, dark: 0.0 },
];

const MAX_EMITTERS = EMITTER_SPECS.length;
const MAX_PUFFS_PER_EMITTER = 8;
const MAX_BURST_CARDS = 192;
const BURST_GROUP = 6;
const DEFAULT_SEED = 0x5eedf00d;
const MAX_STEP = 0.25;

interface Card {
  kind: number; // 0 continuous fumarole puff, 1 transient burst puff
  active: boolean;
  seed: number;
  tone: number;
  darkness: number;
  life: number;
  phase: number;
  startTime: number;
  x: number;
  y: number;
  z: number;
  rise: number;
  size: number;
  grow: number;
  aspect: number;
  opacity: number;
  driftX: number;
  driftZ: number;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
  rot0: number;
  rotSpeed: number;
  // Per-frame computed state, written into the instance buffers in depth order.
  px: number;
  py: number;
  pz: number;
  width: number;
  height: number;
  rot: number;
  progress: number;
  alpha: number;
  depth: number;
  visible: boolean;
}

function createCard(): Card {
  return {
    kind: 0,
    active: false,
    seed: 0,
    tone: 0.15,
    darkness: 0.85,
    life: 1,
    phase: 0,
    startTime: 0,
    x: 0,
    y: 0,
    z: 0,
    rise: 0,
    size: 1,
    grow: 1,
    aspect: 1,
    opacity: 0.4,
    driftX: 0,
    driftZ: 0,
    swayAmp: 0,
    swayFreq: 0.5,
    swayPhase: 0,
    rot0: 0,
    rotSpeed: 0,
    px: 0,
    py: 0,
    pz: 0,
    width: 1,
    height: 1,
    rot: 0,
    progress: 0,
    alpha: 0,
    depth: 0,
    visible: false,
  };
}

/** Deterministic mulberry32 PRNG. */
function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function clampValue(value: number, lo: number, hi: number): number {
  return value < lo ? lo : value > hi ? hi : value;
}

function clampInt(value: number | undefined, fallback: number, lo: number, hi: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return clampValue(Math.round(value), lo, hi);
}

function finiteValue(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

function smoothFade(a: number, b: number, x: number): number {
  const t = clampValue((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Self-contained TSL smoke material. Each instance carries aCard = (seed, progress,
 * kind, density) and aTint = (warmth, darkness). The shader builds a domain-warped
 * two-octave noise density, erodes a soft radial silhouette, shades with warm sunlit
 * upper tones against cool sky-shadow tones, and fades against view depth.
 */
function createSmokeMaterial(): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: DoubleSide,
    blending: NormalBlending,
    fog: true,
  });
  mat.name = 'volumetricSmoke';

  const card = varying(attribute('aCard', 'vec4'), 'vSmokeCard');
  const tint = varying(attribute('aTint', 'vec2'), 'vSmokeTint');
  const seed = card.x;
  const progress = clamp(card.y, 0.0, 1.0);
  const density = card.w;
  const warmth = tint.x;
  const darkness = tint.y;

  const local = uv().sub(0.5).mul(2.0);
  const px = local.x;
  const py = local.y;
  const radius = length(local);
  const t = time;

  // Animated 3D-ish noise: progress scrolls the field upward so puffs churn while rising.
  const flow = vec3(
    px.mul(1.15),
    py.mul(1.15).sub(progress.mul(0.85)).add(t.mul(0.07)),
    seed.mul(37.0).add(t.mul(0.05)),
  );
  const warpA = mx_noise_float(flow.mul(1.6).add(vec3(11.3, 4.1, t.mul(0.035))));
  const warpB = mx_noise_float(flow.mul(1.6).add(vec3(-3.7, 8.9, t.mul(0.03))));
  const warped = vec2(px.add(warpA.mul(0.24)), py.add(warpB.mul(0.24)));
  const n1 = mx_noise_float(flow);
  const n2 = mx_noise_float(
    vec3(
      warped.x.mul(2.25),
      warped.y.mul(2.25).sub(progress.mul(0.5).add(t.mul(0.11))),
      seed.mul(17.0).add(5.3),
    ),
  );
  const billow = n1.mul(0.5).add(n2.mul(0.5));

  // Soft radial silhouette eroded by noise, with a billowing interior mask.
  const erosion = smoothstep(0.35, 1.0, radius.add(billow.mul(0.36)).add(warpB.mul(0.08)));
  const core = float(1.0).sub(erosion);
  const billowMask = smoothstep(-0.3, 0.42, billow.add(core.mul(0.62)));
  const alpha = clamp(core.mul(billowMask).mul(density), 0.0, 1.0);

  // Sun-lit upper left shading against cool sky-shadow tones; dark mix for exhaust and tire smoke.
  const shade = clamp(billow.mul(0.45).add(py.mul(0.26)).sub(px.mul(0.1)).add(0.5), 0.0, 1.0);
  const shadowSteam = mix(color(0x6f7f96), color(0x8c8171), warmth.mul(0.5));
  const litSteam = mix(color(0xfff2df), color(0xffe2b4), warmth.mul(0.4));
  const steam = mix(shadowSteam, litSteam, shade).mul(1.15);
  const darkSmoke = mix(color(0x3d424a), color(0xb6b0a6), shade);
  let smokeColor = mix(steam, darkSmoke, darkness);
  smokeColor = smokeColor.add(color(0xffd6a6).mul(pow(shade, 3.0).mul(0.18).mul(float(1.0).sub(darkness))));

  // Soft view-depth fade: avoid giant near-lens cards and melt into distance haze.
  const viewDistance = length(cameraPosition.sub(positionWorld));
  const nearFade = smoothstep(1.2, 4.5, viewDistance);
  const farFade = float(1.0).sub(smoothstep(200.0, 600.0, viewDistance));

  mat.colorNode = smokeColor;
  mat.opacityNode = alpha.mul(nearFade.mul(farFade));
  return mat;
}

/**
 * Builds the volumetric smoke system. If `material` is supplied it is used unchanged
 * as the card material (it must support alpha and accept the animated instance
 * matrices); otherwise the self-contained TSL smoke material is created here.
 */
export function buildVolumetricSmoke(material?: Material, options: VolumetricSmokeOptions = {}): SmokeSystem {
  const seed = options.seed !== undefined && Number.isFinite(options.seed) ? options.seed >>> 0 : DEFAULT_SEED;
  const emitterCount = clampInt(options.emitters, MAX_EMITTERS, 1, MAX_EMITTERS);
  const puffsPerEmitter = clampInt(options.puffsPerEmitter, 5, 1, MAX_PUFFS_PER_EMITTER);
  const burstBatchCount = Math.floor(
    clampInt(options.burstCards, 48, 0, MAX_BURST_CARDS) / BURST_GROUP,
  );
  const burstCards = burstBatchCount * BURST_GROUP;
  const windX = finiteValue(options.windX, 0.55);
  const windZ = finiteValue(options.windZ, 0.18);

  const rng = createRng(seed);
  const burstRng = createRng((seed ^ 0x9e3779b9) >>> 0);
  const cards: Card[] = [];

  for (let e = 0; e < emitterCount; e++) {
    const spec = EMITTER_SPECS[e];
    let vx = 0;
    let vz = 0;
    let baseY = WATER_LEVEL + 0.06;
    if (spec.water) {
      vx = (spec.x ?? 0) + (rng() - 0.5) * 3;
      vz = (spec.z ?? 0) + (rng() - 0.5) * 3;
      baseY = WATER_LEVEL + 0.06;
    } else {
      const angle = (spec.angle ?? 0) + (rng() - 0.5) * 0.03;
      const q = (spec.q ?? 1.07) + (rng() - 0.5) * 0.035;
      vx = TARN.x + Math.cos(angle) * TARN.rx * q;
      vz = TARN.z + Math.sin(angle) * TARN.rz * q;
      baseY = Math.max(terrainHeight(vx, vz), WATER_LEVEL + 0.04) + 0.25;
    }
    for (let j = 0; j < puffsPerEmitter; j++) {
      const c = createCard();
      c.kind = 0;
      c.active = true;
      c.seed = rng();
      c.tone = clampValue(spec.warmth + (rng() - 0.5) * 0.35, 0, 1);
      c.darkness = clampValue(spec.dark + (rng() - 0.5) * 0.12, 0, 1);
      c.life = 8.5 + rng() * 5.5;
      c.phase = ((j + 0.5 + (rng() - 0.5) * 0.55) / puffsPerEmitter) % 1;
      c.x = vx;
      c.y = baseY;
      c.z = vz;
      c.rise = spec.rise * (0.8 + rng() * 0.45);
      c.size = spec.scale * (1.7 + rng() * 1.2);
      c.grow = 1.4 + rng() * 1.1;
      c.aspect = 0.82 + rng() * 0.32;
      c.opacity = spec.density * (0.42 + rng() * 0.24);
      c.driftX = windX * c.life * 0.8 + (rng() * 2 - 1) * 1.1;
      c.driftZ = windZ * c.life * 0.8 + (rng() * 2 - 1) * 1.1;
      c.swayAmp = 0.25 + rng() * 0.65;
      c.swayFreq = 0.35 + rng() * 0.35;
      c.swayPhase = rng() * Math.PI * 2;
      c.rot0 = rng() * Math.PI * 2;
      c.rotSpeed = (rng() * 2 - 1) * 0.12;
      cards.push(c);
    }
  }

  const continuousCount = cards.length;
  for (let i = 0; i < burstCards; i++) {
    const c = createCard();
    c.kind = 1;
    c.active = false;
    c.tone = 0.15;
    c.darkness = 0.85;
    cards.push(c);
  }
  const totalCards = cards.length;

  const cardData = new Float32Array(totalCards * 4);
  const tintData = new Float32Array(totalCards * 2);
  for (let i = 0; i < totalCards; i++) {
    tintData[i * 2] = cards[i].tone;
    tintData[i * 2 + 1] = cards[i].darkness;
  }
  const cardAttribute = new InstancedBufferAttribute(cardData, 4);
  cardAttribute.setUsage(DynamicDrawUsage);
  const tintAttribute = new InstancedBufferAttribute(tintData, 2);

  const geometry = new PlaneGeometry(1, 1, 1, 1);
  geometry.setAttribute('aCard', cardAttribute);
  geometry.setAttribute('aTint', tintAttribute);

  const mesh = new InstancedMesh(geometry, material ?? createSmokeMaterial(), totalCards);
  mesh.name = 'SmokeCards';
  mesh.count = totalCards;
  mesh.frustumCulled = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 4;

  // Reusable scratch values for the per-frame update.
  const matrixScratch = new Matrix4();
  const order = new Int32Array(totalCards);
  let clock = 0;
  let burstCursor = 0;

  let rightX = 1;
  let rightY = 0;
  let rightZ = 0;
  let upX = 0;
  let upY = 1;
  let upZ = 0;
  let backX = 0;
  let backY = 0;
  let backZ = 1;
  let camX = 0;
  let camY = 0;
  let camZ = 0;
  let hasCamera = false;

  function readCamera(camera?: PerspectiveCamera): void {
    if (!camera) {
      rightX = 1;
      rightY = 0;
      rightZ = 0;
      upX = 0;
      upY = 1;
      upZ = 0;
      backX = 0;
      backY = 0;
      backZ = 1;
      hasCamera = false;
      return;
    }
    camera.updateWorldMatrix(true, false);
    const e = camera.matrixWorld.elements;
    let len = Math.hypot(e[0], e[1], e[2]) || 1;
    rightX = e[0] / len;
    rightY = e[1] / len;
    rightZ = e[2] / len;
    len = Math.hypot(e[4], e[5], e[6]) || 1;
    upX = e[4] / len;
    upY = e[5] / len;
    upZ = e[6] / len;
    len = Math.hypot(e[8], e[9], e[10]) || 1;
    backX = e[8] / len;
    backY = e[9] / len;
    backZ = e[10] / len;
    camX = e[12];
    camY = e[13];
    camZ = e[14];
    hasCamera = true;
  }

  function refresh(camera?: PerspectiveCamera): void {
    readCamera(camera);
    let orderCount = 0;
    for (let i = 0; i < totalCards; i++) {
      const c = cards[i];
      let progress = 0;
      let age = 0;
      if (c.kind === 0) {
        const cycles = clock / c.life + c.phase;
        progress = cycles - Math.floor(cycles);
        age = clock;
      } else {
        if (!c.active) {
          c.visible = false;
          continue;
        }
        age = clock - c.startTime;
        if (age < 0 || age >= c.life) {
          c.visible = false;
          continue;
        }
        progress = age / c.life;
      }
      const p = progress < 0 ? 0 : progress > 1 ? 1 : progress;
      const fade =
        c.kind === 0
          ? smoothFade(0, 0.14, p) * (1 - smoothFade(0.52, 1, p))
          : smoothFade(0, 0.1, p) * (1 - smoothFade(0.38, 1, p));
      const alpha = c.opacity * fade;
      if (alpha < 0.004) {
        c.visible = false;
        continue;
      }
      const remaining = 1 - p;
      const ease = 1 - remaining * remaining;
      const growEase = 1 - Math.pow(remaining, 1.7);
      const width = c.size * (0.42 + growEase * (1 + c.grow - 0.42));
      const height = width * c.aspect;
      const sway = Math.sin(age * c.swayFreq + c.swayPhase + p * 3.0) * c.swayAmp * p;
      const px = c.x + c.driftX * ease + sway;
      const py = c.y + c.rise * ease;
      const pz = c.z + c.driftZ * ease + sway * 0.55;
      c.px = px;
      c.py = py;
      c.pz = pz;
      c.width = width;
      c.height = height;
      c.rot = c.rot0 + c.rotSpeed * age + p * (c.seed - 0.5) * 1.1;
      c.progress = p;
      c.alpha = alpha;
      c.visible = true;
      if (hasCamera) {
        const dx = px - camX;
        const dy = py - camY;
        const dz = pz - camZ;
        c.depth = dx * dx + dy * dy + dz * dz;
      } else {
        c.depth = 0;
      }
      // Insertion sort far to near for correct translucent layering.
      let m = orderCount - 1;
      while (m >= 0 && cards[order[m]].depth < c.depth) {
        order[m + 1] = order[m];
        m--;
      }
      order[m + 1] = i;
      orderCount++;
    }

    for (let s = 0; s < orderCount; s++) {
      const c = cards[order[s]];
      const cr = Math.cos(c.rot);
      const sr = Math.sin(c.rot);
      const ax = (rightX * cr + upX * sr) * c.width;
      const ay = (rightY * cr + upY * sr) * c.width;
      const az = (rightZ * cr + upZ * sr) * c.width;
      const bx = (-rightX * sr + upX * cr) * c.height;
      const by = (-rightY * sr + upY * cr) * c.height;
      const bz = (-rightZ * sr + upZ * cr) * c.height;
      matrixScratch.set(
        ax,
        bx,
        backX,
        c.px,
        ay,
        by,
        backY,
        c.py,
        az,
        bz,
        backZ,
        c.pz,
        0,
        0,
        0,
        1,
      );
      mesh.setMatrixAt(s, matrixScratch);
      const o = s * 4;
      cardData[o] = c.seed;
      cardData[o + 1] = c.progress;
      cardData[o + 2] = c.kind;
      cardData[o + 3] = c.alpha;
    }
    mesh.count = orderCount;
    mesh.instanceMatrix.needsUpdate = true;
    cardAttribute.needsUpdate = true;
  }

  function burst(position: Vector3, strength = 1): void {
    if (burstBatchCount === 0) return;
    if (!Number.isFinite(position.x) || !Number.isFinite(position.y) || !Number.isFinite(position.z)) return;
    const s = clampValue(Number.isFinite(strength) ? strength : 1, 0.25, 2.5);
    const base = continuousCount + burstCursor * BURST_GROUP;
    burstCursor = (burstCursor + 1) % burstBatchCount;
    const spread = 0.22 + 0.18 * s;
    for (let k = 0; k < BURST_GROUP; k++) {
      const c = cards[base + k];
      c.active = true;
      c.kind = 1;
      c.seed = burstRng();
      c.x = position.x + (burstRng() * 2 - 1) * spread;
      c.y = position.y + 0.05 + burstRng() * 0.2 * s;
      c.z = position.z + (burstRng() * 2 - 1) * spread;
      c.life = (1.7 + burstRng() * 1.2) * (0.85 + 0.15 * s);
      c.startTime = clock + k * 0.035 + burstRng() * 0.04;
      c.phase = 0;
      c.rise = (1.3 + burstRng() * 2.0) * (0.7 + 0.3 * s);
      c.size = (0.55 + burstRng() * 0.55) * (0.75 + 0.35 * s);
      c.grow = 2.4 + burstRng() * 1.6;
      c.aspect = 0.85 + burstRng() * 0.25;
      c.opacity = (0.38 + burstRng() * 0.22) * clampValue(0.65 + 0.35 * s, 0.6, 1.25);
      const lateralX = (burstRng() * 2 - 1) * 1.5 * s;
      const lateralZ = (burstRng() * 2 - 1) * 1.5 * s;
      c.driftX = windX * c.life * 0.35 + lateralX;
      c.driftZ = windZ * c.life * 0.35 + lateralZ;
      c.swayAmp = 0.15 + burstRng() * 0.3;
      c.swayFreq = 0.5 + burstRng() * 0.6;
      c.swayPhase = burstRng() * Math.PI * 2;
      c.rot0 = burstRng() * Math.PI * 2;
      c.rotSpeed = (burstRng() * 2 - 1) * 0.5;
      c.visible = false;
    }
  }

  const group = new Group();
  group.name = 'VolumetricSmoke';
  group.add(mesh);
  refresh();

  return {
    group,
    count: emitterCount,
    cards: totalCards,
    update(dt: number, camera?: PerspectiveCamera, focus?: Vector3): void {
      void focus;
      const stepValue = Number.isFinite(dt) ? clampValue(dt, 0, MAX_STEP) : 0;
      clock += stepValue;
      refresh(camera);
    },
    burst,
  };
}
