"use client";

import { useEffect, useRef, useState } from "react";
import { cancelPastConversationImport, estimatePastConversations, getAiSetupState, getPastConversationImport, startPastConversationImport } from "@/actions/ai-setup";
import { getGuestMessageBackfillStatus, startGuestMessageBackfill } from "@/actions/guest-messages-backfill";
import { AdminDateRangePicker } from "@/components/admin/shared/admin-date-range-picker";
import { haptic } from "@/lib/haptics";
import type { AiPastEstimate, AiPastImport } from "@/lib/ai/setup-types";
import { LinkButton, Note, Progress, Segmented, StepFrame, setupError, type AiSetupStepContext } from "./ai-setup-parts";
import { formatUsd, pastBlock, pastOutcome, pastStartBlocked, pastWhyKey, pollBroken, pollFails, rangeReady, rangeTooLong, showsFourWeekNote, storePolls } from "./ai-setup-view";

const POLL_MS = 4000;

export type AiSetupRangeLabels = {
  prevMonth: string;
  nextMonth: string;
  thisMonth: string;
  reset: string;
  apply: string;
  pickYear?: string;
  pickMonth?: string;
  typeStart?: string;
  typeEnd?: string;
};

type RangeKind = "90d" | "1y" | "custom";
type BackfillStatus = Extract<Awaited<ReturnType<typeof getGuestMessageBackfillStatus>>, { ok: true }>["status"];

export function StepPast({ ctx, rangeLabels, today }: { ctx: AiSetupStepContext; rangeLabels: AiSetupRangeLabels; today: string }) {
  const { state } = ctx;
  // 동의가 없거나 회사가 AI 를 멈춰 두면 서버가 시작을 막는다 — 누르기 전에 알려 준다. 이미 멈춘 가져오기의 결과는 그대로 보여 준다.
  const reason = pastBlock(state);
  // 동의를 거뒀으면 지난 결과도 이미 지워졌다 — 안내만 남긴다(51a §12-4).
  if (reason === "withdrawn") return <Frame ctx={ctx}><NeedConsent ctx={ctx} withdrawn /></Frame>;
  const block = reason === "paused" ? <Paused ctx={ctx} /> : reason ? <NeedConsent ctx={ctx} /> : null;
  if (state.hasStoredConversations) return <PastImport ctx={ctx} rangeLabels={rangeLabels} today={today} block={block} />;
  return block ? <Frame ctx={ctx}>{block}<FourWeeks ctx={ctx} /></Frame> : <StoreFirst ctx={ctx} />;
}

function Frame({
  ctx,
  busy = false,
  done = false,
  result = "saved",
  children,
}: {
  ctx: AiSetupStepContext;
  busy?: boolean;
  done?: boolean;
  /** 「다음」의 기록 — 대화를 받아오는 중일 뿐이면 아직 이 단계를 한 것이 아니다. */
  result?: "saved" | "skipped";
  children: React.ReactNode }) {
  const c = ctx.copy.past;
  return (
    <StepFrame
      ctx={ctx}
      step={5}
      title={c.h}
      lead={c.lead}
      skipLabel={busy || done ? null : c.skip}
      primary={busy || done ? { label: ctx.copy.nextPlain, onClick: () => void ctx.advance(5, result) } : null}
    >
      {children}
    </StepFrame>
  );
}

/** 동의는 어드민만 한다 — 다른 사람에게는 버튼 대신 누구에게 말할지. */
function NeedConsent({ ctx, withdrawn = false }: { ctx: AiSetupStepContext; withdrawn?: boolean }) {
  const c = ctx.copy.past;
  return (
    <Note title={withdrawn ? c.withdrawnTitle : c.needConsent}>
      {ctx.readOnly ? <p>{c.askAdmin}</p> : withdrawn ? <p>{ctx.state.enabled && !ctx.state.paused ? c.withdrawnBodyOn : c.withdrawnBody}</p> : null}
      {ctx.readOnly ? null : (
        <button type="button" className="gm-btn" onClick={() => ctx.go(1)}>
          {withdrawn ? ctx.copy.consent.again : c.goConsent}
        </button>
      )}
    </Note>
  );
}

function Paused({ ctx }: { ctx: AiSetupStepContext }) {
  const c = ctx.copy.past;
  return (
    <Note title={c.pausedTitle}>
      <p>{c.pausedBody}</p>
    </Note>
  );
}

