/**
 * 실패 기록 — 손님 메시지 읽기 · 쓰기 · AI 도움이 **이 함수 하나**로 남긴다. 오류 **이름과 코드만** 찍는다.
 *
 * DB · 바깥 서비스의 오류 문장에는 줄 값(손님 말 · 연락처 · 출입 번호 · 검색어)이 섞여 올 수 있다(`Failing row contains (…)` ·
 * `Key (…)=(…)`). 그래서 문장은 찍지 않고, 고장을 찾는 데 필요한 것만 찍는다. docs/planning/23a-rn-r2-design.md §7-5
 *
 * 코드는 차례로 ① 오류의 `code`(DB · 인증 서버) ② 우리 쪽이 붙인 「… failed: <코드>」 · 「…_failed:<코드>」 꼬리
 * ③ `guestStepError(단계)` 가 붙인 **고정된 단계 이름**(코드가 없는 오류를 가르는 용도 — 값이 아니라 코드에 적힌 낱말).
 * 어느 것도 짧은 영숫자(`[A-Za-z0-9_]{1,32}`)가 아니면 버리고 `-` 로 찍는다.
 */
const SAFE_CODE = /^[A-Za-z0-9_]{1,32}$/;
const CODE_TAIL = /failed: ?([A-Za-z0-9_]{1,32})$/;

/** 코드가 없는 고장에 붙이는 단계 이름 — 정해 둔 낱말만(자유 글을 넣지 않는다). */
export type GuestFailureStep = "photo_verify" | "signed_upload" | "no_row" | "outbox_lookup";

class GuestStepError extends Error {
  readonly step: GuestFailureStep;
  constructor(step: GuestFailureStep) {
    super("guest step failed");
    this.name = "GuestStepError";
    this.step = step;
  }
}

/** 코드 없는 고장을 던질 때 — 기록에 `step_<단계>` 로 남는다. */
export function guestStepError(step: GuestFailureStep): Error {
  return new GuestStepError(step);
}

/** 기록에 찍을 「이름 코드」 — 시험이 직접 본다. */
export function describeGuestFailure(error: unknown): string {
  const name = error instanceof Error && SAFE_CODE.test(error.name) ? error.name : "unknown";
  const raw = (error as { code?: unknown } | null)?.code;
  if (typeof raw === "string" && SAFE_CODE.test(raw)) return `${name} ${raw}`;
  const tail = error instanceof Error ? CODE_TAIL.exec(error.message)?.[1] : undefined;
  if (tail) return `${name} ${tail}`;
  const step = (error as { step?: unknown } | null)?.step;
  if (typeof step === "string" && SAFE_CODE.test(step)) return `${name} step_${step}`.slice(0, 80);
  return `${name} -`;
}

export function logGuestFailure(where: string, error: unknown): void {
  console.error(where, describeGuestFailure(error));
}
