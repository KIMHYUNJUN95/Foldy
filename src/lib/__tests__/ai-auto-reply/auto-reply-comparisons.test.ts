/** 비교 보기(51d §5-9) — 「다른 점」 기록 · 목록 읽기(권한 · 회사 · 필터 · 이어 보기 · 비밀값) · 번역. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

const mocks = vi.hoisted(() => ({
  session: null as unknown,
  service: null as unknown,
  call: vi.fn(),
  deepl: vi.fn(),
  guest: vi.fn(),
  secrets: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (run: () => unknown) => void run() }));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => mocks.session, hasOrganizationContext: (session: { organization?: unknown } | null) => Boolean(session?.organization) }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => mocks.service }));
vi.mock("@/lib/activity-log", () => ({ logActivityAfterResponse: vi.fn(), logSystemActivities: vi.fn() }));
vi.mock("@/lib/ai/auto-reply-run", () => ({ enqueueAutoReply: vi.fn() }));
vi.mock("@/lib/org-settings", () => ({ isGuestMessageSendEnabledForOrg: async () => true }));
vi.mock("@/lib/guest-messages/outbox-runner", () => ({ isGuestMessageSendEnabled: () => true, runGuestOutbox: vi.fn() }));
vi.mock("@/lib/guest-messages/write-core", () => ({ translateGuestMessageCore: mocks.guest }));
vi.mock("@/lib/review-translate", () => ({ createTranslationBudget: () => ({}), deeplTranslate: mocks.deepl }));
vi.mock("@/lib/ai/providers/text-model", () => ({ NO_USAGE: {}, callGuestJsonModel: mocks.call }));
vi.mock("@/lib/ai/kb-server", async (original) => ({ ...(await original<typeof import("@/lib/ai/kb-server")>()), loadKbSecrets: mocks.secrets }));
vi.mock("@/lib/buildings/catalog", () => ({
  getOrgBuildingCatalog: async () => ({ list: [{ id: "b1", canonicalName: "하늘 1호점", names: { ko: "하늘 1호점", ja: "そら1号店", en: "Sky 1" } }] }),
}));

import * as actions from "@/actions/ai-auto-reply";
import { AUTO_COMPARE, compareAnswersWithClaude } from "@/lib/ai/auto-reply-compare";
import type { AutoReplyComparisonItem, AutoReplyComparisonPage } from "@/lib/ai/auto-reply-types";
import { clearReplyPreviewCache } from "@/lib/guest-messages/reply-preview-cache";

type Row = Record<string, unknown>;
const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const NOW = Date.now();
const iso = (agoMin: number) => new Date(NOW - agoMin * 60_000).toISOString();
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let fake: ReturnType<typeof createFakeSupabase>;
const as = (capabilities: string[] | null, { org = ORG as string | null, supportMode = null as unknown, lang = "ko" } = {}) => {
  mocks.session = capabilities ? { user: { id: uuid(999), name: "T", preferredLanguage: lang }, organization: org ? { id: org, name: "Org" } : null, capabilities, supportMode } : null;
};

/** 비교 한 건 — 고객 글 · AI 답 · 직원 답 · 표본. */
function add(n: number, over: { org?: string; topic?: string; verdict?: string | null; difference?: string | null; reasked?: boolean; counted?: boolean; ago?: number; question?: string; ai?: string; staff?: string | null; lang?: string; mode?: string; staffIds?: string[] | null } = {}) {
  const org = over.org ?? ORG;
  const ago = over.ago ?? n * 10 + 100;
  const conversation = uuid(5000 + n);
  const id = uuid(n);
  const message = (key: number, direction: string, body: string, at: number, extra: Row = {}) =>
    fake.tables.guest_messages.push({ id: uuid(key), organization_id: org, conversation_id: conversation, direction, body, sent_at: iso(at), origin: direction === "host" ? "staff" : null, attachments: null, body_lang: null, ...extra });
  message(n, "guest", over.question ?? `question ${n}`, ago);
  if (over.staff !== null) message(1000 + n, "host", over.staff ?? `staff ${n}`, ago - 5);
  fake.tables.ai_auto_replies.push({ id: uuid(2000 + n), organization_id: org, conversation_id: conversation, guest_message_id: id, guest_sent_at: iso(ago), body: over.ai ?? `ai ${n}`, body_lang: over.lang ?? "en", mode: over.mode ?? "shadow" });
  fake.tables.ai_auto_samples.push({ id: uuid(3000 + n), organization_id: org, conversation_id: conversation, guest_message_id: id, topic_key: over.topic ?? "wifi", building_id: "b1", channel: "airbnb", verdict: over.verdict === undefined ? "different" : over.verdict, difference: over.difference ?? null, reasked: over.reasked ?? false, counted: over.counted ?? true, staff_message_ids: over.staffIds ?? null, compared_at: iso(ago - 6) });
  return id;
}

