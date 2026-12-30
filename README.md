# Vespera slice

Vespera is an original scenic driving demo. This repository holds the M0 to M3 core and look development slice: a 1 km caldera tarn route, off-road free-roam terrain, a procedural Pagani Huayra Roadster fan model, a 240 Hz vehicle model with road and off-road physics, a Three.js 0.188 WebGPU + TSL renderer, and runtime quality controls with dynamic resolution.

**Fan-made, non-commercial. Not affiliated with Pagani.** All geometry, terrain, shaders, and code are original. No official models, photos, badges, logos, paints, or trade dress are used.

## Project status (archived 2026-12-30)

Vespera development is suspended for archival. No more features are planned.

**Step 1 is approved and complete** on `slice/m0-m2` at commit `7758c0f`. It disables depth of field in all cameras, compacts the HUD, and adds look capture and benchmark scripts. The code builds, passes 67/67 unit tests, and passes 17/17 browser checks.

**Step 2 (HDRI lighting, automotive materials, QA, research) is paused mid-work.** Its partial changes are preserved on three unmerged WIP branches, based on `7758c0f`. None is approved or integrated:

- `step2/hdr` at `2ff9961`: HDRI draft with AgX and a CC0 Poly Haven sky asset. Never built or tested.
- `step2/materials` at `5943730`: automotive material draft. Build and 68 tests passed on the branch. No benchmark or vision review.
- `step2/qa` at `6052b2b`: profiling and HDR verification checks. Needs integrated HDR state fields to pass.

Development branches and the archival docs are pushed to GitHub. See [PROJECT-HANDOFF.md](PROJECT-HANDOFF.md) for architecture, benchmark evidence, known limitations, asset licences, backup details, and full restoration steps.

### Resume commands

```sh
git clone https://github.com/ayushkharwar/vespera.git
cd vespera
git checkout slice/m0-m2
npm ci --include=dev
npm run build
npm test
npm run verify:browser
```

Run `npm run dev` for `http://127.0.0.1:5173`, then `sh scripts/launch-vespera-rtx.sh` on an X11 display. Evidence paths, backup archive details, and remaining Steps 2 to 8 live in `PROJECT-HANDOFF.md`.

## Commands

```sh
npm install --include=dev
npm run dev
npm run build
npm test
npm run verify:browser
npm run verify
```

`npm run verify` runs the production build, the Node test suite, and the browser verification script. `npm run verify:browser` runs headed X11 Chromium under `xvfb-run`; all GPU rendering passes use the NVIDIA adapter with isolated browser profiles.

`npm run dev` serves on `http://127.0.0.1:5173`. Use `?quality=high|medium|low` to pick a budget.

## Launching on the RTX 4060

