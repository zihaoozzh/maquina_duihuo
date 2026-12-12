/**
 * «Compartir → 对货» (Android): cuando otra app (por ejemplo Weixin) comparte un archivo con la app
 * instalada, el móvil abre la app enviando el archivo a la dirección «compartir». Este trozo del
 * service worker (el programa que la app tiene funcionando por detrás) recoge el archivo, lo guarda
 * un momento y abre la pantalla de subir albarán, que lo lee sola.
 * Lo carga el service worker generado por vite-plugin-pwa (workbox.importScripts en vite.config.ts).
 */
/* global self, caches */
const SHARE_CACHE = "shared-files";
const SHARE_KEY = "shared-file";

/** ¿Es la petición que manda el móvil al compartir? */
function isShareRequest(request, scope) {
  if (request.method !== "POST") return false;
  const url = new URL(request.url);
  return url.pathname === new URL("compartir", scope).pathname;
}

/** Guarda el primer archivo compartido y devuelve la redirección a la pantalla de subir albarán. */
async function handleShare(request, scope) {
  let file = null;
  try {
    const form = await request.formData();
    file = form.getAll("file").find((f) => f && typeof f === "object" && "size" in f && f.size > 0) ?? null;
  } catch {
    /* petición sin archivo: se abre la pantalla igualmente */
  }
  if (file) {
    const cache = await caches.open(SHARE_CACHE);
    await cache.put(
      SHARE_KEY,
      new Response(file, {
        headers: {
          "Content-Type": file.type || "application/octet-stream",
          "X-File-Name": encodeURIComponent(file.name || "archivo"),
        },
      }),
    );
  }
  // 303: el navegador abre la dirección nueva con GET
  return Response.redirect(new URL(`#/subir?compartido=${file ? 1 : 0}`, scope).href, 303);
}

if (typeof self !== "undefined" && self.addEventListener && self.registration) {
  self.addEventListener("fetch", (event) => {
    if (isShareRequest(event.request, self.registration.scope)) event.respondWith(handleShare(event.request, self.registration.scope));
  });
}

// Para las pruebas automáticas (en el service worker no existe «module»)
if (typeof module !== "undefined") module.exports = { isShareRequest, handleShare, SHARE_CACHE, SHARE_KEY };
