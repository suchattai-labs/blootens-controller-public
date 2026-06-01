/**
 * Intensity Slider view -- thumbless vertical fill bar for intensity control.
 *
 * Two modes, toggled by the "Oscillator" switch in the card header:
 *
 *  MANUAL (default): tap or drag anywhere on the bar to set intensity (1-60).
 *  During a drag, the fill follows the finger; when released it tracks
 *  store.intensity (device-confirmed) but retains the last set position so
 *  the bar doesn't snap back if the device is slow to echo.
 *
 *  OSCILLATION: two draggable handles appear on the bar (low, high). The user
 *  picks a waveform (sine / ease-in / ease-out / ease-in-out) and up/down
 *  durations, then PLAY starts an IntensityOscillator driving ble.setIntensity.
 *  Handle drags are live: bounds update mid-cycle. If a handle is dragged
 *  past the other, the drag session swaps to the other handle so labels stay
 *  consistent. Config (low/high/wave/durations) is persisted to localStorage.
 *
 * setIntensity calls from either mode are coalesced inside ble.js so rapid
 * updates never queue more than one in-flight command at a time.
 */

const OSCILLATOR_STORAGE_KEY = "blootens.oscillator";
const OSCILLATOR_DEFAULTS = Object.freeze({
  low: 10,
  high: 40,
  waveType: "sine",
  upMs: 1000,
  downMs: 1000,
});

function loadOscillatorConfig() {
  try {
    const raw = localStorage.getItem(OSCILLATOR_STORAGE_KEY);
    if (!raw) return { ...OSCILLATOR_DEFAULTS };
    const parsed = JSON.parse(raw);
    return { ...OSCILLATOR_DEFAULTS, ...parsed };
  } catch (_) {
    return { ...OSCILLATOR_DEFAULTS };
  }
}

