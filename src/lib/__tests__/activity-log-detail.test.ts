import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));

import {
  groupedLineTime,
  longTime,
  spansSeveralDays,
  stayRangeText,
  systemSourceText,
  timeSpanText,
  type ActivityView,
} from "@/components/activity-log/activity-log-format";
import { buildActivityReservationExtras, loadActivityDetailExtras, roomPlaceOf, type ReservationDetailSource } from "@/lib/activity-log-detail";
import {
  activityExpiresAt,
  activityRetentionYears,
  activityTimeSpan,
  DetailExtrasCache,
  groupedRecordLines,
  groupReservationId,
  needsDetailExtras,
  stayNeedsYear,
  stayNights,
} from "@/lib/activity-log-detail-model";
import type { ActivityLogRow } from "@/lib/activity-log-query";
import { getDictionary } from "@/lib/i18n";
import type { AppSession } from "@/lib/session";

const ORG = "11111111-1111-4111-8111-111111111111";
const LOG_ID = "22222222-2222-4222-8222-222222222222";
const RES_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "44444444-4444-4444-8444-444444444444";

function session(capabilities: string[], lang: "ko" | "ja" | "en" = "ko"): AppSession {
  return {
    organization: { id: ORG },
    user: { preferredLanguage: lang },
    capabilities,
  } as unknown as AppSession;
}

function logRow(over: Partial<ActivityLogRow> = {}): ActivityLogRow {
  return {
    id: LOG_ID,
    created_at: "2026-12-08T05:32:07.000Z",
    actor_kind: "system",
    actor_user_id: null,
    actor_name: null,
    system_source: "beds24",
    feature: "reservations",
    action: "reservation.cancelled",
    target_type: "reservation",
    target_id: RES_ID,
    target_label: "HM123",
    changes: [],
    summary: null,
    result: "succeeded",
    error_code: null,
    group_key: null,
    required_capability: null,
    retention_class: "money",
    metadata: {},
    ...over,
  } as ActivityLogRow;
}

const reservation: ReservationDetailSource = {
  id: RES_ID,
  status: "cancelled",
  source: "beds24",
  guest_name: "Jane Doe",
  check_in_date: "2026-12-20",
  check_out_date: "2026-12-23",
  property_name: "B1",
  room_label: "B1 201",
  last_known_amount: 48000,
  source_reservation_id: "98765",
  raw_payload: { referer: "Airbnb", apiReference: "HMABC123", bookId: 98765, numAdult: 2, numChild: 1, stripeToken: "secret" },
};

/** 가짜 supabase — 부른 eq 를 적어 두고, 회사가 맞을 때만 행을 준다. */
function fakeClient(rows: { reservations?: Record<string, unknown> | null; memberships?: Record<string, unknown> | null }, calls: string[][]) {
  return () => ({
    from(table: string) {
      const filters: Record<string, string> = {};
      const builder = {
        select: () => builder,
        eq: (column: string, value: string) => {
          filters[column] = value;
          calls.push([table, column, value]);
          return builder;
        },
        maybeSingle: async () => {
          const row = (rows as Record<string, Record<string, unknown> | null | undefined>)[table] ?? null;
          if (!row || filters.organization_id !== row.organization_id) return { data: null, error: null };
          return { data: row, error: null };
        },
      };
      return builder;
    },
  });
}

