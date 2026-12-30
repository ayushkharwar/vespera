#!/bin/sh
# Launch Vespera on the NVIDIA WebGPU path using headed X11 (XWayland) Chromium.
# Brave is used by default because its AppArmor profile permits the browser sandbox.
# No --no-sandbox flag is used. The browser profile is isolated from normal browser sessions.
set -eu

DEFAULT_BROWSER="/opt/brave.com/brave/brave"
CHROME_BIN="${VESPERA_CHROME:-}"
if [ -z "$CHROME_BIN" ]; then
  if [ -x "$DEFAULT_BROWSER" ]; then
    CHROME_BIN="$DEFAULT_BROWSER"
  else
    for candidate in google-chrome-stable google-chrome chromium chromium-browser brave-browser; do
      if command -v "$candidate" >/dev/null 2>&1; then
        CHROME_BIN=$(command -v "$candidate")
        break
      fi
    done
  fi
fi

if [ -z "${CHROME_BIN:-}" ] || [ ! -x "$CHROME_BIN" ]; then
  echo "Vespera launcher: no Chromium-compatible browser found. Set VESPERA_CHROME." >&2
  exit 1
fi

if [ -z "${DISPLAY:-}" ]; then
  echo "Vespera launcher: DISPLAY is not set. Run from a graphical session or under xvfb-run." >&2
  exit 1
fi

URL="${1:-${VESPERA_URL:-http://127.0.0.1:5173/}}"
PROFILE_DIR="${VESPERA_PROFILE:-$(mktemp -d "${TMPDIR:-/tmp}/vespera-chromium-profile.XXXXXX")}"
if [ -z "${VESPERA_PROFILE:-}" ]; then
  cleanup() {
    rm -rf -- "$PROFILE_DIR"
  }
  trap cleanup EXIT INT TERM
fi

if command -v curl >/dev/null 2>&1 && ! curl -fsS --max-time 2 "$URL" >/dev/null 2>&1; then
  echo "Vespera launcher: $URL is not responding. Start 'npm run dev' in another terminal." >&2
fi

echo "Vespera launcher: $CHROME_BIN"
echo "Vespera launcher: isolated profile $PROFILE_DIR"
echo "Vespera launcher: URL $URL"

"$CHROME_BIN" \
  --ozone-platform=x11 \
  --use-angle=vulkan \
  --enable-features=Vulkan,VulkanFromANGLE \
  --enable-unsafe-webgpu \
  --user-data-dir="$PROFILE_DIR" \
  --no-first-run \
  --no-default-browser-check \
  "$URL"
