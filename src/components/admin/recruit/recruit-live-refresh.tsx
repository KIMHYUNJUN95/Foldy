"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser";

/**
 * 채용 콘솔 실시간 갱신 (2026-09-09).
 *
 * 지원서는 **웹훅이 아니라 끌어오기(pull)** 로 들어온다 — 서버가 채용 사이트의 Firestore 를 읽어
 * (`/api/recruit/sync`, 5분 주기 + 콘솔 열 때 한 번) `job_applications` 에 넣는다. 그 행이 들어오거나 바뀌는
 * 순간 콘솔이 스스로 갱신된다. 새로고침을 눌러야 보이면 「실시간 연동」이 아니다.
 *
 * **행 데이터는 쓰지 않는다.** 지원서에는 이름·전화·주소·비자가 함께 들어 있어 웹소켓으로 흘리지
 * 않고, 변경이 있었다는 신호만 받아 `router.refresh()` 로 서버 렌더를 다시 받는다. 그래서 화면에
 * 뜨는 값은 마스킹·권한 검사를 전부 통과한 서버 결과 그대로다. 구독 자체도 select RLS 를 통과해야
 * 하므로(같은 회사 + `job_application.read` 권한) 권한 없는 세션은 신호조차 받지 못한다.
 * 2026-12-03 부터 원본(raw_payload) · 이력서 원본 주소 열은 로그인 사용자에게 열 단위로 막혀 있고, 발행 목록도
 * 그 열을 뺀 열만 내보낸다(마이그레이션 202612030101).
 *
 * **끊겼다 다시 붙으면 한 번 새로 받는다(2026-12-03).** 노트북을 덮었다 열거나 와이파이가 바뀌면 소켓이 끊기고,
 * 그 사이 들어온 지원서는 신호가 오지 않는다. 두 번째 이후의 SUBSCRIBED · CHANNEL_ERROR · TIMED_OUT 에서 새로 받는다.
 *
 * 250ms 디바운스는 벌크 상태 전환처럼 한 번에 여러 행이 바뀔 때 새로고침이 그 수만큼 도는 것을
 * 막는다. 탭이 숨겨져 있으면 미뤄 뒀다가 돌아올 때 한 번만 갱신한다 — 보이지 않는 탭을 위해
 * 서버 렌더를 돌리는 건 낭비다.
 *
 * 캘린더(`mobile-calendar-live-view.tsx`)와 같은 패턴이다. 폴링이 아니라 이미 열려 있는 웹소켓
 * 신호라 Vercel 함수 호출이 늘지 않는다.
 *
 * 알려진 한계: 삭제는 신호가 오지 않는다. RLS 가 걸린 테이블에서 realtime 이 DELETE 를 배달하려면
 * `replica identity full` 이 필요한데, 그러면 지워진 행 전체가 WAL 로 나간다. 삭제는 드물고 수동이라
 * 개인정보를 더 흘리는 쪽을 택하지 않았다.
 *
 * 도메인 계약: docs/product/30-recruit-workflow.md
 */
export function RecruitLiveRefresh({ organizationId }: { organizationId: string }) {
  const router = useRouter();
  const refreshTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRefreshRef = useRef(false);
  const subscribedOnceRef = useRef(false);

  /**
   * 콘솔을 여는 순간 한 번 당겨온다.
   *
   * 주기 동기화는 5분마다 돌지만, 담당자가 화면을 여는 그 순간만큼은 「방금 들어온 것까지」 보이는
   * 편이 낫다. 서버가 60초 창으로 스로틀하므로 여러 명이 동시에 열어도 Firestore 를 반복해서
   * 읽지 않는다. 실패해도 화면은 그대로 뜬다 — 이건 부수 갱신이지 렌더 조건이 아니다.
   */
  useEffect(() => {
    void fetch("/api/recruit/sync", { method: "POST", keepalive: true }).catch(() => {});
  }, []);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();

    const scheduleRefresh = () => {
      if (document.visibilityState !== "visible") {
        pendingRefreshRef.current = true;
        return;
      }
      if (refreshTimeoutRef.current) {
        clearTimeout(refreshTimeoutRef.current);
      }
      refreshTimeoutRef.current = setTimeout(() => {
        pendingRefreshRef.current = false;
        router.refresh();
      }, 250);
    };

    const channel = supabase
      .channel(`recruit-applications:${organizationId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "job_applications",
          filter: `organization_id=eq.${organizationId}`,
        },
        () => {
          scheduleRefresh();
        },
      )
      .subscribe((status) => {
        // **다시 붙었을 때만** 새로 받는다. 끊김 · 시간 초과(CHANNEL_ERROR · TIMED_OUT)마다 받으면 연결이 흔들릴 때
        // 새로고침이 줄줄이 돈다 — 클라이언트가 알아서 다시 붙고, 그때 오는 SUBSCRIBED 한 번으로 놓친 변경을 메운다.
        // 첫 연결은 서버 렌더가 막 끝난 직후라 새로 받을 필요가 없다.
        if (status !== "SUBSCRIBED") return;
        if (subscribedOnceRef.current) scheduleRefresh();
        subscribedOnceRef.current = true;
      });

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && pendingRefreshRef.current) {
        scheduleRefresh();
      }
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      if (refreshTimeoutRef.current) {
        clearTimeout(refreshTimeoutRef.current);
      }
      void supabase.removeChannel(channel);
    };
  }, [organizationId, router]);

  return null;
}
