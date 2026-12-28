import { tr } from "@/i18n/tr";
import { useTr } from "@/i18n/useTr";
import { Page } from "@/components/common/Page";
import { EmptyState } from "@/components/common/States";

/** Doctor/admin only. The backend has no district figures yet, so the page says so instead of showing made-up ones. */
export function DistrictAnalyticsPage() {
  useTr();
  return (
    <Page title={tr("District Analytics")} subtitle={tr("Screening trends by district")}>
      <EmptyState title={tr("No district data yet")} text={tr("District figures will appear here once real screening data is available for them.")} />
    </Page>
  );
}
