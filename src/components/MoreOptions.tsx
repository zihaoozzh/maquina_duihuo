/** Desplegable grande y sencillo para lo que no se usa a diario («Más opciones»). */
import type { ReactNode } from "react";
import { t } from "../lib/i18n";

export default function MoreOptions({ title = "Más opciones", open, children }: { title?: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="card group p-0" open={open || undefined}>
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-4 text-base font-bold text-slate-700 [&::-webkit-details-marker]:hidden">
        {t(title)}
        <span className="text-xl text-slate-400 transition group-open:rotate-180">▾</span>
      </summary>
      <div className="space-y-4 border-t border-slate-100 p-4">{children}</div>
    </details>
  );
}
