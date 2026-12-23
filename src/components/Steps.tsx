/** Los tres pasos de recibir mercancía, siempre con el mismo nombre: dónde estoy y qué falta. */
import { t } from "../lib/i18n";
import Icon from "./Icon";

const STEPS = ["Subir", "Revisar", "Comprobar"];

export default function Steps({ now }: { now: 1 | 2 | 3 }) {
  return (
    <div className="@container">
    <ol className="flex items-center gap-2 px-1" aria-label={`${t("Paso")} ${now} / 3`}>
      {STEPS.map((s, i) => {
        const n = i + 1;
        const state = n < now ? "done" : n === now ? "now" : "todo";
        return (
          <li key={s} aria-current={state === "now" ? "step" : undefined} className={`flex min-w-0 items-center gap-1.5 ${i < 2 ? "flex-1" : ""}`}>
            <span
              className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-base font-bold ${state === "now" ? "bg-blue-700 text-white" : state === "done" ? "bg-emerald-700 text-white" : "bg-slate-200 text-slate-600"}`}
            >
              {state === "done" ? <Icon name="check" className="h-4 w-4" /> : n}
            </span>
            <span className={`whitespace-nowrap text-base ${state === "now" ? "font-bold text-slate-900" : "font-medium text-slate-600 @max-[20rem]:sr-only"}`}>{t(s)}</span>
            {i < 2 && <span className="h-0.5 min-w-1 flex-1 rounded bg-slate-300" />}
          </li>
        );
      })}
    </ol>
    </div>
  );
}
