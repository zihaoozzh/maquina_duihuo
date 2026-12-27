import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import Scanner from "../components/Scanner";
import KeyboardScan from "../components/KeyboardScan";
import ProductInfo from "../components/ProductInfo";
import { t } from "../lib/i18n";
import Icon from "../components/Icon";
import PageTitle from "../components/PageTitle";

export default function ScanPage() {
  const [params] = useSearchParams();
  // Desde «Dónde es más barato» se llega con el código ya puesto
  const [code, setCode] = useState(params.get("codigo") ?? "");
  const [typed, setTyped] = useState("");
  const [editing, setEditing] = useState(false);
  const typedRef = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-4">
      {!editing && <KeyboardScan onCode={setCode} />}
      <PageTitle>{t("Escanear producto")}</PageTitle>
      <Scanner onCode={(c) => setCode(c)} paused={editing} />
      <p className="text-center text-sm text-slate-600">{t("Apunta la cámara al código de barras")}</p>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.trim()) setCode(typed.trim());
          typedRef.current?.select(); // el siguiente código sustituye a este; si no, la pistola los juntaba
        }}
      >
        <input
          ref={typedRef}
          autoComplete="off"
          className="input"
          inputMode="numeric"
          placeholder={t("Escribir código")}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <button className="btn-primary shrink-0 whitespace-nowrap" type="submit">
          <Icon name="search" /> {t("Buscar")}
        </button>
      </form>
      {code && <ProductInfo code={code} onEditing={setEditing} />}
    </div>
  );
}
