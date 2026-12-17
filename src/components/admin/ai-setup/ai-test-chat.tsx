"use client";

import { useEffect, useRef, useState, type CSSProperties, type Dispatch, type SetStateAction } from "react";
import { askAiTest } from "@/actions/ai-setup";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import type { KbBuilding } from "@/lib/ai/kb-types";
import type { AiSetupState, AiTestAnswer, AiTestQuestion } from "@/lib/ai/setup-types";
import { languageName, setupError } from "./ai-setup-parts";
import { NO_FACT_REASONS, disclosureFor, firstAnswerId, initialGuestLang, shortQuestion, testVerdict, type AiSetupCopy } from "./ai-setup-view";

export type AiTestTurn = {
  id: number;
  /** 목록에서 고른 질문이면 그 key — 「시험함」 개수에 센다. */
  questionKey: string | null;
  text: string;
  lang: string;
  answer: AiTestAnswer | null;
  error: string | null;
};

const delay = (i: number) => ({ "--i": i }) as CSSProperties;

/**
 * 시험 채팅 — 질문 목록 + 대화. 실제 손님에게는 아무것도 가지 않는다.
 * 부모 격자(.as-test)의 두 칸으로 그려지고, 대화 기록은 부모가 들고 있어 다른 화면에서도 다시 쓴다.
 */
export function AiTestChat({
  copy,
  localeTag,
  state,
  questions,
  onRetryQuestions,
  buildings,
  topicNames,
  log,
  onLogChange,
  blocked = null,
  locked = false,
  disabled: off = false,
}: {
  copy: AiSetupCopy;
  localeTag: string;
  state: AiSetupState;
  questions: { status: "loading" | "error" | "ready"; items: readonly AiTestQuestion[] };
  onRetryQuestions: () => void;
  buildings: readonly KbBuilding[];
  topicNames: Readonly<Record<string, string>>;
  log: readonly AiTestTurn[];
  onLogChange: Dispatch<SetStateAction<readonly AiTestTurn[]>>;
  /** 지금 물어볼 수 없는 까닭(동의 전) — 있으면 묻기를 잠그고 이 글을 보여 준다. */
  blocked?: string | null;
  /** 부모가 저장을 보내는 중 — 새 질문만 막는다. */
  locked?: boolean;
  /** 시험할 권한이 없음. */
  disabled?: boolean;
}) {
  const disabled = off || locked || blocked !== null;
  const c = copy.test;
  const [building, setBuilding] = useState(buildings[0]?.id ?? "");
  const [lang, setLang] = useState(() => initialGuestLang(state.profile.languages, localeTag));
  const [text, setText] = useState("");
  const nextId = useRef(log.reduce((max, t) => Math.max(max, t.id), 0) + 1);
  const scroller = useRef<HTMLDivElement>(null);
  const waiting = log.some((t) => !t.answer && !t.error);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [log]);

  const textOf = (q: AiTestQuestion) => q.text[lang] ?? q.text.en ?? Object.values(q.text)[0] ?? "";

  async function ask(message: string, question: AiTestQuestion | null) {
    const body = message.trim();
    if (!body || waiting || disabled) return;
    const id = nextId.current++;
    onLogChange((prev) => [...prev, { id, questionKey: question?.key ?? null, text: body, lang, answer: null, error: null }]);
    const result = await askAiTest({ buildingId: building || null, lang, text: body, topicKey: question?.topicKey ?? undefined }).catch(() => null);
    onLogChange((prev) =>
      prev.map((t) => (t.id !== id ? t : result?.ok ? { ...t, answer: result.answer } : { ...t, error: result ? setupError(result.error, copy.errors) : c.askFailed })),
    );
  }

  const groups = (["default", "past"] as const).map((source) => ({ source, items: questions.items.filter((q) => q.source === source) })).filter((g) => g.items.length);
  const stateOf = (key: string) => {
    const action = log.findLast((t) => t.questionKey === key && t.answer)?.answer?.action;
    return action === undefined ? null : action === "auto" ? "auto" : action === "draft" ? "draft" : "handoff";
  };
  const firstAnswer = firstAnswerId(log);

  return (
    <>
      <section className="as-qs" aria-label={c.questions}>
        {questions.status === "loading" ? <p className="as__muted" role="status">{copy.loading}</p> : null}
        {questions.status === "error" ? (
          <div role="alert">
            <p className="as-error">{c.questionsFailed}</p>
            <button type="button" className="as-qs__retry gm-btn" onClick={onRetryQuestions}>
              {copy.retry}
            </button>
          </div>
        ) : null}
        {questions.status === "ready" && !questions.items.length ? <p className="as__muted">{c.noQuestions}</p> : null}
        {questions.status !== "loading" && !questions.items.length && !off && blocked === null ? <p className="as__muted">{c.typeBelow}</p> : null}
        {groups.map((g) => (
          <div key={g.source}>
            <p className="as-qs__src">{(g.source === "past" ? c.srcPast : c.srcDefault).replace("{n}", String(g.items.length))}</p>
            {g.items.map((q) => {
              const s = stateOf(q.key);
              return (
                <button key={q.key} type="button" disabled={disabled} aria-disabled={waiting || undefined} onClick={() => void ask(textOf(q), q)}>
                  <span>{textOf(q)}</span>
                  <small data-state={s ?? "none"}>{s ? c[s] : c.notAsked}</small>
                </button>
              );
            })}
          </div>
        ))}
      </section>
      <section className="as-chat" aria-label={c.chatAria}>
        <div className="as-chat__tools">
          {buildings.length ? (
            <AdmDropdown size="sm" ariaLabel={c.building} value={building} searchable={buildings.length > 8} options={buildings.map((b) => ({ value: b.id, label: b.name }))} onChange={setBuilding} />
          ) : (
            <span className="as__sub">{c.company}</span>
          )}
          <AdmDropdown size="sm" ariaLabel={c.lang} value={lang} options={state.profile.languages.map((l) => ({ value: l, label: languageName(l, localeTag) }))} onChange={setLang} />
        </div>
        <div className="as-chat__log" ref={scroller} role="log" aria-live="polite" aria-label={c.chatAria} tabIndex={0}>
          {log.length === 0 ? <p className="as-chat__empty">{blocked ?? c.chatEmpty}</p> : null}
          {log.map((turn) => (
            <div key={turn.id}>
              <div className="as-turn">
                <div className="as-bub as-bub--guest" lang={turn.lang}>
                  {turn.text}
                </div>
              </div>
              {turn.error ? (
                <p className="as-error">{turn.error}</p>
              ) : !turn.answer ? (
                <p className="as-writing">{c.writing}</p>
              ) : (
                <Answer turn={turn} answer={turn.answer} copy={copy} state={state} topicNames={topicNames} buildings={buildings} disclosure={turn.id === firstAnswer} />
              )}
            </div>
          ))}
        </div>
        <form
          className="as-ask"
          onSubmit={(e) => {
            e.preventDefault();
            const body = text;
            if (!body.trim() || waiting || disabled) return;
            setText("");
            e.currentTarget.querySelector("textarea")?.focus();
            void ask(body, null);
          }}
        >
          <textarea
            rows={1}
            aria-label={c.askLabel}
            placeholder={blocked ?? c.askPh}
            maxLength={1000}
            disabled={off || blocked !== null}
            readOnly={locked}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }}
          />
          <button type="submit" className="gm-btn gm-btn--primary" disabled={!text.trim() || waiting || disabled}>
            {c.send}
          </button>
          <p>{c.secretNote}</p>
        </form>
      </section>
    </>
  );
}

