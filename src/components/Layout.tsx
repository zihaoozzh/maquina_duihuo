import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { leaveFirst } from "../lib/backToClose";
import { t } from "../lib/i18n";
import HelpButton, { helpFor } from "./Help";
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
  if (pathname === "/") return t("Inicio");
  if (pathname.startsWith("/albaranes/")) return t("Albarán");
  const map: [string, string][] = [
    ["/escanear", "Ver precio"],
    ["/subir", "Nuevo albarán"],
    ["/fotos", "Foto de albarán"],
    ["/albaranes", "Albaranes"],
    ["/ajustes", "Ajustes"],
    ["/mis-proveedores", "Mis proveedores"],
    ["/productos", "Productos de la tienda"],
    ["/proveedores", "Cómo se lee cada proveedor"],
    ["/admin", "Tiendas"],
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
      <header className="sticky top-0 z-20 flex h-15 items-center gap-2 bg-[var(--bg)] px-4 pt-[env(safe-area-inset-top)] box-content">
        {showBack ? (
          <button
            type="button"
            className="-ml-2 flex h-13 shrink-0 items-center gap-0.5 rounded-xl pr-2 text-lg font-semibold text-blue-700 active:bg-slate-100"
            onClick={() => (window.history.state?.overlay || window.history.state?.idx > 0 ? navigate(-1) : navigate("/"))}
          >
            <Icon name="back" className="h-7 w-7" />
            {t("Volver")}
          </button>
        ) : null}
        {/* Con «Volver» y «Ayuda» no cabe el título: esas pantallas lo llevan debajo, en grande. Inicio no lo necesita */}
        <div className={`min-w-0 flex-1 truncate text-slate-900 ${showBack ? "text-right text-lg font-semibold" : "text-2xl font-extrabold"}`}>{pathname === "/" || (showBack && helpFor(pathname)) ? "" : titleFor(pathname)}</div>
        <HelpButton pathname={pathname} />
      </header>
      <main className="flex-1 px-4 pt-4 pb-[calc(var(--nav-h)+1.5rem)]">{children}</main>
      <nav className="fixed inset-x-0 bottom-0 z-20 bg-white pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid max-w-3xl grid-cols-3">
          {NAV.map((n) => {
            const active = n.to === "/" ? FROM_HOME.includes(pathname) : pathname.startsWith(n.to);
            return (
              <Link
                key={n.to}
                to={n.to}
                onClick={(e) => {
                  if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return; // se abre en otra pestaña
                  if (leaveFirst(() => navigate(n.to, { replace: true }))) e.preventDefault();
                }}
                aria-current={active ? "page" : undefined}
                className={`flex h-18 flex-col items-center justify-center gap-1 ${active ? "font-bold text-blue-800" : "font-medium text-slate-600"}`}
              >
                <span className="grid h-8 place-items-center">
                  <Icon name={n.icon} className="h-7 w-7" />
                </span>
                <span className="whitespace-nowrap text-[min(0.9375rem,4.2vw)] leading-none">{t(n.label)}</span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
