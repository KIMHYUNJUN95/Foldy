import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

// 채용 점검 수정(2026-12-03) — 저장이 「됐다」고 말하려면 실제로 바뀐 줄이 있어야 한다.
// 상태 변경은 화면이 본 상태(from)와 지금 상태가 같을 때만 바꾸고, 0건 · 일부만이면 stale.
// 메모는 화면이 처음 받은 메모(expected)와 지금 메모가 같을 때만 덮어쓰고, 0건이면 not_found/stale.
const state = vi.hoisted(() => ({
  db: null as unknown,
  removed: [] as string[][],
  listed: [] as string[],
  files: {} as Record<string, string[]>,
}));
const activityLog = vi.hoisted(() => vi.fn(async (entry: Record<string, unknown>) => void entry));
vi.mock("@/lib/activity-log", () => ({ logActivity: activityLog, logActivityAfterResponse: activityLog }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.db }));
vi.mock("@/lib/admin-session", () => ({
  requireAdminSession: async () => ({
    capabilities: ["job_application.read", "job_application.triage", "job_application.delete"],
    organization: { id: ORG },
    enabledFeatures: ["recruit", "tasks", "work_report", "suggestions"],
    user: { id: "00000000-0000-4000-8000-0000000000aa", preferredLanguage: "ko" },
  }),
}));

const ORG = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const A = "10000000-0000-4000-8000-00000000000a";
const B = "10000000-0000-4000-8000-00000000000b";
const C = "10000000-0000-4000-8000-00000000000c";

import {
  deleteApplication,
  openApplicationResume,
  saveApplicationNote,
  setApplicationStatus,
} from "@/app/admin/recruit/actions";
import { createNoteSaveQueue, normalizeReviewNote } from "@/lib/recruit/note";

/** DB 함수 recruit_save_review_note 와 같은 판정(202612030101) — 비교는 요청 본문 안에서. */
function saveNoteRpc(args: Record<string, unknown>, tables: Record<string, Record<string, unknown>[]>) {
  const target = tables.job_applications.find((r) => r.organization_id === args.p_organization_id && r.id === args.p_id);
  if (!target) return { data: "not_found", error: null };
  if ((target.review_note ?? null) !== (args.p_expected ?? null)) return { data: "stale", error: null };
  target.review_note = args.p_note;
  return { data: "ok", error: null };
}

function setup(rows: Record<string, unknown>[]) {
  const fake = createFakeSupabase(
    { job_applications: rows, job_application_deletions: [] },
    { recruit_save_review_note: saveNoteRpc },
  );
  state.removed = [];
  state.listed = [];
  (fake.client as unknown as { storage: unknown }).storage = {
    from: () => ({
      list: async (folder: string) => {
        state.listed.push(folder);
        return { data: (state.files[folder] ?? []).map((name) => ({ name })), error: null };
      },
      remove: async (paths: string[]) => {
        state.removed.push(paths);
        return { data: [], error: null };
      },
      createSignedUrl: async (path: string) => ({ data: { signedUrl: `https://signed.example/${path}` }, error: null }),
    }),
  };
  state.db = fake.client;
  return fake;
}

function row(id: string, extra: Record<string, unknown> = {}) {
  return { id, organization_id: ORG, status: "pending", review_note: null, source: "applications", external_id: id, resume_path: null, ...extra };
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  state.files = {};
});

