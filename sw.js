/**
 * Bluetens Control -- service worker (PWA).
 *
 * Strategy: cache-first for the static app shell (HTML/JS/CSS/icons listed in
 * SHELL_ASSETS) so the app launches offline; network-first with cache fallback
 * for everything else (CDN Vuetify/Vue/MDI fonts). On activation, stale caches
 * are purged. Bump CACHE_VERSION whenever shell assets change.
 */
const CACHE_VERSION = "v2";
const CACHE_NAME = `blootens-${CACHE_VERSION}`;

const SHELL_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/app.css",
  "./js/app.js",
  "./js/store.js",
  "./js/ble.js",
  "./js/protocol.js",
  "./js/components/DevicePanel.js",
  "./js/components/Dashboard.js",
  "./js/components/IntensitySlider.js",
  "./js/components/Builder.js",
  "./js/components/Files.js",
  "./js/components/Shell.js",
  "./js/components/BleLog.js",
  "./js/components/Timeline.js",
  "./js/components/SectionEditor.js",
  "./js/components/BlockEditor.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-512-maskable.png",
  "./icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((names) =>
      Promise.all(names.filter((n) => n !== CACHE_NAME).map((n) => caches.delete(n)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Never cache-intercept chrome-extension:// or non-http(s) (rare, but defensive)
  if (!url.protocol.startsWith("http")) return;

  // Cache-first for same-origin shell; network-first (with cache fallback) for CDN/other.
  const sameOrigin = url.origin === self.location.origin;

  if (sameOrigin) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        // Opportunistically cache successful same-origin GETs we didn't precache.
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match("./index.html")))
    );
  } else {
    event.respondWith(
      fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => caches.match(req))
    );
  }
});
