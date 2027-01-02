/**
 * Pregunta de confirmación propia (en vez de la ventana del navegador): letra grande y botones que dicen
 * lo que hacen («Borrar» / «No borrar»), no «Aceptar» / «Cancelar».
 */
import { useEffect, useRef, useState } from "react";
import { t } from "../lib/i18n";
import Icon from "./Icon";

interface Question {
  text: string;
  detail?: string;
  yes: string;
  no?: string;
  danger?: boolean;
  /** Lo normal es decir que no (un aviso): ese botón va primero y destacado */
  preferNo?: boolean;
}
/** null: se ha cerrado sin elegir. closable: «no» también hace algo, así que lleva una X para no elegir nada */
type Pending = Question & { answer: (ok: boolean | null) => void; closable?: boolean };

let show: ((p: Pending) => void) | null = null;
let hide: () => void = () => {};

/** Pregunta y espera la respuesta. Cerrar sin elegir (fondo, Escape, atrás) cuenta como «no». */
export function ask(q: Question): Promise<boolean> {
  return new Promise((resolve) => (show ? show({ ...q, answer: (ok) => resolve(!!ok) }) : resolve(false)));
}

/** Como `ask`, pero los dos botones hacen algo: cerrar sin elegir (X, fondo, Escape, atrás) devuelve null */
export function askOrClose(q: Question): Promise<boolean | null> {
  return new Promise((resolve) => (show ? show({ ...q, closable: true, answer: resolve }) : resolve(null)));
}

/** Cierra la pregunta abierta sin elegir nada */
export const closeQuestion = () => hide();

export default function ConfirmHost() {
  const [q, setQ] = useState<Pending | null>(null);
  const noRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    show = (p) =>
      setQ((old) => {
        old?.answer(null);
        return p;
      });
    hide = () =>
      setQ((old) => {
        old?.answer(null);
        return null;
      });
    return () => {
      show = null;
      hide = () => {};
    };
  }, []);
  useEffect(() => {
    if (!q) return;
    // Con X, el foco va ahí: el «Intro» de la pistola no debe guardar ni descartar nada
    (closeRef.current ?? noRef.current)?.focus();
    const close = () => {
      q.answer(null);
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
  const done = (ok: boolean | null) => {
    q.answer(ok);
    setQ(null);
  };
  const yes = (
    <button key="si" type="button" className={`${q.preferNo ? "btn-secondary min-h-14 text-lg" : q.danger ? "btn bg-red-700 font-bold text-white" : "btn-primary"} w-full`} onClick={() => done(true)}>
      {q.yes}
    </button>
  );
  const no = (
    <button key="no" ref={noRef} type="button" className={`${q.preferNo ? "btn-primary" : "btn-secondary min-h-14 text-lg"} w-full`} onClick={() => done(false)}>
      {q.no ?? t("No, volver")}
    </button>
  );
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-5" onClick={() => done(null)}>
      <div role="alertdialog" aria-modal="true" aria-label={q.text} className="max-h-full w-full max-w-md space-y-4 overflow-y-auto rounded-3xl bg-white p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-2">
          <p className="min-w-0 flex-1 text-xl font-bold text-slate-900">{q.text}</p>
          {q.closable && (
            <button ref={closeRef} type="button" aria-label={t("Seguir editando")} className="-mt-2 -mr-2 grid h-12 w-12 shrink-0 place-items-center rounded-xl text-slate-600" onClick={() => done(null)}>
              <Icon name="x" />
            </button>
          )}
        </div>
        {q.detail && <p className="whitespace-pre-line text-lg text-slate-700">{q.detail}</p>}
        <div className="space-y-3">
          {q.preferNo ? [no, yes] : [yes, no]}
        </div>
      </div>
    </div>
  );
}
