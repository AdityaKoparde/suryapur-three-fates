import type { CharacterDef } from '../entities/character';
import { CHARACTERS } from '../entities/character';
import type { DialogueLine } from '../game/missions';
import type { MinimapState } from './minimap';

export interface HudView {
  district: string;
  charIndex: number;
  health: number;
  money: number;
  wanted: number;
  ammo: number;
  reserve: number;
  weaponName: string;
  speedKmh: number | null;
  objectiveTag: string;
  objectiveTitle: string;
  objectiveText: string;
  objectiveHint: string;
  objectiveVisible: boolean;
  prompt: string | null;
  hold: { label: string; value: number } | null;
  fps: number | null;
  fpsSuffix: string;
  crosshair: boolean;
}

interface QueuedLine {
  speaker: string;
  text: string;
  hold: number;
}

const SPEAKER_COLORS: Array<[string, string]> = [
  ['VICKY', '#ffb84d'],
  ['MEERA', '#ff8b98'],
  ['DEV', '#86bcf7'],
  ['KAKA', '#f2d7a6'],
  ['SHARMA', '#f2d7a6'],
  ['GUPTA', '#f2d7a6'],
  ['RAFIQ', '#f2d7a6'],
  ['SALIM', '#9fe0a8'],
  ['POLICE RADIO', '#9ecbff'],
  ['ALARM', '#ff7b6b'],
];

function speakerColor(name: string): string {
  for (const [k, v] of SPEAKER_COLORS) if (name.startsWith(k)) return v;
  return '#f6ead2';
}

function money(n: number): string {
  return '₹' + Math.max(0, Math.round(n)).toLocaleString('en-IN');
}

export class HUD {
  private root: HTMLElement;
  private el: Record<string, HTMLElement> = {};
  private minimap: (s: MinimapState, time: number) => void;
  private dialogueQueue: QueuedLine[] = [];
  private currentLine: QueuedLine | null = null;
  private lineTimer = 0;
  private toastTimer = 0;
  private bannerTimer = 0;
  private switchTimer = 0;
  private time = 0;
  private cache = new Map<string, string>();
  private stars: HTMLElement[] = [];
  private fpsAccum = 0;
  private fpsFrames = 0;
  private fpsShown = 0;

  // Cached DOM state so a steady frame writes nothing to the page.
  private charBadge: HTMLElement | null = null;
  private swatch: HTMLElement | null = null;
  private fill: HTMLElement | null = null;
  private lastCharIndex = -1;
  private lastHp = -1;
  private lastHoldWidth = -1;
  private promptText = '';
  private promptShown = false;
  private holdShown = false;
  private drivingShown = false;
  private crosshairShown = false;
  private fpsShownFlag = false;
  private hintShown = false;

  constructor(uiRoot: HTMLElement, minimap: (s: MinimapState, time: number) => void) {
    this.minimap = minimap;
    const wrap = document.createElement('div');
    wrap.id = 'hud';
    wrap.className = 'hidden';
    wrap.innerHTML = `
      <div class="hud-top-left">
        <div id="district" class="district">DHOBI LANE</div>
        <div id="objective" class="panel objective hidden">
          <div class="obj-tag" id="obj-tag">MISSION</div>
          <div class="obj-title" id="obj-title"></div>
          <div class="obj-text" id="obj-text"></div>
          <div class="obj-hint" id="obj-hint"></div>
        </div>
      </div>
      <div class="hud-top-right">
        <div class="char-badge panel">
          <span id="char-swatch" class="char-swatch"></span>
          <div class="char-text"><div id="char-name" class="char-name">VICKY</div><div id="char-role" class="char-role">Street Hustler</div></div>
        </div>
        <div class="right-stack">
          <div id="wanted" class="wanted" aria-label="Wanted level">
            <span class="star">★</span><span class="star">★</span><span class="star">★</span>
          </div>
          <div id="money" class="money">₹5,200</div>
        </div>
      </div>
      <div class="hud-bottom-left">
        <div class="minimap-wrap">
          <canvas id="minimap"></canvas>
          <div class="minimap-ring"></div>
        </div>
        <div class="health-block">
          <div class="health-head"><span>HEALTH</span><span id="health-num">100</span></div>
          <div class="health-track"><div id="health-fill"></div></div>
        </div>
      </div>
      <div class="hud-bottom-right">
        <div id="weapon" class="panel weapon">
          <div class="weapon-name" id="weapon-name">PISTOL</div>
          <div class="ammo"><span id="ammo">12</span><span class="reserve">/ <span id="reserve">48</span></span></div>
          <div class="weapon-hint" id="weapon-hint">LMB fire · R reload · Q swap</div>
        </div>
        <div id="speedo" class="panel speedo hidden">
          <div class="speed-row"><span id="speed-val">0</span><span class="speed-unit">KM/H</span></div>
          <div class="speed-name" id="speed-name">AUTO RICKSHAW</div>
        </div>
      </div>
      <div class="hud-center">
        <div id="hold" class="hold-wrap hidden">
          <div class="hold-label" id="hold-label">HOLD</div>
          <div class="hold-bar"><div id="hold-fill"></div></div>
        </div>
        <div id="prompt" class="prompt hidden"></div>
        <div id="subtitle" class="subtitle hidden">
          <span id="sub-speaker" class="sub-speaker"></span>
          <span id="sub-text" class="sub-text"></span>
        </div>
      </div>
      <div id="toast" class="toast hidden"></div>
      <div id="banner" class="banner hidden"><div class="banner-kicker" id="banner-kicker">MISSION</div><div class="banner-title" id="banner-title"></div></div>
      <div id="switch-overlay" class="switch-overlay hidden">
        <div class="switch-card"><div class="switch-kicker">NOW PLAYING AS</div><div class="switch-name" id="switch-name">VICKY</div><div class="switch-role" id="switch-role"></div></div>
      </div>
      <div id="crosshair" class="crosshair hidden"></div>
      <div id="vignette" class="vignette"></div>
      <div id="fade" class="fade"></div>
      <div id="click-capture" class="click-capture hidden">SHIFT — MOUSE LOCK · RIGHT-DRAG TO LOOK</div>
      <div id="fps" class="fps hidden"></div>
    `;
    uiRoot.appendChild(wrap);
    this.root = wrap;
    this.root.querySelectorAll('[id]').forEach((n) => {
      this.el[n.id] = n as HTMLElement;
    });
    this.stars = Array.from(this.root.querySelectorAll('#wanted .star')) as HTMLElement[];
    const mm = this.el['minimap'] as HTMLCanvasElement;
    this.minimapCanvasEl = mm;
    this.charBadge = this.root.querySelector<HTMLElement>('.char-badge');
    this.swatch = this.el['char-swatch'];
    this.fill = this.el['health-fill'];
  }
  private minimapCanvasEl: HTMLCanvasElement;

