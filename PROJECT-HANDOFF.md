# Vespera Project Handoff

Archived: 2026-12-30 at user request. Development is suspended. No more features are planned.
Approved code commit: `7758c0f8c95d979152f630e0c101bcd3232cfff2` (Step 1). The archival documentation commit on top of it adds this handoff, the README status section, the WORKORDER archival note, and the ASSETS.md WIP-branch HDRI disclosure.

## 1. Overview and status snapshot

Vespera is an original scenic driving demo and a fan-made, non-commercial Pagani Huayra Roadster tribute. It is not affiliated with Pagani. All geometry, terrain, shaders, and code are original.
Stack: Three.js 0.188.0 WebGPU plus TSL, Vite 8.4.6, TypeScript 7.1.2. World: 1 km caldera tarn route on the fictional Vespera Archipelago, with causeway, free-roam off-road driving, and a wrapping 1,000 m slice. Vehicle: procedural Huayra Roadster fan model, 240 Hz fixed-step sim, 7-speed gearbox, Scenic Cruise, road and off-road physics. Rendering: 7 camera presets, compact HUD, quality tiers with dynamic resolution, film capture, 4 CSM shadow cascades, procedural terrain, road, water, scatter, smoke, and Voronoi fracture.
Repository: https://github.com/ayushkharwar/vespera
Mainline branch: `slice/m0-m2`. Approved Step 1 code is at `7758c0f8c95d979152f630e0c101bcd3232cfff2` (`7758c0f`); the archival documentation commit on top of it is the current remote tip. All development and WIP branches were pushed to `origin` on 2026-12-30. Verify exact remote refs with `git ls-remote origin` (recorded in the archival report beside the backup archive).

| Item | State |
|---|---|
| Development | Suspended 2026-12-30 for archival |
| M0 to M3 core | Implemented and committed on `slice/m0-m2` |
| Step 1 baseline cleanup | Approved and complete at `7758c0f` |
| Step 1 verification | Build passes, 67/67 unit tests, 17/17 browser checks |
| Step 2 (HDRI, materials, QA, research) | Paused mid-work. Unmerged WIP branches only. Not approved |
| Remote push | Archival snapshot and all development/WIP branches pushed to `origin` on 2026-12-30 |
| Working tree | Clean; archival docs committed on `slice/m0-m2` (WORKORDER, README, ASSETS, PROJECT-HANDOFF) |
| Target | 1440p, 60 FPS on RTX 4060 Laptop 8 GB |

Step 2 WIP branches, all based on `7758c0f`, committed during archival preservation, unmerged, unapproved:

| Branch | Commit | State |
|---|---|---|
| `step2/hdr` | `2ff9961` | HDRI, AgX, exposure draft. Never built or tested |
| `step2/materials` | `5943730` | Materials draft. Branch build and 68 tests passed pre-suspension. No benchmark or vision |
| `step2/qa` | `6052b2b` | Profiling and HDR verification draft. Not run against integrated HDR code |

## 2. What is implemented

Architecture map (main directories under `vespera/`):

```text
README.md, WORKORDER.md, ASSETS.md    docs, milestones, licence log
package.json, package-lock.json        scripts and dependencies
index.html, src/ui/hud.ts              loader, error panel, compact HUD
src/main.ts                            boot, adapter check, loop, window.__vespera
src/core/{input,quality,loop}.ts       input, tiers, DynamicResolution, 240 Hz loop
src/route/{route,slice}.ts             route, stationPose, 1 km slice, tarn, causeway, sun
src/vehicle/{spec,car,cruise,huayra}.ts vehicle params, sim, cruise, fan model
src/world/{terrain,road,water,scatter,sky,smoke,fracture}.ts procedural world and props
src/render/{renderer,passes,materials,environment}.ts WebGPU, post, TSL mats, 8-bit env
src/capture/film.ts                    multi-exposure PNG capture
scripts/verify-browser.py              headed X11 verification under Xvfb
scripts/capture-look.py                fixed-state screenshots
scripts/benchmark-look.py              native and dynamic performance harness
scripts/launch-vespera-rtx.sh          headed X11 Brave launcher with NVIDIA flags
tests/*.test.mjs                       10 files, 67 tests on slice/m0-m2
screenshots/                           11 tracked PNGs plus browser_report.json
```

