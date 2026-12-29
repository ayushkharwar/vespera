#!/usr/bin/env python3
"""Browser validation for the Vespera slice (M0-M2 core).

Serves dist/ on a loopback port and launches the full Chromium build with the
work-order WebGPU flags. Four passes:
  1. RTX path: real NVIDIA adapter (boot, adapter check, live loop, HUD, keyboard).
  2. Visual path: same flags plus --use-webgpu-adapter=swiftshader. On Chromium 151
     this machine's NVIDIA Vulkan canvas swapchain fails to import (also on a minimal
     WebGPU clear page), so scene screenshots are captured through Chrome's built-in
     SwiftShader WebGPU adapter instead.
  3. Failure path: GPU/WebGPU disabled, to check the readable error panel.
  4. Quality path: SwiftShader boot at ?quality=medium and ?quality=low, then HUD button,
     setQuality, and KeyV runtime switching with zero console errors.

All browser and server processes are owned by this script and closed before exit.
"""
import functools
import http.server
import json
import socket
import sys
import threading
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
SHOTS = ROOT / "screenshots"
CHROME = "/home/zen/.cache/ms-playwright/chromium-1234/chrome-linux64/chrome"
GPU_ARGS = [
    "--no-sandbox",
    "--enable-unsafe-webgpu",
    "--ignore-gpu-blocklist",
    "--enable-gpu",
    "--use-angle=vulkan",
    "--enable-features=Vulkan",
]


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass


def start_server(port: int):
    handler = functools.partial(QuietHandler, directory=str(DIST))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def image_stats(path: Path) -> dict:
    im = Image.open(path).convert("RGB")
    w, h = im.size
    regions = {
        "sky_top": (0.38, 0.06, 0.62, 0.22),
        "upper_mid": (0.25, 0.22, 0.75, 0.45),
        "center": (0.28, 0.35, 0.72, 0.75),
        "lower": (0.28, 0.78, 0.72, 0.96),
    }
    out = {"size": [w, h], "regions": {}}
    for name, (x0, y0, x1, y1) in regions.items():
        crop = im.crop((int(w * x0), int(h * y0), int(w * x1), int(h * y1))).resize((64, 36))
        px = list(crop.getdata())
        n = len(px)
        mr = sum(p[0] for p in px) / n
        mg = sum(p[1] for p in px) / n
        mb = sum(p[2] for p in px) / n
        sd = (sum((p[0] - mr) ** 2 + (p[1] - mg) ** 2 + (p[2] - mb) ** 2 for p in px) / (3 * n)) ** 0.5
        out["regions"][name] = {"mean": [round(mr, 1), round(mg, 1), round(mb, 1)], "sd": round(sd, 1)}
    # Count blue paint pixels and bright snow-ish pixels in the scene area.
    scene = im.crop((int(w * 0.2), int(h * 0.15), int(w * 0.8), int(h * 0.85))).resize((320, 180))
    blue = sum(1 for r, g, b in scene.getdata() if b > r + 28 and b > g + 12 and b > 60)
    snow = sum(1 for r, g, b in scene.getdata() if r > 190 and g > 190 and b > 195)
    out["blue_paint_pixels"] = blue
    out["bright_pixels"] = snow
    return out


def summarize_console(console: list) -> dict:
    errors = [c["text"] for c in console if c["type"] == "error"]
    warnings = [c["text"] for c in console if c["type"] == "warning"]
    unique_errors = []
    for e in errors:
        key = e.split("\n")[0][:140]
        if key not in [u.split("\n")[0][:140] for u in unique_errors]:
            unique_errors.append(e)
    return {
        "total_messages": len(console),
        "error_count": len(errors),
        "warning_count": len(warnings),
        "unique_errors": unique_errors,
        "info": [c["text"] for c in console if c["type"] == "info" or c["type"] == "log"],
    }


def new_page(browser, context_kwargs, console, page_errors, failed_requests):
    ctx = browser.new_context(**context_kwargs)
    page = ctx.new_page()
    page.on("console", lambda msg: console.append({"type": msg.type, "text": msg.text}))
    page.on("pageerror", lambda err: page_errors.append(str(err)))
    page.on("requestfailed", lambda req: failed_requests.append({"url": req.url, "failure": req.failure}))
    return page


