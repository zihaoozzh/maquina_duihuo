import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { signIn, signOut, useCloud } from "../lib/cloud";
import { syncNow, useSyncState } from "../lib/sync";
import { t } from "../lib/i18n";
import { exportAllToExcel } from "../lib/export";
import Icon from "../components/Icon";
import MoreOptions from "../components/MoreOptions";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import { setWorkerName, useWorkerName } from "../lib/worker";
import { aiSettingOn, setAiSetting } from "../lib/ai";
import { isAdmin, setSharedSetting, sharedSettingOn } from "../lib/sharedFormats";
import { deviceName } from "../lib/device";

export default function SettingsPage() {
  const { config, session, device } = useCloud();
  const sync = useSyncState();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const worker = useWorkerName();
  // Cambios hechos en este móvil que todavía no están en la base de datos compartida
  const pending = useLiveQuery(
    async () => (await db.docs.where("dirty").equals(1).count()) + (await db.lines.where("dirty").equals(1).count()) + (await db.tombstones.count()),
    [],
  );
  const [ai, setAi] = useState(aiSettingOn());
  const [shared, setShared] = useState(sharedSettingOn());
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    let alive = true;
    if (session && device.status === "ok") void isAdmin().then((a) => alive && setAdmin(a));
    else setAdmin(false);
    return () => {
      alive = false;
    };
  }, [session, device.status]);

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await signIn(email, password);
      setPassword("");
    } catch (err) {
      setMessage(`${t("No se pudo iniciar sesión.")} ${err instanceof Error ? t(err.message) : ""}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="card space-y-2">
        <label className="label flex items-center gap-1.5">
          <Icon name="user" className="h-4 w-4" /> {t("Tu nombre (para saber quién comprueba la mercancía)")}
        </label>
        <input className="input" defaultValue={worker} onBlur={(e) => setWorkerName(e.target.value)} />
      </div>

      <div className="card space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Icon name="cloud" className="text-[var(--brand)]" /> {t("Base de datos compartida")}
        </h2>
        <p className="text-sm text-slate-600">
          {t("Con ella todos los móviles de la tienda ven los mismos albaranes.")}
        </p>

        {!session && (
          <form className="space-y-2" onSubmit={login}>
            <p className="text-sm">
              {t("Inicia sesión con la cuenta de la tienda")} · <span className="font-mono text-xs text-slate-500">{new URL(config.url).host}</span>
            </p>
            <input className="input" type="email" autoComplete="username" placeholder={t("Email")} value={email} onChange={(e) => setEmail(e.target.value)} />
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              placeholder={t("Contraseña")}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button className="btn-primary w-full" disabled={busy} type="submit">
              {t("Entrar")}
            </button>
          </form>
        )}

        {session && (
          <div className="space-y-3">
            <p className="flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
              <Icon name="check" className="h-4 w-4" /> {t("Conectado como")} <b className="truncate">{session.user.email}</b>
            </p>
            <p className="text-sm text-slate-600">
              {t("Este dispositivo")}: <b>{deviceName()}</b>
              {device.limit != null && (
                <>
                  {" "}
                  · {t("Dispositivos incluidos en esta cuenta")}: <b>{device.limit}</b>
                </>
              )}
            </p>
            <p className="text-sm">
              {t("Sincronización")}:{" "}
              <b className={sync.status === "error" ? "text-red-700" : ""}>
                {sync.status === "syncing" ? t("sincronizando…") : sync.status === "error" ? `${t("error")}: ${t(sync.error)}` : sync.lastSync ? new Date(sync.lastSync).toLocaleTimeString() : "—"}
              </b>
            </p>
            {(pending ?? 0) > 0 && (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900">
                {t("Cambios sin subir")}: {pending}
              </p>
            )}
            <button type="button" className="btn-secondary w-full" onClick={() => syncNow()}>
              <Icon name="refresh" /> {t("Sincronizar ahora")}
            </button>
            <button type="button" className="w-full text-sm text-slate-500 underline" onClick={() => signOut()}>
              {t("Cerrar sesión")}
            </button>
          </div>
        )}
        {message && <p className="text-sm font-semibold text-red-700">{message}</p>}
      </div>

      <MoreOptions title="Opciones avanzadas">
        <Link to="/proveedores" className="btn-secondary w-full">
          {t("Proveedores")}
        </Link>
        <div className="card space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <Icon name="sparkle" className="text-violet-600" /> {t("Leer albaranes con IA")}
            </h2>
            <button
              type="button"
              role="switch"
              aria-checked={ai}
              aria-label={t("Leer albaranes con IA")}
              className={`relative h-8 w-14 shrink-0 rounded-full transition ${ai ? "bg-[var(--brand)]" : "bg-slate-300"}`}
              onClick={() => {
                setAiSetting(!ai);
                setAi(!ai);
              }}
            >
              <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${ai ? "left-7" : "left-1"}`} />
            </button>
          </div>
          <p className="text-sm text-slate-600">
            {t("Solo con proveedores nuevos, fotos y PDF escaneados: se envían unas filas del albarán (o la foto) a la IA (OpenAI) para reconocer los productos. Lo aprendido se recuerda en todos los móviles.")}
          </p>
          {!session && <p className="text-xs text-slate-500">{t("Necesita la base de datos compartida (sesión iniciada).")}</p>}
        </div>

        <div className="card space-y-3">
          <div className="flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <Icon name="globe" className="text-sky-600" /> {t("Catálogo común de proveedores")}
            </h2>
            <button
              type="button"
              role="switch"
              aria-checked={shared}
              aria-label={t("Catálogo común de proveedores")}
              className={`relative h-8 w-14 shrink-0 rounded-full transition ${shared ? "bg-[var(--brand)]" : "bg-slate-300"}`}
              onClick={() => {
                setSharedSetting(!shared);
                setShared(!shared);
              }}
            >
              <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${shared ? "left-7" : "left-1"}`} />
            </button>
          </div>
          <p className="text-sm text-slate-600">
            {t("Si otra tienda ya ha importado un proveedor, su formato (qué columna es cada dato y si lleva IVA) se usa aquí sin IA, y el tuyo ayuda a las demás. Nunca se comparten precios, artículos ni albaranes.")}
          </p>
        </div>

        {admin && (
          <Link to="/admin" className="card flex items-center gap-3 transition active:scale-[0.99]">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-blue-50 text-[var(--brand)]">
              <Icon name="shield" className="h-6 w-6" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-lg font-bold">{t("Administración")}</span>
              <span className="block text-sm text-slate-500">{t("Catálogo común de proveedores, cuentas y dispositivos")}</span>
            </span>
            <Icon name="chevron" className="text-slate-400" />
          </Link>
        )}

        <div className="card space-y-3">
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <Icon name="download" className="text-[var(--brand)]" /> {t("Copia de seguridad")}
          </h2>
          <p className="text-sm text-slate-600">{t("Descarga en un Excel todos los albaranes, sus líneas y los productos de la caja.")}</p>
          <button
            type="button"
            className="btn-secondary w-full"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setMessage("");
              try {
                await exportAllToExcel();
              } catch (e) {
                console.error(e);
                setMessage(`${t("No se pudo exportar.")} ${e instanceof Error ? e.message : ""}`);
              } finally {
                setBusy(false);
              }
            }}
          >
            <Icon name="download" /> {t("Descargar copia (Excel)")}
          </button>
        </div>
      </MoreOptions>
    </div>
  );
}
