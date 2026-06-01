/**
 * Bluetens script protocol — ScriptBlock, ScriptSection, ScriptFile, PatternGenerator.
 *
 * 1:1 port of Python bluetens_control.py script engine.
 * Pure computation, no I/O. Runs entirely in the browser.
 */

// Script file constants (from bluetens_control.py lines 62-69)
const MAX_FREQ = 1200;
const MAX_IMPULSE = 400;
const MIN_IMPULSE = 20;
const DEF_FREQ = 54;
const DEF_IMPULSE = 100;
const DEF_CLUSTER = 1;
const DEF_REPEAT = 1;
const DEF_INTERVAL = 0;

/**
 * A single stimulation block within a section.
 *
 * Properties:
 *   freq     - Frequency in Hz (0.1 - 1200). Fractional values use T token (freq * 10).
 *   impulse  - Pulse width in microseconds (20 - 400)
 *   cluster  - Pulses per burst (1+)
 *   interval - Pause between repeats in ms (0+)
 *   repeat   - Number of repetitions (1+)
 */
class ScriptBlock {
  constructor(freq = DEF_FREQ, impulse = DEF_IMPULSE, cluster = DEF_CLUSTER,
              interval = DEF_INTERVAL, repeat = DEF_REPEAT) {
    this.freq = freq;
    this.impulse = impulse;
    this.cluster = cluster;
    this.interval = interval;
    this.repeat = repeat;
  }

  /**
   * Estimated duration in milliseconds.
   * Matches Python: (1000.0 / self.freq * self.cluster + self.interval) * self.repeat
   */
  timeEstMs() {
    return (1000.0 / this.freq * this.cluster + this.interval) * this.repeat;
  }

  /**
   * Serialize to token string. Only emits values that differ from prev (delta compression).
   *
   * Token format:
   *   |R<repeat>I<interval>P<impulse>F<freq>C<cluster>
   *
   * - Values are hex-encoded when digitBase is 16
   * - F token used for integer frequencies, T token for fractional (freq * 10)
   * - First block emits all fields; subsequent blocks only emit changed fields
   * - interval omitted when equal to DEF_INTERVAL (0) on first block
   * - cluster omitted when equal to DEF_CLUSTER (1) on first block
   *
   * @param {number} digitBase - 16 for hex, 10 for decimal
   * @param {ScriptBlock|null} prev - previous block for delta compression
   * @returns {string}
   */
  serialize(digitBase = 16, prev = null) {
    const parts = ["|"]; // block separator

    function fmt(val) {
      if (digitBase === 16) {
        return val.toString(16);
      }
      return val.toString();
    }

    if (prev === null) {
      // First block: emit all fields
      parts.push("R" + fmt(this.repeat));
      if (this.interval !== DEF_INTERVAL) {
        parts.push("I" + fmt(this.interval));
      }
      parts.push("P" + fmt(this.impulse));
      if (this.freq === Math.trunc(this.freq)) {
        parts.push("F" + fmt(Math.trunc(this.freq)));
      } else {
        parts.push("T" + fmt(Math.trunc(this.freq * 10)));
      }
      if (this.cluster !== DEF_CLUSTER) {
        parts.push("C" + fmt(this.cluster));
      }
    } else {
      // Subsequent block: only emit changed fields
      if (this.repeat !== prev.repeat) {
        parts.push("R" + fmt(this.repeat));
      }
      if (this.interval !== prev.interval) {
        parts.push("I" + fmt(this.interval));
      }
      if (this.impulse !== prev.impulse) {
        parts.push("P" + fmt(this.impulse));
      }
      if (this.freq !== prev.freq) {
        if (this.freq === Math.trunc(this.freq)) {
          parts.push("F" + fmt(Math.trunc(this.freq)));
        } else {
          parts.push("T" + fmt(Math.trunc(this.freq * 10)));
        }
      }
      if (this.cluster !== prev.cluster) {
        parts.push("C" + fmt(this.cluster));
      }
    }

    return parts.join("");
  }
}

/**
 * A section containing one or more blocks.
 *
 * Properties:
 *   blocks   - Array of ScriptBlock instances
 *   repeat   - Section repeat count (1+)
 *   interval - Pause between section repeats in ms (0+)
 */
class ScriptSection {
  constructor(repeat = DEF_REPEAT, interval = DEF_INTERVAL) {
    this.repeat = repeat;
    this.interval = interval;
    this.blocks = [];
  }

  /**
   * Add a block to this section. Returns this for chaining.
   * @param {ScriptBlock} block
   * @returns {ScriptSection}
   */
  addBlock(block) {
    this.blocks.push(block);
    return this;
  }

  /**
   * Estimated duration in milliseconds.
   * Matches Python: (block_time + self.interval) * self.repeat
   */
  timeEstMs() {
    const blockTime = this.blocks.reduce((sum, b) => sum + b.timeEstMs(), 0);
    return (blockTime + this.interval) * this.repeat;
  }

  /**
   * Serialize to token string.
   *
   * Format: {R<repeat>I<interval><block1><block2>...}
   *
   * - Section repeat omitted when 1
   * - Section interval omitted when 0
   * - Blocks use delta compression (each block only emits changed fields vs previous)
   *
   * @param {number} digitBase - 16 for hex, 10 for decimal
   * @returns {string}
   */
  serialize(digitBase = 16) {
    const parts = ["{"];

    function fmt(val) {
      if (digitBase === 16) {
        return val.toString(16);
      }
      return val.toString();
    }

    if (this.repeat !== 1) {
      parts.push("R" + fmt(this.repeat));
    }
    if (this.interval !== 0) {
      parts.push("I" + fmt(this.interval));
    }

    let prev = null;
    for (const block of this.blocks) {
      parts.push(block.serialize(digitBase, prev));
      prev = block;
    }

    parts.push("}");
    return parts.join("");
  }
}

