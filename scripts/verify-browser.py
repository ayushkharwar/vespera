#!/usr/bin/env python3
"""Browser validation for the Vespera slice (M0-M2 core).

Serves dist/ on a loopback port and launches Chromium for four passes:
  1. RTX path: headed X11 (XWayland) NVIDIA adapter with the verified Chromium flags,
     isolated profile, boot, adapter check, live loop, HUD, and keyboard checks.
  2. Visual path: same headed X11 NVIDIA path, camera screenshots, film capture and
     film orientation checks.
  3. Failure path: GPU/WebGPU disabled, to check the readable error panel.
  4. Quality path: headed X11 NVIDIA boot at ?quality=medium and ?quality=low, then HUD
     button, setQuality, and KeyV runtime switching.

Run through `npm run verify:browser` so headed X11 runs under xvfb-run. All browser
and server processes are owned by this script and closed before exit.
"""
import base64
import functools
import http.server
import io
import json
import math
import os
import socket
import sys
import tempfile
import threading
from contextlib import contextmanager
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
DIST = ROOT / "dist"
SHOTS = ROOT / "screenshots"
BROWSER = os.environ.get("VESPERA_CHROME", "/opt/brave.com/brave/brave")
VERIFIED_X11_ARGS = [
    "--ozone-platform=x11",
    "--use-angle=vulkan",
    "--enable-features=Vulkan,VulkanFromANGLE",
    "--enable-unsafe-webgpu",
]
GPU_ERROR_CAPTURE_SCRIPT = """
(() => {
  window.__gpuValidationErrors = [];
  window.__gpuErrorCaptureInstalled = false;
  window.__gpuDeviceHookInstalled = false;
  if (!navigator.gpu || typeof navigator.gpu.requestAdapter !== 'function') return;
  const originalRequestAdapter = navigator.gpu.requestAdapter.bind(navigator.gpu);
  navigator.gpu.requestAdapter = async (...args) => {
    const adapter = await originalRequestAdapter(...args);
    if (!adapter) return adapter;
    const originalRequestDevice = adapter.requestDevice.bind(adapter);
    adapter.requestDevice = async (...deviceArgs) => {
      const device = await originalRequestDevice(...deviceArgs);
      if (device && typeof device.addEventListener === 'function') {
        device.addEventListener('uncapturederror', (event) => {
          const message = event.error && event.error.message ? event.error.message : String(event.error);
          window.__gpuValidationErrors.push(message);
        });
        window.__gpuDeviceHookInstalled = true;
      }
      return device;
    };
    return adapter;
  };
  window.__gpuErrorCaptureInstalled = true;
})();
"""


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".hdr": "application/octet-stream",
    }

    def log_message(self, fmt, *args):
        pass


def start_server(port: int):
    handler = functools.partial(QuietHandler, directory=str(DIST))
    httpd = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd


def image_pixels(im: Image.Image) -> list:
    getter = getattr(im, "get_flattened_data", None)
    return list(getter()) if getter is not None else list(im.getdata())


