"use client";

// 「기억 보기 · 지우기」 — 유라가 이 사람의 지난 대화에서 기억해 둔 요약. 한 건씩 지운다(되돌릴 수 없음 → 가운데 확인 창).
import { useCallback, useEffect, useRef, useState } from "react";
import { deleteYuraMemoryAction, getYuraMemoryEnabledAction, listYuraMemoriesAction } from "@/actions/yura-chat";
import type { YuraMemory } from "@/lib/ai-yura/chat/chat-model";
import type { Locale } from "@/lib/i18n";
import { haptic } from "@/lib/haptics";
import type { YuraChatDictionary } from "@/lib/yura-chat-i18n";
import { appendYuraPage, formatYuraWhen, shiftYuraCursor, yuraSafe } from "@/components/ai/yura-chat/yura-chat-model";
import { YcConfirm } from "@/components/ai/yura-chat/yura-chat-bits";

type State = {
  status: "loading" | "ready" | "error";
  items: YuraMemory[];
  nextCursor: string | null;
  enabled: boolean;
  more: boolean;
};

const START: State = { enabled: true, items: [], more: false, nextCursor: null, status: "loading" };

export function YuraMemoryView({
  t,
  locale,
  timeZone,
  onToast,
}: {
  t: YuraChatDictionary;
  locale: Locale;
  /** 회사 시간대 — 기억을 고친 때를 이 시간대로 적는다. */
  timeZone: string;
  onToast: (text: string, tone?: "error") => void;
}) {
  const [state, setState] = useState<State>(START);
  const [confirm, setConfirm] = useState<YuraMemory | null>(null);
  const [busy, setBusy] = useState(false);
  const aliveRef = useRef(true);

  const load = useCallback(
    () =>
      // 목록과 켜짐 여부는 서로 기다릴 이유가 없다 — 같이 부른다.
      Promise.all([yuraSafe(() => listYuraMemoriesAction()), yuraSafe(() => getYuraMemoryEnabledAction())]).then(([list, setting]) => {
        if (!aliveRef.current) return;
        if (!list.ok) {
          setState((current) => ({ ...current, status: "error" }));
          return;
        }
        setState({
          enabled: setting.ok ? setting.data.enabled : true,
          items: list.data.items,
          more: false,
          nextCursor: list.data.nextCursor,
          status: "ready",
        });
      }),
    [],
  );

  useEffect(() => {
    aliveRef.current = true;
    void load();
    return () => {
      aliveRef.current = false;
    };
  }, [load]);

  const more = async () => {
    const cursor = state.nextCursor;
    if (!cursor || state.more) return;
    setState((current) => ({ ...current, more: true }));
    const result = await yuraSafe(() => listYuraMemoriesAction({ cursor }));
    if (!aliveRef.current) return;
    if (!result.ok) {
      setState((current) => ({ ...current, more: false }));
      onToast(t.toastFailed, "error");
      return;
    }
    setState((current) => ({
      ...current,
      items: appendYuraPage(current.items, result.data.items),
      more: false,
      // 기다리는 동안 지운 기억이 있으면 그만큼 이미 당겨져 있다 — 서버가 준 다음 위치도 같은 만큼 당긴다.
      nextCursor: shiftYuraCursor(result.data.nextCursor, Number(cursor) - Number(current.nextCursor ?? cursor) || 0),
    }));
  };

  const remove = async () => {
    if (!confirm || busy) return;
    setBusy(true);
    const result = await yuraSafe(() => deleteYuraMemoryAction({ id: confirm.id }));
    if (!aliveRef.current) return;
    setBusy(false);
    // 이미 없는 기억(not_found)도 지워진 것으로 본다. 실패하면 확인 창을 그대로 둔다 — 단추가 다시 켜져 바로 다시 누를 수 있게.
    if (!result.ok && result.error !== "not_found") {
      haptic("error");
      onToast(t.toastFailed, "error");
      return;
    }
    setConfirm(null);
    haptic("success");
    // 줄을 뺀 만큼 「더 보기」 시작 위치도 당긴다(안 그러면 다음 쪽이 한 건 건너뛴다).
    setState((current) => {
      const items = current.items.filter((item) => item.id !== confirm.id);
      return { ...current, items, nextCursor: shiftYuraCursor(current.nextCursor, current.items.length - items.length) };
    });
    onToast(t.toastMemoryDeleted);
  };

  return (
    <div className="yc-memory">
      <p className="yc-memory__intro">{t.memoryIntro}</p>
      {state.status === "ready" && !state.enabled ? <p className="yc-memory__off">{t.memoryOff}</p> : null}
      {state.status === "loading" ? (
        <p className="yc-note" role="status">
          {t.loading}
        </p>
      ) : state.status === "error" ? (
        <div className="yc-note">
          <p>{t.loadFailed}</p>
          <button
            type="button"
            className="yc-btn"
            onClick={() => {
              setState(START);
              void load();
            }}
          >
            {t.retry}
          </button>
        </div>
      ) : state.items.length === 0 ? (
        <p className="yc-note">{t.memoryEmpty}</p>
      ) : (
        <ul className="yc-memories">
          {state.items.map((item) => (
            <li key={item.id} className="yc-mem">
              <div className="yc-mem__head">
                <span className="yc-mem__from">{t.memoryFrom.replace("{name}", item.conversationTitle.trim() || t.untitled)}</span>
                <time className="yc-mem__when" dateTime={item.updatedAt}>
                  {formatYuraWhen(item.updatedAt, locale, timeZone)}
                </time>
              </div>
              <p className="yc-mem__text">{item.summary}</p>
              <button type="button" className="yc-mem__delete" onClick={() => setConfirm(item)}>
                {t.memoryDelete}
              </button>
            </li>
          ))}
        </ul>
      )}
      {state.status === "ready" && state.nextCursor ? (
        <div className="yc-list__more">
          <button type="button" className="yc-btn" disabled={state.more} onClick={() => void more()}>
            {t.loadMore}
          </button>
        </div>
      ) : null}
      {confirm ? (
        <YcConfirm
          title={t.memoryDeleteTitle}
          body={t.memoryDeleteBody}
          confirmLabel={t.deleteConfirm}
          cancelLabel={t.cancel}
          busy={busy}
          onConfirm={() => void remove()}
          onCancel={() => setConfirm(null)}
        />
      ) : null}
    </div>
  );
}