/**
 * A complete Bluetens script file.
 *
 * Properties:
 *   digitBase   - 16 (hex) or 10 (decimal) for value encoding
 *   sections    - Array of ScriptSection instances
 *   loopIndices - Array of 0-based section indices to loop
 */
class ScriptFile {
  constructor(digitBase = 16) {
    this.VERSION = 1;
    this.digitBase = digitBase;
    this.sections = [];
    this.loopIndices = [];
  }

  /**
   * Add a section. Returns this for chaining.
   * @param {ScriptSection} section
   * @returns {ScriptFile}
   */
  addSection(section) {
    this.sections.push(section);
    return this;
  }

  /**
   * Add section loop references (0-based indices). Returns this for chaining.
   * @param  {...number} sectionIndices
   * @returns {ScriptFile}
   */
  addLoop(...sectionIndices) {
    this.loopIndices.push(...sectionIndices);
    return this;
  }

  /**
   * Estimated total duration in milliseconds.
   * Includes base sections plus any looped sections.
   */
  timeEstMs() {
    const base = this.sections.reduce((sum, s) => sum + s.timeEstMs(), 0);
    let loop = 0;
    for (const i of this.loopIndices) {
      if (i < this.sections.length) {
        loop += this.sections[i].timeEstMs();
      }
    }
    return base + loop;
  }

  /**
   * Serialize to the complete token string the device firmware parses.
   *
   * Format: V1D16<section1><section2>...<S1S2...>
   *
   * - Version prefix: V<version>
   * - Digit base prefix: D<base>
   * - Sections serialized sequentially
   * - Loop markers (if any): < S<1-based-index> ... >
   *
   * @returns {string}
   */
  serialize() {
    if (this.sections.length === 0) {
      return "";
    }

    const parts = ["V" + this.VERSION, "D" + this.digitBase];
    for (const section of this.sections) {
      parts.push(section.serialize(this.digitBase));
    }

    if (this.loopIndices.length > 0) {
      parts.push("<");
      for (const idx of this.loopIndices) {
        parts.push("S" + (idx + 1)); // 1-based in wire format
      }
      parts.push(">");
    }

    return parts.join("");
  }

  /**
   * Get the serialized content as a UTF-8 byte array.
   * @returns {Uint8Array}
   */
  contentBytes() {
    return new TextEncoder().encode(this.serialize());
  }
}

/**
 * Generates ScriptFile objects with time-varying parameters.
 *
 * All durations are in seconds. Frequency in Hz, impulse in microseconds.
 * The device runs these autonomously — no BLE traffic during playback.
 *
 * Constraints from the protocol:
 *   - Frequency: 0.1 - 1200 Hz  (T token allows 0.1 Hz resolution)
 *   - Impulse:   20 - 400 us
 *   - Cluster:   1+
 *   - Intensity: controlled separately via >str (not in scripts)
 *   - Filesystem: 60 KB total — keep scripts compact
 */
class PatternGenerator {
  /**
   * Calculate repeat count to fill a target duration.
   * Matches Python: max(1, round(target_duration_ms / cycle_ms))
   */
  static _calcRepeat(freq, cluster, interval, targetDurationMs) {
    const cycleMs = 1000.0 / freq * cluster + interval;
    if (cycleMs <= 0) {
      return 1;
    }
    return Math.max(1, Math.round(targetDurationMs / cycleMs));
  }

  static _clampFreq(f) {
    return Math.max(0.1, Math.min(MAX_FREQ, f));
  }

  static _clampImpulse(p) {
    return Math.max(MIN_IMPULSE, Math.min(MAX_IMPULSE, p));
  }

  static _lerp(a, b, t) {
    return a + (b - a) * t;
  }

  /**
   * Logarithmic interpolation — perceptually even for frequency sweeps.
   * Matches Python: a * (b / a) ** t
   */
  static _logLerp(a, b, t) {
    if (a <= 0) {
      a = 0.1;
    }
    return a * Math.pow(b / a, t);
  }

  /**
   * Sweep frequency from startHz to endHz over durationS.
   */
  static freqSweep(startHz, endHz, durationS, steps = 50, impulse = DEF_IMPULSE,
                    cluster = DEF_CLUSTER, logScale = true, loop = false) {
    const sf = new ScriptFile();
    const section = new ScriptSection();
    const stepMs = (durationS * 1000.0) / steps;
    const interp = logScale ? PatternGenerator._logLerp : PatternGenerator._lerp;

    for (let i = 0; i < steps; i++) {
      const t = i / Math.max(1, steps - 1);
      const freq = PatternGenerator._clampFreq(interp(startHz, endHz, t));
      const repeat = PatternGenerator._calcRepeat(freq, cluster, 0, stepMs);
      section.addBlock(new ScriptBlock(
        freq,
        PatternGenerator._clampImpulse(impulse),
        cluster,
        0,
        repeat
      ));
    }

    sf.addSection(section);
    if (loop) {
      sf.addLoop(0);
    }
    return sf;
  }

