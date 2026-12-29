// N4 알림 설정 순수 규칙 — 큰 선택 → 사건별 푸시 · 회사 급함 ↔ 칸 · 잠금 · 기능 꺼진 알림 숨기기.
import { describe, expect, it } from "vitest";
import { catalogEntry, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { planRecipients, resolveDeliveryStyle, type DeliveryStyle } from "@/lib/notifications/recipients";
import {
  companyEventEntries,
  companyEventView,
  eventAvailable,
  orgFieldsForUrgency,
  orgRowChanged,
  orgUrgencyOf,
  personalDigestAllowed,
  personalEventEntries,
  settingGroupOf,
  whoSummary,
} from "@/lib/notifications/settings-model";

const entry = (key: string) => catalogEntry(key) as NotificationCatalogEntry;
const FLAGS_ALL = { features: ["tasks", "work_report", "suggestions", "recruit"] as const, selfCheckin: true, guestAi: true };
const FLAGS_EMPTY = { features: [] as const, selfCheckin: false, guestAi: false };

describe("묶음 · 기능 꺼진 알림 숨기기", () => {
  it("사건 키 → 묶음", () => {
    expect(settingGroupOf("guest_message.new")).toBe("guest");
    expect(settingGroupOf("guest_ai.auto_send_stopped")).toBe("guest");
    expect(settingGroupOf("guest_ai.kb_gap")).toBe("guest");
    expect(settingGroupOf("checkin.staff_call")).toBe("guest");
    expect(settingGroupOf("cleaning.assignment_changed")).toBe("cleaning");
    expect(settingGroupOf("maintenance.urgent")).toBe("maintenance");
    expect(settingGroupOf("leave.requested")).toBe("staff");
    expect(settingGroupOf("payroll.approval_overdue")).toBe("staff");
    expect(settingGroupOf("order.requested")).toBe("money");
    expect(settingGroupOf("bug_report.created")).toBe("other");
  });

  it("빈 회사(기능 · 셀프 체크인 · 손님 AI 없음)엔 그 알림이 안 나온다", () => {
    const keys = companyEventEntries(FLAGS_EMPTY).map((e) => e.key);
    expect(keys).not.toContain("checkin.staff_call");
    expect(keys).not.toContain("guest_message.ai_handoff");
    expect(keys).not.toContain("task.assigned");
    expect(keys).not.toContain("suggestion.activity");
    // 연결 묶음 1(2026-12-15) — 연동 알림은 원본이 이어져 모든 회사에 나온다(받는 사람은 연결 관리 권한).
    expect(keys).toContain("integration.translation_quota");
    expect(keys).not.toContain("summary.morning");
    expect(keys).toContain("guest_message.new");
    expect(keys).toContain("maintenance.urgent");
    // 3순위는 「알리기 시작」만 고르는 줄(출근 늦음)뿐.
    expect(keys.filter((k) => catalogEntry(k)!.priority === 3)).toEqual(["attendance.late"]);
  });

  it("켜면 나온다", () => {
    expect(eventAvailable("checkin.staff_call", FLAGS_ALL)).toBe(true);
    expect(eventAvailable("task.assigned", FLAGS_ALL)).toBe(true);
    expect(eventAvailable("integration.review_sync_failed", FLAGS_ALL)).toBe(true);
    expect(eventAvailable("cleaning.overdue", FLAGS_ALL)).toBe(true); // 묶음 2 에서 연결(2026-12-15)
  });

  it("스태프 목록엔 관리 알림이 없다 · 어드민은 있다", () => {
    const staff = personalEventEntries("staff", FLAGS_ALL).map((e) => e.key);
    const admin = personalEventEntries("admin", FLAGS_ALL).map((e) => e.key);
    expect(staff).not.toContain("platform_access.requested");
    expect(staff).not.toContain("leave.requested");
    expect(staff).toContain("leave.decided");
    expect(admin).toContain("platform_access.requested");
    expect(admin).toContain("leave.requested");
  });
});

describe("회사 「얼마나 급한가요」 ↔ 칸", () => {
  it("추천 = 카탈로그 기본 채널(푸시 있으면 급해요)", () => {
    expect(orgUrgencyOf(entry("guest_message.new"), undefined)).toBe("urgent");
    expect(orgUrgencyOf(entry("leave.requested"), undefined)).toBe("normal");
  });

  it("추천과 같으면 null, 다르면 채널, 요약은 digest", () => {
    expect(orgFieldsForUrgency(entry("leave.requested"), "normal", false)).toEqual({ channels: null, digest: null });
    expect(orgFieldsForUrgency(entry("leave.requested"), "urgent", false)).toEqual({ channels: ["in_app", "push"], digest: null });
    expect(orgFieldsForUrgency(entry("guest_message.new"), "normal", false)).toEqual({ channels: ["in_app"], digest: null });
    expect(orgFieldsForUrgency(entry("leave.requested"), "digest", false)).toEqual({ channels: null, digest: true });
  });

  it("★ 급함 · 잠금은 「아침에 한 번에」 불가", () => {
    expect(orgFieldsForUrgency(entry("guest_message.stalled"), "digest", false)).toBeNull();
    expect(orgFieldsForUrgency(entry("leave.requested"), "digest", true)).toBeNull();
  });

  it("왕복: 칸 → 급함 → 칸", () => {
    for (const key of ["leave.requested", "guest_message.new", "bug_report.created"]) {
      for (const u of ["urgent", "normal", "digest"] as const) {
        const fields = orgFieldsForUrgency(entry(key), u, false);
        if (!fields) continue;
        expect(orgUrgencyOf(entry(key), fields)).toBe(u);
      }
    }
  });

  it("「바꿈」 판정 — 추천과 같은 값만 있으면 안 바뀜", () => {
    expect(orgRowChanged(entry("leave.requested"), undefined)).toBe(false);
    expect(orgRowChanged(entry("leave.requested"), { channels: null, digest: null, enabled: null })).toBe(false);
    expect(orgRowChanged(entry("leave.requested"), { digest: true })).toBe(true);
    expect(orgRowChanged(entry("maintenance.urgent"), { locked: true })).toBe(false);
    expect(orgRowChanged(entry("maintenance.urgent"), { locked: false })).toBe(true);
    expect(orgRowChanged(entry("attendance.missing_clock_out"), { reference_time: "18:30:00" })).toBe(false);
  });

  it("화면 데이터: 잠금 · 넘기는 분 · 기준 시각 기본", () => {
    const v = companyEventView(entry("guest_message.stalled"), { escalation_minutes: 3 }, ["admin", "manager", "staff"]);
    expect(v.escalation).toEqual({ first: 3, final: 10, defaultFirst: 5, defaultFinal: 10 });
    expect(v.digestAllowed).toBe(false);
    expect(companyEventView(entry("attendance.missing_clock_out"), undefined, []).referenceTime).toBe("18:30");
  });

  it("누가 받나요 — 권한 가진 사람 수", () => {
    expect(whoSummary(entry("platform_access.requested"), ["admin", "admin", "manager", "staff"])).toEqual({ kind: "admins", count: 2 });
    expect(whoSummary(entry("bug_report.created"), ["admin", "manager", "staff"])).toEqual({ kind: "holders", count: 2 });
    expect(whoSummary(entry("leave.decided"), ["admin", "staff"]).kind).toBe("self");
  });
});

describe("개인 「아침에 한 번에」", () => {
  it("손님 묶음 · ★ 급함 · 잠금은 불가", () => {
    expect(personalDigestAllowed(entry("guest_message.new"), false)).toBe(false);
    expect(personalDigestAllowed(entry("maintenance.urgent"), false)).toBe(false);
    expect(personalDigestAllowed(entry("leave.requested"), true)).toBe(false);
    expect(personalDigestAllowed(entry("leave.requested"), false)).toBe(true);
  });
});

describe("큰 선택 → 사건별 푸시(엔진)", () => {
  const NOON = 12 * 60;
  const NIGHT = 23 * 60;
  function pushOf(
    key: string,
    tier: "admin" | "manager" | "staff",
    style: DeliveryStyle | null,
    onDuty: boolean,
    nowMinutes: number,
    orgChannels?: ("in_app" | "push" | "slack")[],
  ) {
    const userId = `u-${tier}`;
    const plan = planRecipients(
      { entry: entry(key) },
      {
        members: [{ userId, tier }],
        duty: { clockedIn: new Set(onDuty ? [userId] : []), scheduled: new Set() },
        nowMinutes,
        globalPrefs: style ? new Map([[userId, { deliveryStyle: style }]]) : undefined,
        orgEvent: orgChannels ? { channels: orgChannels } : undefined,
      },
    );
    return plan.recipients.find((r) => r.userId === userId)?.channels.includes("push") ?? false;
  }

  it("기본: 스태프 = 근무 중에만, 매니저 · 어드민 = 중요한 것만", () => {
    expect(resolveDeliveryStyle("staff", undefined)).toBe("on_duty");
    expect(resolveDeliveryStyle("manager", undefined)).toBe("important");
    expect(resolveDeliveryStyle("admin", { pushOutsideDuty: true } as never)).toBe("important");
  });

  // 리드 판정(2026-12-14): 회사 설정 = 기본값 · 상한, 개인이 직접 켠 것(all · 사건별 푸시 켬)만 넘는다. 3 방식 × 회사 3단계 × 근무 중/밖 = 18칸.
  describe("방식 × 회사 급함 · 보통 · 아침 요약 × 근무 중 · 근무 밖", () => {
    const ORG = {
      urgent: { channels: ["in_app", "push"] as ("in_app" | "push")[] },
      normal: { channels: ["in_app"] as ("in_app" | "push")[] },
      digest: { digest: true },
    } as const;
    // [방식, 회사, 근무 중, 근무 밖] — 낮(근무 시간 창 안), 잠기지 않은 보통 사건(leave.requested).
    const TABLE: Array<[DeliveryStyle, keyof typeof ORG, boolean, boolean]> = [
      ["all", "urgent", true, true],
      ["all", "normal", true, true],
      ["all", "digest", false, false],
      ["on_duty", "urgent", true, false],
      ["on_duty", "normal", false, false],
      ["on_duty", "digest", false, false],
      ["important", "urgent", true, true],
      ["important", "normal", false, false],
      ["important", "digest", false, false],
    ];
    function cell(style: DeliveryStyle, org: keyof typeof ORG, onDuty: boolean) {
      const userId = "u-x";
      const plan = planRecipients(
        { entry: entry("leave.requested") },
        {
          members: [{ userId, tier: "admin" }],
          duty: { clockedIn: new Set(onDuty ? [userId] : []), scheduled: new Set() },
          nowMinutes: NOON,
          globalPrefs: new Map([[userId, { deliveryStyle: style }]]),
          orgEvent: ORG[org],
        },
      );
      return plan.recipients.find((r) => r.userId === userId)?.channels.includes("push") ?? false;
    }
    for (const [style, org, duty, offDuty] of TABLE) {
      it(`${style} · 회사 ${org}: 근무 중 ${duty ? "푸시" : "없음"} · 근무 밖 ${offDuty ? "푸시" : "없음"}`, () => {
        expect(cell(style, org, true)).toBe(duty);
        expect(cell(style, org, false)).toBe(offDuty);
      });
    }
  });

  it("방식을 고르지 않으면(기본) 회사 「보통」은 푸시 없음 — N1~N3 그대로", () => {
    expect(pushOf("leave.requested", "staff", null, true, NOON)).toBe(false);
    expect(pushOf("leave.requested", "admin", null, true, NOON)).toBe(false);
  });

  it("중요한 것만이어도 급한 알림 · 잠금 알림은 푸시", () => {
    expect(pushOf("guest_message.new", "admin", "important", true, NOON)).toBe(true);
    // 근무 밖 급한 알림은 회사 기본(아침 요약)이 먼저 — 잠금 알림만 그대로 푸시.
    expect(pushOf("guest_message.new", "admin", "all", false, NIGHT)).toBe(false);
    expect(pushOf("maintenance.urgent", "admin", "important", false, NOON)).toBe(true);
  });
});
