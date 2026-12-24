import type { MineralClass } from './types';

export type MusicMood = 'hangar' | 'explore' | 'urgent' | 'launch' | 'victory';

const MUTE_KEY = 'kinetic_triplet_muted_v1';

// Lush cosmic D-Lydian / D-Dorian harmonic progression (MIDI note numbers)
// Evokes Astroneer / Interstellar / No Man's Sky exploration atmosphere
const CHORD_PROGRESSION: number[][] = [
  [50, 57, 62, 64, 69], // Dm9 (D3 A3 D4 E4 A4)
  [46, 53, 57, 62, 64], // Bbmaj7#11
  [48, 55, 60, 62, 67], // Csus2 / C6/9
  [45, 52, 57, 60, 64], // Am7
  [46, 53, 60, 62, 69], // Bbmaj9
  [43, 50, 57, 62, 65], // Gm9
  [48, 55, 62, 64, 67], // Cadd9
  [50, 57, 61, 64, 69], // Dmaj9 (brief cosmic lift before cycling)
];

const VICTORY_CHORD = [50, 57, 62, 66, 69, 74]; // Radiant Dmaj9

function midiToHz(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Procedural Stereo Space Ambient & Adaptive Exploration Audio Engine (Web Audio API).
 * Features algorithmic stereo convolution reverb, warm detuned analog pads,
 * ping-pong crystalline arpeggiator, adaptive speed/urgency modulation,
 * rocket launch swell, and subtle tactile sci-fi stingers. 100% mute-safe.
 */
export class SpaceAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private padFilter: BiquadFilterNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private delayL: DelayNode | null = null;
  private delayR: DelayNode | null = null;

  private muted = false;
  private initialized = false;
  private chordIndex = 0;
  private chordTimer = 0;
  private arpTimer = 0;
  private arpStep = 0;
  private pulseTimer = 0;
  private currentMood: MusicMood = 'hangar';

  private launchRumbleOsc: OscillatorNode | null = null;
  private launchRumbleGain: GainNode | null = null;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    try {
      localStorage.setItem(MUTE_KEY, mute ? '1' : '0');
    } catch {
      // ignore
    }
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(mute ? 0.0 : 0.72, now, 0.08);
    }
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    if (!this.muted) {
      this.unlock();
    }
    return this.muted;
  }

  /**
   * Must be called inside a user gesture (click / keydown) to satisfy browser autoplay policy.
   */
  public unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
        this.setupGraph(this.ctx);
        this.initialized = true;
        // Trigger opening cosmic pad chord immediately on unlock
        this.triggerPadChord(CHORD_PROGRESSION[0], 11.5);
        this.chordTimer = 9.5;
      } catch {
        this.ctx = null;
        return;
      }
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  private setupGraph(ctx: AudioContext): void {
    const master = ctx.createGain();
    master.gain.value = this.muted ? 0.0 : 0.001;
    master.connect(ctx.destination);
    if (!this.muted) {
      master.gain.linearRampToValueAtTime(0.72, ctx.currentTime + 1.6);
    }
    this.masterGain = master;

    // Gentle master dynamics compressor so pads + SFX never clip
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 18;
    comp.ratio.value = 4;
    comp.attack.value = 0.015;
    comp.release.value = 0.25;
    comp.connect(master);

    // Algorithmic 4.2-second stereo cosmic hall reverb impulse response
    const reverb = ctx.createConvolver();
    reverb.buffer = this.buildSpaceReverbIR(ctx, 4.2, 2.6);
    const reverbWet = ctx.createGain();
    reverbWet.gain.value = 0.52;
    reverb.connect(reverbWet);
    reverbWet.connect(comp);
    this.reverbNode = reverb;

    // Stereo ping-pong cosmic echo for crystalline arpeggio notes
    const delayL = ctx.createDelay(1.5);
    const delayR = ctx.createDelay(1.5);
    delayL.delayTime.value = 0.375;
    delayR.delayTime.value = 0.562;
    const fbL = ctx.createGain();
    const fbR = ctx.createGain();
    fbL.gain.value = 0.38;
    fbR.gain.value = 0.35;
    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = 2400;
    const delayWet = ctx.createGain();
    delayWet.gain.value = 0.34;

    delayL.connect(delayFilter);
    delayFilter.connect(fbL);
    fbL.connect(delayR);
    delayR.connect(fbR);
    fbR.connect(delayL);
    delayL.connect(delayWet);
    delayR.connect(delayWet);
    delayWet.connect(reverb);
    delayWet.connect(comp);
    this.delayL = delayL;
    this.delayR = delayR;

    // Music bus -> warm breathing lowpass filter -> dry + reverb
    const padFilter = ctx.createBiquadFilter();
    padFilter.type = 'lowpass';
    padFilter.frequency.value = 950;
    padFilter.Q.value = 1.4;
    const musicBus = ctx.createGain();
    musicBus.gain.value = 0.58;
    musicBus.connect(padFilter);
    padFilter.connect(comp);
    padFilter.connect(reverb);
    this.padFilter = padFilter;
    this.musicBus = musicBus;

    // SFX bus -> dry + lighter reverb tail
    const sfxBus = ctx.createGain();
    sfxBus.gain.value = 0.52;
    sfxBus.connect(comp);
    const sfxRevSend = ctx.createGain();
    sfxRevSend.gain.value = 0.35;
    sfxBus.connect(sfxRevSend);
    sfxRevSend.connect(reverb);
    this.sfxBus = sfxBus;
  }

  private buildSpaceReverbIR(ctx: AudioContext, durationSec: number, decay: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * durationSec);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // Soft attack fade-in (40ms) + smooth exponential tail + high-frequency damping
        const env = Math.min(1, i / (rate * 0.04)) * Math.pow(1 - t, decay);
        const white = Math.random() * 2 - 1;
        lp = lp * 0.68 + white * 0.32;
        data[i] = lp * env;
      }
    }
    return buf;
  }

  private triggerPadChord(notes: number[], durationSec: number): void {
    if (!this.ctx || !this.musicBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    notes.forEach((midi, idx) => {
      const baseHz = midiToHz(midi);
      // Warm detuned oscillator pair (sawtooth + triangle) for lush analog synth pad
      for (const [type, detune, gainMult] of [
        ['triangle', -6, 0.055],
        ['sawtooth', 6, 0.022],
      ] as [OscillatorType, number, number][]) {
        const osc = ctx.createOscillator();
        osc.type = type;
        osc.frequency.value = baseHz;
        osc.detune.value = detune + (idx % 2 === 0 ? -2 : 2);

        const g = ctx.createGain();
        const peak = gainMult * (idx === 0 ? 1.35 : 0.85);
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(peak, now + 2.6);
        g.gain.setValueAtTime(peak, now + Math.max(2.8, durationSec - 3.2));
        g.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

        osc.connect(g);
        g.connect(this.musicBus!);
        osc.start(now);
        osc.stop(now + durationSec + 0.05);
      }
    });
  }

  private triggerArpBell(midi: number, intensity: number): void {
    if (!this.ctx || !this.delayL || !this.delayR || !this.reverbNode) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const freq = midiToHz(midi);

    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.value = freq;

    // Gentle crystalline FM harmonic shimmer
    const mod = ctx.createOscillator();
    mod.type = 'sine';
    mod.frequency.value = freq * 2.0;
    const modGain = ctx.createGain();
    modGain.gain.setValueAtTime(freq * 0.45, now);
    modGain.gain.exponentialRampToValueAtTime(0.1, now + 0.45);
    mod.connect(modGain);
    modGain.connect(osc.frequency);

    const env = ctx.createGain();
    const peak = 0.045 * intensity;
    env.gain.setValueAtTime(0.0001, now);
    env.gain.linearRampToValueAtTime(peak, now + 0.018);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 1.5);

    osc.connect(env);
    env.connect(this.arpStep % 2 === 0 ? this.delayL : this.delayR);
    env.connect(this.reverbNode);

    osc.start(now);
    mod.start(now);
    osc.stop(now + 1.6);
    mod.stop(now + 1.6);
  }

  private triggerExplorePulse(rootMidi: number, speedNorm: number, urgent: boolean): void {
    if (!this.ctx || !this.musicBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = midiToHz(rootMidi - 12);

    const g = ctx.createGain();
    const vol = (urgent ? 0.095 : 0.055) * (0.45 + 0.55 * speedNorm);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0001, now + (urgent ? 0.24 : 0.36));

    osc.connect(g);
    g.connect(this.musicBus);
    osc.start(now);
    osc.stop(now + 0.4);
  }

  /**
   * Called each frame from main animation loop to smoothly evolve chords,
   * filter brightness, crystalline exploration arpeggios, and speed pulse.
   */
  public update(dt: number, mood: MusicMood, speed = 0, hasPlasma = false): void {
    if (!this.initialized || !this.ctx || !this.padFilter || this.ctx.state !== 'running') return;

    const clampedDt = Math.min(dt, 0.1);
    const speedNorm = Math.min(1, speed / 26);

    if (mood !== this.currentMood) {
      this.currentMood = mood;
      if (mood === 'victory') {
        this.stopLaunchRumble();
        this.triggerPadChord(VICTORY_CHORD, 14.0);
        this.chordTimer = 12.0;
      } else if (mood === 'launch') {
        this.startLaunchRumble();
        this.triggerPadChord([50, 57, 62, 66, 74], 9.0);
        this.chordTimer = 8.0;
      } else {
        this.stopLaunchRumble();
      }
    }

    // Adaptive pad low-pass cutoff (warm & calm in Hangar -> open & vivid on fast Plasma drives!)
    const targetCutoff =
      mood === 'hangar'
        ? 820
        : mood === 'launch' || mood === 'victory'
          ? 2800
          : 1150 + speedNorm * 1200 + (hasPlasma ? 550 : 0) + (mood === 'urgent' ? 400 : 0);
    this.padFilter.frequency.setTargetAtTime(targetCutoff, this.ctx.currentTime, 0.35);

    // Chord progression evolution (~9.5s per chord -> never repetitive!)
    this.chordTimer -= clampedDt;
    if (this.chordTimer <= 0) {
      this.chordIndex = (this.chordIndex + 1) % CHORD_PROGRESSION.length;
      const chord = mood === 'victory' ? VICTORY_CHORD : CHORD_PROGRESSION[this.chordIndex];
      const dur = mood === 'urgent' ? 8.0 : 11.2;
      this.triggerPadChord(chord, dur);
      this.chordTimer = dur - 2.2;
    }

    // Shimmering space exploration arpeggio
    const arpInterval =
      mood === 'hangar'
        ? 1.15
        : mood === 'urgent'
          ? 0.32
          : mood === 'launch'
            ? 0.28
            : hasPlasma
              ? 0.38
              : 0.56;
    this.arpTimer -= clampedDt;
    if (this.arpTimer <= 0) {
      this.arpTimer = arpInterval;
      const chord = mood === 'victory' ? VICTORY_CHORD : CHORD_PROGRESSION[this.chordIndex];
      const noteIdx = [0, 2, 4, 3, 1, 4, 2, 3][this.arpStep % 8] % chord.length;
      const octShift = this.arpStep % 4 === 3 || hasPlasma ? 12 : 0;
      const playChance = mood === 'hangar' ? 0.65 : 0.9;
      if (Math.random() < playChance) {
        this.triggerArpBell(chord[noteIdx] + octShift, mood === 'hangar' ? 0.55 : 0.9);
      }
      this.arpStep++;
    }

    // Subtle deep sub-pulse during active driving & urgent final 25s
    if (mood === 'explore' || mood === 'urgent') {
      const pulseInterval = mood === 'urgent' ? 0.38 : 0.62 - speedNorm * 0.14;
      this.pulseTimer -= clampedDt;
      if (this.pulseTimer <= 0) {
        this.pulseTimer = pulseInterval;
        if (speed > 2.5 || mood === 'urgent') {
          const chord = CHORD_PROGRESSION[this.chordIndex];
          this.triggerExplorePulse(chord[0], speedNorm, mood === 'urgent');
        }
      }
    }
  }

  private startLaunchRumble(): void {
    if (!this.ctx || !this.sfxBus || this.launchRumbleOsc) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(38, now);
    osc.frequency.exponentialRampToValueAtTime(64, now + 5.5);

    const flt = ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(160, now);
    flt.frequency.linearRampToValueAtTime(420, now + 4.5);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.24, now + 1.2);

    osc.connect(flt);
    flt.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);

    this.launchRumbleOsc = osc;
    this.launchRumbleGain = g;
  }

  private stopLaunchRumble(): void {
    if (!this.ctx || !this.launchRumbleOsc || !this.launchRumbleGain) return;
    const now = this.ctx.currentTime;
    this.launchRumbleGain.gain.cancelScheduledValues(now);
    this.launchRumbleGain.gain.setTargetAtTime(0.0001, now, 0.25);
    try {
      this.launchRumbleOsc.stop(now + 1.0);
    } catch {
      // already stopped
    }
    this.launchRumbleOsc = null;
    this.launchRumbleGain = null;
  }

  // ==================== TACTILE COSMIC SFX STINGERS ====================

  public playScan(): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.35);
    osc.frequency.exponentialRampToValueAtTime(440, now + 0.9);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.95);

    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 1.0);
  }

  public playPickup(cls: MineralClass, shattered: boolean): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes =
      cls === 'C'
        ? [74, 81] // crisp golden fifth
        : cls === 'P'
          ? [69, 76, 83] // electric cyan sparkle
          : [50, 57]; // deep heavy iron resonance

    notes.forEach((m, i) => {
      const osc = ctx.createOscillator();
      osc.type = cls === 'B' ? 'triangle' : 'sine';
      osc.frequency.value = midiToHz(m);

      const g = ctx.createGain();
      const t0 = now + i * 0.045;
      const amp = shattered ? 0.14 : 0.1;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(amp, t0 + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.42);

      osc.connect(g);
      g.connect(this.sfxBus!);
      osc.start(t0);
      osc.stop(t0 + 0.45);
    });
  }

  public playSpillOrEject(isEject: boolean): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = isEject ? 'triangle' : 'sawtooth';
    osc.frequency.setValueAtTime(isEject ? 520 : 280, now);
    osc.frequency.exponentialRampToValueAtTime(isEject ? 190 : 85, now + 0.28);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.32);

    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.35);
  }

  public playDeliver(hotDrop: boolean): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes = hotDrop ? [62, 66, 69, 74, 78] : [62, 66, 69, 74];
    notes.forEach((m, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = midiToHz(m);
      const t0 = now + i * 0.055;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.13, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.65);
      osc.connect(g);
      g.connect(this.sfxBus!);
      osc.start(t0);
      osc.stop(t0 + 0.7);
    });
  }

  public playUpgrade(): void {
    if (!this.ctx || !this.sfxBus || this.ctx.state !== 'running') return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [57, 64, 69, 76].forEach((m, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = midiToHz(m);
      const t0 = now + i * 0.06;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.12, t0 + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.55);
      osc.connect(g);
      g.connect(this.sfxBus!);
      osc.start(t0);
      osc.stop(t0 + 0.6);
    });
  }
}
