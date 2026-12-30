// Vespera slice entry: boot loader, WebGPU adapter check, world assembly, fixed-step loop, camera rig, HUD.
import { PerspectiveCamera, Scene, Vector3 } from 'three/webgpu';
import { GameLoop } from './core/loop';
import { Input } from './core/input';
import {
  DynamicResolution,
  QUALITY_BUDGETS,
  detectQualityTier,
  effectivePixelRatio,
  isQualityTier,
  nextQualityTier,
  type QualityTier,
} from './core/quality';
import { SLICE_LENGTH, START_STATION, SUN_DIRECTION, sliceRoute } from './route/slice';
import type { StationPose } from './route/route';
import { VehicleSim, clearInputEdges, createEmptyInput } from './vehicle/car';
import { HUAYRA, SIM_DT } from './vehicle/spec';
import { applyWheelRig, createHuayraRoadster, type HuayraModel } from './vehicle/huayra';
import { buildTerrain, terrainHeight } from './world/terrain';
import { buildRoad } from './world/road';
import { buildWater } from './world/water';
import { buildScatter } from './world/scatter';
import { buildSky } from './world/sky';
import { buildVolumetricSmoke } from './world/smoke';
import { buildVoronoiFractureSystem } from './world/fracture';
import {
  BASE_EXPOSURE,
  BootError,
  TONE_MAPPING_NAME,
  createRenderer,
  type RendererBundle,
} from './render/renderer';
import { RenderPasses } from './render/passes';
import {
  createCarMaterials,
  createConcreteMaterial,
  createLanePaintMaterial,
  createPineMaterials,
  createRoadMaterial,
  createRockMaterial,
  createTerrainMaterial,
  createTussockMaterial,
  createWaterMaterial,
} from './render/materials';
import { createHud } from './ui/hud';
import {
  FilmCapture,
  captureAspect,
  type FilmCaptureHost,
  type FilmCaptureOptions,
  type FilmCaptureResult,
} from './capture/film';
import { createEnvironmentTexture } from './render/environment';
import { loadHdriEnvironment, sunAlignmentYaw, type HdriEnvironment } from './render/hdri';
import { detectAdapterPreference } from './render/adapter';

export enum CameraPreset {
  Cinema = 'Cinema',
  Chase = 'Chase',
  Driver = 'Driver',
  Bonnet = 'Bonnet',
  Touring = 'Touring',
  Portrait = 'Portrait',
  Drone = 'Drone',
}

const CAMERA_CYCLE: CameraPreset[] = [
  CameraPreset.Chase,
  CameraPreset.Cinema,
  CameraPreset.Bonnet,
  CameraPreset.Driver,
  CameraPreset.Touring,
  CameraPreset.Portrait,
  CameraPreset.Drone,
];

export interface VesperaDebug {
  route: typeof sliceRoute;
  sim: VehicleSim;
  model: HuayraModel;
  quality: string;
  setQuality: (tier: string) => boolean;
  qualityState: () => QualityState;
  getQuality: () => QualityState;
  adapterInfo: string;
  adapterPreference: string;
  backend: string;
  sliceLength: number;
  cameraPreset: () => string;
  setCameraPreset: (name: string) => boolean;
  cycleCamera: () => void;
  teleport: (s: number, speed?: number, cruise?: boolean) => void;
  stepSim: (seconds: number) => void;
  setPaused: (paused: boolean) => void;
  snapCamera: () => void;
  renderNow: () => void;
  captureFilm: (options?: FilmCaptureOptions) => Promise<FilmCaptureResult>;
  captureFilmDataUrl: (stop?: number) => Promise<string>;
  state: () => Record<string, number | string | boolean>;
  world: () => Record<string, number | string>;
}

export interface QualityState {
  tier: QualityTier;
  label: string;
  dynamicScale: number;
  pixelRatio: number;
  effectivePixelRatio: number;
  resolutionScale: number;
  maxPixelRatio: number;
  minScale: number;
  maxScale: number;
  targetFrameMs: number;
  shadowMapSize: number;
  bootShadowMapSize: number;
  shadowMapFixed: boolean;
}

declare global {
  interface Window {
    __vespera?: VesperaDebug;
  }
}

const hud = createHud();

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

function describeUnknown(err: unknown): string {
  if (err instanceof BootError) return err.detail;
  if (err instanceof Error) return `${err.name}: ${err.message}`;
  return String(err);
}

