/* OpenLeague audio — 100% synthesized via Web Audio API. No assets, no samples. */

export class AudioSys {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;

  private engineOsc: OscillatorNode[] = [];
  private engineGain: GainNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;

  private boostGain: GainNode | null = null;
  private boostFilter: BiquadFilterNode | null = null;

  private crowdGain: GainNode | null = null;
  private crowdSrc: AudioBufferSourceNode | null = null;

  private volume = 0.75;
  private muted = false;
  private ready = false;

  private ensure(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ready) return null;
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
      // pre-render 2s of white noise
      const len = this.ctx.sampleRate * 2;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.buildEngine();
      this.buildBoost();
      this.buildCrowd();
    }
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  unlock() {
    this.ready = true;
    this.ensure();
  }

  setVolume(v: number) {
    this.volume = v;
    this.applyMaster();
  }
  setMuted(m: boolean) {
    this.muted = m;
    this.applyMaster();
  }
  private applyMaster() {
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime, 0.03);
    }
  }

  private buildEngine() {
    if (!this.ctx || !this.master) return;
    const ctx = this.ctx;
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = "lowpass";
    this.engineFilter.frequency.value = 240;
    this.engineFilter.Q.value = 6;
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0.0;
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.master);
    const freqs = [55, 55 * 1.5, 55 * 2.02];
    const types: OscillatorType[] = ["sawtooth", "square", "sawtooth"];
    this.engineOsc = freqs.map((f, i) => {
      const o = ctx.createOscillator();
      o.type = types[i];
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 0.5 : 0.18;
      o.connect(g);
      g.connect(this.engineFilter!);
      o.start();
      return o;
    });
  }

  private buildBoost() {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    this.boostFilter = ctx.createBiquadFilter();
    this.boostFilter.type = "bandpass";
    this.boostFilter.frequency.value = 700;
    this.boostFilter.Q.value = 1.1;
    this.boostGain = ctx.createGain();
    this.boostGain.gain.value = 0;
    src.connect(this.boostFilter);
    this.boostFilter.connect(this.boostGain);
    this.boostGain.connect(this.master);
    src.start();
  }

  private buildCrowd() {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const ctx = this.ctx;
    this.crowdSrc = ctx.createBufferSource();
    this.crowdSrc.buffer = this.noiseBuf;
    this.crowdSrc.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 420;
    bp.Q.value = 0.35;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 900;
    this.crowdGain = ctx.createGain();
    this.crowdGain.gain.value = 0.028;
    this.crowdSrc.connect(bp);
    bp.connect(lp);
    lp.connect(this.crowdGain);
    this.crowdGain.connect(this.master);
    this.crowdSrc.start();
  }

  /** Per-frame driving loop update. speedNorm 0..1, boosting = flame active */
  updateDrive(speedNorm: number, boosting: boolean, inMenu: boolean) {
    const ctx = this.ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    if (this.engineGain && this.engineFilter) {
      const g = inMenu ? 0 : 0.05 + speedNorm * 0.1;
      this.engineGain.gain.setTargetAtTime(g, t, 0.08);
      this.engineFilter.frequency.setTargetAtTime(180 + speedNorm * 900, t, 0.1);
      const base = 46 + speedNorm * 88;
      this.engineOsc.forEach((o, i) => o.frequency.setTargetAtTime(base * [1, 1.5, 2.02][i], t, 0.1));
    }
    if (this.boostGain) {
      this.boostGain.gain.setTargetAtTime(boosting && !inMenu ? 0.34 : 0, t, 0.06);
      this.boostFilter?.frequency.setTargetAtTime(520 + speedNorm * 700, t, 0.08);
    }
  }

  setCrowdLevel(v: number) {
    if (this.crowdGain && this.ctx) this.crowdGain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.4);
  }

  private blip(freq: number, dur: number, type: OscillatorType, gain: number, when = 0, sweepTo?: number) {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime + when;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (sweepTo) o.frequency.exponentialRampToValueAtTime(Math.max(1, sweepTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  private noiseHit(dur: number, gain: number, filterFreq: number, type: BiquadFilterType = "lowpass", when = 0) {
    const ctx = this.ensure();
    if (!ctx || !this.master || !this.noiseBuf) return;
    const t0 = ctx.currentTime + when;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.7 + Math.random() * 0.6;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = filterFreq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  uiClick() { this.blip(2100, 0.05, "square", 0.05); }
  uiHover() { this.blip(3200, 0.025, "sine", 0.02); }
  uiBack() { this.blip(900, 0.07, "square", 0.05); }

  countBeep(final: boolean) {
    if (final) {
      this.blip(1046, 0.5, "square", 0.16);
      this.blip(1568, 0.62, "sine", 0.14, 0.02);
    } else {
      this.blip(659, 0.16, "square", 0.12);
    }
  }

  whistle(blast = 0.7) {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    const t0 = ctx.currentTime;
    [2350, 2610].forEach((f) => {
      const o = ctx.createOscillator();
      o.type = "square";
      o.frequency.value = f;
      // trill LFO
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 42;
      const lg = ctx.createGain();
      lg.gain.value = 320;
      lfo.connect(lg);
      lg.connect(o.frequency);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.055, t0 + 0.02);
      g.gain.setValueAtTime(0.055, t0 + blast * 0.6);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + blast);
      o.connect(g);
      g.connect(this.master!);
      o.start(t0); lfo.start(t0);
      o.stop(t0 + blast + 0.05); lfo.stop(t0 + blast + 0.05);
    });
  }

  ballHit(intensity: number) {
    const i = Math.min(1, Math.max(0.06, intensity));
    this.noiseHit(0.09 + i * 0.06, 0.28 * i + 0.08, 380 + i * 500);
    this.blip(88 + i * 40, 0.16, "sine", 0.5 * i + 0.12, 0, 46);
    this.blip(176 + i * 90, 0.07, "triangle", 0.18 * i, 0.004);
  }

  wallBounce(intensity: number) {
    const i = Math.min(1, Math.max(0.05, intensity));
    this.noiseHit(0.07, 0.16 * i, 240);
    this.blip(70, 0.1, "sine", 0.3 * i, 0, 42);
  }

  padPickup(big: boolean) {
    if (big) {
      this.blip(523, 0.12, "square", 0.1);
      this.blip(784, 0.12, "square", 0.1, 0.07);
      this.blip(1175, 0.22, "square", 0.12, 0.14);
    } else {
      this.blip(1046, 0.07, "square", 0.07);
      this.blip(1397, 0.09, "sine", 0.07, 0.045);
    }
  }

  jump() { this.blip(340, 0.1, "square", 0.09, 0, 520); }
  flip() { this.noiseHit(0.22, 0.2, 900, "bandpass"); this.blip(220, 0.18, "sawtooth", 0.08, 0, 90); }
  supersonic() {
    this.noiseHit(0.7, 0.34, 1600, "bandpass");
    this.blip(140, 0.65, "sawtooth", 0.14, 0, 320);
  }
  land() { this.noiseHit(0.05, 0.08, 300); }

  goal() {
    const ctx = this.ensure();
    if (!ctx || !this.master) return;
    // detonation
    this.noiseHit(1.5, 0.7, 140);
    this.noiseHit(0.9, 0.4, 900, "bandpass", 0.05);
    this.blip(52, 1.3, "sine", 0.55, 0, 30);
    // crowd roar swell
    if (this.crowdGain) {
      const t = ctx.currentTime;
      this.crowdGain.gain.cancelScheduledValues(t);
      this.crowdGain.gain.setValueAtTime(this.crowdGain.gain.value, t);
      this.crowdGain.gain.linearRampToValueAtTime(0.24, t + 0.25);
      this.crowdGain.gain.setTargetAtTime(0.05, t + 2.2, 1.1);
    }
    // rising chime arpeggio
    const notes = [523, 659, 784, 1047, 1319];
    notes.forEach((f, i) => this.blip(f, 0.34, "triangle", 0.16, 0.25 + i * 0.09));
  }

  kickoff() { this.whistle(0.55); }
  overtime() {
    this.blip(392, 0.3, "square", 0.14);
    this.blip(392, 0.3, "square", 0.14, 0.42);
    this.blip(523, 0.55, "square", 0.16, 0.84);
  }
  matchEnd(won: boolean) {
    const seq = won ? [523, 659, 784, 1047] : [392, 330, 262, 196];
    seq.forEach((f, i) => this.blip(f, 0.4, "triangle", 0.16, i * 0.22));
  }
  denied() { this.blip(160, 0.14, "square", 0.09); }
}
