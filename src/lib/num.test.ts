import { describe, expect, it } from "vitest";
import { friendlyDate } from "./num";
import { setLang } from "./i18n";

describe("friendlyDate", () => {
  it("dice hoy y ayer, y si no la fecha", () => {
    (globalThis as { document?: unknown }).document ??= { documentElement: {} };
    setLang("es");
    const now = new Date(2026, 0, 1, 9);
    expect(friendlyDate("2026-01-01", now)).toBe("Hoy");
    expect(friendlyDate("2025-12-31", now)).toBe("Ayer");
    expect(friendlyDate("2025-12-30", now)).toBe("30/12/2025");
  });
});
