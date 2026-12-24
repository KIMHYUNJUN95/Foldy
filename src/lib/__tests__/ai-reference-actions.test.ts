import { embedTexts } from "@/lib/ai/providers/embeddings";
import { AI_SETUP_CONSENT_KINDS } from "@/lib/ai/setup-model";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const BLD = "b1000000-0000-4000-8000-000000000001";
const ROOM = "d1000000-0000-4000-8000-000000000001";
const SRC = "a1000000-0000-4000-8000-000000000001";
const SRC_B = "a2000000-0000-4000-8000-000000000002";
const LINK = "a3000000-0000-4000-8000-000000000003";
const CHUNK = "c1000000-0000-4000-8000-000000000001";
const REPORT = "e1000000-0000-4000-8000-000000000001";

const ADMIN_CAPS = ["guest_messages.view", "guest_messages.reply", "guest_messages.manage"];
const MANAGER_CAPS = ["guest_messages.view", "guest_messages.reply"];
const VIEWER_CAPS = ["guest_messages.view"];
const STAFF_CAPS: string[] = [];

type FakeSession = { organization: { id: string }; user: { id: string }; capabilities: string[]; supportMode: unknown };
let session: FakeSession | null;
let service: ReturnType<typeof createFakeSupabase>;
let objects: Map<string, { size: number; mimetype: string }>;
let removed: string[];
const afterCallbacks: Array<() => unknown> = [];
const manualRuns: unknown[] = [];

vi.mock("next/server", () => ({ after: (cb: () => unknown) => afterCallbacks.push(cb) }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: vi.fn(async () => session),
  hasOrganizationContext: (value: unknown) => Boolean(value),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => service.client }));
vi.mock("@/lib/ai/kb-server", () => ({
  buildingBelongs: vi.fn(async (org: string, id: string) => org === "11111111-1111-4111-8111-111111111111" && id === "b1000000-0000-4000-8000-000000000001"),
  loadKbSecrets: vi.fn(async () => ({ wifi: ["sunny2026"], entry: [] })),
}));
vi.mock("@/lib/ai/rooms-server", () => ({
  roomBuildingOf: vi.fn(async (_s: unknown, org: string, id: string) =>
    org === "11111111-1111-4111-8111-111111111111" && id === "d1000000-0000-4000-8000-000000000001" ? { buildingId: "b1000000-0000-4000-8000-000000000001" } : null,
  ),
}));
vi.mock("@/lib/ai/access-codes-server", () => ({ maskStoredAccessCodes: vi.fn(async (_s: unknown, _o: string, texts: string[]) => texts) }));
vi.mock("@/lib/ai/providers/embeddings", () => ({ embedTexts: vi.fn(async (texts: unknown[]) => texts.map(() => [0.5])) }));
vi.mock("@/lib/ai/reference-server", async () => {
  const actual = await vi.importActual<typeof import("@/lib/ai/reference-server")>("@/lib/ai/reference-server");
  return { ...actual, runManualReference: vi.fn(async (_deps: unknown, input: unknown) => manualRuns.push(input)) };
});

import {
  addReferenceLink,
  createReferenceUploadUrl,
  deleteReferenceSource,
  finalizeReferenceUpload,
  listReferenceSources,
  refreshReferenceNow,
  reportReferenceMask,
  resolveReferenceMaskReport,
  setReferenceRefreshMode,
} from "@/actions/knowledge-reference";

/** 살아 있는 동의 줄 — AI 로 보내려면 동의 기록이 있어야 한다(51a §12-4, 2026-12-24). */
const liveConsents = (...orgs: string[]) =>
  orgs.flatMap((organization_id) =>
    AI_SETUP_CONSENT_KINDS.map((kind) => ({ id: `${organization_id}-${kind}`, organization_id, kind, text_version: AI_CONSENT_VERSIONS[kind], signed_at: "2026-12-01T00:00:00Z", signed_by: null, revoked_at: null, revoked_by: null })),
  );

function sourceRow(overrides: Record<string, unknown>) {
  return {
    organization_id: ORG,
    kind: "file",
    title: "안내",
    url: null,
    storage_path: null,
    mime: null,
    pages: null,
    bytes: null,
    scope: "org",
    building_id: null,
    room_id: null,
    refresh_mode: "manual",
    status: "active",
    last_ok_at: "2026-12-10T00:00:00Z",
    last_tried_at: "2026-12-10T00:00:00Z",
    fail_since: null,
    last_error_key: null,
    content_hash: null,
    created_at: "2026-12-10T00:00:00Z",
    updated_at: "2026-12-10T00:00:00Z",
    ...overrides,
  };
}

