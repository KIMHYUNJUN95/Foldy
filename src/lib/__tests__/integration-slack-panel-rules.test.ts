import { describe, expect, it } from "vitest";

import { backupTargets, slackAddTriggerShown, slackBrokenNotice, slackHasActiveBackup, slackHeadSubline, slackPanelMode, slackReportRowTone } from "@/lib/integrations/report-slots";

const conn = (status: "connected" | "needs_reconnect" | "error" | "disconnected", teamName: string | null = "Demo Stay", connectedAt: string | null = "2026-11-28T01:00:00Z") => ({
  connection: { status, teamName, connectedAt },
});

describe("slackPanelMode — 상세가 그릴 상태 하나", () => {
  it("상태를 못 읽으면 load_failed", () => {
    expect(slackPanelMode(null)).toBe("load_failed");
  });
  it("연결 · 끊김 · 연결 안 됨", () => {
    expect(slackPanelMode(conn("connected"))).toBe("live");
    expect(slackPanelMode(conn("needs_reconnect"))).toBe("broken");
    expect(slackPanelMode(conn("error"))).toBe("broken");
    expect(slackPanelMode(conn("disconnected"))).toBe("off");
    expect(slackPanelMode({ connection: null })).toBe("off");
  });
});

describe("slackAddTriggerShown — 「채널 추가」 단추는 연결이 살아 있을 때만 보인다(시트는 어느 상태든 붙어 있다)", () => {
  it("live 만 true", () => {
    expect(slackAddTriggerShown("live")).toBe(true);
    for (const mode of ["load_failed", "broken", "off"] as const) expect(slackAddTriggerShown(mode)).toBe(false);
  });
});

describe("slackHeadSubline — 상태 아래 둘째 줄(워크스페이스 이름 · 연결 날짜)", () => {
  const tpl = "{date} 연결";
  const fmt = () => "2026.11.28";
  it("연결됨 — 이름만(「워크스페이스」 꼬리 없음) · 날짜", () => {
    expect(slackHeadSubline(conn("connected").connection, tpl, fmt)).toBe("Demo Stay · 2026.11.28\u00a0연결");
  });
  it("끊김(다시 연결 필요 · 오류)에도 같은 줄", () => {
    expect(slackHeadSubline(conn("needs_reconnect").connection, tpl, fmt)).toBe("Demo Stay · 2026.11.28\u00a0연결");
    expect(slackHeadSubline(conn("error").connection, tpl, fmt)).toBe("Demo Stay · 2026.11.28\u00a0연결");
  });
  it("앞에 「·」가 남지 않는다 — 이름이 없으면 날짜만", () => {
    expect(slackHeadSubline(conn("connected", null).connection, tpl, fmt)).toBe("2026.11.28\u00a0연결");
  });
  it("날짜 부분만 줄바꿈 없는 공백으로 묶는다 — 넘치면 날짜가 통째로 다음 줄로, 이름은 묶지 않는다", () => {
    const line = slackHeadSubline(conn("connected", "Long Team Name").connection, "Connected {date}", fmt) ?? "";
    expect(line).toBe("Long Team Name · Connected\u00a02026.11.28");
    expect(line.startsWith("Long Team Name ")).toBe(true);
  });
  it("연결 안 됨 · 못 읽음 · 둘 다 없음은 null", () => {
    expect(slackHeadSubline(conn("disconnected").connection, tpl, fmt)).toBeNull();
    expect(slackHeadSubline(null, tpl, fmt)).toBeNull();
    expect(slackHeadSubline(conn("connected", null, null).connection, tpl, fmt)).toBeNull();
  });
});

describe("backupTargets — 예비 웹훅 URL 자리", () => {
  it("업무일지 기능을 켰으면 업무일지 · 운영 알림", () => {
    expect(backupTargets({ dailyReportOn: true, savedTargets: [] })).toEqual(["daily_report", "ops_alert"]);
  });
  it("업무일지 기능이 꺼졌으면 운영 알림만", () => {
    expect(backupTargets({ dailyReportOn: false, savedTargets: [] })).toEqual(["ops_alert"]);
  });
  it("꺼졌어도 이미 저장한 업무일지 URL 이 있으면 남긴다(지울 수 있게)", () => {
    expect(backupTargets({ dailyReportOn: false, savedTargets: ["daily_report"] })).toEqual(["daily_report", "ops_alert"]);
  });
});

