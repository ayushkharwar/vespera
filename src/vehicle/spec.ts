// Vehicle constants. Physics/route code is vehicle-agnostic; this file and huayra.ts are the car-specific layer.

export interface SpringSpec {
  stiffness: number;
  damping: number;
}

export const HUAYRA = {
  // Reference dimensions (metres, kg)
  length: 4.625,
  width: 2.036,
  height: 1.169,
  wheelbase: 2.795,
  frontTrack: 1.7,
  rearTrack: 1.67,
  frontRadius: 0.331,
  rearRadius: 0.355,
  rollingRadius: 0.34,
  dryWeight: 1280,

  // Gearbox: 7-speed sequential automated manual (index 0 = neutral)
  ratios: [0, 3.1, 2.05, 1.55, 1.24, 1.03, 0.88, 0.74],
  gearCount: 7,
  redline: 8500,
  idleRpm: 1000,

  // Speeds (m/s)
  maxSpeedSlice: 61.1, // 220 km/h
  maxSpeedFull: 102.8, // 370 km/h
  cruiseSpeed: 24.0, // 86 km/h
  cruiseReengage: 2.5, // s
  cruiseUpshiftRpm: 5000,
  cruiseDownshiftRpm: 2000,

  // Input response rates (1/s)
  steerRate: 10,
  throttleRate: 10,
  brakeRate: 20,

  // Body spring-dampers (stiffness, damping)
  bank: { stiffness: 12.0, damping: 0.9 } as SpringSpec,
  dive: { stiffness: 11.0, damping: 0.75 } as SpringSpec,
  heave: { stiffness: 15.0, damping: 0.7 } as SpringSpec,

  // Driver model (arcade) assumptions, not in the work order table
  lateralLimit: 2.4,
  maxSteerAngle: 0.55,
  /** Lateral acceleration budget used to limit steering angle at speed (m/s^2). */
  steerAccelBudget: 14.0,
  finalDrive: 4.0,
  peakTorque: 1000, // Nm
  efficiency: 0.9,
  maxTraction: 12800, // N, launch traction clamp
  dragCoeff: 0.39, // N / (m/s)^2
  rollingResistance: 160, // N
  maxBrakeDecel: 11.5, // m/s^2
  shiftTime: 0.12, // s torque cut per shift
  turboSpool: 0.32, // s
  turboBlowoff: 0.5, // s
  rpmRiseRate: 9000, // rpm/s
  rpmFallRate: 7000, // rpm/s
  clutchRate: 6, // 1/s
} as const;

export const SIM_DT = 1 / 240;
export const GEAR_RATIOS: readonly number[] = HUAYRA.ratios;

/** Maximum front steering angle (rad) at a given speed. */
export function maxSteerAngle(speed: number): number {
  const v = Math.max(Math.abs(speed), 0.1);
  const dynamicLimit = Math.atan((HUAYRA.steerAccelBudget * HUAYRA.wheelbase) / (v * v));
  return Math.min(HUAYRA.maxSteerAngle, dynamicLimit);
}
