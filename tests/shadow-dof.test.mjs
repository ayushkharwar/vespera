import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Scene, Vector3 } from 'three/webgpu';
import {
  SHADOW_CASCADE_COUNT,
  SHADOW_CASCADE_MAX_FAR,
  buildSky,
} from '../src/world/sky.ts';
import {
  DEFAULT_DOF_BOKEH_SCALE,
  DEFAULT_DOF_FOCAL_LENGTH,
  DEFAULT_DOF_STRENGTH,
  normalizeDepthOfFieldStrength,
  parseDepthOfFieldStrength,
} from '../src/render/passes.ts';
import {
  CINEMA_DOF_STRENGTHS,
  QUALITY_TIERS,
  cameraDepthOfFieldStrength,
} from '../src/core/quality.ts';

test('sky builds four cascaded shadow ranges covering the far rim', () => {
  const scene = new Scene();
  const sys = buildSky(scene, { shadowMapSize: 2048 });
  assert.equal(sys.cascadeCount, 4);
  assert.equal(sys.cascadeCount, SHADOW_CASCADE_COUNT);
  assert.ok(sys.sun.castShadow, 'primary sun still casts shadows');
  assert.equal(sys.sun.shadow.mapSize.x, 2048);
  assert.equal(sys.sun.shadow.mapSize.y, 2048);
  assert.ok(sys.csm, 'cascaded shadow node exposed');
  assert.equal(sys.sun.shadow.shadowNode, sys.csm, 'sun shadow uses the CSM node');
  assert.equal(sys.csm.cascades, 4);
  assert.equal(sys.csm.maxFar, SHADOW_CASCADE_MAX_FAR);
  assert.equal(sys.csm.mode, 'custom');
  assert.ok(sys.csm.mainFrustum === null, 'CSM initializes on first render');

  const cascades = sys.cascades;
  assert.equal(cascades.length, 4);
  for (let i = 0; i < cascades.length; i++) {
    assert.equal(cascades[i].index, i);
    assert.equal(cascades[i].mapSize, 2048);
    assert.ok(cascades[i].far > cascades[i].near, `cascade ${i} has positive range`);
    if (i > 0) assert.ok(Math.abs(cascades[i].near - cascades[i - 1].far) < 1e-9, 'ranges are contiguous');
  }
  assert.ok(cascades[0].near <= 1, 'first cascade starts near the camera');
  assert.equal(cascades[cascades.length - 1].far, SHADOW_CASCADE_MAX_FAR);
  assert.ok(cascades[0].far < 50, 'near cascade stays tight for car detail');
  assert.ok(sys.fog.density > 0.0005 && sys.fog.density < 0.0011);
});

test('sky follow anchors the sun and dome, and resizing updates every cascade', () => {
  const scene = new Scene();
  const sys = buildSky(scene, { shadowMapSize: 2048 });
  const camera = new PerspectiveCamera(58, 16 / 9, 0.1, 6000);
  camera.position.set(4, 2.4, -7);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld();
  const focus = new Vector3(0, 0.8, 0);
  sys.follow(camera, focus);
  assert.deepEqual(sys.dome.position.toArray(), camera.position.toArray());
  assert.deepEqual(sys.sun.target.position.toArray(), focus.toArray());
  assert.ok(Math.abs(sys.sun.position.distanceTo(focus) - 130) < 1e-4, 'sun sits 130 m along its direction');
  const toSun = sys.sun.position.clone().sub(focus).normalize();
  assert.ok(toSun.distanceTo(sys.sunDirection) < 1e-4, 'sun keeps the analytic direction');

  const fakeCascade = {
    shadow: {
      mapSize: { x: 2048, y: 2048, set(w, h) { this.x = w; this.y = h; } },
    },
  };
  sys.csm.lights.push(fakeCascade);
  assert.equal(sys.setShadowMapSize(1024), true);
  assert.equal(sys.sun.shadow.mapSize.x, 1024);
  assert.equal(sys.sun.shadow.mapSize.y, 1024);
  assert.equal(fakeCascade.shadow.mapSize.x, 1024, 'cascade light shadow resized');
  assert.equal(fakeCascade.shadow.mapSize.y, 1024, 'cascade light shadow resized');
  for (const cascade of sys.cascades) assert.equal(cascade.mapSize, 1024);
  assert.equal(sys.setShadowMapSize(1024), false);
  for (const bad of [0, -256, 1024.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.equal(sys.setShadowMapSize(bad), false);
  }
  assert.equal(sys.sun.shadow.mapSize.x, 1024);
});

test('depth of field helpers accept booleans, scale numbers and reject invalid values', () => {
  assert.ok(DEFAULT_DOF_BOKEH_SCALE > 0);
  assert.ok(DEFAULT_DOF_FOCAL_LENGTH > 0);
  assert.equal(DEFAULT_DOF_STRENGTH, 1);
  assert.equal(normalizeDepthOfFieldStrength(undefined), 1);
  assert.equal(normalizeDepthOfFieldStrength(true), 1);
  assert.equal(normalizeDepthOfFieldStrength(false), 0);
  assert.equal(normalizeDepthOfFieldStrength(0), 0);
  assert.equal(normalizeDepthOfFieldStrength(0.5), 0.5);
  assert.equal(normalizeDepthOfFieldStrength(10), 4, 'strength clamps to 4');
  assert.equal(normalizeDepthOfFieldStrength(-1), 1, 'invalid constructor value falls back to default');
  assert.equal(normalizeDepthOfFieldStrength(Number.NaN), 1);

  assert.equal(parseDepthOfFieldStrength(true), 1);
  assert.equal(parseDepthOfFieldStrength(false), 0);
  assert.equal(parseDepthOfFieldStrength(2), 2);
  assert.equal(parseDepthOfFieldStrength(9), 4);
  assert.equal(parseDepthOfFieldStrength(-0.1), null);
  assert.equal(parseDepthOfFieldStrength(Number.NaN), null);
  assert.equal(parseDepthOfFieldStrength(Number.POSITIVE_INFINITY), null);
});

test('camera depth of field policy is off for driving cameras and subtle for Cinema', () => {
  const drivingPresets = ['Chase', 'Driver', 'Bonnet', 'Touring', 'Portrait', 'Drone', 'Unknown'];
  for (const preset of drivingPresets) {
    for (const tier of QUALITY_TIERS) {
      assert.equal(cameraDepthOfFieldStrength(preset, tier), 0, `${preset} stays sharp on ${tier}`);
    }
  }

  assert.equal(CINEMA_DOF_STRENGTHS.high, 0.35);
  assert.equal(CINEMA_DOF_STRENGTHS.medium, 0.25);
  assert.equal(CINEMA_DOF_STRENGTHS.low, 0);
  assert.equal(cameraDepthOfFieldStrength('Cinema', 'high'), 0.35);
  assert.equal(cameraDepthOfFieldStrength('Cinema', 'medium'), 0.25);
  assert.equal(cameraDepthOfFieldStrength('Cinema', 'low'), 0);
  assert.ok(cameraDepthOfFieldStrength('Cinema', 'high') > 0 && cameraDepthOfFieldStrength('Cinema', 'high') < 1);
  assert.ok(cameraDepthOfFieldStrength('Cinema', 'medium') > 0 && cameraDepthOfFieldStrength('Cinema', 'medium') < 1);
});
