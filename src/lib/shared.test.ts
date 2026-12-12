import { afterEach, describe, expect, it } from "vitest";
import { takeSharedFile } from "./shared";
import shareTargetCode from "../../public/share-target.js?raw";

/** Caché en memoria, como la del navegador (solo lo que se usa) */
function fakeCaches() {
  const store = new Map<string, Map<string, Response>>();
  return {
    store,
    async open(name: string) {
      const c = store.get(name) ?? new Map<string, Response>();
      store.set(name, c);
      return {
        put: async (k: string, r: Response) => void c.set(k, r),
        match: async (k: string) => c.get(k)?.clone(),
        delete: async (k: string) => c.delete(k),
      };
    },
  };
}

/** Carga public/share-target.js igual que lo haría el service worker */
function loadShareTarget(caches: ReturnType<typeof fakeCaches>) {
  const code = shareTargetCode;
  const module = { exports: {} as Record<string, unknown> };
  new Function("module", "self", "caches", code)(module, undefined, caches);
  return module.exports as {
    isShareRequest: (r: Request, scope: string) => boolean;
    handleShare: (r: Request, scope: string) => Promise<Response>;
  };
}

const SCOPE = "https://tienda.example/maquina_duihuo/";

function shareRequest(file?: File) {
  const form = new FormData();
  if (file) form.append("file", file);
  return new Request(`${SCOPE}compartir`, { method: "POST", body: form });
}

afterEach(() => {
  delete (globalThis as { caches?: unknown }).caches;
});

describe("Compartir → 对货 (service worker)", () => {
  it("solo atiende el POST a «compartir»", () => {
    const { isShareRequest } = loadShareTarget(fakeCaches());
    expect(isShareRequest(shareRequest(), SCOPE)).toBe(true);
    expect(isShareRequest(new Request(`${SCOPE}compartir`), SCOPE)).toBe(false);
    expect(isShareRequest(new Request(`${SCOPE}otra`, { method: "POST" }), SCOPE)).toBe(false);
  });

  it("guarda el Excel compartido y abre la pantalla de subir albarán, que lo recoge una sola vez", async () => {
    const caches = fakeCaches();
    const { handleShare } = loadShareTarget(caches);
    const excel = new File(["datos"], "送货单 12月.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
    const res = await handleShare(shareRequest(excel), SCOPE);
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe(`${SCOPE}#/subir?compartido=1`);

    (globalThis as { caches?: unknown }).caches = caches;
    const got = await takeSharedFile();
    expect(got?.name).toBe("送货单 12月.xlsx");
    expect(got?.type).toBe(excel.type);
    expect(await got?.text()).toBe("datos");
    expect(await takeSharedFile()).toBeNull(); // no se importa dos veces
  });

  it("sin archivo abre la pantalla igualmente", async () => {
    const { handleShare } = loadShareTarget(fakeCaches());
    const res = await handleShare(shareRequest(), SCOPE);
    expect(res.headers.get("Location")).toBe(`${SCOPE}#/subir?compartido=0`);
  });
});
