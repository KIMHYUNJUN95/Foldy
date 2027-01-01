"use server";


// 현장(모바일) 분실물 처리 — 상태 변경 + 처리 메모 + 증빙 사진.
// 2026-07-15 신설. 그 전까지 모바일 상세는 상태를 "보여주기만" 했고(읽기 전용 진행바), 상태를
// 바꿀 경로가 없었다. 수리·점검(202607160001)과 동일한 매커니즘을 분실물에 이식한다.
//
// 핵심 요구사항: "반환은 등록자와 무관하게 누구나 처리할 수 있고, 누가·언제 처리했는지 기록으로 남는다."
//   → 권한 = 권한 키 `lost_found.handle` 하나(역할 기본: 대표 · 전무 · 오피스 · CS · 현장 관리자. 아르바이트 · 아르바이트 리더는
//     역할로 못 받고 사람마다 켠다, 2026-10-21). 신고자 본인이라고 상태를 바꿀 수 있는 건 아니다 — DB 트리거
//     `enforce_lost_item_processing`(202611100001)이 키 없는 사람의 처리 칸 변경을 막는다. 앱에서 먼저 끊고 RLS · 트리거가 최종
//     게이트다. RLS가 행을 걸러내면 Supabase는 "0행 + 에러 없음"을 돌려주므로 영향 행 수를 반드시 확인한다.
//   현장이 넘길 수 있는 상태는 `isValidLostItemTransition`(`@/lib/lost-found-handling`) 하나가 정한다 — 보관 중 → 폐기 예정은 못 한다.

// 본체는 `src/lib/lost-item-handling-ops.ts` 에 있다(2027-01-02, docs/planning/23a §7-30) — 직원 앱 API 도 같은 함수를 부른다.
// 이 파일은 쿠키 세션을 읽어 넘기는 껍데기다: 세션이 없으면 `forbidden`, 있으면 지금까지 쓰던 클라이언트를 그대로 넘긴다.

import { updateLostItemHandlingCore, type LostItemHandlingInput, type LostItemHandlingResult } from "@/lib/lost-item-handling-ops";
import { getCurrentAppSession } from "@/lib/session";
import { getSessionSupabaseClient } from "@/lib/supabase/server";

export type { LostItemHandlingInput, LostItemHandlingResult } from "@/lib/lost-item-handling-ops";

export async function updateLostItemHandling(input: LostItemHandlingInput): Promise<LostItemHandlingResult> {
  const session = await getCurrentAppSession();
  if (!session) return { ok: false, error: "forbidden" };
  return updateLostItemHandlingCore(session, await getSessionSupabaseClient(session), input);
}
