import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

// 채용 점검 수정(2026-12-03) — 숫자 · 재지원은 1,000줄에서 잘리면 안 되고, 전화번호는 숫자만 비교한다.
const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.db }));

import {
  countApplicationsByStatus,
  listApplicationFacets,
  listApplicationHistory,
  listJobApplications,
  summarizeJobApplications,
} from "@/lib/recruit/applications";
import type { AppSession } from "@/lib/session";

const ORG = "00000000-0000-4000-8000-000000000001";
const session = {
  capabilities: ["job_application.read"],
  organization: { id: ORG },
  user: { id: "u", preferredLanguage: "ko" },
} as unknown as AppSession;

function id(n: number) {
  return `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function rows(count: number, extra: (n: number) => Record<string, unknown> = () => ({})) {
  return Array.from({ length: count }, (_, n) => ({
    id: id(n),
    organization_id: ORG,
    applicant_name: `A${n}`,
    status: "pending",
    applied_at: "2026-01-01T00:00:00Z",
    work_days: [],
    source: "applications",
    phone: null,
    job_title: null,
    employment_type: null,
    resume_source_url: null,
    visa_period: null,
    ...extra(n),
  }));
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("1,000줄 넘어도 끝까지 센다", () => {
  it("요약 · 단계 숫자", async () => {
    state.db = createFakeSupabase({ job_applications: rows(1500) }, {}).client;
    const summary = await summarizeJobApplications(session);
    expect(summary.total).toBe(1500);
    expect(summary.byStatus.pending).toBe(1500);
  });

  it("필터 선택지 — 1,200번째 줄에만 있는 공고도 나온다", async () => {
    state.db = createFakeSupabase(
      { job_applications: rows(1500, (n) => (n === 1200 ? { job_title: "늦게 온 공고" } : {})) },
      {},
    ).client;
    expect((await listApplicationFacets(session)).jobTitles).toContain("늦게 온 공고");
  });

  it("재지원 수 — 1,000줄 뒤 같은 번호도 센다", async () => {
    state.db = createFakeSupabase(
      {
        job_applications: rows(1500, (n) =>
          n === 3 ? { phone: "090-1111-2222" } : n === 1400 ? { phone: "09011112222" } : {},
        ),
      },
      {},
    ).client;
    const list = await listJobApplications({
      session,
      filter: { status: "all", jobTitle: null, employmentType: null, from: null, to: null, withResumeOnly: false, query: null },
    });
    expect(list?.find((r) => r.id === id(3))?.repeatCount).toBe(1);
  });
});

describe("전화번호는 숫자만 비교", () => {
  it("하이픈 · 공백 · + 가 달라도 같은 사람의 이전 지원으로 묶는다", async () => {
    state.db = createFakeSupabase(
      {
        job_applications: [
          ...rows(1, () => ({ phone: "090-1111-2222" })),
          { ...rows(1)[0], id: id(7), phone: "090 1111 2222", applied_at: "2025-06-01T00:00:00Z" },
          { ...rows(1)[0], id: id(8), phone: "080-0000-0000" },
        ],
      },
      {},
    ).client;
    const history = await listApplicationHistory({ session, id: id(0), phone: "090-1111-2222" });
    expect(history.map((r) => r.id)).toEqual([id(7)]);
  });
});

describe("단계 탭 숫자는 목록과 같은 필터를 따른다", () => {
  it("기간 · 직무로 좁히면 숫자도 좁혀진다(단계 조건만 뺀다)", async () => {
    state.db = createFakeSupabase(
      {
        job_applications: rows(1300, (n) =>
          n < 3
            ? { job_title: "청소", applied_at: "2026-03-02T10:00:00+09:00", status: n === 0 ? "screening" : "pending" }
            : n === 3
              ? { job_title: "청소", applied_at: "2026-02-28T23:30:00+09:00" }
              : {},
        ),
      },
      {},
    ).client;
    const counts = await countApplicationsByStatus({
      session,
      filter: { status: "pending", jobTitle: "청소", employmentType: null, from: "2026-03-01", to: "2026-03-31", withResumeOnly: false, query: null },
    });
    // n=3 은 도쿄 2/28 23:30 — 기간 밖. 가짜 DB 는 문자열로 비교하므로 경계와 같은 +09:00 꼴로 적는다.
    expect(counts).toEqual({ total: 3, byStatus: { pending: 2, screening: 1, interview: 0 } });
  });
});
