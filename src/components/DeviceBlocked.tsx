/**
 * Pantalla cuando la cuenta ya tiene todos sus dispositivos ocupados. La tienda no puede cambiar de
 * dispositivo por su cuenta: nos contacta y lo cambiamos desde la administración.
 */
import { useState } from "react";
import { checkDevice, signOut, useCloud } from "../lib/cloud";
import { t } from "../lib/i18n";
import Icon from "./Icon";

export default function DeviceBlocked() {
  const { session, device } = useCloud();
  const [busy, setBusy] = useState(false);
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
          <div className="rounded-xl bg-slate-50 p-3 text-left text-sm">
            <p className="mb-1 font-semibold text-slate-500">{t("Dispositivos de esta cuenta")}</p>
            <ul className="space-y-1">
              {device.others.map((o, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span className="truncate">{o.name || t("Sin nombre")}</span>
                  <span className="shrink-0 text-slate-500">{o.seen ? new Date(o.seen).toLocaleDateString() : ""}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="text-xs text-slate-500">
          {t("Cuenta")}: {session?.user.email}
        </p>
      </div>
      <button
        type="button"
        className="btn-primary w-full py-4 text-lg"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void checkDevice().finally(() => setBusy(false));
        }}
      >
        <Icon name="refresh" /> {t("Ya nos habéis dado de alta: probar otra vez")}
      </button>
      <button type="button" className="w-full text-sm text-slate-500 underline" onClick={() => void signOut()}>
        {t("Cerrar sesión")}
      </button>
    </div>
  );
}