describe("setApplicationStatus — 본 상태가 그대로일 때만", () => {
  it("모두 그대로면 바꾸고 실제 건수를 돌려준다", async () => {
    const fake = setup([row(A), row(B, { status: "screening" })]);
    const result = await setApplicationStatus(
      [
        { id: A, from: "pending" },
        { id: B, from: "screening" },
      ],
      "screening",
    );
    // B 는 screening → screening 이라 같은 단계 — 그래도 「본 상태 그대로」라 1건으로 센다.
    expect(result).toEqual({ ok: true, count: 2, ids: [A, B] });
    expect(fake.tables.job_applications.find((r) => r.id === A)?.status).toBe("screening");
  });

  it("활동 로그: 여러 건은 recruit.status 한 줄 · 본 상태별 changes · 묶음 키 · 연락처 없음", async () => {
    activityLog.mockClear();
    setup([row(A, { email: "x@example.com" }), row(B, { status: "screening" })]);
    await setApplicationStatus(
      [
        { id: A, from: "pending" },
        { id: B, from: "screening" },
      ],
      "interview",
    );
    const entries = activityLog.mock.calls.map(([e]) => e);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      organizationId: ORG,
      feature: "hiring",
      action: "recruit.status",
      targetType: "job_application",
      targetId: null,
      metadata: { count: 2, application_ids: [A, B] },
      changes: [
        { field: "status", before: "pending", after: "interview" },
        { field: "status", before: "screening", after: "interview" },
      ],
    });
    expect(String(entries[0].groupKey)).toMatch(/^recruit:recruit\.status:/);
    expect(JSON.stringify(entries)).not.toContain("x@example.com");
  });

  it("그 사이 다른 사람이 바꾼 건은 건드리지 않고 stale", async () => {
    const fake = setup([row(A, { status: "interview" }), row(B)]);
    const result = await setApplicationStatus(
      [
        { id: A, from: "pending" },
        { id: B, from: "pending" },
      ],
      "screening",
    );
    // 실제로 바뀐 id 를 돌려준다 — 화면은 B 만 선택에서 빼고 A 만 남긴다(다시 눌러도 B 가 한 단계 더 가지 않게).
    expect(result).toEqual({ ok: false, error: "stale", count: 1, ids: [B] });
    expect(fake.tables.job_applications.find((r) => r.id === A)?.status).toBe("interview");
  });

  it("다른 회사 · 없는 id 만이면 0건 → stale", async () => {
    setup([row(C, { organization_id: OTHER })]);
    expect(await setApplicationStatus([{ id: C, from: "pending" }], "screening")).toEqual({
      ok: false,
      error: "stale",
      count: 0,
      ids: [],
    });
  });

  it("모양이 틀린 입력은 invalid", async () => {
    setup([row(A)]);
    expect(await setApplicationStatus([{ id: A, from: "nope" }], "screening")).toEqual({ ok: false, error: "invalid" });
    expect(await setApplicationStatus([A] as unknown as { id: string; from: string }[], "screening")).toEqual({
      ok: false,
      error: "invalid",
    });
    expect(await setApplicationStatus("x" as unknown as { id: string; from: string }[], "screening")).toEqual({
      ok: false,
      error: "invalid",
    });
  });
});

describe("saveApplicationNote — 실제로 바뀐 줄 · 남의 새 메모 지키기", () => {
  it("처음 받은 메모 그대로면 저장", async () => {
    const fake = setup([row(A, { review_note: "옛 메모" })]);
    expect(await saveApplicationNote(A, "새 메모", "옛 메모")).toEqual({ ok: true });
    expect(fake.tables.job_applications[0].review_note).toBe("새 메모");
  });

  it("빈 메모에서 시작(null)도 저장", async () => {
    const fake = setup([row(A)]);
    expect(await saveApplicationNote(A, "첫 메모", null)).toEqual({ ok: true });
    expect(fake.tables.job_applications[0].review_note).toBe("첫 메모");
  });

  it("그 사이 다른 사람이 메모를 바꿨으면 덮어쓰지 않고 stale", async () => {
    const fake = setup([row(A, { review_note: "다른 사람 메모" })]);
    expect(await saveApplicationNote(A, "내 메모", "옛 메모")).toEqual({ ok: false, error: "stale" });
    expect(fake.tables.job_applications[0].review_note).toBe("다른 사람 메모");
  });

  it("지워진 지원서 · 다른 회사 지원서는 not_found", async () => {
    setup([row(C, { organization_id: OTHER })]);
    expect(await saveApplicationNote(C, "메모", null)).toEqual({ ok: false, error: "not_found" });
  });

  it("끝 줄바꿈 · 앞뒤 공백이 있는 메모도 다음 저장에서 stale 로 막히지 않는다(저장값 · 비교값 같은 다듬기)", async () => {
    const fake = setup([row(A)]);
    expect(await saveApplicationNote(A, "면접 보류\n", null)).toEqual({ ok: true });
    expect(fake.tables.job_applications[0].review_note).toBe("면접 보류");
    // 화면은 자기가 보낸 값(끝 줄바꿈 포함)을 「본 메모」로 들고 있다.
    expect(await saveApplicationNote(A, "면접 보류 — 연락 대기", "면접 보류\n")).toEqual({ ok: true });
    expect(fake.tables.job_applications[0].review_note).toBe("면접 보류 — 연락 대기");
    // 공백뿐인 본 메모는 빈 메모(null)로 본다.
    const fresh = setup([row(B)]);
    expect(await saveApplicationNote(B, "x", "  \n ")).toEqual({ ok: true });
    expect(fresh.tables.job_applications[0].review_note).toBe("x");
  });

  it("긴 메모도 주소(URL)에 싣지 않는다 — 비교는 DB 함수 본문으로", async () => {
    const long = "가".repeat(2000);
    const fake = setup([row(A, { review_note: long })]);
    expect(await saveApplicationNote(A, `${long}추가`, long)).toEqual({ ok: true });
    expect(fake.rpcCalls).toHaveLength(1);
    expect(fake.rpcCalls[0].name).toBe("recruit_save_review_note");
    expect(fake.writes.filter((w) => w.table === "job_applications")).toHaveLength(0);
    // 2000자로 잘려 저장된다(저장값 = 다듬은 값).
    expect(fake.tables.job_applications[0].review_note).toBe(normalizeReviewNote(`${long}추가`));
  });

  it("문자열이 아니면 invalid(터지지 않는다)", async () => {
    setup([row(A)]);
    expect(await saveApplicationNote(1 as unknown as string, "x", null)).toEqual({ ok: false, error: "invalid" });
    expect(await saveApplicationNote(A, { a: 1 } as unknown as string, null)).toEqual({ ok: false, error: "invalid" });
    expect(await saveApplicationNote(A, "x", 3 as unknown as string)).toEqual({ ok: false, error: "invalid" });
  });
});

