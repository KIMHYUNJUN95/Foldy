import { describe, expect, it } from "vitest";
import {
  automationTargetLabel,
  automationTargets,
  beds24Tone,
  isIntegrationRowSelected,
  parseSlackFocus,
  slackFocusTarget,
  missingScopeLines,
  rowTone,
  slackAutomationTone,
  slackTargetTone,
  slackWorkspaceTone,
  worstTone,
  type SlackStatusLike,
} from "@/lib/integrations/status-rules";

/** 0-C-3 연결 화면 — 줄마다 상태 낱말(문서 56 「상태 낱말」). */

function view(partial: Partial<SlackStatusLike> = {}): SlackStatusLike {
  return { connection: null, targets: [], webhooks: [], ...partial };
}

describe("slackTargetTone", () => {
  it("연결 없음 · 웹훅 없음 → off, 웹훅만 있으면 connected", () => {
    expect(slackTargetTone(view(), "daily_report")).toBe("off");
    expect(slackTargetTone(view({ webhooks: [{ target: "daily_report", last4: "ab12" }] }), "daily_report")).toBe("connected");
  });

  it("연결 살아 있음 + 채널 ok/unchecked → connected, 채널 문제 → failing, 채널 없음 → not_sending", () => {
    const live = { connection: { status: "connected" } };
    const target = (status: string, channelId: string | null = "C1", enabled = true) => ({ target: "ops_alert", channelId, enabled, status });
    expect(slackTargetTone(view({ ...live, targets: [target("ok")] }), "ops_alert")).toBe("connected");
    expect(slackTargetTone(view({ ...live, targets: [target("unchecked")] }), "ops_alert")).toBe("connected");
    for (const bad of ["not_in_channel", "archived", "channel_not_found", "error"]) {
      expect(slackTargetTone(view({ ...live, targets: [target(bad)] }), "ops_alert")).toBe("failing");
    }
    expect(slackTargetTone(view({ ...live, targets: [target("ok", null)] }), "ops_alert")).toBe("not_sending");
    expect(slackTargetTone(view({ ...live, targets: [target("ok", "C1", false)] }), "ops_alert")).toBe("not_sending");
  });

  it("연결이 끊겼으면(앱 지움 · 오류) 채널과 상관없이 reconnect", () => {
    expect(slackTargetTone(view({ connection: { status: "needs_reconnect" } }), "daily_report")).toBe("reconnect");
    expect(slackTargetTone(view({ connection: { status: "error" } }), "daily_report")).toBe("reconnect");
  });
});

describe("slackWorkspaceTone (「Slack 연결 관리」 줄)", () => {
  it("연결 없음 → 꺼짐, 살아 있음 → 연결됨, 끊김 → 다시 연결", () => {
    expect(slackWorkspaceTone(view())).toBe("off");
    expect(slackWorkspaceTone(view({ connection: { status: "connected" } }))).toBe("connected");
    expect(slackWorkspaceTone(view({ connection: { status: "needs_reconnect" } }))).toBe("reconnect");
    expect(slackWorkspaceTone(view({ connection: { status: "error" } }))).toBe("reconnect");
  });
});

describe("자동화 알림 한 줄", () => {
  it("자리 이름은 KEY 목록 + 채널 · 웹훅이 있는 automation.* (겹침 없음 · 정렬)", () => {
    const v = view({
      targets: [{ target: "automation.cancel_alert", channelId: "C1", enabled: true, status: "ok" }, { target: "daily_report", channelId: "C2", enabled: true, status: "ok" }],
      webhooks: [{ target: "automation.zeta", last4: "1234" }],
    });
    expect(automationTargets(v, ["automation.cancel_alert", "automation.alpha"])).toEqual(["automation.alpha", "automation.cancel_alert", "automation.zeta"]);
  });

  it("가장 급한 상태 · 자리가 없으면 연결 여부로", () => {
    const live = { connection: { status: "connected" } };
    const v = view({
      ...live,
      targets: [
        { target: "automation.a", channelId: "C1", enabled: true, status: "ok" },
        { target: "automation.b", channelId: "C2", enabled: true, status: "archived" },
      ],
    });
    expect(slackAutomationTone(v, ["automation.a", "automation.b"])).toBe("failing");
    expect(slackAutomationTone(view(live), [])).toBe("not_sending");
    expect(slackAutomationTone(view(), [])).toBe("off");
    expect(worstTone(["connected", "not_sending"])).toBe("connected");
  });
});

