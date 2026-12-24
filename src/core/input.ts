export type ActionName =
  | 'forward'
  | 'back'
  | 'left'
  | 'right'
  | 'sprint'
  | 'shiftLock'
  | 'jump'
  | 'interact'
  | 'fire'
  | 'reload'
  | 'melee'
  | 'weaponNext'
  | 'horn'
  | 'switchNext'
  | 'char1'
  | 'char2'
  | 'char3';

export interface ActionInfo {
  name: ActionName;
  label: string;
}

export const ACTIONS: ActionInfo[] = [
  { name: 'forward', label: 'Move / Drive Forward' },
  { name: 'back', label: 'Move / Brake' },
  { name: 'left', label: 'Move / Steer Left' },
  { name: 'right', label: 'Move / Steer Right' },
  { name: 'sprint', label: 'Sprint' },
  { name: 'shiftLock', label: 'Mouse Lock (Shift Lock)' },
  { name: 'jump', label: 'Jump / Handbrake' },
  { name: 'interact', label: 'Interact / Enter-Exit Vehicle' },
  { name: 'fire', label: 'Fire Weapon' },
  { name: 'reload', label: 'Reload' },
  { name: 'melee', label: 'Punch / Melee' },
  { name: 'weaponNext', label: 'Swap Weapon' },
  { name: 'horn', label: 'Horn' },
  { name: 'switchNext', label: 'Switch Character (next)' },
  { name: 'char1', label: 'Switch to Vicky' },
  { name: 'char2', label: 'Switch to Meera' },
  { name: 'char3', label: 'Switch to Dev' },
];

export const DEFAULT_BINDINGS: Record<ActionName, string> = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  sprint: 'ControlLeft',
  shiftLock: 'ShiftLeft',
  jump: 'Space',
  interact: 'KeyE',
  fire: 'Mouse0',
  reload: 'KeyR',
  melee: 'KeyF',
  weaponNext: 'KeyQ',
  horn: 'KeyH',
  switchNext: 'Tab',
  char1: 'Digit1',
  char2: 'Digit2',
  char3: 'Digit3',
};

const PRETTY_KEYS: Record<string, string> = {
  ShiftLeft: 'Shift',
  ShiftRight: 'Right Shift',
  ControlLeft: 'Left Ctrl',
  ControlRight: 'Right Ctrl',
  AltLeft: 'Left Alt',
  AltRight: 'Right Alt',
  Space: 'Space',
  Tab: 'Tab',
  Enter: 'Enter',
  Backspace: 'Backspace',
  CapsLock: 'Caps Lock',
  Mouse0: 'Left Mouse',
  Mouse1: 'Middle Mouse',
  Mouse2: 'Right Mouse',
  Mouse3: 'Mouse 4',
  Mouse4: 'Mouse 5',
  ArrowUp: 'Up Arrow',
  ArrowDown: 'Down Arrow',
  ArrowLeft: 'Left Arrow',
  ArrowRight: 'Right Arrow',
};

