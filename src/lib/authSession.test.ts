import { describe, expect, it } from "vitest";
import { loginErrorMessage, readStoredSession } from "./authSession";

describe("sesión guardada", () => {
  const ok = { access_token: "a", refresh_token: "r", user: { id: "u1", email: "t@x.es" } };
  it("lee la sesión que guarda Supabase", () => {
    expect(readStoredSession(JSON.stringify(ok))?.user.id).toBe("u1");
    expect(readStoredSession(JSON.stringify({ currentSession: ok }))?.user.id).toBe("u1");
  });
  it("sin nada guardado, sin usuario o corrupta: no hay sesión", () => {
    expect(readStoredSession(null)).toBeNull();
    expect(readStoredSession("")).toBeNull();
    expect(readStoredSession("{no es json")).toBeNull();
    expect(readStoredSession(JSON.stringify({ access_token: "a", refresh_token: "r" }))).toBeNull();
  });
});

describe("errores al entrar", () => {
  it("contraseña mal", () => {
    expect(loginErrorMessage(new Error("Invalid login credentials"), true)).toBe("Email o contraseña incorrectos");
  });
  it("sin internet", () => {
    expect(loginErrorMessage(new TypeError("Failed to fetch"), true)).toMatch(/Sin conexión/);
    expect(loginErrorMessage(new Error("x"), false)).toMatch(/Sin conexión/);
  });
  it("otro error: texto genérico, no técnico", () => {
    expect(loginErrorMessage(new Error("boom 500"), true)).toBe("No se ha podido entrar. Inténtalo de nuevo");
  });
});
