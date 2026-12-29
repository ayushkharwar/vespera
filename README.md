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

## Post-processing

`RenderPasses` in `src/render/passes.ts` drives a Three.js 0.188 `RenderPipeline` with a TSL node graph. Each frame keeps one scene pass (`pass(scene, camera)`) with the single sun shadow cascade, then runs one fullscreen post pass:

1. Linear HDR grade, before tone mapping: gentle contrast around a low linear pivot (0.06, gain 1.03), mild saturation (1.05), and a split tone that cools shadows and warms highlights.
2. `renderOutput()` applies the existing ACES Filmic tone mapping, exposure 1.02, and sRGB output conversion. Tone mapping and exposure are unchanged from the earlier look.
3. Display-space finish: a soft radial vignette (about 11 percent at the side edges and 14 percent at the corners, centre unchanged), low-amplitude animated hash grain weighted toward midtones, and static sub-LSB dither. Grain is triangular noise capped near plus or minus 5 of 255 in midtones, with a new seed each live frame.

`RenderPipeline.outputColorTransform` is set to `false` so the graph can run vignette and grain after `renderOutput()`. The pass targets follow the renderer drawing buffer, so quality tiers and dynamic resolution resizes work without extra hooks. The pipeline costs one extra fullscreen pass, with no bloom, DOF, SSAO, or extra scene renders. `world().scenePassMs` still reports the render call time (`RenderPasses.timings.scenePassMs`, now around the whole pipeline submission).

## Film capture

`FilmCapture` in `src/capture/film.ts` captures the current frame from the final post pipeline as PNG data URLs, without the DOM HUD, at the renderer drawing buffer resolution by default. It renders the pipeline into an offscreen `RGBA8` (`UnsignedByteType`, no depth) render target, reads it back with `renderer.readRenderTargetPixelsAsync()` (WebGPU rows are top-to-bottom, so no vertical flip), and encodes through a 2D canvas `toDataURL('image/png')`.

The debug API is on `window.__vespera`:

```js
// Defaults: exposureStops [-1, 0, 1], download true, drawing buffer size.
await window.__vespera.captureFilm();
await window.__vespera.captureFilm({ exposureStops: [-2, 0, 2], download: false });
const dataUrl = await window.__vespera.captureFilmDataUrl(0);
```

`captureFilm(options)` accepts `{ exposureStops?: number[], download?: boolean, width?: number, height?: number }`. Stops are exposure offsets in EV (`multiplier = 2^stop`), clamped to -12 to +12 stops. Capture stops the `GameLoop`, renders each stop with `renderer.toneMappingExposure = 1.02 * multiplier`, restores exposure and the screen frame, and restarts the loop even if an error occurs. Concurrent captures are queued. With `download: true` (the default) it calls `downloadPng()` for each frame using names like `vespera_film_<stamp>_stop_m1.png`. It returns `{ width, height, baseExposure, frames: [{ stop, multiplier, dataUrl, width, height }] }`. `captureFilmDataUrl(stop = 0)` is a quick one-frame helper returning the PNG data URL. `FilmCapture.available` is `true`.

## Layout

- `src/route/route.ts`: closed arc-length route, `stationPose(s)`, curvature, nearest point.
- `src/route/slice.ts`: 1 km slice, tarn ellipse, causeway span (s = 499 to 827), elevation profile, biome masks.
- `src/vehicle/spec.ts`: Huayra Roadster constants and the arcade parameters derived from them.
- `src/vehicle/car.ts`: 240 Hz fixed-step simulation, allocation-free and deterministic.
- `src/vehicle/cruise.ts`: Scenic Cruise PD controller and automatic shift policy.
- `src/vehicle/huayra.ts`: procedural fan model with the `HuayraRoadster` node and material slot contract.
- `src/core/quality.ts`: quality budgets, `?quality` detection, effective pixel ratio helper, and the deterministic `DynamicResolution` controller.
- `src/world/*`: terrain, road, water, scatter, sky and sun cascade.
- `src/render/*`: WebGPU renderer setup, TSL car and world materials, procedural environment map, `RenderPasses` post pipeline.
- `src/capture/film.ts`: offscreen multi-exposure PNG capture, exposure helpers, `downloadPng()`.
- `src/ui/hud.ts`, `index.html`: loader, error panel, HUD.
- `tests/*.test.mjs`: route, vehicle, world, quality, and film helper tests. Run with `npm test`.

## Model constants that are not in the work order

The work order fixes dimensions, ratios, redline, rates, springs, and speed caps. The arcade model also needs a few values. They live in `src/vehicle/spec.ts`: final drive 4.0, peak torque 1000 Nm, efficiency 0.9, traction cap 12800 N, drag 0.39 v^2 N, rolling resistance 160 N, brake deceleration 11.5 m/s^2, shift torque cut 0.12 s, turbo spool 0.32 s, turbo blow-off 0.5 s, steering acceleration budget 14 m/s^2, automatic shift points 5000 / 2000 rpm.

## Browser check note

On this machine, Chromium 151 (the work order's `chromium-1234` build) has a GPU canvas bug: a minimal WebGPU clear page also fails to import the NVIDIA Vulkan swapchain image ("Requested allocation size is smaller than the image requires"). The app boots, the NVIDIA adapter check passes, and the 240 Hz simulation plus HUD run at 60 fps, but canvas frames are black. Chrome's built-in SwiftShader WebGPU adapter renders the same build and shaders without console errors, so `scripts/verify-browser.py` records the NVIDIA adapter path and the failure panel, then captures scene screenshots through the SwiftShader adapter.

## Not included yet (M3 and later)

Temporal accumulation and motion blur are not implemented because of stability and cost on the 8 GB target. Audio and a full settings panel are also still pending.
