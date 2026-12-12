/**
 * Pantalla cuando la cuenta ya tiene todos sus dispositivos ocupados. La tienda no puede cambiar de
 * dispositivo por su cuenta: contacta con quien le dio la aplicación y se cambia desde la administración.
 */
import { useState } from "react";
import { checkDevice, signOut, useCloud } from "../lib/cloud";
import { CONTACT } from "../lib/contact";
import { t } from "../lib/i18n";
import Icon from "./Icon";

export default function DeviceBlocked() {
  const { session, device } = useCloud();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const email = session?.user.email ?? "";
  const hasContact = !!(CONTACT.whatsapp || CONTACT.phone || CONTACT.email);
  const message = `${t("Hola, mi cuenta ya se usa en otro dispositivo. Mi email es")}: ${email}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(email);
      setCopied(true);
    } catch (e) {
      console.error(e);
    }
  }

  return (
    <div className="mx-auto max-w-md space-y-4 py-6">
      <div className="card space-y-3 text-center">
        <Icon name="alert" className="mx-auto h-12 w-12 text-amber-500" />
        <h1 className="text-xl font-bold">{t("Esta cuenta ya se usa en otro dispositivo")}</h1>
        <p className="text-slate-600">
          {device.limit === 1
            ? t("Cada cuenta incluye 1 dispositivo.")
            : `${t("Dispositivos incluidos en esta cuenta")}: ${device.limit ?? "—"}.`}{" "}
          {t("Para añadir este móvil o cambiar de móvil (por ejemplo, si se ha roto), contacta con nosotros y lo hacemos al momento.")}
        </p>
        {device.others.length > 0 && (
          <div className="rounded-2xl bg-slate-50 p-3 text-left text-sm">
            <p className="mb-1 font-semibold text-slate-600">{t("Dispositivos de esta cuenta")}</p>
            <ul className="space-y-1">
              {device.others.map((o, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span className="truncate">{o.name || t("Sin nombre")}</span>
                  <span className="shrink-0 text-slate-600">{o.seen ? new Date(o.seen).toLocaleDateString() : ""}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {hasContact ? (
          <div className="space-y-2">
            {CONTACT.whatsapp && (
              <a className="btn-primary w-full py-4 text-lg" href={`https://wa.me/${CONTACT.whatsapp}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
                {t("Escribir por WhatsApp")}
              </a>
            )}
            {CONTACT.phone && (
              <a className="btn-secondary w-full py-4 text-lg" href={`tel:${CONTACT.phone}`}>
                {t("Llamar por teléfono")}
              </a>
            )}
            {CONTACT.email && (
              <a className="btn-secondary w-full py-4 text-lg" href={`mailto:${CONTACT.email}?subject=${encodeURIComponent(t("Esta cuenta ya se usa en otro dispositivo"))}&body=${encodeURIComponent(message)}`}>
                {t("Escribir un email")}
              </a>
            )}
          </div>
        ) : (
          <div className="space-y-2 rounded-2xl bg-amber-50 p-3">
            <p className="font-semibold text-amber-900">{t("Escribe a quien te dio la aplicación y dile el email de tu cuenta")}:</p>
            <p className="break-all text-xl font-bold text-slate-900">{email}</p>
            <button type="button" className="btn-secondary w-full" onClick={() => void copy()}>
              {copied ? t("Copiado ✓") : t("Copiar email")}
            </button>
          </div>
        )}
        <p className="text-sm text-slate-600">
          {t("Cuenta")}: {email}
        </p>
      </div>
      <button
        type="button"
        className="btn-primary w-full py-5 text-lg"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void checkDevice().finally(() => setBusy(false));
        }}
      >
        <Icon name="refresh" /> {t("Ya nos habéis dado de alta: probar otra vez")}
      </button>
      <button type="button" className="btn-secondary w-full" onClick={() => void signOut()}>
        {t("Cerrar sesión")}
      </button>
    </div>
  );
}
