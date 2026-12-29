import { gapCount, type KbGapGroup, type KbGapRow } from "@/lib/ai/kb-gaps-model";
import type { KbItemSummary } from "@/lib/ai/kb-types";
import { cellKey, isLive } from "./kb-view";

/** 적용 범위 — 건물 id 또는 회사 공통. */
export const KB_GAP_ORG = "org";

/** 지금 표에 있는 건물(과 건물 모름)의 묶음만 — 운영을 끝낸 건물의 질문은 답을 적을 곳이 없다. */
export function shownGapGroups(groups: readonly KbGapGroup[], buildingIds: ReadonlySet<string>): KbGapGroup[] {
  return groups.filter((group) => group.buildingId === null || buildingIds.has(group.buildingId));
}

/** 답 표 칸별 질문 수 — 건물을 모르는 질문은 회사 공통 칸. */
export function gapsByCell(groups: readonly KbGapGroup[], since: string): Map<string, number> {
  const out = new Map<string, number>();
  for (const group of groups) {
    const count = gapCount(group, since);
    if (count > 0) out.set(cellKey(group.topicKey, group.buildingId), count);
  }
  return out;
}

/** 이 주제 · 범위에 지금 쓰이는 답(그 범위의 것만). */
export function gapItemAt(items: readonly KbItemSummary[], topicKey: string, place: string): KbItemSummary | null {
  const buildingId = place === KB_GAP_ORG ? null : place;
  return items.find((item) => item.topicKey === topicKey && isLive(item) && item.scope === (buildingId ? "building" : "org") && item.buildingId === buildingId) ?? null;
}

/** 처음 고를 범위 — 가장 많이 물은 건물. 그 건물이 회사 공통 답을 쓰고 있거나 건물을 모르면 회사 공통. */
export function firstGapPlace(row: KbGapRow, items: readonly KbItemSummary[]): string {
  const [{ group }] = row.parts;
  if (!group.buildingId) return KB_GAP_ORG;
  const current = items.find((item) => item.id === group.currentItemId);
  return current?.scope === "org" ? KB_GAP_ORG : group.buildingId;
}

/** 고른 범위의 답이 닿는 건물들 — 회사 공통은 모든 건물(AI 가 건물 답과 함께 읽는다). */
export function gapPartsAt(row: KbGapRow, place: string) {
  return place === KB_GAP_ORG ? row.parts : row.parts.filter((part) => part.group.buildingId === place);
}

export type KbGapDraft = { text: string; lang: string; used: readonly string[] };

/** 답장을 답변에 넣기 — 비어 있으면 그 답장의 언어로 시작하고, 쓰던 글이 있으면 뒤에 붙인다. */
export function addReplyToDraft(draft: KbGapDraft, reply: { id: string; text: string; lang: string }): KbGapDraft {
  const before = draft.text.trimEnd();
  return { text: before ? `${before}\n${reply.text}` : reply.text, lang: before ? draft.lang : reply.lang, used: [...draft.used, reply.id] };
}
