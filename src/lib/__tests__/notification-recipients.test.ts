// 알림 N1 — 받는 사람 계산(순수 함수). 권한 키(단계) × 범위 × 개인 설정 × 잠금 × 조용한 시간 × 근무 중 × P1 · P2 × 빈 회사.
import { describe, expect, it } from "vitest";
import { catalogEntry, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { canFollow, planRecipients, type RecipientContext, type RecipientMember } from "@/lib/notifications/recipients";

const entry = (key: string): NotificationCatalogEntry => {
  const e = catalogEntry(key);
  if (!e) throw new Error(`no catalog entry ${key}`);
  return e;
};

const ADMIN: RecipientMember = { userId: "admin", tier: "admin" };
const MGR1: RecipientMember = { userId: "mgr1", tier: "manager" };
const MGR2: RecipientMember = { userId: "mgr2", tier: "manager" };
const STAFF: RecipientMember = { userId: "staff", tier: "staff" };
const MEMBERS = [ADMIN, MGR1, MGR2, STAFF];
const NOON = 12 * 60;
const NIGHT = 23 * 60;

function ctx(over: Partial<RecipientContext> = {}): RecipientContext {
  return {
    members: MEMBERS,
    duty: { clockedIn: new Set(), scheduled: new Set() },
    nowMinutes: NOON,
    ...over,
  };
}
const ids = (plan: ReturnType<typeof planRecipients>) => plan.recipients.map((r) => r.userId).sort();
const of = (plan: ReturnType<typeof planRecipients>, id: string) => plan.recipients.find((r) => r.userId === id);

describe("받는 사람 — 권한 키 × 단계", () => {
  it("bug_report.created 는 bug.review 단계(어드민 · 매니저)만, 스태프는 아님, 본인(행동한 사람)은 뺀다", () => {
    const plan = planRecipients({ entry: entry("bug_report.created"), actorUserId: "mgr2" }, ctx());
    expect(ids(plan)).toEqual(["admin", "mgr1"]);
    expect(of(plan, "admin")?.channels).toEqual(["in_app"]); // 2순위 = 앱 안만
  });

  it("민감 키(attendance.manage)는 어드민 단계만", () => {
    const plan = planRecipients({ entry: entry("attendance.correction_requested") }, ctx());
    expect(ids(plan)).toEqual(["admin"]);
  });

  it("당사자 사건은 당사자만(그 회사 활성 멤버일 때)", () => {
    const plan = planRecipients({ entry: entry("order.processed"), subjectUserIds: ["staff", "ghost"] }, ctx());
    expect(ids(plan)).toEqual(["staff"]);
  });

  it("빈 회사(멤버 0 · 근무 데이터 0)에서도 오류 없이 빈 목록", () => {
    const plan = planRecipients({ entry: entry("maintenance.urgent") }, ctx({ members: [] }));
    expect(plan.recipients).toEqual([]);
  });

  it("어드민 혼자인 회사 첫날 — 어드민이 받는다", () => {
    const plan = planRecipients({ entry: entry("bug_report.created") }, ctx({ members: [ADMIN] }));
    expect(ids(plan)).toEqual(["admin"]);
  });

  it("제외 목록(운영자 · 지원 보기 · 정지)은 단계가 맞아도 뺀다", () => {
    const plan = planRecipients({ entry: entry("bug_report.created") }, ctx({ excludedUserIds: new Set(["admin"]) }));
    expect(ids(plan)).toEqual(["mgr1", "mgr2"]);
  });
});

describe("회사 설정 · 개인 설정 · 잠금(N3)", () => {
  it("회사가 끈 사건은 아무에게도 안 간다", () => {
    const plan = planRecipients({ entry: entry("bug_report.created") }, ctx({ orgEvent: { enabled: false } }));
    expect(plan.recipients).toEqual([]);
  });

  it("잠금 사건은 회사가 꺼도(잠금 유지) 간다, 회사가 잠금을 풀고 끄면 안 간다", () => {
    const e = { entry: entry("platform_access.requested") };
    expect(ids(planRecipients(e, ctx({ orgEvent: { enabled: false } })))).toEqual(["admin"]);
    expect(planRecipients(e, ctx({ orgEvent: { enabled: false, locked: false } })).recipients).toEqual([]);
  });

  it("개인 끔은 존중, 잠금 사건은 개인 끔을 무시", () => {
    const off = new Map([["mgr1", { mode: "off" as const }]]);
    expect(ids(planRecipients({ entry: entry("bug_report.created") }, ctx({ eventPrefs: off })))).toEqual(["admin", "mgr2"]);
    const offAdmin = new Map([["admin", { mode: "off" as const }]]);
    expect(ids(planRecipients({ entry: entry("platform_access.requested") }, ctx({ eventPrefs: offAdmin })))).toEqual(["admin"]);
  });

  it("「요약으로」는 앱 안만 + digest 표시", () => {
    const prefs = new Map([["mgr1", { mode: "digest" as const }]]);
    const plan = planRecipients({ entry: entry("reservation.same_day_new") }, ctx({ eventPrefs: prefs }));
    expect(of(plan, "mgr1")).toMatchObject({ channels: ["in_app"], digest: true });
    expect(of(plan, "mgr2")?.channels).toEqual(["in_app", "push"]);
  });

  it("2순위는 개인이 푸시를 켜면 푸시", () => {
    const prefs = new Map([["mgr1", { push: true }]]);
    const plan = planRecipients({ entry: entry("bug_report.created") }, ctx({ eventPrefs: prefs }));
    expect(of(plan, "mgr1")?.channels).toEqual(["in_app", "push"]);
    expect(of(plan, "admin")?.channels).toEqual(["in_app"]);
  });

  it("회사 채널 설정에서 푸시를 빼면 1순위도 앱 안만", () => {
    const plan = planRecipients(
      { entry: entry("reservation.same_day_new") },
      ctx({ orgEvent: { channels: ["in_app"] } }),
    );
    expect(of(plan, "mgr1")?.channels).toEqual(["in_app"]);
  });
});

describe("조용한 시간(N4 개인만)", () => {
  const quiet = new Map([["mgr1", { quietStartMinutes: 11 * 60, quietEndMinutes: 13 * 60 }]]);
  const overnight = new Map([["mgr1", { quietStartMinutes: 22 * 60, quietEndMinutes: 7 * 60 }]]);

  it("조용한 시간이면 앱 안만(밤을 넘는 구간도)", () => {
    const p1 = planRecipients({ entry: entry("reservation.same_day_new") }, ctx({ globalPrefs: quiet }));
    expect(of(p1, "mgr1")?.channels).toEqual(["in_app"]);
    const p2 = planRecipients({ entry: entry("reservation.same_day_new") }, ctx({ globalPrefs: overnight, nowMinutes: NIGHT }));
    expect(of(p2, "mgr1")?.channels).toEqual(["in_app"]);
    const p3 = planRecipients({ entry: entry("reservation.same_day_new") }, ctx({ globalPrefs: overnight, nowMinutes: NOON }));
    expect(of(p3, "mgr1")?.channels).toEqual(["in_app", "push"]);
  });

  it("잠금 사건은 근무 시간 안에서 조용한 시간에도 푸시", () => {
    const plan = planRecipients(
      { entry: entry("maintenance.urgent") },
      ctx({ globalPrefs: quiet, duty: { clockedIn: new Set(["mgr1"]), scheduled: new Set() } }),
    );
    expect(of(plan, "mgr1")?.channels).toEqual(["in_app", "push"]);
  });
});

describe("근무 중 먼저(E2) · 급함 순서(24a §2)", () => {
  const duty = (clockedIn: string[], scheduled: string[] = []) => ({
    clockedIn: new Set(clockedIn),
    scheduled: new Set(scheduled),
  });

  it("① 근무 중 ∩ 권한 — 출근 찍은 사람 먼저", () => {
    const plan = planRecipients({ entry: entry("maintenance.urgent") }, ctx({ duty: duty(["mgr1", "staff"]) }));
    expect(ids(plan)).toEqual(["mgr1"]);
    expect(plan.urgent).toEqual({ step: 1, nextStep: 2, escalateAfterMinutes: 10, escalationMinutes: 10, escalationMinutesFinal: 10 });
  });

  it("출근 찍은 사람이 없으면 오늘 근무 예정자", () => {
    const plan = planRecipients({ entry: entry("maintenance.urgent") }, ctx({ duty: duty([], ["mgr2"]) }));
    expect(ids(plan)).toEqual(["mgr2"]);
  });

  it("근무 중 0명이면 바로 ② 권한 전원", () => {
    const plan = planRecipients({ entry: entry("maintenance.urgent") }, ctx({ duty: duty(["staff"]) }));
    expect(ids(plan)).toEqual(["admin", "mgr1", "mgr2"]);
    expect(plan.urgent).toEqual({ step: 2, nextStep: 3, escalateAfterMinutes: 10, escalationMinutes: 10, escalationMinutesFinal: 10 });
  });

  it("③ 은 어드민 단계(운영자 · 제외 목록 빼고)", () => {
    const plan = planRecipients({ entry: entry("maintenance.urgent") }, ctx({ duty: duty(["mgr1"]) }), { step: 3 });
    expect(ids(plan)).toEqual(["admin"]);
    expect(plan.urgent).toEqual({ step: 3, nextStep: null, escalateAfterMinutes: null, escalationMinutes: null, escalationMinutesFinal: null });
  });

  it("② 에서 푸시가 닿는 사람이 0명이면 바로 ③ 까지 같이", () => {
    const plan = planRecipients(
      { entry: entry("maintenance.urgent") },
      ctx({ duty: duty(["staff"]), pushReachable: new Set() }),
    );
    expect(ids(plan)).toEqual(["admin", "mgr1", "mgr2"]);
    expect(plan.urgent?.step).toBe(3);
  });

  it("M1 — ② 판정은 채널 계산 뒤: 구독은 있어도 개인 푸시 끔이면 「닿음」 아님 → ③", () => {
    const plan = planRecipients(
      { entry: entry("maintenance.urgent") },
      ctx({
        duty: duty(["staff"]),
        pushReachable: new Set(["mgr1"]),
        orgEvent: { locked: false },
        eventPrefs: new Map([["mgr1", { push: false }]]),
      }),
    );
    expect(plan.urgent?.step).toBe(3);
  });

  it("M1 — 구독은 있어도 조용한 시간이면 「닿음」 아님 → ③", () => {
    const plan = planRecipients(
      { entry: entry("maintenance.urgent") },
      ctx({
        duty: duty(["staff"]),
        pushReachable: new Set(["mgr1"]),
        orgEvent: { locked: false },
        globalPrefs: new Map([["mgr1", { quietStartMinutes: 11 * 60, quietEndMinutes: 13 * 60 }]]),
      }),
    );
    expect(plan.urgent?.step).toBe(3);
  });

  it("M1 — 실제로 푸시가 켜진 사람이 하나라도 닿으면 ② 그대로", () => {
    const plan = planRecipients(
      { entry: entry("maintenance.urgent") },
      ctx({ duty: duty(["staff"]), pushReachable: new Set(["mgr1"]) }),
    );
    expect(plan.urgent).toEqual({ step: 2, nextStep: 3, escalateAfterMinutes: 10, escalationMinutes: 10, escalationMinutesFinal: 10 });
  });

  it("회사 설정 넘기는 시간(E1)", () => {
    const plan = planRecipients(
      { entry: entry("maintenance.urgent") },
      ctx({ duty: duty(["mgr1"]), orgEvent: { escalationMinutes: 3 } }),
    );
    expect(plan.urgent?.escalateAfterMinutes).toBe(3);
  });

  it("단계별 넘기는 시간(N3) — 손님 답 없음: ① 에선 5분, ② 에선 10분", () => {
    const first = planRecipients({ entry: entry("guest_message.stalled") }, ctx({ duty: duty(["mgr1"]) }));
    expect(first.urgent).toMatchObject({ step: 1, nextStep: 2, escalateAfterMinutes: 5, escalationMinutes: 5, escalationMinutesFinal: 10 });
    const second = planRecipients({ entry: entry("guest_message.stalled") }, ctx({ duty: duty(["mgr1"]) }), { step: 2 });
    expect(second.urgent).toMatchObject({ step: 2, nextStep: 3, escalateAfterMinutes: 10 });
    const handoff = planRecipients({ entry: entry("guest_message.ai_handoff") }, ctx({ duty: duty(["mgr1"]) }), { step: 2 });
    expect(handoff.urgent?.escalateAfterMinutes).toBe(10);
  });

  it("단계별 넘기는 시간(N3) — 회사 설정이 카탈로그를 덮고, ②→③ 설정이 없으면 ①→② 와 같다", () => {
    const both = planRecipients(
      { entry: entry("guest_message.stalled") },
      ctx({ duty: duty(["mgr1"]), orgEvent: { escalationMinutes: 2, escalationMinutesFinal: 7 } }),
      { step: 2 },
    );
    expect(both.urgent).toMatchObject({ escalateAfterMinutes: 7, escalationMinutes: 2, escalationMinutesFinal: 7 });
    const firstOnly = planRecipients(
      { entry: entry("maintenance.urgent") },
      ctx({ duty: duty(["mgr1"]), orgEvent: { escalationMinutes: 4 } }),
      { step: 2 },
    );
    expect(firstOnly.urgent).toMatchObject({ escalateAfterMinutes: 4, escalationMinutes: 4, escalationMinutesFinal: 4 });
  });

  it("정해진 받는 사람(예전 직접 알림, N3) — 부른 쪽 목록 ∩ 이 회사 활성 멤버만, 목록 밖은 넣지 않는다", () => {
    const plan = planRecipients(
      { entry: entry("bug_report.created"), recipientUserIds: ["mgr1", "staff", "outsider"] },
      ctx(),
    );
    expect(ids(plan)).toEqual(["mgr1", "staff"]);
  });

  it("정해진 받는 사람이어도 회사 끔이면 아무도 · 개인 끔이면 그 사람만 빠진다(N3)", () => {
    const event = { entry: entry("bug_report.created"), recipientUserIds: ["mgr1", "staff"] };
    expect(planRecipients(event, ctx({ orgEvent: { enabled: false } })).recipients).toEqual([]);
    const personal = planRecipients(event, ctx({ eventPrefs: new Map([["staff", { mode: "off" as const }]]) }));
    expect(ids(personal)).toEqual(["mgr1"]);
  });

  it("건물별 줄이기(N6) — 줄이기만, 권한을 넓히지 않는다", () => {
    const scopes = new Map([["mgr1", new Set(["b-2"])], ["staff", new Set(["b-1"])]]);
    const plan = planRecipients({ entry: entry("maintenance.urgent"), buildingId: "b-1" }, ctx({ scopes }));
    expect(ids(plan)).toEqual(["admin", "mgr2"]);
  });
});

describe("근무 외 시간(P1) · 스태프 단계(P2)", () => {
  it("P1 기본: 근무 외 급한 알림은 푸시 안 함 · 앱 안 + 요약, 넘기지 않음", () => {
    const plan = planRecipients({ entry: entry("maintenance.urgent") }, ctx({ nowMinutes: NIGHT }));
    expect(ids(plan)).toEqual(["admin", "mgr1", "mgr2"]);
    for (const r of plan.recipients) expect(r).toMatchObject({ channels: ["in_app"], digest: true });
    expect(plan.inWorkHours).toBe(false);
    expect(plan.urgent).toEqual({ step: 2, nextStep: null, escalateAfterMinutes: null, escalationMinutes: null, escalationMinutesFinal: null });
  });

  it("P1 「근무 외에도 푸시」 회사는 순서대로", () => {
    const plan = planRecipients(
      { entry: entry("maintenance.urgent") },
      ctx({ nowMinutes: NIGHT, orgWide: { offHoursUrgent: "push" } }),
    );
    expect(plan.urgent?.step).toBe(2);
    expect(of(plan, "mgr1")?.channels).toEqual(["in_app", "push"]);
  });

  it("누가 출근해 있으면 근무 시간 — 회사 근무 시간 창 밖이어도", () => {
    const plan = planRecipients(
      { entry: entry("maintenance.urgent") },
      ctx({ nowMinutes: NIGHT, duty: { clockedIn: new Set(["mgr1"]), scheduled: new Set() } }),
    );
    expect(plan.inWorkHours).toBe(true);
    expect(ids(plan)).toEqual(["mgr1"]);
  });

  it("회사 근무 시간 창 설정을 따른다", () => {
    const plan = planRecipients(
      { entry: entry("maintenance.urgent") },
      ctx({ nowMinutes: 20 * 60, orgWide: { workDayStartMinutes: 8 * 60, workDayEndMinutes: 22 * 60 } }),
    );
    expect(plan.inWorkHours).toBe(true);
  });

  it("P2: 스태프는 근무 중일 때만 푸시, 본인이 켜면 근무 밖에도", () => {
    const e = { entry: entry("cleaning.assignment_changed"), subjectUserIds: ["staff"] };
    const othersOnDuty = { clockedIn: new Set(["mgr1"]), scheduled: new Set<string>() };
    expect(of(planRecipients(e, ctx({ duty: othersOnDuty })), "staff")?.channels).toEqual(["in_app"]);
    expect(
      of(planRecipients(e, ctx({ duty: { clockedIn: new Set(), scheduled: new Set(["staff"]) } })), "staff")?.channels,
    ).toEqual(["in_app", "push"]);
    const prefs = new Map([["staff", { pushOutsideDuty: true }]]);
    expect(of(planRecipients(e, ctx({ duty: othersOnDuty, globalPrefs: prefs })), "staff")?.channels).toEqual(["in_app", "push"]);
  });
});

describe("근무 중인 사람을 아무도 모를 때(2026-12-17) — 근무 시간 안이면 근무 중 조건을 걸지 않는다", () => {
  const guest = { entry: entry("guest_message.new") };
  const assigned = { entry: entry("cleaning.assignment_changed"), subjectUserIds: ["staff"] };
  const PUSH = ["in_app", "push"];

  it("손님 메시지 — 출근 0명 · 근무 시간 안이면 후보에게 푸시, 근무 중 표시는 사실대로 아님", () => {
    const plan = planRecipients(guest, ctx());
    expect(of(plan, "mgr1")).toMatchObject({ channels: PUSH, onDuty: false });
  });

  it("단계 기본 「근무 중에만」 스태프도 푸시", () => {
    expect(of(planRecipients(assigned, ctx()), "staff")).toMatchObject({ channels: PUSH, onDuty: false });
  });

  it("본인이 직접 고른 「근무 중에만」은 그대로 — 안 울린다", () => {
    const globalPrefs = new Map([
      ["staff", { deliveryStyle: "on_duty" as const }],
      ["mgr1", { deliveryStyle: "on_duty" as const }],
    ]);
    expect(of(planRecipients(assigned, ctx({ globalPrefs })), "staff")?.channels).toEqual(["in_app"]);
    expect(of(planRecipients(guest, ctx({ globalPrefs })), "mgr1")?.channels).toEqual(["in_app"]);
  });

  it("근무 시간 밖이면 예전처럼 안 울린다", () => {
    expect(of(planRecipients(guest, ctx({ nowMinutes: NIGHT })), "mgr1")?.channels).toEqual(["in_app"]);
    expect(of(planRecipients(assigned, ctx({ nowMinutes: NIGHT })), "staff")?.channels).toEqual(["in_app"]);
  });

  it("한 명이라도 출근(또는 근무 예정)이면 그 사람만 — 예전과 같다", () => {
    for (const duty of [
      { clockedIn: new Set(["mgr1"]), scheduled: new Set<string>() },
      { clockedIn: new Set<string>(), scheduled: new Set(["mgr1"]) },
    ]) {
      const plan = planRecipients(guest, ctx({ duty }));
      expect(of(plan, "mgr1")).toMatchObject({ channels: PUSH, onDuty: true });
      expect(of(plan, "mgr2")?.channels).toEqual(["in_app"]);
    }
  });

  it("개인 끔 · 조용한 시간 · 잠깐 끄기 · 요약 · 회사 채널은 그대로 막는다", () => {
    const blocked: Partial<RecipientContext>[] = [
      { eventPrefs: new Map([["mgr1", { push: false }]]) },
      { eventPrefs: new Map([["mgr1", { mode: "digest" as const }]]) },
      { globalPrefs: new Map([["mgr1", { quietStartMinutes: NOON - 60, quietEndMinutes: NOON + 60 }]]) },
      { globalPrefs: new Map([["mgr1", { mutedUntilMs: 2_000 }]]), nowMs: 1_000 },
      { orgEvent: { channels: ["in_app"] } },
      { orgEvent: { digest: true } },
    ];
    for (const over of blocked) expect(of(planRecipients(guest, ctx(over)), "mgr1")?.channels).toEqual(["in_app"]);
  });

  it("급함 ② 「닿는 사람」 — 단계 기본 스태프만 구독해 있어도 닿음으로 보고 ③ 까지 바로 넘기지 않는다", () => {
    const stalled = { entry: entry("guest_message.stalled"), recipientUserIds: ["staff"] };
    const plan = planRecipients(stalled, ctx({ pushReachable: new Set(["staff"]) }));
    expect(ids(plan)).toEqual(["staff"]);
    expect(of(plan, "staff")?.channels).toEqual(PUSH);
    expect(plan.urgent?.step).toBe(2);
  });
});

describe("3순위 · 따라가기", () => {
  it("기본 꺼짐 — 따라가기 한 사람만(볼 권한 있을 때)", () => {
    const e = entry("attendance.clock_in");
    expect(planRecipients({ entry: e }, ctx()).recipients).toEqual([]);
    const plan = planRecipients({ entry: e, followerUserIds: ["admin", "mgr1", "staff"] }, ctx());
    expect(ids(plan)).toEqual(["admin"]); // attendance.manage 는 어드민 단계만
  });

  it("개인이 켜면 볼 권한 있는 사람도 받는다", () => {
    const prefs = new Map([["mgr1", { mode: "on" as const }]]);
    const plan = planRecipients({ entry: entry("cleaning.completed") }, ctx({ eventPrefs: prefs }));
    expect(ids(plan)).toEqual(["mgr1"]);
  });
});

describe("따라가기 등록 판정(canFollow) — 등록할 때도 볼 권한(24a §3-3)", () => {
  it("스태프는 남의 출근(사람 · attendance.manage)을 따라갈 수 없고 어드민은 된다", () => {
    expect(canFollow("staff", "person", "attendance.clock_in")).toBe(false);
    expect(canFollow("admin", "person", "attendance.clock_in")).toBe(true);
  });

  it("사건 키의 대상 종류가 다르면 안 된다", () => {
    expect(canFollow("admin", "building", "attendance.clock_in")).toBe(false);
  });

  it("따라가기가 없는 사건 · 모르는 키는 안 된다", () => {
    expect(canFollow("admin", "person", "bug_report.created")).toBe(false);
    expect(canFollow("admin", "person", "nope.nope")).toBe(false);
  });

  it("키 없이(그 대상의 모든 사건) — 볼 수 있는 사건이 하나라도 있어야", () => {
    expect(canFollow("staff", "maintenance", null)).toBe(false);
    expect(canFollow("staff", "building", null)).toBe(true);
    expect(canFollow("admin", "reservation", null)).toBe(true);
  });
});
