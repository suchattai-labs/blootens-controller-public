/**
 * Bluetens BLE communication layer — Web Bluetooth API.
 *
 * 1:1 port of Python BluetensDevice (bluetens_control.py) and
 * DeviceManager keepalive logic (device_manager.py).
 *
 * This controls a physical device — wire format accuracy is critical.
 */

// Protocol constants
const BLE_SERVICE_UUID  = "0000ffe0-0000-1000-8000-00805f9b34fb";
const BLE_CHAR_UUID     = "0000ffe1-0000-1000-8000-00805f9b34fb";
const BLE_MTU           = 20;
const WRITE_INTERVAL_MS = 27;
const KEEPALIVE_INTERVAL_MS = 8000;
const REQUEST_TIMEOUT_MS    = 120000;
const LINE_BREAK            = "\r\n";

const BLE_INTENSITY_MIN = 1;
const BLE_INTENSITY_MAX = 60;

// V2 device advertising names — from protocol-report.md §2 and decompiled
// TBluetensPeripheral.IsVersion2. V2 uses a different battery-voltage scale.
const V2_AD_NAMES = ["pkt", "bluetens2", "duosport2"];

class BluetensDevice {
  constructor() {
    this._btDevice       = null;
    this._server         = null;
    this._service        = null;
    this._characteristic = null;

    this._connected     = false;
    this._rxBuffer      = new Uint8Array(0);

    // Command serialization. The real app uses a single SendingQueue
    // (main.js ~4793 TAbstractShell.ObserveSend) — exactly one command is
    // in flight at a time. We emulate that with _cmdQueue (pending) and
    // _inflight (the one whose response is being awaited). Without this,
    // rapid intensity taps, keepalive polls, and user commands race each
    // other for responses in _responseQueue and mis-match.
    this._cmdQueue  = [];
    this._inflight  = null;
    this._keepaliveId   = null;
    this._notifBound    = null; // bound event handler so we can remove it

    // True for Bluetens V2 hardware. Controls battery scale interpretation.
    // Detected from the advertising name during scan(); see V2_AD_NAMES above.
    this.isV2 = false;

    this.versionStr    = "";
    this.versionNum    = 0;
    this.batteryRaw    = 0;  // raw value from device (mV on V1, ADC 0-4100 on V2)
    this.batteryMv     = 0;  // alias of batteryRaw for backward compatibility
    this.batteryLevel  = 0;  // 1-4, computed per device variant
    this.batteryPct    = 0;  // 0-100 percentage derived from level (25/50/75/100)
    this.tick          = 0;
    this.intensity     = 0;
    this.defaultMd5    = "";
    this.lastMd5       = "";

    this.onStateChange     = null; // (state, detail) => void; detail={name,id} on connect
    this.onNotification    = null;
    this.onBleTraffic      = null;
    this.onCommandResponse = null;
    this.onDeviceUpdate    = null; // () => void; fires after parsing a status/ver/bat response
  }

  static isSupported() {
    return !!(navigator.bluetooth && navigator.bluetooth.requestDevice);
  }

  // ---- Connection --------------------------------------------------------

  async scan() {
    this._setState("connecting");
    try {
      // Filter by the shell serial service (FFE0). Services listed in filters
      // are implicitly permitted — no need to repeat in optionalServices.
      this._btDevice = await navigator.bluetooth.requestDevice({
        filters: [{ services: [BLE_SERVICE_UUID] }],
      });
      // Detect V2 from advertising name. Per decompiled
      // TBluetensPeripheral.IsVersion2 (main.js ~25246) and protocol-report
      // §2, V2 units advertise as `pkt`, `bluetens2`, or `duosport2`. V2
      // reports battery as a raw ADC reading (0-4100), not millivolts — so
      // the scale we apply depends on this flag.
      const name = (this._btDevice.name || "").toLowerCase();
      this.isV2 = V2_AD_NAMES.some((n) => name.includes(n));
      return this._btDevice.name || "(unknown)";
    } catch (err) {
      this._setState("disconnected");
      throw err;
    }
  }

