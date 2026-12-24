import { describe, expect, it } from "vitest";
import { ORG_OWNED_TABLES } from "@/lib/org-scope/owned-tables.generated";
import * as liveSourcesModule from "@/lib/live-sources";
import {
  attendancePayrollLiveSources as payrollSources,
  attendanceQueueLiveSources,
  attendanceWagesLiveSources as wagesSources,
  autoRunLiveSources,
  equipmentLiveSources,
  guestInboxLiveSources,
  guestThreadLiveSources,
  liveChangeInOrganization,
  liveSourcesKey,
  notificationLiveSources,
  parseLiveSourcesKey,
  requestLiveSources,
  taskDetailLiveSources,
  taskLiveSources,
  type LiveSource,
} from "@/lib/live-sources";

/** 화면별 실시간 구독 묶음 (2026-10-29) — 필터 칸이 테이블마다 다르다(org 칸이 없는 테이블은 사람 · 할 일로). */
const ORG = "00000000-0000-0000-0000-00000000000a";
const ME = "00000000-0000-0000-0000-00000000000b";
const TASK = "00000000-0000-0000-0000-00000000000c";

describe("live sources", () => {
  it("할 일 — tasks · 반복 체크는 조직, 참여자는 나", () => {
    expect(taskLiveSources(ORG, ME)).toEqual([
      { table: "tasks", filter: `organization_id=eq.${ORG}` },
      { table: "task_occurrence_state", filter: `organization_id=eq.${ORG}` },
      { table: "task_participants", filter: `user_id=eq.${ME}` },
    ]);
  });

  it("할 일 상세 — 목록 묶음 + 그 할 일의 업데이트", () => {
    expect(taskDetailLiveSources(ORG, ME, TASK)).toEqual([
      ...taskLiveSources(ORG, ME),
      { table: "task_updates", filter: `task_id=eq.${TASK}` },
    ]);
  });

  it("요청 — 주문 · 수리 · 분실물", () => {
    expect(requestLiveSources(ORG).map((s) => s.table)).toEqual(["order_requests", "maintenance_reports", "lost_items"]);
    expect(requestLiveSources(ORG).every((s) => s.filter === `organization_id=eq.${ORG}`)).toBe(true);
  });

  it("알림 — 받는 사람이 나 · 회사는 브라우저가 거른다(PMS 0-F 4단계)", () => {
    expect(notificationLiveSources(ME, ORG)).toEqual([
      { table: "notifications", filter: `recipient_user_id=eq.${ME}`, organizationId: ORG },
    ]);
    // 조직 없는 세션(가입 전) — 회사 거르기 없음
    expect(notificationLiveSources(ME, null)).toEqual([{ table: "notifications", filter: `recipient_user_id=eq.${ME}` }]);
  });

  it("근태 대기열 — 출퇴근 기록 · 정정 · 교통비 · 연차", () => {
    expect(attendanceQueueLiveSources(ORG).map((s) => s.table)).toEqual([
      "attendance_sessions",
      "attendance_correction_requests",
      "transport_reimbursement_reports",
      "annual_leave_requests",
    ]);
  });
});

// 근태 급여 · 시급 화면(2026-11-11) — 다른 사람이 마감 · 근무 수정 · 시급을 바꾸면 열어 둔 PC 화면이 따라온다.
import { attendancePayrollLiveSources, attendanceWagesLiveSources } from "@/lib/live-sources";

describe("근태 급여 · 시급 실시간 묶음", () => {
  it("급여 — 근무 · 정정 · 마감 스냅샷 · 수당 · 시급 · 고용 형태, 모두 조직으로 거른다", () => {
    const s = attendancePayrollLiveSources("org-1");
    expect(s.map((x) => x.table).sort()).toEqual([
      "attendance_correction_requests",
      "attendance_month_snapshots",
      "attendance_pay_allowances",
      "attendance_sessions",
      "employment_type_history",
      "hourly_rate_history",
    ]);
    expect(s.every((x) => x.filter === "organization_id=eq.org-1")).toBe(true);
  });

  it("시급 — 시급 · 고용 형태 · 수당", () => {
    expect(attendanceWagesLiveSources("org-1").map((x) => x.table).sort()).toEqual([
      "attendance_pay_allowances",
      "employment_type_history",
      "hourly_rate_history",
    ]);
  });
});

