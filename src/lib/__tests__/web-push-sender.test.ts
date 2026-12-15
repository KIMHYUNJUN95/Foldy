// 단계 N2 웹 푸시 보내는 쪽 — 구독별 결과 합치기 · 사라진 구독 지우기 · 설정 없음 · 잠금 화면 글(개인 정보 최소) · 받는 사람 언어.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/buildings/catalog", () => ({ notificationBuildingsFor: async () => { throw new Error("not in tests"); } }));

import {
  buildPushMessage,
  classifyPushError,
  combinePushOutcomes,
  createWebPushSender,
  readVapidConfig,
  safePushUrl,
} from "@/lib/notifications/web-push-sender";
import { EMPTY_NOTIFICATION_BUILDINGS } from "@/lib/notifications/display";
import type { NotificationRow } from "@/lib/notifications/types";

const ORG = "org-1";
const USER = "user-1";
const CONFIG = { publicKey: "pub", privateKey: "priv", subject: "mailto:ops@example.test" };

type Row = Record<string, unknown>;

function fakeService(opts: { notification?: Row | null; subscriptions?: Row[]; language?: string | null }) {
  const deletes: Array<Array<[string, unknown]>> = [];
  const reads: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
  const client = {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      let op = "select";
      const result = () => {
        if (op === "delete") {
          deletes.push(filters);
          return { data: null, error: null };
        }
        reads.push({ table, filters });
        if (table === "notifications") return { data: opts.notification ?? null, error: null };
        if (table === "push_subscriptions") return { data: opts.subscriptions ?? [], error: null };
        if (table === "profiles") return { data: { preferred_language: opts.language ?? null }, error: null };
        return { data: null, error: null };
      };
      const chain: Record<string, unknown> = {
        select: () => chain,
        delete: () => {
          op = "delete";
          return chain;
        },
        eq: (col: string, value: unknown) => {
          filters.push([col, value]);
          return chain;
        },
        order: (col: string) => {
          filters.push(["order", col]);
          return chain;
        },
        limit: (n: number) => {
          filters.push(["limit", n]);
          return chain;
        },
        maybeSingle: async () => result(),
        then: (resolve: (v: unknown) => void) => resolve(result()),
      };
      return chain;
    },
  };
  return { client: client as never, deletes, reads };
}

const delivery = { organization_id: ORG, notification_id: "n-1", recipient_user_id: USER, channel: "push" } as never;

function checkinRow(type: NotificationRow["type"] = "checkin_staff_call"): Pick<NotificationRow, "id" | "type" | "payload" | "href"> {
  return { id: "n-1", type, payload: { propertyKey: "bldg-key", callId: "c1" }, href: "/mobile/checkin/calls" };
}

describe("결과 합치기", () => {
  it("하나라도 성공이면 성공(일부 일시 실패여도 다시 보내지 않는다)", () => {
    expect(combinePushOutcomes(["gone", "sent", "transient"])).toEqual({ ok: true });
  });
  it("성공 없고 일시 실패가 있으면 다시 시도", () => {
    expect(combinePushOutcomes(["gone", "transient"])).toEqual({ ok: false, error: "push_transient", permanent: false });
  });
  it("전부 사라짐 → 영구 실패", () => {
    expect(combinePushOutcomes(["gone", "gone"])).toEqual({ ok: false, error: "push_subscription_gone", permanent: true });
  });
  it("거절(4xx) 섞임 → 영구 실패", () => {
    expect(combinePushOutcomes(["gone", "rejected"])).toEqual({ ok: false, error: "push_rejected", permanent: true });
  });
  it("구독 없음 → 영구 실패", () => {
    expect(combinePushOutcomes([])).toEqual({ ok: false, error: "push_no_subscription", permanent: true });
  });
});

describe("오류 분류", () => {
  it.each([
    [404, "gone"],
    [410, "gone"],
    [429, "transient"],
    [500, "transient"],
    [503, "transient"],
    [400, "rejected"],
    [403, "rejected"],
  ])("%i → %s", (statusCode, expected) => {
    expect(classifyPushError({ statusCode })).toBe(expected);
  });
  it.each(["ECONNRESET", "ETIMEDOUT", "ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ESOCKETTIMEDOUT", "EPIPE"])(
    "상태 코드 없는 네트워크 오류 %s → 일시",
    (code) => {
      expect(classifyPushError(Object.assign(new Error("net"), { code }))).toBe("transient");
    },
  );
  it("상태 코드도 네트워크 코드도 없는 오류(잘못된 키 등) → 영구", () => {
    expect(classifyPushError(new Error("The subscription p256dh value should be 65 bytes long."))).toBe("rejected");
    expect(classifyPushError(null)).toBe("rejected");
  });
});

