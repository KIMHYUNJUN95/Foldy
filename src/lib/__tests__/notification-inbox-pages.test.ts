// 모바일 알림함 「더 보기」 — 첫 쪽(서버가 새로 고침)과 이어 붙인 쪽을 하나로 맞추는 규칙(2026-12-17).
import { describe, expect, it } from "vitest";

import type { NotificationView } from "@/lib/notifications/grouping";
import { appendOlderPage, beginOlderPage, firstInboxPage, refreshInboxPages, type InboxPage } from "@/lib/notifications/inbox-pages";

const row = (id: string, extra: Partial<NotificationView> = {}): NotificationView => ({
  id, href: "", unread: false, category: "work", icon: "bell", title: "t", object: "", time: "", source: "", createdAt: cur(id).createdAt, dayKey: "2026-12-17", groupKey: id, ...extra,
});
const cur = (id: string) => ({ createdAt: `2026-12-17T00:00:00.${id.padStart(6, "0")}+00:00`, id });
const page = (ids: string[], more = true): InboxPage => ({
  items: ids.map((id) => row(id)), incidents: {}, nextCursor: more ? cur(ids[ids.length - 1]) : null,
});
const ids = (s: { items: NotificationView[] }) => s.items.map((i) => i.id);

describe("알림함 쪽 합치기", () => {
  it("이어 붙이면 뒤에 붙고 커서는 새 쪽 것, 겹친 줄은 한 번만", () => {
    const first = firstInboxPage(page(["9", "8", "7"]));
    const next = appendOlderPage(first, first.nextCursor!, page(["7", "6", "5"]));
    expect(ids(next)).toEqual(["9", "8", "7", "6", "5"]);
    expect(next.nextCursor).toEqual(cur("5"));
  });

  it("요청한 뒤 커서가 바뀌었으면 늦게 온 쪽은 버린다", () => {
    const first = firstInboxPage(page(["9", "8"]));
    expect(appendOlderPage(first, cur("3"), page(["2", "1"]))).toBe(first);
  });

  it("기다리는 동안 새로 고쳐져 커서가 바뀌어도, 요청한 줄이 목록에 있으면 이어 붙인다", () => {
    const first = firstInboxPage(page(["9", "8", "7"]));
    const waiting = refreshInboxPages(beginOlderPage(first), page(["8", "7", "6"]));
    const next = appendOlderPage(waiting, first.nextCursor!, page(["6", "5", "4"]));
    expect(ids(next)).toEqual(["8", "7", "6", "5", "4"]);
    expect(next.nextCursor).toEqual(cur("4"));
    // 늦게 온 쪽이 끝이면 「더 보기」도 끝
    expect(appendOlderPage(waiting, first.nextCursor!, page(["6", "5"], false)).nextCursor).toBeNull();
  });

  it("기다리는 동안 두 번 새로 고쳐져도 이어진다", () => {
    const first = firstInboxPage(page(["9", "8", "7"]));
    const once = refreshInboxPages(beginOlderPage(first), page(["8", "7", "6"]));
    const twice = refreshInboxPages(once, page(["11", "10", "8"]));
    expect(ids(appendOlderPage(twice, first.nextCursor!, page(["6", "5", "4"])))).toEqual(["11", "10", "8", "7", "6", "5", "4"]);
  });

  it("그 사이 지워진 줄은 늦게 온 쪽이 되살리지 않는다", () => {
    const first = firstInboxPage(page(["9", "8", "7"]));
    const waiting = refreshInboxPages(beginOlderPage(first), page(["8", "7", "5"])); // 6 은 지워짐
    expect(ids(appendOlderPage(waiting, first.nextCursor!, page(["6", "5", "4"])))).toEqual(["8", "7", "5", "4"]);
  });

  it("새 첫 쪽이 이미 더 멀리 갔거나 끝이면 늦게 온 쪽은 더할 것이 없다(순서 · 커서 그대로)", () => {
    const first = firstInboxPage(page(["9", "8", "7"]));
    const further = refreshInboxPages(beginOlderPage(first), page(["7", "3", "2"])); // 6 · 5 · 4 지워짐
    const kept = appendOlderPage(further, first.nextCursor!, page(["6", "5", "4"]));
    expect(ids(kept)).toEqual(["7", "3", "2"]);
    expect(kept.nextCursor).toEqual(cur("2"));
    const whole = refreshInboxPages(beginOlderPage(first), page(["7", "4"], false));
    expect(ids(appendOlderPage(whole, first.nextCursor!, page(["6", "5", "4"])))).toEqual(["7", "4"]);
  });

  it("더 보기 전에는 새 첫 쪽이 그대로 대신한다", () => {
    expect(ids(refreshInboxPages(firstInboxPage(page(["9", "8"])), page(["10", "9"])))).toEqual(["10", "9"]);
  });

  it("새 알림이 와서 첫 쪽에서 밀려난 줄은 사라지지 않고, 중복도 없다(새 첫 쪽 값이 이긴다)", () => {
    const first = firstInboxPage(page(["9", "8", "7"]));
    const opened = appendOlderPage(first, first.nextCursor!, page(["6", "5"]));
    const fresh = page(["11", "10", "9"]);
    fresh.items[2] = row("9", { unread: true });
    const merged = refreshInboxPages(opened, fresh);
    expect(ids(merged)).toEqual(["11", "10", "9", "8", "7", "6", "5"]);
    expect(merged.items[2].unread).toBe(true);
    expect(merged.nextCursor).toEqual(cur("5"));
    // 한 번 더 밀려도 유지
    expect(ids(refreshInboxPages(merged, page(["13", "12", "11"])))).toEqual(["13", "12", "11", "10", "9", "8", "7", "6", "5"]);
  });

  it("더 보기를 기다리는 동안 새 알림이 와도 받은 쪽이 이어진다(빠진 줄 없음)", () => {
    const first = firstInboxPage(page(["9", "8", "7"]));
    const waiting = refreshInboxPages(beginOlderPage(first), page(["10", "9", "8"]));
    expect(ids(appendOlderPage(waiting, first.nextCursor!, page(["6", "5"])))).toEqual(["10", "9", "8", "7", "6", "5"]);
  });

  it("다른 곳에서 지운 줄(새 첫 쪽 범위 안인데 없음)은 빠진다", () => {
    const first = firstInboxPage(page(["9", "8", "7"]));
    const opened = appendOlderPage(first, first.nextCursor!, page(["6", "5"]));
    expect(ids(refreshInboxPages(opened, page(["9", "7", "6"])))).toEqual(["9", "7", "6", "5"]);
  });

  it("첫 쪽의 마지막 줄을 다른 곳에서 지워도 빠진다 — 남길 옛 줄이 없으면 커서도 새 것", () => {
    const merged = refreshInboxPages(beginOlderPage(firstInboxPage(page(["9", "8", "7"]))), page(["9", "8", "6"]));
    expect(ids(merged)).toEqual(["9", "8", "6"]);
    expect(merged.nextCursor).toEqual(cur("6"));
  });

  it("이어 붙인 뒤에는 새 첫 쪽보다 오래된 줄만 남는다(범위 안에서 지워진 줄은 겹친 줄 뒤에 있어도 빠짐)", () => {
    const first = firstInboxPage(page(["9", "8", "7"]));
    const opened = appendOlderPage(first, first.nextCursor!, page(["6", "5", "3"]));
    const merged = refreshInboxPages(opened, page(["9", "8", "4"])); // 7 · 6 · 5 지워짐
    expect(ids(merged)).toEqual(["9", "8", "4", "3"]);
    expect(merged.nextCursor).toEqual(cur("3"));
  });

  it("더 보기를 기다리는 동안 기준 줄이 지워져도 한 번 누른 것으로 이어진다", () => {
    const first = firstInboxPage(page(["9", "8", "7"]));
    const waiting = refreshInboxPages(beginOlderPage(first), page(["9", "8", "6"]));
    const next = appendOlderPage(waiting, first.nextCursor!, page(["6", "5", "4"]));
    expect(ids(next)).toEqual(["9", "8", "6", "5", "4"]);
    expect(next.nextCursor).toEqual(cur("4"));
  });

  it("앞뒤는 시각 글자(마이크로초 그대로) · 같은 시각이면 id 로 가린다", () => {
    const at = (time: string, id: string) => row(id, { createdAt: `2026-12-17T00:00:00${time}+00:00` });
    const of = (items: NotificationView[]): InboxPage => {
      const last = items[items.length - 1];
      return { items, incidents: {}, nextCursor: { createdAt: last.createdAt, id: last.id } };
    };
    const opened = beginOlderPage(firstInboxPage(of([at(".5", "z"), at(".123457", "c"), at(".123456", "b"), at(".123456", "a"), at(".12", "y"), at("", "x")])));
    expect(ids(refreshInboxPages(opened, of([at(".5", "z"), at(".123456", "b")])))).toEqual(["z", "b", "a", "y", "x"]);
  });

  it("첫 쪽과 겹치는 줄이 하나도 없으면 사이가 빈 것 — 첫 쪽부터 다시(더 보기로 이어서)", () => {
    const first = firstInboxPage(page(["9", "8"]));
    const opened = appendOlderPage(first, first.nextCursor!, page(["7", "6"]));
    const merged = refreshInboxPages(opened, page(["30", "29"]));
    expect(ids(merged)).toEqual(["30", "29"]);
    expect(merged.nextCursor).toEqual(cur("29"));
  });

  it("새 첫 쪽이 전부면(더 없음) 그것만", () => {
    const first = firstInboxPage(page(["9", "8"]));
    const opened = appendOlderPage(first, first.nextCursor!, page(["7", "6"], false));
    const merged = refreshInboxPages(opened, page(["8"], false));
    expect(ids(merged)).toEqual(["8"]);
    expect(merged.nextCursor).toBeNull();
  });

  it("사건 상태는 모으고 새 첫 쪽 값이 이긴다", () => {
    const a = { v: "old" } as never, b = { v: "new" } as never, c = { v: "c" } as never;
    const first = firstInboxPage({ ...page(["9", "8"]), incidents: { x: a } });
    const opened = appendOlderPage(first, first.nextCursor!, { ...page(["7"]), incidents: { x: a, y: c } });
    expect(refreshInboxPages(opened, { ...page(["10", "9"]), incidents: { x: b } }).incidents).toEqual({ x: b, y: c });
  });
});
