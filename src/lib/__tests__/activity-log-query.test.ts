import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));

import {
  activitySearchTerm,
  buildActivityExportInput,
  pickReservationLinkId,
  planActivityFilters,
  reservationLinkRef,
  type ActivityLogRow,
  type ReservationLinkCandidate,
} from "@/lib/activity-log-query";
import { getDictionary } from "@/lib/i18n";
import { testBuildingNames } from "./fixtures/building-catalog";

describe("planActivityFilters", () => {
  it("민감 키가 없으면 민감 줄은 아예 빠진다", () => {
    const plan = planActivityFilters({}, ["activity_log.view"], null, "Asia/Tokyo");
    expect(plan.logic).toBe("required_capability.is.null");
  });

  it("가진 민감 키만 or 안에 넣는다", () => {
    const plan = planActivityFilters({}, ["activity_log.view", "payroll.view", "wages.manage"], null, "Asia/Tokyo");
    expect(plan.logic).toBe("required_capability.is.null,required_capability.in.(wages.manage,payroll.view)");
  });

  it("회사 시간대(도쿄) 날짜 경계 · 사람 · 기능 · 결과", () => {
    const plan = planActivityFilters(
      { from: "2026-12-01", to: "2026-12-07", who: "system", feature: "payroll", result: "failed" },
      ["activity_log.view"],
      null,
      "Asia/Tokyo",
    );
    expect(plan.gte).toEqual([["created_at", "2026-12-01T00:00:00+09:00"]]);
    expect(plan.lt).toEqual([["created_at", "2026-12-08T00:00:00+09:00"]]);
    expect(plan.eq).toEqual([
      ["actor_kind", "system"],
      ["feature", "payroll"],
      ["result", "failed"],
    ]);
  });

  it("모르는 기능 · 잘못된 사람 id · 잘못된 날짜는 무시", () => {
    const plan = planActivityFilters({ feature: "nope", actorUserId: "x;drop", result: "maybe", from: "2026-02-30" }, [], null, "Asia/Tokyo");
    expect(plan.eq).toEqual([]);
    expect(plan.gte).toEqual([]);
  });

  it("커서는 (시각, id) 키셋 — 민감 거르기와 한 식(and) 안에", () => {
    const plan = planActivityFilters({}, [], { createdAt: "2026-12-07T01:00:00+00:00", id: "11111111-1111-4111-8111-111111111111" }, "Asia/Tokyo");
    expect(plan.logic).toBe(
      'and(or(required_capability.is.null),or(created_at.lt."2026-12-07T01:00:00+00:00",and(created_at.eq."2026-12-07T01:00:00+00:00",id.lt.11111111-1111-4111-8111-111111111111)))',
    );
  });

  it("민감 · 찾기 · 커서는 or 매개변수 하나로만 간다(여러 or= 를 AND 로 믿지 않음)", () => {
    const plan = planActivityFilters(
      { search: "kim" },
      ["activity_log.view", "payroll.view"],
      { createdAt: "2026-12-07T01:00:00+00:00", id: "11111111-1111-4111-8111-111111111111" },
      "Asia/Tokyo",
    );
    expect(typeof plan.logic).toBe("string");
    expect(plan.logic.startsWith("and(or(required_capability.is.null,required_capability.in.(payroll.view)),or(target_label.ilike.*kim*")).toBe(true);
    expect(plan).not.toHaveProperty("or");
  });

  it("찾기 글이 번역된 행동 이름과 맞으면 그 action 키도 찾는다", () => {
    const plan = planActivityFilters({ search: "가격" }, [], null, "Asia/Tokyo", { "price.change": "가격 변경", "min_stay.change": "최소 숙박 변경", "bad key,x": "가격" });
    expect(plan.logic).toBe(
      'and(or(required_capability.is.null),or(target_label.ilike.*가격*,action.ilike.*가격*,actor_name.ilike.*가격*,action.in.("price.change")))',
    );
  });
});

describe("activitySearchTerm", () => {
  it("PostgREST 구분 기호 · 와일드카드를 지운다", () => {
    expect(activitySearchTerm('a,b)or(id.eq.1"*%_')).toBe("a b or id eq 1");
    expect(activitySearchTerm("   ")).toBeNull();
    expect(activitySearchTerm("x".repeat(200))?.length).toBe(80);
  });
});

