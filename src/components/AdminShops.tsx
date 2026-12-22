/** Admin: crear tiendas nuevas (cuentas), cambiar su contraseña, desactivarlas y ponerles nombre. */
import { useEffect, useState } from "react";
import { createShop, generatePassword, listShops, renameShop, setShopActive, setShopPassword, type AdminShop } from "../lib/adminShops";
import { t } from "../lib/i18n";
import Icon from "./Icon";

export default function AdminShops() {
  const [shops, setShops] = useState<AdminShop[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; kind: "password" | "name"; value: string } | null>(null);
  const [confirmOff, setConfirmOff] = useState<string | null>(null);

  async function load() {
    try {
      setShops(await listShops());
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function run(action: () => Promise<void>, ok = "") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      if (ok) setNotice(ok);
      await load();
      return true;
    } catch (e) {
      console.error(e);
      setError(t("No se ha podido guardar. Inténtalo de nuevo."));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function create() {
    const done = await run(() => createShop(name, email, password), `${t("Tienda creada")}: ${email.trim()} · ${password}`);
    if (done) {
      setName("");
      setEmail("");
      setPassword("");
    }
  }

  return (
    <section className="card space-y-3">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <Icon name="user" className="text-[var(--brand)]" /> {t("Tiendas")}
      </h2>
      <p className="text-sm text-slate-600">{t("Cada tienda es una cuenta (email y contraseña). Crea una nueva y pásale el email y la contraseña inicial.")}</p>

      <div className="space-y-2 rounded-2xl border border-slate-200 p-3">
        <p className="font-semibold">{t("Nueva tienda")}</p>
        <input className="input" placeholder={t("Nombre de la tienda")} value={name} onChange={(e) => setName(e.target.value)} />
        <input className="input" type="email" autoCapitalize="none" placeholder={t("Email de la tienda")} value={email} onChange={(e) => setEmail(e.target.value)} />
        <div className="flex gap-2">
          <input className="input min-w-0 flex-1" placeholder={t("Contraseña inicial (mínimo 8)")} value={password} onChange={(e) => setPassword(e.target.value)} />
          <button type="button" className="btn-secondary shrink-0" onClick={() => setPassword(generatePassword())}>
            {t("Generar")}
          </button>
        </div>
        <button type="button" className="btn-primary w-full" disabled={busy || !name.trim() || !email.trim() || password.length < 8} onClick={() => void create()}>
          {t("Crear tienda")}
        </button>
      </div>

      {notice && <p className="break-all rounded-lg bg-emerald-50 p-2 text-sm font-semibold text-emerald-800">{notice}</p>}
      {notice && <p className="text-sm text-slate-600">{t("Apunta la contraseña ahora: no se vuelve a mostrar.")}</p>}
      {error && <p className="text-sm font-semibold text-red-700">{t(error)}</p>}

      {shops === null ? (
        <p className="text-slate-600">…</p>
      ) : (
        <ul className="space-y-2">
          {shops.map((s) => (
            <li key={s.userId} className="space-y-1.5 rounded-2xl border border-slate-200 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="block truncate font-semibold">{s.name || t("Sin nombre")}</span>
                  <span className="block truncate text-sm text-slate-600">{s.email}</span>
                </span>
                <span className={`chip shrink-0 ${s.active ? "bg-emerald-50 text-emerald-800" : "bg-red-50 text-red-700"}`}>{s.active ? t("Activa") : t("Desactivada")}</span>
              </div>
              {editing?.id === s.userId ? (
                <div className="flex gap-2">
                  <input
                    className="input min-w-0 flex-1"
                    placeholder={editing.kind === "password" ? t("Contraseña nueva (mínimo 8)") : t("Nombre de la tienda")}
                    value={editing.value}
                    onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                  />
                  {editing.kind === "password" && (
                    <button type="button" className="btn-secondary shrink-0" onClick={() => setEditing({ ...editing, value: generatePassword() })}>
                      {t("Generar")}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-primary shrink-0"
                    disabled={busy || (editing.kind === "password" ? editing.value.length < 8 : !editing.value.trim())}
                    onClick={() => {
                      if (editing.kind === "password" && !window.confirm(t("¿Cambiar la contraseña de esta tienda?"))) return;
                      void run(
                        () => (editing.kind === "password" ? setShopPassword(s.userId, editing.value) : renameShop(s.userId, editing.value)),
                        editing.kind === "password" ? `${t("Contraseña cambiada")}: ${s.email} · ${editing.value}` : "",
                      ).then((ok) => ok && setEditing(null));
                    }}
                  >
                    {t("Guardar")}
                  </button>
                  <button type="button" className="min-h-12 shrink-0 px-2 text-slate-600" onClick={() => setEditing(null)}>
                    {t("Cancelar")}
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap gap-x-2 gap-y-1 text-base font-semibold text-[var(--brand)]">
                  <button type="button" className="min-h-12 px-2" onClick={() => setEditing({ id: s.userId, kind: "name", value: s.name })}>
                    {t("Cambiar nombre")}
                  </button>
                  <button type="button" className="min-h-12 px-2" onClick={() => setEditing({ id: s.userId, kind: "password", value: "" })}>
                    {t("Cambiar contraseña")}
                  </button>
                  {s.active ? (
                    confirmOff === s.userId ? (
                      <span className="flex gap-2">
                        <button type="button" className="min-h-12 px-2 text-red-700" onClick={() => void run(() => setShopActive(s.userId, false)).then(() => setConfirmOff(null))}>
                          {t("Sí, desactivar")}
                        </button>
                        <button type="button" className="min-h-12 px-2 text-slate-600" onClick={() => setConfirmOff(null)}>
                          {t("Cancelar")}
                        </button>
                      </span>
                    ) : (
                      <button type="button" className="min-h-12 px-2 text-red-700" onClick={() => setConfirmOff(s.userId)}>
                        {t("Desactivar")}
                      </button>
                    )
                  ) : (
                    <button type="button" className="min-h-12 px-2" onClick={() => void run(() => setShopActive(s.userId, true))}>
                      {t("Reactivar")}
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
