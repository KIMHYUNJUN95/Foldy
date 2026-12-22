import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  appendYuraPage,
  createYuraLineBuffer,
  groupYuraConversations,
  mergeYuraMessages,
  parseYuraStreamLine,
  reduceYuraStream,
  splitYuraSnippet,
  upsertYuraConversation,
  yuraBlockLocksComposer,
  yuraBlockReason,
  yuraEvidenceHref,
  yuraEvidenceKind,
  yuraToolName,
  YURA_STREAM_IDLE,
  type YuraStreamView,
} from "@/components/ai/yura-chat/yura-chat-model";
import {
  YURA_CHAT_BLOCK_REASONS,
  YURA_CHAT_EVIDENCE_KINDS,
  YURA_CHAT_TOOL_NAMES,
  yuraChatDictionary,
  yuraChatLocale,
} from "@/lib/yura-chat-i18n";
import type { YuraConversation, YuraMessage } from "@/lib/ai-yura/chat/chat-model";

const conversation = (id: string, patch: Partial<YuraConversation> = {}): YuraConversation => ({
  archivedAt: null,
  createdAt: "2026-12-01T00:00:00Z",
  favoritedAt: null,
  id,
  lastMessageAt: "2026-12-01T00:00:00Z",
  title: id,
  ...patch,
});

const message = (id: string, seq: number, role: YuraMessage["role"] = "user"): YuraMessage => ({
  content: id,
  context: null,
  createdAt: "2026-12-01T00:00:00Z",
  evidence: [],
  id,
  role,
  seq,
});

describe("답이 흘러오는 줄 읽기", () => {
  it("줄이 조각나서 와도 한 줄씩 돌려주고, 남은 것은 flush 로 낸다", () => {
    const buffer = createYuraLineBuffer();
    expect(buffer.push('{"type":"sta')).toEqual([]);
    expect(buffer.push('rt"}\n{"type":"delta","text":"안')).toEqual(['{"type":"start"}']);
    expect(buffer.push('녕"}\n')).toEqual(['{"type":"delta","text":"안녕"}']);
    buffer.push('{"type":"discard"}');
    expect(buffer.flush()).toEqual(['{"type":"discard"}']);
    expect(buffer.flush()).toEqual([]);
  });

  it("모르는 줄 · 깨진 줄 · 모양이 틀린 줄은 버린다", () => {
    expect(parseYuraStreamLine("")).toBeNull();
    expect(parseYuraStreamLine("{oops")).toBeNull();
    expect(parseYuraStreamLine('"text"')).toBeNull();
    expect(parseYuraStreamLine('{"type":"later"}')).toBeNull();
    expect(parseYuraStreamLine('{"type":"delta"}')).toBeNull();
    expect(parseYuraStreamLine('{"type":"tool","name":3}')).toBeNull();
    expect(parseYuraStreamLine('{"type":"done","conversationId":"c"}')).toBeNull();
  });

  it("사건마다 읽는다 — error 는 이유가 없으면 failed, done 은 근거 · grounded 를 채운다", () => {
    expect(parseYuraStreamLine('{"type":"start"}')).toEqual({ type: "start" });
    expect(parseYuraStreamLine('{"type":"tool","name":"reservations"}')).toEqual({ name: "reservations", type: "tool" });
    expect(parseYuraStreamLine('{"type":"error"}')).toEqual({ error: "failed", type: "error" });
    expect(parseYuraStreamLine('{"type":"error","error":"cap_reached"}')).toEqual({ error: "cap_reached", type: "error" });
    const done = parseYuraStreamLine(
      JSON.stringify({
        assistantMessage: { ...message("a", 2, "assistant"), evidence: undefined },
        conversationId: "c1",
        created: true,
        type: "done",
        userMessage: message("u", 1),
      }),
    );
    expect(done).toMatchObject({ conversationId: "c1", created: true, grounded: true, type: "done" });
    expect(done?.type === "done" ? done.assistantMessage.evidence : null).toEqual([]);
  });

  it("화면 상태 — 기다림 → 도구 → 글자 → 버리기 → 끝", () => {
    let view: YuraStreamView = YURA_STREAM_IDLE;
    view = reduceYuraStream(view, { type: "start" });
    expect(view).toEqual({ phase: "waiting", text: "", tool: null });
    view = reduceYuraStream(view, { name: "reservations", type: "tool" });
    expect(view).toEqual({ phase: "waiting", text: "", tool: "reservations" });
    view = reduceYuraStream(view, { text: "오늘 ", type: "delta" });
    view = reduceYuraStream(view, { text: "3건", type: "delta" });
    expect(view).toEqual({ phase: "streaming", text: "오늘 3건", tool: null });
    // 글자가 온 뒤의 도구 — 글자는 남기고 무엇을 하는지만 알린다.
    expect(reduceYuraStream(view, { name: "cleaning", type: "tool" })).toEqual({ phase: "streaming", text: "오늘 3건", tool: "cleaning" });
    // 서버가 버리라고 하면 흘린 글자를 지운다.
    expect(reduceYuraStream(view, { type: "discard" })).toEqual({ phase: "waiting", text: "", tool: null });
    expect(reduceYuraStream(view, { error: "failed", type: "error" })).toBe(YURA_STREAM_IDLE);
  });
});

describe("근거 칩이 여는 주소", () => {
  it("자기 화면 쪽 주소만 연다 — 대시보드 칩은 /admin, 모바일 칩은 /mobile, 서로 넘지 않는다", () => {
    const admin = { href: "/admin/calendar", kind: "reservations", label: "12월" };
    const mobile = { href: "/mobile/calendar", kind: "reservations", label: "12월" };
    expect(yuraEvidenceHref("admin", admin)).toBe("/admin/calendar");
    expect(yuraEvidenceHref("mobile", admin)).toBeNull();
    expect(yuraEvidenceHref("mobile", mobile)).toBe("/mobile/calendar");
    expect(yuraEvidenceHref("admin", mobile)).toBeNull();
  });

  it("밖으로 나가는 주소 · 비슷한 이름의 길 · 주소 없는 근거는 눌리지 않는다", () => {
    expect(yuraEvidenceHref("admin", { href: "https://example.com/admin", kind: "x", label: "x" })).toBeNull();
    expect(yuraEvidenceHref("admin", { href: "//example.com/admin", kind: "x", label: "x" })).toBeNull();
    expect(yuraEvidenceHref("admin", { href: "/administrator", kind: "x", label: "x" })).toBeNull();
    expect(yuraEvidenceHref("admin", { id: "kb-1", kind: "kb_article" })).toBeNull();
  });

  it("조건은 이름 순서로 붙인다", () => {
    expect(yuraEvidenceHref("admin", { href: "/admin/sales", kind: "sales", label: "매출", params: { to: "2026-12-31", from: "2026-12-01" } })).toBe(
      "/admin/sales?from=2026-12-01&to=2026-12-31",
    );
  });
});

