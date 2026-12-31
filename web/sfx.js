/* CropWise retro sound effects.
 *
 * Short 8-bit style blips synthesized with the Web Audio API — no audio files.
 * The context is created lazily on the first click, which satisfies browser
 * autoplay rules. Volume (0–100) is stored under `cropwise-sfx-volume`.
 */
(function () {
  "use strict";

  const STORAGE_KEY = "cropwise-sfx";
  const VOLUME_KEY = "cropwise-sfx-volume";
  const DEFAULT_VOLUME = 85;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;

  let ctx = null;
  let enabled = true;
  let volume = DEFAULT_VOLUME;

  const clampVolume = (value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0)));

  try {
    enabled = localStorage.getItem(STORAGE_KEY) !== "off";
    const stored = localStorage.getItem(VOLUME_KEY);
    if (stored !== null) volume = clampVolume(stored);
  } catch (_) {
    /* storage unavailable */
  }

  function context() {
    if (!AudioCtx) return null;
    if (!ctx) {
      try {
        ctx = new AudioCtx();
      } catch (_) {
        return null;
      }
    }
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    return ctx;
  }

  // Unlock the audio context on the very first pointer/key gesture (capture
  // phase), before any slider or button handler runs. Without this, the first
  // ticks created the context while it was still suspended and queued at
  // currentTime 0, so they all fired together as one glitch when it resumed.
  if (AudioCtx) {
    const unlock = () => { context(); };
    window.addEventListener("pointerdown", unlock, { capture: true, passive: true });
    window.addEventListener("keydown", unlock, { capture: true });
  }

  function tone({ freq, to, dur = 0.06, type = "square", vol = 0.18, delay = 0 }) {
    if (!enabled || !AudioCtx || volume <= 0) return;
    const audio = context();
    const start = audio.currentTime + delay;
    // Base volumes are already loud; the user's volume scales them on top.
    const peak = vol * (volume / 100);
    if (peak <= 0.0001) return;

    const osc = audio.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (to) osc.frequency.exponentialRampToValueAtTime(to, start + dur);

    const gain = audio.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start(start);
    osc.stop(start + dur + 0.02);
  }

  function announce() {
    document.dispatchEvent(new CustomEvent("cropwise:sfxchange", { detail: { enabled, volume } }));
  }

  function storeVolume() {
    try {
      localStorage.setItem(VOLUME_KEY, String(volume));
    } catch (_) {
      /* ignore */
    }
  }

  // Slider ticks are throttled (45 ms) so dragging a range sounds like a soft
  // zipper instead of a machine gun. Pitch follows the slider position:
  // 260 Hz at the low end rising to 680 Hz at the high end, as a triangle wave
  // peaking at gain 0.08 with a quick exponential fade-out.
  const TICK_THROTTLE_MS = 45;
  const TICK_LOW_HZ = 260;
  const TICK_HIGH_HZ = 680;
  const TICK_GAIN = 0.08;
  let lastTickAt = -1e9;
  const nowMs = () =>
    typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();

  const SFX = {
    click() {
      tone({ freq: 660, to: 440, dur: 0.055, vol: 0.2 });
    },
    tick(ratio = 0.5) {
      if (!enabled || !AudioCtx || volume <= 0) return false;
      const now = nowMs();
      if (now - lastTickAt < TICK_THROTTLE_MS) return false;
      const audio = context();
      // Resume is asynchronous; never stack ticks at time 0 while suspended.
      if (!audio || audio.state === "suspended") return false;
      lastTickAt = now;
      const r = Math.max(0, Math.min(1, Number(ratio) || 0));
      tone({
        freq: TICK_LOW_HZ + r * (TICK_HIGH_HZ - TICK_LOW_HZ),
        dur: 0.035,
        type: "triangle",
        vol: TICK_GAIN,
      });
      return true;
    },
    select() {
      tone({ freq: 523, dur: 0.045, vol: 0.16 });
      tone({ freq: 784, dur: 0.06, vol: 0.16, delay: 0.055 });
    },
    open() {
      tone({ freq: 420, to: 300, dur: 0.08, type: "triangle", vol: 0.18 });
    },
    coin() {
      tone({ freq: 988, dur: 0.045, vol: 0.16 });
      tone({ freq: 1319, dur: 0.085, vol: 0.16, delay: 0.05 });
    },
    error() {
      tone({ freq: 220, to: 150, dur: 0.14, type: "sawtooth", vol: 0.18 });
    },
    isEnabled: () => enabled,
    toggle() {
      enabled = !enabled;
      try {
        localStorage.setItem(STORAGE_KEY, enabled ? "on" : "off");
      } catch (_) {
        /* ignore */
      }
      announce();
      return enabled;
    },
    getVolume: () => volume,
    setVolume(value, { persist = true } = {}) {
      volume = clampVolume(value);
      if (persist) storeVolume();
      announce();
      return volume;
    },
    resetVolume() {
      volume = DEFAULT_VOLUME;
      try {
        localStorage.removeItem(VOLUME_KEY);
      } catch (_) {
        /* ignore */
      }
      announce();
      return volume;
    },
    preview() {
      tone({ freq: 660, to: 440, dur: 0.055, vol: 0.2 });
    },
  };

  window.SFX = SFX;
})();
