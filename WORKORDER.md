# Vespera: Pagani Huayra Roadster vertical slice work order

**Project:** Vespera, an original Endless Road-style scenic driving demo
**Car:** Pagani Huayra Roadster (fan recreation, original procedural geometry, non-affiliation notice)
**Place:** Vespera Archipelago, fictional volcanic island
**Stack:** Three.js 0.188 WebGPU plus TSL, Vite, TypeScript
**Target:** RTX 4060 Laptop 8 GB, 1440p, 60 fps target
**Status:** Active build order for agents

---

## 1. Rules and boundaries

- All code, geometry, textures, audio and names in this project must be original.
- The Huayra Roadster is a fan-modeled tribute. No affiliation with or endorsement by Pagani Automobili. Show: "Fan-made, non-commercial. Not affiliated with Pagani." Do not copy official models, photos, badges, logos, paints or trade dress.
- Study the public source `handcraftedsoft/longway` for concepts only. Do not copy source files, code blocks, GLBs, textures, audio or branding.
- No Porsche names, shapes, badges, paint codes or trade dress.
- No external asset downloads unless listed here and licence-checked.
- Keep work inside `/home/zen/projects/vespera`.
- Do not touch user configs, running sessions, or other projects.
- Every milestone must build and pass its tests before the next starts.
- Short commands only. No em dashes in deliverables.

---

## 2. Design decision

### Pagani Huayra Roadster

Reference facts for the fan recreation:

| Item | Value |
|---|---|
| Layout | Mid-engine, rear-wheel drive, two-seat roadster |
| Engine | 6.0 L twin-turbo V12, 764 PS (562 kW), 1000 Nm |
| Gearbox | 7-speed Xtrac automated manual |
| Length | 4.625 m |
| Width | 2.036 m |
| Height | 1.169 m |
| Wheelbase | 2.795 m |
| Dry weight | 1280 kg |
| Tyres | 255/35 R19 front, 335/30 R20 rear, rolling radius approx 0.331 front / 0.355 rear |
| Top speed | approx 370 km/h (game slice cap lower) |

Visual cues for the original model:

- Low, wide teardrop body with a long rear deck and short cabin.
- Twin central quad exhaust cluster and large rear diffuser.
- Active aero flaps front and rear, exposed carbon lower splitter and side skirts.
- Butterfly or gullwing doors, open roadster cabin, twin roll hoops.
- Large 5-spoke or multi-spoke forged wheels, visible brake discs.
- Original livery: **Blu Vespera** paint with exposed carbon aero and tan leather interior. Do not copy a factory livery.

Asset contract:

```text
HuayraRoadster (root, Y up, forward -Z, right +X)
├─ Body
│  ├─ PaintShell
│  ├─ CarbonAero (splitter, skirts, diffuser)
│  ├─ Glasshouse (windscreen, side glass)
│  ├─ ChromeTrim
│  ├─ LightsFront
│  └─ LightsRear
├─ Interior
│  ├─ Dash, CentreConsole, Seats, SteeringWheel, DriverRig
├─ WheelFL / WheelFR
│  ├─ Tyre, Rim, BrakeDisc, Caliper
├─ WheelRL / WheelRR
└─ ShadowProxy
```

Material slots: `paint`, `carbon`, `glass`, `chrome`, `rubber`, `rim`, `brake`, `interior`, `lens`.

### Vespera Archipelago

- Fictional volcanic island, procedural terrain.
- Full route: 21.6 km one-way, five chapters of 4,320 m.
- Slice: station 0 to 1,000 m, caldera tarn shore to basalt causeway.
- Slice biome: black basalt shore, tarn water, sparse tussock and low pine, distant snow rim.
- Full route landmarks later: basalt gorge, bridge, tunnels, obsidian pass, pine forest, waterfall, black coast.

---

## 3. Architecture

