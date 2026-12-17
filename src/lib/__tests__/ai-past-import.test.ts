import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import { AI_SETUP_CONSENT_KINDS } from "@/lib/ai/setup-model";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";

vi.mock("server-only", () => ({}));

import {
  PAST_IMPORT,
  cancelPastImport,
  estimatePastImport,
  latestPastImport,
  resumePastImport,
  runPastImport,
  startPastImport,
  type PastImportDeps,
} from "@/lib/ai/past-import-server";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const USER = "c0000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-15T03:00:00Z");
const RANGE = { from: "2026-09-16", to: "2026-12-15" };

let service: ReturnType<typeof createFakeSupabase>;
let classify: ReturnType<typeof vi.fn>;
let capLeft = 1_000_000;
let maskFails = false;
let reserveFails = false;
let onMask: (() => void) | null = null;

const msg = (org: string, conv: string, direction: string, origin: string | null, body: string, sentAt: string) => ({
  id: `${conv}-${sentAt}-${direction}`, organization_id: org, conversation_id: conv, direction, origin, body, body_lang: "en", sent_at: sentAt,
});

beforeEach(() => {
  capLeft = 1_000_000;
  maskFails = false;
  reserveFails = false;
  onMask = null;
  service = createFakeSupabase(
    {
      organizations: [
        { id: ORG, timezone: "Asia/Tokyo", default_locale: "ko" },
        { id: ORG_B, timezone: "Asia/Tokyo", default_locale: "ja" },
      ],
      organization_settings: [],
      ai_org_settings: [{ organization_id: ORG, enabled: false, paused_at: null }],
      ai_consents: [ORG, ORG_B].flatMap((org) =>
        AI_SETUP_CONSENT_KINDS.map((kind) => ({ id: `${org}-${kind}`, organization_id: org, kind, text_version: AI_CONSENT_VERSIONS[kind], signed_by: USER, signed_at: "2026-12-01T00:00:00.000Z", revoked_at: null })),
      ),
      knowledge_candidates: [],
      knowledge_topics_custom: [],
      ai_import_jobs: [],
      ai_import_job_items: [],
      ai_access_codes: [],
      building_access_codes: [],
      ai_runs: [],
      guest_conversations: [
        { id: "conv-a", organization_id: ORG, guest_name: "Tanaka Hanako" },
        { id: "conv-old", organization_id: ORG, guest_name: "Old Guest" },
        { id: "conv-b", organization_id: ORG_B, guest_name: "Other" },
      ],
      guest_messages: [
        msg(ORG, "conv-a", "guest", "guest", "Is there parking nearby?", "2026-12-10T01:00:00.000Z"),
        msg(ORG, "conv-a", "host", "staff", "Hello Tanaka, the nearest coin parking is two minutes away on foot.", "2026-12-10T02:00:00.000Z"),
        msg(ORG, "conv-a", "host", "automation", "Automatic guide text that must never become a candidate at all.", "2026-12-10T03:00:00.000Z"),
        msg(ORG, "conv-old", "guest", "guest", "Where do we leave the garbage?", "2026-10-01T01:00:00.000Z"),
        msg(ORG, "conv-old", "host", null, "Please leave the garbage in the blue box behind the entrance hall.", "2026-10-01T02:00:00.000Z"),
        msg(ORG, "conv-old", "host", "staff", "This reply is much older than the chosen range and is ignored.", "2026-01-01T02:00:00.000Z"),
        msg(ORG_B, "conv-b", "host", "staff", "Another company secret answer that must stay with that company.", "2026-12-10T02:00:00.000Z"),
      ],
    },
    {
      mask_access_codes: (args) => {
        onMask?.();
        return maskFails ? { data: null, error: { code: "down" } } : { data: args.p_texts, error: null };
      },
      ai_past_conversation_counts: (args, tables) => {
        const rows = tables.guest_messages.filter(
          (row) => row.organization_id === args.p_organization_id && row.direction === "host" && (row.origin === "staff" || row.origin === null) && Date.parse(String(row.sent_at)) >= Date.parse(String(args.p_from)) && Date.parse(String(row.sent_at)) < Date.parse(String(args.p_to)),
        );
        return { data: [{ conversations: new Set(rows.map((row) => row.conversation_id)).size, staff_replies: rows.length }], error: null };
      },
      guest_reply_assist_cost_since_org: () => ({ data: 0, error: null }),
      guest_reply_assist_cost_since: () => ({ data: 0, error: null }),
      ai_run_reserve: (args, tables) => {
        if (reserveFails) return { data: null, error: { code: "down" } };
        const reserve = Number(args.p_reserve_micro_usd);
        if (reserve > capLeft) return { data: null, error: null };
        capLeft -= reserve;
        const id = `run-${tables.ai_runs.length + 1}`;
        tables.ai_runs.push({ id, organization_id: args.p_organization_id, kind: args.p_kind, cost_micro_usd: reserve });
        return { data: id, error: null };
      },
    },
  );
  classify = vi.fn(async () => ({ ok: true, parsed: { topics: [{ n: 1, topic: "parking" }] }, model: "m", inputTokens: 10, outputTokens: 5, costMicroUsd: 700 }));
});