const IntensitySliderView = {
  template: `
    <div>
      <template v-if="!store.isConnected">
        <v-alert type="info" variant="tonal">
          Connect to a device to use the intensity slider.
        </v-alert>
      </template>

      <template v-else>
        <v-card>
          <v-card-title class="d-flex align-center flex-wrap">
            <span>Intensity</span>
            <v-spacer></v-spacer>
            <v-switch
              v-model="oscMode"
              color="primary"
              hide-details
              density="compact"
              label="Oscillator"
              class="mr-3"
            ></v-switch>
            <v-chip v-if="store.running" color="success" size="small">Running</v-chip>
            <v-chip v-else size="small">Idle</v-chip>
          </v-card-title>

          <v-card-text class="pb-2">
            <div class="d-flex justify-center">
              <div
                class="fill-slider"
                :class="{ 'fill-slider--osc': oscMode }"
                ref="track"
                role="slider"
                :aria-valuemin="MIN"
                :aria-valuemax="MAX"
                :aria-valuenow="store.intensity"
                @pointerdown="onPointerDown"
                @pointermove="onPointerMove"
                @pointerup="onPointerUp"
                @pointercancel="onPointerUp"
              >
                <div class="fill-slider__fill" :style="{ height: fillPct + '%' }"></div>

                <template v-if="oscMode">
                  <div
                    class="fill-slider__handle fill-slider__handle--high"
                    :style="{ bottom: oscHighPct + '%' }"
                  >
                    <span class="fill-slider__handle-label">{{ oscSorted.hi }}</span>
                  </div>
                  <div
                    class="fill-slider__handle fill-slider__handle--low"
                    :style="{ bottom: oscLowPct + '%' }"
                  >
                    <span class="fill-slider__handle-label">{{ oscSorted.lo }}</span>
                  </div>
                </template>

                <div class="fill-slider__label">
                  <div class="fill-slider__value">{{ displayValue }}</div>
                  <div class="fill-slider__max">of {{ MAX }}</div>
                </div>
              </div>
            </div>
          </v-card-text>

          <v-card-text v-if="oscMode" class="pt-0">
            <div class="text-caption text-medium-emphasis mb-1">Wave</div>
            <v-chip-group
              v-model="oscConfig.waveType"
              mandatory
              selected-class="text-primary"
              class="mb-2"
            >
              <v-chip value="sine" size="small" variant="outlined">Sine</v-chip>
              <v-chip value="easeIn" size="small" variant="outlined">Ease in</v-chip>
              <v-chip value="easeOut" size="small" variant="outlined">Ease out</v-chip>
              <v-chip value="easeInOut" size="small" variant="outlined">Ease in-out</v-chip>
            </v-chip-group>

            <div class="d-flex align-center">
              <div class="text-caption text-medium-emphasis" style="width: 56px;">Up</div>
              <v-slider
                v-model="upS"
                :min="0.2"
                :max="20"
                :step="0.1"
                hide-details
                density="compact"
                color="primary"
                class="flex-grow-1 mx-2"
              ></v-slider>
              <div class="text-caption font-weight-medium" style="width: 52px; text-align: right; font-variant-numeric: tabular-nums;">{{ upS.toFixed(1) }} s</div>
            </div>

            <div class="d-flex align-center mb-3">
              <div class="text-caption text-medium-emphasis" style="width: 56px;">Down</div>
              <v-slider
                v-model="downS"
                :min="0.2"
                :max="20"
                :step="0.1"
                hide-details
                density="compact"
                color="primary"
                class="flex-grow-1 mx-2"
              ></v-slider>
              <div class="text-caption font-weight-medium" style="width: 52px; text-align: right; font-variant-numeric: tabular-nums;">{{ downS.toFixed(1) }} s</div>
            </div>

            <v-btn
              block
              :color="oscPlaying ? 'warning' : 'primary'"
              size="large"
              :disabled="!oscCanPlay"
              @click="toggleOscillation"
            >
              <v-icon start>{{ oscPlaying ? 'mdi-stop-circle-outline' : 'mdi-play' }}</v-icon>
              {{ oscPlaying ? 'Stop oscillation' : 'Play' }}
            </v-btn>

            <div v-if="oscConfig.low === oscConfig.high" class="text-caption text-medium-emphasis mt-2">
              Low and high setpoints are equal &mdash; drag the handles apart to enable Play.
            </div>
          </v-card-text>

          <v-card-actions class="px-4 pb-4">
            <v-btn
              block
              color="error"
              size="x-large"
              :disabled="!store.running"
              @click="stopStim"
            >
              <v-icon start>mdi-stop</v-icon>
              STOP
            </v-btn>
          </v-card-actions>
        </v-card>

        <v-alert
          v-if="store.isConnected && !store.running"
          type="info"
          variant="tonal"
          density="compact"
          class="mt-3"
        >
          Start a script from Dashboard or Files before adjusting intensity.
        </v-alert>
      </template>
    </div>
  `,
  setup() {
    const MIN = 1;
    const MAX = 60;

    const track = Vue.ref(null);

    // Slider position set by a manual drag. Persists across pointer-up so the
    // bar doesn't snap back (device `>str` echo lags; if no script is running,
    // it may not echo at all). Reset on disconnect, stop, oscillation start,
    // or a substantial device-side change (physical dial).
    const userTarget = Vue.ref(null);

    // --- Oscillator state ---------------------------------------------------
    const oscMode    = Vue.ref(false);
    const oscConfig  = Vue.reactive(loadOscillatorConfig());
    const oscPlaying = Vue.ref(false);
    let oscillator = null;
    // During a handle drag, which config key is currently latched to the pointer.
    let draggingHandle = null; // "low" | "high" | null

    // Config persists automatically as the user tweaks chips / sliders / handles.
    Vue.watch(oscConfig, () => {
      try {
        localStorage.setItem(OSCILLATOR_STORAGE_KEY, JSON.stringify({
          low:      oscConfig.low,
          high:     oscConfig.high,
          waveType: oscConfig.waveType,
          upMs:     oscConfig.upMs,
          downMs:   oscConfig.downMs,
        }));
      } catch (_) { /* ignore quota / private-mode errors */ }
    }, { deep: true });

    // Second-unit proxies for the duration sliders (config stores integer ms).
    const upS = Vue.computed({
      get: () => oscConfig.upMs / 1000,
      set: (v) => { oscConfig.upMs = Math.round(v * 1000); },
    });
    const downS = Vue.computed({
      get: () => oscConfig.downMs / 1000,
      set: (v) => { oscConfig.downMs = Math.round(v * 1000); },
    });

    // Sorted pair for display/positioning -- the config values may temporarily
    // have low > high during a cross-drag, but handles should always render
    // with the smaller value at the bottom.
    const oscSorted = Vue.computed(() => ({
      lo: Math.min(oscConfig.low, oscConfig.high),
      hi: Math.max(oscConfig.low, oscConfig.high),
    }));
    const oscLowPct  = Vue.computed(() => (oscSorted.value.lo / MAX) * 100);
    const oscHighPct = Vue.computed(() => (oscSorted.value.hi / MAX) * 100);

    const oscCanPlay = Vue.computed(
      () => store.running && oscConfig.low !== oscConfig.high
    );

    // --- Display ------------------------------------------------------------
    // In oscillation mode we deliberately leave userTarget null so the fill
    // reflects store.intensity (device-confirmed value driven by the oscillator).
    const displayValue = Vue.computed(
      () => (userTarget.value != null ? userTarget.value : store.intensity)
    );
    const fillPct = Vue.computed(() => {
      const v = displayValue.value || 0;
      return Math.max(0, Math.min(100, (v / MAX) * 100));
    });

    // --- Lifecycle watchers -------------------------------------------------
    Vue.watch(() => store.isConnected, (v) => {
      if (!v) {
        stopOscillation();
        userTarget.value = null;
      }
    });
    Vue.watch(() => store.running, (v) => {
      if (!v) {
        stopOscillation();
        userTarget.value = null;
      }
    });
    // Toggling the mode off mid-play stops the oscillator.
    Vue.watch(oscMode, (v) => {
      if (!v) stopOscillation();
      // Entering osc mode clears any retained manual drag position so the
      // fill immediately tracks device intensity.
      if (v) userTarget.value = null;
    });

    // Device notifications can arrive while the user has a manual retained
    // position. Only sync the slider if the delta is large enough to be a
    // real physical-dial change (not just ±1 echo noise). Oscillator state is
    // exclusive of manual userTarget, so skip this path while playing.
    Vue.watch(() => store.intensity, (newVal) => {
      if (oscPlaying.value) return;
      if (userTarget.value == null) return;
      if (isActivelyDragging()) return;
      if (Math.abs(newVal - userTarget.value) >= 3) {
        userTarget.value = newVal;
      }
    });

    function isActivelyDragging() {
      return !!(track.value && track.value._activePointerId != null);
    }

    function valueFromEvent(e) {
      const rect = track.value.getBoundingClientRect();
      const y = e.clientY - rect.top;
      const ratio = 1 - Math.max(0, Math.min(1, y / rect.height));
      return Math.max(MIN, Math.round(ratio * MAX));
    }

    async function commit(val) {
      try {
        await ble.setIntensity(val);
      } catch (e) {
        store.notify(e.message, "error");
      }
    }

    // --- Pointer handling ---------------------------------------------------
    function onPointerDown(e) {
      if (!track.value) return;
      track.value.setPointerCapture(e.pointerId);
      track.value._activePointerId = e.pointerId;
      const val = valueFromEvent(e);

      if (oscMode.value) {
        // Only grab a handle if the pointer is within a touch-friendly
        // tolerance of one. Taps between the handles should be no-ops so
        // users can rest a finger on the bar without accidentally shifting
        // a setpoint. Tolerance: 1/10th of full range (6 units on 1-60).
        const HANDLE_GRAB_TOLERANCE = 6;
        const lowDist  = Math.abs(val - oscConfig.low);
        const highDist = Math.abs(val - oscConfig.high);
        const closest = lowDist <= highDist ? "low" : "high";
        const closestDist = Math.min(lowDist, highDist);
        if (closestDist > HANDLE_GRAB_TOLERANCE) {
          draggingHandle = null;
          return;
        }
        draggingHandle = closest;
        oscConfig[draggingHandle] = val;
        return;
      }

      userTarget.value = val;
      commit(val);
    }

    function onPointerMove(e) {
      if (!track.value || track.value._activePointerId !== e.pointerId) return;
      const val = valueFromEvent(e);

      if (oscMode.value) {
        if (draggingHandle == null) return;
        const otherKey = draggingHandle === "low" ? "high" : "low";
        const otherVal = oscConfig[otherKey];
        // If the dragged handle crosses the other one, hand the drag off so
        // labels and logical identity (low vs high) stay consistent.
        if (
          (draggingHandle === "low" && val > otherVal) ||
          (draggingHandle === "high" && val < otherVal)
        ) {
          draggingHandle = otherKey;
        }
        oscConfig[draggingHandle] = val;
        return;
      }

      if (val !== userTarget.value) {
        userTarget.value = val;
        commit(val);
      }
    }

    function onPointerUp(e) {
      if (track.value) {
        if (e.pointerId != null) {
          try { track.value.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        }
        track.value._activePointerId = null;
      }

      if (oscMode.value) {
        // Normalise in case a cross-drag left low > high (the hand-off above
        // prevents this in practice, but belt-and-braces).
        if (oscConfig.low > oscConfig.high) {
          const tmp = oscConfig.low;
          oscConfig.low = oscConfig.high;
          oscConfig.high = tmp;
        }
        draggingHandle = null;
        return;
      }
      // Manual mode: userTarget intentionally retained.
    }

    // --- Oscillator control -------------------------------------------------
    function startOscillation() {
      if (oscPlaying.value || !oscCanPlay.value) return;
      userTarget.value = null;
      oscillator = new IntensityOscillator(ble, oscConfig);
      oscillator.start();
      oscPlaying.value = true;
    }

    function stopOscillation() {
      if (oscillator) {
        oscillator.stop();
        oscillator = null;
      }
      oscPlaying.value = false;
    }

    function toggleOscillation() {
      if (oscPlaying.value) stopOscillation();
      else startOscillation();
    }

    // --- Hard stop ----------------------------------------------------------
    async function stopStim() {
      // Stop oscillator first so no new `>str` commands queue after `>osto`.
      stopOscillation();
      try {
        await ble.stop();
        store.running = false;
        userTarget.value = null;
      } catch (e) {
        store.notify(e.message, "error");
      }
    }

    Vue.onUnmounted(() => {
      stopOscillation();
    });

    return {
      store, MIN, MAX, track,
      displayValue, fillPct,
      oscMode, oscConfig, oscPlaying, oscCanPlay, oscSorted, oscLowPct, oscHighPct,
      upS, downS,
      onPointerDown, onPointerMove, onPointerUp,
      toggleOscillation, stopStim,
    };
  },
};
