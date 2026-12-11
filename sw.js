const CACHE_NAME = "protocolo-miragem-v3";

const CORE_ASSETS = [
  "./",
  "./index.html",
  "./ficha.html",
  "./style.css",
  "./style2.css",
  "./mobile.css",
  "./script.js",
  "./regras.js",
  "./manifest.json",
  "./heptagrama.png",
  "./HEPTAGRAMA_DE_ATRIBUTOS.png",
  "./fundo.png",
  "./og2.png",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-512-maskable.png",
];

const FIREBASE_SDK_HOST = "www.gstatic.com";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  // Só fazemos cache de pedidos GET
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Nunca intercetar rotas de autenticação Firebase nem APIs dinâmicas do Firestore/Google
  if (
    url.pathname.includes("/__/auth/") ||
    url.hostname.includes("googleapis.com") ||
    url.hostname.includes("accounts.google.com") ||
    url.hostname.includes("firebaseapp.com")
  ) {
    return;
  }

  // SDK estático do Firebase (versionado em gstatic.com): Cache-First para funcionar offline
  if (
    url.hostname === FIREBASE_SDK_HOST &&
    url.pathname.startsWith("/firebasejs/")
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      }),
    );
    return;
  }

  // Ignorar outros domínios externos
  if (url.origin !== self.location.origin) return;

  // Imagens locais: Cache-First com atualização em falta
  if (/\.(png|jpg|jpeg|webp|svg|ico)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(request, { ignoreSearch: true }).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        });
      }),
    );
    return;
  }

  // HTML, CSS, JS e manifest: Network-First (sempre atualizado quando online, funciona offline)
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request, { ignoreSearch: true })),
  );
});