describe("buildActivityExportInput", () => {
  const row: ActivityLogRow = {
    id: "1",
    created_at: "2026-12-06T15:30:00.000Z",
    actor_kind: "system",
    actor_user_id: null,
    actor_name: null,
    system_source: "beds24",
    feature: "reservations",
    action: "reservation.created",
    target_type: "reservation",
    target_id: null,
    target_label: "HM123",
    changes: [{ field: "price", before: 100, after: 120, subject: "101 · 2026-12-24" }],
    summary: null,
    result: "succeeded",
    error_code: null,
    group_key: null,
    required_capability: null,
    retention_class: "system",
    metadata: {},
    ip: "203.0.113.9",
    user_agent: null,
  };

  it("도쿄 시각 · 번역된 이름 · IP 열은 볼 수 있는 사람만", () => {
    const input = buildActivityExportInput([row], {
      dictionary: getDictionary("ko").activityLog,
      buildingLabels: testBuildingNames("ko"),
      orgName: "Org",
      generatedLabel: "g",
      colNoLabel: "No",
      totalLabel: "합계",
      localeTag: "ko-KR",
      timeZone: "Asia/Tokyo",
      currencyCode: "JPY",
      statusLabels: {},
      withNetwork: false,
    });
    const sheet = input.sheets[0];
    expect(sheet.columns.map((c) => c.key)).not.toContain("ip");
    expect(sheet.rows[0]).toMatchObject({ actor: "Beds24", feature: "예약", action: "새 예약", target: "HM123", result: "성공" });
    expect(sheet.rows[0].time).toContain("12. 07.");
    expect(sheet.rows[0].changes).toBe("101 · 2026년 12월 24일 · 가격: ¥100 → ¥120");
    const withIp = buildActivityExportInput([row], {
      dictionary: getDictionary("en").activityLog,
      buildingLabels: testBuildingNames("en"),
      orgName: "Org",
      generatedLabel: "g",
      colNoLabel: "No",
      totalLabel: "Total",
      localeTag: "en-US",
      timeZone: "Asia/Tokyo",
      currencyCode: "JPY",
      statusLabels: {},
      withNetwork: true,
    });
    expect(withIp.sheets[0].rows[0].ip).toBe("203.0.113.9");
  });

  it("건물 · 방 이름은 보는 사람 언어로(구조로 남긴 방 · 날짜), 바뀐 칸 이름도 번역", () => {
    const priceRow: ActivityLogRow = {
      ...row,
      actor_kind: "user",
      system_source: null,
      actor_name: "Kim",
      feature: "sales_calendar",
      action: "price.change",
      target_label: "아라키초A 201",
      changes: [{ field: "price", before: 100, after: 120, subject: { room: "아라키초A 201", date: "2026-12-24" } }],
      metadata: { rooms: ["아라키초A 201", "가부키초 3"] },
    };
    const args = {
      orgName: "Org",
      generatedLabel: "g",
      colNoLabel: "No",
      totalLabel: "T",
      timeZone: "Asia/Tokyo",
      currencyCode: "JPY",
      statusLabels: {},
      withNetwork: false,
    };
    const en = buildActivityExportInput([priceRow], { ...args, dictionary: getDictionary("en").activityLog, buildingLabels: testBuildingNames("en"), localeTag: "en-US" });
    expect(en.sheets[0].rows[0].target).toBe("Arakicho A 201, Kabukicho 3");
    expect(en.sheets[0].rows[0].changes).toBe("Arakicho A 201 · Dec 24, 2026 · Price: ¥100 → ¥120");
    const ja = buildActivityExportInput([priceRow], { ...args, dictionary: getDictionary("ja").activityLog, buildingLabels: testBuildingNames("ja"), localeTag: "ja-JP" });
    expect(String(ja.sheets[0].rows[0].target)).not.toMatch(/[가-힣]/);
    expect(String(ja.sheets[0].rows[0].changes)).not.toMatch(/[가-힣]/);
  });

  it("예약 줄은 손님 · 방을 따로 남기고 방만 번역한다", () => {
    const booking: ActivityLogRow = {
      ...row,
      target_label: "Kim · 아라키초A 201",
      changes: [{ field: "room", before: "아라키초A 201", after: "아라키초B 301" }],
      metadata: { guest_name: "Kim", room: "아라키초A 201" },
    };
    const en = buildActivityExportInput([booking], {
      dictionary: getDictionary("en").activityLog,
      buildingLabels: testBuildingNames("en"),
      orgName: "Org",
      generatedLabel: "g",
      colNoLabel: "No",
      totalLabel: "T",
      localeTag: "en-US",
      timeZone: "Asia/Tokyo",
      currencyCode: "JPY",
      statusLabels: {},
      withNetwork: false,
    });
    expect(en.sheets[0].rows[0].target).toBe("Kim · Arakicho A 201");
    expect(en.sheets[0].rows[0].changes).toBe("Room: Arakicho A 201 → Arakicho B 301");
  });

  it("내보내기도 상태 · 날짜 · 통화를 날 값으로 찍지 않는다(회사 통화가 달러면 달러)", () => {
    const booking: ActivityLogRow = {
      ...row,
      changes: [
        { field: "status", before: "confirmed", after: "cancelled" },
        { field: "check_in_date", before: "2026-12-12", after: "2026-12-14" },
        { field: "price", before: 100, after: 120.5 },
      ],
      metadata: {},
    };
    const en = getDictionary("en");
    const out = buildActivityExportInput([booking], {
      dictionary: en.activityLog,
      buildingLabels: testBuildingNames("en"),
      statusLabels: en.admin.reservationStatusLabels,
      currencyCode: "USD",
      orgName: "Org",
      generatedLabel: "g",
      colNoLabel: "No",
      totalLabel: "T",
      localeTag: "en-US",
      timeZone: "America/New_York",
      withNetwork: false,
    });
    const changes = String(out.sheets[0].rows[0].changes);
    expect(changes).not.toMatch(/confirmed|cancelled|2026-12-1\d/);
    expect(changes).toContain("$120.50");
    expect(changes).toContain("Dec 14, 2026");
  });
});