Feature and milestone status: M0 boot and error path done. M1 vehicle, gearbox, cameras, HUD done. M2 1 km route, terrain, road, tarn, causeway, scatter done. M3 TSL materials, clearcoat paint, Fresnel, Gerstner water, atmospheric sky, smoke, 4 CSM cascades, Voronoi fracture, tiers, dynamic resolution, grade, film capture, free-roam done. Step 1 done and approved at `7758c0f`.

Step 1 specifics in `7758c0f`: DOF is disabled in all cameras by user request. `passes.setDepthOfField(0)` uses the sharp no-DOF path. `DepthOfFieldNode` helpers remain in `src/render/passes.ts` but are not connected. HUD panel area dropped 24.04% to 9.18% at 1280x720, 15.38% to 5.87% at 1600x900, 6.01% to 2.29% at 2560x1440; speed font 62px to 36px. Added `scripts/capture-look.py` (fixed spots Chase `s=545, v=24, cruise`, Cinema `s=620`, Driver `s=660`, Drone `s=430`; paused, overlay hidden, High, scale 1.0, 1600x900 and 2560x1440) and `scripts/benchmark-look.py`. Updated `verify-browser.py` to 17 checks. Mainline post is still linear HDR grade, ACES Filmic exposure 1.02, sRGB, vignette, grain, dither. No DOF, bloom, SSAO, or extra scene pass.

Step 2 WIP details:
- `step2/hdr` (`2ff9961`): new `src/render/hdri.ts` (HDRLoader, brightest-pixel sun measurement, yaw alignment), AgX and `BASE_EXPOSURE = 1.12` in `renderer.ts`, tentative sky/fog/sun tune, `main.ts` HDRI boot with procedural fallback on load error, background/env sun rotation, hidden analytic dome, debug fields `environmentSource`, `toneMapping`, `exposure`. Adds `public/assets/sky/kloofendal_48d_partly_cloudy_puresky_2k.hdr` (5,451,493 bytes, 2048x1024 Radiance RGBE, CC0 Poly Haven, authors Greg Zaal and Jarod Guest) and `kloofendal_48d_partly_cloudy_puresky_LICENSE.txt`. Diff: 7 files, +193/-15.
- `step2/materials` (`5943730`): upgraded `createCarMaterials` and helpers, adaptive env gain for LDR procedural against linear HDR env, updated `tests/material-lookdev.test.mjs` (7 to 8 tests). Branch build passed (38 modules) and 68 tests passed. Locked Xvfb shots at `/home/zen/toDelete/vespera-step2/mat-shots/` passed all assertions, nonblack above 0.99. No benchmark or vision review.
- `step2/qa` (`6052b2b`): `benchmark-look.py` gains `scenePassMs` sampling and GPU info. `verify-browser.py` gains `.hdr` MIME/status tracking, environment state capture, `environment_contract_ok()`, and `hdr_environment_active` (18 checks total). New `scripts/profile-look.py`. `py_compile` passed. The new check needs integrated HDR state and fails on base `7758c0f`.
- Research: stopped asset researcher left `research/asset-research-draft.md` and `research/step2-agent-status.md` (archival backup only). Reference photos, `root-cause-diagnosis.md`, `reference-photos.md`, `asset-catalog.md`, and `baseline-notes.md` were not produced. `vespera-step2/reference/`, `after/`, and `compare/` are empty.

## 3. How to run, build, test, and verify

Host and prerequisites: Ubuntu 26.04, Lenovo LOQ, i7-13650HX, 24 GB RAM, RTX 4060 Laptop 8 GB. Node via nvm (checked v24.22.3, npm 11.19.1), Python 3 (3.14.4), `xvfb-run`. Browser: Brave at `/opt/brave.com/brave/brave`; override with `VESPERA_CHROME`. Keep the Chromium sandbox enabled, never add `--no-sandbox`.

```sh
cd /home/zen/projects/vespera
npm install --include=dev
npm run dev
npm run build
npm test
npm run verify:browser
npm run verify
```

