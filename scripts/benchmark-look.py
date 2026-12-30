#!/usr/bin/env python3
"""Performance benchmark harness for Vespera at 2560x1440 High quality.

Serves dist/ and drives the existing headed X11 WebGPU context from verify-browser.py.
It measures two modes on the same Chase scene at station 545, speed 24, cruise on:
  1. locked_native: paused frozen scene with DynamicResolution inactive, native pixel
     ratio 1.0, canvas 2560x1440, warm up then sample rAF frame intervals for 10 s.
  2. dynamic_scaled: unpaused live Chase cruise with DynamicResolution running, warm up
     then sample rAF frame intervals for 10 s and record resolution scale changes.
Frame intervals are collected in-page from requestAnimationFrame timestamps and summarized
here (avg FPS, 1% low = 1000 / p99 frame time, mean and p50/p95/p99 frame ms).

Run under xvfb-run with the same screen as captures:
  xvfb-run -a -s '-screen 0 2560x1440x24' python3 scripts/benchmark-look.py \
    --label before --out /home/zen/toDelete/vespera-step1/perf/before.json

Xvfb numbers are lower than a real display. Treat them as same-environment comparisons.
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

DEFAULT_VIEWPORT = "2560x1440"
DEFAULT_DURATION_MS = 10000
DEFAULT_LOCKED_WARMUP_MS = 1500
DEFAULT_DYNAMIC_WARMUP_MS = 2000
STATION = 545
SPEED = 24

LOCKED_SETUP_JS = """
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
  v.teleport(545, 24, true);
  const cameraOk = v.setCameraPreset('Chase');
  return {
    paused: v.state().paused,
    cameraOk,
    usedQualityCycleFallback: fallback,
    state: v.state(),
    qualityState: q,
  };
}
"""

DYNAMIC_SETUP_JS = """
() => {
  const v = window.__vespera;
  v.setPaused(false);
  v.teleport(545, 24, true);
  const cameraOk = v.setCameraPreset('Chase');
  const overlay = document.getElementById('pause-overlay');
  if (overlay) overlay.style.display = 'none';
  return {paused: v.state().paused, cameraOk};
}
"""

READ_STATE_JS = """
() => {
  const v = window.__vespera;
  const st = v.state();
  const q = v.qualityState();
  const w = v.world();
  const canvas = document.getElementById('scene');
  return {
    state: st,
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
    overlay: (() => {
      const o = document.getElementById('pause-overlay');
      return o ? {inlineDisplay: o.style.display, hiddenClass: o.classList.contains('hidden')} : null;
    })(),
  };
}
"""

SAMPLE_JS = """
async ({durationMs, pollScale}) => {
  const v = window.__vespera;
  const canvas = document.getElementById('scene');
  const readResolution = () => {
    const st = v.state();
    const w = v.world();
    return {
      dynamicScale: st.dynamicScale,
      pixelRatio: st.pixelRatio,
      effectivePixelRatio: st.effectivePixelRatio,
      canvasWidth: canvas ? canvas.width : null,
      canvasHeight: canvas ? canvas.height : null,
      paused: st.paused,
      s: st.s,
      speed: st.speed,
      cruise: st.cruise,
      camera: st.camera,
      scenePassMs: w.scenePassMs,
    };
  };
  return await new Promise((resolve) => {
    const intervals = [];
    const scenePassSamples = [];
    const scaleChanges = [];
    let firstTs = null;
    let lastTs = null;
    let frameCount = 0;
    let lastKey = null;
    const recordScale = (now, elapsed) => {
      if (!pollScale) return;
      const sample = readResolution();
      const key = [
        sample.dynamicScale,
        sample.pixelRatio,
        sample.canvasWidth,
        sample.canvasHeight,
        sample.paused,
      ].join('|');
      if (key !== lastKey) {
        scaleChanges.push({elapsed_ms: +elapsed.toFixed(3), ...sample});
        lastKey = key;
      }
    };
    function tick(now) {
      if (firstTs === null) {
        firstTs = now;
        lastTs = now;
        frameCount = 1;
        recordScale(now, 0);
        scenePassSamples.push(+(v.world().scenePassMs || 0).toFixed(3));
      } else {
        intervals.push(+(now - lastTs).toFixed(3));
        lastTs = now;
        frameCount++;
        recordScale(now, now - firstTs);
        scenePassSamples.push(+(v.world().scenePassMs || 0).toFixed(3));
      }
      if (now - firstTs >= durationMs) {
        resolve({
          frames: frameCount,
          samples: intervals.length,
          elapsed_ms: +(now - firstTs).toFixed(3),
          intervals,
          scenePassSamples,
          scaleChanges,
          end: readResolution(),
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


def summarize_intervals(sample: dict) -> dict:
    intervals = sample["intervals"]
    n = len(intervals)
    if n == 0:
        return {"sample_count": 0}
    ordered = sorted(intervals)
    mean_ms = sum(intervals) / n
    p50 = percentile(ordered, 50)
    p95 = percentile(ordered, 95)
    p99 = percentile(ordered, 99)
    return {
        "sample_count": n,
        "frame_count": sample["frames"],
        "elapsed_ms": round(sum(intervals), 3),
        "avg_fps": round(1000.0 / mean_ms, 3),
        "one_percent_low_fps": round(1000.0 / p99, 3),
        "mean_frame_ms": round(mean_ms, 3),
        "p50_frame_ms": round(p50, 3),
        "p95_frame_ms": round(p95, 3),
        "p99_frame_ms": round(p99, 3),
        "min_frame_ms": round(ordered[0], 3),
        "max_frame_ms": round(ordered[-1], 3),
    }


def summarize_scene_pass(samples: list) -> dict:
    values = [float(v) for v in samples if isinstance(v, (int, float)) and v >= 0]
    if not values:
        return {"sample_count": 0}
    ordered = sorted(values)
    mean_ms = sum(values) / len(values)
    return {
        "sample_count": len(values),
        "mean_ms": round(mean_ms, 3),
        "p50_ms": round(percentile(ordered, 50), 3),
        "p95_ms": round(percentile(ordered, 95), 3),
        "p99_ms": round(percentile(ordered, 99), 3),
        "min_ms": round(ordered[0], 3),
        "max_ms": round(ordered[-1], 3),
    }


def scale_uniform(changes: list, key: str, expected: float) -> bool:
    return all(abs((c.get(key) if c.get(key) is not None else -1) - expected) < 1e-6 for c in changes)


def check_locked_state(entry: dict, width: int, height: int, changes: list, end_sample: dict) -> dict:
    start = entry["start"]
    end = entry["end"]
    start_state = start["state"]
    end_state = end["state"]
    start_q = start["qualityState"]
    end_q = end["qualityState"]
    start_canvas = start["canvas"] or {}
    end_canvas = end["canvas"] or {}
    start_world = start.get("world") or {}
    end_world = end.get("world") or {}
    return {
        "paused_start_end": start_state.get("paused") is True and end_state.get("paused") is True,
        "paused_during_sampling": all(c.get("paused") is True for c in changes)
        and end_sample.get("paused") is True,
        "dynamic_scale_locked": start_q.get("dynamicScale") == 1.0
        and end_q.get("dynamicScale") == 1.0
        and scale_uniform(changes, "dynamicScale", 1.0),
        "pixel_ratio_locked": start_q.get("pixelRatio") == 1.0
        and end_q.get("pixelRatio") == 1.0
        and scale_uniform(changes, "pixelRatio", 1.0),
        "canvas_native": start_canvas.get("width") == width
        and start_canvas.get("height") == height
        and end_canvas.get("width") == width
        and end_canvas.get("height") == height
        and all(c.get("canvasWidth") == width and c.get("canvasHeight") == height for c in changes),
        "camera_chase": start_state.get("camera") == "Chase" and end_state.get("camera") == "Chase",
        "quality_high": start_q.get("tier") == "high" and end_q.get("tier") == "high",
        "scene_pass_ms_recorded": isinstance(start_world.get("scenePassMs"), (int, float))
        and start_world.get("scenePassMs") >= 0
        and isinstance(end_world.get("scenePassMs"), (int, float))
        and end_world.get("scenePassMs") >= 0,
    }


def check_dynamic_state(entry: dict, width: int, height: int, changes: list, end_sample: dict) -> dict:
    start = entry["start"]
    end = entry["end"]
    start_state = start["state"]
    end_state = end["state"]
    start_q = start["qualityState"]
    end_q = end["qualityState"]
    start_world = start.get("world") or {}
    end_world = end.get("world") or {}
    return {
        "live_start_end": start_state.get("paused") is False and end_state.get("paused") is False,
        "live_during_sampling": all(c.get("paused") is False for c in changes)
        and end_sample.get("paused") is False,
        "camera_chase": start_state.get("camera") == "Chase" and end_state.get("camera") == "Chase",
        "cruise_live": bool(start_state.get("cruise")) and bool(end_state.get("cruise")),
        "quality_high": start_q.get("tier") == "high" and end_q.get("tier") == "high",
        "camera_ok": bool(entry.get("cameraOk", True)),
        "viewport_match": (start.get("inner") or {}).get("width") == width
        and (start.get("inner") or {}).get("height") == height,
        "scene_pass_ms_recorded": isinstance(start_world.get("scenePassMs"), (int, float))
        and start_world.get("scenePassMs") >= 0
        and isinstance(end_world.get("scenePassMs"), (int, float))
        and end_world.get("scenePassMs") >= 0,
    }


def format_row(name: str, metrics: dict, mode: dict) -> str:
    start_q = (mode.get("start") or {}).get("qualityState") or {}
    end_q = (mode.get("end") or {}).get("qualityState") or {}
    start_canvas = (mode.get("start") or {}).get("canvas") or {}
    end_canvas = (mode.get("end") or {}).get("canvas") or {}
    scale_start = start_q.get("dynamicScale", 0)
    scale_end = end_q.get("dynamicScale", 0)
    ratio_start = start_q.get("pixelRatio", 0)
    ratio_end = end_q.get("pixelRatio", 0)
    return (
        f"{name:<15} {metrics.get('avg_fps', 0):>8.2f} {metrics.get('one_percent_low_fps', 0):>10.2f} "
        f"{metrics.get('mean_frame_ms', 0):>8.2f} {metrics.get('p50_frame_ms', 0):>7.2f} "
        f"{metrics.get('p95_frame_ms', 0):>7.2f} {metrics.get('p99_frame_ms', 0):>7.2f} "
        f"{((mode.get('scenePassMs') or {}).get('mean_ms', 0)):>8.2f} "
        f"{metrics.get('sample_count', 0):>7d}  "
        f"{scale_start:.3f}->{scale_end:.3f}  {ratio_start:.3f}->{ratio_end:.3f}  "
        f"{start_canvas.get('width')}x{start_canvas.get('height')}->{end_canvas.get('width')}x{end_canvas.get('height')}"
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="Performance benchmark harness for Vespera.")
    parser.add_argument("--label", default="perf", help="Run label stored in the JSON report.")
    parser.add_argument("--out", required=True, help="Output JSON file path outside the repo.")
    parser.add_argument(
        "--viewport",
        default=DEFAULT_VIEWPORT,
        help="Viewport WxH. Default: 2560x1440",
    )
    parser.add_argument("--duration-ms", type=int, default=DEFAULT_DURATION_MS, help="Sampling length per mode.")
    parser.add_argument("--locked-warmup-ms", type=int, default=DEFAULT_LOCKED_WARMUP_MS)
    parser.add_argument("--dynamic-warmup-ms", type=int, default=DEFAULT_DYNAMIC_WARMUP_MS)
    args = parser.parse_args()

    if not os.environ.get("DISPLAY"):
        print("ERROR: DISPLAY is not set. Run under xvfb-run or an X11 display.", file=sys.stderr)
        return 1
    try:
        width, height = parse_viewport(args.viewport)
    except argparse.ArgumentTypeError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    if args.duration_ms <= 0 or args.locked_warmup_ms < 0 or args.dynamic_warmup_ms < 0:
        print("ERROR: durations must be positive and warmups zero or positive.", file=sys.stderr)
        return 1

    vb = load_verify_browser()
    out_path = Path(args.out).expanduser().resolve()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    port = vb.free_port()
    httpd = vb.start_server(port)
    url = f"http://127.0.0.1:{port}/?quality=high"
    console, page_errors, failed_requests = [], [], []
    result = {}
    try:
        with sync_playwright() as p:
            with vb.headed_x11_context(p, (width, height)) as ctx:
                page = vb.attach_page(vb.first_page(ctx), console, page_errors, failed_requests)
                page.goto(url, wait_until="domcontentloaded")
                page.wait_for_function("() => !!window.__vespera", timeout=90000)
                locked_setup = page.evaluate(LOCKED_SETUP_JS)
                result["setup"] = {"locked": locked_setup}
                result["gpu"] = page.evaluate(
                    "() => ({adapterInfo: window.__vespera.adapterInfo, backend: window.__vespera.backend,"
                    " adapterPreference: window.__vespera.adapterPreference,"
                    " userAgent: navigator.userAgent, platform: navigator.platform,"
                    " hardwareConcurrency: navigator.hardwareConcurrency})"
                )

                # Mode 1: locked native resolution, paused frozen Chase scene.
                page.wait_for_timeout(args.locked_warmup_ms)
                locked_start = page.evaluate(READ_STATE_JS)
                locked_sample = page.evaluate(
                    SAMPLE_JS, {"durationMs": args.duration_ms, "pollScale": True}
                )
                locked_end = page.evaluate(READ_STATE_JS)
                locked_entry = {
                    "description": "Paused frozen Chase scene, DynamicResolution inactive, native 1.0 ratio.",
                    "warmup_ms": args.locked_warmup_ms,
                    "target_duration_ms": args.duration_ms,
                    "start": locked_start,
                    "end": locked_end,
                    "sampling_end": locked_sample["end"],
                    "metrics": summarize_intervals(locked_sample),
                    "scenePassMs": summarize_scene_pass(locked_sample["scenePassSamples"]),
                    "scale_changes_during_sampling": locked_sample["scaleChanges"],
                    "frame_intervals_ms": locked_sample["intervals"],
                    "scene_pass_samples_ms": locked_sample["scenePassSamples"],
                    "frames": locked_sample["frames"],
                    "checks": {},
                }
                locked_entry["checks"] = check_locked_state(
                    locked_entry, width, height, locked_sample["scaleChanges"], locked_sample["end"]
                )
                result["modes"] = {"locked_native": locked_entry}

                # Mode 2: unpaused live Chase cruise with DynamicResolution running.
                dynamic_setup = page.evaluate(DYNAMIC_SETUP_JS)
                result["setup"]["dynamic"] = dynamic_setup
                page.wait_for_timeout(args.dynamic_warmup_ms)
                dynamic_start = page.evaluate(READ_STATE_JS)
                dynamic_sample = page.evaluate(
                    SAMPLE_JS, {"durationMs": args.duration_ms, "pollScale": True}
                )
                dynamic_end = page.evaluate(READ_STATE_JS)
                dynamic_entry = {
                    "description": "Live unpaused Chase cruise at s=545 with DynamicResolution active.",
                    "warmup_ms": args.dynamic_warmup_ms,
                    "target_duration_ms": args.duration_ms,
                    "cameraOk": bool(dynamic_setup.get("cameraOk")),
                    "start": dynamic_start,
                    "end": dynamic_end,
                    "sampling_end": dynamic_sample["end"],
                    "metrics": summarize_intervals(dynamic_sample),
                    "scenePassMs": summarize_scene_pass(dynamic_sample["scenePassSamples"]),
                    "scale_changes_during_sampling": dynamic_sample["scaleChanges"],
                    "frame_intervals_ms": dynamic_sample["intervals"],
                    "scene_pass_samples_ms": dynamic_sample["scenePassSamples"],
                    "frames": dynamic_sample["frames"],
                    "checks": {},
                }
                dynamic_entry["checks"] = check_dynamic_state(
                    dynamic_entry, width, height, dynamic_sample["scaleChanges"], dynamic_sample["end"]
                )
                result["modes"]["dynamic_scaled"] = dynamic_entry

                result["gpu_error_capture"] = vb.gpu_error_state(page)
    finally:
        httpd.shutdown()
        httpd.server_close()

    result["console_summary"] = vb.summarize_console(console)
    result["page_errors"] = page_errors
    result["failed_requests"] = failed_requests

    locked_checks = result["modes"]["locked_native"]["checks"]
    dynamic_checks = result["modes"]["dynamic_scaled"]["checks"]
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
            "note": "Numbers were measured under Xvfb in the headed X11 harness. Xvfb numbers are lower than a real display.",
            "percentile_method": "linear interpolation (R-7)",
            "one_percent_low_definition": "1000 / p99 frame time (ms)",
            "avg_fps_definition": "1000 / mean frame time (ms)",
        },
        "scene": {
            "station": STATION,
            "speed": SPEED,
            "cruise": True,
            "camera": "Chase",
            "quality": "high",
        },
        "gpu": result.get("gpu", {}),
        "setup": result["setup"],
        "modes": result["modes"],
        "console_summary": result["console_summary"],
        "page_errors": result["page_errors"],
        "failed_requests": result["failed_requests"],
        "gpu_error_capture": result["gpu_error_capture"],
        "ok": all(locked_checks.values()) and all(dynamic_checks.values()),
    }
    out_path.write_text(json.dumps(payload, indent=2))

    header = (
        f"{'mode':<15} {'avg FPS':>8} {'1% low FPS':>10} {'mean ms':>8} {'p50 ms':>7} "
        f"{'p95 ms':>7} {'p99 ms':>7} {'scene ms':>8} {'samples':>7}  {'scale start->end':<15} "
        f"{'ratio start->end':<15}  canvas start->end"
    )
    print(f"== Vespera perf label={args.label} (Xvfb, {width}x{height}, High) ==")
    gpu = result.get("gpu") or {}
    print(
        f"gpu: adapter={gpu.get('adapterInfo')} backend={gpu.get('backend')} "
        f"preference={gpu.get('adapterPreference')}"
    )
    print(header)
    print(
        format_row(
            "locked_native",
            result["modes"]["locked_native"]["metrics"],
            result["modes"]["locked_native"],
        )
    )
    print(
        format_row(
            "dynamic_scaled",
            result["modes"]["dynamic_scaled"]["metrics"],
            result["modes"]["dynamic_scaled"],
        )
    )
    locked_changes = result["modes"]["locked_native"]["scale_changes_during_sampling"]
    dynamic_changes = result["modes"]["dynamic_scaled"]["scale_changes_during_sampling"]
    print(f"locked scale/state records: {len(locked_changes)}")
    print(f"dynamic scale/state records: {len(dynamic_changes)}")
    for change in dynamic_changes:
        print("  dynamic change:", json.dumps(change))
    print(
        "checks:",
        json.dumps({"locked_native": locked_checks, "dynamic_scaled": dynamic_checks}),
    )
    print(f"Wrote {out_path}")
    print("Note: Xvfb numbers are lower than a real display.")
    return 0 if payload["ok"] else 1


if __name__ == "__main__":
    sys.exit(main())
