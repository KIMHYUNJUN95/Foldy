/**
 * 회사 바꾸기 화면의 판정 — PC 내 메뉴 · 모바일 시트가 같이 쓴다(PMS 0-B UI, 2026-12-07).
 * 화면은 서버가 실어 준 목록(`session.switchableOrganizations`)만 보고 스스로 권한을 판정하지 않는다.
 * 설계: docs/engineering/17-appendix/17a-0ABE.md 「0-B」
 */

export type OrgSwitchOption = { id: string; name: string };

/** 2곳 이상일 때만 바꾸기 화면을 그린다 — 1곳이면 예전 그대로. */
export function shouldShowOrgSwitch(list: readonly OrgSwitchOption[] | null | undefined): boolean {
  return (list?.length ?? 0) >= 2;
}

/** 「N곳 더」의 N — 지금 회사를 뺀 수. */
export function otherOrganizationCount(list: readonly OrgSwitchOption[], currentId: string): number {
  return list.filter((org) => org.id !== currentId).length;
}

/** 로고 칸 글자 — 이름의 첫 글자(서로게이트 쌍 안전). 이름이 비면 가운뎃점. */
export function orgInitial(name: string): string {
  return Array.from(name.trim())[0] ?? "·";
}

/**
 * 로고 칸 색 — id 로 정해져 늘 같다(회사 데이터에 색 칸이 없다). 흰 글자와 대비 4.5:1 이상인 진한 색만.
 */
const LOGO_COLORS = ["#5a30cf", "#1f6f5c", "#9a3b12", "#2b5aa8", "#8a2f62", "#4a5568", "#6b4e16", "#2f6b2f"] as const;

export function orgLogoColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return LOGO_COLORS[hash % LOGO_COLORS.length];
}

/* ── 누름 → 이동 상태 ── */

/**
 * 실패 종류 — `unavailable` = 서버가 그 회사로는 안 된다고 함(`forbidden` · `invalid`: 회사 정지 · 소속 빠짐 등, 목록이 낡음),
 * `error` = 네트워크 · 그 밖(다시 누르면 될 수 있음).
 */
export type OrgSwitchFailureKind = "unavailable" | "error";

export type OrgSwitchState =
  | { status: "idle" }
  | { status: "pending"; targetId: string }
  | { status: "failed"; targetId: string; kind: OrgSwitchFailureKind };

export const ORG_SWITCH_IDLE: OrgSwitchState = { status: "idle" };

/**
 * 줄을 눌렀을 때 무엇을 할지. 지금 회사 → 닫기. 이동 중 → 무시(두 번 보내기 막기). 그 밖 → 그 회사로 이동 시작.
 */
export function decideOrgPick(
  state: OrgSwitchState,
  targetId: string,
  currentId: string,
): { action: "ignore" } | { action: "close" } | { action: "switch"; next: OrgSwitchState } {
  if (state.status === "pending") return { action: "ignore" };
  if (targetId === currentId) return { action: "close" };
  return { action: "switch", next: { status: "pending", targetId } };
}

/** 서버 오류 코드 → 실패 종류. */
export function orgSwitchFailureKind(error: string): OrgSwitchFailureKind {
  return error === "forbidden" || error === "invalid" ? "unavailable" : "error";
}

/**
 * 서버 결과 뒤 상태 — 성공이면 이동 중 그대로(새로 불러오기까지 줄을 막아 둔다), 실패면 「실패」(줄 되살림 · 빨간 줄).
 * 실패에는 누른 회사(초점 되돌리기)와 종류(안내 문구 · 목록 새로 불러오기)를 남긴다.
 */
export function settleOrgSwitch(
  state: OrgSwitchState,
  result: { ok: true } | { ok: false; error: string },
): OrgSwitchState {
  if (state.status !== "pending") return state;
  if (result.ok) return state;
  return { status: "failed", targetId: state.targetId, kind: orgSwitchFailureKind(result.error) };
}
