import { parseSlackFocus } from "@/lib/integrations/status-rules";

import { MobileSlackScreen } from "./slack-screen";

export const dynamic = "force-dynamic";

// 모바일 설정 › 연결 › Slack(PMS 0-C-3, 문서 56) — 연결 상태 · 알림 채널 · 리포트 채널 · 연결 설정 · 연결 해제. `?focus=` = 그 리포트 줄 강조.
export default async function MobileSlackIntegrationPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const focus = parseSlackFocus(((await searchParams) ?? {}).focus);
  return <MobileSlackScreen path="/mobile/settings/integrations/slack" view={null} focus={focus} />;
}