async function list(input: Parameters<typeof actions.listAutoReplyComparisons>[0]): Promise<AutoReplyComparisonPage> {
  const result = await actions.listAutoReplyComparisons(input);
  if (!result.ok) throw new Error(result.error);
  return result.page;
}
const ids = (page: AutoReplyComparisonPage) => page.items.map((item: AutoReplyComparisonItem) => item.id);

beforeEach(() => {
  vi.clearAllMocks();
  clearReplyPreviewCache();
  mocks.secrets.mockResolvedValue({ wifi: [], entry: [] });
  mocks.guest.mockImplementation(async (_auth, id: string, lang: string) => ({ ok: true, text: `${lang}:${id.slice(-2)}`, cached: true }));
  mocks.deepl.mockImplementation(async ({ text, targetLang }: { text: string; targetLang: string }) => ({ status: "ok", text: `${targetLang}:${text}`, detectedSourceLanguage: null, chars: text.length }));
  fake = createFakeSupabase(
    { guest_messages: [], ai_auto_replies: [], ai_auto_samples: [], translation_usage: [], organizations: [{ id: ORG, timezone: "Asia/Tokyo" }] },
    {
      mask_access_codes: (args) => ({ data: (args.p_texts as string[]).map((text) => text.replaceAll("9911#", "{entry_code_room}")), error: null }),
      ai_auto_quality: (args, tables) => {
        const rows = tables.ai_auto_samples.filter((row) => row.organization_id === args.p_organization_id && String(row.compared_at) >= String(args.p_since));
        return {
          data: [...new Set(rows.map((row) => row.topic_key))].map((topic_key) => {
            const all = rows.filter((row) => row.topic_key === topic_key);
            const mine = all.filter((row) => row.counted);
            const out = all.filter((row) => !row.counted);
            return { excluded: out.length, excluded_same: out.filter((row) => row.verdict === "same").length, excluded_reask: out.filter((row) => row.reasked).length, topic_key, samples: mine.filter((row) => row.verdict).length, same_count: mine.filter((row) => row.verdict === "same").length, reask_count: mine.filter((row) => row.reasked).length, answered: mine.length };
          }),
          error: null,
        };
      },
    },
  );
  mocks.service = fake.client;
  as(["guest_messages.view"]);
});
afterEach(() => vi.unstubAllEnvs());

describe("비교 모델 — 다른 점 고르기", () => {
  const usage = { model: "m", inputTokens: 1, outputTokens: 1, costMicroUsd: 1 };
  const prompt = { system: {} as never, user: {} as never };
  const answer = async (parsed: unknown) => {
    mocks.call.mockResolvedValue({ ok: true, parsed, ...usage });
    return compareAnswersWithClaude(prompt);
  };

  it("다르면 정해진 코드 하나를 함께 준다", async () => {
    expect(await answer({ answers: [1], same: false, difference: "price" })).toMatchObject({ ok: true, same: false, difference: "price" });
  });
  it("같으면 다른 점은 없다", async () => {
    expect(await answer({ same: true, difference: "time" })).toMatchObject({ ok: true, same: true, difference: null });
  });
  it("모르는 코드 · 없는 코드는 버리고 판정은 살린다", async () => {
    expect(await answer({ same: false, difference: "guest said 1234" })).toMatchObject({ ok: true, same: false, difference: null });
    expect(await answer({ same: false })).toMatchObject({ ok: true, same: false, difference: null });
  });
  it("프롬프트가 바뀌었으니 판 이름도 바뀐다", () => {
    expect(AUTO_COMPARE.promptVersion).toBe("auto_compare_v3");
  });
});