describe("deleteApplication — 이력서 폴더 통째로", () => {
  it("행을 지운 뒤 `${org}/${id}/` 아래 파일을 모두 지운다", async () => {
    const fake = setup([row(A, { resume_path: `${ORG}/${A}/cv.pdf` })]);
    state.files[`${ORG}/${A}`] = ["cv.pdf", "cv-old.docx"];
    expect(await deleteApplication(A)).toEqual({ ok: true });
    expect(fake.tables.job_applications).toHaveLength(0);
    expect(state.listed).toEqual([`${ORG}/${A}`]);
    expect(state.removed.flat().sort()).toEqual([`${ORG}/${A}/cv-old.docx`, `${ORG}/${A}/cv.pdf`]);
  });

  it("id 가 문자열이 아니면 invalid", async () => {
    setup([]);
    expect(await deleteApplication(5 as unknown as string)).toEqual({ ok: false, error: "invalid" });
  });
});

describe("메모 저장 줄(화면) — 저장 중에 또 저장", () => {
  it.each(["원래 메모", ""])("저장 중 원래 값(%s)으로 돌려도 마지막 변경을 보낸다", async (original) => {
    const fake = setup([row(A, { review_note: original || null })]);
    const queue = createNoteSaveQueue((value, expected) => saveApplicationNote(A, value, expected), original);
    expect(queue.needsSave(original, original)).toBe(false);
    const first = queue.enqueue("중간");
    expect(queue.needsSave(original, original)).toBe(true);
    const last = queue.enqueue(original);
    expect(queue.needsSave(original, original)).toBe(false);
    expect(queue.needsSave("중간", "중간")).toBe(true);
    expect(await first).toEqual({ ok: true });
    expect(await last).toEqual({ ok: true });
    expect(fake.tables.job_applications[0].review_note).toBe(original || null);
  });

  it("앞 저장이 끝난 뒤 그 결과를 본 메모로 삼아 보낸다 — 내 메모끼리 stale 나지 않는다", async () => {
    const fake = setup([row(A)]);
    const queue = createNoteSaveQueue((value, expected) => saveApplicationNote(A, value, expected), "");
    const first = queue.enqueue("첫 줄\n");
    // 첫 저장이 끝나기 전에 더 쳐서 다시 저장.
    expect(queue.pending).toBe("첫 줄\n");
    const second = queue.enqueue("첫 줄\n둘째 줄");
    expect(queue.pending).toBe("첫 줄\n둘째 줄");
    expect(await first).toEqual({ ok: true });
    expect(await second).toEqual({ ok: true });
    expect(fake.tables.job_applications[0].review_note).toBe("첫 줄\n둘째 줄");
    expect(queue.pending).toBeNull();
    expect(queue.expected).toBe("첫 줄\n둘째 줄");
  });

  it("다른 사람이 먼저 바꿨으면 줄 선 저장도 모두 stale(남의 메모를 덮지 않는다)", async () => {
    const fake = setup([row(A, { review_note: "남의 메모" })]);
    const queue = createNoteSaveQueue((value, expected) => saveApplicationNote(A, value, expected), null);
    const [a, b] = await Promise.all([queue.enqueue("내 메모 1"), queue.enqueue("내 메모 2")]);
    expect(a).toEqual({ ok: false, error: "stale" });
    expect(b).toEqual({ ok: false, error: "stale" });
    expect(fake.tables.job_applications[0].review_note).toBe("남의 메모");
  });

  it("저장이 줄 서 있는 동안 바깥 값으로 기준을 바꾸지 않는다", async () => {
    let release: () => void = () => undefined;
    const queue = createNoteSaveQueue(
      () => new Promise((resolve) => { release = () => resolve({ ok: true }); }),
      "옛",
    );
    const run = queue.enqueue("새");
    queue.adopt("바깥");
    expect(queue.expected).toBe("옛");
    await Promise.resolve();
    release();
    await run;
    expect(queue.expected).toBe("새");
    queue.adopt("바깥");
    expect(queue.expected).toBe("바깥");
  });
});

