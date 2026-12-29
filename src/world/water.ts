// Tarn water plane: fixed level, large enough to reach the fogged horizon.
import { Mesh, PlaneGeometry, type Material } from 'three/webgpu';
import { TARN, WATER_LEVEL } from '../route/slice';

export function buildWater(material: Material, size = 2400): Mesh {
  const geo = new PlaneGeometry(size, size, 1, 1);
  geo.rotateX(-Math.PI / 2);
  const mesh = new Mesh(geo, material);
  mesh.name = 'TarnWater';
  mesh.position.set(TARN.x, WATER_LEVEL, TARN.z);
  mesh.receiveShadow = false;
  mesh.castShadow = false;
  return mesh;
}
