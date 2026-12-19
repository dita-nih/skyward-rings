// SKYWARD AERION — procedural WebAudio. Engine growl tracks throttle and
// RPM, wind rush tracks airspeed, rings chime, touchdowns thud. No audio
// files; everything is synthesised after the first user gesture.

export function createAudio() {
  let ctx = null;
  let master = null;
  let engineOsc = null, engineGain = null, engineFilter = null;
  let windGain = null, windFilter = null;
  let muted = false;
  let stallBeepAt = 0;

  function ensure() {
    if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return true; }
    const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    if (!AC) return false;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.55;
    master.connect(ctx.destination);

    // Engine: two detuned saws through a lowpass, pitch follows RPM.
    engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass'; engineFilter.frequency.value = 420;
    engineGain = ctx.createGain(); engineGain.gain.value = 0;
    engineOsc = ctx.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 55;
    const sub = ctx.createOscillator(); sub.type = 'square'; sub.frequency.value = 28;
    const subGain = ctx.createGain(); subGain.gain.value = 0.5;
    engineOsc.connect(engineFilter); sub.connect(subGain); subGain.connect(engineFilter);
    engineFilter.connect(engineGain); engineGain.connect(master);
    engineOsc.start(); sub.start();
    engineOsc._sub = sub;

    // Wind: looped noise through a bandpass whose gain follows airspeed.
    const len = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.sin(i * 12.9898) * 43758.5453 % 1; // deterministic pseudo-noise
      last = last * 0.72 + white * 0.28;
      data[i] = last * 2.4;
    }
    const src = ctx.createBufferSource(); src.buffer = buffer; src.loop = true;
    windFilter = ctx.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 700; windFilter.Q.value = 0.6;
    windGain = ctx.createGain(); windGain.gain.value = 0;
    src.connect(windFilter); windFilter.connect(windGain); windGain.connect(master);
    src.start();
    return true;
  }

  function tone(freq, dur, type = 'sine', gain = 0.2, delay = 0, slideTo = null) {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(g); g.connect(master);
    osc.start(t0); osc.stop(t0 + dur + 0.05);
  }

  function thud(strength = 1) {
    if (!ctx || muted) return;
    tone(64, 0.28, 'sine', 0.5 * strength, 0, 34);
    tone(140, 0.1, 'triangle', 0.2 * strength);
  }

  return {
    start() { ensure(); },
    toggleMute() {
      muted = !muted;
      if (master) master.gain.value = muted ? 0 : 0.55;
      return muted;
    },
    get muted() { return muted; },
    update(engine, nowSec) {
      if (!ctx) return;
      const p = engine.state.plane;
      const rpm = 46 + p.throttle * 96 + (p.boosting ? 26 : 0);
      engineOsc.frequency.setTargetAtTime(rpm, ctx.currentTime, 0.06);
      engineOsc._sub.frequency.setTargetAtTime(rpm * 0.5, ctx.currentTime, 0.06);
      engineFilter.frequency.setTargetAtTime(300 + p.throttle * 900, ctx.currentTime, 0.08);
      engineGain.gain.setTargetAtTime(p.fuel > 0 ? 0.05 + p.throttle * 0.13 : 0.012, ctx.currentTime, 0.08);
      windGain.gain.setTargetAtTime(Math.min(0.34, p.speed * 0.0038), ctx.currentTime, 0.1);
      windFilter.frequency.setTargetAtTime(480 + p.speed * 9, ctx.currentTime, 0.1);
      if (p.stalled && p.airborne && nowSec - stallBeepAt > 0.55) {
        stallBeepAt = nowSec;
        tone(880, 0.12, 'square', 0.07);
      }
    },
    event(type, data = {}) {
      if (!ctx || muted) return;
      if (type === 'ring') { tone(784, 0.16, 'sine', 0.2); tone(1175, 0.22, 'sine', 0.14, 0.05); }
      else if (type === 'perfect') { [880, 1109, 1319, 1760].forEach((f, i) => tone(f, 0.24, 'sine', 0.18, i * 0.06)); }
      else if (type === 'nearmiss') tone(520, 0.14, 'triangle', 0.14, 0, 700);
      else if (type === 'ringmissed') tone(300, 0.2, 'triangle', 0.12, 0, 190);
      else if (type === 'touchdown') { thud(data.grade === 'S' ? 0.5 : 1); if (data.grade === 'S' || data.grade === 'A') [660, 880, 990].forEach((f, i) => tone(f, 0.3, 'sine', 0.15, 0.08 + i * 0.09)); }
      else if (type === 'bounce') thud(0.7);
      else if (type === 'crash') { thud(1.6); tone(120, 0.7, 'sawtooth', 0.2, 0, 40); }
      else if (type === 'takeoff') tone(440, 0.3, 'sine', 0.1, 0, 660);
      else if (type === 'spin') tone(980, 0.4, 'square', 0.09, 0, 420);
      else if (type === 'spinRecovery') tone(520, 0.25, 'sine', 0.16, 0, 880);
      else if (type === 'lowpass' || type === 'towermiss') tone(990, 0.18, 'triangle', 0.14);
      else if (type === 'finished') [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.4, 'sine', 0.16, i * 0.11));
      else if (type === 'ui') tone(660, 0.06, 'sine', 0.08);
      else if (type === 'buy') { tone(880, 0.12, 'sine', 0.14); tone(1320, 0.18, 'sine', 0.12, 0.06); }
    },
  };
}
