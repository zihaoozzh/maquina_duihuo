/**
 * Escribir el código a mano. Casi nunca hace falta, así que solo se ve un botón con el problema que resuelve
 * («El código no se lee»); al pulsarlo sale la casilla. Sin cámara, la casilla sale directamente.
 */
import { useState, type ReactNode } from "react";
import { t } from "../lib/i18n";

interface Props {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  /** Qué hay que escribir */
  label: ReactNode;
  /** La cámara no funciona: se enseña la casilla sin pedirla */
  noCamera?: boolean;
}

export default function CodeEntry({ value, onChange, onSubmit, label, noCamera }: Props) {
  const [open, setOpen] = useState(false);
  if (!open && !noCamera)
    return (
      <button type="button" className="btn-secondary w-full" onClick={() => setOpen(true)}>
        {t("El código no se lee")}
      </button>
    );
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      <label className="label px-1" htmlFor="codigo">
        {label}
      </label>
      <div className="flex gap-2">
        <input id="codigo" className="input min-w-0" value={value} autoFocus={open} autoComplete="off" inputMode="numeric" onChange={(e) => onChange(e.target.value)} />
        <button className="btn-secondary shrink-0" type="submit">
          {t("Buscar")}
        </button>
      </div>
    </form>
  );
}
