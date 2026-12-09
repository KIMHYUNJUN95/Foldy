import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CAPABILITIES, roleCan } from "@/config/capabilities";
import { getDictionary } from "@/lib/i18n";
import {
  ACTIVITY_ACTIONS,
  ACTIVITY_FEATURE_KEYS,
  ACTIVITY_FEATURES,
  activityFeatureHref,
  activityRowHref,
  isActivityFeature,
} from "@/config/activity-log-features";
import {
  ACTIVITY_GROUP_WINDOW_MS,
  activitySubjectText,
  activityTargetText,
  activityTimeBounds,
  activityValueText,
  canSeeActivityNetworkDetails,
  decodeActivityCursor,
  encodeActivityCursor,
  groupActivityRows,
  isBackfilledActivity,
  legacyFeatureForAction,
  redactActivityRow,
  requiredCapabilityFor,
  retentionClassFor,
  viewerCanSeeActivityRow,
  visibleSensitiveCapabilities,
  type ActivityRowCore,
} from "@/lib/activity-log-model";
import { testBuildingNames } from "./fixtures/building-catalog";

// 정책 표는 0101(바닥) 위에 0501(3단계 기능 · 예약 7년) · 0601(손님 메시지 민감)이 덮어 쓴다 — 차례대로 읽어 나중 값이 이긴다.
const MIGRATIONS = [
  "supabase/migrations/202612070101_activity_log_foundation.sql",
  "supabase/migrations/202612070501_activity_log_stage3_features.sql",
  "supabase/migrations/202612070601_activity_log_guest_privacy.sql",
  // 0-G G3 — 기능 platform_access(비상 접근 요청 · 승인 · 화면 기록).
  "supabase/migrations/202612100101_g3_platform_access_grants.sql",
].map((path) => readFileSync(join(process.cwd(), path), "utf8"));

function row(partial: Partial<ActivityRowCore> & { id: string; created_at: string }): ActivityRowCore {
  return {
    actor_kind: "user",
    actor_user_id: "u1",
    system_source: null,
    action: "price.change",
    target_type: "price_job",
    group_key: null,
    required_capability: null,
    ip: null,
    user_agent: null,
    ...partial,
  };
}

describe("기능 목록(레지스트리)", () => {
  it("민감 기능이 고르는 권한 키는 실제 권한 키다", () => {
    for (const key of ACTIVITY_FEATURE_KEYS) {
      const cap = ACTIVITY_FEATURES[key].requiredCapability;
      if (cap) expect(Object.prototype.hasOwnProperty.call(CAPABILITIES, cap)).toBe(true);
    }
  });

  it("급여 · 직원 서류 · 근태 · 시급 · 손님 메시지는 민감, 판매 캘린더는 아니다", () => {
    expect(requiredCapabilityFor("payroll")).toBe("payroll.view");
    expect(requiredCapabilityFor("staff_documents")).toBe("staff_documents.view");
    expect(requiredCapabilityFor("attendance")).toBe("attendance.manage");
    expect(requiredCapabilityFor("wages")).toBe("wages.manage");
    expect(requiredCapabilityFor("sales_calendar")).toBeNull();
    // 손님 이름이 들어 있어 guest_messages.view 도 있어야 보인다(2026-12-07 결정, 202612070601).
    expect(requiredCapabilityFor("guest_messages")).toBe("guest_messages.view");
  });

  it("손님 메시지 줄 — activity_log.view 만으로는 안 보이고, guest_messages.view 가 있으면 보인다", () => {
    const gm = { required_capability: requiredCapabilityFor("guest_messages") };
    expect(viewerCanSeeActivityRow(gm, ["activity_log.view"])).toBe(false);
    expect(viewerCanSeeActivityRow(gm, ["activity_log.view", "guest_messages.view"])).toBe(true);
    expect(visibleSensitiveCapabilities(["activity_log.view", "guest_messages.view"])).toContain("guest_messages.view");
    expect(visibleSensitiveCapabilities(["activity_log.view"])).not.toContain("guest_messages.view");
  });

  it("DB 정책 표 시드가 레지스트리와 같다(보관 등급 · 필요 권한)", () => {
    const seed = new Map<string, { retention: string; cap: string | null }>();
    for (const migration of MIGRATIONS) {
    const block = migration.slice(
      migration.indexOf("insert into public.activity_log_feature_policies"),
      migration.indexOf("on conflict (feature)"),
    );
    for (const match of block.matchAll(/\('([a-z_]+)', '(money|staff|system)', (null|'[a-z_.]+')\)/g)) {
      seed.set(match[1], { retention: match[2], cap: match[3] === "null" ? null : match[3].slice(1, -1) });
    }
    }
    expect([...seed.keys()].sort()).toEqual([...ACTIVITY_FEATURE_KEYS].sort());
    for (const key of ACTIVITY_FEATURE_KEYS) {
      expect(seed.get(key)).toEqual({ retention: ACTIVITY_FEATURES[key].retention, cap: ACTIVITY_FEATURES[key].requiredCapability });
    }
  });

  it("모르는 기능 키는 기능이 아니다, 관련 화면 링크는 기능마다", () => {
    expect(isActivityFeature("sales_calendar")).toBe(true);
    expect(isActivityFeature("nope")).toBe(false);
    expect(activityFeatureHref("sales_calendar")).toBe("/admin/ops/calendar");
    expect(activityFeatureHref("other")).toBeNull();
  });
});

