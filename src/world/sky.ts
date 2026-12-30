// Analytic sky dome, sun disc, height haze shader, exponential fog and cascaded sun shadows.
import {
  Color,
  DirectionalLight,
  FogExp2,
  HemisphereLight,
  Mesh,
  SphereGeometry,
  Vector3,
  type PerspectiveCamera,
  type Scene,
} from 'three/webgpu';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { SUN_DIRECTION } from '../route/slice';
import { createSkyMaterial } from '../render/materials';

/** Number of camera frustum slices rendered into separate sun shadow maps. */
export const SHADOW_CASCADE_COUNT = 4;
/** Maximum shadow distance in metres along the camera view, covering the 1 km slice rim. */
export const SHADOW_CASCADE_MAX_FAR = 700;
/** Shift between each cascade orthographic box and its light position, in metres. */
const CASCADE_LIGHT_MARGIN = 200;
/** Depth budget for the cascade shadow camera includes the light margin and longest cascade. */
const CASCADE_SHADOW_CAMERA_FAR = SHADOW_CASCADE_MAX_FAR + CASCADE_LIGHT_MARGIN + 100;
/**
 * Cascade ranges as fractions of the shadow far distance.
 * Roughly 35 m, 126 m, 315 m and 700 m at the default settings.
 */
const CASCADE_SPLIT_FRACTIONS: readonly number[] = [0.05, 0.18, 0.45, 1];

export interface ShadowCascadeInfo {
  index: number;
  /** Near view distance of this cascade in metres. */
  near: number;
  /** Far view distance of this cascade in metres. */
  far: number;
  /** Shadow map resolution currently used by this cascade. */
  mapSize: number;
}

export interface SkySystem {
  dome: Mesh;
  sun: DirectionalLight;
  hemi: HemisphereLight;
  fog: FogExp2;
  sunDirection: Vector3;
  /** Number of sun shadow cascades. */
  readonly cascadeCount: number;
  /** Current cascade split ranges and map sizes, ordered near to far. */
  readonly cascades: readonly ShadowCascadeInfo[];
  /** Underlying Three.js WebGPU cascaded shadow node. */
  readonly csm: CSMShadowNode;
  /** Moves the dome with the camera and keeps the sun and all cascades tracking the car. */
  follow(camera: PerspectiveCamera, focus: Vector3): void;
  /**
   * Resizes all sun shadow cascades at runtime.
   *
   * Three.js WebGPU ShadowNode.renderShadow calls
   * shadowMap.setSize(shadow.mapSize.width, shadow.mapSize.height, shadowMap.depth)
   * on every render, and RenderTarget.setSize disposes the target when its size
   * changes so the backend recreates its GPU resources on the next frame. Setting
   * sun.shadow.mapSize and each CSM cascade light's shadow mapSize is therefore
   * enough; no manual target disposal or rebuild is required. Returns false for
   * non-integer, non-positive, non-finite, or unchanged sizes, and true when the
   * new size is applied.
   */
  setShadowMapSize(size: number): boolean;
}

export interface SkyOptions {
  shadowMapSize: number;
  shadowExtent?: number;
}

