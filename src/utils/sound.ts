class SoundEffects {
  private ctx: AudioContext | null = null;
  private engineOsc: OscillatorNode | null = null;
  private subOsc: OscillatorNode | null = null;
  private engineGain: GainNode | null = null;

  // Ambient background music sequencer state
  private musicTimer: ReturnType<typeof setInterval> | null = null;
  private musicGain: GainNode | null = null;
  private musicFilter: BiquadFilterNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private musicStep = 0;

  public muted = false;
  public musicMuted = false;

  private createAudioContext(): AudioContext | null {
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
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private ensureContext(): AudioContext | null {
    if (this.muted) return null;
    return this.createAudioContext();
  }

  public unlock(autoStartMusic = false): void {
    const ctx = this.createAudioContext();
    if (!ctx) return;
    if (autoStartMusic && !this.musicMuted && !this.musicTimer) {
      this.startMusic();
    }
  }

  public setMuted(mute: boolean): void {
    this.muted = mute;
    if (mute) {
      this.stopEngineHum();
    } else {
      this.ensureContext();
      this.playClick();
    }
  }

  public setMusicMuted(mute: boolean): void {
    this.musicMuted = mute;
    if (mute) {
      this.stopMusic();
    } else {
      this.startMusic();
    }
  }

  private getNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.noiseBuffer) return this.noiseBuffer;
    const len = Math.floor(ctx.sampleRate * 0.06);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;
    return buf;
  }

  public startMusic(): void {
    if (this.musicMuted || this.musicTimer) return;
    const ctx = this.createAudioContext();
    if (!ctx) return;

    try {
      if (!this.musicGain) {
        const master = ctx.createGain();
        master.gain.setValueAtTime(0.001, ctx.currentTime);
        master.gain.linearRampToValueAtTime(0.24, ctx.currentTime + 0.6);

        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1400, ctx.currentTime);

        filter.connect(master);
        master.connect(ctx.destination);
        this.musicGain = master;
        this.musicFilter = filter;
      } else {
        this.musicGain.gain.setTargetAtTime(0.24, ctx.currentTime, 0.15);
      }

      // 4-bar Aviator deep chill electronic progression (Am9 -> Fmaj7 -> Dm9 -> Em7)
      const chords = [
        { bass: 110.0, notes: [220.0, 261.63, 329.63, 392.0, 493.88] }, // Am9
        { bass: 87.31, notes: [174.61, 220.0, 261.63, 329.63, 440.0] }, // Fmaj7
        { bass: 73.42, notes: [146.83, 220.0, 261.63, 329.63, 440.0] }, // Dm9
        { bass: 82.41, notes: [164.81, 246.94, 293.66, 392.0, 493.88] }, // Em7
      ];
      const arpPattern = [0, -1, 2, 1, -1, 3, 4, -1, 2, -1, 1, 3, 4, -1, 2, 0];

      const playStep = () => {
        if (!this.ctx || !this.musicFilter || this.musicMuted) return;
        if (this.ctx.state === 'suspended') return;
        const now = this.ctx.currentTime + 0.02;
        const barIdx = Math.floor(this.musicStep / 16) % chords.length;
        const stepInBar = this.musicStep % 16;
        const chord = chords[barIdx];

        // Warm chord pad swell at start of each bar
        if (stepInBar === 0) {
          chord.notes.slice(0, 4).forEach((freq) => {
            if (!this.ctx || !this.musicFilter) return;
            const osc = this.ctx.createOscillator();
            const g = this.ctx.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(freq, now);
            g.gain.setValueAtTime(0.0001, now);
            g.gain.linearRampToValueAtTime(0.045, now + 0.18);
            g.gain.exponentialRampToValueAtTime(0.0008, now + 2.1);
            osc.connect(g);
            g.connect(this.musicFilter);
            osc.start(now);
            osc.stop(now + 2.15);
          });
        }

        // Deep warm bass groove
        if (stepInBar === 0 || stepInBar === 6 || stepInBar === 8 || stepInBar === 12) {
          const bassOsc = this.ctx.createOscillator();
          const bassGain = this.ctx.createGain();
          bassOsc.type = 'sine';
          bassOsc.frequency.setValueAtTime(chord.bass, now);
          bassGain.gain.setValueAtTime(0.001, now);
          bassGain.gain.linearRampToValueAtTime(0.16, now + 0.02);
          bassGain.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
          bassOsc.connect(bassGain);
          bassGain.connect(this.musicFilter);
          bassOsc.start(now);
          bassOsc.stop(now + 0.36);
        }

        // Soft electronic kick on quarter beats
        if (stepInBar % 4 === 0) {
          const kickOsc = this.ctx.createOscillator();
          const kickGain = this.ctx.createGain();
          kickOsc.type = 'sine';
          kickOsc.frequency.setValueAtTime(105, now);
          kickOsc.frequency.exponentialRampToValueAtTime(42, now + 0.11);
          kickGain.gain.setValueAtTime(0.18, now);
          kickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
          kickOsc.connect(kickGain);
          kickGain.connect(this.musicFilter);
          kickOsc.start(now);
          kickOsc.stop(now + 0.15);
        }

        // Light off-beat hi-hat pulse
        if (stepInBar % 4 === 2) {
          const src = this.ctx.createBufferSource();
          src.buffer = this.getNoiseBuffer(this.ctx);
          const hp = this.ctx.createBiquadFilter();
          hp.type = 'highpass';
          hp.frequency.setValueAtTime(5500, now);
          const hatGain = this.ctx.createGain();
          hatGain.gain.setValueAtTime(0.032, now);
          hatGain.gain.exponentialRampToValueAtTime(0.0005, now + 0.045);
          src.connect(hp);
          hp.connect(hatGain);
          hatGain.connect(this.musicGain!);
          src.start(now);
          src.stop(now + 0.05);
        }

        // Melodic synth pluck arpeggio
        const noteIdx = arpPattern[stepInBar];
        if (noteIdx >= 0) {
          const freq = chord.notes[noteIdx % chord.notes.length];
          const pluck = this.ctx.createOscillator();
          const pluckGain = this.ctx.createGain();
          pluck.type = 'sine';
          pluck.frequency.setValueAtTime(freq, now);
          pluckGain.gain.setValueAtTime(0.001, now);
          pluckGain.gain.linearRampToValueAtTime(0.065, now + 0.012);
          pluckGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.24);
          pluck.connect(pluckGain);
          pluckGain.connect(this.musicFilter);
          pluck.start(now);
          pluck.stop(now + 0.26);
        }

        this.musicStep = (this.musicStep + 1) % 64;
      };

      playStep();
      this.musicTimer = setInterval(playStep, 140); // ~107 BPM 16th notes
    } catch {
      // Ignore audio errors
    }
  }

  public stopMusic(): void {
    if (this.musicTimer) {
      clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
    if (this.ctx && this.musicGain) {
      try {
        this.musicGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.08);
      } catch {
        // Ignore
      }
    }
  }

  public playClick(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(640, now);
      osc.frequency.exponentialRampToValueAtTime(380, now + 0.045);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.05);
    } catch {
      // Ignore audio errors
    }
  }

  public playCountdownTick(isFinal = false): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(isFinal ? 880 : 660, now);
      gain.gain.setValueAtTime(0.045, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.09);
    } catch {
      // Ignore audio errors
    }
  }

  public startEngineHum(): void {
    const ctx = this.ensureContext();
    if (!ctx || this.engineOsc) return;
    try {
      const osc = ctx.createOscillator();
      const sub = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(92, ctx.currentTime);

      sub.type = 'triangle';
      sub.frequency.setValueAtTime(46, ctx.currentTime);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(260, ctx.currentTime);

      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.028, ctx.currentTime + 0.25);

      osc.connect(filter);
      sub.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      sub.start();

      this.engineOsc = osc;
      this.subOsc = sub;
      this.engineGain = gain;
    } catch {
      // Ignore audio init errors
    }
  }

  public updateEnginePitch(multiplier: number): void {
    if (!this.ctx || !this.engineOsc || this.muted) return;
    const clamped = Math.min(20, Math.max(1, multiplier));
    const targetFreq = 92 + Math.log(clamped) * 58;
    this.engineOsc.frequency.setTargetAtTime(targetFreq, this.ctx.currentTime, 0.08);
    if (this.subOsc) {
      this.subOsc.frequency.setTargetAtTime(targetFreq * 0.5, this.ctx.currentTime, 0.08);
    }
  }

  public stopEngineHum(): void {
    if (!this.ctx || !this.engineOsc || !this.engineGain) return;
    try {
      const now = this.ctx.currentTime;
      this.engineGain.gain.setTargetAtTime(0.0001, now, 0.05);
      const oscToStop = this.engineOsc;
      const subToStop = this.subOsc;
      setTimeout(() => {
        try {
          oscToStop.stop();
          oscToStop.disconnect();
          subToStop?.stop();
          subToStop?.disconnect();
        } catch {
          // Ignore already stopped
        }
      }, 150);
    } catch {
      // Ignore
    }
    this.engineOsc = null;
    this.subOsc = null;
    this.engineGain = null;
  }

  public playBetPlaced(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(520, now);
      osc.frequency.exponentialRampToValueAtTime(780, now + 0.09);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.13);
    } catch {
      // Ignore
    }
  }

  public playBetCancelled(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(560, now);
      osc.frequency.exponentialRampToValueAtTime(340, now + 0.12);
      gain.gain.setValueAtTime(0.07, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.13);
    } catch {
      // Ignore
    }
  }

  public playCashout(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      [587.33, 880, 1174.66].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + i * 0.055);
        gain.gain.setValueAtTime(0.1, now + i * 0.055);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.055 + 0.24);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.055);
        osc.stop(now + i * 0.055 + 0.24);
      });
    } catch {
      // Ignore
    }
  }

  public playTakeoff(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(190, now);
      osc.frequency.exponentialRampToValueAtTime(440, now + 0.26);
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.3);
      this.startEngineHum();
    } catch {
      // Ignore
    }
  }

  public playCrash(): void {
    this.stopEngineHum();
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(340, now);
      osc.frequency.exponentialRampToValueAtTime(85, now + 0.36);
      gain.gain.setValueAtTime(0.08, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.38);
    } catch {
      // Ignore
    }
  }

  public playError(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime;
      [220, 175].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + i * 0.08);
        gain.gain.setValueAtTime(0.06, now + i * 0.08);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.08 + 0.09);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.08);
        osc.stop(now + i * 0.08 + 0.09);
      });
    } catch {
      // Ignore
    }
  }
}

export const soundFx = new SoundEffects();
