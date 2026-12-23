import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const loadEquipmentFacts = vi.fn();
vi.mock("@/lib/ai/equipment-server", () => ({ loadEquipmentFacts: (...args: unknown[]) => loadEquipmentFacts(...args) }));
vi.mock("@/lib/ai-handoffs/server", () => ({ openOrMergeHandoff: vi.fn() }));
vi.mock("@/lib/guest-messages/ai-assist-server", () => ({ assistCapReached: vi.fn(async () => false) }));
vi.mock("@/lib/ai/providers/embeddings", () => ({ embedTexts: vi.fn(async () => null) }));

import { EQUIPMENT_UNCONFIRMED_CHECK, gatherDecisionEvidence, withEquipmentCheck } from "@/lib/ai/decide-server";
import type { EquipmentFact } from "@/lib/ai/equipment-model";

const fact = (kindKey: string, names: string[], value: EquipmentFact["value"], origin: EquipmentFact["origin"]): EquipmentFact => ({ kindKey, name: names[0], names, value, origin });
const facts = [
  fact("elevator", ["Elevator", "엘리베이터"], "present", "ai"),
  fact("safe", ["Safe", "금고"], null, null),
  fact("washer", ["Washing machine", "세탁기"], null, null),
  fact("dryer", ["Dryer", "건조기"], "present", "human"),
];
const equipment = { facts, hasAnyData: true };
const model = (body: string, equipmentKeys?: string[] | null) => ({ confident: true, checks: [] as string[], body, equipmentKeys });
const blocked = (guest: string, body: string, keys?: string[] | null, loaded: Parameters<typeof withEquipmentCheck>[2] = equipment) =>
  withEquipmentCheck(model(body, keys), guest, loaded)?.checks.includes(EQUIPMENT_UNCONFIRMED_CHECK) ?? false;

describe("설비 자동 보내기 가드 — 모델이 돌려준 설비 키로", () => {
  it.each([
    ["Is the area safe?", "Yes, the neighbourhood is very safe at night."],
    ["Thanks!", "Have a safe trip!"],
    ["Is there a hair dryer?", "Yes, a hair dryer is in the bathroom drawer."],
    ["Is there a dishwasher?", "There is no dishwasher, sorry."],
  ])("막지 않는다: %s", (guest, body) => {
    expect(blocked(guest, body, [])).toBe(false);
  });

  it.each([
    ["Is there a washing machine?", ["washer"]],
    ["Does the building have a lift?", ["elevator"]],
    ["有洗衣机吗？", ["washer"]],
    ["金庫はありますか？", ["safe"]],
    ["Is there a sauna?", ["sauna"]],
  ])("키로 막는다: %s", (guest, keys) => {
    expect(blocked(guest, "We will check and get back to you.", keys)).toBe(true);
  });

  it("사람이 정한 설비만 물었으면 통과 · 답 글의 낱말로는 막지 않는다", () => {
    expect(blocked("건조기 있나요?", "네, 건조기가 있습니다. 금고 옆에 있어요.", ["dryer"])).toBe(false);
  });

  it("키를 안 주는 옛 호출은 손님 글의 낱말로만(안전한 쪽)", () => {
    expect(blocked("Is there a safe in the room?", "…")).toBe(true);
    expect(blocked("Is there a dishwasher?", "The washing machine is next to the safe.", null)).toBe(false);
  });

  it("설비를 안 쓰는 회사 · 설비 없이 부른 옛 판정은 그대로", () => {
    expect(blocked("Is there a safe?", "…", ["safe"], { facts: [], hasAnyData: false })).toBe(false);
    expect(withEquipmentCheck(model("…", ["safe"]), "Is there a safe?", undefined)?.checks).toEqual([]);
    expect(withEquipmentCheck(null, "Is there a safe?", equipment)).toBeNull();
  });

  it("설비를 못 읽었으면 무엇을 물었든 자동을 막는다", () => {
    expect(blocked("What time is check-in?", "15:00.", [], { facts: [], hasAnyData: true, failed: true })).toBe(true);
  });
});

describe("gatherDecisionEvidence — 설비 읽기 실패", () => {
  const context = { buildingId: "b1", roomId: "r1", audience: "booked" } as never;
  const input = { organizationId: "o1", guestText: "hi", topicKey: null, now: new Date("2026-12-23T00:00:00Z"), lang: "en", referenceHits: [] };
  beforeEach(() => {
    loadEquipmentFacts.mockReset();
  });

  it("판정이 죽지 않고 「전부 미확인 + 자동 막기」 표시를 준다", async () => {
    loadEquipmentFacts.mockImplementation(async () => {
      throw new Error("values read failed: 57014");
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const gathered = await gatherDecisionEvidence({} as never, context, input);
    errors.mockRestore();
    expect(gathered.equipment).toEqual({ facts: [], hasAnyData: true, failed: true });
  });

  it("설비를 안 쓰는 회사의 정상 상태는 실패가 아니다", async () => {
    loadEquipmentFacts.mockResolvedValue({ facts: [], hasAnyData: false });
    const gathered = await gatherDecisionEvidence({} as never, context, input);
    expect(gathered.equipment).toEqual({ facts: [], hasAnyData: false });
    expect(blocked("Is there a safe?", "…", ["safe"], gathered.equipment)).toBe(false);
  });
});