```text
vespera/
  package.json
  tsconfig.json
  vite.config.ts
  index.html
  WORKORDER.md
  src/
    main.ts              boot, adapter check, loader, loop
    core/
      input.ts           keyboard, blur handling, pause
      quality.ts         high/medium/low budgets and resolution scale
      loop.ts            fixed 240 Hz sim accumulator plus render loop
    route/
      route.ts           station -> pose, terrain height, biome masks
      slice.ts           1 km slice definition and landmark placement
    vehicle/
      car.ts             240 Hz arcade vehicle sim
      cruise.ts          Scenic Cruise PD controller
      huayra.ts          procedural Huayra Roadster mesh and wheel rig
    world/
      terrain.ts         heightfield mesh and masks
      road.ts            road ribbon and lanes
      water.ts           tarn and causeway water
      scatter.ts         rocks, tussock, pines
      sky.ts             sky dome, sun, haze, fog
    render/
      renderer.ts        WebGPU renderer setup and reversed depth
      passes.ts          shadow, scene, later temporal and grade
      materials.ts       TSL materials
    ui/
      hud.ts             speed, gear, camera, pause, quality
    capture/
      film.ts            multi-exposure PNG capture
  tests/
    vehicle.test.mjs
    route.test.mjs
```

Keep the first slice compact. Avoid adding systems that are not needed for acceptance.

---

## 4. Vehicle physics contract

Fixed step: `dt = 1/240 s`.
Maximum speed for slice: `61.1 m/s` (220 km/h), configurable up to 102.8 m/s (370 km/h) on the full route.
Scenic Cruise speed: `24.0 m/s` (86 km/h).
Scenic Cruise default: manual mode, stationary until driver input or T toggles it on. No automatic re-engagement.

| Parameter | Huayra Roadster arcade model |
|---|---:|
| Wheelbase | 2.795 m |
| Front / rear track | 1.70 / 1.67 m |
| Rolling radius | 0.34 m average (front 0.331, rear 0.355) |
| Gearbox | 7-speed sequential automated manual |
| Ratios | `[0, 3.10, 2.05, 1.55, 1.24, 1.03, 0.88, 0.74]` |
| Redline | 8500 rpm |
| Steering rate | 10 /s |
| Throttle rate | 10 /s |
| Brake rate | 20 /s |
| Bank spring | 12.0, 0.90 |
| Dive spring | 11.0, 0.75 |
| Heave spring | 15.0, 0.70 |

Model:

- Longitudinal speed, gear, clutch, rpm, brake, throttle, steering, lateral offset.
- Lateral corridor clamp `+-2.4 m` around route centre.
- Yaw and road pitch follow `route.stationPose(s)`.
- Body heave, bank, dive as small spring-damper states.
- Wheel spin `speed / rollingRadius`, front wheel steer from steering input.
- Scenic Cruise follows lane target and speed while toggled with T; driver input switches to manual and stays manual until T is toggled again.
- Automatic sequential shifting in cruise. Manual mode: W/S throttle and brake, A/D steer, Q/E shift, 1-7 gears, 0 neutral, X clutch.
- No physics engine dependency in the slice.
- Turbo character: a short torque rise after throttle input and a blow-off whoosh in audio later. Keep physics deterministic.

`VehicleSim.step(dt, input)` must be allocation-free in steady state and deterministic. Same inputs must produce the same `s` within `1e-6` after 10,000 steps.

---

## 5. Route and world contract

- Route station `s` in metres.
- Slice length: 1,000 m, wraps to 0 so the car can drive continuously.
- `stationPose(s)` returns `{x, y, z, yaw, pitch, altitude, coast, water, snow, forest, rock}`.
- Start at tarn shore with causeway around `s = 500 to 850 m`.
- Terrain: procedural heightfield, ridged FBM plus warped basin, 4 m near road, 16 m far.
- Carve road bench into terrain. Road ribbon width 7.3 m with two lanes and edge lines.
- Water plane for tarn at fixed level. Causeway crosses the tarn.
- Scatter: rocks, low tussock and a few pines, deterministic by seed. No heavy vegetation in first slice.
- Sky: analytic gradient, sun disc, two-layer height haze, directional sun.
- Shadow: one sun cascade near the car, 2048 high / 1024 low.

---

## 6. Milestones

### M0: Setup and boot

Deliverables:

