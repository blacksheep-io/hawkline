import { clamp } from '../math';
import { TARGETING } from '../combat/targetingConfig';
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
  selectTargetId: string | null;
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
  private skyTapTarget: string | null = null;
  private secondaryTarget: { pointer: number; id: string; x: number; y: number; started: number } | null = null;
  private pickTarget: (x: number, y: number) => string | null = () => null;
  private mouseTarget: { id: string; x: number; y: number } | null = null;
  private mouseCannonHeld = false;
  private mouseMissileHeld = false;

  // Touch action button holds / edge triggers
  private touchButtons = {
    cannon: false,
    missile: false,
    boost: false,
    roll: false
  };
  private queuedTapRoll = false;
  private missileStartedAt: number | null = null;
  private queuedMissile: 'single' | 'salvo' | null = null;
  private queuedCamera = false;
  private queuedTarget = false;
  private queuedTargetId: string | null = null;
  private queuedPause = false;
  private queuedStreak1 = false;
  private queuedStreak2 = false;
  private queuedEject = false;

  // Gamepad previous buttons for edge detection
  private prevPadButtons: boolean[] = [];
  private padIndex: number | null = null;
  private padMissileHeld = false;
  private padMissileBlocked = false;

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
    canvas.addEventListener('lostpointercapture', this.onPointerUp);
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
  }

  detach(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.resetAll);
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    window.removeEventListener('mouseup', this.onMouseUp);
    if (this.canvas) {
      this.canvas.removeEventListener('pointerdown', this.onPointerDown);
      this.canvas.removeEventListener('pointermove', this.onPointerMove);
      this.canvas.removeEventListener('pointerup', this.onPointerUp);
      this.canvas.removeEventListener('pointercancel', this.onPointerUp);
      this.canvas.removeEventListener('lostpointercapture', this.onPointerUp);
      this.canvas.removeEventListener('mousedown', this.onMouseDown);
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

  setTouchButton(name: 'cannon' | 'missile' | 'boost' | 'roll', down: boolean, cancelled = false): void {
    if (down && !this.touchButtons[name]) {
      if (name === 'roll') this.queuedTapRoll = true;
    }
    this.touchButtons[name] = down;
    if (name === 'missile') this.updateMissileHold(cancelled);
  }

  setTargetPicker(pick: (x: number, y: number) => string | null): void {
    this.pickTarget = pick;
  }

  triggerTarget(): void {
    this.queuedTarget = true;
  }

  get missileHeld(): boolean {
    return this.missileStartedAt !== null;
  }

  get salvoArmed(): boolean {
    return this.missileStartedAt !== null && performance.now() - this.missileStartedAt >= TARGETING.salvoHoldSec * 1000;
  }

  private updateMissileHold(cancelled = false): void {
    const held = this.touchButtons.missile || this.mouseMissileHeld || this.padMissileHeld ||
      this.keys.has(this.bindings.missile) || (this.bindings.boost !== 'ShiftRight' && this.keys.has('ShiftRight'));
    if (held && this.missileStartedAt === null) {
      this.missileStartedAt = performance.now();
    } else if (!held && this.missileStartedAt !== null) {
      if (!cancelled) this.queuedMissile = this.salvoArmed ? 'salvo' : 'single';
      this.missileStartedAt = null;
    }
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
    this.skyTapTarget = null;
    this.secondaryTarget = null;
    this.mouseTarget = null;
    this.mouseCannonHeld = false;
    this.mouseMissileHeld = false;
    this.touchButtons = { cannon: false, missile: false, boost: false, roll: false };
    this.queuedTapRoll = false;
    this.missileStartedAt = null;
    this.queuedMissile = null;
    this.padMissileBlocked = true;
    this.padMissileHeld = false;
    this.queuedCamera = false;
    this.queuedTarget = false;
    this.queuedTargetId = null;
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
    if (!this.keys.has(e.code)) {
      if (e.repeat) return;
      this.pressedKeys.add(e.code);
    }
    this.keys.add(e.code);
    this.updateMissileHold();
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
    this.updateMissileHold();
  };

  private onMouseDown = (e: MouseEvent): void => {
    if (!document.getElementById('hud-layer')) return;
    if (e.button === 2) {
      this.mouseMissileHeld = true;
      this.updateMissileHold();
    } else if (e.button === 0 && this.mouseFlightEnabled) {
      const id = this.pickTarget(e.clientX, e.clientY);
      if (id) this.mouseTarget = {id, x: e.clientX, y: e.clientY};
      else this.mouseCannonHeld = true;
    }
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 2 && this.mouseMissileHeld) {
      this.mouseMissileHeld = false;
      this.updateMissileHold();
    } else if (e.button === 0) {
      this.mouseCannonHeld = false;
      const target = this.mouseTarget;
      this.mouseTarget = null;
      if (target && e.target === this.canvas && Math.hypot(e.clientX - target.x, e.clientY - target.y) <= 10) {
        this.queuedTargetId = target.id;
      }
    }
  };

  private onPointerDown = (e: PointerEvent): void => {
    if (!this.canvas) return;
    if (e.pointerType === 'mouse' && this.mouseFlightEnabled) {
      this.updateMouseSteer(e);
      return;
    }
    if (e.button !== 0) return;
    if (e.pointerType !== 'mouse') e.preventDefault();
    const target = this.pickTarget(e.clientX, e.clientY);
    if (this.joyPointerId !== null) {
      if (!target || this.secondaryTarget || e.pointerType === 'mouse') return;
      this.secondaryTarget = {
        pointer: e.pointerId, id: target, x: e.clientX, y: e.clientY, started: performance.now()
      };
      this.captureCanvasPointer(e.pointerId);
      return;
    }

    // Touch / Pen drag flight steering across main canvas
    this.joyPointerId = e.pointerId;
    this.canvas.setAttribute('data-steering', '');
    this.joyOriginX = e.clientX;
    this.joyOriginY = e.clientY;
    this.joyX = 0;
    this.joyY = 0;
    this.skyTapStartTime = performance.now();
    this.skyTapMoved = false;
    this.skyTapTarget = target;
    this.captureCanvasPointer(e.pointerId);
  };

  private captureCanvasPointer(pointer: number): void {
    try {
      this.canvas?.setPointerCapture(pointer);
    } catch {
      // A synthetic pointer may have no active capture target.
    }
  }

  private onPointerMove = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && this.mouseFlightEnabled) {
      this.updateMouseSteer(e);
      return;
    }
    if (e.pointerId !== this.joyPointerId) {
      const target = this.secondaryTarget;
      if (target?.pointer === e.pointerId && Math.hypot(e.clientX - target.x, e.clientY - target.y) > 12) {
        this.secondaryTarget = null;
      }
      return;
    }
    const dx = e.clientX - this.joyOriginX;
    const dy = e.clientY - this.joyOriginY;
    if (Math.hypot(dx, dy) > 12) this.skyTapMoved = true;
    const range = 58 / this.sensitivity;
    this.joyX = clamp(dx / range, -1, 1);
    this.joyY = clamp(-dy / range, -1, 1);
  };

  private onPointerUp = (e: PointerEvent): void => {
    const target = this.secondaryTarget;
    if (target?.pointer === e.pointerId) {
      this.secondaryTarget = null;
      if (e.type === 'pointerup' && performance.now() - target.started < 300 &&
          Math.hypot(e.clientX - target.x, e.clientY - target.y) <= 12) {
        this.queuedTargetId = target.id;
      }
    }
    if (e.pointerId === this.joyPointerId) {
      const elapsed = performance.now() - this.skyTapStartTime;
      const moved = this.skyTapMoved || Math.hypot(e.clientX - this.joyOriginX, e.clientY - this.joyOriginY) > 12;
      if (e.type === 'pointerup' && !moved && elapsed < 300) {
        if (this.skyTapTarget) this.queuedTargetId = this.skyTapTarget;
        else if (elapsed < 220 && e.clientY < window.innerHeight * 0.45) this.queuedTapRoll = true;
      }
      this.joyPointerId = null;
      this.skyTapTarget = null;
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
    let currentPadIndex: number | null = null;
    let padBoost = false;
    let padRoll = false;
    let padCam = false;
    let padTarget = false;
    let padPause = false;

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const pad of pads) {
      if (!pad || !pad.connected) continue;
      currentPadIndex = pad.index;
      const ax0 = pad.axes[0] ?? 0;
      const ax1 = pad.axes[1] ?? 0;
      if (Math.abs(ax0) > 0.16) padX = clamp(ax0 * this.sensitivity, -1, 1);
      if (Math.abs(ax1) > 0.16) padY = clamp(-ax1 * this.sensitivity, -1, 1);

      const btn = (i: number) => Boolean(pad.buttons[i]?.pressed);
      const justBtn = (i: number) => btn(i) && (this.padIndex !== pad.index || !this.prevPadButtons[i]);

      padCannon = btn(7) || btn(0); // RT or A
      padMissile = btn(5) || btn(2); // RB or X
      padBoost = btn(6) || btn(1); // LT or B
      padRoll = justBtn(4); // LB
      padCam = justBtn(3); // Y
      padTarget = justBtn(12); // D-pad up
      padPause = justBtn(9); // Start

      this.prevPadButtons = pad.buttons.map((p) => p.pressed);
      break;
    }
    if (!padMissile) this.padMissileBlocked = false;
    const padDisconnected = this.padIndex !== null && this.padIndex !== currentPadIndex;
    this.padIndex = currentPadIndex;
    this.padMissileHeld = padMissile && !this.padMissileBlocked;
    this.updateMissileHold(padDisconnected);

    const rawX = clamp(keyX + this.joyX + padX + (this.mouseFlightEnabled ? this.mouseSteerX : 0), -1, 1);
    const rawY = clamp(keyY + this.joyY + padY + (this.mouseFlightEnabled ? this.mouseSteerY : 0), -1, 1);
    const steerY = this.invertY ? -rawY : rawY;

    const fireCannon = this.keys.has(b.cannon) || this.touchButtons.cannon || this.mouseCannonHeld || padCannon;
    const missileRelease = this.missileHeld ? null : this.queuedMissile;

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
    const selectTargetId = this.queuedTargetId;
    const pausePressed = this.isPressedNow('Escape') || this.queuedPause || padPause;
    const streak1Pressed = this.isPressedNow(b.streak1) || this.queuedStreak1;
    const streak2Pressed = this.isPressedNow(b.streak2) || this.queuedStreak2;
    const tutorialTogglePressed = this.isPressedNow('KeyT');
    const intelTogglePressed = this.isPressedNow('KeyI');

    this.pressedKeys.clear();
    this.queuedTapRoll = false;
    this.queuedMissile = null;
    this.queuedCamera = false;
    this.queuedTarget = false;
    this.queuedTargetId = null;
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
        fireMissile: missileRelease !== null,
        fireMultiMissile: missileRelease === 'salvo',
        missileHeld: this.missileHeld,
        eject
      },
      toggleCameraPressed,
      cycleTargetPressed,
      selectTargetId,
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
