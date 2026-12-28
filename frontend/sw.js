const CACHE_NAME = "eventnexus-shell-v36";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/login.html",
  "/my-events.html",
  "/events.html",
  "/booking.html",
  "/admin.html",
  "/platform-admin.html",
  "/privacy.html",
  "/terms.html",
  "/invite.html",
  "/css/styles.css",
  "/js/qr.js",
  "/js/login.js",
  "/js/my-events.js",
  "/js/script.js",
  "/js/platform-admin.js",
  "/js/enterprise.js",
  "/js/auth.js",
  "/js/transitions3d.js",
  "/favicon.svg",
  "/brand-mark.svg",
  "/eventnexus-logo.png",
  "/eventnexus-logo-light.png",
  "/assets/photos/community-crowd.jpg",
  "/assets/photos/hackathon-builders.jpg",
  "/assets/photos/workshop-design.jpg",
  "/assets/photos/panel-speakers.jpg",
  "/assets/photos/networking-mixer.jpg",
  "/assets/photos/summit-keynote.jpg",
  "/manifest.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.pathname.startsWith("/api/")) return;

  // Network-first with offline cache fallback for seamless venue check-in reliability
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && url.origin === self.location.origin) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match("/index.html")))
  );
});
