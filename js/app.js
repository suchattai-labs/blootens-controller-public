/**
 * Main Vue application -- registers components, creates Vuetify, mounts app.
 *
 * Owns all BLE event wiring: the components render from the reactive store,
 * and app.js translates every BLE callback into store mutations. This lets
 * traffic and command-response logs accumulate even when their panels are
 * not mounted in the DOM.
 */

window.ble = new BluetensDevice();

const app = Vue.createApp({
  setup() {
    // `display` drives responsive layout decisions (drawer mode, tab density,
    // snackbar placement, dialog fullscreen). Exposed to the root template.
    const display = Vuetify.useDisplay();

    // Navigation drawer visibility. On desktop the drawer is permanent and
    // this flag is ignored; on mobile it's temporary and toggled by the
    // hamburger in the app bar. Default to closed on mobile so the main
    // content is visible immediately.
    const drawerOpen = Vue.ref(!display.mdAndDown.value);

    Vue.onMounted(() => {
      // Load saved scripts from localStorage
      store.init();

      // Browser capability check
      if (!BluetensDevice.isSupported()) {
        store.notify(
          "Web Bluetooth is not supported in this browser. Use Chrome, Edge, or Opera on desktop/Android.",
          "error"
        );
      }

      // ---- BLE event wiring ----

      ble.onStateChange = (state, detail) => {
        store.connection = state;
        if (state === "connected") {
          if (detail) {
            store.deviceName = detail.name || "";
            store.deviceId = detail.id || "";
          }
          store.addNotification("CONNECTED", [store.deviceName]);
        }
        if (state === "disconnected") {
          store.deviceName = "";
          store.deviceId = "";
          store.firmware = "";
          store.isV2 = false;
          store.batteryRaw = 0;
          store.batteryMv = 0;
          store.batteryLevel = 0;
          store.batteryPct = 0;
          store.intensity = 0;
          store.tick = 0;
          store.running = false;
          store.files = [];
        }
      };

      // Device-initiated async notifications (NOTIFY lines from device)
      ble.onNotification = (type, params) => {
        store.addNotification(type, params);
        if (type === "INTENSITY" && params && params[0]) {
          const v = parseInt(params[0], 10);
          if (!isNaN(v)) store.intensity = v;
        }
        if (type === "STOPPED") {
          store.running = false;
        }
      };

      // Sync ble.* parsed fields into the reactive store after every ver/bat/stat parse
      ble.onDeviceUpdate = () => {
        store.firmware     = ble.versionStr || store.firmware;
        store.isV2         = !!ble.isV2;
        store.batteryRaw   = ble.batteryRaw || store.batteryRaw;
        store.batteryMv    = ble.batteryMv || store.batteryMv;
        store.batteryLevel = ble.batteryLevel || store.batteryLevel;
        store.batteryPct   = ble.batteryPct || store.batteryPct;
        store.intensity    = typeof ble.intensity === "number" ? ble.intensity : store.intensity;
        store.tick         = typeof ble.tick === "number" ? ble.tick : store.tick;
      };

      // Traffic log
      ble.onBleTraffic = (direction, data) => {
        store.addBleLog(direction, data);
      };

      // Command responses (for Shell)
      ble.onCommandResponse = (_cmd, lines) => {
        store.shellHistory.push({
          type: "rx",
          text: (lines || []).join("\n") || "(no response)",
          ts: new Date().toISOString(),
        });
      };
    });

    return { store, display, drawerOpen };
  },
});

const vuetify = Vuetify.createVuetify({
  theme: {
    defaultTheme: "dark",
  },
});
app.use(vuetify);

app.component("device-panel",    DevicePanel);
app.component("dashboard-view",  DashboardView);
app.component("intensity-slider-view", IntensitySliderView);
app.component("builder-view",    BuilderView);
app.component("files-view",      FilesView);
app.component("shell-view",      ShellView);
app.component("ble-log",         BleLog);
app.component("timeline-widget", TimelineWidget);
app.component("section-editor",  SectionEditor);
app.component("block-editor",    BlockEditor);

app.mount("#app");
