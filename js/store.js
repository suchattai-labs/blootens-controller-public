/**
 * Reactive state store for the Bluetens Web UI.
 * Uses Vue 3 reactive() — shared across all components.
 */

const STORAGE_KEY = "blootens-scripts";

const store = Vue.reactive({
  // Connection state (updated by ble.js)
  connection: "disconnected", // disconnected | connecting | connected
  deviceName: "",
  deviceId: "",
  firmware: "",
  isV2: false,        // Bluetens V2 hardware — differs in battery scale
  batteryRaw: 0,      // raw device reading (mV on V1, ADC 0-4100 on V2)
  batteryMv: 0,       // legacy alias of batteryRaw
  batteryLevel: 0,    // 1-4 bars
  batteryPct: 0,      // 25/50/75/100
  intensity: 0,
  tick: 0,
  running: false,

  // UI state
  activeView: "dashboard",
  bleLogVisible: false,
  bleLog: [],         // [{ direction, data, ts }]
  notifications: [],  // [{ type, params, ts }]
  files: [],          // [{ name, size, default }]
  shellHistory: [],   // [{ type: "tx"|"rx", text, ts }]

  // Builder state
  script: {
    name: "script.txt",
    sections: [],
    loopIndices: [],
  },
  selectedSection: -1,

  // Saved scripts (synced from localStorage)
  savedScripts: [],   // [{ name, created, modified }]

  // Snackbar
  snackbar: { show: false, text: "", color: "info" },

  // ---- Computed-like getters ----

  get isConnected() {
    return this.connection === "connected";
  },

  // ---- UI methods ----

  notify(text, color = "info") {
    this.snackbar = { show: true, text, color };
  },

  toggleBleLog() {
    this.bleLogVisible = !this.bleLogVisible;
  },

  addBleLog(direction, data) {
    this.bleLog.push({ direction, data, ts: new Date().toISOString() });
    if (this.bleLog.length > 500) this.bleLog.shift();
  },

  addNotification(type, params) {
    this.notifications.unshift({ type, params, ts: new Date().toISOString() });
    if (this.notifications.length > 100) this.notifications.pop();
  },

  // ---- localStorage persistence ----

  saveScript(name, scriptData) {
    const all = this._loadStorage();
    const now = new Date().toISOString();
    all[name] = {
      sections: scriptData.sections,
      loopIndices: scriptData.loopIndices || [],
      created: (all[name] && all[name].created) || now,
      modified: now,
    };
    this._writeStorage(all);
    this._refreshSavedScripts();
    this.notify("Script saved: " + name, "success");
  },

  loadScript(name) {
    const all = this._loadStorage();
    const entry = all[name];
    if (!entry) return null;
    return {
      sections: entry.sections,
      loopIndices: entry.loopIndices || [],
    };
  },

  deleteScript(name) {
    const all = this._loadStorage();
    delete all[name];
    this._writeStorage(all);
    this._refreshSavedScripts();
    this.notify("Script deleted: " + name, "warning");
  },

  listScripts() {
    const all = this._loadStorage();
    return Object.keys(all).map(name => ({
      name,
      created: all[name].created,
      modified: all[name].modified,
    })).sort((a, b) => b.modified.localeCompare(a.modified));
  },

  _refreshSavedScripts() {
    this.savedScripts = this.listScripts();
  },

  _loadStorage() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return {};
      return JSON.parse(raw);
    } catch (e) {
      console.error("Failed to read localStorage:", e);
      return {};
    }
  },

  _writeStorage(data) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch (e) {
      console.error("Failed to write localStorage:", e);
      this.notify("Failed to save: storage full or unavailable", "error");
    }
  },

  init() {
    this._refreshSavedScripts();
  },
});