function Answer({
  turn,
  answer,
  copy,
  state,
  topicNames,
  buildings,
  disclosure,
}: {
  turn: AiTestTurn;
  answer: AiTestAnswer;
  copy: AiSetupCopy;
  state: AiSetupState;
  topicNames: Readonly<Record<string, string>>;
  buildings: readonly KbBuilding[];
  disclosure: boolean;
}) {
  const c = copy.test;
  const verdict = testVerdict(answer.action, answer.reasons, state.draftWeeks, { reasons: copy.reasons, test: c });
  const noFacts = answer.reasons.some((r) => (NO_FACT_REASONS as readonly string[]).includes(r));
  return (
    <div className="as-turn as-turn--ai">
      {answer.body ? (
        <>
          <span className="as-bub__who as-in" style={delay(0)}>
            {c.aiTag}
          </span>
          <div className="as-bub as-bub--ai as-in" style={delay(0)} lang={turn.lang}>
            {answer.body}
          </div>
        </>
      ) : (
        <div className="as-hand as-in" style={delay(0)}>
          <strong>{noFacts ? c.handoffNoFacts : c.handoffTitle}</strong>
          {noFacts ? (
            <>
              <p>{c.handoffNoFactsBody.replace("{q}", (answer.topicKey ? topicNames[answer.topicKey] : undefined) ?? shortQuestion(turn.text))}</p>
              <a className="gm-btn" href="/admin/ai-replies" target="_blank" rel="noopener">
                {c.fill}
              </a>
            </>
          ) : null}
        </div>
      )}
      <dl className="as-ev as-in" style={delay(1)}>
        {answer.evidence.length ? (
          <div>
            <dt>{c.evidence}</dt>
            <dd>
              {answer.evidence.map((ev) => (
                <span key={`${ev.kind}-${ev.id}`} style={{ display: "block" }}>
                  {[
                    ev.companyWide || !ev.buildingId ? c.evidenceOrg : (buildings.find((b) => b.id === ev.buildingId)?.name ?? null),
                    (ev.topicKey && topicNames[ev.topicKey]) || ev.title,
                    ev.kind === "knowledge" ? c.evidenceApproved : c.evidenceReference,
                  ]
                    .filter(Boolean)
                    .join(" › ")}
                </span>
              ))}
            </dd>
          </div>
        ) : null}
        <div>
          <dt>{c.real}</dt>
          <dd>{verdict.real}</dd>
        </div>
        {verdict.why.length ? (
          <div>
            <dt>{c.why}</dt>
            <dd>
              {verdict.why.map((line) => (
                <span key={line} style={{ display: "block" }}>
                  {line}
                </span>
              ))}
            </dd>
          </div>
        ) : null}
      </dl>
      {disclosure && answer.body ? <p className="as__sub as-in" style={delay(2)}>{c.discNote.replace("{text}", disclosureFor(turn.lang, state.profile, state.disclosureDefaults))}</p> : null}
    </div>
  );
}