describe("목록 다루기", () => {
  it("즐겨찾기를 위로 나눈다", () => {
    const groups = groupYuraConversations([conversation("a"), conversation("b", { favoritedAt: "2026-12-02T00:00:00Z" }), conversation("c")]);
    expect(groups.favorites.map((item) => item.id)).toEqual(["b"]);
    expect(groups.recent.map((item) => item.id)).toEqual(["a", "c"]);
  });

  it("있는 줄은 바꾸고 없는 줄은 넣는다 · 다음 쪽은 겹치는 줄 없이 붙인다", () => {
    const items = [conversation("a"), conversation("b")];
    expect(upsertYuraConversation(items, conversation("b", { title: "새 이름" })).map((item) => item.title)).toEqual(["a", "새 이름"]);
    const added = upsertYuraConversation(items, conversation("z"));
    expect(added).toHaveLength(3);
    expect(added.some((item) => item.id === "z")).toBe(true);
    expect(appendYuraPage(items, [conversation("b"), conversation("c")]).map((item) => item.id)).toEqual(["a", "b", "c"]);
  });

  it("메시지는 겹치지 않게 합치고 순서대로 놓는다", () => {
    const merged = mergeYuraMessages([message("m3", 3), message("m4", 4)], [message("m1", 1), message("m3", 3)]);
    expect(merged.map((item) => item.id)).toEqual(["m1", "m3", "m4"]);
  });

  it("찾은 글자 앞 · 찾은 글자 · 뒤로 나눈다(대소문자 무시)", () => {
    expect(splitYuraSnippet("Late Check-out 문의", "check")).toEqual(["Late ", "Check", "-out 문의"]);
    expect(splitYuraSnippet("없는 말", "check")).toEqual(["없는 말", "", ""]);
    expect(splitYuraSnippet("그대로", "  ")).toEqual(["그대로", "", ""]);
  });
});

describe("이유 · 종류 좁히기", () => {
  it("모르는 이유는 failed, 모르는 근거 · 도구는 other", () => {
    expect(yuraBlockReason("cap_reached")).toBe("cap_reached");
    expect(yuraBlockReason("brand_new_reason")).toBe("failed");
    expect(yuraBlockReason(undefined)).toBe("failed");
    expect(yuraEvidenceKind("brand_new_kind")).toBe("other");
    expect(yuraToolName("brand_new_tool")).toBe("other");
    expect(yuraToolName(7)).toBe("other");
  });

  it("다시 물어도 되는 이유는 입력 칸을 잠그지 않는다", () => {
    expect(yuraBlockLocksComposer("failed")).toBe(false);
    expect(yuraBlockLocksComposer("ai_off")).toBe(true);
  });
});

describe("문구 — ko · ja · en", () => {
  const locales = ["ko", "ja", "en"] as const;
  const paths = (value: unknown, prefix = ""): string[] =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.entries(value).flatMap(([key, child]) => paths(child, prefix ? `${prefix}.${key}` : key))
      : [prefix];
  const leaves = (value: unknown): unknown[] =>
    value && typeof value === "object" ? Object.values(value).flatMap((child) => leaves(child)) : [value];

  it("세 언어의 열쇠가 똑같다", () => {
    const ko = paths(yuraChatDictionary.ko).sort();
    expect(paths(yuraChatDictionary.ja).sort()).toEqual(ko);
    expect(paths(yuraChatDictionary.en).sort()).toEqual(ko);
  });

  it("모든 값이 빈 글이 아닌 문자열이다(함수 없음 — 클라이언트로 통째로 넘어간다)", () => {
    for (const locale of locales) {
      for (const value of leaves(yuraChatDictionary[locale])) {
        expect(typeof value).toBe("string");
        expect((value as string).trim()).not.toBe("");
      }
    }
  });

  it("막힌 이유 · 근거 종류 · 도구마다 세 언어 문구가 있다", () => {
    for (const locale of locales) {
      const t = yuraChatDictionary[locale];
      for (const reason of YURA_CHAT_BLOCK_REASONS) expect(t.block[reason], `${locale} block.${reason}`).toBeTruthy();
      for (const kind of [...YURA_CHAT_EVIDENCE_KINDS, "other"] as const) expect(t.evidence[kind], `${locale} evidence.${kind}`).toBeTruthy();
      for (const name of [...YURA_CHAT_TOOL_NAMES, "other"] as const) expect(t.tool[name], `${locale} tool.${name}`).toBeTruthy();
      expect(t.suggestions).toHaveLength(yuraChatDictionary.ko.suggestions.length);
    }
  });

  it("이름이 들어갈 자리({name})가 세 언어 모두에 있다", () => {
    for (const locale of locales) {
      const t = yuraChatDictionary[locale];
      for (const text of [t.rowMenu, t.deleteBody, t.memoryFrom]) expect(text).toContain("{name}");
    }
  });

  it("모르는 언어는 한국어로", () => {
    expect(yuraChatLocale("ja")).toBe("ja");
    expect(yuraChatLocale("en-US")).toBe("en");
    expect(yuraChatLocale("fr")).toBe("ko");
    expect(yuraChatLocale(null)).toBe("ko");
  });
});

// ── 고치기 1차(2026-12-22) ────────────────────────────────────────────────
import {
  findYuraNewConversation,
  formatYuraWhen,
  reduceYuraSession,
  yuraFirstQuestionMatches,
  shiftYuraCursor,
  yuraSafe,
  yuraSearchNeedsLoad,
  YURA_SESSION_EMPTY,
  YURA_STREAM_WAITING,
  type YuraChatSession,
} from "@/components/ai/yura-chat/yura-chat-model";

