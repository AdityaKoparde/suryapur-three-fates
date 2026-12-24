import { ACTIONS, InputManager, prettyBinding, type ActionName } from '../core/input';
import { QUALITY_OPTIONS, resetBindings, saveSettings, type QualitySetting, type Settings } from '../core/settings';
import { CHARACTERS } from '../entities/character';
import { INTRO_SLIDES, type DialogueLine } from '../game/missions';

export type MenuScreen = 'none' | 'title' | 'intro' | 'pause' | 'settings' | 'controls' | 'ending';

export interface PauseInfo {
  inMission: boolean;
  saveLabel: string | null; // e.g. "Manual save: 2/4 missions" or null
}

export interface MenuCallbacks {
  onNewGame(): void;
  onContinue(): void;
  onResume(): void;
  onSave(): { ok: boolean; message: string };
  onLoad(): { ok: boolean; message: string };
  onRestartMission(): void;
  onQuitToTitle(): void;
  onApplySettings(): void;
  onIntroDone(): void;
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);
}

export class Menus {
  private layer: HTMLElement;
  screen: MenuScreen = 'none';
  private returnTo: 'title' | 'pause' = 'title';
  private introIndex = 0;
  private pauseInfo: PauseInfo = { inMission: false, saveLabel: null };
  private titleSaveLabel: string | null = null;
  private endingCallback: (() => void) | null = null;

  constructor(
    root: HTMLElement,
    private input: InputManager,
    private settings: Settings,
    private cb: MenuCallbacks
  ) {
    this.layer = document.createElement('div');
    this.layer.id = 'menu-layer';
    this.layer.className = 'hidden';
    root.appendChild(this.layer);
    this.input.onCaptureState = (a) => this.handleCaptureState(a);
  }

  get pauseFamily(): boolean {
    return this.screen === 'pause' || this.screen === 'settings' || this.screen === 'controls';
  }

  hideAll(): void {
    this.input.cancelCapture();
    this.layer.className = 'hidden';
    this.layer.innerHTML = '';
    this.screen = 'none';
  }

  /** Go back from the settings or controls sub-screen to where the player came from. */
  backFromSub(): void {
    if (this.returnTo === 'title') this.showTitle(this.titleSaveLabel);
    else this.showPause(this.pauseInfo);
  }

  private show(html: string, screen: MenuScreen, cls = ''): void {
    this.screen = screen;
    this.layer.className = `menu-layer ${cls}`;
    this.layer.innerHTML = html;
    this.bind();
    const first = this.layer.querySelector<HTMLButtonElement>('button:not([disabled])');
    if (first) first.focus({ preventScroll: true });
  }

  // -------------------------------------------------------------------------
  // Title
  // -------------------------------------------------------------------------

  showTitle(saveLabel: string | null): void {
    this.titleSaveLabel = saveLabel;
    const chars = CHARACTERS.map(
      (c) => `<div class="title-chip" style="--c:${c.color}"><b>${esc(c.name)}</b><span>${esc(c.role.split('·')[0].trim())}</span></div>`
    ).join('');
    this.show(
      `<div class="screen title-screen">
        <div class="title-shade"></div>
        <div class="title-content">
          <div class="kicker">A SURYAPUR CRIME SAGA</div>
          <h1 class="game-title"><span class="gt-main">SURYAPUR</span><span class="gt-sub">THREE FATES</span></h1>
          <p class="title-tagline">One city. Twenty million dreams. Three people who will make Rajveer Seth answer for his.</p>
          <div class="title-chips">${chars}</div>
          <div class="title-menu">
            <button class="btn btn-primary" data-a="new">NEW STORY</button>
            <button class="btn" data-a="continue" ${saveLabel ? '' : 'disabled'}>${saveLabel ? esc(saveLabel) : 'CONTINUE (NO SAVE YET)'}</button>
            <button class="btn btn-ghost" data-a="settings">SETTINGS</button>
            <button class="btn btn-ghost" data-a="controls">CONTROLS</button>
          </div>
          <div class="title-foot">Original story, city and characters · Stylized low-poly 3D · Procedural audio · Best with mouse + keyboard on desktop</div>
        </div>
      </div>`,
      'title',
      'title-mode'
    );
  }

  // -------------------------------------------------------------------------
  // Intro
  // -------------------------------------------------------------------------