  async connect() {
    if (!this._btDevice) {
      throw new Error("No device selected — call scan() first");
    }

    this._setState("connecting");

    try {
      this._server = await this._btDevice.gatt.connect();
      this._service = await this._server.getPrimaryService(BLE_SERVICE_UUID);
      this._characteristic = await this._service.getCharacteristic(BLE_CHAR_UUID);

      await this._characteristic.startNotifications();
      this._notifBound = this._onBleNotification.bind(this);
      this._characteristic.addEventListener("characteristicvaluechanged", this._notifBound);

      this._btDevice.addEventListener(
        "gattserverdisconnected",
        this._onDisconnected.bind(this)
      );

      this._connected = true;

      await this._initSequence();

      this._setState("connected");

      this._startKeepalive();
    } catch (err) {
      await this.disconnect();
      throw err;
    }
  }

  async disconnect() {
    this._stopKeepalive();
    this._connected = false;

    this._failAllPending("Disconnected");
    this._rxBuffer = new Uint8Array(0);

    if (this._characteristic) {
      try {
        if (this._notifBound) {
          this._characteristic.removeEventListener("characteristicvaluechanged", this._notifBound);
          this._notifBound = null;
        }
        await this._characteristic.stopNotifications();
      } catch (_) { /* ignore */ }
      this._characteristic = null;
    }

    if (this._server && this._server.connected) {
      try {
        this._server.disconnect();
      } catch (_) { /* ignore */ }
    }

    this._server = null;
    this._service = null;
    this._btDevice = null;

    this._setState("disconnected");
  }

  _onDisconnected() {
    this._stopKeepalive();
    this._connected = false;

    // Remove the characteristic listener BEFORE nulling the reference.
    // Chrome's Web Bluetooth reuses the same BluetoothRemoteGATTCharacteristic
    // JS object across `gatt.connect()` calls for the same device, so a
    // reconnect would stack a second listener on the same object — and every
    // notification would fire twice, duplicating bytes in `_rxBuffer`. On a
    // multi-frame response like `>ls` (always multi-frame at MTU=20) this
    // produced every file listed twice in the UI.
    if (this._characteristic && this._notifBound) {
      try {
        this._characteristic.removeEventListener(
          "characteristicvaluechanged", this._notifBound
        );
      } catch (_) { /* ignore */ }
    }
    this._notifBound = null;
    this._server = null;
    this._service = null;
    this._characteristic = null;

    this._failAllPending("Connection lost");
    this._rxBuffer = new Uint8Array(0);

    this._setState("disconnected");

    if (this.onNotification) {
      this.onNotification("DISCONNECTED", ["connection lost"]);
    }
  }

  // ---- Command I/O -------------------------------------------------------

  // Low-level write. Splits into MTU chunks and paces at WRITE_INTERVAL_MS
  // between chunks (write-without-response has no ack, so we must pace
  // manually or we drop bytes). NOT for direct use — go through the queue
  // via _execute/_executeMultiLine so responses are routed correctly.
  async _writeChunks(data) {
    if (!this._characteristic || !this._connected) {
      throw new Error("Not connected");
    }
    for (let offset = 0; offset < data.length; offset += BLE_MTU) {
      const chunk = data.slice(offset, offset + BLE_MTU);
      await this._characteristic.writeValueWithoutResponse(chunk);
      if (offset + BLE_MTU < data.length) {
        await this._delay(WRITE_INTERVAL_MS);
      }
    }
  }

  // Public fire-and-forget send, queued. Returns after the command has been
  // written (not after a response). Used for commands that return nothing
  // (e.g. `>shdn`, `>rst`) and as a low-level primitive for the shell view.
  sendCommand(cmd) {
    if (!cmd.startsWith(">")) cmd = ">" + cmd;
    return this._enqueue({
      kind: "fire",
      command: cmd,
    });
  }