describe("yuraSafe — 서버 액션이 던져도 결과 모양으로", () => {
  it("성공 · 실패 결과는 그대로 넘긴다", async () => {
    await expect(yuraSafe(Promise.resolve({ data: 1, ok: true as const }))).resolves.toEqual({ data: 1, ok: true });
    await expect(yuraSafe(Promise.resolve({ error: "not_found" as const, ok: false as const }))).resolves.toEqual({
      error: "not_found",
      ok: false,
    });
  });
  it("던지면(연결 끊김 · 배포 바뀜) failed 로 바꾼다", async () => {
    await expect(yuraSafe(Promise.reject(new Error("fetch failed")))).resolves.toEqual({ error: "failed", ok: false });
    await expect(
      yuraSafe(() => {
        throw new Error("sync");
      }),
    ).resolves.toEqual({ error: "failed", ok: false });
  });
});

describe("shiftYuraCursor — 화면에서 줄을 빼면 다음 시작 위치도 그만큼", () => {
  it("뺀 만큼 줄이고 0 아래로는 안 간다", () => {
    expect(shiftYuraCursor("50", 1)).toBe("49");
    expect(shiftYuraCursor("50", 0)).toBe("50");
    expect(shiftYuraCursor("1", 3)).toBe("0");
  });
  it("끝(null) · 숫자가 아닌 값은 그대로", () => {
    expect(shiftYuraCursor(null, 2)).toBeNull();
    expect(shiftYuraCursor("abc", 2)).toBe("abc");
  });
});

describe("yuraSearchNeedsLoad — 다듬은 검색어가 실제로 바뀔 때만 다시 찾는다", () => {
  it("빈칸만 더해지면 다시 찾지 않는다", () => {
    expect(yuraSearchNeedsLoad("청소", "청소 ")).toBe(false);
    expect(yuraSearchNeedsLoad(" 청소", "청소")).toBe(false);
  });
  it("말이 바뀌면 다시 찾고, 비우면 찾지 않는다", () => {
    expect(yuraSearchNeedsLoad("청소", "청소 배정")).toBe(true);
    expect(yuraSearchNeedsLoad("", "청")).toBe(true);
    expect(yuraSearchNeedsLoad("청소", "  ")).toBe(false);
  });
});

describe("findYuraNewConversation — 끝 줄을 못 받은 새 대화 찾기", () => {
  const row = (id: string, createdAt: string) => ({
    archivedAt: null,
    createdAt,
    favoritedAt: null,
    id,
    lastMessageAt: createdAt,
    title: id,
  });
  it("묻기 전에는 없었고 그 뒤에 생긴 대화 하나를 고른다", () => {
    const items = [row("new", "2026-12-22T03:00:05.000Z"), row("old", "2026-12-21T00:00:00.000Z")];
    expect(findYuraNewConversation(new Set(["old"]), items, Date.parse("2026-12-22T03:00:00.000Z"))?.id).toBe("new");
  });
  it("전부 알던 대화거나, 묻기 한참 전에 생긴 것이면 없다", () => {
    const items = [row("other", "2026-12-22T01:00:00.000Z"), row("old", "2026-12-21T00:00:00.000Z")];
    expect(findYuraNewConversation(new Set(["old"]), items, Date.parse("2026-12-22T03:00:00.000Z"))).toBeNull();
    expect(findYuraNewConversation(new Set(["old", "other"]), items, 0)).toBeNull();
  });
  it("둘 이상이면 고르지 않는다(다른 창에서 만든 대화일 수 있다)", () => {
    const items = [row("a", "2026-12-22T03:00:05.000Z"), row("b", "2026-12-22T03:00:06.000Z")];
    expect(findYuraNewConversation(new Set(), items, Date.parse("2026-12-22T03:00:00.000Z"))).toBeNull();
  });
});

describe("formatYuraWhen — 회사 시간대로 적는다(Y4b)", () => {
  it("오늘이면 0~23시로 적는다(24:05 가 아니라 00:05)", () => {
    // 도쿄 12-22 00:05 · 지금 도쿄 12-22 09:00
    const now = new Date("2026-12-22T00:00:00Z");
    expect(formatYuraWhen("2026-12-21T15:05:00Z", "ja", "Asia/Tokyo", now)).toBe("00:05");
    expect(formatYuraWhen("2026-12-21T15:05:00Z", "en", "Asia/Tokyo", now)).toBe("00:05");
  });

  it("시각은 보는 기기가 아니라 넘겨받은 시간대의 것", () => {
    const now = new Date("2026-12-22T00:00:00Z");
    // 같은 순간이 뉴욕에서는 12-21 10:05, 지금은 12-21 19:00 — 같은 날이라 시각.
    expect(formatYuraWhen("2026-12-21T15:05:00Z", "en", "America/New_York", now)).toBe("10:05");
  });

  it("「오늘」은 그 시간대의 날짜로 가른다", () => {
    // 도쿄 12-21 23:00 에 말했고 지금은 도쿄 12-22 01:00 — 도쿄로는 어제, UTC 로는 같은 날.
    const iso = "2026-12-21T14:00:00Z";
    const now = new Date("2026-12-21T16:00:00Z");
    expect(formatYuraWhen(iso, "en", "Asia/Tokyo", now)).toBe("12/21");
    expect(formatYuraWhen(iso, "en", "UTC", now)).toBe("14:00");
  });

  it("「올해」도 그 시간대의 해로 가른다", () => {
    // 도쿄 2026-01-01 01:00 = UTC 2025-12-31 16:00
    const iso = "2025-12-31T16:00:00Z";
    const now = new Date("2026-06-01T03:00:00Z");
    expect(formatYuraWhen(iso, "en", "Asia/Tokyo", now)).toBe("1/1");
    expect(formatYuraWhen(iso, "en", "UTC", now)).toBe("12/31/2025");
  });

  it("읽을 수 없는 시간대는 던지지 않고 UTC 로 적는다", () => {
    const now = new Date("2026-12-21T16:00:00Z");
    expect(formatYuraWhen("2026-12-21T14:00:00Z", "en", "Not/AZone", now)).toBe("14:00");
    expect(formatYuraWhen("2026-12-21T14:00:00Z", "en", "", now)).toBe("14:00");
  });
});

