/**
 * Ayuda corta, con dibujos, para pasar un albarán de Weixin a 对货.
 * - Android: con la app instalada, «用其他应用打开 / Compartir» → 对货, y el albarán se lee solo.
 * - iPhone: Apple no deja que una web-app reciba archivos de otras apps; se guarda en Archivos
 *   y se elige desde 对货 (sale el primero en «Recientes»).
 */
import { useState, type ReactNode } from "react";
import { t } from "../lib/i18n";
import { currentPlatform, installApp, isInstalled, useCanInstall, type Platform } from "../lib/install";
import Icon from "./Icon";

const BLUE = "#2453e6";
const GREEN = "#07c160"; // verde de Weixin

/** Marco de móvil para los dibujos */
function Phone({ children }: { children: ReactNode }) {
  return (
    <svg viewBox="0 0 80 120" className="h-28 w-20 shrink-0" aria-hidden="true">
      <rect x="2" y="2" width="76" height="116" rx="12" fill="#fff" stroke="#cbd5e1" strokeWidth="2" />
      <rect x="30" y="7" width="20" height="3" rx="1.5" fill="#e2e8f0" />
      {children}
    </svg>
  );
}

/** El dedo que toca */
const Tap = ({ x, y }: { x: number; y: number }) => (
  <g>
    <circle cx={x} cy={y} r="9" fill={BLUE} opacity="0.18" />
    <circle cx={x} cy={y} r="4.5" fill={BLUE} />
  </g>
);

function DrawMenu() {
  return (
    <Phone>
      <rect x="8" y="15" width="64" height="12" rx="3" fill="#f1f5f9" />
      <circle cx="62" cy="21" r="5" fill="#fff" stroke="#94a3b8" />
      <text x="62" y="23.5" fontSize="8" textAnchor="middle" fill="#334155">⋯</text>
      <rect x="18" y="40" width="44" height="54" rx="4" fill="#ecfdf5" stroke={GREEN} />
      <text x="40" y="66" fontSize="10" textAnchor="middle" fill={GREEN} fontWeight="bold">XLS</text>
      <rect x="24" y="74" width="32" height="4" rx="2" fill="#bbf7d0" />
      <Tap x={62} y={21} />
    </Phone>
  );
}

function DrawOpenWith() {
  return (
    <Phone>
      <rect x="2" y="56" width="76" height="62" rx="10" fill="#f8fafc" />
      {[66, 80, 94].map((y) => (
        <rect key={y} x="10" y={y} width="60" height="10" rx="3" fill="#fff" stroke="#e2e8f0" />
      ))}
      <rect x="10" y="94" width="60" height="10" rx="3" fill="#dbeafe" stroke={BLUE} />
      <text x="36" y="101.3" fontSize="5.6" textAnchor="middle" fill={BLUE} fontWeight="bold">用其他应用打开</text>
      <Tap x={64} y={99} />
    </Phone>
  );
}

function DrawApps({ highlight }: { highlight: "app" | "files" }) {
  const icons = [
    { x: 12, y: 74, c: "#e2e8f0" },
    { x: 33, y: 74, c: "#e2e8f0" },
    { x: 54, y: 74, c: "#e2e8f0" },
  ];
  return (
    <Phone>
      <rect x="2" y="60" width="76" height="58" rx="10" fill="#f8fafc" />
      {icons.map((i) => (
        <rect key={i.x} x={i.x} y={i.y} width="14" height="14" rx="4" fill={i.c} />
      ))}
      {highlight === "app" ? (
        <>
          <rect x="31" y="72" width="18" height="18" rx="5" fill={BLUE} />
          <text x="40" y="84.5" fontSize="10" textAnchor="middle" fill="#fff" fontWeight="bold">对</text>
          <Tap x={45} y={86} />
        </>
      ) : (
        <>
          <rect x="31" y="72" width="18" height="18" rx="5" fill="#fff" stroke={BLUE} />
          <path d="M34 78h5l2 2h6v7H34z" fill="#60a5fa" />
          <Tap x={45} y={86} />
        </>
      )}
      <rect x="12" y="98" width="56" height="4" rx="2" fill="#e2e8f0" />
    </Phone>
  );
}

