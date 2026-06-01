/**
 * Dashboard view -- device connection, intensity control, script control, notifications.
 */

const DashboardView = {
  template: `
    <div>
      <!-- Disconnected: connect -->
      <template v-if="!store.isConnected">
        <v-card class="mb-4">
          <v-card-title>Connect to Device</v-card-title>
          <v-card-text>
            <p class="text-body-2 text-medium-emphasis mb-4">
              Click Connect to scan for nearby Bluetens devices.
              Your browser will show a device picker.
            </p>
            <v-btn
              color="primary"
              size="large"
              :loading="store.connection === 'connecting'"
              @click="connect"
              prepend-icon="mdi-bluetooth-connect"
            >
              Connect
            </v-btn>
          </v-card-text>
        </v-card>
      </template>

      <!-- Connected: controls -->
      <template v-if="store.isConnected">
        <!-- Intensity control. Big, thumb-reachable buttons; STOP gets full width
             below the +/- row on narrow screens so it's unambiguous and easy to hit
             while the device is running. -->
        <v-card class="mb-4">
          <v-card-title>Intensity Control</v-card-title>
          <v-card-text>
            <div class="d-flex align-center mb-4">
              <span class="text-h3 mr-4 font-weight-medium">{{ store.intensity }}</span>
              <v-progress-linear
                :model-value="store.intensity"
                max="60"
                height="28"
                color="primary"
                rounded
                class="flex-grow-1"
              >
                <template #default>{{ store.intensity }} / 60</template>
              </v-progress-linear>
            </div>
            <div class="intensity-controls d-flex ga-2 mb-3">
              <v-btn class="flex-grow-1" size="x-large" variant="tonal" @click="adjustIntensity(-5)">-5</v-btn>
              <v-btn class="flex-grow-1" size="x-large" variant="tonal" @click="adjustIntensity(-1)">-1</v-btn>
              <v-btn class="flex-grow-1" size="x-large" variant="tonal" @click="adjustIntensity(1)">+1</v-btn>
              <v-btn class="flex-grow-1" size="x-large" variant="tonal" @click="adjustIntensity(5)">+5</v-btn>
            </div>
            <v-btn
              block
              size="x-large"
              color="error"
              prepend-icon="mdi-stop-circle"
              @click="stopStim"
            >
              STOP
            </v-btn>
          </v-card-text>
        </v-card>

        <!-- Script control -->
        <v-card class="mb-4">
          <v-card-title>Script Control</v-card-title>
          <v-card-text>
            <div class="d-flex flex-wrap ga-2">
              <v-btn color="primary" size="large" prepend-icon="mdi-play" @click="openFilePicker">
                Start Script
              </v-btn>
              <v-btn variant="outlined" size="large" prepend-icon="mdi-stop" @click="stopStim">Stop</v-btn>
            </div>
          </v-card-text>
        </v-card>

        <!-- Quick actions: wrap on narrow viewports instead of forcing a single row. -->
        <v-card class="mb-4">
          <v-card-title>Quick Actions</v-card-title>
          <v-card-text>
            <div class="d-flex flex-wrap ga-2">
              <v-btn variant="outlined" prepend-icon="mdi-power" @click="shutdownDevice">Shutdown</v-btn>
              <v-btn variant="outlined" prepend-icon="mdi-restart" @click="resetDevice">Reset</v-btn>
              <v-btn variant="outlined" prepend-icon="mdi-link-off" color="error" @click="disconnectDevice">Disconnect</v-btn>
            </div>
          </v-card-text>
        </v-card>

        <!-- Notifications -->
        <v-card>
          <v-card-title>Notifications</v-card-title>
          <v-card-text class="notification-log">
            <v-list density="compact" v-if="store.notifications.length">
              <v-list-item v-for="(n, i) in store.notifications" :key="i">
                <template #prepend>
                  <v-icon size="small" :color="notifColor(n.type)">mdi-circle</v-icon>
                </template>
                <v-list-item-title class="text-caption">
                  {{ formatTime(n.ts) }} -- {{ n.type }}
                </v-list-item-title>
                <v-list-item-subtitle class="text-caption" v-if="n.params">
                  {{ JSON.stringify(n.params) }}
                </v-list-item-subtitle>
              </v-list-item>
            </v-list>
            <div v-else class="text-medium-emphasis">No notifications yet.</div>
          </v-card-text>
        </v-card>
      </template>

      <!-- File picker dialog: fullscreen on narrow viewports. -->
      <v-dialog
        v-model="showFilePicker"
        :fullscreen="display.smAndDown.value"
        :max-width="display.smAndDown.value ? undefined : 400"
      >
        <v-card>
          <v-card-title>Select Script</v-card-title>
          <v-card-text>
            <v-list density="comfortable">
              <v-list-item
                v-for="f in store.files"
                :key="f.name"
                :title="f.name"
                :subtitle="f.size + ' bytes'"
                @click="startScript(f.name)"
              ></v-list-item>
            </v-list>
            <div v-if="!store.files.length" class="text-medium-emphasis">
              No files on device. Upload a script first.
            </div>
          </v-card-text>
          <v-card-actions>
            <v-spacer></v-spacer>
            <v-btn @click="showFilePicker = false">Cancel</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </div>
  `,
  setup() {
    const display = Vuetify.useDisplay();
    const showFilePicker = Vue.ref(false);

    async function connect() {
      try {
        await ble.scan();
        await ble.connect();
        store.notify("Connected!", "success");
        try {
          const files = await ble.listFiles();
          store.files = files;
        } catch (e) { /* ignore file listing failure on connect */ }
      } catch (e) {
        if (e.name === "NotFoundError") {
          return;
        }
        store.notify(e.message, "error");
      }
    }

    async function adjustIntensity(delta) {
      const val = Math.max(1, Math.min(60, store.intensity + delta));
      if (val === store.intensity && delta < 0) return;
      try { await ble.setIntensity(val); }
      catch (e) { store.notify(e.message, "error"); }
    }

    async function stopStim() {
      try {
        await ble.stop();
        store.running = false;
      }
      catch (e) { store.notify(e.message, "error"); }
    }

    async function openFilePicker() {
      try {
        const files = await ble.listFiles();
        store.files = files;
      } catch (e) { /* ignore */ }
      showFilePicker.value = true;
    }

    async function startScript(name) {
      showFilePicker.value = false;
      try {
        await ble.startScript(name);
        store.running = true;
        store.tick = 0;
        store.notify(`Started: ${name}`, "success");
      }
      catch (e) { store.notify(e.message, "error"); }
    }

    async function shutdownDevice() {
      try { await ble.shutdown(); }
      catch (e) { store.notify(e.message, "error"); }
    }

    async function resetDevice() {
      try { await ble.reset(); }
      catch (e) { store.notify(e.message, "error"); }
    }

    async function disconnectDevice() {
      try { await ble.disconnect(); }
      catch (e) { store.notify(e.message, "error"); }
    }

    function notifColor(type) {
      const map = { CONNECTED: "success", DISCONNECTED: "error", LOW_BATTERY: "warning", STOPPED: "info" };
      return map[type] || "grey";
    }

    function formatTime(ts) {
      return new Date(ts).toLocaleTimeString();
    }

    return {
      store, display, showFilePicker,
      connect, adjustIntensity, stopStim, openFilePicker, startScript,
      shutdownDevice, resetDevice, disconnectDevice,
      notifColor, formatTime,
    };
  },
};
