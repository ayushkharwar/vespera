import test from 'node:test';
import assert from 'node:assert/strict';
import { sliceRoute } from '../src/route/slice.ts';
import { CAUSEWAY_START, ROAD_WIDTH } from '../src/route/slice.ts';
import { HUAYRA, SIM_DT, maxSteerAngle } from '../src/vehicle/spec.ts';
import { VehicleSim, createEmptyInput, clearInputEdges } from '../src/vehicle/car.ts';
import { applyWheelRig, createFallbackMaterials, createHuayraRoadster } from '../src/vehicle/huayra.ts';
import { createCarMaterials } from '../src/render/materials.ts';
import { createEnvironmentTexture } from '../src/render/environment.ts';
import { DataTexture, DoubleSide, EquirectangularReflectionMapping, MeshPhysicalNodeMaterial, SRGBColorSpace } from 'three/webgpu';

const run = (sim, input, steps) => {
  for (let i = 0; i < steps; i++) sim.step(SIM_DT, input);
};

test('Huayra Roadster constants match the work order', () => {
  assert.equal(SIM_DT, 1 / 240);
  assert.equal(HUAYRA.wheelbase, 2.795);
  assert.equal(HUAYRA.frontTrack, 1.7);
  assert.equal(HUAYRA.rearTrack, 1.67);
  assert.equal(HUAYRA.rollingRadius, 0.34);
  assert.deepEqual([...HUAYRA.ratios], [0, 3.1, 2.05, 1.55, 1.24, 1.03, 0.88, 0.74]);
  assert.equal(HUAYRA.gearCount, 7);
  assert.equal(HUAYRA.redline, 8500);
  assert.equal(HUAYRA.maxSpeedSlice, 61.1);
  assert.equal(HUAYRA.maxSpeedFull, 102.8);
  assert.equal(HUAYRA.cruiseSpeed, 24.0);
  assert.equal(HUAYRA.steerRate, 10);
  assert.equal(HUAYRA.throttleRate, 10);
  assert.equal(HUAYRA.brakeRate, 20);
  assert.deepEqual(HUAYRA.bank, { stiffness: 12.0, damping: 0.9 });
  assert.deepEqual(HUAYRA.dive, { stiffness: 11.0, damping: 0.75 });
  assert.deepEqual(HUAYRA.heave, { stiffness: 15.0, damping: 0.7 });
  assert.equal(HUAYRA.length, 4.625);
  assert.equal(HUAYRA.width, 2.036);
  assert.equal(HUAYRA.height, 1.169);
  assert.equal(HUAYRA.dryWeight, 1280);
});

test('Scenic Cruise drives 60 s without leaving the corridor', () => {
  const sim = new VehicleSim(sliceRoute, { startCruise: true });
  const input = createEmptyInput();
  let maxAbsLat = 0;
  let stayedCruise = true;
  let minSpeedAfterLaunch = Infinity;
  let wraps = 0;
  let prevS = sim.s;
  const steps = 60 * 240;
  for (let i = 0; i < steps; i++) {
    sim.step(SIM_DT, input);
    maxAbsLat = Math.max(maxAbsLat, Math.abs(sim.lateralOffset));
    assert.ok(Math.abs(sim.lateralOffset) <= 2.4 + 1e-9, `left corridor at step ${i}: ${sim.lateralOffset}`);
    assert.ok(Number.isFinite(sim.s) && sim.s >= 0 && sim.s < 1000);
    if (!sim.cruise) stayedCruise = false;
    if (i > 240 * 8) minSpeedAfterLaunch = Math.min(minSpeedAfterLaunch, sim.speed);
    if (sim.s < prevS) wraps++;
    prevS = sim.s;
  }
  assert.ok(stayedCruise, 'cruise stays engaged with no driver input');
  assert.ok(maxAbsLat < 1.25, `lane following error stays small (max |lat| ${maxAbsLat.toFixed(3)})`);
  assert.ok(Math.abs(sim.speed - 24.0) < 0.35, `cruise speed ${sim.speed.toFixed(2)} m/s`);
  assert.ok(minSpeedAfterLaunch > 23.3, `speed holds after launch (min ${minSpeedAfterLaunch.toFixed(2)})`);
  assert.ok(sim.gear >= 2 && sim.gear <= 7, `auto-shifted up (gear ${sim.gear})`);
  assert.ok(sim.rpm > 2500 && sim.rpm < 5200, `cruise rpm in band (${sim.rpm.toFixed(0)})`);
  assert.ok(wraps >= 1, 'completed at least one wrapped lap in 60 s');
  assert.ok(Math.abs(sim.lateralOffset - sim.cruiseController.laneTarget) < 0.2, 'holds the lane target');
  // 60 s at ~24 m/s is about 1.44 km, i.e. one wrap of the 1 km slice.
  assert.ok(Math.abs(sim.time - 60) < 1e-6, `sim clock ${sim.time}`);
});