// PMS 0-F 4단계(2026-12-07) — 실시간 구독도 회사로 나뉜다.
describe("실시간 구독 회사 거르기 (PMS 0-F 4단계)", () => {
  const OTHER = "00000000-0000-0000-0000-0000000000ff";
  const owned = new Set<string>(ORG_OWNED_TABLES);
  /**
   * 구독 묶음 만드는 함수(`*LiveSources`)마다 부르는 법 — 새 함수가 생기면 아래 「빠짐없이」 테스트가 실패해 여기에 더하게 한다.
   */
  const CALLS: Record<string, () => LiveSource[]> = {
    taskLiveSources: () => taskLiveSources(ORG, ME),
    taskDetailLiveSources: () => taskDetailLiveSources(ORG, ME, TASK),
    requestLiveSources: () => requestLiveSources(ORG),
    notificationLiveSources: () => notificationLiveSources(ME, ORG),
    attendanceQueueLiveSources: () => attendanceQueueLiveSources(ORG),
    attendancePayrollLiveSources: () => payrollSources(ORG),
    attendanceWagesLiveSources: () => wagesSources(ORG),
    guestInboxLiveSources: () => guestInboxLiveSources(ORG),
    guestThreadLiveSources: () => guestThreadLiveSources(ORG, TASK),
    autoRunLiveSources: () => autoRunLiveSources(ORG),
    equipmentLiveSources: () => equipmentLiveSources(ORG),
  };
  const all = Object.values(CALLS).flatMap((call) => call());

  it("내보낸 구독 묶음 함수가 빠짐없이 검사 대상이다", () => {
    const exported = Object.entries(liveSourcesModule)
      .filter(([name, value]) => /LiveSources$/.test(name) && typeof value === "function")
      .map(([name]) => name)
      .sort();
    expect(exported).toEqual(Object.keys(CALLS).sort());
  });
  /** 조직 칸이 없는 표 — 나 · 그 할 일로 거른다(그 할 일 id 는 세션 회사에서 읽은 것). */
  const NO_ORG_COLUMN = ["task_participants", "task_updates"];

  it("조직 소유 표 구독은 모두 회사로 거른다 — 서버 필터 · 회사 토픽 · 브라우저 회사 거르기 중 하나", () => {
    const leaks = all
      .filter((s) => owned.has(s.table))
      .filter(
        (s) =>
          s.filter !== `organization_id=eq.${ORG}` &&
          !(s.topic && s.topic.includes(ORG)) &&
          s.organizationId !== ORG,
      )
      .map((s) => `${s.table} ${s.filter}`);
    expect(leaks).toEqual([]);
  });

  it("조직 칸 없는 표는 정말 조직 소유 목록 밖이다(칸이 생기면 회사 필터로 바꾼다)", () => {
    const noOrg = [...new Set(all.filter((s) => !owned.has(s.table)).map((s) => s.table))].sort();
    expect(noOrg).toEqual([...NO_ORG_COLUMN].sort());
  });

  it("다른 회사 알림 신호는 버리고 · 우리 회사 · 칸 없는 신호는 받는다", () => {
    const [source] = notificationLiveSources(ME, ORG);
    expect(liveChangeInOrganization(source, { id: "n1", organization_id: OTHER })).toBe(false);
    expect(liveChangeInOrganization(source, { id: "n1", organization_id: ORG })).toBe(true);
    expect(liveChangeInOrganization(source, { id: "n1", organization_id: ORG.toUpperCase() })).toBe(true);
    expect(liveChangeInOrganization(source, { id: "n1" })).toBe(true);
    // 서버 필터가 이미 회사인 줄은 늘 통과
    expect(liveChangeInOrganization(requestLiveSources(ORG)[0], { organization_id: OTHER })).toBe(true);
  });

  it("구독 열쇠가 회사 거르기를 잃지 않는다(문자열 왕복)", () => {
    const sources = [...notificationLiveSources(ME, ORG), ...requestLiveSources(ORG)];
    expect(parseLiveSourcesKey(liveSourcesKey(sources))).toEqual(sources);
    expect(liveSourcesKey(notificationLiveSources(ME, ORG))).not.toBe(liveSourcesKey(notificationLiveSources(ME, OTHER)));
  });
});
