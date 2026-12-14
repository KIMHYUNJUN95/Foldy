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
import {
  buildActivityReplyExtras,
  buildActivityReservationExtras,
  loadActivityDetailExtras,
  roomPlaceOf,
  type ReservationDetailSource,
} from "@/lib/activity-log-detail";
import {
  activityExpiresAt,
  activityRetentionYears,
  activityTimeSpan,
  capReplyText,
  DetailExtrasCache,
  groupedRecordLines,
  groupReservationId,
  isReplyActivityRow,
  needsDetailExtras,
  REPLY_TEXT_MAX,
  replySendStatus,
  shouldCacheDetailExtras,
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
function fakeClient(
  rows: {
    reservations?: Record<string, unknown> | null;
    memberships?: Record<string, unknown> | null;
    platform_admins?: { user_id: string; is_active: boolean }[] | "error";
  },
  calls: string[][],
) {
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
        limit: async () => {
          const list = rows.platform_admins;
          if (table !== "platform_admins" || list === undefined) return { data: [], error: null };
          if (list === "error") return { data: null, error: { message: "boom" } };
          const want = filters.is_active === (true as unknown as string);
          return { data: list.filter((r) => r.user_id === filters.user_id && r.is_active === want), error: null };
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
    expect(result).toEqual({ ok: true, extras: { actorRole: "어드민", reservation: { state: "missing" } } });
    expect(calls).toContainEqual(["reservations", "organization_id", ORG]);
    expect(calls).toContainEqual(["memberships", "organization_id", ORG]);
  });

  it("J-D7 — 활성 플랫폼 운영자는 역할 대신 「개발자」, 운영자 표를 못 읽으면 멤버십 역할(닫힘)", async () => {
    const actorRow = () => logRow({ feature: "users", actor_kind: "user", actor_user_id: USER_ID, system_source: null });
    const member = { role: "owner", organization_id: ORG };
    const dev = await loadActivityDetailExtras(session(["activity_log.view"]), LOG_ID, {
      getLog: async () => actorRow(),
      client: fakeClient({ memberships: member, platform_admins: [{ user_id: USER_ID, is_active: true }] }, []),
    });
    const inactive = await loadActivityDetailExtras(session(["activity_log.view"]), LOG_ID, {
      getLog: async () => actorRow(),
      client: fakeClient({ memberships: member, platform_admins: [{ user_id: USER_ID, is_active: false }] }, []),
    });
    const failed = await loadActivityDetailExtras(session(["activity_log.view"]), LOG_ID, {
      getLog: async () => actorRow(),
      client: fakeClient({ memberships: member, platform_admins: "error" }, []),
    });
    if (!dev.ok || !inactive.ok || !failed.ok) throw new Error("expected ok");
    expect(dev.extras.actorRole).toBe("개발자");
    expect(inactive.extras.actorRole).toBe("어드민");
    expect(failed.extras.actorRole).toBe("어드민");
  });

  it("J-D7 — 이 회사 멤버십 줄이 없어도 활성 운영자면 「개발자」, 운영자도 아니면 역할 줄 없음(지금 기준)", async () => {
    const actorRow = () => logRow({ feature: "users", actor_kind: "user", actor_user_id: USER_ID, system_source: null });
    const calls: string[][] = [];
    const dev = await loadActivityDetailExtras(session(["activity_log.view"]), LOG_ID, {
      getLog: async () => actorRow(),
      client: fakeClient({ platform_admins: [{ user_id: USER_ID, is_active: true }] }, calls),
    });
    const nobody = await loadActivityDetailExtras(session(["activity_log.view"]), LOG_ID, {
      getLog: async () => actorRow(),
      client: fakeClient({ platform_admins: [] }, []),
    });
    if (!dev.ok || !nobody.ok) throw new Error("expected ok");
    expect(dev.extras.actorRole).toBe("개발자");
    expect(nobody.extras.actorRole).toBeNull();
    // 멤버십 조회는 여전히 내 회사로 좁힌다.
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

// ── 보낸 답장(§9) ──────────────────────────────────────────────────────────

const CONV_ID = "66666666-6666-4666-8666-666666666666";
const OUTBOX_ID = "77777777-7777-4777-8777-777777777777";
const OTHER_ORG = "88888888-8888-4888-8888-888888888888";

/** 가짜 supabase(여러 표) — 모든 eq 조건이 맞는 행만 준다. limit 은 목록, maybeSingle 은 한 줄. */
function fakeTables(tables: Record<string, Array<Record<string, unknown>>>, calls: string[][]) {
  return () => ({
    from(table: string) {
      const filters: Record<string, string> = {};
      const matches = () => (tables[table] ?? []).filter((row) => Object.entries(filters).every(([column, value]) => row[column] === value));
      const builder = {
        select: () => builder,
        eq: (column: string, value: string) => {
          filters[column] = value;
          calls.push([table, column, value]);
          return builder;
        },
        limit: async (count: number) => ({ data: matches().slice(0, count), error: null }),
        maybeSingle: async () => ({ data: matches()[0] ?? null, error: null }),
      };
      return builder;
    },
  });
}

function replyRow(over: Partial<ActivityLogRow> = {}): ActivityLogRow {
  return logRow({
    actor_kind: "user",
    actor_user_id: null,
    system_source: null,
    feature: "guest_messages",
    action: "guest_message.reply",
    target_type: "guest_conversation",
    target_id: CONV_ID,
    retention_class: "staff",
    metadata: { outbox_id: OUTBOX_ID, channel: "airbnb", photos: 0, translated: true, send_enabled: true },
    ...over,
  });
}

const outboxText = {
  id: OUTBOX_ID,
  organization_id: ORG,
  conversation_id: CONV_ID,
  status: "sent",
  sent_at: "2026-12-08T05:33:00.000Z",
  created_at: "2026-12-08T05:32:07.000Z",
  body: "Check-in is from 3pm.\nSee you soon!",
  attachments: [],
  reply_group_id: null,
  raw_response: { secret: "x" },
};
const sentMessage = { organization_id: ORG, conversation_id: CONV_ID, outbox_id: OUTBOX_ID, body_translated: "체크인은 3시부터예요." };

describe("보낸 답장 — 권한 · 회사 범위 · 대화 맞추기", () => {
  const VIEW = ["activity_log.view", "guest_messages.view"];

  it("손님 메시지 권한이 없으면 reply 키가 없고 발송 큐를 읽지도 않는다", async () => {
    const calls: string[][] = [];
    const result = await loadActivityDetailExtras(session(["activity_log.view"]), LOG_ID, {
      getLog: async () => replyRow(),
      client: fakeTables({ guest_message_outbox: [outboxText], guest_messages: [sentMessage] }, calls),
    });
    expect(result.ok && "reply" in result.extras).toBe(false);
    expect(calls.some(([table]) => table === "guest_message_outbox")).toBe(false);
  });

  it("권한이 있으면 받은 글 · 번역 원문 · 상태 · 채널만 — 다른 칸은 보내지 않는다", async () => {
    const calls: string[][] = [];
    const result = await loadActivityDetailExtras(session(VIEW), LOG_ID, {
      getLog: async () => replyRow(),
      client: fakeTables({ guest_message_outbox: [outboxText], guest_messages: [sentMessage] }, calls),
    });
    expect(result.ok && result.extras.reply).toEqual({
      state: "found",
      text: "Check-in is from 3pm.\nSee you soon!",
      original: "체크인은 3시부터예요.",
      truncated: false,
      photos: 0,
      status: "sent",
      at: "2026-12-08T05:33:00.000Z",
      channel: "airbnb",
      conversationId: CONV_ID,
    });
    expect(calls.filter(([, column]) => column === "organization_id").every(([, , value]) => value === ORG)).toBe(true);
  });

  it("다른 회사의 발송 큐 줄이면 「찾을 수 없음」", async () => {
    const result = await loadActivityDetailExtras(session(VIEW), LOG_ID, {
      getLog: async () => replyRow(),
      client: fakeTables({ guest_message_outbox: [{ ...outboxText, organization_id: OTHER_ORG }] }, []),
    });
    expect(result.ok && result.extras.reply).toEqual({ state: "missing" });
  });

  it("발송 큐 줄이 다른 대화의 것이면 「찾을 수 없음」", async () => {
    const result = await loadActivityDetailExtras(session(VIEW), LOG_ID, {
      getLog: async () => replyRow(),
      client: fakeTables({ guest_message_outbox: [{ ...outboxText, conversation_id: "99999999-9999-4999-8999-999999999999" }] }, []),
    });
    expect(result.ok && result.extras.reply).toEqual({ state: "missing" });
  });

  it("outbox_id 가 없거나 이상하면 묻지 않고 「찾을 수 없음」", async () => {
    const calls: string[][] = [];
    const result = await loadActivityDetailExtras(session(VIEW), LOG_ID, {
      getLog: async () => replyRow({ metadata: { outbox_id: "not-a-uuid" } }),
      client: fakeTables({ guest_message_outbox: [outboxText] }, calls),
    });
    expect(result.ok && result.extras.reply).toEqual({ state: "missing" });
    expect(calls).toEqual([]);
  });

  it("실패한 답장 줄은 읽지 않는다", async () => {
    const calls: string[][] = [];
    const result = await loadActivityDetailExtras(session(VIEW), LOG_ID, {
      getLog: async () => replyRow({ result: "failed", metadata: {} }),
      client: fakeTables({ guest_message_outbox: [outboxText] }, calls),
    });
    expect(result.ok && "reply" in result.extras).toBe(false);
  });

  it("글 + 사진 묶음 — 사진 수와 묶음 상태(하나라도 대기면 보내는 중)", async () => {
    const photo = { ...outboxText, id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", body: "", attachments: [{ path: "x.jpg" }], status: "pending", sent_at: null };
    const head = { ...outboxText, reply_group_id: OUTBOX_ID };
    const result = await loadActivityDetailExtras(session(VIEW), LOG_ID, {
      getLog: async () => replyRow({ metadata: { outbox_id: OUTBOX_ID, channel: "booking", translated: false } }),
      client: fakeTables({ guest_message_outbox: [head, { ...photo, reply_group_id: OUTBOX_ID }] }, []),
    });
    const reply = result.ok ? result.extras.reply : undefined;
    expect(reply && reply.state === "found" && [reply.photos, reply.status, reply.original, reply.channel]).toEqual([1, "waiting", null, "booking"]);
  });
});

describe("보낸 답장 — 순수 도우미", () => {
  it("글 상한 — 글자(코드 포인트) 기준으로 자르고 표시", () => {
    const long = "가".repeat(REPLY_TEXT_MAX + 5);
    expect(capReplyText(long)).toEqual({ text: "가".repeat(REPLY_TEXT_MAX), truncated: true });
    expect(capReplyText("😀😀😀", 2)).toEqual({ text: "😀😀", truncated: true });
    expect(capReplyText("short")).toEqual({ text: "short", truncated: false });
    const built = buildActivityReplyExtras({ ...outboxText, body: "a".repeat(REPLY_TEXT_MAX + 1) }, [], null, "airbnb");
    expect(built.state === "found" && [built.text.length, built.truncated]).toEqual([REPLY_TEXT_MAX, true]);
  });

  it("번역 원문이 받은 글과 같으면 원문을 따로 두지 않는다 · 모르는 채널은 other", () => {
    const built = buildActivityReplyExtras(outboxText, [], outboxText.body, "line");
    expect(built.state === "found" && [built.original, built.channel]).toEqual([null, "other"]);
  });

  it("발송 상태 묶기", () => {
    expect(replySendStatus(["sent", "sent"])).toBe("sent");
    expect(replySendStatus(["sent", "pending"])).toBe("waiting");
    expect(replySendStatus(["sent", "failed"])).toBe("failed");
    expect(replySendStatus(["cancelled"])).toBe("failed");
    expect(replySendStatus([])).toBe("waiting");
    // uncertain 은 저절로 풀리지 않는다 — 「보내는 중」이 아니라 「확인 필요」. 실패가 섞이면 실패가 먼저.
    expect(replySendStatus(["uncertain"])).toBe("uncertain");
    expect(replySendStatus(["sent", "uncertain", "pending"])).toBe("uncertain");
    expect(replySendStatus(["uncertain", "failed"])).toBe("failed");
  });

  it("기억하기 — 다 보낸 답장 · 답장 없는 덧붙임만, 아직 바뀔 수 있는 답장(보내는 중 · 확인 필요 · 실패 · 못 찾음)은 기억하지 않는다", () => {
    const found = buildActivityReplyExtras(outboxText, [], null, "airbnb");
    expect(shouldCacheDetailExtras({ actorRole: null, reservation: null })).toBe(true);
    expect(shouldCacheDetailExtras({ actorRole: null, reservation: null, reply: found })).toBe(true);
    for (const status of ["pending", "uncertain", "failed"]) {
      const reply = buildActivityReplyExtras({ ...outboxText, status, sent_at: null }, [], null, "airbnb");
      expect(shouldCacheDetailExtras({ actorRole: null, reservation: null, reply })).toBe(false);
    }
    expect(shouldCacheDetailExtras({ actorRole: null, reservation: null, reply: { state: "missing" } })).toBe(false);
  });

  it("덧붙임 판정 — 성공한 답장 줄은 시스템 줄이어도 묻고, 실패 줄은 묻지 않는다", () => {
    const base = { actor_kind: "system", actor_user_id: null, feature: "guest_messages", action: "guest_message.reply" };
    expect(isReplyActivityRow({ ...base, result: "succeeded" })).toBe(true);
    expect(needsDetailExtras({ ...base, result: "succeeded" }, null)).toBe(true);
    expect(needsDetailExtras({ ...base, result: "failed" }, null)).toBe(false);
    expect(needsDetailExtras({ ...base, action: "guest_message.read", result: "succeeded" }, null)).toBe(false);
  });
});