test('Scenic Cruise handles the full 1 km slice including the causeway', () => {
  const sim = new VehicleSim(sliceRoute, { startCruise: true });
  const input = createEmptyInput();
  // Enter the causeway approach already at cruise speed in third gear.
  sim.reset(CAUSEWAY_START - 6 * 24, true);
  sim.speed = 24;
  sim.gear = 3;
  sim.rpm = sim.wheelDrivenRpm();
  let maxAbsLat = 0;
  let minSpeed = Infinity;
  let maxSpeed = 0;
  for (let i = 0; i < 20 * 240; i++) {
    sim.step(SIM_DT, input);
    maxAbsLat = Math.max(maxAbsLat, Math.abs(sim.lateralOffset));
    if (i > 240 * 2) {
      minSpeed = Math.min(minSpeed, sim.speed);
      maxSpeed = Math.max(maxSpeed, sim.speed);
    }
  }
  assert.ok(maxAbsLat < 1.25, `lane hold on causeway (max |lat| ${maxAbsLat.toFixed(3)})`);
  assert.ok(minSpeed > 23.2 && maxSpeed < 24.8, `speed on causeway ${minSpeed.toFixed(2)}..${maxSpeed.toFixed(2)}`);
  assert.ok(sim.cruise);
});

test('manual start engages first gear and shifts up', () => {
  const sim = new VehicleSim(sliceRoute, { startCruise: false });
  const input = createEmptyInput();
  // Select neutral, then first gear, then floor the throttle.
  input.gearSelect = 0;
  sim.step(SIM_DT, input);
  input.gearSelect = -1;
  assert.equal(sim.gear, 0);
  input.gearSelect = 1;
  sim.step(SIM_DT, input);
  input.gearSelect = -1;
  assert.equal(sim.gear, 1);
  assert.ok(sim.shiftTimer > 0, 'shift torque cut armed');
  input.throttle = true;
  let shiftedAt = -1;
  for (let i = 0; i < 240 * 6; i++) {
    sim.step(SIM_DT, input);
    assert.equal(sim.cruise, false, 'held throttle keeps manual mode');
    if (i > 30) assert.ok(sim.gear === 1 || sim.gear === 2);
    if (shiftedAt < 0 && sim.gear === 1 && sim.rpm > 4300) {
      input.shiftUp = true;
      shiftedAt = i;
    } else {
      input.shiftUp = false;
    }
    if (shiftedAt >= 0 && i === shiftedAt + 1) {
      assert.equal(sim.gear, 2, 'shiftUp moves to second gear');
      assert.ok(sim.shiftTimer > 0, 'second gear torque cut armed');
    }
  }
  assert.ok(shiftedAt > 0, 'reached shift rpm in first gear');
  assert.equal(sim.gear, 2);
  assert.ok(sim.speed > 30, `accelerates in second gear (${(sim.speed * 3.6).toFixed(1)} km/h)`);
  assert.ok(sim.s > 50, `travelled down the road (${sim.s.toFixed(1)} m)`);
});

test('full manual acceleration reaches the 61.1 m/s slice cap in seventh gear', () => {
  const sim = new VehicleSim(sliceRoute, { startCruise: false, maxSpeed: HUAYRA.maxSpeedSlice });
  const input = createEmptyInput();
  input.throttle = true;
  let shifts = 0;
  for (let i = 0; i < 240 * 40; i++) {
    // Manual throttle and shifts with a simple lane-following steering assist to stay on the road.
    input.steer = sim.cruiseController.steerTarget(
      sim.speed,
      sim.lateralOffset,
      sim.yaw,
      sim.curvature,
      maxSteerAngle(sim.speed),
    );
    sim.step(SIM_DT, input);
    if (sim.rpm > 5200 && sim.gear < 7 && sim.shiftTimer <= 0) {
      input.shiftUp = true;
      shifts++;
    } else {
      input.shiftUp = false;
    }
    assert.ok(sim.speed <= 61.1 + 1e-9, 'never exceeds the slice speed cap');
  }
  assert.equal(shifts, 6);
  assert.equal(sim.gear, 7);
  assert.ok(Math.abs(sim.speed - 61.1) < 0.05, `reaches cap (${sim.speed.toFixed(2)} m/s)`);
  assert.ok(sim.rpm > 4500 && sim.rpm < 6000, `seventh gear rpm ${sim.rpm.toFixed(0)}`);
});