describe("보관 등급", () => {
  it("돈 기능은 사람 · 시스템 모두 7년(money)", () => {
    expect(retentionClassFor("sales_calendar", "user")).toBe("money");
    expect(retentionClassFor("sales_calendar", "system")).toBe("money");
    expect(retentionClassFor("payroll", "user")).toBe("money");
    // 예약은 금액(매출)이 들어 있어 Beds24 가 남긴 줄도 7년.
    expect(retentionClassFor("reservations", "user")).toBe("money");
    expect(retentionClassFor("reservations", "system")).toBe("money");
  });
  it("그 밖은 사람 = staff(2년), 시스템 = system(1년)", () => {
    expect(retentionClassFor("guest_messages", "user")).toBe("staff");
    expect(retentionClassFor("guest_messages", "system")).toBe("system");
    expect(retentionClassFor("orders", "system")).toBe("system");
  });
});

describe("옛 기록 action → 기능", () => {
  it.each([
    ["member.role", "users"],
    ["invite.create", "users"],
    ["organization.switch", "users"],
    ["attendance_month_finalize", "attendance"],
    ["attendance_trusted_device_revoke", "attendance"],
    ["hourly_rate_set", "wages"],
    ["employment_type_set", "wages"],
    ["payroll_member_setting_update", "payroll"],
    ["linen_return_console_delete", "linen"],
    ["task_daily_report_slack_sent", "daily_report"],
    ["staff_document.review", "staff_documents"],
    ["checkin.device_revoke", "checkin"],
    ["recruit.status", "hiring"],
    ["something_else", "other"],
  ])("%s → %s", (action, feature) => {
    expect(legacyFeatureForAction(action)).toBe(feature);
  });
});

describe("권한 거르기", () => {
  it("민감 줄은 그 기능 권한까지 있어야 보인다", () => {
    const sensitive = row({ id: "a", created_at: "2026-12-07T00:00:00Z", required_capability: "payroll.view" });
    expect(viewerCanSeeActivityRow(sensitive, ["activity_log.view"])).toBe(false);
    expect(viewerCanSeeActivityRow(sensitive, ["activity_log.view", "payroll.view"])).toBe(true);
    expect(viewerCanSeeActivityRow(row({ id: "b", created_at: "2026-12-07T00:00:00Z" }), ["activity_log.view"])).toBe(true);
    expect(viewerCanSeeActivityRow(row({ id: "c", created_at: "2026-12-07T00:00:00Z" }), [])).toBe(false);
  });

  it("보이는 민감 키 목록은 보는 사람이 가진 것만", () => {
    expect(visibleSensitiveCapabilities(["payroll.view", "activity_log.view"]).sort()).toEqual(["payroll.view"]);
  });

  it("IP · 기기는 대표만, 전무 · 그 밖은 지운다(0-G G1 — 개발자 갈래 삭제)", () => {
    expect(canSeeActivityNetworkDetails("owner")).toBe(true);
    expect(canSeeActivityNetworkDetails("developer_super_admin")).toBe(false);
    expect(canSeeActivityNetworkDetails("senior_managing_director")).toBe(false);
    expect(canSeeActivityNetworkDetails("office_admin")).toBe(false);
    const full = row({ id: "a", created_at: "2026-12-07T00:00:00Z", ip: "1.2.3.4", user_agent: "UA" });
    expect(redactActivityRow(full, "senior_managing_director")).toMatchObject({ ip: null, user_agent: null });
    expect(redactActivityRow(full, "owner")).toMatchObject({ ip: "1.2.3.4", user_agent: "UA" });
  });

  it("activity_log.view 기본 = 대표 · 전무(0-G G1 — 개발자 빠짐, 운영자는 회사 로그를 못 본다)", () => {
    expect(roleCan("owner", "activity_log.view")).toBe(true);
    expect(roleCan("senior_managing_director", "activity_log.view")).toBe(true);
    expect(roleCan("developer_super_admin", "activity_log.view")).toBe(false);
    expect(roleCan("office_admin", "activity_log.view")).toBe(false);
    expect(roleCan("part_time_staff", "activity_log.view")).toBe(false);
  });
});

