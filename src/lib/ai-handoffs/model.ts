/**
 * 「넘긴 일」 판정 — 순수 함수(DB · 세션 없음). 묶음 · 기한 지남 · 「N분 뒤 다음 사람에게」 · 닫기 이유 · 되돌리기.
 * docs/product/51a §9.
 */
import {
  HANDOFF_CLOSE_REASONS,
  HANDOFF_NO_EVIDENCE_REASON,
  HANDOFF_NOTE_MAX,
  HANDOFF_UNDO_WINDOW_MS,
  type HandoffGroup,
  type HandoffItem,
  type HandoffSeverity,
  type HandoffStatus,
  type HandoffUserCloseReason,
} from "@/lib/ai-handoffs/types";

export const DEFAULT_HANDOFF_DUE_MINUTES = { urgent: 15, normal: 120 } as const;

export function isOpenStatus(status: HandoffStatus): boolean {
  return status === "open" || status === "claimed";
}

export function handoffGroupOf(row: { status: HandoffStatus; assigned_to: string | null }, userId: string): HandoffGroup {
  if (!isOpenStatus(row.status)) return "done";
  if (row.status === "open" || !row.assigned_to) return "unclaimed";
  return row.assigned_to === userId ? "mine" : "others";
}

export function isHandoffOverdue(row: { status: HandoffStatus; due_at: string | null }, now: Date): boolean {
  if (!isOpenStatus(row.status) || !row.due_at) return false;
  return new Date(row.due_at).getTime() <= now.getTime();
}

/** 회사 설정 기한(없으면 기본 급함 15분 · 보통 2시간). */
export function handoffDueAt(
  severity: HandoffSeverity,
  settings: { handoff_due_minutes_urgent: number; handoff_due_minutes_normal: number } | null,
  now: Date,
): string {
  const minutes =
    severity === "urgent"
      ? (settings?.handoff_due_minutes_urgent ?? DEFAULT_HANDOFF_DUE_MINUTES.urgent)
      : (settings?.handoff_due_minutes_normal ?? DEFAULT_HANDOFF_DUE_MINUTES.normal);
  return new Date(now.getTime() + minutes * 60_000).toISOString();
}

export type IncidentTiming = {
  acked_at: string | null;
  current_step: number;
  next_step: number | null;
  step_started_at: string;
  escalation_minutes: number | null;
  escalation_minutes_final: number | null;
};

/**
 * 알림이 다음 사람에게 넘어가는 시각 — 엔진(`planRecipients`)과 같은 규칙: ① 에서는 `escalation_minutes`, ② 부터는 `_final`,
 * 기준은 그 단계가 시작된 시각. 확인됐거나(맡음 · 닫힘) 더 넘길 단계가 없으면 null.
 */
export function nextEscalationAt(incident: IncidentTiming | null): string | null {
  if (!incident || incident.acked_at || incident.next_step === null) return null;
  const minutes = incident.current_step >= 2 ? (incident.escalation_minutes_final ?? incident.escalation_minutes) : incident.escalation_minutes;
  if (minutes === null || minutes === undefined) return null;
  return new Date(new Date(incident.step_started_at).getTime() + minutes * 60_000).toISOString();
}

/** 「N분 뒤」 — 올림, 0 아래로 내려가지 않음. */
export function minutesUntil(iso: string | null, now: Date): number | null {
  if (!iso) return null;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - now.getTime()) / 60_000));
}

export function isUserCloseReason(value: unknown): value is HandoffUserCloseReason {
  return typeof value === "string" && (HANDOFF_CLOSE_REASONS as readonly string[]).includes(value);
}

/** 스팸 · 답 필요 없음 = 버림(dismissed), 나머지 = 처리함(resolved). */
export function closeStatusFor(reason: HandoffUserCloseReason | "inbox_reply"): "resolved" | "dismissed" {
  return reason === "spam" || reason === "no_reply_needed" ? "dismissed" : "resolved";
}

export type CloseInputCheck =
  | { ok: true; reason: HandoffUserCloseReason; note: string | null; status: "resolved" | "dismissed" }
  | { ok: false; error: "invalid" | "note_required" };

export function checkCloseInput(reason: unknown, note: unknown): CloseInputCheck {
  if (!isUserCloseReason(reason)) return { ok: false, error: "invalid" };
  if (note !== undefined && note !== null && typeof note !== "string") return { ok: false, error: "invalid" };
  const trimmed = typeof note === "string" ? note.trim() : "";
  if (trimmed.length > HANDOFF_NOTE_MAX) return { ok: false, error: "invalid" };
  if (reason === "other" && !trimmed) return { ok: false, error: "note_required" };
  return { ok: true, reason, note: trimmed || null, status: closeStatusFor(reason) };
}

/** 되돌리면 돌아갈 상태 — 맡은 사람이 남아 있으면 맡음, 아니면 열림. */
export function reopenStatusFor(row: { assigned_to: string | null }): "open" | "claimed" {
  return row.assigned_to ? "claimed" : "open";
}

export function canUndoClose(row: { status: HandoffStatus; resolved_at: string | null }, now: Date): boolean {
  if (isOpenStatus(row.status) || !row.resolved_at) return false;
  const elapsed = now.getTime() - new Date(row.resolved_at).getTime();
  return elapsed >= 0 && elapsed <= HANDOFF_UNDO_WINDOW_MS;
}

export function suggestSaveAsKb(reasonCode: string): boolean {
  return reasonCode === HANDOFF_NO_EVIDENCE_REASON;
}

/** 열린 묶음: 기한 지남 먼저 → 기한 빠른 순(없으면 뒤) → 먼저 넘긴 순. 끝난 일: 닫은 시각 최신순. */
export function sortHandoffs(items: HandoffItem[], group: HandoffGroup): HandoffItem[] {
  const copy = [...items];
  if (group === "done") {
    return copy.sort((a, b) => (Date.parse(b.resolvedAt ?? "") || 0) - (Date.parse(a.resolvedAt ?? "") || 0) || b.id.localeCompare(a.id));
  }
  return copy.sort((a, b) => {
    if (a.overdue !== b.overdue) return a.overdue ? -1 : 1;
    if (a.dueAt !== b.dueAt) {
      if (!a.dueAt) return 1;
      if (!b.dueAt) return -1;
      return Date.parse(a.dueAt) - Date.parse(b.dueAt);
    }
    return Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.id.localeCompare(b.id);
  });
}