describe("slackBrokenNotice — 끊김 안내 한 문단", () => {
  const copy = { appRemovedAll: "ALL", appRemovedSome: "SOME", slackDisconnectBackup: "BACKUP" };
  it("예비 웹훅이 없으면 모든 알림 중지 문장", () => {
    expect(slackBrokenNotice(copy, false)).toBe("ALL");
  });
  it("예비 웹훅이 있으면 이 Slack 으로 보내는 알림만 중지 + 예비 웹훅 문장", () => {
    expect(slackBrokenNotice(copy, true)).toBe("SOME BACKUP");
  });
});

describe("slackReportRowTone — 리포트 채널 줄의 상태 낱말", () => {
  const view = (status: string, targets: Array<{ target: string; channelId: string | null }> = [], webhooks: Array<{ target: string; last4: string | null }> = []) => ({
    connection: { status },
    targets: targets.map((t) => ({ ...t, enabled: true, status: "ok" })),
    webhooks,
  });
  it("끊김이어도 채널 · 예비 웹훅이 모두 없는 자리는 「보내지 않음」", () => {
    expect(slackReportRowTone(view("needs_reconnect"), "ops_alert")).toBe("not_sending");
    expect(slackReportRowTone(view("error", [{ target: "ops_alert", channelId: null }]), "ops_alert")).toBe("not_sending");
  });
  it("끊김 + 채널이 있는 자리는 그대로 reconnect(머리가 이미 말함)", () => {
    expect(slackReportRowTone(view("needs_reconnect", [{ target: "ops_alert", channelId: "C1" }]), "ops_alert")).toBe("reconnect");
  });
  it("끊김 + 꺼 둔 채널만 있는 자리는 「보내지 않음」", () => {
    const v = { connection: { status: "needs_reconnect" }, targets: [{ target: "ops_alert", channelId: "C1", enabled: false, status: "ok" }], webhooks: [] };
    expect(slackReportRowTone(v, "ops_alert")).toBe("not_sending");
  });
  it("끊김 + 예비 웹훅만 있는 자리도 reconnect", () => {
    expect(slackReportRowTone(view("needs_reconnect", [], [{ target: "ops_alert", last4: "abcd" }]), "ops_alert")).toBe("reconnect");
  });
  it("연결됨이면 기존 규칙 그대로", () => {
    expect(slackReportRowTone(view("connected"), "ops_alert")).toBe("not_sending");
    expect(slackReportRowTone(view("connected", [{ target: "ops_alert", channelId: "C1" }]), "ops_alert")).toBe("connected");
  });
});

describe("slackHasActiveBackup — 끊겨도 예비 웹훅으로 계속 가는 자리가 있나", () => {
  const wh = (...pairs: Array<[string, string | null]>) => pairs.map(([target, last4]) => ({ target, last4 }));
  it("운영 알림 예비 URL 이 있으면 참", () => {
    expect(slackHasActiveBackup({ webhooks: wh(["ops_alert", "abcd"]), dailyReportOn: false })).toBe(true);
  });
  it("업무일지 예비 URL 은 업무일지 기능이 켜졌을 때만 참", () => {
    expect(slackHasActiveBackup({ webhooks: wh(["daily_report", "abcd"]), dailyReportOn: true })).toBe(true);
    expect(slackHasActiveBackup({ webhooks: wh(["daily_report", "abcd"]), dailyReportOn: false })).toBe(false);
  });
  it("끝자리가 없거나 예비 웹훅 자리가 아니면 거짓", () => {
    expect(slackHasActiveBackup({ webhooks: wh(["ops_alert", null], ["automation.x", "abcd"]), dailyReportOn: true })).toBe(false);
    expect(slackHasActiveBackup({ webhooks: [], dailyReportOn: true })).toBe(false);
  });
});
