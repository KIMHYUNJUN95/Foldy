import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import {
  KB_REVIEW_MAX_ROWS,
  addressMatches,
  countReviewRows,
  findClashes,
  hasForeignWords,
  hasUnsupportedNumber,
  lostSentences,
  readReview,
  reviewApproveTexts,
  reviewBuckets,
  reviewCount,
  reviewUnitSignature,
} from "@/lib/ai/kb-review-model";
import { groupSimilarReplies, sameReply } from "@/lib/ai/kb-import-model";
import { toKbCandidate } from "@/lib/ai/kb-model";
import { kbReviewDictionary } from "@/lib/kb-review-i18n";

vi.mock("server-only", () => ({}));

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const BLD = "b1000000-0000-4000-8000-000000000001";
const BLD_2 = "b2000000-0000-4000-8000-000000000002";
const USER = "c0000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-22T03:00:00Z");
const READ = ["guest_messages.view"];
const WRITE = ["guest_messages.view", "guest_messages.reply", "guest_messages.manage"];

let service: ReturnType<typeof createFakeSupabase>;
let session: { organization: { id: string }; user: { id: string; preferredLanguage: string }; capabilities: string[]; supportMode: unknown };
let blocked: string | null = null;
let setupBlocked: string | null = "ai_disabled";
let reserve: () => unknown = () => ({ ok: true, runId: "run" });
const settle = vi.fn(async () => undefined);
const deepl = vi.fn();

vi.mock("@/lib/session", () => ({ getCurrentAppSession: vi.fn(async () => session), hasOrganizationContext: () => true }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => service.client }));
vi.mock("@/lib/ai/org-settings-server", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  pastUseBlock: vi.fn(async () => blocked),
  aiImportBlock: vi.fn(async () => setupBlocked),
}));
vi.mock("@/lib/ai/run-budget", () => ({ reserveAiRun: vi.fn(async () => reserve()), settleAiRun: (...args: unknown[]) => settle(...(args as [])) }));
vi.mock("@/lib/guest-messages/ai-config", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  hasAnthropicKey: () => true,
  isGuestAiFake: () => false,
}));
vi.mock("@/lib/review-translate", async (original) => ({ ...(await original<Record<string, unknown>>()), deeplTranslate: (...args: unknown[]) => deepl(...args) }));
vi.mock("@/lib/buildings/catalog", () => {
  const list = [
    { id: "b1000000-0000-4000-8000-000000000001", canonicalName: "건물A" },
    { id: "b2000000-0000-4000-8000-000000000002", canonicalName: "건물B" },
  ];
  return { getOrgBuildingCatalog: vi.fn(async () => ({ list, all: list, byId: new Map(list.map((b) => [b.id, b])) })), getOrgBuildingNames: vi.fn(async () => ({})) };
});
vi.mock("@/lib/guest-messages/guest-info-server", () => ({ loadBuildingGuestInfos: vi.fn(async () => []) }));

import { organizePastReplies, readMerged, readSorted, settlePlace } from "@/lib/ai/kb-review-server";
import { approveKnowledgeCandidates, listExcludedReplies, listKnowledgeCandidates, restoreExcludedReply, translatePastReplies } from "@/actions/knowledge-base";

