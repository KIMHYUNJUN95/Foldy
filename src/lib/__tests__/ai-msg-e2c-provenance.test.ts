import { describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import { evidenceChipLabel } from "@/components/guest-messages/ai-state-model";
import { getDictionary } from "@/lib/i18n";

vi.mock("server-only", () => ({}));

import { loadMessageProvenance } from "@/lib/ai/provenance-server";

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";

function setup() {
  return createFakeSupabase({
    guest_messages: [
      { id: "m1", organization_id: ORG_A, origin: "ai_draft", ai_run_id: "run-1" },
      { id: "m2", organization_id: ORG_A, origin: "ai_auto", ai_run_id: "run-2" },
    ],
    ai_runs: [
      {
        id: "run-1", organization_id: ORG_A, decision: "draft", decision_reasons: ["reference_only", "reference_not_auto"],
        kb_evidence: [
          { kind: "reference", id: "c1", sourceId: "s1", title: "Old title", page: 3, scope: "org", contentHash: "h1" },
          { kind: "reference", id: "c2", sourceId: "s-gone", title: "Gone guide", page: null, scope: "building", contentHash: "h2" },
          { kind: "reference", id: "c3", sourceId: "s-b", title: "Other org", page: 1, scope: "org", contentHash: "h3" },
        ],
      },
      {
        id: "run-2", organization_id: ORG_A, decision: "auto", decision_reasons: ["reference_conflict"],
        kb_evidence: [
          { id: "kb-1", topicKey: "parking", scope: "org", buildingId: null, roomId: null },
          { kind: "reference", id: "c1", sourceId: "s1", title: "Old title", page: 3, scope: "org", contentHash: "h1" },
        ],
      },
    ],
    knowledge_items: [{ id: "kb-1", organization_id: ORG_A, status: "approved" }],
    knowledge_topics_custom: [],
    knowledge_sources: [
      { id: "s1", organization_id: ORG_A, title: "Parking guide" },
      { id: "s-b", organization_id: ORG_B, title: "Secret B" },
    ],
  });
}

describe("E2-c 출처 — 자료 칩", () => {
  it("자료 줄은 kind reference · 지금 제목 · 쪽, 지워진 자료는 기록 때 제목 + deleted, 남의 회사 자료 제목은 섞이지 않음", async () => {
    const service = setup();
    const map = await loadMessageProvenance(service.client as never, { organizationId: ORG_A, messageIds: ["m1", "m2"], locale: "ko" });
    const m1 = map.get("m1");
    expect(m1?.referenceConflict).toBe(false);
    expect(m1?.evidence.map((chip) => [chip.kind, chip.name, chip.page, chip.deleted])).toEqual([
      ["reference", "Parking guide", 3, false],
      ["reference", "Gone guide", null, true],
      ["reference", "Other org", 1, true],
    ]);
    expect(JSON.stringify(m1)).not.toContain("Secret B");
    const m2 = map.get("m2");
    expect(m2?.referenceConflict).toBe(true);
    expect(m2?.evidence.map((chip) => chip.kind)).toEqual(["kb", "reference"]);
    expect(m2?.evidence[0]).toMatchObject({ kind: "kb", id: "kb-1", sourceId: null, page: null, deleted: false });
  });

  it("예전 기록(kind 없음)은 KB 칩 그대로 · 깨진 자료 줄은 버린다", async () => {
    const service = setup();
    service.tables.ai_runs[0].kb_evidence = [
      { id: "kb-1", topicKey: "parking", scope: "org", buildingId: null, roomId: null },
      { kind: "reference", id: "c9" },
      { kind: "reference", id: "c8", sourceId: "s1", page: 2.5 },
    ];
    const map = await loadMessageProvenance(service.client as never, { organizationId: ORG_A, messageIds: ["m1"], locale: "ko" });
    expect(map.get("m1")?.evidence.map((chip) => [chip.kind, chip.id, chip.page])).toEqual([["kb", "kb-1", null], ["reference", "c8", null]]);
  });
});

describe("자료 칩 이름 — ko · ja · en", () => {
  it.each(["ko", "ja", "en"] as const)("%s", (locale) => {
    const copy = getDictionary(locale).guestMessages.aiState;
    const withPage = evidenceChipLabel({ kind: "reference", name: "Parking guide", topicKey: "", page: 3 }, copy);
    const noPage = evidenceChipLabel({ kind: "reference", name: "Parking guide", topicKey: "", page: null }, copy);
    expect(withPage).toContain("Parking guide");
    expect(withPage).toContain("3");
    expect(withPage).not.toMatch(/\{(name|page)\}/);
    expect(noPage).toContain("Parking guide");
    expect(noPage).not.toMatch(/\{(name|page)\}/);
    expect(evidenceChipLabel({ kind: "reference", name: " ", topicKey: "", page: null }, copy)).toContain(copy.topicFallback);
  });

  it("ko 는 「자료에서 찾음 · 이름 · N쪽」", () => {
    const copy = getDictionary("ko").guestMessages.aiState;
    expect(evidenceChipLabel({ kind: "reference", name: "주차 안내", topicKey: "", page: 3 }, copy)).toBe("자료에서 찾음 · 주차 안내 · 3쪽");
    expect(evidenceChipLabel({ kind: "reference", name: "{page}", topicKey: "", page: 3 }, copy)).toBe("자료에서 찾음 · {page} · 3쪽");
  });
});
