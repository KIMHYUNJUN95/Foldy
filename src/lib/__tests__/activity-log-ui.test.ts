import { describe, expect, it } from "vitest";

import {
  ACTIVITY_COLUMNS,
  ACTIVITY_FOLD_COLUMN_WIDTHS,
  ACTIVITY_FOLD_COLUMNS,
  mergeActivityFilters,
  applyWhoValue,
  personWhoValue,
  whoValueOf,
  ACTIVITY_COLUMN_LIMITS,
  activeFilterCount,
  activityKeyIntent,
  autofitWidth,
  buildActivityDisplayRows,
  clampColumnWidth,
  columnWidthStorageKey,
  defaultColumnWidths,
  filtersFromSearchParams,
  filtersToSearchParams,
  parseStoredColumnWidths,
  reduceActivityNav,
  tpl,
} from "@/lib/activity-log-ui";

describe("열 너비", () => {
  it("최소 · 최대 안으로 자른다", () => {
    expect(clampColumnWidth("time", 10)).toBe(ACTIVITY_COLUMN_LIMITS.time.min);
    expect(clampColumnWidth("time", 9999)).toBe(ACTIVITY_COLUMN_LIMITS.time.max);
    expect(clampColumnWidth("actor", 150.6)).toBe(151);
    expect(clampColumnWidth("actor", Number.NaN)).toBe(ACTIVITY_COLUMN_LIMITS.actor.initial);
  });

  it("두 번 누름은 가장 넓은 글자 + 여백, 범위 안", () => {
    expect(autofitWidth("action", [40, 120.2, 80])).toBe(145);
    expect(autofitWidth("action", [])).toBe(ACTIVITY_COLUMN_LIMITS.action.min);
    expect(autofitWidth("changes", [5000])).toBe(ACTIVITY_COLUMN_LIMITS.changes.max);
  });

  it("저장값은 사람마다 열쇠가 다르고, 망가진 값은 기본으로", () => {
    expect(columnWidthStorageKey("u1")).not.toBe(columnWidthStorageKey("u2"));
    expect(parseStoredColumnWidths(null)).toEqual(defaultColumnWidths());
    expect(parseStoredColumnWidths("{bad")).toEqual(defaultColumnWidths());
    const parsed = parseStoredColumnWidths(JSON.stringify({ time: 5, target: 300, hacked: 1 }));
    expect(parsed.time).toBe(ACTIVITY_COLUMN_LIMITS.time.min);
    expect(parsed.target).toBe(300);
    expect(Object.keys(parsed)).not.toContain("hacked");
  });
});

describe("거르기 ↔ 주소", () => {
  const person = "11111111-2222-4333-8444-555555555555";

  it("왕복해도 같다", () => {
    const filters = filtersFromSearchParams(
      new URLSearchParams(`from=2026-12-01&to=2026-12-07&person=${person}&feature=price&result=failed&q=%EA%B0%80%EA%B2%A9`),
    );
    expect(filters).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-07",
      actorUserId: person,
      feature: "price",
      result: "failed",
      search: "가격",
    });
    expect(filtersFromSearchParams(new URLSearchParams(filtersToSearchParams(filters)))).toEqual(filters);
  });

  it("모양이 틀린 값은 버리고 기본값은 주소에서 뺀다", () => {
    const filters = filtersFromSearchParams({ from: "12/01", who: "robots", person: "x", feature: "A;drop", result: "maybe" });
    expect(filters).toMatchObject({ from: null, who: "all", actorUserId: null, feature: null, result: null });
    expect(filtersToSearchParams(filters)).toBe("");
    expect(filtersToSearchParams({ who: "system" })).toBe("who=system");
  });

  it("사람을 고르면 who 는 주소에 안 남는다", () => {
    expect(filtersToSearchParams({ who: "system", actorUserId: person })).toBe(`person=${person}`);
  });

  it("켜진 거르기 수", () => {
    expect(activeFilterCount({})).toBe(0);
    expect(activeFilterCount({ who: "staff", feature: "price", search: "a", from: "2026-12-01" })).toBe(3);
  });
});

describe("키보드", () => {
  it("키 → 뜻", () => {
    expect(activityKeyIntent("ArrowDown")).toBe("down");
    expect(activityKeyIntent("Enter")).toBe("open");
    expect(activityKeyIntent(" ")).toBe("toggle");
    expect(activityKeyIntent("Escape")).toBe("close");
    expect(activityKeyIntent("a")).toBeNull();
  });

  it("위아래는 끝에서 멈추고, 열린 채 이동하면 열림 유지", () => {
    let state = { active: -1, open: false };
    state = reduceActivityNav(state, "down", 3);
    expect(state).toEqual({ active: 0, open: false });
    state = reduceActivityNav(state, "up", 3);
    expect(state.active).toBe(0);
    state = reduceActivityNav(reduceActivityNav(reduceActivityNav(state, "down", 3), "down", 3), "down", 3);
    expect(state.active).toBe(2);
    state = reduceActivityNav(state, "open", 3);
    expect(state.open).toBe(true);
    state = reduceActivityNav(state, "up", 3);
    expect(state).toEqual({ active: 1, open: true });
  });

  it("Esc 는 먼저 자세히를 닫고, 한 번 더면 고름을 푼다", () => {
    let state = reduceActivityNav({ active: 1, open: true }, "close", 3);
    expect(state).toEqual({ active: 1, open: false });
    state = reduceActivityNav(state, "close", 3);
    expect(state).toEqual({ active: -1, open: false });
  });

  it("고른 줄이 없으면 Enter 는 아무것도 안 하고, 줄이 없으면 비운다", () => {
    expect(reduceActivityNav({ active: -1, open: false }, "open", 3)).toEqual({ active: -1, open: false });
    expect(reduceActivityNav({ active: 2, open: true }, "down", 0)).toEqual({ active: -1, open: false });
  });
});