const deps = (): PastImportDeps => ({ service: service.client as never, now: () => NOW, classify: classify as never });
const start = (org = ORG) => startPastImport(deps(), { organizationId: org, range: RANGE, actorUserId: USER });
const far = () => Date.now() + 240_000;
const job = () => service.tables.ai_import_jobs[0];

async function startAndRun(org = ORG) {
  const started = await start(org);
  if (!started.ok) throw new Error(started.error);
  return runPastImport(deps(), { organizationId: org, jobId: started.jobId, deadline: far() });
}

describe("estimatePastImport", () => {
  it("우리 DB 에 저장된 직원 답장만 세고 비용 · 한도를 같이 준다", async () => {
    const estimate = await estimatePastImport(deps(), ORG, RANGE);
    expect(estimate).toMatchObject({ from: RANGE.from, to: RANGE.to, conversations: 2, staffReplies: 2, exceedsCap: false });
    expect(estimate.estimatedMicroUsd).toBeGreaterThan(0);
    expect(estimate.estimatedMinutes).toBeGreaterThanOrEqual(1);
  });
  it("저장된 대화가 없는 회사 → 0건 · 비용 0", async () => {
    service.tables.guest_messages = [];
    const empty = createFakeSupabase({ ...service.tables, guest_messages: [] }, { ai_past_conversation_counts: () => ({ data: [{ conversations: 0, staff_replies: 0 }], error: null }), guest_reply_assist_cost_since_org: () => ({ data: 0, error: null }) });
    expect(await estimatePastImport({ ...deps(), service: empty.client as never }, ORG, RANGE)).toMatchObject({ conversations: 0, staffReplies: 0, estimatedMicroUsd: 0 });
  });
});

