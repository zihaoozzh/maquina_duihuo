/** Admin: cuentas con sus dispositivos. Subir/bajar el límite y quitar un dispositivo (móvil roto o cambiado). */
import { useEffect, useState } from "react";
import { listAccounts, removeDevice, setDeviceLimit, setPhotoAi, usedSlots, type AdminAccount } from "../lib/adminAccounts";
import { t } from "../lib/i18n";
import Icon from "./Icon";

export default function AdminDevices() {
  const [accounts, setAccounts] = useState<AdminAccount[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  // Valores pendientes de guardar (así un toque sin querer no cambia nada)
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [draftAi, setDraftAi] = useState<Record<string, number>>({});

  async function load() {
    try {
      setError("");
      setAccounts(await listAccounts());
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function run(action: () => Promise<void>) {
    try {
      await action();
      await load();
      return true;
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
      return false;
    }
  }

  const q = filter.trim().toLowerCase();
  const shown = (accounts ?? []).filter((a) => !q || a.email.toLowerCase().includes(q));

  return (
    <section className="card space-y-3">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <Icon name="user" className="text-[var(--brand)]" /> {t("Cuentas y dispositivos")}
      </h2>
      <p className="text-sm text-slate-600">
        {t("Cada cuenta solo funciona en los dispositivos permitidos. Para cambiar de móvil: quita el viejo y el nuevo entra solo al abrir la app. El agente Bohao no cuenta.")}
      </p>
      <input className="input" placeholder={t("Buscar email")} value={filter} onChange={(e) => setFilter(e.target.value)} />
      {error && <p className="text-sm font-semibold text-red-700">{t(error)}</p>}
      {accounts === null ? (
        <p className="text-slate-600">…</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((a) => {
            const used = usedSlots(a);
            const limit = draft[a.userId] ?? a.limit;
            const aiLimit = draftAi[a.userId] ?? a.photoAi?.limit ?? 0;
            return (
              <li key={a.userId} className="space-y-2 rounded-2xl border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-semibold">{a.email || a.userId}</span>
                  <span className={`chip shrink-0 ${used >= a.limit ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>
                    {used} / {a.limit}
                  </span>
                </div>
                <p className="text-base font-bold">{t("Lo que incluye la suscripción de esta tienda")}</p>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="w-full text-slate-600">{t("Dispositivos permitidos")}</span>
                  <button type="button" className="btn-secondary px-4" aria-label="−" disabled={limit <= 0} onClick={() => setDraft({ ...draft, [a.userId]: limit - 1 })}>
                    −
                  </button>
                  <b className="w-6 text-center">{limit}</b>
                  <button type="button" className="btn-secondary px-4" aria-label="+" onClick={() => setDraft({ ...draft, [a.userId]: limit + 1 })}>
                    +
                  </button>
                  {limit !== a.limit && (
                    <button
                      type="button"
                      className="btn-primary px-4"
                      onClick={() =>
                        void run(() => setDeviceLimit(a.userId, limit)).then((ok) => {
                          if (ok) setDraft(({ [a.userId]: _x, ...rest }) => (void _x, rest));
                        })
                      }
                    >
                      {t("Guardar cambios")}
                    </button>
                  )}
                </div>
                {a.photoAi && (
                  <div className="space-y-1.5 rounded-lg bg-violet-50 p-2 text-sm">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-semibold text-violet-900">
                        <Icon name="sparkle" className="h-4 w-4" /> {t("IA para fotos")}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={a.photoAi.enabled}
                        aria-label={t("IA para fotos")}
                        className={`relative h-7 w-12 shrink-0 rounded-full transition ${a.photoAi.enabled ? "bg-violet-600" : "bg-slate-300"}`}
                        onClick={() => void run(() => setPhotoAi(a.userId, !a.photoAi!.enabled, a.photoAi!.limit))}
                      >
                        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${a.photoAi.enabled ? "left-6" : "left-1"}`} />
                      </button>
                    </div>
                    {a.photoAi.enabled && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-full text-violet-800">{t("Lecturas al mes")}</span>
                        <button type="button" className="btn-secondary px-4" aria-label="−50" disabled={aiLimit <= 0} onClick={() => setDraftAi({ ...draftAi, [a.userId]: Math.max(0, aiLimit - 50) })}>
                          −
                        </button>
                        <b className="w-10 text-center">{aiLimit}</b>
                        <button type="button" className="btn-secondary px-4" aria-label="+50" onClick={() => setDraftAi({ ...draftAi, [a.userId]: aiLimit + 50 })}>
                          +
                        </button>
                        {aiLimit !== a.photoAi.limit && (
                          <button
                            type="button"
                            className="btn-primary px-4"
                            onClick={() =>
                              void run(() => setPhotoAi(a.userId, true, aiLimit)).then((ok) => {
                                if (ok) setDraftAi(({ [a.userId]: _x, ...rest }) => (void _x, rest));
                              })
                            }
                          >
                            {t("Guardar cambios")}
                          </button>
                        )}
                      </div>
                    )}
                    <p className="text-sm text-violet-800">
                      {t("Usadas este mes")}: <b>{a.photoAi.used}</b>
                      {a.photoAi.enabled ? ` / ${a.photoAi.limit}` : ""}
                    </p>
                  </div>
                )}
                {a.devices.length === 0 ? (
                  <p className="text-sm text-slate-600">{t("Ningún dispositivo todavía.")}</p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {a.devices.map((d) => (
                      <li key={d.id} className="flex items-center gap-2 py-1.5">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">
                            {d.kind === "agente" && !/bohao/i.test(d.name) ? `${t("Agente Bohao")} · ` : ""}
                            {d.name || t("Sin nombre")}
                          </span>
                          <span className="block text-sm text-slate-600">
                            {t("Última vez")}: {new Date(d.seen).toLocaleString()}
                          </span>
                        </span>
                        {confirm === d.id ? (
                          <span className="flex shrink-0 gap-1">
                            <button type="button" className="min-h-12 px-3 font-semibold text-red-700" onClick={() => void run(() => removeDevice(d.id)).then(() => setConfirm(null))}>
                              {t("Sí, quitar")}
                            </button>
                            <button type="button" className="min-h-12 px-3 text-slate-600" onClick={() => setConfirm(null)}>
                              {t("Cancelar")}
                            </button>
                          </span>
                        ) : (
                          <button type="button" className="min-h-12 shrink-0 px-3 font-semibold text-[var(--brand)]" onClick={() => setConfirm(d.id)}>
                            {t("Quitar")}
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
