// 240 Hz arcade vehicle simulation. Allocation-free and deterministic in steady state.
import type { Route, StationPose } from '../route/route';
import { ScenicCruise, type Pedals } from './cruise';
import { GEAR_RATIOS, HUAYRA, maxSteerAngle } from './spec';
import {
  OFF_ROAD_BRAKE_SCALE,
  OFF_ROAD_DRAG_SCALE,
  OFF_ROAD_ROLLING_RESISTANCE,
  OFF_ROAD_TRACTION_SCALE,
  type DriveSurface,
  sampleDriveSurface,
  surfaceHeightAt,
} from '../world/drive-surface';

export interface DriveInput {
  throttle: boolean;
  brake: boolean;
  /** -1 = right, +1 = left. */
  steer: number;
  clutch: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
  /** -1 = no request, 0 = neutral, 1..7 = direct gear. */
  gearSelect: number;
  cruiseToggle: boolean;
}

export function createEmptyInput(): DriveInput {
  return { throttle: false, brake: false, steer: 0, clutch: false, shiftUp: false, shiftDown: false, gearSelect: -1, cruiseToggle: false };
}

export function clearInputEdges(input: DriveInput): void {
  input.shiftUp = false;
  input.shiftDown = false;
  input.gearSelect = -1;
  input.cruiseToggle = false;
}

export interface VehicleSimOptions {
  /** Speed cap in m/s; defaults to the 61.1 m/s slice cap. */
  maxSpeed?: number;
  initialS?: number;
  startCruise?: boolean;
}

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

function wrapAngle(a: number): number {
  if (a > Math.PI) return a - Math.PI * 2;
  if (a < -Math.PI) return a + Math.PI * 2;
  return a;
}

function approach(current: number, target: number, maxDelta: number): number {
  const d = target - current;
  if (d > maxDelta) return current + maxDelta;
  if (d < -maxDelta) return current - maxDelta;
  return target;
}

export class VehicleSim {
  readonly route: Route;
  readonly cruiseController = new ScenicCruise();
  readonly maxSpeed: number;

  // World-space pose and surface state
  x = 0;
  z = 0;
  /** World heading in radians; forward is (-sin(heading), -cos(heading)). */
  heading = 0;
  surfaceY = 0;
  onRoad = true;
  offRoad = false;
  /** Terrain-following roll angle in radians. */
  roll = 0;

  // Longitudinal state
  s = 0;
  speed = 0;
  accel = 0;
  gear: number = 1;
  clutch: number = 1;
  rpm: number = HUAYRA.idleRpm;
  boost: number = 0;
  throttle = 0;
  brake = 0;
  shiftTimer = 0;

  // Steering / lateral state (yaw is heading relative to the route tangent)
  steering = 0;
  steerAngle = 0;
  lateralOffset = 0;
  yaw = 0;

  // Road-relative derived state
  curvature = 0;
  pitch = 0;
  yawRateWorld = 0;
  sDot = 0;

  // Body spring-damper states
  heave = 0;
  heaveVel = 0;
  bank = 0;
  bankVel = 0;
  dive = 0;
  diveVel = 0;

  // Wheel visual angles (rad)
  wheelSpinFront = 0;
  wheelSpinRear = 0;

  // Mode
  cruise = false;
  time = 0;

  private readonly pose: StationPose = {
    x: 0, y: 0, z: 0, yaw: 0, pitch: 0, altitude: 0, coast: 0, water: 0, snow: 0, forest: 0, rock: 0,
  };
  private readonly pedals: Pedals = { throttle: 0, brake: 0 };
  private readonly surface: DriveSurface = { s: 0, d: 0, routeY: 0, height: 0, onRoad: true, drivable: true };
  private readonly proposed: DriveSurface = { s: 0, d: 0, routeY: 0, height: 0, onRoad: true, drivable: true };

  constructor(route: Route, options: VehicleSimOptions = {}) {
    this.route = route;
    this.maxSpeed = options.maxSpeed ?? HUAYRA.maxSpeedSlice;
    this.reset(options.initialS ?? 0, options.startCruise ?? false);
  }