  showIntro(): void {
    this.introIndex = 0;
    this.introSlide();
  }

  private introSlide(): void {
    const s = INTRO_SLIDES[this.introIndex];
    const last = this.introIndex === INTRO_SLIDES.length - 1;
    const dots = INTRO_SLIDES.map((_, i) => `<span class="dot ${i === this.introIndex ? 'on' : ''}"></span>`).join('');
    this.show(
      `<div class="screen intro-screen">
        <div class="intro-panel">
          <div class="kicker">${esc(s.kicker)}</div>
          <h2 class="intro-title">${esc(s.title)}</h2>
          <div class="intro-lines">${s.lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div>
          <div class="intro-foot">
            <div class="dots">${dots}</div>
            <div class="intro-actions">
              ${this.introIndex > 0 ? '<button class="btn btn-ghost btn-small" data-a="intro-back">BACK</button>' : ''}
              <button class="btn btn-primary" data-a="intro-next">${last ? 'BEGIN IN SURYAPUR' : 'CONTINUE'}</button>
            </div>
          </div>
        </div>
      </div>`,
      'intro',
      'intro-mode'
    );
  }

  // -------------------------------------------------------------------------
  // Pause
  // -------------------------------------------------------------------------

  showPause(info: PauseInfo): void {
    this.pauseInfo = info;
    this.show(
      `<div class="screen pause-screen">
        <div class="panel pause-panel">
          <div class="kicker">SURYAPUR · PAUSED</div>
          <h2 class="panel-title">Take a breath</h2>
          <div class="pause-sub">${info.inMission ? 'Saving is off during a mission. Finish it or restart it.' : 'Saving works in free roam. Autosave also runs after each mission.'}</div>
          <div class="pause-buttons">
            <button class="btn btn-primary" data-a="resume">RESUME</button>
            <button class="btn" data-a="save" ${info.inMission ? 'disabled title="Finish or restart the mission to save"' : ''}>SAVE GAME</button>
            <button class="btn" data-a="load" ${info.saveLabel ? '' : 'disabled'}>LOAD SAVE</button>
            <button class="btn" data-a="restart" ${info.inMission ? '' : 'hidden'}>RESTART MISSION</button>
            <button class="btn btn-ghost" data-a="controls">CONTROLS</button>
            <button class="btn btn-ghost" data-a="settings">SETTINGS</button>
            <button class="btn btn-ghost btn-danger" data-a="quit">QUIT TO TITLE</button>
          </div>
          <div id="pause-msg" class="pause-msg"></div>
          <div class="pause-save-label">${info.saveLabel ? esc(info.saveLabel) : 'No saved game yet'}</div>
        </div>
      </div>`,
      'pause'
    );
  }

