import { describe, expect, it } from "vitest";

import {
  beds24ServiceStatus,
  latestInstant,
  sentDayKind,
  serviceRowEnd,
  slackServiceStatus,
  webhookServiceStatus,
  type ServiceListStatus,
} from "@/lib/integrations/list-status";
import type { SlackStatusLike } from "@/lib/integrations/status-rules";

/** 설정 › 연동 첫 목록 — 서비스마다 한 줄, 줄 끝은 서비스 안에서 가장 급한 상태 하나(문서 56). */

const LIVE: SlackStatusLike = { connection: { status: "connected" }, targets: [], webhooks: [] };
const ok = (count = 0): ServiceListStatus => ({ tone: "connected", kind: "connected", count, partFailed: false });

describe("빈 회사(첫날 — 아무것도 연결 안 함)", () => {
  it("세 서비스 모두 「연결 안 됨」, 바꿀 수 있는 사람에게는 「연결하기」", () => {
    const slack = slackServiceStatus({ failed: false, view: null, channels: { failed: false, tones: [] } });
    const webhook = webhookServiceStatus({ failed: false, hooks: [] });
    const beds24 = beds24ServiceStatus({ failed: false, connections: [] });
    for (const status of [slack, webhook, beds24]) {
      expect(status).toEqual({ tone: "off", kind: "off", count: 0, partFailed: false });
      expect(serviceRowEnd(status, true)).toBe("connect");
    }
  });

  it("Slack 설정 행이 아직 없어도(연결 기록 0) 연결 안 됨", () => {
    const slack = slackServiceStatus({ failed: false, view: { connection: null, targets: [], webhooks: [] }, channels: { failed: false, tones: [] } });
    expect(slack.kind).toBe("off");
  });
});

describe("Slack", () => {
  it("모두 정상 → 연결됨", () => {
    expect(slackServiceStatus({ failed: false, view: LIVE, channels: { failed: false, tones: ["connected", "connected"] } })).toEqual(ok());
  });

  it("연결됐지만 채널 0개 → 연결됨(문제 아님)", () => {
    expect(slackServiceStatus({ failed: false, view: LIVE, channels: { failed: false, tones: [] } })).toEqual(ok());
  });

  it("채널 하나 고장 → 확인 필요 1개(빨강)", () => {
    expect(slackServiceStatus({ failed: false, view: LIVE, channels: { failed: false, tones: ["connected", "failing"] } })).toEqual({
      tone: "failing",
      kind: "attention",
      count: 1,
      partFailed: false,
    });
  });

  it("여러 채널 문제 → 개수를 모두 세고, 고장이 하나라도 있으면 빨강", () => {
    const status = slackServiceStatus({ failed: false, view: LIVE, channels: { failed: false, tones: ["failing", "needs_channel", "connected", "failing"] } });
    expect(status).toEqual({ tone: "failing", kind: "attention", count: 3, partFailed: false });
  });

  it("채널 선택만 필요하면 → 확인 필요(주황)", () => {
    const status = slackServiceStatus({ failed: false, view: LIVE, channels: { failed: false, tones: ["needs_channel", "needs_channel"] } });
    expect(status).toEqual({ tone: "needs_channel", kind: "attention", count: 2, partFailed: false });
  });

  it("보내지 않는 채널(off · not_sending)은 확인 필요로 세지 않는다", () => {
    expect(slackServiceStatus({ failed: false, view: LIVE, channels: { failed: false, tones: ["off", "not_sending", "connected"] } })).toEqual(ok());
  });

  it("Slack 연결은 읽었는데 채널을 못 읽음 → 연결됨 + 그 부분만 못 읽음 표시", () => {
    expect(slackServiceStatus({ failed: false, view: LIVE, channels: { failed: true, tones: [] } })).toEqual({
      tone: "connected",
      kind: "connected",
      count: 0,
      partFailed: true,
    });
  });

  it("Slack 상태 자체를 못 읽음 → 불러오지 못함(채널 결과보다 앞선다)", () => {
    expect(slackServiceStatus({ failed: true, view: null, channels: { failed: false, tones: ["failing"] } }).kind).toBe("load_failed");
  });

  it("워크스페이스 다시 연결 필요 → 채널 문제보다 앞선다", () => {
    for (const status of ["needs_reconnect", "error"]) {
      const view = { ...LIVE, connection: { status } };
      expect(slackServiceStatus({ failed: false, view, channels: { failed: false, tones: ["failing"] } })).toEqual({
        tone: "reconnect",
        kind: "reconnect",
        count: 0,
        partFailed: false,
      });
    }
  });

  it("연결은 없지만 예비 웹훅 URL 이 있으면 보내는 중으로 본다", () => {
    const view: SlackStatusLike = { connection: null, targets: [], webhooks: [{ target: "daily_report", last4: "ab12" }] };
    expect(slackServiceStatus({ failed: false, view, channels: { failed: false, tones: [] } }).kind).toBe("connected");
    const empty: SlackStatusLike = { connection: null, targets: [], webhooks: [{ target: "daily_report", last4: null }] };
    expect(slackServiceStatus({ failed: false, view: empty, channels: { failed: false, tones: [] } }).kind).toBe("off");
  });
});

