import { describe, expect, it } from "vitest";

import { addCancelHref, addFlowScreen, addFlowStart, addView, addViewService, keptSlackSetup, keptWebhookConfig, pcSelectedService } from "@/lib/integrations/add-entry";

const BASE = "/admin/settings/integrations";

describe("PC 「채널 추가」 주소 → 오른쪽 화면(addView)", () => {
  it("웹훅 목록에서 연 추가는 웹훅 2단계 흐름", () => {
    expect(addView({ service: "webhook", canManage: true, settingsLoaded: true })).toBe("webhook");
  });
  it("한도 · 못 읽음은 여기서 보지 않는다 — 새로 고침에 막혀도 열린 흐름(서명 키 · 초안)을 내리지 않고, 까닭은 흐름이 처음 열릴 때만(addFlowStart)", () => {
    // 같은 주소면 판정 결과가 같아야 오른쪽 패널 key 가 바뀌지 않는다.
    expect(addView({ service: "webhook", canManage: true, settingsLoaded: true })).toBe(addView({ service: "webhook", canManage: true, settingsLoaded: true }));
    expect(addFlowStart({ hasWebhook: true, webhookOpens: false, webhookDirect: true })).toBe("webhook-blocked");
  });
  it("채널 설정을 못 읽어도(새로 고침 · 처음) 웹훅 흐름은 유지 — 흐름이 마지막 설정을 쓰거나 까닭을 보인다", () => {
    expect(addView({ service: "webhook", canManage: true, settingsLoaded: false })).toBe("webhook");
  });
  it("Slack 2단계도 채널 설정을 못 읽어도 유지 — chooseSlackChannel 뒤 router.refresh() 한 번 실패로 흐름이 내려가 만든 자리를 지우지 않게", () => {
    expect(addView({ service: "slack", canManage: true, settingsLoaded: false })).toBe("slack");
    expect(addView({ service: "slack", canManage: true, settingsLoaded: false })).toBe(addView({ service: "slack", canManage: true, settingsLoaded: true }));
  });
  it("서비스 선택(옛 주소)은 채널 설정이 없으면 열지 않는다", () => {
    expect(addView({ service: undefined, canManage: true, settingsLoaded: false })).toBeNull();
  });
  it("권한이 없으면 웹훅 주소는 웹훅 목록(정말 권한이 없어졌으면 흐름이 내려가도 된다)", () => {
    expect(addView({ service: "webhook", canManage: false, settingsLoaded: true })).toBe("webhook-list");
  });
  it("Slack 안에서 연 추가는 Slack 2단계, 서비스 없음은 옛 3단계", () => {
    expect(addView({ service: "slack", canManage: true, settingsLoaded: true })).toBe("slack");
    expect(addView({ service: undefined, canManage: true, settingsLoaded: true })).toBe("service");
  });
  it("보기 권한만이면 Slack 추가 주소는 Slack 상세(빈 오른쪽 칸이 아니게), 서비스 선택은 열지 않는다", () => {
    expect(addView({ service: "slack", canManage: false, settingsLoaded: true })).toBe("slack-hub");
    expect(addView({ service: "slack", canManage: false, settingsLoaded: false })).toBe("slack-hub");
    expect(addView({ service: undefined, canManage: false, settingsLoaded: true })).toBeNull();
  });
});

describe("PC 왼쪽 목록 칠하기", () => {
  const none = { webhookOpen: false, slackChannelOpen: false, view: null, selected: null } as const;
  it("웹훅 추가는 막혀도 웹훅 줄(Slack 을 칠하지 않는다)", () => {
    expect(addViewService("webhook")).toBe("webhook");
    expect(addViewService("webhook-list")).toBe("webhook");
    expect(pcSelectedService({ ...none, view: "webhook-list" })).toBe("webhook");
  });
  it("Slack 추가는 Slack 줄, 서비스 선택(옛 주소)은 아무 줄도 아니다", () => {
    expect(pcSelectedService({ ...none, view: "slack" })).toBe("slack");
    expect(addViewService("slack-hub")).toBe("slack");
    expect(pcSelectedService({ ...none, view: "slack-hub" })).toBe("slack");
    expect(pcSelectedService({ ...none, view: "service" })).toBeNull();
  });
  it("웹훅 상세 · 목록 → 웹훅, Slack 채널 → Slack, 그 밖엔 고른 서비스", () => {
    expect(pcSelectedService({ ...none, webhookOpen: true })).toBe("webhook");
    expect(pcSelectedService({ ...none, slackChannelOpen: true })).toBe("slack");
    expect(pcSelectedService({ ...none, selected: "beds24" })).toBe("beds24");
    expect(pcSelectedService(none)).toBeNull();
  });
});

describe("첫 단계 「취소」 갈 곳", () => {
  it("Slack 2단계 → Slack 화면, 웹훅 2단계 → 웹훅 목록", () => {
    expect(addCancelHref(BASE, "slack")).toBe(`${BASE}?item=slack`);
    expect(addCancelHref(BASE, "webhook")).toBe(`${BASE}?item=webhooks`);
  });
  it("서비스 선택(옛 3단계)에는 「취소」가 없다", () => {
    expect(addCancelHref(BASE, "service")).toBeUndefined();
  });
});

