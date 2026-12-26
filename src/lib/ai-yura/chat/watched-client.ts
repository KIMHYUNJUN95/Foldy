import "server-only";

import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Client = ReturnType<typeof getSupabaseServiceClient>;

/**
 * 읽기 실패를 지켜보는 DB 창구 — 화면 본체 중에는 실패를 삼키고 「없음 · 0 · 꺼짐」 으로 그리는 것이 있다(화면은 그 칸만 비면 된다).
 * 유라는 그 값을 말로 옮기므로 안심시키는 틀린 답이 된다. 본체에 이 창구를 넘기고 끝난 뒤 `check()` 로 하나라도 실패했으면 던진다.
 * 표가 없을 때의 `head` 읽기는 오류도 수도 없이 온다(본문 없는 404 를 라이브러리가 204 로 바꾼다) — 수가 없는 `head` 도 실패로 본다.
 * 오류 글은 담지 않는다(부르는 쪽은 까닭 없이 「실패」 만 안다).
 */
export function watchedClient(): { check: () => void; db: Client } {
  let broken = false;
  const watch = <T extends object>(source: T, head = false): T =>
    new Proxy(source, {
      get(target, key) {
        const value: unknown = Reflect.get(target, key, target);
        if (typeof value !== "function") return value;
        if (key === "then") {
          return (done?: (result: unknown) => unknown, reject?: (reason: unknown) => unknown) =>
            value.call(
              target,
              (result: unknown) => {
                const { count, error, status } = (result ?? {}) as { count?: unknown; error?: unknown; status?: number };
                if (error || status === 204 || (head && typeof count !== "number")) broken = true;
                return done ? done(result) : result;
              },
              (reason: unknown) => {
                broken = true;
                if (reject) return reject(reason);
                throw reason;
              },
            );
        }
        return (...args: unknown[]) => {
          const out: unknown = value.apply(target, args);
          return out && typeof out === "object" ? watch(out, head || (key === "select" && (args[1] as { head?: boolean } | undefined)?.head === true)) : out;
        };
      },
    });
  return {
    check() {
      if (broken) throw new Error("yura_watched_read_failed");
    },
    db: watch(getSupabaseServiceClient()),
  };
}