/** 건너뛰면 초안 모드가 4주가 된다는 안내 — 저장된 대화가 없는 회사에만 맞는 말이다. */
function FourWeeks({ ctx }: { ctx: AiSetupStepContext }) {
  const c = ctx.copy.past;
  if (!showsFourWeekNote(ctx.state)) return null;
  return (
    <Note title={c.noneTitle}>
      <p>{c.noneBody}</p>
    </Note>
  );
}

/** 저장된 대화가 없는 회사 — 채널 대화를 먼저 Foldy 로 가져온다(지난 대화 백필 그대로). */
function StoreFirst({ ctx }: { ctx: AiSetupStepContext }) {
  const { copy, state, readOnly, onState } = ctx;
  const c = copy.past;
  // 상태 읽기 · 시작은 메시지 관리 권한이 있어야 한다 — 보기만 하는 사람에게는 부르지 않는다.
  const reads = state.hasBeds24 && !readOnly;
  const [status, setStatus] = useState<BackfillStatus | null>(null);
  const [fails, setFails] = useState(0);
  const [grace, setGrace] = useState(0);
  const [empty, setEmpty] = useState(false);
  const [sending, setSending] = useState(false);
  const [tick, setTick] = useState(0);
  const graceNow = useRef(0);
  useEffect(() => {
    graceNow.current = grace;
  }, [grace]);

  useEffect(() => {
    if (!reads) return;
    let on = true;
    void (async () => {
      const result = await getGuestMessageBackfillStatus().catch(() => null);
      if (!on) return;
      if (!result?.ok) return setFails((n) => n + 1);
      const next = result.status;
      const left = next.status === "running" || next.status === "paused" ? 0 : Math.max(0, graceNow.current - 1);
      if (next.status === "done" && left === 0) {
        // 다 받아왔으면 회사 상태를 다시 읽는다 — 저장된 대화가 생겼으면 기간 고르기로 바뀐다.
        const fresh = await getAiSetupState().catch(() => null);
        if (!on) return;
        if (!fresh?.ok) return setFails((n) => n + 1);
        onState(fresh.state);
        setEmpty(!fresh.state.hasStoredConversations);
      }
      setFails(0);
      setGrace(left);
      setStatus(next);
    })();
    return () => {
      on = false;
    };
  }, [reads, onState, tick]);

  const polls = storePolls(status?.status ?? null, grace, fails);
  useEffect(() => {
    if (!polls) return;
    // 한 번 읽을 때마다(tick · fails) 다음 차례를 새로 잡는다.
    const timer = setTimeout(() => setTick((t) => t + 1), POLL_MS);
    return () => clearTimeout(timer);
  }, [polls, status, grace, fails]);

  async function start() {
    setSending(true);
    const result = await startGuestMessageBackfill({ mode: "run", restart: status?.status === "done" }).catch(() => null);
    setSending(false);
    if (!result?.ok) return ctx.toast(setupError(result?.errorKey, copy.errors), "error");
    setEmpty(false);
    setGrace(2);
    setStatus(result.status);
  }

  if (!reads) {
    return (
      <Frame ctx={ctx}>
        {state.hasBeds24 ? null : (
          <Note title={c.storeNoneTitle}>
            <p>{c.storeNoneBody}</p>
          </Note>
        )}
        <FourWeeks ctx={ctx} />
      </Frame>
    );
  }
  const broke = status ? pollBroken(fails) : fails > 0;
  const running = !broke && (sending || grace > 0 || status?.status === "running");
  const n = String(status?.imported ?? 0);
  return (
    <Frame ctx={ctx} busy={running} result="skipped">
      {broke ? (
        <Note title={c.statusFailed} error>
          <button
            type="button"
            className="gm-btn"
            onClick={() => {
              setFails(0);
              setTick((t) => t + 1);
            }}
          >
            {copy.retry}
          </button>
        </Note>
      ) : !status ? (
        <p className="as__muted" role="status">
          {copy.loading}
        </p>
      ) : (
        <Note title={empty && !running ? c.storeEmptyTitle : c.storeTitle}>
          <p>{empty && !running ? c.storeEmptyBody : c.storeBody}</p>
          {running ? (
            <p className="as-prog__line" role="status">
              <span className="as-spin" aria-hidden="true" />
              {c.storeRunning.replace("{n}", n)}
            </p>
          ) : null}
          {status.status === "paused" ? <p>{c.storePaused.replace("{n}", n)}</p> : null}
          {status.status === "failed" && !running ? <p className="as-error">{c.storeFailed}</p> : null}
          {!running ? (
            <button type="button" className={empty ? "gm-btn" : "gm-btn gm-btn--primary"} onClick={() => void start()}>
              {empty || status.status === "failed" ? copy.retry : c.storeStart}
            </button>
          ) : null}
        </Note>
      )}
      <FourWeeks ctx={ctx} />
    </Frame>
  );
}

