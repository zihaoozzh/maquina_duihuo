/** Admin: cuentas con sus dispositivos. Subir/bajar el límite y quitar un dispositivo (móvil roto o cambiado). */
import { useEffect, useState } from "react";
import { listAccounts, removeDevice, setDeviceLimit, setPhotoAi, manyIps, usedSlots, type AdminAccount } from "../lib/adminAccounts";
import { t } from "../lib/i18n";
import Icon from "./Icon";

export default function AdminDevices() {
  const [accounts, setAccounts] = useState<AdminAccount[] | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);

  async function load() {
    try {
      setError("");
      setAccounts(await listAccounts());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function run(action: () => Promise<void>) {
    try {
      await action();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
        <p className="text-slate-500">…</p>
      ) : (
        <ul className="space-y-3">
          {shown.map((a) => {
            const used = usedSlots(a);
            return (
              <li key={a.userId} className="space-y-2 rounded-xl border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-semibold">{a.email || a.userId}</span>
                  <span className={`chip shrink-0 ${used >= a.limit ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>
                    {used} / {a.limit}
                  </span>
                </div>
                <div className="flex items-center gap-2 text-sm">
                  <span className="text-slate-500">{t("Dispositivos permitidos")}</span>
                  <button type="button" className="btn-secondary px-3 py-1" aria-label="−" disabled={a.limit <= 0} onClick={() => void run(() => setDeviceLimit(a.userId, a.limit - 1))}>
                    −
                  </button>
                  <b className="w-6 text-center">{a.limit}</b>
                  <button type="button" className="btn-secondary px-3 py-1" aria-label="+" onClick={() => void run(() => setDeviceLimit(a.userId, a.limit + 1))}>
                    +
                  </button>
                </div>
                {manyIps(a) && (
                  <p className="rounded-lg bg-amber-50 p-2 text-xs font-semibold text-amber-800">
                    {t("Aviso: la cuenta se ha usado desde muchas IPs distintas en 24 h")} ({a.ips24h}). {t("Puede estar compartida; solo es un aviso.")}
                  </p>
                )}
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
                        <span className="text-violet-800">{t("Lecturas al mes")}</span>
                        <button type="button" className="btn-secondary px-3 py-1" aria-label="−50" disabled={a.photoAi.limit <= 0} onClick={() => void run(() => setPhotoAi(a.userId, true, a.photoAi!.limit - 50))}>
                          −
                        </button>
                        <b className="w-10 text-center">{a.photoAi.limit}</b>
                        <button type="button" className="btn-secondary px-3 py-1" aria-label="+50" onClick={() => void run(() => setPhotoAi(a.userId, true, a.photoAi!.limit + 50))}>
                          +
                        </button>
                      </div>
                    )}
                    <p className="text-xs text-violet-800">
                      {t("Usadas este mes")}: <b>{a.photoAi.used}</b>
                      {a.photoAi.enabled ? ` / ${a.photoAi.limit}` : ""}
                    </p>
                  </div>
                )}
                {a.devices.length === 0 ? (
                  <p className="text-xs text-slate-500">{t("Ningún dispositivo todavía.")}</p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {a.devices.map((d) => (
                      <li key={d.id} className="flex items-center gap-2 py-1.5">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate">
                            {d.kind === "agente" && !/bohao/i.test(d.name) ? `${t("Agente Bohao")} · ` : ""}
                            {d.name || t("Sin nombre")}
                          </span>
                          <span className="block text-xs text-slate-500">
                            {t("Última vez")}: {new Date(d.seen).toLocaleString()}
                            {d.ip ? ` · IP ${d.ip}` : ""}
                          </span>
                        </span>
                        {confirm === d.id ? (
                          <span className="flex shrink-0 gap-2">
                            <button type="button" className="font-semibold text-red-700" onClick={() => void run(() => removeDevice(d.id)).then(() => setConfirm(null))}>
                              {t("Sí, quitar")}
                            </button>
                            <button type="button" className="text-slate-500" onClick={() => setConfirm(null)}>
                              {t("Cancelar")}
                            </button>
                          </span>
                        ) : (
                          <button type="button" className="shrink-0 font-semibold text-[var(--brand)]" onClick={() => setConfirm(d.id)}>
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