describe("묶기(1분 · 같은 사람 · 같은 행동 · 같은 대상 종류)", () => {
  it("이어진 같은 줄은 1분 안이면 한 묶음", () => {
    const rows = [
      row({ id: "1", created_at: "2026-12-07T10:00:50Z" }),
      row({ id: "2", created_at: "2026-12-07T10:00:30Z" }),
      row({ id: "3", created_at: "2026-12-07T10:00:00Z" }),
    ];
    const groups = groupActivityRows(rows);
    expect(groups).toHaveLength(1);
    expect(groups[0].rows.map((r) => r.id)).toEqual(["1", "2", "3"]);
  });

  it("묶음의 첫 줄(가장 새것)에서 1분을 넘으면 새 묶음", () => {
    const rows = [
      row({ id: "1", created_at: "2026-12-07T10:01:10Z" }),
      row({ id: "2", created_at: "2026-12-07T10:00:40Z" }),
      row({ id: "3", created_at: "2026-12-07T10:00:05Z" }),
    ];
    expect(groupActivityRows(rows).map((g) => g.rows.map((r) => r.id))).toEqual([["1", "2"], ["3"]]);
    expect(ACTIVITY_GROUP_WINDOW_MS).toBe(60_000);
  });

  it("다른 사람 · 다른 행동 · 다른 대상 종류 · 사이에 낀 줄은 끊는다", () => {
    const rows = [
      row({ id: "1", created_at: "2026-12-07T10:00:50Z" }),
      row({ id: "2", created_at: "2026-12-07T10:00:45Z", actor_user_id: "u2" }),
      row({ id: "3", created_at: "2026-12-07T10:00:40Z" }),
      row({ id: "4", created_at: "2026-12-07T10:00:35Z", action: "min_stay.change" }),
      row({ id: "5", created_at: "2026-12-07T10:00:30Z", target_type: "other" }),
    ];
    expect(groupActivityRows(rows)).toHaveLength(5);
  });

  it("시스템 줄은 출처가 같아야 묶인다", () => {
    const base = { actor_kind: "system" as const, actor_user_id: null, action: "reservation.created", target_type: "reservation" };
    const rows = [
      row({ id: "1", created_at: "2026-12-07T10:00:50Z", ...base, system_source: "beds24" }),
      row({ id: "2", created_at: "2026-12-07T10:00:40Z", ...base, system_source: "beds24" }),
      row({ id: "3", created_at: "2026-12-07T10:00:30Z", ...base, system_source: "cron" }),
    ];
    expect(groupActivityRows(rows).map((g) => g.rows.length)).toEqual([2, 1]);
  });

  it("같은 group_key 는 1분을 넘어도 한 묶음", () => {
    const rows = [
      row({ id: "1", created_at: "2026-12-07T10:05:00Z", group_key: "job-1" }),
      row({ id: "2", created_at: "2026-12-07T10:00:00Z", group_key: "job-1" }),
    ];
    expect(groupActivityRows(rows)).toHaveLength(1);
  });
});

