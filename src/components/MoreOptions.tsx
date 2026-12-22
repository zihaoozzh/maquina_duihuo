/** Desplegable grande y sencillo para lo que no se usa a diario («Más opciones»). Lo de dentro solo se monta al abrirlo. */
import { useState, type ReactNode } from "react";
import { t } from "../lib/i18n";
import Icon from "./Icon";

export default function MoreOptions({ title = "Más opciones", children }: { title?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <button type="button" aria-expanded={open} className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left text-lg font-semibold text-slate-700" onClick={() => setOpen(!open)}>
        {t(title)}
        <Icon name="chevron" className={`h-5 w-5 text-slate-500 transition ${open ? "-rotate-90" : "rotate-90"}`} />
      </button>
      {open && <div className="space-y-3 border-t border-slate-200 p-4">{children}</div>}
    </section>
  );
}
