import { clamp } from '../math';
import type { PilotInput } from '../physics/flightPhysics';

export interface KeyBindings {
  left: string;
  right: string;
  up: string;
  down: string;
  cannon: string;
  missile: string;
  boost: string;
  roll: string;
  camera: string;
  target: string;
  eject: string;
  streak1: string;
  streak2: string;
}

export const DEFAULT_KEY_BINDINGS: KeyBindings = {
  left: 'KeyA',
  right: 'KeyD',
  up: 'KeyW',
  down: 'KeyS',
  cannon: 'Space',
  missile: 'KeyF',
  boost: 'ShiftLeft',
  roll: 'KeyQ',
  camera: 'KeyC',
  target: 'Tab',
  eject: 'KeyX',
  streak1: 'Digit1',
  streak2: 'Digit2'
};

export interface InputActions {
  pilot: PilotInput;
  toggleCameraPressed: boolean;
  cycleTargetPressed: boolean;
  pausePressed: boolean;
  streak1Pressed: boolean;
  streak2Pressed: boolean;
  tutorialTogglePressed: boolean;
  intelTogglePressed: boolean;
  touchActive: boolean;
  touchOriginX: number;
  touchOriginY: number;
  touchVecX: number;
  touchVecY: number;
}

/**
 * Unified input system covering Desktop keyboard/mouse flight, Mobile multitouch,
 * and standard Gamepads with focus-loss reset to eliminate stuck controls.
 */
export class InputManager {
  private readonly keys = new Set<string>();
  private readonly pressedKeys = new Set<string>();

  private bindings: KeyBindings = { ...DEFAULT_KEY_BINDINGS };
  private invertY = false;
  private sensitivity = 1.0;
  private mouseFlightEnabled = false;
  private mouseSteerX = 0;
  private mouseSteerY = 0;

  // Touch joystick pointer tracking
  private joyPointerId: number | null = null;
  private joyOriginX = 0;
  private joyOriginY = 0;
  private joyX = 0;
  private joyY = 0;
  private skyTapStartTime = 0;
  private skyTapMoved = false;

  // Touch action button holds / edge triggers
  private touchButtons = {
    cannon: false,
    missile: false,
    boost: false,
    roll: false
  };
  private queuedTapRoll = false;
  private queuedMissile = false;
  private queuedCamera = false;
  private queuedTarget = false;
  private queuedPause = false;
  private queuedStreak1 = false;
  private queuedStreak2 = false;
  private queuedEject = false;

  // Gamepad previous buttons for edge detection
  private prevPadButtons: boolean[] = [];

  private canvas: HTMLCanvasElement | null = null;

  attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.resetAll);
    document.addEventListener('visibilitychange', this.onVisibilityChange);

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);
  }

  detach(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.resetAll);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    if (this.canvas) {
      this.canvas.removeEventListener('pointerdown', this.onPointerDown);
      this.canvas.removeEventListener('pointermove', this.onPointerMove);
      this.canvas.removeEventListener('pointerup', this.onPointerUp);
      this.canvas.removeEventListener('pointercancel', this.onPointerUp);
    }
  }

  configure(opts: {
    bindings?: Partial<KeyBindings>;
    invertY?: boolean;
    sensitivity?: number;
    mouseFlightEnabled?: boolean;
  }): void {
    if (opts.bindings) this.bindings = { ...this.bindings, ...opts.bindings };
    if (opts.invertY !== undefined) this.invertY = opts.invertY;
    if (opts.sensitivity !== undefined) this.sensitivity = clamp(opts.sensitivity, 0.4, 2.0);
    if (opts.mouseFlightEnabled !== undefined) this.mouseFlightEnabled = opts.mouseFlightEnabled;
  }

  setTouchButton(name: 'cannon' | 'missile' | 'boost' | 'roll', down: boolean): void {
    if (down && !this.touchButtons[name]) {
      if (name === 'missile') this.queuedMissile = true;
      if (name === 'roll') this.queuedTapRoll = true;
    }
    this.touchButtons[name] = down;
  }

  triggerTarget(): void {
    this.queuedTarget = true;
  }

  triggerCamera(): void {
    this.queuedCamera = true;
  }

  triggerStreak(slot: 0 | 1): void {
    if (slot === 0) this.queuedStreak1 = true;
    else this.queuedStreak2 = true;
  }

  triggerEject(): void {
    this.queuedEject = true;
  }

  resetAll = (): void => {
    this.keys.clear();
    this.pressedKeys.clear();
    this.joyPointerId = null;
    this.canvas?.removeAttribute('data-steering');
    this.joyX = 0;
    this.joyY = 0;
    this.mouseSteerX = 0;
    this.mouseSteerY = 0;
    this.touchButtons = { cannon: false, missile: false, boost: false, roll: false };
    this.queuedTapRoll = false;
    this.queuedMissile = false;
    this.queuedCamera = false;
    this.queuedTarget = false;
    this.queuedPause = false;
    this.queuedStreak1 = false;
    this.queuedStreak2 = false;
    this.queuedEject = false;
  };

  private onVisibilityChange = (): void => {
    if (document.hidden) this.resetAll();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (document.getElementById('hud-layer') && (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow'))) {
      e.preventDefault();
    }
    if (!e.repeat && !this.keys.has(e.code)) this.pressedKeys.add(e.code);
    this.keys.add(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.canvas) return;
    if (e.pointerType === 'mouse' && this.mouseFlightEnabled) {
      // Optional mouse steering when hovering/clicking canvas
      this.updateMouseSteer(e);
      if (e.button === 0) this.touchButtons.cannon = true;
      if (e.button === 2) this.setTouchButton('missile', true);
      return;
    }

    // Touch / Pen drag flight steering across main canvas
    if (this.joyPointerId === null) {
      this.joyPointerId = e.pointerId;
      this.canvas.setAttribute('data-steering', '');
      this.joyOriginX = e.clientX;
      this.joyOriginY = e.clientY;
      this.joyX = 0;
      this.joyY = 0;
      this.skyTapStartTime = performance.now();
      this.skyTapMoved = false;
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore if synthetic event
      }
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && this.mouseFlightEnabled) {
      this.updateMouseSteer(e);
      return;
    }
    if (e.pointerId !== this.joyPointerId) return;
    const dx = e.clientX - this.joyOriginX;
    const dy = e.clientY - this.joyOriginY;
    if (Math.hypot(dx, dy) > 12) this.skyTapMoved = true;
    const range = 58 / this.sensitivity;
    this.joyX = clamp(dx / range, -1, 1);
    this.joyY = clamp(-dy / range, -1, 1);
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && this.mouseFlightEnabled) {
      if (e.button === 0) this.touchButtons.cannon = false;
      if (e.button === 2) this.touchButtons.missile = false;
      return;
    }
    if (e.pointerId === this.joyPointerId) {
      const elapsed = performance.now() - this.skyTapStartTime;
      // Quick tap in upper sky region performs Snap Roll (matching mobile UX)
      if (e.type === 'pointerup' && !this.skyTapMoved && elapsed < 220 && e.clientY < window.innerHeight * 0.45) {
        this.queuedTapRoll = true;
      }
      this.joyPointerId = null;
      this.canvas?.removeAttribute('data-steering');
      this.joyX = 0;
      this.joyY = 0;
    }
  };

  private updateMouseSteer(e: PointerEvent): void {
    const cx = window.innerWidth * 0.5;
    const cy = window.innerHeight * 0.5;
    const scale = Math.min(cx, cy) * 0.65;
    const rx = clamp((e.clientX - cx) / Math.max(100, scale), -1, 1);
    const ry = clamp(-(e.clientY - cy) / Math.max(100, scale), -1, 1);
    this.mouseSteerX = Math.abs(rx) < 0.08 ? 0 : rx;
    this.mouseSteerY = Math.abs(ry) < 0.08 ? 0 : ry;
  }

  private isPressedNow(code: string): boolean {
    return this.pressedKeys.has(code);
  }

  /** Polls keyboard, multitouch, mouse, and Gamepad into one clean frame action snapshot. */
  poll(): InputActions {
    const b = this.bindings;

    let keyX = 0;
    if (this.keys.has(b.right) || this.keys.has('ArrowRight')) keyX += 1;
    if (this.keys.has(b.left) || this.keys.has('ArrowLeft')) keyX -= 1;

    let keyY = 0;
    if (this.keys.has(b.up) || this.keys.has('ArrowUp')) keyY += 1;
    if (this.keys.has(b.down) || this.keys.has('ArrowDown')) keyY -= 1;

    let padX = 0;
    let padY = 0;
    let padCannon = false;
    let padMissile = false;
    let padBoost = false;
    let padRoll = false;
    let padCam = false;
    let padTarget = false;
    let padPause = false;

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      const ax0 = pad.axes[0] ?? 0;
      const ax1 = pad.axes[1] ?? 0;
      if (Math.abs(ax0) > 0.16) padX = clamp(ax0 * this.sensitivity, -1, 1);
      if (Math.abs(ax1) > 0.16) padY = clamp(-ax1 * this.sensitivity, -1, 1);

      const btn = (i: number) => Boolean(pad.buttons[i]?.pressed);
      const justBtn = (i: number) => btn(i) && !this.prevPadButtons[i];

      padCannon = btn(7) || btn(0); // RT or A
      padMissile = justBtn(5) || justBtn(2); // RB or X
      padBoost = btn(6) || btn(1); // LT or B
      padRoll = justBtn(4); // LB
      padCam = justBtn(3); // Y
      padTarget = justBtn(12); // D-pad up
      padPause = justBtn(9); // Start

      this.prevPadButtons = pad.buttons.map((p) => p.pressed);
      break;
    }

    const rawX = clamp(keyX + this.joyX + padX + (this.mouseFlightEnabled ? this.mouseSteerX : 0), -1, 1);
    const rawY = clamp(keyY + this.joyY + padY + (this.mouseFlightEnabled ? this.mouseSteerY : 0), -1, 1);
    const steerY = this.invertY ? -rawY : rawY;

    const fireCannon = this.keys.has(b.cannon) || this.touchButtons.cannon || padCannon;
    const fireMissile =
      this.isPressedNow(b.missile) ||
      this.isPressedNow('ShiftRight') ||
      this.queuedMissile ||
      padMissile;

    const boost =
      this.keys.has(b.boost) || this.keys.has('KeyB') || this.touchButtons.boost || padBoost;
    const snapRoll =
      this.isPressedNow(b.roll) ||
      this.isPressedNow('KeyE') ||
      this.queuedTapRoll ||
      padRoll;
    const eject = this.isPressedNow(b.eject) || this.queuedEject;

    const toggleCameraPressed = this.isPressedNow(b.camera) || this.queuedCamera || padCam;
    const cycleTargetPressed = this.isPressedNow(b.target) || this.queuedTarget || padTarget;
    const pausePressed = this.isPressedNow('Escape') || this.queuedPause || padPause;
    const streak1Pressed = this.isPressedNow(b.streak1) || this.queuedStreak1;
    const streak2Pressed = this.isPressedNow(b.streak2) || this.queuedStreak2;
    const tutorialTogglePressed = this.isPressedNow('KeyT');
    const intelTogglePressed = this.isPressedNow('KeyI');

    this.pressedKeys.clear();
    this.queuedTapRoll = false;
    this.queuedMissile = false;
    this.queuedCamera = false;
    this.queuedTarget = false;
    this.queuedPause = false;
    this.queuedStreak1 = false;
    this.queuedStreak2 = false;
    this.queuedEject = false;

    return {
      pilot: {
        steerX: rawX,
        steerY,
        boost,
        snapRoll,
        fireCannon,
        fireMissile,
        eject
      },
      toggleCameraPressed,
      cycleTargetPressed,
      pausePressed,
      streak1Pressed,
      streak2Pressed,
      tutorialTogglePressed,
      intelTogglePressed,
      touchActive: this.joyPointerId !== null,
      touchOriginX: this.joyOriginX,
      touchOriginY: this.joyOriginY,
      touchVecX: this.joyX,
      touchVecY: this.joyY
    };
  }
}
