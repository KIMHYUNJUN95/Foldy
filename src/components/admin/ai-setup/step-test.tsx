"use client";

import { useState, type Dispatch, type SetStateAction } from "react";
import { finishAiSetup } from "@/actions/ai-setup";
import type { KbBuilding } from "@/lib/ai/kb-types";
import type { AiTestQuestion } from "@/lib/ai/setup-types";
import type { Locale } from "@/lib/i18n";
import { haptic } from "@/lib/haptics";
import { CheckRow, Segmented, StepFrame, languageName, setupError, type AiSetupStepContext } from "./ai-setup-parts";
import { accessDaysKey, consentsValid, enabledHintKey, finishBlock, minChecks } from "./ai-setup-view";
import { AiTestChat, type AiTestTurn } from "./ai-test-chat";
import type { AiSetupSamples } from "./step-profile";

/** 시험 질문 읽기 — 실패(error)와 진짜 빈 목록(ready · 0개)을 섞지 않는다. */
export type TestQuestions = { status: "loading" | "error" | "ready"; items: readonly AiTestQuestion[] };
export type TestChecks = { passport: boolean; disclosure: boolean; access: boolean; approved: boolean };

export function StepTest({
  ctx,
  samples,
  questions,
  onRetryQuestions,
  buildings,
  topicNames,
  log,
  onLogChange,
  checks,
  onChecks,
  canAsk,
  onFinished,
}: {
  ctx: AiSetupStepContext;
  samples: AiSetupSamples;
  questions: TestQuestions;
  onRetryQuestions: () => void;
  buildings: readonly KbBuilding[];
  topicNames: Readonly<Record<string, string>>;
  log: readonly AiTestTurn[];
  onLogChange: Dispatch<SetStateAction<readonly AiTestTurn[]>>;
  checks: TestChecks;
  onChecks: Dispatch<SetStateAction<TestChecks>>;
  canAsk: boolean;
  onFinished: () => void;
}) {
  const { copy, state, readOnly, localeTag } = ctx;
  const c = copy.test;
  const [finishing, setFinishing] = useState(false);
  const locked = readOnly || ctx.saving;
  const [exampleLang, setExampleLang] = useState<Locale>("en");

  const total = questions.items.length;
  const keys = new Set(questions.items.map((q) => q.key));
  const asked = new Set(log.flatMap((t) => (t.answer && t.questionKey && keys.has(t.questionKey) ? [t.questionKey] : []))).size;
  const min = minChecks(total);
  const checklistDone = checks.passport && checks.disclosure && checks.access;
  const block = finishBlock({ state, totalQuestions: total, askedQuestions: asked, checklistDone, approved: checks.approved });
  const left = min - asked;
  const hint = state.enabled
    ? null
    : block === "consent" ? c.leftConsent
    : block === "profile" ? c.leftProfile
    : block === "checks" && total === 0 ? (questions.status === "loading" ? null : c.leftQuestions)
    : block === "checks" ? (left > 1 ? c.left.replace("{n}", String(left)) : c.leftOne)
    : block === "checklist" ? c.leftChecklist
    : block === "approve" ? c.leftApprove
    : null;

  async function finish() {
    setFinishing(true);
    await ctx.run(async () => {
      const result = await finishAiSetup().catch(() => null);
      // 막혔을 때 서버가 준 지금 상태를 받는다 — 다른 사람이 그사이 동의를 거뒀으면 무엇이 남았는지 바로 보인다.
      if (result && !result.ok && result.state) ctx.onState(result.state);
      if (!result?.ok) return ctx.toast(setupError(result?.error, copy.errors), "error");
      ctx.onState(result.state);
      haptic("success");
      onFinished();
    });
    setFinishing(false);
  }

  async function copyExample() {
    try {
      await navigator.clipboard.writeText(samples[exampleLang].passport);
      ctx.toast(c.copiedDone);
    } catch {
      ctx.toast(c.copyFailed, "error");
    }
  }

  const check = (key: keyof TestChecks) => (on: boolean) => onChecks((prev) => ({ ...prev, [key]: on }));
  return (
    <StepFrame
      ctx={ctx}
      step={6}
      title={c.h}
      lead={c.lead}
      hint={readOnly ? null : state.enabled ? c[enabledHintKey(state)] : hint}
      primary={state.enabled ? null : { label: finishing ? copy.finishing : copy.finish, onClick: () => void finish(), disabled: block !== null }}
    >
      <div className={state.enabled ? "as-test as-test--chat" : "as-test"}>
        <AiTestChat copy={copy} localeTag={localeTag} state={state} questions={questions} onRetryQuestions={onRetryQuestions} buildings={buildings} topicNames={topicNames} log={log} onLogChange={onLogChange} blocked={canAsk && !consentsValid(state) ? (readOnly ? c.needAdminConsent : c.leftConsent) : null} locked={ctx.saving} disabled={!canAsk} />
        {/* 이미 켠 회사의 「켜기 전 확인」은 저장되지 않는 체크라 보여 주지 않는다. */}
        {state.enabled ? null : (
          <section className="as-test__side" aria-labelledby="as-checks-h">
            <h2 id="as-checks-h">{c.checks}</h2>
            <div className="as-cl">
              <div>
                <CheckRow checked={checks.passport} disabled={locked} title={c.chk1} body={c.chk1Help} onChange={check("passport")} />
                <div className="as-cl__extra">
                  <Segmented
                    name="as-example"
                    label={c.example}
                    value={exampleLang}
                    options={(["en", "ja", "ko"] as const).map((l) => ({ value: l, label: languageName(l, localeTag) }))}
                    onChange={setExampleLang}
                  />
                  <blockquote lang={exampleLang}>{samples[exampleLang].passport}</blockquote>
                  <button type="button" className="gm-btn gm-btn--sm" onClick={() => void copyExample()}>
                    {c.copy}
                  </button>
                </div>
              </div>
              <div>
                <CheckRow checked={checks.disclosure} disabled={locked} title={c.chk2} onChange={check("disclosure")} />
              </div>
              <div>
                <CheckRow
                  checked={checks.access}
                  disabled={locked}
                  title={c[accessDaysKey(state.accessInfoDaysBefore)].replace("{n}", String(state.accessInfoDaysBefore))}
                  onChange={check("access")}
                />
              </div>
              <div>
                <CheckRow
                  checked={total > 0 && asked >= min}
                  disabled
                  title={c.chk4.replace("{total}", String(total)).replace("{min}", String(min))}
                  body={c.ran.replace("{total}", String(total)).replace("{n}", String(asked))}
                />
              </div>
            </div>
            {readOnly ? null : (
              <div className="as-approve">
                <CheckRow checked={checks.approved} disabled={locked} title={c.approve} body={c.approveBy} onChange={check("approved")} />
              </div>
            )}
          </section>
        )}
      </div>
    </StepFrame>
  );
}
