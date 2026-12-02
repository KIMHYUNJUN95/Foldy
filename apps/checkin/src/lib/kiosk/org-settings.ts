import "server-only";

import type { CheckinServiceClient } from "../supabase/service";

// 회사별 설정(public.organization_settings) 중 태블릿에 필요한 칸만 — PMS 0-A-1 ④. 본 앱 src/lib/org-settings.ts 와 같은 규칙:
//   * 행이 없으면 새 회사 기본값 = 띠(MRZ) 필수.
//   * 표가 아직 없으면(마이그레이션 202612020007 전 — 42P01 · PGRST205) 「env 를 따른다」 = 회사 칸은 꺼진 것으로(지금 동작 그대로).
//   * 그 밖의 읽기 오류 · 예외는 닫힌 쪽 = 띠 필수(2026-12-02 검토 M1).
export async function readOrgRequiresMrz(db: CheckinServiceClient, organizationId: string): Promise<boolean> {
  try {
    const { data, error } = await db
      .schema("public")
      .from("organization_settings")
      .select("checkin_kiosk_require_mrz")
      .eq("organization_id", organizationId)
      .maybeSingle();
    if (error) {
      const missingTable = error.code === "42P01" || error.code === "PGRST205";
      console.error("[kiosk] organization_settings read failed", { code: error.code, fallback: missingTable ? "env" : "closed" });
      return !missingTable;
    }
    if (!data) return true;
    return (data as { checkin_kiosk_require_mrz?: boolean }).checkin_kiosk_require_mrz !== false;
  } catch {
    console.error("[kiosk] organization_settings read threw — closed");
    return true;
  }
}
