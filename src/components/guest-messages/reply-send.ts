/** 답장 칸 보내기 경로의 결과 모양 · 토스트 판정 — 순수(서버 액션 · React 없음, 시험에서 바로 부른다). */
import type { guestWrites } from "@/components/guest-messages/guest-writes";

/**
 * 답장 칸(`Composer`)의 보내기 경로 — 결과에 `toastShown` 이 있으면 보내기 경로가 이미 토스트(「넘긴 일도 닫았어요 · 되돌리기」 등)를
 * 띄운 것이라 답장 칸이 「보냈어요」로 덮지 않는다(토스트는 한 칸).
 */
export type ReplySendResult = Awaited<ReturnType<typeof guestWrites.sendReply>> & { toastShown?: boolean };
export type ReplySender = (input: Parameters<typeof guestWrites.sendReply>[0]) => Promise<ReplySendResult>;

/** 답장 칸이 「보냈어요」 토스트를 띄울지 — 보내기 경로가 이미 띄웠으면 아니다(실패 토스트도 같은 표시로 건너뛴다). */
export function composerShowsQueuedToast(result: ReplySendResult): boolean {
  return result.ok && !result.toastShown;
}