  private setPauseMsg(text: string, ok: boolean): void {
    const el = this.layer.querySelector<HTMLElement>('#pause-msg');
    if (el) {
      el.textContent = text;
      el.className = `pause-msg ${ok ? 'ok' : 'err'}`;
    }
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  showSettings(): void {
    const s = this.settings;
    const row = (id: string, label: string, min: number, max: number, value: number, out: string) => `
      <div class="set-row">
        <label for="${id}">${label}</label>
        <input id="${id}" type="range" min="${min}" max="${max}" step="1" value="${value}">
        <output id="${id}-out">${out}</output>
      </div>`;
    const qNow = QUALITY_OPTIONS.find((o) => o.value === s.quality) ?? QUALITY_OPTIONS[0];
    const qOptions = QUALITY_OPTIONS.map((o) => `<option value="${o.value}"${o.value === s.quality ? ' selected' : ''}>${o.label}</option>`).join('');
    const qualityRow = `
      <div class="set-row">
        <label for="set-quality">Graphics quality</label>
        <select id="set-quality">${qOptions}</select>
        <output id="set-quality-out">${qNow.short}</output>
      </div>`;
    this.show(
      `<div class="screen sub-screen">
        <div class="panel sub-panel">
          <div class="panel-head">
            <div><div class="kicker">SETTINGS</div><h2 class="panel-title">Make it yours</h2></div>
            <button class="btn btn-small" data-a="back">BACK</button>
          </div>
          <div class="set-rows">
            ${qualityRow}
            ${row('set-music', 'Music volume', 0, 100, Math.round(s.music * 100), `${Math.round(s.music * 100)}%`)}
            ${row('set-sfx', 'Sound effects volume', 0, 100, Math.round(s.sfx * 100), `${Math.round(s.sfx * 100)}%`)}
            ${row('set-sens', 'Mouse look sensitivity', 30, 250, Math.round(s.sensitivity * 100), (s.sensitivity).toFixed(2))}
            ${row('set-shake', 'Screen shake strength', 0, 100, Math.round(s.shake * 100), `${Math.round(s.shake * 100)}%`)}
          </div>
          <label class="set-check"><input type="checkbox" id="set-invert" ${s.invertY ? 'checked' : ''}><span>Invert vertical look (Y axis)</span></label>
          <label class="set-check"><input type="checkbox" id="set-fps" ${s.showFps ? 'checked' : ''}><span>Show FPS counter</span></label>
          <p class="panel-note">Changes apply immediately and are saved in this browser. Low quality cuts resolution, anti-aliasing, traffic and draw distance. High adds real sun shadows, clouds, sharper building textures and fuller trees. Auto also lowers the resolution on the fly when frames run slow. Anti-aliasing, textures and trees change fully after a reload. Screen shake at 0 also turns off camera kick.</p>
        </div>
      </div>`,
      'settings'
    );
    this.bindSettings();
  }

  private bindSettings(): void {
    const s = this.settings;
    const quality = this.layer.querySelector<HTMLSelectElement>('#set-quality');
    quality?.addEventListener('change', () => {
      s.quality = quality.value as QualitySetting;
      const out = this.layer.querySelector<HTMLOutputElement>('#set-quality-out');
      const opt = QUALITY_OPTIONS.find((o) => o.value === s.quality);
      if (out && opt) out.textContent = opt.short;
      saveSettings(s);
      this.cb.onApplySettings();
    });
    const bindRange = (id: string, apply: (v: number) => void, render: (v: number) => string) => {
      const input = this.layer.querySelector<HTMLInputElement>(`#${id}`);
      const out = this.layer.querySelector<HTMLOutputElement>(`#${id}-out`);
      if (!input) return;
      input.addEventListener('input', () => {
        const v = Number(input.value);
        apply(v);
        if (out) out.textContent = render(v);
        saveSettings(s);
        this.cb.onApplySettings();
      });
    };
    bindRange('set-music', (v) => (s.music = v / 100), (v) => `${v}%`);
    bindRange('set-sfx', (v) => (s.sfx = v / 100), (v) => `${v}%`);
    bindRange('set-sens', (v) => (s.sensitivity = v / 100), (v) => (v / 100).toFixed(2));
    bindRange('set-shake', (v) => (s.shake = v / 100), (v) => `${v}%`);
    const invert = this.layer.querySelector<HTMLInputElement>('#set-invert');
    invert?.addEventListener('change', () => {
      s.invertY = invert.checked;
      saveSettings(s);
      this.cb.onApplySettings();
    });
    const fps = this.layer.querySelector<HTMLInputElement>('#set-fps');
    fps?.addEventListener('change', () => {
      s.showFps = fps.checked;
      saveSettings(s);
      this.cb.onApplySettings();
    });
  }

  // -------------------------------------------------------------------------
  // Controls / rebinding
  // -------------------------------------------------------------------------

  showControls(): void {
    const rows = ACTIONS.map(
      (a) => `<div class="ctrl-row"><span class="ctrl-label">${esc(a.label)}</span><button class="bind-btn" data-bind="${a.name}">${esc(prettyBinding(this.settings.bindings[a.name]))}</button></div>`
    ).join('');
    this.show(
      `<div class="screen sub-screen">
        <div class="panel sub-panel">
          <div class="panel-head">
            <div><div class="kicker">CONTROLS</div><h2 class="panel-title">Bind it your way</h2></div>
            <button class="btn btn-small" data-a="back">BACK</button>
          </div>
          <div class="ctrl-note">Click a binding, then press a key or mouse button. If the key is already used, the two actions swap. Esc cancels capture.</div>
          <div class="ctrl-grid">${rows}</div>
          <div class="ctrl-foot">
            <div id="ctrl-msg" class="ctrl-msg">Keyboard + mouse, or on-screen touch controls on phones and tablets. Shift locks the mouse (Shift Lock). With Shift Lock off, right-drag turns the view. Esc always pauses and cannot be rebound. E interacts and enters vehicles; Tab switches character; Q swaps weapon; F punches.</div>
            <button class="btn btn-small" data-a="reset-keys">RESET TO DEFAULTS</button>
          </div>
        </div>
      </div>`,
      'controls'
    );
  }

  refreshControls(): void {
    if (this.screen !== 'controls') return;
    const msg = this.layer.querySelector<HTMLElement>('#ctrl-msg');
    const keep = msg?.textContent ?? '';
    this.showControls();
    const nm = this.layer.querySelector<HTMLElement>('#ctrl-msg');
    if (nm) nm.textContent = keep;
  }

  private handleCaptureState(action: ActionName | null): void {
    if (this.screen !== 'controls') return;
    const buttons = Array.from(this.layer.querySelectorAll<HTMLButtonElement>('[data-bind]'));
    if (action === null) {
      this.refreshControls();
      return;
    }
    buttons.forEach((b) => {
      const isAction = b.dataset.bind === action;
      b.classList.toggle('capturing', isAction);
      if (isAction) b.textContent = 'PRESS A KEY…';
    });
    const msg = this.layer.querySelector<HTMLElement>('#ctrl-msg');
    if (msg) msg.textContent = 'Listening for input… Press Esc to cancel.';
  }

  // -------------------------------------------------------------------------
  // Ending
  // -------------------------------------------------------------------------

  showEnding(lines: string[], onContinue: () => void): void {
    this.endingCallback = onContinue;
    this.show(
      `<div class="screen ending-screen">
        <div class="ending-panel">
          <div class="kicker">CASE CLOSED · SURYAPUR</div>
          <h2 class="ending-title">THE CITY IS YOURS</h2>
          <div class="ending-lines">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div>
          <button class="btn btn-primary" data-a="ending-continue">CONTINUE ROAMING</button>
          <div class="ending-note">All four missions complete. Keep exploring as Vicky, Meera and Dev.</div>
        </div>
      </div>`,
      'ending',
      'ending-mode'
    );
  }

  // -------------------------------------------------------------------------
  // Binding
  // -------------------------------------------------------------------------

  private bind(): void {
    this.layer.querySelectorAll<HTMLElement>('[data-a]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.preventDefault();
        this.onAction(el.dataset.a ?? '');
      });
    });
    this.layer.querySelectorAll<HTMLButtonElement>('[data-bind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.bind as ActionName | undefined;
        if (action) this.input.beginCapture(action);
      });
    });
  }

  private onAction(action: string): void {
    switch (action) {
      case 'new':
        this.cb.onNewGame();
        break;
      case 'continue':
        this.cb.onContinue();
        break;
      case 'settings':
        this.returnTo = this.screen === 'title' ? 'title' : 'pause';
        this.showSettings();
        break;
      case 'controls':
        this.returnTo = this.screen === 'title' ? 'title' : 'pause';
        this.showControls();
        break;
      case 'back':
        if (this.returnTo === 'title') this.showTitle(this.titleSaveLabel);
        else this.showPause(this.pauseInfo);
        break;
      case 'resume':
        this.cb.onResume();
        break;
      case 'save': {
        const res = this.cb.onSave();
        this.setPauseMsg(res.message, res.ok);
        break;
      }
      case 'load': {
        const res = this.cb.onLoad();
        if (!res.ok) this.setPauseMsg(res.message, false);
        break;
      }
      case 'restart':
        this.cb.onRestartMission();
        break;
      case 'quit':
        this.cb.onQuitToTitle();
        break;
      case 'reset-keys':
        this.settings.bindings = resetBindings();
        this.input.setBindings(this.settings.bindings);
        saveSettings(this.settings);
        this.cb.onApplySettings();
        this.showControls();
        break;
      case 'intro-next':
        if (this.introIndex >= INTRO_SLIDES.length - 1) {
          this.cb.onIntroDone();
        } else {
          this.introIndex += 1;
          this.introSlide();
        }
        break;
      case 'intro-back':
        if (this.introIndex > 0) {
          this.introIndex -= 1;
          this.introSlide();
        }
        break;
      case 'ending-continue': {
        const fn = this.endingCallback;
        this.endingCallback = null;
        this.hideAll();
        fn?.();
        break;
      }
      default:
        break;
    }
  }
}

export type { DialogueLine };
