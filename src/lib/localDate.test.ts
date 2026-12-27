import { expect, it } from "vitest";
import { localDate } from "./localDate";

it("a las 00:30 ya es el día nuevo", () => {
  expect(localDate(new Date(2026, 11, 22, 0, 30))).toBe("2026-12-22");
  expect(localDate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
});
