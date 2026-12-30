#!/usr/bin/env python3
"""Reproducible per-spot GPU profiling helper for Vespera.

Serves dist/ and drives the headed X11 WebGPU context from verify-browser.py.
Each fixed look spot is locked in the paused High quality state, native pixel
ratio 1.0, with the pause overlay hidden. For every spot this script records
adapter/backend/renderer metadata, canvas size, dynamicScale, environment
state when present, scenePassMs samples from world(), and rAF frame interval
statistics.

Run under xvfb-run with a screen large enough for the viewport:
  xvfb-run -a -s '-screen 0 2560x1440x24' python3 scripts/profile-look.py \
    --label before --out /home/zen/toDelete/vespera-step2/perf/profile-before.json

Xvfb numbers are lower than a real display. Treat them as same-environment
comparisons across Step 2 integrations.
"""
import argparse
import importlib.util
import json
import math
import os
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright

SPOTS = [
    ("chase", 545, "Chase"),
    ("cinema", 620, "Cinema"),
    ("driver", 660, "Driver"),
    ("drone", 430, "Drone"),
]
DEFAULT_VIEWPORT = "2560x1440"
DEFAULT_DURATION_MS = 3000
DEFAULT_SETTLE_MS = 900

LOCK_JS = """
() => {
  const v = window.__vespera;
  v.setPaused(true);
  v.setQuality('high');
  let q = v.qualityState();
  let fallback = null;
  if (Math.abs(q.dynamicScale - 1.0) > 1e-9) {
    v.setQuality('low');
    v.setQuality('high');
    fallback = 'low-then-high';
    q = v.qualityState();
  }
  const overlay = document.getElementById('pause-overlay');
  if (overlay) overlay.style.display = 'none';
  return {
    paused: v.state().paused,
    qualityState: q,
    usedQualityCycleFallback: fallback,
  };
}
"""

SPOT_JS = """
({station, preset}) => {
  const v = window.__vespera;
  v.teleport(station, 24, true);
  const cameraOk = v.setCameraPreset(preset);
  const overlay = document.getElementById('pause-overlay');
  if (overlay) overlay.style.display = 'none';
  return {cameraOk};
}
"""

READ_STATE_JS = """
() => {
  const v = window.__vespera;
  const st = v.state();
  const q = v.qualityState();
  const w = v.world();
  const canvas = document.getElementById('scene');
  const overlay = document.getElementById('pause-overlay');
  return {
    state: {
      paused: st.paused,
      camera: st.camera,
      quality: st.quality,
      dynamicScale: st.dynamicScale,
      pixelRatio: st.pixelRatio,
      effectivePixelRatio: st.effectivePixelRatio,
      backend: st.backend,
      adapterInfo: st.adapterInfo,
      adapterPreference: st.adapterPreference,
      environmentSource: st.environmentSource,
      toneMapping: st.toneMapping,
      exposure: st.exposure,
      frameMs: st.frameMs,
      fps: st.fps,
    },
    qualityState: q,
    world: {
      scenePassMs: w.scenePassMs,
      depthOfField: w.depthOfField,
      shadowMapSize: w.shadowMapSize,
      shadowCascades: w.shadowCascades,
    },
    canvas: canvas
      ? {
          width: canvas.width,
          height: canvas.height,
          clientWidth: canvas.clientWidth,
          clientHeight: canvas.clientHeight,
        }
      : null,
    inner: {width: window.innerWidth, height: window.innerHeight},
    devicePixelRatio: window.devicePixelRatio,
    overlay: overlay
      ? {inlineDisplay: overlay.style.display, hiddenClass: overlay.classList.contains('hidden')}
      : null,
  };
}
"""

GPU_JS = """
() => ({
  adapterInfo: window.__vespera.adapterInfo,
  backend: window.__vespera.backend,
  adapterPreference: window.__vespera.adapterPreference,
  userAgent: navigator.userAgent,
  platform: navigator.platform,
  hardwareConcurrency: navigator.hardwareConcurrency,
})
"""

