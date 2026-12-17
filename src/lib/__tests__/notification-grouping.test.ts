import { describe, expect, it } from "vitest";

import {
  categoryForType,
  filterByTab,
  groupNotificationViews,
  idsReadByOpening,
  notificationGroupId,
  notificationSection,
  sectionizeGroups,
  unreadByTab,
  type NotificationView,
} from "@/lib/notifications/grouping";

function view(id: string, dayKey: string, groupKey: string, extra: Partial<NotificationView> = {}): NotificationView {
  return {
    id,
    href: `/mobile/tasks/${id}`,
    unread: false,
    category: "work",
    icon: "flag",
    title: "t",
    object: `‘${id}’`,
    time: "8:02",
    source: "s", createdAt: "2026-12-17T00:00:00+00:00",
    dayKey,
    groupKey,
    ...extra,
  };
}

describe("groupNotificationViews", () => {
  it("묶음: 같은 날 · 같은 종류가 이어지면 한 줄", () => {
    const groups = groupNotificationViews([
      view("a", "2026-10-15", "task_overdue:overdue"),
      view("b", "2026-10-15", "task_overdue:overdue", { unread: true }),
      view("c", "2026-10-15", "task_overdue:overdue"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0].head.id).toBe("a");
    expect(groups[0].rest.map((v) => v.id)).toEqual(["b", "c"]);
    expect(groups[0].ids).toEqual(["a", "b", "c"]);
    expect(groups[0].unread).toBe(true);
  });

  it("다른 날이면 끊는다", () => {
    const groups = groupNotificationViews([
      view("a", "2026-10-15", "k"),
      view("b", "2026-10-14", "k"),
    ]);
    expect(groups.map((g) => g.ids)).toEqual([["a"], ["b"]]);
  });

  it("사이에 다른 종류가 끼면 끊는다(시간 순서 유지)", () => {
    const groups = groupNotificationViews([
      view("a", "2026-10-15", "k1"),
      view("b", "2026-10-15", "k2"),
      view("c", "2026-10-15", "k1"),
    ]);
    expect(groups.map((g) => g.ids)).toEqual([["a"], ["b"], ["c"]]);
  });

  // 2026-12-17 — 손님 새 메시지는 대화별로 하루 한 줄. 다른 알림을 밀어내지 않게.
  const guest = (id: string, conversation: string, dayKey = "2026-12-17", extra: Partial<NotificationView> = {}) =>
    view(id, dayKey, `guest:${conversation}`, { mergeKey: `guest:${conversation}`, ...extra });

  it("같은 대화의 새 메시지는 사이에 다른 알림이 있어도 한 줄(대표 = 가장 최근, 읽음 처리 id 는 모두)", () => {
    const groups = groupNotificationViews([
      guest("g1", "c1"),
      view("t", "2026-12-17", "task"),
      guest("g2", "c1", "2026-12-17", { unread: true }),
      view("n", "2026-12-17", "notice"),
      guest("g3", "c1"),
    ]);
    expect(groups.map((g) => g.ids)).toEqual([["g1", "g2", "g3"], ["t"], ["n"]]);
    expect(groups[0].unread).toBe(true);
  });

  it("다른 대화 · 다른 날은 합치지 않는다", () => {
    const groups = groupNotificationViews([
      guest("a1", "a"),
      guest("b1", "b"),
      guest("a2", "a"),
      guest("a3", "a", "2026-12-16"),
      guest("b2", "b"),
    ]);
    expect(groups.map((g) => g.ids)).toEqual([["a1", "a2"], ["b1", "b2"], ["a3"]]);
  });

  it("합치는 줄과 아닌 줄은 열쇠가 같아도 섞이지 않는다", () => {
    const groups = groupNotificationViews([guest("g1", "c1"), view("x", "2026-12-17", "guest:c1"), guest("g2", "c1")]);
    expect(groups.map((g) => g.ids)).toEqual([["g1", "g2"], ["x"]]);
  });

  it("묶음 열쇠 — 새 메시지가 와서 대표가 바뀌어도 합친 묶음의 열쇠는 그대로", () => {
    const before = groupNotificationViews([guest("g1", "c1")])[0];
    const after = groupNotificationViews([guest("g0", "c1"), guest("g1", "c1")])[0];
    expect(notificationGroupId(after)).toBe(notificationGroupId(before));
    expect(notificationGroupId(groupNotificationViews([view("x", "2026-12-17", "k")])[0])).toBe("x");
  });

  it("누르면 읽음이 되는 id — 같은 대화 · 같은 날 묶음은 모두, 나머지는 그 줄만", () => {
    const items = [guest("g1", "c1"), view("t", "2026-12-17", "task"), guest("g2", "c1"), guest("o", "c2"), guest("y", "c1", "2026-12-16")];
    expect(idsReadByOpening(items[0], items)).toEqual(["g1", "g2"]);
    expect(idsReadByOpening(items[1], items)).toEqual(["t"]);
  });

  it("빈 목록", () => {
    expect(groupNotificationViews([])).toEqual([]);
  });
});

describe("notificationSection", () => {
  it("오늘 · 이번 주(최근 7일) · 이전", () => {
    expect(notificationSection("2026-10-15", "2026-10-15")).toBe("today");
    expect(notificationSection("2026-10-14", "2026-10-15")).toBe("week");
    expect(notificationSection("2026-10-09", "2026-10-15")).toBe("week");
    expect(notificationSection("2026-10-08", "2026-10-15")).toBe("earlier");
  });

  it("달 · 해 경계", () => {
    expect(notificationSection("2026-09-30", "2026-10-01")).toBe("week");
    expect(notificationSection("2025-12-31", "2026-01-01")).toBe("week");
    expect(notificationSection("2025-12-20", "2026-01-01")).toBe("earlier");
  });

  it("구간별로 나누고 빈 구간은 뺀다", () => {
    const groups = groupNotificationViews([view("a", "2026-10-15", "k"), view("b", "2026-09-01", "k")]);
    const sections = sectionizeGroups(groups, "2026-10-15");
    expect(sections.map((s) => s.section)).toEqual(["today", "earlier"]);
  });
});

describe("tabs", () => {
  it("종류 → 탭", () => {
    expect(categoryForType("task_overdue")).toBe("work");
    expect(categoryForType("order_processed")).toBe("work");
    expect(categoryForType("announcement_activity")).toBe("notice");
    expect(categoryForType("board_activity")).toBe("board");
    expect(categoryForType("attendance_activity")).toBe("attendance");
  });

  it("탭 거르기 · 안 읽은 수", () => {
    const items = [
      view("a", "2026-10-15", "k", { unread: true }),
      view("b", "2026-10-15", "k", { category: "attendance", unread: true }),
      view("c", "2026-10-15", "k", { category: "attendance" }),
    ];
    expect(filterByTab(items, "attendance").map((v) => v.id)).toEqual(["b", "c"]);
    expect(filterByTab(items, "all")).toHaveLength(3);
    expect(unreadByTab(items)).toEqual({ all: 2, work: 1, notice: 0, board: 0, attendance: 1 });
  });
});