def run_rtx_case(url: str, shots: Path) -> dict:
    result = {"name": "rtx_adapter", "url": url, "console": [], "page_errors": [], "failed_requests": [], "screenshots": []}
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, headless=True, args=GPU_ARGS)
        page = new_page(browser, {"viewport": {"width": 1600, "height": 900}, "device_scale_factor": 1},
                        result["console"], result["page_errors"], result["failed_requests"])
        page.goto(url, wait_until="domcontentloaded")
        page.wait_for_function("() => !!window.__vespera", timeout=90000)
        result["info"] = page.evaluate(
            "() => ({adapterInfo: window.__vespera.adapterInfo, backend: window.__vespera.backend,"
            " quality: window.__vespera.quality, loaderHidden: document.getElementById('loader').classList.contains('hidden'),"
            " hudVisible: !document.getElementById('hud').classList.contains('hidden')})"
        )
        result["world"] = page.evaluate("() => window.__vespera.world()")
        page.wait_for_timeout(3000)
        result["state_live"] = page.evaluate("() => window.__vespera.state()")
        result["hud"] = page.evaluate(
            "() => ({speed: document.getElementById('speed').textContent, gear: document.getElementById('gear').textContent,"
            " mode: document.getElementById('mode').textContent, fps: document.getElementById('fps').textContent,"
            " frame: document.getElementById('frame-ms').textContent, camera: document.getElementById('camera-name').textContent,"
            " notice: document.querySelector('.hud-notice').textContent, quality: document.getElementById('quality').textContent,"
            " backend: document.getElementById('backend').textContent})"
        )
        cams = [result["hud"]["camera"]]
        for _ in range(3):
            page.keyboard.press("KeyC")
            page.wait_for_timeout(650)
            cams.append(page.evaluate("() => document.getElementById('camera-name').textContent"))
        result["camera_cycle_keys"] = cams
        # Hold W (manual mode) and check gear/rpm respond, then pause with P.
        page.evaluate("() => { const v = window.__vespera; v.setCameraPreset('Chase'); }")
        page.wait_for_timeout(600)
        page.keyboard.down("KeyW")
        page.wait_for_timeout(700)
        page.keyboard.up("KeyW")
        result["manual_after_W"] = page.evaluate(
            "() => ({state: window.__vespera.state(), modeText: document.getElementById('mode').textContent})"
        )
        page.wait_for_timeout(2900)
        result["auto_reengage"] = page.evaluate(
            "() => ({cruise: window.__vespera.state().cruise, modeText: document.getElementById('mode').textContent})"
        )
        page.keyboard.press("KeyP")
        page.wait_for_timeout(400)
        result["pause_check"] = page.evaluate(
            "() => ({paused: window.__vespera.state().paused, overlayVisible: !document.getElementById('pause-overlay').classList.contains('hidden')})"
        )
        path = shots / "01_rtx_adapter_hud.png"
        page.screenshot(path=str(path))
        result["screenshots"].append(str(path))
        page.keyboard.press("KeyP")
        page.wait_for_timeout(300)
        result["pause_resumed"] = page.evaluate(
            "() => ({paused: window.__vespera.state().paused, overlayVisible: !document.getElementById('pause-overlay').classList.contains('hidden')})"
        )
        # Swapchain state of the page itself.
        result["canvas_swapchain_gpu_errors"] = sum(1 for c in result["console"] if "Requested allocation size" in c["text"] and c["type"] == "error")
        result["console_summary"] = summarize_console(result["console"])
        browser.close()
    return result