describe("loadActivityDetailExtras — 권한 · 회사 범위", () => {
  it("activity_log.view 가 없으면 forbidden", async () => {
    const getLog = vi.fn();
    const result = await loadActivityDetailExtras(session([]), LOG_ID, { getLog, client: fakeClient({}, []) });
    expect(result).toEqual({ ok: false, reason: "forbidden" });
    expect(getLog).not.toHaveBeenCalled();
  });

  it("줄을 못 읽으면(민감 키 없음 · 다른 회사) not_found", async () => {
    const result = await loadActivityDetailExtras(session(["activity_log.view"]), LOG_ID, {
      getLog: async () => null,
      client: fakeClient({}, []),
    });
    expect(result).toEqual({ ok: false, reason: "not_found" });
  });

  it("손님 · 금액 권한이 없으면 그 칸은 키째 없다", async () => {
    const result = await loadActivityDetailExtras(session(["activity_log.view"]), LOG_ID, {
      getLog: async () => logRow(),
      client: fakeClient({ reservations: { ...reservation, organization_id: ORG } }, []),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const rv = result.extras.reservation;
    expect(rv?.state).toBe("found");
    expect(rv).not.toHaveProperty("guestName");
    expect(rv).not.toHaveProperty("adults");
    expect(rv).not.toHaveProperty("amount");
    expect(JSON.stringify(rv)).not.toContain("secret");
    expect(JSON.stringify(rv)).not.toContain("Jane");
  });

  it("손님 메시지 권한 = 손님만, 판매 권한 = 손님 + 금액", async () => {
    const deps = { getLog: async () => logRow(), client: fakeClient({ reservations: { ...reservation, organization_id: ORG } }, []) };
    const cs = await loadActivityDetailExtras(session(["activity_log.view", "guest_messages.view"]), LOG_ID, deps);
    const owner = await loadActivityDetailExtras(session(["activity_log.view", "ops_admin.access"]), LOG_ID, deps);
    if (!cs.ok || !owner.ok) throw new Error("expected ok");
    expect(cs.extras.reservation).toMatchObject({ guestName: "Jane Doe", adults: 2, children: 1 });
    expect(cs.extras.reservation).not.toHaveProperty("amount");
    expect(owner.extras.reservation).toMatchObject({ guestName: "Jane Doe", amount: 48000 });
  });

  it("예약 · 멤버십 조회는 늘 내 회사로 좁힌다 — 다른 회사 예약은 「찾을 수 없음」", async () => {
    const calls: string[][] = [];
    const result = await loadActivityDetailExtras(session(["activity_log.view", "ops_admin.access"]), LOG_ID, {
      getLog: async () => logRow({ actor_kind: "user", actor_user_id: USER_ID, system_source: null }),
      client: fakeClient(
        {
          reservations: { ...reservation, organization_id: "99999999-9999-4999-8999-999999999999" },
          memberships: { role: "owner", organization_id: ORG },
        },
        calls,
      ),
    });
    expect(result).toEqual({ ok: true, extras: { actorRole: "대표", reservation: { state: "missing" } } });
    expect(calls).toContainEqual(["reservations", "organization_id", ORG]);
    expect(calls).toContainEqual(["memberships", "organization_id", ORG]);
  });

  it("옛 줄은 link_target_id 로 예약을 찾고, 예약 줄이 아니면 예약 묶음이 없다", async () => {
    const getLog = vi.fn(async () => logRow({ target_id: "98765", link_target_id: RES_ID }));
    const result = await loadActivityDetailExtras(session(["activity_log.view"]), LOG_ID, {
      getLog,
      client: fakeClient({ reservations: { ...reservation, organization_id: ORG } }, []),
    });
    expect(getLog).toHaveBeenCalledWith(expect.anything(), LOG_ID, { reservationLinks: "always" });
    // target_id 가 uuid 가 아니면(옛 Beds24 번호) link 로.
    expect(result.ok && result.extras.reservation?.state).toBe("found");
    const other = await loadActivityDetailExtras(session(["activity_log.view"]), LOG_ID, {
      getLog: async () => logRow({ feature: "cleaning", target_id: null }),
      client: fakeClient({}, []),
    });
    expect(other).toEqual({ ok: true, extras: { actorRole: null, reservation: null } });
  });

  it("target_id 가 비었을 때 link_target_id 로 찾는다", async () => {
    const result = await loadActivityDetailExtras(session(["activity_log.view"]), LOG_ID, {
      getLog: async () => logRow({ target_id: null, link_target_id: RES_ID }),
      client: fakeClient({ reservations: { ...reservation, organization_id: ORG } }, []),
    });
    expect(result.ok && result.extras.reservation?.state).toBe("found");
  });
});

describe("buildActivityReservationExtras", () => {
  it("채널 번호 먼저 · Beds24 번호는 다를 때만 · Airbnb 색 키", () => {
    const rv = buildActivityReservationExtras(reservation, { guest: false, amount: false });
    expect(rv).toMatchObject({ state: "found", channelName: "Airbnb", channelKey: "airbnb", number: "HMABC123", beds24Id: "98765", status: "cancelled" });
  });

  it("방 이름에 건물이 이미 있으면 두 번 붙이지 않는다", () => {
    expect(roomPlaceOf("B1", "B1 201")).toBe("B1 201");
    expect(roomPlaceOf("B1", "201")).toBe("B1 201");
    expect(roomPlaceOf("", "201")).toBe("201");
  });
});

describe("보관 기한", () => {
  it("등급별 햇수 — money 7 · staff 2 · 그 밖 1", () => {
    expect(activityRetentionYears("money")).toBe(7);
    expect(activityRetentionYears("staff")).toBe(2);
    expect(activityRetentionYears("system")).toBe(1);
    expect(activityRetentionYears(null)).toBe(1);
  });

  it("expires_at 이 있으면 그대로, 없으면 만든 시각 + 햇수(윤일은 2월 28일)", () => {
    expect(activityExpiresAt({ created_at: "2026-12-08T05:00:00Z", retention_class: "money", expires_at: "2033-12-08T05:00:00Z" })).toBe(
      "2033-12-08T05:00:00Z",
    );
    expect(activityExpiresAt({ created_at: "2026-12-08T05:00:00.000Z", retention_class: "staff" })).toBe("2028-12-08T05:00:00.000Z");
    expect(activityExpiresAt({ created_at: "2028-02-29T00:00:00.000Z", retention_class: "system" })).toBe("2029-02-28T00:00:00.000Z");
    expect(activityExpiresAt({ created_at: "nope", retention_class: "money" })).toBeNull();
  });
});

const ko = getDictionary("ko").activityLog;
const view = (lang: "ko" | "en" = "ko"): ActivityView =>
  ({
    d: getDictionary(lang).activityLog,
    buildingLabels: {},
    localeTag: lang,
    timeZone: "Asia/Tokyo",
    currencyCode: "JPY",
    statusLabels: {},
    salesCalendar: true,
  }) as ActivityView;

describe("초까지 시각 · 묶음 범위", () => {
  it("회사 시간대로 초까지", () => {
    expect(longTime("2026-12-08T05:32:07Z", view())).toContain("14:32:07");
    expect(longTime("2026-12-08T05:32:07Z", view())).toContain("12월 8일");
  });

  it("같은 날 묶음은 끝을 시각만, 한 순간이면 하나만", () => {
    const span = activityTimeSpan([{ created_at: "2026-12-08T05:32:59Z" }, { created_at: "2026-12-08T05:32:07Z" }]);
    expect(span).toEqual({ first: "2026-12-08T05:32:07Z", last: "2026-12-08T05:32:59Z" });
    const text = timeSpanText(span!, view());
    expect(text).toMatch(/14:32:07 ~ 14:32:59$/);
    expect(timeSpanText({ first: span!.first, last: span!.first }, view())).not.toContain("~");
  });
});

describe("보낸 곳", () => {
  it("시스템 줄 = 출처 · 일의 종류, 직원 줄 = 없음", () => {
    expect(systemSourceText({ actor_kind: "system", system_source: "beds24", action: "reservation.cancelled" }, ko)).toBe("Beds24 웹훅 · 예약 상태 변경");
    expect(systemSourceText({ actor_kind: "system", system_source: "cron", action: "something.else" }, ko)).toBe("정해진 시각 작업");
    expect(systemSourceText({ actor_kind: "user", system_source: null, action: "reservation.cancelled" }, ko)).toBeNull();
  });
});

describe("묶인 기록 줄", () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ id: `r${i}`, created_at: `2026-12-08T05:32:0${7 - i}Z` }));
  it("시각 오름차순 5줄 + 남은 수, 펼치면 전부", () => {
    const folded = groupedRecordLines(rows, false);
    expect(folded.visible.map((r) => r.id)).toEqual(["r7", "r6", "r5", "r4", "r3"]);
    expect(folded.rest).toBe(3);
    expect(groupedRecordLines(rows, true)).toMatchObject({ rest: 0 });
    expect(groupedRecordLines(rows, true).visible).toHaveLength(8);
  });
});