function PastImport({
  ctx,
  rangeLabels,
  today,
  block,
}: {
  ctx: AiSetupStepContext;
  rangeLabels: AiSetupRangeLabels;
  today: string;
  /** 지금 시작할 수 없는 까닭(동의 없음 · 회사 멈춤). 있으면 기간 고르기 대신 이것을 보여 준다. */
  block: React.ReactNode;
}) {
  const { copy, readOnly } = ctx;
  const c = copy.past;
  const [job, setJob] = useState<AiPastImport | null>(null);
  const [loaded, setLoaded] = useState(false);
  // 연속으로 못 읽은 횟수 — 도는 중에는 한 번 실패해도 계속 읽는다.
  const [fails, setFails] = useState(0);
  const [again, setAgain] = useState(false);
  const [kind, setKind] = useState<RangeKind>("90d");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [estimate, setEstimate] = useState<{ key: string; value: AiPastEstimate | null; error: string | null } | null>(null);
  const [sending, setSending] = useState(false);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);

  useEffect(() => {
    let on = true;
    void getPastConversationImport()
      .catch(() => null)
      .then((result) => {
        if (!on) return;
        setFails((n) => pollFails(n, Boolean(result?.ok)));
        if (result?.ok) {
          setJob(result.job);
          setLoaded(true);
        }
      });
    return () => {
      on = false;
    };
  }, [tick]);

  const outcome = pastOutcome(job);
  const running = outcome === "running";
  const broke = loaded ? pollBroken(fails) : fails > 0;
  useEffect(() => {
    if (!running || broke) return;
    // 응답(job 또는 실패 수)이 온 뒤에 다음 차례 — 느린 앞 요청을 버리지 않는다.
    const timer = setTimeout(() => setTick((t) => t + 1), POLL_MS);
    return () => clearTimeout(timer);
  }, [running, broke, job, fails]);

  const tooLong = rangeTooLong({ kind, from, to });
  const range = rangeReady({ kind, from, to });
  const rangeKey = range ? JSON.stringify(range) : "";
  const picking = loaded && !block && !readOnly && !running && (outcome === "none" || again);
  useEffect(() => {
    if (!picking || !rangeKey) return;
    const mine = ++seq.current;
    void estimatePastConversations(JSON.parse(rangeKey))
      .catch(() => null)
      .then((result) => {
        if (mine !== seq.current) return;
        setEstimate({ key: rangeKey, value: result?.ok ? result.estimate : null, error: result?.ok ? null : setupError(result?.error, copy.errors) });
      });
  }, [picking, rangeKey, copy.errors]);

  async function start() {
    if (!range) return;
    setSending(true);
    const result = await startPastConversationImport(range).catch(() => null);
    setSending(false);
    if (!result?.ok) return ctx.toast(setupError(result?.error, copy.errors), "error");
    haptic("success");
    setJob(result.job);
    setAgain(false);
  }

  async function stop() {
    setSending(true);
    const result = await cancelPastConversationImport().catch(() => null);
    setSending(false);
    if (!result?.ok) return ctx.toast(setupError(result?.error, copy.errors), "error");
    setJob(result.job);
  }

  const shown = estimate && estimate.key === rangeKey ? estimate : null;
  const e = shown?.value ?? null;
  const n = String(job?.candidates ?? 0);
  const why = job ? pastWhyKey(job, [null, "paused"].includes(pastBlock(ctx.state))) : null;
  const outcomeTitle = { done: c.doneTitle, cap: c.capTitle, cancelled: c.cancelledTitle, failed: c.failedTitle, none: "", running: "" }[outcome];

  return (
    <Frame ctx={ctx} busy={running} done={outcome === "done" || outcome === "cap" || outcome === "cancelled"}>
      {broke ? (
        <Note title={c.statusFailed} error>
          <button
            type="button"
            className="gm-btn"
            onClick={() => {
              setFails(0);
              setTick((t) => t + 1);
            }}
          >
            {copy.retry}
          </button>
        </Note>
      ) : !loaded ? (
        <p className="as__muted" role="status">
          {copy.loading}
        </p>
      ) : (
        <div className="as-two">
          <div>
            {running && job ? (
              <div className="as-prog">
                <p className="as-prog__line" role="status">
                  <span className="as-spin" aria-hidden="true" />
                  {job.status === "queued" ? c.queued : c.running}
                </p>
                <Progress done={job.processed} total={job.total} label={c.running} indeterminate={!job.total} />
                <p className="as__num">{c.progress.replace("{total}", String(job.total)).replace("{n}", String(job.processed))}</p>
                {job.candidates ? <p className="as__num">{c.made.replace("{n}", n)}</p> : null}
                {readOnly ? null : (
                  <div className="as-actions">
                    <button type="button" className="gm-btn" disabled={sending} onClick={() => void stop()}>
                      {sending ? c.stopping : c.stop}
                    </button>
                  </div>
                )}
              </div>
            ) : outcome !== "none" && job ? (
              <Note title={outcomeTitle} error={outcome === "failed"}>
                {why ? <p>{c[why]}</p> : null}
                {job.candidates ? <p>{c.kept.replace("{n}", n)}</p> : why ? null : <p>{c.skipBody}</p>}
                <div className="as-actions">
                  {job.candidates ? (
                    <LinkButton href="/admin/ai-replies?view=queue" newTab>
                      {c.review}
                    </LinkButton>
                  ) : null}
                  {!readOnly && !again && !block ? (
                    <button type="button" className="gm-btn" onClick={() => setAgain(true)}>
                      {c.startAgain}
                    </button>
                  ) : null}
                </div>
              </Note>
            ) : null}
            {running ? null : block}
            {picking ? (
              <div className="as-field">
                <span className="as-field__label">{c.range}</span>
                <Segmented
                  name="as-range"
                  label={c.range}
                  value={kind}
                  options={[
                    { value: "90d", label: c.r90 },
                    { value: "1y", label: c.r1y },
                    { value: "custom", label: c.rCustom },
                  ]}
                  onChange={setKind}
                />
                {kind === "custom" ? (
                  <div style={{ marginTop: 12 }}>
                    <AdminDateRangePicker
                      from={from}
                      to={to}
                      localeTag={ctx.localeTag}
                      ariaLabel={c.rCustom}
                      labels={rangeLabels}
                      emptyLabel={c.pick}
                      isDateDisabled={(day) => day > today}
                      onChange={(f, t) => {
                        setFrom(f);
                        setTo(t);
                      }}
                    />
                  </div>
                ) : null}
                {tooLong ? (
                  <p className="as-error" role="alert">
                    {c.rangeTooLong}
                  </p>
                ) : null}
                <p className="as-field__help">{c.rangeHelp}</p>
                <div className="as-actions">
                  <button type="button" className="gm-btn gm-btn--primary" disabled={!e || e.conversations === 0 || pastStartBlocked(e) || sending} aria-busy={sending || undefined} onClick={() => void start()}>
                    {c.start}
                  </button>
                </div>
              </div>
            ) : null}
            {readOnly && outcome === "none" ? (
              <Note title={c.skipTitle}>
                <p>{c.skipBody}</p>
              </Note>
            ) : null}
          </div>
          <div>
            {picking && range ? (
              <section className="as-note" aria-live="polite" aria-labelledby="as-est-h">
                <h2 id="as-est-h">{c.estimate}</h2>
                {!shown ? (
                  <p>{c.estimating}</p>
                ) : !e ? (
                  <p className="as-error">{shown.error ?? c.estFailed}</p>
                ) : (
                  <>
                    <dl className="as-dl">
                      {[
                        [c.conversations, c.count.replace("{n}", e.conversations.toLocaleString(ctx.localeTag))],
                        [c.replies, c.upTo.replace("{n}", e.staffReplies.toLocaleString(ctx.localeTag))],
                        [c.cost, c.costV.replace("{x}", formatUsd(e.estimatedMicroUsd))],
                        [c.cap, c.capV.replace("{cap}", formatUsd(e.monthlyCapMicroUsd)).replace("{spent}", formatUsd(e.monthlySpentMicroUsd))],
                        [c.time, c.timeV.replace("{n}", String(e.estimatedMinutes))],
                      ].map(([label, value]) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                    {e.conversations === 0 ? <p>{c.nothing}</p> : null}
                    {pastStartBlocked(e) ? <p className="as-error">{c.capUsed}</p> : e.exceedsCap ? <p>{c.exceeds}</p> : null}
                  </>
                )}
              </section>
            ) : null}
            <Note title={c.during}>
              <p>{c.duringLeave}</p>
              <p>{c.duringCap}</p>
            </Note>
          </div>
        </div>
      )}
    </Frame>
  );
}