test('rev limiter cuts torque at redline in manual mode', () => {
  const sim = new VehicleSim(sliceRoute, { startCruise: false });
  const input = createEmptyInput();
  input.gearSelect = 1;
  sim.step(SIM_DT, input);
  input.gearSelect = -1;
  input.throttle = true;
  run(sim, input, 240 * 7);
  assert.equal(sim.gear, 1, 'manual mode never auto-shifts');
  assert.ok(sim.rpm >= 8400 && sim.rpm < 8700, `pinned at redline (${sim.rpm.toFixed(0)})`);
  assert.ok(sim.accel < 2.0, 'no drive push past redline');
});

test('identical input replay is deterministic after 10,000 steps', () => {
  const script = (i) => {
    const phase = i % 2400;
    const input = createEmptyInput();
    if (phase < 500) {
      input.throttle = true;
      if (i % 3 === 0) input.steer = Math.sin(i * 0.017) * 0.6;
      if (phase === 300) input.shiftUp = true;
    } else if (phase < 900) {
      input.brake = phase > 700;
      input.steer = -0.3;
    } else if (phase < 1500) {
      input.throttle = true;
      input.steer = 0.25;
    } else if (phase < 2000) {
      // Hands-off: manual mode stays manual.
    } else {
      if (phase === 2000) input.cruiseToggle = true;
      input.brake = phase > 2250;
    }
    if (i === 600) input.shiftDown = true;
    if (i === 700) input.gearSelect = 3;
    if (i === 710) input.gearSelect = 0;
    if (i === 720) input.gearSelect = 1;
    if (i === 900) input.clutch = true;
    return input;
  };
  const a = new VehicleSim(sliceRoute);
  const b = new VehicleSim(sliceRoute);
  const inputA = createEmptyInput();
  const inputB = createEmptyInput();
  for (let i = 0; i < 10000; i++) {
    const src = script(i);
    // copy field by field (two independent input objects, same content)
    inputA.throttle = inputB.throttle = src.throttle;
    inputA.brake = inputB.brake = src.brake;
    inputA.steer = inputB.steer = src.steer;
    inputA.clutch = inputB.clutch = src.clutch;
    inputA.shiftUp = inputB.shiftUp = src.shiftUp;
    inputA.shiftDown = inputB.shiftDown = src.shiftDown;
    inputA.gearSelect = inputB.gearSelect = src.gearSelect;
    inputA.cruiseToggle = inputB.cruiseToggle = src.cruiseToggle;
    a.step(SIM_DT, inputA);
    b.step(SIM_DT, inputB);
    if (i % 1000 === 0) {
      assert.ok(Math.abs(a.s - b.s) <= 1e-6, `s diverged at step ${i}`);
    }
  }
  assert.ok(Math.abs(a.s - b.s) <= 1e-6, `s diff ${Math.abs(a.s - b.s)}`);
  assert.equal(a.s, b.s);
  assert.equal(a.speed, b.speed);
  assert.equal(a.gear, b.gear);
  assert.equal(a.rpm, b.rpm);
  assert.equal(a.lateralOffset, b.lateralOffset);
  assert.equal(a.yaw, b.yaw);
  assert.equal(a.wheelSpinFront, b.wheelSpinFront);
  assert.ok(a.s >= 0 && a.s < 1000);
});

