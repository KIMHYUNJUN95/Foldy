import { describe, expect, it } from "vitest";

import { getDictionary } from "@/lib/i18n";
import { adminNotificationDestination, resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import { adminFeatureCounts, type AdminNotificationView } from "@/lib/notifications/admin-views";
import { notificationTypeLabel } from "@/lib/notifications/display";
import type { NotificationType } from "@/lib/notifications/types";
import {
  canClaim,
  formatCountdown,
  incidentClaimReducer,
  incidentPhase,
  incidentRefOf,
  incidentRemainingMs,
  incidentRowStatus,
  incidentStepKey,
  incidentStepWaitMinutes,
  initialClaimState,
  isUrgentView,
  type IncidentSnapshot,
} from "@/lib/notifications/urgent";

// N4 알림 보이기 — 급한 알림 시트 · 목록 · PC 토스트가 같이 쓰는 순수 함수(docs/product/14 「N4 알림 보이기」).

const T0 = Date.parse("2026-12-14T06:00:00.000Z");

function snap(extra: Partial<IncidentSnapshot> = {}): IncidentSnapshot {
  return {
    incidentId: "11111111-1111-4111-8111-111111111111",
    incidentKey: "maintenance.urgent:abc",
    status: "open",
    takenByName: null,
    takenByMe: false,
    takenAt: null,
    step: 1,
    nextStep: 2,
    stepStartedAt: new Date(T0).toISOString(),
    waitMinutes: 10,
    receivedNow: 3,
    ...extra,
  };
}

describe("남은 시간", () => {
  it("단계 시작 + 회사 · 사건 분 − 지금", () => {
    expect(incidentRemainingMs(snap(), T0 + 2 * 60_000 + 18_000)).toBe(7 * 60_000 + 42_000);
    expect(formatCountdown(7 * 60_000 + 42_000)).toBe("7:42");
  });

  it("지났으면 0 · 초는 올림", () => {
    expect(incidentRemainingMs(snap(), T0 + 11 * 60_000)).toBe(0);
    expect(formatCountdown(400)).toBe("0:01");
    expect(formatCountdown(0)).toBe("0:00");
    expect(formatCountdown(75 * 60_000)).toBe("75:00");
  });

  it("넘길 곳이 없거나 · 맡았거나 · 분이 없으면 null", () => {
    expect(incidentRemainingMs(snap({ nextStep: null }), T0)).toBeNull();
    expect(incidentRemainingMs(snap({ status: "taken" }), T0)).toBeNull();
    expect(incidentRemainingMs(snap({ waitMinutes: null }), T0)).toBeNull();
    expect(incidentRemainingMs(snap({ stepStartedAt: "nope" }), T0)).toBeNull();
  });

  it("단계 분: ① 기본 · ② 부터 final ?? 기본 (SQL 과 같은 규칙)", () => {
    expect(incidentStepWaitMinutes(1, 5, 10)).toBe(5);
    expect(incidentStepWaitMinutes(2, 5, 10)).toBe(10);
    expect(incidentStepWaitMinutes(2, 5, null)).toBe(5);
    expect(incidentStepWaitMinutes(1, null, 10)).toBeNull();
  });

  it("단계 이름은 역할이 아니라 단계 키", () => {
    expect([1, 2, 3, 4].map(incidentStepKey)).toEqual(["onShift", "everyone", "admins", "admins"]);
  });
});

describe("맡음 상태", () => {
  it("모양: 열림 · 넘어감 · 맡음 · 해결됨", () => {
    expect(incidentPhase(snap())).toBe("open");
    expect(incidentPhase(snap({ step: 2 }))).toBe("escalated");
    expect(incidentPhase(snap({ status: "taken" }))).toBe("taken");
    expect(incidentPhase(snap({ status: "closed" }))).toBe("closed");
  });

  it("맡기: 서버 확인 전엔 pending, 확인 뒤 done + 내 이름", () => {
    let state = initialClaimState(snap());
    expect(canClaim(state)).toBe(true);
    state = incidentClaimReducer(state, { type: "claim_start" });
    expect(state.claim).toBe("pending");
    expect(canClaim(state)).toBe(false);
    state = incidentClaimReducer(state, { type: "claim_ok", myName: "Sato", at: "2026-12-14T06:42:00.000Z" });
    expect(state.claim).toBe("done");
    expect(state.snapshot).toMatchObject({ status: "taken", takenByMe: true, takenByName: "Sato" });
  });

  it("맡은 직후 서버가 옛 열림 값을 주면 무시", () => {
    let state = initialClaimState(snap());
    state = incidentClaimReducer(state, { type: "claim_start" });
    state = incidentClaimReducer(state, { type: "claim_ok", myName: "Sato", at: "x" });
    const after = incidentClaimReducer(state, { type: "sync", snapshot: snap() });
    expect(after).toBe(state);
  });

  it("맡는 중 다른 사람이 먼저 맡으면 → 실패 대신 「OO님이 먼저 맡았어요」(lost)", () => {
    let state = initialClaimState(snap());
    state = incidentClaimReducer(state, { type: "claim_start" });
    state = incidentClaimReducer(state, { type: "sync", snapshot: snap({ status: "taken", takenByName: "Kim" }) });
    expect(state.claim).toBe("lost");
    expect(incidentRowStatus(state.snapshot)).toEqual({ key: "takenBy", name: "Kim" });
    expect(canClaim(state)).toBe(false);
  });

  it("맡는 중 시스템이 닫으면 lost 가 아니라 idle", () => {
    let state = initialClaimState(snap());
    state = incidentClaimReducer(state, { type: "claim_start" });
    state = incidentClaimReducer(state, { type: "sync", snapshot: snap({ status: "closed" }) });
    expect(state.claim).toBe("idle");
  });

  it("실패하면 버튼은 그대로(다시 누를 수 있음) + 오류 키", () => {
    let state = initialClaimState(snap());
    state = incidentClaimReducer(state, { type: "claim_start" });
    state = incidentClaimReducer(state, { type: "claim_fail", errorKey: "failed" });
    expect(state).toMatchObject({ claim: "failed", errorKey: "failed" });
    expect(canClaim(state)).toBe(true);
  });

  it("줄 둘째 줄 상태", () => {
    expect(incidentRowStatus(null)).toBeNull();
    expect(incidentRowStatus(snap())).toEqual({ key: "nobody" });
    expect(incidentRowStatus(snap({ status: "taken", takenByMe: true, takenByName: "Me" }))).toEqual({ key: "takenByMe" });
    expect(incidentRowStatus(snap({ status: "closed" }))).toEqual({ key: "resolved" });
    // 맡았는데 이름을 못 읽음 → 「처리됨」이 아니라 「맡음」.
    expect(incidentRowStatus(snap({ status: "taken", takenByName: null }))).toEqual({ key: "takenSomeone" });
  });

  it("payload 사건 열쇠 · 급한 줄 판정", () => {
    expect(incidentRefOf({ incidentKey: "k", incidentId: "i" })).toEqual({ incidentKey: "k", incidentId: "i" });
    expect(incidentRefOf({ incidentKey: "k" })).toBeNull();
    expect(incidentRefOf(null)).toBeNull();
    expect(isUrgentView({ incidentId: "i" })).toBe(true);
    expect(isUrgentView({})).toBe(false);
  });
});

describe("종류 → 표시", () => {
  const N3_TYPES: NotificationType[] = [
    "leave_activity",
    "order_activity",
    "staff_document_activity",
    "board_report",
    "lost_item_activity",
    "payroll_activity",
    "integration_activity",
    "platform_access_activity",
    "notification_summary",
  ];
  for (const locale of ["ko", "ja", "en"] as const) {
    it(`N3 종류 · 아침 요약이 「알림」으로 떨어지지 않는다 (${locale})`, () => {
      const fallback = getDictionary(locale).mobile.notifications.fallbackKind;
      for (const type of N3_TYPES) {
        const label = notificationTypeLabel(type, locale);
        expect(label, type).toBeTruthy();
        expect(label, type).not.toBe(fallback);
      }
    });
  }
});

describe("대시보드 주소는 모바일로 가지 않는다", () => {
  it("N3 사건 주소 · 여는 곳 이름", () => {
    const leave = resolveAdminNotificationHref("/mobile/attendance", { type: "leave_activity", payload: { eventKey: "leave.requested", requestId: "r1" } });
    expect(leave?.startsWith("/admin/")).toBe(true);
    expect(adminNotificationDestination(leave)).toBe("leave");
    expect(adminNotificationDestination("/admin/lost-found?item=1")).toBe("lostFound");
    expect(adminNotificationDestination("/admin/attendance/payroll?ym=2026-12")).toBe("payroll");
    expect(adminNotificationDestination("/admin/board-reports")).toBe("boardReports");
    expect(adminNotificationDestination("/admin/settings/integrations")).toBe("settings");
    expect(adminNotificationDestination(null)).toBe("inline");
  });

  it("모바일 · 낯선 주소는 대시보드 주소가 되지 않는다", () => {
    for (const href of ["/mobile/notifications", "/mobile/requests", "//evil.example", "https://x.test/admin"]) {
      const out = resolveAdminNotificationHref(href);
      if (out !== null) expect(out.startsWith("/admin")).toBe(true);
    }
  });
});

describe("대시보드 「기능별」", () => {
  function v(id: string, destination: AdminNotificationView["destination"], incidentId?: string): AdminNotificationView {
    return {
      id,
      href: "",
      unread: false,
      category: "work",
      icon: "flag",
      title: "t",
      object: "o",
      time: "1:00",
      source: null,
      dayKey: "2026-12-14",
      groupKey: id,
      incidentId,
      adminHref: null,
      destination,
      body: "",
      fullTime: "",
    } as unknown as AdminNotificationView;
  }
  it("긴급 먼저 · 많은 순 · 0 개 없음", () => {
    expect(
      adminFeatureCounts([v("a", "maintenance", "i1"), v("b", "maintenance", "i2"), v("c", "orders"), v("d", "leave"), v("e", "leave")]),
    ).toEqual([
      { key: "urgent", count: 2 },
      { key: "leave", count: 2 },
      { key: "orders", count: 1 },
    ]);
    expect(adminFeatureCounts([])).toEqual([]);
  });
});

describe("N4 시트 자세히 · 시각", () => {
  it("① 에서 다음 ② · 그다음 ③", async () => {
    const { incidentDetailSteps } = await import("@/lib/notifications/urgent");
    expect(incidentDetailSteps({ step: 1, nextStep: 2 })).toEqual({ now: "onShift", next: "everyone", after: "admins" });
    expect(incidentDetailSteps({ step: 2, nextStep: 3 })).toEqual({ now: "everyone", next: "admins", after: null });
    expect(incidentDetailSteps({ step: 3, nextStep: null })).toEqual({ now: "admins", next: null, after: null });
  });
  it("맡은 시각은 HH:MM, 없으면 빈 글", async () => {
    const { formatIncidentClock } = await import("@/lib/notifications/urgent");
    // 회사 시간대로 — 같은 순간이 회사마다 다르게 보인다(도쿄 고정 없음).
    expect(formatIncidentClock("2026-12-14T06:42:00Z", "Asia/Tokyo")).toBe("15:42");
    expect(formatIncidentClock("2026-12-14T06:42:00Z", "America/New_York")).toBe("01:42");
    expect(formatIncidentClock("2026-12-14T06:42:00Z", "Not/AZone")).toBe("");
    expect(formatIncidentClock(null, "Asia/Tokyo")).toBe("");
    expect(formatIncidentClock("x", "Asia/Tokyo")).toBe("");
  });
});