- Vite TypeScript project with `three@0.188.0`.
- Boot loader showing progress text.
- WebGPU adapter check with clean error panel if unavailable.
- `index.html` canvas full viewport.
- `npm run build` and TypeScript check pass.
- `npm run dev` can serve.

Acceptance:

- `npm run build` exits 0.
- Error path is readable without a GPU.
- No source files from the original project.

### M1: Huayra Roadster greybox and driving

Deliverables:

- Procedural Huayra Roadster-inspired mesh with low wide body, open roadster cabin, twin roll hoops, carbon splitter, rear diffuser, centre exhaust cluster, wheels and simple interior.
- Four wheel groups with steering and spin pivots.
- 240 Hz vehicle simulation as above with 7-speed sequential gearbox.
- Keyboard controls and Scenic Cruise.
- Camera presets at least Chase, Cinema, Bonnet, Driver.
- Chase camera follows car on road.
- Basic HUD: speed, gear, mode, pause.

Acceptance:

- Car drives along the route for 60 s in Scenic Cruise without leaving corridor.
- Manual start reaches first gear and shifts up.
- Same input replay deterministic test passes.
- Wheels visibly steer and spin.
- HUD updates correctly.

### M2: 1 km Vespera slice

Deliverables:

- Procedural terrain mesh around the 1 km road, higher density near road.
- Road ribbon with lanes and causeway section across water.
- Tarn water plane with simple reflective material.
- Rock and tussock scatter.
- Sun direction, ambient sky, haze and fog.
- One shadow cascade with car and rocks casting shadows.
- Car follows road pitch and yaw.

Acceptance:

- No missing terrain around the road.
- Car sits on road surface at all stations.
- Frame time reported on debug HUD.
- Browser screenshot shows car, road, terrain, water and sky.

### M3: Look development

- TSL car paint with clearcoat, carbon, chrome, glass and rubber.
- Tyre tread procedural normal or torus tread.
- Better road material, lane paint and edge wear.
- Two-layer haze and analytic cloud deck.
- Quality tiers and dynamic resolution scale.
- Later: probe reflection, temporal accumulation, exposure/AgX grade, film capture.

### M4: Audio and polish

- Synth engine following rpm and throttle, with turbo spool and blow-off.
- Wind and water ambience.
- Tunnel reverb later.
- Settings, pause, reduced motion, loader and recovery.

---

## 7. First build target

Implement **M0 and M1**, then the core of **M2**:

1. Project scaffold and boot.
2. Procedural route slice and terrain.
3. Procedural Pagani Huayra Roadster.
4. 240 Hz arcade physics and Scenic Cruise.
5. Chase camera, HUD and basic sky/road.
6. Unit tests and production build.
7. Browser screenshot verification on the RTX 4060 using Chromium WebGPU.

Stop after M2 core. Report:

- files created
- commands run and exact output
- tests passed
- known gaps
- next step

---

## 8. Verification commands

```sh
cd /home/zen/projects/vespera
npm run build
npm test
```

Browser check on this machine:

```sh
python3 -c "from playwright.sync_api import sync_playwright as p; print('ok')"
```

Use Brave Browser at `/opt/brave.com/brave/brave` (or set `VESPERA_CHROME`) with headed X11 (XWayland) and the verified flags:

```text
--ozone-platform=x11 --use-angle=vulkan --enable-features=Vulkan,VulkanFromANGLE --enable-unsafe-webgpu
```

Run the browser verification under `xvfb-run` (use `npm run verify:browser`) and keep the Chromium sandbox enabled.

Never use `pkill -f` with a command that matches your own shell. Kill only your own server or browser process by PID.

---

## 9. Current status

