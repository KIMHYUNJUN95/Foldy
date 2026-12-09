import "server-only";

import { selectPlatformNoticeBanners, type PlatformNoticeBanner, type PlatformNoticeRow } from "@/lib/platform-notices";
import { getSupabaseServerClient } from "@/lib/supabase/server";

const COLUMNS = "id, title_ko, title_ja, title_en, body_ko, body_ja, body_en, severity, starts_at, ends_at, updated_at";

/**
 * 지금 기간 안인 Foldy 안내(회사 화면 읽기 전용 띠용, 0-G G4). 로그인한 사용자 클라이언트로 읽는다 — 읽기 정책이 기간을 다시 거른다.
 * 읽기가 실패해도 화면은 열려야 하므로 빈 목록(경고만 남김). 회사 데이터 아님.
 */
export async function getActivePlatformNotices(locale: string, now: Date = new Date()): Promise<PlatformNoticeBanner[]> {
  try {
    const supabase = await getSupabaseServerClient();
    const iso = now.toISOString();
    const { data, error } = await supabase
      .from("platform_notices")
      .select(COLUMNS)
      .lte("starts_at", iso)
      .gt("ends_at", iso)
      .order("starts_at", { ascending: false })
      .limit(20);
    if (error) {
      console.warn("[platform-notices] read failed", error.code);
      return [];
    }
    return selectPlatformNoticeBanners((data ?? []) as PlatformNoticeRow[], locale, now);
  } catch (error) {
    console.warn("[platform-notices] read threw", error instanceof Error ? error.name : typeof error);
    return [];
  }
}
