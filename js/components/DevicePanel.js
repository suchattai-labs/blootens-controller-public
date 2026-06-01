/**
 * Sidebar device panel -- connection status, battery, intensity, navigation.
 */

const DevicePanel = {
  emits: ["navigate"],
  template: `
    <div class="pa-4">
      <!-- Connection indicator -->
      <div class="d-flex align-center mb-4">
        <v-icon :color="store.isConnected ? 'success' : 'error'" class="mr-2">
          {{ store.isConnected ? 'mdi-bluetooth-connect' : 'mdi-bluetooth-off' }}
        </v-icon>
        <div>
          <div class="text-subtitle-2">{{ store.isConnected ? 'Connected' : 'Disconnected' }}</div>
          <div class="text-caption text-medium-emphasis" v-if="store.deviceName">{{ store.deviceName }}</div>
        </div>
      </div>

      <v-divider class="mb-3"></v-divider>

      <!-- Device info (when connected) -->
      <template v-if="store.isConnected">
        <v-list density="compact" nav>
          <v-list-item prepend-icon="mdi-chip" :subtitle="store.firmware || '—'">
            <v-list-item-title>Firmware</v-list-item-title>
          </v-list-item>
          <v-list-item prepend-icon="mdi-battery" :subtitle="batteryText">
            <v-list-item-title>Battery</v-list-item-title>
          </v-list-item>
          <v-list-item prepend-icon="mdi-flash" :subtitle="String(store.intensity)">
            <v-list-item-title>Intensity</v-list-item-title>
          </v-list-item>
          <v-list-item prepend-icon="mdi-timer-outline" :subtitle="String(store.tick)">
            <v-list-item-title>Tick</v-list-item-title>
          </v-list-item>
          <v-list-item prepend-icon="mdi-information" :subtitle="store.running ? 'Running' : 'Idle'">
            <v-list-item-title>Status</v-list-item-title>
          </v-list-item>
        </v-list>
      </template>

      <v-divider class="my-3"></v-divider>

      <!-- Navigation -->
      <v-list density="compact" nav mandatory v-model:selected="selectedNav">
        <v-list-item value="dashboard" prepend-icon="mdi-view-dashboard" title="Dashboard" @click="$emit('navigate')"></v-list-item>
        <v-list-item value="builder"   prepend-icon="mdi-pencil-ruler"   title="Builder"   @click="$emit('navigate')"></v-list-item>
        <v-list-item value="files"     prepend-icon="mdi-folder"         title="Files"     @click="$emit('navigate')"></v-list-item>
        <v-list-item value="shell"     prepend-icon="mdi-console-line"   title="Shell"     @click="$emit('navigate')"></v-list-item>
      </v-list>
    </div>
  `,
  setup() {
    const selectedNav = Vue.computed({
      get: () => [store.activeView],
      set: (val) => { store.activeView = val[0]; },
    });

    const batteryText = Vue.computed(() => {
      if (!store.batteryLevel) return "—";
      const pct = store.batteryPct || store.batteryLevel * 25;
      // On V1 the raw reading is actual millivolts. On V2 it's an ADC
      // count (0-4100) — labeling it "mV" there is wrong, so annotate the
      // unit accordingly. Percentage is derived per variant (see
      // BluetensDevice._parseBattery).
      const unit = store.isV2 ? "raw" : "mV";
      return `${pct}% (${store.batteryRaw || store.batteryMv} ${unit})`;
    });

    return { store, selectedNav, batteryText };
  },
};