- README documents `npm install --include=dev`. `package-lock.json` is present, so `npm ci --include=dev` is available for lockfile installs.
- `npm run dev` serves `http://127.0.0.1:5173`. Quality: `?quality=high|medium|low` (default high). Adapter: `?adapter=low-power`.
- `npm run build` runs `tsc --noEmit && vite build`. `npm run typecheck` runs `tsc --noEmit`.
- `npm test` runs `node --import tsx --test` over 10 files. Expect 67/67 on `slice/m0-m2`.
- `npm run verify:browser` runs `xvfb-run -a -s '-screen 0 1920x1080x24' python3 scripts/verify-browser.py`. Expect 17/17 and clean console/GPU output on `slice/m0-m2`. `npm run verify` runs build, tests, browser.
- Headless Chromium with `--ozone-platform=x11` returned no WebGPU adapter on this machine. Use headed X11 or Xvfb. On `step2/qa`, the HDR contract check needs `environmentSource` ending `.hdr`, non-empty tone mapping, positive finite exposure, WebGPU backend, clean console/network, and HTTP 200 for `.hdr` assets.

Real display RTX launcher:

```sh
npm run dev
sh scripts/launch-vespera-rtx.sh
```

Chromium 151 on Linux/Wayland hits Chromium issue #546838024: black NVIDIA WebGPU canvas because Chromium binds image A's memory size to Dawn's image B. Verified workaround flags:

```text
--ozone-platform=x11 --use-angle=vulkan --enable-features=Vulkan,VulkanFromANGLE --enable-unsafe-webgpu
```

The launcher runs headed X11 Brave with an isolated temporary profile, keeps the sandbox, checks the URL, requires `DISPLAY`, and accepts `VESPERA_CHROME`, `VESPERA_URL`, and `VESPERA_PROFILE`. It reports `nvidia · lovelace` on this machine. `?adapter=low-power` selects the Intel iGPU without X11. SwiftShader works as a slow CPU fallback only.

Look capture and benchmark (run after build, keep output outside repo):

```sh
xvfb-run -a -s '-screen 0 2560x1440x24' python3 scripts/capture-look.py --label look --out /tmp/vespera-look
xvfb-run -a -s '-screen 0 2560x1440x24' python3 scripts/benchmark-look.py --label perf --out /tmp/vespera-perf.json
```

Omit `xvfb-run` for real X11 (`DISPLAY=:0`). Do not use `pkill -f` with a pattern that matches your own shell; kill only your own PIDs. The GPU ceiling is 8 GB VRAM. High tier uses 2048 shadow maps, 100% scatter, max pixel ratio 1.5, scale 0.65 to 1.0, target 18.2 ms. Medium and Low lower scatter, shadows, and pixel ratio.

## 4. Benchmark results and methodology

Method: `benchmark-look.py` samples 10 s of requestAnimationFrame intervals at 2560x1440, High quality, after 1.5 s warmup. Fixed state is Chase, `s=545`, `v=24`, Scenic Cruise, overlays hidden. Locked native pauses the sim, disables dynamic resolution, pixel ratio 1.0, canvas 2560x1440. Dynamic scaled is live with dynamic resolution active. Average FPS is `1000 / mean frame time`; 1% low is `1000 / p99 frame time`; percentiles use R-7 linear interpolation. Real display runs use X11 `:0` at 2560x1440. Xvfb runs quantize frame intervals near 50, 66.7, and 83.3 ms, so Xvfb FPS is much lower and more quantized. Use Xvfb for regression comparisons, not real-display performance claims.

Step 1 real display 2560x1440 (`/home/zen/toDelete/vespera-step1/perf/before-real.json`, `after-real.json`):

| Mode | Avg FPS | 1% low | Mean ms | P95 ms |
|---|---:|---:|---:|---:|
| Before locked native | 109.79 | 48.08 | 9.11 | 14.0 |
| After locked native | 125.29 | 47.85 | 7.98 | 13.9 |
| Before dynamic scaled | 116.39 | 71.43 | 8.59 | 13.9 |
| After dynamic scaled | 132.19 | 48.08 | 7.57 | 13.9 |