const cid = (n: number) => `f0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function reply(n: number, answer: string, extra: { org?: string; question?: string; count?: number; latest?: string; lang?: string; body?: Record<string, unknown>; [key: string]: unknown } = {}) {
  const { org = ORG, question = "Q", count = 1, latest = "2026-12-10T00:00:00Z", lang = "en", body = {}, ...rest } = extra;
  return {
    id: cid(n), organization_id: org, source: "past_conversation", source_ref: `past:${n}`, topic_key: null as string | null, building_id: null as string | null,
    draft_body: { kind: "past_reply", question, answer, count, lang, latest_at: latest, ...body } as Record<string, unknown>,
    status: "pending", item_id: null, decided_by: null as string | null, decided_at: null as string | null, created_at: `2026-12-15T00:00:${String(n % 60).padStart(2, "0")}Z`, ...rest,
  };
}
function liveItem(body: string, building: string | null = null) {
  service.tables.knowledge_items.push({
    id: "e1000000-0000-4000-8000-000000000001", organization_id: ORG, scope: building ? "building" : "org", building_id: building, room_id: null, topic_key: "checkin_time", status: "approved",
    audience: "booked", source: "manual", source_ref: null, valid_from: null, valid_until: null, version: 1, approved_at: "2026-12-01", created_at: "2026-12-01", updated_at: "2026-12-01",
  });
  service.tables.knowledge_item_texts.push({ id: "t1", organization_id: ORG, item_id: "e1000000-0000-4000-8000-000000000001", lang: "ko", body, machine_translated: false });
}
const rowOf = (n: number) => service.tables.knowledge_candidates.find((row) => row.id === cid(n)) as ReturnType<typeof reply>;

type Verdict = { reusable?: boolean; topic?: string; place?: string };
/** 1단계는 줄 글로 판정, 2단계는 주어진 함수로 — 프롬프트를 실제로 읽어 답한다. */
function model(sort: (line: string) => Verdict, merge: (lines: string[], user: string) => unknown) {
  return vi.fn(async (request: { user: { text: string }; schema: { properties: Record<string, unknown> } }) => {
    const user = request.user.text;
    const lines = (/<replies>\n([\s\S]*)\n<\/replies>/.exec(user)?.[1] ?? "").split("\n");
    const parsed = "replies" in request.schema.properties
      ? { replies: lines.map((line, index) => ({ n: index + 1, reusable: true, topic: "checkin_time", place: "all", ...sort(line) })) }
      : { options: merge(lines, user) };
    return { ok: true, parsed, model: "test", usage: {} } as never;
  });
}
const option = (members: number[], text: string, current = false) => ({ members, current, text_ko: `${text} (ko)`, text_ja: `${text} (ja)`, text_en: text });
const run = (callModel: unknown, organizationId = ORG, ms = 60_000) =>
  organizePastReplies({ service: service.client as never, now: () => NOW, callModel: callModel as never }, { organizationId, deadline: Date.now() + ms });

beforeEach(() => {
  service = createFakeSupabase({
    organizations: [{ id: ORG, timezone: "Asia/Tokyo", default_locale: "ko" }, { id: ORG_B, timezone: "America/New_York", default_locale: "en" }],
    knowledge_topics: [ORG, ORG_B].flatMap((org) => ["checkin_time", "parking", "wifi"].map((key, i) => ({ id: `${org}-${key}`, organization_id: org, key, sort_order: i, names: { ko: key, ja: key, en: key }, is_active: true }))),
    knowledge_candidates: [], knowledge_items: [], knowledge_item_texts: [], translation_usage: [],
  }, { ai_kb_usage_counts: () => ({ data: [], error: null }), mask_access_codes: (args) => ({ data: (args.p_texts as string[]).map((t) => t.replace(/7390/g, "{entry_code_room}")), error: null }) });
  session = { organization: { id: ORG }, user: { id: USER, preferredLanguage: "ko" }, capabilities: WRITE, supportMode: null };
  blocked = null;
  setupBlocked = "ai_disabled";
  reserve = () => ({ ok: true, runId: "run" });
  settle.mockClear();
  deepl.mockReset();
});

describe("비슷한 답장 묶기", () => {
  it("숫자가 다르면 글이 비슷해도 다른 답장", () => {
    const eleven = "Late check-out is possible until 11:00 if you let us know the day before.";
    const twelve = eleven.replace("11", "12");
    expect(sameReply(eleven, twelve)).toBe(false);
    expect(sameReply(eleven, `${eleven} `)).toBe(true);
    const groups = groupSimilarReplies([eleven, twelve].map((answer) => ({ question: null, answer, sentAt: "2026-12-01T00:00:00Z" })));
    expect(groups).toHaveLength(2);
  });

  it("모두 같은 건물에서 나온 답장만 건물 힌트를 남긴다", () => {
    const answer = "The trash room is on the first floor next to the elevator.";
    const at = (buildingId: string | null) => ({ question: null, answer, sentAt: "2026-12-01T00:00:00Z", buildingId });
    expect(groupSimilarReplies([at(BLD), at(BLD)])[0].buildingId).toBe(BLD);
    expect(groupSimilarReplies([at(BLD), at(BLD_2), at(BLD)])[0].buildingId).toBeNull();
    expect(groupSimilarReplies([at(BLD), at(null)])[0].buildingId).toBeNull();
  });
});

describe("모델 답 읽기", () => {
  it("모르는 주제 · 건물은 버리고, 모르는 건물은 회사 공통으로 넓히지 않는다", () => {
    const rows = [{ keep: false }, { keep: false }, { keep: true }, { keep: false }];
    const out = readSorted(
      { replies: [{ n: 1, reusable: true, topic: "made_up", place: "b9" }, { n: 2, reusable: true, topic: "wifi", place: "b1" }, { n: 3, reusable: false, topic: "wifi", place: "all" }, { n: 9, reusable: true, topic: "wifi", place: "all" }] },
      rows, new Set(["wifi"]), new Map([["b1", BLD]]),
    );
    expect(out[0]).toEqual({ reusable: true, topicKey: null, buildingId: null, needsBuilding: true });
    expect(out[1]).toEqual({ reusable: true, topicKey: "wifi", buildingId: BLD, needsBuilding: false });
    expect(out[2]?.reusable).toBe(true);
    expect(out[3]).toBeNull();
  });

  it("한 답장은 한 선택지에만 · 언어가 빠지면 통째로 다시", () => {
    expect(readMerged({ options: [option([1, 2, 7], "a"), option([2, 3], "b")] }, 3, ["ko", "ja", "en"], false)?.map((o) => o.members)).toEqual([[1, 2], [3]]);
    expect(readMerged({ options: [{ members: [1], current: false, text_ko: "a" }] }, 1, ["ko", "ja"], false)).toBeNull();
    expect(readMerged({ options: [option([1], "a", true)] }, 1, ["ko"], false)?.[0].current).toBe(false);
    expect(readMerged(null, 1, ["ko"], false)).toBeNull();
  });

  it("원문에 없는 숫자만 확인 표시(24시간 표기 · :00 은 통과)", () => {
    expect(hasUnsupportedNumber("Check-in starts at 15:00.", ["체크인은 오후 3시부터"])).toBe(false);
    expect(hasUnsupportedNumber("오후 3시부터", ["from 15:00"])).toBe(false);
    expect(hasUnsupportedNumber("요금은 2000엔입니다", ["요금은 3000엔입니다"])).toBe(true);
  });

  it.each([
    ["1층에 있습니다", "It is on the first floor."],
    ["6개월 동안 보관합니다", "We keep it for six months."],
    ["ロッカーは1つです", "There is a single locker."],
    ["짐 1개당 요금이 있습니다", "The fee is for one suitcase."],
    ["1박당 요금입니다", "The fee is charged per night."],
    ["체크아웃은 12시까지", "Check-out is by noon."],
    ["at 2:30 PM", "오후 두 시 반에"],
    ["Up to 24 hours", "up to twenty-four hours"],
    ["3階にあります", "三階にございます"],
    ["2 keys", "열쇠는 두 개입니다"],
    ["5분 거리", "It is a five-minute walk."],
    ["1시간 전에 연락", "Please call an hour before arrival."],
    ["10분", "十分ほどかかります"],
  ])("근거의 숫자 낱말도 숫자로 본다: %s", (body, source) => {
    expect(hasUnsupportedNumber(body, [source])).toBe(false);
  });

  it.each([
    ["오후 1시까지", "Check-out is until 12:00."],
    ["짐은 1개까지", "Up to two bags."],
    ["2층에 있습니다", "It is on the first floor."],
    ["1층에 있습니다", "The fee is charged per night."],
    ["3개월 동안 보관", "We keep it for six months."],
    ["2泊", "一緒にお越しください"],
    ["Check-in is from 13:00", "Check-in is from 3 pm. Once you arrive, open the key box."],
    ["Checkout is 14:00", "Checkout is 11:00. The lounge is on the second floor."],
    ["Check-in 15:00", "Check-in 16:00. There are three towels."],
    ["30 days", "We keep luggage 7 days. Half of the lockers are free."],
    ["최대 4명", "네 시설 이용은 최대 2명입니다"],
    ["체크인은 16시", "네 주차는 불가합니다. 체크인은 15시입니다"],
    ["10時まで", "チェックアウトは11時です。十分ご注意ください"],
    ["13時から", "チェックインは15時です。一番近い駅は東口です"],
    ["10点", "退房时间是11点。十分感谢"],
    ["최대 1명", "해당 객실은 최대 2명입니다"],
    ["Minimum stay is 1 night", "Minimum stay is 2 nights. Every room has wifi."],
    ["1枚", "タオルは3枚です。毎日交換します"],
    ["1시간 전까지", "3시간 전까지 연락해 주세요. 사람마다 다릅니다"],
    ["최소 1박", "The fee is charged per night. Minimum two nights."],
  ])("근거와 다른 숫자는 여전히 확인 표시: %s", (body, source) => {
    expect(hasUnsupportedNumber(body, [source])).toBe(true);
  });

  it("다른 선택지의 답장에서 가져온 공통 내용은 also 로 읽는다", () => {
    const out = readMerged({ options: [{ ...option([1], "a"), also: [3, 1, 9] }, { ...option([2], "b"), also: [3] }, option([3], "c")] }, 3, ["ko"], false);
    expect(out?.map((entry) => entry.also)).toEqual([[3], [3], []]);
  });
});

describe("답장 정리", () => {
  it("한 고객용은 제외하고, 서로 다른 답은 한 건의 선택지로 모은다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Check-out until 12:00 is fine"), reply(2, "Check-out until 11:00 only"), reply(3, "Your parcel arrived"));
    const call = model((line) => (line.includes("parcel") ? { reusable: false } : {}), (lines) => lines.map((line, i) => option([i + 1], line.includes("12:00") ? "Until 12:00" : "Until 11:00")));
    expect(await run(call)).toEqual({ organized: 2, excluded: 1, remaining: 0, blocked: null });
    expect(rowOf(3)).toMatchObject({ status: "dismissed", decided_by: null, draft_body: { review_state: "excluded", review: { reason: "one_off" } } });
    expect(rowOf(1)).toMatchObject({ status: "pending", topic_key: "checkin_time", draft_body: { review_state: "ready", review: { texts: { en: "Until 12:00", ko: "Until 12:00 (ko)" }, check: false } } });
    const views = service.tables.knowledge_candidates.filter((r) => r.status === "pending").map((r) => toKbCandidate(r as never));
    const buckets = reviewBuckets(views, () => null);
    expect(buckets.conflicts).toHaveLength(1);
    expect(buckets.conflicts[0].options).toHaveLength(2);
    expect(reviewCount(buckets)).toBe(1);
    expect(settle).toHaveBeenCalledTimes(2);
  });

  it("승인된 답과 같으면 제외 · 다르면 답변 불일치", async () => {
    liveItem("체크인은 15:00부터입니다.");
    service.tables.knowledge_candidates.push(reply(1, "Check-in is from 15:00"), reply(2, "Check-in is from 16:00"));
    const call = model(() => ({}), (lines, user) => {
      expect(user).toContain("<current>");
      return lines.map((line, i) => option([i + 1], line.includes("15:00") ? "From 15:00" : "From 16:00", line.includes("15:00")));
    });
    await run(call);
    expect(rowOf(1).draft_body.review).toMatchObject({ reason: "covered" });
    expect(rowOf(2).status).toBe("pending");
    expect(reviewBuckets([toKbCandidate(rowOf(2) as never)], () => "e1").conflicts).toHaveLength(1);
  });

  it("건물 답을 모을 때 회사 공통 답은 <company> 로만 보여 준다 — 지금 답(<current>)으로 넘기지 않아 문장을 베끼지 않는다", async () => {
    liveItem("체크인은 15:00부터입니다.");
    service.tables.knowledge_candidates.push(reply(1, "Building A check-in is from 16:00"));
    const call = model(() => ({ place: "b1" }), (lines, user) => {
      expect(user).toContain("<company>\n체크인은 15:00부터입니다.\n</company>");
      expect(user).not.toContain("<current>");
      // 회사 답을 가리키며 current 라고 해도 믿지 않는다(같은 자리의 승인된 답이 없다).
      return [option([1], "From 16:00", true)];
    });
    await run(call);
    expect(rowOf(1)).toMatchObject({ status: "pending", building_id: BLD, draft_body: { review_state: "ready", review: { texts: { en: "From 16:00" }, check: false } } });
  });

  it("회사 공통 답에 이미 있는 말이라 빠진 건물 답장은 「승인된 답변과 같음」 — 「특정 고객에게만」으로 적지 않는다", async () => {
    liveItem("체크인은 15:00부터입니다.");
    service.tables.knowledge_candidates.push(reply(1, "Building A check-in is from 15:00"), reply(2, "Building A check-in desk is on 2F"));
    const call = model(() => ({ place: "b1" }), (lines) => [option([lines.findIndex((line) => line.includes("2F")) + 1], "The desk is on 2F")]);
    await run(call);
    expect(rowOf(1)).toMatchObject({ status: "dismissed", draft_body: { review: { reason: "covered" } } });
    expect(rowOf(2).status).toBe("pending");
  });

  it("건물에 승인된 답이 있으면 그것이 지금 답이고, 회사 공통 답도 같이 보여 준다", async () => {
    liveItem("체크인은 15:00부터입니다.");
    service.tables.knowledge_items.push({ ...service.tables.knowledge_items[0], id: "e1000000-0000-4000-8000-000000000002", scope: "building", building_id: BLD });
    service.tables.knowledge_item_texts.push({ id: "t2", organization_id: ORG, item_id: "e1000000-0000-4000-8000-000000000002", lang: "ko", body: "이 건물은 16:00부터입니다.", machine_translated: false });
    service.tables.knowledge_candidates.push(reply(1, "Building A check-in is from 17:00"));
    const call = model(() => ({ place: "b1" }), (lines, user) => {
      expect(user).toContain("<current>\n이 건물은 16:00부터입니다.\n</current>");
      expect(user).toContain("<company>\n체크인은 15:00부터입니다.\n</company>");
      return [option([1], "From 17:00")];
    });
    await run(call);
    expect(rowOf(1).status).toBe("pending");
  });

  it("건물별 답은 건물마다 따로, 건물을 모르면 「건물 확인 필요」", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Building A trash room"), reply(2, "Building B trash room"), reply(3, "Somewhere trash room"));
    const call = model((line) => ({ topic: "parking", place: line.includes("Building A") ? "b1" : line.includes("Building B") ? "b2" : "unknown" }), (lines) => [option(lines.map((_, i) => i + 1), "Trash room")]);
    await run(call);
    expect([rowOf(1).building_id, rowOf(2).building_id, rowOf(3).building_id]).toEqual([BLD, BLD_2, null]);
    const { fresh } = reviewBuckets([1, 2, 3].map((n) => toKbCandidate(rowOf(n) as never)), () => null);
    expect(fresh).toHaveLength(3);
    expect(fresh.filter((unit) => unit.needsBuilding)).toHaveLength(1);
  });

  it("건물을 모르는 답은 내용이 다르면 서로 다른 건 — 하나를 승인해도 나머지가 사라지지 않는다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "The router is by the door"), reply(2, "The router is in the closet"), reply(3, "Router: by the door"));
    let prompt = "";
    const call = model(() => ({ topic: "wifi", place: "unknown" }), (lines, user) => {
      prompt = user;
      const at = (word: string) => lines.flatMap((line, i) => (line.includes(word) ? [i + 1] : []));
      return [{ ...option(at("door"), "By the door"), also: at("closet") }, option(at("closet"), "In the closet")];
    });
    await run(call);
    expect(prompt).toContain("Building: unknown");
    const buckets = reviewBuckets([1, 2, 3].map((n) => toKbCandidate(rowOf(n) as never)), () => null);
    expect(buckets.conflicts).toHaveLength(0);
    expect(buckets.fresh.map((unit) => unit.ids.length).sort()).toEqual([1, 2]);
    expect(buckets.fresh.every((unit) => unit.options[0].evidence.length === unit.ids.length)).toBe(true);
    const light = [1, 2, 3].map((n) => {
      const review = rowOf(n).draft_body.review as Record<string, unknown>;
      return { id: cid(n), topic_key: "wifi", building_id: null, kind: "past_reply", review_state: "ready", needs_building: "true", option: review.option };
    });
    expect(countReviewRows(light)).toBe(reviewCount(buckets));
  });

  it("공통 내용의 숫자는 그 답장도 근거로 보고, 근거 목록에도 같이 보여 준다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Until 11:00"), reply(2, "Until 13:00"), reply(3, "The fee is 40 per hour"));
    const call = model(() => ({}), (lines) => {
      const at = (word: string) => lines.flatMap((line, i) => (line.includes(word) ? [i + 1] : []));
      return [{ ...option([...at("11:00"), ...at("40")], "Until 11:00, 40 per hour"), also: [] }, { ...option(at("13:00"), "Until 13:00, 40 per hour"), also: at("40") }];
    });
    await run(call);
    const [unit] = reviewBuckets([1, 2, 3].map((n) => toKbCandidate(rowOf(n) as never)), () => null).conflicts;
    const second = unit.options.find((entry) => entry.ids.includes(cid(2)))!;
    expect(second.check).toBe(false);
    expect(second.ids).toEqual([cid(2)]);
    expect(second.evidence.map((row) => row.id)).toEqual([cid(2), cid(3)]);
  });

  it("다투는 숫자가 선택지 사이에서 바뀌면 확인 표시", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Check-in from 15:00"), reply(2, "Check-in from 16:00"));
    await run(model(() => ({}), () => [{ ...option([1], "Check-in from 16:00"), also: [2] }, { ...option([2], "Check-in from 16:00"), also: [1] }]));
    expect(rowOf(1).draft_body.review).toMatchObject({ check: true });
    expect(rowOf(2).draft_body.review).toMatchObject({ check: false });
  });

  it("건물을 모르는 답이 많아도 비슷한 답과 합치고, 다시 쓰는 양은 늘지 않는다", async () => {
    const names = Array.from({ length: 20 }, (_, i) => `The ${["alpha", "bravo", "charlie", "delta", "echo"][i % 5]} ${["heater", "washer", "router", "stove"][i % 4]} number ${i + 101} is here`);
    names.forEach((name, i) => service.tables.knowledge_candidates.push(reply(i + 1, name)));
    const sizes: number[] = [];
    const call = model(() => ({ topic: "wifi", place: "unknown" }), (lines) => {
      sizes.push(lines.length);
      const groups = new Map<string, number[]>();
      lines.forEach((line, i) => { const key = /number (\d+)/.exec(line)![1]; groups.set(key, [...(groups.get(key) ?? []), i + 1]); });
      return [...groups].map(([key, members]) => option(members, `number ${key} is here`));
    });
    await run(call);
    service.tables.knowledge_candidates.push(reply(21, `${names[17]}!`));
    await run(call);
    expect(sizes).toEqual([20, 9]);
    const views = service.tables.knowledge_candidates.filter((r) => r.status === "pending").map((r) => toKbCandidate(r as never));
    expect(reviewCount(reviewBuckets(views, () => null))).toBe(20);
  });

  it("언어마다 숫자가 다르면 확인 표시", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Open 9:00, last entry 17:00"));
    await run(model(() => ({}), () => [{ ...option([1], "Open from 9:00, last entry 17:00"), text_ko: "9:00부터 엽니다" }]));
    expect(rowOf(1).draft_body.review).toMatchObject({ check: true });
  });

  it("다시 모을 때는 합쳐 둔 답을 보낸다 — 대표가 아닌 답장의 내용이 빠지지 않게", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Heating is by remote", { count: 5 }), reply(2, "Towels are in the closet"));
    const seen: string[] = [];
    const call = model(() => ({}), (lines, user) => (seen.push(user), [option(lines.map((_, i) => i + 1), "Heating by remote. Towels in the closet.")]));
    await run(call);
    service.tables.knowledge_candidates.push(reply(3, "The TV has no channels"));
    await run(call);
    expect(seen[1]).toContain("Heating by remote. Towels in the closet. (ko)");
    expect(seen[1]).toContain("The TV has no channels");
  });

  it("인사말의 고객 이름은 모델에 보내지 않는다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Dear Testa Sampleton,\nCheck-in starts at 15:00."));
    const users: string[] = [];
    await run(model(() => ({}), (lines, user) => (users.push(user), [option([1], "From 15:00")])));
    expect(users[0]).toContain("15:00");
    expect(users[0]).not.toMatch(/Testa|Sampleton/);
  });

  it("근거가 승인 상한보다 많아도 선택지는 모두 남는다", async () => {
    for (let n = 1; n <= 30; n += 1) service.tables.knowledge_candidates.push(reply(n, n === 30 ? "Until 11:00" : "Until 12:00", { count: n === 30 ? 1 : 5 }));
    const call = model(() => ({}), (lines) => {
      const pick = (time: string) => lines.flatMap((line, index) => (line.includes(time) ? [index + 1] : []));
      return [option(pick("12:00"), "Until 12:00"), option(pick("11:00"), "Until 11:00")];
    });
    await run(call);
    expect(await run(call)).toMatchObject({ remaining: 0 });
    const pending = service.tables.knowledge_candidates.filter((r) => r.status === "pending");
    expect(pending).toHaveLength(KB_REVIEW_MAX_ROWS);
    expect(rowOf(30).status).toBe("pending");
  });

  it("새 답장이 들어온 건만 다시 모은다 · 정리가 끝났으면 모델을 부르지 않는다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Until 12:00"));
    const call = model(() => ({}), (lines) => [option(lines.map((_, i) => i + 1), "Until 12:00")]);
    await run(call);
    expect(call).toHaveBeenCalledTimes(2);
    expect(await run(call)).toEqual({ organized: 0, excluded: 0, remaining: 0, blocked: null });
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("모으기가 계속 실패하면 묶음을 줄여 다시 하고, 세 번째엔 원문으로 넘긴다", async () => {
    for (let n = 1; n <= 12; n += 1) service.tables.knowledge_candidates.push(reply(n, "Until 12:00"));
    const sizes: number[] = [];
    const call = model(() => ({}), (lines) => (sizes.push(lines.length), "broken"));
    for (let i = 0; i < 3; i += 1) await run(call);
    expect(sizes).toEqual([12, 10, 5]);
    const raw = service.tables.knowledge_candidates.filter((r) => (r.draft_body as Record<string, unknown>).review_state === "ready");
    expect(raw).toHaveLength(5);
    expect(raw[0].draft_body).toMatchObject({ review: { texts: { en: "Until 12:00" }, check: true } });
  });

  it("나누기 답이 계속 비면 세 번째엔 주제 · 건물을 사람이 고르게 넘긴다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Until 12:00"));
    const call = vi.fn(async (request: { schema: { properties: object } }) => ({ ok: true, parsed: "replies" in request.schema.properties ? {} : { options: [option([1], "Until 12:00")] }, model: "t" }) as never);
    for (let i = 0; i < 3; i += 1) await run(call);
    expect(rowOf(1).draft_body).toMatchObject({ review_state: "ready", review: { needs_building: true } });
    // 나누기에서 센 실패는 모으기로 넘어가지 않는다.
    expect(rowOf(1).draft_body.review_attempts).toBe(0);
  });

  it("큰 묶음도 여러 번에 걸쳐 끝난다 — 이미 정리된 답은 대표만 다시 보낸다", async () => {
    for (let n = 1; n <= 45; n += 1) service.tables.knowledge_candidates.push(reply(n, "Until 12:00", { count: 50 - n }));
    const sizes: number[] = [];
    const call = model(() => ({}), (lines) => (sizes.push(lines.length), [option(lines.map((_, i) => i + 1), "Until 12:00")]));
    let left = 45;
    for (let i = 0; i < 4 && left > 0; i += 1) left = (await run(call)).remaining;
    expect(left).toBe(0);
    expect(sizes).toEqual([20, 21, 6]);
    expect(service.tables.knowledge_candidates.filter((r) => r.status === "pending")).toHaveLength(KB_REVIEW_MAX_ROWS);
  });

  it("도는 사이 동의를 거두면 그다음 호출부터 보내지 않는다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Until 12:00"));
    const call = model(() => ((blocked = "consent_required"), {}), () => []);
    expect(await run(call)).toMatchObject({ blocked: "consent_required", remaining: 1 });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("모델 호출이 던져도 예약을 정산한다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Until 12:00"));
    await run(vi.fn(async () => Promise.reject(new Error("x"))));
    expect(settle).toHaveBeenCalledTimes(1);
  });

  it("손님 질문에만 있는 숫자는 근거가 아니다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Yes, that is fine", { question: "Can we stay until 15:00?" }));
    await run(model(() => ({}), () => [option([1], "Until 15:00")]));
    expect(rowOf(1).draft_body.review).toMatchObject({ check: true });
  });

  it("정리하는 사이 사람이 승인한 줄은 되돌리지 않는다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Until 12:00"));
    await run(model(() => ({}), () => {
      Object.assign(rowOf(1), { status: "approved", item_id: "x" });
      return [];
    }));
    expect(rowOf(1).status).toBe("approved");
  });

  it("다른 회사 줄은 건드리지 않는다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Until 12:00", { org: ORG_B }));
    expect(await run(model(() => ({}), () => []))).toMatchObject({ organized: 0, excluded: 0, remaining: 0 });
    expect(rowOf(1).draft_body.review_state).toBeUndefined();
  });

  it("동의 · 한도 · 잠금 · 시간이 막으면 모델을 부르지 않고 이유를 준다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "Until 12:00"));
    const call = model(() => ({}), () => []);
    blocked = "consent_required";
    expect((await run(call)).blocked).toBe("consent_required");
    setupBlocked = null; // 세팅 중인 회사
    reserve = () => ({ ok: false, reason: "cap_reached" });
    expect(await run(call)).toMatchObject({ blocked: "cap_reached", remaining: 1 });
    blocked = null;
    expect(await run(call, ORG, 5_000)).toMatchObject({ blocked: null, remaining: 1 });
    const rpc = service.client.rpc;
    service.client.rpc = (async (name: string, args: unknown) => (name === "beds24_try_lock" ? { data: false, error: null } : rpc(name, args))) as never;
    expect((await run(call)).blocked).toBe("busy");
    expect(call).not.toHaveBeenCalled();
    expect(rowOf(1).status).toBe("pending");
  });
});

describe("화면 규칙", () => {
  const ready = (n: number, opt: string, latest: string, extra: Record<string, unknown> = {}) =>
    toKbCandidate(reply(n, "A", { latest, topic_key: "checkin_time", body: { review_state: "ready", review: { option: opt, texts: { ko: opt, ja: opt, en: opt }, ...extra } } }) as never);

  it("30일 이상 오래된 선택지에만 「이전 기준」 표시", () => {
    const [unit] = reviewBuckets([ready(1, "new", "2026-12-10T00:00:00Z"), ready(2, "old", "2026-11-01T00:00:00Z"), ready(3, "near", "2026-12-01T00:00:00Z")], () => null).conflicts;
    expect(Object.fromEntries(unit.options.map((o) => [o.key, o.stale]))).toEqual({ new: false, old: true, near: false });
  });

  it("메뉴 숫자 = 화면 건수", () => {
    const rows = [ready(1, "a", "2026-12-10T00:00:00Z"), ready(2, "b", "2026-12-10T00:00:00Z"), toKbCandidate(reply(3, "raw") as never), toKbCandidate(reply(4, "raw") as never)];
    const light = [
      ...["1", "2"].map((id) => ({ id, topic_key: "checkin_time", building_id: null, kind: "past_reply", review_state: "ready", needs_building: "false" })),
      ...["3", "4"].map((id) => ({ id, topic_key: null, building_id: null, kind: "past_reply", review_state: null, needs_building: null })),
    ];
    expect(reviewCount(reviewBuckets(rows, () => null))).toBe(2);
    expect(countReviewRows(light)).toBe(2);
    // 건물을 모르는 답은 회사 공통과 다른 건 · 지난 답장이 아닌 후보는 줄마다 한 건.
    expect(countReviewRows([...light, { ...light[0], id: "5", needs_building: "true" }, { ...light[0], id: "6", kind: null }, { ...light[0], id: "7", kind: null }])).toBe(5);
  });

  it("내용 지문 — 순서만 다르면 같고, 글 · 근거 · 승인된 답이 달라지면 다르다", () => {
    const a = ready(1, "a", "2026-12-10T00:00:00Z");
    const b = ready(2, "a", "2026-12-09T00:00:00Z");
    const sign = (rows: Parameters<typeof reviewBuckets>[0], item: string | null = null) => {
      const buckets = reviewBuckets(rows, () => item);
      return reviewUnitSignature([...buckets.conflicts, ...buckets.fresh][0]);
    };
    expect(sign([a, b])).toBe(sign([b, a]));
    expect(sign([a, b])).not.toBe(sign([a]));
    expect(sign([a])).not.toBe(sign([a], "item"));
    expect(sign([a])).not.toBe(sign([{ ...a, review: { ...a.review!, texts: { ko: "바뀜" } } }]));
  });

  it("대기 줄이 200개를 넘어도 목록이 잘리지 않는다", async () => {
    for (let n = 1; n <= 260; n += 1) service.tables.knowledge_candidates.push(reply(n, `reply ${n}`));
    const list = await listKnowledgeCandidates();
    expect(list.ok && list.candidates).toHaveLength(260);
  });

  it("승인 글 = 기본 언어 + 보는 언어 · 고쳤으면 고친 언어만", () => {
    const texts = { ko: "가", ja: "あ", en: "a" };
    expect(reviewApproveTexts({ texts }, null, "en", "ko").map((t) => t.lang)).toEqual(["ko", "en"]);
    expect(reviewApproveTexts({ texts }, " 고침 ", "ko", "ja")).toEqual([{ lang: "ko", body: "고침" }]);
    expect(reviewApproveTexts({ texts }, "  ", "ko", "ja")).toEqual([]);
  });

  it("정리 전 · 망가진 값은 null", () => {
    expect(readReview({ kind: "past_reply" })).toBeNull();
    expect(readReview({ review_state: "ready", review: "x" })).toMatchObject({ texts: {}, option: "" });
  });

  it("세 언어 문구 · 자리 표시가 같다", () => {
    const shape = (value: unknown): unknown =>
      typeof value === "string" ? [...value.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort() : Object.fromEntries(Object.entries(value as object).map(([k, v]) => [k, shape(v)]));
    expect(shape(kbReviewDictionary.ja)).toEqual(shape(kbReviewDictionary.ko));
    expect(shape(kbReviewDictionary.en)).toEqual(shape(kbReviewDictionary.ko));
    expect(JSON.stringify(kbReviewDictionary.ko)).not.toMatch(/[一-鿿]/);
  });
});

describe("서버 액션", () => {
  const excluded = (n: number, extra = {}) => reply(n, "code 7390", { status: "dismissed", body: { review_state: "excluded", review: { reason: "one_off" } }, ...extra });

  it("제외 내역 — 우리 회사 · AI 가 뺀 것만, 비밀 값은 가린다", async () => {
    service.tables.knowledge_candidates.push(excluded(1), excluded(2, { org: ORG_B }), reply(3, "x", { status: "dismissed", decided_by: USER }));
    const res = await listExcludedReplies();
    expect(res.ok && res.replies.map((r) => [r.id, r.answer])).toEqual([[cid(1), "code {entry_code_room}"]]);
    const list = await listKnowledgeCandidates();
    expect(list.ok && list.excludedCount).toBe(1);
  });

  it("되돌리면 다시 제외되지 않는다", async () => {
    service.tables.knowledge_candidates.push(excluded(1));
    expect(await restoreExcludedReply(cid(1))).toMatchObject({ ok: true });
    expect(rowOf(1)).toMatchObject({ status: "pending", draft_body: { review_keep: true } });
    expect(rowOf(1).draft_body.review_state).toBeUndefined();
    await run(model(() => ({ reusable: false }), () => []));
    expect(rowOf(1).status).toBe("pending");
    expect(await restoreExcludedReply(cid(1))).toMatchObject({ ok: false, error: "already_decided" });
  });

  it("되돌리기는 쓰기 권한 · 우리 회사만", async () => {
    service.tables.knowledge_candidates.push(excluded(1, { org: ORG_B }), excluded(2));
    expect(await restoreExcludedReply(cid(1))).toMatchObject({ ok: false, error: "not_found" });
    session.capabilities = [];
    expect(await restoreExcludedReply(cid(2))).toMatchObject({ ok: false, error: "forbidden" });
    expect(await listExcludedReplies()).toMatchObject({ ok: false, error: "forbidden" });
    session.capabilities = READ;
    expect(await restoreExcludedReply(cid(2))).toMatchObject({ ok: false, error: "forbidden" });
  });

  it("근거 번역 — 가린 글만 보내고, 실패하면 그 줄만 빠진다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "door 7390"), reply(2, "second"), reply(3, "other org", { org: ORG_B }));
    deepl.mockResolvedValueOnce({ status: "ok", text: "번역", chars: 9 }).mockResolvedValueOnce({ status: "budget_exhausted" });
    const res = await translatePastReplies([cid(1), cid(2), cid(3)]);
    expect(res.ok && Object.keys(res.translations)).toHaveLength(1);
    expect(deepl.mock.calls.map(([input]) => input.text).join()).not.toMatch(/7390|other org/);
    expect(service.tables.translation_usage).toHaveLength(1);
  });

  it("검토 한 건 승인 — 근거 줄이 모두 처리된다", async () => {
    service.tables.knowledge_candidates.push(reply(1, "a"), reply(2, "b"));
    const res = await approveKnowledgeCandidates({ candidateIds: [cid(1), cid(2)], item: { topicKey: "parking", scope: "org", texts: [{ lang: "ko", body: "주차 불가" }, { lang: "en", body: "No parking" }] } });
    expect(res.ok).toBe(true);
    expect([rowOf(1).status, rowOf(2).status]).toEqual(["approved", "approved"]);
  });
});

describe("v3 — 주소 · 빠진 내용 · 다른 주제의 숫자", () => {
  const places = [
    { id: BLD, code: "b1", name: "A", address: ["1-9-26 Sample-cho, Tokyo", "東京都見本町1丁目9番26号"] },
    { id: BLD_2, code: "b2", name: "B", address: ["15-8 Example-machi, Tokyo"] },
  ];
  const buildingsByAddress = (...args: Parameters<typeof addressMatches>) => [...new Set(addressMatches(...args).flat())].sort();
  const at = (answer: string, buildingHint: string | null = null) => ({ answer, buildingHint });
  const verdict = { reusable: true, topicKey: "wifi", buildingId: BLD as string | null, needsBuilding: false };

  it("답장에 적힌 주소가 모델이 고른 건물보다 먼저다", () => {
    const unknown = { ...verdict, buildingId: null, needsBuilding: true };
    expect(settlePlace(unknown, at("Our address is 15-8 Example-machi"), places)).toMatchObject({ buildingId: BLD_2, needsBuilding: false });
    expect(settlePlace(verdict, at("Our address is 15-8 Example-machi"), places)).toMatchObject({ buildingId: null, needsBuilding: true });
    expect(settlePlace(verdict, at("住所は見本町一丁目です。15-8 Example-machi ではありません。"), places)).toMatchObject({ buildingId: null, needsBuilding: true });
    expect(settlePlace(verdict, at("見本町1丁目9番26号です"), places)).toEqual(verdict);
    expect(settlePlace({ ...verdict, buildingId: "c" }, at("A: 1-9-26 Sample-cho / B: 15-8 Example-machi"), places)).toMatchObject({ buildingId: null, needsBuilding: true });
    expect(settlePlace(verdict, at("It takes 15-8 minutes"), places)).toEqual(verdict);
    expect(buildingsByAddress("Call 03-1111-2222", places)).toEqual([]);
  });

  it("회사 공통 답은 좁히지 않고, 묵은 건물과 주소가 다르면 사람에게 묻는다", () => {
    const all = { ...verdict, buildingId: null };
    expect(settlePlace(all, at("Keys are at the office: 15-8 Example-machi"), places)).toEqual(all);
    expect(settlePlace(verdict, at("The office is 15-8 Example-machi", BLD), places)).toMatchObject({ buildingId: null, needsBuilding: true });
  });
  it("같은 번지에 여러 동이면 모델이 고른 동을 그대로 둔다", () => {
    const twins = [{ ...places[0], address: ["30-11 Samplecho"] }, { ...places[1], address: ["30-11 Samplecho"] }];
    expect(settlePlace(verdict, at("The address is 30-11 Samplecho.", BLD), twins)).toEqual(verdict);
    expect(settlePlace({ ...verdict, buildingId: null, needsBuilding: true }, at("The address is 30-11 Samplecho."), twins)).toMatchObject({ buildingId: null, needsBuilding: true });
  });
  it("건물 주소가 둘 이상 적힌 답은 모델이 고른 건물도 믿지 않는다", () => {
    const both = at("Address: 15-8 Example-machi. Please note this is not 1-9-26 Sample-cho.");
    expect(settlePlace(verdict, both, places)).toMatchObject({ buildingId: null, needsBuilding: true });
    expect(settlePlace({ ...verdict, buildingId: null }, both, places)).toMatchObject({ buildingId: null, needsBuilding: false });
  });
  it.each([
    ["Up to 20 guests can stay.", true],
    ["最大20名様までご宿泊いただけます。", true],
    ["최대 네 명까지 묵으실 수 있습니다.", true],
    ["The fee is charged for 1 person per night.", false],
    ["Please change the number of guests on the booking site.", false],
    ["예약은 6개월 전에 열립니다.", false],
  ])("인원수가 적힌 답은 회사 공통으로 두지 않는다: %s", (text, limited) => {
    const all = { ...verdict, buildingId: null };
    expect(settlePlace(all, at(text), places)).toMatchObject({ buildingId: null, needsBuilding: limited });
    expect(settlePlace(all, at(text, BLD_2), places)).toMatchObject({ buildingId: null, needsBuilding: limited });
    expect(settlePlace(all, at(text), [places[0]])).toEqual(all);
  });
  it.each([
    ["Check-out can be extended 10:15-8:00", []],
    ["The desk is open 15-8", []],
    ["We are closed Dec 15-8", []],
    ["15-8 hrs", []],
    ["Tokyo 160-0007", []],
    ["15−8 Example-machi", [BLD_2]],
    ["1-9-26-301 Sample-cho", [BLD]],
    ["9 1-9-26, 見本町", [BLD]],
  ])("주소 읽기: %s", (text, ids) => {
    expect(buildingsByAddress(text, places)).toEqual(ids);
  });
  it.each([
    ["30-11 Arakicho, Shinjuku-ku, Tokyo", "In Tokyo, check-out can be extended 10:30-11:00."],
    ["東京都新宿区荒木町30-11", "新宿区の施設はチェックアウト10:30-11:00まで延長できます"],
    ["10-22 Kabukicho, Shinjuku-ku, Tokyo", "Our Tokyo front desk is open 10-22."],
    ["東京都新宿区歌舞伎町10-22", "東京の受付は10-22です"],
    ["12-25 Asakusa, Taito-ku, Tokyo", "We are closed 12-25 for all Tokyo properties"],
    ["東京都台東区浅草12-25", "京都へは12-25に移動します"],
    ["15-8 Yotsuya, Shinjuku-ku", "We are in Shinjuku. Fully booked Dec 15-8."],
    ["서울시 마포구 서교동 10-22", "서울 지점은 10-22시 운영"],
    ["2-10 Sample, Room 301, Osaka", "Room rate for 2-10 guests"],
    ["10-22 Sample Building, Osaka", "The building is open 10-22"],
    ["3-1 Marunouchi, Chiyoda-ku, Tokyo", "Tokyo won 3-1"],
    ["Shinjuku-ku 10-22, Tokyo", "Shinjuku desk 10-22"],
    ["東京都新宿区見本町10-22 ホテル", "ホテルのフロントは10-22です"],
    ["東京都新宿区見本町10-22 ビル", "このビルは10-22の間開いています"],
    ["서울시 마포구 10-22 호텔", "호텔 프런트는 10-22 운영합니다"],
    ["Tokyo, Taito City, Asakusa, 12−25 日本", "日本では12-25は祝日ではありません"],
    ["Osaka, Chuo-ku 2-10 大阪", "大阪のお部屋は2-10名様用です"],
  ])("도시 · 구 이름과 시간 · 날짜만으로는 주소가 아니다: %s", (address, text) => {
    expect(buildingsByAddress(text, [{ id: BLD, address: [address] }])).toEqual([]);
  });
  it.each([
    ["30-11 Arakicho, Shinjuku-ku, Tokyo", "Address: 30-11 Araki-cho, Tokyo"],
    ["Arakicho 30-11, Shinjuku-ku, Tokyo", "It is Arakicho 30-11."],
    ["1 Chome-30-11 Samplemachi, Shinjuku City, Tokyo 160-0000", "We are at 1-chome 30-11 Sample-machi."],
    ["〒160-0000 Tokyo, Shinjuku City, Samplecho, 1 Chome−30−11 見本ビル", "Address: 1-30-11 Samplecho, Shinjuku"],
    ["Tokyo, Shinjuku City, Samplecho, 30−11 見本ビル", "東京都新宿区見本町30-11 見本ビル"],
    ["서울시 마포구 30-11 견본빌딩", "주소: 30-11 견본빌딩"],
    ["東京都新宿区市谷30-11", "住所は新宿区市谷30番11号です"],
    ["서울시 마포구 서교동 10-22", "주소는 마포구 서교동 10-22 입니다"],
  ])("동네 이름과 번지가 같이 있으면 주소다: %s", (address, text) => {
    expect(buildingsByAddress(text, [{ id: BLD, address: [address] }])).toEqual([BLD]);
  });
  it("번지가 같은 옆 동네 · 앞부분만 같은 번지는 다른 건물이다", () => {
    const near = [{ id: BLD, address: ["15-8 Yotsuya, Shinjuku-ku"] }, { id: BLD_2, address: ["15-8 Arakicho, Shinjuku-ku"] }];
    expect(buildingsByAddress("15-8 Yotsuya, Shinjuku-ku", near)).toEqual([BLD]);
    const prefix = [{ id: BLD, address: ["1-9 Arakicho"] }, { id: BLD_2, address: ["1-9-26 Arakicho"] }];
    expect(buildingsByAddress("1-9-26 Arakicho", prefix)).toEqual([BLD_2]);
    expect(buildingsByAddress("1-9-27 Arakicho", [prefix[1]])).toEqual([]);
  });
  it("시간 단위로 시작하는 동네 이름도 읽는다", () => {
    expect(buildingsByAddress("5-1-2 Minami-Aoyama", [{ id: BLD, address: ["5-1-2 Minami-Aoyama, Minato-ku"] }])).toEqual([BLD]);
  });

  it("건물이 하나뿐인 회사는 건물을 묻지 않는다", () => {
    const unknown = { ...verdict, buildingId: null, needsBuilding: true };
    expect(settlePlace(unknown, at("The heater is on the wall"), places.slice(0, 1))).toMatchObject({ buildingId: BLD, needsBuilding: false });
    expect(settlePlace(unknown, at("The heater is on the wall"), places)).toEqual(unknown);
  });

  it("새 답에서 빠지거나 바뀐 문장만 알린다", () => {
    const current = { en: "Late check-out is until 1:00 PM. Requests made by 7:00 PM the day before get the lower rate. Staff confirm the exact fee." };
    expect(lostSentences(current, { en: "Late check-out is until 1 PM. Staff will confirm the exact fee." }, "ko", "en")).toEqual(["Requests made by 7:00 PM the day before get the lower rate."]);
    expect(lostSentences(current, { en: `${current.en} Luggage can stay.` }, "ko", "en")).toEqual([]);
    expect(lostSentences(current, { ko: "늦은 체크아웃은 오후 1시까지입니다." }, "ko", "ko")).toEqual([]);
  });

  it("표기만 다른 숫자 · 번호 목록 · a.m. 은 빠진 내용이 아니다", () => {
    const current = { en: "1. The fee is 3,000 yen.\n2. Breakfast ends at 11 a.m. on weekdays." };
    expect(lostSentences(current, { en: "The fee is 3000 yen. Breakfast ends at 11 AM on weekdays." }, "en", "en")).toEqual([]);
  });
  it.each([
    ["Check-in starts at 3 PM, and early check-in depends on room availability.", "Check-out is by 11 AM, and late check-out depends on room availability."],
    ["The large family room on the second floor has beds for 4 guests.", "The large family room on the third floor has beds for 2 guests."],
    ["The front desk lounge is open until 10:00 PM on weekdays.", "The front desk lounge is open until 8:00 PM on weekends."],
  ])("다른 경우의 이야기는 부딪히지 않는다: %s", (a, b) => {
    const entry = (id: string, topicKey: string, en: string) => ({ id, topicKey, buildingId: null, approved: false, texts: { en } });
    expect(findClashes([entry("a", "wifi", a), entry("b", "parking", b)], "en").size).toBe(0);
  });
  it("부딪히는 문장은 답마다 세 개까지 · 300개도 빠르게", () => {
    const many = Array.from({ length: 300 }, (_, i) => ({ ...sign(`s${i}`, `t${i}`, (i % 11) + 1) }));
    const started = Date.now();
    const found = findClashes(many, "ko");
    expect(Math.max(...[...found.values()].map((list) => list.length))).toBe(3);
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  const sign = (id: string, topicKey: string, hour: number, extra = {}) => ({
    id, topicKey, buildingId: null as string | null, approved: false,
    texts: { en: `Welcome. Please hang the cleaning sign on your door before ${hour}:00 AM for trash and towel service.`, ko: `환영합니다. 오전 ${hour}시 전에 청소 표지판을 문에 걸어 주세요.` }, ...extra,
  });
  it("다른 주제에 같은 이야기의 숫자가 다르면 양쪽에 알린다", () => {
    const found = findClashes([sign("a", "wifi", 9), sign("b", "parking", 11)], "ko");
    expect(found.get("a")).toEqual([{ topicKey: "parking", buildingId: null, approved: false, sentence: "오전 11시 전에 청소 표지판을 문에 걸어 주세요." }]);
    expect(found.get("b")).toHaveLength(1);
  });
  it.each([
    ["숫자가 같다", sign("b", "parking", 9)],
    ["같은 주제", sign("b", "wifi", 11)],
    ["다른 건물", sign("b", "parking", 11, { buildingId: BLD_2 })],
    ["다른 이야기", { ...sign("b", "parking", 11), texts: { en: "Breakfast is served until 11:00 AM in the lounge on weekdays." } }],
  ])("알리지 않는다: %s", (_name, other) => {
    expect(findClashes([sign("a", "wifi", 9, { buildingId: BLD }), other], "ko").size).toBe(0);
  });
  it("승인된 답과 부딪히면 목록에 붙어 온다", async () => {
    liveItem("x");
    service.tables.knowledge_item_texts[0] = { ...service.tables.knowledge_item_texts[0], lang: "en", body: sign("a", "wifi", 9).texts.en };
    const texts = sign("b", "wifi", 11).texts;
    service.tables.knowledge_candidates.push(reply(1, texts.en, { topic_key: "wifi", body: { review_state: "ready", review: { v: 1, option: cid(1), texts } } }));
    const res = await listKnowledgeCandidates();
    expect(res.ok && res.candidates[0].review?.clashes).toMatchObject([{ topicKey: "checkin_time", approved: true }]);
  });

  it("비교에 실패해도 목록은 열린다", async () => {
    const texts = sign("b", "wifi", 11).texts;
    service.tables.knowledge_candidates.push(reply(1, texts.en, { topic_key: "wifi", body: { review_state: "ready", review: { v: 1, option: cid(1), texts } } }));
    const from = service.client.from.bind(service.client);
    const spy = vi.spyOn(service.client, "from").mockImplementation(((table: string) => {
      if (table === "knowledge_items") throw new Error("down");
      return from(table as never);
    }) as never);
    const res = await listKnowledgeCandidates();
    spy.mockRestore();
    expect(res.ok && res.candidates).toHaveLength(1);
  });

  it.each([
    ["문 바깥쪽 도어knob에 있습니다", "ko", true],
    ["駐車場のlockerを使えます", "ja", true],
    ["YouTube와 Netflix, {entry_code_room}, https://example.com/guide", "ko", false],
    ["Use the locker", "en", false],
    ["비밀번호: welcome", "ko", false],
    ["SSID: hotel-guest-5g, wifi는 무료입니다. www.example.io/guide", "ko", false],
  ])("번역 안 된 낱말: %s", (text, lang, expected) => expect(hasForeignWords(text, lang)).toBe(expected));

  const varies = (text: string) => {
    const hours = (text.match(/\d+:\d+/g) ?? []).join(", ");
    return { varies_ko: `객실에 따라 ${hours}까지`, varies_ja: `客室により${hours}まで`, varies_en: text };
  };
  const mergeWith = (options: unknown[], extra: Record<string, string>) =>
    vi.fn(async (request: { schema: { properties: Record<string, unknown> } }) => ({
      ok: true, model: "test", usage: {},
      parsed: "replies" in request.schema.properties ? { replies: [1, 2].map((n) => ({ n, reusable: true, topic: "checkin_time", place: "all" })) } : { options, ...extra },
    }) as never);
  it.each([
    ["값이 갈리면 저장", [option([1], "Until 12:00"), option([2], "Until 13:00")], "Until 12:00 or 13:00, depending on the room", true],
    ["지어낸 숫자는 버림", [option([1], "Until 12:00"), option([2], "Until 13:00")], "Until 12:00 or 17:00, depending on the room", false],
    ["갈리지 않으면 버림", [option([1, 2], "Until 12:00")], "Until 12:00 or 13:00", false],
  ])("건물 · 객실마다 다른 답: %s", async (_name, options, text, kept) => {
    service.tables.knowledge_candidates.push(reply(1, "Until 12:00"), reply(2, "Until 13:00"));
    await run(mergeWith(options, varies(text)));
    const view = toKbCandidate(rowOf(1) as never);
    expect(Object.keys(view.review?.varies ?? {}).length).toBe(kept ? 3 : 0);
    const views = [rowOf(1), rowOf(2)].map((row) => toKbCandidate(row as never));
    const [unit] = Object.values(reviewBuckets(views, () => null)).flat() as Array<{ varies: Record<string, string> }>;
    expect(unit.varies.en ?? null).toBe(kept ? text : null);
  });
});
