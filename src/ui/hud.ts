// DOM HUD and boot overlays. Reads pre-existing markup from index.html.

function byId<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`HUD element #${id} is missing from index.html`);
  return el as T;
}

export interface HudState {
  speedKmh: number;
  gear: number;
  rpm: number;
  redline: number;
  cruise: boolean;
  handsFree: number;
  cruiseReengage: number;
  camera: string;
  quality: string;
  qualityTier: string;
  dynamicScale: number;
  fps: number;
  frameMs: number;
  station: number;
  backend: string;
}

export class Hud {
  private readonly loader = byId<HTMLDivElement>('loader');
  private readonly loaderBar = byId<HTMLDivElement>('loader-bar-fill');
  private readonly loaderText = byId<HTMLParagraphElement>('loader-text');
  private readonly loaderPct = byId<HTMLSpanElement>('loader-pct');
  private readonly errorPanel = byId<HTMLDivElement>('error-panel');
  private readonly errorTitle = byId<HTMLHeadingElement>('error-title');
  private readonly errorMessage = byId<HTMLParagraphElement>('error-message');
  private readonly errorDetail = byId<HTMLPreElement>('error-detail');
  private readonly hud = byId<HTMLDivElement>('hud');
  private readonly pauseOverlay = byId<HTMLDivElement>('pause-overlay');

