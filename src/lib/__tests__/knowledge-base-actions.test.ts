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
    },
  ]),
}));

import {
  approveKnowledgeCandidates,
  createCandidateFromHandoff,
  createDefaultKnowledgeTopics,
  createKnowledgeItem,
  createKnowledgeTopic,
  deleteKnowledgeItem,
  dismissKnowledgeCandidates,
  endKnowledgeItem,
  getHandoffKbSuggestion,
  getKnowledgeItem,
  listKnowledgeBase,
  listKnowledgeCandidates,
  undoApproveKnowledgeCandidates,
  undoDismissKnowledgeCandidates,
  updateKnowledgeItem,
} from "@/actions/knowledge-base";
import { KB_DEFAULT_TOPIC_KEYS } from "@/config/kb-default-topics";
import { suggestTopicFromText } from "@/lib/ai/kb-model";
import { loadTopicNames } from "@/lib/ai/kb-search";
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
/** `ai_kb_undo_approve` 가짜 — 실제 판정 · 잠금 · 한 트랜잭션은 DB 함수(시험: scripts/dev/ai-msg-e0f-role-sim.sql). */
let undoRpc: (args: Record<string, unknown>) => { data: unknown; error: unknown };
let undoManyRpc: (args: Record<string, unknown>) => { data: unknown; error: unknown };

/** `ai_kb_approve_rooms` 흉내 — 후보 잠금 · 회사 객실 확인 · 겹침 · 객실마다 항목 + 글 · 후보 승인을 한 번에(실제 함수는 한 트랜잭션). */
function fakeApproveRooms(args: Record<string, unknown>, tables: Record<string, Array<Record<string, unknown>>>) {
  const org = args.p_organization_id as string;
  const candidateIds = args.p_candidate_ids as string[];
  const roomIds = [...new Set(args.p_room_ids as string[])];
  const reply = (status: string, extra: Record<string, unknown> = {}) => ({ data: [{ status, item_ids: null, conflict_item_id: null, ...extra }], error: null });
  const candidates = tables.knowledge_candidates.filter((row) => row.organization_id === org && candidateIds.includes(row.id as string));
  if (candidates.length !== candidateIds.length) return reply("not_found");
  if (candidates.some((row) => row.status !== "pending")) return reply("already_decided");
  const rooms = roomIds.map((id) => tables.rooms.find((row) => row.id === id && row.organization_id === org));
  if (rooms.some((room) => !room)) return reply("invalid");
  const clash = tables.knowledge_items.find(
    (row) => row.organization_id === org && row.scope === "room" && row.status === "approved" && row.topic_key === args.p_topic_key && roomIds.includes(row.room_id as string),
  );
  if (clash) return reply("conflict", { conflict_item_id: clash.id });
  const now = new Date().toISOString();
  const itemIds = roomIds.map((roomId, i) => {
    const id = `ee000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`;
    const property = tables.properties.find((row) => row.id === rooms[i]?.property_id);
    tables.knowledge_items.push({
      id, organization_id: org, scope: "room", building_id: property?.building_id ?? null, room_id: roomId, topic_key: args.p_topic_key, status: "approved",
      audience: args.p_audience, source: args.p_source, source_ref: args.p_source_ref, valid_from: args.p_valid_from, valid_until: args.p_valid_until,
      version: 1, approved_by: args.p_actor, approved_at: now, replaced_item_id: null, created_at: now, updated_at: now,
    });
    for (const text of args.p_texts as Array<{ lang: string; body: string }>) {
      tables.knowledge_item_texts.push({ id: `${id}:${text.lang}`, organization_id: org, item_id: id, lang: text.lang, body: text.body, machine_translated: false });
    }
    return id;
  });
  for (const row of candidates) Object.assign(row, { status: "approved", decided_by: args.p_actor, decided_at: now, item_id: itemIds[0] });
  return reply("ok", { item_ids: itemIds });
}
/** DB 함수 권한 흉내 — view + (manage 또는 property_info.edit), 2026-12-16 사용자 결정. */
const MANAGE_ACTORS = new Set(["admin", "editor"]);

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
    { ai_kb_usage_counts: usage, ai_kb_undo_approve: (args) => undoRpc(args), ai_kb_undo_approve_many: (args) => undoManyRpc(args), ai_kb_approve_rooms: fakeApproveRooms, ...accessCodeRpcs() },
  );
  undoRpc = () => ({ data: [{ status: "ok", restored_item_id: null }], error: null });
  undoManyRpc = () => ({ data: [{ status: "ok" }], error: null });
}

