/**
 * Builder view -- script timeline editor with sections, blocks, presets, save/load.
 */

const BuilderView = {
  template: `
    <div>
      <v-card class="mb-4">
        <v-card-text>
          <v-row align="center" dense>
            <v-col cols="12" sm="6" md="4">
              <v-text-field
                v-model="store.script.name"
                label="Script name"
                density="compact"
                hide-details
              ></v-text-field>
            </v-col>
            <v-col cols="12" sm="auto">
              <v-chip size="small" class="mr-2">{{ store.script.sections.length }} sections</v-chip>
              <v-chip size="small">{{ totalDuration }}</v-chip>
            </v-col>
          </v-row>
          <!-- Action buttons wrap on narrow viewports instead of overflowing the card. -->
          <div class="d-flex flex-wrap ga-2 mt-3">
            <v-btn
              color="secondary"
              variant="outlined"
              prepend-icon="mdi-lightning-bolt"
              @click="openPresetPicker"
            >Presets</v-btn>
            <v-btn
              color="secondary"
              variant="outlined"
              prepend-icon="mdi-file-import"
              @click="showFunscript = true"
            >Funscript</v-btn>
            <v-btn
              variant="outlined"
              prepend-icon="mdi-content-save"
              @click="openSaveDialog"
            >Save</v-btn>
            <v-btn
              variant="outlined"
              prepend-icon="mdi-folder-open"
              @click="openLoadDialog"
            >Load</v-btn>
          </div>
        </v-card-text>
      </v-card>

      <v-card class="mb-4">
        <v-card-title class="d-flex align-center">
          Timeline
          <v-spacer></v-spacer>
          <v-btn size="small" variant="text" prepend-icon="mdi-plus" @click="addSection">
            Add Section
          </v-btn>
        </v-card-title>
        <v-card-text>
          <timeline-widget></timeline-widget>
        </v-card-text>
      </v-card>

      <section-editor v-if="store.selectedSection >= 0"></section-editor>

      <v-card class="mt-4">
        <v-card-text>
          <div class="d-flex flex-wrap ga-2">
            <v-btn variant="outlined" prepend-icon="mdi-eye" @click="preview">Preview Raw</v-btn>
            <v-btn variant="outlined" prepend-icon="mdi-upload" @click="upload(false)" :disabled="!store.isConnected">
              Upload
            </v-btn>
            <v-btn prepend-icon="mdi-play-circle" color="primary" @click="upload(true)" :disabled="!store.isConnected">
              Upload + Start
            </v-btn>
          </div>
        </v-card-text>
      </v-card>

      <v-dialog v-model="showPreview" :fullscreen="display.smAndDown.value" :max-width="display.smAndDown.value ? undefined : 600">
        <v-card>
          <v-card-title>Raw Script Preview</v-card-title>
          <v-card-text>
            <pre class="shell-output">{{ previewText }}</pre>
            <div class="mt-2 text-caption">{{ previewSize }} bytes</div>
          </v-card-text>
          <v-card-actions>
            <v-spacer></v-spacer>
            <v-btn @click="showPreview = false">Close</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog v-model="showFunscript" :fullscreen="display.smAndDown.value" :max-width="display.smAndDown.value ? undefined : 550">
        <v-card>
          <v-card-title>Import Funscript</v-card-title>
          <v-card-text>
            <v-file-input
              accept=".funscript,.json"
              label="Select .funscript file"
              density="compact"
              hide-details
              class="mb-4"
              @update:modelValue="onFunscriptFile"
            ></v-file-input>

            <div v-if="funscriptInfo" class="text-caption text-medium-emphasis mb-4">
              {{ funscriptInfo }}
            </div>

            <v-row dense>
              <v-col cols="12" sm="6">
                <div class="text-subtitle-2 mb-2">Low intensity (slow movement)</div>
                <v-text-field
                  v-model.number="fsParams.freq_high"
                  label="Frequency (Hz)"
                  hint="Higher freq = gentle"
                  type="number"
                  inputmode="decimal"
                  density="compact"
                  persistent-hint
                  class="mb-2"
                ></v-text-field>
                <v-text-field
                  v-model.number="fsParams.impulse_low"
                  label="Impulse (us)"
                  hint="Lower impulse = gentle"
                  type="number"
                  inputmode="numeric"
                  density="compact"
                  persistent-hint
                ></v-text-field>
              </v-col>
              <v-col cols="12" sm="6">
                <div class="text-subtitle-2 mb-2">High intensity (fast movement)</div>
                <v-text-field
                  v-model.number="fsParams.freq_low"
                  label="Frequency (Hz)"
                  hint="Lower freq = strong"
                  type="number"
                  inputmode="decimal"
                  density="compact"
                  persistent-hint
                  class="mb-2"
                ></v-text-field>
                <v-text-field
                  v-model.number="fsParams.impulse_high"
                  label="Impulse (us)"
                  hint="Higher impulse = strong"
                  type="number"
                  inputmode="numeric"
                  density="compact"
                  persistent-hint
                ></v-text-field>
              </v-col>
            </v-row>
          </v-card-text>
          <v-card-actions>
            <v-spacer></v-spacer>
            <v-btn @click="showFunscript = false">Cancel</v-btn>
            <v-btn
              color="primary"
              variant="flat"
              :disabled="!funscriptActions"
              @click="doConvertFunscript"
            >
              Convert
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog v-model="showPresetPicker" :fullscreen="display.smAndDown.value" :max-width="display.smAndDown.value ? undefined : 550">
        <v-card>
          <v-card-title>Pattern Presets</v-card-title>
          <v-card-text>
            <v-select
              v-model="selectedPreset"
              :items="PRESETS"
              item-title="name"
              item-value="id"
              label="Select preset"
              density="compact"
              hide-details
              class="mb-3"
            ></v-select>

            <div v-if="selectedPresetDesc" class="text-caption text-medium-emphasis mb-4">
              {{ selectedPresetDesc }}
            </div>

            <template v-if="currentPresetFields.length">
              <v-row dense v-for="field in currentPresetFields" :key="field.key">
                <v-col>
                  <v-select
                    v-if="field.type === 'select'"
                    v-model="presetParams[field.key]"
                    :items="field.options"
                    item-title="title"
                    item-value="value"
                    :label="field.label"
                    :hint="field.hint"
                    density="compact"
                    persistent-hint
                  ></v-select>
                  <v-text-field
                    v-else
                    v-model="presetParams[field.key]"
                    :label="field.label"
                    :hint="field.hint"
                    type="number"
                    inputmode="decimal"
                    density="compact"
                    persistent-hint
                  ></v-text-field>
                </v-col>
              </v-row>
            </template>
          </v-card-text>
          <v-card-actions>
            <v-spacer></v-spacer>
            <v-btn @click="showPresetPicker = false">Cancel</v-btn>
            <v-btn
              color="primary"
              variant="flat"
              @click="doGeneratePreset"
            >
              Generate
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog v-model="showSaveDialog" :fullscreen="display.smAndDown.value" :max-width="display.smAndDown.value ? undefined : 400">
        <v-card>
          <v-card-title>Save Script</v-card-title>
          <v-card-text>
            <v-text-field
              v-model="saveName"
              label="Script name"
              density="compact"
              hide-details
              autofocus
              @keyup.enter="doSave"
            ></v-text-field>
          </v-card-text>
          <v-card-actions>
            <v-spacer></v-spacer>
            <v-btn @click="showSaveDialog = false">Cancel</v-btn>
            <v-btn
              color="primary"
              variant="flat"
              :disabled="!saveName.trim()"
              @click="doSave"
            >
              Save
            </v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>

      <v-dialog v-model="showLoadDialog" :fullscreen="display.smAndDown.value" :max-width="display.smAndDown.value ? undefined : 500">
        <v-card>
          <v-card-title>Load Script</v-card-title>
          <v-card-text>
            <v-list density="compact" v-if="store.savedScripts.length">
              <v-list-item
                v-for="s in store.savedScripts"
                :key="s.name"
                :title="s.name"
                :subtitle="'Modified: ' + formatDate(s.modified)"
                @click="doLoad(s.name)"
              >
                <template #append>
                  <v-btn
                    size="x-small"
                    variant="text"
                    icon
                    color="error"
                    @click.stop="doDeleteSaved(s.name)"
                  >
                    <v-icon>mdi-delete</v-icon>
                    <v-tooltip activator="parent" location="top">Delete</v-tooltip>
                  </v-btn>
                </template>
              </v-list-item>
            </v-list>
            <div v-else class="text-medium-emphasis">
              No saved scripts yet. Build a script and click Save.
            </div>
          </v-card-text>
          <v-card-actions>
            <v-spacer></v-spacer>
            <v-btn @click="showLoadDialog = false">Close</v-btn>
          </v-card-actions>
        </v-card>
      </v-dialog>
    </div>
  `,
  setup() {
    const display = Vuetify.useDisplay();
    const showPreview = Vue.ref(false);
    const previewText = Vue.ref("");
    const previewSize = Vue.ref(0);

    // Funscript state
    const showFunscript = Vue.ref(false);
    const funscriptActions = Vue.ref(null);
    const funscriptInfo = Vue.ref("");
    const fsParams = Vue.ref({
      freq_low: 2,
      freq_high: 150,
      impulse_low: 50,
      impulse_high: 300,
    });

    function onFunscriptFile(files) {
      const file = Array.isArray(files) ? files[0] : files;
      if (!file) { funscriptActions.value = null; funscriptInfo.value = ""; return; }
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const data = JSON.parse(e.target.result);
          const actions = data.actions || [];
          if (actions.length < 2) throw new Error("Need at least 2 actions");
          funscriptActions.value = actions;
          const dur = (actions[actions.length - 1].at - actions[0].at) / 1000;
          funscriptInfo.value = `${actions.length} actions, ~${Math.round(dur)}s duration`;
        } catch (err) {
          funscriptActions.value = null;
          funscriptInfo.value = "Error: " + err.message;
        }
      };
      reader.readAsText(file);
    }

    function doConvertFunscript() {
      if (!funscriptActions.value) return;
      try {
        const sf = convertFunscript({
          actions: funscriptActions.value,
          freqLow: fsParams.value.freq_low,
          freqHigh: fsParams.value.freq_high,
          impulseLow: fsParams.value.impulse_low,
          impulseHigh: fsParams.value.impulse_high,
        });
        const json = scriptToJson(sf);
        store.script.sections = json.sections;
        store.script.loopIndices = json.loopIndices || [];
        store.selectedSection = json.sections.length ? 0 : -1;
        showFunscript.value = false;
        const blockCount = json.sections.reduce((n, s) => n + s.blocks.length, 0);
        store.notify(`Funscript converted (${blockCount} blocks)`, "success");
      } catch (e) {
        store.notify(e.message, "error");
      }
    }

    // Preset state
    const showPresetPicker = Vue.ref(false);
    const selectedPreset = Vue.ref("");
    const presetParams = Vue.ref({});

    const selectedPresetDesc = Vue.computed(() => {
      const p = PRESETS.find(x => x.id === selectedPreset.value);
      return p ? p.desc : "";
    });

    const currentPresetFields = Vue.computed(() => {
      return PRESET_FIELDS[selectedPreset.value] || [];
    });

    Vue.watch(selectedPreset, (id) => {
      if (id && PRESET_DEFAULTS[id]) {
        presetParams.value = { ...PRESET_DEFAULTS[id] };
      }
    });

    // Save/Load state
    const showSaveDialog = Vue.ref(false);
    const showLoadDialog = Vue.ref(false);
    const saveName = Vue.ref("");

    const totalDuration = Vue.computed(() => {
      let ms = 0;
      for (const sec of store.script.sections) {
        let secMs = 0;
        for (const blk of (sec.blocks || [])) {
          const cycleDur = (1000 / (blk.frequency || 100)) * (blk.cluster || 1) + (blk.interval || 0);
          secMs += cycleDur * (blk.repeat || 1);
        }
        ms += secMs * (sec.repeat || 1);
      }
      const secs = Math.round(ms / 1000);
      if (secs < 60) return `${secs}s`;
      return `${Math.floor(secs / 60)}m ${secs % 60}s`;
    });

    function buildScriptFile() {
      const sf = new ScriptFile();
      for (const sec of store.script.sections) {
        const section = new ScriptSection(sec.repeat || 1, sec.interval || 0);
        for (const blk of (sec.blocks || [])) {
          section.addBlock(new ScriptBlock(
            blk.frequency || DEF_FREQ,
            blk.impulse || DEF_IMPULSE,
            blk.cluster || DEF_CLUSTER,
            blk.interval || DEF_INTERVAL,
            blk.repeat || DEF_REPEAT
          ));
        }
        sf.addSection(section);
      }
      for (const idx of (store.script.loopIndices || [])) {
        sf.addLoop(idx);
      }
      return sf;
    }

    function addSection() {
      store.script.sections.push({
        blocks: [{ frequency: 100, impulse: 200, cluster: 1, repeat: 1, interval: 0 }],
        repeat: 1,
        interval: 0,
      });
      store.selectedSection = store.script.sections.length - 1;
    }

    function preview() {
      try {
        const sf = buildScriptFile();
        const raw = sf.serialize();
        previewText.value = raw;
        previewSize.value = new TextEncoder().encode(raw).length;
        showPreview.value = true;
      } catch (e) {
        store.notify(e.message, "error");
      }
    }

    async function upload(start) {
      try {
        const sf = buildScriptFile();
        const raw = sf.serialize();
        const name = store.script.name || "script.txt";
        const data = new TextEncoder().encode(raw);
        await ble.uploadFile(name, data);
        if (start) {
          await ble.startScript(name);
          store.running = true;
          store.tick = 0;
        }
        store.notify(start ? "Uploaded & started!" : "Uploaded!", "success");
      } catch (e) {
        store.notify(e.message, "error");
      }
    }

    function openPresetPicker() {
      if (!selectedPreset.value && PRESETS.length) {
        selectedPreset.value = PRESETS[0].id;
        presetParams.value = { ...PRESET_DEFAULTS[selectedPreset.value] };
      }
      showPresetPicker.value = true;
    }

    function doGeneratePreset() {
      try {
        const sf = generatePreset(selectedPreset.value, presetParams.value);
        const json = scriptToJson(sf);
        store.script.sections = json.sections;
        store.script.loopIndices = json.loopIndices || [];
        store.selectedSection = json.sections.length ? 0 : -1;
        showPresetPicker.value = false;
        store.notify("Preset loaded into builder", "success");
      } catch (e) {
        store.notify(e.message, "error");
      }
    }

    function openSaveDialog() {
      saveName.value = store.script.name.replace(/\.\w+$/, "") || "my-script";
      showSaveDialog.value = true;
    }

    function doSave() {
      const name = saveName.value.trim();
      if (!name) return;
      store.saveScript(name, {
        sections: store.script.sections,
        loopIndices: store.script.loopIndices,
      });
      showSaveDialog.value = false;
    }

    function openLoadDialog() {
      store._refreshSavedScripts();
      showLoadDialog.value = true;
    }

    function doLoad(name) {
      const data = store.loadScript(name);
      if (!data) {
        store.notify("Script not found: " + name, "error");
        return;
      }
      store.script.sections = data.sections;
      store.script.loopIndices = data.loopIndices || [];
      store.script.name = name + ".txt";
      store.selectedSection = data.sections.length ? 0 : -1;
      showLoadDialog.value = false;
      store.notify("Loaded: " + name, "success");
    }

    function doDeleteSaved(name) {
      store.deleteScript(name);
    }

    function formatDate(iso) {
      if (!iso) return "—";
      return new Date(iso).toLocaleString();
    }

    return {
      store, display, PRESETS, showPreview, previewText, previewSize, totalDuration,
      addSection, preview, upload,
      showFunscript, funscriptActions, funscriptInfo, fsParams,
      onFunscriptFile, doConvertFunscript,
      showPresetPicker, selectedPreset, presetParams,
      currentPresetFields, selectedPresetDesc,
      openPresetPicker, doGeneratePreset,
      showSaveDialog, showLoadDialog, saveName,
      openSaveDialog, doSave, openLoadDialog, doLoad, doDeleteSaved,
      formatDate,
    };
  },
};
