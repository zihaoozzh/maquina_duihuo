/** Selector de idioma como texto azul «中文 | Español»; el idioma actual va en negrita y subrayado. */
import { getLang, setLang, t } from "../lib/i18n";

export default function LangSwitch() {
  const lang = getLang();
  const cur = "font-bold underline underline-offset-4";
  return (
    <button type="button" className="min-h-12 whitespace-nowrap px-3 text-base font-semibold text-blue-700" onClick={() => setLang(lang === "es" ? "zh" : "es")} aria-label={t("Idioma")}>
      <span className={lang === "zh" ? cur : ""}>中文</span> | <span className={lang === "es" ? cur : ""}>Español</span>
    </button>
  );
}