def run_visual_case(url: str, shots: Path) -> dict:
    result = {"name": "visual_swiftshader_adapter", "url": url, "console": [], "page_errors": [], "failed_requests": [], "screenshots": {}, "image_stats": {}}
    args = GPU_ARGS + ["--use-webgpu-adapter=swiftshader"]
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, headless=True, args=args)
        page = new_page(browser, {"viewport": {"width": 1600, "height": 900}, "device_scale_factor": 1},
                        result["console"], result["page_errors"], result["failed_requests"])
        page.goto(url, wait_until="domcontentloaded")
        page.wait_for_function("() => !!window.__vespera", timeout=90000)
        page.wait_for_timeout(600)
        result["info"] = page.evaluate(
            "() => ({adapterInfo: window.__vespera.adapterInfo, backend: window.__vespera.backend,"
            " quality: window.__vespera.quality, world: window.__vespera.world()})"
        )

        def shot(key: str, name: str, settle_ms: int = 700):
            page.wait_for_timeout(settle_ms)
            path = shots / name
            page.screenshot(path=str(path))
            result["screenshots"][key] = str(path)
            result["image_stats"][key] = image_stats(path)

        # Scene 1: live launch from the tarn shore in Scenic Cruise (Chase).
        page.wait_for_timeout(1800)
        shot("shore_chase_live", "02_shore_chase_live.png", 400)
        result["state_shore_live"] = page.evaluate("() => window.__vespera.state()")

        # Scene 2: causeway crossing, chase camera.
        page.evaluate("() => { const v = window.__vespera; v.teleport(545, 24, true); v.setCameraPreset('Chase'); }")
        shot("causeway_chase", "03_causeway_chase.png", 1100)

        # Scene 3: causeway cinema side tracking.
        page.evaluate("() => { const v = window.__vespera; v.teleport(620, 24, true); v.setCameraPreset('Cinema'); }")
        shot("causeway_cinema", "04_causeway_cinema.png", 900)

        # Scene 4: bonnet camera on the causeway.
        page.evaluate("() => { const v = window.__vespera; v.teleport(640, 24, true); v.setCameraPreset('Bonnet'); }")
        shot("causeway_bonnet", "05_causeway_bonnet.png", 800)

        # Scene 5: driver camera on the causeway.
        page.evaluate("() => { const v = window.__vespera; v.teleport(660, 24, true); v.setCameraPreset('Driver'); }")
        shot("causeway_driver", "06_causeway_driver.png", 800)

        # Scene 6: shore road, cinema camera with the car at speed.
        page.evaluate("() => { const v = window.__vespera; v.teleport(250, 24, true); v.setCameraPreset('Cinema'); }")
        shot("shore_cinema", "07_shore_cinema.png", 1200)

        # Scene 7: shore road, chase camera near the south bend.
        page.evaluate("() => { const v = window.__vespera; v.teleport(150, 24, true); v.setCameraPreset('Chase'); }")
        shot("shore_chase_bend", "08_shore_chase_bend.png", 1100)

        # Scene 8: drone view for the terrain/aero read.
        page.evaluate("() => { const v = window.__vespera; v.teleport(430, 24, true); v.setCameraPreset('Drone'); }")
        shot("approach_drone", "09_approach_drone.png", 900)

        # Scene 9: pause overlay + HUD.
        page.evaluate("() => { const v = window.__vespera; v.teleport(560, 24, true); v.setCameraPreset('Chase'); }")
        page.wait_for_timeout(700)
        page.keyboard.press("KeyP")
        shot("paused_overlay", "10_paused_overlay.png", 500)
        result["pause_check"] = page.evaluate(
            "() => ({paused: window.__vespera.state().paused, overlayVisible: !document.getElementById('pause-overlay').classList.contains('hidden')})"
        )
        page.keyboard.press("KeyP")
        page.wait_for_timeout(300)
        result["hud"] = page.evaluate(
            "() => ({speed: document.getElementById('speed').textContent, gear: document.getElementById('gear').textContent,"
            " mode: document.getElementById('mode').textContent, fps: document.getElementById('fps').textContent,"
            " frame: document.getElementById('frame-ms').textContent, camera: document.getElementById('camera-name').textContent,"
            " notice: document.querySelector('.hud-notice').textContent, backend: document.getElementById('backend').textContent})"
        )
        result["console_summary"] = summarize_console(result["console"])
        browser.close()
    return result


def run_error_case(url: str, shots: Path) -> dict:
    result = {"name": "no_gpu_failure_path", "url": url, "console": [], "page_errors": []}
    args = ["--no-sandbox", "--disable-gpu", "--disable-features=WebGPU", "--disable-unsafe-webgpu"]
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, headless=True, args=args)
        page = new_page(browser, {"viewport": {"width": 1280, "height": 720}}, result["console"], result["page_errors"], [])
        page.goto(url, wait_until="domcontentloaded")
        page.wait_for_function("() => !document.getElementById('error-panel').classList.contains('hidden')", timeout=30000)
        result["panel"] = page.evaluate(
            "() => ({title: document.getElementById('error-title').textContent,"
            " message: document.getElementById('error-message').textContent,"
            " detail: document.getElementById('error-detail').textContent,"
            " hudHidden: document.getElementById('hud').classList.contains('hidden'),"
            " loaderHidden: document.getElementById('loader').classList.contains('hidden')})"
        )
        path = shots / "11_error_panel_no_gpu.png"
        page.screenshot(path=str(path))
        result["screenshots"] = [str(path)]
        result["console_summary"] = summarize_console(result["console"])
        browser.close()
    return result


