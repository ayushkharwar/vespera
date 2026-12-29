// Multi-exposure PNG capture stub (M3 lookdev / film capture will fill this in).

export interface FilmCaptureOptions {
  /** Exposure offsets in stops, e.g. [-2, 0, +2]. */
  exposureStops: number[];
}

export interface FilmFrame {
  stop: number;
  dataUrl: string;
}

export class FilmCapture {
  /** Not wired in the M0-M2 slice. */
  readonly available = false;

  async capture(_renderer: unknown, _options?: FilmCaptureOptions): Promise<FilmFrame[]> {
    return [];
  }
}

/** Triggers a browser download for a PNG data URL. */
export function downloadPng(dataUrl: string, fileName: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
