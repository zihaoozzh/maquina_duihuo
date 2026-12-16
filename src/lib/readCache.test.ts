import { describe, expect, it, vi } from "vitest";
import { fileKey, ReadCache } from "./readCache";

describe("ReadCache", () => {
  it("lee una sola vez para el mismo archivo", async () => {
    const cache = new ReadCache<string>();
    const load = vi.fn(async () => "lectura");
    const key = fileKey([{ name: "a.pdf", size: 10, lastModified: 1 }], "pdf");
    expect(await cache.getOrLoad(key, load)).toBe("lectura");
    expect(await cache.getOrLoad(key, load)).toBe("lectura");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("vuelve a leer si el archivo es otro", async () => {
    const cache = new ReadCache<string>();
    const load = vi.fn(async () => "x");
    await cache.getOrLoad(fileKey([{ name: "a.pdf", size: 10 }]), load);
    await cache.getOrLoad(fileKey([{ name: "b.pdf", size: 10 }]), load);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("no guarda un fallo (null): se puede reintentar", async () => {
    const cache = new ReadCache<string | null>();
    const load = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null).mockResolvedValueOnce("ok");
    expect(await cache.getOrLoad("k", load)).toBeNull();
    expect(await cache.getOrLoad("k", load)).toBe("ok");
    expect(load).toHaveBeenCalledTimes(2);
  });
});
