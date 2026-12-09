// 0-G G3 Q5 — 화면을 그리며 고객 회사에 쓰는 곳(읽음 · 열람 기록 · 정리 · Beds24 동기화)이 지원 보기에서 건너뛰는가.
// 목록 = 2026-12-09 조사(문서 14 「지원 보기」). 새 곁쓰기를 더하면 여기에도 한 줄.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AppSession } from "@/lib/session";
import { shouldSkipSideEffectWrite } from "@/lib/support-mode";

// 공용 함수 3개는 실제로 불러, service 클라이언트의 쓰기(insert · update · upsert · rpc)가 불리는지 본다.
const fake = vi.hoisted(() => {
  const writes: string[] = [];
  const tables: Record<string, unknown[]> = {};
  function builder(table: string) {
    const b: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "is", "order", "limit", "maybeSingle"]) b[m] = () => b;
    for (const m of ["insert", "update", "upsert", "delete"]) {
      b[m] = () => {
        writes.push(`${m} ${table}`);
        return b;
      };
    }
    b.then = (resolve: (v: unknown) => unknown) => resolve({ data: tables[table] ?? [], error: null });
    return b;
  }
  const client = {
    from: (table: string) => builder(table),
    rpc: async (fn: string) => {
      writes.push(`rpc ${fn}`);
      return { data: null, error: null };
    },
  };
  return { writes, tables, client };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => fake.client }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => fake.client }));

import { ensureBoardPostRead } from "@/lib/board-queries";
import { listPendingBoardReports } from "@/lib/board-moderation";
import { recordPrint } from "@/lib/staff-documents/print-server";

const ROOT = join(__dirname, "..", "..", "..");

// 공용 함수 3개(게시판 읽음 · 신고 정리 · 인쇄 기록)는 아래에서 실제로 돌려 본다. 화면 파일 3곳은 글자로 본다.
const GUARDED: Array<{ file: string; near: string }> = [
  { file: "src/app/mobile/announcements/[id]/page.tsx", near: "ensureAnnouncementRead(" },
  { file: "src/app/admin/ops/calendar/page.tsx", near: "scheduleOpsCalendarOpenRefresh(session" },
  { file: "src/app/mobile/ops/calendar/page.tsx", near: "scheduleOpsCalendarOpenRefresh(session" },
];

describe("지원 보기 곁쓰기 건너뛰기", () => {
  it("판정은 supportMode 하나", () => {
    expect(shouldSkipSideEffectWrite({ supportMode: { organizationId: "o", grantId: "g", expiresAt: "2026-12-09T00:00:00Z" } })).toBe(true);
    expect(shouldSkipSideEffectWrite({ supportMode: null })).toBe(false);
  });

  it.each(GUARDED)("$file — 쓰기 바로 앞(8줄 안)에서 shouldSkipSideEffectWrite 를 본다", ({ file, near }) => {
    const lines = readFileSync(join(ROOT, file), "utf8").split("\n");
    const at = lines.findIndex((l) => l.includes(near));
    expect(at, `${file} 에 ${near} 가 없다`).toBeGreaterThanOrEqual(0);
    const window = lines.slice(Math.max(0, at - 8), at + 4).join("\n");
    expect(window).toContain("shouldSkipSideEffectWrite(session)");
  });
});

const ORG = "11111111-1111-4111-8111-111111111111";
function sessionOf(support: boolean): AppSession {
  return {
    user: { id: "u1", role: "owner" },
    organization: { id: ORG, name: "Org" },
    capabilities: ["board.moderate", "staff_documents.view"],
    supportMode: support ? { organizationId: ORG, grantId: "g", expiresAt: "2099-01-01T00:00:00Z" } : null,
  } as unknown as AppSession;
}

describe("지원 보기 곁쓰기 건너뛰기 — 공용 함수 실제 동작(쓰기 호출 여부)", () => {
  beforeEach(() => {
    fake.writes.length = 0;
    for (const key of Object.keys(fake.tables)) delete fake.tables[key];
    // 신고 1건 — 대상 글이 없어(지워짐) 정리(update)가 일어나는 모양. 인쇄할 현재 서류 1건 + 활성 멤버.
    fake.tables.board_reports = [
      { id: "r1", target_type: "post", post_id: "p1", comment_id: null, reason: "spam", note: null, created_at: "2026-12-09T00:00:00Z", target_author_user_id: null },
    ];
    fake.tables.board_posts = [];
    fake.tables.staff_id_documents = [{ id: "d1", user_id: "u2" }];
    fake.tables.memberships = [{ user_id: "u2" }];
  });

  it.each([
    ["ensureBoardPostRead", (s: AppSession) => ensureBoardPostRead(s, "p1")],
    ["listPendingBoardReports", (s: AppSession) => listPendingBoardReports(s)],
    ["recordPrint", (s: AppSession) => recordPrint(s, ["u2"])],
  ] as const)("%s — 지원 보기면 쓰기 없음, 보통 세션이면 쓴다", async (_name, run) => {
    await run(sessionOf(true));
    expect(fake.writes).toEqual([]);
    await run(sessionOf(false));
    expect(fake.writes.length).toBeGreaterThan(0);
    expect(fake.writes.every((w) => /^(insert|update|upsert|rpc) /.test(w))).toBe(true);
  });
});