test('free roam drives off road onto land and blocks water', () => {
  const land = new VehicleSim(sliceRoute, { startCruise: false });
  land.reset(100, false);
  const input = createEmptyInput();
  input.throttle = true;
  input.steer = -1;
  for (let i = 0; i < 240 * 6; i++) land.step(SIM_DT, input);
  assert.ok(Math.abs(land.lateralOffset) > 4.5, `steered off the road (lateral ${land.lateralOffset.toFixed(2)})`);
  assert.equal(land.offRoad, true, 'off-road surface state engaged');
  assert.equal(land.onRoad, false, 'left the road corridor');
  assert.ok(land.speed > 5, `still driving on land (${land.speed.toFixed(1)} m/s)`);
  assert.ok(Number.isFinite(land.surfaceY) && Math.abs(land.pitch) < 0.6, 'terrain-following pose is finite');

  const water = new VehicleSim(sliceRoute, { startCruise: false });
  water.reset(650, false);
  const causeway = sliceRoute.stationPose(650);
  water.heading = causeway.yaw - Math.PI / 2;
  water.speed = 15;
  const coast = createEmptyInput();
  for (let i = 0; i < 240 * 2; i++) {
    water.step(SIM_DT, coast);
    assert.ok(sliceRoute.nearest(water.x, water.z).d <= ROAD_WIDTH / 2 + 0.35, 'shoreline blocks entry into the tarn');
  }
  assert.ok(water.speed < 5, `water boundary bleeds speed (${water.speed.toFixed(1)} m/s)`);
});

test('driver input disengages Scenic Cruise and it stays manual', () => {
  const sim = new VehicleSim(sliceRoute, { startCruise: true });
  const input = createEmptyInput();
  run(sim, input, 240 * 6);
  assert.equal(sim.cruise, true);
  // Manual steering input disengages cruise.
  input.steer = 0.4;
  run(sim, input, 60);
  assert.equal(sim.cruise, false);
  // Release: manual mode does not auto-reengage.
  input.steer = 0;
  run(sim, input, 240 * 4);
  assert.equal(sim.cruise, false, 'stays manual without a cruise toggle');
  input.cruiseToggle = true;
  sim.step(SIM_DT, input);
  clearInputEdges(input);
  assert.equal(sim.cruise, true, 'T re-engages Scenic Cruise');
});

test('manual default and T toggles Scenic Cruise off and on', () => {
  const sim = new VehicleSim(sliceRoute);
  const input = createEmptyInput();
  run(sim, input, 240 * 4);
  assert.equal(sim.cruise, false, 'starts manual and stays stationary');
  assert.equal(sim.speed, 0, 'does not drive itself');
  input.cruiseToggle = true;
  sim.step(SIM_DT, input);
  clearInputEdges(input);
  assert.equal(sim.cruise, true, 'T engages Scenic Cruise');
  run(sim, input, 240 * 4);
  assert.equal(sim.cruise, true, 'Scenic Cruise stays engaged with no driver input');
  input.cruiseToggle = true;
  sim.step(SIM_DT, input);
  clearInputEdges(input);
  assert.equal(sim.cruise, false, 'T disengages Scenic Cruise');
  run(sim, input, 240 * 4);
  assert.equal(sim.cruise, false, 'no auto-reengage');
});

test('turbo boost builds after throttle input and bleeds off', () => {
  const sim = new VehicleSim(sliceRoute, { startCruise: false });
  const input = createEmptyInput();
  input.gearSelect = 2;
  sim.step(SIM_DT, input);
  input.gearSelect = -1;
  input.throttle = true;
  run(sim, input, 24);
  const early = sim.boost;
  run(sim, input, 120);
  const late = sim.boost;
  assert.ok(late > early && late > early + 0.15, `boost rises (${early.toFixed(2)} -> ${late.toFixed(2)})`);
  input.throttle = false;
  run(sim, input, 180);
  assert.ok(sim.boost < late * 0.5, `boost bleeds off (${sim.boost.toFixed(2)})`);
});

