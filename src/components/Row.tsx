/** Filas al estilo de las listas de Weixin: icono azul, título, texto gris, valor y flecha «>». */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import Icon, { type IconName } from "./Icon";

interface RowProps {
  icon?: IconName;
  title: string;
  subtitle?: string;
  value?: ReactNode;
  to?: string;
  onClick?: () => void;
  disabled?: boolean;
}

const base = "flex min-h-[68px] w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-50";

export function Group({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-slate-200 overflow-hidden rounded-2xl border border-slate-200 bg-white">{children}</div>;
}

export default function Row({ icon, title, subtitle, value, to, onClick, disabled }: RowProps) {
  const body = (
    <>
      {icon && <Icon name={icon} className="h-[26px] w-[26px] text-blue-700" />}
      <span className="min-w-0 flex-1">
        <span className="block text-lg font-semibold text-slate-900">{title}</span>
        {subtitle && <span className="block text-[15px] text-slate-600">{subtitle}</span>}
      </span>
      {value != null && <span className="shrink-0 text-base font-semibold text-blue-700">{value}</span>}
      <Icon name="chevron" className="h-5 w-5 text-slate-400" />
    </>
  );
  if (to) return <Link to={to} className={base}>{body}</Link>;
  return (
    <button type="button" className={`${base} disabled:opacity-50`} onClick={onClick} disabled={disabled}>
      {body}
    </button>
  );
}
