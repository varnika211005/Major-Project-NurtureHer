import { Page } from "@/components/common/Page";
import { ChatWorkspace } from "@/components/chat/ChatWorkspace";
import { useLanguage } from "@/context/useLanguage";

export function Coach() {
  const { t } = useLanguage();

  return (
    <Page title={t.coach.title} subtitle={t.coach.subtitle}>
      <ChatWorkspace role="mother" />
    </Page>
  );
}

export const CoachPage = Coach;