  get minimapCanvas(): HTMLCanvasElement {
    return this.minimapCanvasEl;
  }

  setVisible(v: boolean): void {
    this.root.classList.toggle('hidden', !v);
  }

  setFade(a: number): void {
    this.el['fade'].style.opacity = String(Math.max(0, Math.min(1, a)));
  }

  setClickCapture(show: boolean): void {
    this.el['click-capture'].classList.toggle('hidden', !show);
  }

  private setText(id: string, value: string): void {
    if (this.cache.get(id) === value) return;
    this.cache.set(id, value);
    this.el[id].textContent = value;
  }

  say(speaker: string, text: string, hold?: number): void {
    const h = hold ?? Math.min(5.6, Math.max(2.3, 1.3 + text.length * 0.048));
    this.dialogueQueue.push({ speaker, text, hold: h });
  }

  sayMany(lines: DialogueLine[]): void {
    for (const l of lines) this.say(l.speaker, l.text);
  }

  clearDialogue(): void {
    this.dialogueQueue = [];
    this.currentLine = null;
    this.el['subtitle'].classList.add('hidden');
  }

  get dialogueBusy(): boolean {
    return this.currentLine !== null || this.dialogueQueue.length > 0;
  }

  toast(text: string, ms = 2600): void {
    this.el['toast'].textContent = text;
    this.el['toast'].classList.remove('hidden');
    this.el['toast'].classList.remove('pop');
    // restart the pop animation
    void this.el['toast'].offsetWidth;
    this.el['toast'].classList.add('pop');
    this.toastTimer = ms / 1000;
  }

  banner(kicker: string, title: string, ms = 3000): void {
    this.setText('banner-kicker', kicker);
    this.setText('banner-title', title);
    this.el['banner'].classList.remove('hidden');
    this.el['banner'].classList.remove('show');
    void this.el['banner'].offsetWidth;
    this.el['banner'].classList.add('show');
    this.bannerTimer = ms / 1000;
  }

  showSwitchCard(def: CharacterDef): void {
    this.setText('switch-name', def.fullName.toUpperCase());
    this.setText('switch-role', def.role);
    this.el['switch-overlay'].style.setProperty('--char-color', def.color);
    this.el['switch-overlay'].classList.remove('hidden');
    this.el['switch-overlay'].classList.remove('show');
    void this.el['switch-overlay'].offsetWidth;
    this.el['switch-overlay'].classList.add('show');
    this.switchTimer = 1.7;
  }

  damageFlash(): void {
    const v = this.el['vignette'];
    v.classList.remove('flash');
    void v.offsetWidth;
    v.classList.add('flash');
  }