async function boot(): Promise<void> {
  let quality = QUALITY_BUDGETS[detectQualityTier(window.location.search)];
  const adapterPreference = detectAdapterPreference(window.location.search);
  // The single sun shadow cascade starts at the boot tier and resizes on runtime tier changes.
  const bootShadowMapSize = quality.shadowMapSize;

  hud.setProgress('Checking WebGPU adapter', 0.06);
  await nextFrame();

  const canvas = document.getElementById('scene') as HTMLCanvasElement | null;
  if (!canvas) throw new BootError('Canvas element is missing', '#scene was not found in index.html');

  let bundle: RendererBundle;
  try {
    bundle = await createRenderer(canvas, quality, adapterPreference);
  } catch (err) {
    if (err instanceof BootError) {
      hud.showError(err.title, 'Vespera could not initialize WebGPU on this browser.', err.detail);
      return;
    }
    throw err;
  }
  hud.setProgress(`WebGPU ready · ${bundle.adapterInfo}`, 0.18);
  await nextFrame();

  // ---------------------------------------------------------------- HDR environment
  hud.setProgress('Loading HDR sky environment', 0.22);
  await nextFrame();
  let hdri: HdriEnvironment | null = null;
  try {
    hdri = await loadHdriEnvironment();
  } catch (err) {
    // Fall back to the procedural environment only when the HDR asset cannot be loaded.
    console.info(`[vespera] HDR environment unavailable, using procedural fallback (${describeUnknown(err)})`);
  }

  // ---------------------------------------------------------------- scene + sky
  const scene = new Scene();
  camera.fov = 58;
  const sky = buildSky(scene, { shadowMapSize: bootShadowMapSize });
  let environment: ReturnType<typeof createEnvironmentTexture> | HdriEnvironment['texture'];
  let environmentSource: string;
  if (hdri) {
    environment = hdri.texture;
    environmentSource = hdri.source;
    // Rotate the HDR sky around Y so its sun azimuth matches the world sun direction.
    const yaw = sunAlignmentYaw(hdri.sun, SUN_DIRECTION);
    scene.environment = environment;
    scene.environmentIntensity = 0.85;
    scene.environmentRotation.set(0, yaw, 0);
    scene.background = environment;
    scene.backgroundIntensity = 0.9;
    scene.backgroundRotation.set(0, yaw, 0);
    // The HDR image is the visible sky, so the analytic dome is hidden while CSM stays active.
    sky.dome.visible = false;
  } else {
    // Procedural equirectangular sky as the fallback for reflections and background.
    environment = createEnvironmentTexture(SUN_DIRECTION);
    environmentSource = 'procedural';
    scene.environment = environment;
    scene.environmentIntensity = 0.4;
  }
  hud.setProgress('Raising sun, sky and haze', 0.3);
  await nextFrame();

  // ---------------------------------------------------------------- terrain
  const terrain = buildTerrain(createTerrainMaterial());
  scene.add(terrain.mesh);
  hud.setProgress(`Carving caldera terrain · ${terrain.vertexCount.toLocaleString('en-US')} vertices`, 0.42);
  await nextFrame();

  // ---------------------------------------------------------------- road + causeway
  const road = buildRoad({
    asphalt: createRoadMaterial(),
    lanePaint: createLanePaintMaterial(),
    concrete: createConcreteMaterial(),
  });
  scene.add(road.group);
  hud.setProgress(`Paving road ribbon and causeway · ${road.piers} piers`, 0.56);
  await nextFrame();

  // ---------------------------------------------------------------- water + scatter
  scene.add(buildWater(createWaterMaterial()));
  const pineMats = createPineMaterials();
  const scatter = buildScatter({
    rock: createRockMaterial(),
    tussock: createTussockMaterial(),
    pineTrunk: pineMats.trunk,
    pineFoliage: pineMats.foliage,
  });
  scatter.applyBudget(quality.tier);
  scene.add(scatter.group);
  const fracture = buildVoronoiFractureSystem();
  scene.add(fracture.group);
  const smoke = buildVolumetricSmoke();
  scene.add(smoke.group);
  hud.setProgress(`Scattering ${scatter.rocks} rocks, ${scatter.tussocks} tussock, ${scatter.pines} pines`, 0.7);
  await nextFrame();

  // ---------------------------------------------------------------- car
  const carMaterials = createCarMaterials(environment);
  if (hdri) {
    // Car materials use their own envMap, so they need the same rotation as the scene environment.
    for (const material of Object.values(carMaterials)) {
      if (material) material.envMapRotation.copy(scene.environmentRotation);
    }
  }
  const model = createHuayraRoadster(carMaterials);
  scene.add(model.root);
  hud.setProgress('Assembling Huayra Roadster fan model', 0.84);
  await nextFrame();

  // ---------------------------------------------------------------- sim + camera
  const sim = new VehicleSim(sliceRoute, {
    maxSpeed: HUAYRA.maxSpeedSlice,
    startCruise: false,
    initialS: START_STATION,
  });
  const input = new Input();
  const driveInput = createEmptyInput();
  const passes = new RenderPasses(bundle.renderer, scene, camera, sky);
  // Depth of field stays off in every camera; use the sharp no-DOF pipeline output.
  passes.setDepthOfField(0);

  const camPos = new Vector3();
  const camLook = new Vector3();
  const desiredPos = new Vector3();
  const desiredLook = new Vector3();
  const focus = new Vector3();
  const carWorldPos = new Vector3();
  const carPose: StationPose = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, altitude: 0, coast: 0, water: 0, snow: 0, forest: 0, rock: 0 };
  const poseScratch: StationPose = { ...carPose };
  let cameraPreset = CameraPreset.Chase;
  let snapCamera = true;
  let frameEmaMs = 16.7;

  let dynamicResolution = new DynamicResolution({
    minScale: quality.minScale,
    maxScale: quality.maxScale,
    targetFrameMs: quality.targetFrameMs,
  });
  let dynamicScale = dynamicResolution.scale;
  let appliedPixelRatio = 0;
  let shadowMapSize: number = bootShadowMapSize;

  function currentPixelRatio(): number {
    return effectivePixelRatio(quality, window.devicePixelRatio || 1, dynamicScale);
  }

  function applyRenderSize(force: boolean): void {
    const ratio = currentPixelRatio();
    if (force || Math.abs(ratio - appliedPixelRatio) > 1e-4) {
      appliedPixelRatio = ratio;
      bundle.renderer.setPixelRatio(ratio);
      bundle.renderer.setSize(window.innerWidth, window.innerHeight, false);
    }
    const aspect = window.innerWidth / Math.max(1, window.innerHeight);
    if (force || Math.abs(camera.aspect - aspect) > 1e-6) {
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
    }
  }

  function qualityState(): QualityState {
    return {
      tier: quality.tier,
      label: quality.label,
      dynamicScale,
      pixelRatio: appliedPixelRatio,
      effectivePixelRatio: appliedPixelRatio,
      resolutionScale: quality.resolutionScale,
      maxPixelRatio: quality.maxPixelRatio,
      minScale: quality.minScale,
      maxScale: quality.maxScale,
      targetFrameMs: quality.targetFrameMs,
      shadowMapSize,
      bootShadowMapSize,
      shadowMapFixed: false,
    };
  }

  function setQuality(tier: string): boolean {
    if (!isQualityTier(tier)) return false;
    if (tier !== quality.tier) {
      quality = QUALITY_BUDGETS[tier];
      dynamicResolution = new DynamicResolution({
        minScale: quality.minScale,
        maxScale: quality.maxScale,
        targetFrameMs: quality.targetFrameMs,
      });
      dynamicScale = dynamicResolution.scale;
      frameEmaMs = 16.7;
    }
    sky.setShadowMapSize(quality.shadowMapSize);
    shadowMapSize = sky.sun.shadow.mapSize.x;
    scatter.applyBudget(quality.tier);
    applyRenderSize(true);
    hud.setQualityState(quality.tier, quality.label, dynamicScale);
    return true;
  }

  applyRenderSize(true);
  hud.setQualityHandler((tier) => {
    setQuality(tier);
  });

  function updateCarTransform(): void {
    sim.worldPose(carPose, poseScratch);
    const roadY = carPose.y + 0.022;
    model.root.position.set(carPose.x, roadY, carPose.z);
    model.root.rotation.order = 'YXZ';
    model.root.rotation.set(carPose.pitch, carPose.yaw, sim.roll);
    // Body-only spring states: wheels stay planted on the surface.
    model.body.position.y = sim.heave;
    model.body.rotation.set(sim.dive, 0, sim.bank);
    model.interior.position.y = sim.heave;
    model.interior.rotation.set(sim.dive, 0, sim.bank);
    applyWheelRig(model.wheels, sim.steerAngle, sim.wheelSpinFront, sim.wheelSpinRear);
    focus.set(carPose.x, roadY + 0.8, carPose.z);
    carWorldPos.set(carPose.x, roadY + 0.55, carPose.z);
  }

  function setCameraPreset(name: string): boolean {
    const next = CAMERA_CYCLE.find((p) => p === name);
    if (!next) return false;
    cameraPreset = next;
    snapCamera = true;
    return true;
  }

  function cycleCamera(): void {
    const idx = CAMERA_CYCLE.indexOf(cameraPreset);
    cameraPreset = CAMERA_CYCLE[(idx + 1) % CAMERA_CYCLE.length];
    snapCamera = true;
  }

  function updateCamera(dt: number): void {
    const yaw = carPose.yaw;
    const pitch = carPose.pitch;
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const cx = carPose.x;
    const cy = carPose.y + 0.022;
    const cz = carPose.z;
    const cp = Math.cos(pitch + sim.dive);
    const f3x = fx * cp;
    const f3y = Math.sin(pitch + sim.dive);
    const f3z = fz * cp;
    let fov = 58;
    let snap = snapCamera;
    let rigid = false;

    switch (cameraPreset) {
      case CameraPreset.Chase:
        desiredPos.set(cx - fx * 6.6, cy + 2.45, cz - fz * 6.6);
        desiredLook.set(cx + fx * 3.2, cy + 0.95, cz + fz * 3.2);
        fov = 58;
        break;
      case CameraPreset.Cinema:
        desiredPos.set(cx + rx * 8.8 + fx * 5.6, cy + 1.55, cz + rz * 8.8 + fz * 5.6);
        desiredLook.set(cx + fx * 0.1, cy + 0.52, cz + fz * 0.1);
        fov = 36;
        break;
      case CameraPreset.Bonnet:
        rigid = true;
        desiredPos.set(cx + fx * 0.82, cy + 1.04 + sim.heave, cz + fz * 0.82);
        desiredLook.set(desiredPos.x + f3x * 24, desiredPos.y + f3y * 24 - 0.9, desiredPos.z + f3z * 24);
        fov = 68;
        break;
      case CameraPreset.Driver:
        rigid = true;
        desiredPos.set(cx + fx * 0.1 + rx * -0.36, cy + 1.13 + sim.heave, cz + fz * 0.1 + rz * -0.36);
        desiredLook.set(desiredPos.x + f3x * 28, desiredPos.y + f3y * 28 - 0.12, desiredPos.z + f3z * 28);
        fov = 70;
        break;
      case CameraPreset.Touring:
        desiredPos.set(cx - fx * 9.6, cy + 3.7, cz - fz * 9.6);
        desiredLook.set(cx + fx * 4.2, cy + 0.9, cz + fz * 4.2);
        fov = 52;
        break;
      case CameraPreset.Portrait:
        desiredPos.set(cx + rx * 3.5 + fx * 3.8, cy + 1.0, cz + rz * 3.5 + fz * 3.8);
        desiredLook.set(cx - fx * 0.15, cy + 0.55, cz - fz * 0.15);
        fov = 32;
        break;
      case CameraPreset.Drone:
        desiredPos.set(cx - fx * 7.5, cy + 10.5, cz - fz * 7.5);
        desiredLook.set(cx + fx * 2.5, cy + 0.6, cz + fz * 2.5);
        fov = 46;
        break;
    }

    if (rigid) {
      camPos.copy(desiredPos);
      camLook.copy(desiredLook);
    } else if (snap) {
      camPos.copy(desiredPos);
      camLook.copy(desiredLook);
    } else {
      const posK = cameraPreset === CameraPreset.Cinema ? 7.0 : cameraPreset === CameraPreset.Portrait ? 5.0 : 4.2;
      const lookK = cameraPreset === CameraPreset.Cinema ? 10.0 : 8.0;
      camPos.lerp(desiredPos, 1 - Math.exp(-dt * posK));
      camLook.lerp(desiredLook, 1 - Math.exp(-dt * lookK));
      // Keep exterior cameras above the terrain.
      const ground = terrainHeight(camPos.x, camPos.z) + 0.65;
      if (camPos.y < ground) camPos.y = ground;
    }
    snapCamera = false;

    if (Math.abs(camera.fov - fov) > 0.01) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    if (cameraPreset === CameraPreset.Driver || cameraPreset === CameraPreset.Bonnet) {
      camera.rotateZ(-sim.bank * 0.6);
    }
  }

  function renderFrame(frameDt: number, effectsDt = frameDt): void {
    updateCarTransform();
    const impact = fracture.update(effectsDt, carWorldPos, sim.speed);
    if (impact.impacts > 0) {
      sim.speed *= impact.speedFactor;
      smoke.burst(carWorldPos, 1.2);
    }
    updateCamera(frameDt);
    smoke.update(effectsDt, camera, focus);
    passes.render(focus);
  }

  function onFixedStep(dt: number, firstInFrame: boolean): void {
    if (firstInFrame) input.fillDriveInput(driveInput);
    else clearInputEdges(driveInput);
    sim.step(dt, driveInput);
  }

  let queueHudPaused = false;
  const loop = new GameLoop(SIM_DT, {
    onFixedStep,
    onRender(frameDt) {
      const ms = frameDt * 1000;
      if (ms > 0.5) frameEmaMs += (ms - frameEmaMs) * 0.08;

      if (input.takePauseToggle()) {
        loop.paused = !loop.paused;
      }
      if (input.takeCameraCycle()) cycleCamera();
      if (input.takeQualityCycle()) setQuality(nextQualityTier(quality.tier));
      if (input.takeReset()) {
        sim.reset(START_STATION, false);
        fracture.reset();
        snapCamera = true;
      }
      if (queueHudPaused !== loop.paused) {
        queueHudPaused = loop.paused;
        hud.setPaused(loop.paused);
      }

      if (!loop.paused && !document.hidden && ms > 0.5) {
        const nextScale = dynamicResolution.sample(ms);
        if (Math.abs(nextScale - dynamicScale) > 1e-6) {
          dynamicScale = nextScale;
          applyRenderSize(false);
        }
      }

      renderFrame(frameDt, loop.paused ? 0 : frameDt);
      const fps = frameEmaMs > 0.1 ? 1000 / frameEmaMs : 0;
      hud.update({
        speedKmh: sim.speedKmh,
        gear: sim.gear,
        rpm: sim.rpm,
        redline: HUAYRA.redline,
        cruise: sim.cruise,
        camera: cameraPreset,
        quality: quality.label,
        qualityTier: quality.tier,
        dynamicScale,
        fps,
        frameMs: frameEmaMs,
        station: sim.s,
        backend: bundle.backend,
      });
    },
  });

  window.addEventListener('resize', () => {
    applyRenderSize(true);
  });

  // ---------------------------------------------------------------- film capture
  // Capture runs with the loop stopped, renders the final post pipeline into an offscreen
  // RGBA8 target, then restores exposure and the screen frame before restarting the loop.
  const film = new FilmCapture();
  const filmHost: FilmCaptureHost = {
    renderer: bundle.renderer,
    baseExposure: BASE_EXPOSURE,
    renderToTarget: (target, width, height) => {
      const previousAspect = camera.aspect;
      camera.aspect = captureAspect(width, height);
      camera.updateProjectionMatrix();
      try {
        passes.renderToTarget(target, focus);
      } finally {
        camera.aspect = previousAspect;
        camera.updateProjectionMatrix();
      }
    },
    filePrefix: 'vespera_film',
  };
  let captureQueue: Promise<void> = Promise.resolve();

  function captureFilm(options: FilmCaptureOptions = {}): Promise<FilmCaptureResult> {
    const job = captureQueue.then(async () => {
      loop.stop();
      try {
        return await film.capture(filmHost, options);
      } finally {
        bundle.renderer.toneMappingExposure = BASE_EXPOSURE;
        try {
          passes.render(focus);
        } finally {
          loop.start();
        }
      }
    });
    captureQueue = job.then(
      () => undefined,
      () => undefined,
    );
    return job;
  }

  async function captureFilmDataUrl(stop = 0): Promise<string> {
    const result = await captureFilm({ exposureStops: [stop], download: false });
    const frame = result.frames[0];
    if (!frame) throw new Error('Film capture returned no frames');
    return frame.dataUrl;
  }

  // ---------------------------------------------------------------- debug API + first frame
  hud.setProgress('Warming the 240 Hz simulation', 0.95);
  await nextFrame();
  updateCarTransform();
  updateCamera(0);
  renderFrame(0);

  hud.setProgress('Ready', 1);
  hud.setQualityState(quality.tier, quality.label, dynamicScale);
  hud.hideLoader();
  loop.start();

  window.__vespera = {
    route: sliceRoute,
    sim,
    model,
    get quality() {
      return quality.tier;
    },
    setQuality,
    qualityState,
    getQuality: () => qualityState(),
    adapterInfo: bundle.adapterInfo,
    adapterPreference,
    backend: bundle.backend,
    sliceLength: SLICE_LENGTH,
    cameraPreset: () => cameraPreset,
    setCameraPreset: (name: string) => {
      const ok = setCameraPreset(name);
      if (ok) renderFrame(0);
      return ok;
    },
    cycleCamera,
    teleport: (s: number, speed = 0, cruise = false) => {
      sim.reset(s, cruise);
      sim.speed = speed;
      sim.rpm = Math.max(sim.rpm, sim.wheelDrivenRpm());
      fracture.reset();
      snapCamera = true;
      updateCarTransform();
      updateCamera(0);
      renderFrame(0);
    },
    stepSim: (seconds: number) => {
      const n = Math.round(seconds / SIM_DT);
      const inp = createEmptyInput();
      for (let i = 0; i < n; i++) sim.step(SIM_DT, inp);
      updateCarTransform();
      renderFrame(0);
    },
    setPaused: (paused: boolean) => {
      loop.paused = paused;
    },
    snapCamera: () => {
      snapCamera = true;
      renderFrame(0);
    },
    renderNow: () => renderFrame(0),
    captureFilm,
    captureFilmDataUrl,
    state: () => ({
      s: sim.s,
      speed: sim.speed,
      speedKmh: sim.speedKmh,
      gear: sim.gear,
      rpm: sim.rpm,
      lateralOffset: sim.lateralOffset,
      yaw: sim.yaw,
      x: sim.x,
      z: sim.z,
      heading: sim.heading,
      roll: sim.roll,
      onRoad: sim.onRoad,
      offRoad: sim.offRoad,
      cruise: sim.cruise,
      steering: sim.steering,
      steerAngle: sim.steerAngle,
      wheelSpinFront: sim.wheelSpinFront,
      paused: loop.paused,
      camera: cameraPreset,
      cameraAspect: camera.aspect,
      quality: quality.tier,
      qualityLabel: quality.label,
      depthOfFieldStrength: passes.depthOfFieldScale,
      dynamicScale,
      pixelRatio: appliedPixelRatio,
      effectivePixelRatio: appliedPixelRatio,
      shadowMapSize,
      frameMs: frameEmaMs,
      fps: 1000 / frameEmaMs,
      backend: bundle.backend,
      adapterInfo: bundle.adapterInfo,
      adapterPreference,
      environmentSource,
      toneMapping: TONE_MAPPING_NAME,
      exposure: BASE_EXPOSURE,
    }),
    world: () => ({
      terrainVertices: terrain.vertexCount,
      terrainTriangles: terrain.triangleCount,
      roadDashes: road.dashes,
      causewayPiers: road.piers,
      rocks: scatter.rocks,
      tussocks: scatter.tussocks,
      pines: scatter.pines,
      shrubs: scatter.shrubs,
      ferns: scatter.ferns,
      visibleRocks: scatter.budget.rocks,
      visibleTussocks: scatter.budget.tussocks,
      visiblePines: scatter.budget.pines,
      visibleShrubs: scatter.budget.shrubs,
      visibleFerns: scatter.budget.ferns,
      shadowMapSize,
      shadowCascades: sky.cascadeCount,
      smokeCount: smoke.count,
      smokeCards: smoke.cards,
      fractureObstacles: fracture.obstacleCount,
      fractureShards: fracture.shardCount,
      depthOfField: passes.depthOfFieldEnabled ? 1 : 0,
      depthOfFieldStrength: passes.depthOfFieldScale,
      scenePassMs: passes.timings.scenePassMs,
    }),
  };

  // One-time console summary for browser verification.
  console.info(
    `[vespera] ready backend=${bundle.backend} adapter=${bundle.adapterInfo} quality=${quality.tier} terrain=${terrain.vertexCount}v rocks=${scatter.rocks} tussocks=${scatter.tussocks} pines=${scatter.pines}`,
  );
}

const camera = new PerspectiveCamera(58, window.innerWidth / Math.max(1, window.innerHeight), 0.1, 6000);
camera.rotation.order = 'YXZ';

// Expose for debugging before boot finishes.
boot().catch((err: unknown) => {
  console.error('[vespera] boot failed', err);
  hud.showError(
    err instanceof BootError ? err.title : 'Vespera failed to start',
    'An unexpected error stopped the boot sequence.',
    describeUnknown(err),
  );
});
