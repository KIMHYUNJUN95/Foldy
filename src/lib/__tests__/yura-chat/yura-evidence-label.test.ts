/** 근거 이름은 저장 검사(UTF-16 200)를 넘지 않는다 — 한 곳(`runYuraTool`)에서 맞춘다. 넘으면 답 전체가 저장되지 않는다. */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { normalizeYuraEvidence, YURA_CHAT_LIMITS } from "@/lib/ai-yura/chat/chat-model";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";

const FAMILY = "👨‍👩‍👧‍👦"; // 한 글자로 보이는 그림 문자(UTF-16 11칸)
const run = async (label: string | undefined, tool = YURA_BUNDLES[0]!.tools[0]!) => {
  const out = await runYuraTool(tool.name, {}, {} as never, {} as never, [{ ...tool, run: async () => ({ data: {}, evidence: [{ id: "t1", kind: "tasks", ...(label === undefined ? {} : { label }) }], ok: true as const }) }]);
  if (!out.ok) throw new Error(out.error);
  return out.evidence;
};

describe("근거 이름", () => {
  it("모든 묶음의 모든 도구 — 그림 문자 120자 이름도 저장 검사를 통과한다", async () => {
    for (const bundle of YURA_BUNDLES) {
      for (const tool of bundle.tools.filter((item) => item.risk === "read")) {
        const evidence = await run("😀".repeat(120), tool);
        expect(evidence[0]!.label, tool.name).toBe("😀".repeat(100));
        expect(normalizeYuraEvidence(evidence), tool.name).toEqual(evidence);
      }
    }
  });

  it("이어 붙인 그림 문자를 반으로 자르지 않는다", async () => {
    const [item] = await run(FAMILY.repeat(30));
    expect(item!.label).toBe(FAMILY.repeat(Math.floor(YURA_CHAT_LIMITS.contextFieldMax / FAMILY.length)));
  });

  it("짧은 이름 · 이름 없음은 그대로, 빈 이름은 칸을 뺀다", async () => {
    expect(await run("비품 정리")).toEqual([{ id: "t1", kind: "tasks", label: "비품 정리" }]);
    expect(await run(undefined)).toEqual([{ id: "t1", kind: "tasks" }]);
    expect(normalizeYuraEvidence(await run(""))).toEqual([{ id: "t1", kind: "tasks" }]);
  });
});
