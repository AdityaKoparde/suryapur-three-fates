import type { ActionName, InputManager } from '../core/input';

/** Touch controls show on phones/tablets. ?touch=1 forces them on, ?touch=0 forces them off. */
export function detectTouchMode(): boolean {
  const q = new URLSearchParams(window.location.search).get('touch');
  if (q === '1' || q === 'true') return true;
  if (q === '0' || q === 'false') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  return coarse || (navigator.maxTouchPoints > 0 && 'ontouchstart' in window && window.innerWidth < 1100);
}

const STICK_RADIUS = 52;
const LOOK_SCALE = 2.2;

/**
 * On-screen controls for touch screens: a left thumb-stick for movement, drag
 * anywhere on the view to look around, and hold buttons for the actions.
 * They drive the same InputManager as the keyboard, so gameplay code is shared.
 */
export class TouchControls {
  private root: HTMLDivElement;
  private stick: HTMLDivElement;
  private knob: HTMLDivElement;
  private stickId: number | null = null;
  private stickCX = 0;
  private stickCY = 0;
  private lookId: number | null = null;
  private lookX = 0;
  private lookY = 0;
  private buttons: Array<{ el: HTMLButtonElement; action: ActionName }> = [];
  private visible = true;

  constructor(
    root: HTMLElement,
    private input: InputManager,
    private canvas: HTMLCanvasElement,
    private onPause: () => void
  ) {
    const ui = document.createElement('div');
    ui.className = 'touch-ui';
    ui.innerHTML = `
      <div class="touch-stick" data-touch-stick><div class="touch-knob"></div></div>
      <div class="touch-pad">
        <button class="touch-btn touch-fire" data-touch="fire" aria-label="Fire">FIRE</button>
        <button class="touch-btn" data-touch="jump" aria-label="Jump">JUMP</button>
        <button class="touch-btn" data-touch="melee" aria-label="Punch">PUNCH</button>
        <button class="touch-btn" data-touch="interact" aria-label="Interact">USE</button>
        <button class="touch-btn" data-touch="reload" aria-label="Reload">RELOAD</button>
        <button class="touch-btn" data-touch="weaponNext" aria-label="Swap weapon">SWAP</button>
        <button class="touch-btn" data-touch="switchNext" aria-label="Switch character">SWITCH</button>
      </div>
      <button class="touch-pause" data-touch-pause aria-label="Pause">II</button>
    `;
    root.appendChild(ui);
    this.root = ui;
    this.stick = ui.querySelector('[data-touch-stick]') as HTMLDivElement;
    this.knob = this.stick.firstElementChild as HTMLDivElement;

    // Thumb-stick: press inside the stick area, then drag. The knob follows the finger.
    this.stick.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (this.stickId !== null) return;
      const r = this.stick.getBoundingClientRect();
      this.stickId = e.pointerId;
      this.stickCX = r.left + r.width / 2;
      this.stickCY = r.top + r.height / 2;
      try {
        this.stick.setPointerCapture(e.pointerId);
      } catch {
        /* capture is optional */
      }
      this.applyStick(e.clientX, e.clientY);
    });

    // Action buttons: pointer down = hold, up/cancel = release.
    for (const b of Array.from(ui.querySelectorAll<HTMLButtonElement>('[data-touch]'))) {
      const action = b.dataset.touch as ActionName;
      this.buttons.push({ el: b, action });
      b.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        b.classList.add('down');
        this.input.setVirtual(action, true);
        try {
          b.setPointerCapture(e.pointerId);
        } catch {
          /* capture is optional */
        }
      });
      const release = () => {
        if (!b.classList.contains('down')) return;
        b.classList.remove('down');
        this.input.setVirtual(action, false);
      };
      b.addEventListener('pointerup', release);
      b.addEventListener('pointercancel', release);
      b.addEventListener('lostpointercapture', release);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
    }

    const pause = ui.querySelector<HTMLButtonElement>('[data-touch-pause]');
    pause?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.releaseAll();
      this.onPause();
    });

    // Look: drag on the game view (anywhere that is not a control) turns the camera.
    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.lookId !== null) return;
      if ((e.target as HTMLElement | null)?.closest?.('.touch-ui')) return;
      this.lookId = e.pointerId;
      this.lookX = e.clientX;
      this.lookY = e.clientY;
    });
    window.addEventListener('pointermove', (e) => this.handleMove(e));
    window.addEventListener('pointerup', (e) => this.handleUp(e));
    window.addEventListener('pointercancel', (e) => this.handleUp(e));
    window.addEventListener('blur', () => this.releaseAll());
  }

  setVisible(v: boolean): void {
    if (v === this.visible) return;
    this.visible = v;
    this.root.classList.toggle('hidden', !v);
    if (!v) this.releaseAll();
  }

  private applyStick(x: number, y: number): void {
    let dx = x - this.stickCX;
    let dy = y - this.stickCY;
    const len = Math.hypot(dx, dy);
    if (len > STICK_RADIUS) {
      dx = (dx / len) * STICK_RADIUS;
      dy = (dy / len) * STICK_RADIUS;
    }
    this.knob.style.transform = `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`;
    const nx = dx / STICK_RADIUS;
    const ny = dy / STICK_RADIUS;
    const dead = 0.2;
    this.input.setVirtual('left', nx < -dead);
    this.input.setVirtual('right', nx > dead);
    this.input.setVirtual('forward', ny < -dead);
    this.input.setVirtual('back', ny > dead);
    this.input.setVirtual('sprint', Math.hypot(nx, ny) > 0.94);
  }

  private handleMove(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      e.preventDefault();
      this.applyStick(e.clientX, e.clientY);
      return;
    }
    if (e.pointerId === this.lookId && this.visible) {
      const dx = e.clientX - this.lookX;
      const dy = e.clientY - this.lookY;
      this.lookX = e.clientX;
      this.lookY = e.clientY;
      this.input.addLook(dx * LOOK_SCALE, dy * LOOK_SCALE);
    }
  }

  private handleUp(e: PointerEvent): void {
    if (e.pointerId === this.stickId) {
      this.stickId = null;
      this.resetStick();
    }
    if (e.pointerId === this.lookId) this.lookId = null;
  }

  private resetStick(): void {
    this.knob.style.transform = 'translate(0px, 0px)';
    this.input.setVirtual('left', false);
    this.input.setVirtual('right', false);
    this.input.setVirtual('forward', false);
    this.input.setVirtual('back', false);
    this.input.setVirtual('sprint', false);
  }

  private releaseAll(): void {
    this.stickId = null;
    this.lookId = null;
    this.resetStick();
    for (const b of this.buttons) {
      b.el.classList.remove('down');
      this.input.setVirtual(b.action, false);
    }
  }
}