- Reports p1 to p7 reviewed.
- Public source `handcraftedsoft/longway` studied for reference only.
- p6 work order replaced by this file.
- Vehicle changed by user to Pagani Huayra Roadster on 2026-12-29.
- M0 to M3 vertical slice implemented and committed on `slice/m0-m2`.
- Runtime quality tiers resize the sun shadow map and apply scatter draw budgets.
- Chromium/NVIDIA WebGPU canvas swapchain failure tracked as Chromium issue #546838024; verified workaround is headed X11 (XWayland) Chromium with the launcher script and isolated profile.
- `npm run verify:browser` uses headed X11 under `xvfb-run` and verifies the NVIDIA adapter, pixels, GPU validation errors, and film capture.
- Ordinary Wayland Chromium launches can still hit the upstream bug; `?adapter=low-power` remains a secondary Intel iGPU option.
- Graphics pass: clearcoat paint, Fresnel reflections, procedural terrain, instanced foliage, Gerstner water, atmospheric scattering, volumetric smoke, 4 cascaded shadows, Voronoi fracture with rigid-body shards, and depth of field.
- Driving: manual mode is the default with no automatic Scenic Cruise re-engagement; free-roam land driving with road/off-road traction, slope gravity, terrain pitch/roll, and shoreline blocking.
- Look overhaul started on 2026-12-30 (see section 10). Audio and settings are paused.

---

## 10. Look overhaul (2026-12-30, user rules, overrides earlier look notes)

**Goal:** make Vespera look near-photoreal, AAA-quality photorealistic rendering, not cinematic post-processing alone. Judge by screenshots, not by passing tests. Keep the current 1 km vertical slice until its visual quality is exceptional. Avoid unnecessary feature expansion.

**Priorities:** physically believable HDR lighting, environment-consistent reflections, high-quality geometry, PBR materials, atmospheric realism, and temporal stability.

**Rules (override earlier sections where they conflict):**

- CC0 and CC-BY assets are allowed (Poly Haven, ambientCG, Sketchfab). Log source and licence in `ASSETS.md`. No game rips. No brand logos or official trade dress.
- Tests that lock the old look (scatter counts, DOF default) may be updated.
- Preserve Three.js WebGPU plus TSL, physics, and controls.
- Target 60 fps at 1440p on the RTX 4060 Laptop 8 GB.
- Lock internal resolution and scene state for before/after comparisons.
- Report native (locked internal resolution) and dynamically scaled performance separately, including average FPS, 1 percent lows, and frame times.
- Do not optimize merely to pass automated tests. The rendered game must visibly improve.

**Per-step loop:**

1. Screenshot chase, cinema, driver, and drone at fixed spots (reuse `scripts/verify-browser.py` and `scripts/capture-look.py`).
2. Open the images. List what looks fake versus the target references.
3. Fix, screenshot again. Not clearly better means redo.
4. Show before/after images plus FPS, commit, and stop for user approval.

**Steps, in order:**

1. DOF off in driving cameras (subtle in Cinema only). Smaller HUD. Baseline cleanup.
2. HDRI sky lighting (`HDRLoader`) replacing the 8-bit env map. Match sun direction, tune exposure, try AgX.
3. Car: licensed supercar GLB replacing the procedural mesh. Keep wheel spin/steer. Clearcoat paint, real glass.
4. Road and terrain: 2K PBR textures (KTX2), triplanar, blend by slope/height. Road cracks, tyre marks, wet patches.
5. Grass, trees, rocks: scanned CC0 models, LODs, instancing, dense near the road.
6. Water: planar reflection (TSL reflector), ripple normals, soft shoreline. No milky white.
7. Mountains: more detail, rock/snow textures, blue haze.
8. Post, one at a time: `TRAANode`, `GTAONode`, `SSRNode` (road), `BloomNode`, light motion blur.

**Workstream ownership for Step 1 (2026-12-30):**

| Workstream | Owned files | Branch |
|---|---|---|
| Rendering | `src/core/quality.ts`, `src/render/passes.ts`, `src/main.ts`, `tests/shadow-dof.test.mjs` | `step1/dof-render` |
| UI | `index.html`, `src/ui/hud.ts` | `step1/hud-ui` |
| QA and performance | `scripts/verify-browser.py`, new `scripts/capture-look.py`, `scripts/benchmark-look.py` | `step1/qa-harness` |
| Graphics research | read-only report | none |
| Lead architect | `WORKORDER.md`, `README.md`, `ASSETS.md`, `screenshots/`, integration, final commit | `slice/m0-m2` |