describe("도쿄 날짜 범위 · 커서", () => {
  it("도쿄 하루 = +09:00 0시부터 다음 날 0시 전까지", () => {
    expect(activityTimeBounds({ from: "2026-12-01", to: "2026-12-07" }, "Asia/Tokyo")).toEqual({
      start: "2026-12-01T00:00:00+09:00",
      endExclusive: "2026-12-08T00:00:00+09:00",
    });
    expect(activityTimeBounds({ from: null, to: null }, "Asia/Tokyo")).toEqual({ start: null, endExclusive: null });
    expect(activityTimeBounds({ from: "bad", to: "2026-13-40" }, "Asia/Tokyo")).toEqual({ start: null, endExclusive: null });
    // 다른 회사(뉴욕) — 그 회사의 하루로 자른다(제품 규칙 11).
    expect(activityTimeBounds({ from: "2026-12-01", to: "2026-12-01" }, "America/New_York")).toEqual({
      start: "2026-12-01T00:00:00-05:00",
      endExclusive: "2026-12-02T00:00:00-05:00",
    });
  });

  it("커서는 시각 + id 를 오가며, 망가진 값은 null", () => {
    const cursor = encodeActivityCursor({ createdAt: "2026-12-07T10:00:00.123456+00:00", id: "00000000-0000-4000-8000-000000000001" });
    expect(decodeActivityCursor(cursor)).toEqual({ createdAt: "2026-12-07T10:00:00.123456+00:00", id: "00000000-0000-4000-8000-000000000001" });
    expect(decodeActivityCursor("garbage")).toBeNull();
    expect(decodeActivityCursor(null)).toBeNull();
  });

  it("커서 시각은 엄격한 ISO 만 — Date.parse 가 받는 다른 모양 · 따옴표는 null", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    const raw = (createdAt: string) => Buffer.from(JSON.stringify([createdAt, id]), "utf8").toString("base64url");
    expect(decodeActivityCursor(raw('Jan 1 2000 (",ip.eq.1.2.3.4")'))).toBeNull();
    expect(decodeActivityCursor(raw('2026-12-07T10:00:00Z"'))).toBeNull();
    expect(decodeActivityCursor(raw("2026-12-07"))).toBeNull();
    expect(decodeActivityCursor(raw("2026-12-07T10:00:00.1234567Z"))).toBeNull();
    expect(decodeActivityCursor(raw("2026-12-07T10:00:00Z"))).toEqual({ createdAt: "2026-12-07T10:00:00Z", id });
    expect(decodeActivityCursor(raw("2026-12-07T10:00:00.5+09:00"))).toEqual({ createdAt: "2026-12-07T10:00:00.5+09:00", id });
  });
});

describe("activityRoomsLabel", () => {
  it("같은 이름은 한 번, 3개 넘으면 +N", async () => {
    const { activityRoomsLabel } = await import("@/lib/activity-log-model");
    expect(activityRoomsLabel(["A 101", "A 101", "B 2"])).toBe("A 101, B 2");
    expect(activityRoomsLabel(["1", "2", "3", "4", "5"])).toBe("1, 2, 3 +2");
    expect(activityRoomsLabel([" "])).toBeNull();
  });
});

describe("bookingActivityEntries", () => {
  it("활동 정보가 있는 결과만 시스템 줄로, 같은 배달은 같은 묶음 키 · 손님 · 방은 metadata 에 따로", async () => {
    const { bookingActivityEntries } = await import("@/lib/activity-log-model");
    const entries = bookingActivityEntries(
      [
        {
          ok: true,
          sourceReservationId: "12345",
          reservationId: "00000000-0000-4000-8000-000000000001",
          activity: { organizationId: "org", kind: "created", guestName: "Kim", roomLabel: "A 101", checkInDate: "2026-12-10", checkOutDate: "2026-12-12" },
        },
        { ok: true, sourceReservationId: "999" },
        { ok: false, sourceReservationId: "777" },
      ],
      "2026-12-07T00:00:00.000Z",
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      source: "beds24",
      feature: "reservations",
      action: "reservation.created",
      targetLabel: "Kim · A 101",
      groupKey: "beds24:2026-12-07T00:00:00.000Z",
      changes: [{ field: "stay", before: null, after: "2026-12-10 → 2026-12-12" }],
      metadata: { booking_id: "12345", guest_name: "Kim", room: "A 101" },
    });
  });

  it("취소 결과도 예약 행 id(reservationId)를 target_id 로 — 판매 캘린더 패널이 열린다", async () => {
    const { bookingActivityEntries } = await import("@/lib/activity-log-model");
    const entries = bookingActivityEntries(
      [
        {
          ok: true,
          sourceReservationId: "5277809875",
          reservationId: "00000000-0000-4000-8000-000000000002",
          activity: { organizationId: "org", kind: "cancelled", guestName: "Kim", roomLabel: "A 101", checkInDate: null, checkOutDate: null },
        },
      ],
      "k",
    );
    expect(entries[0]).toMatchObject({ action: "reservation.cancelled", targetId: "00000000-0000-4000-8000-000000000002" });
  });

  it("변경은 실제로 바뀐 칸만 changes 로", async () => {
    const { bookingActivityEntries } = await import("@/lib/activity-log-model");
    const changes = [{ field: "check_out_date", before: "2026-12-12", after: "2026-12-13" }];
    const entries = bookingActivityEntries(
      [
        {
          ok: true,
          sourceReservationId: "1",
          activity: { organizationId: "org", kind: "updated", guestName: "Kim", roomLabel: "A 101", checkInDate: "2026-12-10", checkOutDate: "2026-12-13", changes },
        },
      ],
      "k",
    );
    expect(entries[0].changes).toEqual(changes);
  });
});

