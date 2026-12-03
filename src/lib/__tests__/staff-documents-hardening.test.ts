import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 재류카드 · 직원 서류 점검 수정(2026-12-03) — docs/product/41 「2026-12-03 점검 수정」.
 * 서버 코드는 가짜 service 클라이언트(부른 표 · 거르기를 기록)로 돌린다. 실제 DB 권한은 staff-documents-hardening-migration 시험이 본다.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/staff-documents/ocr", () => ({ readIdCardPhotos: vi.fn() }));

type Op = { m: string; args: unknown[] };
type Query = { table: string; ops: Op[] };
type Result = { data?: unknown; error?: unknown; count?: number | null };

const state = vi.hoisted(() => ({
  handler: (() => ({ data: null, error: null })) as (q: { table: string; ops: { m: string; args: unknown[] }[] }) => {
    data?: unknown;
    error?: unknown;
    count?: number | null;
  },
  queries: [] as { table: string; ops: { m: string; args: unknown[] }[] }[],
  storage: [] as { bucket: string; m: string; args: unknown[] }[],
  session: null as unknown,
  canReview: true,
  target: null as unknown,
}));

function builder(table: string) {
  const q: Query = { table, ops: [] };
  state.queries.push(q);
  const proxy: Record<string, unknown> = {};
  for (const m of ["select", "insert", "update", "delete", "upsert", "eq", "neq", "in", "is", "gte", "lt", "order", "limit", "maybeSingle", "single"]) {
    proxy[m] = (...args: unknown[]) => {
      q.ops.push({ m, args });
      return proxy;
    };
  }
  proxy.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) => {
    try {
      return Promise.resolve(state.handler(q)).then(resolve, reject);
    } catch (error) {
      return Promise.reject(error).then(resolve, reject);
    }
  };
  return proxy;
}

const fakeService = {
  from: (table: string) => builder(table),
  rpc: (name: string, args: unknown) => (builder(`rpc:${name}`).select as (a: unknown) => unknown)(args),
  storage: {
    from: (bucket: string) => {
      const record = (m: string) => async (...args: unknown[]) => {
        state.storage.push({ bucket, m, args });
        return { data: m === "list" ? [{ name: "front-abcdef.jpg" }] : [], error: null };
      };
      return { list: record("list"), remove: record("remove"), createSignedUrls: record("createSignedUrls") };
    },
  },
};

vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fakeService }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => state.session,
  hasOrganizationContext: (s: { organization: { id: string } }) => s.organization.id !== "platform",
}));
vi.mock("@/lib/staff-documents/review-access", () => ({ canReviewStaffDocuments: async () => state.canReview }));
vi.mock("@/lib/staff-documents/roster-server", () => ({ loadUploadTarget: async () => state.target }));

const ORG = "00000000-0000-4000-8000-00000000000a";
const ME = "11111111-1111-4111-8111-111111111111";
const STAFF = "22222222-2222-4222-8222-222222222222";
const DOC = "33333333-3333-4333-8333-333333333333";

function session(role = "office_admin") {
  return { organization: { id: ORG, name: "テスト" }, user: { id: ME, role, name: "me" }, capabilities: ["staff_documents.view", "user.manage"] };
}
const hasOp = (q: Query | undefined, m: string, ...args: unknown[]) =>
  Boolean(q?.ops.some((op) => op.m === m && JSON.stringify(op.args) === JSON.stringify(args)));

beforeEach(() => {
  state.queries = [];
  state.storage = [];
  state.session = session();
  state.canReview = true;
  state.target = { userId: STAFF, name: "staff", kind: "residence_card", nameEn: "", nameJa: "", birthDate: "" };
  state.handler = () => ({ data: null, error: null });
});