  _onBleNotification(event) {
    const value = new Uint8Array(event.target.value.buffer);

    const merged = new Uint8Array(this._rxBuffer.length + value.length);
    merged.set(this._rxBuffer);
    merged.set(value, this._rxBuffer.length);
    this._rxBuffer = merged;

    while (true) {
      const idx = this._findCRLF(this._rxBuffer);
      if (idx === -1) break;

      const lineBytes = this._rxBuffer.slice(0, idx);
      this._rxBuffer = this._rxBuffer.slice(idx + 2);

      const line = new TextDecoder().decode(lineBytes);

      if (this.onBleTraffic) {
        this.onBleTraffic("rx", line);
      }

      if (line.startsWith("NOTIFY ")) {
        this._handleDeviceNotification(line);
      } else {
        this._deliverResponse(line);
      }
    }
  }

  _findCRLF(buf) {
    for (let i = 0; i < buf.length - 1; i++) {
      if (buf[i] === 0x0D && buf[i + 1] === 0x0A) {
        return i;
      }
    }
    return -1;
  }

  _handleDeviceNotification(line) {
    const parts = line.split(" ");
    if (parts.length < 2) return;

    const event = parts[1].toLowerCase();
    let notifyType = null;

    if (event === "disconnect") {
      notifyType = "DISCONNECTED";
    } else if (event === "shutdown") {
      notifyType = "SHUTDOWN";
    } else if (event === "low") {
      notifyType = "LOW_BATTERY";
    } else if (event === "error") {
      notifyType = "HARDWARE_ERROR";
    } else if (event === "noload") {
      notifyType = "NO_LOAD";
    } else if (event === "stop") {
      notifyType = "STOPPED";
    } else if (event === "strength" && parts.length > 2) {
      notifyType = "INTENSITY";
      const val = parseInt(parts[2], 10);
      if (!isNaN(val)) {
        this.intensity = val;
        this._fireUpdate();
      }
    } else if (event === "insufficient" && parts.length > 2 && parts[2] === "space") {
      notifyType = "FULL_SPACE";
    }

    if (notifyType && this.onNotification) {
      this.onNotification(notifyType, parts.slice(2));
    }
  }

  // ---- Serialized command queue ------------------------------------------
  //
  // Exactly one command is in flight at a time. The pump sends the next
  // queued entry only after the current one resolves, rejects, or times out.
  // This prevents responses from cross-matching between concurrent commands
  // (which was the root cause of the intensity race and the intermittent
  // BLE-wedge — a mis-matched response would leave another matcher stuck
  // for 120 s).

  _enqueue(entry) {
    return new Promise((resolve, reject) => {
      entry.resolve = resolve;
      entry.reject = reject;
      this._cmdQueue.push(entry);
      this._pumpQueue();
    });
  }

  async _pumpQueue() {
    if (this._inflight) return;
    const entry = this._cmdQueue.shift();
    if (!entry) return;
    this._inflight = entry;

    const finish = (ok, value) => {
      if (entry._finished) return;
      entry._finished = true;
      if (entry._timer) clearTimeout(entry._timer);
      this._inflight = null;
      if (ok) entry.resolve(value); else entry.reject(value);
      // Let the event loop drain so resolve callbacks (which may enqueue
      // follow-up commands) run before the next pump tick.
      setTimeout(() => this._pumpQueue(), 0);
    };

    entry._finish = finish;

    // For response-expecting entries, register the matcher BEFORE sending
    // bytes. The device can return `3: end of cat` or `str=N` fast enough
    // that if we registered after _writeChunks() returned, the line would
    // arrive while the queue was empty and be dropped. This was the exact
    // cause of the "script fizzles" symptom on small file uploads.
    const timeout = entry.timeout != null ? entry.timeout : REQUEST_TIMEOUT_MS;
    if (entry.kind !== "fire") {
      entry._timer = setTimeout(() => {
        finish(false, new Error("Command timed out: " + (entry.command || "<multi>")));
      }, timeout);
    }

    try {
      if (entry.kind === "fire") {
        const cmd = entry.command;
        if (this.onBleTraffic) this.onBleTraffic("tx", cmd);
        await this._writeChunks(new TextEncoder().encode(cmd + LINE_BREAK));
        finish(true, undefined);
      } else if (entry.kind === "exec" || entry.kind === "multi") {
        const cmd = entry.command;
        if (this.onBleTraffic) this.onBleTraffic("tx", cmd);
        await this._writeChunks(new TextEncoder().encode(cmd + LINE_BREAK));
        // Matcher now awaits via _deliverResponse.
      } else if (entry.kind === "cat") {
        // Compound: send `>cat NAME -l=N`, then the raw file bytes, then
        // await `3: end of cat`. Matcher was registered BEFORE this block,
        // so even if the device fires `3:` immediately after the bytes,
        // the matcher is ready.
        const header = entry.command;
        if (this.onBleTraffic) this.onBleTraffic("tx", header);
        await this._writeChunks(new TextEncoder().encode(header + LINE_BREAK));
        await this._writeChunks(entry.payload);
      } else {
        finish(false, new Error("Unknown queue entry kind: " + entry.kind));
      }
    } catch (err) {
      finish(false, err);
    }
  }

