#!/usr/bin/env python3
"""Deterministic look capture harness for Vespera.

Serves dist/ and drives the existing headed X11 WebGPU context from verify-browser.py.
For each viewport the app is locked immediately after ready in a paused High quality state
at native pixel ratio 1.0 with the pause overlay hidden. Each fixed look spot is rendered
at its station and camera preset, screenshotted to PNG and recorded with state, quality
state and stats_from_image() metadata in shots.json.

Run under xvfb-run with a screen large enough for the biggest viewport:
  xvfb-run -a -s '-screen 0 2560x1440x24' python3 scripts/capture-look.py \
    --label before --out /home/zen/toDelete/vespera-step1/before
"""
import argparse
import importlib.util
import json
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
DEFAULT_VIEWPORTS = "1600x900,2560x1440"
NONBLACK_MIN = 0.1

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

READ_JS = """
() => {
  const v = window.__vespera;
  const st = v.state();
  const q = v.qualityState();
  const canvas = document.getElementById('scene');
  const overlay = document.getElementById('pause-overlay');
  return {
    state: st,
    qualityState: q,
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


def load_verify_browser():
    path = Path(__file__).resolve().with_name("verify-browser.py")
    spec = importlib.util.spec_from_file_location("vespera_verify_browser", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Cannot load helpers from {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def parse_viewports(text: str) -> list:
    viewports = []
    for item in text.split(","):
        item = item.strip()
        if not item:
            continue
        parts = item.lower().split("x")
        if len(parts) != 2:
            raise argparse.ArgumentTypeError(f"Bad viewport: {item!r}, expected WxH")
        width, height = int(parts[0]), int(parts[1])
        if width <= 0 or height <= 0:
            raise argparse.ArgumentTypeError(f"Bad viewport: {item!r}, expected positive WxH")
        viewports.append((width, height))
    if not viewports:
        raise argparse.ArgumentTypeError("No viewports given")
    return viewports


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


def capture_viewport(p, vb, url: str, out_root: Path, width: int, height: int, settle_ms: int) -> dict:
    shots_dir = out_root / f"{width}x{height}"
    shots_dir.mkdir(parents=True, exist_ok=True)
    console, page_errors, failed_requests = [], [], []
    result = {
        "viewport": {"width": width, "height": height},
        "lock": None,
        "shots": {},
        "console_summary": None,
        "page_errors": page_errors,
        "failed_requests": failed_requests,
        "gpu_error_capture": None,
    }
    with vb.headed_x11_context(p, (width, height)) as ctx:
        page = vb.attach_page(vb.first_page(ctx), console, page_errors, failed_requests)
        page.goto(url, wait_until="domcontentloaded")
        page.wait_for_function("() => !!window.__vespera", timeout=90000)
        result["lock"] = page.evaluate(LOCK_JS)
        for key, station, preset in SPOTS:
            setup = page.evaluate(SPOT_JS, {"station": station, "preset": preset})
            page.wait_for_timeout(settle_ms)
            meta = page.evaluate(READ_JS)
            shot_path = shots_dir / f"{key}.png"
            page.screenshot(path=str(shot_path))
            stats = vb.image_stats(shot_path)
            state = meta["state"]
            qstate = meta["qualityState"]
            canvas = meta["canvas"] or {}
            overlay = meta["overlay"] or {}
            assertions = {
                "paused": state.get("paused") is True,
                "dynamic_scale_one": qstate.get("dynamicScale") == 1.0
                and state.get("dynamicScale") == 1.0,
                "pixel_ratio_one": qstate.get("pixelRatio") == 1.0
                and qstate.get("effectivePixelRatio") == 1.0
                and state.get("pixelRatio") == 1.0,
                "canvas_width": canvas.get("width") == width,
                "canvas_height": canvas.get("height") == height,
                "camera_preset": bool(setup.get("cameraOk")) and state.get("camera") == preset,
                "pause_overlay_hidden": not meta["overlay"] or overlay.get("inlineDisplay") == "none",
                "nonblack": stats.get("nonblack_fraction", 0) > NONBLACK_MIN,
            }
            result["shots"][key] = {
                "spot": key,
                "file": str(shot_path),
                "filename": shot_path.name,
                "station": station,
                "speed": 24,
                "cruise": True,
                "cameraPreset": preset,
                "cameraSetOk": bool(setup.get("cameraOk")),
                "settleMs": settle_ms,
                "state": state,
                "qualityState": qstate,
                "canvas": canvas,
                "inner": meta["inner"],
                "devicePixelRatio": meta["devicePixelRatio"],
                "overlay": meta["overlay"],
                "assertions": assertions,
                "stats": stats,
            }
            print(
                f"  {key:7s} s={station} camera={preset:7s} "
                f"paused={state.get('paused')} dynamicScale={qstate.get('dynamicScale')} "
                f"pixelRatio={qstate.get('pixelRatio')} canvas={canvas.get('width')}x{canvas.get('height')} "
                f"nonblack={stats.get('nonblack_fraction')} -> {shot_path}"
            )
        result["gpu_error_capture"] = vb.gpu_error_state(page)
    result["console_summary"] = vb.summarize_console(console)
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description="Deterministic look capture harness for Vespera.")
    parser.add_argument("--label", default="look", help="Run label stored in shots.json (for example before or after).")
    parser.add_argument("--out", required=True, help="Output directory outside the repo.")
    parser.add_argument(
        "--viewports",
        default=DEFAULT_VIEWPORTS,
        help="Comma separated WxH list. Default: 1600x900,2560x1440",
    )
    parser.add_argument("--settle-ms", type=int, default=1200, help="Render settle wait per spot. Default: 1200")
    args = parser.parse_args()

    if not os.environ.get("DISPLAY"):
        print("ERROR: DISPLAY is not set. Run under xvfb-run or an X11 display.", file=sys.stderr)
        return 1
    try:
        viewports = parse_viewports(args.viewports)
    except argparse.ArgumentTypeError as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1
    if args.settle_ms < 0:
        print("ERROR: --settle-ms must be zero or positive.", file=sys.stderr)
        return 1

    vb = load_verify_browser()
    out_root = Path(args.out).expanduser().resolve()
    out_root.mkdir(parents=True, exist_ok=True)
    port = vb.free_port()
    httpd = vb.start_server(port)
    url = f"http://127.0.0.1:{port}/?quality=high"
    viewport_results = {}
    try:
        with sync_playwright() as p:
            for width, height in viewports:
                vp_key = f"{width}x{height}"
                print(f"== viewport {vp_key} ==")
                viewport_results[vp_key] = capture_viewport(
                    p, vb, url, out_root, width, height, args.settle_ms
                )
    finally:
        httpd.shutdown()
        httpd.server_close()

    failed = []
    for vp_key, vp in viewport_results.items():
        for key, shot in vp["shots"].items():
            bad = [name for name, ok in shot["assertions"].items() if not ok]
            if bad:
                failed.append(f"{vp_key}/{key}: {','.join(bad)}")
    payload = {
        "label": args.label,
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "git": git_info(vb.ROOT),
        "url": url,
        "quality": "high",
        "device_scale_factor": 1,
        "settle_ms": args.settle_ms,
        "spots": [{"key": k, "station": s, "speed": 24, "cruise": True, "cameraPreset": c} for k, s, c in SPOTS],
        "viewports": viewport_results,
        "failed_assertions": failed,
        "ok": not failed,
    }
    shots_json = out_root / "shots.json"
    shots_json.write_text(json.dumps(payload, indent=2))
    print(f"Wrote {shots_json}")
    if failed:
        print("FAILED ASSERTIONS:", json.dumps(failed), file=sys.stderr)
        return 1
    print("ALL ASSERTIONS PASSED")
    return 0


if __name__ == "__main__":
    sys.exit(main())
