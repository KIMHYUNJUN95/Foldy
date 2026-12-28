import { MobileSlackScreen } from "../slack-screen";

export const dynamic = "force-dynamic";

// 모바일 설정 › 연결 › Slack › 예비 웹훅 URL — 바꾸기 권한이 없으면 Slack 상세로 보낸다.
export default async function MobileSlackBackupPage() {
  return <MobileSlackScreen path="/mobile/settings/integrations/slack/backup" view={{ kind: "backup" }} focus={null} />;
}
