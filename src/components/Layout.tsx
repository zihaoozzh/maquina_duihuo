import type { ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { getLang, setLang, t } from "../lib/i18n";
import { useCloud } from "../lib/cloud";
import { useSyncState } from "../lib/sync";

const NAV = [
  { to: "/", label: "Inicio" },
  { to: "/escanear", label: "Escanear" },
  { to: "/subir", label: "Subir albarán" },
  { to: "/albaranes", label: "Albaranes" },
];

export default function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const isHome = pathname === "/";
  const { session } = useCloud();
  const sync = useSyncState();
  const dot = !session ? "bg-slate-300" : sync.status === "error" ? "bg-red-400" : sync.status === "syncing" ? "bg-yellow-300" : "bg-green-400";
  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col">
      <header className="sticky top-0 z-20 flex items-center justify-between bg-blue-700 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-white">
        <div className="flex items-center gap-2">
          {!isHome && (
            <button
              type="button"
              className="rounded-lg bg-white/15 px-3 py-2 text-lg font-semibold"
              onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate("/"))}
              aria-label={t("Volver")}
            >
              ←
            </button>
          )}
          <Link to="/" className="whitespace-nowrap text-lg font-bold tracking-wide">
            对货<span className="hidden min-[420px]:inline"> · {t("Albaranes")}</span>
          </Link>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/ajustes" className="flex items-center gap-2 whitespace-nowrap rounded-lg bg-white/15 px-3 py-2 text-base font-semibold" aria-label={t("Ajustes")}>
            <span className={`inline-block h-3 w-3 rounded-full ${dot}`} />
            {t("Ajustes")}
          </Link>
          <button
            type="button"
            className="whitespace-nowrap rounded-lg bg-white/15 px-3 py-2 text-base font-semibold"
            onClick={() => setLang(getLang() === "es" ? "zh" : "es")}
            aria-label={t("Idioma")}
          >
            {getLang() === "es" ? "中文" : "Español"}
          </button>
        </div>
      </header>
      <main className="flex-1 px-4 py-4 pb-28">{children}</main>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto grid max-w-3xl grid-cols-4">
          {NAV.map((n) => {
            const active = n.to === "/" ? pathname === "/" : pathname.startsWith(n.to);
            return (
              <Link
                key={n.to}
                to={n.to}
                className={`flex items-center justify-center px-1 py-4 text-center text-base font-bold leading-tight ${active ? "bg-blue-50 text-blue-700" : "text-slate-600"}`}
              >
                {t(n.label)}
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