function setSession(capabilities: string[], supportMode: unknown = null, org = ORG) {
  session = { organization: { id: org }, user: { id: "u1" }, capabilities, supportMode };
}

beforeEach(() => {
  afterCallbacks.length = 0;
  manualRuns.length = 0;
  removed = [];
  objects = new Map();
  setSession(ADMIN_CAPS);
  service = createFakeSupabase({
    organizations: [{ id: ORG, timezone: "Asia/Tokyo" }],
    ai_org_settings: [{ organization_id: ORG }],
    ai_consents: liveConsents(ORG),
    knowledge_sources: [
      sourceRow({ id: SRC, storage_path: `${ORG}/${SRC}/guide.pdf`, mime: "application/pdf", bytes: 1000, pages: 2 }),
      sourceRow({ id: SRC_B, organization_id: ORG_B, storage_path: `${ORG_B}/${SRC_B}/b.pdf`, mime: "application/pdf", bytes: 10 }),
      sourceRow({ id: LINK, kind: "link", url: "https://example.com/a", refresh_mode: "daily" }),
    ],
    knowledge_source_chunks: [{ id: CHUNK, organization_id: ORG, source_id: SRC, ord: 0, body: "와이파이 [Wi-Fi]", content_hash: "x" }],
    knowledge_mask_reports: [{ id: REPORT, organization_id: ORG, source_id: SRC, chunk_id: CHUNK, status: "open" }],
  });
  objects.set(`${ORG}/${SRC}/guide.pdf`, { size: 1000, mimetype: "application/pdf" });
  const bucket = {
    createSignedUploadUrl: async (path: string) => ({ data: { token: `tok-${path.length}`, path }, error: null }),
    remove: async (paths: string[]) => {
      for (const path of paths) {
        objects.delete(path);
        removed.push(path);
      }
      return { data: [], error: null };
    },
    list: async (prefix: string) => ({
      data: [...objects.entries()]
        .filter(([path]) => path.startsWith(`${prefix}/`))
        .map(([path, meta]) => ({ name: path.slice(prefix.length + 1), id: path, metadata: meta })),
      error: null,
    }),
  };
  Object.assign(service.client, { storage: { from: () => bucket } });
});

// ── 권한 표 ──────────────────────────────────────────────────────────────────

type Call = () => Promise<{ ok: boolean; error?: string }>;
const CALLS: Record<string, { need: "view" | "reply" | "manage"; call: Call }> = {
  listReferenceSources: { need: "view", call: () => listReferenceSources() },
  createReferenceUploadUrl: { need: "manage", call: () => createReferenceUploadUrl({}) },
  finalizeReferenceUpload: { need: "manage", call: () => finalizeReferenceUpload("x") },
  addReferenceLink: { need: "manage", call: () => addReferenceLink({}) },
  refreshReferenceNow: { need: "manage", call: () => refreshReferenceNow("x") },
  setReferenceRefreshMode: { need: "manage", call: () => setReferenceRefreshMode("x", "daily") },
  deleteReferenceSource: { need: "manage", call: () => deleteReferenceSource("x") },
  reportReferenceMask: { need: "reply", call: () => reportReferenceMask({}) },
  resolveReferenceMaskReport: { need: "manage", call: () => resolveReferenceMaskReport({}) },
};
const ROLES: Array<{ name: string; caps: string[]; support?: boolean; has: Array<"view" | "reply" | "manage"> }> = [
  { name: "어드민", caps: ADMIN_CAPS, has: ["view", "reply", "manage"] },
  { name: "매니저", caps: MANAGER_CAPS, has: ["view", "reply"] },
  { name: "보기만", caps: VIEWER_CAPS, has: ["view"] },
  { name: "스태프", caps: STAFF_CAPS, has: [] },
  { name: "지원 보기(어드민 권한)", caps: ADMIN_CAPS, support: true, has: ["view"] },
];

