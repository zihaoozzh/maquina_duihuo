/**
 * Pistola de códigos (escáner físico conectado al ordenador) cuando el cursor no está en ninguna
 * casilla, p. ej. justo después de aceptar una cantidad: la pistola «teclea» el código y pulsa
 * Intro; aquí se recoge y se trata igual que si se hubiera escrito en «Escribir código».
 */
import { useEffect, useRef } from "react";
import { createKeyBuffer } from "../lib/countInput";

export default function KeyboardScan({ onCode }: { onCode: (code: string) => void }) {
  const onCodeRef = useRef(onCode);
  useEffect(() => {
    onCodeRef.current = onCode;
  });
  useEffect(() => {
    const buffer = createKeyBuffer();
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const code = buffer.feed(e.key, Date.now());
      if (code) {
        e.preventDefault();
        onCodeRef.current(code);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