describe("reservationFieldChanges", () => {
  it("(전, 후) — 저장돼 있던 값과 다른 칸만, 모르는(undefined) 칸은 비교하지 않는다", async () => {
    const { reservationFieldChanges } = await import("@/lib/activity-log-model");
    expect(
      reservationFieldChanges(
        { room_label: "A 101", guest_name: "Kim", check_in_date: "2026-12-10", check_out_date: "2026-12-12", status: "confirmed" },
        { room_label: "A 102", guest_name: "Kim", check_in_date: "2026-12-10", check_out_date: "2026-12-13", status: "confirmed" },
      ),
    ).toEqual([
      { field: "room", before: "A 101", after: "A 102" },
      { field: "check_out_date", before: "2026-12-12", after: "2026-12-13" },
    ]);
    expect(reservationFieldChanges({ room_label: "A 101" }, { room_label: "A 101", guest_name: "Kim" })).toEqual([]);
  });
});

describe("활동 로그 문구 — 레지스트리 ↔ 사전(ko · ja · en)", () => {
  it("모든 action · 바뀐 칸 이름이 세 언어에 있다", async () => {
    const { ACTIVITY_ACTIONS, ACTIVITY_CHANGE_FIELDS } = await import("@/config/activity-log-features");
    const { getDictionary } = await import("@/lib/i18n");
    for (const locale of ["ko", "ja", "en"] as const) {
      const d = getDictionary(locale).activityLog;
      for (const action of ACTIVITY_ACTIONS) expect(d.actions as Record<string, string>, `${locale} ${action}`).toHaveProperty([action]);
      for (const field of ACTIVITY_CHANGE_FIELDS) expect(d.fields as Record<string, string>, `${locale} ${field}`).toHaveProperty([field]);
      expect(Object.keys(d.actions).sort()).toEqual([...ACTIVITY_ACTIONS].sort());
      expect(Object.keys(d.fields).sort()).toEqual([...ACTIVITY_CHANGE_FIELDS].sort());
    }
  });

  it("옛 기록 action 은 모두 레지스트리에 있다", async () => {
    const { ACTIVITY_ACTIONS } = await import("@/config/activity-log-features");
    for (const legacy of [
      "member.role",
      "member.delete",
      "invite.create",
      "attendance_month_reopen",
      "attendance_month_finalize",
      "attendance_allowance_created",
      "hourly_rate_set",
      "employment_type_set",
      "payroll_payment_check",
      "org_payroll_settings_update",
      "linen_return_console_update",
      "task_daily_report_slack_sent",
    ]) {
      expect(ACTIVITY_ACTIONS).toContain(legacy);
    }
  });
});

