import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import { KB_ACTION_CAPABILITY, canDoKbAction } from "@/config/ai-guest-policy";
import {
  itemState,
  normalizeItemInput,
  placeholdersOf,
  replaceSecretValues,
  resolveKbItems,
  toKbCandidate,
  translatedLangsOf,
  type ResolvableItem,
} from "@/lib/ai/kb-model";

vi.mock("server-only", () => ({}));

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const BLD = "b1000000-0000-4000-8000-000000000001";
const BLD_2 = "b2000000-0000-4000-8000-000000000002";
const BLD_B = "bb000000-0000-4000-8000-000000000003";
const PROP = "c1000000-0000-4000-8000-000000000001";
const ROOM = "d1000000-0000-4000-8000-000000000001";
const ROOM_B = "d2000000-0000-4000-8000-000000000002";
const ITEM = "e1000000-0000-4000-8000-000000000001";
const ITEM_B = "e2000000-0000-4000-8000-000000000002";
const CAND_1 = "f1000000-0000-4000-8000-000000000001";
const CAND_2 = "f2000000-0000-4000-8000-000000000002";
const CAND_B = "f3000000-0000-4000-8000-000000000003";
const HANDOFF = "a1000000-0000-4000-8000-000000000001";
const CONV = "a2000000-0000-4000-8000-000000000002";

const ADMIN_CAPS = ["guest_messages.view", "guest_messages.reply", "guest_messages.manage"];
const MANAGER_CAPS = ["guest_messages.view", "guest_messages.reply"];
const STAFF_CAPS: string[] = [];

type FakeSession = {
  organization: { id: string };
  user: { id: string; preferredLanguage: string };
  capabilities: string[];
  supportMode: unknown;
};
let session: FakeSession;
let service: ReturnType<typeof createFakeSupabase>;

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: vi.fn(async () => session),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => service.client }));
vi.mock("@/lib/buildings/catalog", () => {
  const records = [
    { id: "b1000000-0000-4000-8000-000000000001", canonicalName: "건물A" },
    { id: "b2000000-0000-4000-8000-000000000002", canonicalName: "건물B" },
  ];
  return {
    getOrgBuildingCatalog: vi.fn(async (org: string) =>
      org === "11111111-1111-4111-8111-111111111111"
        ? { list: records, all: records, byId: new Map(records.map((r) => [r.id, r])) }
        : { list: [], all: [], byId: new Map() },
    ),
    getOrgBuildingNames: vi.fn(async () => ({})),
  };
});
vi.mock("@/lib/guest-messages/guest-info-server", () => ({
  loadBuildingGuestInfos: vi.fn(async () => [
    {
      canonicalName: "건물A",
      guestInfo: { wifiName: "FoldyNet-5G", wifiPassword: "sunny2026" },
      sharedAccess: [{ code: "4821" }],
      roomAccess: [{ roomLabel: "101", code: "7390" }],
    },
  ]),
}));

import {
  approveKnowledgeCandidates,
  createCandidateFromHandoff,
  createKnowledgeItem,
  createKnowledgeTopic,
  deleteKnowledgeItem,
  dismissKnowledgeCandidates,
  endKnowledgeItem,
  getKnowledgeItem,
  listKnowledgeBase,
  listKnowledgeCandidates,
  updateKnowledgeItem,
} from "@/actions/knowledge-base";
import {
  assignRoomAccessCode,
  deleteRoomAccessCode,
  listRoomAccessCodes,
  revealRoomAccessCode,
  saveRoomAccessCode,
} from "@/actions/room-access-codes";

