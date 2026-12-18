/**
 * 채용 검토 메모 — 다듬기와 저장 줄 세우기(순수 로직, 서버 · 화면이 같이 쓴다).
 *
 * **저장값과 비교값을 같은 방식으로 다듬는다(2026-12-03 독립 검사).** 서버는 앞뒤 공백을 지우고 2000자로 잘라
 * 저장하는데, 화면이 「본 메모」를 다듬지 않은 채(끝 줄바꿈 포함) 보내면 DB 값과 영영 같지 않아 계속 「다른 사람이
 * 고쳤다」(stale)로 막혔다. 그래서 저장할 값 · 비교할 값 모두 `normalizeReviewNote` 를 거친다(빈 값 = null).
 *
 * **저장 중에 또 저장하면 앞 저장이 끝난 뒤에 보낸다.** 그래야 뒤 저장이 앞 저장 결과를 「본 메모」로 삼는다 —
 * 동시에 보내면 뒤 저장이 옛 메모를 기준으로 비교해 내 메모끼리 stale 이 났다.
 */

export const RECRUIT_NOTE_MAX_LENGTH = 2000;

export function normalizeReviewNote(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, RECRUIT_NOTE_MAX_LENGTH) : null;
}

export type NoteSaveResult = { ok: true } | { ok: false; error: string };

export type NoteSaveQueue = {
  /** 서버에 있다고 아는 메모(다듬은 값). 다음 저장의 비교 기준. */
  readonly expected: string | null;
  /** 줄 선 저장 중 마지막 값(없으면 null). 같은 값을 두 번 보내지 않으려고 본다. */
  readonly pending: string | null;
  /** 저장 중에는 마지막으로 줄에 넣은 값과 비교한다. 원래 값으로 되돌린 경우도 저장해야 한다. */
  needsSave(value: string, saved: string): boolean;
  /**
   * 바깥 서버 값을 따라갔다. 저장이 줄 서 있으면 지금 바꾸지 않고 기억해 뒀다가, 줄이 다 비면(waiting 0) 기준으로 삼는다 —
   * 단, 그 사이 내 저장이 성공했으면 그쪽이 더 새 값이라 버린다. (예전엔 줄 서 있는 동안 온 값을 버려서, stale 뒤 다시
   * 고친 저장이 패널을 다시 열 때까지 계속 stale 이었다.)
   */
  adopt(serverValue: string | null): void;
  enqueue(value: string): Promise<NoteSaveResult>;
};

export function createNoteSaveQueue(
  save: (value: string, expected: string | null) => Promise<NoteSaveResult>,
  initialExpected: string | null,
): NoteSaveQueue {
  let expected = normalizeReviewNote(initialExpected);
  let chain: Promise<unknown> = Promise.resolve();
  let pending: string | null = null;
  let waiting = 0;
  /** 줄 서 있는 동안 온 서버 값(없으면 undefined). */
  let deferred: { value: string | null } | undefined;
  return {
    get expected() {
      return expected;
    },
    get pending() {
      return pending;
    },
    needsSave(value, saved) {
      return value !== (pending ?? saved);
    },
    adopt(serverValue) {
      if (waiting === 0) {
        expected = normalizeReviewNote(serverValue);
        deferred = undefined;
      } else {
        deferred = { value: normalizeReviewNote(serverValue) };
      }
    },
    enqueue(value) {
      pending = value;
      waiting += 1;
      const run = chain
        .then(() => save(value, expected))
        .then((result) => {
          if (result.ok) {
            expected = normalizeReviewNote(value);
            deferred = undefined; // 내 저장이 더 새 값.
          }
          return result;
        });
      chain = run.catch(() => undefined);
      return run.finally(() => {
        waiting -= 1;
        if (waiting === 0) {
          pending = null;
          if (deferred) expected = deferred.value;
          deferred = undefined;
        }
      });
    },
  };
}