describe("권한 표 — 거부는 redirect 없이 forbidden", () => {
  for (const role of ROLES) {
    for (const [name, { need, call }] of Object.entries(CALLS)) {
      const allowed = role.has.includes(need);
      it(`${role.name} · ${name} → ${allowed ? "통과" : "forbidden"}`, async () => {
        setSession(role.caps, role.support ? { id: "support" } : null);
        const result = await call();
        if (allowed) expect(result.error).not.toBe("forbidden");
        else expect(result).toEqual({ ok: false, error: "forbidden" });
      });
    }
  }

  it("세션 없음 → forbidden", async () => {
    session = null;
    expect(await listReferenceSources()).toEqual({ ok: false, error: "forbidden" });
  });
});

// ── 동작 ─────────────────────────────────────────────────────────────────────

describe("목록", () => {
  it("우리 회사 자료만 · 열린 신고 수 · 사용량 · 한도", async () => {
    const result = await listReferenceSources();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.sources.map((s) => s.id).sort()).toEqual([SRC, LINK].sort());
    expect(result.sources.find((s) => s.id === SRC)?.openMaskReports).toBe(1);
    expect(result.usage).toEqual({ files: 1, pages: 2, bytes: 1000, links: 1 });
    expect(result.canManage).toBe(true);
  });
});

describe("파일 올리기", () => {
  it("서버가 이름을 바꾸고 회사 폴더 경로로 자료 줄 + 서명 주소", async () => {
    const result = await createReferenceUploadUrl({ fileName: "../숙소 안내.pdf", mime: "application/pdf", bytes: 2000, scope: "room", roomId: ROOM });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.path).toMatch(new RegExp(`^${ORG}/${result.sourceId}/[A-Za-z0-9][A-Za-z0-9_.-]*\\.pdf$`));
    const row = service.tables.knowledge_sources.find((r) => r.id === result.sourceId);
    expect(row).toMatchObject({ organization_id: ORG, kind: "file", status: "processing", scope: "room", building_id: BLD, room_id: ROOM, refresh_mode: "manual", bytes: 2000 });
  });

  it("허용 형식 · 크기 · 범위를 서버에서 본다", async () => {
    expect(await createReferenceUploadUrl({ fileName: "a.doc", mime: "application/msword", bytes: 10 })).toEqual({ ok: false, error: "unsupported_type" });
    expect(await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 30_000_000 })).toEqual({ ok: false, error: "file_too_large" });
    expect(await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 0 })).toEqual({ ok: false, error: "invalid" });
    // 다른 회사 건물 · 없는 방.
    expect(await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 10, scope: "building", buildingId: "b9000000-0000-4000-8000-000000000009" })).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 10, scope: "room", roomId: "d9000000-0000-4000-8000-000000000009" })).toEqual({
      ok: false,
      error: "invalid",
    });
  });

  it("회사 파일 수가 차면 files_full", async () => {
    service.tables.ai_org_settings[0].reference_max_files = 1;
    expect(await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 10 })).toEqual({ ok: false, error: "files_full" });
  });

  it("올린 뒤 — 저장소의 실제 크기 · 형식이 맞으면 읽기를 뒤에서 시작", async () => {
    const created = await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 500 });
    if (!created.ok) throw new Error("create failed");
    expect(await finalizeReferenceUpload(created.sourceId)).toEqual({ ok: false, error: "not_uploaded" });
    objects.set(created.path, { size: 700, mimetype: "application/pdf" });
    expect(await finalizeReferenceUpload(created.sourceId)).toEqual({ ok: true });
    expect(service.tables.knowledge_sources.find((r) => r.id === created.sourceId)?.bytes).toBe(700);
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]();
    expect(manualRuns[0]).toMatchObject({ organizationId: ORG, sourceId: created.sourceId, kind: "file", actorUserId: "u1" });
  });

  it("올린 파일 형식이 다르면 파일 · 줄을 지우고 거절", async () => {
    const created = await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 500 });
    if (!created.ok) throw new Error("create failed");
    objects.set(created.path, { size: 500, mimetype: "text/html" });
    expect(await finalizeReferenceUpload(created.sourceId)).toEqual({ ok: false, error: "unsupported_type" });
    expect(removed).toContain(created.path);
    expect(service.tables.knowledge_sources.some((r) => r.id === created.sourceId)).toBe(false);
    expect(afterCallbacks).toHaveLength(0);
  });

  it("다른 회사 자료는 not_found", async () => {
    expect(await finalizeReferenceUpload(SRC_B)).toEqual({ ok: false, error: "not_found" });
  });
});

