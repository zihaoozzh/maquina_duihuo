/**
 * Administración: las tiendas que usan la app. La lista enseña lo justo; al tocar una se ve todo lo suyo en un sitio
 * (contraseña, móviles, fotos con IA y desactivar).
 */
import { useEffect, useState, type ReactNode } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { createShop, generatePassword, listShops, renameShop, setShopActive, setShopPassword, type AdminShop } from "../lib/adminShops";
import { listAccounts, removeDevice, setDeviceLimit, setPhotoAi, usedSlots, type AdminAccount } from "../lib/adminAccounts";
import { useCloud } from "../lib/cloud";
import { t } from "../lib/i18n";
import { ask } from "./ConfirmDialog";
import Row, { Group } from "./Row";

const FAILED = "No se ha podido guardar. Inténtalo de nuevo.";

export default function AdminShops() {
  const { session } = useCloud();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const selected = params.get("tienda");
  const [shops, setShops] = useState<AdminShop[] | null>(null);
  const [accounts, setAccounts] = useState<AdminAccount[]>([]);
  const [error, setError] = useState("");
  /** Contraseña recién puesta: solo se puede ver ahora */
  const [secret, setSecret] = useState<{ title: string; email: string; password: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("");

  async function load() {
    const [s, a] = await Promise.allSettled([listShops(), listAccounts()]);
    if (a.status === "fulfilled") setAccounts(a.value);
    if (s.status === "fulfilled") setShops(s.value);
    // Si falta la parte de tiendas en la base de datos, al menos salen las cuentas
    else if (a.status === "fulfilled") setShops(a.value.map((x) => ({ userId: x.userId, email: x.email, name: "", active: true, created: "" })));
    if (s.status === "rejected" || a.status === "rejected") {
      console.error(s.status === "rejected" ? s.reason : "", a.status === "rejected" ? a.reason : "");
      setError("No se han podido cargar todos los datos de las tiendas.");
    }
  }
  useEffect(() => {
    void load();
  }, []);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await load();
      return true;
    } catch (e) {
      console.error(e);
      setError(FAILED);
      return false;
    } finally {
      setBusy(false);
    }
  }

  const messages = (
    <>
      {error && <p role="alert" className="card bg-red-50 text-base font-semibold text-red-700 ring-red-200">{t(error)}</p>}
      {secret && (
        <div role="status" className="card space-y-1 bg-emerald-50 text-emerald-950 ring-emerald-300">
          <p className="text-lg font-bold">{secret.title}</p>
          <p className="break-all text-lg">{secret.email}</p>
          <p className="break-all text-2xl font-bold">{secret.password}</p>
          <p className="text-base">{t("Apunta la contraseña ahora: no se vuelve a mostrar.")}</p>
        </div>
      )}
    </>
  );

  if (shops === null) return error ? messages : <p className="card text-slate-600">{t("Cargando…")}</p>;

  if (selected === "nueva")
    return (
      <NewShop
        busy={busy}
        error={error}
        onCreate={async (name, email, password) => {
          if (await run(() => createShop(name, email, password))) {
            setSecret({ title: t("Tienda creada"), email: email.trim(), password });
            navigate("/admin", { replace: true });
          }
        }}
      />
    );

  const shop = shops.find((s) => s.userId === selected);
  if (selected && shop)
    return (
      <div className="space-y-4">
        {messages}
        <ShopDetail
          key={shop.userId}
          shop={shop}
          account={accounts.find((a) => a.userId === shop.userId)}
          busy={busy}
          self={shop.userId === session?.user.id}
          run={run}
          onPassword={(password) => setSecret({ title: t("Contraseña cambiada"), email: shop.email, password })}
        />
      </div>
    );

  const q = filter.trim().toLowerCase();
  const shown = shops.filter((s) => !q || s.email.toLowerCase().includes(q) || s.name.toLowerCase().includes(q));
  return (
    <div className="space-y-4">
      {messages}
      <button type="button" className="btn-primary w-full" onClick={() => (setSecret(null), setError(""), navigate("/admin?tienda=nueva"))}>
        {t("Añadir una tienda")}
      </button>
      {shops.length > 8 && <input className="input" placeholder={t("Buscar tienda")} aria-label={t("Buscar tienda")} value={filter} onChange={(e) => setFilter(e.target.value)} />}
      <Group>
        {shown.map((s) => {
          const a = accounts.find((x) => x.userId === s.userId);
          return (
            <Row
              key={s.userId}
              title={s.name || s.email}
              subtitle={[a && `${t("Móviles")}: ${usedSlots(a)} / ${a.limit}`, !s.active && t("Desactivada")].filter(Boolean).join(" · ")}
              onClick={() => (setSecret(null), setError(""), navigate(`/admin?tienda=${s.userId}`))}
            />
          );
        })}
      </Group>
    </div>
  );
}

function NewShop({ busy, error, onCreate }: { busy: boolean; error: string; onCreate: (name: string, email: string, password: string) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState(() => generatePassword());
  return (
    <form
      className="card space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        onCreate(name, email, password);
      }}
    >
      <h2 className="text-xl font-bold">{t("Nueva tienda")}</h2>
      <Labeled label={t("Nombre de la tienda")}>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </Labeled>
      <Labeled label={t("Email de la tienda")}>
        <input className="input" type="email" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Labeled>
      <Labeled label={t("Contraseña inicial (mínimo 8)")}>
        <input className="input" autoCapitalize="none" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Labeled>
      <p className="text-base text-slate-600">{t("La tienda entra en la aplicación con este email y esta contraseña.")}</p>
      {error && <p role="alert" className="text-base font-semibold text-red-700">{t(error)}</p>}
      <button type="submit" className="btn-primary w-full" disabled={busy || !name.trim() || !email.trim() || password.length < 8}>
        {t("Crear tienda")}
      </button>
    </form>
  );
}

