import { describe, expect, it } from "vitest";

import { isReportSlot, slackHubFocusTarget, slackReportSlots, slackSubViewFallsBack } from "@/lib/integrations/report-slots";

const ALL = ["daily_report", "automation.cleaning", "automation.daily_report", "ops_alert"];

describe("slackReportSlots", () => {
  it("빈 회사(알림 채널 없음) — 운영 알림 포함 전부 리포트, 순서 유지", () => {
    expect(slackReportSlots({ targets: ALL, channelRefs: [], dailyReportOn: true })).toEqual(ALL);
  });

  it("알림 채널 줄이 쓰는 자리는 리포트에서 빠진다(두 쪽에 같이 나오지 않음)", () => {
    const out = slackReportSlots({ targets: [...ALL, "automation.ch_c123"], channelRefs: ["ops_alert", "automation.ch_c123"], dailyReportOn: true });
    expect(out).toEqual(["daily_report", "automation.cleaning", "automation.daily_report"]);
  });

  it("업무일지 기능이 꺼지면 업무일지 줄만 숨긴다", () => {
    expect(slackReportSlots({ targets: ALL, channelRefs: [], dailyReportOn: false })).toEqual(["automation.cleaning", "automation.daily_report", "ops_alert"]);
  });

  it("알림 채널을 못 읽어도 채널 전용 자리만 빼고 나머지는 남긴다", () => {
    const out = slackReportSlots({ targets: ["daily_report", "automation.ch_c1", "automation.cleaning", "ops_alert"], channelRefs: null, dailyReportOn: true });
    expect(out).toEqual(["daily_report", "automation.cleaning", "ops_alert"]);
  });

  it("지운 채널의 남은 채널 자리는 리포트에 뜨지 않는다(서버 listOrgAutomationChannels 와 같음)", () => {
    const out = slackReportSlots({ targets: ["automation.ch_c9", "ops_alert"], channelRefs: [], dailyReportOn: true });
    expect(out).toEqual(["ops_alert"]);
  });

  it("채널 전용 자리가 아닌 자리는 알림 채널 · 리포트 중 정확히 한 곳(읽기 성공 시)", () => {
    const targets = [...ALL, "automation.ch_c1", "automation.same_day"];
    const channelRefs = ["automation.ch_c1", "automation.same_day"];
    const report = slackReportSlots({ targets, channelRefs, dailyReportOn: true });
    for (const t of targets) expect(report.includes(t) !== channelRefs.includes(t)).toBe(true);
  });

  it("같은 자리가 두 번 와도 한 번만", () => {
    expect(slackReportSlots({ targets: ["ops_alert", "ops_alert"], channelRefs: [], dailyReportOn: true })).toEqual(["ops_alert"]);
  });
});

describe("isReportSlot", () => {
  it("리포트 자리만 연다", () => {
    expect(isReportSlot("ops_alert", ["ops_alert"])).toBe(true);
    expect(isReportSlot("automation.ch_c1", ["ops_alert"])).toBe(false);
    expect(isReportSlot(null, ["ops_alert"])).toBe(false);
  });
});

describe("slackHubFocusTarget", () => {
  const targets = ["daily_report", "automation.ch_c1", "automation.cleaning", "ops_alert"];
  const report = ["daily_report", "automation.cleaning", "ops_alert"];

  it("자동화는 리포트 자리 안의 첫 자동화 자리 — 알림 채널 줄(automation.ch_*)을 잡지 않는다", () => {
    expect(slackHubFocusTarget("automation", targets, report)).toBe("automation.cleaning");
  });

  it("리포트에 자동화 자리가 없으면 강조 없음", () => {
    expect(slackHubFocusTarget("automation", targets, ["ops_alert"])).toBeNull();
  });

  it("업무일지 · 운영 알림은 알림 채널 줄이어도 그 자리", () => {
    expect(slackHubFocusTarget("ops", targets, ["daily_report"])).toBe("ops_alert");
    expect(slackHubFocusTarget("daily", targets, report)).toBe("daily_report");
    expect(slackHubFocusTarget("daily", ["ops_alert"], ["ops_alert"])).toBeNull();
    expect(slackHubFocusTarget(null, targets, report)).toBeNull();
  });
});

describe("모바일 Slack 하위 화면을 열 수 없을 때(slackSubViewFallsBack)", () => {
  const base = { reportSlots: ["daily_report", "ops_alert"], canManage: true, slackFailed: false };
  it("모르는 리포트 자리 · 권한 없는 예비 웹훅은 Slack 상세로", () => {
    expect(slackSubViewFallsBack({ ...base, view: { kind: "report", slot: "automation.x" } })).toBe(true);
    expect(slackSubViewFallsBack({ ...base, canManage: false, view: { kind: "backup" } })).toBe(true);
  });
  it("열 수 있는 화면은 그대로", () => {
    expect(slackSubViewFallsBack({ ...base, view: { kind: "report", slot: "ops_alert" } })).toBe(false);
    expect(slackSubViewFallsBack({ ...base, view: { kind: "backup" } })).toBe(false);
    expect(slackSubViewFallsBack({ ...base, view: null })).toBe(false);
  });
  it("Slack 상태를 못 읽었으면(리포트 자리가 비어도) 옮기지 않는다 — 그 자리에서 「불러오지 못함」", () => {
    expect(slackSubViewFallsBack({ ...base, reportSlots: [], slackFailed: true, view: { kind: "report", slot: "ops_alert" } })).toBe(false);
  });
});