On this machine, Chromium 151 on the NVIDIA Vulkan adapter hits an upstream Linux/Wayland presentation bug: [Chromium issue #546838024](https://issues.chromium.org/issues/546838024), "WebGPU canvas permanently black on Linux/Wayland: Chromium binds image A's memory size to Dawn's image B". The app boots and the simulation runs, but the canvas is black with a `Requested allocation size ... is smaller than the image requires` error from Dawn's Vulkan external memory import. A minimal WebGPU clear page reproduces it, so the fault is not in Vespera's geometry or shaders.

The verified workaround keeps the native WebGPU backend and runs headed Chromium through X11 (XWayland inside GNOME Wayland) with ANGLE Vulkan and an isolated profile. No driver, PRIME, or desktop session change is needed:

```text
--ozone-platform=x11 --use-angle=vulkan --enable-features=Vulkan,VulkanFromANGLE --enable-unsafe-webgpu
```

Start the dev server, then launch Vespera with the dedicated launcher:

```sh
npm run dev
sh scripts/launch-vespera-rtx.sh
```

The launcher uses the system Brave Browser (`/opt/brave.com/brave/brave`) by default because its AppArmor profile permits the Chromium sandbox. It creates a temporary browser profile, passes the verified flags, and does not disable the sandbox. Optional overrides are `VESPERA_CHROME`, `VESPERA_URL`, and `VESPERA_PROFILE`. On this machine the verified path reports `nvidia · lovelace`, the high-performance WebGPU adapter, about 144 fps on the real display, valid pixels, correct film capture, and zero console or GPU validation errors. The automated Xvfb regression is slower (roughly 27 to 39 fps) but verifies the same NVIDIA adapter, pixels, validation errors, and film output.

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

The car starts stationary in manual mode. Scenic Cruise is optional: press T to enable it, and it follows the right lane at 24 m/s with automatic shifting. Any driver input switches back to manual mode, and the car stays manual until you press T again.

Manual driving is free-roam on land. You can leave the road, drive across the caldera slopes and shoreline, and climb the slopes with terrain-following pitch and roll. Off-road surfaces reduce traction, add drag, rolling resistance, braking loss, bumps, and down-slope gravity; the shoreline and outer terrain boundary block entry into the tarn and beyond the map.

## Graphics and physics

- **Clearcoat paint and Fresnel reflections:** metallic Blu Vespera paint with clearcoat/flake/orange-peel nodes, Fresnel rims on paint, carbon, glass, chrome, water, road, terrain, and foliage, plus a procedural equirectangular environment with sun, softboxes, clouds, and ridge silhouettes.
- **Procedural terrain:** layered ridged caldera relief, warped basalt terrace shelves, road bench, shore shelf, snow rim, and strata/ash/vegetation/wet masks.
- **Instanced foliage:** 640 rocks, 4,200 tussock clumps, 190 multi-tier pines, 360 shrubs, and 430 ferns, all instanced with wind sway.
- **Gerstner waves:** 5-wave vertex displacement on a 160x160 tessellated tarn with analytic wave normals, Fresnel reflection, subsurface crest tint, foam, and sun glint.
- **Atmospheric scattering:** Rayleigh/Mie sky gradient with forward scatter, sun disc and corona, height haze, and warped cloud/cirrus layers.
- **Volumetric smoke:** 25 emitters and 173 instanced billboard cards with procedural domain-warped noise, sun-lit shading, depth fade, drift, and impact bursts.
- **Cascaded shadows:** 4 sun shadow cascades covering roughly 35 m, 126 m, 315 m, and 700 m around the camera, using Three.js `CSMShadowNode`.
- **Voronoi fracture and rigid bodies:** 8 breakable basalt columns/boulders fracturing into 60 Voronoi-cell shards with gravity, bounce, friction, angular velocity, sleep, and car speed loss.
- **Depth of field:** disabled in all cameras by user request (2026-12-30), so every view stays sharp. The post pipeline always uses the no-DOF output path; the `DepthOfFieldNode` helpers remain in `src/render/passes.ts` but are not connected.

## Quality and dynamic resolution

Boot with `?quality=high`, `?quality=medium`, or `?quality=low`. The default is `high`. The HUD top right panel shows the current tier and dynamic resolution percentage, and has clickable High, Medium, and Low buttons. Press `V` to cycle tiers from the keyboard.

The renderer requests the `high-performance` WebGPU adapter by default. Add `?adapter=low-power` (for example `?quality=high&adapter=low-power`) to select the low-power adapter on a hybrid laptop. On this machine that selects the Intel iGPU and avoids the Chromium 151 NVIDIA Vulkan swapchain failure described below.

| Tier | Shadow maps (4 cascades) | Scatter budget | Max pixel ratio | Base resolution scale | Dynamic scale range | Frame target |
|---|---|---|---|---|---|---|
| High | 2048 | 100% (640 rocks, 4200 tussocks, 190 pines, 360 shrubs, 430 ferns) | 1.5 | 1.0 | 0.65 to 1.0 | 18.2 ms |
| Medium | 1024 | 65% (416 rocks, 2730 tussocks, 123 pines, 234 shrubs, 279 ferns) | 1.0 | 0.9 | 0.6 to 1.0 | 19.5 ms |
| Low | 1024 | 40% (256 rocks, 1680 tussocks, 76 pines, 144 shrubs, 172 ferns) | 0.85 | 0.75 | 0.5 to 1.0 | 21.0 ms |

`window.__vespera.quality` returns the active tier. `window.__vespera.setQuality('high' | 'medium' | 'low')` switches tiers at runtime, updates the HUD and HUD quality buttons, and applies the new pixel ratio, canvas size, camera aspect, shadow map sizes, and scatter draw budgets immediately. `window.__vespera.qualityState()` (also exposed as `getQuality()`) returns the tier, dynamic scale, effective pixel ratio, tier limits, and shadow map state. `window.__vespera.state()` also includes the tier, dynamic scale, pixel ratio, shadow map size, world position, heading, road/off-road state, roll, and depth-of-field strength (always 0 while disabled). `window.__vespera.world()` reports terrain, scatter, smoke, fracture, cascade, and depth-of-field state and strength plus active scatter counts.

Dynamic resolution is handled by `DynamicResolution` in `src/core/quality.ts`. It smooths frame time with an EMA, ignores a warmup period after boot or a tier switch, and adjusts scale in small steps (0.05 down, 0.025 up) with hysteresis, dwell counters, and a cooldown between changes. It lowers scale when the EMA is more than 12 percent above the tier target, raises it when the EMA is more than 6 percent below the target, and clamps to the tier minimum and maximum. The targets include slight headroom so a 60 Hz vsynced 16.7 ms frame counts as comfortably fast and can recover scale after a slowdown. Sampling stops while paused or while the tab is hidden. The renderer is resized only when the scale actually changes. The minimums (0.65 high, 0.6 medium, 0.5 low) keep SwiftShader validation screenshots readable at its roughly 10 fps rate.

The 4 sun shadow cascades start at the boot tier shadow map size. Runtime tier changes update `sun.shadow.mapSize` and every cascade light's shadow size; the WebGPU shadow node calls `RenderTarget.setSize` each frame, which disposes and recreates the targets at the new size. `world().shadowMapSize` and `qualityState().shadowMapSize` report the active size, `qualityState().bootShadowMapSize` keeps the boot value, and `qualityState().shadowMapFixed` is `false`. Scatter uses deterministic per-tier `InstancedMesh.count` budgets from `SCATTER_BUDGETS` in `src/world/scatter.ts`. Placement, terrain, road, water, smoke emitters, fracture props, and full placed counts do not change across tiers.

## Post-processing

`RenderPasses` in `src/render/passes.ts` drives a Three.js 0.188 `RenderPipeline` with a TSL node graph. Each frame keeps one scene pass (`pass(scene, camera)`) with the 4 sun shadow cascades and the fullscreen post pass:

1. Linear HDR grade, before tone mapping: gentle contrast around a low linear pivot (0.06, gain 1.03), mild saturation (1.05), and a split tone that cools shadows and warms highlights.
2. `renderOutput()` applies the existing ACES Filmic tone mapping, exposure 1.02, and sRGB output conversion. Tone mapping and exposure are unchanged from the earlier look.
3. Display-space finish: a soft radial vignette (about 11 percent at the side edges and 14 percent at the corners, centre unchanged), low-amplitude animated hash grain weighted toward midtones, and static sub-LSB dither. Grain is triangular noise capped near plus or minus 5 of 255 in midtones, with a new seed each live frame.

`RenderPipeline.outputColorTransform` is set to `false` so the graph can run vignette and grain after `renderOutput()`. Depth of field is disabled in all cameras with `passes.setDepthOfField(0)`, so the pipeline uses the sharp no-DOF output (the `DepthOfFieldNode` path stays available for later post work). It remains part of the same scene-pass pipeline used by film capture. The pass targets follow the renderer drawing buffer, so quality tiers and dynamic resolution resizes work without extra hooks. The pipeline has no bloom, SSAO, or extra scene renders. `world().scenePassMs` still reports the render call time (`RenderPasses.timings.scenePassMs`, now around the whole pipeline submission).

## Film capture

`FilmCapture` in `src/capture/film.ts` captures the current frame from the final post pipeline as PNG data URLs, without the DOM HUD, at the renderer drawing buffer resolution by default. It renders the pipeline into an offscreen `RGBA8` (`UnsignedByteType`, no depth) render target, reads it back with `renderer.readRenderTargetPixelsAsync()` (WebGPU rows are top-to-bottom, so no vertical flip), and encodes through a 2D canvas `toDataURL('image/png')`. Custom `width` and `height` overrides also match the camera aspect to the capture target for each frame, then restore the live camera aspect.

The debug API is on `window.__vespera`:

```js
// Defaults: exposureStops [-1, 0, 1], download true, drawing buffer size.
await window.__vespera.captureFilm();
await window.__vespera.captureFilm({ exposureStops: [-2, 0, 2], download: false });
const dataUrl = await window.__vespera.captureFilmDataUrl(0);
```

`captureFilm(options)` accepts `{ exposureStops?: number[], download?: boolean, width?: number, height?: number }`. Stops are exposure offsets in EV (`multiplier = 2^stop`), clamped to -12 to +12 stops. Capture stops the `GameLoop`, renders each stop with `renderer.toneMappingExposure = 1.02 * multiplier`, restores exposure and the screen frame, and restarts the loop even if an error occurs. Concurrent captures are queued. With `download: true` (the default) it calls `downloadPng()` for each frame using names like `vespera_film_<stamp>_stop_m1.png`. It returns `{ width, height, baseExposure, frames: [{ stop, multiplier, dataUrl, width, height }] }`. `captureFilmDataUrl(stop = 0)` is a quick one-frame helper returning the PNG data URL. `FilmCapture.available` is `true`.

## Look comparison and performance

After `npm run build`, use the fixed-state capture and benchmark scripts:

```sh
xvfb-run -a -s '-screen 0 2560x1440x24' python3 scripts/capture-look.py --label look --out /tmp/vespera-look
xvfb-run -a -s '-screen 0 2560x1440x24' python3 scripts/benchmark-look.py --label perf --out /tmp/vespera-perf.json
```

`capture-look.py` captures chase (`s=545`), cinema (`s=620`), driver (`s=660`), and drone (`s=430`) at 1600x900 and 2560x1440 with the simulation paused, the pause overlay hidden, High quality, and the internal scale locked to 1.0. `benchmark-look.py` samples 10 s of requestAnimationFrame intervals at 2560x1440 in locked-native mode (paused, scale 1.0) and dynamically scaled live mode, and reports average FPS, 1% low FPS, mean frame time, and p50/p95/p99 frame times. Omit `xvfb-run` to benchmark on the real X11 display. Keep output paths outside the repo.

## Layout

- `src/route/route.ts`: closed arc-length route, `stationPose(s)`, curvature, nearest point.
- `src/route/slice.ts`: 1 km slice, tarn ellipse, causeway span (s = 499 to 827), elevation profile, biome masks.
- `src/vehicle/spec.ts`: Huayra Roadster constants and the arcade parameters derived from them.
- `src/vehicle/car.ts`: 240 Hz fixed-step simulation, allocation-free and deterministic, with free-roam road and off-road physics.
- `src/vehicle/cruise.ts`: Scenic Cruise PD controller and automatic shift policy.
- `src/vehicle/huayra.ts`: procedural fan model with the `HuayraRoadster` node and material slot contract.
- `src/core/quality.ts`: quality budgets, `?quality` detection, effective pixel ratio helper, and the deterministic `DynamicResolution` controller.
- `src/world/*`: procedural terrain, road, Gerstner water, instanced scatter, atmospheric sky, cascaded shadows, volumetric smoke, Voronoi fracture/rigid bodies, and drive-surface queries.
- `src/render/*`: WebGPU renderer setup, TSL car and world materials, procedural environment map, `RenderPasses` post pipeline.
- `src/capture/film.ts`: offscreen multi-exposure PNG capture, exposure helpers, `downloadPng()`.
- `src/ui/hud.ts`, `index.html`: loader, error panel, compact HUD.
- `scripts/launch-vespera-rtx.sh`: headed X11 Chromium launcher with the verified NVIDIA WebGPU flags and an isolated profile.
- `scripts/verify-browser.py`: headed X11 Chromium verification under Xvfb, with isolated profiles and GPU validation-error capture.
- `scripts/capture-look.py`, `scripts/benchmark-look.py`: locked-state fixed-spot screenshot and native/dynamic performance harnesses.
- `tests/*.test.mjs`: route, free-roam vehicle, world, materials, cascaded shadows, DOF helpers, smoke, fracture/rigid bodies, quality, and film tests. Run with `npm test`.
- `ASSETS.md`: licence log for any future CC0/CC-BY assets (current assets are original and procedural).

## Model constants that are not in the work order

The work order fixes dimensions, ratios, redline, rates, springs, and speed caps. The arcade model also needs a few values. They live in `src/vehicle/spec.ts`: final drive 4.0, peak torque 1000 Nm, efficiency 0.9, traction cap 12800 N, drag 0.39 v^2 N, rolling resistance 160 N, brake deceleration 11.5 m/s^2, shift torque cut 0.12 s, turbo spool 0.32 s, turbo blow-off 0.5 s, steering acceleration budget 14 m/s^2, automatic shift points 5000 / 2000 rpm.

## Browser check note

Chromium issue #546838024 is the root cause of the black NVIDIA canvas on ordinary Linux/Wayland Chromium launches. The X11 launcher workaround above bypasses that presentation path; it does not change the renderer or shaders. Headless Chromium with `--ozone-platform=x11` returned no WebGPU adapter on this machine, so headed X11 or Xvfb is required for automated rendering tests. Chrome for Testing cannot start directly under this host's AppArmor sandbox profile, so the launcher and verification harness use Brave Browser with the Chromium sandbox enabled.

Ordinary Chromium or Chrome launches without the launcher flags can still hit the upstream bug, so browser compatibility is not universal. `?adapter=low-power` remains available as a secondary option: it selects the Intel iGPU WebGPU adapter on this hybrid laptop and renders cleanly without X11. Chrome's built-in SwiftShader adapter also works via `--use-webgpu-adapter=swiftshader` for a CPU fallback. WebGL fallback (`forceWebGL`) is intentionally not used because native WebGPU runs at about 144 fps with the X11 flags.

## Still pending

Temporal accumulation and motion blur are not implemented because of stability and cost on the 8 GB target. Audio and a full settings panel are also still pending.