function ShopDetail(props: {
  shop: AdminShop;
  account?: AdminAccount;
  busy: boolean;
  /** Es la cuenta con la que se ha entrado: no se puede desactivar a sí misma */
  self: boolean;
  run: (action: () => Promise<unknown>) => Promise<boolean>;
  onPassword: (password: string) => void;
}) {
  const { shop: s, account: a, busy, self, run, onPassword } = props;
  const [name, setName] = useState(s.name);
  const [limit, setLimit] = useState(a?.limit ?? 0);
  const [reads, setReads] = useState(a?.photoAi?.limit ?? 0);
  const ai = a?.photoAi;

  async function newPassword() {
    const ok = await ask({
      text: t("¿Poner una contraseña nueva a esta tienda?"),
      detail: `${s.name || s.email}\n${t("La contraseña de ahora dejará de valer.")}`,
      yes: t("Sí, poner una nueva"),
    });
    if (!ok) return;
    const password = generatePassword();
    if (await run(() => setShopPassword(s.userId, password))) {
      onPassword(password);
      window.scrollTo(0, 0);
    }
  }

  return (
    <>
      <div className="card space-y-3">
        <Labeled label={t("Nombre de la tienda")}>
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Labeled>
        {name.trim() !== s.name && name.trim() && (
          <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => void run(() => renameShop(s.userId, name.trim()))}>
            {t("Guardar")}
          </button>
        )}
        <p className="break-all text-base text-slate-600">
          {t("Email")}: <b className="text-slate-900">{s.email}</b>
        </p>
        <button type="button" className="btn-secondary w-full" disabled={busy} onClick={() => void newPassword()}>
          {t("Cambiar contraseña")}
        </button>
      </div>

      {a && (
        <div className="card space-y-3">
          <h2 className="text-lg font-bold">{t("Móviles que pueden entrar")}</h2>
          <Stepper value={limit} step={1} onChange={setLimit} label={t("Móviles que pueden entrar")} />
          {limit !== a.limit && (
            <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => void run(() => setDeviceLimit(s.userId, limit))}>
              {t("Guardar")}
            </button>
          )}
          {a.devices.length === 0 ? (
            <p className="text-base text-slate-600">{t("Ningún dispositivo todavía.")}</p>
          ) : (
            <ul className="divide-y divide-slate-200">
              {a.devices.map((d) => (
                <li key={d.id} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-semibold">
                      {d.kind === "agente" && !/bohao/i.test(d.name) ? `${t("Agente Bohao")} · ` : ""}
                      {d.name || t("Sin nombre")}
                    </span>
                    <span className="block text-base text-slate-600">
                      {t("Última vez")}: {new Date(d.seen).toLocaleDateString()}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="min-h-12 shrink-0 px-3 text-base font-semibold text-red-700"
                    disabled={busy}
                    onClick={async () => {
                      if (await ask({ text: t("¿Quitar este dispositivo?"), detail: `${d.name || t("Sin nombre")}\n${t("Se quita para dejar sitio a otro móvil.")}`, yes: t("Sí, quitar"), danger: true })) void run(() => removeDevice(d.id));
                    }}
                  >
                    {t("Quitar")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {ai && (
        <div className="card space-y-3">
          <h2 className="text-lg font-bold">{t("Leer fotos de albaranes con IA")}</h2>
          <p className="text-base text-slate-600">
            {ai.enabled ? `${t("Usadas este mes")}: ${ai.used} / ${ai.limit}` : t("Esta tienda no lo tiene activado.")}
          </p>
          {ai.enabled && (
            <>
              <p className="label">{t("Fotos al mes")}</p>
              <Stepper value={reads} step={50} onChange={setReads} label={t("Fotos al mes")} />
              {reads !== ai.limit && (
                <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => void run(() => setPhotoAi(s.userId, true, reads))}>
                  {t("Guardar")}
                </button>
              )}
            </>
          )}
          <button type="button" className="btn-secondary w-full" disabled={busy} onClick={() => void run(() => setPhotoAi(s.userId, !ai.enabled, ai.limit))}>
            {ai.enabled ? t("Quitar la IA a esta tienda") : t("Activar la IA en esta tienda")}
          </button>
        </div>
      )}

      {!self &&
        (s.active ? (
          <button
            type="button"
            className="btn-danger w-full"
            disabled={busy}
            onClick={async () => {
              if (await ask({ text: t("¿Desactivar esta tienda?"), detail: `${s.name || s.email}\n${t("No podrá entrar en la aplicación. Sus datos no se borran y se puede volver a activar.")}`, yes: t("Sí, desactivar"), danger: true }))
                void run(() => setShopActive(s.userId, false));
            }}
          >
            {t("Desactivar tienda")}
          </button>
        ) : (
          <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => void run(() => setShopActive(s.userId, true))}>
            {t("Volver a activar la tienda")}
          </button>
        ))}
    </>
  );
}

function Labeled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

function Stepper({ value, step, onChange, label }: { value: number; step: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="flex items-center gap-3" role="group" aria-label={label}>
      <button type="button" className="btn-secondary h-14 w-14 text-2xl" aria-label={`−${step}`} disabled={value <= 0} onClick={() => onChange(Math.max(0, value - step))}>
        −
      </button>
      <b className="min-w-14 text-center text-2xl">{value}</b>
      <button type="button" className="btn-secondary h-14 w-14 text-2xl" aria-label={`+${step}`} onClick={() => onChange(value + step)}>
        +
      </button>
    </div>
  );
}
