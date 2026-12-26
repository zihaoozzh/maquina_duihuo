/**
 * Pregunta de confirmación propia (en vez de la ventana del navegador): letra grande y botones que dicen
 * lo que hacen («Borrar» / «No borrar»), no «Aceptar» / «Cancelar».
 */
import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";

interface Question {
  text: string;
  detail?: string;
  yes: string;
  no?: string;
  danger?: boolean;
  /** Lo normal es decir que no (un aviso): ese botón va primero y destacado */
  preferNo?: boolean;
}
type Pending = Question & { answer: (ok: boolean) => void };

let show: ((p: Pending) => void) | null = null;

/** Pregunta y espera la respuesta. Cerrar sin elegir (fondo, Escape, atrás) cuenta como «no». */
export function ask(q: Question): Promise<boolean> {
  return new Promise((resolve) => (show ? show({ ...q, answer: resolve }) : resolve(false)));
}

export default function ConfirmHost() {
  const [q, setQ] = useState<Pending | null>(null);
  const noRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    show = (p) =>
      setQ((old) => {
        old?.answer(false);
        return p;
      });
    return () => {
      show = null;
    };
  }, []);
  useEffect(() => {
    if (!q) return;
    noRef.current?.focus();
    const close = () => {
      q.answer(false);
      setQ(null);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", onKey);
    window.addEventListener("popstate", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("popstate", close);
    };
  }, [q]);
  if (!q) return null;
  const done = (ok: boolean) => {
    q.answer(ok);
    setQ(null);
  };
  const yes = (
    <button key="si" type="button" className={`${q.preferNo ? "btn-secondary min-h-14 text-lg" : q.danger ? "btn raised min-h-14 bg-red-700 text-lg font-bold text-white [--edge:#7f1d1d]" : "btn-primary"} w-full`} onClick={() => done(true)}>
      {q.yes}
    </button>
  );
  const no = (
    <button key="no" ref={noRef} type="button" className={`${q.preferNo ? "btn-primary" : "btn-secondary min-h-14 text-lg"} w-full`} onClick={() => done(false)}>
      {q.no ?? t("No, volver")}
    </button>
  );
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-5" onClick={() => done(false)}>
      <div role="alertdialog" aria-modal="true" aria-label={q.text} className="max-h-full w-full max-w-md space-y-4 overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <p className="text-xl font-bold text-slate-900">{q.text}</p>
        {q.detail && <p className="whitespace-pre-line text-lg text-slate-700">{q.detail}</p>}
        <div className="space-y-3">
          {q.preferNo ? [no, yes] : [yes, no]}
        </div>
      </div>
    </div>
  );
}
