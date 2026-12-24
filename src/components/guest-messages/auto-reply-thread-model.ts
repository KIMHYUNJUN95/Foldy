/**
 * 대화 화면의 AI 대기 답 — 순수 판정(시험 대상). docs/product/51d-ai-auto-reply.md §6.
 * 서버가 닫기 전이라도(1분 cron) 직원 답 · 새 고객 글이 화면에 보이면 옛 AI 답을 바로 숨긴다.
 */

import type { AutoReplyWaitingRow, ConversationAutoReply } from "@/lib/ai/auto-reply-types";
import type { AutoReplyThreadCopy } from "@/lib/ai-auto-reply-i18n";
import type { InboxConversationRow, InboxMessage } from "@/lib/guest-messages/inbox-model";

type Line = Pick<InboxMessage, "id" | "direction" | "sentAt"> & { outbox?: { kind: string } | null };

/** 사람이 보낸 답인가 — 자동 안내(규칙)는 고객 질문에 대한 답이 아니다. */
function answers(line: Line): boolean {
  return line.direction === "host" && line.outbox?.kind !== "auto";
}

/** 지금 보여 줄 대기 답 하나. 보내는 중(queued)은 대화에 말풍선이 이미 있어 주지 않는다. */
export function visibleAutoReply(replies: readonly ConversationAutoReply[], lines: readonly Line[]): ConversationAutoReply | null {
  for (const reply of replies) {
    if (reply.status !== "waiting" && reply.status !== "confirm") continue;
    const since = Date.parse(lines.find((line) => line.id === reply.guestMessageId)?.sentAt ?? reply.createdAt);
    const superseded = lines.some(
      (line) => line.id !== reply.guestMessageId && (line.direction === "guest" || answers(line)) && Date.parse(line.sentAt) > since,
    );
    if (!superseded) return reply;
  }
  return null;
}

/** 답을 기다리는 대화인가 — 아닐 때는 다시 묻지 않는다. */
export function awaitsReply(lines: readonly Line[]): boolean {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].direction === "guest") return true;
    if (answers(lines[i])) return false;
  }
  return false;
}

/** 「12분」 · 「1시간 5분」. 1분도 안 남았으면 null(= 곧). */
export function timeLeft(sendAt: string | null, now: Date, copy: Pick<AutoReplyThreadCopy, "minutes" | "minutesOne" | "hours" | "hoursOne" | "hoursMinutes">): string | null {
  const left = sendAt ? Math.ceil((Date.parse(sendAt) - now.getTime()) / 60_000) : 0;
  if (!Number.isFinite(left) || left < 1) return null;
  const h = Math.floor(left / 60);
  const m = left % 60;
  if (h === 0) return (m === 1 ? copy.minutesOne : copy.minutes).replace("{n}", String(m));
  if (m === 0) return (h === 1 ? copy.hoursOne : copy.hours).replace("{h}", String(h));
  return copy.hoursMinutes.replace("{h}", String(h)).replace("{m}", String(m));
}

/** `{time}` 같은 자리 앞뒤로 나눈다 — 그 자리만 굵게 그리려고(어순은 언어마다 다르다). */
export function splitAt(template: string, slot: string): [string, string] {
  const at = template.indexOf(slot);
  return at < 0 ? [template, ""] : [template.slice(0, at), template.slice(at + slot.length)];
}

/** 목록 줄에 붙일 대기 표시. 그 뒤에 새 글 · 답이 있으면 붙이지 않는다. */
export function waitingModes(
  waiting: readonly AutoReplyWaitingRow[],
  rows: readonly Pick<InboxConversationRow, "id" | "lastGuestAt" | "lastReplyAt" | "outboxAlert">[],
): ReadonlyMap<string, "auto" | "confirm"> {
  const byId = new Map<string, AutoReplyWaitingRow>();
  for (const each of waiting) if (!byId.has(each.conversationId)) byId.set(each.conversationId, each);
  const out = new Map<string, "auto" | "confirm">();
  for (const row of rows) {
    const each = byId.get(row.id);
    // 보내지 못한 답 등 더 급한 표시가 있으면 그대로 둔다.
    if (!each || row.outboxAlert) continue;
    const since = Date.parse(each.guestSentAt);
    if ((row.lastGuestAt && Date.parse(row.lastGuestAt) > since) || (row.lastReplyAt && Date.parse(row.lastReplyAt) > since)) continue;
    out.set(row.id, each.mode);
  }
  return out;
}
