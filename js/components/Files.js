/**
 * Files view -- device filesystem management.
 */

const FilesView = {
  template: `
    <div>
      <template v-if="!store.isConnected">
        <v-alert type="info" variant="tonal">
          Connect to a device to manage files.
        </v-alert>
      </template>

      <template v-else>
        <v-card class="mb-4">
          <v-card-text>
            <div class="text-subtitle-2 mb-1">Filesystem Usage</div>
            <v-progress-linear
              :model-value="usedBytes"
              :max="61440"
              height="20"
              color="primary"
              rounded
            >
              <template #default>{{ usedBytes }} / 61,440 bytes</template>
            </v-progress-linear>
          </v-card-text>
        </v-card>

        <v-card class="mb-4">
          <v-card-title class="d-flex align-center">
            Files
            <v-spacer></v-spacer>
            <v-btn size="small" variant="text" prepend-icon="mdi-refresh" @click="loadFiles">
              Refresh
            </v-btn>
          </v-card-title>

          <!-- Mobile: card/list layout so filenames don't truncate and action
               buttons get full-size tap targets. Desktop keeps the compact table. -->
          <v-list v-if="display.smAndDown.value" density="comfortable">
            <template v-for="f in store.files" :key="f.name">
              <v-list-item>
                <template #prepend>
                  <v-icon :color="f.default ? 'success' : undefined">
                    {{ f.default ? 'mdi-star' : 'mdi-file-document-outline' }}
                  </v-icon>
                </template>
                <v-list-item-title class="text-break">{{ f.name }}</v-list-item-title>
                <v-list-item-subtitle>{{ f.size }} bytes</v-list-item-subtitle>
                <template #append>
                  <v-btn size="small" variant="text" icon @click="startFile(f.name)" aria-label="Start">
                    <v-icon>mdi-play</v-icon>
                  </v-btn>
                  <v-btn size="small" variant="text" icon @click="setDefault(f.name)" aria-label="Set default">
                    <v-icon>mdi-star-outline</v-icon>
                  </v-btn>
                  <v-btn size="small" variant="text" icon color="error" @click="removeFile(f.name)" aria-label="Delete">
                    <v-icon>mdi-delete</v-icon>
                  </v-btn>
                </template>
              </v-list-item>
              <v-divider></v-divider>
            </template>
            <v-list-item v-if="!store.files.length">
              <v-list-item-title class="text-center text-medium-emphasis">No files on device.</v-list-item-title>
            </v-list-item>
          </v-list>

          <v-table v-else density="compact">
            <thead>
              <tr>
                <th>Name</th>
                <th>Size</th>
                <th>Default</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="f in store.files" :key="f.name">
                <td>{{ f.name }}</td>
                <td>{{ f.size }} bytes</td>
                <td>
                  <v-icon v-if="f.default" color="success" size="small">mdi-check-circle</v-icon>
                </td>
                <td>
                  <v-btn size="x-small" variant="text" icon @click="startFile(f.name)">
                    <v-icon>mdi-play</v-icon>
                  </v-btn>
                  <v-btn size="x-small" variant="text" icon @click="setDefault(f.name)">
                    <v-icon>mdi-star</v-icon>
                  </v-btn>
                  <v-btn size="x-small" variant="text" icon color="error" @click="removeFile(f.name)">
                    <v-icon>mdi-delete</v-icon>
                  </v-btn>
                </td>
              </tr>
              <tr v-if="!store.files.length">
                <td colspan="4" class="text-center text-medium-emphasis">No files on device.</td>
              </tr>
            </tbody>
          </v-table>
        </v-card>

        <v-card>
          <v-card-text>
            <v-btn color="error" variant="outlined" prepend-icon="mdi-delete-forever" @click="confirmFormat = true">
              Format Filesystem
            </v-btn>
          </v-card-text>
        </v-card>

        <v-dialog v-model="confirmFormat" max-width="350">
          <v-card>
            <v-card-title>Format Filesystem?</v-card-title>
            <v-card-text>This will delete ALL files on the device. This cannot be undone.</v-card-text>
            <v-card-actions>
              <v-spacer></v-spacer>
              <v-btn @click="confirmFormat = false">Cancel</v-btn>
              <v-btn color="error" @click="formatFs">Format</v-btn>
            </v-card-actions>
          </v-card>
        </v-dialog>
      </template>
    </div>
  `,
  setup() {
    const display = Vuetify.useDisplay();
    const confirmFormat = Vue.ref(false);

    const usedBytes = Vue.computed(() => {
      return store.files.reduce((sum, f) => sum + (f.size || 0), 0);
    });

    async function loadFiles() {
      try {
        const files = await ble.listFiles();
        store.files = files || [];
      } catch (e) { store.notify(e.message, "error"); }
    }

    async function startFile(name) {
      try { await ble.startScript(name); store.notify(`Started: ${name}`, "success"); }
      catch (e) { store.notify(e.message, "error"); }
    }

    async function setDefault(name) {
      try { await ble.setDefaultFile(name); store.notify(`Default set: ${name}`, "success"); await loadFiles(); }
      catch (e) { store.notify(e.message, "error"); }
    }

    async function removeFile(name) {
      try { await ble.deleteFile(name); store.notify(`Deleted: ${name}`, "success"); await loadFiles(); }
      catch (e) { store.notify(e.message, "error"); }
    }

    async function formatFs() {
      confirmFormat.value = false;
      try { await ble.formatFilesystem(); store.notify("Filesystem formatted", "success"); await loadFiles(); }
      catch (e) { store.notify(e.message, "error"); }
    }

    return { store, display, confirmFormat, usedBytes, loadFiles, startFile, setDefault, removeFile, formatFs };
  },
};