describe("비교 목록", () => {
  it("보기 권한만 있으면 된다 — 지원 보기도 읽기, 없으면 거절", async () => {
    add(1);
    expect((await list({ topicKey: "wifi", filter: "different" })).items).toHaveLength(1);
    as(["guest_messages.view"], { supportMode: { reason: "support" } });
    expect((await list({ topicKey: "wifi", filter: "different" })).items).toHaveLength(1);
    for (const caps of [[], null]) {
      as(caps);
      expect(await actions.listAutoReplyComparisons({ topicKey: "wifi", filter: "different" })).toEqual({ ok: false, error: "forbidden" });
      expect(await actions.translateAutoReplyComparisons([uuid(1)], "ko")).toEqual({ ok: false, error: "forbidden" });
    }
  });

  it("잘못된 주제 · 필터 · 커서는 invalid", async () => {
    for (const input of [
      { topicKey: "Wi Fi", filter: "different" },
      { topicKey: "wifi", filter: "all" },
      { topicKey: "wifi", filter: "same", cursor: { at: "2026-12-25,id.gt.0", id: uuid(1) } },
      { topicKey: "wifi", filter: "same", cursor: { at: iso(1), id: "x" } },
      null,
    ])
      expect(await actions.listAutoReplyComparisons(input as never)).toEqual({ ok: false, error: "invalid" });
  });

  it("다른 답 · 같은 답 · 다시 물음으로 거르고, 다른 주제 · 다른 회사 · 90일 지난 것은 없다", async () => {
    const different = add(1, { difference: "time" });
    const same = add(2, { verdict: "same" });
    const reasked = add(3, { verdict: "same", reasked: true });
    add(4, { topic: "parking" });
    add(5, { org: ORG_B });
    add(6, { ago: 91 * 24 * 60 });
    const page = await list({ topicKey: "wifi", filter: "different" });
    expect(ids(page)).toEqual([different]);
    expect(page.items[0]).toMatchObject({ difference: "time", conversationId: uuid(5001), channel: "airbnb", building: "하늘 1호점", question: "question 1", ai: "ai 1", staff: { kind: "reply", text: "staff 1" } });
    expect(page.stats).toEqual({ samples: 3, same: 2, reask: 1, answered: 3, excluded: 0, excludedSame: 0, excludedReask: 0 });
    expect(ids(await list({ topicKey: "wifi", filter: "same" }))).toEqual([same, reasked]);
    expect(ids(await list({ topicKey: "wifi", filter: "reasked" }))).toEqual([reasked]);
  });

  it("점수에서 뺀 답도 목록에는 나오고, 숫자는 따로 센다", async () => {
    const counted = add(1);
    const out = add(2, { counted: false, reasked: true });
    add(3, { verdict: "same", counted: false });
    const page = await list({ topicKey: "wifi", filter: "different" });
    expect(page.items.map((item) => [item.id, item.counted])).toEqual([[counted, true], [out, false]]);
    expect(page.stats).toEqual({ samples: 1, same: 0, reask: 0, answered: 1, excluded: 2, excludedSame: 1, excludedReask: 1 });
  });

  it("비교한 적이 없는 주제 — 빈 목록 · 숫자 0", async () => {
    expect(await list({ topicKey: "wifi", filter: "different" })).toEqual({ items: [], next: null, stats: { samples: 0, same: 0, reask: 0, answered: 0, excluded: 0, excludedSame: 0, excludedReask: 0 } });
  });

  it("20건씩 이어 본다 — 같은 시각이 겹쳐도 빠지거나 겹치지 않는다", async () => {
    for (let n = 1; n <= 45; n += 1) add(n);
    const at = iso(50);
    for (const row of fake.tables.ai_auto_samples.slice(15, 30)) row.compared_at = at;
    const seen: string[] = [];
    let cursor: AutoReplyComparisonPage["next"] = null;
    const sizes: number[] = [];
    do {
      const page: AutoReplyComparisonPage = await list({ topicKey: "wifi", filter: "different", cursor });
      sizes.push(page.items.length);
      seen.push(...ids(page));
      expect(page.stats === null).toBe(cursor !== null);
      cursor = page.next;
    } while (cursor);
    expect(sizes).toEqual([20, 20, 5]);
    expect(new Set(seen).size).toBe(45);
  });

  it("이어 쓴 고객 글은 한데 묶고, 직원 답은 비교에 쓴 첫 사람 답이다", async () => {
    add(1, { ago: 200, question: "second line", staff: null });
    const conversation = uuid(5001);
    const push = (key: number, direction: string, body: string, ago: number, origin: string | null = null) =>
      fake.tables.guest_messages.push({ id: uuid(key), organization_id: ORG, conversation_id: conversation, direction, body, sent_at: iso(ago), origin, attachments: null, body_lang: null });
    push(101, "guest", "old question", 400);
    push(102, "host", "old answer", 390, "staff");
    push(103, "guest", "first line", 210);
    push(104, "host", "auto guide", 199, "auto_rule");
    push(105, "host", "human answer", 190, null);
    push(106, "host", "later answer", 180, "staff");
    const [item] = (await list({ topicKey: "wifi", filter: "different" })).items;
    expect(item.question).toBe("first line\nsecond line");
    expect(item.staff).toEqual({ kind: "reply", text: "human answer" });
  });

  describe("비교한 직원 글이 적힌 줄(§5-16)", () => {
    const setup = (staffIds: string[], over: Parameters<typeof add>[1] = {}) => {
      const id = add(1, { ago: 200, staff: null, staffIds, ...over });
      const push = (key: number, body: string, ago: number, extra: Row = {}) =>
        fake.tables.guest_messages.push({ id: uuid(key), organization_id: ORG, conversation_id: uuid(5001), direction: "host", body, sent_at: iso(ago), origin: "staff", attachments: null, body_lang: "en", ...extra });
      push(101, "Booking guide", 199, { origin: null });
      push(102, "It is 4 pm.", 180);
      push(103, "Door 9911#, bring a passport.", 170);
      return { id, push };
    };
    const staffOf = async () => (await list({ topicKey: "wifi", filter: "different" })).items[0].staff;

    it("첫 사람 글이 아니라 적힌 글을, 여러 개면 시간순으로 이어서 보여 준다 — 비밀값은 가린다", async () => {
      setup([uuid(103), uuid(102)]);
      expect(await staffOf()).toEqual({ kind: "reply", text: "It is 4 pm.\n\nDoor [출입 비밀번호], bring a passport." });
    });
    it("일부가 지워졌으면 남은 글만, 전부 지워졌으면 「글이 남아 있지 않아요」", async () => {
      setup([uuid(102), uuid(777)]);
      expect(await staffOf()).toEqual({ kind: "reply", text: "It is 4 pm." });
      fake.tables.ai_auto_samples[0].staff_message_ids = [uuid(777)];
      expect(await staffOf()).toEqual({ kind: "missing" });
    });
    it("다른 회사 · 다른 대화 · 고객 글 id 는 읽지 않는다", async () => {
      const { push } = setup([uuid(201), uuid(202), uuid(1)]);
      push(201, "other company", 175, { organization_id: ORG_B });
      push(202, "other conversation", 175, { conversation_id: uuid(5002) });
      expect(await staffOf()).toEqual({ kind: "missing" });
    });
    it("그대로 보낸 글이면 표시만", async () => {
      setup([uuid(102)], { ai: "It is  4 PM." });
      expect(await staffOf()).toEqual({ kind: "as_is" });
    });
    it("이어 붙인 글을 한 번에 번역한다", async () => {
      const { id } = setup([uuid(102), uuid(103)]);
      const result = await actions.translateAutoReplyComparisons([id], "ko");
      expect(result).toMatchObject({ partial: null, translations: { [id]: { staff: "KO:It is 4 pm.\n\nDoor [출입 비밀번호], bring a passport." } } });
      expect(JSON.stringify(mocks.deepl.mock.calls)).not.toContain("9911#");
    });
    it("언어가 섞인 글은 영어로 보기에서 이미 영어라고 보지 않는다", async () => {
      const { id, push } = setup([uuid(102), uuid(104)]);
      push(104, "Bitte Pass mitbringen.", 165, { body_lang: "de" });
      const result = await actions.translateAutoReplyComparisons([id], "en");
      expect(result).toMatchObject({ translations: { [id]: { staff: expect.stringMatching(/^EN-US:/) } } });
    });
  });

  it("그대로 보낸 답 · AI 가 먼저 보낸 답은 글 대신 표시만", async () => {
    add(1, { verdict: "same", reasked: true, ai: "Yes, free Wi-Fi.", staff: "Yes,  free wi-fi." });
    add(2, { verdict: null, reasked: true, mode: "auto", staff: null });
    expect((await list({ topicKey: "wifi", filter: "reasked" })).items.map((item) => item.staff)).toEqual([{ kind: "as_is" }, { kind: "ai_sent" }]);
  });

  it("출입 번호 · 와이파이 값은 관리 권한이 있어도 내려가지 않는다", async () => {
    as(["guest_messages.view", "guest_messages.reply", "guest_messages.manage"]);
    mocks.secrets.mockResolvedValue({ wifi: ["sky-guest-7788"], entry: [] });
    add(1, { ai: "The door code is {entry_code_room}. {wifi}", staff: "Door 9911# and wifi sky-guest-7788" });
    const page = await list({ topicKey: "wifi", filter: "different" });
    const text = JSON.stringify(page);
    expect(text).not.toContain("9911#");
    expect(text).not.toContain("sky-guest-7788");
    expect(text).not.toContain("{wifi}");
    expect(page.items[0].staff).toMatchObject({ text: expect.stringContaining("[와이파이 정보]") });
  });

  it("비밀값을 못 읽으면 글을 보여 주지 않고 실패한다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    add(1);
    mocks.secrets.mockRejectedValue(new Error("down"));
    expect(await actions.listAutoReplyComparisons({ topicKey: "wifi", filter: "different" })).toEqual({ ok: false, error: "failed" });
  });

  it("건물 이름은 보는 사람 언어로", async () => {
    add(1);
    as(["guest_messages.view"], { lang: "ja" });
    expect((await list({ topicKey: "wifi", filter: "different" })).items[0].building).toBe("そら1号店");
  });
});

