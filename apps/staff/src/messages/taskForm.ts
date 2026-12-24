// 업무 양식 한 장의 상태 — 화면(TaskSheet)은 이것을 그리기만 한다.
// `submissionId` 는 양식 한 장에 하나다. 결과를 모르면(응답 잃음 · 500 · 503) 실제로는 만들어졌을 수 있어 같은 id 로만 다시 보내고,
// 그동안은 종류와 내용을 잠근다(고친 내용은 같은 id 로는 반영되지 않고, id 를 바꾸면 두 건이 된다).
// 같은 id 가 한 건으로 묶이는 것은 약 10분 — 그 뒤와 `task_conflict` 뒤에는 다시 보내지 않고, 확인한 뒤 「새 양식으로」를 눌렀을 때만 새 id 를 만든다.
import { taskResendStale } from './assist';

export type TaskPhase = 'editing' | 'sending' | 'unknown' | 'conflict';
export type TaskForm = { id: string; firstSentAt: number | null; phase: TaskPhase };
export type TaskSettled = 'unknown' | 'conflict' | 'refused' | 'ignored';
export type TaskFormView = { locked: boolean; button: 'create' | 'creating' | 'retry' | 'fresh'; notice: 'unknown' | 'check' | 'conflict' | null };

export function taskStart(id: string): TaskForm {
  return { id, firstSentAt: null, phase: 'editing' };
}

/** 확인이 먼저다 — 같은 id 로 더 보내면 안 된다. */
function mustCheck(form: TaskForm, now: number): boolean {
  return form.phase === 'conflict' || (form.phase === 'unknown' && taskResendStale(form.firstSentAt, now));
}

export function taskView(form: TaskForm, now: number): TaskFormView {
  if (form.phase === 'editing') return { locked: false, button: 'create', notice: null };
  if (form.phase === 'sending') return { locked: true, button: 'creating', notice: null };
  if (form.phase === 'conflict') return { locked: true, button: 'fresh', notice: 'conflict' };
  return mustCheck(form, now) ? { locked: true, button: 'fresh', notice: 'check' } : { locked: true, button: 'retry', notice: 'unknown' };
}

/** 만들기 · 다시 시도를 눌렀다. `send` 가 참일 때만 보낸다 — 10분 판정은 누르는 순간에 다시 한다. */
export function taskPress(form: TaskForm, now: number): { form: TaskForm; send: boolean } {
  if (form.phase === 'sending' || mustCheck(form, now)) return { form, send: false };
  return { form: { id: form.id, firstSentAt: form.firstSentAt ?? now, phase: 'sending' }, send: true };
}

/** 보낸 결과(성공은 화면이 양식을 닫는다). `ignored` 는 겹친 호출의 `busy` · `dropped` — 보내는 중을 풀지 않는다. */
export function taskSettle(form: TaskForm, outcome: TaskSettled): TaskForm {
  if (form.phase !== 'sending' || outcome === 'ignored') return form;
  // 분명한 거절은 만들어진 것이 없다 — 고쳐서 같은 id 로 처음부터.
  if (outcome === 'refused') return { id: form.id, firstSentAt: null, phase: 'editing' };
  return { id: form.id, firstSentAt: form.firstSentAt, phase: outcome };
}

/** 「새 양식으로」 — 확인이 필요한 상태에서만 새 id 로 바꾼다(적은 내용은 화면이 그대로 둔다). */
export function taskFresh(form: TaskForm, now: number, newId: string): TaskForm {
  return mustCheck(form, now) ? taskStart(newId) : form;
}