describe("값 그리기 — 아는 칸은 날 값으로 찍지 않는다", () => {
  for (const [locale, tag] of [["ko", "ko-KR"], ["ja", "ja-JP"], ["en", "en-US"]] as const) {
    const dict = getDictionary(locale);
    const ctx = {
      buildingLabels: testBuildingNames(locale),
      localeTag: tag,
      currencyCode: "EUR",
      statusLabels: dict.admin.reservationStatusLabels,
      yes: dict.activityLog.ui.yes,
      no: dict.activityLog.ui.no,
      targetTypes: dict.activityLog.targetTypes as Record<string, string>,
    };
    it(`${locale}: 상태 · 날짜 · 돈 · 참거짓 · 묶음 날짜`, () => {
      for (const status of ["confirmed", "cancelled", "checked_in", "checked_out", "no_show"]) {
        expect(activityValueText("status", status, ctx)).not.toBe(status);
      }
      expect(activityValueText("check_in_date", "2026-12-24", ctx)).not.toContain("2026-12-24");
      expect(activityValueText("check_out_date", "2026-12-26", ctx)).not.toContain("2026-12-26");
      expect(activityValueText("stay", "2026-12-12 → 2026-12-14", ctx)).not.toMatch(/\d{4}-\d{2}-\d{2}/);
      expect(activityValueText("price", 12000, ctx)).toMatch(/€|EUR/);
      expect(activityValueText("price", 12000, ctx)).not.toMatch(/¥|JPY|円/);
      expect(activityValueText("flag", true, ctx)).toBe(dict.activityLog.ui.yes);
      expect(activityValueText("flag", false, ctx)).toBe(dict.activityLog.ui.no);
      expect(activityValueText("min_stay", 12000, ctx)).not.toBe("12000");
      expect(activitySubjectText({ room: "아라키초A 201", date: "2026-12-24" }, ctx)).not.toContain("2026-12-24");
      if (locale !== "ko") expect(activitySubjectText({ room: "아라키초A 201" }, ctx)).not.toMatch(/[가-힣]/);
    });
    it(`${locale}: 대상 — 날짜 이름 · 이름 없는 줄 · 리넨 건물`, () => {
      expect(activityTargetText({ target_label: "2026-12-07", metadata: {} }, ctx)).not.toContain("2026-12-07");
      expect(activityTargetText({ target_label: null, target_type: "invite_code", metadata: {} }, ctx)).toBe(
        (dict.activityLog.targetTypes as Record<string, string>).invite_code,
      );
      const linen = activityTargetText({ target_label: null, target_type: "linen_return_record", metadata: { building_name: "아라키초A" } }, ctx);
      if (locale !== "ko") expect(linen).not.toMatch(/[가-힣]/);
      expect(linen).not.toBe("");
    });
  }
  it("통화를 모르면 자리 구분 숫자만", () => {
    const dict = getDictionary("en");
    const ctx = {
      buildingLabels: {},
      localeTag: "en-US",
      currencyCode: null,
      statusLabels: dict.admin.reservationStatusLabels,
      yes: "Yes",
      no: "No",
      targetTypes: {},
    };
    expect(activityValueText("price", 12000, ctx)).toBe("12,000");
  });
});

describe("activityValueText — 기능별 상태 · 중요도 · 교통비 금액", () => {
  const ctx = {
    buildingLabels: {},
    localeTag: "ko-KR",
    currencyCode: "JPY",
    statusLabels: { confirmed: "확정" },
    statusByFeature: { orders: { closed: "닫힘" }, maintenance: { closed: "완료" } },
    priorityLabels: { urgent: "긴급" },
    yes: "예",
    no: "아니요",
    targetTypes: {},
  };
  it("같은 값(closed)도 기능마다 다른 이름, 없으면 예약 이름 → 원래 값", () => {
    expect(activityValueText("status", "closed", ctx, "orders")).toBe("닫힘");
    expect(activityValueText("status", "closed", ctx, "maintenance")).toBe("완료");
    expect(activityValueText("status", "confirmed", ctx, "reservations")).toBe("확정");
    expect(activityValueText("status", "weird", ctx, "orders")).toBe("weird");
  });
  it("중요도는 이름으로, 교통비 amount 는 회사 통화로", () => {
    expect(activityValueText("priority", "urgent", ctx)).toBe("긴급");
    expect(activityValueText("amount", 1200, ctx)).toContain("1,200");
    expect(activityValueText("amount", 1200, ctx)).not.toBe("1,200");
  });
});

describe("activityLog 상태 이름 사전 — 세 언어가 같은 기능 · 같은 값", () => {
  it("statusValues · priorityValues 키가 ko · ja · en 에서 같다", () => {
    const keysOf = (o: Record<string, Record<string, string>>) =>
      Object.entries(o).map(([f, v]) => `${f}:${Object.keys(v).sort().join(",")}`).sort();
    const en = getDictionary("en").activityLog;
    for (const lang of ["ko", "ja"] as const) {
      const d = getDictionary(lang).activityLog;
      expect(keysOf(d.statusValues)).toEqual(keysOf(en.statusValues));
      expect(Object.keys(d.priorityValues).sort()).toEqual(Object.keys(en.priorityValues).sort());
    }
  });
});