describe("웹훅", () => {
  it("만드는 중(초안)만 있으면 연결 안 됨", () => {
    expect(webhookServiceStatus({ failed: false, hooks: [{ status: "draft" }] }).kind).toBe("off");
  });

  it("모두 켜져 있고 실패 없음 → 연결됨", () => {
    expect(webhookServiceStatus({ failed: false, hooks: [{ status: "active" }, { status: "active", failingSince: null }, { status: "draft" }] })).toEqual(ok());
  });

  it("멈춤(직접 · 자동)과 계속 실패 중 → 확인 필요 N개(빨강)", () => {
    const status = webhookServiceStatus({
      failed: false,
      hooks: [{ status: "paused" }, { status: "paused_auto" }, { status: "active", failingSince: "2026-12-24T01:00:00Z" }, { status: "active" }],
    });
    expect(status).toEqual({ tone: "failing", kind: "attention", count: 3, partFailed: false });
  });

  it("하나만 멈춤 → 확인 필요 1개", () => {
    expect(webhookServiceStatus({ failed: false, hooks: [{ status: "paused" }] })).toMatchObject({ kind: "attention", count: 1 });
  });

  it("못 읽음 → 불러오지 못함", () => {
    expect(webhookServiceStatus({ failed: true, hooks: [] }).kind).toBe("load_failed");
  });
});

describe("Beds24", () => {
  it("예약 연결 없음 → 연결 안 됨(손님 메시지 연결만 있어도)", () => {
    expect(beds24ServiceStatus({ failed: false, connections: [{ purpose: "guest_messages", status: "connected" }] }).kind).toBe("off");
  });

  it("예약 연결 정상 → 연결됨", () => {
    expect(beds24ServiceStatus({ failed: false, connections: [{ purpose: "reservations", status: "connected" }] })).toEqual(ok());
  });

  it("연결 하나라도 다시 연결 필요 · 오류 → 다시 연결 필요", () => {
    for (const status of ["needs_reconnect", "error"]) {
      const connections = [
        { purpose: "reservations", status: "connected" },
        { purpose: "guest_messages", status },
      ];
      expect(beds24ServiceStatus({ failed: false, connections }).kind).toBe("reconnect");
    }
  });

  it("못 읽음 → 불러오지 못함", () => {
    expect(beds24ServiceStatus({ failed: true, connections: [{ purpose: "reservations", status: "connected" }] }).kind).toBe("load_failed");
  });
});

describe("보기만 하는 사람", () => {
  it("상태는 똑같이 보이고, 연결 안 됨이어도 「연결하기」는 없다", () => {
    const off = webhookServiceStatus({ failed: false, hooks: [] });
    expect(serviceRowEnd(off, false)).toBe("status");
    const broken = webhookServiceStatus({ failed: false, hooks: [{ status: "paused" }] });
    expect(serviceRowEnd(broken, false)).toBe("status");
    expect(serviceRowEnd(broken, true)).toBe("status");
    const failed = beds24ServiceStatus({ failed: true, connections: [] });
    expect(serviceRowEnd(failed, false)).toBe("status");
    expect(serviceRowEnd(failed, true)).toBe("status");
  });
});

describe("마지막 발송 시각", () => {
  it("가장 최근 값만, 빈 값 · 잘못된 값은 건너뛴다", () => {
    expect(latestInstant([])).toBeNull();
    expect(latestInstant([null, undefined, "nope"])).toBeNull();
    expect(latestInstant(["2026-12-20T00:00:00Z", null, "2026-12-24T09:00:00Z", "2026-12-22T00:00:00Z"])).toBe("2026-12-24T09:00:00Z");
  });

  it("회사 시간대 기준으로 오늘 · 어제 · 그 밖을 가른다(UTC 날짜로 자르지 않음)", () => {
    // 2026-12-25 08:00 도쿄 = 2026-12-24 23:00 UTC
    const now = Date.parse("2026-12-24T23:00:00Z");
    expect(sentDayKind("2026-12-24T15:30:00Z", now, "Asia/Tokyo")).toBe("today"); // 12-25 00:30 도쿄
    expect(sentDayKind("2026-12-24T14:59:00Z", now, "Asia/Tokyo")).toBe("yesterday"); // 12-24 23:59 도쿄
    expect(sentDayKind("2026-12-23T14:59:00Z", now, "Asia/Tokyo")).toBe("other"); // 12-23 도쿄
    // 같은 순간이 뉴욕 회사에는 12-24(오늘)
    expect(sentDayKind("2026-12-24T15:30:00Z", now, "America/New_York")).toBe("today");
  });

  it("달 · 해 경계의 어제", () => {
    const now = Date.parse("2027-01-01T03:00:00Z"); // 2027-01-01 12:00 도쿄
    expect(sentDayKind("2026-12-31T10:00:00Z", now, "Asia/Tokyo")).toBe("yesterday");
  });
});

describe("unbreakable — 시각은 한 줄에서 끊기지 않는다", () => {
  it("공백(일반 · 좁은 공백)을 줄바꿈 없는 공백으로", async () => {
    const { unbreakable } = await import("@/lib/integrations/list-status");
    expect(unbreakable("오전 7:42")).toBe("오전\u00a07:42");
    expect(unbreakable("7:42\u202fAM")).toBe("7:42\u00a0AM");
    expect(unbreakable("12月25日 9:50")).toBe("12月25日\u00a09:50");
  });
});