**Step 1 fixed comparison state:** cameras Chase (`s=545, v=24, cruise`), Cinema (`s=620`), Driver (`s=660`), Drone (`s=430`). Paused simulation, hidden pause overlay, `setQuality('high')` reset, internal scale locked to 1.0 at 1600x900 and 2560x1440. Baseline images live outside the repo under `/home/zen/toDelete/vespera-step1/`.

**Step 1 result (2026-12-30):** completed baseline cleanup and approved by the user on 2026-12-30. Depth of field is disabled in all cameras after user feedback ("why is it so blurry remove that asap"), so the pipeline always uses the sharp no-DOF path. Compact HUD reduces panel area from 24.04% to 9.18% at 1280x720, 15.38% to 5.87% at 1600x900, and 6.01% to 2.29% at 2560x1440. Added `scripts/capture-look.py` and `scripts/benchmark-look.py`, updated DOF checks and tests. All unit tests and all browser checks pass.

**Step 2 authorization (2026-12-30, user direction):**

- Target visual fidelity is modern AAA driving simulators such as Forza Horizon, while keeping Vespera's original identity, assets, and world design. The baseline still reads as cartoonish/procedural and that is unacceptable.
- Prioritize substantial visual improvements over incremental shader adjustments.
- Authorized implementation scope: HDR environment lighting, tone mapping and exposure, physically believable automotive materials and reflection techniques. Research may cover later milestones, but no Steps 3 to 8 implementation in Step 2.
- Investigate causes of the cartoonish look: geometry quality, artificial lighting, uniform materials, unrealistic vegetation, terrain composition, inaccurate reflections.
- Do not use extra post effects, higher saturation, bloom, excessive fog, or sharpening as substitutes for realism. Use real automotive and landscape photography as the primary visual reference. Keep DOF disabled.
- Performance: willing to trade some of the current ~125 FPS real-display result for substantially better graphics, while maintaining a practical 60 FPS gameplay target at 1440p on the RTX 4060 Laptop 8 GB.
- CC0/CC-BY assets allowed; log source and licence in `ASSETS.md`; no game rips, no brand logos. No new post nodes in this step.

**Workstream ownership for Step 2 (2026-12-30):**

| Workstream | Owned files | Branch |
|---|---|---|
| HDR environment and tone mapping | `src/render/environment.ts`, new `src/render/hdri.ts`, `src/render/renderer.ts`, `src/render/passes.ts`, `src/world/sky.ts`, `src/main.ts`, `public/assets/sky/`, `tests/world.test.mjs` | `step2/hdr` |
| Automotive materials and reflections | `src/render/materials.ts`, `tests/material-lookdev.test.mjs`, glass material assertions in `tests/vehicle.test.mjs` | `step2/materials` |
| QA, GPU profiling and verification | `scripts/capture-look.py`, `scripts/benchmark-look.py`, `scripts/verify-browser.py`, new `scripts/*.py` | `step2/qa` |
| Diagnostics and asset research | read-only reports and reference photos under `~/toDelete/vespera-step2/` | none |
| Lead architect | `WORKORDER.md`, `README.md`, `ASSETS.md`, `screenshots/`, integration, vision review, final commit | `slice/m0-m2` |

**Step 2 comparison baseline:** locked Step 1 build `7758c0f`, same fixed spots and locked internal resolution as Step 1. Baseline captures and perf live under `/home/zen/toDelete/vespera-step2/`. Visual comparison must include the 7 target references and real automotive/landscape photography, not only tests or FPS.

**Archival status (2026-12-30):** development was suspended by the user during Step 2. No further implementation was performed. The Step 1 approved build remains on `slice/m0-m2` at `7758c0f` plus an archival documentation commit. Paused Step 2 WIP was committed on unmerged branches `step2/hdr` (`2ff9961`), `step2/materials` (`5943730`), and `step2/qa` (`6052b2b`), and all branches were pushed to GitHub. See `PROJECT-HANDOFF.md` for architecture, verification evidence, backup/restoration details, and remaining milestones.
