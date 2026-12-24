import * as THREE from 'three';
import { AudioEngine } from '../core/audio';
import { InputManager, prettyBinding } from '../core/input';
import { loadSettings, saveSettings, type QualitySetting, type Settings } from '../core/settings';
import { loadFromSlot, latestSlot, saveToSlot, type SaveData } from '../core/save';
import { CharacterRig, CHARACTERS, type CharacterDef } from '../entities/character';
import type { Ped } from '../entities/ped';
import { Vehicle, VEHICLE_SPECS, type VehicleKind } from '../entities/vehicle';
import { HUD } from '../ui/hud';
import { Menus } from '../ui/menus';
import { Minimap } from '../ui/minimap';
import { TouchControls, detectTouchMode } from '../ui/touch';
import { buildCity, districtAt, groundHeightAt, LANDMARKS, type CityData } from '../world/city';
import { clampToWorld, raycast2D, resolveCircle, shortestAngle } from '../world/nav';
import { CameraRig } from './camera';
import { CHARACTER_NAMES, ENDING_LINES, MISSIONS, type MissionDef } from './missions';
import { PedSystem } from './peds';
import { PoliceSystem } from './police';
import { detectGpu, QUALITY_PRESETS, resolveTier, type GpuInfo, type QualityPreset, type QualityTier } from './quality';
import { TrafficSystem } from './traffic';
import { WEAPONS, type WeaponSpec } from './weapons';

interface RuntimeChar {
  def: CharacterDef;
  rig: CharacterRig;
  x: number;
  z: number;
  yaw: number;
  jumpY: number;
  vy: number;
  onGround: boolean;
  health: number;
  money: number;
  weapon: number;
  ammo: number[];
  reserve: number[];
  inVehicle: number | null;
  velX: number;
  velZ: number;
  stepTimer: number;
}

interface ActiveMission {
  def: MissionDef;
  index: number;
  stepIndex: number;
  holdProgress: number;
}

interface Tracer {
  line: THREE.Line;
  life: number;
}