describe("메모 저장 줄 — 줄 서 있는 동안 온 서버 값", () => {
  it("stale → 새로고침 전에 다시 고침 → 새로고침 도착 → 다음 저장은 성공", async () => {
    const fake = setup([row(A, { review_note: "옛" })]);
    const queue = createNoteSaveQueue((value, expected) => saveApplicationNote(A, value, expected), "옛");
    // 다른 사람이 먼저 바꿈 → 내 저장 stale.
    fake.tables.job_applications[0].review_note = "남의 메모";
    expect(await queue.enqueue("내 메모 1")).toEqual({ ok: false, error: "stale" });
    // 새로고침이 오기 전에 다시 고쳐 저장(아직 옛 기준 → 이것도 stale 이 될 저장).
    const second = queue.enqueue("내 메모 2");
    // 그 저장이 줄 서 있는 동안 새로고침 값 도착 — 바로 바꾸지 않고 기억.
    queue.adopt("남의 메모");
    expect(queue.expected).toBe("옛");
    expect(await second).toEqual({ ok: false, error: "stale" });
    // 줄이 비면 기억해 둔 서버 값이 기준이 된다.
    expect(queue.expected).toBe("남의 메모");
    expect(await queue.enqueue("남의 메모 + 내 메모")).toEqual({ ok: true });
    expect(fake.tables.job_applications[0].review_note).toBe("남의 메모 + 내 메모");
  });

  it("기억한 뒤 내 저장이 성공했으면 그 값이 기준(옛 서버 값으로 되돌리지 않는다)", async () => {
    setup([row(A, { review_note: "옛" })]);
    const queue = createNoteSaveQueue((value, expected) => saveApplicationNote(A, value, expected), "옛");
    const run = queue.enqueue("새");
    queue.adopt("옛");
    expect(await run).toEqual({ ok: true });
    expect(queue.expected).toBe("새");
  });
});

describe("openApplicationResume — 그 지원서 폴더 안 파일만", () => {
  it("`${org}/${id}/` 아래면 새로 서명한다", async () => {
    setup([row(A, { resume_path: `${ORG}/${A}/cv.pdf` })]);
    expect(await openApplicationResume(A)).toEqual({ ok: true, url: `https://signed.example/${ORG}/${A}/cv.pdf` });
  });

  it("다른 회사 · 다른 지원서 폴더를 가리키면 서명하지 않는다", async () => {
    setup([row(A, { resume_path: `${OTHER}/${A}/cv.pdf` }), row(B, { resume_path: `${ORG}/${A}/cv.pdf` })]);
    expect(await openApplicationResume(A)).toEqual({ ok: false, error: "not_found" });
    expect(await openApplicationResume(B)).toEqual({ ok: false, error: "not_found" });
  });
});