describe("링크", () => {
  it("https 만 · 계정 · 포트 붙은 주소 거절", async () => {
    expect(await addReferenceLink({ url: "http://example.com" })).toEqual({ ok: false, error: "not_https" });
    expect(await addReferenceLink({ url: "https://user:pw@example.com" })).toEqual({ ok: false, error: "invalid_url" });
    expect(await addReferenceLink({ url: "https://example.com:8443/" })).toEqual({ ok: false, error: "invalid_url" });
    expect(await addReferenceLink({ url: "nope" })).toEqual({ ok: false, error: "invalid_url" });
  });

  it("예약 채널 주소는 줄을 만들지 않고 거절 · 비슷한 이름은 받음", async () => {
    const before = service.tables.knowledge_sources.length;
    for (const url of ["https://www.airbnb.com/rooms/123", "https://airbnb.co.kr/h/x", "https://abnb.me/abc", "https://www.booking.com/hotel/jp/x.html"]) {
      expect(await addReferenceLink({ url })).toEqual({ ok: false, error: "invalid_url" });
    }
    expect(service.tables.knowledge_sources.length).toBe(before);
    expect((await addReferenceLink({ url: "https://myairbnb-guide.com/house" })).ok).toBe(true);
  });

  it("넣으면 줄을 만들고 첫 읽기를 뒤에서", async () => {
    const result = await addReferenceLink({ url: "https://example.com/rules#top", scope: "building", buildingId: BLD });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(service.tables.knowledge_sources.find((r) => r.id === result.sourceId)).toMatchObject({
      organization_id: ORG,
      kind: "link",
      url: "https://example.com/rules",
      title: "example.com",
      refresh_mode: "daily",
      building_id: BLD,
    });
    expect(afterCallbacks).toHaveLength(1);
  });

  it("「직접만」은 링크만", async () => {
    expect(await setReferenceRefreshMode(LINK, "manual")).toEqual({ ok: true });
    expect(service.tables.knowledge_sources.find((r) => r.id === LINK)?.refresh_mode).toBe("manual");
    expect(await setReferenceRefreshMode(SRC, "daily")).toEqual({ ok: false, error: "invalid" });
    expect(await setReferenceRefreshMode(LINK, "weekly")).toEqual({ ok: false, error: "invalid" });
  });

  it("지금 다시 읽기 — 2분 안에 또 누르면 busy", async () => {
    expect(await refreshReferenceNow(LINK)).toEqual({ ok: true });
    service.tables.knowledge_sources.find((r) => r.id === LINK)!.last_tried_at = new Date().toISOString();
    expect(await refreshReferenceNow(LINK)).toEqual({ ok: false, error: "busy" });
  });
});

describe("지우기", () => {
  it("저장소 파일 · 대목 · 줄을 모두 지운다", async () => {
    expect(await deleteReferenceSource(SRC)).toEqual({ ok: true });
    expect(removed).toEqual([`${ORG}/${SRC}/guide.pdf`]);
    expect(service.tables.knowledge_source_chunks).toEqual([]);
    expect(service.tables.knowledge_sources.some((r) => r.id === SRC)).toBe(false);
  });

  it("다른 회사 자료는 못 지운다", async () => {
    expect(await deleteReferenceSource(SRC_B)).toEqual({ ok: false, error: "not_found" });
    expect(removed).toEqual([]);
  });
});

