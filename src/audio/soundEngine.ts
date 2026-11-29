export type GameOverSoundResult = 'win' | 'loss' | 'draw';

const MUTED_STORAGE_KEY = 'teutoburg_chess_muted_v1';
const MASTER_VOLUME = 0.72;

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted: boolean;

  constructor() {
    this.muted = this.loadMutedPreference();
  }

  private loadMutedPreference(): boolean {
    try {
      return typeof localStorage !== 'undefined' && localStorage.getItem(MUTED_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  }

  private saveMutedPreference(muted: boolean): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(MUTED_STORAGE_KEY, muted ? '1' : '0');
      }
    } catch {
      // ignore storage restrictions
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    this.saveMutedPreference(muted);
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : MASTER_VOLUME, now, 0.015);
    }
  }

  public toggleMuted(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  public async unlock(): Promise<void> {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // ignore if called outside user gesture
      }
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : MASTER_VOLUME;
      this.masterGain.connect(this.ctx.destination);
      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 1.0);
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * durationSec));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Jemně zabarvený růžový/bílý šum pro přirozenější akustiku kamene a pergamenu
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + white * 0.1848) * 0.22));
    }
    return buffer;
  }

  private async preparePlayback(): Promise<{ ctx: AudioContext; out: GainNode } | null> {
    if (this.muted) return null;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return null;
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return null;
      }
    }
    return { ctx, out: this.masterGain };
  }

  private triggerStoneThud(
    ctx: AudioContext,
    out: GainNode,
    startTime: number,
    startFreq = 140,
    endFreq = 42,
    gainPeak = 0.48,
  ): void {
    // Tělo úderu (těžký mramor / obsidián na kámen)
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(startFreq, startTime);
    osc.frequency.exponentialRampToValueAtTime(endFreq, startTime + 0.068);

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(gainPeak, startTime + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.095);

    osc.connect(gain);
    gain.connect(out);
    osc.start(startTime);
    osc.stop(startTime + 0.11);

    // Krátký low-pass šumový kontakt podstavce
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(600, startTime);
      filter.Q.value = 0.9;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, startTime);
      nGain.gain.linearRampToValueAtTime(gainPeak * 0.55, startTime + 0.002);
      nGain.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.042);

      noise.connect(filter);
      filter.connect(nGain);
      nGain.connect(out);
      noise.start(startTime, Math.random() * 0.3, 0.06);
    }
  }

  private triggerBrassNote(
    ctx: AudioContext,
    out: GainNode,
    freq: number,
    startTime: number,
    durationSec: number,
    peakGain: number,
    vibratoRate = 5.0,
    vibratoDepth = 1.6,
  ): void {
    const oscMain = ctx.createOscillator();
    const oscSub = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    oscMain.type = 'sawtooth';
    oscMain.frequency.setValueAtTime(freq, startTime);

    oscSub.type = 'triangle';
    oscSub.frequency.setValueAtTime(freq * 0.5, startTime);

    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.setValueAtTime(vibratoRate, startTime);
    lfoGain.gain.setValueAtTime(vibratoDepth, startTime);
    lfo.connect(lfoGain);
    lfoGain.connect(oscMain.frequency);

    filter.type = 'lowpass';
    filter.Q.value = 1.8;
    filter.frequency.setValueAtTime(Math.max(150, freq * 1.6), startTime);
    filter.frequency.linearRampToValueAtTime(Math.max(420, freq * 4.4), startTime + durationSec * 0.25);
    filter.frequency.exponentialRampToValueAtTime(Math.max(200, freq * 2.1), startTime + durationSec);

    const subGain = ctx.createGain();
    subGain.gain.value = 0.35;

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.06, durationSec * 0.16));
    gain.gain.setValueAtTime(peakGain * 0.86, startTime + durationSec * 0.68);
    gain.gain.exponentialRampToValueAtTime(0.0008, startTime + durationSec);

    oscMain.connect(filter);
    oscSub.connect(subGain);
    subGain.connect(filter);
    filter.connect(gain);
    gain.connect(out);

    lfo.start(startTime);
    oscMain.start(startTime);
    oscSub.start(startTime);
    lfo.stop(startTime + durationSec + 0.03);
    oscMain.stop(startTime + durationSec + 0.03);
    oscSub.stop(startTime + durationSec + 0.03);
  }

  public async playMove(): Promise<void> {
    const audio = await this.preparePlayback();
    if (!audio) return;
    this.triggerStoneThud(audio.ctx, audio.out, audio.ctx.currentTime, 140, 42, 0.48);
  }

  public async playCastle(): Promise<void> {
    const audio = await this.preparePlayback();
    if (!audio) return;
    const t = audio.ctx.currentTime;
    this.triggerStoneThud(audio.ctx, audio.out, t, 134, 40, 0.46);
    this.triggerStoneThud(audio.ctx, audio.out, t + 0.11, 156, 46, 0.42);
  }

  public async playCapture(): Promise<void> {
    const audio = await this.preparePlayback();
    if (!audio) return;
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    // Tvrdší dopad vyhozené figurky
    this.triggerStoneThud(ctx, out, t + 0.015, 128, 36, 0.52);

    // Kovové řinčení oceli (rozladěné FM oscilátory)
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    mod.type = 'sine';
    mod.frequency.setValueAtTime(740, t);
    modGain.gain.setValueAtTime(460, t);
    modGain.gain.exponentialRampToValueAtTime(20, t + 0.14);
    mod.connect(modGain);

    const metalFreqs = [2480, 3140, 3890];
    metalFreqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      modGain.connect(osc.frequency);

      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.095 / (idx + 1), t + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0006, t + 0.18 + idx * 0.025);

      osc.connect(g);
      g.connect(out);
      osc.start(t);
      osc.stop(t + 0.25);
    });
    mod.start(t);
    mod.stop(t + 0.22);

    // Bandpass šumový švih zbraně (2200–3500 Hz)
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2850, t);
      bp.Q.value = 1.6;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, t);
      nGain.gain.linearRampToValueAtTime(0.24, t + 0.004);
      nGain.gain.exponentialRampToValueAtTime(0.0008, t + 0.11);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(out);
      noise.start(t, Math.random() * 0.3, 0.14);
    }
  }

  public async playCheck(): Promise<void> {
    const audio = await this.preparePlayback();
    if (!audio) return;
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    // Varovný římský roh Cornu (A2 = 110 Hz)
    this.triggerBrassNote(ctx, out, 110, t, 0.56, 0.24, 5.2, 1.8);
  }

  public async playPromote(): Promise<void> {
    const audio = await this.preparePlayback();
    if (!audio) return;
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    // Vzestupný slavnostní dvojzvuk / arpeggio (D4 -> A4 -> D5)
    const notes = [293.66, 440.0, 587.33];
    notes.forEach((freq, i) => {
      const start = t + i * 0.075;
      const dur = i === notes.length - 1 ? 0.34 : 0.15;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(2400, start);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.22, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + dur);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(start + dur + 0.02);
    });
  }

  public async playGameOver(result: GameOverSoundResult): Promise<void> {
    const audio = await this.preparePlayback();
    if (!audio) return;
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    if (result === 'win') {
      // Vítězná římská fanfára (C4 - G4 - C5, cca 900 ms)
      this.triggerBrassNote(ctx, out, 261.63, t, 0.24, 0.19, 4.5, 1.2);
      this.triggerBrassNote(ctx, out, 392.0, t + 0.20, 0.24, 0.21, 4.5, 1.4);
      this.triggerBrassNote(ctx, out, 523.25, t + 0.40, 0.52, 0.23, 5.2, 2.2);
      this.triggerBrassNote(ctx, out, 261.63, t + 0.40, 0.52, 0.11, 4.0, 1.0);
    } else if (result === 'loss') {
      // Ponurý sestupný žesťový tón (D3 -> A2 -> F2)
      this.triggerBrassNote(ctx, out, 146.83, t, 0.28, 0.20, 4.0, 1.2);
      this.triggerBrassNote(ctx, out, 110.0, t + 0.24, 0.28, 0.21, 4.0, 1.3);
      this.triggerBrassNote(ctx, out, 87.31, t + 0.48, 0.50, 0.24, 3.8, 1.5);
    } else {
      // Remíza: krátký neutrální dvojzvuk (G3 -> D4)
      this.triggerBrassNote(ctx, out, 196.0, t, 0.20, 0.15, 4.0, 0.8);
      this.triggerBrassNote(ctx, out, 293.66, t + 0.17, 0.28, 0.16, 4.0, 0.8);
    }
  }

  public async playChatMessage(): Promise<void> {
    const audio = await this.preparePlayback();
    if (!audio) return;
    const { ctx, out } = audio;
    const t = ctx.currentTime;

    // Tiché šustnutí pergamenu
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1900, t);
      bp.Q.value = 1.2;

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.065, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0005, t + 0.085);

      noise.connect(bp);
      bp.connect(gain);
      gain.connect(out);
      noise.start(t, Math.random() * 0.4, 0.10);
    }

    // Nenápadné jemné ťuknutí
    const osc = ctx.createOscillator();
    const tapGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t + 0.01);
    osc.frequency.exponentialRampToValueAtTime(310, t + 0.045);

    tapGain.gain.setValueAtTime(0.0001, t + 0.01);
    tapGain.gain.linearRampToValueAtTime(0.045, t + 0.014);
    tapGain.gain.exponentialRampToValueAtTime(0.0005, t + 0.055);

    osc.connect(tapGain);
    tapGain.connect(out);
    osc.start(t + 0.01);
    osc.stop(t + 0.065);
  }
}