def stats_from_image(im: Image.Image) -> dict:
    im = im.convert("RGB")
    w, h = im.size
    regions = {
        "sky_top": (0.38, 0.06, 0.62, 0.22),
        "upper_mid": (0.25, 0.22, 0.75, 0.45),
        "center": (0.28, 0.35, 0.72, 0.75),
        "lower": (0.28, 0.78, 0.72, 0.96),
    }
    out = {"size": [w, h], "regions": {}}
    sample = im.resize((160, 90))
    sample_px = image_pixels(sample)
    nonblack = sum(1 for r, g, b in sample_px if (r + g + b) / 3 > 2)
    out["nonblack_fraction"] = round(nonblack / len(sample_px), 4)
    for name, (x0, y0, x1, y1) in regions.items():
        crop = im.crop((int(w * x0), int(h * y0), int(w * x1), int(h * y1))).resize((64, 36))
        px = image_pixels(crop)
        n = len(px)
        mr = sum(p[0] for p in px) / n
        mg = sum(p[1] for p in px) / n
        mb = sum(p[2] for p in px) / n
        sd = (sum((p[0] - mr) ** 2 + (p[1] - mg) ** 2 + (p[2] - mb) ** 2 for p in px) / (3 * n)) ** 0.5
        out["regions"][name] = {"mean": [round(mr, 1), round(mg, 1), round(mb, 1)], "sd": round(sd, 1)}
    # Count blue paint pixels and bright snow-ish pixels in the scene area.
    scene = im.crop((int(w * 0.2), int(h * 0.15), int(w * 0.8), int(h * 0.85))).resize((320, 180))
    scene_px = image_pixels(scene)
    blue = sum(1 for r, g, b in scene_px if b > r + 28 and b > g + 12 and b > 60)
    snow = sum(1 for r, g, b in scene_px if r > 190 and g > 190 and b > 195)
    out["blue_paint_pixels"] = blue
    out["bright_pixels"] = snow
    return out


def image_stats(path: Path) -> dict:
    return stats_from_image(Image.open(path))