describe("가리기가 틀림", () => {
  it("신고 — 그 자료의 대목만, 메모는 1000자", async () => {
    setSession(MANAGER_CAPS);
    expect(await reportReferenceMask({ sourceId: SRC, chunkId: CHUNK, page: 1, note: "x".repeat(2000) })).toEqual({ ok: true });
    const report = service.tables.knowledge_mask_reports.at(-1)!;
    expect(report).toMatchObject({ organization_id: ORG, source_id: SRC, chunk_id: CHUNK, page: 1, reported_by: "u1", status: "open" });
    expect(String(report.note).length).toBe(1000);
    expect(await reportReferenceMask({ sourceId: LINK, chunkId: CHUNK })).toEqual({ ok: false, error: "not_found" });
    expect(await reportReferenceMask({ sourceId: SRC, page: 0 })).toEqual({ ok: false, error: "invalid" });
  });

  it("고치기 — 고친 글도 다시 가린 뒤 임베딩을 새로 만든다", async () => {
    expect(await resolveReferenceMaskReport({ reportId: REPORT, status: "fixed", chunkBody: "와이파이는 sunny2026 입니다" })).toEqual({ ok: true });
    const chunk = service.tables.knowledge_source_chunks[0];
    expect(String(chunk.body)).not.toContain("sunny2026");
    expect(chunk.embedding).toBe("[0.5]");
    expect(service.tables.knowledge_mask_reports[0]).toMatchObject({ status: "fixed", resolved_by: "u1" });
    expect(await resolveReferenceMaskReport({ reportId: REPORT, status: "dismissed" })).toEqual({ ok: false, error: "busy" });
  });

  it("넘기기(dismissed)는 글을 받지 않는다", async () => {
    expect(await resolveReferenceMaskReport({ reportId: REPORT, status: "dismissed", chunkBody: "x" })).toEqual({ ok: false, error: "invalid" });
    expect(await resolveReferenceMaskReport({ reportId: REPORT, status: "dismissed" })).toEqual({ ok: true });
  });
});

// ── 고치기 라운드(H3 · M1 · L3) ─────────────────────────────────────────────

const LIMIT_ERROR = (message: string) => ({ code: "P0001", message, details: "ai_reference_limit" });

/** 한 표의 한 동작만 DB 오류로 — `when` 이 참인 값일 때만. */
function failOn(table: string, op: "insert" | "update", error: Record<string, unknown> | null, when: (value: unknown) => boolean = () => true, data: unknown = null) {
  const original = service.client.from;
  Object.assign(service.client, {
    from: (name: string) => {
      const builder = original(name) as unknown as Record<string, (...args: unknown[]) => unknown>;
      if (name !== table) return builder;
      const call = builder[op];
      builder[op] = (...args: unknown[]) => {
        call(...args);
        if (when(args[0])) builder.then = ((resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data, error }))) as never;
        return builder;
      };
      return builder;
    },
  });
}

describe("DB 한도 트리거 거절 → 한도 키(H3)", () => {
  it("파일 줄 넣기 거절 → 그 키 그대로(미리 세기를 지나도)", async () => {
    failOn("knowledge_sources", "insert", LIMIT_ERROR("bytes_full"));
    expect(await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 10 })).toEqual({ ok: false, error: "bytes_full" });
  });

  it("링크 줄 넣기 거절 → links_full · 뒤 읽기 없음", async () => {
    failOn("knowledge_sources", "insert", LIMIT_ERROR("links_full"));
    expect(await addReferenceLink({ url: "https://example.com/new" })).toEqual({ ok: false, error: "links_full" });
    expect(afterCallbacks).toHaveLength(0);
  });

  it("마무리의 실제 크기 적기 거절 → 파일 · 줄을 지우고 그 키(화면은 delete 경로 — not_found 로 조용히 끝)", async () => {
    const created = await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 500 });
    if (!created.ok) throw new Error("create failed");
    objects.set(created.path, { size: 900, mimetype: "application/pdf" });
    failOn("knowledge_sources", "update", LIMIT_ERROR("bytes_full"), (value) => typeof value === "object" && value !== null && "bytes" in value);
    expect(await finalizeReferenceUpload(created.sourceId)).toEqual({ ok: false, error: "bytes_full" });
    expect(removed).toContain(created.path);
    expect(service.tables.knowledge_sources.some((r) => r.id === created.sourceId)).toBe(false);
    expect(afterCallbacks).toHaveLength(0);
    expect(await deleteReferenceSource(created.sourceId)).toEqual({ ok: false, error: "not_found" });
  });

  it("한도가 아닌 P0001 은 한도 키로 바꾸지 않는다", async () => {
    failOn("knowledge_sources", "insert", { code: "P0001", message: "files_full", details: "something_else" });
    expect(await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 10 })).toEqual({ ok: false, error: "failed" });
  });
});

describe("마무리 안 된 파일 「지금 다시 읽기」(M1)", () => {
  it("마무리 검사부터 다시 — 파일이 없으면 not_uploaded, 올라와 있으면 읽기 시작", async () => {
    const created = await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 500 });
    if (!created.ok) throw new Error("create failed");
    expect(await refreshReferenceNow(created.sourceId)).toEqual({ ok: false, error: "not_uploaded" });
    objects.set(created.path, { size: 500, mimetype: "application/pdf" });
    expect(await refreshReferenceNow(created.sourceId)).toEqual({ ok: true });
    expect(afterCallbacks).toHaveLength(1);
  });
});

