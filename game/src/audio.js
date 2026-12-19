// Procedural WebAudio sound: engine hum tied to throttle, wind rush tied to speed,
// ring chimes, star sparkle, landing thud and UI blips. No audio files, starts on
// the first user interaction (browser autoplay rules).

export function createAudio() {
  let ctx = null;
  let master = null;
  let engineOsc = null;
  let engineGain = null;
  let windGain = null;
  let muted = false;

  function ensure() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ctx.destination);
      // Engine: two detuned oscillators through a lowpass, pitch follows throttle.
      engineOsc = ctx.createOscillator();
      engineOsc.type = 'sawtooth';
      engineOsc.frequency.value = 55;
      const engineOsc2 = ctx.createOscillator();
      engineOsc2.type = 'square';
      engineOsc2.frequency.value = 28;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 420;
      engineGain = ctx.createGain(); engineGain.gain.value = 0;
      engineOsc.connect(lp); engineOsc2.connect(lp);
      lp.connect(engineGain); engineGain.connect(master);
      engineOsc.start(); engineOsc2.start();
      engineOsc._sub = engineOsc2;
      // Wind: filtered noise buffer loop.
      const len = ctx.sampleRate * 2;
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.sin(i * 12.9898) * 43758.5453 % 1;
        last = last * 0.96 + white * 0.04;
        data[i] = last * 3;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = 700; bp.Q.value = 0.6;
      windGain = ctx.createGain(); windGain.gain.value = 0;
      src.connect(bp); bp.connect(windGain); windGain.connect(master);
      src.start();
      return true;
    } catch {
      return false;
    }
  }

  function tone(freq, dur, type = 'sine', vol = 0.25, slideTo = null, delay = 0) {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); g.connect(master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }

  return {
    unlock() { ensure(); },
    setMuted(m) {
      muted = m;
      if (master) master.gain.value = m ? 0 : 0.5;
    },
    isMuted() { return muted; },
    update(plane, flying) {
      if (!ctx) return;
      const t = ctx.currentTime;
      const rpm = flying ? 0.25 + plane.throttle * 0.75 : 0;
      engineOsc.frequency.setTargetAtTime(48 + rpm * 95 + plane.speed * 0.22, t, 0.08);
      engineOsc._sub.frequency.setTargetAtTime(24 + rpm * 48, t, 0.08);
      engineGain.gain.setTargetAtTime(flying && plane.fuel > 0 ? 0.05 + rpm * 0.075 : 0, t, 0.1);
      windGain.gain.setTargetAtTime(flying ? Math.min(0.16, plane.speed * 0.0018) : 0, t, 0.15);
    },
    ring(perfect) {
      tone(perfect ? 1175 : 880, 0.22, 'sine', 0.28);
      tone(perfect ? 1568 : 1175, 0.3, 'sine', 0.2, null, 0.07);
      if (perfect) tone(2093, 0.36, 'sine', 0.16, null, 0.14);
    },
    star() { tone(1568, 0.14, 'triangle', 0.22); tone(2093, 0.2, 'triangle', 0.16, null, 0.06); },
    nearMiss() { tone(660, 0.16, 'triangle', 0.2, 990); },
    thud(hard) {
      tone(hard ? 70 : 95, 0.28, 'sine', hard ? 0.5 : 0.3, 40);
    },
    crash() { tone(120, 0.7, 'sawtooth', 0.35, 32); tone(60, 0.9, 'sine', 0.45, 28, 0.05); },
    stall() { tone(440, 0.16, 'square', 0.1); tone(440, 0.16, 'square', 0.1, null, 0.2); },
    fanfare() {
      [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.34, 'triangle', 0.24, null, i * 0.11));
    },
    blip() { tone(740, 0.07, 'triangle', 0.14); },
    buy() { tone(988, 0.12, 'triangle', 0.2); tone(1319, 0.18, 'triangle', 0.16, null, 0.07); },
  };
}
