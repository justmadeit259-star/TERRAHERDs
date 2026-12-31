/* CropWise ambient background music.
 *
 * Procedurally generated with the Web Audio API — no audio assets, no
 * licensing, no network request. A slow four-chord progression (Dm9 →
 * Bbmaj7 → Gm7 → A7sus) under a sparse pentatonic arpeggio, run through a
 * low-pass filter, a soft feedback delay and a gentle compressor.
 *
 * Round 9: music is ON by default on every page load. Browsers block audio
 * until a user gesture, so the score is armed at boot and starts on the first
 * pointer/key gesture. Turning music off in the menu mutes it for the current
 * session; it comes back on the next page load. Volume (0–100) lives in
 * `cropwise-music-volume`; `cropwise-music` records the current state.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "cropwise-music";
  const VOLUME_KEY = "cropwise-music-volume";
  const DEFAULT_VOLUME = 85;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const button = document.getElementById("musicToggle");

  const clampVolume = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

  let volume = DEFAULT_VOLUME;
  try {
    const stored = localStorage.getItem(VOLUME_KEY);
    if (stored !== null) volume = clampVolume(stored);
  } catch (_) {
    /* storage unavailable */
  }

  if (!AudioCtx) {
    // Keep the menu / settings volume controls usable even without Web Audio.
    window.Music = {
      isPlaying: () => false,
      toggle: () => {},
      start: () => {},
      stop: () => {},
      getVolume: () => volume,
      setVolume: (value) => {
        volume = clampVolume(value);
        try {
          localStorage.setItem(VOLUME_KEY, String(volume));
        } catch (_) {
          /* ignore */
        }
        document.dispatchEvent(
          new CustomEvent("cropwise:musicchange", { detail: { playing: false, volume } })
        );
        return volume;
      },
      resetVolume: () => {
        volume = DEFAULT_VOLUME;
        try {
          localStorage.removeItem(VOLUME_KEY);
        } catch (_) {
          /* ignore */
        }
        document.dispatchEvent(
          new CustomEvent("cropwise:musicchange", { detail: { playing: false, volume } })
        );
        return volume;
      },
    };
    return;
  }

  const BPM = 56;
  const BAR = (60 / BPM) * 4; // seconds per bar
  const MASTER_LEVEL = 1.0;

  // Dm9 → Bbmaj7 → Gm7 → A7sus
  const CHORDS = [
    [146.83, 174.61, 220.0, 261.63, 329.63],
    [116.54, 146.83, 174.61, 220.0],
    [98.0, 116.54, 146.83, 174.61],
    [110.0, 146.83, 164.81, 196.0],
  ];
  const PENTATONIC = [293.66, 349.23, 392.0, 440.0, 523.25, 587.33];

  let ctx = null;
  let master = null;
  let output = null;
  let playing = false;
  let timer = null;
  let nextBar = 0;
  let barIndex = 0;

  function buildGraph() {
    ctx = new AudioCtx();

    master = ctx.createGain();
    master.gain.value = 0;

    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 2600;
    filter.Q.value = 0.4;

    // Gentle glue compression so the louder pad never clips.
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -10;
    compressor.knee.value = 12;
    compressor.ratio.value = 5;
    compressor.attack.value = 0.005;
    compressor.release.value = 0.25;

    // User-facing music volume (0–100 → gain 0–1).
    output = ctx.createGain();
    output.gain.value = volume / 100;

    // Feedback delay used as a send, for a soft tail.
    const delay = ctx.createDelay(1.0);
    delay.delayTime.value = 0.42;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.3;
    const wet = ctx.createGain();
    wet.gain.value = 0.36;

    master.connect(filter);
    filter.connect(compressor);
    filter.connect(delay);
    delay.connect(feedback);
    feedback.connect(delay);
    delay.connect(wet);
    wet.connect(compressor);
    compressor.connect(output);
    output.connect(ctx.destination);
  }

  function playChord(frequencies, at, duration) {
    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.linearRampToValueAtTime(0.2, at + duration * 0.35);
    envelope.gain.linearRampToValueAtTime(0.0001, at + duration + 1.2);
    envelope.connect(master);

    frequencies.forEach((frequency, i) => {
      const osc = ctx.createOscillator();
      osc.type = i % 2 === 0 ? "sine" : "triangle";
      osc.frequency.value = frequency;
      osc.detune.value = (i - 1.5) * 5; // gentle chorus spread
      osc.connect(envelope);
      osc.start(at);
      osc.stop(at + duration + 1.3);
    });
  }

  function playNote(frequency, at) {
    const osc = ctx.createOscillator();
    osc.type = "triangle";
    osc.frequency.value = frequency;

    const envelope = ctx.createGain();
    envelope.gain.setValueAtTime(0.0001, at);
    envelope.gain.linearRampToValueAtTime(0.14, at + 0.02);
    envelope.gain.exponentialRampToValueAtTime(0.0001, at + 1.7);

    osc.connect(envelope);
    envelope.connect(master);
    osc.start(at);
    osc.stop(at + 1.8);
  }

  // Look-ahead scheduler: queue the next bar slightly before it is due.
  function schedule() {
    if (!ctx) return;
    while (nextBar < ctx.currentTime + 1.0) {
      playChord(CHORDS[barIndex % CHORDS.length], nextBar, BAR);

      for (let k = 0; k < 3; k += 1) {
        const at = nextBar + (k + 0.5) * (BAR / 4);
        const note = PENTATONIC[(barIndex * 3 + k * 2) % PENTATONIC.length];
        playNote(note, at);
      }

      nextBar += BAR;
      barIndex += 1;
    }
  }

  function fadeTo(level, seconds) {
    const now = ctx.currentTime;
    master.gain.cancelScheduledValues(now);
    master.gain.setValueAtTime(Math.max(master.gain.value, 0.0001), now);
    master.gain.linearRampToValueAtTime(level, now + seconds);
  }

  function applyVolume(immediate = false) {
    if (!ctx || !output) return;
    const target = Math.max(0.0001, volume / 100);
    const now = ctx.currentTime;
    output.gain.cancelScheduledValues(now);
    if (immediate) {
      output.gain.setValueAtTime(target, now);
    } else {
      output.gain.setTargetAtTime(target, now, 0.04);
    }
  }

  function storePlaying() {
    try {
      localStorage.setItem(STORAGE_KEY, playing ? "on" : "off");
    } catch {
      /* storage may be unavailable */
    }
  }

  async function start() {
    if (playing) return;
    playing = true;
    storePlaying();

    if (!ctx) buildGraph();
    applyVolume(true);
    if (ctx.state === "suspended") {
      try {
        await ctx.resume();
      } catch (_) {
        playing = false;
        storePlaying();
        updateUI();
        return;
      }
    }
    // The user may have switched music off while the context was resuming.
    if (!playing) return;

    barIndex = 0;
    nextBar = ctx.currentTime + 0.2;
    fadeTo(MASTER_LEVEL, 2.5);
    schedule();
    timer = setInterval(schedule, 250);
    updateUI();
  }

  function stop() {
    if (!playing) return;
    playing = false;
    storePlaying();
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    if (ctx) fadeTo(0.0001, 1.1);
    updateUI();
  }

  function updateUI() {
    if (button) {
      button.classList.toggle("on", playing);
      button.setAttribute("aria-pressed", String(playing));
      button.title = playing ? "Mute background music" : "Play background music";
    }
    // Any other music control (e.g. the app menu switch) stays in sync.
    document.querySelectorAll("[data-music-toggle]").forEach((el) => {
      el.classList.toggle("on", playing);
      el.setAttribute("aria-checked", String(playing));
    });
    document.dispatchEvent(new CustomEvent("cropwise:musicchange", { detail: { playing, volume } }));
  }

  function toggle() {
    if (playing) stop();
    else start();
  }

  function setVolume(value, { persist = true } = {}) {
    volume = clampVolume(value);
    if (persist) {
      try {
        localStorage.setItem(VOLUME_KEY, String(volume));
      } catch (_) {
        /* ignore */
      }
    }
    applyVolume();
    updateUI();
    return volume;
  }

  function resetVolume() {
    volume = DEFAULT_VOLUME;
    try {
      localStorage.removeItem(VOLUME_KEY);
    } catch (_) {
      /* ignore */
    }
    applyVolume();
    updateUI();
    return volume;
  }

  // A pointerdown that auto-resumes music would otherwise be followed by the
  // control's own click and immediately toggle it back off.
  let suppressClick = false;

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest && event.target.closest("#musicToggle, [data-music-toggle]");
    if (!trigger) return;
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    toggle();
  });

  // Music is ON by default on every load: arm it and start on the first user
  // gesture — autoplay policies forbid starting before any interaction. This
  // deliberately ignores an old stored "off" from a previous visit.
  const armResume = () => {
    const resume = (event) => {
      if (event && event.type === "keydown") {
        // Modifier-only presses and Tab are not an intentional "start" gesture.
        if (["Shift", "Control", "Alt", "Meta", "Tab"].includes(event.key)) return;
      }
      document.removeEventListener("pointerdown", resume, true);
      document.removeEventListener("keydown", resume, true);
      const target = event && event.target;
      if (target && target.closest && target.closest("#musicToggle, [data-music-toggle]")) {
        // Let this same gesture start music, then swallow the follow-up click
        // so the toggle does not immediately stop it again.
        suppressClick = true;
      }
      if (!playing) start();
    };
    document.addEventListener("pointerdown", resume, true);
    document.addEventListener("keydown", resume, true);
  };
  armResume();

  window.Music = {
    isPlaying: () => playing,
    toggle,
    start,
    stop,
    getVolume: () => volume,
    setVolume,
    resetVolume,
  };

  updateUI();
})();
