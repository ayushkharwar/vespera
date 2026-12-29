# Vespera slice

Vespera is an original scenic driving demo. This repository holds the M0 to M3 core and look development slice: a 1 km caldera tarn route, a procedural Pagani Huayra Roadster fan model, a 240 Hz arcade vehicle model, a Three.js 0.188 WebGPU + TSL renderer, and runtime quality controls with dynamic resolution.

**Fan-made, non-commercial. Not affiliated with Pagani.** All geometry, terrain, shaders, and code are original. No official models, photos, badges, logos, paints, or trade dress are used.

## Commands

```sh
npm install --include=dev
npm run dev
npm run build
npm test
python3 scripts/verify-browser.py
```

`npm run dev` serves on `http://127.0.0.1:5173`. Use `?quality=high|medium|low` to pick a budget.

## Controls

| Key | Action |
|---|---|
| W / S | Throttle / brake |
| A / D | Steer left / right |
| Q / E | Shift down / up |
| 1 to 7, 0 | Select gear, or neutral |
| X | Hold clutch |
| T | Toggle Scenic Cruise |
| C | Cycle camera: Chase, Cinema, Bonnet, Driver, Touring, Portrait, Drone |
| P or Esc | Pause |
| R | Reset to the shore start |
| V | Cycle quality tier: High, Medium, Low (same as the HUD quality buttons) |

Scenic Cruise follows the right lane at 24 m/s and shifts automatically. Any driver input switches to manual mode. Scenic Cruise re-engages after 2.5 s with no driver input.

## Quality and dynamic resolution

Boot with `?quality=high`, `?quality=medium`, or `?quality=low`. The default is `high`. The HUD top right panel shows the current tier and dynamic resolution percentage, and has clickable High, Medium, and Low buttons. Press `V` to cycle tiers from the keyboard.

| Tier | Shadow map | Max pixel ratio | Base resolution scale | Dynamic scale range | Frame target |
|---|---|---|---|---|---|
| High | 2048 | 1.5 | 1.0 | 0.65 to 1.0 | 18.2 ms |
| Medium | 1024 | 1.0 | 0.9 | 0.6 to 1.0 | 19.5 ms |
| Low | 1024 | 0.85 | 0.75 | 0.5 to 1.0 | 21.0 ms |

`window.__vespera.quality` returns the active tier. `window.__vespera.setQuality('high' | 'medium' | 'low')` switches tiers at runtime, updates the HUD and HUD quality buttons, and applies the new pixel ratio, canvas size, and camera aspect immediately. `window.__vespera.qualityState()` (also exposed as `getQuality()`) returns the tier, dynamic scale, effective pixel ratio, tier limits, and shadow map state. `window.__vespera.state()` also includes the tier, dynamic scale, pixel ratio, and shadow map size.

Dynamic resolution is handled by `DynamicResolution` in `src/core/quality.ts`. It smooths frame time with an EMA, ignores a warmup period after boot or a tier switch, and adjusts scale in small steps (0.05 down, 0.025 up) with hysteresis, dwell counters, and a cooldown between changes. It lowers scale when the EMA is more than 12 percent above the tier target, raises it when the EMA is more than 6 percent below the target, and clamps to the tier minimum and maximum. The targets include slight headroom so a 60 Hz vsynced 16.7 ms frame counts as comfortably fast and can recover scale after a slowdown. Sampling stops while paused or while the tab is hidden. The renderer is resized only when the scale actually changes. The minimums (0.65 high, 0.6 medium, 0.5 low) keep SwiftShader validation screenshots readable at its roughly 10 fps rate.

The single sun shadow cascade is allocated once at boot with the boot tier shadow map size. Runtime tier changes do not resize or reallocate the shadow map, so `world().shadowMapSize` reports the fixed boot size and `qualityState().shadowMapFixed` is `true`. Terrain, road, water, scatter, and terrain/rock/tussock/pine counts stay fixed across tiers because per-tier scatter draw budgets are not implemented.

## Layout

- `src/route/route.ts`: closed arc-length route, `stationPose(s)`, curvature, nearest point.
- `src/route/slice.ts`: 1 km slice, tarn ellipse, causeway span (s = 499 to 827), elevation profile, biome masks.
- `src/vehicle/spec.ts`: Huayra Roadster constants and the arcade parameters derived from them.
- `src/vehicle/car.ts`: 240 Hz fixed-step simulation, allocation-free and deterministic.
- `src/vehicle/cruise.ts`: Scenic Cruise PD controller and automatic shift policy.
- `src/vehicle/huayra.ts`: procedural fan model with the `HuayraRoadster` node and material slot contract.
- `src/core/quality.ts`: quality budgets, `?quality` detection, effective pixel ratio helper, and the deterministic `DynamicResolution` controller.
- `src/world/*`: terrain, road, water, scatter, sky and sun cascade.
- `src/render/*`: WebGPU renderer setup, TSL car and world materials, procedural environment map, passes.
- `src/ui/hud.ts`, `index.html`: loader, error panel, HUD.
- `tests/*.test.mjs`: route, vehicle, world, and quality tests. Run with `npm test`.

## Model constants that are not in the work order

The work order fixes dimensions, ratios, redline, rates, springs, and speed caps. The arcade model also needs a few values. They live in `src/vehicle/spec.ts`: final drive 4.0, peak torque 1000 Nm, efficiency 0.9, traction cap 12800 N, drag 0.39 v^2 N, rolling resistance 160 N, brake deceleration 11.5 m/s^2, shift torque cut 0.12 s, turbo spool 0.32 s, turbo blow-off 0.5 s, steering acceleration budget 14 m/s^2, automatic shift points 5000 / 2000 rpm.

## Browser check note

On this machine, Chromium 151 (the work order's `chromium-1234` build) has a GPU canvas bug: a minimal WebGPU clear page also fails to import the NVIDIA Vulkan swapchain image ("Requested allocation size is smaller than the image requires"). The app boots, the NVIDIA adapter check passes, and the 240 Hz simulation plus HUD run at 60 fps, but canvas frames are black. Chrome's built-in SwiftShader WebGPU adapter renders the same build and shaders without console errors, so `scripts/verify-browser.py` records the NVIDIA adapter path and the failure panel, then captures scene screenshots through the SwiftShader adapter.

## Not included yet (M3 and later)

Temporal accumulation, capture film, audio, and a full settings panel.