  _deliverResponse(line) {
    const entry = this._inflight;
    if (!entry) return; // stray line, nothing to deliver to

    if (entry.kind === "multi") {
      // Multi-line collector. `matchFn` decides whether this line is the
      // terminator; otherwise we accumulate and reset the idle timer.
      if (entry.matchFn && entry.matchFn(line)) {
        entry._finish(true, entry.lines || []);
        return;
      }
      if (entry.lines) entry.lines.push(line);
      if (entry.lineTimeout) {
        if (entry._lineTimer) clearTimeout(entry._lineTimer);
        entry._lineTimer = setTimeout(() => {
          entry._finish(true, entry.lines || []);
        }, entry.lineTimeout);
      }
      return;
    }

    // Single-line matchers (`exec` and `cat`).
    if (entry.matchFn && entry.matchFn(line)) {
      entry._finish(true, line);
    }
    // Non-matching lines during exec/cat are intentionally dropped — the
    // firmware only emits one expected response per command; anything else
    // is either a stale fragment or a shell prompt echo.
  }

  _execute(command, matchFn, timeout = REQUEST_TIMEOUT_MS) {
    if (!command.startsWith(">")) command = ">" + command;
    return this._enqueue({
      kind: "exec",
      command,
      matchFn,
      timeout,
    });
  }

  _executeMultiLine(command, lineTimeout = 5000) {
    if (!command.startsWith(">")) command = ">" + command;
    return this._enqueue({
      kind: "multi",
      command,
      lines: [],
      lineTimeout,
      timeout: REQUEST_TIMEOUT_MS,
      matchFn: (line) => this._isStatusRetval(line) || /end of /i.test(line),
    });
  }

  _isStatusRetval(line) {
    const parts = line.split(":");
    if (parts.length > 1) {
      const num = parseInt(parts[0].trim(), 10);
      if (!isNaN(num)) return true;
    }
    return false;
  }

  _failAllPending(msg) {
    // Called on disconnect. Reject the current in-flight entry and every
    // queued-but-not-yet-sent entry so waiting promises unstick.
    const err = new Error(msg);
    if (this._inflight) {
      const entry = this._inflight;
      this._inflight = null;
      if (entry._finish) entry._finish(false, err);
      else entry.reject && entry.reject(err);
    }
    for (const entry of this._cmdQueue) {
      entry.reject && entry.reject(err);
    }
    this._cmdQueue = [];
  }

  // ---- Init sequence and parse helpers -----------------------------------

  async _initSequence() {
    // Response is "v.X.Y.Z" or "ver=v.X.Y.Z" per protocol report §6.
    const isVerLine = (l) => /^\s*(ver=)?v\.\d+\.\d+\.\d+/i.test(l);
    const verLine = await this._execute(">ver", isVerLine);
    this._parseVersion(verLine);

    try {
      const batLine = await this._execute(
        ">bat",
        (l) => l.includes(" mv") || (l.split(":").length > 1 && l.split(":")[0] === "32769"),
        10000
      );
      this._parseBattery(batLine);
    } catch (_) {
      console.warn("Battery request timed out");
    }

    try {
      const statLine = await this._execute(
        ">stat",
        (l) => /tick=|md5=/.test(l),
        10000
      );
      this._parseStatus(statLine);
    } catch (_) {
      console.warn("Status request timed out");
    }
  }

