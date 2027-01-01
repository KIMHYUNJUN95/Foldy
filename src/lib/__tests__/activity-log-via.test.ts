import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { ActivityView } from "@/components/activity-log/activity-log-format";
import { actorText, changeParts, changeSummary, targetText, yuraCardSummary, viaText } from "@/components/activity-log/activity-log-format";
import { collapseYuraLevelChanges, groupActivityRows, type ActivityRowCore } from "@/lib/activity-log-model";
import { buildActivityExportInput, planActivityFilters, type ActivityLogRow } from "@/lib/activity-log-query";
import { activeFilterCount, filtersFromSearchParams, filtersToSearchParams } from "@/lib/activity-log-ui";
import { getDictionary, type Locale } from "@/lib/i18n";

/** 활동 이력의 「유라로」 — 표시 · 필터 · 묶기 · 카드 요약 · 내보내기(문서 57 §9). */
const CARD = { copy: "task_create", fields: [{ label: "due_date", value: { t: "date", v: "2026-12-30" } }], proposed_at: "2026-12-29T12:55:40Z" };
const row = (patch: Partial<ActivityLogRow> = {}): ActivityLogRow => ({
  action: "task.create", actor_kind: "user", actor_name: "김데모", actor_user_id: "u1", changes: [], created_at: "2026-12-29T12:56:00Z", error_code: null, feature: "tasks",
  group_key: null, id: "r1", ip: null, metadata: {}, required_capability: null, result: "succeeded", retention_class: "staff", summary: null, system_source: null,
  target_id: null, target_label: "비품 주문", target_type: "task", user_agent: null, ...patch,
});
const viewFor = (locale: Locale): ActivityView => ({
  buildingLabels: {}, currencyCode: "JPY", d: getDictionary(locale).activityLog, localeTag: { en: "en-US", ja: "ja-JP", ko: "ko-KR" }[locale], salesCalendar: false, statusLabels: {}, timeZone: "Asia/Tokyo",
});

describe("표시", () => {
  it("사람은 그대로 직원이고 옆에 「유라로」 · 「유라로 되돌림」 이 붙는다", () => {
    const { d } = viewFor("ko");
    expect(actorText(row({ via: "yura" }), d)).toBe("김데모");
    expect([row(), row({ via: "yura" }), row({ via: "yura_undo" }), row({ via: "later" as never })].map((item) => viaText(item, d))).toEqual([null, "유라로", "유라로 되돌림", null]);
  });
  it("바꾼 단계와 묶음은 설정에 있는 이름으로 나온다", () => {
    const change = { after: "off", before: "read", field: "yura_level", subject: "cleaning_assign" };
    expect(changeParts(change, viewFor("ko"))).toMatchObject({ after: "사용 안 함", before: "조회", subject: "객실 정비" });
    expect(changeParts(change, viewFor("en"))).toMatchObject({ after: "Off", before: "View", subject: "Housekeeping" });
    expect(changeParts({ ...change, after: "write", before: "high" }, viewFor("ja"))).toMatchObject({ after: "閲覧と変更", before: "重要な操作も含む", subject: "客室清掃" });
  });
  it("한 줄로 고른 여러 묶음은 바뀐 내용도 하나로 센다 — 값이 다르면 따로 남는다", () => {
    const of = (subject: string, before = "read") => ({ after: "off", before, field: "yura_level", subject });
    expect(collapseYuraLevelChanges([of("cleaning"), of("cleaning_assign"), of("linen", "write"), of("news")]).map((item) => item.subject)).toEqual(["cleaning", "linen", "news"]);
    expect(changeSummary(collapseYuraLevelChanges([of("cleaning"), of("linen")]), viewFor("ko")).more).toBe(0);
    const plain = [{ after: 1, before: 0, field: "price" }, { after: 1, before: 0, field: "price" }];
    expect(collapseYuraLevelChanges(plain)).toEqual(plain);
  });
});

describe("단계 변경의 대상", () => {
  const changed = (...subjects: string[]) => row({ action: "guest_ai.yura_bundle_level", changes: subjects.map((subject) => ({ after: "off", before: "read", field: "yura_level", subject })), target_label: null, target_type: "ai_org_settings" });
  it("바꾼 줄의 이름이 보는 사람 언어로 나온다 — 화면과 내보내기 모두, 줄이 없는 옛 묶음 키는 섞이지 않는다", () => {
    expect(targetText(changed("cleaning", "linen"), viewFor("ko"))).toBe("객실 정비");
    expect(targetText(changed("cleaning"), viewFor("en"))).toBe("Housekeeping");
    expect(targetText(changed("tasks", "my_day"), viewFor("ko"))).toBe("업무 관리");
    expect(targetText(row({ target_label: null, target_type: "ai_org_settings" }), viewFor("ko"))).toBe("—");
    const view = viewFor("ja");
    const [sheet] = buildActivityExportInput([changed("cleaning")], {
      buildingLabels: {}, colNoLabel: "No", currencyCode: "JPY", dictionary: view.d, generatedLabel: "", localeTag: view.localeTag, orgName: "x", statusLabels: {}, timeZone: "Asia/Tokyo", totalLabel: "", withNetwork: false,
    }).sheets;
    expect(sheet.rows[0].target).toBe("客室清掃");
  });
  it("잇달아 바꿔도 다른 줄이면 따로, 같은 줄이면 묶인다", () => {
    const at = (id: string, subject: string) => ({ ...changed(subject), id });
    expect(groupActivityRows([at("1", "cleaning"), at("2", "linen"), at("3", "tasks")]).map((group) => group.rows.map((item) => item.id))).toEqual([["1", "2"], ["3"]]);
  });
});