  /**
   * Sweep pulse width from startUs to endUs over durationS.
   */
  static impulseSweep(startUs, endUs, durationS, steps = 50, freq = DEF_FREQ,
                      cluster = DEF_CLUSTER, loop = false) {
    const sf = new ScriptFile();
    const section = new ScriptSection();
    const stepMs = (durationS * 1000.0) / steps;

    for (let i = 0; i < steps; i++) {
      const t = i / Math.max(1, steps - 1);
      const imp = PatternGenerator._clampImpulse(
        Math.round(PatternGenerator._lerp(startUs, endUs, t))
      );
      const repeat = PatternGenerator._calcRepeat(freq, cluster, 0, stepMs);
      section.addBlock(new ScriptBlock(freq, imp, cluster, 0, repeat));
    }

    sf.addSection(section);
    if (loop) {
      sf.addLoop(0);
    }
    return sf;
  }

  /**
   * Alternate between two parameter sets on a fixed cycle.
   */
  static alternating(freqA, freqB, cycleS, totalS,
                     impulseA = DEF_IMPULSE, impulseB = DEF_IMPULSE,
                     cluster = DEF_CLUSTER, loop = false) {
    const sf = new ScriptFile();
    const halfMs = cycleS * 500.0; // half cycle in ms
    const nCycles = Math.max(1, Math.round(totalS / cycleS));

    const section = new ScriptSection(nCycles);
    section.addBlock(new ScriptBlock(
      PatternGenerator._clampFreq(freqA),
      PatternGenerator._clampImpulse(impulseA),
      cluster,
      0,
      PatternGenerator._calcRepeat(freqA, cluster, 0, halfMs)
    ));
    section.addBlock(new ScriptBlock(
      PatternGenerator._clampFreq(freqB),
      PatternGenerator._clampImpulse(impulseB),
      cluster,
      0,
      PatternGenerator._calcRepeat(freqB, cluster, 0, halfMs)
    ));

    sf.addSection(section);
    if (loop) {
      sf.addLoop(0);
    }
    return sf;
  }

  /**
   * Burst mode: onS seconds of stimulation, offS seconds pause, repeat.
   * Off period uses lowest possible freq (1 Hz) with interval to fill the gap.
   */
  static burst(freq, onS, offS, nBursts, impulse = DEF_IMPULSE,
               cluster = DEF_CLUSTER, loop = false) {
    const sf = new ScriptFile();
    const section = new ScriptSection(nBursts);

    const onMs = onS * 1000.0;
    const offMs = offS * 1000.0;

    section.addBlock(new ScriptBlock(
      PatternGenerator._clampFreq(freq),
      PatternGenerator._clampImpulse(impulse),
      cluster,
      0,
      PatternGenerator._calcRepeat(freq, cluster, 0, onMs)
    ));
    // Off period: 1 pulse at 1 Hz + interval for the remainder
    section.addBlock(new ScriptBlock(
      1.0,
      MIN_IMPULSE,
      1,
      Math.max(0, Math.round(offMs - 1000)),
      1
    ));

    sf.addSection(section);
    if (loop) {
      sf.addLoop(0);
    }
    return sf;
  }

  /**
   * Build a multi-phase program from a list of phase descriptors.
   * Each phase: { freq, impulse, cluster, duration_s, repeat }
   */
  static multiPhase(phases, loop = false) {
    const sf = new ScriptFile();

    for (const phase of phases) {
      const freq = PatternGenerator._clampFreq(phase.freq || DEF_FREQ);
      const impulse = PatternGenerator._clampImpulse(phase.impulse || DEF_IMPULSE);
      const cluster = Math.max(1, phase.cluster || DEF_CLUSTER);
      const durMs = phase.duration_s * 1000.0;
      const secRepeat = phase.repeat || 1;

      const repeat = PatternGenerator._calcRepeat(freq, cluster, 0, durMs / secRepeat);
      const section = new ScriptSection(secRepeat);
      section.addBlock(new ScriptBlock(freq, impulse, cluster, 0, repeat));
      sf.addSection(section);
    }

    if (loop) {
      sf.addLoop(...Array.from({ length: phases.length }, (_, i) => i));
    }
    return sf;
  }

