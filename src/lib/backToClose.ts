/**
 * El botón «atrás» del móvil cierra la ventana abierta (producto, lista de proveedores) en vez de salir de la pantalla.
 * Al abrirla se añade un paso al historial; si se cierra con sus botones, ese paso se quita.
 */
import { useEffect, useRef } from "react";

interface Opened {
  close: () => void;
  /** Solo en pantallas con cambios que se pueden perder (useLeaveGuard) */
  guard?: { unsaved: () => boolean; leave: (go: () => void) => void; state: unknown; url: string };
}
const open: Opened[] = [];
let ignore = 0;
/** Ventanas recién cerradas cuyo paso del historial aún no se ha quitado: si se abre otra enseguida (la pistola pasa de un producto a otro), lo aprovecha */
let spare = 0;

if (typeof window !== "undefined")
  window.addEventListener("popstate", (e) => {
    if (ignore > 0) {
      ignore--;
      return;
    }
    const top = open.at(-1);
    if (top?.guard?.unsaved()) {
      // No se sale todavía: se vuelve a poner el paso y se pregunta. El navegador puede haberse saltado la propia
      // pantalla («atrás» dos veces seguidas), por eso se mira la dirección; el router no llega a enterarse.
      e.stopImmediatePropagation();
      const { state, url } = top.guard;
      if (window.location.href !== url) window.history.pushState(state, "", url);
      window.history.pushState({ ...(state as object), overlay: true }, "");
      top.close();
      return;
    }
    open.pop()?.close();
  });

export function useBackToClose(onClose: () => void) {
  useOpened(onClose);
}

/**
 * Para una pantalla de editar: «atrás» la cierra, y si hay cambios sin guardar no se sale hasta que se decida.
 * `leave(go)`: se quiere salir; `go` lleva al sitio pedido (con «atrás» no hace nada: basta con cerrar).
 */
export function useLeaveGuard(unsaved: boolean, leave: (go: () => void) => void) {
  const ref = useRef({ unsaved, leave });
  ref.current = { unsaved, leave };
  useOpened(() => leave(() => {}), ref);
  // Recargar o cerrar la pestaña: aquí el navegador solo deja enseñar su propio aviso
  useEffect(() => {
    if (!unsaved) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);
}

/** Enlaces del menú: si se está editando, pregunta antes y devuelve true (entonces `go` se hace después, o nunca) */
export function leaveFirst(go: () => void): boolean {
  const guard = open.find((o) => o.guard)?.guard;
  guard?.leave(go);
  return !!guard;
}

function useOpened(onClose: () => void, guard?: { current: { unsaved: boolean; leave: (go: () => void) => void } }) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    const close: Opened = { close: () => ref.current() };
    if (guard) {
      const { overlay: _overlay, ...state } = window.history.state ?? {};
      void _overlay;
      close.guard = { unsaved: () => guard.current.unsaved, leave: (go) => guard.current.leave(go), state, url: window.location.href };
    }
    open.push(close);
    if (spare > 0) spare--;
    else window.history.pushState({ ...window.history.state, overlay: true }, "");
    return () => {
      const i = open.indexOf(close);
      if (i < 0) return; // ya se ha cerrado con «atrás»
      open.splice(i, 1);
      // Si mientras tanto se ha cambiado de pantalla, el historial ya es otro y no se toca
      if (!window.history.state?.overlay) return;
      spare++;
      setTimeout(() => {
        if (spare === 0) return; // lo está usando otra ventana
        spare--;
        if (!window.history.state?.overlay) return;
        ignore++;
        window.history.back();
      }, 0);
    };
  }, [guard]);
}