describe("⑦ 마이넘버 카드는 만료 묶음 · 칩에서 뺀다(날짜는 보인다)", () => {
  it("rosterBucket — 마이넘버 카드는 지난 날짜여도 ok, 재류카드는 expired", async () => {
    const { rosterBucket } = await import("@/lib/staff-documents/roster");
    expect(rosterBucket({ kind: "my_number_card", status: "confirmed", days: -10 })).toBe("ok");
    expect(rosterBucket({ kind: "my_number_card", status: "confirmed", days: 5 })).toBe("ok");
    expect(rosterBucket({ kind: "residence_card", status: "confirmed", days: -10 })).toBe("expired");
    expect(rosterBucket({ kind: "my_number_card", status: "pending", days: -10 })).toBe("pending");
  });

  it("loadIdDocumentBadges — 마이넘버 카드 tone 은 null", async () => {
    state.handler = () => ({
      data: [
        { user_id: "a", kind: "my_number_card", status: "confirmed", expires_on: "2000-01-01" },
        { user_id: "b", kind: "residence_card", status: "confirmed", expires_on: "2000-01-01" },
      ],
      error: null,
    });
    const { loadIdDocumentBadges } = await import("@/lib/staff-documents/server");
    const badges = await loadIdDocumentBadges(ORG);
    expect(badges.get("a")?.tone).toBeNull();
    expect(badges.get("b")?.tone).toBe("expired");
  });
});

describe("⑨ 확인 대기 사람 수 = 목록 기준(활성 멤버 · 개발자 제외)", () => {
  it("활성 멤버십만 보고 개발자를 뺀다", async () => {
    state.handler = (q) => {
      if (q.table === "staff_id_documents") return { data: [{ user_id: "a" }, { user_id: "b" }, { user_id: "c" }], error: null };
      if (q.table === "memberships") {
        // 활성 거르기가 없으면 정지된 c 까지 센다.
        return { data: hasOp(q, "eq", "status", "active") ? [{ user_id: "a" }, { user_id: "b" }] : [{ user_id: "a" }, { user_id: "b" }, { user_id: "c" }], error: null };
      }
      if (q.table === "platform_admins") return { data: [{ user_id: "b" }], error: null };
      return { data: null, error: null };
    };
    const { countPendingIdDocumentPeople } = await import("@/lib/staff-documents/server");
    expect(await countPendingIdDocumentPeople(ORG)).toBe(1);
  });
});

describe("⑥ · ③ 인쇄 — 활성 멤버만 · 보기/인쇄 기록", () => {
  it("인쇄 대상 멤버십은 status=active 로 거르고 개발자를 뺀다", async () => {
    state.handler = (q) => {
      if (q.table === "staff_id_documents") return { data: [{ id: "d1", user_id: "a" }, { id: "d2", user_id: "b" }], error: null };
      if (q.table === "memberships") return { data: hasOp(q, "eq", "status", "active") ? [{ user_id: "a" }, { user_id: "b" }] : [], error: null };
      if (q.table === "platform_admins") return { data: [{ user_id: "b" }], error: null };
      return { data: null, error: null };
    };
    const { recordPrint } = await import("@/lib/staff-documents/print-server");
    expect(await recordPrint(session() as never, ["a", "b"])).toBe(1);
    const insert = state.queries.find((q) => q.table === "staff_document_print_logs")?.ops.find((op) => op.m === "insert");
    expect(insert?.args[0]).toEqual([{ organization_id: ORG, printed_by: ME, user_id: "a", document_id: "d1", action: "print" }]);
  });

  it("화면을 열면 action=view 로 기록한다", async () => {
    state.handler = (q) => {
      if (q.table === "staff_id_documents") return { data: [{ id: "d1", user_id: "a" }], error: null };
      if (q.table === "memberships") return { data: [{ user_id: "a" }], error: null };
      if (q.table === "platform_admins") return { data: [], error: null };
      return { data: null, error: null };
    };
    const { recordPrint } = await import("@/lib/staff-documents/print-server");
    await recordPrint(session() as never, ["a"], "view");
    const insert = state.queries.find((q) => q.table === "staff_document_print_logs")?.ops.find((op) => op.m === "insert");
    expect((insert?.args[0] as { action: string }[])[0].action).toBe("view");
  });

  it("A — 인쇄 문은 확인 화면과 같은 판정(view + 사용자 관리)", async () => {
    const { canPrintIdDocuments } = await import("@/lib/staff-documents/print-server");
    state.canReview = false;
    expect(await canPrintIdDocuments(session() as never)).toBe(false);
    state.canReview = true;
    expect(await canPrintIdDocuments(session() as never)).toBe(true);
    expect(await canPrintIdDocuments({ ...session(), organization: { id: "platform", name: "" } } as never)).toBe(false);
  });
});