test('wheels spin from speed / rollingRadius and steer from input', () => {
  const sim = new VehicleSim(sliceRoute, { startCruise: false });
  const input = createEmptyInput();
  input.gearSelect = 1;
  sim.step(SIM_DT, input);
  input.gearSelect = -1;
  input.throttle = true;
  input.steer = 0.6;
  let distance = 0;
  const spin0 = sim.wheelSpinFront;
  for (let i = 0; i < 240; i++) {
    const vBefore = sim.speed;
    sim.step(SIM_DT, input);
    distance += ((vBefore + sim.speed) * 0.5) * SIM_DT;
  }
  const expectedSpin = distance / HUAYRA.rollingRadius;
  const actualSpin = sim.wheelSpinFront - spin0;
  assert.ok(Math.abs(actualSpin - expectedSpin) / expectedSpin < 0.01, `spin integral ${actualSpin.toFixed(3)} vs ${expectedSpin.toFixed(3)}`);
  assert.ok(sim.steering > 0.5, 'steering moved toward input');
  assert.ok(sim.steerAngle > 0, 'positive steering turns wheels left');
  assert.ok(Math.abs(sim.steerAngle) <= maxSteerAngle(sim.speed) + 1e-9, 'steer angle respects speed limit');
  // Steering rate limit: 10 /s means steering can move at most 10 * dt per step.
  const s2 = new VehicleSim(sliceRoute, { startCruise: false });
  const i2 = createEmptyInput();
  i2.steer = 1;
  s2.step(SIM_DT, i2);
  assert.ok(Math.abs(s2.steering - 10 * SIM_DT) < 1e-9, 'steering rate 10/s');
});

test('body spring-damper states respond to braking and cornering', () => {
  const sim = new VehicleSim(sliceRoute, { startCruise: true });
  const input = createEmptyInput();
  run(sim, input, 240 * 6);
  // Brake hard in manual mode.
  input.brake = true;
  run(sim, input, 70);
  assert.ok(sim.dive < -0.002, `dive nose-down under braking (${sim.dive.toFixed(4)})`);
  input.brake = false;
  input.throttle = true;
  input.steer = 0.8;
  run(sim, input, 60);
  assert.ok(Math.abs(sim.bank) > 0.005, `bank rolls in corner (${sim.bank.toFixed(4)})`);
  assert.ok(Math.abs(sim.heave) < 0.1, 'heave stays small');
});

test('Huayra Roadster procedural model satisfies the asset contract', () => {
  const mats = createFallbackMaterials();
  const model = createHuayraRoadster(mats);
  const names = ['HuayraRoadster', 'Body', 'PaintShell', 'CarbonAero', 'Glasshouse', 'ChromeTrim', 'LightsFront', 'LightsRear',
    'Interior', 'Dash', 'CentreConsole', 'Seats', 'SteeringWheel', 'DriverRig',
    'WheelFL', 'WheelFR', 'WheelRL', 'WheelRR', 'ShadowProxy'];
  for (const n of names) assert.ok(model.root.getObjectByName(n), `missing node ${n}`);
  for (const w of ['FL', 'FR', 'RL', 'RR']) {
    const g = model.root.getObjectByName('Wheel' + w);
    for (const part of ['Tyre', 'Rim', 'BrakeDisc', 'Caliper']) {
      assert.ok(g.getObjectByName(part), `Wheel${w} missing ${part}`);
    }
  }
  for (const slot of ['paint', 'carbon', 'glass', 'chrome', 'rubber', 'rim', 'brake', 'interior', 'lens']) {
    assert.ok(mats[slot], `missing material slot ${slot}`);
  }
  const dims = model.dimensions;
  assert.equal(dims.wheelbase, 2.795);
  // Front wheels steer, all four spin.
  applyWheelRig(model.wheels, 0.2, 1.5, 1.5);
  assert.equal(model.wheels.FL.steer.rotation.y, 0.2);
  assert.equal(model.wheels.FR.steer.rotation.y, 0.2);
  assert.equal(model.wheels.RL.steer.rotation.y, 0);
  assert.equal(model.wheels.RL.spin.rotation.x, -1.5);
  assert.equal(model.wheels.FL.spin.rotation.x, -1.5);
  // Wheel hubs sit at the track/wheelbase positions and touch the ground.
  const fl = model.root.getObjectByName('WheelFL');
  assert.ok(Math.abs(fl.position.x - -0.85) < 1e-9);
  assert.ok(Math.abs(fl.position.z - -1.3975) < 1e-9);
  assert.ok(Math.abs(fl.position.y - 0.331) < 1e-9);
  const rr = model.root.getObjectByName('WheelRR');
  assert.ok(Math.abs(rr.position.x - 0.835) < 1e-9);
  assert.ok(Math.abs(rr.position.z - 1.3975) < 1e-9);
  assert.ok(Math.abs(rr.position.y - 0.355) < 1e-9);
});