describe("신고 처리 — 고친 줄 0개면 성공이라 말하지 않는다(L3)", () => {
  it("그 사이 다른 사람이 처리(신고 update 0줄) → busy", async () => {
    failOn("knowledge_mask_reports", "update", null, () => true, []);
    expect(await resolveReferenceMaskReport({ reportId: REPORT, status: "dismissed" })).toEqual({ ok: false, error: "busy" });
  });

  it("대목이 다시 읽기로 사라졌으면(대목 update 0줄) → not_found · 신고는 열린 채", async () => {
    service.tables.knowledge_source_chunks = [];
    expect(await resolveReferenceMaskReport({ reportId: REPORT, status: "fixed", chunkBody: "고친 글" })).toEqual({ ok: false, error: "not_found" });
    expect(service.tables.knowledge_mask_reports[0].status).toBe("open");
  });
});

describe("해외 처리 동의를 거둔 회사(51a §12-4)", () => {
  const V = AI_CONSENT_VERSIONS.overseas_processing;
  const withdraw = () => {
    service.tables.ai_consents = [
      { id: "k1", organization_id: ORG, kind: "overseas_processing", text_version: V, signed_at: "2026-12-01T00:00:00Z", signed_by: "u1", revoked_at: "2026-12-16T00:00:00Z", revoked_by: "u1" },
    ];
  };

  it("올리기 · 링크 · 다시 읽기를 이유와 함께 거절하고 아무것도 남기지 않는다", async () => {
    withdraw();
    const before = JSON.stringify(service.tables.knowledge_sources);
    const refused = { ok: false, error: "consent_required" };
    expect(await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 500 })).toEqual(refused);
    expect(await addReferenceLink({ url: "https://example.com/new", refreshMode: "manual", scope: "org" })).toEqual(refused);
    expect(await refreshReferenceNow(LINK)).toEqual(refused);
    expect(JSON.stringify(service.tables.knowledge_sources)).toBe(before);
    expect(afterCallbacks).toHaveLength(0);
  });

  it("올리는 사이 거두면 마무리가 파일 · 자료 줄을 지운다(고아 파일 없음)", async () => {
    const created = await createReferenceUploadUrl({ fileName: "a.pdf", mime: "application/pdf", bytes: 500 });
    if (!created.ok) throw new Error("create failed");
    objects.set(created.path, { size: 500, mimetype: "application/pdf" });
    withdraw();
    expect(await finalizeReferenceUpload(created.sourceId)).toEqual({ ok: false, error: "consent_required" });
    expect(objects.has(created.path)).toBe(false);
    expect(service.tables.knowledge_sources.some((row) => row.id === created.sourceId)).toBe(false);
    expect(afterCallbacks).toHaveLength(0);
  });

  it("가리기 고치기는 막고(임베딩), 그대로 두기 · 지우기는 된다", async () => {
    withdraw();
    vi.mocked(embedTexts).mockClear();
    expect(await resolveReferenceMaskReport({ reportId: REPORT, status: "fixed", chunkBody: "고친 글" })).toEqual({ ok: false, error: "consent_required" });
    expect(service.tables.knowledge_source_chunks[0].body).toBe("와이파이 [Wi-Fi]");
    expect(embedTexts).not.toHaveBeenCalled();
    expect(await resolveReferenceMaskReport({ reportId: REPORT, status: "dismissed" })).toEqual({ ok: true });
    expect(await deleteReferenceSource(SRC)).toEqual({ ok: true });
  });

  it("목록이 이유를 미리 알려 준다 — 동의 기록이 없는 회사는 그대로 쓴다", async () => {
    expect(await listReferenceSources()).toMatchObject({ ok: true, consentWithdrawn: false });
    withdraw();
    expect(await listReferenceSources()).toMatchObject({ ok: true, consentWithdrawn: true });
    service.tables.ai_consents.push({ id: "k2", organization_id: ORG, kind: "overseas_processing", text_version: V, signed_at: "2026-12-17T00:00:00Z", signed_by: "u1", revoked_at: null, revoked_by: null });
    expect(await listReferenceSources()).toMatchObject({ ok: true, consentWithdrawn: false });
  });
});
