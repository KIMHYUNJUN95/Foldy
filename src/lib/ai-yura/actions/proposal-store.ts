// 유라 확인 카드 — 제안 표(202702160101) 읽기 · 쓰기. 상태를 바꾸는 일은 모두 한 문장이다. 설계: docs/product/51c-yura-actions-plan.md §3-3

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, Json } from "@/types/database";
import type { YuraMessage, YuraOwner } from "../chat/chat-model";
import { toYuraCardView, type YuraCardResult, type YuraCardRow, type YuraCardView, type YuraFailReason, type YuraProposalStatus } from "./proposal-model";

type TableRow = Database["public"]["Tables"]["yura_action_proposals"]["Row"];
/** 표의 줄 — json 칸과 까닭만 좁힌다(그 모양으로만 쓰므로). */
export type YuraProposalRow = Omit<TableRow, "card" | "result" | "reason" | "input"> & Pick<YuraCardRow, "card" | "result" | "reason"> & { input: { [key: string]: Json } };
export type YuraProposalDraft = Pick<YuraProposalRow, "surface" | "bundle_key" | "tool_name" | "risk" | "input" | "input_hash" | "before" | "card">;
type Inserted = { proposal: YuraProposalRow; closed_id: string | null };
type MessageRow = Pick<YuraMessage, "id" | "seq" | "role" | "content"> & { context: Json; evidence: Json; created_at: string };
/** `yura_turn_with_proposal` 의 답. */
export type YuraTurnWithProposal = Inserted & { user: MessageRow; assistant: MessageRow };

export type YuraProposalEnd = {
  status: Extract<YuraProposalStatus, "executed" | "partial" | "failed" | "unknown" | "undone">;
  reason: YuraFailReason | null;
  result: YuraCardResult | null;
  undo?: Json;
};
/** 한 사람 · 한 회사의 제안. null = 지금 그 상태가 아니다(이미 끝남 · 시간 지남 · 내 것 아님). DB 오류는 던진다. */
export type YuraProposalStore = {
  load: (id: string) => Promise<YuraProposalRow | null>;
  /** 내 카드인데 다른 회사에서 만든 것인가. */
  elsewhere: (id: string) => Promise<boolean>;
  claim: (id: string, action: "execute" | "undo", inputHash: string) => Promise<YuraProposalRow | null>;
  finish: (id: string, end: YuraProposalEnd) => Promise<YuraProposalRow | null>;
  replace: (id: string, kind: "changed" | "recheck", draft: YuraProposalDraft) => Promise<Inserted | null>;
  cancel: (id: string) => Promise<YuraProposalRow | null>;
  /** 둘째 확인 — 확인한 입력값의 지문을 남긴다(고친 글이면 입력값 · 카드도 같이). */
  review: (id: string, inputHash: string, next: Pick<YuraProposalDraft, "input" | "input_hash" | "card">) => Promise<YuraProposalRow | null>;
};

/** DB 의 답(json · 넓은 줄)을 부르는 쪽이 아는 모양으로. */
function unwrap<T>(where: string, result: { data: unknown; error: { code?: string } | null }): T {
  if (result.error) throw new Error(`yura_proposal_${where}:${result.error.code ?? "error"}`);
  return result.data as T;
}

/** 주인은 서버가 세션에서 만든 값만. 서비스 키로 쓰므로 회사 · 사람 조건을 줄마다 붙인다. */
export function yuraProposalStore(db: SupabaseClient<Database>, owner: YuraOwner): YuraProposalStore {
  const key = (id: string) => ({ p_id: id, p_org: owner.organizationId, p_user: owner.userId });
  return {
    cancel: async (id) =>
      unwrap(
        "cancel",
        await db
          .from("yura_action_proposals")
          .update({ finished_at: new Date().toISOString(), status: "cancelled" })
          .eq("organization_id", owner.organizationId)
          .eq("user_id", owner.userId)
          .eq("id", id)
          .eq("status", "pending")
          .gt("expires_at", new Date().toISOString())
          .select("*")
          .maybeSingle(),
      ),
    claim: async (id, action, inputHash) => unwrap("claim", await db.rpc("yura_proposal_claim", { ...key(id), p_action: action, p_hash: inputHash })),
    elsewhere: async (id) => unwrap<unknown>("elsewhere", await db.rpc("yura_proposal_elsewhere", key(id))) === true,
    finish: async (id, end) =>
      unwrap("finish", await db.rpc("yura_proposal_finish", { ...key(id), p_reason: end.reason, p_result: end.result, p_status: end.status, p_undo: end.undo ?? null })),
    load: async (id) =>
      unwrap("load", await db.from("yura_action_proposals").select("*").eq("organization_id", owner.organizationId).eq("user_id", owner.userId).eq("id", id).maybeSingle()),
    replace: async (id, kind, draft) => unwrap("replace", await db.rpc("yura_proposal_replace", { ...key(id), p_kind: kind, p_proposal: draft })),
    review: async (id, inputHash, next) =>
      unwrap(
        "review",
        await db
          .from("yura_action_proposals")
          .update({ card: next.card, input: next.input, input_hash: next.input_hash, reviewed_hash: next.input_hash })
          .eq("organization_id", owner.organizationId)
          .eq("user_id", owner.userId)
          .eq("id", id)
          .eq("status", "pending")
          .eq("risk", "high")
          .eq("input_hash", inputHash)
          .gt("expires_at", new Date().toISOString())
          .select("*")
          .maybeSingle(),
      ),
  };
}

/** 화면에 주는 칸 — 사람에게 열 권한이 있는 것만(입력값 · 바꾸기 전 값 · 되돌릴 자료 · 지문 없음). */
const CARD_COLUMNS = "id, message_id, tool_name, risk, card, status, reason, expires_at, claimed_at, finished_at, result, undo_until, replaced_by, created_at";
/** 한 대화에서 읽는 카드 수(최신부터) — 줄은 30일 뒤 지워지므로 넉넉하다. */
const CARDS_MAX = 200;

/** 이 대화의 카드(만든 순서). 읽기는 세션 클라이언트(RLS). null = 읽지 못함 — 대화는 그대로 보인다. */
export async function listYuraCards(read: SupabaseClient<Database>, owner: YuraOwner, conversationId: string, now = new Date()): Promise<YuraCardView[] | null> {
  const { data, error } = await read
    .from("yura_action_proposals")
    .select(CARD_COLUMNS)
    .eq("organization_id", owner.organizationId)
    .eq("user_id", owner.userId)
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(CARDS_MAX);
  if (error || !data) {
    console.error("[yura-chat] cards", error?.code ?? "error");
    return null;
  }
  return (data as unknown as YuraCardRow[]).map((row) => toYuraCardView(row, now)).reverse();
}
