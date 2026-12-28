import { describe, expect, it } from "vitest";

import { webhookBlockedNoteShown, webhookListAdd, webhookPathOpens } from "@/components/integrations/webhook-display";

const base = { canManage: true, count: 0, limit: 5, failed: false, settingsLoaded: true };

describe("웹훅 목록의 「웹훅 추가」", () => {
  it("바꿀 권한이 없으면 숨긴다(막힘 사유도 내지 않는다)", () => {
    expect(webhookListAdd({ ...base, canManage: false })).toBe("hidden");
    expect(webhookListAdd({ ...base, canManage: false, failed: true })).toBe("hidden");
  });

  it("빈 회사(0개)도 권한이 있으면 연다", () => {
    expect(webhookListAdd(base)).toBe("open");
  });

  it("한도에 닿으면 limit", () => {
    expect(webhookListAdd({ ...base, count: 5 })).toBe("limit");
  });

  it("웹훅이나 채널 설정을 못 읽었으면 load_failed — 몇 개인지 모르면 받지 않는다", () => {
    expect(webhookListAdd({ ...base, failed: true })).toBe("load_failed");
    expect(webhookListAdd({ ...base, settingsLoaded: false })).toBe("load_failed");
  });
});

describe("웹훅 길이 열리는지(webhookPathOpens)", () => {
  const hook = (status: "draft" | "active" | "paused" | "paused_auto") => ({ status });
  it("설정이 없으면(채널 설정 못 읽음) 열지 않는다", () => {
    expect(webhookPathOpens(undefined)).toBe(false);
  });
  it("빈 회사는 연다", () => {
    expect(webhookPathOpens({ hooks: [], limit: 5, failed: false })).toBe(true);
  });
  it("초안은 한도에 세지 않는다", () => {
    expect(webhookPathOpens({ hooks: [...Array(4)].map(() => hook("active")).concat([hook("draft")]), limit: 5, failed: false })).toBe(true);
  });
  it("멈춘 웹훅도 세어 한도에 닿으면 막는다", () => {
    expect(webhookPathOpens({ hooks: [hook("active"), hook("paused"), hook("paused_auto"), hook("active"), hook("active")], limit: 5, failed: false })).toBe(false);
  });
  it("웹훅을 못 읽었으면 막는다", () => {
    expect(webhookPathOpens({ hooks: [], limit: 5, failed: true })).toBe(false);
  });
});

describe("막힘 까닭 줄(id=itg-webhook-blocked)이 그려지는지(webhookBlockedNoteShown)", () => {
  it("막혔고 못 읽었거나 까닭 글이 있으면 그린다", () => {
    expect(webhookBlockedNoteShown({ add: "blocked", failed: true, blockedText: null })).toBe(true);
    expect(webhookBlockedNoteShown({ add: "blocked", failed: false, blockedText: "한도" })).toBe(true);
  });
  it("막히지 않았거나 까닭 글이 없으면 그리지 않는다 — 없는 id 를 aria-describedby 로 가리키지 않게", () => {
    expect(webhookBlockedNoteShown({ add: "blocked", failed: false, blockedText: null })).toBe(false);
    expect(webhookBlockedNoteShown({ add: "blocked", failed: false, blockedText: "" })).toBe(false);
    expect(webhookBlockedNoteShown({ add: "open", failed: true, blockedText: null })).toBe(false);
    expect(webhookBlockedNoteShown({ add: "hidden", failed: false, blockedText: "x" })).toBe(false);
  });
});
