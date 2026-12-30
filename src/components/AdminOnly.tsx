/** Solo deja ver la pantalla a las cuentas de administración. */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useAdmin } from "../lib/sharedFormats";
import { t } from "../lib/i18n";
import Icon from "./Icon";

export default function AdminOnly({ children }: { children: ReactNode }) {
  const admin = useAdmin();
  if (admin === null) return <div className="card text-slate-600">…</div>;
  if (!admin)
    return (
      <div className="card space-y-2 text-center text-slate-600">
        <Icon name="shield" className="mx-auto h-10 w-10 text-slate-300" />
        <p className="font-semibold">{t("Solo para las cuentas de administración.")}</p>
        <Link to="/ajustes" className="inline-flex min-h-12 items-center text-base underline">
          {t("Volver")}
        </Link>
      </div>
    );
  return <>{children}</>;
}
