/**
 * Procedural audio: every sound and all music are synthesized with Web Audio,
 * so the game ships with zero copyrighted audio and no downloads.
 *
 * Bus layout: Master ← Music, Master ← SFX. Sliders map to gain as slider²,
 * muted at zero. Music is generative (tanpura-like drone, sitar-like plucks,
 * tabla-like percussion) with three intensity layers.
 */
export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicBus!: GainNode;
  private sfxBus!: GainNode;
  private noiseBuf: AudioBuffer | null = null;
  private musicVol = 0.65;
  private sfxVol = 0.8;

  // Music scheduler
  private timer: number | null = null;
  private nextStepTime = 0;
  private step = 0;
  private droneStarted = false;

  // Loops
  private engine: { osc1: OscillatorNode; osc2: OscillatorNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
  private siren: { osc: OscillatorNode; lfo: OscillatorNode; lfoGain: GainNode; gain: GainNode; filter: BiquadFilterNode } | null = null;
  private sirenTeardown = 0;
  private visBound = false;

  intensity: 0 | 1 | 2 = 0;

  get ready(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  /** Call from any user gesture. Creates the context on first use and resumes it. */
  ensure(): void {
    if (!this.ctx) this.init();
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  private init(): void {
    const Ctor: typeof AudioContext | undefined =
      window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    const ctx = this.ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 12;
    comp.ratio.value = 5;
    comp.attack.value = 0.004;
    comp.release.value = 0.18;
    this.master = ctx.createGain();
    this.master.gain.value = 0.95;
    this.musicBus = ctx.createGain();
    this.sfxBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.sfxBus.connect(this.master);
    this.master.connect(comp);
    comp.connect(ctx.destination);
    this.applyVolumes();

    const len = Math.floor(ctx.sampleRate * 1);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    this.nextStepTime = ctx.currentTime + 0.2;
    this.timer = window.setInterval(() => this.scheduleMusic(), 55);

    // Hidden tab: stop synthesizing so a background tab costs no audio CPU.
    if (!this.visBound) {
      this.visBound = true;
      document.addEventListener('visibilitychange', () => {
        if (!this.ctx) return;
        if (document.hidden) {
          if (this.ctx.state === 'running') void this.ctx.suspend();
        } else if (this.ctx.state === 'suspended') {
          void this.ctx.resume();
        }
      });
    }
  }

  setVolumes(music01: number, sfx01: number): void {
    this.musicVol = Math.min(1, Math.max(0, music01));
    this.sfxVol = Math.min(1, Math.max(0, sfx01));
    this.applyVolumes();
  }

  private applyVolumes(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const m = Math.min(1, Math.max(0, this.musicVol));
    const s = Math.min(1, Math.max(0, this.sfxVol));
    this.musicBus.gain.setTargetAtTime(m * m * 0.5, now, 0.05);
    this.sfxBus.gain.setTargetAtTime(s * s * 0.85, now, 0.05);
  }

  setMusicIntensity(level: 0 | 1 | 2): void {
    this.intensity = level;
  }

  // -------------------------------------------------------------------------
  // Music
  // -------------------------------------------------------------------------

  private static readonly BPM = 84;
  private static readonly STEP = 60 / 84 / 4;
  // Raga Bhairavi-flavoured scale, semitones from D4 (Bhairavi: S r g m P d n)
  private static readonly SCALE = [0, 1, 3, 5, 7, 8, 10, 12, 13, 15, 17, 19];
  private static readonly ROOT = 293.66; // D4

  private freq(offset: number, octave = 0): number {
    return AudioEngine.ROOT * 2 ** ((offset + octave * 12) / 12);
  }

  private createDrone(): void {
    const ctx = this.ctx;
    if (!ctx || this.droneStarted) return;
    this.droneStarted = true;
    const mk = (freq: number, kind: OscillatorType, gain: number, detune: number) => {
      const osc = ctx.createOscillator();
      osc.type = kind;
      osc.frequency.value = freq;
      osc.detune.value = detune;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 420;
      const g = ctx.createGain();
      g.gain.value = gain;
      // Slow breathing tremolo so the drone never sits flat.
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.11 + Math.random() * 0.05;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = gain * 0.35;
      lfo.connect(lfoGain);
      lfoGain.connect(g.gain);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.musicBus);
      osc.start();
      lfo.start();
    };
    mk(73.42, 'sawtooth', 0.05, -6); // D2 tanpura-ish
    mk(110.0, 'triangle', 0.05, 5); // A2
    mk(146.83, 'sine', 0.035, 3); // D3
  }

  private scheduleMusic(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.noiseBuf) return;
    if (!this.droneStarted) this.createDrone();
    if (this.nextStepTime < ctx.currentTime - 0.3) this.nextStepTime = ctx.currentTime + 0.1;
    let guard = 0;
    while (this.nextStepTime < ctx.currentTime + 0.22 && guard < 8) {
      this.scheduleStep(this.step, this.nextStepTime);
      this.step += 1;
      this.nextStepTime += AudioEngine.STEP;
      guard += 1;
    }
  }

  private scheduleStep(step: number, t: number): void {
    const s = step % 16;
    const bar = Math.floor(step / 16);
    const level = this.intensity;

    // Pluck melody (sitar-like)
    const calmSteps = [0, 6, 11];
    const tenseSteps = [0, 3, 6, 10, 13];
    const chaseSteps = [0, 2, 3, 5, 6, 8, 10, 11, 13, 14];
    const pattern = level === 0 ? calmSteps : level === 1 ? tenseSteps : chaseSteps;
    if (pattern.includes(s)) {
      const scale = AudioEngine.SCALE;
      const idx = (bar * 3 + s * 5 + (bar % 2) * 2) % scale.length;
      let offset = scale[idx];
      if (s === 0 && bar % 4 === 3) offset = 0;
      const octave = level === 2 && s % 4 === 2 ? 1 : 0;
      const vel = level === 0 ? 0.075 : level === 1 ? 0.085 : 0.1;
      this.pluck(this.freq(offset, octave), t, vel, s % 4 === 0 ? 0.6 : 0.38);
    }

    // Bass pulse for tense/chase
    if (level >= 1 && s % 4 === 0) this.bass(t, level === 2 ? 0.16 : 0.1);

    // Percussion
    if (level === 0) {
      if (s === 0 || s === 8) this.tablaLow(t, 0.2);
      if (s === 4 || s === 12) this.tablaHigh(t, 0.07);
    } else if (level === 1) {
      if (s === 0 || s === 8 || s === 10) this.tablaLow(t, 0.24);
      if (s === 4 || s === 12 || s === 14) this.tablaHigh(t, 0.11);
    } else {
      if (s === 0 || s === 4 || s === 8 || s === 12) this.tablaLow(t, 0.26);
      if (s === 2 || s === 6 || s === 10 || s === 14) this.tablaHigh(t, 0.13);
      if (s % 2 === 0) this.shaker(t, 0.025);
    }
  }

  private pluck(freq: number, t: number, vel: number, decay: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay + 0.2);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(Math.min(5200, freq * 7), t);
    lp.frequency.exponentialRampToValueAtTime(Math.min(1800, freq * 3), t + decay);
    const o1 = ctx.createOscillator();
    o1.type = 'triangle';
    o1.frequency.value = freq;
    const o2 = ctx.createOscillator();
    o2.type = 'sawtooth';
    o2.frequency.value = freq * 1.003;
    const g2 = ctx.createGain();
    g2.gain.value = 0.3;
    o1.connect(lp);
    o2.connect(g2);
    g2.connect(lp);
    lp.connect(g);
    g.connect(this.musicBus);
    o1.start(t);
    o2.start(t);
    o1.stop(t + decay + 0.25);
    o2.stop(t + decay + 0.25);
  }

  private bass(t: number, vel: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(73.42, t);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
    o.connect(g);
    g.connect(this.musicBus);
    o.start(t);
    o.stop(t + 0.4);
  }

  private tablaLow(t: number, vel: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(145, t);
    o.frequency.exponentialRampToValueAtTime(58, t + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    o.connect(g);
    g.connect(this.musicBus);
    o.start(t);
    o.stop(t + 0.28);
  }

  private tablaHigh(t: number, vel: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuf) return;
    const o = ctx.createOscillator();
    o.type = 'triangle';
    o.frequency.setValueAtTime(340, t);
    o.frequency.exponentialRampToValueAtTime(240, t + 0.07);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.1);
    o.connect(g);
    g.connect(this.musicBus);
    o.start(t);
    o.stop(t + 0.13);
    // airy noise transient
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1600;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(vel * 0.6, t + 0.003);
    ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    src.connect(hp);
    hp.connect(ng);
    ng.connect(this.musicBus);
    src.start(t, Math.random() * 0.5, 0.08);
  }

  private shaker(t: number, vel: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuf) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 4200;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
    src.connect(hp);
    hp.connect(g);
    g.connect(this.musicBus);
    src.start(t, Math.random() * 0.5, 0.07);
  }

  // -------------------------------------------------------------------------
  // SFX helpers
  // -------------------------------------------------------------------------

  private tone(
    type: OscillatorType,
    f0: number,
    f1: number,
    dur: number,
    vel: number,
    delay = 0,
    dest?: AudioNode
  ): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(20, f0), t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vel), t + Math.min(0.012, dur * 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(dest ?? this.sfxBus);
    o.start(t);
    o.stop(t + dur + 0.03);
  }

  private noise(dur: number, vel: number, filterType: BiquadFilterType, freq: number, q = 1, delay = 0, f1?: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.noiseBuf) return;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = filterType;
    f.frequency.setValueAtTime(freq, t);
    if (f1 !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(30, f1), t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vel), t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.sfxBus);
    src.start(t, Math.random() * 0.4, dur + 0.05);
  }

  // -------------------------------------------------------------------------
  // SFX API
  // -------------------------------------------------------------------------

  gunshot(): void {
    this.noise(0.2, 0.65, 'lowpass', 1500, 0.7);
    this.noise(0.05, 0.35, 'highpass', 1800);
    this.tone('sine', 170, 46, 0.16, 0.5);
  }

  smgShot(): void {
    this.noise(0.09, 0.5, 'lowpass', 1700, 0.7);
    this.noise(0.03, 0.24, 'highpass', 2200);
    this.tone('sine', 190, 62, 0.08, 0.32);
  }

  shotgunShot(): void {
    this.noise(0.34, 0.72, 'lowpass', 950, 0.6);
    this.noise(0.07, 0.36, 'highpass', 1500);
    this.tone('sine', 115, 38, 0.24, 0.55);
  }

  whoosh(): void {
    this.noise(0.12, 0.16, 'bandpass', 520, 1.4, 0, 240);
  }

  drink(): void {
    this.tone('sine', 520, 780, 0.16, 0.1);
    this.tone('sine', 780, 1040, 0.14, 0.08, 0.12);
  }

  policeShot(): void {
    this.noise(0.14, 0.34, 'bandpass', 2100, 1.4);
    this.tone('sine', 140, 50, 0.11, 0.25);
  }

  footstep(running = false): void {
    this.noise(0.055, running ? 0.16 : 0.1, 'lowpass', 360 + Math.random() * 180);
  }

  jump(): void {
    this.tone('sine', 230, 430, 0.13, 0.09);
  }

  land(): void {
    this.noise(0.09, 0.18, 'lowpass', 220);
    this.tone('sine', 95, 55, 0.1, 0.12);
  }

  hit(): void {
    this.tone('sine', 120, 55, 0.12, 0.3);
    this.noise(0.06, 0.18, 'bandpass', 900, 1.2);
  }

  crash(strength = 1): void {
    const s = Math.min(1.4, Math.max(0.3, strength));
    this.noise(0.38, 0.42 * s, 'lowpass', 480, 0.8);
    this.noise(0.1, 0.22 * s, 'bandpass', 1900, 2);
    this.tone('sine', 80, 34, 0.28, 0.36 * s);
  }

  reload(): void {
    this.noise(0.035, 0.25, 'highpass', 1700);
    this.noise(0.05, 0.3, 'bandpass', 2400, 2, 0.42);
    this.tone('triangle', 900, 620, 0.04, 0.08, 0.42);
  }

  cash(): void {
    this.tone('triangle', 880, 880, 0.1, 0.13);
    this.tone('triangle', 1318.5, 1318.5, 0.22, 0.12, 0.085);
  }

  uiClick(): void {
    this.tone('sine', 640, 520, 0.05, 0.07);
  }

  switchChar(): void {
    this.noise(0.22, 0.14, 'bandpass', 320, 1.2, 0, 1900);
    this.tone('sine', 300, 680, 0.18, 0.07);
  }

  missionComplete(): void {
    const notes = [0, 3, 7, 12];
    notes.forEach((n, i) => {
      this.pluckTo(this.freq(n, 0), 0.12 * i, 0.16, 0.6);
    });
  }

  missionFail(): void {
    const notes = [0, -2, -5];
    notes.forEach((n, i) => {
      this.pluckTo(this.freq(n, -1), 0.16 * i, 0.15, 0.55);
    });
  }

  private pluckTo(freq: number, delay: number, vel: number, decay: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vel, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay + 0.3);
    const o1 = ctx.createOscillator();
    o1.type = 'triangle';
    o1.frequency.value = freq;
    const o2 = ctx.createOscillator();
    o2.type = 'sawtooth';
    o2.frequency.value = freq * 1.002;
    const g2 = ctx.createGain();
    g2.gain.value = 0.25;
    o1.connect(g);
    o2.connect(g2);
    g2.connect(g);
    g.connect(this.sfxBus);
    o1.start(t);
    o2.start(t);
    o1.stop(t + decay + 0.4);
    o2.stop(t + decay + 0.4);
  }

  horn(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const mk = (freq: number) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = freq;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1500;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.11, t + 0.02);
      g.gain.setValueAtTime(0.11, t + 0.3);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      o.connect(lp);
      lp.connect(g);
      g.connect(this.sfxBus);
      o.start(t);
      o.stop(t + 0.45);
    };
    mk(440);
    mk(554.4); // Indian horns are loud and two-tone
  }

  // -------------------------------------------------------------------------
  // Continuous loops
  // -------------------------------------------------------------------------

  startEngine(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.engine) return;
    const osc1 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc1.frequency.value = 52;
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 104;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 360;
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    osc1.start();
    osc2.start();
    this.engine = { osc1, osc2, gain, filter };
  }

  setEngine(ratio: number, throttle: number): void {
    if (!this.engine || !this.ctx) return;
    const now = this.ctx.currentTime;
    const r = Math.min(1.2, Math.max(0, ratio));
    const f = 46 + r * 118 + Math.max(0, throttle) * 9;
    this.engine.osc1.frequency.setTargetAtTime(f, now, 0.06);
    this.engine.osc2.frequency.setTargetAtTime(f * 2.01, now, 0.06);
    this.engine.filter.frequency.setTargetAtTime(300 + r * 500, now, 0.1);
    this.engine.gain.gain.setTargetAtTime(0.03 + r * 0.055, now, 0.08);
  }

  stopEngine(): void {
    if (!this.engine || !this.ctx) return;
    const { osc1, osc2, gain } = this.engine;
    const now = this.ctx.currentTime;
    gain.gain.setTargetAtTime(0.0001, now, 0.06);
    try {
      osc1.stop(now + 0.3);
      osc2.stop(now + 0.3);
    } catch {
      // already stopped
    }
    this.engine = null;
  }

  setSiren(active: boolean, proximity: number): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (active && !this.siren) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = 780;
      const lfo = ctx.createOscillator();
      lfo.type = 'triangle';
      lfo.frequency.value = 1.1;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 320;
      lfo.connect(lfoGain);
      lfoGain.connect(osc.frequency);
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = 950;
      filter.Q.value = 1.2;
      const gain = ctx.createGain();
      gain.gain.value = 0.0001;
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.sfxBus);
      osc.start();
      lfo.start();
      this.siren = { osc, lfo, lfoGain, gain, filter };
    }
    if (this.siren) {
      const now = ctx.currentTime;
      if (active) {
        this.siren.gain.gain.setTargetAtTime(0.085 * Math.min(1, Math.max(0, proximity)), now, 0.15);
      } else {
        this.siren.gain.gain.setTargetAtTime(0.0001, now, 0.15);
        window.clearTimeout(this.sirenTeardown);
        this.sirenTeardown = window.setTimeout(() => {
          if (!this.siren) return;
          try {
            this.siren.osc.stop();
            this.siren.lfo.stop();
          } catch {
            // ignore
          }
          this.siren = null;
        }, 700);
      }
    }
  }
}