  update(dt: number, view: HudView, map: MinimapState): void {
    this.time += dt;
    const t = this.time;

    // FPS smoothing
    if (dt > 0) {
      this.fpsAccum += 1 / dt;
      this.fpsFrames += 1;
      if (this.fpsFrames >= 20) {
        this.fpsShown = this.fpsAccum / this.fpsFrames;
        this.fpsAccum = 0;
        this.fpsFrames = 0;
      }
    }
    const showFps = view.fps !== null;
    if (showFps) {
      if (!this.fpsShownFlag) {
        this.el['fps'].classList.remove('hidden');
        this.fpsShownFlag = true;
      }
      this.setText('fps', `${Math.round(view.fps ?? this.fpsShown)} FPS${view.fpsSuffix}`);
    } else if (this.fpsShownFlag) {
      this.el['fps'].classList.add('hidden');
      this.fpsShownFlag = false;
    }

    const def = CHARACTERS[view.charIndex];
    this.setText('district', view.district.toUpperCase());
    if (this.lastCharIndex !== view.charIndex) {
      this.lastCharIndex = view.charIndex;
      this.setText('char-name', def.fullName.toUpperCase());
      this.setText('char-role', def.role.split('·')[0].trim());
      if (this.swatch) this.swatch.style.background = def.color;
      if (this.charBadge) this.charBadge.style.setProperty('--char-color', def.color);
    }
    this.setText('money', money(view.money));

    const hp = Math.max(0, Math.min(100, Math.round(view.health)));
    this.setText('health-num', String(hp));
    if (hp !== this.lastHp && this.fill) {
      this.lastHp = hp;
      this.fill.style.width = `${hp}%`;
      this.fill.style.background =
        hp > 55
          ? 'linear-gradient(90deg,#2bb3a6,#7fd6a8)'
          : hp > 25
            ? 'linear-gradient(90deg,#f2a43a,#ffd27a)'
            : 'linear-gradient(90deg,#d94a3d,#ff7b6b)';
    }

    for (let i = 0; i < this.stars.length; i++) this.stars[i].classList.toggle('on', i < view.wanted);
    this.el['wanted'].classList.toggle('pulse', view.wanted > 0);

    this.setText('weapon-name', view.weaponName);
    this.setText('ammo', String(view.ammo));
    this.setText('reserve', String(view.reserve));

    const driving = view.speedKmh !== null;
    if (driving !== this.drivingShown) {
      this.drivingShown = driving;
      this.el['weapon'].classList.toggle('hidden', driving);
      this.el['speedo'].classList.toggle('hidden', !driving);
    }
    if (driving) this.setText('speed-val', String(Math.round(view.speedKmh ?? 0)));

    // Objective panel
    const obj = this.el['objective'];
    obj.classList.toggle('hidden', !view.objectiveVisible);
    if (view.objectiveVisible) {
      this.setText('obj-tag', view.objectiveTag);
      this.setText('obj-title', view.objectiveTitle);
      this.setText('obj-text', view.objectiveText);
      const hasHint = view.objectiveHint.length > 0;
      if (hasHint !== this.hintShown) {
        this.hintShown = hasHint;
        this.el['obj-hint'].classList.toggle('hidden', !hasHint);
      }
      if (hasHint) this.setText('obj-hint', view.objectiveHint);
    }

    // Prompt
    const promptEl = this.el['prompt'];
    if (view.prompt) {
      if (this.promptText !== view.prompt) {
        this.promptText = view.prompt;
        promptEl.textContent = view.prompt;
      }
      if (!this.promptShown) {
        promptEl.classList.remove('hidden');
        this.promptShown = true;
      }
    } else if (this.promptShown) {
      promptEl.classList.add('hidden');
      this.promptShown = false;
    }

    // Hold progress
    const holdEl = this.el['hold'];
    if (view.hold) {
      if (!this.holdShown) {
        holdEl.classList.remove('hidden');
        this.holdShown = true;
      }
      this.setText('hold-label', view.hold.label);
      const w = Math.round(Math.max(0, Math.min(1, view.hold.value)) * 200) / 2;
      if (w !== this.lastHoldWidth) {
        this.lastHoldWidth = w;
        this.el['hold-fill'].style.width = `${w}%`;
      }
    } else if (this.holdShown) {
      holdEl.classList.add('hidden');
      this.holdShown = false;
      this.lastHoldWidth = -1;
    }

    // Crosshair
    if (view.crosshair !== this.crosshairShown) {
      this.crosshairShown = view.crosshair;
      this.el['crosshair'].classList.toggle('hidden', !view.crosshair);
    }

    // Subtitles
    if (!this.currentLine && this.dialogueQueue.length > 0) {
      this.currentLine = this.dialogueQueue.shift()!;
      this.lineTimer = this.currentLine.hold;
      this.el['sub-speaker'].textContent = this.currentLine.speaker;
      this.el['sub-speaker'].style.color = speakerColor(this.currentLine.speaker);
      this.el['sub-text'].textContent = this.currentLine.text;
      this.el['subtitle'].classList.remove('hidden');
      this.el['subtitle'].classList.remove('show');
      void this.el['subtitle'].offsetWidth;
      this.el['subtitle'].classList.add('show');
    }
    if (this.currentLine) {
      this.lineTimer -= dt;
      if (this.lineTimer <= 0) {
        this.currentLine = null;
        this.el['subtitle'].classList.add('hidden');
      }
    }

    // Timed overlays
    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.el['toast'].classList.add('hidden');
    }
    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.el['banner'].classList.add('hidden');
    }
    if (this.switchTimer > 0) {
      this.switchTimer -= dt;
      if (this.switchTimer <= 0) {
        this.el['switch-overlay'].classList.remove('show');
        this.el['switch-overlay'].classList.add('hidden');
      }
    }

    this.minimap(map, t);
  }
}
