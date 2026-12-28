import { redirect } from "next/navigation";

import { MobileSlackScreen } from "../../slack-screen";

export const dynamic = "force-dynamic";

const SLACK = "/mobile/settings/integrations/slack";

// 자리 이름은 영문 · 숫자 · `.` · `_` 뿐이라 정상 주소에는 `%` 가 없다 — 있을 때만 한 번 풀어 두 번 풀지 않는다.
function slotOf(raw: string): string | null {
  if (!raw.includes("%")) return raw;
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

// 모바일 설정 › 연결 › Slack › 리포트 채널 하나 — 보내는 채널 · 시험 발송 · 채널 바꾸기(BottomSheet). 리포트 자리가 아니면 Slack 상세로 보낸다.
export default async function MobileSlackReportPage({ params }: { params: Promise<{ slot: string }> }) {
  const { slot } = await params;
  const decoded = slotOf(slot);
  if (!decoded) redirect(SLACK);
  return <MobileSlackScreen path={`${SLACK}/reports/${encodeURIComponent(decoded)}`} view={{ kind: "report", slot: decoded }} focus={null} />;
}