def band_means(im: Image.Image, y0: float, y1: float) -> list:
    im = im.convert("RGB")
    crop = im.crop((im.width // 4, int(im.height * y0), 3 * im.width // 4, int(im.height * y1))).resize((64, 32))
    px = image_pixels(crop)
    n = len(px)
    return [round(sum(p[i] for p in px) / n, 1) for i in range(3)]


def luma(rgb: list) -> float:
    return (rgb[0] + rgb[1] + rgb[2]) / 3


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


def is_hdr_asset_url(url: str) -> bool:
    path = url.split("?", 1)[0].lower()
    return path.endswith(".hdr") or "/assets/sky/" in path


def attach_page(page, console, page_errors, failed_requests, hdr_requests=None):
    page.add_init_script(GPU_ERROR_CAPTURE_SCRIPT)
    page.on("console", lambda msg: console.append({"type": msg.type, "text": msg.text}))
    page.on("pageerror", lambda err: page_errors.append(str(err)))
    page.on("requestfailed", lambda req: failed_requests.append({"url": req.url, "failure": req.failure}))
    def on_response(response):
        if response.status >= 400:
            failed_requests.append({"url": response.url, "failure": f"HTTP {response.status}"})
        if hdr_requests is not None and is_hdr_asset_url(response.url):
            hdr_requests.append(
                {
                    "url": response.url,
                    "status": response.status,
                    "content_type": response.headers.get("content-type"),
                }
            )
    page.on("response", on_response)
    return page


def new_page(browser, context_kwargs, console, page_errors, failed_requests):
    ctx = browser.new_context(**context_kwargs)
    page = ctx.new_page()
    return attach_page(page, console, page_errors, failed_requests)


@contextmanager
def headed_x11_context(p, viewport):
    with tempfile.TemporaryDirectory(prefix="vespera-chromium-profile-") as profile:
        ctx = p.chromium.launch_persistent_context(
            user_data_dir=profile,
            executable_path=BROWSER,
            headless=False,
            args=VERIFIED_X11_ARGS,
            viewport={"width": viewport[0], "height": viewport[1]},
            device_scale_factor=1,
            chromium_sandbox=True,
        )
        try:
            yield ctx
        finally:
            ctx.close()


def first_page(ctx):
    return ctx.pages[0] if ctx.pages else ctx.new_page()


def gpu_error_state(page):
    return page.evaluate(
        "() => ({installed: window.__gpuErrorCaptureInstalled === true,"
        " hooked: window.__gpuDeviceHookInstalled === true,"
        " errors: window.__gpuValidationErrors || []})"
    )


def run_rtx_case(url: str, shots: Path) -> dict:
    result = {
        "name": "rtx_adapter",
        "url": url,
        "console": [],
        "page_errors": [],
        "failed_requests": [],
        "hdr_requests": [],
        "screenshots": [],
    }
    with sync_playwright() as p:
        with headed_x11_context(p, (1600, 900)) as ctx:
            page = attach_page(
                first_page(ctx),
                result["console"],
                result["page_errors"],
                result["failed_requests"],
                hdr_requests=result["hdr_requests"],
            )
            page.goto(url, wait_until="domcontentloaded")
            page.wait_for_function("() => !!window.__vespera", timeout=90000)
            result["info"] = page.evaluate(
                "() => ({adapterInfo: window.__vespera.adapterInfo, backend: window.__vespera.backend,"
                " adapterPreference: window.__vespera.adapterPreference,"
                " quality: window.__vespera.quality, loaderHidden: document.getElementById('loader').classList.contains('hidden'),"
                " hudVisible: !document.getElementById('hud').classList.contains('hidden'),"
                " environment: (() => { const s = window.__vespera.state();"
                " return {environmentSource: s.environmentSource, toneMapping: s.toneMapping, exposure: s.exposure}; })()})"
            )
            result["world"] = page.evaluate("() => window.__vespera.world()")
            page.wait_for_timeout(3000)
            result["state_live"] = page.evaluate("() => window.__vespera.state()")
            result["gpu_error_capture"] = gpu_error_state(page)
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
            result["manual_after_hands_free"] = page.evaluate(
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
            result["screenshot_stats"] = image_stats(path)
            page.keyboard.press("KeyP")
            page.wait_for_timeout(300)
            result["pause_resumed"] = page.evaluate(
                "() => ({paused: window.__vespera.state().paused, overlayVisible: !document.getElementById('pause-overlay').classList.contains('hidden')})"
            )
            result["gpu_error_capture"] = gpu_error_state(page)
            result["canvas_swapchain_gpu_errors"] = sum(1 for c in result["console"] if "Requested allocation size" in c["text"] and c["type"] == "error")
            result["console_summary"] = summarize_console(result["console"])
    return result


def run_visual_case(url: str, shots: Path) -> dict:
    result = {
        "name": "visual_hardware_adapter",
        "url": url,
        "console": [],
        "page_errors": [],
        "failed_requests": [],
        "hdr_requests": [],
        "screenshots": {},
        "image_stats": {},
    }
    with sync_playwright() as p:
        with headed_x11_context(p, (1600, 900)) as ctx:
            page = attach_page(
                first_page(ctx),
                result["console"],
                result["page_errors"],
                result["failed_requests"],
                hdr_requests=result["hdr_requests"],
            )
            page.goto(url, wait_until="domcontentloaded")
            page.wait_for_function("() => !!window.__vespera", timeout=90000)
            page.wait_for_timeout(600)
            result["info"] = page.evaluate(
                "() => ({adapterInfo: window.__vespera.adapterInfo, backend: window.__vespera.backend,"
                " adapterPreference: window.__vespera.adapterPreference,"
                " quality: window.__vespera.quality, world: window.__vespera.world(),"
                " environment: (() => { const s = window.__vespera.state();"
                " return {environmentSource: s.environmentSource, toneMapping: s.toneMapping, exposure: s.exposure}; })()})"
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
            result["dof_chase"] = page.evaluate(
                "() => { const v = window.__vespera; const w = v.world(); const s = v.state();"
                " return {camera: s.camera, worldDepthOfField: w.depthOfField,"
                " worldDepthOfFieldStrength: w.depthOfFieldStrength,"
                " stateDepthOfFieldStrength: s.depthOfFieldStrength}; }"
            )

            # Scene 3: causeway cinema side tracking.
            page.evaluate("() => { const v = window.__vespera; v.teleport(620, 24, true); v.setCameraPreset('Cinema'); }")
            shot("causeway_cinema", "04_causeway_cinema.png", 900)
            result["dof_cinema"] = page.evaluate(
                "() => { const v = window.__vespera; const w = v.world(); const s = v.state();"
                " return {camera: s.camera, worldDepthOfField: w.depthOfField,"
                " worldDepthOfFieldStrength: w.depthOfFieldStrength,"
                " stateDepthOfFieldStrength: s.depthOfFieldStrength}; }"
            )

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
            result["hud"] = page.evaluate(
                "() => ({speed: document.getElementById('speed').textContent, gear: document.getElementById('gear').textContent,"
                " mode: document.getElementById('mode').textContent, fps: document.getElementById('fps').textContent,"
                " frame: document.getElementById('frame-ms').textContent, camera: document.getElementById('camera-name').textContent,"
                " notice: document.querySelector('.hud-notice').textContent, backend: document.getElementById('backend').textContent})"
            )
            page.evaluate("() => window.__vespera.setPaused(false)")
            page.wait_for_timeout(300)
            result["film_capture"] = page.evaluate(
                "async () => { const v = window.__vespera; const beforeAspect = v.state().cameraAspect;"
                " const pausedBefore = v.state().paused;"
                " const capture = await v.captureFilm({exposureStops: [0], download: false, width: 800, height: 800});"
                " const state = v.state(); const frame = capture.frames[0];"
                " return {width: capture.width, height: capture.height, baseExposure: capture.baseExposure,"
                " frames: capture.frames.map(f => ({stop: f.stop, multiplier: f.multiplier, width: f.width, height: f.height,"
                " dataUrlPrefix: f.dataUrl.slice(0, 22), dataUrlLength: f.dataUrl.length})),"
                " dataUrl: frame ? frame.dataUrl : null,"
                " aspectBefore: beforeAspect, aspectAfter: state.cameraAspect, pausedBefore: pausedBefore,"
                " pausedAfter: state.paused}; }"
            )
            film = result["film_capture"]
            film_data_url = film.pop("dataUrl", None)
            if film_data_url:
                raw = base64.b64decode(film_data_url.split(",", 1)[1])
                film_im = Image.open(io.BytesIO(raw)).convert("RGB")
                film["image_stats"] = stats_from_image(film_im)
                film["bands"] = {"top": band_means(film_im, 0.0, 0.25), "bottom": band_means(film_im, 0.75, 1.0)}
            result["gpu_error_capture"] = gpu_error_state(page)
            result["console_summary"] = summarize_console(result["console"])
    return result


def run_error_case(url: str, shots: Path) -> dict:
    result = {"name": "no_gpu_failure_path", "url": url, "console": [], "page_errors": []}
    args = ["--disable-gpu", "--disable-features=WebGPU", "--disable-unsafe-webgpu"]
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=BROWSER, headless=True, args=args, chromium_sandbox=True)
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
    with sync_playwright() as p:
        for tier in ("medium", "low"):
            with headed_x11_context(p, (1280, 720)) as ctx:
                console, page_errors, failed_requests = [], [], []
                page = attach_page(first_page(ctx), console, page_errors, failed_requests)
                page.goto(f"{base_url}?quality={tier}", wait_until="domcontentloaded")
                page.wait_for_function("() => !!window.__vespera", timeout=90000)
                page.wait_for_timeout(900)
                result["tiers"][tier] = page.evaluate(
                    "() => { const v = window.__vespera; const q = v.qualityState(); const w = v.world();"
                    " return {quality: v.quality, tier: q.tier, dynamicScale: q.dynamicScale,"
                    " effectivePixelRatio: q.effectivePixelRatio, shadowMapSize: w.shadowMapSize,"
                    " bootShadowMapSize: q.bootShadowMapSize, shadowMapFixed: q.shadowMapFixed,"
                    " visibleRocks: w.visibleRocks, visibleTussocks: w.visibleTussocks, visiblePines: w.visiblePines,"
                    " visibleShrubs: w.visibleShrubs, visibleFerns: w.visibleFerns,"
                    " hudQuality: document.getElementById('quality').textContent,"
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
                            " bootShadowMapSize: q.bootShadowMapSize, shadowMapFixed: q.shadowMapFixed,"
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
                result["tiers"][tier]["gpu_error_capture"] = gpu_error_state(page)
    return result


def valid_tone_mapping(value) -> bool:
    if not isinstance(value, str):
        return False
    text = value.strip().lower().replace("_", "").replace("-", "").replace(" ", "")
    return bool(text) and (text.startswith("agx") or text.startswith("aces"))


def positive_finite_number(value) -> bool:
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
        and value > 0
    )


def environment_contract_ok(
    env: dict,
    info: dict,
    state: dict,
    console_summary: dict,
    page_errors: list,
    failed_requests: list,
    hdr_requests: list,
) -> bool:
    source = env.get("environmentSource")
    return (
        isinstance(source, str)
        and source.strip().lower().endswith(".hdr")
        and valid_tone_mapping(env.get("toneMapping"))
        and positive_finite_number(env.get("exposure"))
        and info.get("backend") == "WebGPU"
        and state.get("backend") == "WebGPU"
        and console_summary.get("error_count") == 0
        and console_summary.get("warning_count") == 0
        and not page_errors
        and not failed_requests
        and all(entry.get("status") == 200 for entry in hdr_requests)
    )


def main() -> int:
    if not os.environ.get("DISPLAY"):
        print("ERROR: DISPLAY is not set. Run through npm run verify:browser (xvfb-run) or an X11 display.", file=sys.stderr)
        return 1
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
    report = {"rtx_adapter": rtx, "visual_hardware": visual, "failure_path": failure, "quality_tiers": quality}
    film = visual.get("film_capture", {})
    frame = (film.get("frames") or [{}])[0]
    film_bands = film.get("bands", {})
    rtx_info = rtx.get("info", {})
    rtx_gpu = rtx.get("gpu_error_capture", {})
    visual_info = visual.get("info", {})
    visual_gpu = visual.get("gpu_error_capture", {})
    quality_checks = quality.get("tiers", {})
    runtime_switch = quality.get("runtime_switch", [])
    dof_chase = visual.get("dof_chase", {})
    dof_cinema = visual.get("dof_cinema", {})
    existing_checks = {
        "rtx_adapter_nvidia": "nvidia" in rtx_info.get("adapterInfo", "").lower()
        and rtx_info.get("backend") == "WebGPU"
        and rtx_info.get("adapterPreference") == "high-performance",
        "rtx_console_clean": rtx["console_summary"]["error_count"] == 0
        and rtx["console_summary"]["warning_count"] == 0
        and not rtx["page_errors"]
        and not rtx["failed_requests"],
        "rtx_validation_clean": rtx_gpu.get("installed") is True
        and rtx_gpu.get("hooked") is True
        and not rtx_gpu.get("errors")
        and rtx.get("canvas_swapchain_gpu_errors") == 0,
        "rtx_valid_pixels": rtx.get("screenshot_stats", {}).get("nonblack_fraction", 0) > 0.5,
        "rtx_manual_control": rtx.get("state_live", {}).get("cruise") is False
        and rtx.get("state_live", {}).get("speed") == 0
        and rtx.get("hud", {}).get("mode") == "Manual"
        and rtx.get("manual_after_W", {}).get("state", {}).get("cruise") is False
        and rtx.get("manual_after_W", {}).get("state", {}).get("speed", 0) > 5
        and rtx.get("manual_after_hands_free", {}).get("cruise") is False
        and rtx.get("manual_after_hands_free", {}).get("modeText") == "Manual",
        "rtx_features_present": rtx.get("world", {}).get("terrainVertices") == 41088
        and rtx.get("world", {}).get("rocks") == 640
        and rtx.get("world", {}).get("tussocks") == 4200
        and rtx.get("world", {}).get("pines") == 190
        and rtx.get("world", {}).get("shrubs") == 360
        and rtx.get("world", {}).get("ferns") == 430
        and rtx.get("world", {}).get("shadowCascades") == 4
        and rtx.get("world", {}).get("smokeCount", 0) >= 20
        and rtx.get("world", {}).get("smokeCards", 0) >= 100
        and rtx.get("world", {}).get("fractureObstacles") == 8
        and rtx.get("world", {}).get("fractureShards", 0) >= 50
        and rtx.get("world", {}).get("depthOfField") == 0
        and rtx.get("world", {}).get("depthOfFieldStrength") == 0,
        "visual_hardware_adapter": "nvidia" in visual_info.get("adapterInfo", "").lower()
        and visual_info.get("adapterPreference") == "high-performance"
        and visual_info.get("backend") == "WebGPU"
        and visual.get("image_stats", {}).get("shore_chase_live", {}).get("nonblack_fraction", 0) > 0.5,
        "visual_console_clean": visual["console_summary"]["error_count"] == 0
        and visual["console_summary"]["warning_count"] == 0
        and not visual["page_errors"]
        and not visual["failed_requests"],
        "visual_validation_clean": visual_gpu.get("installed") is True
        and visual_gpu.get("hooked") is True
        and not visual_gpu.get("errors"),
        "visual_dof_disabled": dof_chase.get("camera") == "Chase"
        and dof_chase.get("worldDepthOfField") == 0
        and dof_chase.get("worldDepthOfFieldStrength") == 0
        and dof_chase.get("stateDepthOfFieldStrength") == 0
        and dof_cinema.get("camera") == "Cinema"
        and dof_cinema.get("worldDepthOfField") == 0
        and dof_cinema.get("worldDepthOfFieldStrength") == 0
        and dof_cinema.get("stateDepthOfFieldStrength") == 0,
        "film_capture_png": film.get("width") == 800
        and film.get("height") == 800
        and frame.get("width") == 800
        and frame.get("height") == 800
        and frame.get("dataUrlPrefix") == "data:image/png;base64,",
        "film_capture_aspect_restored": abs(
            film.get("aspectBefore", 0) - film.get("aspectAfter", -1)
        ) < 1e-6 and film.get("pausedBefore") is False and film.get("pausedAfter") is False,
        "film_capture_orientation": film.get("image_stats", {}).get("nonblack_fraction", 0) > 0.5
        and luma(film_bands.get("top", [0, 0, 0])) > luma(film_bands.get("bottom", [255, 255, 255])) + 5,
        "quality_tier_budgets": quality_checks.get("medium", {}).get("visibleRocks") == 416
        and quality_checks.get("medium", {}).get("visibleTussocks") == 2730
        and quality_checks.get("medium", {}).get("visiblePines") == 123
        and quality_checks.get("medium", {}).get("visibleShrubs") == 234
        and quality_checks.get("medium", {}).get("visibleFerns") == 279
        and quality_checks.get("low", {}).get("visibleRocks") == 256
        and quality_checks.get("low", {}).get("visibleTussocks") == 1680
        and quality_checks.get("low", {}).get("visiblePines") == 76
        and quality_checks.get("low", {}).get("visibleShrubs") == 144
        and quality_checks.get("low", {}).get("visibleFerns") == 172,
        "quality_runtime_shadow_resize": len(runtime_switch) >= 3
        and runtime_switch[0].get("shadowMapSize") == 1024
        and runtime_switch[1].get("shadowMapSize") == 2048
        and runtime_switch[1].get("bootShadowMapSize") == 1024
        and runtime_switch[2].get("shadowMapSize") == 1024
        and runtime_switch[1].get("shadowMapFixed") is False
        and quality.get("invalid_set_quality") is False,
        "quality_console_clean": all(
            tier.get("console_summary", {}).get("error_count") == 0
            and not tier.get("page_errors")
            and not tier.get("failed_requests")
            and tier.get("gpu_error_capture", {}).get("installed") is True
            and tier.get("gpu_error_capture", {}).get("hooked") is True
            and not tier.get("gpu_error_capture", {}).get("errors")
            for tier in quality_checks.values()
        ),
        "failure_panel": "No WebGPU adapter" in failure.get("panel", {}).get("title", "")
        and failure.get("panel", {}).get("hudHidden") is True,
    }
    env_rtx = rtx.get("state_live", {})
    env_visual = visual.get("state_shore_live", {})
    rtx_hdr = rtx.get("hdr_requests", [])
    visual_hdr = visual.get("hdr_requests", [])
    hdr_environment_active = (
        environment_contract_ok(
            env_rtx,
            rtx_info,
            rtx.get("state_live", {}),
            rtx["console_summary"],
            rtx["page_errors"],
            rtx["failed_requests"],
            rtx_hdr,
        )
        and environment_contract_ok(
            env_visual,
            visual_info,
            visual.get("state_shore_live", {}),
            visual["console_summary"],
            visual["page_errors"],
            visual["failed_requests"],
            visual_hdr,
        )
    )
    checks = {
        **existing_checks,
        "hdr_environment_active": hdr_environment_active and all(existing_checks.values()),
    }
    report["checks"] = checks
    (SHOTS / "browser_report.json").write_text(json.dumps(report, indent=2))
    # Concise console summary to stdout; full log stays in browser_report.json.
    for section in (rtx, visual, failure):
        print(f"== {section['name']} ==")
        print("  console:", json.dumps({k: v for k, v in section["console_summary"].items() if k != "info"}))
        print("  info:", section["console_summary"].get("info"))
        print("  page_errors:", section["page_errors"], "failed_requests:", section.get("failed_requests"))
    print("RTX state:", json.dumps(rtx.get("state_live")))
    print("RTX environment:", json.dumps(rtx_info.get("environment")), "hdr requests:", json.dumps(rtx_hdr))
    print("RTX hud:", json.dumps(rtx.get("hud")))
    print("RTX gpu errors:", json.dumps(rtx.get("gpu_error_capture")))
    print("RTX cameras:", rtx.get("camera_cycle_keys"), "pause:", rtx.get("pause_check"), rtx.get("pause_resumed"))
    print("RTX manual after W:", json.dumps(rtx.get("manual_after_W")))
    print("RTX manual stays manual:", json.dumps(rtx.get("manual_after_hands_free")))
    print("VISUAL info:", json.dumps(visual.get("info")))
    print("VISUAL environment:", json.dumps(visual_info.get("environment")), "hdr requests:", json.dumps(visual_hdr))
    print("VISUAL hud:", json.dumps(visual.get("hud")))
    print("VISUAL film capture:", json.dumps(visual.get("film_capture")))
    print("VISUAL gpu errors:", json.dumps(visual.get("gpu_error_capture")))
    print("VISUAL dof chase:", json.dumps(visual.get("dof_chase")), "cinema:", json.dumps(visual.get("dof_cinema")))
    print("VISUAL image stats:")
    for k, v in visual["image_stats"].items():
        print("  ", k, "sky", v["regions"]["sky_top"]["mean"], "center", v["regions"]["center"]["mean"], "lower", v["regions"]["lower"]["mean"],
              "bluePx", v["blue_paint_pixels"], "brightPx", v["bright_pixels"])
    print("FAILURE panel:", json.dumps(failure.get("panel")))
    print("QUALITY tiers:")
    for tier, data in quality["tiers"].items():
        summary = data["console_summary"]
        print("  ", tier, json.dumps({k: data[k] for k in ("quality", "tier", "effectivePixelRatio", "shadowMapSize",
                                                           "bootShadowMapSize", "shadowMapFixed", "visibleRocks",
                                                           "visibleTussocks", "visiblePines", "visibleShrubs", "visibleFerns",
                                                           "hudQuality", "hudTier",
                                                           "hudResolution", "pressed", "canvasWidth", "hudVisible")}),
              "errors:", summary["error_count"], "page_errors:", data["page_errors"])
    print("QUALITY runtime switch:", json.dumps(quality["runtime_switch"]))
    print("QUALITY invalid setQuality returns:", quality.get("invalid_set_quality"))
    print("CHECKS:", json.dumps(checks))
    return 0 if all(checks.values()) else 1


if __name__ == "__main__":
    sys.exit(main())