const asAdmin = () => (session = { organization: { id: ORG }, user: { id: "admin", preferredLanguage: "ko" }, capabilities: ADMIN_CAPS, supportMode: null });
const asManager = () => (session = { organization: { id: ORG }, user: { id: "manager", preferredLanguage: "ko" }, capabilities: MANAGER_CAPS, supportMode: null });
/** 숙소 정보 편집 권한이 있는 매니저(cs_staff 기본) — 방 비밀번호 보기 · 고치기 O. */
const asEditorManager = () =>
  (session = { organization: { id: ORG }, user: { id: "editor", preferredLanguage: "ko" }, capabilities: [...MANAGER_CAPS, "property_info.edit"], supportMode: null });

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

  it("빠진 언어는 「번역」 · 기본 언어 · 기본 주제 21개 + 건물 · 방", async () => {
    const grid = await listKnowledgeBase();
    expect(grid.ok).toBe(true);
    if (!grid.ok) return;
    expect(grid.grid.baseLang).toBe("ko");
    expect(grid.grid.items[0].translatedLangs).toEqual(["ja", "en"]);
    expect(grid.grid.topics.filter((topic) => !topic.custom)).toHaveLength(21);
    expect(grid.grid.buildings.map((b) => [b.id, b.rooms.map((r) => r.id)])).toEqual([
      [BLD, [ROOM]],
      [BLD_2, []],
    ]);
    expect(grid.grid.canWrite && grid.grid.canDelete).toBe(true);
  });
});

