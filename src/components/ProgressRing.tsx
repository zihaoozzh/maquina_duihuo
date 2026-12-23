/** Rueda con lo que queda por comprobar de un albarán; al terminar, un visto. */
import type { Progress } from "../lib/progress";
import Icon from "./Icon";

const R = 21;
const LENGTH = 2 * Math.PI * R;

export default function ProgressRing({ p }: { p: Progress }) {
  const left = p.total - p.done;
  if (p.total > 0 && left === 0)
    return (
      <span className="grid h-13 w-13 shrink-0 place-items-center rounded-full bg-emerald-700 text-white" aria-hidden="true">
        <Icon name="check" className="h-7 w-7" />
      </span>
    );
  return (
    <span className="relative grid h-13 w-13 shrink-0 place-items-center" aria-hidden="true">
      <svg viewBox="0 0 48 48" className="absolute inset-0 -rotate-90">
        <circle cx="24" cy="24" r={R} fill="none" strokeWidth="5" className="stroke-slate-200" />
        {p.done > 0 && <circle cx="24" cy="24" r={R} fill="none" strokeWidth="5" strokeLinecap="round" className="stroke-blue-700" strokeDasharray={`${(LENGTH * p.done) / p.total} ${LENGTH}`} />}
      </svg>
      <span className={`relative font-bold text-slate-900 ${left > 99 ? "text-base" : "text-lg"}`}>{left}</span>
    </span>
  );
}