describe("「채널 추가」 흐름의 첫 화면(addFlowStart)", () => {
  const open = { hasWebhook: true, webhookOpens: true };
  it("웹훅 목록 안에서 열면 웹훅 2단계, 막혔으면 까닭 화면", () => {
    expect(addFlowStart({ ...open, webhookDirect: true })).toBe("webhook-direct");
    expect(addFlowStart({ ...open, webhookOpens: false, webhookDirect: true })).toBe("webhook-blocked");
    expect(addFlowStart({ hasWebhook: false, webhookOpens: false, webhookDirect: true })).toBe("webhook-blocked");
  });
  it("Slack 화면 안에서 열면 Slack 2단계(웹훅 설정이 없어도)", () => {
    expect(addFlowStart({ hasWebhook: false, webhookOpens: false, slackDirect: true })).toBe("slack-direct");
    expect(addFlowStart({ hasWebhook: false, webhookOpens: false, slackDirect: true, slackLoaded: true })).toBe("slack-direct");
  });
  it("Slack 2단계를 여는 순간 채널 설정을 못 읽었으면 까닭 화면(웹훅 막힘과 같은 규칙)", () => {
    expect(addFlowStart({ hasWebhook: true, webhookOpens: true, slackDirect: true, slackLoaded: false })).toBe("slack-blocked");
    expect(addFlowScreen({ start: "slack-blocked", service: null, hasWebhook: true })).toBe("slack-blocked");
  });
  it("웹훅 설정이 없으면 Slack 길만", () => {
    expect(addFlowStart({ hasWebhook: false, webhookOpens: false })).toBe("slack");
  });
  it("옛 주소: 서비스 없음은 서비스 선택", () => {
    expect(addFlowStart(open)).toBe("service");
    expect(addFlowStart({ ...open, webhookOpens: false })).toBe("service");
  });
});

describe("열린 흐름은 새로 고침에 내려가지 않는다", () => {
  it("웹훅 설정이 새로 고침에서 비어도 마지막으로 읽은 설정을 쓴다", () => {
    const first = { id: "first" };
    const second = { id: "second" };
    expect(keptWebhookConfig(undefined, first)).toBe(first);
    expect(keptWebhookConfig(first, undefined)).toBe(first);
    expect(keptWebhookConfig(first, second)).toBe(second);
  });
  it("웹훅 추가 중(웹훅 2단계 · 서비스 선택에서 고른 웹훅 길) Slack 화면으로 떨어지지 않는다", () => {
    let kept = keptWebhookConfig(undefined, { id: "cfg" });
    kept = keptWebhookConfig(kept, undefined);
    expect(addFlowScreen({ start: "webhook-direct", service: null, hasWebhook: Boolean(kept) })).toBe("webhook-direct");
    expect(addFlowScreen({ start: "service", service: "webhook", hasWebhook: Boolean(kept) })).toBe("webhook");
  });
  it("새로 고침이 웹훅을 못 읽어(failed · 빈 목록) 와도 앞의 설정을 쓴다 — 켜 둔 받을 알림이 0 으로 보이지 않게", () => {
    const first = { id: "first", failed: false, hooks: [{ id: "h" }] };
    const broken = { id: "broken", failed: true, hooks: [] };
    expect(keptWebhookConfig(first, broken)).toBe(first);
    // 처음부터 못 읽었으면(앞의 설정도 실패) 새 값으로 — 다시 읽기에 성공하면 그 값.
    expect(keptWebhookConfig({ ...broken, id: "b0" }, broken)).toBe(broken);
    expect(keptWebhookConfig(broken, first)).toBe(first);
  });
  it("Slack 흐름: 채널 설정을 못 읽은 새로 고침에서는 앞의 자리 · 묶음 · 알림 이름을 쓴다", () => {
    const first = { bundles: ["ops"] };
    const empty = { bundles: [] };
    expect(keptSlackSetup(undefined, first, true)).toBe(first);
    expect(keptSlackSetup(first, empty, false)).toBe(first);
    expect(keptSlackSetup(first, empty, true)).toBe(empty);
    expect(keptSlackSetup(undefined, empty, false)).toBe(empty);
  });
  it("웹훅 설정을 한 번도 못 읽었으면 Slack 길만", () => {
    expect(addFlowScreen({ start: "slack", service: "slack", hasWebhook: false })).toBe("slack");
  });
  it("Slack 2단계 · 막힘 · 서비스 선택은 그대로", () => {
    expect(addFlowScreen({ start: "slack-direct", service: null, hasWebhook: false })).toBe("slack-direct");
    expect(addFlowScreen({ start: "webhook-blocked", service: null, hasWebhook: true })).toBe("webhook-blocked");
    expect(addFlowScreen({ start: "service", service: null, hasWebhook: true })).toBe("service");
    expect(addFlowScreen({ start: "service", service: "slack", hasWebhook: true })).toBe("slack");
  });
});