describe("표 줄", () => {
  const row = (id: string, created_at: string) => ({ id, created_at });
  const groups = [
    { key: "a", rows: [row("a", "2026-12-07T10:00:00Z"), row("a2", "2026-12-07T09:59:30Z")] },
    { key: "b", rows: [row("b", "2026-12-07T08:00:00Z")] },
    { key: "c", rows: [row("c", "2026-12-06T08:00:00Z")] },
  ];
  const dayOf = (iso: string) => iso.slice(0, 10);

  it("날짜 줄을 넣고, 접힌 묶음은 대표 줄만", () => {
    const rows = buildActivityDisplayRows(groups, new Set(), dayOf);
    expect(rows.map((r) => (r.kind === "day" ? `day:${r.dateKey}` : r.key))).toEqual([
      "day:2026-12-07",
      "a",
      "b",
      "day:2026-12-06",
      "c",
    ]);
    const head = rows[1];
    expect(head.kind === "row" && head.groupSize).toBe(2);
  });

  it("펼친 묶음은 나머지 줄을 child 로", () => {
    const rows = buildActivityDisplayRows(groups, new Set(["a"]), dayOf);
    const child = rows.find((r) => r.kind === "row" && r.key === "a2");
    expect(child && child.kind === "row" && child.child).toBe(true);
  });
});

describe("tpl", () => {
  it("자리 표시만 바꾼다", () => {
    expect(tpl("{count}칸 중 {shown}칸", { count: 30, shown: 5 })).toBe("30칸 중 5칸");
    expect(tpl("{missing}", {})).toBe("{missing}");
  });
});

describe("누가 고르기 값", () => {
  const base = { who: "all" as const, actorUserId: null };

  it("사람을 고르면 직원/시스템 구분은 전체로, 다시 읽으면 같은 값", () => {
    const next = applyWhoValue({ ...base, who: "system" }, personWhoValue("u1"));
    expect(next).toMatchObject({ who: "all", actorUserId: "u1" });
    expect(whoValueOf(next)).toBe(personWhoValue("u1"));
  });

  it("직원만 · 시스템만은 사람 고르기를 지운다", () => {
    expect(applyWhoValue({ ...base, actorUserId: "u1" }, "staff")).toMatchObject({ who: "staff", actorUserId: null });
    expect(applyWhoValue(base, "system")).toMatchObject({ who: "system", actorUserId: null });
  });

  it("모르는 값 · 빈 사람 값은 전체", () => {
    expect(applyWhoValue({ ...base, who: "staff" }, "weird")).toMatchObject({ who: "all", actorUserId: null });
    expect(applyWhoValue(base, personWhoValue(""))).toMatchObject({ who: "all", actorUserId: null });
    expect(whoValueOf(base)).toBe("all");
  });
});

describe("거르기 겹친 요청 — 마지막 요청 위에 합친다", () => {
  it("기능을 고른 뒤 결과를 바로 골라도 둘 다 남는다(서버가 아직 안 그린 props 를 쓰지 않음)", () => {
    const server = { from: "2026-12-01", to: "2026-12-07" };
    let latest = mergeActivityFilters(server, { feature: "linen_return" });
    latest = mergeActivityFilters(latest, { result: "failed" });
    expect(latest).toEqual({ from: "2026-12-01", to: "2026-12-07", feature: "linen_return", result: "failed" });
    expect(filtersToSearchParams(latest)).toContain("feature=linen_return");
    expect(filtersToSearchParams(latest)).toContain("result=failed");
  });

  it("찾기 글이 늦게 와도 앞서 고른 거르기를 지우지 않는다", () => {
    const latest = mergeActivityFilters({ feature: "orders", who: "system" }, { search: "201" });
    expect(latest).toEqual({ feature: "orders", who: "system", search: "201" });
  });

  it("null 로 보내면 그 칸만 지운다", () => {
    expect(mergeActivityFilters({ feature: "orders", result: "failed" }, { feature: null })).toEqual({ feature: null, result: "failed" });
  });
});

describe("폴드 표 열", () => {
  it("시각 · 사람 · 행동 · 바뀐 내용 4칸, 모두 PC 열 안에서 고른다", () => {
    expect(ACTIVITY_FOLD_COLUMNS).toEqual(["time", "actor", "action", "changes"]);
    for (const col of ACTIVITY_FOLD_COLUMNS) {
      expect(ACTIVITY_COLUMNS).toContain(col);
      expect(ACTIVITY_FOLD_COLUMN_WIDTHS[col]).toBeTruthy();
    }
  });
});