SAMPLE_JS = """
async ({durationMs}) => {
  const v = window.__vespera;
  const readScenePass = () => {
    const ms = v.world().scenePassMs;
    return typeof ms === 'number' && Number.isFinite(ms) ? +ms.toFixed(3) : null;
  };
  return await new Promise((resolve) => {
    const intervals = [];
    const scenePassSamples = [];
    let firstTs = null;
    let lastTs = null;
    let frameCount = 0;
    function tick(now) {
      if (firstTs === null) {
        firstTs = now;
        lastTs = now;
        frameCount = 1;
      } else {
        intervals.push(+(now - lastTs).toFixed(3));
        lastTs = now;
        frameCount++;
      }
      const sceneMs = readScenePass();
      if (sceneMs !== null) scenePassSamples.push(sceneMs);
      if (now - firstTs >= durationMs) {
        const st = v.state();
        resolve({
          frames: frameCount,
          samples: intervals.length,
          elapsed_ms: +(now - firstTs).toFixed(3),
          intervals,
          scenePassSamples,
          end: {
            paused: st.paused,
            dynamicScale: st.dynamicScale,
            pixelRatio: st.pixelRatio,
            effectivePixelRatio: st.effectivePixelRatio,
          },
        });
        return;
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  });
}
"""


def load_verify_browser():
    path = Path(__file__).resolve().with_name("verify-browser.py")
    spec = importlib.util.spec_from_file_location("vespera_verify_browser", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load helpers from {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def parse_viewport(text: str) -> tuple:
    parts = text.strip().lower().split("x")
    if len(parts) != 2:
        raise argparse.ArgumentTypeError(f"Bad viewport: {text!r}, expected WxH")
    width, height = int(parts[0]), int(parts[1])
    if width <= 0 or height <= 0:
        raise argparse.ArgumentTypeError(f"Bad viewport: {text!r}, expected positive WxH")
    return width, height


def git_info(root: Path) -> dict:
    info = {"head": None, "branch": None}
    commands = {"head": ["rev-parse", "HEAD"], "branch": ["rev-parse", "--abbrev-ref", "HEAD"]}
    for key, args in commands.items():
        try:
            info[key] = subprocess.check_output(
                ["git", "-C", str(root), *args], text=True, stderr=subprocess.DEVNULL
            ).strip()
        except Exception:
            pass
    return info


def percentile(sorted_values: list, p: float) -> float:
    """Linear interpolation percentile (R-7 / numpy default)."""
    n = len(sorted_values)
    if n == 0:
        raise ValueError("percentile of empty list")
    if n == 1:
        return sorted_values[0]
    k = (n - 1) * (p / 100.0)
    floor_idx = math.floor(k)
    ceil_idx = math.ceil(k)
    if floor_idx == ceil_idx:
        return sorted_values[int(k)]
    lower = sorted_values[floor_idx]
    upper = sorted_values[ceil_idx]
    return lower + (upper - lower) * (k - floor_idx)


def summarize(values: list) -> dict:
    clean = sorted(float(v) for v in values if isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v))
    if not clean:
        return {"sample_count": 0}
    n = len(clean)
    mean_ms = sum(clean) / n
    return {
        "sample_count": n,
        "mean_ms": round(mean_ms, 3),
        "p50_ms": round(percentile(clean, 50), 3),
        "p95_ms": round(percentile(clean, 95), 3),
        "p99_ms": round(percentile(clean, 99), 3),
        "min_ms": round(clean[0], 3),
        "max_ms": round(clean[-1], 3),
    }


def summarize_frames(sample: dict) -> dict:
    intervals = summarize(sample["intervals"])
    if intervals["sample_count"] == 0:
        return {"sample_count": 0}
    return {
        **intervals,
        "frame_count": sample["frames"],
        "elapsed_ms": round(sum(sample["intervals"]), 3),
        "avg_fps": round(1000.0 / intervals["mean_ms"], 3),
        "one_percent_low_fps": round(1000.0 / intervals["p99_ms"], 3),
    }


def spot_checks(spot: dict, width: int, height: int) -> dict:
    start = spot["start"]
    state = start["state"]
    qstate = start["qualityState"]
    canvas = start["canvas"] or {}
    world = start["world"]
    return {
        "paused": state.get("paused") is True and spot["sampling_end"]["paused"] is True,
        "dynamic_scale_one": qstate.get("dynamicScale") == 1.0
        and state.get("dynamicScale") == 1.0
        and spot["sampling_end"]["dynamicScale"] == 1.0,
        "pixel_ratio_one": qstate.get("pixelRatio") == 1.0
        and qstate.get("effectivePixelRatio") == 1.0
        and state.get("pixelRatio") == 1.0,
        "canvas_width": canvas.get("width") == width,
        "canvas_height": canvas.get("height") == height,
        "camera_preset": bool(spot.get("cameraSetOk")) and state.get("camera") == spot["cameraPreset"],
        "scene_pass_recorded": isinstance(world.get("scenePassMs"), (int, float))
        and math.isfinite(world.get("scenePassMs"))
        and world.get("scenePassMs") >= 0
        and spot["scenePassMs"].get("sample_count", 0) > 0,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Per-spot GPU profiling helper for Vespera.")
    parser.add_argument("--label", default="profile", help="Run label stored in the JSON report.")
    parser.add_argument("--out", default=None, help="Optional output JSON file path outside the repo.")
    parser.add_argument("--viewport", default=DEFAULT_VIEWPORT, help="Viewport WxH. Default: 2560x1440")
    parser.add_argument("--duration-ms", type=int, default=DEFAULT_DURATION_MS, help="Sample length per spot.")
    parser.add_argument("--settle-ms", type=int, default=DEFAULT_SETTLE_MS, help="Settle wait after teleport.")
    args = parser.parse_args()

    if not os.environ.get("DISPLAY"):
        print("ERROR: DISPLAY is not set. Run under xvfb-run or an X11 display.", file=sys.stderr)
        return 1
    try:
        width, height = parse_viewport(args.viewport)
    except argparse.ArgumentTypeError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    if args.duration_ms <= 0 or args.settle_ms < 0:
        print("ERROR: durations must be positive and settle must be zero or positive.", file=sys.stderr)
        return 1

    vb = load_verify_browser()
    port = vb.free_port()
    httpd = vb.start_server(port)
    url = f"http://127.0.0.1:{port}/?quality=high"
    console, page_errors, failed_requests = [], [], []
    result = {"spots": {}, "gpu": {}, "lock": None}
    try:
        with sync_playwright() as p:
            with vb.headed_x11_context(p, (width, height)) as ctx:
                page = vb.attach_page(vb.first_page(ctx), console, page_errors, failed_requests)
                page.goto(url, wait_until="domcontentloaded")
                page.wait_for_function("() => !!window.__vespera", timeout=90000)
                result["lock"] = page.evaluate(LOCK_JS)
                result["gpu"] = page.evaluate(GPU_JS)
                for key, station, preset in SPOTS:
                    setup = page.evaluate(SPOT_JS, {"station": station, "preset": preset})
                    page.wait_for_timeout(args.settle_ms)
                    start = page.evaluate(READ_STATE_JS)
                    sample = page.evaluate(SAMPLE_JS, {"durationMs": args.duration_ms})
                    spot = {
                        "spot": key,
                        "station": station,
                        "speed": 24,
                        "cruise": True,
                        "cameraPreset": preset,
                        "cameraSetOk": bool(setup.get("cameraOk")),
                        "settleMs": args.settle_ms,
                        "target_duration_ms": args.duration_ms,
                        "start": start,
                        "sampling_end": sample["end"],
                        "frame_ms": summarize_frames(sample),
                        "scenePassMs": summarize(sample["scenePassSamples"]),
                    }
                    spot["checks"] = spot_checks(spot, width, height)
                    result["spots"][key] = spot
                result["gpu_error_capture"] = vb.gpu_error_state(page)
    finally:
        httpd.shutdown()
        httpd.server_close()

    console_summary = vb.summarize_console(console)
    failed = []
    for key, spot in result["spots"].items():
        bad = [name for name, ok in spot["checks"].items() if not ok]
        if bad:
            failed.append(f"{key}: {','.join(bad)}")
    ok = not failed and console_summary["error_count"] == 0 and console_summary["warning_count"] == 0 and not page_errors and not failed_requests
    payload = {
        "label": args.label,
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "git": git_info(vb.ROOT),
        "environment": {
            "display": os.environ.get("DISPLAY"),
            "harness": "headed X11 Brave via xvfb-run",
            "viewport": {"width": width, "height": height},
            "device_scale_factor": 1,
            "quality": "high",
            "browser": vb.BROWSER,
            "browser_args": vb.VERIFIED_X11_ARGS,
            "percentile_method": "linear interpolation (R-7)",
            "one_percent_low_definition": "1000 / p99 frame time (ms)",
            "avg_fps_definition": "1000 / mean frame time (ms)",
            "note": "Numbers were measured under Xvfb in the headed X11 harness. Xvfb numbers are lower than a real display.",
        },
        "gpu": result["gpu"],
        "lock": result["lock"],
        "spots": result["spots"],
        "console_summary": console_summary,
        "page_errors": page_errors,
        "failed_requests": failed_requests,
        "gpu_error_capture": result["gpu_error_capture"],
        "failed_checks": failed,
        "ok": ok,
    }

    gpu = result["gpu"]
    print(f"== Vespera profile label={args.label} (Xvfb, {width}x{height}, High) ==")
    print(f"gpu: adapter={gpu.get('adapterInfo')} backend={gpu.get('backend')} preference={gpu.get('adapterPreference')}")
    header = (
        f"{'spot':<7} {'camera':<7} {'avg FPS':>8} {'1% low':>8} {'mean ms':>8} {'p50 ms':>7} "
        f"{'p95 ms':>7} {'p99 ms':>7} {'scene mean':>10} {'scene p95':>9} {'canvas':>10} {'scale':>5}"
    )
    print(header)
    for key, spot in result["spots"].items():
        start = spot["start"]
        state = start["state"]
        canvas = start["canvas"] or {}
        frames = spot["frame_ms"]
        scene = spot["scenePassMs"]
        print(
            f"{key:<7} {spot['cameraPreset']:<7} {frames.get('avg_fps', 0):>8.2f} "
            f"{frames.get('one_percent_low_fps', 0):>8.2f} {frames.get('mean_ms', 0):>8.2f} "
            f"{frames.get('p50_ms', 0):>7.2f} {frames.get('p95_ms', 0):>7.2f} {frames.get('p99_ms', 0):>7.2f} "
            f"{scene.get('mean_ms', 0):>10.2f} {scene.get('p95_ms', 0):>9.2f} "
            f"{str(canvas.get('width')) + 'x' + str(canvas.get('height')):>10} "
            f"{state.get('dynamicScale', 0):>5.3f}"
        )
        print(
            f"  env: source={state.get('environmentSource')} toneMapping={state.get('toneMapping')} "
            f"exposure={state.get('exposure')} checks={json.dumps(spot['checks'])}"
        )
    print("console:", json.dumps({k: v for k, v in console_summary.items() if k != "info"}))
    print("page_errors:", page_errors, "failed_requests:", failed_requests, "gpu:", json.dumps(result["gpu_error_capture"]))
    if args.out:
        out_path = Path(args.out).expanduser().resolve()
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(json.dumps(payload, indent=2))
        print(f"Wrote {out_path}")
    if failed:
        print("FAILED CHECKS:", json.dumps(failed), file=sys.stderr)
    print("ALL CHECKS PASSED" if ok else "CHECKS FAILED")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
