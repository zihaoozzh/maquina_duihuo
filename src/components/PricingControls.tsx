/** Ajustes de precios de un albarán: IVA (incluido o no, tipo). El precio unitario es siempre sin descuento. */
import { IVA_RATES, rateOf, type Pricing } from "../lib/pricing";
import { t } from "../lib/i18n";

interface Props {
  value: Pricing;
  onChange: (patch: Required<Pricing>) => void;
}

export default function PricingControls({ value, onChange }: Props) {
  const cur: Required<Pricing> = { pricesWithIva: !!value.pricesWithIva, ivaRate: rateOf(value), discountOff: false };
  const set = (patch: Partial<Pricing>) => onChange({ ...cur, ...patch });
  const seg = (on: boolean) => `flex-1 rounded-lg px-3 py-3 text-base font-semibold ${on ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-700"}`;

  return (
    <div className="card space-y-3">
      <h3 className="text-lg font-bold">{t("Los precios del albarán")}</h3>
      <div>
        <div className="label text-base">{t("¿Llevan IVA los precios?")}</div>
        <div className="flex gap-2">
          <button type="button" className={seg(!cur.pricesWithIva)} onClick={() => set({ pricesWithIva: false })}>
            {t("No llevan IVA (se suma)")}
          </button>
          <button type="button" className={seg(cur.pricesWithIva)} onClick={() => set({ pricesWithIva: true })}>
            {t("Ya llevan IVA")}
          </button>
        </div>
      </div>
      <div>
        <div className="label text-base">{t("Tipo de IVA")}</div>
        <div className="flex gap-2">
          {IVA_RATES.map((r) => (
            <button key={r} type="button" className={seg(cur.ivaRate === r)} onClick={() => set({ ivaRate: r })}>
              {r === 0 ? t("Sin IVA") : `${r}%`}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