describe("예전 기록 불러오기(202612070701)", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/202612070701_activity_log_backfill.sql"), "utf8");
  const body = sql.slice(sql.indexOf("create or replace function public.backfill_activity_log"));

  it("metadata.backfilled === true 만 불러온 줄", () => {
    expect(isBackfilledActivity({ backfilled: true, backfill_ref: "backfill:x" })).toBe(true);
    expect(isBackfilledActivity({ backfilled: "true" })).toBe(false);
    expect(isBackfilledActivity({ backfilled: false })).toBe(false);
    expect(isBackfilledActivity({})).toBe(false);
    expect(isBackfilledActivity(null)).toBe(false);
    expect(isBackfilledActivity([{ backfilled: true }])).toBe(false);
  });

  it("넣는 행동 키는 모두 지금 쓰는 키(사전 · 목록에 있다)", () => {
    const keys = new Set<string>();
    for (const match of body.matchAll(/'((?:attendance_|cleaning_list\.|cleaning_assign\.|automation\.|maintenance\.|order\.|lost_item\.|complaint\.|announcement\.|board\.|suggestion\.|price\.|min_stay\.)[a-z_.]+)'/g)) {
      keys.add(match[1]);
    }
    // 급여는 'payroll_round_' || action — 원본 표의 CHECK 값 10개.
    for (const action of ["request", "cancel_request", "approve", "undo_approve", "return", "revert", "paid", "unpaid", "sent", "unsent"]) {
      expect(body).toContain(`'${action}'`);
      keys.add(`payroll_round_${action}`);
    }
    // 대상 종류(target_type) 값은 행동 키가 아니다.
    keys.delete("attendance_session");
    expect(keys.size).toBeGreaterThan(30);
    const known = new Set<string>(ACTIVITY_ACTIONS);
    for (const key of keys) expect(known.has(key), key).toBe(true);
  });

  it("넣는 기능 키는 모두 정책 표에 있는 기능", () => {
    const features = new Set<string>();
    for (const match of body.matchAll(/select 'backfill:[^']*'[^,]*,\s*(?:case[^']*'([a-z_]+)'[^']*'([a-z_]+)' end|'([a-z_]+)')/g)) {
      for (const value of match.slice(1)) if (value) features.add(value);
    }
    expect(features.size).toBeGreaterThan(8);
    for (const feature of features) expect(isActivityFeature(feature), feature).toBe(true);
  });

  it("service_role 만 실행 · 시각 예외는 트랜잭션 설정 + backfilled 표시가 함께일 때만", () => {
    expect(sql).toMatch(/revoke all on function public\.backfill_activity_log\(uuid\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.backfill_activity_log\(uuid\) to service_role;/);
    expect(sql).toContain("security definer");
    expect(sql).toContain("set search_path = ''");
    expect(sql).toMatch(/current_setting\('foldy\.activity_log_backfill', true\) = 'on'\s+and coalesce\(new\.metadata ->> 'backfilled', ''\) = 'true'/);
    expect(body).toContain("set_config('foldy.activity_log_backfill', 'on', true)");
    expect(body).toContain("set_config('foldy.activity_log_backfill', 'off', true)");
    // 고칠 수 없음 트리거는 건드리지 않는다.
    expect(sql).not.toContain("audit_logs_guard_immutable()\nreturns");
    expect(sql).not.toMatch(/disable trigger/);
  });

  it("원본마다 회사 조건 · 다시 돌려도 같은 키", () => {
    const sources = [...body.matchAll(/from public\.([a-z_0-9]+) [a-z]+\b/g)].map((m) => m[1]);
    expect(sources.length).toBeGreaterThan(15);
    // from 절마다 같은 문장 안에 organization_id = p_organization_id 가 있다(줄 수로 대략 — 각 union 가지에).
    const branches = body.split(/\n\s+union all\n/);
    for (const branch of branches.slice(0, -1)) expect(branch).toContain("organization_id = p_organization_id");
    expect(body).toContain("'backfilled', true, 'backfill_ref', c.ref");
    // 다시 돌려도 한 번만 — 바뀔 수 있는 metadata 를 훑지 않고 유일 색인 + on conflict 로(감사 2026-12-07).
    expect(body).not.toContain("a.metadata ->> 'backfill_ref' = c.ref");
    expect(sql).toMatch(
      /create unique index if not exists audit_logs_backfill_ref_uidx\s+on public\.audit_logs \(organization_id, \(metadata ->> 'backfill_ref'\)\)\s+where metadata \? 'backfill_ref';/,
    );
    expect(body).toMatch(/on conflict \(organization_id, \(metadata ->> 'backfill_ref'\)\) where metadata \? 'backfill_ref' do nothing;/);
    expect(body).toContain("pg_advisory_xact_lock");
  });

  it("불러오기 밖의 넣기는 backfilled · backfill_ref 를 지운다(흉내 · 색인 선점 막기)", () => {
    const fill = sql.slice(sql.indexOf("create or replace function public.audit_logs_fill_defaults"), sql.indexOf("-- ── 2)"));
    const elseBranch = fill.slice(fill.indexOf("new.created_at := now();"));
    expect(elseBranch).toMatch(/new\.metadata := new\.metadata - 'backfilled' - 'backfill_ref';/);
  });

  it("가격 줄 키 · 묶음 키에 바꾼 사람이 들어간다", () => {
    expect(body).toContain("'backfill:price_change_logs:' || p.field || ':' || p.job_id || ':' || p.changed_by");
    expect(body).toContain("p.job_id::text || ':' || p.changed_by::text");
  });

  it("지금 로그 겹침 — 대상 id 가 없으면 대상 종류 + 식별 칸까지 같아야 건너뛴다", () => {
    expect(body).toMatch(/c\.target_id is not null and a\.target_id = c\.target_id/);
    expect(body).toMatch(/a\.target_type is not distinct from c\.target_type/);
    expect(body).toMatch(/a\.metadata @> c\.match_keys/);
    expect(body).not.toMatch(/c\.target_id is null or a\.target_id = c\.target_id/);
  });

  it("휴가 취소는 취소한 사람만(모르면 넣지 않음)", () => {
    expect(body).toMatch(/l\.cancelled_by_user_id is not null/);
  });

  it("세 언어 모두 「예전 기록에서 불러옴」 표시가 있다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      expect(getDictionary(locale).activityLog.ui.backfilled.length).toBeGreaterThan(0);
    }
  });
});