  reset(s = 0, startCruise = false): void {
    this.s = this.route.wrap(s);
    const pose = this.route.stationPose(this.s, this.pose);
    const rx = Math.cos(pose.yaw);
    const rz = -Math.sin(pose.yaw);
    this.x = pose.x + rx * this.cruiseController.laneTarget;
    this.z = pose.z + rz * this.cruiseController.laneTarget;
    this.heading = pose.yaw;
    this.surfaceY = pose.y;
    this.onRoad = true;
    this.offRoad = false;
    this.roll = 0;
    this.speed = 0;
    this.accel = 0;
    this.gear = 1;
    this.clutch = 1;
    this.rpm = HUAYRA.idleRpm;
    this.boost = 0;
    this.throttle = 0;
    this.brake = 0;
    this.shiftTimer = 0;
    this.steering = 0;
    this.steerAngle = 0;
    this.lateralOffset = this.cruiseController.laneTarget;
    this.yaw = 0;
    this.curvature = this.route.curvatureAt(this.s);
    this.pitch = pose.pitch;
    this.yawRateWorld = 0;
    this.sDot = 0;
    this.heave = 0;
    this.heaveVel = 0;
    this.bank = 0;
    this.bankVel = 0;
    this.dive = 0;
    this.diveVel = 0;
    this.wheelSpinFront = 0;
    this.wheelSpinRear = 0;
    this.cruise = startCruise;
    this.time = 0;
  }

  /** Engine rpm that would result from the current speed in the current gear. */
  wheelDrivenRpm(): number {
    const ratio = GEAR_RATIOS[this.gear];
    const wheelRpm = (this.speed / HUAYRA.rollingRadius) * (60 / (Math.PI * 2));
    return wheelRpm * ratio * HUAYRA.finalDrive;
  }

  get speedKmh(): number {
    return this.speed * 3.6;
  }