Dynamic scale stayed 1.0 on the real display. `after-real.json` records `git.head` `97bc8792` because the benchmark ran before commit `7758c0f` on the same working tree.

Step 1 Xvfb 2560x1440 (`before.json`, `after.json`):

| Mode | Avg FPS | 1% low | Mean ms | End scale |
|---|---:|---:|---:|---:|
| Before locked native | 12.72 | 9.99 | 78.64 | 1.0 |
| After locked native | 14.58 | 11.99 | 68.61 | 1.0 |
| Before dynamic scaled | 11.82 | 8.80 | 84.59 | 0.80 |
| After dynamic scaled | 13.38 | 11.99 | 74.75 | 0.80 |

Step 2 baseline Xvfb at `7758c0f` (`/home/zen/toDelete/vespera-step2/perf/before.json`, `profile-before.json`):

| Mode | Avg FPS | 1% low | Mean ms | P95 ms | scenePass mean | Scale |
|---|---:|---:|---:|---:|---:|---|
| Locked native | 14.48 | 11.99 | 69.08 | 83.4 | 4.09 ms | 1.00 to 1.00 |
| Dynamic scaled | 13.41 | 11.99 | 74.56 | 83.4 | 4.75 ms | 0.95 to 0.80 |

Locked per-spot profile: Chase 15.74 avg / 12.01 low / 63.54 ms / 4.78 scene; Cinema 13.92 / 11.99 / 71.82 / 3.30; Driver 14.18 / 11.99 / 70.54 / 3.35; Drone 13.37 / 11.99 / 74.79 / 4.30. Performance target is 60 FPS gameplay at 1440p. Step 2 allows trading some of the 125 FPS real-display result for better graphics while keeping a practical 60 FPS target.

## 5. Known issues and graphics limitations

- Overall look reads as cartoonish and procedural. Step 2 targets modern AAA driving sim quality, not small shader tweaks.
- Car geometry is toy-like: `src/vehicle/huayra.ts` uses primitive boxes, cylinders, torus, and lathe. No panel gaps, real lamps, or scanned wheels.
- Lighting and env: 256x128 8-bit LDR procedural equirect in `environment.ts`, `environmentIntensity = 0.4`, ACES exposure 1.02. Uniform fill, weak sun highlights.
- Car materials: flat blue paint without convincing clearcoat mirror, checker carbon, brown torus wheel look. Glass is alpha blend with `transmission` 0.
- Water: single 160x160 Gerstner plane reflecting only the small env map. No planar reflection, no car or cliff reflection, milky white band in some views.
- Shadows and grounding: 4 CSM 2048 cascades but no contact AO or GTAO. Car can look floating.
- Vegetation: sparse low-poly cone pines with 8-segment tiers, faceted rocks, procedural tussock, shrubs, ferns. No scanned assets or LODs.
- Terrain and road: procedural noise and vertex colors only. No 2K PBR color, normal, roughness maps, cracks, tyre marks, or wet patches.
- Smoke: 25 emitters, 173 instanced billboard cards.
- DOF is off in all cameras by user request. No TAA, motion blur, SSR, or bloom on mainline. HUD/cockpit glass lacks refraction and dirt. Audio, settings, TAA, and motion blur are still pending.
- Step 2 risks: `step2/hdr` was never built, typechecked, tested, captured, or benchmarked. HDRLoader return type and `material.envMapRotation` compatibility with TypeScript are unverified. AgX, exposure 1.12, and sky intensities are guesses. The 5.45 MB HDR adds fetch cost, and load failure silently falls back to procedural env.
- `step2/qa` adds `hdr_environment_active`, which fails on base `7758c0f` because the new state fields are absent. It was not run against integrated HDR code.
- `step2/materials` has no benchmark, no vision review, and no integration test with HDR. The three WIP branches are unmerged and not integrated with each other. None is approved.
- Licence note: `ASSETS.md` on `slice/m0-m2` records a disclosure row for the unmerged `step2/hdr` HDRI; the HDRI file and its sidecar `public/assets/sky/kloofendal_48d_partly_cloudy_puresky_LICENSE.txt` exist only on `step2/hdr`. If that branch is merged, promote the WIP note to a full runtime asset row in `ASSETS.md`.
- Chromium issue #546838024 affects ordinary Wayland Chromium launches without the X11 flags. Browser compatibility is not universal.

