self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", () => caches.keys().then((k) => Promise.all(k.map((n) => caches.delete(n)))).then(() => self.registration.unregister()));
