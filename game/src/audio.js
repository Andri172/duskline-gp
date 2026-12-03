// Synthesized sound, no audio files: an engine note that follows the car's
// speed, a noise hiss for tyres sliding or gravel under the wheels, short
// beeps for the start lights and a small jingle at the finish. Everything is
// built from oscillators and one noise buffer through a master gain, and
// nothing exists until the first user gesture starts the context, as the
// browser requires. M toggles mute. In screenshot mode the module is simply
// never started, and every call is a no-op.

export function createAudio() {
  let ctx = null;
  let master = null;
  let engineOsc = null;
  let engineFilter = null;
  let engineGain = null;
  let skidSource = null;
  let skidGain = null;
  let muted = false;

  /** Create the context and the two continuous voices. Safe to call twice. */
  function start() {
    if (ctx !== null) {
      if (ctx.state === 'suspended') ctx.resume();
      return;
    }
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    ctx = new AudioContext();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);

    // The engine: a sawtooth through a lowpass, pitch and brightness set per
    // frame from the car's speed.
    engineOsc = ctx.createOscillator();
    engineOsc.type = 'sawtooth';
    engineOsc.frequency.value = 55;
    engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 320;
    engineFilter.Q.value = 2;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    engineOsc.connect(engineFilter).connect(engineGain).connect(master);
    engineOsc.start();

    // The skid: looped white noise through a bandpass, silent until tyres slide.
    const noiseLength = ctx.sampleRate;
    const noiseBuffer = ctx.createBuffer(1, noiseLength, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < noiseLength; i += 1) data[i] = Math.random() * 2 - 1;
    skidSource = ctx.createBufferSource();
    skidSource.buffer = noiseBuffer;
    skidSource.loop = true;
    const skidFilter = ctx.createBiquadFilter();
    skidFilter.type = 'bandpass';
    skidFilter.frequency.value = 900;
    skidFilter.Q.value = 0.8;
    skidGain = ctx.createGain();
    skidGain.gain.value = 0;
    skidSource.connect(skidFilter).connect(skidGain).connect(master);
    skidSource.start();
  }

  /** One short tone: used for countdown beeps, the green light and UI ticks. */
  function beep(frequency, seconds, volume = 0.25, type = 'square') {
    if (ctx === null) return;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = frequency;
    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + seconds);
    osc.connect(gain).connect(master);
    osc.start(now);
    osc.stop(now + seconds + 0.02);
  }

  /** Three rising notes when the player finishes. */
  function jingle() {
    if (ctx === null) return;
    beep(523.25, 0.16, 0.22, 'triangle');
    window.setTimeout(() => beep(659.25, 0.16, 0.22, 'triangle'), 130);
    window.setTimeout(() => beep(783.99, 0.34, 0.24, 'triangle'), 260);
  }

  return {
    start,
    beep,
    jingle,
    /**
     * Per frame: speedRatio 0..1 drives the engine note; slide 0..1 is how
     * hard the tyres are sliding or churning gravel, and drives the hiss.
     * `running` is false on menus, where the engine idles quietly.
     */
    update(speedRatio, slide, running) {
      if (ctx === null) return;
      const now = ctx.currentTime;
      const targetFreq = 52 + speedRatio * 190 + (running ? 0 : -8);
      engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.06);
      engineFilter.frequency.setTargetAtTime(280 + speedRatio * 1400, now, 0.08);
      engineGain.gain.setTargetAtTime(running ? 0.055 + speedRatio * 0.05 : 0.02, now, 0.1);
      skidGain.gain.setTargetAtTime(Math.min(0.16, slide * 0.16), now, 0.05);
    },
    /** Silence both continuous voices at once (game over, tab hidden). */
    hush() {
      if (ctx === null) return;
      const now = ctx.currentTime;
      engineGain.gain.setTargetAtTime(0, now, 0.05);
      skidGain.gain.setTargetAtTime(0, now, 0.05);
    },
    toggleMute() {
      muted = !muted;
      if (master !== null) master.gain.value = muted ? 0 : 0.5;
      return muted;
    },
    isMuted() {
      return muted;
    },
  };
}