def run_quality_case(base_url: str) -> dict:
    result = {"name": "quality_tiers_and_switching", "tiers": {}, "runtime_switch": []}
    args = GPU_ARGS + ["--use-webgpu-adapter=swiftshader"]
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=CHROME, headless=True, args=args)
        for tier in ("medium", "low"):
            console, page_errors, failed_requests = [], [], []
            page = new_page(browser, {"viewport": {"width": 1280, "height": 720}, "device_scale_factor": 1},
                            console, page_errors, failed_requests)
            page.goto(f"{base_url}?quality={tier}", wait_until="domcontentloaded")
            page.wait_for_function("() => !!window.__vespera", timeout=90000)
            page.wait_for_timeout(900)
            result["tiers"][tier] = page.evaluate(
                "() => { const v = window.__vespera; const q = v.qualityState(); const w = v.world();"
                " return {quality: v.quality, tier: q.tier, dynamicScale: q.dynamicScale,"
                " effectivePixelRatio: q.effectivePixelRatio, shadowMapSize: w.shadowMapSize,"
                " shadowMapFixed: q.shadowMapFixed, hudQuality: document.getElementById('quality').textContent,"
                " hudTier: document.getElementById('quality-tier').textContent,"
                " hudResolution: document.getElementById('resolution-scale').textContent,"
                " pressed: Array.from(document.querySelectorAll('[data-quality]'))."
                "filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.quality),"
                " canvasWidth: document.getElementById('scene').width,"
                " hudVisible: !document.getElementById('hud').classList.contains('hidden')}; }"
            )
            result["tiers"][tier]["console_summary"] = summarize_console(console)
            result["tiers"][tier]["page_errors"] = page_errors
            result["tiers"][tier]["failed_requests"] = failed_requests
            if tier == "medium":
                def snapshot(label: str) -> dict:
                    page.wait_for_timeout(450)
                    snap = page.evaluate(
                        "() => { const v = window.__vespera; const q = v.qualityState();"
                        " return {quality: v.quality, tier: q.tier, dynamicScale: q.dynamicScale,"
                        " effectivePixelRatio: q.effectivePixelRatio, shadowMapSize: q.shadowMapSize,"
                        " hudQuality: document.getElementById('quality').textContent,"
                        " hudTier: document.getElementById('quality-tier').textContent,"
                        " hudResolution: document.getElementById('resolution-scale').textContent,"
                        " pressed: Array.from(document.querySelectorAll('[data-quality]'))."
                        "filter(b => b.getAttribute('aria-pressed') === 'true').map(b => b.dataset.quality),"
                        " canvasWidth: document.getElementById('scene').width}; }"
                    )
                    snap["action"] = label
                    return snap

                page.click('[data-quality="low"]')
                result["runtime_switch"].append(snapshot("click low button"))
                page.evaluate("() => window.__vespera.setQuality('high')")
                result["runtime_switch"].append(snapshot("setQuality high"))
                page.keyboard.press("KeyV")
                result["runtime_switch"].append(snapshot("KeyV from high"))
                result["invalid_set_quality"] = page.evaluate("() => window.__vespera.setQuality('ultra')")
            page.context.close()
        browser.close()
    return result


def main() -> int:
    SHOTS.mkdir(exist_ok=True)
    port = free_port()
    httpd = start_server(port)
    url = f"http://127.0.0.1:{port}/?quality=high"
    try:
        rtx = run_rtx_case(url, SHOTS)
        visual = run_visual_case(url, SHOTS)
        failure = run_error_case(url, SHOTS)
        quality = run_quality_case(url.split("?")[0])
    finally:
        httpd.shutdown()
        httpd.server_close()
    report = {"rtx_adapter": rtx, "visual_swiftshader": visual, "failure_path": failure, "quality_tiers": quality}
    (SHOTS / "browser_report.json").write_text(json.dumps(report, indent=2))
    # Concise console summary to stdout; full log stays in browser_report.json.
    for section in (rtx, visual, failure):
        print(f"== {section['name']} ==")
        print("  console:", json.dumps({k: v for k, v in section["console_summary"].items() if k != "info"}))
        print("  info:", section["console_summary"].get("info"))
        print("  page_errors:", section["page_errors"], "failed_requests:", section.get("failed_requests"))
    print("RTX state:", json.dumps(rtx.get("state_live")))
    print("RTX hud:", json.dumps(rtx.get("hud")))
    print("RTX cameras:", rtx.get("camera_cycle_keys"), "pause:", rtx.get("pause_check"), rtx.get("pause_resumed"))
    print("RTX manual after W:", json.dumps(rtx.get("manual_after_W")))
    print("RTX auto re-engage:", json.dumps(rtx.get("auto_reengage")))
    print("VISUAL info:", json.dumps(visual.get("info")))
    print("VISUAL hud:", json.dumps(visual.get("hud")))
    print("VISUAL image stats:")
    for k, v in visual["image_stats"].items():
        print("  ", k, "sky", v["regions"]["sky_top"]["mean"], "center", v["regions"]["center"]["mean"], "lower", v["regions"]["lower"]["mean"],
              "bluePx", v["blue_paint_pixels"], "brightPx", v["bright_pixels"])
    print("FAILURE panel:", json.dumps(failure.get("panel")))
    print("QUALITY tiers:")
    for tier, data in quality["tiers"].items():
        summary = data["console_summary"]
        print("  ", tier, json.dumps({k: data[k] for k in ("quality", "tier", "effectivePixelRatio", "shadowMapSize",
                                                           "hudQuality", "hudTier", "hudResolution", "pressed",
                                                           "canvasWidth", "hudVisible")}),
              "errors:", summary["error_count"], "page_errors:", data["page_errors"])
    print("QUALITY runtime switch:", json.dumps(quality["runtime_switch"]))
    print("QUALITY invalid setQuality returns:", quality.get("invalid_set_quality"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