  _parseVersion(line) {
    const kv = line.split("=");
    let parts;
    if (kv.length === 1) {
      parts = kv[0].split(".");
    } else {
      parts = kv[1].split(".");
    }

    if (parts.length >= 4) {
      this.versionStr = parts.join(".");
      try {
        const x = parseInt(parts[1], 10);
        const y = parseInt(parts[2], 10);
        const z = parseInt(parts[3], 10);
        this.versionNum = (x * 1000 + y) * 10000 + z;
      } catch (_) { /* ignore */ }
    }
    this._fireUpdate();
  }

  _parseBattery(line) {
    // Response forms per protocol-report §6:
    //   "NNNN mv\r\n"        — normal reading, value is raw device units
    //   "32769:<text>\r\n"   — special case, treated as 5000 mV
    // On V1 the raw is actual mV (~3800-4700). On V2 the raw is an ADC
    // reading (~0-4100). Both go into batteryRaw; batteryMv is kept as an
    // alias for legacy readers. The level thresholds differ per variant
    // (decompiled TShell.BatteryLevel getter at main.js ~8770).
    const colonParts = line.split(":");
    if (colonParts.length > 1 && colonParts[0].trim() === "32769") {
      this.batteryRaw = 5000;
    } else {
      const spaceParts = line.split(/\s+/);
      if (spaceParts.length >= 2 && spaceParts[1] === "mv") {
        this.batteryRaw = parseInt(spaceParts[0], 10);
      }
    }
    this.batteryMv = this.batteryRaw;

    const raw = this.batteryRaw;
    if (this.isV2) {
      // V2 thresholds: raw ADC 0-4100
      if (raw <= 1025)       this.batteryLevel = 1;
      else if (raw <= 2050)  this.batteryLevel = 2;
      else if (raw <= 3075)  this.batteryLevel = 3;
      else                   this.batteryLevel = 4;
    } else {
      // V1 thresholds: actual millivolts
      if (raw <= 3800)       this.batteryLevel = 1;
      else if (raw <= 4400)  this.batteryLevel = 2;
      else if (raw <= 4700)  this.batteryLevel = 3;
      else                   this.batteryLevel = 4;
    }
    // Percentage for display: level 1=25%, 2=50%, 3=75%, 4=100%. The device
    // does not expose a continuous percentage, so this matches what the
    // official app renders in its battery bar.
    this.batteryPct = this.batteryLevel * 25;
    this._fireUpdate();
  }

  _parseStatus(line) {
    for (const pair of line.split(",")) {
      const kv = pair.split("=");
      if (kv.length !== 2) continue;
      const key = kv[0].trim();
      const val = kv[1].trim();

      if (key === "tick") {
        this.tick = parseInt(val, 10);
      } else if (key === "str") {
        this.intensity = parseInt(val, 10);
      } else if (key === "dmd5") {
        this.defaultMd5 = val.toUpperCase();
      } else if (key === "md5" || key === "lmd5") {
        this.lastMd5 = val.toUpperCase();
      }
    }
    this._fireUpdate();
  }

