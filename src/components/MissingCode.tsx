/**
 * 对货: aviso «No está en este albarán» con el botón «Es este producto».
 * Sirve para el código de la caja grande: se toca una vez qué producto es y la app lo recuerda.
 */
import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { DocLine } from "../lib/db";
import { canRemember, knownProductName } from "../lib/boxCodes";
import { normalizeText } from "../lib/parse";
import { formatQty } from "../lib/num";
import { t } from "../lib/i18n";
import Icon from "./Icon";

/** Si el código ya se conoce como otro producto, se avisa antes de unirlo a este */
export function KnownProduct({ code }: { code: string }) {
  const name = useLiveQuery(() => knownProductName(code), [code]);
  if (!name) return null;
  return (
    <p className="rounded-2xl bg-amber-50 p-3 text-center text-base font-semibold text-amber-900">
      {t("Ojo: este código es de")} «{name}»
    </p>
  );
}

interface Props {
  code: string;
  lines: DocLine[];
  /** true = se está eligiendo el producto */
  picking: boolean;
  onPicking: (picking: boolean) => void;
  onPick: (line: DocLine) => void;
}

export default function MissingCode({ code, lines, picking, onPicking, onPick }: Props) {
  const [search, setSearch] = useState("");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // En el móvil el aviso queda debajo de la cámara: se sube lo justo para que el botón se vea
    box.current?.scrollIntoView({ block: picking ? "start" : "nearest", behavior: "smooth" });
  }, [picking]);

  const words = normalizeText(search).split(/\s+/).filter(Boolean);
  const found = lines.filter((l) => {
    const text = normalizeText(`${l.description} ${l.ref} ${l.ean}`);
    return words.every((w) => text.includes(w));
  });
  // Primero lo que falta por comprobar
  const shown = [...found.filter((l) => !l.checkedAt), ...found.filter((l) => l.checkedAt)];

  return (
    <div ref={box} className="scroll-mt-20 scroll-mb-[calc(var(--nav-h)+1rem)] space-y-3 rounded-2xl bg-red-50 p-3">
      <p role="alert" className="flex items-center justify-center gap-2 text-center font-semibold text-red-700">
        <Icon name="alert" /> {code} · {t("No está en este albarán")}
      </p>
      {canRemember(code) && lines.length > 0 && !picking && (
        <button type="button" className="btn-primary w-full" onClick={() => onPicking(true)}>
          {t("Es este producto")}
        </button>
      )}
      {picking && (
        <>
          <p className="text-center text-xl font-bold">{t("¿Qué producto es? Tócalo")}</p>
          <KnownProduct code={code} />
          {lines.length > 8 && <input className="input" placeholder={t("Buscar")} aria-label={t("Buscar")} value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" />}
          <ul className="max-h-[55dvh] space-y-2 overflow-y-auto">
            {shown.map((l) => (
              <li key={l.id}>
                <button type="button" className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-slate-300 bg-white p-3 text-left active:bg-blue-50" onClick={() => onPick(l)}>
                  <span className="min-w-0">
                    <span className="block text-lg font-bold leading-snug">{l.description || "—"}</span>
                    <span className="block font-mono text-sm text-slate-600">
                      {l.ean || t("Sin código")} {l.ref && `· ${l.ref}`}
                    </span>
                  </span>
                  <span className="shrink-0 text-lg font-bold text-slate-700">
                    {formatQty(l.qty)} {t("uds")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="btn-secondary w-full" onClick={() => onPicking(false)}>
            {t("Cancelar")}
          </button>
        </>
      )}
    </div>
  );
}
