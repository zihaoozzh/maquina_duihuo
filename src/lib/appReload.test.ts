import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { holdReload, releaseReload, reloadWhenFree, setReloadForTest } from "./appReload";

const reload = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  reload.mockReset();
  setReloadForTest(reload);
});
afterEach(() => void vi.useRealTimers());

it("sin nada a medias, la versión nueva se carga enseguida y una sola vez", () => {
  reloadWhenFree();
  vi.runAllTimers();
  releaseReload("x");
  vi.runAllTimers();
  expect(reload).toHaveBeenCalledTimes(1);
});

it("con trabajo a medias espera a que se termine todo", () => {
  holdReload("a");
  holdReload("b");
  reloadWhenFree();
  vi.runAllTimers();
  releaseReload("a");
  vi.runAllTimers();
  expect(reload).not.toHaveBeenCalled();
  releaseReload("b");
  vi.runAllTimers();
  expect(reload).toHaveBeenCalledTimes(1);
});

it("si se empieza otra cosa justo después, sigue esperando", () => {
  holdReload("a");
  reloadWhenFree();
  releaseReload("a");
  holdReload("b");
  vi.runAllTimers();
  expect(reload).not.toHaveBeenCalled();
});

it("terminar un trabajo sin versión nueva no recarga", () => {
  holdReload("a");
  releaseReload("a");
  vi.runAllTimers();
  expect(reload).not.toHaveBeenCalled();
});
