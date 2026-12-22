import { useEffect, useState } from "react";
import { signOut, useCloud } from "../lib/cloud";
import { syncNow, useSyncState } from "../lib/sync";
import { getLang, setLang, t } from "../lib/i18n";
import { exportAllToExcel } from "../lib/export";
import Row, { Group } from "../components/Row";
import PageTitle from "../components/PageTitle";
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
            <p className="text-[15px] text-slate-600">{t("Conectado como")}</p>
            <p className="break-all text-lg font-bold text-slate-900">{session.user.email}</p>
            <p className={`text-[15px] font-semibold ${sync.status === "error" ? "text-red-700" : "text-slate-600"}`}>{status}</p>
          </div>
        </div>
      )}
      {message && <p className="card text-base font-semibold text-red-700">{message}</p>}

      <Group>
        <Row icon="truck" title={t("Mis proveedores")} to="/mis-proveedores" />
        <Row icon="box" title={t("Productos de la tienda")} to="/productos" />
        <Row
          icon="download"
          title={t("Copia de seguridad")}
          subtitle={t("Descargar copia (Excel)")}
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
        />
        {admin && <Row icon="shield" title={t("Administración")} subtitle={t("Catálogo común de proveedores, cuentas y dispositivos")} to="/admin" />}
      </Group>

      <Group>
        <Row icon="globe" title={t("Idioma")} value={lang === "es" ? "Español" : "中文"} onClick={() => setLang(lang === "es" ? "zh" : "es")} />
      </Group>

      {session && (
        <details className="rounded-2xl border border-slate-200 bg-white">
          <summary className="min-h-11 cursor-pointer list-none px-4 py-3 text-base font-semibold text-slate-700 [&::-webkit-details-marker]:hidden">{t("Detalles de la conexión")} ▾</summary>
          <div className="space-y-3 px-4 pb-4">
            <p className="text-[15px] text-slate-600">
              {t("Este dispositivo")}: <b>{deviceName()}</b>
              {device.limit != null && (
                <>
                  {" "}
                  · {t("Dispositivos incluidos en esta cuenta")}: <b>{device.limit}</b>
                </>
              )}
            </p>
            <p className="text-[15px]">
              {t("Sincronización")}:{" "}
              <b className={sync.status === "error" ? "text-red-700" : ""}>
                {sync.status === "syncing" ? t("sincronizando…") : sync.status === "error" ? `${t("error")}: ${t(sync.error)}` : sync.lastSync ? new Date(sync.lastSync).toLocaleTimeString() : "—"}
              </b>
            </p>
            {(pending ?? 0) > 0 && (
              <p className="rounded-2xl bg-amber-50 px-3 py-2 text-[15px] font-semibold text-amber-900">
                {t("Cambios sin subir")}: {pending}
              </p>
            )}
            <button type="button" className="btn-secondary w-full" onClick={() => syncNow()}>
              {t("Sincronizar ahora")}
            </button>
          </div>
        </details>
      )}

      {session && (
        <button
          type="button"
          className="btn w-full bg-white text-[17px] font-bold text-[#b91c1c] ring-1 ring-slate-200"
          onClick={() => {
            if ((pending ?? 0) > 0 && !window.confirm(t("Hay cambios que todavía no se han subido. Si sales ahora, se subirán cuando vuelvas a entrar. ¿Salir?"))) return;
            void signOut();
          }}
        >
          {t("Salir")}
        </button>
      )}

      <p className="text-center text-[15px] text-slate-600">
        {t("Versión de la app")}: <b>{__VERSION_APP__}</b>
      </p>
    </div>
  );
}