describe("박 수", () => {
  it("날짜 키끼리", () => {
    expect(stayNights("2026-12-20", "2026-12-23")).toBe(3);
    expect(stayNights("2026-12-20", "2026-12-20")).toBeNull();
    expect(stayNights(null, "2026-12-23")).toBeNull();
  });
});

describe("묶음 안 예약 판정", () => {
  const OTHER = "55555555-5555-4555-8555-555555555555";
  it("모두 같은 예약이면 그 id, 섞이면 mixed, 모르면 null", () => {
    expect(groupReservationId([{ target_id: RES_ID }, { target_id: "98765", link_target_id: RES_ID }])).toBe(RES_ID);
    expect(groupReservationId([{ target_id: RES_ID }, { target_id: OTHER }])).toBe("mixed");
    expect(groupReservationId([{ target_id: "98765" }, { target_id: null }])).toBeNull();
  });

  it("호출이 필요한 줄 — 직원 줄 · 섞이지 않은 예약 줄만", () => {
    expect(needsDetailExtras({ actor_kind: "system", actor_user_id: null, feature: "cleaning" }, null)).toBe(false);
    expect(needsDetailExtras({ actor_kind: "system", actor_user_id: null, feature: "reservations" }, RES_ID)).toBe(true);
    expect(needsDetailExtras({ actor_kind: "system", actor_user_id: null, feature: "reservations" }, "mixed")).toBe(false);
    expect(needsDetailExtras({ actor_kind: "user", actor_user_id: USER_ID, feature: "cleaning" }, null)).toBe(true);
  });
});

