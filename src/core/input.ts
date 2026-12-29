// Keyboard input: held driving controls, consumed discrete edges, blur handling.
import { clearInputEdges, type DriveInput } from '../vehicle/car';

const THROTTLE_KEYS = new Set(['KeyW', 'ArrowUp']);
const BRAKE_KEYS = new Set(['KeyS', 'ArrowDown']);
const LEFT_KEYS = new Set(['KeyA', 'ArrowLeft']);
const RIGHT_KEYS = new Set(['KeyD', 'ArrowRight']);

const PREVENT_DEFAULT = new Set([
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'Tab',
]);

export class Input {
  private readonly held = new Set<string>();
  private edgeShiftUp = false;
  private edgeShiftDown = false;
  private edgeGear = -1;
  private edgeCruise = false;
  private edgeCamera = false;
  private edgePause = false;
  private edgeReset = false;
  private edgeQualityCycle = false;
  private readonly onKeyDown = (e: KeyboardEvent): void => this.handleDown(e);
  private readonly onKeyUp = (e: KeyboardEvent): void => this.handleUp(e);
  private readonly onBlur = (): void => this.clearHeld();

  constructor(private readonly target: Window = window) {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
  }

  private handleDown(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const code = e.code;
    const target = e.target as HTMLElement | null;
    const onControl = Boolean(target?.closest?.('button, input, select, textarea'));
    if (PREVENT_DEFAULT.has(code) && !(onControl && code === 'Space')) e.preventDefault();
    if (e.repeat) {
      if (code === 'KeyQ' || code === 'KeyE' || /^Digit[0-7]$/.test(code)) e.preventDefault();
      return;
    }
    this.held.add(code);
    switch (code) {
      case 'KeyQ':
        this.edgeShiftDown = true;
        break;
      case 'KeyE':
        this.edgeShiftUp = true;
        break;
      case 'Digit0':
      case 'Digit1':
      case 'Digit2':
      case 'Digit3':
      case 'Digit4':
      case 'Digit5':
      case 'Digit6':
      case 'Digit7':
        this.edgeGear = Number(code.slice(5));
        break;
      case 'KeyT':
        this.edgeCruise = true;
        break;
      case 'KeyC':
        this.edgeCamera = true;
        break;
      case 'KeyP':
      case 'Escape':
        this.edgePause = true;
        break;
      case 'KeyR':
        this.edgeReset = true;
        break;
      case 'KeyV':
        this.edgeQualityCycle = true;
        break;
      default:
        break;
    }
  }

  private handleUp(e: KeyboardEvent): void {
    this.held.delete(e.code);
  }

  /** Clears held keys when the window loses focus so the car does not stay on throttle. */
  clearHeld(): void {
    this.held.clear();
  }

  private heldAny(keys: Set<string>): boolean {
    for (const k of keys) if (this.held.has(k)) return true;
    return false;
  }

  /** Fills a DriveInput with held state and this frame's discrete edges, then clears the edges. */
  fillDriveInput(out: DriveInput): void {
    out.throttle = this.heldAny(THROTTLE_KEYS);
    out.brake = this.heldAny(BRAKE_KEYS);
    const left = this.heldAny(LEFT_KEYS);
    const right = this.heldAny(RIGHT_KEYS);
    out.steer = (left ? 1 : 0) - (right ? 1 : 0);
    out.clutch = this.held.has('KeyX');
    out.shiftUp = this.edgeShiftUp;
    out.shiftDown = this.edgeShiftDown;
    out.gearSelect = this.edgeGear;
    out.cruiseToggle = this.edgeCruise;
    clearInputEdges(out);
    this.edgeShiftUp = false;
    this.edgeShiftDown = false;
    this.edgeGear = -1;
    this.edgeCruise = false;
  }

  takeCameraCycle(): boolean {
    const v = this.edgeCamera;
    this.edgeCamera = false;
    return v;
  }

  takePauseToggle(): boolean {
    const v = this.edgePause;
    this.edgePause = false;
    return v;
  }

  takeReset(): boolean {
    const v = this.edgeReset;
    this.edgeReset = false;
    return v;
  }

  takeQualityCycle(): boolean {
    const v = this.edgeQualityCycle;
    this.edgeQualityCycle = false;
    return v;
  }

  /** Test/debug helper: clears all held keys and pending edges. */
  reset(): void {
    this.held.clear();
    this.edgeShiftUp = false;
    this.edgeShiftDown = false;
    this.edgeGear = -1;
    this.edgeCruise = false;
    this.edgeCamera = false;
    this.edgePause = false;
    this.edgeReset = false;
    this.edgeQualityCycle = false;
  }

  dispose(): void {
    this.target.removeEventListener('keydown', this.onKeyDown);
    this.target.removeEventListener('keyup', this.onKeyUp);
    this.target.removeEventListener('blur', this.onBlur);
  }
}
