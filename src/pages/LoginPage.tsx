/** Lo primero al abrir la app: iniciar sesión con la cuenta de la tienda. Pantalla completa, sin menús. */
import { useState } from "react";
import { signIn } from "../lib/cloud";
import { loginErrorMessage } from "../lib/authSession";
import { t } from "../lib/i18n";
import LangSwitch from "../components/LangSwitch";

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function login(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await signIn(email, password);
    } catch (err) {
      console.error(err);
      setError(loginErrorMessage(err, typeof navigator === "undefined" || navigator.onLine !== false));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-7 px-5 py-8">
      <div className="space-y-2 text-center">
        <div className="mx-auto grid h-[88px] w-[88px] place-items-center rounded-3xl bg-blue-700 text-4xl font-bold leading-none text-white" aria-hidden="true">
          对货
        </div>
        <h1 className="pt-2 text-[26px] font-extrabold text-slate-900">{t("Inicia sesión")}</h1>
        <p className="text-lg text-slate-600">{t("Con tu cuenta de la tienda")}</p>
      </div>
      <form className="space-y-5" onSubmit={login}>
        <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex min-h-[60px] items-center gap-3 px-4">
            <label className="w-28 shrink-0 text-lg font-semibold text-slate-900" htmlFor="login-email">
              {t("Email")}
            </label>
            <input
              id="login-email"
              className="min-h-14 min-w-0 flex-1 bg-transparent text-lg outline-none"
              type="email"
              autoComplete="email"
              autoCapitalize="none"
              inputMode="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="flex min-h-[60px] items-center gap-3 px-4">
            <label className="w-28 shrink-0 text-lg font-semibold text-slate-900" htmlFor="login-password">
              {t("Contraseña")}
            </label>
            <input
              id="login-password"
              className="min-h-14 min-w-0 flex-1 bg-transparent text-lg outline-none"
              type={show ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="button" className="min-h-12 shrink-0 px-2 text-base font-semibold text-blue-700" aria-pressed={show} onClick={() => setShow(!show)}>
              {show ? t("Ocultar") : t("Ver")}
            </button>
          </div>
        </div>
        {error && (
          <p role="alert" className="rounded-2xl bg-red-50 p-4 text-base font-semibold text-red-700">
            {t(error)}
            <span className="mt-1 block font-normal">{t("Si no recuerdas la contraseña, pídela a quien te dio la aplicación.")}</span>
          </p>
        )}
        <button className="btn-primary min-h-[60px] w-full" type="submit" disabled={busy || !email.trim() || !password}>
          {busy ? t("Entrando…") : t("Entrar")}
        </button>
      </form>
      <div className="flex justify-center">
        <LangSwitch />
      </div>
    </div>
  );
}
