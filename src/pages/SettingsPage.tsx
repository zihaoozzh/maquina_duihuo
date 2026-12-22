import { useEffect, useState } from "react";
import { signOut, useCloud } from "../lib/cloud";
import { syncNow, useSyncState } from "../lib/sync";
import { getLang, setLang, t } from "../lib/i18n";
import { exportAllToExcel } from "../lib/export";
import Row, { Group } from "../components/Row";
import PageTitle from "../components/PageTitle";
import { ask } from "../components/ConfirmDialog";
import { setReviewDraft } from "../lib/reviewDraft";
import MoreOptions from "../components/MoreOptions";
import { Link } from "react-router-dom";
import { setWorkerName, useWorkerName } from "../lib/worker";
import { useLiveQuery } from "dexie-react-hooks";
import { db } from "../lib/db";
import { isAdmin } from "../lib/sharedFormats";
import { deviceName } from "../lib/device";

declare const __VERSION_APP__: string; // vite.config.ts

export default function SettingsPage() {
  const { session, device } = useCloud();
  const sync = useSyncState();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // Cambios hechos en este móvil que todavía no están en la base de datos compartida
  const pending = useLiveQuery(
    async () => (await db.docs.where("dirty").equals(1).count()) + (await db.lines.where("dirty").equals(1).count()) + (await db.tombstones.count()),
    [],
  );
  // El catálogo llega solo desde Bohao; importarlo a mano solo hace falta si aún no hay ninguno (o en administración)
  const hasCatalog = (useLiveQuery(() => db.catalog.count(), []) ?? 1) > 0;
  const worker = useWorkerName();
  const [name, setName] = useState(worker);
  const [nameSaved, setNameSaved] = useState(false);
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    let alive = true;
    if (session && device.status === "ok") void isAdmin().then((a) => alive && setAdmin(a));
    else setAdmin(false);
    return () => {
      alive = false;
    };
  }, [session, device.status]);

  const lang = getLang();
  const status = sync.status === "syncing" ? t("Sincronizando…") : sync.status === "error" ? t("Sin conexión") : t("Todo guardado");
  return (
    <div className="space-y-4">
      <PageTitle>{t("Ajustes")}</PageTitle>
      {session && (
        <div className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4">
          <div className="grid h-[60px] w-[60px] shrink-0 place-items-center rounded-2xl bg-blue-700 text-xl font-bold text-white" aria-hidden="true">
            对货
          </div>
          <div className="min-w-0">
            <p className="text-base text-slate-600">{t("Conectado como")}</p>
            <p className="break-all text-lg font-bold text-slate-900">{session.user.email}</p>
            <p className={`text-base font-semibold ${sync.status === "error" ? "text-red-700" : "text-slate-600"}`}>{status}</p>
          </div>
        </div>
      )}
      {message && <p className="card text-base font-semibold text-red-700">{message}</p>}

      <Group>
        <Row icon="truck" title={t("Mis proveedores")} to="/mis-proveedores" />
        <Row icon="globe" title={t("Idioma")} value={lang === "es" ? "Español" : "中文"} onClick={() => setLang(lang === "es" ? "zh" : "es")} />
      </Group>
      {admin && (
        <Group>
          <Row icon="store" title={t("Tiendas")} subtitle={t("Quién puede usar la aplicación. Solo lo ves tú.")} to="/admin" />
        </Group>
      )}

      <MoreOptions>
        <form
          className="space-y-1"
          onSubmit={(e) => {
            e.preventDefault();
            setWorkerName(name);
            setNameSaved(true);
          }}
        >
          <label className="label" htmlFor="tu-nombre">
            {t("Tu nombre (para saber quién comprueba)")}
          </label>
          <div className="flex gap-2">
            <input id="tu-nombre" className="input" value={name} onChange={(e) => { setName(e.target.value); setNameSaved(false); }} />
            <button type="submit" className="btn-secondary shrink-0">
              {nameSaved ? t("Guardado") : t("Guardar")}
            </button>
          </div>
        </form>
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
          {t("Descargar copia (Excel)")}
        </button>
        {!hasCatalog && !admin && (
          <Link to="/productos" className="btn-secondary w-full">
            {t("Productos de la tienda")}
          </Link>
        )}
        <button type="button" className="btn-secondary w-full" onClick={() => syncNow()}>
          {t("Sincronizar ahora")}
        </button>
        <p className="text-base text-slate-600">
          {t("Este dispositivo")}: <b>{deviceName()}</b>
          <span className="block">
            {t("Sincronización")}:{" "}
            <b className={sync.status === "error" ? "text-red-700" : ""}>
              {sync.status === "syncing" ? t("sincronizando…") : sync.status === "error" ? `${t("error")}: ${t(sync.error)}` : sync.lastSync ? new Date(sync.lastSync).toLocaleTimeString() : "—"}
            </b>
          </span>
          {(pending ?? 0) > 0 && (
            <span className="block font-semibold text-amber-900">
              {t("Cambios sin subir")}: {pending}
            </span>
          )}
        </p>
      </MoreOptions>

      {session && (
        <button
          type="button"
          className="btn w-full bg-white font-bold text-red-700 ring-1 ring-slate-200"
          onClick={async () => {
            const waiting = (pending ?? 0) > 0 ? `\n${t("Hay cambios que todavía no se han subido. Se subirán cuando vuelvas a entrar.")}` : "";
            if (!(await ask({ text: t("¿Cerrar la sesión?"), detail: t("Para volver a entrar harán falta el email y la contraseña.") + waiting, yes: t("Sí, cerrar la sesión"), danger: true }))) return;
            setReviewDraft(null);
            void signOut();
          }}
        >
          {t("Cerrar sesión")}
        </button>
      )}

      <p className="text-center text-[15px] text-slate-600">
        {t("Versión de la app")}: <b>{__VERSION_APP__}</b>
      </p>
    </div>
  );
}