describe("항목 쓰기", () => {
  it("글 속 실제 와이파이 · 출입 번호는 자리 표시로 바꿔 저장(maskedSecrets)", async () => {
    // 방 번호는 저장소(Vault)에만 있다 — 옛 room_access 칸은 비었다(51a §10-9).
    service.tables.access_codes = [{ id: "ac-room", organization_id: ORG, building_id: BLD, room_id: ROOM, kind: "entry", audience: "guest" }];
    vault.set("ac-room", "7390");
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

  it("승인 때는 글이 실제로 바뀐 때만 새로 적는다 — 기간만 고치면 그대로, 객실 답도 그대로(묶음 되돌리기 열쇠)", async () => {
    const first = "2026-12-01T00:00:00Z";
    const saved = () => service.tables.knowledge_items[0];
    const same = [{ lang: "ko", body: "체크인은 15시부터예요." }];
    expect((await updateKnowledgeItem({ id: ITEM, expectedVersion: 1, texts: same, validUntil: "2027-12-31" })).ok).toBe(true);
    expect(saved().approved_at).toBe(first);
    expect((await updateKnowledgeItem({ id: ITEM, expectedVersion: 2, texts: [{ lang: "ko", body: "체크인은 16시부터예요." }] })).ok).toBe(true);
    expect(saved().approved_at).not.toBe(first);
    Object.assign(saved(), { scope: "room", room_id: ROOM, building_id: BLD, approved_at: first });
    expect((await updateKnowledgeItem({ id: ITEM, expectedVersion: 3, texts: [{ lang: "ko", body: "이 방은 17시부터예요." }] })).ok).toBe(true);
    expect(saved().approved_at).toBe(first);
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

  describe("여러 객실에 승인(51a §10-18 결정 9)", () => {
    const ROOM_2 = "d3000000-0000-4000-8000-000000000003";
    /** ROOM 과 같은 실제 객실(같은 숙소 · 같은 이름)의 다른 판매 유닛. */
    const ROOM_UNIT = "d5000000-0000-4000-8000-000000000005";
    const roomItem = { topicKey: "parking", scope: "room", texts: [{ lang: "ko", body: "이 방은 주차 1대까지입니다." }] };
    const orgItems = () => service.tables.knowledge_items.filter((row) => row.organization_id === ORG && row.id !== ITEM);
    const tableWrites = () => service.writes.filter((w) => w.table === "knowledge_items" || w.table === "knowledge_candidates" || w.table === "knowledge_item_texts");
    const approveCalls = () => service.rpcCalls.filter((c) => c.name === "ai_kb_approve_rooms");
    beforeEach(() => {
      service.tables.rooms.push({ id: ROOM_2, organization_id: ORG, property_id: PROP, room_label: "102" });
    });

    it("DB 함수 한 번(한 트랜잭션)으로 — 서버는 표를 직접 안 고치고, 넘긴 순서대로 돌려준다", async () => {
      const result = await approveKnowledgeCandidates({ candidateIds: [CAND_1, CAND_2], item: { ...roomItem, roomId: ROOM_B, buildingId: BLD_B }, roomIds: [ROOM_2, ROOM, ROOM_2] });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(approveCalls()).toHaveLength(1);
      expect(approveCalls()[0].args).toMatchObject({
        p_organization_id: ORG,
        p_actor: "admin",
        p_candidate_ids: [CAND_1, CAND_2],
        p_room_ids: [ROOM_2, ROOM],
        p_topic_key: "parking",
        p_source_ref: `candidate:${CAND_1},${CAND_2}`,
        p_texts: [{ lang: "ko", body: "이 방은 주차 1대까지입니다." }],
      });
      expect(tableWrites()).toHaveLength(0);
      expect(result.items?.map((item) => item.roomId)).toEqual([ROOM_2, ROOM]);
      expect(result.item.id).toBe(result.items?.[0].id);
      expect(result.roomCount).toBe(2);
      const made = orgItems();
      expect(made).toHaveLength(2);
      expect(new Set(made.map((row) => row.source_ref)).size).toBe(1);
      expect(service.tables.knowledge_candidates.filter((row) => row.organization_id === ORG).every((row) => row.status === "approved" && row.item_id === result.item.id)).toBe(true);
    });

    it("같은 실제 객실의 판매 유닛은 서버가 펼친다 — 유닛 하나만 보내도 유닛마다 항목, 객실 수는 실제 객실로 센다", async () => {
      service.tables.rooms.push({ id: ROOM_UNIT, organization_id: ORG, property_id: PROP, room_label: "101" });
      const result = await approveKnowledgeCandidates({ candidateIds: [CAND_1], item: roomItem, roomIds: [ROOM_2, ROOM_UNIT] });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(approveCalls()[0].args).toMatchObject({ p_room_ids: [ROOM_2, ROOM_UNIT, ROOM] });
      expect(result.items?.map((item) => item.roomId)).toEqual([ROOM_2, ROOM_UNIT, ROOM]);
      expect(result.roomCount).toBe(2);
    });

    it("한 객실이라도 막히면 아무것도 남지 않는다 — 함수가 conflict 를 주면 그대로 돌려준다", async () => {
      service.tables.knowledge_items.push(item({ id: "e7000000-0000-4000-8000-000000000007", scope: "room", building_id: BLD, room_id: ROOM, topic_key: "parking" }));
      const before = service.tables.knowledge_items.length;
      const result = await approveKnowledgeCandidates({ candidateIds: [CAND_1], item: roomItem, roomIds: [ROOM_2, ROOM] });
      expect(result).toEqual({ ok: false, error: "conflict", conflictItemId: "e7000000-0000-4000-8000-000000000007" });
      expect(service.tables.knowledge_items).toHaveLength(before);
      expect(tableWrites()).toHaveLength(0);
      expect(service.tables.knowledge_candidates[0]).toMatchObject({ status: "pending", decided_by: null });
    });

    it("비밀처럼 보이는 글은 함수까지 가지 않는다 · 이미 결정된 후보는 already_decided", async () => {
      const secret = await approveKnowledgeCandidates({
        candidateIds: [CAND_1],
        item: { ...roomItem, texts: [{ lang: "ko", body: "와이파이 비밀번호는 Abcd1234efgh 입니다." }] },
        roomIds: [ROOM],
      });
      if (!secret.ok && secret.error === "secret_like") expect(approveCalls()).toHaveLength(0);
      service.tables.knowledge_candidates[0].status = "approved";
      expect(await approveKnowledgeCandidates({ candidateIds: [CAND_1], item: roomItem, roomIds: [ROOM] })).toEqual({ ok: false, error: "already_decided" });
      expect(orgItems()).toHaveLength(0);
    });

    it("다른 회사 객실 · 객실 범위가 아님 · 바꿀 항목 지정 · 61개는 invalid, 아무것도 안 만든다", async () => {
      const before = service.tables.knowledge_items.length;
      expect(await approveKnowledgeCandidates({ candidateIds: [CAND_1], item: roomItem, roomIds: [ROOM, ROOM_B] })).toEqual({ ok: false, error: "invalid" });
      expect(await approveKnowledgeCandidates({ candidateIds: [CAND_1], item: { ...roomItem, scope: "org" }, roomIds: [ROOM] })).toEqual({ ok: false, error: "invalid" });
      expect(await approveKnowledgeCandidates({ candidateIds: [CAND_1], item: { ...roomItem, replacesItemId: ITEM }, roomIds: [ROOM] })).toEqual({ ok: false, error: "invalid" });
      const many = Array.from({ length: 61 }, (_, i) => `d4000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
      expect(await approveKnowledgeCandidates({ candidateIds: [CAND_1], item: roomItem, roomIds: many })).toEqual({ ok: false, error: "invalid" });
      expect(service.tables.knowledge_items).toHaveLength(before);
      expect(tableWrites()).toHaveLength(0);
      expect(service.tables.knowledge_candidates[0].status).toBe("pending");
    });

    describe("되돌리기", () => {
      const A = "e8000000-0000-4000-8000-000000000008";
      const B = "e9000000-0000-4000-8000-000000000009";
      const C = "ea000000-0000-4000-8000-00000000000a";
      beforeEach(() => {
        service.tables.rooms.push({ id: ROOM_UNIT, organization_id: ORG, property_id: PROP, room_label: "101" });
        const made = { scope: "room", building_id: BLD, topic_key: "parking", source: "manual", source_ref: `candidate:${CAND_1}` };
        service.tables.knowledge_items.push(item({ ...made, id: A, room_id: ROOM_2 }), item({ ...made, id: B, room_id: ROOM }), item({ ...made, id: C, room_id: ROOM_UNIT }));
        undoManyRpc = () => ({ data: [{ status: "ok", item_ids: [A, B, C], room_ids: [ROOM_2, ROOM, ROOM_UNIT] }], error: null });
      });

      it("itemIds 가 없어도 묶음 전체를 DB 함수 한 번으로 — 서버는 표를 직접 안 고친다", async () => {
        const undo = await undoApproveKnowledgeCandidates({ itemId: A, candidateIds: [CAND_1] });
        expect(undo).toEqual({ ok: true, itemId: A, itemIds: [A, B, C], roomCount: 2, restoredCandidateIds: [CAND_1], restoredItemId: null });
        const calls = service.rpcCalls.filter((c) => c.name === "ai_kb_undo_approve_many");
        expect(calls).toHaveLength(1);
        expect(calls[0].args).toEqual({ p_organization_id: ORG, p_actor: "admin", p_item_ids: [A], p_candidate_ids: [CAND_1], p_window_seconds: 600 });
        expect(service.rpcCalls.some((c) => c.name === "ai_kb_undo_approve")).toBe(false);
        expect(tableWrites()).toHaveLength(0);
      });

      it("itemIds 를 일부만 줘도 같은 함수로 가고, 함수가 돌려준 전체를 알린다", async () => {
        const undo = await undoApproveKnowledgeCandidates({ itemId: A, candidateIds: [CAND_1], itemIds: [A, B] });
        expect(undo).toMatchObject({ ok: true, itemIds: [A, B, C], roomCount: 2 });
        expect(service.rpcCalls.filter((c) => c.name === "ai_kb_undo_approve_many")[0].args).toMatchObject({ p_item_ids: [A, B] });
      });

      it("함수가 막으면 그 사유 · itemId 가 목록에 없으면 invalid", async () => {
        undoManyRpc = () => ({ data: [{ status: "expired", item_ids: null, room_ids: null }], error: null });
        expect(await undoApproveKnowledgeCandidates({ itemId: A, candidateIds: [CAND_1], itemIds: [A, B] })).toEqual({ ok: false, error: "stale", undoBlocked: "expired" });
        expect(await undoApproveKnowledgeCandidates({ itemId: ITEM, candidateIds: [CAND_1], itemIds: [A, B] })).toEqual({ ok: false, error: "invalid" });
      });

      it("후보 승인으로 만든 객실 답이 아니면(회사 답 · 바꾸기 승인) 예전 함수 그대로", async () => {
        await undoApproveKnowledgeCandidates({ itemId: ITEM, candidateIds: [CAND_1] });
        expect(service.rpcCalls.some((c) => c.name === "ai_kb_undo_approve")).toBe(true);
        expect(service.rpcCalls.some((c) => c.name === "ai_kb_undo_approve_many")).toBe(false);
      });
    });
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

  it("보기(reveal)는 관리 권한만(편집 권한 없는 매니저 X) · 누를 때마다 기록", async () => {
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

  it("숙소 정보 편집 권한 매니저는 목록 관리 · 저장 · 보기 · 방 고르기 · 지우기 O(2026-12-16), 지원 보기는 여전히 X", async () => {
    asEditorManager();
    const list = await listRoomAccessCodes();
    expect(list.ok && list.board.canManage).toBe(true);
    const saved = await saveRoomAccessCode({ buildingId: BLD, roomId: null, kind: "entry", value: SECRET });
    expect(saved.ok).toBe(true);
    const id = saved.ok ? saved.code.id : "";
    expect(await revealRoomAccessCode(id)).toEqual({ ok: true, id, value: SECRET });
    expect(service.tables.access_code_reveals?.at(-1)).toMatchObject({ reason: "staff_view", viewer_user_id: "editor" });
    const REVIEW = "ac0000fe-0000-4000-8000-000000000000";
    service.tables.access_codes!.push(
      { id: REVIEW, organization_id: ORG, building_id: BLD, room_id: null, kind: "entry", audience: "guest", last2: "55", needs_review: true, source_label: "101호", updated_at: "2026-12-15T00:00:00Z" },
    );
    vault.set(REVIEW, SECRET);
    expect(await assignRoomAccessCode({ id: REVIEW, roomId: ROOM })).toMatchObject({ ok: true, code: { roomId: ROOM } });
    expect(await deleteRoomAccessCode(id)).toEqual({ ok: true, id });
    session = { ...session, supportMode: { operatorUserId: "op" } };
    expect(await saveRoomAccessCode({ buildingId: BLD, roomId: ROOM, kind: "entry", value: SECRET })).toEqual({ ok: false, error: "forbidden" });
  });

  it("매니저(편집 권한 없음) · 지원 보기는 저장 · 지우기 · 방 고르기 거부", async () => {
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

describe("승인 · 버리기 되돌리기(E0 후속)", () => {
  const NEW_ITEM = "e9000000-0000-4000-8000-000000000009";
  const merged = { topicKey: "parking", scope: "building", buildingId: BLD, texts: [{ lang: "ko", body: "건물 앞 코인 주차장을 쓰세요." }] };

  /** 가짜 DB 는 `id-N` 을 주므로 실제 DB 처럼 uuid 로 바꿔 둔다(후보 연결 포함). */
  async function approve(ids: string[], itemInput: Record<string, unknown> = merged) {
    const result = await approveKnowledgeCandidates({ candidateIds: ids, item: itemInput });
    if (!result.ok) throw new Error(`approve failed: ${result.error}`);
    const row = service.tables.knowledge_items.find((r) => r.id === result.item.id)!;
    row.id = NEW_ITEM;
    for (const text of service.tables.knowledge_item_texts) if (text.item_id === result.item.id) text.item_id = NEW_ITEM;
    for (const cand of service.tables.knowledge_candidates) if (cand.item_id === result.item.id) cand.item_id = NEW_ITEM;
    return row;
  }

  const kbWrites = () => service.writes.filter((w) => w.table === "knowledge_items" || w.table === "knowledge_candidates");

  it("승인 되돌리기는 DB 함수 한 번(한 트랜잭션) — 조직 · 사람은 세션에서, 서버는 표를 직접 안 고친다", async () => {
    undoRpc = () => ({ data: [{ status: "ok", restored_item_id: ITEM }], error: null });
    const undo = await undoApproveKnowledgeCandidates({ itemId: NEW_ITEM, candidateIds: [CAND_2, CAND_1, CAND_2] });
    expect(undo).toEqual({ ok: true, itemId: NEW_ITEM, itemIds: [NEW_ITEM], restoredCandidateIds: [CAND_2, CAND_1], restoredItemId: ITEM });
    const calls = service.rpcCalls.filter((c) => c.name === "ai_kb_undo_approve");
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual({ p_organization_id: ORG, p_actor: "admin", p_item_id: NEW_ITEM, p_candidate_ids: [CAND_2, CAND_1], p_window_seconds: 600 });
    expect(kbWrites()).toHaveLength(0);
  });

  it("DB 함수 결과 → 기존 오류 키(되살리기 못 하면 전체 실패 — 일부만 되돌린 ok 는 없음)", async () => {
    const cases: Array<[string, unknown]> = [
      ["expired", { ok: false, error: "stale", undoBlocked: "expired" }],
      ["edited", { ok: false, error: "stale", undoBlocked: "edited" }],
      ["used", { ok: false, error: "stale", undoBlocked: "used" }],
      ["overlap", { ok: false, error: "stale", undoBlocked: "edited" }],
      ["already_decided", { ok: false, error: "already_decided" }],
      ["forbidden", { ok: false, error: "forbidden" }],
      ["invalid", { ok: false, error: "invalid" }],
      ["not_found", { ok: false, error: "not_found" }],
      ["mystery", { ok: false, error: "failed" }],
    ];
    for (const [status, expected] of cases) {
      undoRpc = () => ({ data: [{ status, restored_item_id: null }], error: null });
      expect(await undoApproveKnowledgeCandidates({ itemId: NEW_ITEM, candidateIds: [CAND_1] })).toEqual(expected);
    }
    // 지난 대화 동의를 거둔 회사 — DB 가 거절하고(지운 항목도 되살아난다) 화면은 이유를 말한다.
    undoRpc = () => ({ data: null, error: { code: "55000" } });
    expect(await undoApproveKnowledgeCandidates({ itemId: NEW_ITEM, candidateIds: [CAND_1] })).toEqual({ ok: false, error: "stale", undoBlocked: "consent" });
    undoRpc = () => ({ data: null, error: { code: "55P03" } });
    expect(await undoApproveKnowledgeCandidates({ itemId: NEW_ITEM, candidateIds: [CAND_1] })).toEqual({ ok: false, error: "failed" });
    undoRpc = () => ({ data: [], error: null });
    expect(await undoApproveKnowledgeCandidates({ itemId: NEW_ITEM, candidateIds: [CAND_1] })).toEqual({ ok: false, error: "failed" });
    expect(kbWrites()).toHaveLength(0);
  });

  it("지원 보기 · 잘못된 id 는 DB 함수를 부르지 않음, 다른 회사 세션은 그 회사 id 로만", async () => {
    session = { ...session, supportMode: { grantId: "g" } };
    expect(await undoApproveKnowledgeCandidates({ itemId: NEW_ITEM, candidateIds: [CAND_1] })).toEqual({ ok: false, error: "forbidden" });
    asAdmin();
    expect(await undoApproveKnowledgeCandidates({ itemId: "nope", candidateIds: [CAND_1] })).toEqual({ ok: false, error: "invalid" });
    expect(await undoApproveKnowledgeCandidates({ itemId: NEW_ITEM, candidateIds: [] })).toEqual({ ok: false, error: "invalid" });
    expect(service.rpcCalls.some((c) => c.name === "ai_kb_undo_approve")).toBe(false);
    session = { organization: { id: ORG_B }, user: { id: "admin", preferredLanguage: "ko" }, capabilities: ADMIN_CAPS, supportMode: null };
    await undoApproveKnowledgeCandidates({ itemId: NEW_ITEM, candidateIds: [CAND_1] });
    expect(service.rpcCalls.find((c) => c.name === "ai_kb_undo_approve")?.args).toMatchObject({ p_organization_id: ORG_B });
  });

  it("바꾸기 승인은 새 항목에 옛 항목 · 옛 끝날을 적는다(되돌리기가 쓰는 값)", async () => {
    const row = await approve([CAND_1], { topicKey: "checkin_time", scope: "org", validFrom: "2027-01-01", replacesItemId: ITEM, texts: [{ lang: "ko", body: "16시부터" }] });
    expect(row).toMatchObject({ replaced_item_id: ITEM, replaced_valid_until: null });
    expect(service.tables.knowledge_items.find((r) => r.id === ITEM)?.valid_until).toBe("2026-12-31");
  });

  it("버리기 되돌리기 — 내가 10분 안에 버린 것만 승인 대기로, 두 번째는 already_decided", async () => {
    asManager();
    await dismissKnowledgeCandidates([CAND_1, CAND_2]);
    expect(await undoDismissKnowledgeCandidates([CAND_1, CAND_2])).toEqual({ ok: true, restoredCandidateIds: [CAND_1, CAND_2] });
    expect(service.tables.knowledge_candidates.find((r) => r.id === CAND_1)).toMatchObject({ status: "pending", decided_by: null, decided_at: null });
    expect(await undoDismissKnowledgeCandidates([CAND_1])).toEqual({ ok: false, error: "already_decided" });
  });

  it("버리기 되돌리기 — 10분 지남 stale · 남이 버린 것 · 다른 회사 · 지원 보기", async () => {
    await dismissKnowledgeCandidates([CAND_1]);
    service.tables.knowledge_candidates.find((r) => r.id === CAND_1)!.decided_at = new Date(Date.now() - 11 * 60_000).toISOString();
    expect(await undoDismissKnowledgeCandidates([CAND_1])).toEqual({ ok: false, error: "stale", undoBlocked: "expired" });
    await dismissKnowledgeCandidates([CAND_2]);
    asManager();
    expect(await undoDismissKnowledgeCandidates([CAND_2])).toEqual({ ok: false, error: "already_decided" });
    expect(await undoDismissKnowledgeCandidates([CAND_B])).toEqual({ ok: false, error: "not_found" });
    session = { ...session, supportMode: { grantId: "g" } };
    expect(await undoDismissKnowledgeCandidates([CAND_2])).toEqual({ ok: false, error: "forbidden" });
  });
});

describe("넘긴 일 시트 — 범위 · 주제 · 추천", () => {
  const savedRow = () => service.tables.knowledge_candidates.find((c) => c.source_ref === `handoff:${HANDOFF}`);

  it("범위 org → 건물 · 방 없음 / building → 건물만 / room → 방 + 그 방의 건물", async () => {
    expect((await createCandidateFromHandoff({ handoffId: HANDOFF, scope: "org", topicKey: "wifi" })).ok).toBe(true);
    expect(savedRow()).toMatchObject({ building_id: null, room_id: null, topic_key: "wifi" });
    service.tables.knowledge_candidates = service.tables.knowledge_candidates.filter((c) => c.source_ref !== `handoff:${HANDOFF}`);
    expect((await createCandidateFromHandoff({ handoffId: HANDOFF, scope: "building" })).ok).toBe(true);
    expect(savedRow()).toMatchObject({ building_id: BLD, room_id: null });
    service.tables.knowledge_candidates = service.tables.knowledge_candidates.filter((c) => c.source_ref !== `handoff:${HANDOFF}`);
    expect((await createCandidateFromHandoff({ handoffId: HANDOFF, scope: "room" })).ok).toBe(true);
    expect(savedRow()).toMatchObject({ building_id: BLD, room_id: ROOM });
  });

  it("방이 없는 대화에 room · 건물 없는 일에 building · 모르는 범위 · 모르는 주제는 invalid", async () => {
    service.tables.guest_conversations[0].room_id = null;
    expect(await createCandidateFromHandoff({ handoffId: HANDOFF, scope: "room" })).toEqual({ ok: false, error: "invalid" });
    service.tables.ai_handoffs[0].building_id = null;
    expect(await createCandidateFromHandoff({ handoffId: HANDOFF, scope: "building" })).toEqual({ ok: false, error: "invalid" });
    expect(await createCandidateFromHandoff({ handoffId: HANDOFF, scope: "planet" as never })).toEqual({ ok: false, error: "invalid" });
    expect(await createCandidateFromHandoff({ handoffId: HANDOFF, topicKey: "c.000000000000" })).toEqual({ ok: false, error: "invalid" });
    expect(savedRow()).toBeUndefined();
  });

  it("추천 — 근거가 없으면 주제 이름 맞추기(와이파이) · 범위 방 · 답은 가린 글 · 주제는 보는 사람 언어", async () => {
    const result = await getHandoffKbSuggestion(HANDOFF);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const s = result.suggestion;
    expect(s).toMatchObject({ handoffId: HANDOFF, buildingId: BLD, roomId: ROOM, suggestedTopicKey: "wifi", suggestedFrom: "keyword", suggestedScope: "room" });
    expect(s.scopes).toEqual(["room", "building", "org"]);
    expect(s.answer).toBe("와이파이는 {wifi} / {wifi} 입니다.");
    expect(s.question).toBe("와이파이 비번이 뭐예요?");
    expect(s.topics.find((t) => t.key === "wifi")?.name).toBe("와이파이");
    expect(s.topics).toHaveLength(KB_DEFAULT_TOPIC_KEYS.length);
    expect(service.rpcCalls.some((call) => call.name !== "mask_access_codes")).toBe(false);
  });

  it("추천의 가린 답을 그대로 돌려보내도 그 보낸 글로 맞춘다 — 저장소 비밀번호 · 건물 정보 값 모두", async () => {
    service.tables.access_codes = [{ id: "ac-1", organization_id: ORG, room_id: ROOM, kind: "entry" }];
    vault.set("ac-1", "4821#");
    service.tables.guest_messages.push({
      id: "m3", organization_id: ORG, conversation_id: CONV, direction: "host", body: "현관 번호는 4821# 이고 와이파이는 sunny2026 입니다.", sent_at: "2026-12-14T02:20:00.000Z",
    });
    const suggestion = await getHandoffKbSuggestion(HANDOFF);
    const answer = suggestion.ok ? suggestion.suggestion.answer : null;
    expect(answer).toBe("현관 번호는 {entry_code_room} 이고 와이파이는 {wifi} 입니다.");
    expect(await createCandidateFromHandoff({ handoffId: HANDOFF, answer: answer! })).toMatchObject({ ok: true, created: true });
    expect(JSON.stringify(savedRow()?.draft_body)).toContain("{entry_code_room}");
    expect(JSON.stringify(savedRow()?.draft_body)).not.toContain("4821#");
    // 보낸 적 없는 가린 글은 여전히 invalid.
    service.tables.knowledge_candidates = service.tables.knowledge_candidates.filter((c) => c.source_ref !== `handoff:${HANDOFF}`);
    expect(await createCandidateFromHandoff({ handoffId: HANDOFF, answer: "현관 번호는 {entry_code_room} 입니다." })).toEqual({ ok: false, error: "invalid" });
  });

  it("추천 — 그 대화의 AI 근거 주제가 먼저(evidence)", async () => {
    service.tables.ai_runs.push({
      id: "r-ev",
      organization_id: ORG,
      conversation_id: CONV,
      created_at: "2026-12-14T02:00:01.000Z",
      eval_set_id: null,
      kb_item_ids: [],
      kb_evidence: [{ kind: "reference", id: "x", sourceId: "s" }, { id: ITEM, topicKey: "parking", scope: "org", buildingId: null, roomId: null }],
    });
    const result = await getHandoffKbSuggestion(HANDOFF);
    expect(result.ok && result.suggestion).toMatchObject({ suggestedTopicKey: "parking", suggestedFrom: "evidence", suggestedScope: "building" });
  });

  it("추천 — 안 닫힌 일 not_closed · 다른 회사 not_found · 지원 보기 forbidden", async () => {
    session = { organization: { id: ORG_B }, user: { id: "admin", preferredLanguage: "ko" }, capabilities: ADMIN_CAPS, supportMode: null };
    expect(await getHandoffKbSuggestion(HANDOFF)).toEqual({ ok: false, error: "not_found" });
    asAdmin();
    session = { ...session, supportMode: { grantId: "g" } };
    expect(await getHandoffKbSuggestion(HANDOFF)).toEqual({ ok: false, error: "forbidden" });
    asAdmin();
    service.tables.ai_handoffs[0].status = "open";
    expect(await getHandoffKbSuggestion(HANDOFF)).toEqual({ ok: false, error: "not_closed" });
  });

  it("주제 맞추기(순수) — 이름의 낱말이 모두 들어 있어야 · 동점이면 null", () => {
    const topics = [
      { key: "check_in_method", names: ["체크인 방법", "How to check in"] },
      { key: "checkin_time", names: ["체크인 시간", "Check-in time"] },
      { key: "parking", names: ["주차", "Parking"] },
    ];
    expect(suggestTopicFromText(["체크인 방법 알려 주세요"], topics)).toBe("check_in_method");
    expect(suggestTopicFromText(["what is the check-in TIME?"], topics)).toBe("checkin_time");
    expect(suggestTopicFromText(["체크인 언제?"], topics)).toBeNull();
    expect(suggestTopicFromText(["주차 · 체크인 방법"], topics)).toBe("check_in_method");
    expect(suggestTopicFromText([""], topics)).toBeNull();
  });
});

describe("기본 주제 한 번에 만들기", () => {
  it("기본 주제 21개를 회사 주제 줄로(ko · ja · en 이름) — 두 번째는 새로 만들지 않음 · 표에 시작 표시", async () => {
    asManager();
    const before = await listKnowledgeBase();
    expect(before.ok && before.grid.defaultTopicsStarted).toBe(false);
    const first = await createDefaultKnowledgeTopics();
    expect(first.ok && first.created).toBe(KB_DEFAULT_TOPIC_KEYS.length);
    const rows = service.tables.knowledge_topics_custom.filter((r) => r.organization_id === ORG);
    expect(rows).toHaveLength(KB_DEFAULT_TOPIC_KEYS.length);
    expect(rows.find((r) => r.key === "wifi")).toMatchObject({ name: { ko: "와이파이", ja: "Wi-Fi", en: "Wi-Fi" }, never_auto: false });
    const second = await createDefaultKnowledgeTopics();
    expect(second.ok && second.created).toBe(0);
    expect(service.tables.knowledge_topics_custom.filter((r) => r.organization_id === ORG)).toHaveLength(KB_DEFAULT_TOPIC_KEYS.length);
    const after = await listKnowledgeBase();
    expect(after.ok && after.grid.defaultTopicsStarted).toBe(true);
    expect(after.ok && after.grid.topics.filter((t) => !t.custom)).toHaveLength(KB_DEFAULT_TOPIC_KEYS.length);
    expect(after.ok && after.grid.topics.filter((t) => t.custom)).toHaveLength(0);
  });

  it("기본 주제 하나를 「항상 직원」으로 돌린 줄은 시작 표시가 아니다 — 첫날 카드가 그대로 · 시작하면 그 표시는 남는다", async () => {
    asManager();
    // 자동 응답 화면에서 항상 직원으로 돌리면 그 키의 줄 하나가 생긴다(51d).
    service.tables.knowledge_topics_custom.push({ organization_id: ORG, key: "wifi", name: { ko: "와이파이", ja: "Wi-Fi", en: "Wi-Fi" }, never_auto: true });
    const before = await listKnowledgeBase();
    expect(before.ok && before.grid.defaultTopicsStarted).toBe(false);
    expect(before.ok && before.grid.topics.find((t) => t.key === "wifi")?.neverAuto).toBe(true);
    const started = await createDefaultKnowledgeTopics();
    expect(started.ok && started.created).toBe(KB_DEFAULT_TOPIC_KEYS.length - 1);
    const after = await listKnowledgeBase();
    expect(after.ok && after.grid.defaultTopicsStarted).toBe(true);
    expect(after.ok && after.grid.topics.find((t) => t.key === "wifi")?.neverAuto).toBe(true);
  });

  it("다른 회사의 기본 주제 줄은 시작 표시로 세지 않는다", async () => {
    asManager();
    for (const key of KB_DEFAULT_TOPIC_KEYS) service.tables.knowledge_topics_custom.push({ organization_id: ORG_B, key, name: {}, never_auto: false });
    const grid = await listKnowledgeBase();
    expect(grid.ok && grid.grid.defaultTopicsStarted).toBe(false);
  });

  it("근거 칩 · 출처의 기본 주제 이름은 저장된 줄 이름이 아니라 사전(언어별) — 사전이 바뀌어도 따라감", async () => {
    service.tables.knowledge_topics_custom.push(
      { organization_id: ORG, key: "wifi", name: { ko: "옛 와이파이 이름", en: "Old" }, never_auto: false },
      { organization_id: ORG, key: "c.aaaaaaaaaaaa", name: { ko: "회사 주제" }, never_auto: false },
    );
    const ko = await loadTopicNames(service.client as never, ORG, ["wifi", "c.aaaaaaaaaaaa", "parking"], "ko");
    expect(Object.fromEntries(ko)).toEqual({ wifi: "와이파이", "c.aaaaaaaaaaaa": "회사 주제", parking: "주차" });
    const ja = await loadTopicNames(service.client as never, ORG, ["wifi"], "ja");
    expect(ja.get("wifi")).toBe("Wi-Fi");
    const unknown = await loadTopicNames(service.client as never, ORG, ["wifi"], "xx");
    expect(unknown.get("wifi")).toBe("Wi-Fi");
  });

  it("이미 있는 줄(자동 금지 등)은 그대로 · 지원 보기 · 직원은 forbidden", async () => {
    service.tables.knowledge_topics_custom.push({ id: "t1", organization_id: ORG, key: "wifi", name: { ko: "우리 와이파이" }, never_auto: true });
    const result = await createDefaultKnowledgeTopics();
    expect(result.ok && result.created).toBe(KB_DEFAULT_TOPIC_KEYS.length - 1);
    expect(service.tables.knowledge_topics_custom.find((r) => r.key === "wifi")).toMatchObject({ never_auto: true, name: { ko: "우리 와이파이" } });
    session = { ...session, supportMode: { grantId: "g" } };
    expect(await createDefaultKnowledgeTopics()).toEqual({ ok: false, error: "forbidden" });
    asAdmin();
    session = { ...session, capabilities: STAFF_CAPS };
    expect(await createDefaultKnowledgeTopics()).toEqual({ ok: false, error: "forbidden" });
  });
});
