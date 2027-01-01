"use server";


// 현장(모바일) 수리·점검 처리 — 상태 변경 + 처리 메모 + 완료 사진.
// 2026-07-14 신설. 그 전까지 모바일 상세는 상태를 "보여주기만" 했고, 상태를 바꿀 수 있는 경로는
// 어드민 상세 페이지 하나뿐이었다 — 문서(08-maintenance-workflow.md → Status Change Permission)가
// 못박은 "현장이 모바일에서 처리한다"가 구현된 적이 없었다.
//
// 권한: 권한 키 `maintenance_status_change` 하나(역할 기본: 대표 · 전무 · 오피스 · CS · 현장 관리자. 아르바이트 · 아르바이트 리더는
// 역할로 못 받고 사람마다 켠다, 2026-10-21). 신고자 본인이라고 상태를 바꿀 수 있는 건 아니다 — DB 트리거
// `enforce_maintenance_report_processing`(202611100001)이 키 없는 사람의 처리 칸 변경을 막는다. 앱 레벨에서 먼저 막고, DB의 RLS
// UPDATE 정책 · 트리거가 최종 게이트다. RLS가 진짜 방어선이므로 영향 행 수를 반드시 확인한다 —
// RLS가 행을 걸러내면 Supabase는 "0행 업데이트 + 에러 없음"을 돌려주기 때문에, 행 수를 안 보면
// 권한 없는 사용자에게도 "변경됨"이라고 응답하게 된다(구 어드민 액션의 실제 버그).

// 본체는 `src/lib/maintenance-handling-ops.ts` 에 있다(2027-01-02, docs/planning/23a §7-30) — 직원 앱 API 도 같은 함수를 부른다.
// 이 파일은 쿠키 세션을 읽어 넘기는 껍데기다: 세션이 없으면 `forbidden`, 있으면 지금까지 쓰던 클라이언트를 그대로 넘긴다.

import { updateMaintenanceHandlingCore, type MaintenanceHandlingInput, type MaintenanceHandlingResult } from "@/lib/maintenance-handling-ops";
import { getCurrentAppSession } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";

export type { MaintenanceHandlingInput, MaintenanceHandlingResult } from "@/lib/maintenance-handling-ops";

export async function updateMaintenanceHandling(input: MaintenanceHandlingInput): Promise<MaintenanceHandlingResult> {
  const session = await getCurrentAppSession();
  if (!session) return { ok: false, error: "forbidden" };
  return updateMaintenanceHandlingCore(session, await getSupabaseServerClient(), input);
}
