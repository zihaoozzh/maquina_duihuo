import { ask } from "../components/ConfirmDialog";
/**
 * Un proveedor: ver y cambiar lo que la app recuerda de él (columnas de su Excel, IVA y filas
 * que no son productos), cambiarle el nombre u olvidarlo.
 */
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useLiveQuery } from "dexie-react-hooks";
import { forgetSupplier, getSupplier, isManual, updateSupplier } from "../lib/suppliers";
import { columnLetter, MAP_FIELDS, type ExcelMapping, type MapField } from "../lib/excelMapping";
import { FIELD_LABEL } from "../components/ColumnMapper";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";

type IvaMode = NonNullable<ExcelMapping["ivaMode"]>;

interface Draft {
  name: string;
  columns: Partial<Record<MapField, number>>;
  ivaMode: IvaMode;
  ivaRate: number;
  excelExcluded: string[];
  docExcluded: string[];
}

const IVA_RATES = [21, 10, 4];
const LETTERS = Array.from({ length: 26 }, (_, i) => i);

/** «8412345678901|Leche entera» → «Leche entera (8412345678901)» */
const rowLabel = (k: string) => {
  const [code, name] = k.split("|");
  return name ? `${name}${code ? ` (${code})` : ""}` : code;
};

export default function SupplierPage() {
  const { id = "" } = useParams();
  const navigate = useNavigate();
  const supplier = useLiveQuery(() => getSupplier(id), [id]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!supplier || draft) return;
    const base = supplier.excel?.mapping ?? supplier.doc?.mapping;
    setDraft({
      name: supplier.name,
      columns: supplier.excel?.mapping.columns ?? {},
      ivaMode: base?.ivaMode ?? "auto",
      ivaRate: base?.ivaRate ?? 21,
      excelExcluded: supplier.excel?.mapping.excluded ?? [],
      docExcluded: supplier.doc?.mapping.excluded ?? [],
    });
  }, [supplier, draft]);

  if (supplier === undefined) return <div className="card text-slate-600">…</div>;
  if (!supplier || !draft) {
    return (
      <div className="card space-y-3 text-center">
        <p>{t("Este proveedor ya no está guardado.")}</p>
        <Link to="/proveedores" className="btn-secondary">
          {t("Proveedores")}
        </Link>
      </div>
    );
  }
  const s = supplier;
  const d = draft;
  const set = (patch: Partial<Draft>) => {
    setSaved(false);
    setDraft({ ...d, ...patch });
  };
  const setColumn = (f: MapField, c: number | undefined) => {
    const columns = { ...d.columns };
    // Una columna solo puede ser un dato
    for (const k of Object.keys(columns) as MapField[]) if (c != null && columns[k] === c) delete columns[k];
    if (c == null) delete columns[f];
    else columns[f] = c;
    set({ columns });
  };
  const withIva = d.ivaMode === "no" ? true : d.ivaMode === "si" ? false : undefined;

  async function save() {
    if (!d.name.trim()) return setError(t("Escribe el nombre del proveedor"));
    setSaving(true);
    setError("");
    try {
      const iva = { ivaMode: d.ivaMode, ivaRate: d.ivaRate, ...(withIva != null ? { pricesWithIva: withIva } : {}) };
      const newId = await updateSupplier(s, {
        name: d.name,
        ...(s.excel ? { excel: { ...s.excel.mapping, ...iva, columns: d.columns, excluded: d.excelExcluded } } : {}),
        ...(s.doc ? { doc: { ...iva, excluded: d.docExcluded } } : {}),
      });
      setSaved(true);
      if (newId !== s.id) {
        setDraft(null);
        navigate(`/proveedores/${encodeURIComponent(newId)}`, { replace: true });
      }
    } catch (e) {
      console.error(e);
      setError(`${t("No se pudo guardar. Inténtalo de nuevo.")} ${e instanceof Error ? e.message : ""}`);
    } finally {
      setSaving(false);
    }
  }

  async function forget() {
    if (!(await ask({ text: t("¿Olvidar este proveedor?"), detail: t("Sus albaranes no se borran: se quedan como están."), yes: t("Sí, olvidar"), danger: true }))) return;
    await forgetSupplier(s);
    navigate("/proveedores", { replace: true });
  }

  const seg = (on: boolean) => `flex-1 rounded-2xl px-3 py-3 text-base font-semibold ${on ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700"}`;
  const excluded = [...d.excelExcluded.map((k) => ({ k, from: "excel" as const })), ...d.docExcluded.map((k) => ({ k, from: "doc" as const }))];

  return (
    <div className="space-y-4">
      <div className="card space-y-3">
        <label className="label" htmlFor="nombre">
          {t("Nombre del proveedor")}
        </label>
        <input id="nombre" className="input py-3 text-lg font-bold" value={d.name} onChange={(e) => set({ name: e.target.value })} />
        <div className="flex flex-wrap gap-1.5 text-sm text-slate-600">
          {s.excel && <span className="chip bg-emerald-50 text-emerald-800">Excel</span>}
          {s.doc && <span className="chip bg-violet-50 text-violet-800">{t("PDF / foto")}</span>}
          <span>
            {s.docCount} {s.docCount === 1 ? t("albarán") : t("albaranes")}
          </span>
          <span>
            · {t("Último uso")}: {new Date(s.updatedAt).toLocaleDateString()}
          </span>
        </div>
        <Link to={`/subir?proveedor=${encodeURIComponent(s.id)}`} className="btn-primary w-full !min-h-[52px] !py-2 text-lg">
          <Icon name="upload" /> {t("Importar un albarán de este proveedor")}
        </Link>
      </div>

      <section className="card space-y-3">
        <h2 className="font-bold">{t("¿Sus precios llevan IVA?")}</h2>
        <div className="flex flex-col gap-2">
          <button type="button" className={seg(d.ivaMode === "auto")} onClick={() => set({ ivaMode: "auto" })}>
            {t("Que lo decida la app con los totales")}
          </button>
          <button type="button" className={seg(d.ivaMode === "no")} onClick={() => set({ ivaMode: "no" })}>
            {t("Sí, ya llevan IVA")}
          </button>
          <button type="button" className={seg(d.ivaMode === "si")} onClick={() => set({ ivaMode: "si" })}>
            {t("No, hay que sumar el IVA")}
          </button>
        </div>
        <div>
          <div className="label">{t("Tipo de IVA")}</div>
          <div className="flex gap-2">
            {IVA_RATES.map((r) => (
              <button key={r} type="button" className={seg(d.ivaRate === r)} onClick={() => set({ ivaRate: r })}>
                {r}%
              </button>
            ))}
          </div>
        </div>
      </section>

      {s.excel && (
        <section className="card space-y-3">
          <div>
            <h2 className="font-bold">{t("Columnas de su Excel")}</h2>
            <p className="text-sm text-slate-600">
              {isManual(s.excel.mapping) || Object.keys(d.columns).length === 0
                ? t("Si las dejas vacías, la app las detecta sola con su primer Excel y las recuerda.")
                : t("Qué columna del Excel es cada dato (A = primera columna).")}
            </p>
          </div>
          {MAP_FIELDS.map((f) => (
            <div key={f} className="flex items-center gap-3">
              <span className="min-w-0 flex-1 font-semibold">{t(FIELD_LABEL[f])}</span>
              <select
                className="input w-32 py-2 text-lg"
                value={d.columns[f] ?? ""}
                onChange={(e) => setColumn(f, e.target.value === "" ? undefined : Number(e.target.value))}
                aria-label={t(FIELD_LABEL[f])}
              >
                <option value="">—</option>
                {LETTERS.map((c) => (
                  <option key={c} value={c}>
                    {columnLetter(c)}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </section>
      )}

      <section className="card space-y-2">
        <h2 className="font-bold">{t("Filas que no son productos")}</h2>
        {excluded.length === 0 ? (
          <p className="text-sm text-slate-600">{t("Ninguna. Si al importar quitas una fila, se quitará sola la próxima vez.")}</p>
        ) : (
          <>
            <p className="text-sm text-slate-600">{t("Se quitan solas al importar. Toca la X para que vuelvan a salir.")}</p>
            <ul className="divide-y divide-slate-100">
              {excluded.map(({ k, from }) => (
                <li key={`${from}:${k}`} className="flex items-center gap-2 py-2">
                  <span className="min-w-0 flex-1 truncate text-sm">{rowLabel(k)}</span>
                  <button
                    type="button"
                    className="grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-600"
                    aria-label={t("Quitar")}
                    onClick={() =>
                      from === "excel" ? set({ excelExcluded: d.excelExcluded.filter((x) => x !== k) }) : set({ docExcluded: d.docExcluded.filter((x) => x !== k) })
                    }
                  >
                    <Icon name="x" />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {error && (
        <p className="card flex gap-2 bg-red-50 font-semibold text-red-700 ring-red-200">
          <Icon name="alert" className="mt-0.5" /> {error}
        </p>
      )}

      <button type="button" className="mx-auto flex items-center gap-1.5 px-3 py-2 text-sm font-semibold text-red-600" onClick={() => void forget()}>
        <Icon name="trash" className="h-4 w-4" /> {t("Olvidar este proveedor")}
      </button>

      <div className="sticky bottom-[var(--nav-h)] z-10 -mx-4 border-t border-slate-200 bg-[var(--bg)] px-4 py-2">
        <button type="button" className="btn-primary w-full !min-h-[52px] !py-2 text-lg" disabled={saving} onClick={() => void save()}>
          <Icon name="check" /> {saved ? t("Guardado") : t("Guardar cambios")}
        </button>
      </div>
    </div>
  );
}
