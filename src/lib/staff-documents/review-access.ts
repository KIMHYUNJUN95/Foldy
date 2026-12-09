import "server-only";
import type { AppSession } from "@/lib/session";
import { actorCanManageUsersInOrg } from "@/lib/user-management-access";

/**
 * 재류카드 확인 · 다시 요청 · 관리자 대신 올리기의 문 — `staff_documents.view` + 사용자 관리(화면 문과 같다).
 * 두 액션(`account/id-card`, `actions/staff-documents`)이 같이 쓴다. docs/product/41 §4
 */
export async function canReviewStaffDocuments(session: Pick<AppSession, "capabilities" | "organization" | "user">): Promise<boolean> {
  if (!session.capabilities.includes("staff_documents.view")) return false;
  return actorCanManageUsersInOrg(session.user.id, session.user.role, session.organization.id);
}

/**
 * 특정 사람의 서류를 확인 · 다시 요청 · 대신 올리기 · 지우기 할 수 있는가 — `canReviewStaffDocuments` + **자기 서류가 아님**.
 * 자기 서류는 누구도 스스로 승인하지 않는다(예전 개발자 예외 없앰 — 0-G G1, 17e §5-1 G-D4). 다른 승인자가 본다.
 */
export async function canReviewStaffDocumentOf(
  session: Pick<AppSession, "capabilities" | "organization" | "user">,
  subjectUserId: string,
): Promise<boolean> {
  if (!subjectUserId || subjectUserId === session.user.id) return false;
  return canReviewStaffDocuments(session);
}
