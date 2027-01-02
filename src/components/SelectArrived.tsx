/** Pantalla entera: marcar varios productos como llegados de una vez, con la cantidad que pone el albarán. */
import { useState } from "react";
import type { DocLine } from "../lib/db";
import { canMarkArrived } from "../lib/arrived";
import { useBackToClose } from "../lib/backToClose";
import { formatQty } from "../lib/num";
import { beep } from "../lib/sound";
import { t } from "../lib/i18n";
import { ask } from "./ConfirmDialog";
import Icon from "./Icon";
import KeyboardScan from "./KeyboardScan";

interface Props {
  /** Lo que falta por comprobar (cambia solo si otro móvil cuenta algo) */
  pending: DocLine[];
  /** Cuántos han llegado a medias: aquí no se tocan */
  shortCount: number;
  findLine: (code: string) => DocLine | undefined;
  /** No se ha podido guardar */
  error: string;
  onConfirm: (ids: string[]) => Promise<void>;
  onClose: () => void;
}

const count = (n: number, one: string, many: string) => (n === 1 ? t(one) : t(many).replace("{n}", String(n)));

function Box({ on }: { on: boolean }) {
  return (
    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border-2 ${on ? "border-blue-700 bg-blue-700 text-white" : "border-slate-400 bg-white text-transparent"}`}>
      <Icon name="check" className="h-7 w-7" />
    </span>
  );
}

export default function SelectArrived({ pending, shortCount, error, findLine, onConfirm, onClose }: Props) {
  useBackToClose(onClose);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const options = pending.filter(canMarkArrived);
  const noQty = pending.filter((l) => !canMarkArrived(l));
  // Lo que otro móvil cuente mientras tanto desaparece de la lista y deja de estar elegido
  const chosen = options.filter((l) => picked.has(l.id));
  const all = options.length > 0 && chosen.length === options.length;

  function toggle(id: string) {
    setNotice(null);
    setPicked((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  /** La pistola del ordenador: escanear aquí es elegir ese producto */
  function onCode(code: string) {
    const line = findLine(code);
    const ok = !!line && options.some((l) => l.id === line.id);
    beep(ok);
    if (ok) {
      setPicked((now) => new Set(now).add(line.id));
      document.getElementById(`elegir-${line.id}`)?.scrollIntoView({ block: "center" });
    }
    setNotice({ ok, text: !line ? `${code} · ${t("No está en este albarán")}` : `${line.description || code} · ${ok ? t("Seleccionado") : line.checkedAt ? t("Ya estaba comprobado") : t("Hay que contarlo aparte")}` });
  }

  async function confirm() {
    const ids = chosen.map((l) => l.id);
    const left = pending.length - ids.length;
    const units = Math.round(chosen.reduce((s, l) => s + (l.qty ?? 0), 0) * 1000) / 1000;
    const yes = await ask({
      text: count(ids.length, "¿Ha llegado entero este producto?", "¿Han llegado enteros estos {n} productos?"),
      detail: [
        t("Se marcan con la cantidad que pone el albarán: {n}.").replace("{n}", `${formatQty(units)} ${units === 1 ? t("unidad") : t("unidades")}`),
        left > 0 && count(left, "Queda 1 producto sin marcar.", "Quedan {n} productos sin marcar."),
      ]
        .filter(Boolean)
        .join("\n"),
      yes: t("Sí, han llegado"),
    });
    if (!yes) return;
    setSaving(true);
    await onConfirm(ids);
    setSaving(false);
  }

  return (
    <div className="space-y-4">
      <KeyboardScan onCode={onCode} />
      <div className="px-1">
        <h1 className="text-3xl font-extrabold leading-tight text-slate-900">{t("¿Qué ha llegado?")}</h1>
        <p className="text-lg text-slate-700">{t("Marca los que han llegado enteros. Si falta algo, déjalo sin marcar.")}</p>
      </div>
      {shortCount > 0 && (
        <p className="rounded-2xl bg-amber-50 p-3 text-lg text-amber-900">{count(shortCount, "Hay 1 producto al que le faltan unidades. No sale aquí: no se cambia.", "Hay {n} productos a los que les faltan unidades. No salen aquí: no se cambian.")}</p>
      )}
      {options.length > 0 ? (
        <>
          <button type="button" role="checkbox" aria-checked={all ? true : chosen.length ? "mixed" : false} className="flex min-h-16 w-full items-center gap-4 rounded-2xl bg-[#e3ebf9] px-4 py-3 text-left text-xl font-bold text-blue-900" onClick={() => {
            setNotice(null);
            setPicked(all ? new Set() : new Set(options.map((l) => l.id)));
          }}>
            <Box on={all} />
            <span className="flex-1">{t("Seleccionar todos")}</span>
            <span>{options.length}</span>
          </button>
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white">
            {options.map((l) => (
              <li key={l.id} id={`elegir-${l.id}`}>
                <button type="button" role="checkbox" aria-checked={picked.has(l.id)} className={`flex min-h-[72px] w-full items-center gap-4 px-4 py-3 text-left ${picked.has(l.id) ? "bg-blue-50" : ""}`} onClick={() => toggle(l.id)}>
                  <Box on={picked.has(l.id)} />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-lg font-semibold leading-snug text-slate-900">{l.description || "—"}</span>
                    <span className="block truncate text-base text-slate-600">{l.ean || l.ref || t("Sin código")}</span>
                  </span>
                  <span className="shrink-0 text-2xl font-bold leading-tight text-slate-900">{formatQty(l.qty)}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p className="card text-center text-lg text-slate-700">{t("No queda ningún producto para marcar aquí.")}</p>
      )}
      {noQty.length > 0 && (
        <section className="space-y-2">
          <h2 className="px-1 text-lg text-slate-600">{t("El albarán no dice cuántas son: hay que contarlos aparte")}</h2>
          <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white">
            {noQty.map((l) => (
              <li key={l.id} className="px-4 py-3 text-lg text-slate-700">
                {l.description || l.ean || l.ref || "—"}
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="sticky bottom-[var(--nav-h)] z-10 -mx-4 space-y-2 border-t border-slate-200 bg-[var(--bg)] px-4 py-2">
        {error && (
          <p role="alert" className="rounded-2xl bg-red-50 px-3 py-2 text-lg font-semibold text-red-800">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className={`rounded-2xl px-3 py-2 text-center text-lg font-semibold ${notice.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-800"}`}>
            {notice.text}
          </p>
        )}
        <div className="flex gap-2">
          <button type="button" className="btn-secondary flex-1" disabled={saving} onClick={onClose}>
            {t("Cancelar")}
          </button>
          <button type="button" className="btn-primary flex-[2] disabled:opacity-50" disabled={saving || !chosen.length} onClick={() => void confirm()}>
            {saving ? t("Guardando…") : chosen.length ? count(chosen.length, "Ha llegado 1 producto", "Han llegado {n} productos") : t("Han llegado")}
          </button>
        </div>
      </div>
    </div>
  );
}
