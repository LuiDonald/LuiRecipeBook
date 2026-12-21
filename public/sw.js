// Minimal service worker. Older Chrome on Android only offers "Install app"
// when a site has one with a fetch handler. It caches nothing: page loads go
// straight to the network, so the app always shows the latest deploy.

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  // Only page loads; everything else (scripts, images, Supabase) is untouched.
  if (event.request.mode === "navigate") {
    event.respondWith(fetch(event.request));
  }
});