describe("카드 요약", () => {
  it("나온 때와 아는 칸만 — 모르는 칸 이름 · 모양이 틀린 값은 날 값으로 보이지 않고 빠진다", () => {
    const fields = [...CARD.fields, { label: "secret_key", value: { t: "text", v: "x" } }, { label: "due_time", value: { t: "nope", v: "x" } }, { label: "priority", value: { t: "key", v: "some.key" } }];
    expect(yuraCardSummary(row({ metadata: { yura_card: { ...CARD, fields } }, via: "yura" }), viewFor("ko"))).toEqual({ fields: [{ label: "마감일", value: "2026년 12월 30일" }], proposedAt: "21:55:40" });
  });
  it("줄과 다른 날에 나온 카드는 날짜까지 적는다", () => {
    expect(yuraCardSummary(row({ created_at: "2026-12-29T15:01:00Z", metadata: { yura_card: CARD }, via: "yura" }), viewFor("ko"))?.proposedAt).toMatch(/^2026년 12월 29일.*21:55:40$/);
  });
  it("유라로 한 줄이 아니거나 요약이 망가졌으면 없다", () => {
    const view = viewFor("ko");
    expect(yuraCardSummary(row({ metadata: { yura_card: CARD } }), view)).toBeNull();
    expect(yuraCardSummary(row({ metadata: { yura_card: "x" }, via: "yura" }), view)).toBeNull();
    expect(yuraCardSummary(row({ metadata: { yura_card: { proposed_at: "언젠가" } }, via: "yura" }), view)).toBeNull();
  });
});

describe("묶기", () => {
  const core = (id: string, patch: Partial<ActivityRowCore>): ActivityRowCore => ({ ...row({ id }), ...patch });
  it("손으로 한 것 · 유라로 한 것 · 되돌린 것 · 다른 카드는 섞어 묶지 않는다", () => {
    const rows = [core("1", {}), core("2", { via: "yura", via_ref: "a" }), core("3", { via: "yura", via_ref: "a" }), core("4", { via: "yura", via_ref: "b" }), core("5", { via: "yura_undo", via_ref: "b" })];
    expect(groupActivityRows(rows).map((group) => group.rows.map((item) => item.id))).toEqual([["1"], ["2", "3"], ["4"], ["5"]]);
  });
  it("묶음 키가 같아도 섞지 않고, 칸이 없는 옛 줄은 비어 있는 것과 같다", () => {
    expect(groupActivityRows([core("1", { group_key: "g" }), core("2", { group_key: "g", via: "yura" })])).toHaveLength(2);
    expect(groupActivityRows([core("1", {}), core("2", { via: null, via_ref: null })])).toHaveLength(1);
  });
});

describe("필터", () => {
  it("주소 ↔ 필터 — 모르는 값은 버리고 켜진 수에 센다", () => {
    expect(filtersFromSearchParams({ via: "yura" }).via).toBe("yura");
    expect(filtersFromSearchParams({ via: "x" }).via).toBeNull();
    expect(filtersToSearchParams({ result: "failed", via: "yura" })).toBe("result=failed&via=yura");
    expect(activeFilterCount({ via: "yura" })).toBe(1);
  });
  it("유라만 = 한 것과 되돌린 것. 사람 필터와 함께 걸리고, 민감 줄 거르기는 그대로다", () => {
    const actorUserId = "11111111-1111-4111-8111-111111111111";
    const plan = planActivityFilters({ actorUserId, via: "yura" }, [], null, "Asia/Tokyo");
    expect(plan.eq).toEqual([["actor_user_id", actorUserId]]);
    expect(plan.logic).toBe("and(or(required_capability.is.null),or(via.in.(yura,yura_undo)))");
    expect(planActivityFilters({ via: "x" as never }, [], null, "Asia/Tokyo").logic).toBe("required_capability.is.null");
  });
});

describe("내보내기", () => {
  it("Excel · PDF 가 같이 쓰는 입력에 「방법」 칸이 세 언어로 들어간다", () => {
    const texts = { en: ["Method", "via Yura", "undone via Yura"], ja: ["方法", "ユラ経由", "ユラで取り消し"], ko: ["방법", "유라로", "유라로 되돌림"] };
    for (const locale of ["ko", "ja", "en"] as const) {
      const view = viewFor(locale);
      for (const withNetwork of [true, false]) {
        const [sheet] = buildActivityExportInput([row({ via: "yura" }), row({ via: "yura_undo" }), row()], {
          buildingLabels: {}, colNoLabel: "No", currencyCode: "JPY", dictionary: view.d, generatedLabel: "", localeTag: view.localeTag, orgName: "x", statusLabels: {}, timeZone: "Asia/Tokyo", totalLabel: "", withNetwork,
        }).sheets;
        expect(sheet.columns.find((column) => column.key === "via")?.label).toBe(texts[locale][0]);
        expect(sheet.columns.map((column) => column.key).slice(0, 3)).toEqual(["time", "actor", "via"]);
        expect(sheet.rows.map((item) => item.via)).toEqual([texts[locale][1], texts[locale][2], ""]);
        // 인쇄 폭의 합은 열이 늘어도 그대로(가로 A4 한 장).
        expect(sheet.columns.reduce((sum, column) => sum + (column.printWidth ?? 0), 0)).toBeLessThanOrEqual(100);
      }
    }
  });
});