describe("덧붙임 캐시", () => {
  it("상한을 넘으면 가장 오래 안 쓴 것부터 버린다", () => {
    const cache = new DetailExtrasCache<number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.get("a");
    cache.set("c", 3);
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe(1);
    expect(cache.size).toBe(2);
  });
});

describe("숙박 날짜 연도", () => {
  it("해가 다르거나 올해가 아니면 연도", () => {
    expect(stayNeedsYear("2026-12-20", "2026-12-23", "2026-12-08")).toBe(false);
    expect(stayNeedsYear("2026-12-30", "2027-01-02", "2026-12-08")).toBe(true);
    expect(stayNeedsYear("2027-03-01", "2027-03-03", "2026-12-08")).toBe(true);
  });

  it("그리기", () => {
    const now = new Date("2026-12-08T03:00:00Z");
    expect(stayRangeText("2026-12-20", "2026-12-23", view(), now)).not.toContain("2026");
    expect(stayRangeText("2026-12-30", "2027-01-02", view(), now)).toContain("2027년");
  });
});

describe("여러 날에 걸친 묶인 기록", () => {
  it("회사 날짜가 다르면 줄 시각에 날짜도", () => {
    // 도쿄 기준 12-08 23:59 와 12-09 00:01
    const rows = [{ created_at: "2026-12-08T14:59:00Z" }, { created_at: "2026-12-08T15:01:00Z" }];
    expect(spansSeveralDays(rows, "Asia/Tokyo")).toBe(true);
    expect(spansSeveralDays(rows, "UTC")).toBe(false);
    expect(groupedLineTime(rows[1].created_at, view(), true)).toBe("12월 9일 00:01:00");
    expect(groupedLineTime(rows[1].created_at, view(), false)).toBe("00:01:00");
  });
});
