import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { t } from "../lib/i18n";
import Icon, { type IconName } from "./Icon";

const NAV: { to: string; label: string; icon: IconName }[] = [
  { to: "/", label: "Inicio", icon: "home" },
  { to: "/albaranes", label: "Albaranes", icon: "file" },
  { to: "/ajustes", label: "Ajustes", icon: "settings" },
];

/** Pantallas que se abren desde los botones del Inicio: su pestaña es «Inicio» */
const FROM_HOME = ["/", "/subir", "/escanear", "/fotos"];

const ROOTS = NAV.map((n) => n.to);

/** Título de la cabecera según la pantalla */
function titleFor(pathname: string): string {
  if (pathname === "/") return "对货";
  if (pathname.startsWith("/albaranes/")) return t("Albarán");
  const map: [string, string][] = [
    ["/escanear", "Escanear"],
    ["/subir", "Subir albarán"],
    ["/fotos", "Foto de albarán"],
    ["/albaranes", "Albaranes"],
    ["/ajustes", "Ajustes"],
    ["/mis-proveedores", "Mis proveedores"],
    ["/productos", "Productos de la tienda"],
    ["/proveedores", "Proveedores"],
    ["/admin", "Administración"],
    ["/mas-barato", "Dónde es más barato"],
  ];
  const hit = map.find(([p]) => pathname.startsWith(p));
  return hit ? t(hit[1]) : "对货";
}

export default function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  // En las pestañas principales no hace falta «volver»
  const showBack = !ROOTS.includes(pathname);
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col">
      <header className="sticky top-0 z-20 grid h-14 grid-cols-[3rem_1fr_3rem] items-center border-b border-slate-200 bg-white px-2 pt-[env(safe-area-inset-top)] box-content">
        {showBack ? (
          <button
            type="button"
            className="grid h-11 w-11 place-items-center text-blue-900"
            onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate("/"))}
            aria-label={t("Volver")}
          >
            <Icon name="back" className="h-7 w-7" />
          </button>
        ) : (
          <span />
        )}
        <div className="truncate text-center text-[19px] font-bold text-blue-900">{titleFor(pathname)}</div>
        <span />
      </header>
      <main className="flex-1 px-4 pt-4 pb-[calc(var(--nav-h)+1.5rem)]">{children}</main>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid max-w-3xl grid-cols-3">
          {NAV.map((n) => {
            const active = n.to === "/" ? FROM_HOME.includes(pathname) : pathname.startsWith(n.to);
            return (
              <Link
                key={n.to}
                to={n.to}
                aria-current={active ? "page" : undefined}
                className={`flex h-16 flex-col items-center justify-center gap-0.5 ${active ? "font-bold text-blue-700" : "font-medium text-slate-600"}`}
              >
                <Icon name={n.icon} className="h-[26px] w-[26px]" />
                <span className="whitespace-nowrap text-[13px] leading-none">{t(n.label)}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
