import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { getDictionary } from "@/lib/i18n";
import type { AdminNotificationView } from "@/lib/notifications/admin-views";
import {
  MAX_TOASTS,
  isUrgentToast,
  pushToasts,
  rendersAsUrgentToast,
  syncToastIncidents,
  takeNewToasts,
  type AdminToastItem,
} from "@/lib/notifications/admin-toasts";
import { parseListTab, type IncidentSnapshot } from "@/lib/notifications/urgent";

// N4 대시보드 PC 토스트 · 탭 주소 · 따라가기 글(docs/product/14 「N4 알림 보이기」).

function view(id: string, extra: Partial<AdminNotificationView> = {}): AdminNotificationView {
  return {
    id,
    href: `/admin/notifications?id=${id}`,
    unread: true,
    category: "work",
    icon: "flag",
    title: "t",
    object: "o",
    time: "1:00",
    source: null,
    dayKey: "2026-12-14",
    groupKey: id,
    adminHref: null,
    destination: "notifications",
    ...extra,
  } as unknown as AdminNotificationView;
}

function snap(status: IncidentSnapshot["status"]): IncidentSnapshot {
  return {
    incidentId: "inc-1",
    incidentKey: "maintenance.urgent:abc",
    status,
    takenByName: status === "taken" ? "Sato" : null,
    takenByMe: false,
    takenAt: null,
    step: 1,
    nextStep: 2,
    stepStartedAt: "2026-12-14T06:00:00.000Z",
    waitMinutes: 10,
    receivedNow: 3,
  };
}

const normal = (id: string): AdminToastItem => ({ view: view(id), snapshot: null });
const urgent = (id: string): AdminToastItem => ({ view: view(id, { incidentId: "inc-1" }), snapshot: snap("open") });

describe("긴급 토스트 판정", () => {
  it("열린 사건만 긴급 — 맡음 · 해결 · 사건 없음은 일반", () => {
    expect(isUrgentToast(urgent("a"))).toBe(true);
    expect(isUrgentToast({ view: view("b", { incidentId: "inc-1" }), snapshot: snap("taken") })).toBe(false);
    expect(isUrgentToast({ view: view("c", { incidentId: "inc-1" }), snapshot: snap("closed") })).toBe(false);
    expect(isUrgentToast({ view: view("d", { incidentId: "inc-1" }), snapshot: null })).toBe(false);
    expect(isUrgentToast(normal("e"))).toBe(false);
  });
});

describe("토스트 쌓기", () => {
  it("같은 알림은 두 번 붙지 않는다", () => {
    const next = pushToasts([normal("a")], [normal("a"), normal("b")]);
    expect(next.map((t) => t.view.id)).toEqual(["a", "b"]);
  });

  it("한도를 넘으면 오래된 일반부터 빠지고 긴급은 남는다", () => {
    const current = [urgent("u1"), normal("n1"), normal("n2"), normal("n3")];
    const next = pushToasts(current, [normal("n4")]);
    expect(next).toHaveLength(MAX_TOASTS);
    expect(next.map((t) => t.view.id)).toEqual(["u1", "n2", "n3", "n4"]);
  });

  it("모두 긴급이면 가장 오래된 긴급이 빠진다", () => {
    const next = pushToasts([urgent("u1"), urgent("u2")], [urgent("u3")], 2);
    expect(next.map((t) => t.view.id)).toEqual(["u2", "u3"]);
  });
});

describe("새 알림 → 토스트", () => {
  it("처음 받은 목록은 기준만 — 토스트 없음", () => {
    const ref: { current: Set<string> | null } = { current: null };
    expect(takeNewToasts(ref, { items: [view("a"), view("b")], incidents: {} })).toEqual([]);
    expect(ref.current?.has("a")).toBe(true);
  });

  it("그 뒤 새로 생긴 안 읽은 줄만, 오래된 것부터 · 사건 상태를 붙인다", () => {
    const ref: { current: Set<string> | null } = { current: new Set(["a"]) };
    const items = [view("c", { incidentId: "inc-1" }), view("b"), view("r", { unread: false }), view("a")];
    const fresh = takeNewToasts(ref, { items, incidents: { "inc-1": snap("open") } });
    expect(fresh.map((t) => t.view.id)).toEqual(["b", "c"]);
    expect(fresh[1].snapshot?.status).toBe("open");
    expect(fresh[1].urgent).toBe(true);
    expect(fresh[0].snapshot).toBeNull();
    expect(fresh[0].urgent).toBe(false);
    // 읽은 줄도 기준에는 들어가 다음에 안 읽음으로 바뀌어도 다시 뜨지 않는다.
    expect(ref.current?.has("r")).toBe(true);
    expect(takeNewToasts(ref, { items, incidents: {} })).toEqual([]);
  });

  it("읽기 실패(`failed`)면 기준을 만들지 않는다 — 다음 성공 때 처음처럼 기준만", () => {
    const ref: { current: Set<string> | null } = { current: null };
    expect(takeNewToasts(ref, { items: [], incidents: {}, failed: true })).toEqual([]);
    expect(ref.current).toBeNull();
    expect(takeNewToasts(ref, { items: [view("a")], incidents: {} })).toEqual([]);
    expect(ref.current?.has("a")).toBe(true);
  });
});