  step(dt: number, input: DriveInput): void {
    const H = HUAYRA;
    const held =
      input.throttle || input.brake || input.steer !== 0 || input.clutch || input.shiftUp || input.shiftDown || input.gearSelect >= 0;

    // 1. Mode and hands-free timer.
    if (input.cruiseToggle) {
      this.cruise = !this.cruise;
      if (this.cruise && this.gear === 0) this.gear = 1;
    } else if (held) {
      this.cruise = false;
    }

    // 2. Driver-requested shifts (manual or override).
    if (input.gearSelect >= 0) {
      const g = clamp(input.gearSelect, 0, H.gearCount) | 0;
      if (g !== this.gear) {
        this.gear = g;
        this.shiftTimer = g > 0 ? H.shiftTime : 0;
      }
    } else if (input.shiftUp) {
      if (this.gear < H.gearCount) {
        this.gear++;
        this.shiftTimer = H.shiftTime;
      }
    } else if (input.shiftDown) {
      if (this.gear > 0) {
        this.gear--;
        this.shiftTimer = this.gear > 0 ? H.shiftTime : 0;
      }
    }
    if (this.shiftTimer > 0) this.shiftTimer = Math.max(0, this.shiftTimer - dt);

    // 3. Targets for steering and pedals.
    const maxSteer = maxSteerAngle(this.speed);
    let steerTarget: number;
    let throttleTarget: number;
    let brakeTarget: number;
    if (this.cruise) {
      if (this.shiftTimer <= 0) {
        const dir = this.cruiseController.autoShift(this.gear, this.rpm);
        if (dir > 0) {
          this.gear++;
          this.shiftTimer = H.shiftTime;
        } else if (dir < 0) {
          this.gear--;
          this.shiftTimer = H.shiftTime;
        }
      }
      this.cruiseController.updateSpeed(this.speed, this.pedals);
      throttleTarget = this.pedals.throttle;
      brakeTarget = this.pedals.brake;
      steerTarget = this.cruiseController.steerTarget(this.speed, this.lateralOffset, this.yaw, this.curvature, maxSteer);
    } else {
      throttleTarget = input.throttle ? 1 : 0;
      brakeTarget = input.brake ? 1 : 0;
      steerTarget = clamp(input.steer, -1, 1);
    }

    // 4. Rate-limited control surfaces.
    this.throttle = approach(this.throttle, throttleTarget, H.throttleRate * dt);
    this.brake = approach(this.brake, brakeTarget, H.brakeRate * dt);
    this.steering = approach(this.steering, steerTarget, H.steerRate * dt);
    this.clutch = approach(this.clutch, input.clutch ? 0 : 1, H.clutchRate * dt);

    // 5. Engine, turbo and gearbox state.
    const ratio = GEAR_RATIOS[this.gear];
    const wheelRpm = this.wheelDrivenRpm();
    let rpmTarget: number;
    if (this.gear === 0 || this.clutch < 0.05) {
      rpmTarget = H.idleRpm + this.throttle * (H.redline - H.idleRpm) * 0.9;
    } else {
      const launch = H.idleRpm + this.throttle * 2800 * clamp(1 - this.speed / 8, 0, 1);
      rpmTarget = Math.max(H.idleRpm, wheelRpm, launch);
    }
    this.rpm += clamp(rpmTarget - this.rpm, -H.rpmFallRate * dt, H.rpmRiseRate * dt);

    if (this.throttle > 0.05) {
      this.boost = clamp(this.boost + (dt * (this.throttle * 1.15 - this.boost)) / H.turboSpool, 0, 1);
    } else {
      this.boost = clamp(this.boost - (dt * this.boost) / H.turboBlowoff, 0, 1);
    }

    // 6. Longitudinal forces, with road grip and off-road traction/slope losses.
    const offRoad = this.offRoad;
    let drive = 0;
    if (ratio > 0 && this.shiftTimer <= 0 && this.rpm < H.redline && this.throttle > 0.001) {
      const rev = clamp(this.rpm / H.redline, 0, 1);
      const torque = H.peakTorque * (0.55 + 0.45 * Math.sin(Math.PI * rev)) * this.throttle * (0.55 + 0.45 * this.boost);
      const tractionCap = H.maxTraction * (offRoad ? OFF_ROAD_TRACTION_SCALE : 1);
      drive = Math.min(tractionCap, (torque * ratio * H.finalDrive * H.efficiency) / H.rollingRadius) * this.clutch;
    }
    const drag = H.dragCoeff * (offRoad ? OFF_ROAD_DRAG_SCALE : 1) * this.speed * this.speed;
    const rolling = (offRoad ? OFF_ROAD_ROLLING_RESISTANCE : H.rollingResistance) * clamp(this.speed / 0.5, 0, 1);
    // Small off-throttle engine braking when in gear and clutch is engaged.
    const engineBrake = this.gear > 0 && this.clutch > 0.5 ? (1 - this.throttle) * ratio * 22 * this.clutch : 0;
    const slopeAccel = offRoad ? -9.81 * Math.sin(this.pitch) : 0;
    const brakeDecel = this.brake * H.maxBrakeDecel * (offRoad ? OFF_ROAD_BRAKE_SCALE : 1);
    let nextSpeed = this.speed + ((drive - drag - rolling - engineBrake) / H.dryWeight - brakeDecel + slopeAccel) * dt;
    if (nextSpeed < 0) nextSpeed = 0;
    if (nextSpeed > this.maxSpeed) nextSpeed = this.maxSpeed;
    this.accel = (nextSpeed - this.speed) / dt;
    this.speed = nextSpeed;

    // 7. World-space heading and position integration with land/water constraints.
    const kappa = this.route.curvatureAt(this.s);
    const steerAngle = this.steering * maxSteer;
    const yawRateWorld = (this.speed / H.wheelbase) * Math.tan(steerAngle);
    const heading = wrapAngle(this.heading + yawRateWorld * dt);
    const fx = -Math.sin(heading);
    const fz = -Math.cos(heading);
    const nx = this.x + fx * this.speed * dt;
    const nz = this.z + fz * this.speed * dt;
    const proposed = sampleDriveSurface(nx, nz, this.proposed);
    if (proposed.drivable) {
      this.x = nx;
      this.z = nz;
    } else {
      // Shoreline or outer terrain boundary: do not enter the water, bleed speed.
      this.speed = Math.max(0, this.speed - H.maxBrakeDecel * 2.5 * dt);
    }

    const surf = sampleDriveSurface(this.x, this.z, this.surface);
    this.onRoad = surf.onRoad;
    this.offRoad = !surf.onRoad;
    this.surfaceY = surf.height;
    this.s = surf.s;
    const pose = this.route.stationPose(this.s, this.pose);
    const dx = this.x - pose.x;
    const dz = this.z - pose.z;
    const rx = Math.cos(pose.yaw);
    const rz = -Math.sin(pose.yaw);
    this.lateralOffset = dx * rx + dz * rz;
    this.heading = heading;
    this.yaw = wrapAngle(heading - pose.yaw);
    this.curvature = this.route.curvatureAt(this.s);
    this.steerAngle = steerAngle;
    this.yawRateWorld = yawRateWorld;
    this.sDot = this.speed * Math.cos(this.yaw);
    this.time += dt;

    // 8. Terrain-following pose and body spring-dampers.
    if (surf.onRoad) {
      this.pitch = pose.pitch;
      this.roll = 0;
    } else {
      const fx2 = -Math.sin(heading);
      const fz2 = -Math.cos(heading);
      const rx2 = Math.cos(heading);
      const rz2 = -Math.sin(heading);
      const hF = surfaceHeightAt(this.x + fx2 * 2.5, this.z + fz2 * 2.5);
      const hB = surfaceHeightAt(this.x - fx2 * 2.5, this.z - fz2 * 2.5);
      const hR = surfaceHeightAt(this.x + rx2 * 0.85, this.z + rz2 * 0.85);
      const hL = surfaceHeightAt(this.x - rx2 * 0.85, this.z - rz2 * 0.85);
      this.pitch = clamp(Math.atan2(hF - hB, 5), -0.55, 0.55);
      this.roll = clamp(Math.atan2(hR - hL, 1.7), -0.4, 0.4);
    }
    const aLat = this.speed * yawRateWorld;
    const bankTarget = clamp(-aLat * 0.006, -0.085, 0.085);
    this.bankVel += (-H.bank.stiffness * (this.bank - bankTarget) - H.bank.damping * this.bankVel) * dt;
    this.bank += this.bankVel * dt;

    const diveTarget = clamp(this.accel * 0.0035, -0.045, 0.045);
    this.diveVel += (-H.dive.stiffness * (this.dive - diveTarget) - H.dive.damping * this.diveVel) * dt;
    this.dive += this.diveVel * dt;

    let heaveTarget: number;
    if (surf.onRoad) {
      const pitchSecond =
        (this.route.pitchAt(this.s + 4) - 2 * pose.pitch + this.route.pitchAt(this.s - 4)) / 16;
      heaveTarget = clamp(-pitchSecond * this.speed * this.speed * 1.2, -0.04, 0.04);
    } else {
      const fx3 = -Math.sin(heading);
      const fz3 = -Math.cos(heading);
      const hF4 = surfaceHeightAt(this.x + fx3 * 4, this.z + fz3 * 4);
      const hB4 = surfaceHeightAt(this.x - fx3 * 4, this.z - fz3 * 4);
      const second = (hF4 - 2 * surf.height + hB4) / 16;
      heaveTarget = clamp(-second * this.speed * this.speed * 1.2, -0.06, 0.06);
    }
    this.heaveVel += (-H.heave.stiffness * (this.heave - heaveTarget) - H.heave.damping * this.heaveVel) * dt;
    this.heave += this.heaveVel * dt;

    // 9. Wheel spin.
    const dSpin = (this.speed / H.rollingRadius) * dt;
    this.wheelSpinFront += dSpin;
    this.wheelSpinRear += dSpin;
  }

  /** World pose of the car on the road or off-road terrain. */
  worldPose(out: StationPose, poseScratch?: StationPose): StationPose {
    const pose = this.route.stationPose(this.s, poseScratch);
    out.x = this.x;
    out.z = this.z;
    out.y = this.surfaceY;
    out.yaw = this.heading;
    out.pitch = this.pitch;
    out.altitude = this.surfaceY;
    out.coast = pose.coast;
    out.water = pose.water;
    out.snow = pose.snow;
    out.forest = pose.forest;
    out.rock = pose.rock;
    return out;
  }
}
