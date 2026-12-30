/**
 * 对货: el código escaneado no está en el albarán. Suele ser el de la caja grande: se dice una vez qué producto es
 * y la app lo recuerda.
 */
import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { DocLine } from "../lib/db";
import { canRemember, knownProductName } from "../lib/boxCodes";
import { useBackToClose } from "../lib/backToClose";
import { normalizeText } from "../lib/parse";
import { refKey } from "../lib/ean";
import { t } from "../lib/i18n";
import LineRow from "./LineRow";

/** Si el código ya se conoce como otro producto, se avisa antes de unirlo a este */
export function KnownProduct({ code }: { code: string }) {
  const name = useLiveQuery(() => knownProductName(code), [code]);
  if (!name) return null;
  return (
    <p className="rounded-2xl bg-amber-50 p-3 text-center text-lg font-semibold text-amber-900">
      {t("Ojo: este código es de")} «{name}»
    </p>
  );
}

export default function MissingCode({ code, onChoose }: { code: string; onChoose: () => void }) {
  return (
    <div className="space-y-3">
      <p role="alert" className="rounded-2xl bg-red-50 px-3 py-3 text-center text-lg font-semibold text-red-800">
        {t("No está en este albarán")}
        <span className="block text-base font-normal">{code}</span>
      </p>
      {canRemember(code) && (
        <button type="button" className="btn-secondary w-full" onClick={onChoose}>
          {t("Decir qué producto es")}
        </button>
      )}
    </div>
  );
}

/** Pantalla entera: solo la pregunta y los productos del albarán */
export function PickProduct({ code, lines, onPick, onClose }: { code: string; lines: DocLine[]; onPick: (line: DocLine) => void; onClose: () => void }) {
  useBackToClose(onClose);
  const [search, setSearch] = useState("");
  const words = normalizeText(search).split(/\s+/).filter(Boolean);
  const found = lines.filter((l) => {
    const text = normalizeText(`${l.description} ${l.ref} ${refKey(l.ref)} ${l.ean}`);
    return words.every((w) => text.includes(w) || (/\d/.test(w) && text.includes(refKey(w))));
  });
  // Primero lo que falta por comprobar
  const shown = [...found.filter((l) => !l.checkedAt), ...found.filter((l) => l.checkedAt)];
  return (
    <div className="space-y-4">
      <div className="px-1">
        <h1 className="text-3xl font-extrabold leading-tight text-slate-900">{t("¿Qué producto es?")}</h1>
        <p className="text-lg text-slate-600">{code}</p>
      </div>
      <KnownProduct code={code} />
      {lines.length > 8 && <input className="input" placeholder={t("Buscar")} aria-label={t("Buscar")} value={search} onChange={(e) => setSearch(e.target.value)} autoComplete="off" />}
      {shown.length > 0 ? (
        <ul className="divide-y divide-slate-100 overflow-hidden rounded-2xl bg-white">
          {shown.map((l) => (
            <LineRow key={l.id} line={l} onClick={() => onPick(l)} />
          ))}
        </ul>
      ) : (
        <p className="px-1 text-lg text-slate-600">{t("No se ha encontrado nada con ese texto")}</p>
      )}
      <button type="button" className="btn-text" onClick={onClose}>
        {t("No es ninguno")}
      </button>
    </div>
  );
}