describe("떠 있는 긴급 토스트 따라 맞추기", () => {
  it("다른 사람이 맡으면 사건 상태만 바뀌고 긴급 모양은 남는다(맡음 줄로 닫힘)", () => {
    const toasts: AdminToastItem[] = [{ ...urgent("a"), urgent: true }, normal("b")];
    const next = syncToastIncidents(toasts, { "inc-1": snap("taken") });
    expect(next).not.toBe(toasts);
    expect(next[0].snapshot?.status).toBe("taken");
    expect(rendersAsUrgentToast(next[0])).toBe(true);
    expect(isUrgentToast(next[0])).toBe(false);
    expect(next[1]).toBe(toasts[1]);
  });

  it("바뀐 게 없으면 같은 배열을 돌려준다(다시 그리지 않음)", () => {
    const toasts: AdminToastItem[] = [{ ...urgent("a"), urgent: true }, normal("b")];
    expect(syncToastIncidents(toasts, { "inc-1": snap("open") })).toBe(toasts);
    expect(syncToastIncidents(toasts, {})).toBe(toasts);
  });

  it("처음부터 맡음이던 사건 알림은 긴급 모양으로 그리지 않는다", () => {
    expect(rendersAsUrgentToast({ view: view("x", { incidentId: "inc-1" }), snapshot: snap("taken"), urgent: false })).toBe(false);
  });
});

describe("목록 탭 주소", () => {
  it("all · urgent · following, 모르는 값과 예전 주소는 전체", () => {
    expect(parseListTab("urgent")).toBe("urgent");
    expect(parseListTab("following")).toBe("following");
    expect(parseListTab("unread")).toBe("all");
    expect(parseListTab(undefined)).toBe("all");
    expect(parseListTab("")).toBe("all");
  });
});

describe("N4 토스트 · 따라가기 글은 세 언어에 있다", () => {
  const targets = ["person", "building", "reservation", "maintenance"] as const;
  for (const locale of ["ko", "ja", "en"] as const) {
    it(locale, () => {
      const n4 = getDictionary(locale).mobile.notifications.w.n4;
      for (const key of ["toastRegion", "toastDismiss", "toastGone", "toastMeGone", "claim", "claiming", "details", "countdown", "countdownSoon", "resolved", "takenSomeone", "takenSomeoneLine", "claimTakenOther", "escalatedOne", "detailNowValueOne"] as const) {
        expect(typeof n4[key], key).toBe("string");
        expect((n4[key] as string).length, key).toBeGreaterThan(0);
      }
      expect(n4.toastGone).toContain("{name}");
      for (const target of targets) {
        expect(n4.followToast[target].length).toBeGreaterThan(0);
        expect(n4.followWhen[target].length).toBeGreaterThan(0);
      }
      expect(n4.followWhen.person).toContain("{name}");
    });
  }

  it("ko 문구에 한자가 없다", () => {
    const text = JSON.stringify(getDictionary("ko").mobile.notifications.w.n4);
    expect(text).not.toMatch(/[一-鿿]/);
  });
});

describe("푸시 켜기 안내는 처음 한 번만", () => {
  it("나중에 → 버전 붙은 localStorage 열쇠", () => {
    const source = readFileSync(join(process.cwd(), "src/components/notifications/push-subscribe-row.tsx"), "utf8");
    expect(source).toContain('PUSH_INTRO_LATER_KEY = "foldy.push-intro.later.v1"');
    expect(source).toMatch(/localStorage\.(getItem|setItem)\(PUSH_INTRO_LATER_KEY/);
  });
});
