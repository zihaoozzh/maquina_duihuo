import { useRef, useState } from "react";
import Scanner from "../components/Scanner";
import KeyboardScan from "../components/KeyboardScan";
import ProductInfo from "../components/ProductInfo";
import { t } from "../lib/i18n";
import PageTitle from "../components/PageTitle";

export default function ScanPage() {
  const [code, setCode] = useState("");
  const [typed, setTyped] = useState("");
  const [editing, setEditing] = useState(false);
  const typedRef = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-4">
      {!editing && <KeyboardScan onCode={setCode} />}
      <PageTitle>{t("Ver precio")}</PageTitle>
      <Scanner onCode={(c) => setCode(c)} paused={editing} compact />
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
          placeholder={t("O escribe el código")}
          aria-label={t("O escribe el código")}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <button className="btn-secondary shrink-0" type="submit">
          {t("Buscar")}
        </button>
      </form>
      {code ? <ProductInfo code={code} onEditing={setEditing} /> : <p className="px-1 text-center text-lg text-slate-700">{t("Enfoca el código de barras del producto y verás su precio")}</p>}
    </div>
  );
}