describe("지난 대화 가져오기", () => {
  it("기간 안 직원 답장만 이름을 가린 후보로 — 주제 추천 · 비용은 실제 값으로 정산", async () => {
    expect(await startAndRun()).toBe("done");
    const rows = service.tables.knowledge_candidates;
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toMatch(/Tanaka|Automatic|older than|Another company/);
    expect(rows.find((row) => JSON.stringify(row).includes("coin parking"))).toMatchObject({ topic_key: "parking", status: "pending", source: "past_conversation", organization_id: ORG });
    expect(service.tables.ai_runs.every((row) => row.cost_micro_usd === 700 && row.kind === "kb_extract")).toBe(true);
    expect(await latestPastImport(service.client as never, ORG)).toMatchObject({ status: "done", errorCode: null, total: 2, processed: 2, candidates: 2, ...RANGE });
    expect(await latestPastImport(service.client as never, ORG_B)).toBeNull();
  });

  it("두 회사는 섞이지 않는다", async () => {
    await startAndRun(ORG_B);
    expect(service.tables.knowledge_candidates.every((row) => row.organization_id === ORG_B)).toBe(true);
    expect(JSON.stringify(service.tables.knowledge_candidates)).toContain("Another company");
  });

  const zeroCap = () => service.tables.organization_settings.push({ organization_id: ORG, guest_ai_monthly_cap_micro_usd: 0 });
  it("돌기 전에 한도가 0 이 되면 cap_zero 로 끝난다 — 다음 달을 기다려도 풀리지 않는다", async () => {
    const started = await start();
    if (!started.ok) throw new Error(started.error);
    zeroCap();
    expect(await runPastImport(deps(), { organizationId: ORG, jobId: started.jobId, deadline: far() })).toBe("done");
    expect(job()).toMatchObject({ status: "done", error_code: "cap_zero" });
    expect(job().finished_at).toBeTruthy();
    expect(classify).not.toHaveBeenCalled();
    expect(await latestPastImport(service.client as never, ORG)).toMatchObject({ status: "done", errorCode: "cap_zero" });
  });

  it("첫 묶음 뒤 한도가 0 이 되면 만든 후보는 남기고 cap_zero — 미룬 이유도 cap_zero, 「다음 실행에 다시」 안내는 없다", async () => {
    classify.mockImplementationOnce(async () => {
      zeroCap();
      return { ok: true, parsed: { topics: [{ n: 1, topic: "parking" }] }, model: "m", inputTokens: 1, outputTokens: 1, costMicroUsd: 1 };
    });
    expect(await startAndRun()).toBe("done");
    expect(service.tables.knowledge_candidates).toHaveLength(1);
    expect(job()).toMatchObject({ status: "done", error_code: "cap_zero", candidate_count: 1 });
    expect(service.tables.ai_import_job_items.filter((row) => row.outcome === "deferred")).toEqual([expect.objectContaining({ reason_key: "cap_zero", alt_key: null })]);
    expect(service.tables.ai_runs).toHaveLength(1);
  });

  it("월 한도에 닿으면 멈추고 그때까지의 후보는 남는다(cap_reached)", async () => {
    capLeft = 50_000; // 예약 한 번만 들어간다
    expect(await startAndRun()).toBe("done");
    expect(service.tables.knowledge_candidates).toHaveLength(1);
    expect(job()).toMatchObject({ status: "done", error_code: "cap_reached", candidate_count: 1 });
    expect(service.tables.ai_import_job_items.filter((row) => row.outcome === "deferred")).toEqual([expect.objectContaining({ reason_key: "cap_reached", alt_key: "retry_later" })]);
  });

  it("모델이 실패하면 낱말 맞추기로 주제를 붙인다(맞는 낱말이 없을 때만 주제 없음)", async () => {
    classify.mockResolvedValue({ ok: false, reason: "failed", model: "m", inputTokens: 0, outputTokens: 0, costMicroUsd: 0 });
    await startAndRun();
    const topicOf = (text: string) => service.tables.knowledge_candidates.find((row) => JSON.stringify(row).includes(text))?.topic_key;
    expect(service.tables.knowledge_candidates).toHaveLength(2);
    expect(topicOf("coin parking")).toBe("parking");
    expect(topicOf("garbage")).toBeNull(); // 주제 이름(Trash)이 글에 없다 — 직원이 고른다
  });

  it.each([
    ["none", [{ n: 1, topic: "none" }]],
    ["없는 키", [{ n: 1, topic: "made_up" }]],
    ["빠진 번호", []],
  ])("모델이 %s 을 준 항목만 낱말 맞추기로 채운다", async (_name, topics) => {
    classify.mockResolvedValue({ ok: true, parsed: { topics }, model: "m", inputTokens: 1, outputTokens: 1, costMicroUsd: 1 });
    await startAndRun();
    expect(service.tables.knowledge_candidates.map((row) => row.topic_key)).toEqual(["parking", null]);
  });

  describe("DB 일시 오류", () => {
    const failReads = (table: string, when: () => boolean) => {
      const real = service.client.from.bind(service.client);
      (service.client as { from: unknown }).from = (name: string) => {
        if (name === table && when()) throw new Error("connection reset");
        return real(name as never);
      };
    };

    it("읽다가 실패하면 닫지 않고 남겨 틱이 이어서 끝낸다 — 후보가 겹치지 않는다", async () => {
      // 첫 묶음이 저장된 뒤의 대화 읽기만 실패한다.
      let recovered = false;
      failReads("guest_messages", () => service.tables.knowledge_candidates.length === 1 && !recovered);
      expect(await startAndRun()).toBe("paused");
      expect(job()).toMatchObject({ status: "running", candidate_count: 1 });
      recovered = true;
      job().updated_at = new Date(NOW.getTime() - 5 * 60_000).toISOString();
      expect(await resumePastImport(service.client as never, ORG, { now: () => NOW, deadline: far(), classify: classify as never })).toBe("done");
      expect(service.tables.knowledge_candidates).toHaveLength(2);
    });

    it("계속 실패해도 24시간이 지나면 stale 로 닫힌다", async () => {
      failReads("guest_messages", () => job()?.status === "running");
      expect(await startAndRun()).toBe("paused");
      Object.assign(job(), { created_at: new Date(NOW.getTime() - 25 * 3_600_000).toISOString(), updated_at: new Date(NOW.getTime() - 5 * 60_000).toISOString() });
      expect(await resumePastImport(service.client as never, ORG, { now: () => NOW, deadline: far(), classify: classify as never })).toBe("failed");
      expect(job()).toMatchObject({ status: "failed", error_code: "stale" });
      expect(classify).not.toHaveBeenCalled();
    });

    const quiet = (minutes = 5) => void (job().updated_at = new Date(NOW.getTime() - minutes * 60_000).toISOString());
    const tick = (deadline = far()) => resumePastImport(service.client as never, ORG, { now: () => NOW, deadline, classify: classify as never });

    it("진행 없이 다섯 번 이어도 낫지 않으면 failed 로 닫아 Beds24 가져오기 자리를 비운다", async () => {
      failReads("guest_messages", () => job()?.status === "running");
      expect(await startAndRun()).toBe("paused");
      for (let count = 1; count <= PAST_IMPORT.maxStalledResumes; count += 1) {
        quiet();
        expect(await tick()).toBe("paused");
        expect(job()).toMatchObject({ status: "running", failed_count: count });
      }
      quiet();
      expect(await tick()).toBe("failed");
      expect(job()).toMatchObject({ status: "failed", error_code: "failed", finished_at: NOW.toISOString() });
      expect(classify).not.toHaveBeenCalled();
      expect(await tick()).toBeNull();
    });

    it("도중에 끊긴 실행(오류도 못 남김)도 이은 횟수로 센다", async () => {
      await start();
      Object.assign(job(), { failed_count: PAST_IMPORT.maxStalledResumes });
      quiet();
      expect(await tick()).toBe("failed");
      expect(job()).toMatchObject({ status: "failed", error_code: "failed" });
    });

    it("한 묶음이라도 나아가면 횟수는 0 부터 다시 센다", async () => {
      let recovered = false;
      failReads("guest_messages", () => job()?.status === "running" && (!recovered || service.tables.knowledge_candidates.length === 1));
      await startAndRun();
      for (let count = 0; count < PAST_IMPORT.maxStalledResumes - 1; count += 1) {
        quiet();
        await tick();
      }
      expect(job().failed_count).toBe(PAST_IMPORT.maxStalledResumes - 1);
      recovered = true;
      quiet();
      expect(await tick()).toBe("paused"); // 첫 구간을 저장하고 다음 구간 읽기에서 다시 실패
      expect(job()).toMatchObject({ status: "running", failed_count: 0, candidate_count: 1 });
    });

    it("시간이 모자라 쉰 것은 실패로 세지 않는다", async () => {
      await start();
      for (let count = 0; count < PAST_IMPORT.maxStalledResumes + 2; count += 1) {
        quiet();
        expect(await tick(Date.now())).toBe("paused");
      }
      expect(job()).toMatchObject({ status: "running", failed_count: 0 });
      quiet();
      expect(await tick()).toBe("done");
    });

    it("모델을 부른 뒤 저장이 실패하면 failed — 같은 묶음 비용을 되풀이해 내지 않는다", async () => {
      failReads("knowledge_candidates", () => classify.mock.calls.length > 0);
      expect(await startAndRun()).toBe("failed");
      expect(classify).toHaveBeenCalledTimes(1);
      expect(job()).toMatchObject({ status: "failed", error_code: "failed" });
    });
  });

  it("예약이 오류로 실패해도 모델 없이 낱말 맞추기로 남긴다", async () => {
    reserveFails = true;
    await startAndRun();
    expect(classify).not.toHaveBeenCalled();
    expect(service.tables.knowledge_candidates.map((row) => row.topic_key)).toEqual(["parking", null]);
  });

  describe("도는 중에 멈춤 · 동의 철회", () => {
    const cases: Array<[string, () => void, string]> = [
      ["일시 멈춤", () => void (service.tables.ai_org_settings[0].paused_at = NOW.toISOString()), "ai_disabled"],
      ["세팅을 끝낸 뒤 끔", () => void Object.assign(service.tables.ai_org_settings[0], { enabled: false, setup_completed_at: NOW.toISOString() }), "ai_disabled"],
      ...AI_SETUP_CONSENT_KINDS.map(
        (kind): [string, () => void, string] => [
          `${kind} 철회`,
          () => void (service.tables.ai_consents.find((row) => row.organization_id === ORG && row.kind === kind)!.revoked_at = NOW.toISOString()),
          "consent_required",
        ],
      ),
    ];
    it.each(cases)("첫 묶음 뒤 %s → 모델 호출 1번 · 만든 후보는 남음", async (_name, stop, errorCode) => {
      classify.mockImplementation(async () => {
        stop();
        return { ok: true, parsed: { topics: [{ n: 1, topic: "parking" }] }, model: "m", inputTokens: 10, outputTokens: 5, costMicroUsd: 700 };
      });
      expect(await startAndRun()).toBe("stopped");
      expect(classify).toHaveBeenCalledTimes(1);
      expect(service.tables.knowledge_candidates).toHaveLength(1);
      expect(job()).toMatchObject({ status: "cancelled", error_code: errorCode, candidate_count: 1 });
    });
  });

  describe("겹쳐 돌기", () => {
    const takeOver = () => void (job().updated_at = "2026-12-15T03:09:00.000Z");
    it("모델이 답하는 사이 다른 실행이 이어받으면 저장하지 않고 줄도 건드리지 않는다", async () => {
      classify.mockImplementation(async () => {
        takeOver();
        job().candidate_count = 7;
        return { ok: true, parsed: { topics: [] }, model: "m", inputTokens: 1, outputTokens: 1, costMicroUsd: 1 };
      });
      expect(await startAndRun()).toBe("stopped");
      expect(service.tables.knowledge_candidates).toHaveLength(0);
      expect(job()).toMatchObject({ status: "running", candidate_count: 7, updated_at: "2026-12-15T03:09:00.000Z" });
    });
    it("가리는 사이 이어받으면 모델을 부르지 않는다", async () => {
      onMask = takeOver;
      expect(await startAndRun()).toBe("stopped");
      expect(classify).not.toHaveBeenCalled();
      expect(job().status).toBe("running");
    });
    it("가리기 바로 전에 소식을 남긴다", async () => {
      let seen: unknown;
      onMask = () => void (seen ??= job().updated_at);
      const started = await start();
      job().updated_at = "2026-12-15T02:00:00.000Z";
      await runPastImport(deps(), { organizationId: ORG, jobId: (started as { jobId: string }).jobId, deadline: far() });
      expect(seen).not.toBe("2026-12-15T02:00:00.000Z");
    });
    it("끊긴 Beds24 가져오기(15분 넘게 조용)는 마지막 소식 시각으로 닫고 시작한다", async () => {
      const quiet = new Date(NOW.getTime() - 20 * 60_000).toISOString();
      service.tables.ai_import_jobs.push({ id: "old", organization_id: ORG, kind: "beds24_import", status: "running", updated_at: quiet });
      expect(await start()).toMatchObject({ ok: true });
      expect(job()).toMatchObject({ status: "failed", error_code: "stale", finished_at: quiet });
    });
  });

  it("하루 넘게 끝나지 못한 실행은 잇지 않고 failed/stale 로 닫는다", async () => {
    await start();
    Object.assign(job(), { created_at: new Date(NOW.getTime() - 25 * 3_600_000).toISOString(), updated_at: new Date(NOW.getTime() - 5 * 60_000).toISOString() });
    expect(await resumePastImport(service.client as never, ORG, { now: () => NOW, deadline: far(), classify: classify as never })).toBe("failed");
    expect(job()).toMatchObject({ status: "failed", error_code: "stale" });
    expect(classify).not.toHaveBeenCalled();
  });

  it("가리기가 실패하면 저장도 전송도 없다", async () => {
    maskFails = true;
    expect(await startAndRun()).toBe("failed");
    expect(classify).not.toHaveBeenCalled();
    expect(service.tables.knowledge_candidates).toHaveLength(0);
    expect(job()).toMatchObject({ status: "failed", error_code: "mask_unavailable" });
  });

  it("동의가 없거나 옛 판이면 시작하지 않고, 도는 중에 없어지면 멈춘다", async () => {
    const consent = service.tables.ai_consents.find((row) => row.organization_id === ORG)!;
    consent.revoked_at = NOW.toISOString();
    expect(await start()).toEqual({ ok: false, error: "consent_required" });
    consent.revoked_at = null;
    const started = await start();
    consent.revoked_at = NOW.toISOString();
    expect(await runPastImport(deps(), { organizationId: ORG, jobId: (started as { jobId: string }).jobId, deadline: far() })).toBe("stopped");
    expect(job()).toMatchObject({ status: "cancelled", error_code: "consent_required" });
  });

  it("멈춘 회사는 시작하지 않는다", async () => {
    service.tables.ai_org_settings[0].paused_at = NOW.toISOString();
    expect(await start()).toEqual({ ok: false, error: "ai_disabled" });
  });

  it("다른 가져오기가 도는 중이면 busy", async () => {
    service.tables.ai_import_jobs.push({ id: "x", organization_id: ORG, kind: "beds24_import", status: "running", updated_at: NOW.toISOString() });
    expect(await start()).toEqual({ ok: false, error: "busy" });
    service.tables.ai_import_jobs[0].kind = "past_conversations";
    expect(await start()).toEqual({ ok: false, error: "busy" });
  });

  it("취소하면 후보를 더 만들지 않고, 다른 회사 것은 취소하지 못한다", async () => {
    const started = await start();
    expect(await cancelPastImport(service.client as never, ORG_B, NOW)).toBe(false);
    expect(job().status).toBe("running");
    expect(await cancelPastImport(service.client as never, ORG, NOW)).toBe(true);
    expect(await runPastImport(deps(), { organizationId: ORG, jobId: (started as { jobId: string }).jobId, deadline: far() })).toBe("stopped");
    expect(service.tables.knowledge_candidates).toHaveLength(0);
    expect(job().status).toBe("cancelled");
  });

  it("시간이 다 되면 자리를 남기고, 틱이 이어서 끝내며 후보가 겹치지 않는다", async () => {
    const started = await start();
    expect(await runPastImport(deps(), { organizationId: ORG, jobId: (started as { jobId: string }).jobId, deadline: Date.now() })).toBe("paused");
    expect(job().status).toBe("running");
    // 방금 소식이 있던 실행은 틱이 건드리지 않는다.
    Object.assign(job(), { created_at: NOW.toISOString(), updated_at: NOW.toISOString() });
    expect(await resumePastImport(service.client as never, ORG, { now: () => NOW, deadline: far(), classify: classify as never })).toBeNull();
    Object.assign(job(), { updated_at: new Date(NOW.getTime() - 5 * 60_000).toISOString() });
    expect(await resumePastImport(service.client as never, ORG, { now: () => NOW, deadline: far(), classify: classify as never })).toBe("done");
    expect(service.tables.knowledge_candidates).toHaveLength(2);
  });

  it("승인 대기가 가득 차면 더 만들지 않는다(pending_full)", async () => {
    service.tables.ai_org_settings[0].import_max_pending = 1;
    expect(await startAndRun()).toBe("done");
    expect(service.tables.knowledge_candidates).toHaveLength(1);
    expect(job()).toMatchObject({ status: "done", error_code: "pending_full" });
  });

  describe("후보가 1,000개를 넘는 회사", () => {
    const garbage = () => service.tables.knowledge_candidates.find((row) => JSON.stringify(row).includes("garbage"));
    const fillNewer = () =>
      service.tables.knowledge_candidates.push(
        ...Array.from({ length: 1_000 }, (_, n) => ({
          id: `new-${n}`, organization_id: ORG, source: "past_conversation", source_ref: `past:new-${n}`, status: "rejected", draft_body: { answer: `${n}` }, created_at: "2026-12-15T02:00:00.000Z",
        })),
      );

    it("최근 1,000개 밖의 같은 답도 DB 에서 찾아 모델을 다시 부르지 않는다", async () => {
      await startAndRun();
      for (const row of service.tables.knowledge_candidates) Object.assign(row, { status: "rejected", created_at: "2026-11-01T00:00:00.000Z" });
      expect(garbage()).toBeDefined();
      fillNewer();
      classify.mockClear();
      const runs = service.tables.ai_runs.length;
      expect(await startAndRun()).toBe("done");
      expect(classify).not.toHaveBeenCalled();
      expect(service.tables.ai_runs).toHaveLength(runs);
      expect(service.tables.knowledge_candidates).toHaveLength(1_002);
    });

    it("다른 회사의 같은 답은 「이미 있음」이 아니다", async () => {
      await startAndRun();
      for (const row of service.tables.knowledge_candidates) row.organization_id = ORG_B;
      classify.mockClear();
      await startAndRun();
      expect(classify).toHaveBeenCalled();
    });

    it("그 확인이 실패하면 모델을 부르지 않고 틱이 다시 본다", async () => {
      const real = service.client.from.bind(service.client);
      (service.client as { from: unknown }).from = (name: string) => {
        const query = real(name as never) as unknown as { in: (column: string, values: unknown[]) => unknown };
        const realIn = query.in;
        query.in = (column, values) => {
          if (column === "source_ref") throw new Error("connection reset");
          return realIn.call(query, column, values);
        };
        return query;
      };
      expect(await startAndRun()).toBe("paused");
      expect(classify).not.toHaveBeenCalled();
      expect(job().status).toBe("running");
    });
  });

  it("같은 기간을 다시 가져와도 같은 답을 또 만들지 않는다", async () => {
    await startAndRun();
    const again = await start();
    await runPastImport(deps(), { organizationId: ORG, jobId: (again as { jobId: string }).jobId, deadline: far() });
    expect(service.tables.knowledge_candidates).toHaveLength(2);
  });
});