export function buildSky(scene: Scene, options: SkyOptions): SkySystem {
  const sunDirection = new Vector3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z).normalize();
  // Warm afternoon haze matched to the HDR horizon, at a density that keeps the snow rim readable.
  const fogColor = new Color().setRGB(0.72, 0.63, 0.52);
  scene.background = new Color(0xcbb7a5);
  const fog = new FogExp2(fogColor, 0.00092);
  scene.fog = fog;

  const dome = new Mesh(new SphereGeometry(3600, 40, 24), createSkyMaterial(SUN_DIRECTION));
  dome.name = 'SkyDome';
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  dome.matrixAutoUpdate = true;
  scene.add(dome);

  const sun = new DirectionalLight(0xfff1e2, 3.9);
  sun.name = 'SunLight';
  sun.castShadow = true;
  const ext = options.shadowExtent ?? 46;
  sun.shadow.mapSize.set(options.shadowMapSize, options.shadowMapSize);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = CASCADE_SHADOW_CAMERA_FAR;
  sun.shadow.camera.left = -ext;
  sun.shadow.camera.right = ext;
  sun.shadow.camera.top = ext;
  sun.shadow.camera.bottom = -ext;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.05;
  sun.shadow.camera.updateProjectionMatrix();

  // CSMShadowNode clones sun.shadow once per cascade when the first material builds.
  // The cloned shadows inherit mapSize, bias, normalBias and the shadow camera near/far depth range.
  const csm = new CSMShadowNode(sun, {
    cascades: SHADOW_CASCADE_COUNT,
    maxFar: SHADOW_CASCADE_MAX_FAR,
    mode: 'custom',
    lightMargin: CASCADE_LIGHT_MARGIN,
    customSplitsCallback: (_cascades, _near, _far, breaks) => {
      breaks.length = 0;
      for (let i = 0; i < CASCADE_SPLIT_FRACTIONS.length; i++) {
        breaks.push(CASCADE_SPLIT_FRACTIONS[i]);
      }
    },
  });
  // Hard cascade handoff avoids fade branch overhead on the far snow rim.
  csm.fade = false;
  sun.shadow.shadowNode = csm;

  scene.add(sun);
  scene.add(sun.target);

  const hemi = new HemisphereLight(0xa3c1e6, 0x342d26, 0.28);
  hemi.name = 'SkyFill';
  scene.add(hemi);

  const focusScratch = new Vector3();
  let lastCameraNear = 0.1;
  let lastCameraFar = 6000;
  let lastProjectionKey = '';

  const cascadeInfo = (): ShadowCascadeInfo[] => {
    const fractions =
      csm.breaks.length === csm.cascades ? csm.breaks : CASCADE_SPLIT_FRACTIONS;
    const farLimit = Math.min(csm.maxFar, lastCameraFar);
    const info: ShadowCascadeInfo[] = [];
    let near = Math.max(0, lastCameraNear);
    for (let i = 0; i < fractions.length; i++) {
      const far = fractions[i] * farLimit;
      const cascadeShadow = csm.lights[i]?.shadow;
      info.push({
        index: i,
        near,
        far,
        mapSize: cascadeShadow ? cascadeShadow.mapSize.x : sun.shadow.mapSize.x,
      });
      near = far;
    }
    return info;
  };

  return {
    dome,
    sun,
    hemi,
    fog,
    sunDirection,
    get cascadeCount(): number {
      return csm.cascades;
    },
    get cascades(): readonly ShadowCascadeInfo[] {
      return cascadeInfo();
    },
    csm,
    follow(camera: PerspectiveCamera, focus: Vector3): void {
      dome.position.copy(camera.position);
      focusScratch.copy(focus);
      // CSM orients each cascade from the light direction and recentres it on the camera frustum.
      // The primary sun stays anchored over the car so its target and direction track the drive.
      sun.position.copy(focusScratch).addScaledVector(sunDirection, 130);
      sun.target.position.copy(focusScratch);
      sun.target.updateMatrixWorld();
      lastCameraNear = camera.near;
      lastCameraFar = camera.far;
      const projectionKey = `${camera.fov}|${camera.aspect}|${camera.near}|${camera.far}`;
      if (projectionKey !== lastProjectionKey) {
        lastProjectionKey = projectionKey;
        if (csm.mainFrustum !== null) csm.updateFrustums();
      }
    },
    setShadowMapSize(size: number): boolean {
      if (!Number.isInteger(size) || size <= 0) return false;
      if (sun.shadow.mapSize.x === size && sun.shadow.mapSize.y === size) return false;
      sun.shadow.mapSize.set(size, size);
      for (let i = 0; i < csm.lights.length; i++) {
        const cascadeShadow = csm.lights[i]?.shadow;
        if (cascadeShadow) cascadeShadow.mapSize.set(size, size);
      }
      return true;
    },
  };
}
