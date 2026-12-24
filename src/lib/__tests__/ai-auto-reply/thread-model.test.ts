/** 대화 화면의 AI 대기 답 판정 — 숨김 · 다시 읽기 · 남은 시간 · 목록 표시. docs/product/51d §6. */
import { describe, expect, it } from "vitest";
import { allLikeMonday } from "@/components/admin/ai-auto-reply/auto-reply-view";
import { awaitsReply, splitAt, timeLeft, visibleAutoReply, waitingModes } from "@/components/guest-messages/auto-reply-thread-model";
import type { ConversationAutoReply } from "@/lib/ai/auto-reply-types";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 15, 3, minute)).toISOString();
const line = (id: string, direction: "guest" | "host" | "internal", minute: number, kind: string | null = null) => ({ id, direction, sentAt: at(minute), outbox: kind ? { kind } : null });
const reply = (patch: Partial<ConversationAutoReply> = {}): ConversationAutoReply => ({
  id: "r1", evidence: [], topicName: "", guestMessageId: "g1", mode: "auto", status: "waiting", topicKey: "wifi", body: "x", bodyLang: "en", sendAt: at(20), createdAt: at(2), ...patch,
});

describe("visibleAutoReply", () => {
  const guest = line("g1", "guest", 0);
  it("기다리는 답을 보여 준다 — 내부 메모 · 자동 안내가 뒤에 있어도", () => {
    expect(visibleAutoReply([reply()], [guest])?.id).toBe("r1");
    expect(visibleAutoReply([reply()], [guest, line("n", "internal", 3), line("a", "host", 4, "auto")])?.id).toBe("r1");
  });
  it("직원 답 · 새 고객 글이 뒤에 있으면 숨긴다", () => {
    expect(visibleAutoReply([reply()], [guest, line("h", "host", 3, "reply")])).toBeNull();
    expect(visibleAutoReply([reply()], [guest, line("h", "host", 3)])).toBeNull();
    expect(visibleAutoReply([reply()], [guest, line("g2", "guest", 3)])).toBeNull();
  });
  it("보내는 중인 답은 주지 않는다 — 대화에 말풍선이 이미 있다", () => {
    expect(visibleAutoReply([reply({ status: "queued" }), reply({ status: "uncertain" })], [guest])).toBeNull();
  });
  it("고객 글이 화면에 없으면(오래된 대화) 만든 시각으로 본다", () => {
    expect(visibleAutoReply([reply()], [line("old", "guest", 1)])?.id).toBe("r1");
    expect(visibleAutoReply([reply()], [line("new", "guest", 5)])).toBeNull();
  });
});

it("awaitsReply — 마지막이 고객 글일 때만(메모 · 자동 안내는 건너뛴다)", () => {
  expect(awaitsReply([])).toBe(false);
  expect(awaitsReply([line("g", "guest", 0), line("n", "internal", 1), line("a", "host", 2, "auto")])).toBe(true);
  expect(awaitsReply([line("g", "guest", 0), line("h", "host", 1, "reply")])).toBe(false);
});

it("남은 시간 — 분 · 시간 · 곧", () => {
  const { ko, en } = { ko: aiAutoReplyDictionary.ko.thread, en: aiAutoReplyDictionary.en.thread };
  const now = new Date(at(0));
  expect(timeLeft(at(12), now, ko)).toBe("12분");
  expect(timeLeft(new Date(Date.parse(at(0)) + 30_000).toISOString(), now, ko)).toBe("1분");
  expect(timeLeft(at(60), now, ko)).toBe("1시간");
  expect(timeLeft(at(65), now, en)).toBe("1 hr 5 min");
  for (const past of [at(0), null, "bad"]) expect(timeLeft(past, now, ko)).toBeNull();
});

it("세 언어 모두 굵게 그릴 자리가 있다", () => {
  for (const { thread } of Object.values(aiAutoReplyDictionary)) {
    expect(thread.sendsIn).toContain("{time}");
    expect(thread.confirmLine).toContain("{strong}");
    expect(splitAt(thread.sendsIn, "{time}").join("")).not.toContain("{");
  }
});

it("목록 표시 — 더 급한 표시 · 그 뒤 새 글 · 답이 있으면 붙이지 않는다", () => {
  const waiting = [{ conversationId: "c1", guestSentAt: at(0), mode: "auto" as const }];
  const row = { id: "c1", lastGuestAt: at(0), lastReplyAt: null, outboxAlert: null };
  expect(waitingModes(waiting, [row]).get("c1")).toBe("auto");
  expect(waitingModes(waiting, [{ ...row, outboxAlert: "failed" }]).size).toBe(0);
  expect(waitingModes(waiting, [{ ...row, lastGuestAt: at(1) }]).size).toBe(0);
  expect(waitingModes(waiting, [{ ...row, lastReplyAt: at(1) }]).size).toBe(0);
  expect(waitingModes(waiting, [{ ...row, id: "c2" }]).size).toBe(0);
});

it("월요일과 같게 — 일곱 요일이 모두 월요일 값", () => {
  const off = { kind: "off" as const };
  const mon = { kind: "range" as const, from: "20:00", to: "08:00" };
  const next = allLikeMonday({ mode: "weekly", days: { mon, tue: off, wed: off, thu: off, fri: off, sat: off, sun: off } });
  expect(next.mode === "weekly" && Object.values(next.days).every((day) => day === mon)).toBe(true);
});