test('Lookdev material slots, optional caliper/exhaust and environment texture hold the contract', () => {
  const mats = createCarMaterials();
  const slots = ['paint', 'carbon', 'glass', 'chrome', 'rubber', 'rim', 'brake', 'interior', 'lens', 'lensRear', 'caliper', 'exhaust'];
  for (const slot of slots) assert.ok(mats[slot], `missing lookdev slot ${slot}`);
  assert.ok(mats.paint instanceof MeshPhysicalNodeMaterial);
  assert.ok(mats.carbon instanceof MeshPhysicalNodeMaterial);
  assert.ok(mats.glass instanceof MeshPhysicalNodeMaterial);
  assert.ok(mats.paint.colorNode && mats.paint.roughnessNode && mats.paint.clearcoatNode && mats.paint.clearcoatRoughnessNode);
  assert.ok(mats.carbon.colorNode && mats.carbon.roughnessNode && mats.carbon.clearcoatNode);
  assert.equal(mats.glass.transparent, true);
  assert.equal(mats.glass.depthWrite, false);
  assert.equal(mats.glass.side, DoubleSide);
  assert.equal(mats.glass.transmission, 0);
  assert.ok(mats.glass.opacityNode, 'glass exposes a Fresnel opacity node');
  const model = createHuayraRoadster(mats);
  assert.equal(model.root.getObjectByName('Caliper').material, mats.caliper);
  assert.equal(model.root.getObjectByName('ExhaustTip').material, mats.exhaust);
  assert.ok(model.root.getObjectByName('WheelFL').getObjectByName('RimSpoke'));
  const fb = createFallbackMaterials();
  assert.ok(fb.caliper && fb.exhaust, 'fallback keeps optional slots');

  const env = createEnvironmentTexture({ x: -0.42, y: 0.62, z: 0.66 });
  assert.ok(env instanceof DataTexture);
  assert.equal(env.mapping, EquirectangularReflectionMapping);
  assert.equal(env.colorSpace, SRGBColorSpace);
  assert.equal(env.image.width, 256);
  assert.equal(env.image.height, 128);
  assert.ok(env.version > 0, 'needsUpdate marks the environment texture dirty');
  const rowMean = (row) => {
    const d = env.image.data;
    const sum = [0, 0, 0];
    for (let x = 0; x < env.image.width; x++) {
      const i = (row * env.image.width + x) * 4;
      sum[0] += d[i];
      sum[1] += d[i + 1];
      sum[2] += d[i + 2];
    }
    return sum.map((v) => v / env.image.width);
  };
  const zenith = rowMean(env.image.height - 1);
  const nadir = rowMean(0);
  assert.ok(zenith[2] > zenith[0] + 15, `zenith row is blue (${zenith.map((v) => v.toFixed(0))})`);
  assert.ok(nadir[0] + nadir[1] + nadir[2] < 90, `nadir row is dark ground (${nadir.map((v) => v.toFixed(0))})`);
});

test('car world pose sits on the road surface for every station and heading', () => {
  const out = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, altitude: 0, coast: 0, water: 0, snow: 0, forest: 0, rock: 0 };
  const scratch = { ...out };
  for (const s of [0, 123.4, 250, 499.2, 650, 798.9, 827.1, 950]) {
    const sim = new VehicleSim(sliceRoute, { startCruise: false });
    sim.reset(s, false);
    sim.heading = sliceRoute.stationPose(s).yaw + 0.05;
    sim.yaw = 0.05;
    sim.worldPose(out, scratch);
    const p = sliceRoute.stationPose(s);
    const rx = Math.cos(p.yaw);
    const rz = -Math.sin(p.yaw);
    assert.ok(Math.abs(out.y - p.y) < 1e-9, `car y equals road y at s=${s}`);
    assert.ok(Math.abs(out.pitch - p.pitch) < 1e-9, `car pitch follows road at s=${s}`);
    assert.ok(Math.abs(out.yaw - (p.yaw + 0.05)) < 1e-9, `car yaw combines road yaw and heading offset at s=${s}`);
    const dx = out.x - p.x;
    const dz = out.z - p.z;
    assert.ok(Math.abs(dx * rx + dz * rz - 1.1) < 1e-9, `lateral offset applied along road right at s=${s}`);
    assert.ok(Math.abs(dx * -rz + dz * rx) < 1e-9, `no along-road offset at s=${s}`);
  }
});