describe("옛 예약 줄 링크 찾기 (pickReservationLinkId)", () => {
  const line = (metadata: Record<string, unknown>, target_id: string | null = null, feature: ActivityLogRow["feature"] = "reservations") => ({
    feature,
    target_id,
    metadata,
  });
  const cand = (id: string, original: string, room: string, bookingId: string | null, property = "아라키초A"): ReservationLinkCandidate => ({
    id,
    original_reservation_id: original,
    room_label: room,
    property_name: property,
    bookingId,
  });

  it("target_id 가 있거나 예약 줄이 아니거나 번호가 없으면 찾지 않는다", () => {
    expect(reservationLinkRef(line({ target_ref: "1" }, "00000000-0000-4000-8000-000000000001"))).toBeNull();
    expect(reservationLinkRef(line({ target_ref: "1" }, null, "orders"))).toBeNull();
    expect(reservationLinkRef(line({}))).toBeNull();
    expect(reservationLinkRef(line({ booking_id: 93328948 }))).toBe("93328948");
    expect(reservationLinkRef(line({ target_ref: "HM1", booking_id: "x" }))).toBe("HM1");
  });

  it("같은 번호 행이 하나면 그 행 · 다른 번호 행은 무시", () => {
    const rows = [cand("a", "HM1", "101", null), cand("b", "HM2", "102", null)];
    expect(pickReservationLinkId(line({ target_ref: "HM1" }), rows)).toBe("a");
    expect(pickReservationLinkId(line({ target_ref: "HM9" }), rows)).toBeNull();
  });

  it("그룹 예약: Beds24 자기 번호 → 방 이름 순으로 하나만, 못 가리면 null(형제 방을 열지 않는다)", () => {
    const rows = [cand("master", "5277809875", "O309", "93328947"), cand("child", "5277809875", "O305", "93328948")];
    expect(pickReservationLinkId(line({ target_ref: "93328948" }), [...rows, cand("x", "93328948", "O305", "93328948")])).toBe("x");
    expect(pickReservationLinkId(line({ target_ref: "5277809875", room: "아라키초A O305" }), rows)).toBe("child");
    expect(pickReservationLinkId(line({ target_ref: "5277809875", room: "O309" }), rows)).toBe("master");
    expect(pickReservationLinkId(line({ target_ref: "5277809875" }), rows)).toBeNull();
    expect(pickReservationLinkId(line({ target_ref: "5277809875", room: "O999" }), rows)).toBeNull();
  });

  it("채널 번호(apiReference)로 남은 옛 취소 줄 — 방으로 그 예약 행을 찾는다", () => {
    const rows = [cand("bdc", "5277809875", "O305", "93328948"), cand("other", "HMABCDEF", "O305", "1")];
    expect(pickReservationLinkId(line({ target_ref: "5277809875", booking_id: "5277809875", room: "아라키초A O305" }), rows)).toBe("bdc");
  });

  it("행이 하나만 남아도 방이 다르면 null(형제 방만 남은 그룹 예약)", () => {
    const rows = [cand("master", "5277809875", "O309", "93328947")];
    expect(pickReservationLinkId(line({ target_ref: "5277809875", room: "아라키초A O305" }), rows)).toBeNull();
    expect(pickReservationLinkId(line({ target_ref: "5277809875", room: "아라키초A O309" }), rows)).toBe("master");
  });

  it("::room:: 꼬리가 붙은 번호도 원본 번호로 맞춘다", () => {
    expect(pickReservationLinkId(line({ target_ref: "HM1::room::101" }), [cand("a", "HM1", "101", null)])).toBe("a");
  });
});
