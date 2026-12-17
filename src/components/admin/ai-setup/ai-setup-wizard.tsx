"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { getAiTestQuestions, setAiSetupStep } from "@/actions/ai-setup";
import { ADMIN_TOAST_ERROR_MS, AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import { kbImportTime } from "@/components/admin/knowledge-base/kb-import-view";
import type { KbBuilding, KbGrid } from "@/lib/ai/kb-types";
import type { AiSetupState, AiSetupStep } from "@/lib/ai/setup-types";
import type { Dictionary, Locale } from "@/lib/i18n";
import { LeaveGuard } from "./ai-setup-leave";
import { Check, LinkButton, setupError, stepName, type AiSetupStepContext } from "./ai-setup-parts";
import {
  AI_SETUP_PATH,
  AI_SETUP_STEPS,
  canOpenStep,
  doneKind,
  draftUntil,
  initialScreen,
  mergeProfileForm,
  profileBase,
  profileTouched,
  resumeStep,
  stepTone,
  emptySteps,
  type AiSetupStepTone,
  type AiSetupCopy,
  type AiSetupOutcomes,
  type AiSetupProfileForm,
  type AiSetupScreen,
} from "./ai-setup-view";
import type { AiTestTurn } from "./ai-test-chat";
import { StepConsent } from "./step-consent";
import { StepImport } from "./step-import";
import { StepPast, type AiSetupRangeLabels } from "./step-past";
import { StepProfile, type AiSetupSamples } from "./step-profile";
import { StepTest, type TestChecks, type TestQuestions } from "./step-test";
import { StepTopics, type TopicDrafts } from "./step-topics";

const LEAVE_MS = 150;

export type AiSetupWizardProps = {
  copy: AiSetupCopy;
  kbCopy: Dictionary["knowledgeBase"];
  topicNames: Readonly<Record<string, string>>;
  samples: AiSetupSamples;
  rangeLabels: AiSetupRangeLabels;
  locale: Locale;
  localeTag: string;
  timeZone: string | null;
  today: string;
  initialState: AiSetupState;
  grid: KbGrid | null;
  buildings: KbBuilding[];
  requestedStep: number | null;
  supportMode: boolean;
};

export function AiSetupWizard(props: AiSetupWizardProps) {
  const { copy, locale, localeTag, timeZone, buildings, topicNames, samples, supportMode } = props;
  const [state, setState] = useState(props.initialState);
  const readOnly = !state.canManage || supportMode;
  const canAsk = state.canTest && !supportMode;
  const [screen, setScreen] = useState<AiSetupScreen>(() => initialScreen(props.initialState, props.requestedStep, readOnly));
  const [leaving, setLeaving] = useState(false);
  const [locks, setLocks] = useState(0);
  const saving = locks > 0;
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [outcomes, setOutcomes] = useState<AiSetupOutcomes>(new Map());
  // 적는 글과 「내가 본 저장값 · 시각」을 한 묶음으로 — 시각은 받은 글자 그대로 돌려보낸다.
  const [form, setForm] = useState<AiSetupProfileForm>(() => ({ draft: props.initialState.profile, base: profileBase(props.initialState) }));
  const [drafts, setDrafts] = useState<TopicDrafts>({});
  const [bases, setBases] = useState<TopicDrafts>({});
  const [log, setLog] = useState<readonly AiTestTurn[]>([]);
  const [checks, setChecks] = useState<TestChecks>({ passport: false, disclosure: false, access: false, approved: false });
  const [questions, setQuestions] = useState<TestQuestions>({ status: "loading", items: [] });
  const [questionTry, setQuestionTry] = useState(0);
  const { toast, showToast, dismiss, setPaused } = useAdminToast();
  const stage = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moved = useRef(false);
  // 화면을 옮길 때마다 하나 올린다 — 늦게 온 저장 응답이 다른 단계로 끌고 가지 않게.
  const visit = useRef(0);

  const current = screen.kind === "step" ? screen.step : null;

  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);

  // 화면이 바뀐 뒤 제목으로 초점 — 첫 로딩에는 옮기지 않는다.
  useEffect(() => {
    if (!moved.current) return;
    stage.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    stage.current?.closest(".as")?.scrollIntoView({ block: "start" });
  }, [screen]);

  // 시험 질문은 6단계를 열 때마다 새로 — 5단계에서 만든 질문이 들어온다.
  useEffect(() => {
    if (current !== 6) return;
    let on = true;
    void getAiTestQuestions()
      .catch(() => null)
      .then((result) => {
        // 읽기 실패를 「질문 0개」로 보이지 않게 따로 둔다.
        if (on) setQuestions(result?.ok ? { status: "ready", items: result.questions } : { status: "error", items: [] });
      });
    return () => {
      on = false;
    };
  }, [current, questionTry]);
  const retryQuestions = useCallback(() => {
    setQuestions({ status: "loading", items: [] });
    setQuestionTry((n) => n + 1);
  }, []);

  // 2단계 글이나 4단계 글이 저장 전이면 나가기 전에 묻는다.
  const unsaved = !readOnly && (Object.keys(drafts).length > 0 || profileTouched(form, state.disclosureDefaults));

  // 서버가 준 새 상태는 모두 이 길로 — 2단계에 적은 것이 없을 때만 새 값을 받는다.
  const acceptState = useCallback((next: AiSetupState) => {
    setState(next);
    setForm((prev) => mergeProfileForm(prev, next));
  }, []);

  const show = useCallback((next: AiSetupScreen) => {
    if (timer.current) clearTimeout(timer.current);
    moved.current = true;
    visit.current += 1;
    setLeaving(true);
    timer.current = setTimeout(() => {
      setLeaving(false);
      setScreen(next);
      window.history.replaceState(null, "", next.kind === "step" ? `${AI_SETUP_PATH}?step=${next.step}` : AI_SETUP_PATH);
    }, LEAVE_MS);
  }, []);
  const go = useCallback((step: AiSetupStep) => show({ kind: "step", step }), [show]);

  const notify = useCallback(
    (message: string, tone?: "error") => showToast(message, false, tone === "error" ? ADMIN_TOAST_ERROR_MS : undefined),
    [showToast],
  );

  const run = useCallback(async <T,>(work: () => Promise<T>): Promise<T> => {
    setLocks((n) => n + 1);
    try {
      return await work();
    } finally {
      setLocks((n) => n - 1);
    }
  }, []);

  const advance = useCallback(
    async (step: AiSetupStep, result: "saved" | "skipped") => {
      const here = visit.current;
      const saved = await run(() => setAiSetupStep(step, result).catch(() => null));
      if (!saved?.ok) {
        notify(setupError(saved?.error, copy.errors), "error");
        return false;
      }
      acceptState(saved.state);
      setSavedAt(kbImportTime(new Date().toISOString(), localeTag, timeZone, false));
      setOutcomes((prev) => new Map(prev).set(step, result));
      if (step < AI_SETUP_STEPS.length && visit.current === here) go((step + 1) as AiSetupStep);
      return true;
    },
    [acceptState, copy.errors, go, localeTag, notify, run, timeZone],
  );

  const ctx = useMemo<AiSetupStepContext>(
    () => ({ copy, locale, localeTag, timeZone, state, readOnly, saving: saving || leaving, run, onState: acceptState, advance, go, toast: notify }),
    [copy, locale, localeTag, timeZone, state, readOnly, saving, leaving, run, acceptState, advance, go, notify],
  );

  return (
    <div className="as">
      <nav className="as-nav" aria-label={copy.stepsAria}>
        <p className="as-nav__head">{copy.heading}</p>
        <ol>
          {AI_SETUP_STEPS.map((step) => {
            const tone = stepTone(step, current, state, outcomes, buildings.length);
            const label = toneLabel(copy, tone);
            return (
              <li key={step}>
                <button type="button" className="as-nav__item" aria-current={step === current ? "step" : undefined} disabled={saving || !canOpenStep(step, state, readOnly)} onClick={() => go(step)}>
                  <span className={`as-dot${tone === "done" ? " as-dot--done" : tone === "current" ? " as-dot--current" : ""}`} aria-hidden="true">
                    {tone === "done" ? <Check size={13} /> : step}
                  </span>
                  <span>
                    <span className="as-nav__label">{stepName(copy, step)}</span>
                    <span className="as-nav__state">{label}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
        {readOnly ? null : (
          <p className="as-nav__save" role="status">
            {saving ? copy.saving : savedAt ? copy.saved.replace("{time}", savedAt) : state.setupStep > 0 ? copy.savedPlain : copy.estimate}
          </p>
        )}
      </nav>
      {/* 여러 줄 칸은 브라우저가 글자만 보이면 멈춘다 — 칸 전체가 아래 버튼 줄 위에 오게(scroll-margin 을 따른다). */}
      <div
        className="as-main"
        onFocus={(e) => {
          if (e.target instanceof HTMLTextAreaElement && e.target.matches(":focus-visible")) e.target.scrollIntoView({ block: "nearest" });
        }}
      >
        {readOnly ? <p className="as-readonly">{supportMode ? copy.readOnlySupport : copy.readOnlyManager}</p> : null}
        <div key={screen.kind === "step" ? `s${screen.step}` : screen.kind} ref={stage} className="as-stage" data-leaving={leaving || undefined}>
          {screen.kind === "welcome" ? <Welcome copy={copy} readOnly={readOnly} onStart={() => go(1)} /> : null}
          {screen.kind === "resume" ? <Resume copy={copy} state={state} outcomes={outcomes} buildingCount={buildings.length} onGo={go} /> : null}
          {screen.kind === "done" ? <Done copy={copy} state={state} today={props.today} localeTag={localeTag} outcomes={outcomes} buildingCount={buildings.length} onGo={go} /> : null}
          {current === 1 ? <StepConsent ctx={ctx} /> : null}
          {current === 2 ? <StepProfile ctx={ctx} form={form} onForm={setForm} samples={samples} /> : null}
          {current === 3 ? <StepImport ctx={ctx} kbCopy={props.kbCopy} buildings={buildings} /> : null}
          {current === 4 ? <StepTopics ctx={ctx} topicNames={topicNames} initialGrid={props.grid} drafts={drafts} onDrafts={setDrafts} bases={bases} onBases={setBases} /> : null}
          {current === 5 ? <StepPast ctx={ctx} rangeLabels={props.rangeLabels} today={props.today} /> : null}
          {current === 6 ? (
            <StepTest
              ctx={ctx}
              samples={samples}
              questions={questions}
              onRetryQuestions={retryQuestions}
              buildings={buildings}
              topicNames={topicNames}
              log={log}
              onLogChange={setLog}
              checks={checks}
              onChecks={setChecks}
              canAsk={canAsk}
              onFinished={() => show({ kind: "done" })}
            />
          ) : null}
        </div>
      </div>
      <LeaveGuard unsaved={unsaved} copy={copy.leave} />
      {toast ? <AdminToast message={toast.message} action={toast.action} onDismiss={dismiss} onPauseChange={setPaused} /> : null}
    </div>
  );
}

function Welcome({ copy, readOnly, onStart }: { copy: AiSetupCopy; readOnly: boolean; onStart: () => void }) {
  const c = copy.welcome;
  const lines = [c.i1, c.i2, c.i3, c.i4, c.i5, c.i6];
  return (
    <div className="as-hello">
      <h1 tabIndex={-1}>{copy.title}</h1>
      <p className="as-lead">{c.lead}</p>
      <ol className="as-hello__list">
        {lines.map((line, i) => (
          <li key={line}>
            <span className="as-dot" aria-hidden="true">
              {i + 1}
            </span>
            <span>{line}</span>
            <small>{i >= 2 && i <= 4 ? c.optional : c.required}</small>
          </li>
        ))}
      </ol>
      <div className="as-note">
        <h2>{c.noteTitle}</h2>
        <p>{c.note1}</p>
        <p>{c.note2}</p>
      </div>
      <div className="as-actions">
        <button type="button" className="gm-btn gm-btn--lg gm-btn--primary" onClick={onStart}>
          {readOnly ? c.look : c.start}
        </button>
        <LinkButton href="/admin/ai-replies" large>
          {c.later}
        </LinkButton>
      </div>
    </div>
  );
}

const toneLabel = (copy: AiSetupCopy, tone: AiSetupStepTone) =>
  ({ done: copy.stepDone, skipped: copy.stepSkipped, empty: copy.stepEmpty, current: copy.stepNow, todo: copy.stepTodo })[tone];

function Resume({ copy, state, outcomes, buildingCount, onGo }: { copy: AiSetupCopy; state: AiSetupState; outcomes: AiSetupOutcomes; buildingCount: number; onGo: (step: AiSetupStep) => void }) {
  const next = resumeStep(state);
  return (
    <div className="as-hello">
      <h1 tabIndex={-1}>{copy.resume.title}</h1>
      <p className="as-lead">
        {copy.resume.lead.replace("{a}", String(next)).replace("{b}", String(AI_SETUP_STEPS.length)).replace("{step}", stepName(copy, next))}
      </p>
      <ul className="as-rows">
        {AI_SETUP_STEPS.map((step) => {
          const tone = stepTone(step, next, state, outcomes, buildingCount);
          return (
            <li key={step}>
              <span className="as-rows__title">{stepName(copy, step)}</span>
              <span className="as-rows__meta">{toneLabel(copy, tone)}</span>
            </li>
          );
        })}
      </ul>
      <div className="as-actions">
        <button type="button" className="gm-btn gm-btn--lg gm-btn--primary" onClick={() => onGo(next)}>
          {copy.resume.go}
        </button>
        <button type="button" className="gm-btn gm-btn--lg" onClick={() => onGo(1)}>
          {copy.resume.fromStart}
        </button>
      </div>
    </div>
  );
}

function Done({
  copy,
  state,
  today,
  localeTag,
  outcomes,
  buildingCount,
  onGo,
}: {
  copy: AiSetupCopy;
  state: AiSetupState;
  today: string;
  localeTag: string;
  outcomes: AiSetupOutcomes;
  buildingCount: number;
  onGo: (step: AiSetupStep) => void;
}) {
  const c = copy.done;
  const kind = doneKind(state);
  const [h, lead] = { on: [c.h, c.lead], paused: [c.pausedH, c.pausedLead], capReached: [c.capReachedH, c.capReachedLead], capZero: [c.capZeroH, c.capZeroLead] }[kind];
  const until = new Intl.DateTimeFormat(localeTag, { month: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${draftUntil(today, state.draftWeeks)}T00:00:00Z`));
  const left = emptySteps(state, outcomes, buildingCount);
  return (
    <div className="as-hello">
      <span className="as-bigcheck">
        <Check size={30} />
      </span>
      <p className="as-stepof">{c.of}</p>
      <h1 tabIndex={-1}>{h}</h1>
      <p className="as-lead">{lead}</p>
      <ul className="as-rows">
        {kind !== "on" ? null : (
          <li>
            <div>
              <span className="as-rows__title">{c.draftTitle.replace("{n}", String(state.draftWeeks))}</span>
              <p className="as__sub">{c.draftBody}</p>
            </div>
            <span className="as-rows__meta">{c.until.replace("{date}", until)}</span>
          </li>
        )}
        {state.pendingCandidates > 0 ? (
          <li>
            <div>
              <span className="as-rows__title">{c.pendingTitle.replace("{n}", String(state.pendingCandidates))}</span>
              <p className="as__sub">{c.pendingBody}</p>
            </div>
            <LinkButton href="/admin/ai-replies?view=queue">{c.review}</LinkButton>
          </li>
        ) : null}
        {kind !== "on" ? null : (
          <li>
            <div>
              <span className="as-rows__title">{c.autoTitle}</span>
              <p className="as__sub">{c.autoBody}</p>
            </div>
          </li>
        )}
        {left.map(({ step, tone }) => (
          <li key={step}>
            <div>
              <span className="as-rows__title">{stepName(copy, step)}</span>
              <p className="as__sub">{toneLabel(copy, tone)}</p>
            </div>
            <button type="button" className="gm-btn" onClick={() => onGo(step)}>
              {c.backToStep}
            </button>
          </li>
        ))}
      </ul>
      <div className="as-actions">
        {/* 멈췄거나 한도에 걸린 동안엔 첫 초안이 없다 — 「첫 초안 보기」 대신 지식베이스만. */}
        {kind !== "on" ? null : (
          <LinkButton href="/admin/messages" primary large>
            {c.inbox}
          </LinkButton>
        )}
        <LinkButton href="/admin/ai-replies" primary={kind !== "on"} large>
          {c.kb}
        </LinkButton>
      </div>
    </div>
  );
}
