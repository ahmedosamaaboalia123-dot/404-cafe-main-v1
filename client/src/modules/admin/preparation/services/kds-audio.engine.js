/**
 * PRP-S10 & PRP-F07: Synthetic Web Audio API Chime Engine for KDS Screens
 * Generates sharp kitchen bell chimes and alert tones autonomously without external audio files.
 */

class KdsAudioEngine {
  constructor() {
    this.ctx = null;
    this.volume = 0.8;
    this.soundEnabled = true;
    this.isUnlocked = false;
    this.lastChimeTime = 0;
    this.chimeDebounceMs = 800; // PRP-S16: 800ms chime throttling
  }

  getAudioContext() {
    if (!this.ctx && typeof window !== "undefined") {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) {
        this.ctx = new AudioContextClass();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  unlock() {
    const ctx = this.getAudioContext();
    if (ctx && ctx.state !== "closed") {
      ctx.resume().then(() => {
        this.isUnlocked = true;
      }).catch(() => {});
    }
  }

  setVolume(vol) {
    this.volume = Math.max(0, Math.min(1, Number(vol) || 0.8));
  }

  setSoundEnabled(enabled) {
    this.soundEnabled = Boolean(enabled);
  }

  canPlay() {
    if (!this.soundEnabled) return false;
    const now = Date.now();
    if (now - this.lastChimeTime < this.chimeDebounceMs) {
      return false;
    }
    this.lastChimeTime = now;
    return true;
  }

  /**
   * Strike a sharp dual-tone bell chime (880Hz / 1760Hz) with natural decay
   */
  playNewTicketChime() {
    if (!this.canPlay()) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(this.volume * 0.9, now);
      masterGain.connect(ctx.destination);

      // Fundamental tone (A5: 880Hz)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = "sine";
      osc1.frequency.setValueAtTime(880, now);
      gain1.gain.setValueAtTime(0.8, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.65);
      osc1.connect(gain1);
      gain1.connect(masterGain);

      // Harmonic strike overtone (A6: 1760Hz)
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = "triangle";
      osc2.frequency.setValueAtTime(1760, now);
      gain2.gain.setValueAtTime(0.6, now);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.4);
      osc2.connect(gain2);
      gain2.connect(masterGain);

      // Start & stop
      osc1.start(now);
      osc2.start(now);
      osc1.stop(now + 0.7);
      osc2.stop(now + 0.45);
    } catch {
      // Ignore audio synthesis errors on locked browsers
    }
  }

  /**
   * Strike an urgent 3-tone chime for rush tickets or delayed orders
   */
  playUrgentChime() {
    if (!this.canPlay()) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    try {
      const freqs = [1046.5, 1318.51, 1567.98]; // C6, E6, G6
      const now = ctx.currentTime;
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(this.volume, now);
      masterGain.connect(ctx.destination);

      freqs.forEach((freq, idx) => {
        const toneTime = now + idx * 0.12;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, toneTime);
        gain.gain.setValueAtTime(0.7, toneTime);
        gain.gain.exponentialRampToValueAtTime(0.001, toneTime + 0.35);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(toneTime);
        osc.stop(toneTime + 0.38);
      });
    } catch {
      // Ignore
    }
  }

  /**
   * PRP-F12: Silent Append Alert Chime
   * High-pitched urgent double-chime when new items are appended to an existing ticket
   */
  playAppendAlertChime() {
    if (!this.canPlay()) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    try {
      const freqs = [1174.66, 1479.98]; // D6, F#6
      const now = ctx.currentTime;
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(this.volume * 0.95, now);
      masterGain.connect(ctx.destination);

      freqs.forEach((freq, idx) => {
        const toneTime = now + idx * 0.14;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "square"; // Crisp buzzer-tone style for appends
        osc.frequency.setValueAtTime(freq, toneTime);
        gain.gain.setValueAtTime(0.5, toneTime);
        gain.gain.exponentialRampToValueAtTime(0.001, toneTime + 0.32);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(toneTime);
        osc.stop(toneTime + 0.35);
      });
    } catch {
      // Ignore
    }
  }

  /**
   * Positive completion chime (F5 -> A5)
   */
  playReadyChime() {
    if (!this.canPlay()) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(this.volume * 0.7, now);
      masterGain.connect(ctx.destination);

      [698.46, 880].forEach((freq, idx) => {
        const toneTime = now + idx * 0.09;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, toneTime);
        gain.gain.setValueAtTime(0.6, toneTime);
        gain.gain.exponentialRampToValueAtTime(0.001, toneTime + 0.3);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(toneTime);
        osc.stop(toneTime + 0.32);
      });
    } catch {
      // Ignore
    }
  }

  /**
   * PRP-F13: Cancel Buzzer Alarm
   * Discordant low-frequency sawtooth alarm alerting the kitchen to stop preparation immediately.
   */
  playCancelBuzzer() {
    if (!this.soundEnabled) return;
    const ctx = this.getAudioContext();
    if (!ctx) return;

    try {
      const now = ctx.currentTime;
      const masterGain = ctx.createGain();
      masterGain.gain.setValueAtTime(this.volume, now);
      masterGain.connect(ctx.destination);

      [220, 180, 220].forEach((freq, idx) => {
        const toneTime = now + idx * 0.16;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sawtooth";
        osc.frequency.setValueAtTime(freq, toneTime);
        gain.gain.setValueAtTime(0.85, toneTime);
        gain.gain.exponentialRampToValueAtTime(0.001, toneTime + 0.28);
        osc.connect(gain);
        gain.connect(masterGain);
        osc.start(toneTime);
        osc.stop(toneTime + 0.3);
      });
    } catch {
      // Ignore
    }
  }
}

export const kdsAudioEngine = new KdsAudioEngine();
