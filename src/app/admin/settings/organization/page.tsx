import { redirect } from "next/navigation";
import { requireAdminSession } from "@/lib/admin-session";
import { OPS_HOME_PATH } from "@/lib/onboarding-landing";

/**
 * 예전 「설정 › 회사」 주소 — G5 에서 회사 만들기 · 이름 · 지우기가 운영자 콘솔(/ops)로 옮겨 갔다(17e §8 ①).
 * 북마크 · 예전 알림 링크가 깨지지 않게 운영자는 /ops, 그 밖의 사람은 설정 첫 화면으로 보낸다.
 */
export default async function AdminOrganizationSettingsPage() {
  const session = await requireAdminSession();
  redirect(session.user.platformOperator ? OPS_HOME_PATH : "/admin/settings");
}