function DrawRecent() {
  return (
    <Phone>
      <rect x="8" y="16" width="40" height="6" rx="3" fill="#cbd5e1" />
      {[30, 46, 62, 78].map((y, i) => (
        <g key={y}>
          <rect x="8" y={y} width="64" height="12" rx="3" fill={i === 0 ? "#dbeafe" : "#f8fafc"} stroke={i === 0 ? BLUE : "#e2e8f0"} />
          <rect x="11" y={y + 2.5} width="7" height="7" rx="1.5" fill={i === 0 ? GREEN : "#cbd5e1"} />
          <rect x="22" y={y + 4.5} width={i === 0 ? 34 : 26} height="3" rx="1.5" fill={i === 0 ? BLUE : "#cbd5e1"} />
        </g>
      ))}
      <Tap x={60} y={36} />
    </Phone>
  );
}

function Step({ n, draw, children }: { n: number; draw: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-2xl bg-slate-50 p-3">
      {draw}
      <div className="min-w-0 flex-1">
        <span className="mb-1 grid h-6 w-6 place-items-center rounded-full bg-[var(--brand)] text-xs font-bold text-white">{n}</span>
        <p className="text-[15px] leading-snug text-slate-700">{children}</p>
      </div>
    </li>
  );
}

export default function WeixinHelp({ onPick }: { onPick: () => void }) {
  const detected = currentPlatform();
  const [platform, setPlatform] = useState<Platform>(detected === "other" ? "android" : detected);
  const canInstall = useCanInstall();
  const installed = isInstalled();

  return (
    <section className="card space-y-3">
      <div className="flex items-center gap-2">
        <span className="grid h-8 w-8 place-items-center rounded-lg text-white" style={{ background: GREEN }}>
          <Icon name="file" className="h-4 w-4" />
        </span>
        <h2 className="flex-1 font-bold">{t("¿Te lo han mandado por Weixin?")}</h2>
      </div>
      <div className="grid grid-cols-2 gap-1 rounded-2xl bg-slate-100 p-1 text-sm font-semibold">
        {(["android", "ios"] as const).map((p) => (
          <button
            key={p}
            type="button"
            className={`rounded-lg py-2 transition ${platform === p ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}
            onClick={() => setPlatform(p)}
          >
            {p === "android" ? "Android" : "iPhone"}
          </button>
        ))}
      </div>

      {platform === "android" ? (
        <>
          {!installed && (
            <div className="rounded-2xl bg-blue-50 p-3 text-sm text-blue-900">
              <p className="font-semibold">{t("Primero, instala 对货 en el móvil (solo una vez).")}</p>
              {canInstall ? (
                <button type="button" className="btn-primary mt-2 w-full" onClick={() => void installApp()}>
                  <Icon name="download" /> {t("Instalar 对货")}
                </button>
              ) : (
                <p className="mt-1">{t("En Chrome: menú ⋮ → «Instalar aplicación» o «Añadir a pantalla de inicio».")}</p>
              )}
            </div>
          )}
          <ol className="space-y-2">
            <Step n={1} draw={<DrawMenu />}>
              {t("En Weixin, abre el archivo y toca «⋯» arriba a la derecha.")}
            </Step>
            <Step n={2} draw={<DrawOpenWith />}>
              {t("Toca «用其他应用打开» (abrir con otra app).")}
            </Step>
            <Step n={3} draw={<DrawApps highlight="app" />}>
              {t("Elige «对货». El albarán se lee solo.")}
            </Step>
          </ol>
        </>
      ) : (
        <ol className="space-y-2">
          <Step n={1} draw={<DrawOpenWith />}>
            {t("En Weixin, abre el archivo, toca «⋯» y luego «用其他应用打开».")}
          </Step>
          <Step n={2} draw={<DrawApps highlight="files" />}>
            {t("Toca «Guardar en Archivos» y luego «Guardar».")}
          </Step>
          <Step n={3} draw={<DrawRecent />}>
            <>
              {t("Vuelve a 对货, toca «Elegir archivo» y toca el primero de «Recientes».")}
              <button type="button" className="btn-secondary mt-2 w-full" onClick={onPick}>
                <Icon name="file" /> {t("Elegir archivo")}
              </button>
            </>
          </Step>
        </ol>
      )}
    </section>
  );
}