  /**
   * Interpolation curves for cycle-period change across the total duration.
   * Returns f(a, b, t) where t in [0,1]. Used to evolve the oscillation
   * period from `startMs` (t=0) to `endMs` (t=1).
   */
  static _cycleInterpFn(name) {
    const fns = {
      linear:      (a, b, t) => a + (b - a) * t,
      log:         (a, b, t) => (a > 0 && b > 0) ? a * Math.pow(b / a, t) : a + (b - a) * t,
      ease_in:     (a, b, t) => a + (b - a) * (t * t * t),
      ease_out:    (a, b, t) => a + (b - a) * (1 - Math.pow(1 - t, 3)),
      ease_in_out: (a, b, t) => a + (b - a) * (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
    };
    return fns[name] || fns.linear;
  }

  /**
   * Wave shapes within a single oscillation cycle. Each returns w(t) for
   * t in [0,1] with w(0)=0, w(0.5)=1, w(1)~=0 -- the freq output is then
   * lerp(freqA, freqB, w(t)).
   */
  static _waveShapeFn(name) {
    const fns = {
      square:   (t) => (t < 0.5 ? 0 : 1),
      triangle: (t) => (t < 0.5 ? 2 * t : 2 - 2 * t),
      sine:     (t) => 0.5 - 0.5 * Math.cos(2 * Math.PI * t),
    };
    return fns[name] || fns.sine;
  }

  /**
   * Focus bias scalar. Positive biases time-spent toward freqA (low w),
   * negative toward freqB (high w). Magnitude < 1 to keep weights positive.
   */
  static _focusBias(name) {
    const map = {
      balanced: 0,
      slight_a: 0.4,
      strong_a: 0.8,
      slight_b: -0.4,
      strong_b: -0.8,
    };
    return Object.prototype.hasOwnProperty.call(map, name) ? map[name] : 0;
  }

  /**
   * Oscillate between two frequencies while the oscillation period (cycle
   * duration) ramps from `cycleStartS` to `cycleEndS` across `durationS`.
   *
   * `cycleInterp` shapes the period evolution over total time.
   * `waveShape` shapes the freq transition within each cycle:
   *   - "square"   = 2 blocks per cycle (alternation, like the alternating preset)
   *   - "triangle" = linear ramp A->B->A in SMOOTH_SUBSTEPS sub-blocks
   *   - "sine"     = smooth cosine A->B->A in SMOOTH_SUBSTEPS sub-blocks
   *
   * `focusStart` / `focusEnd` bias the time spent on each end of the freq
   * range. The bias ramps linearly across the program: at the first
   * segment the cycle uses focusStart, at the last focusEnd. Within a
   * cycle, each sub-step's duration is weighted by 1 + bias * (1 - 2*w)
   * so positive bias lingers on freqA (low w) and negative bias on freqB.
   *
   * Output structure: the program is divided into TARGET_SEGMENTS slices.
   * Each slice becomes one ScriptSection whose cycle (subSteps blocks) is
   * repeated via section.repeat to fill the slice's duration. This keeps
   * total block count to ~TARGET_SEGMENTS * subSteps regardless of total
   * duration, so the Builder UI doesn't choke rendering thousands of
   * BlockEditor components. Cycle period and focus are taken at each
   * segment's midpoint -- piecewise-constant across segments, but at 48
   * segments over a long program the steps are imperceptible.
   */
  static freqOscRamp(freqA, freqB, cycleStartS, cycleEndS, durationS,
                     cycleInterp = "linear", waveShape = "sine",
                     focusStart = "balanced", focusEnd = "balanced",
                     impulse = DEF_IMPULSE, cluster = DEF_CLUSTER) {
    const SMOOTH_SUBSTEPS = 8;        // sub-blocks per cycle for non-square shapes
    const MIN_CYCLE_MS = 100;          // hard floor on cycle period
    const MIN_STEP_MS = 20;            // floor on per-substep duration after focus weighting
    const MAX_SEGMENTS = 48;
    const MIN_SEGMENTS = 4;

    const sf = new ScriptFile();

    const fA = PatternGenerator._clampFreq(freqA);
    const fB = PatternGenerator._clampFreq(freqB);
    const impC = PatternGenerator._clampImpulse(impulse);
    const clu = Math.max(1, cluster);

    const startMs = Math.max(MIN_CYCLE_MS, cycleStartS * 1000);
    const endMs = Math.max(MIN_CYCLE_MS, cycleEndS * 1000);
    const totalMs = Math.max(startMs, durationS * 1000);

    const interp = PatternGenerator._cycleInterpFn(cycleInterp);
    const wave = PatternGenerator._waveShapeFn(waveShape);
    const subSteps = waveShape === "square" ? 2 : SMOOTH_SUBSTEPS;

    const biasA = PatternGenerator._focusBias(focusStart);
    const biasB = PatternGenerator._focusBias(focusEnd);

    // Pre-compute wave samples (same across all segments).
    const ws = [];
    for (let i = 0; i < subSteps; i++) {
      ws.push(wave((i + 0.5) / subSteps));
    }

    // Pick segment count adaptive to duration: short programs get fewer
    // segments (so each segment still spans at least a few cycles), long
    // programs get the full MAX_SEGMENTS for smoothness.
    const avgCycleMs = (startMs + endMs) / 2;
    const estCycles = Math.max(1, Math.round(totalMs / avgCycleMs));
    const segments = Math.min(MAX_SEGMENTS, Math.max(MIN_SEGMENTS, estCycles));
    const segMs = totalMs / segments;

    for (let seg = 0; seg < segments; seg++) {
      const tMid = (seg + 0.5) / segments;
      const cycleMs = Math.max(MIN_CYCLE_MS, interp(startMs, endMs, tMid));
      const biasNow = biasA + (biasB - biasA) * tMid;

      const weights = ws.map((w) => Math.max(0.05, 1 + biasNow * (1 - 2 * w)));
      const wSum = weights.reduce((a, b) => a + b, 0);

      const segRepeat = Math.max(1, Math.round(segMs / cycleMs));
      const section = new ScriptSection(segRepeat);

      for (let i = 0; i < subSteps; i++) {
        const w = ws[i];
        const stepMs = Math.max(MIN_STEP_MS, cycleMs * weights[i] / wSum);
        const freq = PatternGenerator._clampFreq(fA + (fB - fA) * w);
        const rep = PatternGenerator._calcRepeat(freq, clu, 0, stepMs);
        section.addBlock(new ScriptBlock(freq, impC, clu, 0, rep));
      }

      sf.addSection(section);
    }

    return sf;
  }
}

/**
 * Built-in preset definitions.
 */
const PRESETS = [
  { id: "freq_sweep",    name: "Frequency Sweep",        desc: "Smoothly sweep frequency from start to end over time." },
  { id: "impulse_sweep", name: "Impulse Sweep",           desc: "Sweep pulse width (impulse) from start to end over time." },
  { id: "alternating",   name: "Alternating",             desc: "Alternate between two frequency/impulse settings on a cycle." },
  { id: "burst",         name: "Burst",                   desc: "Stimulation bursts with rest periods between." },
  { id: "multi_phase",   name: "Multi-Phase (3-phase)",   desc: "Three-phase program: warmup, main treatment, cooldown." },
  { id: "beat_freq",     name: "Beat Frequency",          desc: "Two close frequencies alternating rapidly to create a pulsing beat sensation." },
  { id: "ems",           name: "Strength Training (EMS)", desc: "Muscle stimulation: warmup ramp, work bursts with rest, cooldown ramp." },
  { id: "pain_gate",     name: "Pain Gate TENS",          desc: "Continuous high-frequency TENS to block pain signals (gate control theory)." },
  { id: "endorphin",     name: "Endorphin Release",       desc: "Low-frequency burst TENS to trigger natural endorphin release." },
  { id: "anti_habit",    name: "Anti-Habituation",        desc: "Varying frequency pattern that prevents neural accommodation." },
  { id: "osc_ramp",      name: "Oscillation Ramp",        desc: "Oscillate between two frequencies while the cycle period ramps from start to end (e.g. slow → fast)." },
];

const PRESET_DEFAULTS = {
  freq_sweep:    { start_hz: 2, end_hz: 100, duration_s: 30, steps: 50, impulse: DEF_IMPULSE },
  impulse_sweep: { start_us: 20, end_us: 300, duration_s: 30, steps: 50, freq: DEF_FREQ },
  alternating:   { freq_a: 5, freq_b: 100, cycle_s: 2, total_s: 60, impulse: DEF_IMPULSE },
  burst:         { freq: DEF_FREQ, on_s: 5, off_s: 3, n_bursts: 10, impulse: DEF_IMPULSE },
  multi_phase:   {
    warmup_freq: 5, warmup_impulse: 100, warmup_dur: 60,
    main_freq: 100, main_impulse: 200, main_dur: 600,
    cooldown_freq: 5, cooldown_impulse: 100, cooldown_dur: 60,
  },
  beat_freq:     { base_freq: 100, beat_hz: 4, duration_s: 60, impulse: 200 },
  ems:           {
    work_freq: 35, impulse: 200,
    warmup_dur: 60, on_s: 5, off_s: 5,
    n_bursts: 10, cooldown_dur: 60,
  },
  pain_gate:     { freq: 100, impulse: 200, duration_s: 1200 },
  endorphin:     { freq: 2, impulse: 300, on_s: 3, off_s: 3, n_bursts: 100 },
  anti_habit:    { center_freq: 50, freq_range: 40, impulse: 200, duration_s: 120, steps: 60 },
  osc_ramp:      {
    freq_a: 50, freq_b: 100,
    cycle_start_s: 3, cycle_end_s: 1,
    duration_s: 600,
    cycle_interp: "linear",
    wave_shape: "sine",
    focus_start: "balanced",
    focus_end: "balanced",
    impulse: DEF_IMPULSE,
  },
};

const PRESET_FIELDS = {
  freq_sweep: [
    { key: "start_hz",   label: "Start Hz",      hint: "0.1-1200" },
    { key: "end_hz",     label: "End Hz",         hint: "0.1-1200" },
    { key: "duration_s", label: "Duration (s)",   hint: "seconds" },
    { key: "steps",      label: "Steps",          hint: "10-200" },
    { key: "impulse",    label: "Impulse (us)",   hint: "20-400" },
  ],
  impulse_sweep: [
    { key: "start_us",   label: "Start us",       hint: "20-400" },
    { key: "end_us",     label: "End us",          hint: "20-400" },
    { key: "duration_s", label: "Duration (s)",   hint: "seconds" },
    { key: "steps",      label: "Steps",          hint: "10-200" },
    { key: "freq",       label: "Freq (Hz)",      hint: "0.1-1200" },
  ],
  alternating: [
    { key: "freq_a",     label: "Freq A (Hz)",    hint: "0.1-1200" },
    { key: "freq_b",     label: "Freq B (Hz)",    hint: "0.1-1200" },
    { key: "cycle_s",    label: "Cycle (s)",      hint: "seconds per cycle" },
    { key: "total_s",    label: "Total (s)",      hint: "total seconds" },
    { key: "impulse",    label: "Impulse (us)",   hint: "20-400" },
  ],
  burst: [
    { key: "freq",       label: "Freq (Hz)",      hint: "0.1-1200" },
    { key: "on_s",       label: "On time (s)",    hint: "seconds" },
    { key: "off_s",      label: "Off time (s)",   hint: "seconds" },
    { key: "n_bursts",   label: "Bursts",         hint: "number of bursts" },
    { key: "impulse",    label: "Impulse (us)",   hint: "20-400" },
  ],
  multi_phase: [
    { key: "warmup_freq",      label: "Warmup freq",     hint: "Hz" },
    { key: "warmup_impulse",   label: "Warmup impulse",  hint: "us" },
    { key: "warmup_dur",       label: "Warmup dur (s)",  hint: "seconds" },
    { key: "main_freq",        label: "Main freq",       hint: "Hz" },
    { key: "main_impulse",     label: "Main impulse",    hint: "us" },
    { key: "main_dur",         label: "Main dur (s)",    hint: "seconds" },
    { key: "cooldown_freq",    label: "Cool freq",       hint: "Hz" },
    { key: "cooldown_impulse", label: "Cool impulse",    hint: "us" },
    { key: "cooldown_dur",     label: "Cool dur (s)",    hint: "seconds" },
  ],
  beat_freq: [
    { key: "base_freq",  label: "Base freq (Hz)", hint: "carrier, e.g. 100" },
    { key: "beat_hz",    label: "Beat freq (Hz)", hint: "modulation, 1-20" },
    { key: "duration_s", label: "Duration (s)",   hint: "seconds" },
    { key: "impulse",    label: "Impulse (us)",   hint: "20-400" },
  ],
  ems: [
    { key: "work_freq",    label: "Work freq (Hz)", hint: "30-50 typical" },
    { key: "impulse",      label: "Impulse (us)",   hint: "150-300" },
    { key: "warmup_dur",   label: "Warmup (s)",     hint: "ramp-up seconds" },
    { key: "on_s",         label: "On time (s)",    hint: "contraction" },
    { key: "off_s",        label: "Off time (s)",   hint: "rest" },
    { key: "n_bursts",     label: "Bursts",         hint: "work cycles" },
    { key: "cooldown_dur", label: "Cooldown (s)",   hint: "ramp-down seconds" },
  ],
  pain_gate: [
    { key: "freq",       label: "Freq (Hz)",      hint: "80-120 typical" },
    { key: "impulse",    label: "Impulse (us)",   hint: "100-250" },
    { key: "duration_s", label: "Duration (s)",   hint: "1200 = 20min" },
  ],
  endorphin: [
    { key: "freq",       label: "Freq (Hz)",      hint: "2-4 typical" },
    { key: "impulse",    label: "Impulse (us)",   hint: "200-400" },
    { key: "on_s",       label: "On time (s)",    hint: "stim burst" },
    { key: "off_s",      label: "Off time (s)",   hint: "rest" },
    { key: "n_bursts",   label: "Bursts",         hint: "total cycles" },
  ],
  anti_habit: [
    { key: "center_freq", label: "Center freq (Hz)", hint: "mid-point" },
    { key: "freq_range",  label: "Range (Hz)",       hint: "variation +/-" },
    { key: "impulse",     label: "Impulse (us)",     hint: "20-400" },
    { key: "duration_s",  label: "Duration (s)",     hint: "seconds" },
    { key: "steps",       label: "Steps",            hint: "frequency changes" },
  ],
  osc_ramp: [
    { key: "freq_a",        label: "Freq A (Hz)",        hint: "first frequency, 0.1-1200" },
    { key: "freq_b",        label: "Freq B (Hz)",        hint: "second frequency, 0.1-1200" },
    { key: "cycle_start_s", label: "Start cycle (s)",    hint: "initial oscillation period" },
    { key: "cycle_end_s",   label: "End cycle (s)",      hint: "final oscillation period" },
    { key: "duration_s",    label: "Duration (s)",       hint: "total seconds" },
    {
      key: "cycle_interp",
      label: "Cycle interpolation",
      hint: "how the cycle period changes over time",
      type: "select",
      options: [
        { value: "linear",      title: "Linear" },
        { value: "log",         title: "Logarithmic" },
        { value: "ease_in",     title: "Ease in" },
        { value: "ease_out",    title: "Ease out" },
        { value: "ease_in_out", title: "Ease in-out" },
      ],
    },
    {
      key: "wave_shape",
      label: "Wave shape",
      hint: "within-cycle frequency shape",
      type: "select",
      options: [
        { value: "square",   title: "Square (alternating)" },
        { value: "triangle", title: "Triangle" },
        { value: "sine",     title: "Sine (smooth)" },
      ],
    },
    {
      key: "focus_start",
      label: "Start focus",
      hint: "time distribution at program start",
      type: "select",
      options: [
        { value: "strong_a", title: "Strong favor A" },
        { value: "slight_a", title: "Slight favor A" },
        { value: "balanced", title: "Balanced" },
        { value: "slight_b", title: "Slight favor B" },
        { value: "strong_b", title: "Strong favor B" },
      ],
    },
    {
      key: "focus_end",
      label: "End focus",
      hint: "time distribution at program end",
      type: "select",
      options: [
        { value: "strong_a", title: "Strong favor A" },
        { value: "slight_a", title: "Slight favor A" },
        { value: "balanced", title: "Balanced" },
        { value: "slight_b", title: "Slight favor B" },
        { value: "strong_b", title: "Strong favor B" },
      ],
    },
    { key: "impulse",       label: "Impulse (us)",       hint: "20-400" },
  ],
};

/**
 * Convert a ScriptFile to the JSON format used by the builder store.
 */
function scriptToJson(sf) {
  const sections = [];
  for (const sec of sf.sections) {
    const blocks = [];
    for (const blk of sec.blocks) {
      blocks.push({
        frequency: blk.freq,
        impulse: blk.impulse,
        cluster: blk.cluster,
        repeat: blk.repeat,
        interval: blk.interval,
      });
    }
    sections.push({
      blocks: blocks,
      repeat: sec.repeat,
      interval: sec.interval,
    });
  }
  return { sections: sections, loopIndices: sf.loopIndices };
}

/**
 * Convert store JSON back to a ScriptFile (for serialization before upload).
 */
function jsonToScript(json) {
  const sf = new ScriptFile();
  for (const sec of (json.sections || [])) {
    const section = new ScriptSection(sec.repeat || DEF_REPEAT, sec.interval || DEF_INTERVAL);
    for (const blk of (sec.blocks || [])) {
      section.addBlock(new ScriptBlock(
        blk.frequency, blk.impulse, blk.cluster, blk.interval, blk.repeat
      ));
    }
    sf.addSection(section);
  }
  if (json.loopIndices && json.loopIndices.length > 0) {
    sf.addLoop(...json.loopIndices);
  }
  return sf;
}

/**
 * Generate a ScriptFile from a preset name and parameters.
 */
function generatePreset(preset, p) {
  if (preset === "freq_sweep") {
    return PatternGenerator.freqSweep(
      parseFloat(p.start_hz || 2),
      parseFloat(p.end_hz || 100),
      parseFloat(p.duration_s || 30),
      parseInt(parseFloat(p.steps || 50)),
      parseInt(parseFloat(p.impulse || DEF_IMPULSE))
    );
  }

  if (preset === "impulse_sweep") {
    return PatternGenerator.impulseSweep(
      parseInt(parseFloat(p.start_us || 20)),
      parseInt(parseFloat(p.end_us || 300)),
      parseFloat(p.duration_s || 30),
      parseInt(parseFloat(p.steps || 50)),
      parseFloat(p.freq || DEF_FREQ)
    );
  }

  if (preset === "alternating") {
    const imp = parseInt(parseFloat(p.impulse || DEF_IMPULSE));
    return PatternGenerator.alternating(
      parseFloat(p.freq_a || 5),
      parseFloat(p.freq_b || 100),
      parseFloat(p.cycle_s || 2),
      parseFloat(p.total_s || 60),
      imp, imp
    );
  }

  if (preset === "burst") {
    return PatternGenerator.burst(
      parseFloat(p.freq || DEF_FREQ),
      parseFloat(p.on_s || 5),
      parseFloat(p.off_s || 3),
      parseInt(parseFloat(p.n_bursts || 10)),
      parseInt(parseFloat(p.impulse || DEF_IMPULSE))
    );
  }

  if (preset === "multi_phase") {
    const phases = [
      {
        freq: parseFloat(p.warmup_freq || 5),
        impulse: parseInt(parseFloat(p.warmup_impulse || 100)),
        duration_s: parseFloat(p.warmup_dur || 60),
      },
      {
        freq: parseFloat(p.main_freq || 100),
        impulse: parseInt(parseFloat(p.main_impulse || 200)),
        duration_s: parseFloat(p.main_dur || 600),
      },
      {
        freq: parseFloat(p.cooldown_freq || 5),
        impulse: parseInt(parseFloat(p.cooldown_impulse || 100)),
        duration_s: parseFloat(p.cooldown_dur || 60),
      },
    ];
    return PatternGenerator.multiPhase(phases);
  }

  if (preset === "beat_freq") {
    const base = parseFloat(p.base_freq || 100);
    const beat = parseFloat(p.beat_hz || 4);
    const dur = parseFloat(p.duration_s || 60);
    const imp = parseInt(parseFloat(p.impulse || 200));
    const cycleS = 1.0 / Math.max(0.5, beat);
    return PatternGenerator.alternating(
      base, base + beat,
      cycleS, dur,
      imp, imp
    );
  }

  if (preset === "ems") {
    const workFreq = parseFloat(p.work_freq || 35);
    const imp = parseInt(parseFloat(p.impulse || 200));
    const warmupS = parseFloat(p.warmup_dur || 60);
    const onS = parseFloat(p.on_s || 5);
    const offS = parseFloat(p.off_s || 5);
    const nBursts = parseInt(parseFloat(p.n_bursts || 10));
    const cooldownS = parseFloat(p.cooldown_dur || 60);
    const impC = PatternGenerator._clampImpulse(imp);

    const sf = new ScriptFile();
    const rampSteps = 8;

    // Warmup: log ramp from 5 Hz to work freq
    const warmup = new ScriptSection();
    for (let i = 0; i < rampSteps; i++) {
      const t = i / Math.max(1, rampSteps - 1);
      const freq = PatternGenerator._clampFreq(
        PatternGenerator._logLerp(5.0, workFreq, t)
      );
      const rep = PatternGenerator._calcRepeat(
        freq, DEF_CLUSTER, 0, warmupS * 1000 / rampSteps
      );
      warmup.addBlock(new ScriptBlock(freq, impC, DEF_CLUSTER, 0, rep));
    }
    sf.addSection(warmup);

    // Work: burst on/off cycles
    const work = new ScriptSection(nBursts);
    const onRep = PatternGenerator._calcRepeat(
      workFreq, DEF_CLUSTER, 0, onS * 1000
    );
    work.addBlock(new ScriptBlock(workFreq, impC, DEF_CLUSTER, 0, onRep));
    const offMs = Math.max(0, Math.round(offS * 1000 - 1000));
    work.addBlock(new ScriptBlock(1.0, MIN_IMPULSE, 1, offMs, 1));
    sf.addSection(work);

    // Cooldown: log ramp from work freq down to 5 Hz
    const cooldown = new ScriptSection();
    for (let i = 0; i < rampSteps; i++) {
      const t = i / Math.max(1, rampSteps - 1);
      const freq = PatternGenerator._clampFreq(
        PatternGenerator._logLerp(workFreq, 5.0, t)
      );
      const rep = PatternGenerator._calcRepeat(
        freq, DEF_CLUSTER, 0, cooldownS * 1000 / rampSteps
      );
      cooldown.addBlock(new ScriptBlock(freq, impC, DEF_CLUSTER, 0, rep));
    }
    sf.addSection(cooldown);
    return sf;
  }

  if (preset === "pain_gate") {
    const freq = parseFloat(p.freq || 100);
    const imp = parseInt(parseFloat(p.impulse || 200));
    const dur = parseFloat(p.duration_s || 1200);
    const sf = new ScriptFile();
    const section = new ScriptSection();
    const rep = PatternGenerator._calcRepeat(freq, DEF_CLUSTER, 0, dur * 1000);
    section.addBlock(new ScriptBlock(
      PatternGenerator._clampFreq(freq),
      PatternGenerator._clampImpulse(imp),
      DEF_CLUSTER,
      0,
      rep
    ));
    sf.addSection(section);
    sf.addLoop(0);
    return sf;
  }

  if (preset === "endorphin") {
    return PatternGenerator.burst(
      parseFloat(p.freq || 2),
      parseFloat(p.on_s || 3),
      parseFloat(p.off_s || 3),
      parseInt(parseFloat(p.n_bursts || 100)),
      parseInt(parseFloat(p.impulse || 300))
    );
  }

  if (preset === "anti_habit") {
    const center = parseFloat(p.center_freq || 50);
    const frange = parseFloat(p.freq_range || 40);
    const imp = parseInt(parseFloat(p.impulse || 200));
    const dur = parseFloat(p.duration_s || 120);
    const steps = parseInt(parseFloat(p.steps || 60));

    const sf = new ScriptFile();
    const section = new ScriptSection();
    const stepMs = dur * 1000.0 / steps;

    for (let i = 0; i < steps; i++) {
      const t = i / Math.max(1, steps - 1);
      const mod = (
        Math.sin(2 * Math.PI * 3.0 * t)
        + 0.5 * Math.sin(2 * Math.PI * 7.0 * t)
        + 0.3 * Math.sin(2 * Math.PI * 13.0 * t)
      ) / 1.8;
      const freq = PatternGenerator._clampFreq(center + mod * frange);
      const rep = PatternGenerator._calcRepeat(freq, DEF_CLUSTER, 0, stepMs);
      section.addBlock(new ScriptBlock(
        freq,
        PatternGenerator._clampImpulse(imp),
        DEF_CLUSTER,
        0,
        rep
      ));
    }
    sf.addSection(section);
    sf.addLoop(0);
    return sf;
  }

  if (preset === "osc_ramp") {
    return PatternGenerator.freqOscRamp(
      parseFloat(p.freq_a || 50),
      parseFloat(p.freq_b || 100),
      parseFloat(p.cycle_start_s || 3),
      parseFloat(p.cycle_end_s || 1),
      parseFloat(p.duration_s || 600),
      p.cycle_interp || "linear",
      p.wave_shape || "sine",
      p.focus_start || "balanced",
      p.focus_end || "balanced",
      parseInt(parseFloat(p.impulse || DEF_IMPULSE))
    );
  }

  throw new Error("Unknown preset: " + preset);
}

/**
 * Convert Funscript actions to a ScriptFile.
 *
 * Intensity is derived from the speed of position changes.
 * High speed -> low frequency + high impulse (strong).
 * Low speed  -> high frequency + low impulse (gentle).
 */
function convertFunscript(opts) {
  const actions = [...opts.actions].sort((a, b) => (a.at || 0) - (b.at || 0));
  if (actions.length < 2) {
    throw new Error("Funscript needs at least 2 actions");
  }

  const segments = [];
  for (let i = 0; i < actions.length - 1; i++) {
    const t0 = parseFloat(actions[i].at || 0);
    const t1 = parseFloat(actions[i + 1].at || 0);
    const dt = t1 - t0;
    if (dt <= 0) continue;
    const dp = Math.abs(parseFloat(actions[i + 1].pos || 0) - parseFloat(actions[i].pos || 0));
    segments.push({ duration_ms: dt, speed: dp / dt });
  }

  if (segments.length === 0) {
    throw new Error("No valid segments in funscript");
  }

  const maxSpeed = Math.max(...segments.map(s => s.speed)) || 1.0;

  const freqLo = PatternGenerator._clampFreq(opts.freqLow || 2.0);
  const freqHi = PatternGenerator._clampFreq(opts.freqHigh || 150.0);
  const impLo = PatternGenerator._clampImpulse(opts.impulseLow || 50);
  const impHi = PatternGenerator._clampImpulse(opts.impulseHigh || 300);

  const sf = new ScriptFile();
  const section = new ScriptSection();
  let prevFreq = null;
  let prevImp = null;
  let prevBlk = null;

  for (const seg of segments) {
    const t = seg.speed / maxSpeed;

    let freq = freqHi + (freqLo - freqHi) * t;
    let impulse = impLo + (impHi - impLo) * t;

    freq = PatternGenerator._clampFreq(Math.round(freq * 2) / 2);
    impulse = PatternGenerator._clampImpulse(Math.round(impulse / 5) * 5);

    const rep = PatternGenerator._calcRepeat(freq, DEF_CLUSTER, 0, seg.duration_ms);

    if (freq === prevFreq && impulse === prevImp && prevBlk !== null) {
      prevBlk.repeat += rep;
    } else {
      const blk = new ScriptBlock(freq, impulse, DEF_CLUSTER, 0, rep);
      section.addBlock(blk);
      prevBlk = blk;
      prevFreq = freq;
      prevImp = impulse;
    }
  }

  sf.addSection(section);
  return sf;
}