describe("번역해서 보기", () => {
  it("고객 글은 메시지함 번역을 그대로 쓰고, 두 답은 가린 글만 번역에 보낸다", async () => {
    mocks.secrets.mockResolvedValue({ wifi: ["sky-guest-7788"], entry: [] });
    const id = add(1, { ai: "It is {wifi}", staff: "wifi sky-guest-7788" });
    const result = await actions.translateAutoReplyComparisons([id], "ko");
    expect(result).toMatchObject({ ok: true, partial: null, translations: { [id]: { question: "ko:01", ai: "KO:It is [와이파이 정보]" } } });
    expect(mocks.guest).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG }), id, "ko");
    expect(JSON.stringify(mocks.deepl.mock.calls)).not.toContain("sky-guest-7788");
    expect(fake.tables.translation_usage.every((row) => row.organization_id === ORG)).toBe(true);
  });

  it("이미 그 언어인 글은 번역하지 않는다", async () => {
    const korean = add(1, { question: "와이파이 있나요?", ai: "네, 있어요.", staff: "네, 무료예요.", lang: "ko" });
    const english = add(2);
    await actions.translateAutoReplyComparisons([korean], "ko");
    await actions.translateAutoReplyComparisons([english], "en");
    expect(mocks.deepl).not.toHaveBeenCalled();
    expect(mocks.guest).not.toHaveBeenCalled();
  });

  it("가린 자리 이름표는 번역에 넣지 않는다 — 한국어 이름표 때문에 이미 한국어인 글로 보이지 않게", async () => {
    const id = add(1, { question: "パスワードを教えてください。", ai: "パスワードは{wifi}です。", staff: "{wifi}" });
    const result = await actions.translateAutoReplyComparisons([id], "ko");
    const sent = mocks.deepl.mock.calls.map(([input]) => input.text);
    expect(sent).toEqual(["パスワードは[#1]です。"]);
    expect(result).toMatchObject({ translations: { [id]: { ai: "KO:パスワードは[와이파이 정보]です。" } }, partial: null });

    // 번역이 자리를 잃으면 빠진 글을 보이지 않고 원문을 둔다.
    const lost = add(2, { question: "と", ai: "合言葉は{wifi}です。", staff: "はい、{wifi}です。" });
    mocks.deepl.mockResolvedValue({ status: "ok", text: "비밀번호입니다.", detectedSourceLanguage: null, chars: 5 });
    const after = await actions.translateAutoReplyComparisons([lost], "ko");
    expect(after).toMatchObject({ partial: "failed" });
    expect(after.ok && after.translations[lost]?.ai).toBeUndefined();
  });

  it("이름 · 건물 이름만 한글 · 가나인 영어 글은 옮긴다", async () => {
    const korean = add(1, { question: "Hi, this is 김민수. Is the deposit refundable?", ai: "Yes, 김민수. It is refunded within a week.", staff: "네, 일주일 안에 돌려드려요." });
    const japanese = add(2, { question: "Where is it?", ai: "Please walk to アラキチョウ Building, 3F.", staff: "3階です。エレベーターをご利用ください。" });
    const ko = await actions.translateAutoReplyComparisons([korean], "ko");
    expect(ko).toMatchObject({ translations: { [korean]: { question: "ko:01", ai: expect.stringMatching(/^KO:/) } } });
    expect(ko.ok && ko.translations[korean].staff).toBeUndefined();
    const ja = await actions.translateAutoReplyComparisons([japanese], "ja");
    expect(ja).toMatchObject({ translations: { [japanese]: { ai: expect.stringMatching(/^JA:/) } } });
    expect(ja.ok && ja.translations[japanese].staff).toBeUndefined();
  });

  it("같은 글을 다시 보면 번역을 또 부르지 않는다", async () => {
    const id = add(1);
    await actions.translateAutoReplyComparisons([id], "ko");
    const calls = mocks.deepl.mock.calls.length;
    await actions.translateAutoReplyComparisons([id], "ko");
    expect(mocks.deepl.mock.calls.length).toBe(calls);
  });

  it("다른 회사 글은 번역하지 않는다", async () => {
    const other = add(1, { org: ORG_B });
    expect(await actions.translateAutoReplyComparisons([other], "ko")).toEqual({ ok: true, translations: {}, partial: null });
    expect(mocks.deepl).not.toHaveBeenCalled();
  });

  it("번역하지 못한 칸은 빠지고 이유를 알린다", async () => {
    const id = add(1);
    mocks.deepl.mockResolvedValue({ status: "unavailable", reason: "budget_exhausted" });
    expect(await actions.translateAutoReplyComparisons([id], "ko")).toEqual({ ok: true, translations: { [id]: { question: "ko:01" } }, partial: "limit" });
  });

  it("언어 · id · 개수가 이상하면 invalid", async () => {
    for (const [list_, lang] of [[[uuid(1)], "fr"], [["x"], "ko"], [[], "ko"], [Array.from({ length: 21 }, (_, n) => uuid(n)), "ko"], ["x", "ko"]] as const)
      expect(await actions.translateAutoReplyComparisons(list_ as never, lang as never)).toEqual({ ok: false, error: "invalid" });
  });
});
