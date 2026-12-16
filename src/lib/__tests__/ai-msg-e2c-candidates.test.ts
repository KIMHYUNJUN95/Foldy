import { describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));

import { proposeFrequentReferenceCandidates } from "@/lib/ai/reference-server";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-12-15T03:00:00.000Z");
const DAY = 86_400_000;

type Tables = Record<string, Record<string, unknown>[]>;

/** `ai_reference_usage_counts` 흉내 — 조직 · 기간 · 시험 실행 제외(SQL 과 같은 규칙). */
function usageCounts(args: Record<string, unknown>, tables: Tables) {
  const since = Date.parse(String(args.p_since));
  const only = Array.isArray(args.p_hashes) ? new Set(args.p_hashes as string[]) : null;
  const counts = new Map<string, { uses: number; last: string }>();
  for (const run of tables.ai_runs) {
    if (run.organization_id !== args.p_organization_id || run.eval_set_id || Date.parse(String(run.created_at)) < since) continue;
    for (const hash of new Set(run.reference_chunk_hashes as string[])) {
      if (only && !only.has(hash)) continue;
      const prev = counts.get(hash);
      counts.set(hash, { uses: (prev?.uses ?? 0) + 1, last: String(run.created_at) });
    }
  }
  return { data: [...counts].map(([content_hash, value]) => ({ content_hash, uses: value.uses, last_used_at: value.last })), error: null };
}

function runs(org: string, hash: string, n: number, opts: { daysAgo?: number; eval?: boolean } = {}) {
  return Array.from({ length: n }, (_, i) => ({
    id: `${org}-${hash}-${i}-${opts.eval ? "e" : "r"}`,
    organization_id: org,
    created_at: new Date(NOW.getTime() - (opts.daysAgo ?? 1) * DAY).toISOString(),
    eval_set_id: opts.eval ? "eval-1" : null,
    reference_chunk_hashes: [hash],
  }));
}

function setup(aiRuns: Record<string, unknown>[], candidates: Record<string, unknown>[] = []) {
  return createFakeSupabase(
    {
      ai_runs: aiRuns,
      knowledge_source_chunks: [
        { id: "c1", organization_id: ORG_A, source_id: "s1", body: "Parking is 300 m away at [위치].", content_hash: "h1", page: 2 },
        { id: "c2", organization_id: ORG_A, source_id: "s1", body: "Second", content_hash: "h2", page: 3 },
        { id: "cb", organization_id: ORG_B, source_id: "sb", body: "B secret passage", content_hash: "h1", page: 1 },
      ],
      knowledge_sources: [
        { id: "s1", organization_id: ORG_A, title: "House guide", scope: "building", building_id: "b-1", room_id: null },
        { id: "sb", organization_id: ORG_B, title: "B guide", scope: "org", building_id: null, room_id: null },
      ],
      knowledge_candidates: candidates,
    },
    { ai_reference_usage_counts: usageCounts },
  );
}

describe("E2-c 30일 3번 — 자주 쓰인 자료 대목 → KB 후보", () => {
  it("30일 안 4번 이상(3번 초과) 쓰인 대목만 후보 · 3번은 아직 · 시험 실행 · 30일 밖은 세지 않음", async () => {
    const service = setup([
      ...runs(ORG_A, "h1", 4),
      ...runs(ORG_A, "h2", 3),
      ...runs(ORG_A, "h2", 5, { eval: true }),
      ...runs(ORG_A, "h2", 5, { daysAgo: 31 }),
    ]);
    const created = await proposeFrequentReferenceCandidates(service.client as never, ORG_A, NOW);
    expect(created).toBe(1);
    const rows = service.tables.knowledge_candidates;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      organization_id: ORG_A,
      source: "reference_frequent",
      status: "pending",
      source_ref: "ref:h1",
      content_hash: "h1",
      reference_source_id: "s1",
      building_id: "b-1",
      room_id: null,
      topic_key: null,
      draft_body: { kind: "reference_passage", answer: "Parking is 300 m away at [위치].", source_title: "House guide", page: 2, uses: 4 },
    });
    const usage = service.rpcCalls.find((call) => call.name === "ai_reference_usage_counts");
    expect((usage?.args as Record<string, unknown>).p_organization_id).toBe(ORG_A);
  });

  it("같은 대목은 다시 만들지 않는다(이미 있거나 지운 후보 포함) · 남의 회사 대목 글은 쓰지 않는다", async () => {
    const service = setup(runs(ORG_A, "h1", 6), [
      { id: "k-old", organization_id: ORG_A, source: "reference_frequent", source_ref: "ref:h1", status: "dismissed", draft_body: {} },
    ]);
    expect(await proposeFrequentReferenceCandidates(service.client as never, ORG_A, NOW)).toBe(0);
    expect(service.tables.knowledge_candidates).toHaveLength(1);
    expect(service.tables.knowledge_candidates[0].status).toBe("dismissed");
    expect(JSON.stringify(service.tables.knowledge_candidates)).not.toContain("B secret");
  });

  it("대목이 이제 없으면(자료 지움 · 다시 읽어 바뀜) 후보를 만들지 않는다 · 빈 회사는 0", async () => {
    const service = setup(runs(ORG_A, "h-gone", 9));
    expect(await proposeFrequentReferenceCandidates(service.client as never, ORG_A, NOW)).toBe(0);
    const empty = setup([]);
    expect(await proposeFrequentReferenceCandidates(empty.client as never, ORG_A, NOW)).toBe(0);
    expect(empty.writes.filter((write) => write.table === "knowledge_candidates")).toHaveLength(0);
  });

  it("두 번 돌려도 후보는 하나", async () => {
    const service = setup(runs(ORG_A, "h1", 4));
    await proposeFrequentReferenceCandidates(service.client as never, ORG_A, NOW);
    await proposeFrequentReferenceCandidates(service.client as never, ORG_A, NOW);
    expect(service.tables.knowledge_candidates).toHaveLength(1);
  });
});

describe("판정 기록 직후 — 그 판정의 해시만", () => {
  it("hashes 를 주면 그 해시만 센다 · 빈 목록이면 부르지도 않는다", async () => {
    const service = setup([...runs(ORG_A, "h1", 4), ...runs(ORG_A, "h2", 4)]);
    expect(await proposeFrequentReferenceCandidates(service.client as never, ORG_A, NOW, [])).toBe(0);
    expect(service.rpcCalls).toHaveLength(0);
    expect(await proposeFrequentReferenceCandidates(service.client as never, ORG_A, NOW, ["h2"])).toBe(1);
    expect((service.rpcCalls[0].args as Record<string, unknown>).p_hashes).toEqual(["h2"]);
  });
});
