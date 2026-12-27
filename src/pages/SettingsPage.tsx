import { useEffect, useState } from "react";
import { signOut, useCloud } from "../lib/cloud";
import { syncNow, useSyncState } from "../lib/sync";
import { getLang, setLang, t, type Lang } from "../lib/i18n";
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
import { setTextSize, setVoice, useTextSize, useVoice, type TextSize } from "../lib/prefs";
import { getPriceRule, setPriceRule, type PriceRule } from "../lib/priceRule";
import { canSpeak, say } from "../lib/voice";
import { syncStatusKey } from "../lib/syncStatus";

declare const __VERSION_APP__: string; // vite.config.ts

const SIZES: { id: TextSize; label: string; sample: string }[] = [
  { id: "normal", label: "Normal", sample: "text-[18px]" },
  { id: "grande", label: "Grande", sample: "text-[23px]" },
  { id: "enorme", label: "Muy grande", sample: "text-[28px]" },
];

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
  const size = useTextSize();
  const voice = useVoice();
  const priceRule = useLiveQuery(getPriceRule, []) ?? "papel";
  const status = t(syncStatusKey(sync, pending ?? 0));
  return (
    <div className="space-y-4">
      <PageTitle>{t("Ajustes")}</PageTitle>
      {message && <p className="card text-base font-semibold text-red-700">{message}</p>}

      <section className="card space-y-3">
        <h2 className="flex items-center gap-3 text-lg font-semibold text-slate-900">
          {t("Tamaño de la letra")}
        </h2>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t("Tamaño de la letra")}>
          {SIZES.map((s) => (
            <button
              key={s.id}
              type="button"
              role="radio"
              aria-checked={size === s.id}
              className={`flex min-h-20 flex-col items-center justify-end gap-1 rounded-2xl px-1 py-2 leading-tight ${size === s.id ? chosen : notChosen}`}
              onClick={() => setTextSize(s.id)}
            >
              <span className={`${s.sample} font-bold leading-none`} aria-hidden="true">{lang === "zh" ? "字" : "A"}</span>
              <span className="text-[15px]">{t(s.label)}</span>
            </button>
          ))}
        </div>
      </section>

      {canSpeak() && (
        <Choice
          title={t("Voz")}
          options={[
            { id: "si", label: t("Con voz") },
            { id: "no", label: t("Sin voz") },
          ]}
          value={voice ? "si" : "no"}
          onPick={(v) => {
            setVoice(v === "si");
            say(v === "si" ? t("Voz activada") : "", true);
          }}
        />
      )}
      <Choice
        title="Idioma · 语言"
        options={[
          { id: "es", label: "Español" },
          { id: "zh", label: "中文" },
        ]}
        value={lang}
        onPick={(v) => setLang(v as Lang)}
      />
      {admin && (
        <Group>
          <Row icon="store" title={t("Tiendas")} subtitle={t("Quién puede usar la aplicación. Solo lo ves tú.")} to="/admin" />
        </Group>
      )}

      <MoreOptions>
        <div className="space-y-2">
          <Choice
            title={t("Precio de compra")}
            options={[
              { id: "papel", label: t("Como en el papel") },
              { id: "con_iva", label: t("Con IVA") },
            ]}
            value={priceRule}
            onPick={(v) => void setPriceRule(v as PriceRule)}
          />
          <p className="px-1 text-base text-slate-600">{t("Con IVA: si el albarán trae los precios sin IVA, se suma al guardar. Vale para los albaranes nuevos y para todos los móviles de la tienda.")}</p>
        </div>
        <Link to="/mis-proveedores" className="btn-secondary w-full">
          {t("Mis proveedores")}
        </Link>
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
          {session && (
            <span className="block break-all">
              {t("Conectado como")}: <b>{session.user.email}</b>
            </span>
          )}
          {t("Este dispositivo")}: <b>{deviceName()}</b>
          <span className="block">
            {t("Sincronización")}:{" "}
            <b className={sync.status === "error" ? "text-red-700" : ""}>
              {[status, sync.status === "error" && status !== t("Sin conexión") ? t(sync.error) : "", sync.lastSync ? new Date(sync.lastSync).toLocaleTimeString() : ""].filter(Boolean).join(" · ")}
            </b>
          </span>
          {(pending ?? 0) > 0 && (
            <span className="block font-semibold text-amber-900">
              {t("Cambios sin subir")}: {pending}
            </span>
          )}
        </p>
        {session && (
          <button
            type="button"
            className="btn-danger w-full"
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
      </MoreOptions>
    </div>
  );
}

const chosen = "bg-blue-700 font-bold text-white";
const notChosen = "bg-slate-100 font-semibold text-slate-700";

/** Dos opciones a la vista, con la elegida marcada: se ve lo que hay sin tener que abrir ni adivinar nada */
function Choice({ title, options, value, onPick }: { title: string; options: { id: string; label: string }[]; value: string; onPick: (id: string) => void }) {
  return (
    <section className="card space-y-3">
      <h2 className="flex items-center gap-3 text-lg font-semibold text-slate-900">
        {title}
      </h2>
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label={title}>
        {options.map((o) => (
          <button key={o.id} type="button" role="radio" aria-checked={value === o.id} className={`min-h-14 rounded-2xl px-2 py-2 text-xl ${value === o.id ? chosen : notChosen}`} onClick={() => onPick(o.id)}>
            {o.label}
          </button>
        ))}
      </div>
    </section>
  );
}
