import PageTitle from "../components/PageTitle";
import { CheaperList } from "../components/Cheaper";
import { t } from "../lib/i18n";

export default function CheaperPage() {
  return (
    <div className="space-y-4">
      <PageTitle>{t("Dónde es más barato")}</PageTitle>
      <CheaperList />
    </div>
  );
}
