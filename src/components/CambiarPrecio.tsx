/** Botón «Cambiar el precio» de un producto escaneado, su ventana y cómo va el cambio en la caja. */
import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import type { CatalogProduct } from "../lib/catalog";
import { getMeta, type CatalogMeta } from "../lib/db";
import { formatEur } from "../lib/num";
import { cambiarPrecioDeVenta, cambioDePrecio, cambioRaro, revisarCambioDePrecio } from "../lib/precioCaja";
import { parseSalePrice } from "../lib/salePrice";
import { t } from "../lib/i18n";
import { useBackToClose } from "../lib/backToClose";
import Icon from "./Icon";

/** La caja suele tardar menos de un minuto */
const CAJA_NO_CONTESTA_MS = 3 * 60 * 1000;
const AVISO_HECHO_MS = 5 * 60 * 1000;

interface Props {
  product: CatalogProduct;
  /** Con la ventana abierta no se escanea: el producto no debe cambiar mientras se escribe */
  onEditing?: (editing: boolean) => void;
}

export default function CambiarPrecio({ product, onEditing }: Props) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  // Sin el agente de Bohao (productos subidos con un Excel) el precio no llegaría a ninguna caja
  const conCaja = useLiveQuery(async () => !!(await getMeta<CatalogMeta>("catalog"))?.updatedAt, []);
  const cambio = useLiveQuery(() => cambioDePrecio(product.key), [product.key]);
  const enviando = cambio?.estado === "enviando";

  useEffect(() => {
    if (!enviando) return;
    const mirar = () => {
      setNow(Date.now());
      revisarCambioDePrecio(product.key).catch((e) => console.warn("Precio: la caja aún no ha contestado", e));
    };
    mirar();
    const timer = setInterval(mirar, 4000);
    return () => clearInterval(timer);
  }, [enviando, product.key]);
  useEffect(() => {
    onEditing?.(open);
    return () => onEditing?.(false);
  }, [open, onEditing]);

  if (!conCaja) return null;
  const hecho = cambio?.estado === "hecho" && cambio.pvp === product.pvp && now - cambio.at < AVISO_HECHO_MS;
  return (
    <div className="space-y-2">
      {enviando && (
        <p role="status" className="rounded-2xl bg-amber-50 p-3 text-center text-lg font-semibold text-amber-900">
          {formatEur(cambio.pvp)} · {now - cambio.at > CAJA_NO_CONTESTA_MS ? t("La caja no contesta. Si está apagada, el precio se cambiará solo al encenderla.") : t("Enviando a la caja…")}
        </p>
      )}
      {hecho && (
        <p role="status" className="flex items-center justify-center gap-2 rounded-2xl bg-emerald-50 p-3 text-lg font-semibold text-emerald-800">
          <Icon name="check" /> {formatEur(cambio.pvp)} · {t("Ya está en la caja")}
        </p>
      )}
      {cambio?.estado === "error" && (
        <p role="alert" className="rounded-2xl bg-red-50 p-3 text-center text-lg font-semibold text-red-700">
          {formatEur(cambio.pvp)} · {t("La caja no ha podido cambiar el precio. Inténtalo otra vez.")}
        </p>
      )}
      <button type="button" className="btn-secondary min-h-15 w-full" onClick={() => setOpen(true)}>
        {product.pvp ? t("Cambiar el precio") : t("Poner precio")}
      </button>
      {open && <Ventana product={product} onClose={() => setOpen(false)} />}
    </div>
  );
}

function Ventana({ product, onClose }: { product: CatalogProduct; onClose: () => void }) {
  useBackToClose(onClose);
  const [text, setText] = useState("");
  const [seguro, setSeguro] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const parsed = parseSalePrice(text);
  const pvp = parsed.ok && parsed.value ? parsed.value : null;

  async function guardar() {
    if (pvp == null || saving) return;
    if (!seguro && cambioRaro(product.pvp, pvp)) return setSeguro(true);
    setSaving(true);
    setError("");
    try {
      await cambiarPrecioDeVenta(product, pvp);
      onClose();
    } catch (e) {
      console.error(e);
      setError("No se ha cambiado el precio. Mira si hay internet e inténtalo otra vez.");
      setSaving(false);
    }
  }

  // Arriba de la pantalla: abajo, el teclado del móvil taparía el botón
  return (
    <div className="fixed inset-0 z-40 !m-0 flex items-start justify-center bg-black/40" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label={t("Cambiar el precio")}
        className="max-h-[100dvh] w-full max-w-3xl space-y-3 overflow-y-auto rounded-b-3xl bg-white p-5 pt-[max(1.25rem,env(safe-area-inset-top))] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          void guardar();
        }}
      >
        <div>
          <div className="text-xl font-bold">{product.name || product.ean}</div>
          <div className="text-lg text-slate-700">
            {t("Precio de ahora")}: <b>{formatEur(product.pvp)}</b>
          </div>
        </div>
        <label className="block">
          <span className="label">{t("Precio de venta nuevo (€)")}</span>
          <input
            autoFocus
            autoComplete="off"
            className="input text-center text-3xl font-bold"
            inputMode="decimal"
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setSeguro(false);
            }}
          />
        </label>
        {text.trim() !== "" && pvp == null && <p role="alert" className="text-base font-semibold text-red-700">{t("Escribe el precio, por ejemplo 3,50")}</p>}
        {seguro && <p role="alert" className="rounded-2xl bg-amber-50 p-3 text-lg font-semibold text-amber-900">{t("Es muy distinto del precio de ahora. ¿Seguro que está bien?")}</p>}
        {error && <p role="alert" className="rounded-2xl bg-red-50 p-3 text-lg font-semibold text-red-700">{t(error)}</p>}
        <div className="flex gap-2">
          <button type="button" className="btn-secondary flex-1" onClick={onClose}>
            {t("Cancelar")}
          </button>
          <button type="submit" className="btn-primary flex-[2]" disabled={pvp == null || saving}>
            {pvp == null ? t("Cambiar el precio") : `${seguro ? t("Sí, cambiar a") : t("Cambiar a")} ${formatEur(pvp)}`}
          </button>
        </div>
      </form>
    </div>
  );
}