  _parseFileListing(lines) {
    // Format per firmware (main.js ~15469): each line is "<name> <size>".
    // System names "DefaultFile" and "BLE_Name" are filtered (excluded from
    // user-visible listings). A trailing "end of ls" line terminates the output
    // and is also dropped. Device enforces name length <= 24 and size range;
    // we replicate defensively and skip anything that fails those rules.
    const EXCLUDE = new Set(["DefaultFile", "BLE_Name"]);
    const files = [];
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      if (/^end of /i.test(line)) continue;
      const idx = line.indexOf(" ");
      if (idx <= 0) continue;
      const name = line.substring(0, idx);
      const sizeStr = line.substring(idx + 1).trim();
      const size = parseInt(sizeStr, 10);
      if (!name || name.length > 24 || isNaN(size) || size <= 0 || size > 32768) {
        continue;
      }
      if (EXCLUDE.has(name)) continue;
      files.push({ name, size, default: false });
    }
    return files;
  }

  // ---- Keepalive ---------------------------------------------------------

  _startKeepalive() {
    this._stopKeepalive();
    // Tolerate a few consecutive failures before declaring the link dead.
    // A single timeout can happen if the response was consumed by another
    // in-flight command's matchFn; the GATT layer still reports disconnects
    // via gattserverdisconnected, which is the authoritative signal.
    let consecutiveFailures = 0;
    const MAX_FAILURES = 3;
    this._keepaliveId = setInterval(async () => {
      if (!this._connected) {
        this._stopKeepalive();
        return;
      }
      try {
        const statLine = await this._execute(
          ">stat",
          (l) => /tick=|md5=/.test(l),
          10000
        );
        this._parseStatus(statLine);
        consecutiveFailures = 0;
      } catch (err) {
        consecutiveFailures++;
        console.warn(
          `Keepalive failed (${consecutiveFailures}/${MAX_FAILURES}): ${err.message}`
        );
        // Only treat as disconnected if GATT is actually down or we've
        // failed repeatedly. This prevents spurious UI disconnects from
        // transient response-queue races.
        const gattDown = !(this._server && this._server.connected);
        if (gattDown || consecutiveFailures >= MAX_FAILURES) {
          this._stopKeepalive();
          this._onDisconnected();
        }
      }
    }, KEEPALIVE_INTERVAL_MS);
  }

  _stopKeepalive() {
    if (this._keepaliveId !== null) {
      clearInterval(this._keepaliveId);
      this._keepaliveId = null;
    }
  }

  // ---- Internal helpers --------------------------------------------------

  _setState(state) {
    if (this.onStateChange) {
      const detail = this._btDevice
        ? { name: this._btDevice.name || "", id: this._btDevice.id || "" }
        : null;
      this.onStateChange(state, detail);
    }
  }

  _fireUpdate() {
    if (this.onDeviceUpdate) this.onDeviceUpdate();
  }

  _delay(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  // ---- Convenience methods -----------------------------------------------

  async getVersion() {
    const line = await this._execute(
      ">ver",
      (l) => /^\s*(ver=)?v\.\d+\.\d+\.\d+/i.test(l)
    );
    this._parseVersion(line);
    return this.versionStr;
  }

  async getBattery() {
    const line = await this._execute(
      ">bat",
      (l) => l.includes(" mv") || (l.split(":").length > 1 && l.split(":")[0] === "32769")
    );
    this._parseBattery(line);
    return this.batteryMv;
  }

  async getStatus() {
    const line = await this._execute(
      ">stat",
      (l) => /tick=|md5=/.test(l)
    );
    this._parseStatus(line);
    return {
      tick: this.tick,
      intensity: this.intensity,
      defaultMd5: this.defaultMd5,
      lastMd5: this.lastMd5,
    };
  }

  // Coalesces rapid intensity adjustments. A user tapping +5 then +1 before
  // the first command resolves would previously overlap two `>str` commands,
  // and whichever response arrived first won (causing the UI to settle on
  // the wrong value until the dial was turned). Now we serialise through
  // the command queue and, while a `>str` is in flight, record the desired
  // target and fire ONE more `>str` when the current one resolves — so only
  // the latest target ever actually reaches the device after a burst.
  async setIntensity(value) {
    if (value < BLE_INTENSITY_MIN || value > BLE_INTENSITY_MAX) {
      throw new Error(
        "Intensity must be " + BLE_INTENSITY_MIN + "-" + BLE_INTENSITY_MAX +
        ", got " + value
      );
    }
    this._intensityTarget = value;
    if (this._intensityBusy) {
      // A `>str` is already in flight (or queued) — the post-resolve hook
      // below will flush the latest target when it completes. Return the
      // same promise the current flight is tied to, so callers see
      // consistent behaviour.
      return this._intensityFlight;
    }
    this._intensityFlight = this._flushIntensity();
    return this._intensityFlight;
  }

  async _flushIntensity() {
    this._intensityBusy = true;
    try {
      while (true) {
        const target = this._intensityTarget;
        // Match ONLY the dedicated str reply forms. Loose "includes('str=')"
        // would steal a concurrent `>stat` response (which contains
        // `,str=N,`) and parse the wrong token.
        const line = await this._execute(
          ">str " + target,
          (l) => /^\s*str=\d+\s*$/.test(l) || /^\s*\d+\s*$/.test(l)
        );
        const eq = line.indexOf("=");
        const actual = eq >= 0
          ? parseInt(line.slice(eq + 1).trim(), 10)
          : parseInt(line.trim(), 10);
        if (!isNaN(actual)) {
          this.intensity = actual;
          this._fireUpdate();
        }
        // If the user bumped the target while we were awaiting the device
        // response, loop once more with the newest value. Otherwise exit.
        if (this._intensityTarget === target) break;
      }
      return this.intensity;
    } finally {
      this._intensityBusy = false;
      this._intensityFlight = null;
    }
  }

  async startScript(filename) {
    await this._execute(
      ">ssta " + filename,
      (l) => this._isStatusRetval(l)
    );
    // Per protocol report §6 >ssta: on success intensity = 1 and tick begins.
    this.intensity = 1;
    this.tick = 0;
    this._fireUpdate();
  }

  async stop() {
    await this._execute(">osto", (l) => this._isStatusRetval(l));
    // Per protocol report §6 >osto: resets intensity to 0 and clears tick.
    this.intensity = 0;
    this.tick = 0;
    this._fireUpdate();
  }

  async listFiles() {
    const lines = await this._executeMultiLine(">ls", 5000);
    return this._parseFileListing(lines);
  }

  async deleteFile(filename) {
    await this._execute(
      ">rm " + filename,
      (l) => this._isStatusRetval(l)
    );
  }

  async setDefaultFile(filename) {
    await this._execute(
      ">sdef " + filename,
      (l) => l.includes("sdef") || l.includes(filename)
    );
  }

  // Queued compound upload: the header (`>cat NAME -l=N`) and the file
  // bytes travel as a single queue entry so nothing else can interleave.
  // Matcher for `3: end of cat` is registered BEFORE the bytes stream —
  // critical, because a small file can elicit the terminator almost
  // instantly and the previous implementation registered its matcher AFTER
  // _sendRaw() returned, losing the line and timing out.
  async uploadFile(name, data) {
    const header = ">cat " + name + " -l=" + data.length;
    await this._enqueue({
      kind: "cat",
      command: header,
      payload: data,
      timeout: REQUEST_TIMEOUT_MS,
      matchFn: (line) => {
        const parts = line.split(":");
        return parts.length > 1 && parts[0].trim() === "3";
      },
    });
  }

  async sendRaw(command) {
    const cmd = command.startsWith(">") ? command : ">" + command;
    const lines = await this._executeMultiLine(cmd, 5000);

    if (this.onCommandResponse) {
      this.onCommandResponse(command, lines);
    }

    return lines;
  }

  async shutdown() {
    this._stopKeepalive();
    try {
      // Fire-and-forget: the device powers off immediately, no response.
      await this.sendCommand(">shdn");
      await this._delay(500);
    } catch (_) { /* ignore */ }
    await this.disconnect();
  }

  async reset() {
    this._stopKeepalive();
    try {
      // Fire-and-forget: the device reboots, no response.
      await this.sendCommand(">rst");
      await this._delay(500);
    } catch (_) { /* ignore */ }
    await this.disconnect();
  }

  async formatFilesystem() {
    let cmd;
    if (this.versionNum >= 30000000) {
      cmd = ">format . ultrafs";
    } else {
      cmd = ">fmt BBFS";
    }
    await this._execute(cmd, (l) => this._isStatusRetval(l), REQUEST_TIMEOUT_MS);
  }
}
