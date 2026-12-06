/**
 * Archivo compartido desde otra app (Weixin → Compartir → 对货). El service worker
 * (public/share-target.js) lo deja en la caché «shared-files»; aquí se recoge una sola vez.
 */
export const SHARE_CACHE = "shared-files";
export const SHARE_KEY = "shared-file";

/** Devuelve el archivo compartido (y lo borra para no importarlo dos veces), o null si no hay. */
export async function takeSharedFile(): Promise<File | null> {
  if (typeof caches === "undefined") return null;
  const cache = await caches.open(SHARE_CACHE);
  const res = await cache.match(SHARE_KEY);
  if (!res) return null;
  await cache.delete(SHARE_KEY);
  const blob = await res.blob();
  const name = decodeURIComponent(res.headers.get("X-File-Name") || "archivo");
  return new File([blob], name, { type: res.headers.get("Content-Type") || blob.type });
}