## 6. Remaining milestones

WORKORDER.md section 10 defines Steps 2 to 8. M4 audio and polish from section 6 is also pending.

| Step | Scope | Status |
|---|---|---|
| 2 | HDRI sky lighting (HDRLoader), sun match, exposure, AgX; automotive PBR materials and reflections; QA and research | Paused. WIP branches exist. Not approved |
| 3 | Licensed supercar GLB replacing procedural mesh; keep wheel spin/steer; clearcoat paint, real glass | Not started |
| 4 | Road and terrain 2K PBR (KTX2), triplanar, blend by slope/height; cracks, tyre marks, wet patches | Not started |
| 5 | Grass, trees, rocks from scanned CC0 models, LODs, instancing, dense near road | Not started |
| 6 | Water planar reflection (TSL reflector), ripple normals, soft shoreline, no milky white | Not started |
| 7 | Mountains detail, rock and snow textures, blue haze | Not started |
| 8 | Post nodes one at a time: TRAANode, GTAONode, SSRNode (road), BloomNode, light motion blur | Not started |
| M4 | Synth engine audio, wind/water ambience, tunnel reverb later, settings, pause, reduced motion, loader recovery | Pending |

Step 2 boundary: no Steps 3 to 8 implementation in Step 2, no new post nodes in Step 2, keep DOF disabled, and use CC0/CC-BY assets only with licence log entries.

## 7. Exact restoration instructions

Archive directory: `/home/zen/dead/vespera-archive-20261230-191740/` (outside the project directory and outside `/home/zen/toDelete`, kept during cleanup).
Archive file: `vespera-archive-20261230-191740.tar.zst`. Its SHA-256 is in the sibling `vespera-archive-20261230-191740.tar.zst.sha256`; the sibling `.manifest.txt` and `ARCHIVAL-REPORT.md` record contents, remote refs, verification output, and checksums. The archive root also contains `MANIFEST.txt` and `RESTORE.md`.

Step A, clone and check out the approved line:

```sh
git clone https://github.com/ayushkharwar/vespera.git
cd vespera
git checkout slice/m0-m2
git rev-parse HEAD
git ls-remote origin
```

Approved Step 1 code commit: `7758c0f8c95d979152f630e0c101bcd3232cfff2`. The archival documentation commit on top of it adds this handoff and the README/WORKORDER/ASSETS status notes. All development and WIP branches are on `origin`: `slice/m0-m2`, `step1/dof-render`, `step1/hud-ui`, `step1/qa-harness`, `step2/hdr`, `step2/materials`, `step2/qa`. Exact remote hashes are recorded in `ARCHIVAL-REPORT.md` beside the archive.

Step B, install, build, test, verify:

```sh
npm ci --include=dev
npm run build
npm test
xvfb-run -a -s '-screen 0 1920x1080x24' python3 scripts/verify-browser.py
```

README lists `npm install --include=dev`; use `npm ci --include=dev` when the lockfile matches the branch. Expect build pass, 67/67 tests, 17/17 browser checks. `npm run verify` runs all three gates.

Step C, optional Step 2 WIP branches:

```sh
git fetch origin step2/hdr step2/materials step2/qa
git checkout -b step2/hdr origin/step2/hdr
```

Repeat for `step2/materials` and `step2/qa`. They are unmerged drafts based on `7758c0f`, not approved, not integrated. `step2/qa` fails until HDR state fields are integrated from `step2/hdr`.

Step D, restore from the backup archive:

```sh
sha256sum -c vespera-archive-20261230-191740.tar.zst.sha256
tar --zstd -xf vespera-archive-20261230-191740.tar.zst
```

The extracted folder contains `repo/` (working tree snapshot of the archival commit, without `node_modules`, `dist`, or `.git`), `git/vespera-all.bundle` (all branches and full history), `evidence/step1/` and `evidence/step2/` (captures, target references, comparison sheets, perf JSONs, research reports, and WIP mat-shots), and `MANIFEST.txt`. Restore full Git history with:

