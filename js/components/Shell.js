/**
 * Shell view -- raw BLE command terminal.
 */

const ShellView = {
  template: `
    <div>
      <v-card>
        <v-card-title>BLE Shell</v-card-title>
        <v-card-subtitle>
          Commands: ver, bat, stat, str, ssta, osto, ls, cat, rm, md5, sdef, btnm, shdn, rst, fmt
        </v-card-subtitle>
        <v-card-text>
          <div class="shell-output mb-4" ref="outputEl">
            <div v-for="(entry, i) in store.shellHistory" :key="i">
              <span :class="entry.type === 'tx' ? 'cmd-tx' : 'cmd-rx'">
                {{ entry.type === 'tx' ? '> ' : '< ' }}{{ entry.text }}
              </span>
            </div>
            <div v-if="!store.shellHistory.length" class="text-medium-emphasis">
              Type a command below and press Enter.
            </div>
          </div>

          <div class="d-flex align-center ga-2">
            <v-text-field
              v-model="command"
              label="Command"
              density="compact"
              hide-details
              class="flex-grow-1"
              autocapitalize="off"
              autocorrect="off"
              spellcheck="false"
              :disabled="!store.isConnected"
              @keyup.enter="send"
            ></v-text-field>
            <v-btn color="primary" @click="send" :disabled="!store.isConnected || !command">
              Send
            </v-btn>
          </div>
        </v-card-text>
      </v-card>
    </div>
  `,
  setup() {
    const command = Vue.ref("");
    const outputEl = Vue.ref(null);

    function scrollToBottom() {
      Vue.nextTick(() => {
        if (outputEl.value) outputEl.value.scrollTop = outputEl.value.scrollHeight;
      });
    }

    // Auto-scroll when new entries arrive. Command responses pushed to store by app.js.
    Vue.watch(() => store.shellHistory.length, () => scrollToBottom());

    async function send() {
      if (!command.value.trim()) return;
      const cmd = command.value.trim();
      store.shellHistory.push({ type: "tx", text: cmd, ts: new Date().toISOString() });
      command.value = "";
      try {
        await ble.sendRaw(cmd);
      } catch (e) {
        store.shellHistory.push({ type: "rx", text: `Error: ${e.message}`, ts: new Date().toISOString() });
      }
      scrollToBottom();
    }

    return { store, command, outputEl, send };
  },
};
