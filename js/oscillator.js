/**
 * IntensityOscillator -- drives ble.setIntensity on a repeating up/down cycle
 * between a `low` and `high` bound using a chosen easing function.
 *
 * The config object (low/high/waveType/upMs/downMs) is held by reference and
 * re-read every tick, so the Vue component mutates it live and the oscillator
 * picks up new bounds/durations without restarting. Handle drags take effect
 * immediately; up/down duration slider changes phase-in smoothly because the
 * cycle clock uses modulo of (upMs + downMs).
 *
 * Output is throttled to ~30 Hz in this module, and ble.setIntensity further
 * coalesces behind the BLE command queue, so we never queue more than one
 * `>str` in flight -- the latest target always wins.
 */

const OSCILLATOR_MIN_INTERVAL_MS = 33; // ~30 Hz output cap
const OSCILLATOR_PLATEAU_REFRESH_MS = 500; // resend unchanged value periodically so a dropped ack doesn't leave the device stuck low

const WAVE_EASINGS = {
  // 0 -> 1 ease functions; applied to t in [0,1].
  sine:      (t) => 0.5 - 0.5 * Math.cos(Math.PI * t),
  easeIn:    (t) => t * t * t,
  easeOut:   (t) => 1 - Math.pow(1 - t, 3),
  easeInOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
};

class IntensityOscillator {
  constructor(bleClient, config) {
    this._ble = bleClient;
    this._config = config;
    this._rafId = null;
    this._cycleStart = 0;
    this._lastSent = null;
    this._lastSentAt = 0;
  }

  get running() {
    return this._rafId != null;
  }

  start() {
    if (this.running) return;
    this._cycleStart = performance.now();
    this._lastSent = null;
    this._lastSentAt = 0;
    this._tick();
  }

  stop() {
    if (this._rafId != null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _bounds() {
    // Caller may hold low > high transiently (handle drag crossing); normalise at read.
    const a = Math.round(this._config.low);
    const b = Math.round(this._config.high);
    return { low: Math.min(a, b), high: Math.max(a, b) };
  }

  _send(value) {
    const now = performance.now();
    const sinceLast = now - this._lastSentAt;
    if (value === this._lastSent && sinceLast < OSCILLATOR_PLATEAU_REFRESH_MS) return;
    if (sinceLast < OSCILLATOR_MIN_INTERVAL_MS) return;
    this._lastSent = value;
    this._lastSentAt = now;
    // Fire-and-forget; setIntensity coalesces in ble.js and surfaces its own errors via store.notify in the caller's context.
    this._ble.setIntensity(value).catch(() => { /* swallow; coalesce layer handles retries */ });
  }

  _tick() {
    this._rafId = requestAnimationFrame(() => this._tick());

    const cfg = this._config;
    const { low, high } = this._bounds();
    const range = high - low;

    const upMs   = Math.max(1, cfg.upMs);
    const downMs = Math.max(1, cfg.downMs);
    const cycleMs = upMs + downMs;

    const elapsed = performance.now() - this._cycleStart;
    const cycleT = ((elapsed % cycleMs) + cycleMs) % cycleMs;

    const easing = WAVE_EASINGS[cfg.waveType] || WAVE_EASINGS.sine;

    let value;
    if (cycleT < upMs) {
      const t = cycleT / upMs;
      value = Math.round(low + easing(t) * range);
    } else {
      const t = (cycleT - upMs) / downMs;
      value = Math.round(high - easing(t) * range);
    }

    this._send(value);
  }
}

if (typeof window !== "undefined") {
  window.IntensityOscillator = IntensityOscillator;
  window.OSCILLATOR_WAVE_TYPES = Object.keys(WAVE_EASINGS);
}
if (typeof module !== "undefined" && module.exports) {
  module.exports = { IntensityOscillator, WAVE_EASINGS };
}
