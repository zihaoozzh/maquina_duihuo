/**
 * El botón «atrás» del móvil cierra la ventana abierta (producto, lista de proveedores) en vez de salir de la pantalla.
 * Al abrirla se añade un paso al historial; si se cierra con sus botones, ese paso se quita.
 */
import { useEffect, useRef } from "react";

const open: (() => void)[] = [];
let ignore = 0;
/** Ventanas recién cerradas cuyo paso del historial aún no se ha quitado: si se abre otra enseguida (la pistola pasa de un producto a otro), lo aprovecha */
let spare = 0;

if (typeof window !== "undefined")
  window.addEventListener("popstate", () => {
    if (ignore > 0) ignore--;
    else open.pop()?.();
  });

export function useBackToClose(onClose: () => void) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    const close = () => ref.current();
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
  }, []);
}