describe("VAPID 설정", () => {
  it("셋 중 하나라도 없으면 null", () => {
    expect(readVapidConfig({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b" })).toBeNull();
    expect(readVapidConfig({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: " ", VAPID_SUBJECT: "c" })).toBeNull();
    expect(readVapidConfig({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "a", VAPID_PRIVATE_KEY: "b", VAPID_SUBJECT: "c" })).toEqual({
      publicKey: "a",
      privateKey: "b",
      subject: "c",
    });
  });
  it("설정 없으면 보내는 쪽을 만들지 않는다(크론은 not_configured 그대로)", () => {
    expect(createWebPushSender({ config: null })).toBeNull();
  });
});

describe("푸시 글", () => {
  it("이동 주소는 같은 출처 경로만", () => {
    expect(safePushUrl("/mobile/x?y=1")).toBe("/mobile/x?y=1");
    expect(safePushUrl("//evil.test/x")).toBe("/");
    expect(safePushUrl("https://evil.test/x")).toBe("/");
    expect(safePushUrl("/\\evil.test")).toBe("/");
    expect(safePushUrl(null)).toBe("/");
  });

  it("받는 사람 언어로 만든다", () => {
    const ko = buildPushMessage(checkinRow(), "ko", EMPTY_NOTIFICATION_BUILDINGS);
    const en = buildPushMessage(checkinRow(), "en", EMPTY_NOTIFICATION_BUILDINGS);
    expect(ko.title).not.toBe(en.title);
    expect(en.title).toBe("A guest is calling staff");
    expect(en.body).toContain("bldg-key");
  });

  it("정해진 종류가 아니면 본문 대신 「열어서 보기」(제목 · 제안 내용 · 이름이 잠금 화면에 안 나온다)", () => {
    const row = {
      id: "n-2",
      type: "board_activity" as const,
      payload: { postId: "p", postTitle: "비밀 제목", actorName: "홍길동", event: "mentioned" },
      href: "/mobile/board/p",
    };
    const msg = buildPushMessage(row, "en");
    expect(msg.body).toBe("Open to view details.");
    expect(JSON.stringify(msg)).not.toContain("비밀 제목");
    expect(JSON.stringify(msg)).not.toContain("홍길동");
  });

  it("급한 수리는 건물 · 방만 — 보는 사람 언어로", () => {
    const row = {
      id: "n-3",
      type: "maintenance_urgent" as const,
      payload: { maintenanceId: "m1", buildingName: "건물A", roomLabel: "201", isBuildingOnly: false, incidentKey: "maintenance.urgent:m1" },
      href: "/mobile/requests/maintenance/m1",
    };
    const msg = buildPushMessage(row, "en");
    expect(msg.title).toBe("Urgent maintenance");
    expect(msg.body).toContain("201");
    expect(msg.tag).toBe("maintenance.urgent:m1");
    expect(msg.url).toBe("/mobile/requests/maintenance/m1");
  });

  it("사건 키가 빈 문자열이면 tag 는 알림 id", () => {
    const row = { id: "n-9", type: "maintenance_urgent" as const, payload: { incidentKey: "" }, href: "/x" };
    expect(buildPushMessage(row, "ko").tag).toBe("n-9");
  });
});

describe("보내기", () => {
  it("그 사람의 이 회사 구독 전부에 보내고, 410 은 그 구독만 지운다", async () => {
    const { client, deletes, reads } = fakeService({
      notification: { ...checkinRow(), recipient_user_id: USER },
      subscriptions: [
        { id: "s1", endpoint: "https://push.test/1", p256dh: "k1", auth: "a1" },
        { id: "s2", endpoint: "https://push.test/2", p256dh: "k2", auth: "a2" },
      ],
      language: "ja",
    });
    const send = vi.fn(async (sub: { endpoint: string }, payload: string, options: unknown) => {
      void payload;
      void options;
      if (sub.endpoint.endsWith("/2")) throw Object.assign(new Error("gone"), { statusCode: 410 });
      return {};
    });
    const sender = createWebPushSender({ config: CONFIG, send, loadBuildings: async () => EMPTY_NOTIFICATION_BUILDINGS, countBadge: async () => 3 })!;
    expect(await sender(delivery, client)).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(2);
    const payload = JSON.parse(send.mock.calls[0][1]);
    expect(payload.title).toBe("お客様がスタッフを呼んでいます");
    expect(deletes).toEqual([[["organization_id", ORG], ["id", "s2"]]]);
    const subRead = reads.find((r) => r.table === "push_subscriptions");
    expect(subRead?.filters).toEqual([
      ["organization_id", ORG],
      ["user_id", USER],
      ["enabled", true],
      ["order", "updated_at"],
      ["limit", 10],
    ]);
    expect(send.mock.calls[0][2]).toMatchObject({ timeout: 10_000, TTL: 3600, urgency: "high" });
    const noteRead = reads.find((r) => r.table === "notifications");
    expect(noteRead?.filters).toEqual([["organization_id", ORG], ["id", "n-1"]]);
  });

  it("429 · 5xx 만 있으면 다시 시도(지우지 않음)", async () => {
    const { client, deletes } = fakeService({
      notification: checkinRow(),
      subscriptions: [{ id: "s1", endpoint: "https://push.test/1", p256dh: "k", auth: "a" }],
    });
    const send = vi.fn(async () => {
      throw Object.assign(new Error("busy"), { statusCode: 429 });
    });
    const sender = createWebPushSender({ config: CONFIG, send, loadBuildings: async () => EMPTY_NOTIFICATION_BUILDINGS, countBadge: async () => 3 })!;
    expect(await sender(delivery, client)).toEqual({ ok: false, error: "push_transient", permanent: false });
    expect(deletes).toEqual([]);
  });

  it("구독이 없으면 영구 실패, 알림 줄이 없으면 영구 실패", async () => {
    const send = vi.fn();
    const sender = createWebPushSender({ config: CONFIG, send, loadBuildings: async () => EMPTY_NOTIFICATION_BUILDINGS, countBadge: async () => 3 })!;
    expect(await sender(delivery, fakeService({ notification: checkinRow(), subscriptions: [] }).client)).toMatchObject({
      ok: false,
      permanent: true,
    });
    expect(await sender(delivery, fakeService({ notification: null }).client)).toEqual({
      ok: false,
      error: "push_notification_missing",
      permanent: true,
    });
    expect(send).not.toHaveBeenCalled();
  });
});