function item(overrides: Record<string, unknown>) {
  return {
    id: ITEM,
    organization_id: ORG,
    scope: "org",
    building_id: null,
    room_id: null,
    topic_key: "checkin_time",
    status: "approved",
    audience: "booked",
    source: "manual",
    source_ref: null,
    valid_from: null,
    valid_until: null,
    version: 1,
    approved_at: "2026-12-01T00:00:00Z",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

function text(itemId: string, lang: string, body: string, org = ORG) {
  return { id: `${itemId}-${lang}`, organization_id: org, item_id: itemId, lang, body, machine_translated: false };
}

function candidate(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    organization_id: ORG,
    source: "handoff",
    source_ref: `handoff:${id}`,
    topic_key: "parking",
    building_id: BLD,
    room_id: null,
    draft_body: { question: "주차 돼요?", answer: "건물 앞 코인 주차장을 쓰세요." },
    status: "pending",
    item_id: null,
    decided_by: null,
    decided_at: null,
    created_at: "2026-12-10T00:00:00Z",
    ...overrides,
  };
}

type Rows = Record<string, Array<Record<string, unknown>>>;
/** 가짜 Vault — 값은 표 밖(이 Map)에만. 진짜 DB 함수 규칙(권한 · 조직 · 기록)은 scripts/dev/ai-msg-e0-role-sim.sql 이 본다. */
let vault: Map<string, string>;
const MANAGE_ACTORS = new Set(["admin"]);

function accessCodeRpcs() {
  return {
    write_access_code: (args: Record<string, unknown>, tables: Rows) => {
      if (!MANAGE_ACTORS.has(String(args.p_actor))) return { data: null, error: { code: "42501" } };
      const rows = (tables.access_codes ??= []);
      let row = rows.find(
        (r) =>
          r.organization_id === args.p_organization_id &&
          r.building_id === args.p_building_id &&
          r.room_id === args.p_room_id &&
          r.kind === args.p_kind &&
          !r.needs_review,
      );
      if (!row) {
        row = {
          id: `ac00000${rows.length}-0000-4000-8000-000000000000`,
          organization_id: args.p_organization_id,
          building_id: args.p_building_id,
          room_id: args.p_room_id,
          kind: args.p_kind,
          audience: "guest",
          needs_review: false,
          source_label: null,
          updated_at: "2026-12-15T00:00:00Z",
        };
        rows.push(row);
      }
      const secret = String(args.p_secret).trim();
      vault.set(String(row.id), secret);
      row.last2 = secret.length >= 4 ? secret.slice(-2) : null;
      row.updated_by = args.p_actor;
      return { data: row.id, error: null };
    },
    reveal_access_codes: (args: Record<string, unknown>, tables: Rows) => {
      if (args.p_reason === "staff_view" && !MANAGE_ACTORS.has(String(args.p_actor))) return { data: null, error: { code: "42501" } };
      const ids = args.p_code_ids as string[];
      const rows = (tables.access_codes ?? []).filter((r) => r.organization_id === args.p_organization_id && ids.includes(String(r.id)));
      const log = (tables.access_code_reveals ??= []);
      for (const r of rows) {
        log.push({ organization_id: r.organization_id, code_id: r.id, room_id: r.room_id, kind: r.kind, reason: args.p_reason, viewer_user_id: args.p_actor });
      }
      return { data: rows.map((r) => ({ code_id: r.id, secret: vault.get(String(r.id)) })), error: null };
    },
    mask_access_codes: (args: Record<string, unknown>, tables: Rows) => {
      const values = (tables.access_codes ?? [])
        .filter((r) => r.organization_id === args.p_organization_id)
        .map((r) => ({ value: vault.get(String(r.id)) ?? "", token: r.kind === "entry" ? "{entry_code_room}" : "{wifi}" }))
        .filter((v) => v.value.length >= 3);
      return {
        data: (args.p_texts as string[]).map((t) => values.reduce((acc, v) => acc.split(v.value).join(v.token), t)),
        error: null,
      };
    },
  };
}

function seed(extra: Record<string, unknown[]> = {}) {
  vault = new Map();
  const usage = (args: Record<string, unknown>, tables: Record<string, Array<Record<string, unknown>>>) => {
    const counts = new Map<string, number>();
    for (const run of tables.ai_runs ?? []) {
      if (run.organization_id !== args.p_organization_id) continue;
      if (String(run.created_at) < String(args.p_since)) continue;
      if (run.eval_set_id) continue;
      for (const id of run.kb_item_ids as string[]) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    const only = args.p_item_ids as string[] | undefined;
    return {
      data: [...counts].filter(([id]) => !only || only.includes(id)).map(([item_id, uses]) => ({ item_id, uses })),
      error: null,
    };
  };
  service = createFakeSupabase(
    {
      organizations: [
        { id: ORG, timezone: "Asia/Tokyo", default_locale: "ko" },
        { id: ORG_B, timezone: "Asia/Tokyo", default_locale: "en" },
      ],
      ai_org_settings: [{ organization_id: ORG, languages: ["ko", "ja", "en"] }],
      properties: [{ id: PROP, organization_id: ORG, building_id: BLD }],
      rooms: [
        { id: ROOM, organization_id: ORG, property_id: PROP, room_label: "101" },
        { id: ROOM_B, organization_id: ORG_B, property_id: "x", room_label: "B1" },
      ],
      knowledge_items: [item({}), item({ id: ITEM_B, organization_id: ORG_B })],
      knowledge_item_texts: [text(ITEM, "ko", "체크인은 15시부터예요."), text(ITEM_B, "en", "Check-in 3pm.", ORG_B)],
      knowledge_topics_custom: [],
      knowledge_candidates: [candidate(CAND_1), candidate(CAND_2), candidate(CAND_B, { organization_id: ORG_B })],
      ai_runs: [
        { id: "r1", organization_id: ORG, created_at: new Date().toISOString(), eval_set_id: null, kb_item_ids: [ITEM] },
        { id: "r2", organization_id: ORG, created_at: new Date().toISOString(), eval_set_id: null, kb_item_ids: [ITEM] },
        { id: "r3", organization_id: ORG, created_at: new Date().toISOString(), eval_set_id: "eval", kb_item_ids: [ITEM] },
        { id: "r4", organization_id: ORG, created_at: "2026-01-01T00:00:00Z", eval_set_id: null, kb_item_ids: [ITEM] },
        { id: "r5", organization_id: ORG_B, created_at: new Date().toISOString(), eval_set_id: null, kb_item_ids: [ITEM] },
      ],
      ai_handoffs: [
        {
          id: HANDOFF,
          organization_id: ORG,
          status: "resolved",
          conversation_id: CONV,
          building_id: BLD,
          reason_code: "no_evidence",
          created_at: "2026-12-14T02:00:00.000Z",
        },
      ],
      guest_conversations: [{ id: CONV, organization_id: ORG, room_id: ROOM }],
      guest_messages: [
        { id: "m1", organization_id: ORG, conversation_id: CONV, direction: "guest", body: "와이파이 비번이 뭐예요?", sent_at: "2026-12-14T01:59:00.000Z" },
        { id: "m2", organization_id: ORG, conversation_id: CONV, direction: "host", body: "와이파이는 FoldyNet-5G / sunny2026 입니다.", sent_at: "2026-12-14T02:10:00.000Z" },
      ],
      ...extra,
    },
    { ai_kb_usage_counts: usage, ...accessCodeRpcs() },
  );
}

const asAdmin = () => (session = { organization: { id: ORG }, user: { id: "admin", preferredLanguage: "ko" }, capabilities: ADMIN_CAPS, supportMode: null });
const asManager = () => (session = { organization: { id: ORG }, user: { id: "manager", preferredLanguage: "ko" }, capabilities: MANAGER_CAPS, supportMode: null });

beforeEach(() => {
  seed();
  asAdmin();
});

describe("권한 표(KB_ACTION_CAPABILITY)", () => {
  it("읽기 = 보기 · 쓰기 = 답장 · 지우기 = 관리", () => {
    expect(KB_ACTION_CAPABILITY).toMatchObject({ read: "guest_messages.view", write: "guest_messages.reply", delete: "guest_messages.manage" });
    expect(canDoKbAction("write", MANAGER_CAPS, null)).toBe(true);
    expect(canDoKbAction("delete", MANAGER_CAPS, null)).toBe(false);
    expect(canDoKbAction("read", STAFF_CAPS, null)).toBe(false);
    expect(canDoKbAction("read", ADMIN_CAPS, { grantId: "g" })).toBe(true);
    expect(canDoKbAction("write", ADMIN_CAPS, { grantId: "g" })).toBe(false);
  });

  it("매니저는 쓰기 · 승인 O, 지우기는 forbidden", async () => {
    asManager();
    expect(await deleteKnowledgeItem(ITEM)).toEqual({ ok: false, error: "forbidden" });
    expect(service.tables.knowledge_items.some((row) => row.id === ITEM)).toBe(true);
    const created = await createKnowledgeItem({ topicKey: "parking", scope: "org", texts: [{ lang: "ko", body: "주차장은 없어요." }] });
    expect(created.ok).toBe(true);
    const dismissed = await dismissKnowledgeCandidates([CAND_1]);
    expect(dismissed).toEqual({ ok: true, dismissedCandidateIds: [CAND_1] });
  });

  it("보기 권한 없는 직원은 읽기도 forbidden", async () => {
    session = { ...session, capabilities: STAFF_CAPS };
    expect(await listKnowledgeBase()).toEqual({ ok: false, error: "forbidden" });
    expect(await listKnowledgeCandidates()).toEqual({ ok: false, error: "forbidden" });
  });

  it("지원 보기는 읽기만 — 쓰기 · 지우기 forbidden", async () => {
    session = { ...session, supportMode: { grantId: "g" } };
    const grid = await listKnowledgeBase();
    expect(grid.ok && grid.grid.supportView && !grid.grid.canWrite && !grid.grid.canDelete).toBe(true);
    expect(await createKnowledgeItem({ topicKey: "parking", scope: "org", texts: [{ lang: "ko", body: "x" }] })).toEqual({ ok: false, error: "forbidden" });
    expect(await deleteKnowledgeItem(ITEM)).toEqual({ ok: false, error: "forbidden" });
    expect(await approveKnowledgeCandidates({ candidateIds: [CAND_1], item: {} })).toEqual({ ok: false, error: "forbidden" });
  });

  it("어드민은 지우기 O(하드 삭제)", async () => {
    expect(await deleteKnowledgeItem(ITEM)).toEqual({ ok: true, id: ITEM });
    expect(service.tables.knowledge_items.some((row) => row.id === ITEM)).toBe(false);
  });
});

describe("조직 격리", () => {
  it("목록에는 내 회사 항목 · 후보만", async () => {
    const grid = await listKnowledgeBase();
    expect(grid.ok).toBe(true);
    if (!grid.ok) return;
    expect(grid.grid.items.map((row) => row.id)).toEqual([ITEM]);
    expect(grid.grid.pendingCount).toBe(2);
    const candidates = await listKnowledgeCandidates();
    expect(candidates.ok && candidates.candidates.map((row) => row.id).sort()).toEqual([CAND_1, CAND_2]);
  });

  it("다른 회사 항목 · 후보 · 방은 not_found / invalid", async () => {
    expect(await getKnowledgeItem(ITEM_B)).toEqual({ ok: false, error: "not_found" });
    expect(await deleteKnowledgeItem(ITEM_B)).toEqual({ ok: false, error: "not_found" });
    expect(service.tables.knowledge_items.some((row) => row.id === ITEM_B)).toBe(true);
    expect(await approveKnowledgeCandidates({ candidateIds: [CAND_B], item: { topicKey: "parking", scope: "org", texts: [{ lang: "ko", body: "x" }] } })).toEqual({
      ok: false,
      error: "not_found",
    });
    expect(await createKnowledgeItem({ topicKey: "parking", scope: "room", roomId: ROOM_B, texts: [{ lang: "ko", body: "x" }] })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await createKnowledgeItem({ topicKey: "parking", scope: "building", buildingId: BLD_B, texts: [{ lang: "ko", body: "x" }] })).toEqual({
      ok: false,
      error: "invalid",
    });
    const dismissed = await dismissKnowledgeCandidates([CAND_B]);
    expect(dismissed).toEqual({ ok: true, dismissedCandidateIds: [] });
  });
});

describe("표 칸 · 쓰인 횟수 · 번역 표시", () => {
  it("지난 30일 · 시험 실행 제외 · 다른 회사 제외로 센다", async () => {
    const grid = await listKnowledgeBase();
    expect(grid.ok && grid.grid.items[0].usage30d).toBe(2);
    const detail = await getKnowledgeItem(ITEM);
    expect(detail.ok && detail.item.usage30d).toBe(2);
  });

  it("빠진 언어는 「번역」 · 기본 언어 · 기본 주제 20개 + 건물 · 방", async () => {
    const grid = await listKnowledgeBase();
    expect(grid.ok).toBe(true);
    if (!grid.ok) return;
    expect(grid.grid.baseLang).toBe("ko");
    expect(grid.grid.items[0].translatedLangs).toEqual(["ja", "en"]);
    expect(grid.grid.topics.filter((topic) => !topic.custom)).toHaveLength(20);
    expect(grid.grid.buildings.map((b) => [b.id, b.rooms.map((r) => r.id)])).toEqual([
      [BLD, [ROOM]],
      [BLD_2, []],
    ]);
    expect(grid.grid.canWrite && grid.grid.canDelete).toBe(true);
  });
});

describe("항목 쓰기", () => {
  it("글 속 실제 와이파이 · 출입 번호는 자리 표시로 바꿔 저장(maskedSecrets)", async () => {
    const result = await createKnowledgeItem({
      topicKey: "wifi",
      scope: "room",
      roomId: ROOM,
      texts: [{ lang: "ko", body: "와이파이 FoldyNet-5G 비밀번호 sunny2026, 문 번호 7390" }],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.maskedSecrets).toBe(true);
    expect(result.item.buildingId).toBe(BLD);
    const body = result.item.texts[0].body;
    expect(body).not.toMatch(/sunny2026|FoldyNet|7390/);
    expect(result.item.placeholders).toEqual(["{wifi}", "{entry_code_room}"]);
  });

  it("모르는 비밀번호 꼴은 secret_like 로 거절", async () => {
    const result = await createKnowledgeItem({ topicKey: "wifi", scope: "org", texts: [{ lang: "en", body: "The wifi password is 99887766" }] });
    expect(result).toEqual({ ok: false, error: "secret_like", langs: ["en"] });
  });

  it("같은 칸에 겹치는 항목은 conflict → replacesItemId 로 옛 항목을 전날로 끝내고 더함", async () => {
    const plain = await createKnowledgeItem({ topicKey: "checkin_time", scope: "org", texts: [{ lang: "ko", body: "16시부터" }] });
    expect(plain).toEqual({ ok: false, error: "conflict", conflictItemId: ITEM });
    const replaced = await createKnowledgeItem({
      topicKey: "checkin_time",
      scope: "org",
      validFrom: "2027-01-01",
      replacesItemId: ITEM,
      texts: [{ lang: "ko", body: "16시부터" }],
    });
    expect(replaced.ok && replaced.endedItemId).toBe(ITEM);
    const old = service.tables.knowledge_items.find((row) => row.id === ITEM);
    expect(old?.valid_until).toBe("2026-12-31");
    expect(old?.version).toBe(2);
  });

  it("고치기 — 버전이 다르면 stale · 글 바꾸면 빠진 언어 글은 지움", async () => {
    service.tables.knowledge_item_texts.push(text(ITEM, "ja", "15時から"));
    expect(await updateKnowledgeItem({ id: ITEM, expectedVersion: 9, texts: [{ lang: "ko", body: "x" }] })).toEqual({ ok: false, error: "stale" });
    const result = await updateKnowledgeItem({ id: ITEM, expectedVersion: 1, texts: [{ lang: "ko", body: "체크인은 15시, 짐은 미리 맡겨도 돼요." }] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.item.version).toBe(2);
    expect(result.item.texts.map((t) => t.lang)).toEqual(["ko"]);
  });

  it("날짜로 끝내기 — 시작일보다 앞이면 invalid", async () => {
    service.tables.knowledge_items[0].valid_from = "2026-12-10";
    expect(await endKnowledgeItem({ id: ITEM, endDate: "2026-12-01", expectedVersion: 1 })).toEqual({ ok: false, error: "invalid" });
    const ended = await endKnowledgeItem({ id: ITEM, endDate: "2026-12-20", expectedVersion: 1 });
    expect(ended.ok && ended.item.validUntil).toBe("2026-12-20");
  });

  it("모르는 주제 · 꼴이 틀린 입력은 invalid", async () => {
    expect(await createKnowledgeItem({ topicKey: "c.unknown00", scope: "org", texts: [{ lang: "ko", body: "x" }] })).toEqual({ ok: false, error: "invalid" });
    expect(await createKnowledgeItem({ topicKey: "parking", scope: "building", texts: [{ lang: "ko", body: "x" }] })).toEqual({ ok: false, error: "invalid" });
  });
});

describe("후보", () => {
  const merged = { topicKey: "parking", scope: "building", buildingId: BLD, texts: [{ lang: "ko", body: "건물 앞 코인 주차장(1시간 300엔)을 쓰세요." }] };

  it("합쳐 승인 — 후보 둘 → 항목 하나, 후보는 approved + item_id", async () => {
    const result = await approveKnowledgeCandidates({ candidateIds: [CAND_1, CAND_2], item: merged });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.approvedCandidateIds).toEqual([CAND_1, CAND_2]);
    expect(result.item.source).toBe("staff_edit");
    const rows = service.tables.knowledge_candidates.filter((row) => row.organization_id === ORG);
    expect(rows.every((row) => row.status === "approved" && row.item_id === result.item.id)).toBe(true);
  });

  it("이미 결정된 후보가 섞이면 already_decided · 아무것도 바뀌지 않음", async () => {
    service.tables.knowledge_candidates[1].status = "dismissed";
    expect(await approveKnowledgeCandidates({ candidateIds: [CAND_1, CAND_2], item: merged })).toEqual({ ok: false, error: "already_decided" });
    expect(service.tables.knowledge_candidates[0].status).toBe("pending");
    expect(service.tables.knowledge_items.filter((row) => row.organization_id === ORG)).toHaveLength(1);
  });

  it("항목 저장이 막히면(conflict) 후보 잡은 것을 되돌린다", async () => {
    const result = await approveKnowledgeCandidates({
      candidateIds: [CAND_1],
      item: { topicKey: "checkin_time", scope: "org", texts: [{ lang: "ko", body: "x" }] },
    });
    expect(result).toEqual({ ok: false, error: "conflict", conflictItemId: ITEM });
    expect(service.tables.knowledge_candidates[0]).toMatchObject({ status: "pending", decided_by: null });
  });

  it("후보 목록은 비밀 값 대신 자리 표시", async () => {
    service.tables.knowledge_candidates[0].draft_body = { question: "wifi?", answer: "비번은 sunny2026 입니다" };
    const list = await listKnowledgeCandidates();
    const first = list.ok ? list.candidates.find((c) => c.id === CAND_1) : null;
    expect(first?.answer).toBe("비번은 {wifi} 입니다");
  });

  it("닫힌 넘긴 일 → 후보(방 · 마지막 직원 답장) · 두 번째는 created false", async () => {
    asManager();
    const result = await createCandidateFromHandoff({ handoffId: HANDOFF, topicKey: "wifi" });
    expect(result.ok && result.created).toBe(true);
    const row = service.tables.knowledge_candidates.find((c) => c.source_ref === `handoff:${HANDOFF}`);
    expect(row).toMatchObject({ room_id: ROOM, building_id: BLD, topic_key: "wifi" });
    expect((row?.draft_body as { answer: string }).answer).toBe("와이파이는 {wifi} / {wifi} 입니다.");
    const again = await createCandidateFromHandoff({ handoffId: HANDOFF });
    expect(again.ok && !again.created && again.candidateId === (result.ok ? result.candidateId : "")).toBe(true);
  });

  it("넘긴 일 후보 답은 서버가 읽은 실제 보낸 글만 — 다른 글은 invalid, 저장 전 저장소 · 비밀 값 가리기", async () => {
    const STORED = "SIMVAL-9055";
    asAdmin();
    await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "entry", value: STORED });
    service.tables.guest_messages.push({
      id: "m3",
      organization_id: ORG,
      conversation_id: CONV,
      direction: "host",
      body: `현관은 ${STORED} 이고 와이파이 비번은 sunny2026 이에요.`,
      sent_at: "2026-12-14T02:20:00.000Z",
    });
    asManager();
    expect(await createCandidateFromHandoff({ handoffId: HANDOFF, answer: "아무 글이나 지어낸 답" })).toEqual({ ok: false, error: "invalid" });
    expect(service.tables.knowledge_candidates.some((c) => c.source_ref === `handoff:${HANDOFF}`)).toBe(false);
    const result = await createCandidateFromHandoff({ handoffId: HANDOFF, answer: `현관은 ${STORED} 이고 와이파이 비번은 sunny2026 이에요.` });
    expect(result.ok && result.created).toBe(true);
    const row = service.tables.knowledge_candidates.find((c) => c.source_ref === `handoff:${HANDOFF}`);
    const answer = (row?.draft_body as { answer: string }).answer;
    expect(answer).not.toContain(STORED);
    expect(answer).not.toContain("sunny2026");
    expect(answer).toContain("{entry_code_room}");
  });

  it("안 닫힌 넘긴 일은 not_closed", async () => {
    service.tables.ai_handoffs[0].status = "claimed";
    expect(await createCandidateFromHandoff({ handoffId: HANDOFF })).toEqual({ ok: false, error: "not_closed" });
  });
});

describe("주제 더하기", () => {
  it("키는 서버가 만들고(c.…) 이름만 받는다", async () => {
    const result = await createKnowledgeTopic({ name: { ko: "반려동물", en: "Pets" } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.topic.key).toMatch(/^c\.[0-9a-f]{12}$/);
    expect(result.topic.name).toBe("반려동물");
    expect(service.tables.knowledge_topics_custom[0]).toMatchObject({ organization_id: ORG, key: result.topic.key });
    expect(await createKnowledgeTopic({ name: { ko: "  " } })).toEqual({ ok: false, error: "invalid" });
  });
});

describe("순수 규칙", () => {
  const base: Omit<ResolvableItem, "id" | "scope" | "buildingId" | "roomId"> = {
    topicKey: "wifi",
    status: "approved",
    audience: "booked",
    validFrom: null,
    validUntil: null,
  };
  const items: ResolvableItem[] = [
    { ...base, id: "org", scope: "org", buildingId: null, roomId: null },
    { ...base, id: "bld", scope: "building", buildingId: BLD, roomId: null },
    { ...base, id: "room", scope: "room", buildingId: BLD, roomId: ROOM },
    { ...base, id: "room-ended", scope: "room", buildingId: BLD, roomId: ROOM, validUntil: "2026-01-01" },
  ];
  const target = { topicKey: "wifi", today: "2026-12-15", audience: "booked" as const };

  it("범위 순서: 방 › 건물 › 회사 (ai_kb_search 와 같은 규칙)", () => {
    expect(resolveKbItems(items, { ...target, buildingId: BLD, roomId: ROOM }).map((i) => i.id)).toEqual(["room"]);
    expect(resolveKbItems(items, { ...target, buildingId: BLD, roomId: "other" }).map((i) => i.id)).toEqual(["bld"]);
    expect(resolveKbItems(items, { ...target, buildingId: BLD_2, roomId: null }).map((i) => i.id)).toEqual(["org"]);
    expect(resolveKbItems(items, { ...target, audience: "inquiry", buildingId: BLD, roomId: ROOM })).toEqual([]);
  });

  it("상태 · 자리 표시 · 번역 언어", () => {
    expect(itemState({ status: "approved", validFrom: "2026-12-16", validUntil: null }, "2026-12-15")).toBe("scheduled");
    expect(itemState({ status: "approved", validFrom: null, validUntil: "2026-12-14" }, "2026-12-15")).toBe("ended");
    expect(itemState({ status: "approved", validFrom: null, validUntil: "2026-12-15" }, "2026-12-15")).toBe("active");
    expect(placeholdersOf(["{ wifi } 와 {entry_code_room}", "{wifi}"])).toEqual(["{wifi}", "{entry_code_room}"]);
    expect(translatedLangsOf(["ko"], ["ko", "ja", "en"])).toEqual(["ja", "en"]);
  });

  it("비밀 값 바꾸기는 숫자 경계를 지킨다", () => {
    expect(replaceSecretValues("요금 17390엔, 번호 7390", { wifi: [], entry: ["7390"] }).body).toBe("요금 17390엔, 번호 {entry_code_room}");
  });

  it("입력 검사 — 범위 모양 · 날짜 · 같은 언어 두 번", () => {
    expect(normalizeItemInput({ topicKey: "wifi", scope: "org", buildingId: BLD, texts: [{ lang: "ko", body: "x" }] })).toBeNull();
    expect(normalizeItemInput({ topicKey: "wifi", scope: "org", validFrom: "2026-02-30", texts: [{ lang: "ko", body: "x" }] })).toBeNull();
    expect(normalizeItemInput({ topicKey: "wifi", scope: "org", texts: [{ lang: "ko", body: "x" }, { lang: "ko", body: "y" }] })).toBeNull();
    expect(normalizeItemInput({ topicKey: "wifi", scope: "org", texts: [{ lang: "ko", body: " x " }] })?.texts).toEqual([{ lang: "ko", body: "x" }]);
  });

  it("옛 후보(언어별 bodies) · 넘긴 일 후보를 한 모양으로", () => {
    const legacy = toKbCandidate({
      id: "x",
      source: "past_conversation",
      topic_key: null,
      building_id: BLD,
      room_id: null,
      draft_body: { title: "t", question: { ja: "駐車場?" }, bodies: { ko: "없어요", ja: "ありません" } },
      created_at: "2026-12-01",
    });
    expect(legacy).toMatchObject({ question: "駐車場?", answer: null, bodies: { ko: "없어요", ja: "ありません" }, groupKey: `-|${BLD}` });
  });
});

describe("방별 손님용 비밀번호(결정 11 — 암호화 저장소)", () => {
  const SECRET = "SIMVAL-9055";
  const asSupport = () =>
    (session = { organization: { id: ORG }, user: { id: "ops", preferredLanguage: "ko" }, capabilities: ADMIN_CAPS, supportMode: { kind: "support" } });

  it("어드민 저장 → 표엔 끝 2자리만, 값은 저장소에만", async () => {
    const saved = await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "entry", value: ` ${SECRET} ` });
    expect(saved).toMatchObject({ ok: true, code: { buildingId: BLD, roomId: ROOM, kind: "entry", last2: "55", needsReview: false } });
    expect(JSON.stringify(service.tables.access_codes)).not.toContain(SECRET);
    const again = await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "entry", value: "SIMVAL-1234" });
    expect(again.ok && again.code.last2).toBe("34");
    expect(service.tables.access_codes).toHaveLength(1);
  });

  it("목록은 상태만 — 지원 보기는 끝 2자리도 빼고 관리 못 함", async () => {
    await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "entry", value: SECRET });
    const admin = await listRoomAccessCodes();
    expect(admin.ok && admin.board.codes[0].last2).toBe("55");
    expect(admin.ok && admin.board.canManage).toBe(true);
    expect(JSON.stringify(admin)).not.toContain(SECRET);
    asSupport();
    const support = await listRoomAccessCodes();
    expect(support.ok && support.board).toMatchObject({ canManage: false, supportView: true });
    expect(support.ok && support.board.codes[0].last2).toBeNull();
    asManager();
    const manager = await listRoomAccessCodes();
    expect(manager.ok && manager.board.canManage).toBe(false);
  });

  it("보기(reveal)는 어드민만 · 누를 때마다 기록", async () => {
    const saved = await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "entry", value: SECRET });
    const id = saved.ok ? saved.code.id : "";
    expect(await revealRoomAccessCode(id)).toEqual({ ok: true, id, value: SECRET });
    expect(service.tables.access_code_reveals).toEqual([
      expect.objectContaining({ organization_id: ORG, code_id: id, room_id: ROOM, kind: "entry", reason: "staff_view", viewer_user_id: "admin" }),
    ]);
    asManager();
    expect(await revealRoomAccessCode(id)).toEqual({ ok: false, error: "forbidden" });
    asSupport();
    expect(await revealRoomAccessCode(id)).toEqual({ ok: false, error: "forbidden" });
    expect(service.tables.access_code_reveals).toHaveLength(1);
  });

  it("매니저 · 지원 보기는 저장 · 지우기 · 방 고르기 거부", async () => {
    asManager();
    expect(await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "entry", value: SECRET })).toEqual({ ok: false, error: "forbidden" });
    expect(await deleteRoomAccessCode(ITEM)).toEqual({ ok: false, error: "forbidden" });
    asSupport();
    expect(await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "entry", value: SECRET })).toEqual({ ok: false, error: "forbidden" });
    expect(await assignRoomAccessCode({ id: ITEM, roomId: ROOM })).toEqual({ ok: false, error: "forbidden" });
    expect(service.tables.access_codes ?? []).toHaveLength(0);
  });

  it("다른 회사 건물 · 방 · 잘못된 값은 invalid, 다른 회사 세션은 못 봄", async () => {
    expect(await saveRoomAccessCode({ buildingId: BLD_B, roomId: null, kind: "entry", value: SECRET })).toEqual({ ok: false, error: "invalid" });
    expect(await saveRoomAccessCode({ buildingId: BLD_2, roomId: ROOM, kind: "entry", value: SECRET })).toEqual({ ok: false, error: "invalid" });
    expect(await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM_B, kind: "entry", value: SECRET })).toEqual({ ok: false, error: "invalid" });
    expect(await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "entry", value: "   " })).toEqual({ ok: false, error: "invalid" });
    expect(await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "staff", value: SECRET })).toEqual({ ok: false, error: "invalid" });
    const saved = await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "wifi_password", value: SECRET });
    const id = saved.ok ? saved.code.id : "";
    session = { organization: { id: ORG_B }, user: { id: "admin", preferredLanguage: "en" }, capabilities: ADMIN_CAPS, supportMode: null };
    expect(await revealRoomAccessCode(id)).toEqual({ ok: false, error: "not_found" });
    expect(await deleteRoomAccessCode(id)).toEqual({ ok: false, error: "not_found" });
    const list = await listRoomAccessCodes();
    expect(list.ok && list.board.codes).toEqual([]);
  });

  it("확인 필요 줄에 방 고르기 · 지우기는 기록을 남긴다", async () => {
    const REVIEW = "ac0000ff-0000-4000-8000-000000000000";
    service.tables.access_codes = [
      { id: REVIEW, organization_id: ORG, building_id: BLD, room_id: null, kind: "entry", audience: "guest", last2: "55", needs_review: true, source_label: "101호", updated_at: "2026-12-15T00:00:00Z" },
    ];
    vault.set(REVIEW, SECRET);
    const assigned = await assignRoomAccessCode({ id: REVIEW, roomId: ROOM });
    expect(assigned).toMatchObject({ ok: true, code: { roomId: ROOM, needsReview: false, sourceLabel: null } });
    expect(await assignRoomAccessCode({ id: REVIEW, roomId: ROOM })).toEqual({ ok: false, error: "invalid" });
    await revealRoomAccessCode(REVIEW);
    expect(await deleteRoomAccessCode(REVIEW)).toEqual({ ok: true, id: REVIEW });
    expect(service.tables.access_codes).toHaveLength(0);
    expect(service.tables.access_code_reveals).toHaveLength(1);
  });

  it("지식베이스 글 · 후보 보기는 저장소 값을 자리 표시로 바꾼다", async () => {
    await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "entry", value: SECRET });
    const created = await createKnowledgeItem({ topicKey: "parking", scope: "org", texts: [{ lang: "ko", body: `현관 번호는 ${SECRET} 예요.` }] });
    expect(created).toMatchObject({ ok: true, maskedSecrets: true });
    expect(created.ok && created.item.texts[0].body).toBe("현관 번호는 {entry_code_room} 예요.");
    service.tables.knowledge_candidates[0].draft_body = { question: "번호?", answer: `${SECRET} 입니다` };
    const list = await listKnowledgeCandidates();
    expect(JSON.stringify(list)).not.toContain(SECRET);
    expect(service.tables.access_code_reveals ?? []).toHaveLength(0);
  });

  it("항목 하나 열기도 저장소 값을 가린다 — 값 넣기 전에 저장된 옛 글 · 지원 보기 포함, 기록은 남지 않는다", async () => {
    await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "entry", value: SECRET });
    service.tables.knowledge_item_texts.find((row) => row.item_id === ITEM)!.body = `체크인은 15시 · 번호 ${SECRET}`;
    const detail = await getKnowledgeItem(ITEM);
    expect(detail.ok && detail.item.texts[0].body).toBe("체크인은 15시 · 번호 {entry_code_room}");
    session = { ...session, supportMode: { grantId: "g" } };
    const support = await getKnowledgeItem(ITEM);
    expect(support.ok).toBe(true);
    expect(JSON.stringify(support)).not.toContain(SECRET);
    expect(service.tables.access_code_reveals ?? []).toHaveLength(0);
  });
});