describe("② 확인 · 다시 요청 — 오래된 화면 막기 · 대상 확인", () => {
  const currentRow = { id: DOC, organization_id: ORG, user_id: STAFF, is_current: true };

  it("기대한 상태가 이미 바뀌었으면(0줄) stale", async () => {
    state.handler = (q) => {
      if (q.table === "staff_id_documents" && q.ops.some((op) => op.m === "update")) return { data: [], error: null };
      if (q.table === "staff_id_documents") return { data: currentRow, error: null };
      return { data: null, error: null };
    };
    const { reviewIdDocument } = await import("@/app/account/id-card/actions");
    const result = await reviewIdDocument({ documentId: DOC, decision: "confirm", expectedStatus: "pending" });
    expect(result).toEqual({ ok: false, errorKey: "stale" });
    const update = state.queries.find((q) => q.ops.some((op) => op.m === "update"));
    expect(hasOp(update, "eq", "is_current", true)).toBe(true);
    expect(hasOp(update, "eq", "status", "pending")).toBe(true);
  });

  it("한 줄이 바뀌면 ok", async () => {
    state.handler = (q) => {
      if (q.table === "staff_id_documents" && q.ops.some((op) => op.m === "update")) return { data: [{ id: DOC }], error: null };
      if (q.table === "staff_id_documents") return { data: currentRow, error: null };
      return { data: null, error: null };
    };
    const { reviewIdDocument } = await import("@/app/account/id-card/actions");
    expect(await reviewIdDocument({ documentId: DOC, decision: "return", reason: "흐림", expectedStatus: "confirmed" })).toEqual({ ok: true });
  });

  it("대상이 이 조직 활성 멤버가 아니면 forbidden — 고치지 않는다", async () => {
    state.target = null;
    state.handler = (q) => (q.table === "staff_id_documents" ? { data: currentRow, error: null } : { data: null, error: null });
    const { reviewIdDocument } = await import("@/app/account/id-card/actions");
    expect(await reviewIdDocument({ documentId: DOC, decision: "confirm", expectedStatus: "pending" })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.queries.some((q) => q.ops.some((op) => op.m === "update"))).toBe(false);
  });

  it("기대 상태가 엉뚱한 값이면 forbidden", async () => {
    const { reviewIdDocument } = await import("@/app/account/id-card/actions");
    expect(await reviewIdDocument({ documentId: DOC, decision: "confirm", expectedStatus: "x" as never })).toEqual({ ok: false, errorKey: "forbidden" });
  });
});

describe("⑬ 그만두기(사진 지우기) — 대상 확인", () => {
  it("대상이 활성 멤버가 아니면 지우지 않는다", async () => {
    state.target = null;
    const { discardStaffIdUpload } = await import("@/actions/staff-documents");
    expect(await discardStaffIdUpload({ userId: STAFF, documentId: DOC })).toEqual({ ok: false });
    expect(state.storage.some((s) => s.m === "remove")).toBe(false);
  });

  it("자기 것은 막는다(개발자 예외)", async () => {
    const { discardStaffIdUpload } = await import("@/actions/staff-documents");
    expect(await discardStaffIdUpload({ userId: ME, documentId: DOC })).toEqual({ ok: false });
    expect(state.storage.some((s) => s.m === "remove")).toBe(false);
  });

  it("대상이 맞으면 남은 사진을 지운다", async () => {
    const { discardStaffIdUpload } = await import("@/actions/staff-documents");
    expect(await discardStaffIdUpload({ userId: STAFF, documentId: DOC })).toEqual({ ok: true });
    expect(state.storage.some((s) => s.m === "remove")).toBe(true);
  });
});

