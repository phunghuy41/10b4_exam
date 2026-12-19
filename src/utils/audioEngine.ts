// Lightweight Web Audio FX + Chill Ambient Synthesizer + HTMLAudio playback controller
// Never auto-plays on load — strictly triggered by user interaction.

class StudyAudioController {
  private ctx: AudioContext | null = null;
  private htmlAudio: HTMLAudioElement | null = null;
  private synthGain: GainNode | null = null;
  private synthNodes: Array<{ stop?: () => void; disconnect?: () => void }> = [];
  private synthTimer: number | null = null;
  private currentVolume = 0.45;
  private onEndedCallback: (() => void) | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public playCorrectChime(enabled: boolean): void {
    if (!enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99]; // C5 - E5 - G5 gentle triad
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.065);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.065);
      gain.gain.exponentialRampToValueAtTime(0.11, now + idx * 0.065 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.065 + 0.32);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.065);
      osc.stop(now + idx * 0.065 + 0.35);
    });
  }

  public playGentleHintTone(enabled: boolean): void {
    if (!enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(349.23, now);
    osc.frequency.exponentialRampToValueAtTime(293.66, now + 0.22);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  }

  public setOnEnded(cb: () => void): void {
    this.onEndedCallback = cb;
  }

  public setVolume(vol: number): void {
    this.currentVolume = Math.max(0, Math.min(1, vol));
    if (this.htmlAudio) {
      this.htmlAudio.volume = this.currentVolume;
    }
    if (this.synthGain && this.ctx) {
      this.synthGain.gain.setTargetAtTime(this.currentVolume * 0.25, this.ctx.currentTime, 0.05);
    }
  }

  public stopTrack(): void {
    if (this.htmlAudio) {
      this.htmlAudio.pause();
      this.htmlAudio.src = '';
      this.htmlAudio = null;
    }
    if (this.synthTimer !== null) {
      window.clearInterval(this.synthTimer);
      this.synthTimer = null;
    }
    for (const n of this.synthNodes) {
      try {
        n.stop?.();
        n.disconnect?.();
      } catch {
        // ignore cleanup errors
      }
    }
    this.synthNodes = [];
    this.synthGain = null;
  }

  public async playTrack(audioUrl: string): Promise<void> {
    this.stopTrack();

    if (audioUrl.startsWith('synth:')) {
      this.startAmbientSynth(audioUrl.replace('synth:', ''));
      return;
    }

    const audio = new Audio(audioUrl);
    audio.volume = this.currentVolume;
    audio.onended = () => {
      this.onEndedCallback?.();
    };
    this.htmlAudio = audio;
    await audio.play();
  }

  private startAmbientSynth(preset: string): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const master = ctx.createGain();
    master.gain.value = this.currentVolume * 0.25;
    master.connect(ctx.destination);
    this.synthGain = master;

    // Gentle filtered ambient texture (rain/breeze noise)
    const bufferSize = ctx.sampleRate * 2;
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      data[i] = (lastOut + 0.02 * white) / 1.02;
      lastOut = data[i];
      data[i] *= 1.8;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = preset === 'coastal_rain' ? 650 : preset === 'midnight_desk' ? 420 : 880;

    const noiseGain = ctx.createGain();
    noiseGain.gain.value = preset === 'coastal_rain' ? 0.32 : 0.16;

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(master);
    noise.start();
    this.synthNodes.push(noise, filter, noiseGain, master);

    // Warm pentatonic lo-fi chord progression every 4 seconds
    const progressions: Record<string, number[][]> = {
      coastal_rain: [
        [261.63, 329.63, 392.0, 493.88], // Cmaj7
        [220.0, 261.63, 329.63, 392.0], // Am7
        [174.61, 220.0, 261.63, 349.23], // Fmaj7
        [196.0, 246.94, 293.66, 392.0], // G6
      ],
      midnight_desk: [
        [220.0, 261.63, 329.63, 392.0],
        [196.0, 246.94, 293.66, 349.23],
        [174.61, 220.0, 261.63, 329.63],
        [164.81, 196.0, 246.94, 293.66],
      ],
      morning_breeze: [
        [293.66, 369.99, 440.0, 554.37], // Dmaj7
        [246.94, 293.66, 369.99, 440.0], // Bm7
        [196.0, 246.94, 293.66, 369.99], // Gmaj7
        [220.0, 277.18, 329.63, 440.0], // A6
      ],
    };

    const chords = progressions[preset] || progressions.coastal_rain;
    let step = 0;

    const triggerChord = () => {
      if (!this.ctx || !this.synthGain) return;
      const now = this.ctx.currentTime;
      const chord = chords[step % chords.length];
      step += 1;

      chord.forEach((freq, idx) => {
        if (!this.ctx || !this.synthGain) return;
        const osc = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.08);
        g.gain.setValueAtTime(0.0001, now + idx * 0.08);
        g.gain.linearRampToValueAtTime(0.08, now + idx * 0.08 + 0.6);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 3.8);
        osc.connect(g);
        g.connect(this.synthGain);
        osc.start(now + idx * 0.08);
        osc.stop(now + 3.9);
      });
    };

    triggerChord();
    this.synthTimer = window.setInterval(triggerChord, 4000);
  }
}

export const studyAudio = new StudyAudioController();
