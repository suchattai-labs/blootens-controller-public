# Bluetens Control

A Web Bluetooth controller for Bluetens TENS/EMS devices — connect from your browser to tune intensity, build and upload stimulation scripts, manage on-device files, and drive a live oscillating-intensity mode. Installable as a PWA.

**Live app:** https://suchattai-labs.github.io/blootens-controller-public/

## Features

- **Dashboard** — connect over Web Bluetooth, view battery/firmware, keepalive.
- **Intensity** — direct intensity control plus an oscillation mode that ramps intensity up/down between bounds on a chosen easing curve.
- **Builder** — compose multi-section stimulation scripts from parameter blocks (frequency, pulse width, intensity), with presets, live preview, and Funscript import.
- **Files** — list, upload, download, and delete scripts stored on the device.
- **Shell** — send raw protocol commands and watch responses.
- Offline-capable PWA (installable, cached app shell).

## Requirements

- A browser with **Web Bluetooth** support — Chrome, Edge, or another Chromium-based browser on desktop or Android. (Web Bluetooth is **not** available in Firefox or on iOS.)
- Served over **HTTPS** (GitHub Pages provides this) or `localhost`.
- A compatible Bluetens device.

## Running locally

Static site, no build step. Serve the directory over HTTP(S):

    python3 -m http.server 8000
    # then open http://localhost:8000

## Tech

Vue 3 + Vuetify 3 (from CDN), the Web Bluetooth API, and a small service worker for offline caching. No build tooling.

## Disclaimer

Independent, unofficial project — not affiliated with or endorsed by Bluetens. It controls an electrical-stimulation device; use at your own risk and follow the manufacturer's safety guidance. The app shows a full disclaimer that must be accepted before first use.

## License

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)** — see [LICENSE](LICENSE). © 2026 suchattai-labs.

Note: the AGPL is a network-copyleft license. If you run a modified version of this app and let others interact with it over a network, you must offer them the corresponding source code.