describe("reduceYuraSession — 화면을 옮겨도 남는 채팅 상태", () => {
  const open = (state: YuraChatSession = YURA_SESSION_EMPTY) => reduceYuraSession(state, { owner: "u1:o1", type: "open" });

  it("열고 닫아도 지금 대화 · 쓰던 글 · 목록 펼침은 남는다", () => {
    let state = open();
    state = reduceYuraSession(state, { id: "c1", type: "current" });
    state = reduceYuraSession(state, { text: "내일 청소", type: "draft" });
    state = reduceYuraSession(state, { open: true, type: "list" });
    state = reduceYuraSession(state, { type: "close" });
    expect(state).toMatchObject({ currentId: "c1", draft: "내일 청소", listOpen: true, open: false });
    expect(open(state)).toMatchObject({ currentId: "c1", draft: "내일 청소", listOpen: true, open: true });
  });

  it("다른 사람 · 다른 회사로 열면 전부 비운다", () => {
    let state = open();
    state = reduceYuraSession(state, { id: "c1", type: "current" });
    state = reduceYuraSession(state, { text: "남의 글", type: "draft" });
    expect(reduceYuraSession(state, { owner: "u2:o1", type: "open" })).toEqual({ ...YURA_SESSION_EMPTY, fresh: true, open: true, owner: "u2:o1" });
  });

  it("묻기: 시작 → 글자 → 끝(결과는 화면이 가져갈 때까지 남는다)", () => {
    let state = open();
    state = reduceYuraSession(state, { conversationId: null, question: "오늘 체크인", startedAt: 10, type: "askStart" });
    expect(state.ask).toMatchObject({ conversationId: null, outcome: null, question: "오늘 체크인", view: YURA_STREAM_WAITING });
    state = reduceYuraSession(state, { type: "askView", view: { phase: "streaming", text: "세 건", tool: null } });
    expect(state.ask?.view.text).toBe("세 건");
    state = reduceYuraSession(state, { outcome: { ok: false, reason: "network" }, type: "askEnd" });
    expect(state.ask?.outcome).toEqual({ ok: false, reason: "network" });
    expect(state.ask?.view).toEqual(YURA_STREAM_IDLE);
    expect(reduceYuraSession(state, { type: "askClear" }).ask).toBeNull();
  });

  it("묻는 중이 아니면 글자 · 끝 사건을 버린다", () => {
    const state = open();
    expect(reduceYuraSession(state, { type: "askView", view: YURA_STREAM_WAITING })).toBe(state);
    expect(reduceYuraSession(state, { outcome: { ok: false, reason: "failed" }, type: "askEnd" })).toBe(state);
  });

  it("실패한 질문은 입력 칸으로 — 그 사이 새로 쓴 글이 있으면 덮지 않는다", () => {
    const state = open();
    expect(reduceYuraSession(state, { question: "다시", type: "restoreDraft" }).draft).toBe("다시");
    const typed = reduceYuraSession(state, { text: "새 글", type: "draft" });
    expect(reduceYuraSession(typed, { question: "다시", type: "restoreDraft" }).draft).toBe("새 글");
  });
});

describe("문구 — 고치기 1차", () => {
  it("불러오는 중 문구는 말줄임표로 끝난다", () => {
    for (const locale of ["ko", "ja", "en"] as const) expect(yuraChatDictionary[locale].loading.endsWith("…")).toBe(true);
  });
  it("ko 는 「검색」 · 「삭제」 용어를 쓴다(51b §11)", () => {
    const ko = yuraChatDictionary.ko;
    expect(ko.searchPlaceholder).toBe("대화 검색");
    expect(ko.searchClear).toBe("검색어 지우기");
    expect(ko.searchEmpty).toBe("검색 결과가 없어요.");
    expect(ko.remove).toBe("삭제");
  });
});

describe("고치기 2차 — 사람 · 회사가 바뀌면 비우기, 방금 연 것만 초점", () => {
  const open = (owner: string, state: YuraChatSession = YURA_SESSION_EMPTY) => reduceYuraSession(state, { owner, type: "open" });

  it("A → B → A 로 돌아와도 저절로 열리지 않는다(열지 않아도 사람이 바뀌는 순간 비운다)", () => {
    let state = open("a:o1");
    state = reduceYuraSession(state, { id: "c1", type: "current" });
    state = reduceYuraSession(state, { text: "쓰던 글", type: "draft" });
    state = reduceYuraSession(state, { conversationId: "c1", question: "q", startedAt: 1, type: "askStart" });
    state = reduceYuraSession(state, { owner: "b:o1", type: "owner" });
    expect(state).toEqual(YURA_SESSION_EMPTY);
    state = reduceYuraSession(state, { owner: "a:o1", type: "owner" });
    expect(state.open).toBe(false);
    expect(state.currentId).toBeNull();
  });

  it("같은 사람이면(페이지를 옮겨 셸이 다시 붙음) 그대로 둔다", () => {
    const state = reduceYuraSession(open("a:o1"), { id: "c1", type: "current" });
    expect(reduceYuraSession(state, { owner: "a:o1", type: "owner" })).toBe(state);
    expect(reduceYuraSession(YURA_SESSION_EMPTY, { owner: "a:o1", type: "owner" })).toBe(YURA_SESSION_EMPTY);
  });

  it("사용자가 방금 열었을 때만 fresh — 화면이 받아 가면(settle) 꺼지고, 다시 붙어도 켜지지 않는다", () => {
    let state = open("a:o1");
    expect(state.fresh).toBe(true);
    state = reduceYuraSession(state, { type: "settle" });
    expect(state.fresh).toBe(false);
    // 열려 있는 채로 다시 붙음 — open 을 또 불러도 그대로.
    expect(open("a:o1", state)).toBe(state);
    state = reduceYuraSession(state, { type: "close" });
    expect(state.fresh).toBe(false);
    expect(open("a:o1", state).fresh).toBe(true);
  });
});

describe("yuraFirstQuestionMatches — 찾은 새 대화가 내 질문으로 시작하나", () => {
  const msg = (role: "user" | "assistant", content: string, seq: number) =>
    ({ content, createdAt: "2026-12-22T03:00:00.000Z", id: `m${seq}`, role, seq }) as unknown as YuraMessage;
  it("첫 사용자 글이 내 질문과 같으면(앞뒤 빈칸 무시) 맞다", () => {
    expect(yuraFirstQuestionMatches([msg("user", "오늘 체크인 ", 1), msg("assistant", "세 건", 2)], " 오늘 체크인")).toBe(true);
  });
  it("다른 질문으로 시작했거나(다른 창에서 만든 대화) 사용자 글이 없으면 아니다", () => {
    expect(yuraFirstQuestionMatches([msg("user", "내일 청소", 1)], "오늘 체크인")).toBe(false);
    expect(yuraFirstQuestionMatches([], "오늘 체크인")).toBe(false);
  });
});