describe("activityRowHref — 「관리 화면 열기」", () => {
  const uuid = "3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
  const resv = (target_id: string | null) => ({ feature: "reservations" as const, target_id });

  it("예약 줄 + 판매 캘린더 권한 + uuid → 판매 캘린더 그 예약 패널", () => {
    expect(activityRowHref(resv(uuid), "admin", { salesCalendar: true })).toBe(`/admin/ops/calendar?resv=${uuid}`);
    expect(activityRowHref(resv(uuid), "mobile", { salesCalendar: true })).toBe(`/mobile/ops/calendar?resv=${uuid}`);
    expect(activityRowHref(resv(uuid.toUpperCase()), "admin", { salesCalendar: true })).toBe(`/admin/ops/calendar?resv=${uuid.toUpperCase()}`);
  });

  it("권한은 있지만 uuid 가 아니면(Beds24 번호 · 없음) 판매 캘린더만", () => {
    for (const id of [null, "", "12345678", "HMABCDEF", `${uuid}x`]) {
      expect(activityRowHref(resv(id), "admin", { salesCalendar: true })).toBe("/admin/ops/calendar");
      expect(activityRowHref(resv(id), "mobile", { salesCalendar: true })).toBe("/mobile/ops/calendar");
    }
  });

  it("target_id 가 없는 옛 줄은 읽을 때 찾은 link_target_id 로 패널을 연다 · target_id 가 우선", () => {
    const other = "11111111-2222-4333-8444-555555555555";
    expect(activityRowHref({ ...resv(null), link_target_id: uuid }, "admin", { salesCalendar: true })).toBe(`/admin/ops/calendar?resv=${uuid}`);
    expect(activityRowHref({ ...resv(null), link_target_id: uuid }, "mobile", { salesCalendar: true })).toBe(`/mobile/ops/calendar?resv=${uuid}`);
    expect(activityRowHref({ ...resv(other), link_target_id: uuid }, "admin", { salesCalendar: true })).toBe(`/admin/ops/calendar?resv=${other}`);
    expect(activityRowHref({ ...resv(null), link_target_id: null }, "admin", { salesCalendar: true })).toBe("/admin/ops/calendar");
    expect(activityRowHref({ ...resv(null), link_target_id: uuid }, "admin", { salesCalendar: false })).toBe("/admin/calendar");
  });

  it("판매 캘린더 권한이 없으면 지금처럼 예약 캘린더", () => {
    for (const options of [{ salesCalendar: false }, {}, undefined]) {
      expect(activityRowHref(resv(uuid), "admin", options)).toBe("/admin/calendar");
      expect(activityRowHref(resv(uuid), "mobile", options)).toBe("/mobile/calendar");
    }
  });

  it("다른 기능은 권한과 상관없이 activityFeatureHref 그대로", () => {
    for (const feature of ACTIVITY_FEATURE_KEYS.filter((key) => key !== "reservations")) {
      for (const surface of ["admin", "mobile"] as const) {
        for (const salesCalendar of [true, false]) {
          expect(activityRowHref({ feature, target_id: uuid }, surface, { salesCalendar })).toBe(activityFeatureHref(feature, surface));
        }
      }
    }
  });
});