describe("beds24Tone", () => {
  it("예약용 없음 → off, 끊긴 연결 하나라도 → reconnect, 아니면 connected", () => {
    expect(beds24Tone([])).toBe("off");
    expect(beds24Tone([{ purpose: "guest_messages", status: "connected" }])).toBe("off");
    expect(beds24Tone([{ purpose: "reservations", status: "connected" }])).toBe("connected");
    expect(beds24Tone([{ purpose: "reservations", status: "connected" }, { purpose: "guest_messages", status: "needs_reconnect" }])).toBe("reconnect");
  });
});

describe("missingScopeLines", () => {
  it("read/write:X → 6줄 중 X, 순서 유지 · 겹침 없음 · 모르는 모양 버림", () => {
    expect(missingScopeLines(["write:inventory", "read:bookings", "write:bookings", "read:accounts", "read:weird"])).toEqual(["bookings", "inventory", "accounts"]);
    expect(missingScopeLines([])).toEqual([]);
    expect(missingScopeLines(["READ:Bookings-Personal"])).toEqual(["bookings-personal"]);
  });
});

describe("rowTone (B7 한쪽만 못 읽음)", () => {
  it("그 줄을 못 읽었으면 계산 없이 load_failed, 읽었으면 계산한 낱말", () => {
    expect(rowTone(true, () => "connected")).toBe("load_failed");
    expect(rowTone(false, () => "reconnect")).toBe("reconnect");
  });
});

describe("automationTargetLabel", () => {
  const names = { cleaning: "청소" };
  it("아는 KEY 는 낱말, 모르는 KEY 는 N번 채널 — 날 KEY 를 내지 않는다", () => {
    expect(automationTargetLabel("automation.CLEANING", 1, names, "{n}번 채널")).toBe("청소");
    expect(automationTargetLabel("automation.FOO_BAR", 2, names, "{n}번 채널")).toBe("2번 채널");
    expect(automationTargetLabel("automation.CONSTRUCTOR", 3, names, "{n}번 채널")).toBe("3번 채널");
  });
});

describe("연결 목록 줄 선택(Slack 세 줄)", () => {
  const rows = [
    { key: "daily", item: "slack" as const },
    { key: "automation", item: "slack" as const },
    { key: "ops", item: "slack" as const },
  ];
  it("focus 가 있으면 세 줄 중 정확히 하나", () => {
    for (const f of ["daily", "automation", "ops"] as const) {
      expect(rows.filter((r) => isIntegrationRowSelected(r, "slack", f)).map((r) => r.key)).toEqual([f]);
    }
  });
  it("focus 가 없으면 Slack 줄은 하나도 칠하지 않는다", () => {
    expect(rows.filter((r) => isIntegrationRowSelected(r, "slack", null))).toHaveLength(0);
  });
  it("Beds24 선택이면 Slack 줄은 칠하지 않고 Beds24 줄만", () => {
    expect(rows.some((r) => isIntegrationRowSelected(r, "beds24", "daily"))).toBe(false);
    expect(isIntegrationRowSelected({ key: "beds24", item: "beds24" }, "beds24", null)).toBe(true);
  });
  it("잘못된 focus 값은 무시", () => {
    expect(parseSlackFocus("nope")).toBeNull();
    expect(parseSlackFocus(undefined)).toBeNull();
    expect(parseSlackFocus(["ops", "daily"])).toBe("ops");
  });
  it("focus → 자리: 자동화는 첫 자동화 자리", () => {
    const t = ["daily_report", "automation.cancel", "automation.cleaning", "ops_alert"];
    expect(slackFocusTarget("daily", t)).toBe("daily_report");
    expect(slackFocusTarget("automation", t)).toBe("automation.cancel");
    expect(slackFocusTarget("ops", t)).toBe("ops_alert");
    expect(slackFocusTarget("automation", ["daily_report"])).toBeNull();
    expect(slackFocusTarget(null, t)).toBeNull();
  });
});
