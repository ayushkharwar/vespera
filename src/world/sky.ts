// Analytic sky dome, sun disc, height haze shader, exponential fog and the single sun cascade.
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
import { SUN_DIRECTION } from '../route/slice';
import { createSkyMaterial } from '../render/materials';

export interface SkySystem {
  dome: Mesh;
  sun: DirectionalLight;
  hemi: HemisphereLight;
  fog: FogExp2;
  sunDirection: Vector3;
  /** Moves the dome with the camera and the shadow cascade with the car. */
  follow(camera: PerspectiveCamera, focus: Vector3): void;
}

export interface SkyOptions {
  shadowMapSize: number;
  shadowExtent?: number;
}

export function buildSky(scene: Scene, options: SkyOptions): SkySystem {
  const sunDirection = new Vector3(SUN_DIRECTION.x, SUN_DIRECTION.y, SUN_DIRECTION.z).normalize();
  // Warm haze matched to the analytic horizon, at a density that keeps the snow rim readable.
  const fogColor = new Color().setRGB(0.8, 0.64, 0.5);
  scene.background = new Color(0xcbb7a5);
  const fog = new FogExp2(fogColor, 0.00092);
  scene.fog = fog;

  const dome = new Mesh(new SphereGeometry(3600, 40, 24), createSkyMaterial(SUN_DIRECTION));
  dome.name = 'SkyDome';
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  dome.matrixAutoUpdate = true;
  scene.add(dome);

  const sun = new DirectionalLight(0xffe3c0, 3.4);
  sun.name = 'SunLight';
  sun.castShadow = true;
  const ext = options.shadowExtent ?? 46;
  sun.shadow.mapSize.set(options.shadowMapSize, options.shadowMapSize);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 320;
  sun.shadow.camera.left = -ext;
  sun.shadow.camera.right = ext;
  sun.shadow.camera.top = ext;
  sun.shadow.camera.bottom = -ext;
  sun.shadow.bias = -0.00035;
  sun.shadow.normalBias = 0.05;
  sun.shadow.camera.updateProjectionMatrix();
  scene.add(sun);
  scene.add(sun.target);

  const hemi = new HemisphereLight(0x9dc0e8, 0x2b2620, 0.85);
  hemi.name = 'SkyFill';
  scene.add(hemi);

  const focusScratch = new Vector3();
  return {
    dome,
    sun,
    hemi,
    fog,
    sunDirection,
    follow(camera: PerspectiveCamera, focus: Vector3): void {
      dome.position.copy(camera.position);
      focusScratch.copy(focus);
      sun.position.copy(focusScratch).addScaledVector(sunDirection, 130);
      sun.target.position.copy(focusScratch);
      sun.target.updateMatrixWorld();
    },
  };
}
