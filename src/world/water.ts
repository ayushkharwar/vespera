// Tarn water plane: fixed level, large enough to reach the fogged horizon.
import { Mesh, PlaneGeometry, type Material } from 'three/webgpu';
import { TARN, WATER_LEVEL } from '../route/slice';

/**
 * Tarn water surface. The dense grid tessellation supports Gerstner wave vertex
 * displacement driven by the water material positionNode in createWaterMaterial:
 * 160 x 160 quads keep the tarn at 51200 triangles while giving the vertex shader
 * enough samples for smooth crests and troughs.
 */
export function buildWater(material: Material, size = 2400): Mesh {
  const segments = 160;
  const geo = new PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const mesh = new Mesh(geo, material);
  mesh.name = 'TarnWater';
  mesh.position.set(TARN.x, WATER_LEVEL, TARN.z);
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  // Geometry metadata for the wave material and debug HUD.
  mesh.userData.waveDisplacement = true;
  mesh.userData.waterSegments = segments;
  mesh.userData.waterTriangles = segments * segments * 2;
  return mesh;
}
