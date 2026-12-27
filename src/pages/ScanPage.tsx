/** Ver un precio: primero la cámara; al leer un código, solo el producto. Nunca las dos cosas a la vez. */
import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import Scanner from "../components/Scanner";
import KeyboardScan from "../components/KeyboardScan";
import CodeEntry from "../components/CodeEntry";
import ProductInfo from "../components/ProductInfo";
import { useHelp } from "../lib/help";
import { t } from "../lib/i18n";

export default function ScanPage() {
  const navigate = useNavigate();
  // El producto va en la dirección: así «Volver» y el botón atrás del móvil llevan otra vez a la cámara
  const [params, setParams] = useSearchParams();
  const code = params.get("codigo") ?? "";
  const [typed, setTyped] = useState("");
  const [noCamera, setNoCamera] = useState(false);
  const show = (c: string) => c && setParams({ codigo: c });

  useHelp(code ? ["Aquí ves a cuánto se vende este producto.", "Si quieres poner otro precio, pulsa «Cambiar el precio»."] : null);

  if (code)
    return (
      <ProductInfo code={code}>
        <KeyboardScan onCode={(c) => setParams({ codigo: c }, { replace: true })} />
        <button type="button" className="btn-primary w-full" onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : setParams({}, { replace: true }))}>
          {t("Mirar otro producto")}
        </button>
      </ProductInfo>
    );
  return (
    <div className="space-y-4">
      <h1 className="px-1 text-2xl font-extrabold leading-snug text-slate-900">{t("Enfoca el código de barras")}</h1>
      <KeyboardScan onCode={show} />
      <Scanner onCode={show} onNoCamera={() => setNoCamera(true)} />
      <CodeEntry value={typed} onChange={setTyped} onSubmit={() => show(typed.trim())} noCamera={noCamera} label={t("Escribe los números que hay debajo de las barras")} />
    </div>
  );
}
