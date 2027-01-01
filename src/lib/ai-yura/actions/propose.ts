// 유라 확인 카드 — 도구 호출을 「제안」으로 바꾼다. 읽기만 하고 저장하지 않는다(저장은 답과 함께 — chat-store).
// 설계: docs/product/51c-yura-actions-plan.md §3-1

import "server-only";

import { createHash } from "node:crypto";
import type { AppSession } from "@/lib/session";
import type { YuraBundle, YuraTool, YuraToolError, YuraToolLoaders, YuraWriteContext, YuraWriteInput } from "../tools/types";
import { canonicalJson, type YuraCard } from "./proposal-model";
import type { YuraProposalDraft } from "./proposal-store";

export type YuraPreparedProposal = { ok: true; draft: YuraProposalDraft } | { ok: false; error: YuraToolError | "company_changed"; why?: string };

/** 화면과 같은 권한 키로 미리 거르기 — 마지막 판정은 원래 액션의 가드가 한다. */
export function yuraToolPermitted(session: AppSession, tool: Pick<YuraTool, "capability" | "capabilityMode">): boolean {
  const { capability } = tool;
  if (typeof capability === "string") return true;
  const has = (key: (typeof capability)[number]) => session.capabilities.includes(key);
  return tool.capabilityMode === "all" ? capability.every(has) : capability.some(has);
}

/** 이미 검사한 입력값으로 지금 값을 읽어 카드를 만든다. */
export async function buildYuraProposal(bundle: YuraBundle, tool: YuraTool, input: YuraWriteInput, ctx: YuraWriteContext, loaders: YuraToolLoaders): Promise<YuraPreparedProposal> {
  const { risk, write } = tool;
  if (!write || risk === "read") return { error: "invalid_input", ok: false };
  try {
    const made = await write.prepare(input, ctx, loaders);
    // 읽는 사이 회사를 바꿨으면 다른 회사의 값일 수 있다 — 버린다(`runYuraTool` 과 같은 확인).
    if (loaders.sameCompany && !(await loaders.sameCompany(ctx.session))) return { error: "company_changed", ok: false };
    if (!made.ok) return made;
    const card: YuraCard = { ...made.card, press: write.press, undoable: write.undo !== undefined };
    const draft: YuraProposalDraft = {
      before: made.before,
      bundle_key: bundle.key,
      card,
      input,
      input_hash: createHash("sha256").update(canonicalJson(input)).digest("hex"),
      risk,
      surface: ctx.surface,
      tool_name: tool.name,
    };
    // 저장되는 모양(JSON)으로 맞춘다 — 비어 있는 칸이 남지 않게.
    return { draft: JSON.parse(JSON.stringify(draft)) as YuraProposalDraft, ok: true };
  } catch (error) {
    console.error("[yura-action] prepare failed", tool.name, error instanceof Error ? error.name : "unknown");
    return { error: "failed", ok: false };
  }
}

/** 모델이 쓰기 도구를 불렀을 때: 권한 → 입력 → 지금 값 읽기. */
export async function prepareYuraProposal(bundle: YuraBundle, tool: YuraTool, rawInput: unknown, ctx: YuraWriteContext, loaders: YuraToolLoaders): Promise<YuraPreparedProposal> {
  if (!yuraToolPermitted(ctx.session, tool)) return { error: "no_permission", ok: false };
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) return { error: "invalid_input", ok: false };
  let input: YuraWriteInput | null | undefined;
  try {
    input = tool.write?.parse(rawInput as Record<string, unknown>);
  } catch (error) {
    console.error("[yura-action] parse failed", tool.name, error instanceof Error ? error.name : "unknown");
    return { error: "failed", ok: false };
  }
  return input ? buildYuraProposal(bundle, tool, input, ctx, loaders) : { error: "invalid_input", ok: false };
}