// ── 고치기 3차(2026-12-22) ────────────────────────────────────────────────
import { yuraKeptFor } from "@/components/ai/yura-chat/yura-chat-model";
import { yuraChatOwnerKey } from "@/components/ai/yura-chat/yura-chat-owner";

describe("고치기 3차 — 서버가 알려 준 주인 · 보관값", () => {
  const open = (owner: string) => reduceYuraSession(YURA_SESSION_EMPTY, { owner, type: "open" });

  it("주인 표시는 셸과 서버가 같은 모양으로 만든다(사람:회사)", () => {
    expect(yuraChatOwnerKey("u1", "o1")).toBe("u1:o1");
  });

  it("보관값은 담을 때의 주인 것만 돌려준다", () => {
    const kept = { owner: "a:o1", value: 1 };
    expect(yuraKeptFor(kept, "a:o1")).toBe(kept);
    expect(yuraKeptFor(kept, "b:o1")).toBeNull();
    expect(yuraKeptFor(kept, null)).toBeNull();
    expect(yuraKeptFor(null, "a:o1")).toBeNull();
  });

  it("end — 유라가 내려가면(AI 끔 · 권한 회수) 닫고 흐르던 답도 버린다, 쓰던 글 · 보던 대화는 둔다", () => {
    let state = reduceYuraSession(open("a:o1"), { id: "c1", type: "current" });
    state = reduceYuraSession(state, { text: "쓰던 글", type: "draft" });
    state = reduceYuraSession(state, { conversationId: "c1", question: "q", startedAt: 1, type: "askStart" });
    const ended = reduceYuraSession(state, { type: "end" });
    expect(ended).toMatchObject({ ask: null, currentId: "c1", draft: "쓰던 글", fresh: false, open: false, owner: "a:o1" });
    // 닫혀 있고 흐르는 답도 없으면 그대로.
    expect(reduceYuraSession(ended, { type: "end" })).toBe(ended);
  });

  it("yuraFirstQuestionMatches — 서버가 저장할 때와 같은 다듬기(normalizeYuraContent): 저장 못 할 글은 맞을 수 없다", () => {
    const msg = (content: string) => ({ content, createdAt: "2026-12-22T03:00:00.000Z", id: "m1", role: "user", seq: 1 }) as unknown as YuraMessage;
    expect(yuraFirstQuestionMatches([msg("오늘 체크인")], "  오늘 체크인\n")).toBe(true);
    expect(yuraFirstQuestionMatches([msg("a\u0000")], "a\u0000")).toBe(false);
    expect(yuraFirstQuestionMatches([msg("")], "   ")).toBe(false);
  });
});

// ── 고치기 4차(2026-12-22) ────────────────────────────────────────────────
import { appendYuraPage as append4, yuraRefreshLimit } from "@/components/ai/yura-chat/yura-chat-model";
import { yuraChatOwnerKey as serverOwnerKey } from "@/lib/ai-yura/chat/chat-model";