export function prettyBinding(code: string): string {
  if (PRETTY_KEYS[code]) return PRETTY_KEYS[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
  return code;
}

/**
 * All gameplay input goes through named actions. Bindings are physical key codes,
 * so WASD keeps its position on AZERTY or Dvorak. Rebinding detects conflicts and
 * swaps the two bindings instead of leaving an action unbound.
 */
export class InputManager {
  bindings: Record<ActionName, string>;
  /** Touch input mode: no pointer lock, mouse buttons never gate on capture. */
  touchMode = false;
  private down = new Set<string>();
  private just = new Set<string>();
  private virtual = new Set<ActionName>();
  private justVirtual = new Set<ActionName>();
  /** Right mouse button is held: drag to look while the cursor is free. */
  private rightDown = false;
  /** True while a right-drag itself holds the pointer lock (cursor frozen until release). */
  private dragLocked = false;
  private buffered = new Map<ActionName, number>();
  private lastBuffered = new Map<ActionName, number>();
  clock = 0;
  mouseDX = 0;
  mouseDY = 0;
  captureAction: ActionName | null = null;
  onBindingsChanged?: (bindings: Record<ActionName, string>) => void;
  onCaptureState?: (action: ActionName | null) => void;
  onAnyInput?: () => void;
  private canvas: HTMLCanvasElement | null = null;

  constructor(bindings: Record<ActionName, string>) {
    this.bindings = { ...bindings };
  }

  setBindings(bindings: Record<ActionName, string>): void {
    this.bindings = { ...bindings };
  }

  attach(canvas: HTMLCanvasElement): void {
    this.canvas = canvas;
    window.addEventListener('keydown', this.onKeyDown, true);
    window.addEventListener('keyup', this.onKeyUp, true);
    window.addEventListener('mousedown', this.onMouseDown, true);
    window.addEventListener('mouseup', this.onMouseUp, true);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('blur', this.onBlur);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  private isTypingTarget(e: Event): boolean {
    const t = e.target as HTMLElement | null;
    if (!t) return false;
    const tag = t.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  private handleCapture(code: string, e: Event): boolean {
    const action = this.captureAction;
    if (!action) return false;
    // Escape always cancels capture and stays reserved for the pause menu.
    if (code === 'Escape') {
      this.captureAction = null;
      this.onCaptureState?.(null);
      e.preventDefault();
      e.stopPropagation();
      return true;
    }
    e.preventDefault();
    e.stopPropagation();
    const oldCode = this.bindings[action];
    let conflict: ActionName | null = null;
    for (const info of ACTIONS) {
      if (info.name !== action && this.bindings[info.name] === code) {
        conflict = info.name;
        break;
      }
    }
    if (conflict) {
      // Swap the two bindings so every action always has a key and nothing is lost.
      this.bindings[conflict] = oldCode;
    }
    this.bindings[action] = code;
    this.captureAction = null;
    this.onCaptureState?.(null);
    this.onBindingsChanged?.({ ...this.bindings });
    return true;
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.handleCapture(e.code, e)) return;
    if (e.code === 'Escape') return; // owned by menus
    if (this.isTypingTarget(e)) return;
    const bound = this.codeBound(e.code);
    if (!bound) return;
    if (e.target === document.body || e.target === this.canvas) e.preventDefault();
    if (e.repeat) return;
    this.onAnyInput?.();
    this.pressCode(e.code);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.down.delete(e.code);
  };

  /** When true, mouse buttons only act while the pointer is captured by the canvas. */
  mouseNeedsLock = false;
  /** Right-mouse drag look is a fallback when pointer lock is not available. */
  dragLook = true;

  private onMouseDown = (e: MouseEvent): void => {
    const code = `Mouse${e.button}`;
    if (this.handleCapture(code, e)) return;
    if (this.isTypingTarget(e)) return;
    this.onAnyInput?.();
    if (e.button === 2) {
      this.rightDown = true;
      // Right-drag look (Shift Lock off): freeze the cursor where the click started
      // by capturing the mouse for as long as the button is held down.
      if (e.target === this.canvas && document.pointerLockElement !== this.canvas && this.dragLook) {
        this.beginDragLock();
      }
      document.documentElement.classList.add('look-drag');
    }
    const bound = this.codeBound(code);
    if (!bound) return;
    if (document.pointerLockElement === this.canvas || e.target === this.canvas) e.preventDefault();
    this.pressCode(code);
  };

  private onMouseUp = (e: MouseEvent): void => {
    if (e.button === 2) {
      this.rightDown = false;
      document.documentElement.classList.remove('look-drag');
      this.endDragLock();
    }
    this.down.delete(`Mouse${e.button}`);
  };

  private beginDragLock(): void {
    const canvas = this.canvas;
    if (!canvas) return;
    this.dragLocked = true;
    try {
      const res = canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (res && typeof res.catch === 'function') {
        res.catch(() => {
          this.dragLocked = false;
        });
      }
    } catch {
      this.dragLocked = false; // no pointer lock: the cursor is hidden instead (CSS .look-drag)
    }
  }

  /** Release the mouse at the end of a right-drag (never touches Shift Lock's own lock). */
  private endDragLock(): void {
    if (!this.dragLocked) return;
    this.dragLocked = false;
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  /** Called by the game when the browser has already dropped the pointer lock. */
  clearDragLock(): void {
    this.dragLocked = false;
    this.rightDown = false;
    document.documentElement.classList.remove('look-drag');
  }

  private onMouseMove = (e: MouseEvent): void => {
    if (document.pointerLockElement === this.canvas) {
      // Shift lock or right-drag lock holds the mouse: it drives the camera.
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    } else if (this.dragLook && this.rightDown && e.target === this.canvas) {
      // Fallback without pointer lock: the view still turns on right-drag.
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    }
  };

  private onBlur = (): void => {
    this.rightDown = false;
    this.clearDragLock();
    this.down.clear();
    this.just.clear();
    this.justVirtual.clear();
    this.virtual.clear();
  };

  /** On-screen controls: hold or release an action without a keyboard. */
  setVirtual(action: ActionName, down: boolean): void {
    if (down) {
      if (!this.virtual.has(action)) {
        this.justVirtual.add(action);
        this.buffered.set(action, this.clock);
        this.lastBuffered.set(action, this.clock);
        this.onAnyInput?.();
      }
      this.virtual.add(action);
    } else {
      this.virtual.delete(action);
    }
  }

  /** Touch drag look, in the same units as pointer-lock mouse movement. */
  addLook(dx: number, dy: number): void {
    this.mouseDX += dx;
    this.mouseDY += dy;
  }

  private codeBound(code: string): ActionName | null {
    for (const info of ACTIONS) {
      if (this.bindings[info.name] === code) return info.name;
    }
    return null;
  }

  private pressCode(code: string): void {
    this.down.add(code);
    this.just.add(code);
    const action = this.codeBound(code);
    if (action) {
      this.buffered.set(action, this.clock);
      this.lastBuffered.set(action, this.clock);
    }
  }

  /** Call once per frame after simulation. */
  tick(dt: number): void {
    this.clock += dt;
    for (const [action, t] of this.buffered) {
      if (this.clock - t > 1.0) this.buffered.delete(action);
    }
  }

  /** Call once at the end of each rendered frame to clear edge presses. */
  endFrame(): void {
    this.just.clear();
    this.justVirtual.clear();
  }

  clearState(): void {
    this.clearDragLock();
    this.down.clear();
    this.just.clear();
    this.justVirtual.clear();
    this.buffered.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
  }

  private lookOut = { dx: 0, dy: 0 };

  /** Reuses one object per frame; read dx/dy before the next call. */
  consumeLook(): { dx: number; dy: number } {
    const out = this.lookOut;
    out.dx = this.mouseDX;
    out.dy = this.mouseDY;
    this.mouseDX = 0;
    this.mouseDY = 0;
    return out;
  }

  /** True on the frame the bound input went down. */
  pressed(action: ActionName): boolean {
    return this.just.has(this.bindings[action]) || this.justVirtual.has(action);
  }

  /** True while the bound input is held. */
  held(action: ActionName): boolean {
    return this.down.has(this.bindings[action]) || this.virtual.has(action);
  }

  /**
   * Consume a buffered press. `lastBuffered` lets a press still be read by a UI
   * prompt after `pressed` checks. Prefer `pressed` for gameplay edges.
   */
  consume(action: ActionName, windowSec = 0.15): boolean {
    const t = this.lastBuffered.get(action);
    if (t === undefined) return false;
    if (this.clock - t > windowSec) {
      this.lastBuffered.delete(action);
      return false;
    }
    this.lastBuffered.delete(action);
    this.buffered.delete(action);
    return true;
  }

  beginCapture(action: ActionName): void {
    this.captureAction = action;
    this.onCaptureState?.(action);
  }

  cancelCapture(): void {
    if (this.captureAction) {
      this.captureAction = null;
      this.onCaptureState?.(null);
    }
  }

}
