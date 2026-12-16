"use client";

import { useEffect, useId, useState } from "react";
import { createCandidateFromHandoff, getHandoffKbSuggestion } from "@/actions/knowledge-base";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { useBuildingName } from "@/components/shared/building-names";
import type { KbHandoffSuggestion, KbScope } from "@/lib/ai/kb-types";
import { haptic } from "@/lib/haptics";
import type { Dictionary } from "@/lib/i18n";
import { kbSheetPayload, kbSheetResultKey, kbSuggestionWithin } from "./handoff-view";

type KbSheetCopy = Dictionary["handoffs"]["kbSheet"];

/** 미리 고를 값 — 불러오는 중 · 받음 · 못 받음(못 받으면 예전 시트 그대로 — 범위 · 주제 없이 보낸다). */
type SuggestionState = { state: "loading" } | { state: "ready"; suggestion: KbHandoffSuggestion } | { state: "failed" };

/**
 * 「보내고 닫기」 뒤 「보낸 답을 지식베이스에 넣을까요」(묶음 E0, 51a §10-10 · §10-10a). 승인 대기 후보만 만든다 — 바로 쓰이지 않고,
 * 승인 · 표 보기는 PC 지식베이스에서 한다(모바일 지식베이스 화면 · 링크 없음). 범위 · 주제는 서버 추천으로 미리 골라 둔다.
 */
export function HandoffKbSheet({
  handoffId,
  answer,
  place,
  buildingName,
  copy,
  notify,
  onClose,
}: {
  handoffId: string;
  /** 보낸 원문 — 미리 보기와 서버 대조용(서버 추천의 `answer` 는 가린 글이라 되돌려 보내지 않는다). */
  answer: string;
  /** 건물 · 방(이미 현지화된 글) — 어느 답인지 알아보게. */
  place: string;
  /** 넘긴 일의 건물 원래 이름(데이터) — 「이 건물」 범위 설명에 현지화해서 쓴다. */
  buildingName: string | null;
  copy: KbSheetCopy;
  notify: (message: string) => void;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [loaded, setLoaded] = useState<SuggestionState>({ state: "loading" });
  const [scope, setScope] = useState<KbScope | null>(null);
  const [topicKey, setTopicKey] = useState("");
  const localizeBuilding = useBuildingName();
  const scopeLabelId = useId();
  const topicId = useId();

  useEffect(() => {
    // 닫힌 뒤 · 시간 초과 뒤 늦게 온 응답은 버린다(alive · 한 번만 정함).
    let alive = true;
    void kbSuggestionWithin(getHandoffKbSuggestion(handoffId)).then((res) => {
      if (!alive) return;
      if (!res || !res.ok) {
        setLoaded({ state: "failed" });
        return;
      }
      setLoaded({ state: "ready", suggestion: res.suggestion });
      setScope(res.suggestion.suggestedScope);
      setTopicKey(res.suggestion.suggestedTopicKey ?? "");
    });
    return () => {
      alive = false;
    };
  }, [handoffId]);

  const suggestion = loaded.state === "ready" ? loaded.suggestion : null;

  // 닫기는 시트 안의 close 로 — 미끄러져 나간 뒤 onClose 가 불린다(바로 내리면 애니메이션 없이 사라진다).
  const send = async (close: () => void) => {
    setPending(true);
    const res = await createCandidateFromHandoff(kbSheetPayload(handoffId, answer, suggestion ? { scope, topicKey } : null)).catch(
      () => ({ ok: false as const, error: "failed" }),
    );
    const key = kbSheetResultKey(res);
    // 성공 햅틱은 서버가 받아 준 뒤에만.
    if (key === "created" || key === "already") haptic("success");
    notify(copy[key]);
    // 같은 틱에서 막기를 풀고 닫는다 — 한 번에 렌더돼 막기가 풀린 상태로 닫힘 요청이 처리된다.
    setPending(false);
    close();
  };

  const scopeName = (s: KbScope) => (s === "room" ? copy.scopeRoom : s === "building" ? copy.scopeBuilding : copy.scopeOrg);
  const scopeHint = (s: KbScope | null) => {
    if (s === "room") return place;
    if (s === "building") return buildingName ? localizeBuilding(buildingName) : null;
    if (s === "org") return copy.scopeOrgHint;
    return null;
  };
  const hint = scopeHint(scope);

  return (
    <BottomSheet onClose={onClose} dismissDisabled={pending} ariaLabel={copy.title} className="gm-root">
      {({ close }) => (
        <div className="gm-sheet hf-kbsheet">
          <h2 className="gm-sheet__title">{copy.title}</h2>
          <p className="hf-kbsheet__body">{copy.body}</p>
          <figure className="hf-kbsheet__preview" aria-label={copy.previewAria}>
            {place ? <figcaption>{place}</figcaption> : null}
            <blockquote>{answer}</blockquote>
          </figure>

          {loaded.state === "loading" ? (
            <div className="hf-kbsheet__skel" role="status" aria-live="polite" aria-label={copy.loading}>
              <span className="hf-kbsheet__skelbar" aria-hidden="true" />
              <span className="hf-kbsheet__skelbar" aria-hidden="true" />
            </div>
          ) : null}

          {suggestion ? (
            <div className="hf-kbsheet__picks">
              {suggestion.scopes.length > 1 ? (
                <div className="hf-kbsheet__pick">
                  <span className="hf-kbsheet__k" id={scopeLabelId}>
                    {copy.scopeLabel}
                  </span>
                  <div className="gm-tseg" role="radiogroup" aria-labelledby={scopeLabelId} data-count={suggestion.scopes.length}>
                    {suggestion.scopes.map((s) => (
                      <button
                        key={s}
                        type="button"
                        role="radio"
                        aria-checked={s === scope}
                        className="gm-tseg__item"
                        disabled={pending}
                        onClick={() => {
                          haptic("light");
                          setScope(s);
                        }}
                      >
                        {scopeName(s)}
                      </button>
                    ))}
                  </div>
                  {hint ? <p className="hf-kbsheet__hint">{hint}</p> : null}
                </div>
              ) : null}
              <div className="hf-kbsheet__pick">
                <label className="hf-kbsheet__k" htmlFor={topicId}>
                  {copy.topicLabel}
                </label>
                <select
                  id={topicId}
                  className="gm-select hf-kbsheet__select"
                  value={topicKey}
                  disabled={pending}
                  onChange={(e) => setTopicKey(e.target.value)}
                >
                  <option value="">{copy.topicUnknown}</option>
                  {suggestion.topics.map((t) => (
                    <option key={t.key} value={t.key}>
                      {t.name}
                    </option>
                  ))}
                </select>
                {suggestion.suggestedFrom && topicKey === suggestion.suggestedTopicKey ? (
                  <p className="hf-kbsheet__hint">{suggestion.suggestedFrom === "evidence" ? copy.topicFromEvidence : copy.topicFromKeyword}</p>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="hf-mbar">
            <button type="button" className="gm-btn" disabled={pending} onClick={close}>
              {copy.skip}
            </button>
            <button
              type="button"
              className="gm-btn gm-btn--primary"
              disabled={pending || loaded.state === "loading"}
              aria-busy={pending}
              onClick={() => void send(close)}
            >
              {copy.send}
            </button>
          </div>
          <p className="hf-kbsheet__foot">{copy.footnote}</p>
        </div>
      )}
    </BottomSheet>
  );
}
