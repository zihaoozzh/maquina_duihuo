/** Recoge los códigos de la pistola cuando el cursor no está en ninguna casilla (por ejemplo, justo después de aceptar). */
import { useEffect, useRef } from "react";
import { createKeyBuffer } from "../lib/gun";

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
      if (!code) return;
      e.preventDefault(); // que el Intro no pulse el último botón tocado
      onCodeRef.current(code);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