const CHAI_COST = 150;
const CHAI_HEAL = 45;
const CHAI_STALLS: Array<{ x: number; z: number; name: string }> = [
  { x: -94.8, z: -68.2, name: 'SHARMA CHAI' },
  { x: -24, z: 8.2, name: 'SURYA CHAI' },
  { x: -131.6, z: -22, name: 'PROMENADE CHAI' },
];

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private city: CityData;
  private cameraRig: CameraRig;
  private clock = new THREE.Clock();
  private elapsed = 0;
  private fpsAvg = 60;

  // graphics quality / adaptive resolution
  private gpu: GpuInfo;
  private tier: QualityTier = 'high';
  private preset: QualityPreset = QUALITY_PRESETS.high;
  private qualityApplied: QualitySetting;
  private renderScale = 1;
  private minRenderScale = 1;
  private adaptive = false;
  private adaptAccum = 0;
  private adaptFrames = 0;
  private adaptUpCount = 0;
  private adaptPrevFps = 0;
  private adaptPrevScale = 1;
  private adaptCheck = 0;
  private adaptPause = 0;
  private adaptSlow = 0;

  private tmpPos = { x: 0, z: 0 };
  private mapOthers: Array<{ x: number; z: number; color: string }> = [];
  private readonly noopPedHit = (): void => undefined;

  private settings: Settings;
  private input: InputManager;
  private touchMode = false;
  private touch: TouchControls | null = null;
  private audio = new AudioEngine();
  private hud: HUD;
  private minimap!: Minimap;
  private menus: Menus;

  private vehicles: Vehicle[] = [];
  private nextVehicleId = 1;
  private traffic: TrafficSystem;
  private peds: PedSystem;
  private police: PoliceSystem;

  private characters: RuntimeChar[] = [];
  private activeChar = 0;

  private phase: 'title' | 'intro' | 'playing' = 'title';
  private paused = false;
  private pauseAt = 0;
  private respawning = false;
  private deathTimer = 0;
  private fadeAlpha = 0;
  private fadeTarget = 0;

  private missionsCompleted = 0;
  private activeMission: ActiveMission | null = null;
  private flags = { introSeen: false, endingSeen: false };
  private pendingEnding: number | null = null;

  private fireCooldown = 0;
  private reloadTimer = 0;
  private punchTimer = 0;
  private meleeCooldown = 0;
  private crashCooldown = 0;
  private escapeHintCd = 0;
  private switchHintCd = 0;
  private crimeCooldowns: Record<string, number> = {};

  private currentSprinting = false;
  private currentAiming = false;
  /** Roblox-style shift lock: mouse drives the camera while locked. */
  private shiftLock = false;
  private framePrompt: string | null = null;
  private frameHold: { label: string; value: number } | null = null;
  private frameOwnsInteract = false;

  private missionVehicleIds: number[] = [];
  private markerGroup = new THREE.Group();
  private markerRing!: THREE.Mesh;
  private markerGem!: THREE.Mesh;
  private markerBeam!: THREE.Mesh;
  private tracers: Tracer[] = [];
  private nextTracer = 0;

  private autoSaveFailedOnce = false;

  constructor(private canvas: HTMLCanvasElement) {
    const uiRoot = document.getElementById('ui-root')!;
    this.settings = loadSettings();
    this.gpu = detectGpu();
    this.tier = resolveTier(this.settings.quality, this.gpu);
    this.preset = QUALITY_PRESETS[this.tier];
    this.qualityApplied = this.settings.quality;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: this.preset.antialias,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(this.clampPixelRatio(1));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.city = buildCity(this.scene, this.preset.rich);
    this.cameraRig = new CameraRig(window.innerWidth / window.innerHeight);
    this.cameraRig.colliders = this.city.colliders;

    this.input = new InputManager(this.settings.bindings);
    this.input.attach(canvas);
    this.input.mouseNeedsLock = false;
    this.touchMode = detectTouchMode();
    this.input.touchMode = this.touchMode;
    if (this.touchMode) {
      this.input.mouseNeedsLock = false;
      document.documentElement.classList.add('touch-mode');
      this.touch = new TouchControls(uiRoot, this.input, canvas, () => this.pauseGame());
    }
    this.input.onAnyInput = () => this.audio.ensure();
    this.input.onBindingsChanged = (b) => {
      this.settings.bindings = b;
      this.input.setBindings(b);
      saveSettings(this.settings);
      this.menus.refreshControls();
    };
    this.audio.setVolumes(this.settings.music, this.settings.sfx);
    this.cameraRig.shakeScale = this.settings.shake;

    this.hud = new HUD(uiRoot, (s, t) => this.minimap.draw(s, t));
    this.minimap = new Minimap(this.hud.minimapCanvas, this.city.blocks);

    this.menus = new Menus(uiRoot, this.input, this.settings, {
      onNewGame: () => this.onNewGame(),
      onContinue: () => this.onContinue(),
      onResume: () => this.resumeGame(),
      onSave: () => this.onSave(),
      onLoad: () => this.onLoad(),
      onRestartMission: () => this.onRestartMission(),
      onQuitToTitle: () => this.onQuitToTitle(),
      onApplySettings: () => this.applySettings(),
      onIntroDone: () => this.onIntroDone(),
    });
    this.input.onCaptureState = (a) => {
      // Menus handles the visual state; Game only needs to keep the menu reference in sync.
      void a;
    };

    this.vehicles = [];
    this.peds = new PedSystem(this.scene, this.city.colliders, this.city.blocks);
    this.traffic = new TrafficSystem(
      this.scene,
      this.vehicles,
      () => this.nextVehicleId++,
      this.city.colliders,
      () => this.peds.peds
    );
    this.police = new PoliceSystem(
      this.scene,
      this.vehicles,
      () => this.nextVehicleId++,
      this.city.colliders
    );
    this.police.onCopDisabled = () => {
      this.hud.toast('Police cruiser disabled', 1800);
      this.cameraRig.addTrauma(0.28);
      this.audio.crash(1.1);
    };

    // characters
    this.characters = CHARACTERS.map((def) => {
      const rig = new CharacterRig(def);
      rig.setVisible(false);
      this.scene.add(rig.group);
      rig.setPosition(def.startX, groundHeightAt(def.startX, def.startZ), def.startZ, def.startYaw);
      return {
        def,
        rig,
        x: def.startX,
        z: def.startZ,
        yaw: def.startYaw,
        jumpY: 0,
        vy: 0,
        onGround: true,
        health: 100,
        money: def.startingMoney,
        weapon: 0,
        ammo: WEAPONS.map((w) => w.magSize),
        reserve: WEAPONS.map((w) => w.reserveStart),
        inVehicle: null,
        velX: 0,
        velZ: 0,
        stepTimer: 0,
      };
    });

    this.peds.init(this.preset.peds);
    this.buildMarker();
    this.buildTracers();
    this.resetWorldVehicles();
    this.traffic.setDesired(this.preset.traffic);
    this.traffic.init();
    this.applyQuality();

    window.addEventListener('resize', () => this.onResize());
    window.addEventListener('keydown', this.onKeyDown);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    document.addEventListener('pointerlockerror', this.onPointerLockError);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      if (this.phase === 'playing' && !this.paused) this.pauseGame();
      this.hud.banner('GRAPHICS INTERRUPTED', 'Reload the page to continue', 5000);
    });
    document.addEventListener('visibilitychange', () => {
      // Hidden tab: stop the simulation, the audio and the pointer lock.
      if (document.hidden && this.phase === 'playing' && !this.paused && !this.respawning) this.pauseGame();
    });
    this.showTitleScreen();
    this.clock.start();
    requestAnimationFrame(() => this.frame());
  }

  // -------------------------------------------------------------------------
  // setup helpers
  // -------------------------------------------------------------------------

  private active(): RuntimeChar {
    return this.characters[this.activeChar];
  }

  private findVehicle(id: number): Vehicle | null {
    for (const v of this.vehicles) if (v.id === id) return v;
    return null;
  }

  private buildMarker(): void {
    const ringMat = new THREE.MeshBasicMaterial({ color: '#ffb84d' });
    this.markerRing = new THREE.Mesh(new THREE.TorusGeometry(1.45, 0.1, 8, 30), ringMat);
    this.markerRing.rotation.x = -Math.PI / 2;
    this.markerRing.position.y = 0.12;
    const beamMat = new THREE.MeshBasicMaterial({
      color: '#ffb84d',
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.markerBeam = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 0.75, 10, 14, 1, true), beamMat);
    this.markerBeam.position.y = 5.1;
    this.markerGem = new THREE.Mesh(new THREE.OctahedronGeometry(0.45), new THREE.MeshBasicMaterial({ color: '#ffd27a' }));
    this.markerGem.position.y = 2.5;
    this.markerGroup.add(this.markerRing, this.markerBeam, this.markerGem);
    this.markerGroup.visible = false;
    this.scene.add(this.markerGroup);
  }

  private buildTracers(): void {
    for (let i = 0; i < 6; i++) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const mat = new THREE.LineBasicMaterial({ color: '#ffe2a0', transparent: true, opacity: 0.9, depthWrite: false });
      const line = new THREE.Line(geo, mat);
      line.visible = false;
      line.frustumCulled = false;
      this.scene.add(line);
      this.tracers.push({ line, life: 0 });
    }
  }

  private spawnTracer(ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    const t = this.tracers[this.nextTracer % this.tracers.length];
    this.nextTracer += 1;
    const attr = t.line.geometry.getAttribute('position') as THREE.BufferAttribute;
    attr.setXYZ(0, ax, ay, az);
    attr.setXYZ(1, bx, by, bz);
    attr.needsUpdate = true;
    t.life = 0.08;
    t.line.visible = true;
    (t.line.material as THREE.LineBasicMaterial).opacity = 0.95;
  }

  private updateTracers(dt: number): void {
    for (const t of this.tracers) {
      if (!t.line.visible) continue;
      t.life -= dt;
      if (t.life <= 0) t.line.visible = false;
      else (t.line.material as THREE.LineBasicMaterial).opacity = Math.max(0, t.life / 0.08) * 0.95;
    }
  }

  private resetWorldVehicles(): void {
    for (let i = this.vehicles.length - 1; i >= 0; i--) {
      const v = this.vehicles[i];
      if (v.driver === 'ai') continue;
      this.scene.remove(v.mesh);
      this.vehicles.splice(i, 1);
    }
    this.missionVehicleIds = [];
    for (const ch of this.characters) ch.inVehicle = null;
    this.traffic.spawnParked('auto', LANDMARKS.vickyAuto.x, LANDMARKS.vickyAuto.z, 0);
    this.traffic.spawnParked('sedan', LANDMARKS.meeraCar.x, LANDMARKS.meeraCar.z, Math.PI / 2);
  }

  private spawnRegularVehicle(kind: VehicleKind, x: number, z: number, yaw: number): Vehicle {
    const v = new Vehicle(this.nextVehicleId++, kind);
    v.x = x;
    v.z = z;
    v.yaw = yaw;
    v.driver = 'none';
    v.syncMesh();
    this.vehicles.push(v);
    this.scene.add(v.mesh);
    return v;
  }

  private spawnMissionVehicle(kind: VehicleKind, x: number, z: number, yaw: number): Vehicle {
    const v = this.spawnRegularVehicle(kind, x, z, yaw);
    this.missionVehicleIds.push(v.id);
    return v;
  }

  private clearMissionVehicles(): void {
    for (const id of this.missionVehicleIds) {
      const idx = this.vehicles.findIndex((v) => v.id === id);
      if (idx < 0) continue;
      const v = this.vehicles[idx];
      for (const ch of this.characters) {
        if (ch.inVehicle === id) {
          ch.inVehicle = null;
          ch.x = v.x;
          ch.z = v.z;
          ch.yaw = v.yaw;
        }
      }
      this.scene.remove(v.mesh);
      this.vehicles.splice(idx, 1);
    }
    this.missionVehicleIds = [];
  }

  private findFreeSpot(x: number, z: number): { x: number; z: number } {
    const offsets: Array<[number, number]> = [[0, 2], [2, 0], [-2, 0], [0, -2], [2, 2], [-2, -2]];
    for (const [ox, oz] of offsets) {
      const p = { x: x + ox, z: z + oz };
      const hit = resolveCircle(p, 0.45, this.city.colliders);
      if (hit) continue;
      const cl = clampToWorld(p.x, p.z);
      if (Math.abs(cl.x - p.x) < 0.01 && Math.abs(cl.z - p.z) < 0.01) return { x: p.x, z: p.z };
    }
    const p = { x, z };
    resolveCircle(p, 0.45, this.city.colliders);
    return clampToWorld(p.x, p.z);
  }

  // -------------------------------------------------------------------------
  // title / flow
  // -------------------------------------------------------------------------

  private continueLabel(): string | null {
    const latest = latestSlot();
    if (!latest) return null;
    const d = latest.data;
    return `CONTINUE · ${latest.slot === 'auto' ? 'AUTOSAVE' : 'MANUAL SAVE'} · ${d.missionsCompleted}/4 MISSIONS`;
  }

  private pauseSaveLabel(): string | null {
    const latest = latestSlot();
    if (!latest) return null;
    const d = latest.data;
    return `Save available: ${d.missionsCompleted}/4 missions · ${latest.slot === 'auto' ? 'autosave' : 'manual save'}`;
  }

  private showTitleScreen(): void {
    this.phase = 'title';
    this.paused = false;
    this.respawning = false;
    this.deathTimer = 0;
    this.activeMission = null;
    this.pendingEnding = null;
    this.fadeAlpha = 0;
    this.fadeTarget = 0;
    this.hud.setFade(0);
    this.hud.setVisible(false);
    this.hud.setClickCapture(false);
    this.hud.clearDialogue();
    this.cameraRig.mode = 'title';
    this.cameraRig.trauma = 0;
    this.markerGroup.visible = false;
    for (const c of this.characters) c.rig.setVisible(false);
    this.menus.showTitle(this.continueLabel());
  }

  private applySettings(): void {
    this.audio.ensure();
    this.audio.setVolumes(this.settings.music, this.settings.sfx);
    this.cameraRig.shakeScale = this.settings.shake;
    this.input.setBindings(this.settings.bindings);
    saveSettings(this.settings);
    if (this.settings.quality !== this.qualityApplied) {
      this.qualityApplied = this.settings.quality;
      this.applyQuality();
    }
  }

  // -------------------------------------------------------------------------
  // graphics quality / resolution
  // -------------------------------------------------------------------------

  private clampPixelRatio(scale: number): number {
    const base = Math.min(window.devicePixelRatio || 1, this.preset.maxPixelRatio);
    return Math.max(0.35, base * scale);
  }

  private applyRenderScale(): void {
    this.renderer.setPixelRatio(this.clampPixelRatio(this.renderScale));
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
  }

  /** Apply the active quality preset to the live scene (safe to call mid-game). */
  private applyQuality(): void {
    this.tier = resolveTier(this.settings.quality, this.gpu);
    this.preset = QUALITY_PRESETS[this.tier];
    const p = this.preset;
    if (this.scene.fog instanceof THREE.Fog) {
      this.scene.fog.near = p.fogNear;
      this.scene.fog.far = p.fogFar;
    }
    this.cameraRig.camera.far = p.cameraFar;
    this.cameraRig.camera.updateProjectionMatrix();
    this.traffic.setDesired(p.traffic);
    this.peds.cullDist = p.entityCull;
    this.peds.setActiveLimit(p.peds);
    this.minimap.setRefreshHz(p.minimapHz);
    // Rich High extras: real sun shadows and clouds. (Finer textures and trees load at boot.)
    this.city.extras.visible = p.rich;
    if (this.renderer.shadowMap.enabled !== p.rich) {
      this.renderer.shadowMap.enabled = p.rich;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      this.city.sun.castShadow = p.rich;
      // Materials recompile once when shadow support switches on or off.
      this.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh && m.material && !Array.isArray(m.material)) m.material.needsUpdate = true;
      });
    }
    // "Auto" always adapts; explicit Low/Medium presets adapt too, High stays fixed.
    const auto = this.settings.quality === 'auto';
    this.adaptive = auto || this.tier !== 'high';
    this.minRenderScale = this.tier === 'high' ? (auto ? 0.6 : 0.8) : p.minRenderScale;
    this.renderScale = 1;
    this.adaptAccum = 0;
    this.adaptFrames = 0;
    this.adaptUpCount = 0;
    this.adaptPrevScale = 1;
    this.adaptCheck = 0;
    this.adaptPause = 0;
    this.adaptSlow = 0;
    this.applyRenderScale();
  }

  /**
   * Dynamic resolution that never blurs for nothing. A small step down is tried
   * only after a slow spell (< 24 FPS for three 1 s windows in a row), then
   * measured: if the drop did not raise FPS by at least 25 %, the frame rate is
   * limited by something else (browser frame cap, CPU), so the step is undone
   * and full resolution is kept for a minute. It climbs back when FPS > 42.
   */
  private updateAdaptive(rawDt: number): void {
    if (rawDt > 0.5) return; // tab was hidden or the page stalled
    this.adaptAccum += rawDt;
    this.adaptFrames += 1;
    if (this.adaptAccum < 1.0) return;
    const fps = this.adaptFrames / this.adaptAccum;
    this.adaptAccum = 0;
    this.adaptFrames = 0;
    if (!this.adaptive) return;
    if (this.adaptPause > 0) {
      this.adaptPause -= 1;
      return;
    }
    if (this.adaptCheck > 0) {
      this.adaptCheck -= 1;
      if (this.adaptCheck === 0) {
        // Judge the last drop: keep it only if it clearly made the game faster.
        if (fps < this.adaptPrevFps * 1.25) {
          // Frame rate is limited by something else (browser cap, CPU): full sharpness.
          this.renderScale = 1;
          this.applyRenderScale();
          this.adaptPause = 60; // do not try again for a while
        } else {
          this.adaptPrevFps = fps;
          this.adaptPrevScale = this.renderScale;
        }
      }
      return;
    }
    // Only a slow spell that lasts three windows in a row is worth a try.
    if (fps < 24) this.adaptSlow += 1;
    else this.adaptSlow = 0;
    if (this.adaptSlow >= 3 && this.renderScale > this.minRenderScale + 0.001) {
      this.adaptSlow = 0;
      this.adaptPrevFps = fps;
      this.adaptPrevScale = this.renderScale;
      this.renderScale = Math.max(this.minRenderScale, this.renderScale - 0.08);
      this.adaptCheck = 2; // judge the drop after two windows (2 s)
      this.adaptUpCount = 0;
      this.applyRenderScale();
    } else if (fps > 42 && this.renderScale < 0.999) {
      this.adaptUpCount += 1;
      if (this.adaptUpCount >= 2) {
        this.adaptUpCount = 0;
        this.renderScale = Math.min(1, this.renderScale + 0.05);
        this.applyRenderScale();
      }
    } else {
      this.adaptUpCount = 0;
    }
  }

  private onNewGame(): void {
    this.audio.ensure();
    this.onShiftLockLost();
    this.input.clearState();
    this.input.cancelCapture();
    this.menus.hideAll();
    this.hud.clearDialogue();
    this.police.clear();
    this.clearMissionVehicles();
    this.resetWorldVehicles();
    for (const c of this.characters) {
      c.x = c.def.startX;
      c.z = c.def.startZ;
      c.yaw = c.def.startYaw;
      c.jumpY = 0;
      c.vy = 0;
      c.onGround = true;
      c.health = 100;
      c.money = c.def.startingMoney;
      c.weapon = 0;
      for (let w = 0; w < WEAPONS.length; w++) {
        c.ammo[w] = WEAPONS[w].magSize;
        c.reserve[w] = WEAPONS[w].reserveStart;
      }
      c.inVehicle = null;
      c.velX = 0;
      c.velZ = 0;
      c.stepTimer = 0;
      c.rig.setVisible(false);
      c.rig.setPosition(c.x, groundHeightAt(c.x, c.z), c.z, c.yaw);
    }
    this.activeChar = 0;
    this.missionsCompleted = 0;
    this.flags = { introSeen: false, endingSeen: false };
    this.activeMission = null;
    this.pendingEnding = null;
    this.respawning = false;
    this.deathTimer = 0;
    this.fadeAlpha = 0;
    this.fadeTarget = 0;
    this.hud.setFade(0);
    this.crimeCooldowns = {};
    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.punchTimer = 0;
    this.meleeCooldown = 0;
    this.audio.stopEngine();
    this.audio.setSiren(false, 0);
    this.audio.setMusicIntensity(0);
    this.cameraRig.trauma = 0;
    this.phase = 'intro';
    this.hud.setVisible(false);
    this.markerGroup.visible = false;
    this.menus.showIntro();
  }

  private onIntroDone(): void {
    this.audio.ensure();
    this.menus.hideAll();
    this.input.clearState();
    this.phase = 'playing';
    this.paused = false;
    this.flags.introSeen = true;
    this.activeChar = 0;
    this.hud.setVisible(true);
    this.applyActiveCharacter(true, false);
    this.audio.setMusicIntensity(0);
    this.autoSave(false);
    this.hud.banner('DHOBI LANE', 'Find Kaka at the gold marker');
    this.hud.say('KAKA (PHONE)', 'Vicky! Where are you? Get to the garage — we need to talk.');
    this.requestPointerLock();
  }

  private onContinue(): void {
    this.audio.ensure();
    const latest = latestSlot();
    if (!latest) return;
    const res = loadFromSlot(latest.slot);
    if (!res.data) return;
    this.menus.hideAll();
    this.input.clearState();
    this.applySave(res.data);
    this.phase = 'playing';
    this.paused = false;
    this.hud.setVisible(true);
    this.applyActiveCharacter(true, false);
    this.fadeAlpha = 0;
    this.fadeTarget = 0;
    this.hud.setFade(0);
    this.audio.setMusicIntensity(0);
    this.hud.banner(districtAt(this.active().x, this.active().z).toUpperCase(), 'Welcome back');
    if (res.usedBackup) this.hud.toast('Primary save was damaged — loaded the backup.', 3800);
    this.requestPointerLock();
  }

  private makeSaveData(): SaveData {
    const characters = this.characters.map((c) => {
      const v = c.inVehicle !== null ? this.findVehicle(c.inVehicle) : null;
      return {
        id: c.def.id,
        x: v ? v.x : c.x,
        z: v ? v.z : c.z,
        yaw: v ? v.yaw : c.yaw,
        health: Math.max(1, Math.round(c.health)),
        money: Math.round(c.money),
        weapon: c.weapon,
        weapons: c.ammo.map((a, wi) => ({ ammo: Math.round(a), reserve: Math.round(c.reserve[wi]) })),
        vehicleKind: v ? v.kind : null,
      };
    });
    return {
      version: 2,
      savedAt: Date.now(),
      activeChar: this.activeChar,
      characters,
      missionsCompleted: this.missionsCompleted,
      flags: { ...this.flags },
    };
  }

  private applySave(data: SaveData): void {
    this.police.clear();
    this.clearMissionVehicles();
    this.resetWorldVehicles();
    this.activeMission = null;
    this.pendingEnding = null;
    this.respawning = false;
    this.deathTimer = 0;
    this.crimeCooldowns = {};
    this.fireCooldown = 0;
    this.reloadTimer = 0;
    this.punchTimer = 0;
    this.meleeCooldown = 0;
    this.hud.clearDialogue();
    for (let i = 0; i < this.characters.length; i++) {
      const c = this.characters[i];
      const sc = data.characters[i];
      c.x = sc.x;
      c.z = sc.z;
      c.yaw = sc.yaw;
      c.health = sc.health;
      c.money = sc.money;
      c.weapon = Math.min(WEAPONS.length - 1, Math.max(0, sc.weapon));
      for (let w = 0; w < WEAPONS.length; w++) {
        c.ammo[w] = sc.weapons[w]?.ammo ?? WEAPONS[w].magSize;
        c.reserve[w] = sc.weapons[w]?.reserve ?? WEAPONS[w].reserveStart;
      }
      c.inVehicle = null;
      c.jumpY = 0;
      c.vy = 0;
      c.onGround = true;
      c.velX = 0;
      c.velZ = 0;
      c.stepTimer = 0;
      c.rig.setVisible(false);
      c.rig.setPosition(c.x, groundHeightAt(c.x, c.z), c.z, c.yaw);
    }
    for (let i = 0; i < this.characters.length; i++) {
      const c = this.characters[i];
      const sc = data.characters[i];
      if (sc.vehicleKind && sc.vehicleKind in VEHICLE_SPECS) {
        const v = this.spawnRegularVehicle(sc.vehicleKind as VehicleKind, sc.x, sc.z, sc.yaw);
        c.inVehicle = v.id;
      }
    }
    this.missionsCompleted = data.missionsCompleted;
    this.flags = { ...data.flags };
    this.activeChar = data.activeChar;
  }

  private autoSave(showFailure: boolean): void {
    if (this.activeMission !== null) return;
    const res = saveToSlot('auto', this.makeSaveData());
    if (!res.ok) {
      if (!this.autoSaveFailedOnce || showFailure) {
        this.autoSaveFailedOnce = true;
        this.hud.toast(res.error ?? 'Autosave failed.', 3000);
      }
    }
  }

  private onSave(): { ok: boolean; message: string } {
    if (this.activeMission) return { ok: false, message: 'Finish or restart the mission to save.' };
    const res = saveToSlot('slot1', this.makeSaveData());
    if (!res.ok) return { ok: false, message: res.error ?? 'Save failed.' };
    this.audio.cash();
    return { ok: true, message: 'Game saved to the manual slot.' };
  }

  private onLoad(): { ok: boolean; message: string } {
    const latest = latestSlot();
    if (!latest) return { ok: false, message: 'No saved game to load.' };
    const res = loadFromSlot(latest.slot);
    if (!res.data) return { ok: false, message: 'Could not read the save file.' };
    this.menus.hideAll();
    this.input.clearState();
    this.applySave(res.data);
    this.phase = 'playing';
    this.paused = false;
    this.hud.setVisible(true);
    this.applyActiveCharacter(true, false);
    this.fadeAlpha = 0;
    this.fadeTarget = 0;
    this.hud.setFade(0);
    this.audio.ensure();
    this.hud.banner(districtAt(this.active().x, this.active().z).toUpperCase(), 'Save loaded');
    if (res.usedBackup) this.hud.toast('Primary save was damaged — loaded the backup.', 3800);
    this.requestPointerLock();
    return { ok: true, message: '' };
  }

  private applyActiveCharacter(cut: boolean, showCard: boolean): void {
    const c = this.active();
    this.input.clearState();
    this.currentAiming = false;
    this.currentSprinting = false;
    this.reloadTimer = 0;
    this.punchTimer = 0;
    for (let i = 0; i < this.characters.length; i++) {
      const ch = this.characters[i];
      if (i === this.activeChar) continue;
      // Leaving a character: park the vehicle they were in, remember where they are.
      if (ch.inVehicle !== null) {
        const v = this.findVehicle(ch.inVehicle);
        if (v) {
          v.driver = 'none';
          v.speed = 0;
          v.ai = null;
          v.syncMesh();
          ch.x = v.x;
          ch.z = v.z;
          ch.yaw = v.yaw;
        }
      }
      ch.velX = 0;
      ch.velZ = 0;
      ch.rig.setVisible(false);
    }
    let v: Vehicle | null = null;
    if (c.inVehicle !== null) {
      v = this.findVehicle(c.inVehicle);
      if (!v) c.inVehicle = null;
    }
    if (v) {
      v.driver = 'player';
      v.ai = null;
      c.rig.setVisible(false);
      if (cut) this.cameraRig.snapVehicle(v);
      if (this.audio.ready) this.audio.startEngine();
    } else {
      c.rig.setPosition(c.x, groundHeightAt(c.x, c.z) + c.jumpY, c.z, c.yaw);
      c.rig.setVisible(true);
      if (cut) {
        this.cameraRig.yaw = c.yaw + Math.PI;
        this.cameraRig.pitch = 0.34;
        this.cameraRig.snapOnFoot(c.x, groundHeightAt(c.x, c.z) + c.jumpY, c.z);
      }
      this.audio.stopEngine();
    }
    if (showCard) {
      this.hud.showSwitchCard(c.def);
      this.audio.switchChar();
    }
  }

  private switchCharacter(index: number): void {
    if (index === this.activeChar || this.phase !== 'playing' || this.paused || this.respawning) return;
    if (this.activeMission && this.activeMission.def.id !== 'sagarpur-job') {
      if (this.switchHintCd <= 0) {
        this.hud.toast('Character switching is locked during this mission.', 2000);
        this.switchHintCd = 2.2;
      }
      return;
    }
    this.activeChar = index;
    this.hud.clearDialogue();
    this.applyActiveCharacter(true, true);
  }

  // -------------------------------------------------------------------------
  // pointer lock / pause
  // -------------------------------------------------------------------------

  /** Shift lock (Roblox style): the mouse is captured only while shift lock is on. */
  private requestPointerLock(): void {
    if (this.touchMode || !this.shiftLock) return;
    if (document.pointerLockElement === this.canvas) return;
    try {
      const res = this.canvas.requestPointerLock() as unknown as Promise<void> | undefined;
      if (res && typeof res.catch === 'function') {
        res.catch(() => {
          this.shiftLock = false;
        });
      }
    } catch {
      this.shiftLock = false;
    }
  }

  private onShiftLockLost(): void {
    this.shiftLock = false;
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
  }

  private toggleShiftLock(): void {
    if (this.touchMode) return;
    if (this.shiftLock) {
      this.onShiftLockLost();
      this.audio.uiClick();
    } else {
      this.shiftLock = true;
      this.requestPointerLock();
    }
  }

  private onPointerLockChange = (): void => {
    const locked = document.pointerLockElement === this.canvas;
    if (locked) {
      this.hud.setClickCapture(false);
      return;
    }
    // Lock lost (Esc, Alt-Tab, end of a right-drag): the drag lock is done;
    // shift lock turns off unless the pause menu is holding it for resume.
    this.input.clearDragLock();
    if (!this.paused) this.shiftLock = false;
  };

  private onPointerLockError = (): void => {
    this.shiftLock = false;
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (e.code !== 'Escape') return;
    if (this.input.captureAction) return;
    if (this.phase !== 'playing') return;
    if (this.paused) {
      if (performance.now() - this.pauseAt < 220) return;
      if (this.menus.screen === 'pause') this.resumeGame();
      else if (this.menus.screen === 'settings' || this.menus.screen === 'controls') this.menus.backFromSub();
      return;
    }
    if (!this.respawning) this.pauseGame();
  };

  private pauseGame(): void {
    if (this.phase !== 'playing' || this.paused) return;
    this.paused = true;
    this.pauseAt = performance.now();
    this.input.clearState();
    this.input.cancelCapture();
    this.audio.stopEngine();
    this.audio.setSiren(false, 0);
    this.hud.setClickCapture(false);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.menus.showPause({
      inMission: this.activeMission !== null,
      saveLabel: this.pauseSaveLabel(),
    });
  }

  private resumeGame(): void {
    if (this.phase !== 'playing') return;
    this.menus.hideAll();
    this.paused = false;
    this.input.clearState();
    this.audio.ensure();
    this.requestPointerLock();
  }

  private onRestartMission(): void {
    const idx = this.missionsCompleted;
    const hadMission = this.activeMission !== null;
    this.menus.hideAll();
    this.paused = false;
    this.input.clearState();
    if (!hadMission) {
      this.resumeGame();
      return;
    }
    this.abortMission();
    this.audio.ensure();
    this.requestPointerLock();
    this.startMission(idx);
  }

  private onQuitToTitle(): void {
    if (this.phase === 'playing' && this.activeMission === null && !this.respawning) this.autoSave(false);
    this.clearMissionVehicles();
    for (const ch of this.characters) {
      if (ch.inVehicle !== null) {
        const v = this.findVehicle(ch.inVehicle);
        if (v) {
          v.driver = 'none';
          v.speed = 0;
          v.ai = null;
        }
        ch.inVehicle = null;
      }
    }
    this.police.clear();
    this.activeMission = null;
    this.pendingEnding = null;
    this.respawning = false;
    this.deathTimer = 0;
    this.paused = false;
    this.input.clearState();
    this.input.cancelCapture();
    this.audio.stopEngine();
    this.audio.setSiren(false, 0);
    this.audio.setMusicIntensity(0);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.hud.clearDialogue();
    this.showTitleScreen();
  }

  // -------------------------------------------------------------------------
  // mission logic
  // -------------------------------------------------------------------------

  private getActiveMarker(): { x: number; z: number } | null {
    if (this.activeMission) {
      const step = this.activeMission.def.steps[this.activeMission.stepIndex];
      return step.marker ?? null;
    }
    if (this.missionsCompleted < MISSIONS.length) return MISSIONS[this.missionsCompleted].startMarker;
    return null;
  }

  private getObjectiveInfo(): { tag: string; title: string; text: string; hint: string; visible: boolean } {
    if (this.activeMission) {
      const am = this.activeMission;
      const step = am.def.steps[am.stepIndex];
      const wrong = step.char !== undefined && step.char !== this.activeChar;
      let hint = '';
      if (wrong && step.char !== undefined) {
        hint = step.hint ?? `Press ${step.char + 1} to switch to ${CHARACTER_NAMES[step.char]}`;
      }
      return { tag: `MISSION ${am.index + 1} OF 4`, title: am.def.title, text: step.text, hint, visible: true };
    }
    if (this.missionsCompleted < MISSIONS.length) {
      const def = MISSIONS[this.missionsCompleted];
      const wrong = this.activeChar !== def.startChar;
      return {
        tag: 'NEXT MISSION',
        title: def.title,
        text: `Start “${def.title}” at the gold marker.`,
        hint: wrong ? `Press ${def.startChar + 1} to switch to ${CHARACTER_NAMES[def.startChar]}` : '',
        visible: true,
      };
    }
    return {
      tag: 'SURYAPUR',
      title: 'Free roam',
      text: 'All four missions complete. The city is yours.',
      hint: '',
      visible: true,
    };
  }

  private startMission(index: number): void {
    const def = MISSIONS[index];
    if (!def) return;
    this.hud.clearDialogue();
    this.activeMission = { def, index, stepIndex: 0, holdProgress: 0 };

    if (def.id === 'sagarpur-job') {
      // Finale: stage all three at the docks, Vicky brings the van from Kaka's garage.
      this.clearMissionVehicles();
      for (const ch of this.characters) {
        if (ch.inVehicle !== null) {
          const v = this.findVehicle(ch.inVehicle);
          if (v) {
            v.driver = 'none';
            v.speed = 0;
            v.ai = null;
            v.syncMesh();
          }
          ch.inVehicle = null;
        }
        ch.health = 100;
        ch.jumpY = 0;
        ch.vy = 0;
        ch.onGround = true;
        ch.velX = 0;
        ch.velZ = 0;
      }
      const vicky = this.characters[0];
      const vSpot = this.findFreeSpot(-67.5, -25.5);
      vicky.x = vSpot.x;
      vicky.z = vSpot.z;
      vicky.yaw = Math.PI * 0.75;
      this.spawnMissionVehicle('van', -60, -24, 0);
      const meera = this.characters[1];
      const mB = this.findFreeSpot(LANDMARKS.docksStagingB.x, LANDMARKS.docksStagingB.z);
      meera.x = mB.x;
      meera.z = mB.z;
      meera.yaw = Math.PI / 2;
      const dev = this.characters[2];
      const dC = this.findFreeSpot(LANDMARKS.docksStagingC.x, LANDMARKS.docksStagingC.z);
      dev.x = dC.x;
      dev.z = dC.z;
      dev.yaw = Math.PI / 2;
      this.activeChar = 0;
      this.applyActiveCharacter(true, false);
    } else {
      const c = this.active();
      if (c.inVehicle !== null) {
        // Conversations happen on foot.
        const v = this.findVehicle(c.inVehicle);
        if (v) {
          v.driver = 'none';
          v.speed = 0;
        }
        c.inVehicle = null;
        this.applyActiveCharacter(true, false);
      }
    }

    this.hud.banner(`MISSION ${index + 1} OF 4`, def.title, 3200);
    this.audio.switchChar();
    this.hud.sayMany(def.startDialogue);
    const step0 = def.steps[0];
    if (step0.onStart) this.hud.sayMany(step0.onStart);
  }

  private completeStep(): void {
    const am = this.activeMission;
    if (!am) return;
    const def = am.def;
    const step = def.steps[am.stepIndex];
    am.holdProgress = 0;
    if (step.reward) {
      const c = this.active();
      c.money += step.reward;
      this.audio.cash();
      this.hud.toast(`+₹${step.reward.toLocaleString('en-IN')}`, 2000);
    }
    if (step.alarm && step.alarm > 0) {
      this.police.setWanted(step.alarm);
      this.audio.uiClick();
    }
    if (am.stepIndex + 1 >= def.steps.length) {
      // Fresh closing dialogue: earlier queued lines can lag behind fast play.
      this.hud.clearDialogue();
      if (step.onDone && step.onDone.length > 0) this.hud.sayMany(step.onDone);
      this.finishMission();
      return;
    }
    if (step.onDone && step.onDone.length > 0) this.hud.sayMany(step.onDone);
    am.stepIndex += 1;
    const next = def.steps[am.stepIndex];
    if (next.onStart) this.hud.sayMany(next.onStart);
  }

  private finishMission(): void {
    const am = this.activeMission;
    if (!am) return;
    const def = am.def;
    const index = am.index;
    this.activeMission = null;
    const lead = this.characters[def.lead];
    lead.money += def.reward;
    this.missionsCompleted = Math.min(MISSIONS.length, index + 1);
    this.audio.missionComplete();
    this.audio.cash();
    this.hud.banner('MISSION COMPLETE', def.title, 3200);
    this.police.clear();
    if (def.id === 'sagarpur-job') {
      this.flags.endingSeen = true;
      this.pendingEnding = 3.3;
      this.hud.toast(`+₹${def.reward.toLocaleString('en-IN')} · Case closed`, 3400);
      this.autoSave(true);
    } else {
      const next = MISSIONS[this.missionsCompleted];
      this.hud.toast(`+₹${def.reward.toLocaleString('en-IN')} · Next: ${next.title}`, 3600);
      this.autoSave(true);
    }
  }

  private abortMission(): void {
    if (!this.activeMission) return;
    const def = this.activeMission.def;
    this.activeMission = null;
    this.hud.clearDialogue();
    this.police.clear();
    this.clearMissionVehicles();
    for (const ch of this.characters) {
      if (ch.inVehicle !== null) {
        const v = this.findVehicle(ch.inVehicle);
        if (v) {
          v.driver = 'none';
          v.speed = 0;
          v.ai = null;
          v.syncMesh();
        }
        ch.inVehicle = null;
      }
      ch.health = 100;
      ch.jumpY = 0;
      ch.vy = 0;
      ch.onGround = true;
      ch.velX = 0;
      ch.velZ = 0;
      ch.rig.setVisible(false);
    }
    const lead = this.characters[def.lead];
    const spot = this.findFreeSpot(def.startMarker.x, def.startMarker.z);
    lead.x = spot.x;
    lead.z = spot.z;
    lead.yaw = Math.atan2(def.startMarker.x - spot.x, def.startMarker.z - spot.z);
    lead.rig.setPosition(lead.x, groundHeightAt(lead.x, lead.z), lead.z, lead.yaw);
    this.activeChar = def.lead;
    this.applyActiveCharacter(true, false);
  }

  private failMission(): void {
    if (!this.activeMission) return;
    const def = this.activeMission.def;
    const lead = this.characters[def.lead];
    this.abortMission();
    const bill = Math.min(lead.money, 1500);
    lead.money -= bill;
    this.hud.banner('MISSION FAILED', def.title + ' — try again', 3200);
    this.hud.toast(`Hospital bill: -₹${bill.toLocaleString('en-IN')} · Return to the gold marker`, 3600);
    this.audio.missionFail();
  }

  private updateMission(dt: number): void {
    this.framePrompt = null;
    this.frameHold = null;
    this.frameOwnsInteract = false;
    const c = this.active();
    const keyE = this.touchMode ? 'USE' : prettyBinding(this.input.bindings.interact).toUpperCase();

    if (this.activeMission) {
      const am = this.activeMission;
      const step = am.def.steps[am.stepIndex];
      const right = step.char === undefined || step.char === this.activeChar;
      const m = step.marker;
      const near = m !== undefined && Math.hypot(c.x - m.x, c.z - m.z) <= (step.radius ?? 3.2);

      if (right && near && m) {
        if (step.type === 'interact') {
          this.frameOwnsInteract = true;
          this.framePrompt = `${keyE} — ${step.label ?? 'INTERACT'}`;
          if (this.input.consume('interact', 0.15)) {
            this.completeStep();
            return;
          }
        } else if (step.type === 'hold') {
          this.frameOwnsInteract = true;
          const ht = step.holdTime ?? 2.5;
          if (this.input.held('interact')) {
            am.holdProgress += dt;
            if (am.holdProgress >= ht) {
              am.holdProgress = 0;
              this.completeStep();
              return;
            }
            this.frameHold = { label: step.label ?? 'HOLD', value: am.holdProgress / ht };
          } else {
            am.holdProgress = Math.max(0, am.holdProgress - dt * 2.5);
            if (am.holdProgress > 0.03) this.frameHold = { label: step.label ?? 'HOLD', value: am.holdProgress / ht };
            this.framePrompt = `${keyE} — HOLD TO ${step.label ?? 'INTERACT'}`;
          }
        } else if (step.type === 'enter') {
          this.completeStep();
          return;
        } else if (step.type === 'wantedZeroEnter') {
          if (!this.police.active) {
            this.completeStep();
            return;
          }
          this.framePrompt = 'LOSE THE POLICE FIRST';
          if (this.escapeHintCd <= 0) {
            this.hud.toast('Lose the police before you go in.', 2000);
            this.escapeHintCd = 4;
          }
        }
      }

      if (step.type === 'driveEnter' && right && step.marker) {
        const v = c.inVehicle !== null ? this.findVehicle(c.inVehicle) : null;
        if (v) {
          const d = Math.hypot(v.x - step.marker.x, v.z - step.marker.z);
          if (d <= (step.radius ?? 5.5)) {
            this.completeStep();
            return;
          }
        }
      }
      return;
    }

    if (this.missionsCompleted >= MISSIONS.length) return;
    const def = MISSIONS[this.missionsCompleted];
    if (this.activeChar !== def.startChar) return;
    if (Math.hypot(c.x - def.startMarker.x, c.z - def.startMarker.z) <= def.startRadius) {
      this.frameOwnsInteract = true;
      this.framePrompt = `${keyE} — ${def.startLabel}`;
      if (this.input.consume('interact', 0.15)) {
        this.startMission(this.missionsCompleted);
      }
    }
  }

  private nearestEnterableVehicle(x: number, z: number): Vehicle | null {
    let best: Vehicle | null = null;
    let bd = 4.3;
    for (const v of this.vehicles) {
      if (v.wrecked) continue;
      const d = Math.hypot(v.x - x, v.z - z);
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    return best;
  }

  private updateInteractions(): void {
    const c = this.active();
    const keyE = this.touchMode ? 'USE' : prettyBinding(this.input.bindings.interact).toUpperCase();
    if (this.frameOwnsInteract) return;
    if (c.inVehicle !== null) {
      const v = this.findVehicle(c.inVehicle);
      if (v) {
        if (this.framePrompt === null) this.framePrompt = `${keyE} — EXIT ${v.spec.name.toUpperCase()}`;
        if (this.input.consume('interact', 0.12)) this.exitVehicle();
      }
      return;
    }
    if (this.updateChai(c, keyE)) return;
    const v = this.nearestEnterableVehicle(c.x, c.z);
    if (v) {
      if (this.framePrompt === null) {
        const verb = v.driver === 'ai' ? 'JACK' : v.driver === 'police' ? 'TAKE' : 'ENTER';
        this.framePrompt = `${keyE} — ${verb} ${v.spec.name.toUpperCase()}`;
      }
      if (this.input.consume('interact', 0.12)) this.enterVehicle(v);
    }
  }

  /** Chai stalls top up health for cash when you are on foot. */
  private updateChai(c: RuntimeChar, keyE: string): boolean {
    let best: { x: number; z: number; name: string } | null = null;
    let bd = 3.3;
    for (const s of CHAI_STALLS) {
      const d = Math.hypot(c.x - s.x, c.z - s.z);
      if (d < bd) {
        bd = d;
        best = s;
      }
    }
    if (!best) return false;
    if (c.health >= 100) {
      this.framePrompt = `${keyE} — CHAI ₹${CHAI_COST} · HEALTH FULL`;
      return true;
    }
    if (c.money < CHAI_COST) {
      this.framePrompt = `${keyE} — CHAI ₹${CHAI_COST} · NEED CASH`;
      if (this.input.consume('interact', 0.12)) {
        this.audio.uiClick();
        this.hud.toast('Not enough cash for chai.', 1400);
      }
      return true;
    }
    this.framePrompt = `${keyE} — BUY CHAI ₹${CHAI_COST} · +${CHAI_HEAL} HEALTH`;
    if (this.input.consume('interact', 0.12)) {
      c.money -= CHAI_COST;
      c.health = Math.min(100, c.health + CHAI_HEAL);
      this.audio.drink();
      this.hud.toast(`${best.name} · +${CHAI_HEAL} health · −₹${CHAI_COST}`, 1900);
    }
    return true;
  }

  // -------------------------------------------------------------------------
  // crime / wanted
  // -------------------------------------------------------------------------

  private reportCrime(key: string, points: number, cooldown: number, minDecay?: number): void {
    if ((this.crimeCooldowns[key] ?? 0) > 0) return;
    this.crimeCooldowns[key] = cooldown;
    this.police.reportCrime(points, minDecay);
  }

  private onCopShot(hit: boolean, damage: number): void {
    this.audio.policeShot();
    if (this.respawning) return;
    if (hit) this.damagePlayer(damage, true);
    else this.cameraRig.addTrauma(0.03);
  }

  private damagePlayer(amount: number, flash: boolean): void {
    if (this.respawning) return;
    const c = this.active();
    if (c.health <= 0) return;
    c.health = Math.max(0, c.health - amount);
    if (flash) {
      this.hud.damageFlash();
      this.cameraRig.addTrauma(0.22);
      this.audio.hit();
    }
    if (c.health <= 0) this.triggerDeath();
  }

  private triggerDeath(): void {
    if (this.respawning) return;
    this.respawning = true;
    this.deathTimer = 1.35;
    this.fadeTarget = 1;
    this.input.clearState();
    this.audio.stopEngine();
    this.audio.setSiren(false, 0);
    this.audio.missionFail();
    this.hud.setClickCapture(false);
  }

  private doRespawn(): void {
    const c = this.active();
    if (this.activeMission) {
      const def = this.activeMission.def;
      const lead = this.characters[def.lead];
      this.abortMission();
      const bill = Math.min(lead.money, 1500);
      lead.money -= bill;
      this.hud.banner('MISSION FAILED', def.title + ' — try again', 3200);
      this.hud.toast(`Hospital bill: -₹${bill.toLocaleString('en-IN')} · Return to the gold marker`, 3600);
    } else {
      if (c.inVehicle !== null) {
        const v = this.findVehicle(c.inVehicle);
        if (v) {
          v.driver = 'none';
          v.speed = 0;
          v.ai = null;
          v.syncMesh();
        }
        c.inVehicle = null;
      }
      this.police.clear();
      const spot = this.findFreeSpot(LANDMARKS.hospital.x, LANDMARKS.hospital.z);
      c.x = spot.x;
      c.z = spot.z;
      c.yaw = Math.PI;
      c.health = 100;
      c.jumpY = 0;
      c.vy = 0;
      c.onGround = true;
      c.velX = 0;
      c.velZ = 0;
      const bill = Math.min(c.money, Math.max(600, Math.round(c.money * 0.1)));
      c.money -= bill;
      this.applyActiveCharacter(true, false);
      this.hud.banner('SURYAPUR GENERAL', 'Patched up and billed', 2800);
      this.hud.toast(`Hospital bill: -₹${bill.toLocaleString('en-IN')}`, 2800);
    }
    this.respawning = false;
    this.deathTimer = 0;
    this.fadeTarget = 0;
  }

  // -------------------------------------------------------------------------
  // player: on foot
  // -------------------------------------------------------------------------

  private updateOnFoot(dt: number): void {
    const c = this.active();
    const input = this.input;
    const fireHeld = input.held('fire');
    // Gun pose and crosshair show with shift lock on (or on touch, where FIRE replaces it).
    const aimHeld = fireHeld && (this.shiftLock || this.touchMode);
    const fwd = (input.held('forward') ? 1 : 0) - (input.held('back') ? 1 : 0);
    const strafe = (input.held('right') ? 1 : 0) - (input.held('left') ? 1 : 0);
    const camYaw = this.cameraRig.yaw;
    const fX = -Math.sin(camYaw);
    const fZ = -Math.cos(camYaw);
    const rX = Math.cos(camYaw);
    const rZ = -Math.sin(camYaw);
    let mx = fX * fwd + rX * strafe;
    let mz = fZ * fwd + rZ * strafe;
    const ml = Math.hypot(mx, mz);
    if (ml > 1) {
      mx /= ml;
      mz /= ml;
    }
    const sprinting = input.held('sprint') && fwd > 0 && !aimHeld;
    this.currentSprinting = sprinting;
    this.currentAiming = aimHeld;
    const maxSpeed = sprinting ? 7.1 : 4.3;
    const k = 1 - Math.exp(-(ml > 0.01 ? 13 : 16) * dt);
    c.velX += (mx * maxSpeed - c.velX) * k;
    c.velZ += (mz * maxSpeed - c.velZ) * k;
    if (ml < 0.01 && Math.hypot(c.velX, c.velZ) < 0.06) {
      c.velX = 0;
      c.velZ = 0;
    }

    const pos = this.tmpPos;
    pos.x = c.x + c.velX * dt;
    pos.z = c.z + c.velZ * dt;
    resolveCircle(pos, 0.42, this.city.colliders);
    const cl = clampToWorld(pos.x, pos.z);
    c.x = cl.x;
    c.z = cl.z;

    // Jump (buffered lightly) and gravity
    if (c.onGround && input.consume('jump', 0.12)) {
      c.vy = 5.7;
      c.onGround = false;
      this.audio.jump();
    }
    if (!c.onGround) {
      c.vy -= 18 * dt;
      c.jumpY += c.vy * dt;
      if (c.jumpY <= 0) {
        c.jumpY = 0;
        c.vy = 0;
        c.onGround = true;
        this.audio.land();
        this.cameraRig.addTrauma(0.05);
      }
    }

    const speed = Math.hypot(c.velX, c.velZ);
    let targetYaw = c.yaw;
    if (aimHeld) targetYaw = Math.atan2(fX, fZ);
    else if (speed > 0.5) targetYaw = Math.atan2(c.velX, c.velZ);
    if (aimHeld || speed > 0.5) {
      c.yaw += shortestAngle(c.yaw, targetYaw) * (1 - Math.exp(-14 * dt));
    }

    if (speed > 1 && c.onGround) {
      c.stepTimer -= dt * (sprinting ? 1.5 : 1);
      if (c.stepTimer <= 0) {
        c.stepTimer = 0.42;
        this.audio.footstep(sprinting);
      }
    } else {
      c.stepTimer = 0;
    }

    this.updateWeapon(dt, fireHeld);
  }

  private curWeapon(c: RuntimeChar): WeaponSpec {
    return WEAPONS[c.weapon] ?? WEAPONS[0];
  }

  private tickReload(dt: number): void {
    if (this.reloadTimer <= 0) return;
    this.reloadTimer -= dt;
    if (this.reloadTimer > 0) return;
    const c = this.active();
    const w = this.curWeapon(c);
    const need = w.magSize - c.ammo[c.weapon];
    const take = Math.min(need, c.reserve[c.weapon]);
    c.ammo[c.weapon] += take;
    c.reserve[c.weapon] -= take;
    this.reloadTimer = 0;
  }

  private startReload(): void {
    const c = this.active();
    const w = this.curWeapon(c);
    if (this.reloadTimer > 0 || c.ammo[c.weapon] >= w.magSize || c.reserve[c.weapon] <= 0) return;
    this.reloadTimer = w.reloadTime;
    this.audio.reload();
  }

  private tryShoot(held: boolean): void {
    if (!held || this.reloadTimer > 0 || this.punchTimer > 0.1) return;
    const c = this.active();
    const w = this.curWeapon(c);
    if (c.ammo[c.weapon] > 0) {
      if (this.fireCooldown <= 0) this.fire();
    } else if (this.input.pressed('fire')) {
      if (c.reserve[c.weapon] > 0) this.startReload();
      else {
        this.audio.uiClick();
        this.hud.toast('No ammo', 1200);
      }
    }
  }

  private handleWeaponKeys(): void {
    if (!this.input.pressed('weaponNext')) return;
    const c = this.active();
    c.weapon = (c.weapon + 1) % WEAPONS.length;
    this.reloadTimer = 0;
    this.fireCooldown = Math.max(this.fireCooldown, 0.18);
    this.audio.uiClick();
    this.hud.toast(this.curWeapon(c).name, 1100);
  }

  private tryMelee(): void {
    if (this.meleeCooldown > 0) return;
    const c = this.active();
    if (c.inVehicle !== null) return;
    this.meleeCooldown = 0.55;
    this.punchTimer = 0.32;
    this.audio.whoosh();
    const camYaw = this.cameraRig.yaw;
    const fx = -Math.sin(camYaw);
    const fz = -Math.cos(camYaw);
    let best: Ped | null = null;
    let bd = 2.7;
    for (const p of this.peds.peds) {
      if (p.state === 'down') continue;
      const rx = p.x - c.x;
      const rz = p.z - c.z;
      const d = Math.hypot(rx, rz);
      if (d > bd || d < 0.01) continue;
      if ((rx * fx + rz * fz) / d < 0.35) continue; // must be in front of the camera
      bd = d;
      best = p;
    }
    if (!best) return;
    let witnessed = false;
    for (const p of this.peds.peds) {
      if (p !== best && p.state !== 'down' && Math.hypot(p.x - c.x, p.z - c.z) < 30) {
        witnessed = true;
        break;
      }
    }
    if (!witnessed) {
      for (const cop of this.police.copPositions()) {
        if (Math.hypot(cop.x - c.x, cop.z - c.z) < 38) {
          witnessed = true;
          break;
        }
      }
    }
    this.peds.knockDown(best, c.x, c.z, 3.4);
    this.peds.scare(best.x, best.z, 18);
    this.audio.hit();
    this.cameraRig.addTrauma(0.16);
    if (witnessed) this.reportCrime('melee', 1, 4, 12);
  }

  private updateWeapon(dt: number, aimHeld: boolean): void {
    this.tickReload(dt);
    if (this.input.pressed('reload')) this.startReload();
    if (this.input.pressed('melee')) this.tryMelee();
    this.tryShoot(aimHeld);
  }

  /** Fires the current weapon. On foot it aims along the camera; in a car along the car. */
  private fire(): void {
    const c = this.active();
    const w = this.curWeapon(c);
    const veh = c.inVehicle !== null ? this.findVehicle(c.inVehicle) : null;
    let dx: number;
    let dz: number;
    let ox: number;
    let oz: number;
    let gy: number;
    if (veh) {
      dx = Math.sin(veh.yaw);
      dz = Math.cos(veh.yaw);
      ox = veh.x + dx * (veh.spec.length * 0.5 + 0.3);
      oz = veh.z + dz * (veh.spec.length * 0.5 + 0.3);
      gy = groundHeightAt(veh.x, veh.z) + 0.95;
    } else {
      const camYaw = this.cameraRig.yaw;
      dx = -Math.sin(camYaw);
      dz = -Math.cos(camYaw);
      ox = c.x;
      oz = c.z;
      gy = groundHeightAt(c.x, c.z) + c.jumpY;
    }
    c.ammo[c.weapon] -= 1;
    this.fireCooldown = w.fireRate;
    if (w.shot === 'smg') this.audio.smgShot();
    else if (w.shot === 'shotgun') this.audio.shotgunShot();
    else this.audio.gunshot();
    this.cameraRig.addTrauma(w.kick);

    let witnessed = false;
    for (const p of this.peds.peds) {
      if (p.state !== 'down' && Math.hypot(p.x - ox, p.z - oz) < 36) {
        witnessed = true;
        break;
      }
    }
    if (!witnessed) {
      for (const cop of this.police.copPositions()) {
        if (Math.hypot(cop.x - ox, cop.z - oz) < 42) {
          witnessed = true;
          break;
        }
      }
    }

    let hitSomeone = false;
    for (let pellet = 0; pellet < w.pellets; pellet++) {
      const ang = (Math.random() - 0.5) * 2 * w.spread;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const rdx = dx * ca - dz * sa;
      const rdz = dx * sa + dz * ca;
      let bestT = raycast2D(ox, oz, rdx, rdz, w.range, this.city.colliders);
      let hitPed: Ped | null = null;
      let hitVehicle: Vehicle | null = null;

      for (const p of this.peds.peds) {
        if (p.state === 'down') continue;
        const rx = p.x - ox;
        const rz = p.z - oz;
        const t = rx * rdx + rz * rdz;
        if (t < 0.8 || t > bestT) continue;
        const px = ox + rdx * t;
        const pz = oz + rdz * t;
        if (Math.hypot(p.x - px, p.z - pz) < 0.58) {
          bestT = t;
          hitPed = p;
          hitVehicle = null;
        }
      }
      for (const v of this.vehicles) {
        if (v.wrecked || v === veh) continue;
        const rx = v.x - ox;
        const rz = v.z - oz;
        const t = rx * rdx + rz * rdz;
        if (t < 0.8 || t > bestT) continue;
        const px = ox + rdx * t;
        const pz = oz + rdz * t;
        const fx = Math.sin(v.yaw);
        const fz = Math.cos(v.yaw);
        const lx = px - v.x;
        const lz = pz - v.z;
        const along = Math.abs(lx * fx + lz * fz);
        const perp = Math.abs(lx * fz - lz * fx);
        if (along < v.spec.length / 2 + 0.2 && perp < v.spec.width / 2 + 0.18) {
          bestT = t;
          hitVehicle = v;
          hitPed = null;
        }
      }

      const endX = ox + rdx * bestT;
      const endZ = oz + rdz * bestT;
      if (pellet < 2) {
        this.spawnTracer(ox + rdx * 0.75, gy + 1.42, oz + rdz * 0.75, endX, gy + 1.28, endZ);
      }

      if (hitPed) {
        this.peds.shoot(hitPed);
        this.audio.hit();
        this.cameraRig.addTrauma(0.14);
        this.reportCrime('shoot-ped', 1, 3, 12);
        this.peds.scare(ox, oz, 26);
        hitSomeone = true;
      } else if (hitVehicle) {
        this.audio.hit();
        this.cameraRig.addTrauma(0.08);
        if (hitVehicle.driver === 'police') {
          this.police.damageCop(hitVehicle, w.copDamage);
          this.reportCrime('cop-shot', 1, 4, 12);
        } else {
          this.reportCrime('gunfire', 1, 6);
        }
        if (hitVehicle.driver === 'ai') hitVehicle.speed *= 0.85;
        this.peds.scare(ox, oz, 26);
        hitSomeone = true;
      }
    }
    if (!hitSomeone && witnessed) {
      this.reportCrime('gunfire', 1, 6);
      this.peds.scare(ox, oz, 26);
    }
  }

  // -------------------------------------------------------------------------
  // player: driving
  // -------------------------------------------------------------------------

  private onVehicleCrash(impact: number): void {
    if (this.crashCooldown > 0) return;
    this.crashCooldown = 0.3;
    this.audio.crash(impact / 12);
    this.cameraRig.addTrauma(Math.min(0.55, 0.14 + impact * 0.02));
    const dmg = Math.max(0, (impact - 6) * 2.1);
    if (dmg > 0.5) this.damagePlayer(dmg, false);
  }

  private updateDriving(dt: number): void {
    const c = this.active();
    const v = c.inVehicle !== null ? this.findVehicle(c.inVehicle) : null;
    if (!v) {
      c.inVehicle = null;
      this.applyActiveCharacter(true, false);
      return;
    }
    this.currentSprinting = false;
    this.currentAiming = false;
    const input = this.input;
    const s = v.spec;
    const throttle = (input.held('forward') ? 1 : 0) - (input.held('back') ? 1 : 0);
    const steerIn = (input.held('left') ? 1 : 0) - (input.held('right') ? 1 : 0);
    const handbrake = input.held('jump');
    const prevSpeed = v.speed;

    if (throttle > 0) {
      if (v.speed < -0.4) v.speed = Math.min(0, v.speed + s.brake * dt);
      else {
        const ratio = Math.max(0, v.speed) / s.maxSpeed;
        v.speed = Math.min(s.maxSpeed, v.speed + s.accel * (1 - ratio * 0.6) * dt);
      }
    } else if (throttle < 0) {
      if (v.speed > 0.4) v.speed = Math.max(0, v.speed - s.brake * dt);
      else v.speed = Math.max(-s.maxReverse, v.speed - s.accel * 0.65 * dt);
    } else {
      const drag = (2.2 + Math.abs(v.speed) * 0.32) * dt;
      if (Math.abs(v.speed) <= drag) v.speed = 0;
      else v.speed -= Math.sign(v.speed) * drag;
    }
    if (handbrake) {
      const hb = 10 * dt;
      if (Math.abs(v.speed) <= hb) v.speed = 0;
      else v.speed -= Math.sign(v.speed) * hb;
    }

    const speedFactor = Math.min(1, Math.abs(v.speed) / Math.max(4, s.maxSpeed * 0.3));
    const steerTarget = steerIn * s.turnRate * speedFactor * (v.speed >= 0 ? 1 : -1) * (handbrake ? 1.3 : 1);
    v.yaw += steerTarget * dt;
    v.steer += (steerIn - v.steer) * (1 - Math.exp(-9 * dt));

    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    v.x += fx * v.speed * dt;
    v.z += fz * v.speed * dt;

    const pos = this.tmpPos;
    pos.x = v.x;
    pos.z = v.z;
    if (resolveCircle(pos, s.width * 0.56, this.city.colliders)) {
      const impact = Math.abs(prevSpeed);
      if (impact > 6.5) this.onVehicleCrash(impact);
      v.speed *= 0.35;
    }
    const cl = clampToWorld(pos.x, pos.z);
    v.x = cl.x;
    v.z = cl.z;

    // Player vehicle vs every other vehicle.
    for (const other of this.vehicles) {
      if (other === v || other.wrecked) continue;
      const dx = v.x - other.x;
      const dz = v.z - other.z;
      const dist = Math.hypot(dx, dz);
      const minD = v.radius * 0.92 + other.radius * 0.92;
      if (dist >= minD || dist < 1e-4) continue;
      const nx = dx / dist;
      const nz = dz / dist;
      const overlap = minD - dist;
      const otherMovable = other.driver !== 'none';
      v.x += nx * overlap * (otherMovable ? 0.55 : 1);
      v.z += nz * overlap * (otherMovable ? 0.55 : 1);
      if (otherMovable) {
        other.x -= nx * overlap * 0.45;
        other.z -= nz * overlap * 0.45;
        if (other.ai) other.speed *= 0.4;
        other.syncMesh();
      }
      const relSpeed = Math.abs(prevSpeed - (other.driver === 'ai' || other.driver === 'police' ? other.speed : 0));
      v.speed *= 0.55;
      if (other.driver === 'police') this.police.damageCop(other, Math.max(8, relSpeed * 1.8));
      if (relSpeed > 4) this.onVehicleCrash(relSpeed * 0.8);
    }
    const cl2 = clampToWorld(v.x, v.z);
    v.x = cl2.x;
    v.z = cl2.z;
    v.syncMesh();
    c.x = v.x;
    c.z = v.z;
    c.yaw = v.yaw;

    this.audio.startEngine();
    this.audio.setEngine(Math.abs(v.speed) / s.maxSpeed, throttle);
    if (input.pressed('horn')) this.audio.horn();
    // Drive-by: fire the current weapon along the vehicle's heading.
    this.tickReload(dt);
    if (input.pressed('reload')) this.startReload();
    this.tryShoot(input.held('fire'));
  }

  private enterVehicle(v: Vehicle): void {
    const c = this.active();
    if (v.wrecked) return;
    const wasAi = v.driver === 'ai';
    const wasCop = v.driver === 'police';
    if (wasAi) {
      this.reportCrime('carjack', 1, 10);
      this.peds.scare(v.x, v.z, 15);
      this.audio.horn();
    } else if (wasCop) {
      // Take the cruiser away from the police system; it stays in the world as your car.
      this.police.releaseCop(v);
      v.animateLights(0, false);
      v.hp = Math.max(v.hp, 100);
      this.reportCrime('cop-car', 1, 12, 14);
      this.peds.scare(v.x, v.z, 18);
      this.audio.horn();
    }
    v.ai = null;
    v.driver = 'player';
    v.speed = wasAi ? Math.min(Math.abs(v.speed), 2) : 0;
    c.inVehicle = v.id;
    c.rig.setVisible(false);
    c.jumpY = 0;
    c.vy = 0;
    c.onGround = true;
    c.velX = 0;
    c.velZ = 0;
    this.audio.startEngine();
    this.cameraRig.snapVehicle(v);
    if (wasCop) this.hud.toast(`${v.spec.name} taken`, 1800);
    else if (wasAi) this.hud.toast(`${v.spec.name} jacked`, 1800);
  }

  private exitVehicle(): void {
    const c = this.active();
    if (c.inVehicle === null) return;
    const v = this.findVehicle(c.inVehicle);
    if (!v) {
      c.inVehicle = null;
      this.applyActiveCharacter(true, false);
      return;
    }
    if (Math.abs(v.speed) > 5.5) {
      this.hud.toast('Slow down to exit', 1200);
      return;
    }
    c.inVehicle = null;
    v.driver = 'none';
    v.ai = null;
    v.speed = 0;
    v.steer = 0;
    v.syncMesh();
    const fx = Math.sin(v.yaw);
    const fz = Math.cos(v.yaw);
    const sx = Math.cos(v.yaw);
    const sz = -Math.sin(v.yaw);
    const side = v.spec.width / 2 + 0.95;
    const candidates: Array<{ x: number; z: number }> = [
      { x: v.x + sx * side, z: v.z + sz * side },
      { x: v.x - sx * side, z: v.z - sz * side },
      { x: v.x - fx * (v.spec.length / 2 + 1.1), z: v.z - fz * (v.spec.length / 2 + 1.1) },
      { x: v.x + fx * (v.spec.length / 2 + 1.1), z: v.z + fz * (v.spec.length / 2 + 1.1) },
    ];
    let chosen: { x: number; z: number } | null = null;
    for (const cand of candidates) {
      const p = { x: cand.x, z: cand.z };
      const hit = resolveCircle(p, 0.42, this.city.colliders);
      const cl = clampToWorld(p.x, p.z);
      if (!hit && Math.abs(cl.x - p.x) < 0.01 && Math.abs(cl.z - p.z) < 0.01) {
        chosen = { x: p.x, z: p.z };
        break;
      }
    }
    if (!chosen) {
      const p = { x: candidates[0].x, z: candidates[0].z };
      resolveCircle(p, 0.42, this.city.colliders);
      chosen = clampToWorld(p.x, p.z);
    }
    c.x = chosen.x;
    c.z = chosen.z;
    c.yaw = v.yaw;
    c.jumpY = 0;
    c.vy = 0;
    c.onGround = true;
    c.velX = 0;
    c.velZ = 0;
    c.rig.setVisible(true);
    this.audio.stopEngine();
    this.cameraRig.snapOnFoot(c.x, groundHeightAt(c.x, c.z), c.z);
    this.cameraRig.pitch = 0.32;
  }

  // -------------------------------------------------------------------------
  // simulation
  // -------------------------------------------------------------------------

  private updateFade(dt: number): void {
    if (Math.abs(this.fadeAlpha - this.fadeTarget) < 0.001) {
      if (this.fadeAlpha !== this.fadeTarget) {
        this.fadeAlpha = this.fadeTarget;
        this.hud.setFade(this.fadeAlpha);
      }
      return;
    }
    const step = 2.4 * dt;
    if (this.fadeAlpha < this.fadeTarget) this.fadeAlpha = Math.min(this.fadeTarget, this.fadeAlpha + step);
    else this.fadeAlpha = Math.max(this.fadeTarget, this.fadeAlpha - step);
    this.hud.setFade(this.fadeAlpha);
  }

  private showEndingOverlay(): void {
    this.pendingEnding = null;
    this.paused = true;
    this.pauseAt = performance.now();
    this.input.clearState();
    this.input.cancelCapture();
    this.audio.stopEngine();
    this.audio.setSiren(false, 0);
    this.audio.setMusicIntensity(0);
    this.hud.setClickCapture(false);
    if (document.pointerLockElement === this.canvas) document.exitPointerLock();
    this.menus.showEnding(ENDING_LINES, () => {
      this.paused = false;
      this.input.clearState();
      this.audio.ensure();
      this.requestPointerLock();
    });
  }

  private handleSwitchKeys(): void {
    const input = this.input;
    if (input.pressed('switchNext')) this.switchCharacter((this.activeChar + 1) % 3);
    else if (input.pressed('char1')) this.switchCharacter(0);
    else if (input.pressed('char2')) this.switchCharacter(1);
    else if (input.pressed('char3')) this.switchCharacter(2);
  }

  private simulate(dt: number): void {
    this.input.tick(dt);
    this.fireCooldown -= dt;
    if (this.punchTimer > 0) this.punchTimer = Math.max(0, this.punchTimer - dt);
    this.meleeCooldown -= dt;
    this.crashCooldown -= dt;
    this.escapeHintCd -= dt;
    this.switchHintCd -= dt;
    for (const k in this.crimeCooldowns) this.crimeCooldowns[k] -= dt;
    this.updateFade(dt);

    if (this.pendingEnding !== null) {
      this.pendingEnding -= dt;
      if (this.pendingEnding <= 0) {
        this.showEndingOverlay();
        this.input.endFrame();
        return;
      }
    }

    if (this.respawning) {
      this.deathTimer -= dt;
      if (this.deathTimer <= 0) this.doRespawn();
      this.framePrompt = null;
      this.frameHold = null;
      this.updateCameraAndHud(dt);
      return;
    }

    const look = this.input.consumeLook();
    this.cameraRig.applyLook(look.dx, look.dy, this.settings.sensitivity, this.settings.invertY);

    this.handleSwitchKeys();
    this.handleWeaponKeys();
    if (this.input.pressed('shiftLock')) this.toggleShiftLock();
    const c = this.active();
    if (c.inVehicle !== null) this.updateDriving(dt);
    else this.updateOnFoot(dt);

    this.updateMission(dt);
    if (this.respawning) {
      this.updateCameraAndHud(dt);
      return;
    }
    this.updateInteractions();
    this.updateTracers(dt);

    const v = c.inVehicle !== null ? this.findVehicle(c.inVehicle) : null;
    const px = v ? v.x : c.x;
    const pz = v ? v.z : c.z;

    this.traffic.update(dt, { playerX: px, playerZ: pz, playerOnFoot: v === null });
    this.peds.update(dt, {
      playerX: px,
      playerZ: pz,
      playerVehicle: v,
      onPedHit: (speed, ped, vehicle) => {
        if (this.respawning) return;
        this.audio.hit();
        this.cameraRig.addTrauma(0.28);
        this.reportCrime('ped-hit', 1, 5);
        vehicle.speed *= 0.82;
        this.peds.scare(ped.x, ped.z, 16);
      },
    });
    if (!this.respawning) {
      this.police.update(dt, {
        playerX: px,
        playerZ: pz,
        playerOnFoot: v === null,
        playerSpeed: v ? Math.abs(v.speed) : Math.hypot(c.velX, c.velZ),
        onShot: (hit, dmg) => this.onCopShot(hit, dmg),
      });
    }

    const musicLevel: 0 | 1 | 2 = this.police.wanted > 0 ? 2 : this.activeMission ? 1 : 0;
    this.audio.setMusicIntensity(musicLevel);
    if (this.police.wanted > 0) {
      const nd = this.police.nearestCopDistance(px, pz);
      this.audio.setSiren(true, Math.max(0.25, Math.min(1, 1 - nd / 90)));
    } else {
      this.audio.setSiren(false, 0);
    }

    this.updateCameraAndHud(dt);
  }

  private updateCameraAndHud(dt: number): void {
    const c = this.active();
    const v = c.inVehicle !== null ? this.findVehicle(c.inVehicle) : null;
    const gy = groundHeightAt(c.x, c.z);
    if (!v) {
      c.rig.setPosition(c.x, gy + c.jumpY, c.z, c.yaw);
      const punch = this.punchTimer > 0 ? 1 - this.punchTimer / 0.32 : 0;
      c.rig.animate(dt, Math.hypot(c.velX, c.velZ), this.currentAiming && !this.respawning, !c.onGround, punch);
    }
    for (let i = 0; i < this.characters.length; i++) {
      const ch = this.characters[i];
      if (i === this.activeChar) ch.rig.setVisible(!this.respawning && ch.inVehicle === null);
      else ch.rig.setVisible(false);
    }
    this.cameraRig.update(dt, {
      mode: v ? 'vehicle' : 'onfoot',
      x: c.x,
      y: gy + c.jumpY,
      z: c.z,
      yaw: c.yaw,
      vehicle: v,
      sprinting: this.currentSprinting,
      aiming: this.currentAiming,
    });

    // Marker
    const marker = this.getActiveMarker();
    if (marker && this.phase === 'playing') {
      this.markerGroup.visible = true;
      this.markerGroup.position.set(marker.x, groundHeightAt(marker.x, marker.z) + 0.02, marker.z);
      const pulse = 1 + 0.07 * Math.sin(this.elapsed * 3.2);
      this.markerRing.scale.set(pulse, pulse, pulse);
      this.markerGem.rotation.y += dt * 2.4;
      this.markerGem.position.y = 2.5 + Math.sin(this.elapsed * 2.3) * 0.16;
      (this.markerBeam.material as THREE.MeshBasicMaterial).opacity = 0.13 + 0.04 * Math.sin(this.elapsed * 2.8);
    } else {
      this.markerGroup.visible = false;
    }

    const px = v ? v.x : c.x;
    const pz = v ? v.z : c.z;
    // High preset: keep the sun's shadow box centred on the player.
    if (this.renderer.shadowMap.enabled) {
      const sun = this.city.sun;
      sun.position.set(px - 60, 85, pz - 45);
      sun.target.position.set(px, 0, pz);
      sun.target.updateMatrixWorld();
    }
    const obj = this.getObjectiveInfo();
    const others = this.mapOthers;
    let oi = 0;
    for (let i = 0; i < this.characters.length; i++) {
      if (i === this.activeChar) continue;
      const ch = this.characters[i];
      const cv = ch.inVehicle !== null ? this.findVehicle(ch.inVehicle) : null;
      let o = others[oi];
      if (!o) {
        o = { x: 0, z: 0, color: '' };
        others[oi] = o;
      }
      o.x = cv ? cv.x : ch.x;
      o.z = cv ? cv.z : ch.z;
      o.color = ch.def.color;
      oi += 1;
    }
    others.length = oi;

    this.hud.update(
      dt,
      {
        district: districtAt(px, pz),
        charIndex: this.activeChar,
        health: c.health,
        money: c.money,
        wanted: this.police.wanted,
        ammo: c.ammo[c.weapon],
        reserve: c.reserve[c.weapon],
        weaponName: this.curWeapon(c).name,
        speedKmh: v ? Math.abs(v.speed) * 3.6 : null,
        objectiveTag: obj.tag,
        objectiveTitle: obj.title,
        objectiveText: obj.text,
        objectiveHint: obj.hint,
        objectiveVisible: obj.visible,
        prompt: this.framePrompt,
        hold: this.frameHold,
        fps: this.settings.showFps ? this.fpsAvg : null,
        fpsSuffix: this.renderScale < 0.985 ? ` · ${Math.round(this.renderScale * 100)}% RES` : '',
        crosshair: !v && this.currentAiming && !this.respawning,
      },
      {
        px,
        pz,
        heading: v ? v.yaw : c.yaw,
        camYaw: this.cameraRig.yaw,
        marker,
        others,
        cops: this.police.copPositions(),
      }
    );

    const shouldHint = this.phase === 'playing' && !this.paused && !this.respawning && !this.touchMode && !this.shiftLock;
    this.hud.setClickCapture(shouldHint);
  }

  // -------------------------------------------------------------------------
  // frame loop
  // -------------------------------------------------------------------------

  private frame = (): void => {
    requestAnimationFrame(() => this.frame());
    const rawDt = this.clock.getDelta();
    if (rawDt > 0.001 && rawDt < 0.5) this.fpsAvg = this.fpsAvg * 0.92 + (1 / rawDt) * 0.08;

    if (this.phase === 'playing' && !this.paused) {
      // Sub-step the simulation so the game stays real-time even below 20 FPS
      // (one 0.05 s step per frame would otherwise run in slow motion).
      const total = Math.min(0.25, Math.max(0.0001, rawDt));
      this.elapsed += total;
      this.updateAdaptive(rawDt);
      const steps = Math.max(1, Math.ceil(total / 0.05));
      const stepDt = total / steps;
      for (let i = 0; i < steps; i++) {
        if (this.phase !== 'playing' || this.paused) break;
        this.simulate(stepDt);
        // Edge presses (switch, weapon swap, horn...) belong to the first sub-step only.
        if (i < steps - 1) this.input.endFrame();
      }
    } else {
      const dt = Math.min(0.05, Math.max(0.0001, rawDt));
      this.elapsed += dt;
      if (this.phase === 'playing' && this.paused) {
        this.input.consumeLook();
      } else {
        // Title / intro backdrop: keep the city alive behind the menu.
        this.traffic.update(dt, { playerX: 0, playerZ: 20, playerOnFoot: false });
        this.peds.update(dt, { playerX: 0, playerZ: 20, playerVehicle: null, onPedHit: this.noopPedHit });
        this.cameraRig.update(dt, {
          mode: 'title',
          x: 0,
          y: 0,
          z: 0,
          yaw: 0,
          vehicle: null,
          sprinting: false,
          aiming: false,
        });
        this.input.consumeLook();
      }
    }

    this.input.endFrame();
    if (this.touch) this.touch.setVisible(this.phase === 'playing' && !this.paused && !this.respawning);
    // While paused the menu covers the scene; keep the last frame on screen.
    if (!(this.phase === 'playing' && this.paused)) {
      this.renderer.render(this.scene, this.cameraRig.camera);
    }
  };

  private onResize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(this.clampPixelRatio(this.renderScale));
    this.renderer.setSize(w, h, false);
    this.cameraRig.resize(w / h);
  }
}
