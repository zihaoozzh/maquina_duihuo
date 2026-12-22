/** Lo primero al abrir la app: iniciar sesión con la cuenta de la tienda. Pantalla completa, sin menús. */
import { useRef, useState } from "react";
import { signIn } from "../lib/cloud";
import { loginErrorMessage, loginFieldError, WRONG_LOGIN } from "../lib/authSession";
import { getLang, setLang, t, type Lang } from "../lib/i18n";
import AppLogo from "../components/AppLogo";

const LANGS: { id: Lang; name: string; htmlLang: string }[] = [
  { id: "zh", name: "中文", htmlLang: "zh-CN" },
  { id: "es", name: "Español", htmlLang: "es" },
];

export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [badField, setBadField] = useState<"email" | "password" | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    // Se lee lo que hay escrito en las casillas: algunos móviles rellenan la contraseña guardada sin avisar a la página
    const mail = emailRef.current?.value ?? email;
    const pass = passwordRef.current?.value ?? password;
    setEmail(mail);
    setPassword(pass);
    const missing = loginFieldError(mail, pass);
    setBadField(missing?.field ?? null);
    setError(missing?.message ?? "");
    if (missing) {
      (missing.field === "email" ? emailRef : passwordRef).current?.focus();
      return;
    }
    setBusy(true);
    try {
      await signIn(mail, pass);
    } catch (err) {
      console.error(err);
      setError(loginErrorMessage(err, typeof navigator === "undefined" || navigator.onLine !== false));
    } finally {
      setBusy(false);
    }
  }

  const lang = getLang();
  const box = (bad: boolean) => `input min-h-[60px] ${bad ? "border-red-600" : "border-slate-400"}`;
  // Junto a su casilla: abajo lo taparía el teclado del móvil
  const fieldError = (
    <p role="alert" className="mt-1 text-lg font-semibold text-red-700">
      {t(error)}
    </p>
  );

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-6 px-5 py-6">
      <div className="grid grid-cols-2 gap-3" role="group" aria-label={t("Idioma")}>
        {LANGS.map((l) => (
          <button
            key={l.id}
            type="button"
            lang={l.htmlLang}
            aria-pressed={lang === l.id}
            className={`btn min-h-14 text-lg ring-inset ${lang === l.id ? "bg-blue-50 font-bold text-blue-800 ring-2 ring-blue-700" : "bg-white text-slate-700 ring-1 ring-slate-300"}`}
            onClick={() => setLang(l.id)}
          >
            {l.name}
          </button>
        ))}
      </div>
      <div className="space-y-4 text-center">
        <AppLogo />
        <h1 className="text-[26px] font-extrabold leading-tight text-slate-900">{t("Entra en tu tienda")}</h1>
      </div>
      <form className="space-y-5" onSubmit={login} noValidate>
        <div>
          <label className="mb-1 block text-lg font-semibold text-slate-900" htmlFor="login-email">
            {t("Email")}
          </label>
          <input
            ref={emailRef}
            id="login-email"
            name="email"
            className={box(badField === "email")}
            type="email"
            autoComplete="username"
            autoCapitalize="none"
            inputMode="email"
            aria-invalid={badField === "email"}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          {badField === "email" && fieldError}
        </div>
        <div>
          <label className="mb-1 block text-lg font-semibold text-slate-900" htmlFor="login-password">
            {t("Contraseña")}
          </label>
          <div className="relative">
            <input
              ref={passwordRef}
              id="login-password"
              name="password"
              className={`${box(badField === "password")} pr-28`}
              type={show ? "text" : "password"}
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              aria-invalid={badField === "password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="button" className="absolute inset-y-0 right-0 min-w-20 px-4 text-lg font-semibold text-blue-700" aria-pressed={show} onClick={() => setShow(!show)}>
              {show ? t("Ocultar") : t("Ver")}
            </button>
          </div>
          {badField === "password" && fieldError}
        </div>
        {error && !badField && (
          <div role="alert" className="rounded-2xl bg-red-50 p-4 text-lg text-red-800">
            <p className="font-semibold">{t(error)}</p>
            {error === WRONG_LOGIN && <p className="mt-1">{t("Revísala con «Ver» o pídela a quien te dio la aplicación.")}</p>}
          </div>
        )}
        <button className="btn-primary min-h-[60px] w-full text-xl" type="submit" disabled={busy}>
          {busy ? t("Entrando…") : t("Entrar")}
        </button>
      </form>
    </div>
  );
}
