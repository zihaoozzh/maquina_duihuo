import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { getLang, setLang, t } from "../lib/i18n";
import { useCloud } from "../lib/cloud";
import { useSyncState } from "../lib/sync";
import Icon, { type IconName } from "./Icon";

const NAV: { to: string; label: string; icon: IconName }[] = [
  { to: "/", label: "Inicio", icon: "home" },
  { to: "/escanear", label: "Escanear", icon: "scan" },
  { to: "/subir", label: "Subir albarán", icon: "upload" },
  { to: "/albaranes", label: "Albaranes", icon: "list" },
  { to: "/proveedores", label: "Proveedores", icon: "truck" },
];

/** Título de cada pantalla (en la cabecera) */
function titleFor(pathname: string): string {
  if (pathname.startsWith("/escanear")) return t("Escanear producto");
  if (pathname.startsWith("/subir")) return t("Subir albarán");
  if (pathname.startsWith("/albaranes")) return t("Albaranes");
  if (pathname.startsWith("/productos")) return t("Productos de la caja");
  if (pathname.startsWith("/proveedores")) return t("Proveedores");
  if (pathname.startsWith("/ajustes")) return t("Ajustes");
  if (pathname.startsWith("/admin")) return t("Administración");
  if (pathname.startsWith("/fotos")) return t("Foto de albarán");
  return "";
}

export default function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isHome = pathname === "/";
  const { session } = useCloud();
  const sync = useSyncState();
  const dot = !session ? "bg-slate-300" : sync.status === "error" ? "bg-red-500" : sync.status === "syncing" ? "bg-amber-400 animate-pulse" : "bg-emerald-500";
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col">
      <header className="sticky top-0 z-20 border-b border-slate-200/70 bg-white/85 px-4 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] backdrop-blur-md">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {isHome ? (
              <Link to="/" className="flex items-center gap-2">
                <span className="grid h-9 w-9 place-items-center rounded-xl bg-[var(--brand)] text-lg font-bold text-white shadow-sm">对</span>
                <span className="text-lg font-bold tracking-tight">
                  对货 <span className="font-medium text-slate-400">· {t("Albaranes")}</span>
                </span>
              </Link>
            ) : (
              <>
                <button
                  type="button"
                  className="-ml-1 grid h-10 w-10 place-items-center rounded-xl text-slate-700 hover:bg-slate-100 active:bg-slate-200"
                  onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate("/"))}
                  aria-label={t("Volver")}
                >
                  <Icon name="back" className="h-6 w-6" />
                </button>
                <span className="truncate text-lg font-bold tracking-tight">{titleFor(pathname)}</span>
              </>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              className="h-9 rounded-xl px-3 text-sm font-semibold text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"
              onClick={() => setLang(getLang() === "es" ? "zh" : "es")}
              aria-label={t("Idioma")}
            >
              {getLang() === "es" ? "中文" : "ES"}
            </button>
            <Link to="/ajustes" className="relative grid h-9 w-9 place-items-center rounded-xl text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50" aria-label={t("Ajustes")}>
              <Icon name="settings" />
              <span className={`absolute right-1 top-1 h-2.5 w-2.5 rounded-full ring-2 ring-white ${dot}`} />
            </Link>
          </div>
        </div>
      </header>
      <main className="flex-1 px-4 py-4 pb-32">{children}</main>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200/70 bg-white/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md">
        <div className="mx-auto grid max-w-3xl grid-cols-5 px-1 py-1.5">
          {NAV.map((n) => {
            const active = n.to === "/" ? pathname === "/" : pathname.startsWith(n.to);
            return (
              <Link
                key={n.to}
                to={n.to}
                className={`flex min-w-0 flex-col items-center gap-1 rounded-xl py-1.5 text-center text-[11px] font-semibold leading-tight transition ${active ? "text-[var(--brand)]" : "text-slate-500"}`}
              >
                <span className={`grid h-8 w-12 place-items-center rounded-full transition ${active ? "bg-blue-50" : ""}`}>
                  <Icon name={n.icon} className="h-[22px] w-[22px]" />
                </span>
                {t(n.label)}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