  private readonly speed = byId<HTMLSpanElement>('speed');
  private readonly gear = byId<HTMLSpanElement>('gear');
  private readonly mode = byId<HTMLSpanElement>('mode');
  private readonly rpm = byId<HTMLSpanElement>('rpm');
  private readonly rpmBar = byId<HTMLDivElement>('rpm-bar');
  private readonly cameraName = byId<HTMLElement>('camera-name');
  private readonly quality = byId<HTMLElement>('quality');
  private readonly qualityTier = byId<HTMLElement>('quality-tier');
  private readonly resolutionScale = byId<HTMLElement>('resolution-scale');
  private readonly qualityButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-quality]'));
  private readonly fps = byId<HTMLElement>('fps');
  private readonly frameMs = byId<HTMLElement>('frame-ms');
  private readonly station = byId<HTMLElement>('station');
  private readonly backend = byId<HTMLElement>('backend');

  private lastMode = '';
  private lastGear = '';
  private lastSpeed = -1;
  private lastRpm = -1;
  private lastRedline = false;
  private lastFps = '';
  private lastFrame = '';
  private lastCamera = '';
  private lastQuality = '';
  private lastQualityTier = '';
  private lastQualitySummary = '';
  private lastResolutionText = '';
  private lastStation = -1;
  private lastBackend = '';
  private lastPaused = false;
  private onQualitySelect: ((tier: string) => void) | null = null;

  constructor() {
    for (const button of this.qualityButtons) {
      button.addEventListener('click', () => {
        const tier = button.dataset.quality;
        if (tier) this.onQualitySelect?.(tier);
      });
    }
  }

  /** Registers the runtime quality switch used by the HUD buttons. */
  setQualityHandler(handler: (tier: string) => void): void {
    this.onQualitySelect = handler;
  }

  /** Updates the quality readouts immediately after a tier change. */
  setQualityState(tier: string, label: string, dynamicScale: number): void {
    this.applyQuality(tier, label, dynamicScale);
  }

  private applyQuality(tier: string, label: string, dynamicScale: number): void {
    if (label !== this.lastQuality) {
      this.lastQuality = label;
      this.quality.textContent = label;
    }
    const pct = Math.round(Math.max(0, Math.min(1.5, dynamicScale)) * 100);
    const summary = `${label} · ${pct}%`;
    if (summary !== this.lastQualitySummary) {
      this.lastQualitySummary = summary;
      this.qualityTier.textContent = summary;
    }
    if (tier !== this.lastQualityTier) {
      this.lastQualityTier = tier;
      this.qualityTier.dataset.tier = tier;
      for (const button of this.qualityButtons) {
        const active = button.dataset.quality === tier;
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
        button.classList.toggle('active', active);
      }
    }
    const resolutionText = `${pct}%`;
    if (resolutionText !== this.lastResolutionText) {
      this.lastResolutionText = resolutionText;
      this.resolutionScale.textContent = resolutionText;
    }
  }

  /** Updates loader progress text and bar (progress 0..1). */
  setProgress(text: string, progress: number): void {
    const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
    this.loaderText.textContent = text;
    this.loaderBar.style.width = `${Math.max(4, pct)}%`;
    this.loaderPct.textContent = `${pct}%`;
  }

  hideLoader(): void {
    this.loader.classList.add('hidden');
    this.hud.classList.remove('hidden');
  }

  showError(title: string, message: string, detail: string): void {
    this.loader.classList.add('hidden');
    this.hud.classList.add('hidden');
    this.pauseOverlay.classList.add('hidden');
    this.errorTitle.textContent = title;
    this.errorMessage.textContent = message;
    this.errorDetail.textContent = detail || 'No further detail was reported.';
    this.errorPanel.classList.remove('hidden');
  }

  setPaused(paused: boolean): void {
    if (paused === this.lastPaused) return;
    this.lastPaused = paused;
    this.pauseOverlay.classList.toggle('hidden', !paused);
  }

  update(s: HudState): void {
    const kmh = Math.round(s.speedKmh);
    if (kmh !== this.lastSpeed) {
      this.lastSpeed = kmh;
      this.speed.textContent = String(kmh).padStart(3, '0');
    }
    const gearText = s.gear === 0 ? 'N' : String(s.gear);
    if (gearText !== this.lastGear) {
      this.lastGear = gearText;
      this.gear.textContent = gearText;
    }
    let modeText: string;
    if (s.cruise) {
      modeText = 'Scenic Cruise';
    } else if (s.handsFree > 0.02) {
      const remain = Math.max(0, s.cruiseReengage - s.handsFree);
      modeText = `Manual · auto in ${remain.toFixed(1)}s`;
    } else {
      modeText = 'Manual';
    }
    if (modeText !== this.lastMode) {
      this.lastMode = modeText;
      this.mode.textContent = modeText;
    }
    const rpmInt = Math.round(s.rpm);
    if (rpmInt !== this.lastRpm) {
      this.lastRpm = rpmInt;
      this.rpm.textContent = `${rpmInt} rpm`;
      const frac = Math.max(0, Math.min(1, s.rpm / s.redline));
      this.rpmBar.style.width = `${Math.round(frac * 100)}%`;
    }
    const redline = s.rpm > s.redline * 0.92;
    if (redline !== this.lastRedline) {
      this.lastRedline = redline;
      this.rpmBar.classList.toggle('redline', redline);
    }
    const fpsText = s.fps > 0 ? s.fps.toFixed(0) : '--';
    if (fpsText !== this.lastFps) {
      this.lastFps = fpsText;
      this.fps.textContent = fpsText;
    }
    const frameText = `${s.frameMs.toFixed(s.frameMs < 10 ? 2 : 1)} ms`;
    if (frameText !== this.lastFrame) {
      this.lastFrame = frameText;
      this.frameMs.textContent = frameText;
    }
    if (s.camera !== this.lastCamera) {
      this.lastCamera = s.camera;
      this.cameraName.textContent = s.camera;
    }
    this.applyQuality(s.qualityTier, s.quality, s.dynamicScale);
    if (s.station !== this.lastStation) {
      this.lastStation = s.station;
      this.station.textContent = `${Math.round(s.station)} m`;
    }
    if (s.backend !== this.lastBackend) {
      this.lastBackend = s.backend;
      this.backend.textContent = s.backend;
    }
  }
}

export function createHud(): Hud {
  return new Hud();
}