describe("⑩ 같은 id 로 다시 넣기(23505) — 이미 저장된 내 지금 카드면 성공", () => {
  it("같은 조직 · 같은 사람 · 지금 카드면 true", async () => {
    state.handler = () => ({ data: { organization_id: ORG, user_id: STAFF, is_current: true }, error: null });
    const { alreadySavedCurrent } = await import("@/lib/staff-documents/insert-retry");
    expect(await alreadySavedCurrent(fakeService as never, { documentId: DOC, organizationId: ORG, userId: STAFF })).toBe(true);
  });
  it("다른 사람 행 · 지금 카드 아님 · 없음이면 false", async () => {
    const { alreadySavedCurrent } = await import("@/lib/staff-documents/insert-retry");
    state.handler = () => ({ data: { organization_id: ORG, user_id: ME, is_current: true }, error: null });
    expect(await alreadySavedCurrent(fakeService as never, { documentId: DOC, organizationId: ORG, userId: STAFF })).toBe(false);
    state.handler = () => ({ data: { organization_id: ORG, user_id: STAFF, is_current: false }, error: null });
    expect(await alreadySavedCurrent(fakeService as never, { documentId: DOC, organizationId: ORG, userId: STAFF })).toBe(false);
    state.handler = () => ({ data: null, error: null });
    expect(await alreadySavedCurrent(fakeService as never, { documentId: DOC, organizationId: ORG, userId: STAFF })).toBe(false);
  });
  it("23505 가 아닌 오류는 다시 보지 않는다", async () => {
    const { isUniqueViolation } = await import("@/lib/staff-documents/insert-retry");
    expect(isUniqueViolation({ code: "23505" })).toBe(true);
    expect(isUniqueViolation({ code: "42501" })).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });
});

describe("⑪ AI 읽기 하루 한도 — DB 함수 하나로 세고 넣는다", () => {
  it("readIdCard 는 record_staff_id_ocr_read 를 부르고 false 면 rate_limited", async () => {
    state.session = { ...session(), user: { ...session().user, identity: { nationality: "KR" }, preferredLanguage: "ko" } };
    state.handler = (q) => (q.table === "rpc:record_staff_id_ocr_read" ? { data: false, error: null } : { data: null, error: null });
    const { readIdCard } = await import("@/app/account/id-card/actions");
    const result = await readIdCard({
      documentId: DOC,
      frontPath: `${ORG}/${ME}/${DOC}/front-abcdef.jpg`,
      backPath: `${ORG}/${ME}/${DOC}/back-abcdef.jpg`,
      consent: true,
    });
    expect(result).toEqual({ ok: false, reason: "rate_limited" });
    expect(state.queries.some((q) => q.table === "staff_id_ocr_reads")).toBe(false);
  });
});

describe("⑧ 영주자 — 재류 기한이 없어 카드 유효기간을 적는다", () => {
  const base = {
    kind: "residence_card" as const,
    status: "confirmed" as const,
    organizationName: "テスト",
    profile: { nameKatakana: null, nameKo: null, nameJa: null, nameEn: null, nationality: "KR", birthDate: null },
    confirmedByName: null,
  };
  const doc = (residenceStatus: string) => ({
    nameRoman: null, birthDate: null, nationalityText: null, cardNumber: null, residenceStatus,
    expiresOn: "2031-05-01", workRestriction: null, extraActivity: null, confirmedAt: "2026-12-01T00:00:00Z",
  });
  it("영주자는 「カード有効期限」, 영주자의 배우자 등 · 그 밖은 「在留期間満了日」", async () => {
    const { buildPrintSheet } = await import("@/lib/staff-documents/print");
    const labels = (s: string) => buildPrintSheet({ ...base, doc: doc(s) }).bottom.map((r) => r.label);
    expect(labels("永住者")).toContain("カード有効期限");
    expect(labels("永住者")).not.toContain("在留期間満了日");
    expect(labels("永住者の配偶者等")).toContain("在留期間満了日");
    expect(labels("留学")).toContain("在留期間満了日");
  });
  it("안내 문구가 ko · ja · en 모두 있다", async () => {
    const { getDictionary } = await import("@/lib/i18n");
    for (const locale of ["ko", "ja", "en"] as const) {
      const d = getDictionary(locale);
      expect(d.idCard.fieldExpiresPermanentHint).toBeTruthy();
      expect(d.idCard.adminStale).toBeTruthy();
      expect(d.admin.shared.datePrevYear).toBeTruthy();
      expect(d.admin.shared.dateNextYear).toBeTruthy();
    }
  });
});

describe("Ⓐ 직원 서류 보기는 채용이 아니라 사용자 관리 묶음", () => {
  it("staff_documents.view 는 access 묶음", async () => {
    const { capabilityGroupOf } = await import("@/config/capability-groups");
    expect(capabilityGroupOf("staff_documents.view")).toBe("access");
  });
});
