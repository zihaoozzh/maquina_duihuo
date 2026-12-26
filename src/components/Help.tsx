/**
 * «Ayuda»: qué se hace en esta pantalla, en dos frases y en voz alta. Para quien se queda parado sin saber qué tocar
 * y no tiene a nadie al lado. Solo sale en las pantallas del día a día.
 */
import { useEffect, useState } from "react";
import { t } from "../lib/i18n";
import { canSpeak, say } from "../lib/voice";
import { useCurrentHelp } from "../lib/help";
import { useBackToClose } from "../lib/backToClose";
import Icon from "./Icon";

/** Lo que se dice en cada pantalla (null: no hay botón) */
export function helpFor(pathname: string): string[] | null {
  if (pathname === "/") return ["Cuando llegue mercancía, pulsa el botón azul.", "Si quieres saber cuánto vale algo, pulsa «Ver un precio»."];
  if (pathname === "/subir") return ["Primero hay que meter el albarán en la app.", "Si te lo han mandado, búscalo en el móvil. Si lo tienes en papel, hazle una foto."];
  if (pathname === "/fotos") return ["Pon el papel en la mesa, con luz, y hazle una foto.", "Si tiene más páginas, haz una foto de cada una. Al acabar, pulsa «No, leer el albarán»."];
  if (pathname.startsWith("/albaranes/")) return ["Pon el código de barras de cada producto delante de la cámara.", "La app te pregunta si ha llegado la cantidad que pone el albarán.", "Si el código no se lee, toca el producto en la lista."];
  if (pathname === "/escanear") return ["Pon el código de barras del producto delante de la cámara y verás su precio."];
  if (pathname === "/albaranes") return ["Aquí están todos los albaranes. Arriba, los que faltan por comprobar.", "Toca uno para abrirlo."];
  return null;
}

export default function HelpButton({ pathname }: { pathname: string }) {
  const [open, setOpen] = useState(false);
  const now = useCurrentHelp();
  const help = now ?? helpFor(pathname);
  useEffect(() => setOpen(false), [pathname]);
  if (!help) return null;
  return (
    <>
      <button type="button" className="-mr-2 flex h-13 shrink-0 items-center gap-1.5 rounded-xl px-2 text-lg font-semibold text-blue-700 active:bg-slate-100" onClick={() => setOpen(true)}>
        <Icon name="help" className="h-7 w-7" /> {t("Ayuda")}
      </button>
      {open && <HelpSheet lines={help} onClose={() => setOpen(false)} />}
    </>
  );
}

function HelpSheet({ lines, onClose }: { lines: string[]; onClose: () => void }) {
  useBackToClose(onClose);
  const read = (always: boolean) => say(lines.map(t).join(" "), always);
  useEffect(() => {
    read(false);
    return () => say("", true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-5" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t("Ayuda")} className="max-h-full w-full max-w-md space-y-5 overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="space-y-3">
          {lines.map((l) => (
            <p key={l} className="text-xl font-semibold leading-snug text-slate-900">
              {t(l)}
            </p>
          ))}
        </div>
        <div className="space-y-3">
          <button type="button" className="btn-primary w-full" onClick={onClose}>
            {t("Entendido")}
          </button>
          {canSpeak() && (
            <button type="button" className="btn-secondary w-full" onClick={() => read(true)}>
              <Icon name="voice" className="h-7 w-7" /> {t("Escuchar")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