describe("고치기 4차 — 목록 다시 읽기: 들고 있던 줄 수만큼 한 번에 읽어 통째로 바꾼다", () => {
  const row = (id: string) => ({ id });
  const PAGE = 2;
  const MAX = 6;
  /** 서버 흉내 — offset · limit 으로 잘라 주고, 더 있으면 다음 시작 위치를 준다(src/actions/yura-chat.ts 의 page 와 같다). */
  const serve = (rows: string[], offset: number, limit: number) => {
    const items = rows.slice(offset, offset + limit).map(row);
    return { items, nextCursor: offset + limit < rows.length ? String(offset + items.length) : null };
  };
  /** 다시 읽은 뒤 「더 보기」를 끝까지 눌렀을 때 화면에 남는 줄. */
  const refreshThenAll = (held: string[], server: string[]) => {
    let state = serve(server, 0, yuraRefreshLimit(held.length, PAGE, MAX));
    const afterRefresh = state.items.map((item) => item.id);
    while (state.nextCursor !== null) {
      const next = serve(server, Number(state.nextCursor), PAGE);
      state = { items: append4(state.items, next.items), nextCursor: next.nextCursor };
    }
    return { afterRefresh, all: state.items.map((item) => item.id) };
  };

  it("읽을 줄 수 — 들고 있던 만큼, 적어도 한 쪽 · 많아도 서버 한도", () => {
    expect(yuraRefreshLimit(0, PAGE, MAX)).toBe(2);
    expect(yuraRefreshLimit(1, PAGE, MAX)).toBe(2);
    expect(yuraRefreshLimit(4, PAGE, MAX)).toBe(4);
    expect(yuraRefreshLimit(9, PAGE, MAX)).toBe(6);
    // 기본값은 서버 한도 그대로(50 · 100).
    expect(yuraRefreshLimit(0)).toBe(50);
    expect(yuraRefreshLimit(73)).toBe(73);
    expect(yuraRefreshLimit(500)).toBe(100);
  });

  it("새로 생김 — 두 쪽을 들고 있을 때 맨 위에 새 줄: 밀려난 줄이 빠지지 않는다", () => {
    const { afterRefresh, all } = refreshThenAll(["a", "b", "c", "d"], ["n", "a", "b", "c", "d", "e"]);
    expect(afterRefresh).toEqual(["n", "a", "b", "c"]);
    expect(all).toEqual(["n", "a", "b", "c", "d", "e"]);
  });

  it("맨 위로 올라옴 — 뒤쪽 줄이 맨 위로: 겹치지도 빠지지도 않는다", () => {
    const { afterRefresh, all } = refreshThenAll(["a", "b", "c", "d"], ["d", "a", "b", "c", "e"]);
    expect(afterRefresh).toEqual(["d", "a", "b", "c"]);
    expect(all).toEqual(["d", "a", "b", "c", "e"]);
  });

  it("지워짐 — 앞쪽이든 뒤쪽이든 지워진 줄이 남지 않고, 당겨진 줄도 빠지지 않는다", () => {
    expect(refreshThenAll(["a", "b", "c", "d"], ["a", "c", "d", "e", "f"]).all).toEqual(["a", "c", "d", "e", "f"]);
    expect(refreshThenAll(["a", "b", "c", "d"], ["a", "b", "c", "e", "f"]).all).toEqual(["a", "b", "c", "e", "f"]);
    expect(refreshThenAll(["a", "b", "c", "d"], ["a"]).all).toEqual(["a"]);
  });

  it("그대로 — 바뀐 것이 없으면 들고 있던 줄 그대로", () => {
    const { afterRefresh, all } = refreshThenAll(["a", "b", "c", "d"], ["a", "b", "c", "d", "e"]);
    expect(afterRefresh).toEqual(["a", "b", "c", "d"]);
    expect(all).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("서버 한도보다 많이 들고 있었으면 한도만큼만 남기고 나머지는 「더 보기」로 다시 받는다", () => {
    const server = ["n", "a", "b", "c", "d", "e", "f", "g"];
    const { afterRefresh, all } = refreshThenAll(["a", "b", "c", "d", "e", "f", "g"], server);
    expect(afterRefresh).toEqual(server.slice(0, MAX));
    expect(all).toEqual(server);
  });

  it("주인 표시 함수는 서버 · 화면이 같이 쓰는 한 곳(chat-model)에 있다", () => {
    expect(serverOwnerKey).toBe(yuraChatOwnerKey);
  });
});

// ── Y4b(2026-12-22) — 목록 응답 순서 · 100줄 넘는 목록 ─────────────────────
import { appendYuraOrderedPage, createYuraListSeq, mergeYuraFreshWindow, readYuraListInOrder, readYuraMoreInOrder } from "@/components/ai/yura-chat/yura-chat-model";

describe("Y4b — 목록 응답 순서 번호: 늦게 온 옛 응답은 버린다", () => {
  it("번호는 부를 때마다 커진다", () => {
    const seq = createYuraListSeq();
    const a = seq.next();
    const b = seq.next();
    expect(b).toBeGreaterThan(a);
  });

  it("차례대로 오면 다 받는다", () => {
    const seq = createYuraListSeq();
    const a = seq.next();
    expect(seq.accept(a)).toBe(true);
    const b = seq.next();
    expect(seq.accept(b)).toBe(true);
  });

  it("나중 요청이 먼저 반영됐으면 앞선 요청의 응답은 버린다", () => {
    const seq = createYuraListSeq();
    const older = seq.next();
    const newer = seq.next();
    expect(seq.accept(newer)).toBe(true);
    expect(seq.accept(older)).toBe(false);
  });

  it("앞선 요청이 먼저 오면 둘 다 받는다(뒤 것이 덮는다)", () => {
    const seq = createYuraListSeq();
    const older = seq.next();
    const newer = seq.next();
    expect(seq.accept(older)).toBe(true);
    expect(seq.accept(newer)).toBe(true);
  });

  it("화면마다 따로 센다", () => {
    const one = createYuraListSeq();
    const two = createYuraListSeq();
    one.accept(one.next());
    one.accept(one.next());
    expect(two.accept(two.next())).toBe(true);
  });
});

describe("Y4b — 다시 읽은 창 + 그 뒤에 들고 있던 줄", () => {
  /** 최근 순으로 줄 세운 대화 — 번호가 작을수록 최근(서버 순서: 즐겨찾기 → 마지막 말한 때 → id, 모두 내림차순). */
  const at = (n: number) => new Date(Date.UTC(2026, 11, 22, 12, 0, 0) - n * 60_000).toISOString();
  const row = (n: number, patch: Partial<YuraConversation> = {}) => conversation(`c${String(n).padStart(3, "0")}`, { lastMessageAt: at(n), ...patch });
  const ids = (items: readonly { id: string }[]) => items.map((item) => item.id);
  const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => row(from + i));

  /** 서버 목록(순서대로)에서 한 쪽을 읽는다 — offset 방식 그대로. */
  const serverPage = (all: YuraConversation[], offset: number, limit: number) => ({
    items: all.slice(offset, offset + limit),
    nextCursor: offset + limit < all.length ? String(offset + limit) : null,
  });

  it("서버에 더 없으면(다음 위치 없음) 받은 것으로 통째로 바꾼다", () => {
    const held = range(0, 5);
    const fresh = { items: [row(0), row(2), row(4)], nextCursor: null };
    const out = mergeYuraFreshWindow(held, fresh);
    expect(ids(out.items)).toEqual(ids(fresh.items));
    expect(out.nextCursor).toBeNull();
  });

  it("150줄을 들고 있다가 100줄만 다시 읽어도 뒤 50줄이 남는다 — 「더 보기」 위치는 창 끝(서버가 준 것)", () => {
    const held = range(0, 150);
    const out = mergeYuraFreshWindow(held, { items: range(0, 100), nextCursor: "100" });
    expect(ids(out.items)).toEqual(ids(held));
    expect(out.nextCursor).toBe("100");
  });

  it("맨 위에 새 줄이 생겨 창 밖으로 밀려난 줄도 빠지지 않는다", () => {
    const held = range(0, 150);
    const brandNew = conversation("new", { lastMessageAt: new Date(Date.UTC(2026, 11, 22, 13)).toISOString() });
    const out = mergeYuraFreshWindow(held, { items: [brandNew, ...range(0, 99)], nextCursor: "100" });
    expect(ids(out.items)).toEqual(["new", ...ids(held)]);
    expect(out.nextCursor).toBe("100");
  });

  it("창 안에서 사라진 줄(다른 기기에서 지움 · 보관)은 남기지 않는다", () => {
    const held = range(0, 150);
    // 서버에서 c001 이 사라져 창이 c100 까지 당겨졌다.
    const window = [...range(0, 1), ...range(2, 101)];
    const out = mergeYuraFreshWindow(held, { items: window, nextCursor: "100" });
    expect(ids(out.items)).not.toContain("c001");
    expect(out.items).toHaveLength(149);
    expect(out.nextCursor).toBe("100");
  });

  it("뒤쪽 줄이 맨 위로 올라오면(다른 기기에서 이어 말함) 한 번만 남는다", () => {
    const held = range(0, 150);
    const moved = row(120, { lastMessageAt: new Date(Date.UTC(2026, 11, 22, 13)).toISOString() });
    const out = mergeYuraFreshWindow(held, { items: [moved, ...range(0, 99)], nextCursor: "100" });
    expect(out.items.filter((item) => item.id === "c120")).toHaveLength(1);
    expect(out.items[0]).toBe(moved);
    expect(out.items).toHaveLength(150);
  });

  it("즐겨찾기는 시각이 오래돼도 창 앞쪽 — 창에 없으면 사라진 것으로 본다", () => {
    const fav = row(140, { favoritedAt: at(0) });
    const held = [fav, ...range(0, 140), ...range(141, 150)];
    // 서버 창에 즐겨찾기가 없다(다른 기기에서 지움) — 시각만 보면 경계 뒤지만 즐겨찾기는 경계 앞이다.
    const out = mergeYuraFreshWindow(held, { items: range(0, 100), nextCursor: "100" });
    expect(ids(out.items)).not.toContain(fav.id);
  });

  it("들고 있던 것이 창보다 적으면 받은 그대로(다음 위치도 서버 것)", () => {
    const out = mergeYuraFreshWindow(range(0, 3), { items: range(0, 50), nextCursor: "50" });
    expect(out.items).toHaveLength(50);
    expect(out.nextCursor).toBe("50");
  });

  // 리뷰(2026-12-22): 창 뒤 줄은 서버와 맞춰 보지 않은 줄이다 — 「더 보기」가 창 끝부터 다시 읽어 맞춘다.
  it("창 뒤 줄이 다른 기기에서 지워져도 「더 보기」가 대화를 건너뛰지 않는다(150줄 보유 → 120번째 삭제)", () => {
    const server = [...range(0, 119), ...range(120, 200)]; // c119 가 지워졌다
    const held = range(0, 150);
    const merged = mergeYuraFreshWindow(held, serverPage(server, 0, 100));
    expect(merged.nextCursor).toBe("100");
    const page = serverPage(server, Number(merged.nextCursor), 50);
    const out = appendYuraOrderedPage(merged.items, page);
    // 지워진 줄은 빠지고, 원래 151번째(c150)가 빠짐없이 들어온다 — 서버의 앞 150줄과 같다.
    expect(ids(out)).toEqual(ids(server.slice(0, 150)));
    expect(page.nextCursor).toBe("150");
  });

  it("즐겨찾기를 풀어 창 밖으로 내려간 줄은 「더 보기」에서 제자리로 돌아온다", () => {
    const fav = row(130, { favoritedAt: at(0) });
    const held = [fav, ...range(0, 130), ...range(131, 150)];
    const server = range(0, 200); // 다른 기기에서 즐겨찾기를 풀었다 — c130 은 131번째로
    const merged = mergeYuraFreshWindow(held, serverPage(server, 0, 100));
    const out = appendYuraOrderedPage(merged.items, serverPage(server, 100, 50));
    expect(ids(out)).toEqual(ids(server.slice(0, 150)));
    expect(out.find((item) => item.id === "c130")?.favoritedAt).toBeNull();
  });

  it("「더 보기」로 받은 쪽보다 뒤에 있는 줄은 남는다(250줄 보유 → 한 쪽씩 맞춰 간다)", () => {
    const server = range(0, 300);
    const merged = mergeYuraFreshWindow(range(0, 250), serverPage(server, 0, 100));
    const out = appendYuraOrderedPage(merged.items, serverPage(server, 100, 50));
    expect(ids(out)).toEqual(ids(range(0, 250)));
  });

  it("겹치는 줄은 새로 받은 것으로 바뀐다(이름이 바뀐 줄)", () => {
    const server = [...range(0, 110), row(110, { title: "새 이름" }), ...range(111, 200)];
    const merged = mergeYuraFreshWindow(range(0, 150), serverPage(server, 0, 100));
    const out = appendYuraOrderedPage(merged.items, serverPage(server, 100, 50));
    expect(out).toHaveLength(150);
    expect(out[110].title).toBe("새 이름");
  });

  it("마지막 쪽이면(다음 위치 없음) 그 뒤에 들고 있던 줄은 서버에 없는 줄이다 — 뺀다", () => {
    const server = range(0, 120); // 뒤 30줄이 다른 기기에서 지워졌다
    const merged = mergeYuraFreshWindow(range(0, 150), serverPage(server, 0, 100));
    const page = serverPage(server, 100, 50);
    expect(page.nextCursor).toBeNull();
    expect(ids(appendYuraOrderedPage(merged.items, page))).toEqual(ids(server));
  });

  it("뒤쪽을 들고 있지 않은 보통 목록은 그냥 이어 붙는다 — 한 칸 밀려 겹친 줄은 하나만", () => {
    const server = [conversation("new", { lastMessageAt: new Date(Date.UTC(2026, 11, 22, 13)).toISOString() }), ...range(0, 120)];
    // 50줄을 읽은 뒤 맨 위에 새 대화가 생겼다 — 다음 쪽(offset 50)의 첫 줄이 이미 있는 c049.
    const out = appendYuraOrderedPage(range(0, 50), serverPage(server, 50, 50));
    expect(ids(out)).toEqual(ids(range(0, 99)));
  });

  it("빈 쪽인데 뒤에 더 있다고 하면 그대로", () => {
    const held = range(0, 50);
    expect(appendYuraOrderedPage(held, { items: [], nextCursor: "50" }, 50)).toEqual(held);
  });

  // 2차 리뷰 3 — 마지막 쪽이 비어 와도(창 뒤가 통째로 지워짐) 그 뒤에 남겨 둔 줄은 서버에 없는 줄이다.
  it("빈 마지막 쪽이면 읽기 시작한 위치 뒤의 꼬리를 뺀다 — 지워진 줄이 남지 않는다", () => {
    const held = range(0, 150);
    const out = appendYuraOrderedPage(held, { items: [], nextCursor: null }, 100);
    expect(ids(out)).toEqual(ids(range(0, 100)));
  });

  it("창 뒤가 통째로 지워진 흐름 — 다시 읽은 뒤 「더 보기」가 빈 마지막 쪽을 받으면 서버와 같아진다", () => {
    const server = range(0, 100);
    const merged = mergeYuraFreshWindow(range(0, 150), { items: server, nextCursor: "100" });
    expect(merged.items).toHaveLength(150);
    const out = appendYuraOrderedPage(merged.items, { items: [], nextCursor: null }, Number(merged.nextCursor));
    expect(ids(out)).toEqual(ids(server));
  });
});

// 리뷰(2026-12-22) — 순서 번호 배선: 화면(yura-chat.tsx)의 목록 읽기 세 곳(처음 읽기 · 목록 다시 열기 · 다시 읽기)이 모두 이 함수로 읽는다.
describe("Y4b — 순서를 지켜 목록 읽기: 늦게 온 옛 응답은 화면 목록에 반영되지 않는다", () => {
  type Page = { ok: true; items: string[] } | { ok: false };
  const deferred = () => {
    let resolve!: (page: Page) => void;
    const promise = new Promise<Page>((r) => (resolve = r));
    return { promise, resolve };
  };
  /** 화면 흉내 — 받아도 된다고 할 때만 목록을 바꾼다(화면이 하는 그대로). */
  const screen = () => {
    const seq = createYuraListSeq();
    const state = { list: ["처음"] };
    const read = async (request: Promise<Page>) => {
      const { apply, result } = await readYuraListInOrder(seq, () => request);
      if (apply && result.ok) state.list = result.items;
      return apply;
    };
    return { read, state };
  };

  it("먼저 보낸 요청이 나중에 와도 새 목록을 덮지 않는다", async () => {
    const { read, state } = screen();
    const [older, newer] = [deferred(), deferred()];
    const first = read(older.promise);
    const second = read(newer.promise);
    newer.resolve({ items: ["새 목록"], ok: true });
    expect(await second).toBe(true);
    expect(state.list).toEqual(["새 목록"]);
    older.resolve({ items: ["옛 목록"], ok: true });
    expect(await first).toBe(false);
    expect(state.list).toEqual(["새 목록"]);
  });

  it("차례대로 오면 둘 다 반영된다", async () => {
    const { read, state } = screen();
    const [older, newer] = [deferred(), deferred()];
    const first = read(older.promise);
    const second = read(newer.promise);
    older.resolve({ items: ["옛 목록"], ok: true });
    await first;
    expect(state.list).toEqual(["옛 목록"]);
    newer.resolve({ items: ["새 목록"], ok: true });
    await second;
    expect(state.list).toEqual(["새 목록"]);
  });

  it("못 읽은 응답은 순서를 차지하지 않는다 — 그보다 먼저 보낸 요청의 응답이 뒤에 와도 받는다", async () => {
    const { read, state } = screen();
    const [older, newer] = [deferred(), deferred()];
    const first = read(older.promise);
    const second = read(newer.promise);
    newer.resolve({ ok: false });
    expect(await second).toBe(true); // 오류 칸을 보일지는 화면이 정한다
    older.resolve({ items: ["옛 목록"], ok: true });
    expect(await first).toBe(true);
    expect(state.list).toEqual(["옛 목록"]);
  });

  it("화면의 목록 읽기는 모두 이 함수를 거친다 — 순서 번호를 따로 쓰는 곳이 없다", () => {
    const source = readFileSync(path.resolve("src/components/ai/yura-chat/yura-chat.tsx"), "utf8");
    expect(source.match(/readYuraListInOrder\(/g)).toHaveLength(3);
    expect(source).not.toMatch(/[sS]eq\.(next|accept|applied)\(/);
  });
});

// 2차 리뷰 2 — 「더 보기」도 순서 번호를 거친다: 기다리는 동안 목록이 다시 읽혀(다음 위치가 창 끝으로 내려감) 반영됐으면 그 응답은 버린다.
describe("Y4b — 「더 보기」 도중 목록이 다시 읽히면 그 응답은 버린다", () => {
  type Page = { ok: true; items: string[] } | { ok: false };
  const deferred = () => {
    let resolve!: (page: Page) => void;
    const promise = new Promise<Page>((r) => (resolve = r));
    return { promise, resolve };
  };

  it("더 보기를 누른 뒤에 보낸 다시 읽기가 먼저 반영되면 버린다", async () => {
    const seq = createYuraListSeq();
    const [more, refresh] = [deferred(), deferred()];
    const moreRead = readYuraMoreInOrder(seq, () => more.promise);
    const refreshRead = readYuraListInOrder(seq, () => refresh.promise);
    refresh.resolve({ items: ["새 창"], ok: true });
    expect((await refreshRead).apply).toBe(true);
    more.resolve({ items: ["옛 위치의 쪽"], ok: true });
    expect((await moreRead).apply).toBe(false);
  });

  it("더 보기를 누르기 전에 보낸 다시 읽기가 기다리는 동안 반영돼도 버린다(150줄 · 위치 150 → 100 으로 내려간 경우)", async () => {
    const seq = createYuraListSeq();
    const [refresh, more] = [deferred(), deferred()];
    const refreshRead = readYuraListInOrder(seq, () => refresh.promise);
    const moreRead = readYuraMoreInOrder(seq, () => more.promise);
    refresh.resolve({ items: ["새 창"], ok: true });
    expect((await refreshRead).apply).toBe(true);
    more.resolve({ items: ["옛 위치의 쪽"], ok: true });
    expect((await moreRead).apply).toBe(false);
  });

  it("그 사이 다시 읽기가 없었으면(또는 못 읽었으면) 받는다", async () => {
    const seq = createYuraListSeq();
    expect((await readYuraMoreInOrder(seq, async (): Promise<Page> => ({ items: ["다음 쪽"], ok: true }))).apply).toBe(true);
    const [more, refresh] = [deferred(), deferred()];
    const moreRead = readYuraMoreInOrder(seq, () => more.promise);
    const refreshRead = readYuraListInOrder(seq, () => refresh.promise);
    refresh.resolve({ ok: false });
    await refreshRead;
    more.resolve({ items: ["다음 쪽"], ok: true });
    expect((await moreRead).apply).toBe(true);
  });

  it("더 보기는 순서를 차지하지 않는다 — 그 전에 보낸 다시 읽기가 뒤에 와도 반영된다. 못 읽은 더 보기는 화면이 알린다", async () => {
    const seq = createYuraListSeq();
    const refresh = deferred();
    const refreshRead = readYuraListInOrder(seq, () => refresh.promise);
    expect((await readYuraMoreInOrder(seq, async (): Promise<Page> => ({ ok: false }))).apply).toBe(true);
    await readYuraMoreInOrder(seq, async (): Promise<Page> => ({ items: ["다음 쪽"], ok: true }));
    refresh.resolve({ items: ["새 창"], ok: true });
    expect((await refreshRead).apply).toBe(true);
  });

  it("화면의 더 보기는 이 함수로 읽고(보관함도 자기 번호로), 읽기 시작한 위치를 넘겨 꼬리를 정리한다", () => {
    const source = readFileSync(path.resolve("src/components/ai/yura-chat/yura-chat.tsx"), "utf8");
    expect(source).toContain("readYuraMoreInOrder(seq, ");
    expect(source).toContain('const seq = which === "active" ? listSeq : archiveSeq;');
    expect(source).toMatch(/appendYuraOrderedPage\(state\.items, result\.data, Number\(state\.nextCursor/);
  });
});
