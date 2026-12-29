// Scenic Cruise: lane-keeping and speed PD controller plus automatic shift policy.
import { HUAYRA } from './spec';

export interface Pedals {
  throttle: number;
  brake: number;
}

const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);

export class ScenicCruise {
  /** Right-lane centre offset from the route centreline (metres). */
  laneTarget = 1.1;
  /** Proportional gain on lateral error (rad of heading per metre). */
  kLat = 0.025;
  /** Proportional gain on heading error (1/s). */
  kHead = 1.6;
  /** Proportional gain on speed error (m/s^2 per m/s). */
  kSpeed = 2.2;
  /** Gain from desired acceleration to throttle / brake. */
  accelToThrottle = 8.5;
  accelToBrake = 11.0;

  /**
   * Returns the normalised steering target in [-1, 1] (positive = left) that drives
   * lateral offset toward the lane target and relative heading toward zero.
   */
  steerTarget(speed: number, lateralOffset: number, yaw: number, curvature: number, maxSteer: number): number {
    const v = Math.max(speed, 1.5);
    const yawDes = clamp(-this.kLat * (this.laneTarget - lateralOffset), -0.25, 0.25);
    const sDot = speed * Math.cos(yaw);
    const yawRateDes = this.kHead * (yawDes - yaw) + curvature * sDot;
    const delta = Math.atan((HUAYRA.wheelbase / v) * yawRateDes);
    return clamp(delta / maxSteer, -1, 1);
  }

  /** Writes throttle/brake targets in [0, 1] for the cruise speed. */
  updateSpeed(speed: number, out: Pedals): void {
    const accelDes = clamp(this.kSpeed * (HUAYRA.cruiseSpeed - speed), -14, 14);
    if (accelDes >= 0) {
      out.throttle = clamp(accelDes / this.accelToThrottle, 0, 1);
      out.brake = 0;
    } else {
      out.throttle = 0;
      out.brake = clamp(-accelDes / this.accelToBrake, 0, 1);
    }
  }

  /** Automatic sequential shift policy: -1 down, +1 up, 0 hold. */
  autoShift(gear: number, rpm: number): number {
    if (gear === 0) return 1;
    if (rpm > HUAYRA.cruiseUpshiftRpm && gear < HUAYRA.gearCount) return 1;
    if (rpm < HUAYRA.cruiseDownshiftRpm && gear > 1) return -1;
    return 0;
  }
}