```sh
git clone git/vespera-all.bundle vespera
cd vespera
git branch -a
```

Use `repo/` only as a file snapshot; the bundle is the authoritative Git history. Evidence is private archival material and is not published in the public repository. The Step 1 target images and WIP branches should be reviewed for licensing before any public use.

Step E, run dev and RTX launcher:

```sh
npm run dev
sh scripts/launch-vespera-rtx.sh
```

Open `http://127.0.0.1:5173/` or pass a URL to the launcher. With `DISPLAY` set, the launcher opens headed X11 Brave with NVIDIA WebGPU flags. Overrides: `VESPERA_CHROME`, `VESPERA_URL`, `VESPERA_PROFILE`. Keep the sandbox enabled.

Step F, asset licences: `ASSETS.md` is the licence log. On `slice/m0-m2` all runtime assets are original and procedural; `ASSETS.md` includes a disclosure row for the unmerged `step2/hdr` branch. The single CC0 HDRI exists only on `step2/hdr` at `public/assets/sky/kloofendal_48d_partly_cloudy_puresky_2k.hdr` with sidecar `kloofendal_48d_partly_cloudy_puresky_LICENSE.txt`. The stopped research agent's candidate catalog is preserved in the archive under `evidence/step2/research/`.

## 8. Archival inventory summary

Repo contents at the archival commit on `slice/m0-m2`: docs (`README.md`, `WORKORDER.md`, `ASSETS.md`, `PROJECT-HANDOFF.md`), `src/` modules, 10 test files (67 tests), 4 scripts, `screenshots/` with 11 PNGs and `browser_report.json`, `package-lock.json`. Ignored local artifacts in the original clone: `node_modules/` about 141 MB, `dist/` about 1 MB, `.git/` about 70 MB.

Git refs pushed to `origin`: `slice/m0-m2` (approved Step 1 plus the archival docs commit), `step1/dof-render` `e96eab2`, `step1/hud-ui` `694f7b3`, `step1/qa-harness` `1dccd0b`, `step2/hdr` `2ff9961`, `step2/materials` `5943730`, `step2/qa` `6052b2b`. Exact remote hashes are recorded in `ARCHIVAL-REPORT.md` and the sibling manifest. No `main` branch was present locally or remotely at inspection; `slice/m0-m2` was the only remote branch before archival.

Six linked worktrees were registered in the original clone and pointed into `/home/zen/toDelete`: `vespera-step1/wt-qa`, `wt-render`, `wt-ui`, and `vespera-step2/wt-hdr`, `wt-materials`, `wt-qa`. Their branches are preserved in the pushed history and the bundle; the worktree directories are scheduled for cleanup after user approval. If the original clone is kept, run `git worktree prune` after cleanup.

Local evidence before cleanup (backed up in the archive under `evidence/`):
- `vespera-step1/` (about 121 MB): before/after captures, compare sheets, target reference images, HUD crops and metrics, perf JSONs, `graphics-research.md`, `vision.py`, sharpness data, `verify-after.log`, and the 3 Step 1 worktrees (worktree copies excluded from the archive).
- `vespera-step2/` (about 109 MB): before captures, mat-shots, perf JSONs (`before.json`, `profile-before.json`), QA notes, research drafts, and the 3 Step 2 worktrees (worktree copies excluded from the archive).
- `/tmp/vespera-*` and `/home/zen/toDelete/vespera-old-index.html` are scratch/probe artifacts; useful probe results are included in the archive and browser profile directories are excluded.

Archival outputs:
- Archive directory: `/home/zen/dead/vespera-archive-20261230-191740/`
- Archive file: `vespera-archive-20261230-191740.tar.zst`
- Checksum and manifest: sibling `.sha256` and `.manifest.txt` files.
- `ARCHIVAL-REPORT.md`: remote hashes, verification results, and the cleanup proposal (outside the archive, in the same directory).
- Cleanup of local Vespera files: pending explicit user approval after the approval gate. The backup directory is not scheduled for deletion.
